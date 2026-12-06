const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../electron/autofill-core.js");

const m = (field, profile, rows = new Map()) => core.matchBasicField({ tag: "input", ...field }, profile, rows);

test("an IELTS score keeps its exam name where a bare number would mean nothing", () => {
  const p = { english: "雅思 6.5", languages: [{ name: "雅思", score: "6.5" }] };
  assert.equal(m({ label: "英语等级成绩", section: "个人信息" }, p), "雅思 6.5");
  assert.equal(m({ label: "外语成绩*", section: "个人基本信息" }, p), "雅思 6.5");
  assert.equal(m({ label: "英语成绩" }, p), "雅思 6.5");
  assert.equal(m({ label: "雅思成绩" }, p), "6.5");
  assert.equal(m({ label: "成绩", section: "语言能力" }, p), "6.5");
  const cet = { english: "CET-6 560", languages: [{ name: "CET-6", score: "560" }] };
  assert.equal(m({ label: "英语成绩" }, cet), "560");
  assert.equal(m({ label: "四六级分数" }, cet), "560");
});

test("是否最高学历 per education row, also when the rows sit in 基本信息", () => {
  const p = { education: [{ school: "甲大学", degree: "硕士" }, { school: "乙大学", degree: "本科" }] };
  const rows = new Map();
  const yn = { label: "是否最高学历", tag: "radio", options: ["是", "否"], section: "基本信息" };
  assert.equal(m({ label: "学校名称", section: "基本信息" }, p, rows), "甲大学");
  assert.equal(m(yn, p, rows), "是");
  assert.equal(m({ label: "学校名称", section: "基本信息" }, p, rows), "乙大学");
  assert.equal(m(yn, p, rows), "否");
});

test("是否获得国家奖学金 and 奖项类型 come from the saved awards", () => {
  const p = { awards: [{ name: "示例大学一等奖学金" }, { name: "全国大学生数学建模竞赛二等奖" }, { name: "优秀共青团员" }] };
  assert.equal(m({ label: "是否获得国家奖学金", tag: "custom-select", options: ["是", "否"], section: "教育经历" }, p), "否");
  assert.equal(m({ label: "是否获得一等奖学金", tag: "custom-select", options: ["是", "否"] }, p), "是");
  assert.equal(m({ label: "是否获得国家奖学金", tag: "custom-select", options: ["是", "否"] }, { awards: [] }), null);
  const rows = new Map();
  const type = { label: "奖项类型", tag: "custom-select", options: ["奖学金", "学科竞赛", "荣誉称号", "其他"], section: "获奖情况" };
  const got = [0, 1, 2].map(() => { m({ label: "获奖名称", section: "获奖情况" }, p, rows); return m(type, p, rows); });
  assert.deepEqual(got, ["奖学金", "学科竞赛", "荣誉称号"]);
});

test("要求待遇 and 家庭地址", () => {
  const p = { expectedSalary: "30", address: "示例市示例路 1 号" };
  assert.equal(m({ label: "要求待遇（年）", section: "基本信息" }, p), "30");
  assert.equal(m({ label: "家庭地址", section: "个人基本信息" }, p), "示例市示例路 1 号");
});

test("是否获得过国家级奖项 reads the award level, not just its name", () => {
  const p = { awards: [{ name: "全国大学生数学建模竞赛二等奖", level: "国家级" }] };
  const q = (label) => m({ label, tag: "custom-select", options: ["是", "否"] }, p);
  assert.equal(q("是否获得过国家级奖项"), "是");
  assert.equal(q("是否获得过省级奖项"), "否");
  assert.equal(q("是否获得过奖项"), "是");
});
