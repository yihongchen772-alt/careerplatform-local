const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

function loadAutofillCore() {
  const source = fs.readFileSync(path.join(__dirname, "../electron/autofill-core.js"), "utf8");
  const context = {
    module: { exports: {} },
    exports: {},
    console,
    Date,
    Math,
    URL,
    URLSearchParams,
    Set,
    Map,
    RegExp,
    Array,
    Object,
    String,
    Number,
    Boolean,
    JSON,
    Promise,
    Error,
    setTimeout,
    clearTimeout,
  };
  vm.createContext(context);
  vm.runInContext(source, context);
  return context.module.exports;
}

const SYNTHETIC_PROFILE = {
  name: "林测试",
  gender: "女",
  birthDate: "2002-05-15",
  phone: "13800138000",
  email: "test.lin@example.com",
  idType: "居民身份证",
  idNumber: "440300200205151234",
  currentCity: "深圳市",
  preferredCities: "深圳市",
  emergencyName: "林建国",
  emergencyPhone: "13900139000",
  emergencyRelation: "父亲",
  education: [
    {
      school: "中山大学",
      degree: "硕士",
      major: "人力资源管理",
      studyForm: "全日制",
      start: "2024-09",
      end: "2027-06",
      college: "管理学院",
      location: "广东省广州市",
    },
    {
      school: "暨南大学",
      degree: "本科",
      major: "工商管理",
      studyForm: "全日制",
      start: "2020-09",
      end: "2024-06",
      department: "商学院",
      location: "广东省广州市",
    },
  ],
  experiences: [
    {
      company: "星海科技有限公司",
      role: "人力资源实习生",
      start: "2025-07",
      end: "2025-10",
      city: "杭州市",
      description: "负责校招简历筛选与面试安排。",
    },
  ],
  projects: [
    { name: "校园雇主品牌项目", role: "负责人", start: "2025-03", end: "2025-06", description: "策划高校宣讲会。" },
    { name: "人才画像调研项目", role: "核心成员", start: "2024-10", end: "2025-01", description: "开展校招数据分析。" },
    { name: "薪酬结构优化项目", role: "数据分析", start: "2024-03", end: "2024-06", description: "建立薪酬对标模型。" },
  ],
  certificates: [
    { name: "大学英语六级证书", date: "2024-06", description: "成绩 580 分。" },
  ],
  skills: [
    { name: "Excel", level: "精通" },
    { name: "ChatGPT", level: "熟练" },
  ],
};

test("v2.3.0 precision rules: residual real-sample fields match accurately without hallucination", () => {
  const core = loadAutofillCore();
  const rowIndexes = new Map();

  // 1. 教育：学院/所在院系双向兼容 + 学校所在地不混用现居地 + 是否为第一学历精准判断
  const edu1School = { id: "e1", tag: "input", type: "text", section: "教育信息1", label: "学校名称" };
  const edu1Dept = { id: "e2", tag: "input", type: "text", section: "教育信息1", label: "所在院系/研究所" };
  const edu1Loc = { id: "e3", tag: "custom-select", section: "教育信息1", label: "学校所在地" };
  const edu1First = { id: "e4", tag: "custom-select", section: "教育信息1", label: "是否为第一学历", options: ["是", "否"] };
  assert.equal(core.matchBasicField(edu1School, SYNTHETIC_PROFILE, rowIndexes), "中山大学");
  assert.equal(core.matchBasicField(edu1Dept, SYNTHETIC_PROFILE, rowIndexes), "管理学院");
  assert.equal(core.matchBasicField(edu1Loc, SYNTHETIC_PROFILE, rowIndexes), "广东省广州市");
  assert.equal(core.matchBasicField(edu1First, SYNTHETIC_PROFILE, rowIndexes), "否");

  const edu2School = { id: "e5", tag: "input", type: "text", section: "教育信息2", label: "学校名称" };
  const edu2First = { id: "e6", tag: "custom-select", section: "教育信息2", label: "是否为第一学历", options: ["是", "否"] };
  assert.equal(core.matchBasicField(edu2School, SYNTHETIC_PROFILE, rowIndexes), "暨南大学");
  assert.equal(core.matchBasicField(edu2First, SYNTHETIC_PROFILE, rowIndexes), "是");

  // 无学校所在地时不乱填现居地
  const noLocProfile = { ...SYNTHETIC_PROFILE, education: [{ school: "测试大学", degree: "本科", major: "计算机" }] };
  assert.equal(core.matchBasicField({ id: "e7", tag: "custom-select", section: "教育信息1", label: "学校所在地" }, noLocProfile, new Map()), null);

  // 2. 是否已取得本科/专科毕业证书
  const certGrad = { id: "g1", tag: "custom-select", label: "是否已取得本科/专科毕业证书", options: ["是", "否"] };
  assert.equal(core.matchBasicField(certGrad, SYNTHETIC_PROFILE, rowIndexes), "是");

  // 3. 工作城市读 experience.city，不乱用 currentCity；最近公司兜底 experiences[0].company
  const expCity = { id: "w1", tag: "input", type: "text", section: "工作经历添加", label: "工作城市" };
  assert.equal(core.matchBasicField(expCity, SYNTHETIC_PROFILE, rowIndexes), "杭州市");
  const latestCo = { id: "w2", tag: "input", type: "text", section: "个人信息", label: "最近公司" };
  assert.equal(core.matchBasicField(latestCo, SYNTHETIC_PROFILE, rowIndexes), "星海科技有限公司");

  // 4. 51job 务必填写此项（全证件选项）精准匹配
  const idSelect = { id: "id1", tag: "select", section: "基本信息", label: "务必填写此项", options: ["国内身份证或护照（含港澳台）", "国外身份证"] };
  assert.equal(core.savedExplicitPersonalValue(idSelect, SYNTHETIC_PROFILE)?.value, "国内身份证或护照（含港澳台）");

  // 5. 证书区块精准填充
  const certRows = new Map();
  assert.equal(core.matchBasicField({ id: "c1", tag: "input", type: "text", section: "证书", label: "证书名称" }, SYNTHETIC_PROFILE, certRows), "大学英语六级证书");
  assert.equal(core.matchBasicField({ id: "c2", tag: "custom-select", section: "证书", label: "获得时间" }, SYNTHETIC_PROFILE, certRows), "2024-06");
  assert.equal(core.matchBasicField({ id: "c3", tag: "textarea", section: "证书", label: "证书描述" }, SYNTHETIC_PROFILE, certRows), "成绩 580 分。");

  // 6. 软件工具技能分类：只填真实存在的类别，缺失类别（设计软件）留空绝不编造
  const skillRows = new Map();
  assert.equal(core.matchBasicField({ id: "s1", tag: "input", type: "text", label: "办公软件名称" }, SYNTHETIC_PROFILE, skillRows), "Excel");
  assert.equal(core.matchBasicField({ id: "s2", tag: "custom-select", label: "办公软件掌握程度", options: ["了解", "熟练", "精通"] }, SYNTHETIC_PROFILE, skillRows), "精通");
  assert.equal(core.matchBasicField({ id: "s3", tag: "input", type: "text", label: "AI工具名称" }, SYNTHETIC_PROFILE, skillRows), "ChatGPT");
  assert.equal(core.matchBasicField({ id: "s4", tag: "input", type: "text", label: "设计软件名称" }, SYNTHETIC_PROFILE, skillRows), null);

  // 7. 独立「关系」紧跟「紧急联系人」时精准填入 emergencyRelation
  const tpRows = new Map();
  assert.equal(core.savedThirdPartyValue({ id: "t1", section: "紧急联系人", label: "紧急联系人" }, SYNTHETIC_PROFILE, tpRows), "林建国");
  assert.equal(core.savedThirdPartyValue({ id: "t2", section: "", label: "关系" }, SYNTHETIC_PROFILE, tpRows), "父亲");
});

test("v2.3.0 multi-block silent auto-expand: clicks '+ 添加项目经历' silently to fill all 3 projects", async () => {
  const core = loadAutofillCore();
  let projectBlocks = 1;
  const filledValues = new Map();
  let addClicks = 0;

  const buildFields = () => {
    const list = [];
    for (let i = 0; i < projectBlocks; i++) {
      const nameId = `f0-f${i * 2 + 1}`;
      const roleId = `f0-f${i * 2 + 2}`;
      list.push({
        id: nameId,
        mappingKey: `proj-${i}-name`,
        resultKey: filledValues.has(nameId) ? `rk-${nameId}` : "",
        tag: "input",
        type: "text",
        section: "项目经历",
        blockKey: `proj-block-${i}`,
        label: "项目名称",
        hasValue: filledValues.has(nameId),
        userEdited: false,
      });
      list.push({
        id: roleId,
        mappingKey: `proj-${i}-role`,
        resultKey: filledValues.has(roleId) ? `rk-${roleId}` : "",
        tag: "input",
        type: "text",
        section: "项目经历",
        blockKey: `proj-block-${i}`,
        label: "担任角色",
        hasValue: filledValues.has(roleId),
        userEdited: false,
      });
    }
    return list;
  };

  const statuses = [];
  const adapter = {
    url: () => "https://jobs.example.com/apply",
    stillOnPage: () => true,
    status: (s) => statuses.push(s),
    frames: async () => [{ id: "main" }],
    api: async (endpoint) => {
      if (endpoint.startsWith("profile")) {
        return { ok: true, json: async () => SYNTHETIC_PROFILE };
      }
      return { ok: true, json: async () => ({ answers: [] }) };
    },
    run: async (_frame, fn, args = []) => {
      if (fn.name === "scanPageFields") return buildFields();
      if (fn.name === "readPageText") return "项目经历";
      if (fn.name === "fillFields") {
        const pairs = args[0] || [];
        const filled = [];
        for (const p of pairs) {
          filledValues.set(p.id, p.value);
          filled.push(p.id);
        }
        return { filled, failed: [], skipped: [], missing: [], reasons: {} };
      }
      if (fn.name === "fillCustomSelects") return { filled: [], failed: [], skipped: [], options: {}, failedOptions: {}, missing: [] };
      if (fn.name === "validatePageFields") return [];
      if (fn.name === "clickAddBlock") {
        const [group, dryRun] = args;
        if (group !== "project") return dryRun ? { found: false } : { clicked: false };
        if (dryRun) return { found: true };
        addClicks++;
        projectBlocks++;
        return { clicked: true, text: "+ 添加项目经历", modal: false };
      }
      return null;
    },
    uploadResume: async () => 0,
    getDrafts: () => [],
    setDrafts: () => {},
  };

  const result = await core.runAutofillCore(adapter, "", { expandBlocks: true, modules: ["project"] });
  assert.equal(result.phase, "done");
  assert.equal(addClicks, 2, "Should silently click '+ 添加项目经历' twice to match 3 saved projects");
  assert.equal(projectBlocks, 3);
  assert.equal(result.summary.addedBlocks, 2);
  assert.equal(filledValues.get("f0-f1"), "校园雇主品牌项目");
  assert.equal(filledValues.get("f0-f3"), "人才画像调研项目");
  assert.equal(filledValues.get("f0-f5"), "薪酬结构优化项目");
});

test("v2.3.0 multi-pass auto-reconcile: fills cascading 2nd and 3rd pass conditional fields safely", async () => {
  const core = loadAutofillCore();
  const filledValues = new Map();

  const buildFields = () => {
    const list = [
      {
        id: "f0-f1",
        mappingKey: "k-name",
        resultKey: filledValues.has("f0-f1") ? "rk-1" : "",
        tag: "input",
        type: "text",
        section: "基本信息",
        label: "姓名",
        hasValue: filledValues.has("f0-f1"),
        userEdited: false,
      },
    ];
    // Pass 1 filled 姓名 -> reveals 手机号码
    if (filledValues.has("f0-f1")) {
      list.push({
        id: "f0-f2",
        mappingKey: "k-phone",
        resultKey: filledValues.has("f0-f2") ? "rk-2" : "",
        tag: "input",
        type: "text",
        section: "基本信息",
        label: "手机号码",
        hasValue: filledValues.has("f0-f2"),
        userEdited: false,
      });
    }
    // Pass 2 filled 手机号码 -> reveals 邮箱
    if (filledValues.has("f0-f2")) {
      list.push({
        id: "f0-f3",
        mappingKey: "k-email",
        resultKey: filledValues.has("f0-f3") ? "rk-3" : "",
        tag: "input",
        type: "text",
        section: "基本信息",
        label: "邮箱",
        hasValue: filledValues.has("f0-f3"),
        userEdited: false,
      });
    }
    return list;
  };

  const adapter = {
    url: () => "https://jobs.example.com/cascade",
    stillOnPage: () => true,
    status: () => {},
    frames: async () => [{ id: "main" }],
    api: async (endpoint) => {
      if (endpoint.startsWith("profile")) return { ok: true, json: async () => SYNTHETIC_PROFILE };
      return { ok: true, json: async () => ({ answers: [] }) };
    },
    run: async (_frame, fn, args = []) => {
      if (fn.name === "scanPageFields") return buildFields();
      if (fn.name === "readPageText") return "基本信息";
      if (fn.name === "fillFields") {
        const filled = [];
        for (const p of args[0] || []) {
          filledValues.set(p.id, p.value);
          filled.push(p.id);
        }
        return { filled, failed: [], skipped: [], missing: [], reasons: {} };
      }
      if (fn.name === "fillCustomSelects") return { filled: [], failed: [], skipped: [], options: {}, failedOptions: {}, missing: [] };
      if (fn.name === "validatePageFields") return [];
      return null;
    },
    uploadResume: async () => 0,
    getDrafts: () => [],
    setDrafts: () => {},
  };

  const result = await core.runAutofillCore(adapter, "", { expandBlocks: false, modules: ["basic"] });
  assert.equal(result.phase, "done");
  assert.equal(filledValues.get("f0-f1"), "林测试");
  assert.equal(filledValues.get("f0-f2"), "13800138000");
  assert.equal(filledValues.get("f0-f3"), "test.lin@example.com");
  assert.equal(result.summary.dynamicFilled, 2);
  assert.equal(result.summary.filled, 3);
});

test("v2.3.0 browser integration & Xiaoou guardrails contract check", () => {
  const browserViewSrc = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  const preloadSrc = fs.readFileSync(path.join(__dirname, "../electron/preload.js"), "utf8");
  const embeddedSrc = fs.readFileSync(path.join(__dirname, "../src/components/browser/embedded-browser.tsx"), "utf8");
  const answerRouteSrc = fs.readFileSync(path.join(__dirname, "../src/app/api/desktop-browser/answer-questions/route.ts"), "utf8");
  const agentRouteSrc = fs.readFileSync(path.join(__dirname, "../src/app/api/agent/route.ts"), "utf8");
  const coreSrc = fs.readFileSync(path.join(__dirname, "../electron/autofill-core.js"), "utf8");

  assert.match(browserViewSrc, /expandBlocks:\s*options\?\.expandBlocks\s*!==\s*false/, "browser:autofill should default expandBlocks to true");
  assert.match(browserViewSrc, /browser:locate-unfilled/, "browser-view should expose browser:locate-unfilled IPC");
  assert.match(preloadSrc, /locateUnfilled:/, "preload should expose locateUnfilled");
  assert.match(embeddedSrc, /定位未填项/, "embedded-browser should provide 定位未填项 button");
  assert.match(embeddedSrc, /让小欧帮填剩余项/, "embedded-browser should provide 让小欧帮填剩余项 button");
  assert.match(embeddedSrc, /动态补填/, "embedded-browser should display dynamicFilled badge");
  assert.match(answerRouteSrc, /严禁编造或猜测/, "answer-questions prompt should enforce strict no-hallucination guardrail");
  assert.match(agentRouteSrc, /严格事实与精准红线/, "Xiaoou agent prompt should enforce strict factual guardrail");
  assert.match(coreSrc, /LOADING_OR_EMPTY_OPT/, "fillCustomSelects should filter async loading/empty options");
  assert.match(coreSrc, /function highlightUnfilledFields/, "autofill-core should export highlightUnfilledFields");
});
