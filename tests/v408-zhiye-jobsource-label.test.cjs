const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const corePath = path.join(__dirname, "..", "electron", "autofill-core.js");
const coreSrc = fs.readFileSync(corePath, "utf8");
const core = require(corePath);

test("带别家公司名的渠道（XX官网）换成通用说法，能匹配这家公司下拉里的「公司官网」", () => {
  const profile = { jobSource: "示例科技官网" };
  const field = { id: "j1", tag: "custom-select", label: "从哪里获得招聘信息？", options: ["校园招聘会", "公司官网", "朋友推荐", "其他"] };
  const value = core.matchBasicField(field, profile);
  assert.equal(value, "公司官网");
  assert.equal(core.matchFieldOption(field, value), "公司官网");
});

test("选项叫「企业官网」时也能选上", () => {
  const field = { id: "j2", tag: "custom-select", label: "招聘信息来源", options: ["企业官网", "招聘会", "其他"] };
  const value = core.matchBasicField(field, { jobSource: "另一家公司官方网站" });
  assert.equal(core.matchFieldOption(field, value), "企业官网");
});

test("本来就通用的渠道不被改写", () => {
  const field = { id: "j3", tag: "input", type: "text", label: "招聘信息来源" };
  assert.equal(core.matchBasicField(field, { jobSource: "招聘会" }), "招聘会");
  assert.equal(core.matchBasicField(field, { jobSource: "公司官网" }), "公司官网");
});

test("给 AI 的题目里，没有任何标题的选择字段不再送出（label 为 null 会让整批被拒）", () => {
  assert.match(coreSrc, /candidates\.filter\(\(q\) => typeof q\.label === "string" && q\.label\.trim\(\)\)\.map/);
  assert.match(coreSrc, /!atsAutoParsed && \(field\.label \|\| field\.placeholder \|\| field\.name\)\) candidates\.push/);
});

const autopilot = require("../electron/autopilot-core.cjs");

function plan(fields, rawIssues, profile) {
  return autopilot.planValidationRepairs({
    fields,
    rawIssues,
    profile,
    suggestValidationRepair: core.suggestValidationRepair,
    isNeverGuessField: core.isNeverGuessField || (() => false),
    isThirdPartyField: core.isThirdPartyField,
    matchBasicField: core.matchBasicField,
    matchFieldOption: core.matchFieldOption,
  });
}

test("页面已有值、网页只留一句过期的「必填」：不当作问题，也不重写同样的值", () => {
  const field = { id: "e1", tag: "custom-select", label: "民族", hasValue: true, required: true, options: ["汉族", "白族"] };
  const { report, repairPairs } = plan([field], [{ id: "e1", label: "民族", message: "必填" }], { ethnicity: "白族" });
  assert.equal(report.items.length, 0);
  assert.equal(repairPairs.length, 0);
});

test("资料「成都」与页面「成都市」只差后缀：不再重写", () => {
  const field = { id: "c1", tag: "input", type: "text", label: "现居住地", hasValue: true, currentValue: "成都市", required: true };
  const { repairPairs } = plan([field], [{ id: "c1", label: "现居住地", message: "内容有误" }], { currentCity: "成都" });
  assert.equal(repairPairs.length, 0);
});

test("真正空着的必填项照样能补", () => {
  const field = { id: "e2", tag: "custom-select", label: "民族", hasValue: false, required: true, options: ["汉族", "白族"] };
  const { repairPairs } = plan([field], [{ id: "e2", label: "民族", message: "必填项尚未填写" }], { ethnicity: "白族" });
  assert.equal(repairPairs.length, 1);
  assert.equal(repairPairs[0].value, "白族");
});

test("有具体要求的提示（字数上限）不被当成空洞的必填提示", () => {
  const field = { id: "t1", tag: "textarea", label: "毕业论文", hasValue: true, currentValue: "x".repeat(150), maxLength: 100 };
  const { report } = plan([field], [{ id: "t1", label: "毕业论文", message: "最多输入100个字" }], {});
  assert.equal(report.items.length, 1);
});

test("同一步填表后指纹变了（控件变多、状态变了）仍算同一步；换步骤、换页面才算新的", () => {
  const before = "https://a.zhiye.com/form|FORM_STEP|0|80|姓名,手机";
  const after = "https://a.zhiye.com/form|REVIEW_AND_SUBMIT|0|112|姓名,手机,邮箱";
  assert.equal(autopilot.formStepKey(before), autopilot.formStepKey(after));
  assert.notEqual(autopilot.formStepKey("https://a.com/f|FORM_STEP|1/3|9|x"), autopilot.formStepKey("https://a.com/f|FORM_STEP|2/3|9|x"));
  assert.notEqual(autopilot.formStepKey(before), autopilot.formStepKey("https://a.zhiye.com/other|FORM_STEP|0|80|姓名"));
  assert.equal(autopilot.formStepKey(""), "");
  assert.equal(autopilot.formStepKey("empty"), "");
});

const EDU_PROFILE = {
  thesis: "示例硕士论文题目",
  rank: "前10%",
  currentCity: "成都",
  education: [
    { school: "武汉大学", major: "统计学", degree: "硕士", start: "2024-09", end: "2027-06" },
    { school: "牛津大学", major: "示例课程暑期交流项目", degree: "其他", start: "2022-07", end: "2022-08" },
    { school: "武汉大学", major: "应用数学", degree: "本科", start: "2020-09", end: "2024-06" },
  ],
};
const EDU_LABELS = ["学校名称", "城市", "开始时间", "结束时间", "专业名称", "学历", "硕士学位类型", "毕业论文/设计/作品", "班级排名"];
function eduFields() {
  const fields = [];
  for (let block = 0; block < 3; block++) {
    EDU_LABELS.forEach((label, i) => fields.push({
      id: `c0-b${block}-${i}`, tag: "input", type: "text", label, placeholder: "", name: "", section: "教育经历",
      blockKey: `education:b${block}`, mappingKey: `k${block}-${i}`,
    }));
  }
  return fields;
}

test("硕士学位类型不是学历：不拿「硕士 / 本科」去填", () => {
  const fields = eduFields();
  const { repeats } = core.classifyRepeatBlocks(fields, EDU_PROFILE, "", []);
  for (const block of [0, 1, 2]) {
    const field = fields.find((f) => f.id === `c0-b${block}-6`);
    assert.equal(repeats.get(field.id).kind, "masterType");
    assert.equal(core.repeatFieldValue(field, repeats.get(field.id), EDU_PROFILE), null);
  }
});

test("教育经历里的「城市」是这所学校的所在地，不是现居城市", () => {
  const fields = eduFields();
  const { repeats } = core.classifyRepeatBlocks(fields, EDU_PROFILE, "", []);
  const city = (block) => {
    const field = fields.find((f) => f.id === `c0-b${block}-1`);
    return core.repeatFieldValue(field, repeats.get(field.id), EDU_PROFILE);
  };
  assert.equal(city(0), "武汉");
  // 交流排在它所属的本科之后：硕士 → 本科 → 交流。
  assert.equal(city(1), "武汉");
  assert.equal(city(2), "英国");
});

test("交流 / 暑校这一段没有学位：学历、论文、排名都不许套全局资料或让 AI 猜", () => {
  const fields = eduFields();
  const { repeats } = core.classifyRepeatBlocks(fields, EDU_PROFILE, "", []);
  const ids = core.nonDegreeBlockFields(fields, repeats, EDU_PROFILE);
  const blockOf = (block) => fields.filter((f) => f.blockKey === `education:b${block}`);
  assert.ok(blockOf(2).every((f) => ids.has(f.id)));
  assert.ok([...blockOf(0), ...blockOf(1)].every((f) => !ids.has(f.id)));
});

test("自愈按段取值：交流那一段的学历、排名留给本人；硕士、本科段照样能补", () => {
  const fields = eduFields().map((f) => ({ ...f, hasValue: false, required: true }));
  const match = core.blockAwareMatcher(fields, EDU_PROFILE);
  const at = (block, i) => match(fields.find((f) => f.id === `c0-b${block}-${i}`), EDU_PROFILE);
  assert.match(String(at(0, 5)), /硕士/);
  assert.match(String(at(1, 5)), /本科|学士/);
  assert.equal(at(2, 5), null);
  assert.equal(at(2, 8), null);
  assert.match(String(at(2, 0)), /牛津/);
  const view = fs.readFileSync(path.join(__dirname, "..", "electron", "browser-view.js"), "utf8");
  assert.match(view, /matchBasicField: blockAwareMatcher\(fields, profile\)/);
});

test("小欧一次补一批时避开没有学位的那一段，其余段不受影响", () => {
  const fields = eduFields();
  const ids = core.nonDegreeFieldIds(fields, EDU_PROFILE);
  assert.ok(fields.every((f) => ids.has(f.id) === (f.blockKey === "education:b2")));
  assert.equal(core.nonDegreeFieldIds(fields, null).size, 0);
});

test("某一段经历里的回答不写进通用记忆库", () => {
  const route = fs.readFileSync(path.join(__dirname, "..", "src", "app", "api", "desktop-browser", "save-ai-draft", "route.ts"), "utf8");
  const source = /const ENTRY_SECTION = \/(.+)\/i;/.exec(route);
  const entry = new RegExp(source[1], "i");
  for (const section of ["教育经历", "实习经历", "项目经历", "获奖情况", "论文/专著"]) assert.ok(entry.test(section), section);
  for (const section of ["", "个人信息", "求职意向", "附加问题"]) assert.ok(!entry.test(section), section);
  assert.match(route, /if \(keepsGlobally\(item\)\)/);
});
