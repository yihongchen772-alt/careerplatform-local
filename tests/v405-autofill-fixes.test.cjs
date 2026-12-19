const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const corePath = path.join(__dirname, "..", "electron", "autofill-core.js");
const browserViewPath = path.join(__dirname, "..", "electron", "browser-view.js");
const coreSrc = fs.readFileSync(corePath, "utf8");
const browserViewSrc = fs.readFileSync(browserViewPath, "utf8");
const core = require(corePath);

const profile = {
  name: "测试同学",
  currentCity: "上海市",
  address: "",
  availableFrom: "2026-07-01",
  ethnicity: "汉",
  education: [
    { school: "复旦大学", major: "计算机科学", degree: "硕士", start: "2023-09", end: "2026-06" },
    { school: "同济大学", major: "软件工程", degree: "本科", start: "2019-09", end: "2023-06" },
  ],
  awards: [{ name: "国家奖学金", date: "2024-11", level: "国家级" }],
};

test("P0: fillCustomSelects caches roots and skips full-DOM reflows for known widgets", () => {
  assert.match(coreSrc, /const refreshRoots = \(\) =>/);
  assert.match(coreSrc, /if \(roots\.length === 1\) return Array\.from\(document\.querySelectorAll\(selector\)\);/);
  assert.match(coreSrc, /if \(container\?\.matches\?\.\(KNOWN_WIDGET_SEL\)\)/);
  assert.doesNotMatch(coreSrc, /const qAll = \(selector\) => collectRoots\(\)/);
});

test("P0: phoenix-select layer filtering, inner-trigger retry, enum search, and selected state", () => {
  assert.match(coreSrc, /function nearestLayer\(container, mustContain = null\)/);
  assert.match(coreSrc, /const layer = nearestLayer\(container, found\);/);
  assert.match(coreSrc, /function open\(container, useInner = false\)/);
  assert.match(coreSrc, /if \(!options\.length && container\.matches\("\.phoenix-select"\)\) \{/);
  assert.match(coreSrc, /政治面貌\|婚姻状况\|学习形式\|学习方式\|学历\|学位/);
  assert.match(coreSrc, /phoenix-selectList__listItem--selected/);
});

test("P0/P1: pickOne handles ethnicity, 统招全日制, and space-insensitive percentages", () => {
  assert.match(coreSrc, /const compactExact = options\.find\(\(o\) => optionText\(o\)\.replace\(\/\\s\+\/g, ""\) === compactV\);/);
  assert.match(coreSrc, /const ethStem = v\.replace\(\/族\$\/, ""\);/);
  assert.match(coreSrc, /if \(\/\^\(\?:统招\)\?全日制\$\/\.test\(compactV\)\)/);
});

test("P1: 最近毕业专业, 目前地址, 预计到岗时间, and 第一学历 derive properly", () => {
  assert.equal(core.matchBasicField({ id: "1", tag: "input", type: "text", label: "最近毕业专业", section: "个人信息" }, profile), "计算机科学");
  assert.equal(core.educationFieldKind("最近毕业专业", false, "最近毕业专业"), null);
  assert.equal(core.matchBasicField({ id: "2", tag: "input", type: "text", label: "目前地址", section: "个人信息" }, profile), "上海市");
  assert.equal(core.matchBasicField({ id: "3", tag: "input", type: "text", label: "预计到岗时间", placeholder: "日期（年月日）", section: "求职意向" }, profile), "2026-07-01");
  assert.equal(core.formatDateForField({ tag: "input", type: "text", label: "预计到岗时间", placeholder: "日期（年月日）" }, "2026-07"), "2026-07-01");

  const rows = new Map();
  const fSchool = { id: "s1", tag: "input", type: "text", label: "第一学历院校", section: "个人信息" };
  const fDegree = { id: "d1", tag: "input", type: "text", label: "第一学历", section: "个人信息" };
  const fMajor = { id: "m1", tag: "input", type: "text", label: "第一学历专业", section: "个人信息" };
  assert.equal(core.repeatFieldValue(fSchool, core.resolveRepeatField(fSchool, rows), profile), "同济大学");
  assert.equal(core.repeatFieldValue(fDegree, core.resolveRepeatField(fDegree, rows), profile), "本科");
  assert.equal(core.repeatFieldValue(fMajor, core.resolveRepeatField(fMajor, rows), profile), "软件工程");
});

test("P1: Moka 硕士、博士学历需填写本科教育经历 maps to undergraduate row", () => {
  const rows = new Map();
  const f = { id: "u1", tag: "input", type: "text", label: "专业名称", section: "硕士、博士学历需填写本科教育经历", blockKey: "undergrad-1" };
  const info = core.resolveRepeatField(f, rows);
  assert.equal(info.degreeHint, 2);
  assert.equal(core.repeatFieldValue(f, info, profile), "软件工程");
});

test("P1: Feishu year-only picker, atsx-select-tree, ud-formily-*, and ud__select__selector-readOnly", () => {
  assert.match(coreSrc, /\\s\*YYYY\\s\*\$/);
  assert.match(coreSrc, /\.ud__picker__year-panel/);
  assert.match(coreSrc, /\.atsx-date-picker-year-panel/);
  assert.match(coreSrc, /\.atsx-select-dropdown:not\(\.atsx-select-dropdown-hidden\) \.atsx-select-tree-treenode/);
  assert.match(coreSrc, /\.atsx-select-tree-node-content-wrapper/);
  assert.match(coreSrc, /\.atsx-select-tree-title/);
  assert.match(coreSrc, /ud-formily-item/);
  assert.match(coreSrc, /\.ud-formily-item-label/);
  assert.match(coreSrc, /\.ud-formily-item-control/);
  assert.match(coreSrc, /if \(container\.matches\("\.ud__select__selector-readOnly"\)\)/);
});

test("P1: Moka calendar portal fallback and Hotjob bare school/major retry", () => {
  assert.match(coreSrc, /Array\.from\(document\.querySelectorAll\("\[class\*='sd-panal-menu-wrapper'\]"\)\)/);
  assert.match(coreSrc, /const attempts = bareVal && bareVal !== String\(write \|\| ""\) && \/学校\|院校\|专业\|school\|major\/i\.test\(p\.label \|\| ""\)/);
});

test("P2: pickSuggestion early exit and sample telemetry real app version", () => {
  assert.match(coreSrc, /updatedFromPre && waited >= 1000 && stableMs >= 900/);
  assert.match(browserViewSrc, /function realAppVersion\(\)/);
  assert.match(browserViewSrc, /app: realAppVersion\(\)/);
});
