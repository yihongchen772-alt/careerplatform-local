const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const core = require("../electron/autofill-core.js");
const coreSrc = fs.readFileSync(path.join(__dirname, "../electron/autofill-core.js"), "utf8");
const routeSrc = fs.readFileSync(
  path.join(__dirname, "../src/app/api/desktop-browser/answer-questions/route.ts"),
  "utf8"
);

test("1. P0 answer-questions schema & recordReference deterministic short hash", () => {
  assert.match(routeSrc, /ref:\s*z\.string\(\)\.max\(500\)/);
  assert.match(routeSrc, /label:\s*z\.string\(\)\.max\(200\)/);

  const longChineseRow = {
    company: "蒙娜丽莎集团股份有限公司数字智能制造研究院工业互联网研发中心",
    role: "高级机械控制与机电一体化算法研发实习生",
    start: "2025-06",
    end: "2026-03",
  };
  const ref1 = core.recordReference("experience", longChineseRow);
  const ref2 = core.recordReference("experience", longChineseRow);
  assert.equal(ref1, ref2, "hash must be deterministic");
  assert.ok(ref1.length <= 96, `expected <= 96 chars, got ${ref1.length}: ${ref1}`);
  assert.match(ref1, /^row:experience:h:/);

  const choices = core.profileChoices({
    experiences: [longChineseRow],
  });
  assert.ok(choices.length > 0);
  for (const c of choices) {
    assert.ok(c.ref.length <= 120, `choice ref too long: ${c.ref.length}`);
  }
});

test("2. Beisen: future date to relative availability period bucketing", () => {
  const options = ["随时", "一周内", "一个月内", "三个月内", "三个月以上", "面议"];
  const field = { id: "f1", tag: "select", label: "到岗时间", placeholder: "请选择", options };

  // > 3 months from now (2035-03 is guaranteed far future)
  const farRes = core.matchBasicField(field, { availableFrom: "2035.3" });
  assert.equal(farRes, "三个月以上");

  // <= 7 days from now
  const d5 = new Date(Date.now() + 5 * 86400000);
  const fmt = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  assert.equal(core.matchBasicField(field, { availableFrom: fmt(d5) }), "一周内");

  // <= 31 days from now
  const d20 = new Date(Date.now() + 20 * 86400000);
  assert.equal(core.matchBasicField(field, { availableFrom: fmt(d20) }), "一个月内");

  // 1~3 months from now
  const d60 = new Date(Date.now() + 60 * 86400000);
  assert.equal(core.matchBasicField(field, { availableFrom: fmt(d60) }), "三个月内");

  // Fallback to 面议 when no >3个月 bucket exists
  const limitedOpts = ["一周内", "一个月内", "面议"];
  const limitedField = { id: "f2", tag: "select", label: "到岗时间", options: limitedOpts };
  assert.equal(core.matchBasicField(limitedField, { availableFrom: "2035.3" }), "面议");
});

test("3. Moka: 目前地址 / 可否调剂 / required / error / checkbox / day_info / section cleanup", () => {
  assert.equal(
    core.matchBasicField({ id: "m1", tag: "input", type: "text", label: "目前地址" }, { currentCity: "上海" }),
    "上海"
  );
  assert.equal(
    core.matchBasicField({ id: "m2", tag: "input", type: "text", label: "现居住地址" }, { currentCity: "杭州", address: "杭州市西湖区" }),
    "杭州"
  );
  assert.equal(
    core.matchBasicField(
      { id: "m3", tag: "select", label: "可否调剂", options: ["是", "否"] },
      { acceptAdjust: "是" }
    ),
    "是"
  );
  // day_info / 年月日 date normalization via formatDateForField
  const dayVal = core.matchBasicField(
    { id: "m4", tag: "input", type: "text", label: "最早入职日期", placeholder: "日期（年月日）", sdCalendar: true, pickerType: "date" },
    { availableFrom: "2027.3" }
  );
  assert.equal(dayVal, "2027-03-01");

  // Verify DOM selectors & protections exist in autofill-core.js
  assert.match(coreSrc, /\[class\*='apply-field'\]/);
  assert.match(coreSrc, /\[class\*='required-asterisk'\]/);
  assert.match(coreSrc, /\[class\*='sd-Input-error'\]/);
  assert.match(coreSrc, /\[class\*='checkbox' i\]/);
  assert.match(coreSrc, /\[class\*='sd-Checkbox-active'\]/);
  assert.match(coreSrc, /constant-main-selector-container/);
});

test("4. Zhaopin: portal rule, .zp-radio, .select-input + .s-dialog, .zp-right-container", () => {
  assert.match(coreSrc, /zhaopin\\\.com/);
  assert.match(coreSrc, /\.zp-right-container/);
  assert.match(coreSrc, /zp-radio__item-bg/);
  assert.match(coreSrc, /\.select-input__item/);
  assert.match(coreSrc, /\.s-dialog__overlay/);
  assert.match(coreSrc, /\.s-icon-guanbi/);
  assert.ok(fs.existsSync(path.join(__dirname, "fill-lab/pages/zhaopin-resume.html")));
});

test("5. CXMT Beisen 7 real-world fixes: email/school, olympiad award, highest edu, green card/2nd nationality, english score, phoenix error, isUpgrade & until-now", () => {
  const profile = {
    email: "eason@example.com",
    nationality: "中国",
    country: "中国",
    currentCity: "新加坡",
    ethnicity: "汉族",
    english: "雅思 6.0",
    education: [
      { school: "新加坡国立大学", degree: "硕士", major: "机械工程", start: "2024-08", end: "2026-06" },
      { school: "东南大学", degree: "本科", major: "机械工程", start: "2020-09", end: "2024-06" },
    ],
    awards: [
      { name: "第 6 届全国大学生创新体验竞赛国家级二等奖", date: "2023-06", issuer: "组委会" },
      { name: "第 17 届 SEU 智能车竞赛校级二等奖", date: "2023-04", issuer: "东南大学" },
    ],
  };

  // (1) P0: 邮箱 with placeholder mentioning "学校" must NOT be hijacked as education.school
  const emailField = {
    id: "cx-email",
    tag: "input",
    type: "text",
    section: "个人信息",
    label: "邮箱",
    placeholder: "请填写个人正常使用邮箱地址，建议不要填写学校后缀邮箱地址",
  };
  assert.equal(core.matchBasicField(emailField, profile), "eason@example.com");

  // (2) P0: 奥赛奖励详细描述 must NOT map to award repeat block or shift awards[0..n]
  const olympiadField = {
    id: "cx-oly",
    tag: "textarea",
    section: "个人信息",
    label: "奥赛奖励详细描述",
    placeholder: "请输入",
  };
  const awardName0 = { id: "cx-aw0", tag: "input", section: "获奖情况", label: "获奖项", blockKey: "award-0" };
  const awardName1 = { id: "cx-aw1", tag: "input", section: "获奖情况", label: "获奖项", blockKey: "award-1" };
  assert.equal(core.awardFieldKind("奥赛奖励详细描述 请输入", "奥赛奖励详细描述", false), null);
  assert.equal(core.awardFieldKind("奖励详细描述", "奖励详细描述", false), null);
  assert.equal(core.awardFieldKind("奖励详细描述", "奖励详细描述", true), "description");
  const awardBlocks = core.classifyRepeatBlocks([olympiadField, awardName0, awardName1], profile).repeats;
  assert.equal(awardBlocks.has("cx-oly"), false);
  assert.equal(awardBlocks.get("cx-aw0")?.row, 0);
  assert.equal(awardBlocks.get("cx-aw1")?.row, 1);

  // (3) P0: 该学历是否您的最高学历？Highest education or not -> master=是, bachelor=否
  const edu0Highest = {
    id: "cx-h0",
    tag: "radio",
    section: "教育经历",
    label: "该学历是否您的最高学历？Highest education or not",
    options: ["是", "否"],
    blockKey: "edu-0",
  };
  const edu1Highest = {
    id: "cx-h1",
    tag: "radio",
    section: "教育经历",
    label: "该学历是否您的最高学历？Highest education or not",
    options: ["是", "否"],
    blockKey: "edu-1",
  };
  const eduBlocks = core.classifyRepeatBlocks([edu0Highest, edu1Highest], profile).repeats;
  assert.equal(eduBlocks.get("cx-h0")?.kind, "highest");
  assert.equal(eduBlocks.get("cx-h1")?.kind, "highest");
  assert.equal(core.repeatFieldValue(edu0Highest, eduBlocks.get("cx-h0"), profile), "是");
  assert.equal(core.repeatFieldValue(edu1Highest, eduBlocks.get("cx-h1"), profile), "否");

  // (4) P1: 绿卡国家 & 第二国籍 must NOT be filled as 中国
  assert.equal(
    core.matchBasicField({ id: "cx-gc", tag: "custom-select", section: "个人信息", label: "绿卡国家Country Of The Green Card" }, profile),
    null
  );
  assert.equal(
    core.matchBasicField({ id: "cx-n2", tag: "custom-select", section: "个人信息", label: "第二国籍The Second Nationality" }, profile),
    null
  );

  // (5) P1: 高考 外语单科成绩 must NOT be filled as 雅思 6.0; 英语等级成绩 must NOT fill 雅思 6.0 when preceding 英语等级 is 四级
  assert.equal(
    core.matchBasicField({ id: "cx-gk", tag: "input", section: "高考信息", label: "外语单科成绩", placeholder: "请输入" }, profile),
    null
  );
  const engLevelField = { id: "cx-el", tag: "custom-select", section: "个人信息", label: "英语等级", currentValue: "四级", hasValue: true };
  const engScoreField = { id: "cx-es", tag: "input", section: "个人信息", label: "英语等级成绩", placeholder: "请输入" };
  assert.equal(core.matchBasicField(engScoreField, profile, null, [engLevelField, engScoreField]), null);
  // When preceding level matches profile (雅思), score returns pure number 6.0
  const ieltsLevelField = { id: "cx-el2", tag: "custom-select", section: "个人信息", label: "英语等级", currentValue: "雅思", hasValue: true };
  assert.equal(core.matchBasicField(engScoreField, profile, null, [ieltsLevelField, engScoreField]), "6.0");

  // (6) P1: validatePageFields detects Beisen .form-item__error and .phoenix-input--statusError
  assert.match(coreSrc, /\.form-item__error/);
  assert.match(coreSrc, /\.phoenix-input--statusError/);
  assert.match(coreSrc, /\.phoenix-input__input--statusError/);

  // (7) P1: 是否专升本 deterministic derivation (普通四年制本科 -> 否) & Beisen 至今 fallback
  const upgradeField = {
    id: "cx-up",
    tag: "custom-select",
    section: "教育经历",
    label: "是否专升本",
    options: ["是", "否"],
    blockKey: "edu-1",
  };
  const upBlocks = core.classifyRepeatBlocks([edu0Highest, edu1Highest, upgradeField], profile).repeats;
  assert.equal(upBlocks.get("cx-up")?.kind, "isUpgrade");
  assert.equal(core.repeatFieldValue(upgradeField, upBlocks.get("cx-up"), profile), "否");
  assert.equal(
    core.matchBasicField({ id: "cx-up-flat", tag: "custom-select", label: "是否专升本", options: ["是", "否"] }, profile),
    "否"
  );
  // If profile has a 专升本 education, return 是
  const upgradeProfile = {
    education: [{ school: "某学院", degree: "本科（专升本）", major: "计算机", start: "2022-09", end: "2024-06" }],
  };
  assert.equal(
    core.matchBasicField({ id: "cx-up-yes", tag: "custom-select", label: "是否专升本", options: ["是", "否"] }, upgradeProfile),
    "是"
  );
  // Verify Beisen 至今 fallback logic exists in fillCustomSelects
  assert.match(coreSrc, /const untilOpt = visibleOptions\(container\)/);
  assert.match(coreSrc, /const nowBtn = Array\.from\(cal\.querySelectorAll/);
});
