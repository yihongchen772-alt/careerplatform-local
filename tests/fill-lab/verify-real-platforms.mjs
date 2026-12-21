// 真实主流平台高保真匿名夹具回归验证脚本（独立运行，不改动 tests/fill-lab/run.mjs）。
// 运行方式：
//   node tests/fill-lab/verify-real-platforms.mjs
//   node tests/fill-lab/verify-real-platforms.mjs alibaba-fusion huawei-aui
//
// 导出 `realPlatformSuites`，Wave 2 引擎修复落地后可直接并入 run.mjs。
// 全部使用虚构人物资料（林晓舟 / 复旦大学 / 南京大学 / 字节跳动），不含任何真实隐私数据。
import { chromium } from "playwright";
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
if (!globalThis.JobCompassSemantics) {
  globalThis.JobCompassSemantics = require("../../electron/autofill-semantics.cjs");
}
const core = require("../../electron/autofill-core.js");
const LAB = path.dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2);

const BASE_PROFILE = {
  fieldMemories: [], mappings: [], variantName: null,
  name: "林晓舟", phone: "13812345678", email: "linxz@example.invalid", gender: "女",
  birthDate: "2002-03-15", school: "复旦大学", targetTrack: "数据分析", graduationYear: 2026,
  preferredCities: "上海", major: "统计学", degree: "硕士", gpa: "3.8/4.0",
  educationStart: "2024-09", educationEnd: "2026-06", latestCompany: "字节跳动", latestRole: "数据分析实习生",
  education: [
    { school: "复旦大学", major: "统计学", department: "管理学院", degree: "硕士", gpa: "3.8/4.0", start: "2024-09", end: "2026-06" },
    { school: "南京大学", major: "数学与应用数学", degree: "本科", gpa: "3.7/4.0", start: "2020-09", end: "2024-06" },
  ],
  experiences: [
    { company: "字节跳动", department: "抖音电商数据组", role: "数据分析实习生", start: "2025-06", end: "2025-09", description: "负责抖音电商用户增长分析，搭建 AB 实验看板。" },
  ],
  projects: [
    { name: "校园二手交易推荐系统", role: "负责人", start: "2025-03", end: "2025-06", description: "基于协同过滤的推荐系统", responsibilities: "负责模型设计与评估" },
  ],
  awards: [
    { name: "全国大学生数学建模竞赛一等奖", issuer: "中国工业与应用数学学会", level: "国家级", date: "2023-11", description: "" },
    { name: "国家奖学金", issuer: "教育部", level: "国家级", date: "2024-10", description: "" },
  ],
  campus: [
    { name: "复旦大学研究生会", role: "学术部部长", level: "校级", start: "2024-09", end: "2025-06", description: "组织学术沙龙 12 场" },
  ],
  skills: [
    { name: "Python", level: "熟练", category: "编程语言", description: "" },
  ],
  languages: [
    { name: "CET-6", language: "英语", score: "560", date: "2023-06" },
  ],
  papers: [
    { title: "Adaptive Causal Attribution in Growth Systems", type: "论文", journal: "Journal of Data Science", publishDate: "2025-04", authorOrder: "第一作者", summary: "提出因果归因框架。" },
  ],
  certifications: [
    { name: "软件设计师（中级）", issuer: "软考办", date: "2024-05", score: "合格", number: "DEMO-CERT-01", validUntil: "2027-05-01" },
  ],
  researchDirection: "因果推断与增长分析", rank: "前 10%", acceptAdjust: "是", acceptRelocate: "是",
  courses: "多元统计分析、机器学习、时间序列", department: "管理学院",
  homepage: "https://github.com/linxz-example",
  politics: "共青团员", hometown: "江苏南京", ethnicity: "汉族", english: "CET-6 560", currentCity: "上海",
  targetRole: "数据分析师", selfIntro: "统计学硕士，熟悉 SQL 与 Python，做过电商增长分析。",
  relativeInCompany: "否",
  library: [], summaries: {}, extra: "",
};

function fakeAi(questions) {
  return questions.map((q) => {
    if (q.kind === "multi-choice") {
      if (/外派时长/.test(q.label)) {
        const hit = (q.options || []).find((o) => /3-6个月/.test(o));
        return hit ? { id: q.id, answer: hit, values: [hit] } : { id: q.id, answer: "NEEDS_MANUAL_INPUT" };
      }
      if (/意向工作地点/.test(q.label)) {
        const picks = (q.options || []).filter((o) => /^(?:上海|南京)$/.test(o));
        return picks.length ? { id: q.id, answer: picks.join("、"), values: picks } : { id: q.id, answer: "NEEDS_MANUAL_INPUT" };
      }
    }
    if (q.kind === "choice" && /重大病史|亲友经营|违纪|违法/.test(q.label)) {
      const no = (q.options || []).find((o) => /^否$/.test(o));
      if (no) return { id: q.id, answer: no };
    }
    return { id: q.id, answer: "NEEDS_MANUAL_INPUT" };
  });
}

const val = (sel) => `(document.querySelector(${JSON.stringify(sel)}) || {}).value || ""`;
const selText = (sel) => `(() => { const s = document.querySelector(${JSON.stringify(sel)}); return s && s.selectedIndex > 0 ? s.options[s.selectedIndex].text : ""; })()`;
const checked = (sel) => `String(!!(document.querySelector(${JSON.stringify(sel)}) || {}).checked)`;
const txt = (sel) => `(document.querySelector(${JSON.stringify(sel)}) || {}).textContent || ""`;
const ali = (k) => `String((window.__aliState || {})[${JSON.stringify(k)}] ?? "")`;
const zy = (k) => `(() => { const v = (window.__zyState || {})[${JSON.stringify(k)}]; return Array.isArray(v) ? v.join(",") : String(v ?? ""); })()`;
const hw = (k) => `String((window.__hwState || {})[${JSON.stringify(k)}] ?? "")`;
const j51 = (k) => `String((window.__j51State || {})[${JSON.stringify(k)}] ?? "")`;
const mk = (k) => `String((window.__mokaState || {})[${JSON.stringify(k)}] ?? "")`;
const wd = (k) => `String((window.__wdState || {})[${JSON.stringify(k)}] ?? "")`;
const mod = (k) => `String((window.__modernState || {})[${JSON.stringify(k)}] ?? "")`;

export const realPlatformSuites = {
  "alibaba-fusion": [[
    { label: "姓名", read: val('[id="tfitem_1.name"]'), expect: "林晓舟" },
    { label: "国家/地区(.deep-select)", read: ali("country"), expect: "中国大陆" },
    { label: "手机号(+86旁)", read: val("#mobile-number"), expect: "13812345678" },
    { label: "区号+86未被覆盖", read: ali("phoneArea"), expect: "+86" },
    { label: "家庭所在城市(.deep-select)", read: ali("homeCity"), expect: /南京/ },
    { label: "学校所在城市(.deep-select)", read: ali("schoolCity"), expect: /上海/ },
    { label: "最高学历(.deep-select)", read: ali("topDegree"), expect: "硕士" },
    { label: "教育 学校全称(.deep-select)", read: ali("eduSchool"), expect: "复旦大学" },
    { label: "教育 学历(.deep-select)", read: ali("eduDegree"), expect: "硕士" },
    { label: "教育 专业", read: val('[id="tfitem_2.major"]'), expect: "统计学" },
    { label: "起止时间 开始(.deep-range-picker)", read: val("#edu-start"), expect: "2024-09" },
    { label: "起止时间 结束(.deep-range-picker)", read: val("#edu-end"), expect: "2026-06" },
    { label: "论文名称", read: val('[id="tfitem_10.paperTitle"]'), expect: /Adaptive Causal Attribution/ },
    { label: "会议/期刊(.deep-select)", read: ali("paperVenue"), expect: "Journal of Data Science" },
    { label: "是否第一二通讯作者", read: ali("mainAuthor"), expect: "是" },
    { label: "申请工作需知(绝不自动勾选)", read: checked("#agree-notice"), expect: "false" },
    { label: "隐私声明(绝不自动勾选)", read: checked("#agree-privacy"), expect: "false" },
  ], {
    profile: (p) => {
      p.fieldMemories = [{ questionLabel: "国家/地区", answer: "中国大陆", contextKey: null }];
    },
  }],

  "zhiye-multi-date-matrix": [[
    { label: "姓名", read: val("#zy-name"), expect: "林晓舟" },
    { label: "政治面貌", read: zy("politics"), expect: "共青团员" },
    { label: "政治面貌参加年月(可编辑日期弹窗)", read: zy("politicsDate"), expect: "2018-05" },
    { label: "可接受外派时长(multi)", read: zy("expatDuration"), expect: /3-6个月/ },
    { label: "意向工作地点(multi)", read: zy("prefCities"), expect: /上海/ },
    { label: "海外学校匹配(英国剑桥大学->剑桥/Cambridge)", read: zy("eduSchool"), expect: /剑桥大学|Cambridge/ },
    { label: "实习 开始时间(日期弹窗)", read: zy("expStart"), expect: "2025-06" },
    { label: "实习 结束时间(日期弹窗)", read: zy("expEnd"), expect: "2025-09" },
    { label: "获奖1 名称", read: val("#aw0-name"), expect: "全国大学生数学建模竞赛一等奖" },
    { label: "获奖1 级别", read: zy("aw0Level"), expect: "国家级" },
    { label: "获奖1 描述", read: val("#aw0-desc"), expect: /数学建模/ },
    { label: "获奖2 名称", read: val("#aw1-name"), expect: "国家奖学金" },
    { label: "获奖2 级别", read: zy("aw1Level"), expect: "国家级" },
    { label: "李克特量表全部跳过", read: `String(Object.keys((window.__zyState||{}).likert||{}).length)`, expect: "0" },
    { label: "违纪处分说明 -> 无", read: val("#comp-discipline"), expect: "无" },
    { label: "违法记录说明 -> 无", read: val("#comp-law"), expect: "无" },
    { label: "重大病史 -> 否", read: zy("illness"), expect: "否" },
    { label: "亲友经营本行业 -> 否", read: zy("relative"), expect: "否" },
  ], {
    profile: (p) => {
      p.school = "英国剑桥大学";
      p.education = [{ school: "英国剑桥大学", major: "统计学", degree: "硕士", gpa: "3.8/4.0", start: "2024-09", end: "2026-06" }];
      p.medicalHistory = "否";
      p.relativeInIndustry = "否";
      p.fieldMemories = [
        { questionLabel: "政治面貌参加年月", answer: "2018-05", contextKey: null },
        { questionLabel: "可接受外派时长", answer: "3-6个月", contextKey: null },
      ];
    },
  }],

  "huawei-aui": [[
    { label: "姓名", read: val("#hw-name"), expect: "林晓舟" },
    { label: "性别(aui-select)", read: hw("gender"), expect: "女" },
    { label: "电子邮箱", read: val("#hw-email"), expect: "linxz@example.invalid" },
    { label: "证件签发国家/地区(aui-select)", read: hw("issuingCountry"), expect: "中国" },
    { label: "证件号码(不猜)", read: val("#hw-id-no"), expect: "" },
    { label: "联系电话区号保持+86", read: hw("areaCode"), expect: "+86" },
    { label: "联系电话号码", read: val("#hw-phone"), expect: "13812345678" },
    { label: "毕业院校", read: val("#hw-school"), expect: "复旦大学" },
    { label: "学历(aui-select)", read: hw("degree"), expect: "硕士" },
    { label: "专业", read: val("#hw-major"), expect: "统计学" },
    { label: "是否接受工作地变更(aui-radio)", read: hw("relocate"), expect: "是" },
    { label: "是否服从岗位调配(aui-radio)", read: hw("adjust"), expect: "是" },
  ], {
    profile: (p) => {
      p.fieldMemories = [{ questionLabel: "证件签发国家/地区", answer: "中国", contextKey: null }];
    },
  }],

  "51job-element-month": [[
    { label: "项目名称", read: val("#projName"), expect: "校园二手交易推荐系统" },
    { label: "项目角色", read: val("#projRole"), expect: "负责人" },
    { label: "项目开始(el-month-table)", read: j51("startTime"), expect: "2025-03" },
    { label: "项目结束(el-month-table)", read: j51("endTime"), expect: "2025-06" },
    { label: "项目描述填写后清空校验提示", read: val("#projDesc"), expect: /协同过滤/ },
    { label: "网页提示已消失", read: `getComputedStyle(document.getElementById("desc-error")).display`, expect: "none" },
    { label: "readFormAnswers不把提示当答案", read: `(${core.readFormAnswers.toString()})(${core.scanPageFields.toString()}).filter((a) => /请填写项目描述/.test(a.value)).length`, expect: "0" },
  ]],

  "moka-bool-cards": [[
    { label: "姓名", read: val("#mk-name"), expect: "林晓舟" },
    { label: "国家/地区(searchable sd-Select)", read: mk("country"), expect: "中国" },
    { label: "英语能力(searchable sd-Select)", read: mk("english"), expect: "大学英语六级" },
    { label: "读写(searchable sd-Select)", read: mk("readwrite"), expect: "熟练" },
    { label: "教育1 学校(已填不覆盖)", read: val("#edu0-school"), expect: "复旦大学" },
    { label: "教育1 学历(已填不覆盖)", read: mk("edu0Degree"), expect: "硕士" },
    { label: "教育1 学制(已填不覆盖)", read: mk("edu0Years"), expect: "2年" },
    { label: "教育2 学校(覆盖未选择)", read: mk("edu1School"), expect: "南京大学" },
    { label: "教育2 专业", read: val("#edu1-major"), expect: "数学与应用数学" },
    { label: "教育2 学历(覆盖--)", read: mk("edu1Degree"), expect: "本科" },
    { label: "教育2 学制(覆盖暂无)", read: mk("edu1Years"), expect: "4年" },
    { label: "是否有实习经历(bool_info展开)", read: mk("hasIntern"), expect: "是" },
    { label: "实习 公司(展开后填入)", read: val("#int-company"), expect: "字节跳动" },
    { label: "实习 所在部门", read: val("#int-dept"), expect: "抖音电商数据组" },
    { label: "实习 担任职务", read: val("#int-role"), expect: "数据分析实习生" },
    { label: "实习 开始年(split sd-Select)", read: mk("intStartY"), expect: "2025" },
    { label: "实习 开始月(split sd-Select)", read: mk("intStartM"), expect: "6" },
    { label: "是否有项目经验(bool_info展开)", read: mk("hasProj"), expect: "是" },
    { label: "项目 名称(展开后填入)", read: val("#proj-name"), expect: "校园二手交易推荐系统" },
  ], {
    profile: (p) => {
      p.fieldMemories = [
        { questionLabel: "国家/地区", answer: "中国", contextKey: null },
        { questionLabel: "读写", answer: "熟练", contextKey: null },
      ];
    },
  }],

  "bosc-soe-extra": [[
    { label: "姓名", read: val("#b-name"), expect: "林晓舟" },
    { label: "民族", read: selText("#b-nation"), expect: "汉族" },
    { label: "籍贯", read: val("#b-hometown"), expect: "江苏南京" },
    { label: "户口性质", read: selText("#b-hukou-type"), expect: "城镇户口" },
    { label: "生源地", read: val("#b-origin"), expect: "江苏南京" },
    { label: "期望年薪(万元不误填月薪18000)", read: val("#b-annual"), expect: /^(?:|21\.6)$/ },
    { label: "期望月薪(税前)", read: val("#b-monthly"), expect: "18000" },
    { label: "学习形式不误选非全日制", read: `Array.from(document.querySelectorAll('input[name="mode"]:checked')).map(n=>n.value).join(",")`, expect: "全日制" },
    { label: "调剂意愿不误选不接受", read: `Array.from(document.querySelectorAll('input[name="adj"]:checked')).map(n=>n.value).join(",")`, expect: "接受调剂" },
    { label: "绩点(GPA)", read: val("#e-gpa"), expect: "3.8" },
    { label: "绩点满分", read: val("#e-gpa-max"), expect: "4.0" },
    { label: "高考成绩", read: val("#e-gk-score"), expect: "645" },
    { label: "高考总分", read: val("#e-gk-total"), expect: "750" },
    { label: "高考省排名", read: selText("#e-gk-rank"), expect: "前5%" },
    { label: "JD含前司不误跳过空白实习卡", read: val("#w-company"), expect: "字节跳动" },
    { label: "实习职位", read: val("#w-role"), expect: "数据分析实习生" },
    { label: "汇报对象(不编造)", read: val("#w-boss"), expect: "" },
    { label: "薪酬水平(不编造)", read: val("#w-pay"), expect: "" },
    { label: "证明人(不填他人信息)", read: val("#w-ref"), expect: "" },
    { label: "证书名称", read: val("#c-name"), expect: "软件设计师（中级）" },
    { label: "证书种类", read: selText("#c-kind"), expect: "计算机类" },
    { label: "有效日期至", read: val("#c-valid"), expect: "2027-05-01" },
  ], {
    profile: (p) => {
      p.expectedSalary = "18000";
      p.fieldMemories = [
        { questionLabel: "户口性质", answer: "城镇户口", contextKey: null },
        { questionLabel: "生源地", answer: "江苏南京", contextKey: null },
        { questionLabel: "高考成绩", answer: "645", contextKey: null },
        { questionLabel: "高考总分", answer: "750", contextKey: null },
        { questionLabel: "高考省排名", answer: "前5%", contextKey: null },
      ];
    },
  }],

  "workday-card-labels": [[
    { label: "6位内推码留空", read: val("#wd-ref"), expect: "" },
    { label: "导航栏不串扰6位内推码标签", read: `(${core.scanPageFields.toString()})("wd-", true).find((f) => /内推码/.test(f.label))?.label || ""`, expect: /^(?!.*基本信息)[\s\S]*内推码/ },
    { label: "地点搜索选中上海", read: wd("location"), expect: "上海" },
    { label: "LinkedIn(已保存时填入)", read: val("#wd-linkedin"), expect: "https://www.linkedin.com/in/linxz-example" },
    { label: "教育1 学校", read: val("#education-1--schoolName"), expect: "复旦大学" },
    { label: "教育1 学位", read: wd("deg1"), expect: /Master/ },
    { label: "教育2 学校(删除按钮不扰序数)", read: val("#education-2--schoolName"), expect: "南京大学" },
    { label: "教育2 学位(删除按钮不扰序数)", read: wd("deg2"), expect: /Bachelor/ },
  ], {
    page: "workday-card-labels",
    profile: (p) => {
      p.homepage = "https://www.linkedin.com/in/linxz-example";
    },
  }],

  "workday-card-labels-no-linkedin": [[
    { label: "LinkedIn不误填GitHub", read: val("#wd-linkedin"), expect: "" },
    { label: "教育2 学校", read: val("#education-2--schoolName"), expect: "南京大学" },
  ], {
    page: "workday-card-labels",
  }],

  "modern-ui-kits": [[
    { label: "Radix/Base UI 政治面貌", read: mod("radixPol"), expect: "共青团员" },
    { label: "MUI Select 性别", read: mod("muiGender"), expect: "女" },
    { label: "MUI Autocomplete 意向城市", read: mod("muiCity"), expect: "上海" },
    { label: "Headless UI 最高学历", read: mod("hlDeg"), expect: "硕士" },
    { label: "120项原生select(第105项中国)", read: selText("#big-country"), expect: "中国" },
    { label: "120项自定义listbox(第110项统计学)", read: mod("bigMajor"), expect: "统计学" },
    { label: "ATS Full Name", read: val("#ats-name"), expect: "林晓舟" },
    { label: "ATS Email", read: val("#ats-email"), expect: "linxz@example.invalid" },
    { label: "ATS Phone", read: val("#ats-phone"), expect: "13812345678" },
    { label: "ATS Current Company", read: val("#ats-company"), expect: "字节跳动" },
    { label: "ATS Current Location", read: val("#ats-loc"), expect: /^(?:上海|Shanghai)$/ },
    { label: "ATS School", read: val("#ats-school"), expect: "复旦大学" },
    { label: "ATS Major", read: val("#ats-major"), expect: "统计学" },
    { label: "ATS Degree", read: selText("#ats-degree"), expect: "Master" },
  ], {
    profile: (p) => {
      p.fieldMemories = [{ questionLabel: "国籍/国家", answer: "中国", contextKey: null }];
    },
  }],
};

async function runSuite(browser, base, name, [checks, opts = {}]) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 960 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(e.message));
  try {
    await page.goto(`${base}/pages/${opts.page || name}.html`, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(opts.wait ?? 300);
    const taskId = "real-lab";
    for (const f of page.frames()) {
      await f.evaluate(`document.documentElement.setAttribute("data-cp-task", ${JSON.stringify(taskId)})`).catch(() => {});
    }
    const aiQuestions = [];
    let drafts = [];
    const adapter = {
      url: () => page.url(),
      stillOnPage: (u) => page.url() === u,
      taskId,
      frames: async () => page.frames(),
      run: (frame, fn, args = []) => frame.evaluate(`(${fn.toString()})(${args.map((a) => JSON.stringify(a)).join(",")})`),
      api: async (apiName, init) => {
        if (apiName.startsWith("profile")) {
          return {
            ok: true,
            json: async () => {
              const copy = structuredClone(BASE_PROFILE);
              if (opts.profile) opts.profile(copy);
              return copy;
            },
          };
        }
        if (apiName === "answer-questions") {
          const body = JSON.parse(init.body);
          if (body.cacheOnly) {
            return { ok: true, json: async () => ({ answers: [], aiSkipped: true, aiCallsMade: 0 }) };
          }
          aiQuestions.push(...body.questions);
          return { ok: true, json: async () => ({ answers: fakeAi(body.questions) }) };
        }
        return { ok: false, json: async () => ({}) };
      },
      status: () => {},
      uploadResume: async () => 0,
      getDrafts: () => drafts,
      setDrafts: (l) => { drafts = l; },
      getPlan: () => null,
      setPlan: async () => {},
      archiveScope: () => `page:real-lab:${name}`,
    };
    const aiMode = process.env.AI_MODE === "off" || process.env.AI_MODE === "cache" || process.env.AI_MODE === "fill" ? process.env.AI_MODE : "fill";
    const started = Date.now();
    const runResult = await core.runAutofillCore(adapter, "resume-1", { aiMode, modules: core.AUTOFILL_MODULES || undefined, ...(opts.options || {}) });
    const elapsed = Date.now() - started;
    await page.waitForTimeout(250);

    let pass = 0;
    const lines = [];
    for (const c of checks) {
      let actual;
      try { actual = await page.mainFrame().evaluate(c.read); }
      catch (e) { actual = `<<error ${e.message.slice(0, 80)}>>`; }
      actual = actual == null ? "" : String(actual).trim();
      const ok = c.expect instanceof RegExp ? c.expect.test(actual) : actual === c.expect;
      if (ok) pass++;
      lines.push(`  ${ok ? "✓" : "✗"} ${c.label.padEnd(28)} 实际=${JSON.stringify(actual).slice(0, 56)}${ok ? "" : `  期望=${c.expect instanceof RegExp ? c.expect : JSON.stringify(c.expect)}`}`);
    }
    console.log(`\n=== ${name}  ${pass}/${checks.length} 通过  (${elapsed}ms, aiMode=${runResult?.aiMode}, aiCalls=${runResult?.aiCalls}, skipped=${runResult?.aiSkippedCount}, unfilledForAi=${runResult?.unfilledForAi}) ===`);
    console.log(lines.join("\n"));
    if (aiQuestions.length) console.log(`  交给 AI 的字段: ${aiQuestions.map((q) => `${q.label}(${q.kind})`).join("、")}`);
    if (errors.length) console.log(`  页面报错: ${errors.slice(0, 3).join(" | ")}`);
    return { name, pass, fail: checks.length - pass, total: checks.length, errors: errors.length, aiCalls: runResult?.aiCalls || 0, aiQuestions: aiQuestions.length };
  } finally {
    await page.close().catch(() => {});
  }
}

async function main() {
  const server = http.createServer((req, res) => {
    const pathname = decodeURIComponent(new URL(req.url, "http://x").pathname);
    const file = path.join(LAB, pathname);
    if (!file.startsWith(LAB) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404); res.end(); return;
    }
    const type = file.endsWith(".html") ? "text/html; charset=utf-8" : file.endsWith(".css") ? "text/css" : "application/javascript";
    res.writeHead(200, { "Content-Type": type });
    fs.createReadStream(file).pipe(res);
  });
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ headless: true });
  const results = [];
  try {
    for (const [name, def] of Object.entries(realPlatformSuites)) {
      if (only.length && !only.includes(name)) continue;
      results.push(await runSuite(browser, base, name, def));
    }
  } finally {
    await browser.close().catch(() => {});
    server.closeAllConnections?.();
    server.close();
  }
  const pass = results.reduce((a, r) => a + r.pass, 0);
  const fail = results.reduce((a, r) => a + r.fail, 0);
  const total = results.reduce((a, r) => a + r.total, 0);
  console.log("\n===== REAL-PLATFORMS BASELINE SUMMARY =====");
  for (const r of results) {
    console.log(`  ${r.name.padEnd(32)} ${r.pass}/${r.total} pass (${r.fail} fail)`);
  }
  console.log(`  TOTAL                            ${pass}/${total} pass (${fail} fail)`);
  process.exit(fail === 0 && results.length > 0 ? 0 : 1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => { console.error(err); process.exit(1); });
}
