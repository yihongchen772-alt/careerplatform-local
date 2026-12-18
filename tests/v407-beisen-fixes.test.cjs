const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const corePath = path.join(__dirname, "..", "electron", "autofill-core.js");
const coreSrc = fs.readFileSync(corePath, "utf8");
const core = require(corePath);

const profile = {
  name: "测试同学",
  preferredCities: "深圳",
  currentCity: "上海市",
  rank: "前10%",
  availableFrom: "2026-07-01",
  education: [
    {
      school: "复旦大学",
      college: "计算机科学技术学院",
      major: "计算机科学",
      degree: "硕士",
      studyMode: "全日制",
      start: "2023-09",
      end: "2026-06",
    },
    {
      school: "同济大学",
      college: "软件学院",
      major: "软件工程",
      degree: "本科",
      studyMode: "全日制",
      start: "2019-09",
      end: "2023-06",
    },
  ],
};

test("Beisen open(container, true) prioritizes switchArrow and non-hidden input over outer ul.phoenix-select__content", () => {
  assert.match(
    coreSrc,
    /const target = useInner\s*\?\s*\(container\.querySelector\("\.phoenix-select__switchArrow"\)\s*\|\|\s*container\.querySelector\("input:not\(\[type='hidden'\]\)"\)\s*\|\|\s*container\.querySelector\("\.phoenix-select__content"\)\s*\|\|\s*container\)\s*:\s*container;/
  );
});

test("Beisen visibleOptions falls back when checkbox exclusion empties all phoenix-selectList__listItem options", () => {
  assert.match(
    coreSrc,
    /if \(!found\.length && container\?\.matches\?\.\("\.phoenix-select"\) && container\.getAttribute\("data-cp-multi-active"\) !== "1"\) \{\s*found = qAll\("\.phoenix-selectList__listItem:not\(\.phoenix-selectList__listItem--disabled\)"\)\.filter\(isRealOption\);\s*\}/
  );
});

test("Beisen common labels: 学习方式Education Type, 成绩排名, 意向工作地点, 学院名称, 三方协议领取时间", () => {
  // 学习方式 & bilingual 学习方式Education Type
  assert.equal(
    core.matchBasicField({ id: "m1", tag: "input", type: "text", label: "学习方式Education Type", section: "个人信息" }, profile),
    "全日制"
  );
  assert.equal(
    core.matchBasicField({ id: "m2", tag: "input", type: "text", label: "学习方式", section: "个人信息" }, profile),
    "全日制"
  );
  assert.equal(core.educationFieldKind("学习方式Education Type", true, "学习方式Education Type"), "mode");
  assert.equal(core.educationFieldKind("学习方式Education Type", false, "学习方式Education Type"), null);

  const eduModeRows = new Map();
  const fMode = { id: "m3", tag: "input", type: "text", label: "学习方式Education Type", section: "教育经历", blockKey: "edu-0" };
  const modeInfo = core.resolveRepeatField(fMode, eduModeRows);
  assert.equal(modeInfo?.kind, "mode");
  assert.equal(core.repeatFieldValue(fMode, modeInfo, profile), "全日制");

  // 目前专业成绩排名 / 目前综合成绩排名
  assert.equal(
    core.matchBasicField({ id: "r1", tag: "input", type: "text", label: "目前专业成绩排名", section: "教育经历" }, profile),
    "前10%"
  );
  assert.equal(
    core.matchBasicField({ id: "r2", tag: "input", type: "text", label: "目前综合成绩排名", section: "教育经历" }, profile),
    "前10%"
  );

  // 意向工作地点
  assert.equal(
    core.matchBasicField({ id: "c1", tag: "input", type: "text", label: "意向工作地点", section: "求职意向" }, profile),
    "深圳"
  );

  // 教育经历 · 学院名称
  const deptRows = new Map();
  const fDept = { id: "d1", tag: "input", type: "text", label: "学院名称", section: "教育经历", blockKey: "edu-0" };
  const deptInfo = core.resolveRepeatField(fDept, deptRows);
  assert.equal(deptInfo?.kind, "department");
  assert.equal(core.repeatFieldValue(fDept, deptInfo, profile), "计算机科学技术学院");

  // 三方协议领取时间: no profile field exists, must not fabricate a value
  assert.equal(
    core.matchBasicField({ id: "t1", tag: "input", type: "text", label: "三方协议领取时间", section: "个人信息" }, profile),
    null
  );
});
