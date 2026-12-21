// v4.11: 0-API default UX, cacheOnly endpoint, aggressive prompt slimming,
// negative caching, Wave 2 safe field allowlist, and token/thinking caps.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadTs(relative, mocks = {}) {
  const filename = path.resolve(__dirname, "..", relative);
  const src = fs.readFileSync(filename, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
    },
  });
  const mod = new Module(filename, module);
  mod.filename = filename;
  mod.paths = Module._nodeModulePaths(path.dirname(filename));
  const original = mod.require.bind(mod);
  mod.require = (name) => {
    if (Object.hasOwn(mocks, name)) return mocks[name];
    if (name.startsWith("@/")) {
      const candidate = path.resolve(__dirname, "..", `src/${name.slice(2)}.ts`);
      if (fs.existsSync(candidate)) {
        return loadTs(`src/${name.slice(2)}.ts`, mocks);
      }
    }
    return original(name);
  };
  mod._compile(outputText, filename);
  return mod.exports;
}

function makeResponseHelper() {
  return {
    NextResponse: {
      json: (body, init) =>
        new Response(JSON.stringify(body), {
          status: init?.status ?? 200,
          headers: { "Content-Type": "application/json" },
        }),
    },
  };
}

function createRoute(opts = {}) {
  const aiCalls = [];
  let cachedRows = opts.cachedRows ? [...opts.cachedRows] : [];
  const fakeDb = {
    position: {
      findFirst: async () => opts.position ?? null,
    },
    resumeVersion: {
      findFirst: async () => (opts.noResume ? null : opts.resume ?? {
        id: "rv1",
        fileUrl: "/api/files/resume.pdf",
        extractedText: opts.extractedText ?? "林晓舟 硕士 计算机科学与技术 东南大学 2026届 PyTorch 强化学习 实习经历：星辰科技 算法实习生",
      }),
      update: async () => ({}),
    },
    autofillAnswer: {
      findMany: async () => cachedRows,
      create: async ({ data }) => {
        const row = { id: `ans-${cachedRows.length + 1}`, confirmed: false, ...data };
        cachedRows.unshift(row);
        return row;
      },
    },
    $transaction: async (ops) => Promise.all(ops),
  };

  const route = loadTs("src/app/api/desktop-browser/answer-questions/route.ts", {
    "next/server": makeResponseHelper(),
    "@/lib/db": { db: fakeDb },
    "@/lib/session": { requireUser: async () => ({ id: opts.userId ?? "u-v411" }) },
    "@/lib/gemini": { fetchFileAsInlinePart: async () => null },
    "@/lib/ai-file-search": {
      getFileSearchKey: async () => {
        if (opts.noAiKey) return null;
        return opts.fileKey ?? null;
      },
      getImageSearchKey: async () => null,
      generateStructuredWithFile: async () => {
        throw new Error("should not call file LLM in text test");
      },
    },
    "@/lib/ai-providers": {
      getUserAiConfig: async () =>
        opts.noAiKey
          ? null
          : { provider: opts.provider ?? "deepseek", model: opts.model ?? "deepseek-chat", apiKey: "k-test" },
      callTextAi: async (params) => {
        aiCalls.push(params);
        if (opts.onCallAi) return opts.onCallAi(params);
        return { answers: [] };
      },
    },
    "@/lib/resume-extract": { extractResumeContent: async () => ({}) },
    "@/lib/pdf-local-extract": {
      extractPdfTextFromFileUrl: async () => {
        if (opts.onLocalPdf) return opts.onLocalPdf();
        return null;
      },
    },
  });

  return { POST: route.POST, aiCalls, cachedRows };
}

test("v4.11: cacheOnly returns exact/semantic memory hits with 0 LLM calls and NO AI key required (even without resume)", async () => {
  const { POST, aiCalls } = createRoute({
    noAiKey: true,
    noResume: true,
    cachedRows: [
      { id: "m1", questionLabel: "意向城市", answer: "上海", kind: "field", confirmed: true, contextKey: null },
      { id: "m2", questionLabel: "是否接受调剂", answer: "是", kind: "choice", confirmed: true, contextKey: null },
      { id: "m-fake", questionLabel: "内推码", answer: "NEEDS_MANUAL_INPUT", kind: "field", confirmed: true, contextKey: null },
    ],
    onLocalPdf: () => {
      throw new Error("cacheOnly must never extract PDF");
    },
  });

  const res = await POST(
    new Request("http://localhost/api/desktop-browser/answer-questions", {
      method: "POST",
      body: JSON.stringify({
        cacheOnly: true,
        questions: [
          { id: "q1", label: "期望工作城市*", kind: "short" },
          { id: "q2", label: "是否接受调剂", kind: "choice", options: ["是", "否"] },
          { id: "q3", label: "内推码", kind: "short" },
          { id: "q4", label: "未命中且无AIKey的开放题", kind: "essay" },
        ],
      }),
    })
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(aiCalls.length, 0);
  assert.equal(body.aiSkipped, true);
  assert.equal(body.aiCallsMade, 0);
  assert.equal(body.answers.find((a) => a.id === "q1")?.answer, "上海");
  assert.equal(body.answers.find((a) => a.id === "q2")?.answer, "是");
  assert.equal(body.answers.find((a) => a.id === "q3"), undefined, "NEEDS_MANUAL_INPUT sentinel must never be returned in cacheOnly");
  assert.equal(body.answers.find((a) => a.id === "q4"), undefined);

  // Extension wrapper delegates cleanly to desktop handler
  const extSrc = fs.readFileSync(path.join(__dirname, "../src/app/api/extension/answer-questions/route.ts"), "utf8");
  assert.match(extSrc, /desktopPOST\(request\)/);
});

test("v4.11: prompt slimming caps options (<=40), resume (<=4000), extra (<=2500), omits JD on short-only, omits profileChoices on heal/essay-only, and accepts 300 profileChoices", async () => {
  const hugeResume = `林晓舟 硕士 南京 ${"深度学习模型训练与部署经历。".repeat(400)}`;
  const hugeExtra = [
    "姓名：林晓舟；学校：东南大学；现居城市：上海",
    ...Array.from({ length: 120 }, (_, i) => `项目经历${i + 1}：负责第${i + 1}个数据平台模块设计并提升吞吐量${i + 10}%`),
  ].join("\n");
  const hugeJd = `岗位要求：精通分布式系统与机器学习。${"负责大规模算法研发与落地。".repeat(300)}`;
  const cityOptions = [
    ...Array.from({ length: 180 }, (_, i) => `虚拟城市${String(i).padStart(3, "0")}号市`),
    "上海市",
    "南京市",
  ];
  const profileChoices = [
    ...Array.from({ length: 299 }, (_, i) => ({ ref: `row:award:${i}:name`, label: `荣誉奖项${i}` })),
    { ref: "custom:expatriation_note", label: "海外外派备注" },
  ];

  const { POST, aiCalls } = createRoute({
    extractedText: hugeResume,
    position: { id: "p1", title: "算法工程师", jdText: hugeJd, company: { name: "星辰科技" } },
    onCallAi: ({ prompt }) => {
      if (prompt.includes("q-city")) {
        return {
          answers: [
            { id: "q-city", answer: "上海市", confidence: "high", reason: "资料匹配" },
          ],
        };
      }
      return { answers: [{ id: "q-essay", answer: "我在校内主导了强化学习项目。" }] };
    },
  });

  // 1. Short/choice-only call with 182 options and 300 profileChoices
  const shortRes = await POST(
    new Request("http://localhost/api/desktop-browser/answer-questions", {
      method: "POST",
      body: JSON.stringify({
        positionId: "p1",
        resumeVersionId: "rv1",
        profileChoices,
        profile: {
          name: "林晓舟",
          school: "东南大学",
          currentCity: "上海",
          homeCity: "江苏南京",
          nationality: "中国",
          linkedin: "https://linkedin.com/in/demo",
          // Private fields MUST be stripped by Zod + PRIVATE_PROFILE_KEYS!
          landline: "SECRET_LANDLINE_010-8888",
          homeAddress: "SECRET_HOME_ADDR_999",
          householdAddress: "SECRET_HUKOU_ADDR_888",
          certificateNo: "SECRET_CERT_777",
          disciplineRecord: "SECRET_DISCIPLINE_666",
          legalRecord: "SECRET_LEGAL_555",
          medicalHistory: "SECRET_MEDICAL_444",
          relativeInIndustry: "SECRET_REL_IND_333",
          idNumber: "SECRET_ID_320101200001011234",
          passportNumber: "SECRET_PASSPORT_E123",
          currentSalary: "SECRET_CUR_SALARY_999K",
          nonCompete: "SECRET_NON_COMPETE_YES",
          family: "SECRET_FAMILY_DATA",
          extra: hugeExtra,
        },
        questions: [
          { id: "q-city", label: "意向工作城市", kind: "choice", options: cityOptions },
        ],
      }),
    })
  );
  assert.equal(shortRes.status, 200);
  const shortBody = await shortRes.json();
  assert.equal(shortBody.aiCallsMade, 1);
  assert.equal(shortBody.aiSkipped, false);
  assert.equal(shortBody.answers[0]?.answer, "上海市");

  const shortCall = aiCalls[0];
  assert.equal(shortCall.disableThinking, true);
  assert.equal(shortCall.maxTokens, 1500);
  assert.equal(shortCall.maxOutputTokens, 1500);
  assert.doesNotMatch(shortCall.prompt, /岗位要求：精通分布式系统/, "JD must be omitted on short-only calls");
  assert.doesNotMatch(shortCall.prompt, /星辰科技/, "position JD section must be omitted on short-only calls");
  assert.match(shortCall.prompt, /上海市/, "relevant option ranked from >40 options must survive");
  const optMatch = shortCall.prompt.match(/（可选项：([^）]+)）/);
  assert.ok(optMatch, "options list should appear");
  assert.ok(optMatch[1].split("/").length <= 40, `expected <= 40 options, got ${optMatch[1].split("/").length}`);
  assert.ok(!shortCall.prompt.includes("虚拟城市179号市"), "unmatched trailing options beyond 40 must be trimmed");
  // Safe Wave 2 fields present
  assert.match(shortCall.prompt, /homeCity: 江苏南京/);
  assert.match(shortCall.prompt, /nationality: 中国/);
  assert.match(shortCall.prompt, /linkedin: https:\/\/linkedin\.com\/in\/demo/);
  // Private fields NEVER leak
  for (const secret of [
    "SECRET_LANDLINE",
    "SECRET_HOME_ADDR",
    "SECRET_HUKOU_ADDR",
    "SECRET_CERT",
    "SECRET_DISCIPLINE",
    "SECRET_LEGAL",
    "SECRET_MEDICAL",
    "SECRET_REL_IND",
    "SECRET_ID_",
    "SECRET_PASSPORT",
    "SECRET_CUR_SALARY",
    "SECRET_NON_COMPETE",
    "SECRET_FAMILY",
  ]) {
    assert.ok(!shortCall.prompt.includes(secret), `private field leaked: ${secret}`);
  }
  // Resume & extra capped
  const resumeBlock = shortCall.prompt.split("简历内容：\n")[1].split("\n\n")[0];
  assert.ok(resumeBlock.length <= 4005, `resume block too long: ${resumeBlock.length}`);
  const extraMatch = shortCall.prompt.match(/extra: ([\s\S]*?)(?:\n\n简历内容|$)/);
  assert.ok(extraMatch && extraMatch[1].length <= 2505, `extra digest too long: ${extraMatch?.[1]?.length}`);
  assert.ok(!extraMatch[1].includes("姓名：林晓舟"), "duplicated structured field lines must be deduped from extra");

  // 2. Essay-only call omits profileChoices & uses essay token cap / thinking enabled
  const essayRes = await POST(
    new Request("http://localhost/api/desktop-browser/answer-questions", {
      method: "POST",
      body: JSON.stringify({
        positionId: "p1",
        resumeVersionId: "rv1",
        profileChoices,
        questions: [{ id: "q-essay", label: "请介绍你最有挑战的项目", kind: "essay" }],
      }),
    })
  );
  assert.equal(essayRes.status, 200);
  const essayCall = aiCalls[1];
  assert.equal(essayCall.disableThinking, false);
  assert.equal(essayCall.maxTokens, 3000);
  assert.match(essayCall.prompt, /岗位要求：精通分布式系统/, "JD kept for essays (capped)");
  assert.ok(!essayCall.prompt.includes("suggestedProfileRef"), "essay-only must omit profileChoices hint");
  assert.equal(essayCall.schema.properties.answers.items.properties.suggestedProfileRef, undefined);

  // 3. Heal (validationError + regenerate) call omits profileChoices hint
  const healRes = await POST(
    new Request("http://localhost/api/desktop-browser/answer-questions", {
      method: "POST",
      body: JSON.stringify({
        resumeVersionId: "rv1",
        regenerate: true,
        profileChoices,
        questions: [{ id: "q-heal", label: "期望月薪", kind: "short", validationError: "请输入纯数字", previousValue: "20k" }],
      }),
    })
  );
  assert.equal(healRes.status, 200);
  const healCall = aiCalls[2];
  assert.ok(!healCall.prompt.includes("suggestedProfileRef"), "heal call must omit profileChoices hint");
  assert.equal(healCall.schema.properties.answers.items.properties.suggestedProfileRef, undefined);
});

test("v4.11: NEEDS_MANUAL_INPUT is negatively cached and bypassed when regenerate: true", async () => {
  const { POST, aiCalls } = createRoute({
    userId: "u-neg-test",
    onCallAi: () => ({
      answers: [{ id: "q-missing", answer: "NEEDS_MANUAL_INPUT", confidence: "low", reason: "资料缺失" }],
    }),
  });
  const makeReq = (extra = {}) =>
    new Request("http://localhost/api/desktop-browser/answer-questions", {
      method: "POST",
      body: JSON.stringify({
        resumeVersionId: "rv1",
        questions: [{ id: "q-missing", label: "高考准考证号", kind: "short" }],
        ...extra,
      }),
    });

  // First call hits LLM and populates negative cache
  const r1 = await (await POST(makeReq())).json();
  assert.equal(aiCalls.length, 1);
  assert.equal(r1.answers[0]?.answer, "NEEDS_MANUAL_INPUT");

  // Second call hits negative cache -> 0 LLM calls
  const r2 = await (await POST(makeReq())).json();
  assert.equal(aiCalls.length, 1, "repeat NEEDS_MANUAL_INPUT must not re-bill LLM");
  assert.equal(r2.aiSkipped, true);
  assert.equal(r2.aiCallsMade, 0);
  assert.equal(r2.answers[0]?.answer, "NEEDS_MANUAL_INPUT");
  assert.equal(r2.answers[0]?.reused, true);

  // cacheOnly omits negative-cached sentinel (never emits fake/sentinel answer)
  const rCacheOnly = await (await POST(makeReq({ cacheOnly: true }))).json();
  assert.equal(aiCalls.length, 1);
  assert.equal(rCacheOnly.answers.length, 0);

  // regenerate: true bypasses negative cache
  await POST(makeReq({ regenerate: true }));
  assert.equal(aiCalls.length, 2, "regenerate: true must bypass negative cache");
});

test("v4.11: editing unrelated extra digest does not invalidate baseDigest cache for short/choice questions", async () => {
  const { POST, aiCalls } = createRoute({
    userId: "u-digest-stable",
    onCallAi: () => ({
      answers: [{ id: "q-topic", answer: "强化学习", confidence: "high", reason: "简历提取" }],
    }),
  });
  const ask = (extra) =>
    POST(
      new Request("http://localhost/api/desktop-browser/answer-questions", {
        method: "POST",
        body: JSON.stringify({
          resumeVersionId: "rv1",
          profile: { school: "东南大学", major: "计算机", extra },
          questions: [{ id: "q-topic", label: "研究方向简称", kind: "short" }],
        }),
      })
    ).then((r) => r.json());

  const first = await ask("补充说明版本一：热爱开源");
  assert.equal(aiCalls.length, 1);
  assert.equal(first.answers[0]?.reused, false);

  const second = await ask("补充说明版本二：重写了自我介绍与长篇经历");
  assert.equal(aiCalls.length, 1, "editing unrelated extra prose must keep short/choice cache valid");
  assert.equal(second.answers[0]?.reused, true);
  assert.equal(second.answers[0]?.answer, "强化学习");
});

test("v4.11: ai-providers disables thinking for DeepSeek (with 400 fallback) and applies maxTokens; gemini supports thinkingBudget 0 & maxOutputTokens", async () => {
  const calls = [];
  const origFetch = global.fetch;
  global.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push({ url: String(url), body });
    if (String(url).includes("api.deepseek.com") && body.thinking) {
      return new Response("unknown param thinking", { status: 400 });
    }
    if (String(url).includes("generativelanguage.googleapis.com")) {
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":true}' }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }
    return new Response(
      JSON.stringify({ choices: [{ message: { content: '{"ok":true}' } }] }),
      { status: 200, headers: { "Content-Type": "application/json" } }
    );
  };
  try {
    const aiProviders = loadTs("src/lib/ai-providers.ts");
    const gemini = loadTs("src/lib/gemini.ts");

    const dsRes = await aiProviders.callTextAi({
      config: { provider: "deepseek", apiKey: "k", model: "deepseek-chat" },
      prompt: "test",
      schema: { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } } },
      disableThinking: true,
      maxTokens: 1500,
    });
    assert.deepEqual(dsRes, { ok: true });
    assert.deepEqual(calls[0].body.thinking, { type: "disabled" });
    assert.equal(calls[0].body.max_tokens, 1500);
    assert.equal(calls[1].body.thinking, undefined, "400 retry must strip thinking");
    assert.equal(calls[1].body.max_tokens, 1500);

    const gRes = await gemini.generateStructured({
      prompt: "test",
      schema: { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } } },
      thinkingBudget: 128,
      disableThinking: true,
      maxOutputTokens: 1500,
      apiKey: "g-key",
      model: "gemini-2.5-flash",
    });
    assert.deepEqual(gRes, { ok: true });
    assert.deepEqual(calls[2].body.generationConfig.thinkingConfig, { thinkingBudget: 0 });
    assert.equal(calls[2].body.generationConfig.maxOutputTokens, 1500);

    await gemini.generateStructured({
      prompt: "test",
      schema: { type: "OBJECT", properties: { ok: { type: "BOOLEAN" } } },
      thinkingBudget: 128,
      disableThinking: true,
      maxOutputTokens: 1200,
      apiKey: "g-key",
      model: "gemini-3.5-flash-lite",
    });
    assert.deepEqual(calls[3].body.generationConfig.thinkingConfig, { thinkingLevel: "minimal" });
    assert.equal(calls[3].body.generationConfig.maxOutputTokens, 1200);
  } finally {
    global.fetch = origFetch;
  }
});

test("v4.11: desktop and extension UI default to 0-API aiMode=cache with explicit AI fill controls", () => {
  const browser = fs.readFileSync(path.join(__dirname, "../src/components/browser/embedded-browser.tsx"), "utf8");
  assert.match(browser, /function triggerUnifiedOneClickFill\(\)[\s\S]*handleAutofill\(\{\s*aiMode:\s*"cache"\s*\}\)/);
  assert.match(browser, /extra\.aiMode \?\? \(extra\.regenerate \? "fill" : "cache"\)/);
  assert.match(browser, /AI 补填剩余/);
  assert.match(browser, /s\.unfilledForAi \?\? Math\.max\(0, \(s\.manual \?\? 0\) - \(s\.deliberate \?\? 0\)\)/);
  assert.match(browser, /还有 \$\{aiRemaining\} 项可点「AI 补填剩余」/);
  assert.doesNotMatch(browser, /全部填满！。/);
  assert.match(browser, /handleAutofill\(\{\s*aiMode:\s*"fill"\s*\}\)/);
  assert.match(browser, /小欧领航/);

  const bridgeTypes = fs.readFileSync(path.join(__dirname, "../src/types/desktop-bridge.d.ts"), "utf8");
  assert.match(bridgeTypes, /aiCalls\?:\s*number;/);
  assert.match(bridgeTypes, /aiSkippedCount\?:\s*number;/);
  assert.match(bridgeTypes, /unfilledForAi\?:\s*number;/);

  const popupHtml = fs.readFileSync(path.join(__dirname, "../extension/popup.html"), "utf8");
  const popupJs = fs.readFileSync(path.join(__dirname, "../extension/popup.js"), "utf8");
  const bgJs = fs.readFileSync(path.join(__dirname, "../extension/background.js"), "utf8");
  assert.match(popupHtml, /id="fill"/);
  assert.match(popupHtml, /id="fill-ai"[^>]*会消耗 API 额度[^>]*>AI 补填</);
  assert.match(popupJs, /runPopupFill\("cache"\)/);
  assert.match(popupJs, /runPopupFill\("fill"\)/);
  assert.match(popupJs, /batchFill[\s\S]*aiMode:\s*"cache"/);
  assert.match(bgJs, /options\.aiMode === "fill" \|\| options\.aiMode === "off" \? options\.aiMode : options\.regenerate \? "fill" : "cache"/);
  assert.match(bgJs, /batchOptions = \{ \.\.\.options, aiMode:/);
});

test("v4.11: unfilledForAi excludes deliberate/emptyModule, readonlyPicker, write failures, and saved campus cards; split-name copy is explicit", async () => {
  const core = require("../electron/autofill-core.js");
  const profile = {
    name: "林晓舟",
    school: "复旦大学",
    campus: [{ name: "复旦大学研究生会", role: "学术部部长", level: "校级", start: "2024-09", end: "2025-06" }],
    certifications: [],
    awards: [],
    education: [{ school: "复旦大学", major: "统计学", degree: "硕士", start: "2024-09", end: "2026-06" }],
    experiences: [],
    projects: [],
    skills: [],
    languages: [],
    papers: [],
    fieldMemories: [],
  };
  const fields = [
    { id: "c1", mappingKey: "m-c1", tag: "input", type: "text", label: "证书名称", section: "资格证书", hasValue: false },
    { id: "c2", mappingKey: "m-c2", tag: "input", type: "text", label: "颁发机构", section: "资格证书", hasValue: false },
    { id: "k1", mappingKey: "m-k1", tag: "input", type: "text", label: "组织名称", section: "校园经历", hasValue: false },
    { id: "k2", mappingKey: "m-k2", tag: "input", type: "text", label: "担任职务", section: "校园经历", hasValue: false },
    { id: "d1", mappingKey: "m-d1", tag: "input", type: "text", label: "预计入职日期", section: "其他信息", readonlyPicker: true, hasValue: false },
    { id: "fn", mappingKey: "m-fn", tag: "input", type: "text", label: "First Name", section: "Personal Information", hasValue: false },
    { id: "s1", mappingKey: "m-s1", tag: "input", type: "text", label: "期望部门", section: "其他信息", hasValue: false },
  ];
  const makeAdapter = (answerMap = {}, failIds = new Set()) => ({
    url: () => "https://corp.example/apply/v411",
    stillOnPage: () => true,
    taskId: "t-v411",
    frames: async () => [0],
    run: async (_frame, fn) => {
      if (fn === core.scanPageFields) return structuredClone(fields);
      if (fn?.name === "readPageText") return "校园经历 复旦大学研究生会 | 学术部部长 2024.09 - 2025.06 编辑";
      if (fn === core.fillFields) {
        return { filled: [], failed: [...failIds], skipped: [], reasons: Object.fromEntries([...failIds].map((id) => [id, "写入校验失败"])) };
      }
      if (fn?.name === "collectValidationIssues") return [];
      return null;
    },
    api: async (name, init) => {
      if (name.startsWith("profile")) return { ok: true, json: async () => structuredClone(profile) };
      if (name === "answer-questions") {
        const body = JSON.parse(init.body);
        if (body.cacheOnly) {
          const answers = body.questions
            .filter((q) => Object.hasOwn(answerMap, q.id))
            .map((q) => ({ id: q.id, answer: answerMap[q.id], remembered: true }));
          return { ok: true, json: async () => ({ answers, aiSkipped: true, aiCallsMade: 0 }) };
        }
        return { ok: true, json: async () => ({ answers: [] }) };
      }
      return { ok: false, json: async () => ({}) };
    },
    status: () => {},
    uploadResume: async () => 0,
    getDrafts: () => [],
    setDrafts: () => {},
    getPlan: () => null,
    setPlan: async () => {},
    archiveScope: () => "page:v2:v411",
  });

  // Case 1: emptyModule, saved campus card, readonlyPicker, First Name all excluded; only s1 counts (unfilledForAi === 1)
  const r1 = await core.runAutofillCore(makeAdapter(), "rv-1", { aiMode: "cache", modules: core.AUTOFILL_MODULES });
  assert.equal(r1.unfilledForAi, 1);
  assert.equal(r1.summary.unfilledForAi, 1);
  assert.equal(r1.details.find((d) => d.id === "k1")?.source, "prefilled");
  assert.equal(r1.details.find((d) => d.id === "c1")?.deliberate, true);
  assert.equal(r1.details.find((d) => d.id === "fn")?.state, "需分开填写名和姓，请核对后手填");

  // Case 2: write-verification failure on cache-answered s1 is excluded from unfilledForAi (0)
  const r2 = await core.runAutofillCore(makeAdapter({ s1: "数据部" }, new Set(["期望部门"])), "rv-1", { aiMode: "cache", modules: core.AUTOFILL_MODULES });
  assert.equal(r2.unfilledForAi, 0);
  assert.equal(r2.summary.unfilledForAi, 0);
});
