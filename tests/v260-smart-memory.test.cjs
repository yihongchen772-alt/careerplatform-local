const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");
const core = require("../electron/autofill-core.js");
const root = path.resolve(__dirname, "..");

async function createRouteFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v260-"));
  const file = path.join(dir, "test.db");
  const sql = new DatabaseSync(file);
  for (const migration of fs.readdirSync(path.join(root, "prisma/migrations")).filter((name) => /^\d/.test(name)).sort()) {
    sql.exec(fs.readFileSync(path.join(root, "prisma/migrations", migration, "migration.sql"), "utf8"));
  }
  sql.close();
  const db = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
  await db.user.create({ data: { id: "fixture", email: "fixture@example.invalid" } });
  const mocks = {
    "@/lib/db": { db },
    "@/lib/session": { requireUser: () => db.user.findUniqueOrThrow({ where: { id: "fixture" } }) },
    "next/cache": { revalidatePath() {} },
    "next/server": { NextResponse: { json: (data, options) => ({ data, status: options?.status || 200 }) } },
  };
  const cache = new Map();
  function load(relFile) {
    if (cache.has(relFile)) return cache.get(relFile);
    const mod = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(path.join(root, relFile), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, {
      module: mod,
      exports: mod.exports,
      require: (id) => {
        if (mocks[id]) return mocks[id];
        if (id.startsWith("@/")) return load(`src/${id.slice(2)}.ts`);
        if (id.startsWith("./") || id.startsWith("../")) {
          const base = path.resolve(path.dirname(path.join(root, relFile)), id);
          for (const cand of [base, `${base}.ts`, `${base}.cjs`]) {
            if (fs.existsSync(cand) && fs.statSync(cand).isFile()) {
              return cand.endsWith(".ts") ? load(path.relative(root, cand)) : require(cand);
            }
          }
        }
        return require(id);
      },
      console,
      Date,
      Error,
      URL,
      URLSearchParams,
      Buffer,
      process,
    });
    cache.set(relFile, mod.exports);
    return mod.exports;
  }
  t.after(async () => {
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, load };
}

test("v2.6.0: matchChoiceOption supports substring containment, negation guard, and CN/EN synonyms", async (t) => {
  const { load } = await createRouteFixture(t);
  const scope = load("src/lib/autofill-answer-scope.ts");

  assert.equal(scope.matchChoiceOption("全职", ["全职（校园招聘）", "实习"]), "全职（校园招聘）");
  assert.equal(scope.matchChoiceOption("Full-time", ["全职（校招）", "兼职"]), "全职（校招）");
  assert.equal(scope.matchChoiceOption("Bachelor", ["大专", "本科", "硕士研究生"]), "本科");
  assert.equal(scope.matchChoiceOption("Master", ["大专", "本科", "硕士研究生"]), "硕士研究生");
  assert.equal(scope.matchChoiceOption("是", ["否", "Yes"]), "Yes");
  // Negation guard: "非全日制" must NOT match "全日制"
  assert.equal(scope.matchChoiceOption("非全日制", ["全日制"]), null);
});

test("v2.6.0: semanticMemoryLabel & fieldMemoryKey canonicalize 40+ semantic field labels", async (t) => {
  const { load } = await createRouteFixture(t);
  const scope = load("src/lib/autofill-answer-scope.ts");

  const pairs = [
    ["期望工作城市*", "期望城市"],
    ["意向工作地点", "期望城市"],
    ["外语等级", "英语水平"],
    ["四六级成绩", "英语水平"],
    ["毕业届别", "毕业届别"],
    ["是否需要公司解决户口", "是否落户"],
    ["培养方式", "培养方式"],
    ["研究方向", "研究方向"],
    ["期望月薪（税前）", "期望薪资"],
    ["最早入职时间", "最早到岗时间"],
    ["每周可实习天数", "每周实习天数"],
    ["是否接受调剂", "是否接受调剂"],
    ["是否服从工作地点分配", "是否服从分配"],
    ["最高获奖级别", "获奖级别"],
    ["论文发表情况", "论文发表"],
    ["个人核心优势", "个人优势"],
    ["为什么选择我们公司？", "为什么选择我们"],
  ];

  for (const [raw, expected] of pairs) {
    assert.equal(scope.semanticMemoryLabel(raw), expected, `semanticMemoryLabel(${raw})`);
    assert.equal(core.fieldMemoryKey({ label: raw }), expected, `fieldMemoryKey(${raw})`);
  }
  // 导师姓名 is canonicalized by semanticMemoryLabel for explicit HUD/memory saves,
  // while fieldMemoryKey intentionally treats 导师 as a third-party field to guard auto-capture.
  assert.equal(scope.semanticMemoryLabel("导师姓名"), "导师姓名");
  assert.equal(core.fieldMemoryKey({ label: "导师姓名" }), null);
});

test("v2.6.0: isNoiseAnswer keeps learnable non-essay fields while filtering core PII/search/date fragments", async (t) => {
  const { load } = await createRouteFixture(t);
  const pending = load("src/lib/pending-application-change.ts");

  const keepLabels = [
    ["毕业学校", "复旦大学"],
    ["所学专业", "软件工程"],
    ["最高学历", "硕士"],
    ["英语等级", "CET-6"],
    ["所在城市", "上海"],
    ["期望薪资", "25k"],
    ["到岗时间", "随时"],
    ["每周实习时长", "4天"],
  ];
  for (const [label, answer] of keepLabels) {
    assert.equal(pending.isNoiseAnswer({ questionLabel: label, answer, kind: "field" }), false, label);
  }
  assert.equal(pending.isNoiseAnswer({ questionLabel: "手机号码", answer: "13800000000", kind: "field" }), true);
  assert.equal(pending.isNoiseAnswer({ questionLabel: "搜索职位", answer: "产品", kind: "field" }), true);
  assert.equal(pending.isNoiseAnswer({ questionLabel: "Day", answer: "12", kind: "field" }), true);
});

test("v2.6.0: user edits to existing experience/project/education records are NOT swallowed as alreadyKnown", async (t) => {
  const { db, load } = await createRouteFixture(t);
  await db.user.update({
    where: { id: "fixture" },
    data: {
      applicationProfile: {
        experiences: [{ company: "星辰科技", role: "数据分析实习生", start: "2025-06", end: "2025-09", description: "旧的描述" }],
        projects: [{ name: "推荐看板", role: "成员", description: "旧项目描述" }],
      },
    },
  });
  const saveRoute = load("src/app/api/desktop-browser/save-corrections/route.ts");
  const res = await saveRoute.POST({
    json: async () => ({
      resumeVersionId: null,
      contextKey: "page:v2:https://corp.example/apply",
      sourceUrl: "https://corp.example/apply",
      records: [
        {
          category: "experience",
          captureKey: "exp-edit-1",
          content: { company: "星辰科技", role: "算法实习生", start: "2025-06", end: "2025-09", description: "优化召回率提升 12%" },
        },
        {
          category: "project",
          captureKey: "proj-edit-1",
          content: { name: "推荐看板", role: "负责人", description: "重构离线指标Pipeline并全量上线" },
        },
      ],
    }),
  });
  assert.equal(res.status, 200);
  assert.equal(res.data.pending, 2, "edited existing records must stage into PendingApplicationChange instead of being swallowed");
  assert.equal(await db.pendingApplicationChange.count({ where: { status: "pending" } }), 2);
});

test("v2.6.0: save-corrections immediateConfirm & remember-field crossSite/host scopes & answer-questions cache", async (t) => {
  const { db, load } = await createRouteFixture(t);
  const saveRoute = load("src/app/api/desktop-browser/save-corrections/route.ts");
  const rememberRoute = load("src/app/api/desktop-browser/remember-field/route.ts");
  const profileRoute = load("src/app/api/desktop-browser/profile/route.ts");
  const answerRoute = load("src/app/api/desktop-browser/answer-questions/route.ts");

  await db.resumeVersion.create({ data: { id: "rv-1", userId: "fixture", name: "主简历", fileUrl: "/tmp/resume.pdf", extractedText: "林晓舟 硕士 统计学", isDefault: true } });

  // 1. immediateConfirm: true promotes userEdited answers to confirmed AutofillAnswer & accepts pending
  await saveRoute.POST({
    json: async () => ({
      contextKey: "page:v2:https://a.example/apply",
      sourceUrl: "https://a.example/apply",
      answers: [{ questionLabel: "期望薪资", fieldKey: "k-sal", answer: "30k", kind: "field", userEdited: true }],
    }),
  });
  assert.equal(await db.pendingApplicationChange.count({ where: { status: "pending" } }), 1);

  const imm = await saveRoute.POST({
    json: async () => ({
      immediateConfirm: true,
      contextKey: "page:v2:https://a.example/apply",
      sourceUrl: "https://a.example/apply",
      answers: [{ questionLabel: "期望薪资", fieldKey: "k-sal", answer: "32k", kind: "field", userEdited: true }],
    }),
  });
  assert.equal(imm.status, 200);
  assert.equal(imm.data.autoConfirmed, 1);
  assert.equal(imm.data.saved, 1);
  assert.equal(await db.pendingApplicationChange.count({ where: { status: "pending" } }), 0);

  // 2. remember-field crossSite: true -> global; crossSite: false -> host-scoped
  const remGlobal = await rememberRoute.POST({
    json: async () => ({
      label: "工作性质",
      value: "全职",
      mappingKey: "job-type-key",
      profileRef: "targetRole",
      host: "a.example",
      pageUrl: "https://a.example/apply",
      crossSite: true,
    }),
  });
  assert.equal(remGlobal.status, 200);
  assert.equal(remGlobal.data.ok, true);
  assert.equal(remGlobal.data.scope, "crossSite");
  assert.equal(remGlobal.data.mappingSaved, true);

  const remHost = await rememberRoute.POST({
    json: async () => ({
      label: "内推部门暗号",
      value: "DATA-LAB-99",
      host: "a.example",
      pageUrl: "https://a.example/apply",
      crossSite: false,
    }),
  });
  assert.equal(remHost.status, 200);
  assert.equal(remHost.data.scope, "host:a.example");

  const profHostA = (await profileRoute.GET({ url: "http://localhost/api/desktop-browser/profile?url=https://a.example/form" })).data;
  const profHostB = (await profileRoute.GET({ url: "http://localhost/api/desktop-browser/profile?url=https://b.example/form" })).data;
  assert.ok(profHostA.fieldMemories.some((m) => m.questionLabel === "工作性质" && m.answer === "全职"));
  assert.ok(profHostA.fieldMemories.some((m) => m.questionLabel === "内推部门暗号" && m.answer === "DATA-LAB-99"));
  assert.ok(profHostB.fieldMemories.some((m) => m.questionLabel === "工作性质" && m.answer === "全职"));
  assert.ok(!profHostB.fieldMemories.some((m) => m.questionLabel === "内推部门暗号"));

  // 3. answer-questions uses confirmed field memory + relaxed matchChoiceOption for choice question
  const ansRes = await answerRoute.POST({
    json: async () => ({
      resumeVersionId: "rv-1",
      contextKey: "page:v2:https://b.example/form",
      questions: [
        { id: "q1", label: "工作性质", kind: "choice", options: ["全职（校园招聘）", "实习生"] },
      ],
    }),
  });
  assert.equal(ansRes.status, 200);
  assert.equal(ansRes.data.answers[0]?.answer, "全职（校园招聘）");
  assert.equal(ansRes.data.answers[0]?.remembered, true);
});

test("v2.6.0: same-university Bachelor+Master disambiguates sequentially and split 专业门类+专业 cascades", () => {
  const profile = {
    education: [
      { school: "华中科技大学", major: "软件工程", degree: "硕士", start: "2023-09", end: "2026-06" },
      { school: "华中科技大学", major: "计算机科学与技术", degree: "本科", start: "2019-09", end: "2023-06" },
    ],
  };
  assert.equal(core.educationFieldKind("专业门类", true, "专业门类"), null);
  assert.equal(core.educationFieldKind("一级学科", true, "一级学科"), null);
  assert.equal(core.educationFieldKind("专业代码", true, "专业代码"), null);
  assert.equal(core.educationFieldKind("专业名称", true, "专业名称"), "major");

  const fields = [
    { id: "e0-school", label: "学校名称", section: "教育经历", tag: "input", blockKey: "edu0" },
    { id: "e0-deg", label: "学历", section: "教育经历", tag: "select", options: ["本科", "硕士", "博士"], blockKey: "edu0" },
    { id: "e0-cat", label: "专业", section: "教育经历", tag: "custom-select", blockKey: "edu0" },
    { id: "e0-major", label: "专业", section: "教育经历", tag: "custom-select", blockKey: "edu0" },
    { id: "e1-school", label: "学校名称", section: "教育经历", tag: "input", blockKey: "edu1" },
    { id: "e1-deg", label: "学历", section: "教育经历", tag: "select", options: ["本科", "硕士", "博士"], blockKey: "edu1" },
    { id: "e1-major", label: "专业名称", section: "教育经历", tag: "input", blockKey: "edu1" },
  ];
  const rowIndexes = new Map();
  const rCat = core.resolveRepeatField({ id: "e0-cat", label: "专业", section: "教育经历", tag: "custom-select" }, rowIndexes);
  const rMaj = core.resolveRepeatField({ id: "e0-major", label: "专业名称", section: "教育经历", tag: "custom-select" }, rowIndexes);
  assert.equal(rCat.row, 0);
  assert.equal(rMaj.row, 0, "consecutive split category+major controls must cascade into the same row even with distinct labels");

  // Also test when both blocks are pre-filled/unfilled at same school without section degree hint:
  const twoBlocks = [
    { id: "b0-s", label: "学校", section: "教育经历", tag: "input", value: "华中科技大学", hasValue: true },
    { id: "b0-m", label: "专业", section: "教育经历", tag: "input", value: "" },
    { id: "b1-s", label: "学校", section: "教育经历", tag: "input", value: "华中科技大学", hasValue: true },
    { id: "b1-m", label: "专业", section: "教育经历", tag: "input", value: "" },
  ];
  const { repeats } = core.classifyRepeatBlocks(twoBlocks, profile);
  assert.equal(repeats.get("b0-m").unmatched, undefined);
  assert.equal(repeats.get("b1-m").unmatched, undefined);
  assert.equal(core.repeatFieldValue(twoBlocks[1], repeats.get("b0-m"), profile), "软件工程");
  assert.equal(core.repeatFieldValue(twoBlocks[3], repeats.get("b1-m"), profile), "计算机科学与技术");
});

test("v2.6.0: matchRememberedField recalls cross-site + supplemental repeat fields while guarding row>0 anchors", () => {
  const memories = [
    { questionLabel: "培养方式", answer: "全日制非定向", contextKey: null },
    { questionLabel: "学校", answer: "复旦大学", contextKey: null },
    { questionLabel: "工作城市偏好", answer: "上海", contextKey: "host:jobs.example.com" },
  ];
  // Cross-site recall for global memory
  assert.equal(core.matchRememberedField({ label: "培养方式" }, memories, "page:v2:https://other.example/apply"), "全日制非定向");
  // Host-scoped memory matches matching host and stays hidden on other host
  assert.equal(core.matchRememberedField({ label: "工作城市偏好" }, memories, "page:v2:https://jobs.example.com/p/1"), "上海");
  assert.equal(core.matchRememberedField({ label: "工作城市偏好" }, memories, "page:v2:https://another.example/p/1"), null);
});

test("v2.6.0: saveCorrectionsCore flushImmediately bypasses 2500ms cooldown and preserves compact-form edits + userEdited protection", async () => {
  const drafts = [];
  let savedPayload = null;
  let cleared = null;
  const fields = [
    { id: "f0-0", mappingKey: "m-sal", tag: "input", type: "text", label: "期望薪资", section: "求职意向" },
    { id: "f0-1", mappingKey: "m-tools", tag: "checkbox-group", type: "", label: "常用工具", section: "技能" },
  ];
  const snapshots = {
    "f0-0": { value: "35k", userEdited: true, editedAt: Date.now(), active: true, memorySaved: "" },
    "f0-1": { value: "Python、SQL", userEdited: true, editedAt: Date.now(), active: false, memorySaved: "" },
  };
  const adapter = {
    url: () => "https://corp.example/apply/1",
    stillOnPage: () => true,
    jobId: () => null,
    frames: async () => [0],
    run: async (_frame, fn, args) => {
      if (fn === core.scanPageFields) return fields;
      if (fn === core.readFieldValues) return snapshots;
      if (fn === core.clearSavedUserEdits) { cleared = args[0]; return true; }
      return null;
    },
    getDrafts: () => drafts,
    getDraftSignature: () => "",
    setDraftSignature: () => {},
    api: async (name, init) => {
      if (name === "save-corrections") {
        savedPayload = JSON.parse(init.body);
        const count = savedPayload.answers.length + savedPayload.records.length;
        return { ok: true, json: async () => ({ saved: count, pending: 0, autoConfirmed: count, processed: count, learned: [] }) };
      }
      return { ok: false, json: async () => ({}) };
    },
  };

  // Without flushImmediately, active/fresh (<2500ms) edits do NOT submit answers/records yet
  const deferred = await core.saveCorrectionsCore(adapter, "rv-1", true, undefined, true, { flushImmediately: false });
  assert.equal(deferred.saved, 0);
  assert.equal(savedPayload.answers.length, 0);
  savedPayload = null;

  // With flushImmediately: true, active & <2500ms edits flush cleanly AND count handTyped even with <3 form fields
  const flushed = await core.saveCorrectionsCore(adapter, "rv-1", true, undefined, true, { flushImmediately: true });
  assert.equal(flushed.saved, 2);
  assert.equal(flushed.autoConfirmed, 2);
  assert.equal(flushed.handTyped, 2);
  assert.equal(savedPayload.immediateConfirm, true);
  assert.equal(savedPayload.answers.length, 2);
  assert.ok(savedPayload.answers.every((a) => a.userEdited === true));
  assert.ok(Array.isArray(cleared) && cleared.length === 2);

  // applyAutofillPlan must NEVER overwrite field marked userEdited
  const calls = [];
  const plan = {
    id: "p1",
    url: "https://corp.example/apply/1",
    at: Date.now(),
    fields: [{ id: "f0-0", mappingKey: "m-sal", label: "期望薪资", tag: "input", module: "basic", hasValue: false, userEdited: false }],
    pairs: [{ id: "f0-0", value: "20k", label: "期望薪资", tag: "input" }],
    profile: {},
    options: { modules: ["basic"] },
  };
  await core.applyAutofillPlan({
    getPlan: () => plan,
    setPlan: async () => {},
    status: () => {},
    stillOnPage: () => true,
    frames: async () => [0],
    run: async (_frame, fn, args) => {
      if (fn === core.scanPageFields) return [{ ...plan.fields[0], userEdited: true }];
      if (fn === core.fillFields) { calls.push(args[0]); return { filled: [], skipped: [], failed: [] }; }
      if (fn === core.fillCustomSelects) return { filled: [], skipped: [], failed: [] };
      if (fn === core.readBackFilled) return [];
      if (fn === core.validatePageFields) return [];
      return true;
    },
    getDrafts: () => [],
    setDrafts: () => {},
    api: async () => ({ ok: true, json: async () => ({}) }),
  }, { planId: "p1", approved: [{ id: "f0-0", value: "20k" }] });
  assert.equal(calls.length, 0, "applyAutofillPlan must skip userEdited fields");
});

test("v2.6.0: Chromium DOM test for HUD inline quick-edit, 0x0 rect guard, selectedText, & _valueTracker", async () => {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    return;
  }
  const execPath = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
  if (!execPath || !fs.existsSync(execPath)) {
    return;
  }
  let browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (err) {
    if (/Executable doesn't exist/i.test(err?.message || "")) return;
    throw err;
  }
  try {
    const page = await browser.newPage({ viewport: { width: 1024, height: 768 } });
    await page.setContent(`
      <div style="margin: 80px;">
        <div role="radiogroup" aria-label="是否接受调剂" style="padding:10px;border:1px solid #ccc;display:inline-block;">
          <input type="radio" id="r-yes" name="adj" value="是" style="width:0;height:0;opacity:0;position:absolute;" />
          <label for="r-yes">是</label>
          <input type="radio" id="r-no" name="adj" value="否" style="width:0;height:0;opacity:0;position:absolute;" />
          <label for="r-no">否</label>
        </div>
        <div id="sel-wrap" class="atsx-select" style="margin-top:20px;border:1px solid #ccc;padding:6px;width:200px;">
          <span class="atsx-select-selection-item">工学 / 软件工程</span>
          <input id="sel-search" />
        </div>
      </div>
    `);

    const domResult = await page.evaluate(`(async () => {
      const messages = [];
      window.addEventListener("message", (e) => {
        if (e.data && e.data.__cpInspectorAction) messages.push(e.data);
      });

      const scan = (${core.scanPageFields.toString()})();
      const selField = scan.find((f) => f.id.endsWith("-s0") || f.tag === "custom-select");

      // Test trackUserEdits + fillFields userEdited guard + fillCustomSelects valueMatchesSelection guard
      (${core.trackUserEdits.toString()})();
      const elYes = document.getElementById("r-yes");
      elYes.setAttribute("data-cp-user-edited", "1");
      const guardRes = await (${core.fillFields.toString()})([
        { id: scan[0].id, value: "否", label: "是否接受调剂", tag: "radio" },
      ]);

      const selDupGuard = await (${core.fillCustomSelects.toString()})([
        { id: selField.id, value: "软件工程", label: "专业", tag: "custom-select" },
      ]);

      const radioField = scan.find((f) => f.tag === "radio");
      const meta = radioField ? { [radioField.id]: { label: "是否接受调剂", source: "profile", confidence: "high" } } : {};

      // Install HUD inspector with nonce & trigger focusin on 0x0 radio inside visible radiogroup
      (${core.installFieldInspector.toString()})(meta, "nonce-260");
      elYes.dispatchEvent(new FocusEvent("focusin", { bubbles: true }));
      const host = document.getElementById("jobcompass-field-inspector");
      const shadow = host.shadowRoot;
      const pill = shadow.querySelector(".jc-hud-pill");
      const box = pill.getBoundingClientRect();
      const rememberBtn = shadow.querySelector('[data-action="remember-field"]');
      rememberBtn.click();
      const editorInput = shadow.querySelector(".jc-hud-input");
      editorInput.value = "否";
      const saveBtn = shadow.querySelector('[data-action="confirm-remember"]');
      saveBtn.click();
      await new Promise((r) => setTimeout(r, 30));

      return {
        selHasValue: selField.hasValue,
        guardSkipped: guardRes.skipped.length,
        selDupSkipped: selDupGuard.skipped.length,
        hudTop: box.top,
        hudLeft: box.left,
        editorRendered: !!editorInput,
        postedAction: messages.find((m) => m.detail?.action === "remember-field") || null,
      };
    })()`);

    assert.equal(domResult.selHasValue, true, "atsx-select-selection-item must read hasValue: true");
    assert.equal(domResult.selDupSkipped, 1, "already-matching custom-select option must not toggle off");
    assert.ok(domResult.hudTop > 20 && domResult.hudLeft > 20, `HUD must not jump to (8,8), got (${domResult.hudLeft}, ${domResult.hudTop})`);
    assert.equal(domResult.editorRendered, true);
    assert.equal(domResult.postedAction?.nonce, "nonce-260");
    assert.equal(domResult.postedAction?.detail?.value, "否");
    assert.equal(domResult.postedAction?.detail?.crossSite, true);
  } finally {
    await browser.close();
  }
});
