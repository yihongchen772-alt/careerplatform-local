// v3.3.2: more 北森 zhiye wording seen in a second batch (all data invented).
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../electron/autofill-core.js");
const field = (label, extra = {}) => ({ id: `f${Math.random().toString(36).slice(2, 8)}`, tag: "input", type: "text", label, placeholder: "", name: "", section: "", ...extra });

test("婚育状况 is 婚姻状况; 是否参加国内高考 is 是 only with a remembered score", () => {
  const p = { marital: "未婚", fieldMemories: [{ questionLabel: "高考成绩（不能为0）", answer: "612" }] };
  assert.equal(core.matchFlatField(field("婚育状况"), p), "未婚");
  const yes = field("是否参加国内高考", { tag: "select", options: ["是", "否"] });
  assert.equal(core.matchFlatField(yes, p), "是");
  assert.equal(core.matchFlatField(yes, { marital: "未婚", fieldMemories: [] }), null);
  assert.equal(core.fieldMemoryKey(field("参加国内高考分数")), core.fieldMemoryKey(field("高考成绩（不能为0）")));
});

test("a monthly 期望薪资 never goes in a 期望年薪 box, and the two are remembered apart", () => {
  assert.equal(core.matchFlatField(field("期望年薪"), { expectedSalary: "15000～20000" }), null);
  assert.equal(core.matchFlatField(field("期望月薪"), { expectedSalary: "15000～20000" }), "15000～20000");
  assert.equal(core.matchFlatField(field("期望年薪"), { expectedSalary: "20-25万" }), "20-25万");
  assert.notEqual(core.fieldMemoryKey(field("期望年薪")), core.fieldMemoryKey(field("期望月薪")));
});

test("其它特长 / 个人特长 textareas take the saved skills", () => {
  const p = { skills: [{ name: "Python" }, { name: "Excel" }] };
  for (const label of ["其它特长", "个人特长", "特长"]) {
    const box = field(label, { tag: "textarea" });
    const { repeats } = core.classifyRepeatBlocks([box], p);
    assert.equal(core.repeatFieldValue(box, repeats.get(box.id), p), "Python；Excel", label);
  }
});

test("an exchange row sits after the degree it was part of; a page short of slots gets the degrees first", () => {
  const education = [
    { school: "甲大学", degree: "硕士", start: "2024-09", end: "2027-06" },
    { school: "乙大学", degree: "其他", major: "交换", start: "2025-01", end: "2025-06" },
    { school: "丙大学", degree: "本科", start: "2020-09", end: "2024-06" },
  ];
  const order = (profile) => core.educationRows(profile).map((row) => row.school);
  assert.deepEqual(order({ education }), ["甲大学", "乙大学", "丙大学"]);
  const short = { education };
  Object.defineProperty(short, "__eduRoom", { value: 2 });
  assert.deepEqual(order(short), ["甲大学", "丙大学", "乙大学"]);
  // The scan sets the room: two education blocks on the page, three rows saved.
  const page = [0, 1].flatMap((n) => ["学校名称", "学历"].map((label) => ({ id: `e${n}${label}`, tag: "input", type: "text", label, placeholder: "", name: "", section: "教育经历", blockKey: `education:b${n}` })));
  const profile = { education };
  const { repeats } = core.classifyRepeatBlocks(page, profile);
  assert.equal(core.repeatFieldValue(page[2], repeats.get(page[2].id), profile), "丙大学");
});

test("学习形式 全职 / 在职 and 学历 其它 take the saved 统招全日制 and 其他", () => {
  const mode = { tag: "custom-select", label: "学习形式", section: "教育经历", options: ["全职", "在职"] };
  assert.ok(core.customValueAlternatives("统招全日制", "mode", { ...mode, options: undefined }).includes("全职"));
  assert.ok(!core.customValueAlternatives("非全日制", "mode", { ...mode, options: undefined }).includes("全职"));
  assert.equal(core.matchFieldOption({ tag: "custom-select", label: "学历", options: ["博士", "硕士", "本科", "其它"] }, "其他"), "其它");
});

test("with no résumé chosen the AI still answers what the profile can't, from the default résumé", async () => {
  const asked = [];
  const writes = [];
  const fields = [
    { id: "c0-f0", label: "姓名", tag: "input", type: "text", placeholder: "", name: "", section: "基本信息", hasValue: false },
    { id: "c0-f1", label: "相比于其他应聘者，你的三个优势是什么", tag: "textarea", type: "", placeholder: "", name: "", section: "开放题", hasValue: false },
  ];
  const adapter = {
    url: () => "https://careers.example.com/apply", stillOnPage: () => true, frames: async () => ["top"],
    run: async (_frame, fn, args) => {
      if (fn === core.scanPageFields) return fields;
      if (fn === core.fillFields) { writes.push(...args[0].map((p) => p.id)); return { filled: args[0].map((p) => p.id), failed: [] }; }
      return null;
    },
    api: async (name, init) => {
      if (name.startsWith("profile")) return { ok: true, json: async () => ({ name: "测试同学" }) };
      if (name === "answer-questions") {
        const body = JSON.parse(init.body);
        asked.push(...body.questions.map((q) => q.id));
        assert.equal(body.resumeVersionId, undefined);
        return { ok: true, json: async () => ({ answers: body.questions.map((q) => ({ id: q.id, answer: "虚构的回答" })) }) };
      }
      return { ok: true, json: async () => ({}) };
    },
    status() {}, uploadResume: async () => 0, getDrafts: () => [], setDrafts() {},
  };
  const result = await core.runAutofillCore(adapter, undefined, { aiMode: "fill" });
  assert.deepEqual(asked, ["c0-f1"]);
  assert.ok(writes.includes("c0-f1"));
  assert.doesNotMatch(result.message, /没选简历/);
});

test("城市调配 and 渠道获得招聘信息 wordings", () => {
  const p = { acceptAdjust: "是", jobSource: "官网" };
  const ask = (label, options) => core.matchFlatField({ id: label, tag: "select", type: "", label, placeholder: "", name: "", section: "", options }, p);
  assert.equal(ask("是否接受城市调配", ["是", "否"]), "是");
  assert.equal(ask("您是从何种渠道获得招聘信息", ["官网", "其他"]), "官网");
  assert.equal(ask("招聘信息来源（请选择你首次获知的渠道）", ["官网", "牛客"]), "官网");
});
