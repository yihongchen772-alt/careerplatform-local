// v3.3.1: what a batch of real 网申 (顺丰式「请输入内容」、Moka、北森 zhiye) got wrong, rebuilt with
// made-up data. Every school, company and answer here is invented.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const core = require("../electron/autofill-core.js");
const root = path.resolve(__dirname, "..");
const plain = (value) => JSON.parse(JSON.stringify(value));

function loadTs(file, mocks = {}) {
  const cache = new Map();
  const load = (rel) => {
    if (cache.has(rel)) return cache.get(rel);
    const mod = { exports: {} };
    cache.set(rel, mod.exports);
    const source = ts.transpileModule(fs.readFileSync(path.join(root, rel), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
    vm.runInNewContext(source, { module: mod, exports: mod.exports, require: (id) => {
      if (mocks[id]) return mocks[id];
      if (id.startsWith("@/")) return load(`src/${id.slice(2)}.ts`);
      if (id.startsWith("./") || id.startsWith("../")) {
        const base = path.resolve(path.dirname(path.join(root, rel)), id);
        for (const cand of [base, `${base}.ts`, `${base}.cjs`]) {
          if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand.endsWith(".ts") ? load(path.relative(root, cand)) : require(cand);
        }
      }
      return require(id);
    }, console, Date, URL, URLSearchParams });
    cache.set(rel, mod.exports);
    return mod.exports;
  };
  return load(file);
}

const field = (label, extra = {}) => ({ id: `f${Math.random().toString(36).slice(2, 8)}`, tag: "input", type: "text", label, placeholder: "", name: "", section: "", ...extra });

test("「请输入内容」 in every box of a 实习 row is no hint: 工作单位 / 职务 / 时间 keep their own kinds", () => {
  const rows = new Map();
  const block = { section: "实习经历", blockKey: "experience:one", placeholder: "请输入内容" };
  const kinds = ["工作单位", "职务", "开始时间", "结束时间", "实习描述"].map((label) => core.resolveRepeatField(field(label, { ...block, tag: label === "工作单位" || label === "实习描述" ? "textarea" : "input" }), rows)?.kind);
  assert.deepEqual(kinds, ["company", "role", "start", "end", "description"]);
  // A placeholder that does say something still counts.
  assert.equal(core.resolveRepeatField(field("内容", { section: "实习经历", placeholder: "请描述你的工作内容" }), new Map())?.kind, "description");
});

test("a school saved with its tags and college: the school alone, the college in 学院, 交换 rows after the degrees", () => {
  const rows = plain(core.educationRows({ education: [
    { school: "青禾大学（985）化学工程学院", degree: "硕士", start: "2024-09", end: "2027-06" },
    { school: "英国北岸大学", degree: "其他", major: "交换学习", start: "2023-02", end: "2023-06" },
    { school: "南湾大学(211) 电气工程学院", degree: "本科", start: "2020-09", end: "2024-06" },
  ] }));
  assert.deepEqual(rows.map((row) => [row.school, row.department || "", row.degree]), [
    ["青禾大学", "化学工程学院", "硕士"],
    ["南湾大学", "电气工程学院", "本科"],
    ["英国北岸大学", "", "其他"],
  ]);
  // Names that only look split stay whole: no tag, no space between school and college.
  for (const name of ["浙江大学城市学院", "中国科学院大学", "哈尔滨工业大学（深圳）", "上海交通大学医学院"]) {
    assert.equal(core.educationRows({ education: [{ school: name, degree: "本科" }] })[0].school, name);
  }
  assert.equal(core.educationRows({ education: [{ school: "青禾大学985", degree: "本科" }] })[0].school, "青禾大学");
  // A row whose degree can't be read and isn't an exchange keeps the user's own order.
  const mixed = core.educationRows({ education: [{ school: "甲大学", degree: "硕士" }, { school: "乙学院", degree: "Diploma" }, { school: "丙大学", degree: "本科" }] });
  assert.deepEqual(mixed.map((row) => row.school), ["甲大学", "乙学院", "丙大学"]);
});

test("编程语言 is a skill, 认证类型 is the language row's exam, 学院／系 is the college, 校园工作经历 is campus", () => {
  const rows = new Map();
  const program = core.resolveRepeatField(field("编程语言名称", { section: "编程语言能力添加", tag: "custom-select" }), rows);
  const level = core.resolveRepeatField(field("掌握程度", { section: "编程语言能力添加", tag: "custom-select" }), rows);
  const kind = core.resolveRepeatField(field("语言种类", { section: "外语能力添加", tag: "custom-select" }), rows);
  const exam = core.resolveRepeatField(field("认证类型", { section: "外语能力添加" }), rows);
  assert.deepEqual([program?.group, program?.kind, level?.group], ["skill", "name", "skill"]);
  assert.deepEqual([kind?.group, exam?.group, exam?.kind, exam?.row], ["language", "language", "name", 0]);
  assert.equal(core.resolveRepeatField(field("学院／系", { section: "教育经历" }), new Map())?.kind, "department");
  const campus = core.resolveRepeatField(field("校园工作经历描述及成果", { section: "校园工作经历描述及成果", tag: "textarea" }), new Map());
  assert.deepEqual([campus?.group, campus?.kind], ["campus", "summary"]);
  // 「学历类型（校招）」 asks 统招 / 全日制, never 硕士; 基本信息's 学习形式 is no school box.
  assert.equal(core.resolveRepeatField(field("学历类型（校招）", { section: "教育经历", tag: "custom-select" }), new Map()), null);
  assert.equal(core.resolveRepeatField(field("学习形式", { section: "个人信息", tag: "custom-select", placeholder: "全国普通高等院校全日制" }), new Map()), null);
  // The programming row comes from the skills that are programming languages.
  const skills = { skills: [{ name: "Excel", level: "精通" }, { name: "Python", level: "熟练" }] };
  assert.equal(core.repeatFieldValue(field("编程语言名称", { section: "编程语言能力添加" }), { group: "skill", kind: "name", row: 0 }, skills), "Python");
  assert.equal(core.repeatFieldValue(field("技能名称", { section: "专业技能" }), { group: "skill", kind: "name", row: 0 }, skills), "Excel");
});

test("basic boxes the forms asked: 出生国家、永久居留权国家、院校所在城市、是否有项目经验、英语等级成绩、手机区号", () => {
  const profile = { phone: "13812345678", ethnicity: "汉族", politics: "共青团员", english: "CET-6", languages: [{ name: "CET-6", language: "英语", score: "560" }],
    projects: [{ name: "校园能耗看板" }], experiences: [{ company: "某某科技" }], awards: [],
    education: [{ school: "复旦大学（985）管理学院", degree: "硕士" }, { school: "同济大学", degree: "本科" }] };
  assert.equal(core.matchFlatField(field("出生国家"), profile), "中国");
  assert.equal(core.matchFlatField(field("以上哪个是您最近取得的永久居留权国家"), profile), "中国");
  assert.equal(core.matchFlatField(field("最高学历院校所在城市"), profile), "上海");
  assert.equal(core.matchFlatField(field("本科院校所在城市"), profile), "上海");
  assert.equal(core.matchFlatField(field("是否有项目经验", { tag: "select", options: ["是", "否"] }), profile), "是");
  assert.equal(core.matchFlatField(field("是否有实习经历", { tag: "select", options: ["是", "否"] }), profile), "是");
  assert.equal(core.matchFlatField(field("是否有获奖经历", { tag: "select", options: ["是", "否"] }), profile), "否");
  assert.equal(core.matchFlatField(field("是否有学生干部经历", { tag: "select", options: ["是", "否"] }), { ...profile, campus: [{ name: "学生会", role: "部长" }] }), "是");
  assert.equal(core.matchFlatField(field("英语等级成绩"), profile), "CET-6 560");
  assert.equal(core.matchFlatField(field("外语等级-成绩", { section: "外语能力" }), profile), "CET-6 560");
  assert.equal(core.matchFlatField(field("手机号码", { tag: "custom-select" }), profile), "+86");
  assert.equal(core.matchFlatField(field("手机号码"), profile), "13812345678");
  assert.equal(core.matchFlatField(field("手机号码", { tag: "custom-select", options: ["+86", "+852", "+1"] }), profile), "+86");
  assert.equal(core.matchFlatField(field("手机号码归属地", { tag: "custom-select" }), profile), null);
  assert.equal(core.matchFlatField(field("手机运营商", { tag: "custom-select" }), profile), null);
});

test("dropdown spellings: a salary range with ～, and 学习形式 asked in 基本信息", () => {
  const salary = core.customValueAlternatives("10000～15000", "", field("期望月薪（税前）", { tag: "custom-select" }));
  assert.ok(salary.includes("10000-15000"), JSON.stringify(salary));
  const mode = core.customValueAlternatives("统招全日制", "", field("学习形式", { tag: "custom-select" }));
  assert.ok(mode.includes("全国普通高等院校全日制"), JSON.stringify(mode));
  // 政治面貌 picked from one site's list, asked in another's.
  for (const [value, options, want] of [["中国共产党预备党员", ["中共党员", "中共预备党员", "共青团员", "群众"], "中共预备党员"], ["中国共产党预备党员", ["党员", "预备党员", "团员", "群众"], "预备党员"], ["中国共青团团员", ["中共党员", "共青团员", "群众"], "共青团员"]]) {
    assert.equal(core.matchFieldOption({ tag: "custom-select", label: "政治面貌", options }, value), want);
  }
  // Against a known list, the option that doesn't negate it.
  assert.equal(core.matchFieldOption({ options: ["全国普通高等院校非全日制", "全国普通高等院校全日制"] }, "全日制"), "全国普通高等院校全日制");
});

test("a remembered dropdown answer carries its own spellings (never 网申资料's older value); a wish never fills a past row", async () => {
  const fields = [
    { ...field("国家/地区", { tag: "custom-select", section: "个人信息" }), mappingKey: "个人信息|国家/地区|custom-select||0" },
    { ...field("民族", { tag: "custom-select", section: "个人信息" }), mappingKey: "个人信息|民族|custom-select||0" },
    { ...field("手机号码", { tag: "custom-select", section: "个人信息" }), mappingKey: "个人信息|手机号码|custom-select||0" },
    { ...field("工作地点", { section: "实习经历", blockKey: "experience:one" }), mappingKey: "实习经历|工作地点|input||0" },
    { ...field("公司名称", { section: "实习经历", blockKey: "experience:one" }), mappingKey: "实习经历|公司名称|input||0" },
  ];
  const profile = { fieldMemories: [
    { questionLabel: "所在国家", answer: "中国大陆", contextKey: null },
    { questionLabel: "民族", answer: "回族", contextKey: null },
    { questionLabel: "手机", answer: "13812345678", contextKey: null },
    { questionLabel: "期望城市", answer: "杭州、南京", contextKey: null },
  ], mappings: [], name: "测试", phone: "13812345678", ethnicity: "汉族", country: "中国", experiences: [{ company: "某某科技", start: "2025-06", end: "2025-09" }] };
  let plan = null;
  const adapter = {
    url: () => "https://campus.example.invalid/apply", stillOnPage: () => true, taskId: "t", frames: async () => ["main"],
    run: async (_frame, fn) => (fn === core.scanPageFields ? fields : null),
    api: async (name) => (name.startsWith("profile") ? { ok: true, json: async () => structuredClone(profile) } : { ok: false, json: async () => ({}) }),
    status: () => {}, uploadResume: async () => 0, getDrafts: () => [], setDrafts: () => {}, getPlan: () => plan, setPlan: async (p) => { plan = p; }, archiveScope: () => "page:v2:test",
  };
  await core.runAutofillCore(adapter, null, { modules: core.AUTOFILL_MODULES, mode: "preview" });
  assert.ok(plan, "preview stored a plan");
  const pairOf = (label) => plain(plan.pairs).find((pair) => pair.label === label);
  assert.equal(pairOf("国家/地区")?.value, "中国大陆");
  assert.ok(pairOf("国家/地区")?.alternatives?.includes("中国"), JSON.stringify(pairOf("国家/地区")));
  assert.equal(pairOf("民族")?.value, "回族");
  assert.ok(!(pairOf("民族")?.alternatives || []).includes("汉族"), "网申资料's older value never replaces an answer picked later");
  assert.equal(pairOf("手机号码")?.value, "+86");
  assert.equal(pairOf("工作地点"), undefined, "an internship's 工作地点 is not the 期望城市");
  assert.equal(pairOf("公司名称")?.value, "某某科技");
});

test("server side: a saved 「X大学（985）X学院」 is the page's X大学 + X学院, not a new 教育经历", () => {
  const memory = loadTs("src/lib/application-memory.ts");
  assert.deepEqual(plain(memory.splitSchoolName("青禾大学（985）化学工程学院")), { school: "青禾大学", department: "化学工程学院" });
  assert.deepEqual(plain(memory.splitSchoolName("浙江大学城市学院")), { school: "浙江大学城市学院", department: "" });
  assert.equal(memory.memoryValueKey("school", "青禾大学（985）化学工程学院"), memory.memoryValueKey("school", "青禾大学"));
  assert.equal(memory.memoryValueKey("school", "新加坡国立大学（NUS）"), memory.memoryValueKey("school", "新加坡国立大学"));
  assert.ok(memory.sameMemoryEntity("education", { school: "青禾大学（985）化学工程学院", degree: "硕士", start: "2024-09" }, { school: "青禾大学", degree: "硕士" }));
  const stub = new Proxy({}, { get: () => () => ({}) });
  const pending = loadTs("src/lib/pending-application-change.ts", { "@prisma/client": {}, "@/lib/db": { db: stub } });
  assert.ok(pending.recordContains({ school: "青禾大学（985）化学工程学院", degree: "硕士" }, { school: "青禾大学", department: "化学工程学院", degree: "硕士" }));
  assert.ok(!pending.recordContains({ school: "青禾大学（985）化学工程学院" }, { school: "青禾大学", department: "材料学院" }));
});

test("a 专利-only module never takes a paper or the 毕业论文; a mixed 论文/专著 list still takes every row", () => {
  const profile = { thesis: "某毕业论文题目", papers: [] };
  const patentOnly = [field("专利名称", { section: "专利" }), field("专利号", { section: "专利" })];
  const { repeats } = core.classifyRepeatBlocks(patentOnly, profile);
  assert.equal(core.repeatFieldValue(patentOnly[0], repeats.get(patentOnly[0].id), profile), null);
  // 「专利名称」 asked under a page section that says nothing about papers is still a patent.
  const loose = [field("专利名称", { section: "其他信息" })];
  const looseRepeats = core.classifyRepeatBlocks(loose, { papers: [{ title: "某期刊论文", type: "论文" }] }).repeats;
  assert.equal(core.repeatFieldValue(loose[0], looseRepeats.get(loose[0].id), { papers: [{ title: "某期刊论文", type: "论文" }] }), null);
  // A generic list whose rows hold papers and patents: 「专利号」 there doesn't filter the rows.
  const papers = { papers: [{ title: "某期刊论文", type: "论文", journal: "某期刊" }, { title: "某发明专利", type: "专利", journal: "CN000000000A" }] };
  const mixed = [field("名称", { section: "论文/专著" }), field("专利号", { section: "论文/专著" })];
  const mixedRepeats = core.classifyRepeatBlocks(mixed, papers).repeats;
  assert.equal(core.repeatFieldValue(mixed[0], mixedRepeats.get(mixed[0].id), papers), "某期刊论文");
  assert.equal(mixedRepeats.get(mixed[1].id).pick, "");
  // With a patent saved, the patent module takes it.
  const withPatent = { papers: [{ title: "某期刊论文", type: "论文" }, { title: "某发明专利", type: "专利" }] };
  const again = core.classifyRepeatBlocks(patentOnly, withPatent).repeats;
  assert.equal(core.repeatFieldValue(patentOnly[0], again.get(patentOnly[0].id), withPatent), "某发明专利");
});
