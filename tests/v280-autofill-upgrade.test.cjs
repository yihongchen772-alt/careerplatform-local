const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const core = require("../electron/autofill-core.js");

const ROOT = path.resolve(__dirname, "..");

function loadTsModule(relPath, extraMocks = {}) {
  const cache = new Map();
  function loadAbsolute(absPath) {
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
      if (id.startsWith("@/") || id.startsWith("./") || id.startsWith("../")) {
        const base = id.startsWith("@/")
          ? path.join(ROOT, "src", id.slice(2))
          : path.resolve(path.dirname(absPath), id);
        for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            return candidate.endsWith(".ts") || candidate.endsWith(".tsx")
              ? loadAbsolute(candidate)
              : origRequire(candidate);
          }
        }
      }
      return origRequire(id);
    };
    mod._compile(outputText, absPath);
    return mod.exports;
  }
  return loadAbsolute(path.join(ROOT, relPath));
}

const appProfile = loadTsModule("src/lib/application-profile.ts");
const readiness = loadTsModule("src/lib/autofill-readiness.ts");

const field = (label, section = "", extra = {}) => ({
  id: extra.id || `f-${Math.random().toString(36).slice(2, 8)}`,
  label,
  placeholder: "",
  name: "",
  tag: "input",
  type: "text",
  section,
  ...extra,
});

// 100% fictional anonymized test profile — zero real PII.
const FICTIONAL_PROFILE = {
  name: "沈青川",
  phone: "13900112233",
  email: "shenqc@example.invalid",
  gender: "男",
  birthDate: "2001-05-12",
  currentCity: "杭州市",
  preferredCities: "杭州、上海",
  currentSalary: "18000",
  expectedSalary: "26000",
  wechat: "shenqc_demo",
  homepage: "https://github.com/shenqc-demo",
  jobSource: "学校就业网",
  relativeInCompany: "无",
  thesis: "基于多模态感知的自主移动系统路径规划研究",
  education: [
    {
      school: "星海理工大学",
      major: "控制工程",
      department: "自动化学院",
      degree: "硕士",
      gpa: "3.85/4.0",
      start: "2023-09",
      end: "2026-06",
    },
    {
      school: "江南科技学院",
      major: "自动化",
      department: "信息工程学院",
      degree: "本科",
      gpa: "3.72/4.0",
      start: "2019-09",
      end: "2023-06",
    },
  ],
  experiences: [
    {
      company: "云帆智能科技有限公司",
      role: "算法研发实习生",
      department: "智能控制部",
      start: "2025-06",
      end: "2025-09",
      description: "负责路径规划算法仿真与实车部署优化。",
    },
  ],
  projects: [
    {
      name: "室内巡检机器人自主导航系统",
      role: "算法负责人",
      start: "2024-03",
      end: "2025-02",
      description: "搭建多传感器融合建图与动态避障框架。",
      responsibilities: "设计激光惯性里程计与局部路径重规划模块，定位误差下降 32%。",
    },
  ],
  campus: [
    {
      name: "自动化学院研究生会",
      role: "学术部部长",
      level: "院级",
      start: "2023-09",
      end: "2024-06",
      description: "组织学术沙龙 8 场，参与人数超 400 人次。",
    },
  ],
  awards: [
    { name: "全国大学生智能车竞赛一等奖", issuer: "赛事组委会", date: "2024-08", level: "国家级" },
    { name: "校级一等学业奖学金", issuer: "星海理工大学", date: "2024-11", level: "校级" },
  ],
  papers: [
    {
      title: "Robust Multi-Sensor Fusion for Mobile Navigation",
      type: "论文",
      journal: "IEEE Transactions on Automation (SCI一区)",
      publishDate: "2025-04",
      authorOrder: "第一作者",
      summary: "提出一种面向复杂动态场景的鲁棒多传感器紧耦合定位与规划框架。",
    },
    {
      title: "一种基于激光雷达的自适应避障控制方法",
      type: "专利",
      journal: "CN118000123A",
      publishDate: "2025-01",
      authorOrder: "第二作者",
      summary: "发明专利，降低动态障碍环境下的急停频次。",
    },
  ],
  certifications: [
    {
      name: "软件设计师（中级）",
      issuer: "全国计算机技术与软件专业技术资格考试办公室",
      date: "2024-05",
      score: "合格",
      number: "SOFT-DEMO-202405",
    },
    {
      name: "AWS Certified Solutions Architect",
      issuer: "Amazon Web Services",
      date: "2025-02",
      score: "840/1000",
      number: "AWS-DEMO-9981",
    },
  ],
};

test("v2.8.0 Schema: backward compatibility for legacy profiles & variant overrides", () => {
  const legacyRaw = {
    extras: {
      certificates: "计算机二级，普通话二甲；PMP证书",
      thesis: "面向边缘计算的轻量级推理调度研究",
    },
    education: [{ school: "示例大学", major: "计算机科学与技术", degree: "硕士", start: "2023-09", end: "2026-06" }],
  };
  const parsed = appProfile.parseApplicationProfile(legacyRaw);
  assert.deepEqual(parsed.papers, []);
  assert.deepEqual(parsed.certifications, []);
  assert.equal(parsed.extras.thesis, "面向边缘计算的轻量级推理调度研究");

  // Backward-compatible fallback resolvers
  const resolvedPapers = appProfile.resolvePaperRows(parsed);
  assert.equal(resolvedPapers.length, 1);
  assert.equal(resolvedPapers[0].title, "面向边缘计算的轻量级推理调度研究");
  assert.equal(resolvedPapers[0].type, "论文");

  const resolvedCerts = appProfile.resolveCertificationRows(parsed);
  assert.equal(resolvedCerts.length, 3);
  assert.deepEqual(resolvedCerts.map((c) => c.name), ["计算机二级", "普通话二甲", "PMP证书"]);

  // Legacy "无"/"暂无" placeholders must not create bogus rows
  const noneProfile = appProfile.parseApplicationProfile({
    extras: { certificates: "暂无", thesis: "无" },
  });
  assert.deepEqual(appProfile.resolvePaperRows(noneProfile), []);
  assert.deepEqual(appProfile.resolveCertificationRows(noneProfile), []);

  // Structured arrays take precedence and drive reverse legacy compatibility helpers
  const structured = appProfile.parseApplicationProfile({
    papers: FICTIONAL_PROFILE.papers,
    certifications: FICTIONAL_PROFILE.certifications,
    variants: [
      {
        id: "v-algo",
        name: "算法定向版",
        papers: [{ title: "定向版专属论文", type: "论文", journal: "ICRA 2025", publishDate: "2025-05", authorOrder: "第一作者", summary: "" }],
        certifications: [{ name: "定向版专属证书", issuer: "示例机构", date: "2025-01", score: "", number: "CERT-SECRET-001" }],
      },
    ],
  });
  assert.match(appProfile.thesisFromPapers(structured.papers), /^Robust Multi-Sensor Fusion for Mobile Navigation/);
  assert.equal(
    appProfile.certificatesTextFromRows(structured.certifications),
    "软件设计师（中级）（合格）、AWS Certified Solutions Architect（840/1000）"
  );

  // Variant resolution overrides papers & certifications cleanly
  const { profile: variantResolved } = appProfile.resolveProfileVariant(structured, "v-algo");
  assert.equal(variantResolved.papers.length, 1);
  assert.equal(variantResolved.papers[0].title, "定向版专属论文");
  assert.equal(variantResolved.certifications[0].name, "定向版专属证书");

  // AI prompt description includes structured papers/certs but excludes certificate serial number
  const desc = appProfile.describeApplicationProfile(variantResolved);
  assert.match(desc, /定向版专属论文/);
  assert.match(desc, /定向版专属证书/);
  assert.doesNotMatch(desc, /CERT-SECRET-001/);
});

test("v2.8.0 Readiness: perceives structured papers & certifications without breaking legacy profiles", () => {
  const report = readiness.evaluateAutofillReadiness(
    {
      name: "沈青川",
      phone: "13900112233",
      email: "shenqc@example.invalid",
      gender: "男",
      birthDate: "2001-05-12",
      school: "星海理工大学",
      education: [{ school: "星海理工大学", major: "控制工程", degree: "硕士", start: "2023-09", end: "2026-06" }],
      experiences: [{ company: "云帆智能", role: "实习生", start: "2025-06", end: "2025-09", description: "算法优化" }],
      projects: [{ name: "巡检导航", role: "负责人", start: "2024-03", end: "2025-02", description: "SLAM", responsibilities: "核心算法" }],
      profileSkills: [{ name: "Python", level: "熟练", category: "编程语言", description: "" }],
      papers: FICTIONAL_PROFILE.papers,
      certifications: FICTIONAL_PROFILE.certifications,
    },
    [{ id: "a1", name: "成绩单.pdf", category: "成绩单", url: "/api/files/1" }],
    [{ id: "r1", title: "通用简历", filePath: "/tmp/demo.pdf" }]
  );
  const skillsCheck = report.items.find((c) => c.id === "skills_tags");
  const awardsCheck = report.items.find((c) => c.id === "awards_honors");
  assert.equal(skillsCheck.status, "ready");
  assert.equal(awardsCheck.status, "ready");
  assert.match(skillsCheck.currentSummary, /证书 2 项/);
  assert.match(awardsCheck.currentSummary, /学术成果 2 项/);
});

test("v2.8.0 Long guidance section headings & Workday trailing action ordinals", () => {
  const cases = [
    ["请填写所有高等教育经历", "education"],
    ["若有论文发表请填写论文相关信息", "paper"],
    ["课题项目经验", "project"],
    ["在校实践", "campus"],
    ["若有校外实习经历，请填写实习相关信息", "experience"],
    ["毕业论文/设计/作品", "paper"],
    ["论文、著作发表情况何时在何刊物上发表论文、著作", "paper"],
    ["技能证书", "certification"],
    ["技能证书添加", "certification"],
    ["资格证书", "certification"],
    ["专业经验 1删除", "experience"],
    ["教育背景 2删除", "education"],
    // Guardrails: mixed headings must stay in their intended groups
    ["教育经历 必填 从最高学历开始一直写到本科，所有信息请依据毕业证书填写", "education"],
    ["荣誉证书", "award"],
    ["语言证书", "language"],
    ["教育背景及外语能力", "education"],
  ];
  for (const [heading, expected] of cases) {
    assert.equal(core.sectionGroup(heading), expected, heading);
  }
  assert.equal(core.sectionOrdinal("专业经验 1删除"), 0);
  assert.equal(core.sectionOrdinal("专业经验 3删除"), 2);
  assert.equal(core.sectionOrdinal("教育背景 2删除"), 1);
});

test("v2.8.0 Repeatable papers & certifications: multi-row fill, paper/patent split, legacy fallback, expand metadata", () => {
  // 1. Multi-row papers + patents split (sany.zhiye.com pattern)
  const sanyPaperFields = [
    field("是否有论文/专利成果", "论文/专著", { id: "sp0", tag: "radio", options: ["是", "否"] }),
    field("论文名称", "论文/专著", { id: "sp1", blockKey: "paper:0" }),
    field("作者顺序", "论文/专著", { id: "sp2", blockKey: "paper:0", tag: "select", options: ["一作", "二作", "通讯作者"] }),
    field("期刊类型", "论文/专著", { id: "sp3", blockKey: "paper:0", tag: "select", options: ["SCI", "EI", "中文核心", "其他"] }),
    field("论文简介", "论文/专著", { id: "sp4", blockKey: "paper:0", tag: "textarea" }),
    field("专利名称", "论文/专著", { id: "sp5", blockKey: "paper:0" }),
    field("专利类型", "论文/专著", { id: "sp6", blockKey: "paper:0", tag: "select", options: ["发明专利", "实用新型", "外观设计"] }),
    field("专利简介", "论文/专著", { id: "sp7", blockKey: "paper:0", tag: "textarea" }),
  ];
  assert.equal(core.matchFlatField(sanyPaperFields[0], FICTIONAL_PROFILE), "是");
  const { repeats: pRep } = core.classifyRepeatBlocks(sanyPaperFields, FICTIONAL_PROFILE);
  assert.equal(pRep.get("sp0"), undefined, "是否 question goes to matchFlatField, not repeat");
  assert.equal(core.repeatFieldValue(sanyPaperFields[1], pRep.get("sp1"), FICTIONAL_PROFILE), "Robust Multi-Sensor Fusion for Mobile Navigation");
  assert.equal(core.repeatFieldValue(sanyPaperFields[2], pRep.get("sp2"), FICTIONAL_PROFILE), "一作");
  assert.equal(core.repeatFieldValue(sanyPaperFields[3], pRep.get("sp3"), FICTIONAL_PROFILE), "SCI");
  assert.match(core.repeatFieldValue(sanyPaperFields[4], pRep.get("sp4"), FICTIONAL_PROFILE), /多传感器紧耦合/);
  assert.equal(core.repeatFieldValue(sanyPaperFields[5], pRep.get("sp5"), FICTIONAL_PROFILE), "一种基于激光雷达的自适应避障控制方法");
  assert.equal(core.repeatFieldValue(sanyPaperFields[6], pRep.get("sp6"), FICTIONAL_PROFILE), "发明专利");
  assert.match(core.repeatFieldValue(sanyPaperFields[7], pRep.get("sp7"), FICTIONAL_PROFILE), /降低动态障碍/);

  // 2. Single-textarea publication summary (sec.hotjob.cn pattern)
  const hotjobPaper = [field("详细描述", "论文、著作发表情况何时在何刊物上发表论文、著作", { id: "hj1", tag: "textarea" })];
  const { repeats: hjRep } = core.classifyRepeatBlocks(hotjobPaper, FICTIONAL_PROFILE);
  const hjVal = core.repeatFieldValue(hotjobPaper[0], hjRep.get("hj1"), FICTIONAL_PROFILE);
  assert.match(hjVal, /Robust Multi-Sensor Fusion/);
  assert.match(hjVal, /一种基于激光雷达的自适应避障控制方法/);

  // 3. Legacy thesis-only fallback into paper block
  const legacyOnly = { thesis: "面向边缘计算的轻量级调度研究", certificates: "软考中级，计算机三级" };
  const legacyPaper = [field("名称", "若有论文发表请填写论文相关信息", { id: "lp1", blockKey: "paper:0" })];
  const { repeats: lpRep } = core.classifyRepeatBlocks(legacyPaper, legacyOnly);
  assert.equal(core.repeatFieldValue(legacyPaper[0], lpRep.get("lp1"), legacyOnly), "面向边缘计算的轻量级调度研究");

  // 4. Multi-row certifications + legacy string fallback
  const certFields = [
    field("证书名称", "技能证书", { id: "c0n", blockKey: "cert:0" }),
    field("发证机构", "技能证书", { id: "c0i", blockKey: "cert:0" }),
    field("发证日期", "技能证书", { id: "c0d", blockKey: "cert:0" }),
    field("证书编号", "技能证书", { id: "c0no", blockKey: "cert:0" }),
    field("证书种类", "技能证书", { id: "c0t", blockKey: "cert:0", tag: "select", options: ["计算机类", "财会类", "其他"] }),
    field("证书名称", "技能证书", { id: "c1n", blockKey: "cert:1" }),
    field("获得时间", "技能证书", { id: "c1d", blockKey: "cert:1" }),
  ];
  const { repeats: cRep, rowIndexes: cIdx } = core.classifyRepeatBlocks(certFields, FICTIONAL_PROFILE);
  assert.equal(core.repeatFieldValue(certFields[0], cRep.get("c0n"), FICTIONAL_PROFILE), "软件设计师（中级）");
  assert.equal(core.repeatFieldValue(certFields[1], cRep.get("c0i"), FICTIONAL_PROFILE), "全国计算机技术与软件专业技术资格考试办公室");
  assert.equal(core.repeatFieldValue(certFields[2], cRep.get("c0d"), FICTIONAL_PROFILE), "2024-05-01");
  assert.equal(core.repeatFieldValue(certFields[3], cRep.get("c0no"), FICTIONAL_PROFILE), "SOFT-DEMO-202405");
  assert.equal(core.repeatFieldValue(certFields[4], cRep.get("c0t"), FICTIONAL_PROFILE), "计算机类");
  assert.equal(core.repeatFieldValue(certFields[5], cRep.get("c1n"), FICTIONAL_PROFILE), "AWS Certified Solutions Architect");
  assert.equal(core.repeatFieldValue(certFields[6], cRep.get("c1d"), FICTIONAL_PROFILE), "2025-02");

  // Legacy string certificates fallback
  const { repeats: lcRep } = core.classifyRepeatBlocks(certFields, legacyOnly);
  assert.equal(core.repeatFieldValue(certFields[0], lcRep.get("c0n"), legacyOnly), "软考中级");
  assert.equal(core.repeatFieldValue(certFields[5], lcRep.get("c1n"), legacyOnly), "计算机三级");

  // Missing repeat count detection & profileChoices coverage
  const singleRowFields = [
    field("名称", "论文/专著", { id: "m1" }),
    field("证书名称", "技能证书", { id: "m2" }),
  ];
  const { rowIndexes: mIdx } = core.classifyRepeatBlocks(singleRowFields, FICTIONAL_PROFILE);
  const missing = core.missingRepeatCounts(FICTIONAL_PROFILE, mIdx);
  assert.ok(missing.some((m) => m.group === "paper" && m.saved === 2 && m.shown === 1));
  assert.ok(missing.some((m) => m.group === "certification" && m.saved === 2 && m.shown === 1));
  assert.ok(cIdx.get("certification:name:in") === 2);

  const choices = core.profileChoices(FICTIONAL_PROFILE);
  assert.ok(choices.some((c) => c.ref.startsWith("row:paper:") && c.value.includes("Robust Multi-Sensor")));
  assert.ok(choices.some((c) => c.ref.startsWith("row:certification:") && c.value.includes("软件设计师")));
});

test("v2.8.0 High-frequency gap fields, collision fixes & conditional/third-party safety guards", () => {
  // 1. 教育部一级学科 / 学科门类
  assert.equal(
    core.matchFlatField(field("教育部一级学科", "个人信息", { tag: "select", options: ["机械工程", "控制科学与工程", "计算机科学与技术"] }), FICTIONAL_PROFILE),
    "控制科学与工程"
  );
  assert.equal(
    core.matchFlatField(field("学科门类", "个人信息", { tag: "select", options: ["理学", "工学", "管理学"] }), FICTIONAL_PROFILE),
    "工学"
  );

  // 2. 现月薪(税前) vs 期望月薪
  assert.equal(core.matchFlatField(field("现月薪(税前)", "基本信息"), FICTIONAL_PROFILE), "18000");
  assert.equal(core.matchFlatField(field("期望月薪(税前)", "求职意向"), FICTIONAL_PROFILE), "26000");

  // 3. Compliance relative yes/no vs third-party relative details & references
  const relQuestion = field("是否有亲属在中核集团及下属单位工作？", "个人信息", { tag: "radio", options: ["是", "否"] });
  assert.equal(core.isThirdPartyField(relQuestion), false);
  assert.equal(core.matchFlatField(relQuestion, FICTIONAL_PROFILE), "否");

  for (const dangerous of [
    field("亲属姓名", "个人信息"),
    field("亲属联系方式", "个人信息"),
    field("说明亲友姓名及部门", "个人信息"),
    field("证明人", "实习经历"),
    field("证明人联系方式", "实习经历"),
  ]) {
    assert.equal(core.isThirdPartyField(dangerous), true, `${dangerous.label} must be blocked as third-party`);
    assert.equal(core.matchFlatField(dangerous, FICTIONAL_PROFILE), null, `${dangerous.label} must never receive applicant data`);
  }

  // 4. Conditional & non-major fields must not get dirty values
  for (const cond of [
    field("其他学校", "教育背景"),
    field("其他专业", "教育背景"),
    field("其他资质/证书", "技能证书"),
    field("第二专业", "教育背景"),
    field("本专业学生人数", "教育背景"),
    field("专业描述", "教育背景"),
  ]) {
    assert.equal(core.resolveRepeatField(cond, new Map()), null, `${cond.label} must not misclassify as repeat field`);
  }
  assert.equal(core.isOtherChoiceBox(field("其他资质/证书")), true);

  // 5. 毕业论文/设计/作品 inside 教育背景 fills row 0 only (not undergrad row 1)
  const eduFields = [
    field("学校", "教育背景", { id: "e0s", blockKey: "edu:0" }),
    field("毕业论文/设计/作品", "教育背景", { id: "e0t", blockKey: "edu:0" }),
    field("学校", "教育背景", { id: "e1s", blockKey: "edu:1" }),
    field("毕业论文/设计/作品", "教育背景", { id: "e1t", blockKey: "edu:1" }),
  ];
  const { repeats: eRep } = core.classifyRepeatBlocks(eduFields, FICTIONAL_PROFILE);
  assert.equal(core.repeatFieldValue(eduFields[1], eRep.get("e0t"), FICTIONAL_PROFILE), FICTIONAL_PROFILE.thesis);
  assert.equal(core.repeatFieldValue(eduFields[3], eRep.get("e1t"), FICTIONAL_PROFILE), null);

  // 6. 组织层级 maps to campus:level (not campus:name)
  const campusLevel = core.resolveRepeatField(field("组织层级", "校园组织经历", { tag: "select", options: ["校级", "院级"] }), new Map());
  assert.equal(campusLevel.group, "campus");
  assert.equal(campusLevel.kind, "level");
  assert.equal(core.repeatFieldValue(field("组织层级", "校园组织经历", { tag: "select", options: ["校级", "院级"] }), campusLevel, FICTIONAL_PROFILE), "院级");

  // 7. sany award double-anchor (竞赛名称 + 奖项名称) does not skip row 1
  const awardFields = [
    field("竞赛名称", "获奖情况", { id: "a0c" }),
    field("奖项名称", "获奖情况", { id: "a0n" }),
    field("竞赛名称", "获奖情况", { id: "a1c" }),
    field("奖项名称", "获奖情况", { id: "a1n" }),
  ];
  const { repeats: aRep } = core.classifyRepeatBlocks(awardFields, FICTIONAL_PROFILE);
  assert.equal(aRep.get("a0n").row, 0);
  assert.equal(aRep.get("a1n").row, 1);
  assert.equal(core.repeatFieldValue(awardFields[1], aRep.get("a0n"), FICTIONAL_PROFILE), "全国大学生智能车竞赛一等奖");
  assert.equal(core.repeatFieldValue(awardFields[3], aRep.get("a1n"), FICTIONAL_PROFILE), "校级一等学业奖学金");

  // 8. cnnc anchorless project (项目描述 + 项目中职责 + 项目成果) keeps same row 0
  const projFields = [
    field("项目描述", "项目经历", { id: "pr0d" }),
    field("项目中职责", "项目经历", { id: "pr0r" }),
    field("项目成果", "项目经历", { id: "pr0res" }),
  ];
  const { repeats: prRep } = core.classifyRepeatBlocks(projFields, FICTIONAL_PROFILE);
  assert.equal(prRep.get("pr0d").row, 0);
  assert.equal(prRep.get("pr0r").row, 0);
  assert.equal(prRep.get("pr0res").row, 0);

  // 9. Workday 自*/至* & English ATS synonyms + LinkedIn safety
  const wdExp = [
    field("公司", "专业经验 1删除", { id: "w1" }),
    field("自*", "专业经验 1删除", { id: "w2" }),
    field("至*", "专业经验 1删除", { id: "w3" }),
  ];
  const { repeats: wdRep } = core.classifyRepeatBlocks(wdExp, FICTIONAL_PROFILE);
  assert.equal(wdRep.get("w2").kind, "start");
  assert.equal(wdRep.get("w3").kind, "end");
  assert.equal(core.repeatFieldValue(wdExp[1], wdRep.get("w2"), FICTIONAL_PROFILE), "2025-06");
  assert.equal(core.repeatFieldValue(wdExp[2], wdRep.get("w3"), FICTIONAL_PROFILE), "2025-09");

  assert.equal(core.matchFlatField(field("Full Name"), FICTIONAL_PROFILE), "沈青川");
  assert.equal(core.matchFlatField(field("Phone Number"), FICTIONAL_PROFILE), "13900112233");
  assert.equal(core.matchFlatField(field("Email Address"), FICTIONAL_PROFILE), "shenqc@example.invalid");
  assert.equal(core.matchFlatField(field("How did you hear about us"), FICTIONAL_PROFILE), "学校就业网");
  // LinkedIn never gets GitHub URL
  assert.equal(core.matchFlatField(field("LinkedIn"), FICTIONAL_PROFILE), null);
  assert.equal(
    core.matchFlatField(field("LinkedIn"), { ...FICTIONAL_PROFILE, homepage: "https://www.linkedin.com/in/shenqc-demo" }),
    "https://www.linkedin.com/in/shenqc-demo"
  );
});

function parseMiniHtmlDocument(html) {
  const VOID_TAGS = new Set(["area", "base", "br", "col", "embed", "hr", "img", "input", "link", "meta", "param", "source", "track", "wbr"]);
  const RAW_TAGS = new Set(["script", "style", "title"]);
  const NON_RENDERED_TAGS = new Set(["HEAD", "STYLE", "SCRIPT", "META", "TITLE", "LINK"]);
  const decodeEntities = (s) =>
    String(s || "")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&");

  const splitTopLevel = (str, sep) => {
    const out = [];
    let cur = "";
    let sq = 0;
    let pr = 0;
    let quote = "";
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        cur += ch;
        if (ch === "\\" && i + 1 < str.length) { cur += str[++i]; continue; }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === "[") { sq++; cur += ch; continue; }
      if (ch === "]") { sq = Math.max(0, sq - 1); cur += ch; continue; }
      if (ch === "(") { pr++; cur += ch; continue; }
      if (ch === ")") { pr = Math.max(0, pr - 1); cur += ch; continue; }
      if (ch === sep && sq === 0 && pr === 0) {
        if (cur.trim()) out.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    if (cur.trim()) out.push(cur.trim());
    return out;
  };

  const tokenizeComplex = (sel) => {
    const parts = [];
    let cur = "";
    let sq = 0;
    let pr = 0;
    let quote = "";
    let pendingComb = null;
    for (let i = 0; i < sel.length; i++) {
      const ch = sel[i];
      if (quote) {
        cur += ch;
        if (ch === "\\" && i + 1 < sel.length) { cur += strChar(sel, ++i); continue; }
        if (ch === quote) quote = "";
        continue;
      }
      if (ch === '"' || ch === "'") { quote = ch; cur += ch; continue; }
      if (ch === "[") { sq++; cur += ch; continue; }
      if (ch === "]") { sq = Math.max(0, sq - 1); cur += ch; continue; }
      if (ch === "(") { pr++; cur += ch; continue; }
      if (ch === ")") { pr = Math.max(0, pr - 1); cur += ch; continue; }
      if (sq === 0 && pr === 0 && (ch === ">" || /\s/.test(ch))) {
        if (cur) {
          parts.push({ compound: cur, combinator: pendingComb });
          cur = "";
          pendingComb = ch === ">" ? ">" : " ";
        } else if (ch === ">") {
          pendingComb = ">";
        }
        continue;
      }
      cur += ch;
    }
    if (cur) parts.push({ compound: cur, combinator: pendingComb });
    return parts;
  };
  const strChar = (s, idx) => s[idx] || "";

  const matchCompound = (el, compound, scopeNode) => {
    if (!el || el.nodeType !== 1) return false;
    let i = 0;
    while (i < compound.length) {
      const ch = compound[i];
      if (ch === "*") { i++; continue; }
      if (compound.startsWith(":scope", i)) {
        if (el !== scopeNode) return false;
        i += 6;
        continue;
      }
      if (compound.startsWith(":not(", i)) {
        let depth = 0;
        let quote = "";
        let j = i + 4;
        for (; j < compound.length; j++) {
          const c = compound[j];
          if (quote) { if (c === quote) quote = ""; continue; }
          if (c === '"' || c === "'") { quote = c; continue; }
          if (c === "(") depth++;
          else if (c === ")") { depth--; if (depth === 0) break; }
        }
        const inner = compound.slice(i + 5, j);
        if (matchesSelectorList(el, inner, scopeNode)) return false;
        i = j + 1;
        continue;
      }
      if (ch === "#") {
        const m = /^#((?:\\.|[a-zA-Z0-9_-])+)/.exec(compound.slice(i));
        if (!m) return false;
        const id = m[1].replace(/\\(.)/g, "$1");
        if (el.id !== id) return false;
        i += m[0].length;
        continue;
      }
      if (ch === ".") {
        const m = /^\.([a-zA-Z0-9_-]+)/.exec(compound.slice(i));
        if (!m) return false;
        if (!el.classList.contains(m[1])) return false;
        i += m[0].length;
        continue;
      }
      if (ch === "[") {
        let quote = "";
        let j = i + 1;
        for (; j < compound.length; j++) {
          const c = compound[j];
          if (quote) { if (c === quote) quote = ""; continue; }
          if (c === '"' || c === "'") { quote = c; continue; }
          if (c === "]") break;
        }
        const expr = compound.slice(i + 1, j);
        const m = /^\s*([a-zA-Z0-9_:-]+)(?:\s*([*^$|~]?=)\s*(?:"([^"]*)"|'([^']*)'|([^\s\]]+))(?:\s+([iIsS]))?)?\s*$/.exec(expr);
        if (!m) return false;
        const attrName = m[1].toLowerCase();
        const op = m[2];
        if (!op) {
          if (!el.hasAttribute(attrName)) return false;
        } else {
          const raw = el.getAttribute(attrName);
          if (raw === null) return false;
          const expectedRaw = m[3] ?? m[4] ?? m[5] ?? "";
          const ci = (m[6] || "").toLowerCase() === "i";
          const actual = ci ? raw.toLowerCase() : raw;
          const expected = ci ? expectedRaw.toLowerCase() : expectedRaw;
          if (op === "=" && actual !== expected) return false;
          if (op === "*=" && (!expected || !actual.includes(expected))) return false;
          if (op === "^=" && (!expected || !actual.startsWith(expected))) return false;
          if (op === "$=" && (!expected || !actual.endsWith(expected))) return false;
          if (op === "~=" && !actual.split(/\s+/).includes(expected)) return false;
          if (op === "|=" && actual !== expected && !actual.startsWith(`${expected}-`)) return false;
        }
        i = j + 1;
        continue;
      }
      if (ch === ":") {
        const m = /^:([a-zA-Z-]+)/.exec(compound.slice(i));
        if (!m) return false;
        if (m[1] === "checked" && !el.checked) return false;
        else if (m[1] === "disabled" && !el.disabled) return false;
        else if (m[1] !== "checked" && m[1] !== "disabled") return false;
        i += m[0].length;
        continue;
      }
      const tagM = /^[a-zA-Z][a-zA-Z0-9-]*/.exec(compound.slice(i));
      if (!tagM) return false;
      if (el.tagName !== tagM[0].toUpperCase()) return false;
      i += tagM[0].length;
    }
    return true;
  };

  const matchComplex = (el, parts, idx, scopeNode) => {
    if (!matchCompound(el, parts[idx].compound, scopeNode)) return false;
    if (idx === 0) return true;
    const comb = parts[idx].combinator;
    if (comb === ">") {
      return !!el.parentElement && matchComplex(el.parentElement, parts, idx - 1, scopeNode);
    }
    for (let cur = el.parentElement; cur; cur = cur.parentElement) {
      if (matchComplex(cur, parts, idx - 1, scopeNode)) return true;
    }
    return false;
  };

  const matchesSelectorList = (el, selectorList, scopeNode) => {
    for (const sel of splitTopLevel(selectorList, ",")) {
      const parts = tokenizeComplex(sel);
      if (parts.length && matchComplex(el, parts, parts.length - 1, scopeNode)) return true;
    }
    return false;
  };

  const doc = {
    nodeType: 9,
    documentElement: null,
    body: null,
    childNodes: [],
    getElementById(id) {
      const want = String(id || "");
      let found = null;
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (found) return;
          if (c.nodeType === 1) {
            if (c.id === want) { found = c; return; }
            walk(c);
          }
        }
      };
      walk(doc);
      return found;
    },
    querySelectorAll(sel) {
      const out = [];
      const walk = (n) => {
        for (const c of n.childNodes) {
          if (c.nodeType === 1) {
            if (matchesSelectorList(c, sel, doc)) out.push(c);
            walk(c);
          }
        }
      };
      walk(doc);
      return out;
    },
    querySelector(sel) { return doc.querySelectorAll(sel)[0] || null; },
  };

  const makeText = (text) => {
    const t = {
      nodeType: 3,
      textContent: text,
      parentNode: null,
      get parentElement() { return t.parentNode && t.parentNode.nodeType === 1 ? t.parentNode : null; },
      get nextSibling() {
        const list = t.parentNode?.childNodes;
        if (!list) return null;
        const idx = list.indexOf(t);
        return idx >= 0 ? (list[idx + 1] || null) : null;
      },
      remove() {
        const list = t.parentNode?.childNodes;
        if (!list) return;
        const idx = list.indexOf(t);
        if (idx >= 0) list.splice(idx, 1);
        t.parentNode = null;
      },
      cloneNode() { return makeText(t.textContent); },
    };
    return t;
  };

  const makeElement = (tagName, initialAttrs = new Map()) => {
    const attrs = new Map(initialAttrs);
    const upperTag = tagName.toUpperCase();
    let propValue = null;
    let propChecked = attrs.has("checked");
    const el = {
      nodeType: 1,
      tagName: upperTag,
      parentNode: null,
      childNodes: [],
      shadowRoot: null,
      selectedIndex: 0,
      get parentElement() { return el.parentNode && el.parentNode.nodeType === 1 ? el.parentNode : null; },
      get children() { return el.childNodes.filter((c) => c.nodeType === 1); },
      get nextSibling() {
        const list = el.parentNode?.childNodes;
        if (!list) return null;
        const idx = list.indexOf(el);
        return idx >= 0 ? (list[idx + 1] || null) : null;
      },
      get previousElementSibling() {
        const list = el.parentNode?.childNodes;
        if (!list) return null;
        for (let i = list.indexOf(el) - 1; i >= 0; i--) if (list[i].nodeType === 1) return list[i];
        return null;
      },
      get nextElementSibling() {
        const list = el.parentNode?.childNodes;
        if (!list) return null;
        for (let i = list.indexOf(el) + 1; i < list.length; i++) if (list[i].nodeType === 1) return list[i];
        return null;
      },
      get id() { return attrs.get("id") || ""; },
      set id(v) { attrs.set("id", String(v)); },
      get name() { return attrs.get("name") || ""; },
      set name(v) { attrs.set("name", String(v)); },
      get type() {
        const explicit = attrs.get("type");
        if (explicit) return explicit.toLowerCase();
        if (upperTag === "INPUT") return "text";
        if (upperTag === "TEXTAREA") return "textarea";
        if (upperTag === "SELECT") return "select-one";
        return "";
      },
      get className() { return attrs.get("class") || ""; },
      set className(v) { attrs.set("class", String(v)); },
      classList: {
        contains: (c) => (attrs.get("class") || "").split(/\s+/).filter(Boolean).includes(c),
        add: (...cs) => {
          const set = new Set((attrs.get("class") || "").split(/\s+/).filter(Boolean));
          cs.forEach((c) => set.add(c));
          attrs.set("class", [...set].join(" "));
        },
        remove: (...cs) => {
          const set = new Set((attrs.get("class") || "").split(/\s+/).filter(Boolean));
          cs.forEach((c) => set.delete(c));
          attrs.set("class", [...set].join(" "));
        },
      },
      get value() {
        if (propValue !== null) return propValue;
        if (upperTag === "OPTION") return attrs.has("value") ? attrs.get("value") : el.textContent;
        return attrs.get("value") || "";
      },
      set value(v) { propValue = String(v); },
      get checked() { return propChecked; },
      set checked(v) { propChecked = !!v; },
      get disabled() { return attrs.has("disabled"); },
      get readOnly() { return attrs.has("readonly"); },
      get required() { return attrs.has("required"); },
      get hidden() { return attrs.has("hidden"); },
      get maxLength() { return attrs.has("maxlength") ? Number(attrs.get("maxlength")) : -1; },
      get isContentEditable() { return attrs.get("contenteditable") === "true" || attrs.get("contenteditable") === ""; },
      get options() { return upperTag === "SELECT" ? el.querySelectorAll("option") : []; },
      get textContent() { return el.childNodes.map((c) => c.textContent).join(""); },
      set textContent(v) { el.childNodes = v ? [makeText(String(v))] : []; el.childNodes.forEach((c) => { c.parentNode = el; }); },
      get innerText() { return el.textContent; },
      getAttribute: (k) => { const v = attrs.get(String(k).toLowerCase()); return v === undefined ? null : v; },
      setAttribute: (k, v) => { attrs.set(String(k).toLowerCase(), String(v)); },
      hasAttribute: (k) => attrs.has(String(k).toLowerCase()),
      removeAttribute: (k) => { attrs.delete(String(k).toLowerCase()); },
      appendChild(child) {
        if (child.parentNode && child.parentNode.childNodes) {
          const oldIdx = child.parentNode.childNodes.indexOf(child);
          if (oldIdx >= 0) child.parentNode.childNodes.splice(oldIdx, 1);
        }
        child.parentNode = el;
        el.childNodes.push(child);
        return child;
      },
      remove() {
        const list = el.parentNode?.childNodes;
        if (!list) return;
        const idx = list.indexOf(el);
        if (idx >= 0) list.splice(idx, 1);
        el.parentNode = null;
      },
      contains(target) {
        for (let cur = target; cur; cur = cur.parentNode) if (cur === el) return true;
        return false;
      },
      getRootNode: () => doc,
      matches: (sel) => matchesSelectorList(el, sel, null),
      closest(sel) {
        for (let cur = el; cur; cur = cur.parentElement) if (matchesSelectorList(cur, sel, null)) return cur;
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        const walk = (n) => {
          for (const c of n.childNodes) {
            if (c.nodeType === 1) {
              if (matchesSelectorList(c, sel, el)) out.push(c);
              walk(c);
            }
          }
        };
        walk(el);
        return out;
      },
      querySelector: (sel) => el.querySelectorAll(sel)[0] || null,
      cloneNode(deep = false) {
        const copy = makeElement(upperTag, attrs);
        if (propValue !== null) copy.value = propValue;
        copy.checked = propChecked;
        copy.selectedIndex = el.selectedIndex;
        if (deep) {
          for (const ch of el.childNodes) copy.appendChild(ch.cloneNode(true));
        }
        return copy;
      },
      getBoundingClientRect() {
        for (let cur = el; cur; cur = cur.parentElement) {
          if (NON_RENDERED_TAGS.has(cur.tagName)) return { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };
          const st = cur.getAttribute("style") || "";
          if (/display\s*:\s*none/i.test(st)) return { width: 0, height: 0, left: 0, top: 0, right: 0, bottom: 0 };
        }
        const style = attrs.get("style") || "";
        const w = /(?:^|;)\s*width\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style);
        const h = /(?:^|;)\s*height\s*:\s*(\d+(?:\.\d+)?)px/i.exec(style);
        const width = w ? Number(w[1]) : 120;
        const height = h ? Number(h[1]) : 32;
        return { width, height, left: 0, top: 0, right: width, bottom: height };
      },
    };
    return el;
  };

  const stack = [doc];
  let pos = 0;
  const len = html.length;
  while (pos < len) {
    const parent = stack[stack.length - 1];
    if (parent.nodeType === 1 && RAW_TAGS.has(parent.tagName.toLowerCase())) {
      const closeRe = new RegExp(`</${parent.tagName.toLowerCase()}\\s*>`, "i");
      const m = closeRe.exec(html.slice(pos));
      if (!m) break;
      if (m.index > 0) parent.appendChild(makeText(html.slice(pos, pos + m.index)));
      pos += m.index + m[0].length;
      stack.pop();
      continue;
    }
    const lt = html.indexOf("<", pos);
    if (lt === -1) {
      const tail = decodeEntities(html.slice(pos));
      if (tail && parent.nodeType === 1) parent.appendChild(makeText(tail));
      break;
    }
    if (lt > pos) {
      const txt = decodeEntities(html.slice(pos, lt));
      if (txt && parent.nodeType === 1) parent.appendChild(makeText(txt));
      pos = lt;
    }
    if (html.startsWith("<!--", pos)) {
      const end = html.indexOf("-->", pos + 4);
      pos = end === -1 ? len : end + 3;
      continue;
    }
    if (/^<!doctype/i.test(html.slice(pos))) {
      const end = html.indexOf(">", pos);
      pos = end === -1 ? len : end + 1;
      continue;
    }
    if (html.startsWith("</", pos)) {
      const end = html.indexOf(">", pos + 2);
      const closeTag = html.slice(pos + 2, end === -1 ? len : end).trim().toUpperCase();
      pos = end === -1 ? len : end + 1;
      for (let k = stack.length - 1; k >= 1; k--) {
        if (stack[k].tagName === closeTag) { stack.length = k; break; }
      }
      continue;
    }
    const tagMatch = /^<([a-zA-Z][a-zA-Z0-9-]*)/.exec(html.slice(pos));
    if (!tagMatch) { pos++; continue; }
    const tagName = tagMatch[1].toLowerCase();
    pos += tagMatch[0].length;
    const attrs = new Map();
    let selfClosing = false;
    while (pos < len) {
      while (pos < len && /\s/.test(html[pos])) pos++;
      if (html.startsWith("/>", pos)) { selfClosing = true; pos += 2; break; }
      if (html[pos] === ">") { pos++; break; }
      const nameM = /^([a-zA-Z0-9_:-]+)/.exec(html.slice(pos));
      if (!nameM) { pos++; continue; }
      const attrName = nameM[1].toLowerCase();
      pos += nameM[0].length;
      while (pos < len && /\s/.test(html[pos])) pos++;
      let val = "";
      if (html[pos] === "=") {
        pos++;
        while (pos < len && /\s/.test(html[pos])) pos++;
        if (html[pos] === '"' || html[pos] === "'") {
          const q = html[pos++];
          const endQ = html.indexOf(q, pos);
          val = decodeEntities(html.slice(pos, endQ === -1 ? len : endQ));
          pos = endQ === -1 ? len : endQ + 1;
        } else {
          const valM = /^[^\s"'=<>`]+/.exec(html.slice(pos));
          val = decodeEntities(valM ? valM[0] : "");
          pos += valM ? valM[0].length : 0;
        }
      }
      attrs.set(attrName, val);
    }
    const el = makeElement(tagName, attrs);
    if (parent === doc) {
      el.parentNode = doc;
      doc.childNodes.push(el);
    } else {
      parent.appendChild(el);
    }
    if (tagName === "html" && !doc.documentElement) doc.documentElement = el;
    if (tagName === "body" && !doc.body) doc.body = el;
    if (!selfClosing && !VOID_TAGS.has(tagName)) stack.push(el);
  }

  const getComputedStyle = (el) => {
    if (!el || NON_RENDERED_TAGS.has(el.tagName)) return { display: "none", visibility: "visible" };
    const style = el.getAttribute("style") || "";
    const disp = /(?:^|;)\s*display\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim().toLowerCase() || "block";
    const vis = /(?:^|;)\s*visibility\s*:\s*([^;]+)/i.exec(style)?.[1]?.trim().toLowerCase() || "visible";
    return { display: disp, visibility: vis };
  };

  return { document: doc, window: { getComputedStyle } };
}

test("v2.8.0 Label-less DOM context inference (Feishu atsx, aria-labelledby, ARIA table, truncated label, zero cross-bleed)", () => {
  // Runs core.scanPageFields directly in pure Node DOM (no Playwright Chromium binary needed in CI);
  // full live Chromium fill verification of the same fixture lives in tests/fill-lab/pages/v280-nolabel-feishu-workday.html.
  const vm = require("node:vm");
  const { webcrypto } = require("node:crypto");
  const html = fs.readFileSync(path.join(ROOT, "tests/fill-lab/pages/v280-nolabel-feishu-workday.html"), "utf8");
  const dom = parseMiniHtmlDocument(html);
  const sandbox = vm.createContext({
    document: dom.document,
    window: dom.window,
    location: { hostname: "example.invalid", pathname: "/v280-nolabel-feishu-workday.html" },
    CSS: { escape: (s) => String(s).replace(/([^\w-])/g, "\\$1") },
    crypto: webcrypto,
  });

  const scanFn = vm.runInContext(`(${core.scanPageFields.toString()})`, sandbox);
  const scanned = JSON.parse(JSON.stringify(scanFn("t-", true)));

  const allControls = dom.document.querySelectorAll("input, textarea, select");
  const idList = allControls.map((el) => el.id);
  // Verify Feishu hidden proxies exist in DOM (even with 1x1 box rect) and are excluded by scanPageFields
  assert.ok(idList.includes("id"));
  assert.ok(idList.includes("formControlChangeFlag"));
  assert.ok(dom.document.querySelector(".atsx-date-picker-period-hidden-input"));
  assert.equal(scanned.some((f) => f.name === "formControlChangeFlag" || f.label === "formControlChangeFlag"), false, "Feishu hidden proxy fields must be skipped");
  assert.equal(scanned.length, allControls.length - 3, "all 3 hidden proxy inputs (#id, #formControlChangeFlag, .atsx-date-picker-period-hidden-input) must be filtered out");

  // Also verify writable scan tags visible inputs and never tags hidden proxies, and map exact DOM ids
  const tagged = JSON.parse(JSON.stringify(scanFn("w-", false)));
  assert.equal(tagged.length, scanned.length);
  const byFillId = new Map(tagged.map((f) => [f.id, f]));
  assert.ok(dom.document.getElementById("fs-name").getAttribute("data-cp-fill-id"), "visible #fs-name receives data-cp-fill-id");
  assert.equal(dom.document.getElementById("id").getAttribute("data-cp-fill-id"), null, "hidden proxy #id must never be tagged");
  assert.equal(dom.document.getElementById("formControlChangeFlag").getAttribute("data-cp-fill-id"), null, "hidden proxy #formControlChangeFlag must never be tagged");
  assert.equal(dom.document.querySelector(".atsx-date-picker-period-hidden-input").getAttribute("data-cp-fill-id"), null, "hidden period proxy must never be tagged");
  const unknownTagged = byFillId.get(dom.document.getElementById("fs-unknown").getAttribute("data-cp-fill-id"));
  assert.equal(unknownTagged?.label, "", "#fs-unknown must have zero cross-bleed from adjacent controls");

  const nameField = scanned.find((f) => f.label === "姓名");
  const emailField = scanned.find((f) => f.label === "电子邮箱");
  const phoneField = scanned.find((f) => /phone|手机/i.test(f.label));
  const cityField = scanned.find((f) => /现居|城市|city/i.test(f.label));
  const salaryField = scanned.find((f) => f.label === "现月薪(税前)");
  const wechatField = scanned.find((f) => /微信/.test(f.label));
  const unknownField = scanned.find((f) => !f.label && f.placeholder === "请输入" && f.section === "基本信息");
  const linkedinField = scanned.find((f) => f.label === "LinkedIn");
  const certCols = scanned.filter((f) => f.section === "技能证书").map((f) => f.label);

  assert.ok(nameField, "atsx-form-item-control-wrapper resolves 姓名");
  assert.ok(emailField, "aria-labelledby resolves 电子邮箱");
  assert.ok(phoneField, "data-automation-id=phoneNumber resolves phone label");
  assert.ok(cityField, "data-testid=current-city resolves city label");
  assert.ok(salaryField, "ellipsis truncated 现月薪… recovers title=现月薪(税前)");
  assert.ok(wechatField, "concrete placeholder 请输入微信号 resolves label");
  assert.ok(unknownField, "generic placeholder 请输入 must remain unlabeled without bleeding from siblings");
  assert.ok(linkedinField, "ellipsis truncated Linked… recovers title=LinkedIn");
  assert.deepEqual(certCols, ["证书名称", "颁发机构", "获得时间", "证书名称", "颁发机构", "获得时间"], "ARIA role=table columnheaders resolve all 6 label-less cells");
});

test("v2.8.0 Anonymized multi-ATS structural replay achieves high deterministic coverage with zero unsafe fills", () => {
  // Synthetic anonymized field bundle modeled after real Beisen + SOE + Workday gaps
  const replayFields = [
    // Basic + gap fields
    field("姓名", "个人信息", { id: "r1" }),
    field("手机号码", "个人信息", { id: "r2" }),
    field("邮箱", "个人信息", { id: "r3" }),
    field("教育部一级学科", "个人信息", { id: "r4", tag: "select", options: ["控制科学与工程", "计算机科学与技术", "机械工程"] }),
    field("现月薪(税前)", "个人信息", { id: "r5" }),
    field("是否有亲属在本公司及下属单位工作？", "个人信息", { id: "r6", tag: "radio", options: ["是", "否"] }),
    // Long guidance education
    field("学校", "请填写所有高等教育经历", { id: "r7", blockKey: "e0" }),
    field("专业", "请填写所有高等教育经历", { id: "r8", blockKey: "e0" }),
    field("毕业论文/设计/作品", "请填写所有高等教育经历", { id: "r9", blockKey: "e0" }),
    // Long guidance papers
    field("是否在核心期刊有论文发表", "若有论文发表请填写论文相关信息", { id: "r10", tag: "radio", options: ["是", "否"] }),
    field("名称", "若有论文发表请填写论文相关信息", { id: "r11", blockKey: "p0" }),
    field("所属期刊", "若有论文发表请填写论文相关信息", { id: "r12", blockKey: "p0" }),
    field("发布时间", "若有论文发表请填写论文相关信息", { id: "r13", blockKey: "p0" }),
    field("作者顺序", "若有论文发表请填写论文相关信息", { id: "r14", blockKey: "p0" }),
    // Skills / Certifications
    field("证书名称", "技能证书", { id: "r15", blockKey: "c0" }),
    field("发证机构", "技能证书", { id: "r16", blockKey: "c0" }),
    field("发证日期", "技能证书", { id: "r17", blockKey: "c0" }),
    field("证书编号", "技能证书", { id: "r18", blockKey: "c0" }),
    // Unsafe / conditional fields that MUST NOT fill
    field("证明人", "若有校外实习经历，请填写实习相关信息", { id: "u1" }),
    field("证明人联系方式", "若有校外实习经历，请填写实习相关信息", { id: "u2" }),
    field("其他学校", "请填写所有高等教育经历", { id: "u3" }),
    field("其他专业", "请填写所有高等教育经历", { id: "u4" }),
    field("本专业学生人数", "请填写所有高等教育经历", { id: "u5" }),
    field("亲属姓名", "个人信息", { id: "u6" }),
  ];

  const { repeats } = core.classifyRepeatBlocks(replayFields, FICTIONAL_PROFILE);
  const resolved = new Map();
  for (const f of replayFields) {
    const rep = repeats.get(f.id);
    const val = rep ? core.repeatFieldValue(f, rep, FICTIONAL_PROFILE) : core.matchFlatField(f, FICTIONAL_PROFILE);
    if (val) resolved.set(f.id, val);
  }

  // All 18 target fields must fill deterministically
  for (let i = 1; i <= 18; i++) {
    assert.ok(resolved.get(`r${i}`), `Expected deterministic value for r${i}`);
  }
  // Zero unsafe/conditional fields may be filled
  for (let i = 1; i <= 6; i++) {
    assert.equal(resolved.get(`u${i}`), undefined, `Unsafe/conditional field u${i} must stay empty`);
  }
});

test("v2.8.0 integration: suggestValidationRepair cleans postcode, full-width email, and existing 18-digit ID without fabricating", () => {
  const { suggestValidationRepair } = core;

  assert.deepEqual(
    suggestValidationRepair({ label: "邮政编码", tag: "input", type: "text" }, { value: "200-433", source: "profile" }, ""),
    { value: "200433", reason: "邮编格式" }
  );
  assert.deepEqual(
    suggestValidationRepair({ label: "邮政编码", tag: "input", type: "text" }, { value: "２００ ４３３", source: "profile" }, ""),
    { value: "200433", reason: "邮编格式" }
  );
  assert.equal(
    suggestValidationRepair({ label: "邮政编码", tag: "input", type: "text" }, { value: "20043", source: "profile" }, ""),
    null
  );

  assert.deepEqual(
    suggestValidationRepair({ label: "电子邮箱", tag: "input", type: "email" }, { value: "lin ＠ example 。 com", source: "profile" }, ""),
    { value: "lin@example.com", reason: "邮箱格式" }
  );
  assert.equal(
    suggestValidationRepair({ label: "邮箱验证码", tag: "input", type: "text" }, { value: "lin＠example。com", source: "profile" }, ""),
    null
  );

  assert.deepEqual(
    suggestValidationRepair({ label: "身份证号", tag: "input", type: "text" }, { value: "310104 20010819 002x", source: "profile" }, ""),
    { value: "31010420010819002X", reason: "证件号格式" }
  );
  assert.equal(
    suggestValidationRepair({ label: "身份证号", tag: "input", type: "text" }, { value: "310104 20010819 002x", source: "ai" }, ""),
    null
  );
  assert.equal(
    suggestValidationRepair({ label: "身份证号", tag: "input", type: "text" }, { value: "31010420010819002", source: "profile" }, ""),
    null
  );
  assert.equal(
    suggestValidationRepair({ label: "身份证号", maxLength: 18 }, { value: "110101199901011234 ", source: "profile" }, ""),
    null
  );
});

test("v2.8.0 integration: installFieldInspector updates document.__cpInspectorNonce dynamically across re-injections", () => {
  const vm = require("node:vm");
  const posted = [];
  const listeners = new Map();
  const mkNode = (tag) => {
    const attrs = new Map();
    const classes = new Set();
    const children = [];
    const nodeListeners = new Map();
    const node = {
      nodeType: 1,
      tagName: tag.toUpperCase(),
      style: { cssText: "", display: "", top: "", left: "", setProperty() {} },
      dataset: {},
      className: "",
      textContent: "",
      value: "",
      checked: false,
      isConnected: true,
      shadowRoot: null,
      classList: {
        add: (...cs) => cs.forEach((c) => classes.add(c)),
        remove: (...cs) => cs.forEach((c) => classes.delete(c)),
        toggle: (c, v) => (v ? classes.add(c) : classes.delete(c)),
        contains: (c) => classes.has(c),
      },
      getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null),
      setAttribute: (k, v) => attrs.set(k, String(v)),
      hasAttribute: (k) => attrs.has(k),
      append: (...ns) => { ns.forEach((n) => { if (n && typeof n === "object") { n.parentElement = node; children.push(n); } }); },
      appendChild: (n) => { if (n && typeof n === "object") { n.parentElement = node; children.push(n); } return n; },
      attachShadow: () => { node.shadowRoot = mkNode("shadow"); return node.shadowRoot; },
      addEventListener: (ev, fn) => {
        if (!nodeListeners.has(ev)) nodeListeners.set(ev, []);
        nodeListeners.get(ev).push(fn);
      },
      dispatchEvent: (ev) => {
        for (const fn of nodeListeners.get(ev.type) || []) fn(ev);
      },
      getBoundingClientRect: () => ({ top: 100, left: 50, width: 120, height: 32 }),
      focus() {},
      select() {},
      closest(sel) {
        if (sel === "button[data-action]" && node.tagName === "BUTTON" && node.dataset.action) return node;
        return null;
      },
      querySelector(sel) {
        for (const c of children) {
          if (matches(c, sel)) return c;
          const deep = c.querySelector?.(sel);
          if (deep) return deep;
        }
        return null;
      },
      querySelectorAll(sel) {
        const out = [];
        for (const c of children) {
          if (matches(c, sel)) out.push(c);
          if (c.querySelectorAll) out.push(...c.querySelectorAll(sel));
        }
        return out;
      },
    };
    return node;
  };
  function matches(node, sel) {
    if (!node || node.nodeType !== 1) return false;
    if (sel === "*") return true;
    const attrM = /^\[data-cp-fill-id="([^"]+)"\]$/.exec(sel);
    if (attrM) return node.getAttribute("data-cp-fill-id") === attrM[1];
    const actM = /^\[data-action="([^"]+)"\]$/.exec(sel);
    if (actM) return node.dataset.action === actM[1];
    if (sel.startsWith(".")) {
      const cls = sel.slice(1);
      return node.classList.contains(cls) || String(node.className || "").split(/\s+/).includes(cls);
    }
    return false;
  }

  const input = mkNode("input");
  input.setAttribute("data-cp-fill-id", "f-1");
  input.value = "林知远";
  const docEl = mkNode("html");
  docEl.append(input);
  let hostNode = null;
  const doc = {
    documentElement: docEl,
    createElement: (tag) => mkNode(tag),
    createTextNode: (t) => ({ nodeType: 3, textContent: t }),
    getElementById: (id) => (hostNode && hostNode.id === id ? hostNode : null),
    querySelector: (sel) => docEl.querySelector(sel),
    querySelectorAll: (sel) => docEl.querySelectorAll(sel),
    addEventListener: (ev, fn) => {
      if (!listeners.has(ev)) listeners.set(ev, []);
      listeners.get(ev).push(fn);
    },
  };
  const origAppend = docEl.appendChild;
  docEl.appendChild = (n) => { if (n.id === "jobcompass-field-inspector") hostNode = n; return origAppend(n); };

  const win = {
    innerWidth: 1200,
    dispatchEvent() {},
    postMessage: (msg) => posted.push(msg),
  };
  const sandbox = vm.createContext({
    document: doc,
    window: win,
    CustomEvent: class { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    Event: class { constructor(type) { this.type = type; } },
    setTimeout,
    clearTimeout,
  });

  const installer = vm.runInContext(`(${core.installFieldInspector.toString()})`, sandbox);
  const meta = { "f-1": { id: "f-1", label: "姓名", source: "profile", confidence: "high", mappingKey: "name" } };

  // First install with nonce-A
  installer(meta, "nonce-A");
  assert.equal(doc.__cpInspectorNonce, "nonce-A");

  // Re-install on the SAME document with rotated nonce-B (simulating SW restart / re-fill)
  installer(meta, "nonce-B");
  assert.equal(doc.__cpInspectorNonce, "nonce-B");

  // Hover field, then click "撤回此项" (undo-field) and assert postMessage uses rotated nonce-B
  for (const fn of listeners.get("pointerover") || []) fn({ composedPath: () => [input] });
  const pill = hostNode.shadowRoot.querySelector(".jc-hud-pill");
  const undoBtn = hostNode.shadowRoot.querySelector('[data-action="undo-field"]');
  pill.dispatchEvent({ type: "click", target: undoBtn, preventDefault() {}, stopPropagation() {} });

  assert.equal(posted.length, 1);
  assert.equal(posted[0].__cpInspectorAction, true);
  assert.equal(posted[0].nonce, "nonce-B");
  assert.equal(posted[0].detail.action, "undo-field");
});
