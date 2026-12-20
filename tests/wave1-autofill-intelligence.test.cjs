const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");
const semantics = require("../electron/autofill-semantics.cjs");
const { buildExtension } = require("../scripts/build-extension.cjs");

function loadTsModule(relPath, extraMocks = {}) {
  const cache = new Map();
  function resolveFile(base) {
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.cjs`, path.join(base, "index.ts")]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`Cannot resolve ${base}`);
  }
  function loadAbsolute(absPath) {
    if (absPath.endsWith(".cjs") || absPath.endsWith(".js")) return require(absPath);
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const source = fs.readFileSync(absPath, "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: absPath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        resolveJsonModule: true,
      },
    });
    const mod = new Module(absPath, module);
    mod.filename = absPath;
    mod.paths = Module._nodeModulePaths(path.dirname(absPath));
    cache.set(absPath, mod);

    const origRequire = mod.require.bind(mod);
    mod.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(extraMocks, id)) return extraMocks[id];
      if (id.startsWith("@/")) return loadAbsolute(resolveFile(path.join(ROOT, "src", id.slice(2))));
      if (id.startsWith("./") || id.startsWith("../")) {
        return loadAbsolute(resolveFile(path.resolve(path.dirname(absPath), id)));
      }
      return origRequire(id);
    };
    mod._compile(outputText, absPath);
    return mod.exports;
  }
  return loadAbsolute(path.join(ROOT, relPath));
}

// ============================================================================
// 1. undoLearned for custom:<id>
// ============================================================================

test("Wave 1: undoLearned cleans custom:<id> from customFields without touching extras", () => {
  const learning = loadTsModule("src/lib/profile-learning.ts");
  const base = {
    education: [],
    experiences: [],
    projects: [],
    awards: [],
    campus: [],
    skills: [],
    languages: [],
    papers: [],
    certifications: [],
    family: [],
    extras: { customKeep: "kept", researchDirection: "RL" },
    customFields: [
      { id: "cf-1", label: "期望部门", value: "" },
      { id: "cf-2", label: "导师研究组", value: "" },
    ],
    variants: [],
    learned: [],
  };

  const learnedRes = learning.learnFromPage(
    base,
    { preferredCities: null },
    {
      answers: [
        { questionLabel: "期望部门*", answer: "具身智能部" },
        { questionLabel: "导师研究组", answer: "视觉感知组" },
      ],
      records: [],
      sourceUrl: "https://example.invalid/apply",
      variantActive: false,
      effectiveExtras: {},
      memories: [],
    }
  );
  assert.equal(learnedRes.profile.customFields[0].value, "具身智能部");
  assert.equal(learnedRes.profile.customFields[1].value, "视觉感知组");
  assert.equal(learnedRes.learned.length, 2);

  // User manually edits cf-2 after learning — undo must keep cf-2 and clear cf-1.
  learnedRes.profile.customFields[1].value = "用户手改的值";
  const undone = learning.undoLearned(
    learnedRes.profile,
    { preferredCities: null },
    learnedRes.learned.map((entry) => entry.id)
  );
  assert.equal(undone.undone, 1);
  assert.equal(undone.kept, 1);
  assert.equal(undone.profile.customFields[0].value, "");
  assert.equal(undone.profile.customFields[1].value, "用户手改的值");
  assert.equal(undone.profile.extras.customKeep, "kept");
  assert.equal(undone.profile.extras.researchDirection, "RL");
});

test("Wave 1: learnFromPage ignores extended placeholders like 暂无 / 0000-00-00 / Invalid date", () => {
  const learning = loadTsModule("src/lib/profile-learning.ts");
  const base = {
    education: [],
    experiences: [],
    projects: [],
    awards: [],
    campus: [],
    skills: [],
    languages: [],
    papers: [],
    certifications: [],
    family: [],
    extras: {},
    customFields: [{ id: "cf-x", label: "期望部门", value: "" }],
    variants: [],
    learned: [],
  };
  const res = learning.learnFromPage(
    base,
    { preferredCities: null },
    {
      answers: [
        { questionLabel: "政治面貌", profileKey: "politics", answer: "暂无" },
        { questionLabel: "出生日期", profileKey: "birthDate", answer: "0000-00-00" },
        { questionLabel: "期望部门", answer: "Invalid date" },
        { questionLabel: "研究方向", profileKey: "researchDirection", answer: "搜索算法与排序" },
      ],
      records: [],
      sourceUrl: "https://example.invalid/apply",
      variantActive: false,
      effectiveExtras: {},
      memories: [],
    }
  );
  assert.equal(res.profile.extras.politics, undefined);
  assert.equal(res.profile.customFields[0].value, "");
  assert.equal(res.profile.extras.researchDirection, "搜索算法与排序");
});

// ============================================================================
// 2. Unified PROFILE_REF_REGEX
// ============================================================================

test("Wave 1: unified PROFILE_REF_REGEX covers paper:*, certification:*, acceptRelocate, masterType, bloodType", () => {
  const readiness = loadTsModule("src/lib/autofill-readiness.ts");
  const { PROFILE_REF_REGEX, PORTABLE_MAPPING_REF_REGEX } = readiness;
  const appProfile = loadTsModule("src/lib/application-profile.ts");

  for (const field of [...appProfile.EXTRA_FIELDS, ...appProfile.PERSONAL_FIELDS, ...appProfile.SOCIAL_FIELDS]) {
    assert.ok(PROFILE_REF_REGEX.test(field.key), `PROFILE_REF_REGEX must accept ${field.key}`);
    assert.ok(PORTABLE_MAPPING_REF_REGEX.test(field.key), `PORTABLE_MAPPING_REF_REGEX must accept ${field.key}`);
  }

  for (const valid of [
    "acceptRelocate",
    "masterType",
    "bloodType",
    "custom:cf_123",
    "summary:paper",
    "summary:paper:memory:abc:def",
    "row:paper:0:title",
    "row:paper:0:journal",
    "row:paper:0:publishDate",
    "row:paper:0:authorOrder",
    "row:paper:memory:m1:r1:summary",
    "summary:certification",
    "row:certification:0:name",
    "row:certification:0:issuer",
    "row:certification:0:number",
    "row:certification:0:score",
  ]) {
    assert.ok(PROFILE_REF_REGEX.test(valid), `Expected valid ref: ${valid}`);
  }

  for (const invalid of ["", "notARef", "custom:a:b", "row:paper:0:bogusField", "summary:unknown", "__proto__"]) {
    assert.equal(PROFILE_REF_REGEX.test(invalid), false, `Expected invalid ref: ${invalid}`);
  }

  const rememberSrc = fs.readFileSync(path.join(ROOT, "src/app/api/desktop-browser/remember-field/route.ts"), "utf8");
  const mappingSrc = fs.readFileSync(path.join(ROOT, "src/app/api/desktop-browser/field-mapping/route.ts"), "utf8");
  assert.match(rememberSrc, /import\s*\{\s*PROFILE_REF_REGEX\s*\}\s*from\s*"@\/lib\/autofill-readiness"/);
  assert.match(mappingSrc, /import\s*\{\s*PROFILE_REF_REGEX\s*\}\s*from\s*"@\/lib\/autofill-readiness"/);
  assert.doesNotMatch(rememberSrc, /const PROFILE_REF_REGEX\s*=/);
  assert.doesNotMatch(mappingSrc, /const PROFILE_REF_REGEX\s*=/);
});

// ============================================================================
// 3. Shared semantics helper: normalization, units, negation, placeholders, options
// ============================================================================

test("Wave 1: label normalization strips numbering/required/hints while preserving unit metadata", () => {
  assert.equal(semantics.normalizeLabel("1. 请填写您的手机号（必填）*："), "手机号码".replace("码", ""));
  assert.equal(semantics.normalizeLabel("Q3: Please enter your email address (optional):"), "email address");
  assert.equal(semantics.normalizeLabel("（二）期望薪资（万元/年）："), "期望薪资");
  assert.equal(semantics.normalizeLabel("主修课程（最多200字，如有请注明）"), "主修课程");

  const annual = semantics.extractLabelMeta("期望薪资（万元/年）");
  assert.equal(annual.baseLabel, "期望薪资");
  assert.equal(annual.salaryPeriod, "year");
  assert.equal(annual.currencyScale, "wan");

  const monthly = semantics.extractLabelMeta("期望月薪（元/月）");
  assert.equal(monthly.salaryPeriod, "month");
  assert.equal(monthly.currencyScale, "yuan");
  assert.equal(semantics.hasUnitConflict(annual, monthly), true);
  assert.equal(semantics.hasUnitConflict("期望年薪", "期望月薪"), true);
  assert.equal(semantics.hasUnitConflict("税前月薪", "税后月薪"), true);
  assert.equal(semantics.hasUnitConflict("身高（cm）", "身高（m）"), true);
  assert.equal(semantics.hasUnitConflict("体重（kg）", "体重（斤）"), true);
  assert.equal(semantics.hasUnitConflict("期望月薪", "期望薪资（元/月）"), false);
});

test("Wave 1: negation safety blocks opposite polarity in options and questions", () => {
  assert.equal(semantics.hasNegationMismatch("全日制", "非全日制"), true);
  assert.equal(semantics.hasNegationMismatch("接受", "不接受"), true);
  assert.equal(semantics.hasNegationMismatch("有", "无"), true);
  assert.equal(semantics.hasNegationMismatch("是", "否"), true);
  assert.equal(semantics.hasNegationMismatch("是否接受调剂", "是否不接受调剂"), true);
  assert.equal(semantics.hasNegationMismatch("willing to relocate", "unwilling to relocate"), true);
  assert.equal(semantics.hasNegationMismatch("full-time", "part-time"), true);
  assert.equal(semantics.hasNegationMismatch("无障碍", "无障碍"), false);
  assert.equal(semantics.hasNegationMismatch("期望城市", "意向城市"), false);
});

test("Wave 1: isPlaceholderValue catches CN/EN sentinels without rejecting real values", () => {
  for (const ph of [
    "",
    "   ",
    "--",
    "—",
    "N/A",
    "n/a",
    "null",
    "undefined",
    "请输入",
    "请填写姓名",
    "请选择城市",
    "未选择",
    "未填写",
    "暂无",
    "不限",
    "全部",
    "Invalid date",
    "0000-00-00",
    "1900-01-01",
    "YYYY-MM-DD",
    "select...",
    "Select an option",
    "choose...",
    "Please enter your answer",
    "search...",
  ]) {
    assert.equal(semantics.isPlaceholderValue(ph), true, `Expected placeholder: ${JSON.stringify(ph)}`);
  }

  for (const real of ["无", "0", "否", "是", "汉族", "搜索算法", "选择排序", "2026-06", "CET-6 580", "北京大学"]) {
    assert.equal(semantics.isPlaceholderValue(real), false, `Expected real value: ${JSON.stringify(real)}`);
  }
});

test("Wave 1: scored option matcher orders tiers and detects ambiguous ties", () => {
  const opts = ["硕士", "硕士研究生", "博士", "本科"];
  const exact = semantics.pickBestOption("硕士", opts);
  assert.equal(exact.option, "硕士");
  assert.equal(exact.reason, "exact");
  assert.equal(exact.score, 1);
  assert.equal(exact.ambiguous, false);

  const norm = semantics.pickBestOption("「硕士」", opts);
  assert.equal(norm.option, "硕士");
  assert.equal(norm.reason, "normalized_exact");
  assert.ok(norm.score < exact.score && norm.score >= 0.96);

  const admin = semantics.pickBestOption("北京", ["北京市", "上海市"]);
  assert.equal(admin.option, "北京市");
  assert.equal(admin.reason, "admin_normalized");
  assert.ok(admin.score < norm.score && admin.score >= 0.9);

  const syn = semantics.pickBestOption("Master", ["大专", "本科", "硕士研究生"]);
  assert.equal(syn.option, "硕士研究生");
  assert.equal(syn.reason, "synonym");
  assert.ok(syn.score < admin.score && syn.score >= 0.84);

  const fuzzy = semantics.pickBestOption("机器学习工程师岗位", ["机器学习工程", "财务会计"]);
  assert.equal(fuzzy.option, "机器学习工程");
  assert.equal(fuzzy.ambiguous, false);
  assert.ok(fuzzy.score < syn.score);

  // Ambiguous tie: "吉林" matches both "吉林省" and "吉林市" with equal admin_normalized score.
  const ambig = semantics.pickBestOption("吉林", ["吉林省", "吉林市", "黑龙江省"]);
  assert.equal(ambig.option, null);
  assert.equal(ambig.ambiguous, true);
  assert.equal(ambig.reason, "ambiguous");
  assert.ok(Array.isArray(ambig.candidates) && ambig.candidates.length === 2);

  // Negation rejection: "非全日制" must never match "全日制".
  const neg = semantics.pickBestOption("非全日制", ["全日制"]);
  assert.equal(neg.option, null);
  assert.equal(neg.ambiguous, false);

  // Numeric/exam guard: CET-4 must never match CET-6.
  const exam = semantics.pickBestOption("CET-4", ["CET-6", "TEM-8"]);
  assert.equal(exam.option, null);
});

// ============================================================================
// 4. Memory matching safety guards & fuzzy hits
// ============================================================================

test("Wave 1: scoreMemoryMatch accepts safe canonical/fuzzy hits and blocks conflicts", () => {
  // Positive hits
  const hitCanon = semantics.scoreMemoryMatch(
    { label: "期望工作城市*", kind: "field" },
    { questionLabel: "意向城市", confirmed: true, kind: "field" }
  );
  assert.equal(hitCanon.rejected, false);
  assert.equal(hitCanon.reason, "semantic_canonical");
  assert.ok(hitCanon.score >= 0.85);

  const hitNorm = semantics.scoreMemoryMatch(
    { label: "1. 请填写您的手机号（必填）", kind: "field" },
    { questionLabel: "手机号", confirmed: true, kind: "field" }
  );
  assert.equal(hitNorm.rejected, false);
  assert.equal(hitNorm.reason, "normalized_exact");

  const hitFuzzy = semantics.scoreMemoryMatch(
    { label: "可到岗实习时间安排", kind: "field" },
    { questionLabel: "到岗实习时间安排", confirmed: true, kind: "field" }
  );
  assert.equal(hitFuzzy.rejected, false);
  assert.equal(hitFuzzy.reason, "fuzzy");

  // Hard rejections
  const conflicts = [
    ["是否不接受调剂", "是否接受调剂", "negation_mismatch"],
    ["期望年薪", "期望月薪", "unit_mismatch"],
    ["期望薪资（万元/年）", "期望薪资（元/月）", "unit_mismatch"],
    ["税后月薪", "税前月薪", "unit_mismatch"],
    ["入学时间", "毕业时间", "time_phase"],
    ["期望城市", "当前城市", "current_vs_expected"],
    ["现居城市", "期望城市", "current_vs_expected"],
    ["本科毕业时间", "硕士毕业时间", "education_stage"],
    ["父亲联系电话", "母亲联系电话", "third_party_subject"],
    ["为什么选择乙公司？", "为什么选择甲公司？", "entity_mismatch"],
    ["2027 年可入职吗？", "2026 年可入职吗？", "numeric_mismatch"],
    ["每周工作 5 天吗？", "每周工作 3 天吗？", "numeric_mismatch"],
  ];
  for (const [qLabel, cLabel, expectedReason] of conflicts) {
    const res = semantics.scoreMemoryMatch({ label: qLabel, kind: "field" }, { questionLabel: cLabel, confirmed: true, kind: "field" });
    assert.equal(res.score, 0, `Expected rejection for "${qLabel}" vs "${cLabel}"`);
    assert.equal(res.rejected, true);
    assert.equal(res.reason, expectedReason, `Expected ${expectedReason} for "${qLabel}" vs "${cLabel}", got ${res.reason}`);
  }

  // Essays must not match on loose fuzzy similarity.
  const essayFuzzy = semantics.scoreMemoryMatch(
    { label: "请描述你最有挑战的一次研发项目经历", kind: "essay" },
    { questionLabel: "请描述你最有挑战的一次团队协作经历", confirmed: true, kind: "essay" }
  );
  assert.equal(essayFuzzy.score, 0);
  assert.equal(essayFuzzy.rejected, true);
});

// ============================================================================
// 5. profileChoices relevance ranking & calibrated confidence in answer-questions
// ============================================================================

test("Wave 1: rankProfileChoices keeps relevant custom fields and late list rows beyond index 60", () => {
  const filler = Array.from({ length: 75 }, (_, i) => ({
    ref: `row:experience:${i}:company`,
    label: `无关公司字段${i}`,
  }));
  const targetCustom = { ref: "custom:dept_pref", label: "期望研发部门" };
  const targetPaper = { ref: "row:paper:8:title", label: "论文标题" };
  const all = [...filler, targetCustom, targetPaper];

  const ranked = semantics.rankProfileChoices(all, [
    { label: "意向研发部门（必填）", section: "其他信息" },
    { label: "发表论文题目", section: "学术成果" },
  ], 60);

  assert.equal(ranked.length, 60);
  assert.ok(ranked.some((c) => c.ref === "custom:dept_pref"), "relevant custom field past index 60 must be retained");
  assert.ok(ranked.some((c) => c.ref === "row:paper:8:title"), "relevant paper row past index 60 must be retained");
  assert.ok(ranked.slice(0, 2).some((c) => c.ref === "custom:dept_pref"), "relevant custom field should rank in top 2");
  assert.ok(ranked.slice(0, 2).some((c) => c.ref === "row:paper:8:title"), "relevant paper row should rank in top 2");
});

test("Wave 1: calibrateAnswerConfidence clamps invalid LLM confidence and calibrates tiers", () => {
  const exactChoice = semantics.calibrateAnswerConfidence({
    kind: "choice",
    llmConfidence: "INVALID_LEVEL",
    optionMatch: { option: "是", score: 1, reason: "exact", ambiguous: false },
  });
  assert.equal(exactChoice.confidence, "high");
  assert.match(exactChoice.reason, /精确匹配/);

  const synChoice = semantics.calibrateAnswerConfidence({
    kind: "choice",
    llmConfidence: "high",
    optionMatch: { option: "硕士研究生", score: 0.88, reason: "synonym", ambiguous: false },
  });
  assert.equal(synChoice.confidence, "medium");

  const ambigChoice = semantics.calibrateAnswerConfidence({
    kind: "choice",
    llmConfidence: "high",
    optionMatch: { option: null, score: 0.94, reason: "ambiguous", ambiguous: true },
  });
  assert.equal(ambigChoice.confidence, "low");

  const fuzzyMem = semantics.calibrateAnswerConfidence({
    kind: "short",
    reused: true,
    remembered: true,
    memoryReason: "fuzzy",
  });
  assert.equal(fuzzyMem.confidence, "medium");
  assert.match(fuzzyMem.reason, /模糊匹配/);

  const trimmedEssay = semantics.calibrateAnswerConfidence({
    kind: "essay",
    llmConfidence: "high",
    wasTrimmed: true,
  });
  assert.equal(trimmedEssay.confidence, "low");

  const retriedShort = semantics.calibrateAnswerConfidence({
    kind: "short",
    llmConfidence: "high",
    suggestedProfileRef: "availableFrom",
    validationError: "格式错误",
  });
  assert.equal(retriedShort.confidence, "medium");
});

test("Wave 1: answer-questions route integrates fuzzy memory, ranked >60 profileChoices, and calibrated confidence", async () => {
  let capturedPrompt = "";
  const cached = [
    { id: "m-city", questionLabel: "意向城市", answer: "上海", kind: "field", confirmed: true, contextKey: null },
    { id: "m-sal-year", questionLabel: "期望年薪", answer: "30万/年", kind: "field", confirmed: true, contextKey: null },
    { id: "m-neg", questionLabel: "是否接受调剂", answer: "是", kind: "choice", confirmed: true, contextKey: null },
  ];
  const fakeDb = {
    position: { findFirst: async () => null },
    resumeVersion: { findFirst: async () => ({ id: "rv1", fileUrl: "/r.pdf", extractedText: "张明 硕士 计算机" }) },
    autofillAnswer: {
      findMany: async () => cached,
      create: async ({ data }) => ({ id: `saved-${data.questionLabel}`, ...data }),
    },
    $transaction: async (ops) => Promise.all(ops),
  };

  const { POST } = loadTsModule("src/app/api/desktop-browser/answer-questions/route.ts", {
    "next/server": {
      NextResponse: {
        json: (body, init) =>
          new Response(JSON.stringify(body), { status: init?.status || 200, headers: { "Content-Type": "application/json" } }),
      },
    },
    "@/lib/db": { db: fakeDb },
    "@/lib/session": { requireUser: async () => ({ id: "u1" }) },
    "@/lib/gemini": { fetchFileAsInlinePart: async () => null },
    "@/lib/ai-file-search": { getFileSearchKey: async () => null, getImageSearchKey: async () => null, generateStructuredWithFile: async () => null },
    "@/lib/ai-providers": {
      getUserAiConfig: async () => ({ provider: "openai", model: "gpt-4o-mini", apiKey: "k" }),
      callTextAi: async ({ prompt }) => {
        capturedPrompt = prompt;
        return {
          answers: [
            { id: "q-monthly", answer: "25k/月", suggestedProfileRef: "custom:monthly_exp", confidence: "high", reason: "简历推导" },
            { id: "q-neg", answer: "否", confidence: "INVALID", reason: "反向题干推断" },
          ],
        };
      },
    },
    "@/lib/resume-extract": { extractResumeContent: async () => ({}) },
    "@/lib/pdf-local-extract": { extractPdfTextFromFileUrl: async () => null },
  });

  const choices = [
    ...Array.from({ length: 70 }, (_, i) => ({ ref: `row:award:${i}:name`, label: `无关奖项${i}` })),
    { ref: "custom:monthly_exp", label: "期望月薪" },
  ];

  const res = await POST(
    new Request("http://localhost/api/desktop-browser/answer-questions", {
      method: "POST",
      body: JSON.stringify({
        resumeVersionId: "rv1",
        profileChoices: choices,
        questions: [
          { id: "q-city", label: "期望工作城市*", kind: "short" },
          { id: "q-monthly", label: "期望月薪", kind: "short", fieldKey: "k-monthly" },
          { id: "q-neg", label: "是否不接受调剂", kind: "choice", options: ["是", "否"] },
        ],
      }),
    })
  );
  const body = await res.json();
  assert.equal(res.status, 200, JSON.stringify(body));

  // q-city hit canonical memory "意向城市" -> "上海"
  const cityAns = body.answers.find((a) => a.id === "q-city");
  assert.equal(cityAns.answer, "上海");
  assert.equal(cityAns.reused, true);
  assert.equal(cityAns.remembered, true);
  assert.equal(cityAns.confidence, "high");
  assert.match(cityAns.reason, /语义记忆/);

  // q-monthly MUST NOT reuse "期望年薪" (30万/年) — must go to LLM with ranked custom:monthly_exp!
  const monthlyAns = body.answers.find((a) => a.id === "q-monthly");
  assert.equal(monthlyAns.answer, "25k/月");
  assert.equal(monthlyAns.reused, false);
  assert.equal(monthlyAns.suggestedProfileRef, "custom:monthly_exp");
  assert.equal(monthlyAns.confidence, "high");
  assert.match(capturedPrompt, /custom:monthly_exp\(期望月薪\)/);

  // q-neg MUST NOT reuse "是否接受调剂" ("是")!
  const negAns = body.answers.find((a) => a.id === "q-neg");
  assert.equal(negAns.answer, "否");
  assert.equal(negAns.reused, false);
  assert.equal(negAns.confidence, "high"); // exact option match clamps invalid LLM confidence to high

  // schemaSuggestions has calibrated confidence + reason
  assert.equal(body.schemaSuggestions.length, 1);
  assert.equal(body.schemaSuggestions[0].suggestedProfileRef, "custom:monthly_exp");
  assert.equal(body.schemaSuggestions[0].confidence, "high");
  assert.ok(typeof body.schemaSuggestions[0].reason === "string" && body.schemaSuggestions[0].reason.length > 0);
});

// ============================================================================
// 6. Extension bundle includes JobCompassSemantics with zero require()
// ============================================================================

test("Wave 1: buildExtension exposes self.JobCompassSemantics with zero require()", () => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "cp-ext-wave1-"));
  try {
    buildExtension(out);
    const bundled = fs.readFileSync(path.join(out, "lib/autofill-core.js"), "utf8");
    assert.doesNotMatch(bundled, /\brequire\(/);
    const worker = { self: {}, URL, URLSearchParams };
    worker.self = worker;
    vm.runInNewContext(bundled, worker);
    assert.equal(typeof worker.self.JobCompassSemantics.pickBestOption, "function");
    assert.equal(typeof worker.self.JobCompassSemantics.isPlaceholderValue, "function");
    assert.equal(typeof worker.self.JobCompassSemantics.hasNegationMismatch, "function");
    assert.equal(worker.self.JobCompassSemantics.hasNegationMismatch("全日制", "非全日制"), true);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }
});
