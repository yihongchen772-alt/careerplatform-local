const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

function loadTs(relPath, mocks = {}) {
  const fullPath = path.join(__dirname, "..", relPath);
  const { outputText } = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  const customRequire = (spec) => {
    if (spec in mocks) return mocks[spec];
    return require(spec);
  };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, customRequire);
  return mod.exports;
}

const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const mdLite = loadTs("src/lib/md-lite.ts");
const listParse = loadTs("src/lib/md-list-parse.ts", { "@/lib/md-lite": mdLite });
const progress = loadTs("src/lib/md-list-progress.ts");

function memoryStore() {
  const data = new Map();
  return {
    getItem: (key) => (data.has(key) ? data.get(key) : null),
    setItem: (key, value) => data.set(key, String(value)),
    data,
  };
}

test("v3.3.9 md-list-parse: extracts structured items from Markdown tables with h2/h3 groups", () => {
  const md = [
    "# 2026 秋招投递清单",
    "## 大厂校招",
    "### 后端开发",
    "| 公司 | 岗位 | 城市 | 投递链接 | 备注 |",
    "| --- | --- | --- | --- | --- |",
    "| 字节跳动 | 后端研发工程师 | 北京/上海 | [官网投递](https://jobs.bytedance.com/1) | 内推码 ABC |",
    "| 腾讯 | 后台开发 | 深圳 | https://careers.tencent.com/2 | 截止 10 月 |",
    "| 无链接企业 | 后端 | 杭州 | - | 暂未开放 |",
  ].join("\n");

  const blocks = mdLite.parseMarkdown(md);
  const items = listParse.extractListItems(blocks);
  assert.equal(items.length, 2);

  assert.equal(items[0].group, "大厂校招 · 后端开发");
  assert.equal(items[0].title, "字节跳动");
  assert.equal(items[0].subtitle, "后端研发工程师");
  assert.deepEqual(items[0].tags, ["北京/上海"]);
  assert.equal(items[0].note, "内推码 ABC");
  assert.equal(items[0].href, "https://jobs.bytedance.com/1");
  assert.equal(items[0].mdLink.company, "字节跳动");
  assert.equal(items[0].mdLink.inTable, true);

  assert.equal(items[1].title, "腾讯");
  assert.equal(items[1].subtitle, "后台开发");
  assert.deepEqual(items[1].tags, ["深圳"]);
  assert.equal(items[1].note, "截止 10 月");
  assert.equal(items[1].href, "https://careers.tencent.com/2");
});

test("v3.3.9 md-list-parse: extracts structured items from bullet lists and falls back cleanly on linkless docs", () => {
  const md = [
    "## 独角兽",
    "- **星海创新** - 算法工程师 | 上海 | [网申入口](https://starsea.zhiye.com/campus)",
    "- [美团点评 - 后端开发](https://zhaopin.meituan.com/job/1)",
  ].join("\n");

  const items = listParse.extractListItems(mdLite.parseMarkdown(md));
  assert.equal(items.length, 2);
  assert.equal(items[0].group, "独角兽");
  assert.equal(items[0].title, "星海创新");
  assert.equal(items[0].subtitle, "算法工程师");
  assert.deepEqual(items[0].tags, ["上海"]);
  assert.equal(items[0].href, "https://starsea.zhiye.com/campus");

  assert.equal(items[1].title, "美团点评");
  assert.equal(items[1].subtitle, "后端开发");
  assert.equal(items[1].href, "https://zhaopin.meituan.com/job/1");

  const plain = listParse.extractListItems(mdLite.parseMarkdown("# 备忘\n这里没有任何链接。"));
  assert.equal(plain.length, 0);
});

test("v3.3.9 md-list-progress: supports toggleSkipped, unmarkVisited and nextUnvisited skipping", () => {
  const store = memoryStore();
  const file = "/lists/fall.md";
  const a = "https://a.example.invalid";
  const b = "https://b.example.invalid";
  const c = "https://c.example.invalid";

  progress.markOpened(file, a, 1000, store);
  assert.equal(progress.parseProgress(progress.readProgressRaw(store))[file][a], 1000);

  // toggleSkipped persists inside lists:progress:v1 without polluting parseProgress keys
  assert.equal(progress.toggleSkipped(file, b, 2000, store), true);
  const raw = progress.readProgressRaw(store);
  assert.deepEqual(Object.keys(progress.parseProgress(raw)), [file]);
  assert.equal(progress.parseSkipped(raw)[file][b], 2000);

  const links = [
    { href: a, applied: false },
    { href: b, applied: false },
    { href: c, applied: false },
  ];
  const opened = progress.parseProgress(raw)[file];
  const skipped = progress.parseSkipped(raw)[file];
  assert.equal(progress.nextUnvisited(links, opened, a, skipped), c, "skips b because it is marked skipped");

  // unmarkVisited resets a back to unvisited
  progress.unmarkVisited(file, a, store);
  const afterUnmark = progress.readProgressRaw(store);
  assert.equal(progress.parseProgress(afterUnmark)[file], undefined);
  assert.equal(progress.parseSkipped(afterUnmark)[file][b], 2000, "unmarkVisited preserves skipped marks");

  // toggleSkipped again removes the skip mark
  assert.equal(progress.toggleSkipped(file, b, 3000, store), false);
  assert.equal(progress.parseSkipped(progress.readProgressRaw(store))[file], undefined);
});

test("v3.3.9 browser & lists integration: no auto-start on page open, unified one-click fill, smooth side panel tabs & listTabMap", () => {
  const browser = read("src/components/browser/embedded-browser.tsx");
  const lists = read("src/components/lists/md-lists-client.tsx");

  // Never auto-fill on form detected or auto-start autopilot when opening from lists
  assert.doesNotMatch(browser, /openFromLists[\s\S]{0,400}?autopilotStart/);
  assert.match(browser, /const autoFill = false;/);
  assert.match(browser, /function triggerUnifiedOneClickFill\(\)/);
  assert.match(browser, /function renderSidePanelTabs\(/);
  assert.match(browser, /const \[listTabMap, setListTabMap\]/);
  assert.match(browser, /const \[appliedVersion, setAppliedVersion\]/);

  // openPanel and openAgent do not overwrite listsPanel preference
  const openPanelBody = /function openPanel\([\s\S]*?\n  \}/.exec(browser)?.[0] || "";
  const openAgentBody = /function openAgent\([\s\S]*?\n  \}/.exec(browser)?.[0] || "";
  assert.doesNotMatch(openPanelBody, /setListsPanel\(false\)/);
  assert.doesNotMatch(openAgentBody, /setListsPanel\(false\)/);

  // MdListsPanel supports card/raw toggle, search, filter pills, drag-drop, and tab reuse
  assert.match(lists, /extractListItems/);
  assert.match(lists, /toggleSkipped/);
  assert.match(lists, /unmarkVisited/);
  assert.match(lists, /onSwitchTab/);
  assert.match(lists, /appliedVersion/);
});
