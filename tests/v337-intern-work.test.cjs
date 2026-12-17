// v3.3.7: a page with separate 实习经历 and 工作经历 modules gets each saved experience in one of them only.
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../electron/autofill-core.js");

const student = { education: [
  { school: "示例大学", degree: "硕士", start: "2024-09", end: "2026-06" },
  { school: "示例学院", degree: "本科", start: "2020-09", end: "2024-06" },
] };

test("实习 or 全职: the title first, else whether it began while studying", () => {
  assert.equal(core.isInternshipRow({ company: "某公司", role: "数据分析实习生", start: "2019-01" }, student), true);
  assert.equal(core.isInternshipRow({ company: "某公司", role: "全职分析师", start: "2025-01" }, student), false);
  assert.equal(core.isInternshipRow({ company: "某公司", role: "研究助理", start: "2025-06" }, student), true);
  // The summer between 本科 and 硕士 still counts as studying.
  assert.equal(core.isInternshipRow({ company: "某公司", role: "研究助理", start: "2024-07" }, student), true);
  const worked = { education: [
    { school: "示例大学", degree: "硕士", start: "2022-09", end: "2025-06" },
    { school: "示例学院", degree: "本科", start: "2015-09", end: "2019-06" },
  ] };
  // Three years of work between the degrees: 全职.
  assert.equal(core.isInternshipRow({ company: "某公司", role: "工程师", start: "2019-07", end: "2022-07" }, worked), false);
  assert.equal(core.isInternshipRow({ company: "某公司", role: "工程师", start: "2026-07" }, student), false);
  // No dates to go by: a 校招 applicant's experience is taken as an internship.
  assert.equal(core.isInternshipRow({ company: "某公司", role: "助理" }, student), true);
  assert.equal(core.isInternshipRow({ company: "某公司", role: "助理", start: "2025-01" }, {}), true);
});

test("which module a section is: 实习 only, 工作 only, or both", () => {
  assert.equal(core.experienceSectionPick("实习经历添加"), "intern");
  assert.equal(core.experienceSectionPick("工作经历"), "work");
  assert.equal(core.experienceSectionPick("实习/工作经历"), "");
  assert.equal(core.experienceSectionPick("项目经历"), "");
});

test("a page with only one experience module still takes every experience", () => {
  const fields = [
    { id: "a", label: "公司名称", section: "工作经历", tag: "input" },
    { id: "b", label: "职位名称", section: "工作经历", tag: "input" },
  ];
  const { repeats } = core.classifyRepeatBlocks(fields, { experiences: [{ company: "某公司", role: "实习生" }] });
  assert.equal(repeats.get("a")?.pick || "", "");
});

test("Moka's 「工作经验」 dropdown in 个人信息 is a question, not a 工作经历 list that splits the page", () => {
  const fields = [
    { id: "w", label: "工作经验", section: "工作经验", tag: "custom-select", options: ["在校生", "应届毕业生", "1 年以下"] },
    { id: "a", label: "公司名称", section: "实习经历", tag: "input" },
  ];
  const { rowIndexes } = core.classifyRepeatBlocks(fields, { experiences: [{ company: "某公司", role: "实习生" }] });
  assert.equal(rowIndexes.get("__expSplit"), undefined);
});
