// v3.3.0 国企表单新说法: 第一/第二学历, 院校类型（办学层次）, 是否985, 学校所在地, 毕业学校分布,
// 留学生学历认证, 是否X类院校, 国家奖学金次数, 获奖证书情况. Synthetic persona only.
const test = require("node:test");
const assert = require("node:assert/strict");
const core = require("../electron/autofill-core.js");

const SEC = "请如实完整填写个人信息，确无相关信息可填“无”";
const box = (label, extra = {}) => ({ id: extra.id || `f-${label}-${extra.section || ""}`, label, placeholder: "", name: "", tag: "input", type: "text", section: SEC, ...extra });
const yesNo = (label, extra = {}) => box(label, { tag: "radio", type: "radio", options: ["是", "否"], ...extra });

function answers(fields, profile) {
  const { repeats } = core.classifyRepeatBlocks(fields, profile);
  const out = {};
  for (const field of fields) {
    const info = repeats.get(field.id);
    out[field.id] = info ? core.repeatFieldValue(field, info, profile) : core.matchFlatField(field, profile);
  }
  return out;
}

const home = {
  name: "测试同学",
  education: [
    { school: "复旦大学", major: "统计学", degree: "硕士", start: "2024-09", end: "2026-06" },
    { school: "南京大学", major: "数学与应用数学", degree: "本科", start: "2020-09", end: "2024-06" },
  ],
  awards: [
    { name: "全国大学生数学建模竞赛一等奖", level: "国家级", date: "2023-11" },
    { name: "国家奖学金", level: "国家级", date: "2022-10" },
    { name: "国家励志奖学金", date: "2021-10" },
  ],
};
const abroad = {
  name: "测试同学",
  education: [
    { school: "南洋理工大学", major: "人工智能", degree: "硕士", start: "2026-01", end: "2099-06" },
    { school: "南京大学", major: "数学与应用数学", degree: "本科", start: "2021-09", end: "2025-06" },
  ],
  awards: [],
};

test("v3.3.0: 第一/第二学历按取得顺序各取各的行，不挤乱后面教育经历的行号", () => {
  const fields = [
    box("第一学历院校"), box("第一学历"), box("第一学历专业"),
    box("第二学历毕业学校（官方名称）"), box("第二学历", { tag: "custom-select" }), box("第二学历所学专业名称"),
    box("学校名称", { id: "e0", section: "教育经历1" }), box("学校名称", { id: "e1", section: "教育经历2" }),
  ];
  const got = answers(fields, home);
  assert.equal(got["f-第一学历院校-"], "南京大学");
  assert.equal(got["f-第一学历-"], "本科");
  assert.equal(got["f-第一学历专业-"], "数学与应用数学");
  assert.equal(got["f-第二学历毕业学校（官方名称）-"], "复旦大学");
  assert.match(String(got["f-第二学历-"]), /^硕士/);
  assert.equal(got["f-第二学历所学专业名称-"], "统计学");
  assert.equal(got.e0, "复旦大学");
  assert.equal(got.e1, "南京大学");
});

test("v3.3.0: 院校类型 / 是否985 按那一行的学校答；不指明哪一行时两所答案不同就不猜", () => {
  const fields = [
    box("院校类型（办学层次）*", { tag: "custom-select" }),
    box("本科院校类型", { tag: "custom-select" }),
    yesNo("是否985", { id: "any985" }),
    yesNo("最高学历院校是否为211", { id: "top211" }),
    box("院校类型", { id: "t0", section: "教育经历1", tag: "custom-select" }), yesNo("是否985院校", { id: "y0", section: "教育经历1" }),
    box("院校类型", { id: "t1", section: "教育经历2", tag: "custom-select" }), yesNo("是否985院校", { id: "y1", section: "教育经历2" }),
  ];
  const a = answers(fields, abroad);
  assert.equal(a["f-院校类型（办学层次）*-"], "海外");
  assert.equal(a["f-本科院校类型-"], "985");
  assert.equal(a.any985, null, "南洋理工 否、南京大学 是：不替用户选");
  assert.equal(a.top211, "否");
  assert.deepEqual([a.t0, a.y0, a.t1, a.y1], ["海外", "否", "985", "是"]);
  const h = answers(fields, home);
  assert.equal(h.any985, "是", "两所都是 985");
  assert.equal(h["f-院校类型（办学层次）*-"], "985");
});

test("v3.3.0: 院校层次只认名单：独立学院 / 分校不是本校，双一流名单外的不说否", () => {
  const ask = (school, label) => {
    const profile = { education: [{ school, degree: "本科", start: "2021-09", end: "2025-06" }] };
    const field = label.startsWith("是否") ? yesNo(label) : box(label, { tag: "custom-select" });
    return answers([field], profile)[field.id];
  };
  assert.equal(ask("东南大学成贤学院", "是否211院校"), "否");
  assert.equal(ask("北京师范大学珠海校区", "是否211院校"), "是");
  assert.equal(ask("哈尔滨工业大学（深圳）", "院校类型"), "985");
  assert.equal(ask("南京航空航天大学", "院校类型"), "211");
  assert.equal(ask("某某职业技术学院", "院校类型"), null);
  assert.equal(ask("某某职业技术学院", "是否双一流高校"), null, "双一流名单不全，不说否");
  assert.equal(ask("某某职业技术学院", "是否985/211院校"), "否", "985/211 是封闭名单");
  assert.equal(ask("香港科技大学", "院校类型"), "港澳台");
  assert.equal(ask("南京大学", "是否985/211院校"), "是");
  assert.equal(ask("南京大学", "是否双一流学科"), null, "问的是学科，不是学校");
});

test("v3.3.0: 学校所在地从校名推出（国家 / 校名里的城市 / 校区 / 名校表），推不出就留空", () => {
  const place = (school) => {
    const profile = { education: [{ school, degree: "本科", start: "2021-09", end: "2025-06" }] };
    const field = box("学校所在地");
    return answers([field], profile)[field.id];
  };
  assert.equal(place("南洋理工大学"), "新加坡");
  assert.equal(place("南京航空航天大学"), "南京");
  assert.equal(place("复旦大学"), "上海");
  assert.equal(place("哈尔滨工业大学（深圳）"), "深圳");
  assert.equal(place("北京师范大学珠海校区"), "珠海");
  assert.equal(place("中国石油大学（华东）"), null);
  assert.equal(place("某某职业技术学院"), null);
});

test("v3.3.0: 毕业学校分布、留学认证、行业院校、国家奖学金次数、获奖证书情况", () => {
  const fields = [
    box("毕业学校分布", { tag: "custom-select" }),
    box("留学生学历学位是否通过教育部认证", { tag: "radio", options: ["非留学生", "是", "否"] }),
    yesNo("是否石油石化类院校"),
    yesNo("是否师范类院校"),
    box("曾获取国家奖学金次数", { tag: "custom-select" }),
    box("获奖证书情况"),
  ];
  const h = answers(fields, home);
  assert.equal(h["f-毕业学校分布-"], "中国");
  assert.equal(h["f-留学生学历学位是否通过教育部认证-"], "非留学生");
  assert.equal(h["f-是否石油石化类院校-"], "否");
  assert.equal(h["f-是否师范类院校-"], "否");
  assert.equal(h["f-曾获取国家奖学金次数-"], "1", "国家励志奖学金不算");
  assert.match(h["f-获奖证书情况-"], /2023-11 获全国大学生数学建模竞赛一等奖（国家级）；2022-10 获国家奖学金/);
  const a = answers(fields, abroad);
  assert.equal(a["f-毕业学校分布-"], "海外");
  assert.equal(a["f-留学生学历学位是否通过教育部认证-"], "否", "海外学位还在读，还没认证");
  assert.equal(a["f-曾获取国家奖学金次数-"], null, "没存奖项不猜 0 次");
  assert.equal(a["f-获奖证书情况-"], null);
  const graduated = { education: [{ school: "南洋理工大学", degree: "硕士", start: "2022-08", end: "2023-12" }] };
  assert.equal(answers([fields[1]], graduated)[fields[1].id], null, "海外学位已毕业：认没认证只有用户知道");
  const petro = { education: [{ school: "中国石油大学（华东）", degree: "本科", start: "2021-09", end: "2025-06" }] };
  assert.equal(answers([fields[2]], petro)[fields[2].id], "是");
  const unknown = { education: [{ school: "某某职业技术学院", degree: "大专", start: "2021-09", end: "2024-06" }] };
  assert.equal(answers([fields[2]], unknown)[fields[2].id], null, "校名看不出的学校不说否");
});

test("v3.3.0: 国家奖学金次数的下拉写法（0次 / 1次 / 2次及以上）", () => {
  const field = box("曾获取国家奖学金次数", { tag: "custom-select" });
  assert.ok(core.customValueAlternatives("1", "", field).includes("1次"));
  assert.ok(core.customValueAlternatives("2", "", field).includes("2次及以上"));
  assert.ok(core.customValueAlternatives("0", "", field).includes("0次"));
});
