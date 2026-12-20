const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const corePath = path.join(__dirname, "..", "electron", "autofill-core.js");
const coreSrc = fs.readFileSync(corePath, "utf8");
const core = require(corePath);

test("autofill-core.js contains no literal require( calls", () => {
  assert.doesNotMatch(coreSrc, /\brequire\s*\(/);
});

test("0086 phone inputs are not mistaken for country-code boxes and format cleanly", () => {
  const profile = { phone: "13812345678" };
  const phone00 = {
    id: "p0",
    tag: "input",
    type: "text",
    label: "手机号码",
    placeholder: "号码前请加00及国际区号",
    section: "个人信息",
  };
  assert.equal(core.matchPhoneChoice(phone00, profile), null);
  assert.equal(core.matchBasicField(phone00, profile), "008613812345678");
  assert.equal(core.normalizePhone(phone00, "13812345678"), "008613812345678");
  assert.equal(core.normalizePhone(phone00, "008613812345678"), "008613812345678");
  assert.equal(core.normalizePhone(phone00, "+86 138-1234-5678"), "008613812345678");

  // Normal mainland phone box strips 0086 too
  const plainPhone = { id: "p1", tag: "input", type: "text", label: "手机号码", placeholder: "请输入手机号" };
  assert.equal(core.normalizePhone(plainPhone, "008613812345678"), "13812345678");

  // Real country-code boxes keep returning +86
  const codeInput = { id: "c0", tag: "input", type: "text", label: "国际区号", placeholder: "如+86" };
  const codeSelect = { id: "c1", tag: "custom-select", label: "手机号码", placeholder: "请选择" };
  assert.equal(core.matchPhoneChoice(codeInput, profile), "+86");
  assert.equal(core.matchPhoneChoice(codeSelect, profile), "+86");

  // Validation repair adds 0086 when Beisen reports 号码前请加00及国际区号
  const repair = core.suggestValidationRepair(phone00, { value: "13812345678" }, "网页提示：号码前请加00及国际区号");
  assert.deepEqual(repair, { value: "008613812345678", reason: "国际区号格式" });
  const stripRepair = core.suggestValidationRepair(plainPhone, { value: "008613812345678" }, "网页提示：手机号格式有误");
  assert.deepEqual(stripRepair, { value: "13812345678", reason: "手机号格式" });
});

test("单位介绍 / 公司简介 in 实习经历 are not counted as company or internship description", () => {
  assert.equal(core.experienceFieldKind("实习经历 单位名称", true, "单位名称"), "company");
  assert.equal(core.experienceFieldKind("实习经历 单位介绍", true, "单位介绍"), null);
  assert.equal(core.experienceFieldKind("实习经历 实习单位介绍", true, "实习单位介绍"), null);
  assert.equal(core.experienceFieldKind("实习经历 公司简介", true, "公司简介"), null);
  assert.equal(core.experienceFieldKind("实习经历 单位描述", true, "单位描述"), null);
  assert.equal(core.experienceFieldKind("Internship company description", true, "companydescription"), null);
  assert.equal(core.experienceFieldKind("实习经历 实习内容", true, "实习内容"), "description");
  assert.equal(core.experienceFieldKind("实习经历 工作职责与业绩", true, "工作职责与业绩"), "description");

  const profile = {
    experiences: [
      { company: "示例公司甲", role: "实习生", start: "2025-07", end: "2025-09", description: "工作甲" },
      { company: "示例公司乙", role: "实习生", start: "2024-07", end: "2024-09", description: "工作乙" },
      { company: "示例公司丙", role: "实习生", start: "2023-07", end: "2023-09", description: "工作丙" },
    ],
  };
  const fields = [
    { id: "f1", tag: "input", type: "text", label: "单位名称", section: "实习经历", blockKey: "b1", hasValue: false },
    { id: "f2", tag: "textarea", type: "textarea", label: "单位介绍", section: "实习经历", blockKey: "b1", hasValue: false },
    { id: "f3", tag: "input", type: "text", label: "开始时间", section: "实习经历", blockKey: "b1", hasValue: false },
    { id: "f4", tag: "input", type: "text", label: "结束时间", section: "实习经历", blockKey: "b1", hasValue: false },
    { id: "f5", tag: "textarea", type: "textarea", label: "实习内容", section: "实习经历", blockKey: "b1", hasValue: false },
  ];
  const { repeats, rowIndexes } = core.classifyRepeatBlocks(fields, profile, "", []);
  assert.equal(repeats.get("f1")?.kind, "company");
  assert.equal(repeats.get("f2"), undefined);
  assert.equal(repeats.get("f5")?.kind, "description");
  assert.equal(rowIndexes.get("experience:company:in"), 1);
  const missing = core.missingRepeatCounts(profile, rowIndexes, false, true);
  assert.deepEqual(missing, [{ group: "experience", label: "实习/工作经历", saved: 3, shown: 1 }]);
});
