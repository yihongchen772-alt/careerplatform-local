const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../electron/autofill-core.js");

const profile = {
  education: [
    { school: "示例理工大学", major: "机械工程 · 控制方向", degree: "硕士", start: "2025-08", end: "2027-02" },
    { school: "示例大学", major: "测控技术与仪器", degree: "学士", start: "2020-08", end: "2024-06" },
  ],
  campus: [{ name: "学生会", role: "新媒体中心负责人" }, { name: "班级", role: "团支书" }],
  experiences: [], languages: [], rank: "前20%", expectedSalary: "30",
};
const degrees = ["经济学学士", "工学学士", "理学学士", "工商管理硕士", "管理学硕士", "理学硕士", "工学硕士", "工程硕士"];
const resolve = (fields) => {
  const ri = new Map();
  return fields.map((f) => { const info = core.resolveRepeatField(f, ri); return info && core.repeatFieldValue(f, info, profile); });
};

test("学位 picks the discipline of the major, 学历 and 学位 count separately", () => {
  const s = "教育经历";
  const out = resolve([
    { label: "学校", tag: "input", section: s }, { label: "学历", tag: "custom-select", options: ["本科", "硕士研究生"], section: s },
    { label: "学位", tag: "custom-select", options: degrees, section: s },
    { label: "学校", tag: "input", section: s }, { label: "学历", tag: "custom-select", options: ["本科", "硕士研究生"], section: s },
    { label: "学位", tag: "custom-select", options: degrees, section: s },
  ]);
  assert.deepEqual(out, ["示例理工大学", "硕士研究生", "工学硕士", "示例大学", "本科", "工学学士"]);
});

test("unknown discipline never falls back to the first titled option", () => {
  assert.equal(core.matchDegreeOption({ label: "学位", options: degrees }, "硕士", { major: "" }), null);
});

test("取得学位日期 is the row end; 曾任职务 lists undated posts on the 本科 row", () => {
  const s = "教育经历";
  const out = resolve([
    { label: "学校", tag: "input", section: s }, { label: "曾任职务", tag: "input", section: s }, { label: "取得学位日期", tag: "input", section: s, placeholder: "YYYY-MM-DD" },
    { label: "学校", tag: "input", section: s }, { label: "曾任职务", tag: "input", section: s }, { label: "取得学位日期", tag: "input", section: s, placeholder: "YYYY-MM-DD" },
  ]);
  assert.equal(out[1], "无");
  assert.match(String(out[2]), /2027-02/);
  assert.equal(out[4], "新媒体中心负责人、团支书");
  assert.match(String(out[5]), /2024-06/);
});

test("bracketed 接受 options and the 过往经历 section", () => {
  const trip = core.matchBasicField({ label: "能否接受出差", tag: "custom-select", options: ["接受（含海外）（1个月以上）", "接受（1个月以内）", "不接受"] }, { ...profile, acceptAdjust: "接受" }, new Map());
  assert.equal(trip, "接受（含海外）（1个月以上）");
  assert.equal(core.matchBasicField({ label: "期望税前年薪（万元）", tag: "input" }, profile, new Map()), "30");
});

test("other portals' wording (Moka / 北森 / 飞书) maps to the same answers", () => {
  const p = { education: [{ school: "甲大学", major: "计算机科学与技术", degree: "本科" }], campus: [], expectedSalary: "25", acceptAdjust: "是" };
  const m = (label, options) => core.matchBasicField({ label, tag: options ? "custom-select" : "input", options }, p, new Map());
  assert.equal(m("期望年收入"), "25");
  assert.equal(m("期望工资（月）"), "25");
  assert.equal(m("是否愿意出差", ["是", "否"]), "是");
  assert.equal(m("出差意愿", ["接受（短期）", "接受（长期）", "不接受"]), "接受（短期）");
  assert.equal(m("学位名称", ["理学学士", "工学学士", "管理学学士"]), "工学学士");
  // A plain 学士 / 硕士 list keeps working.
  assert.equal(core.matchDegreeOption({ label: "学位", options: ["学士", "硕士", "博士"] }, "工学学士", p.education[0]), "学士");
});
