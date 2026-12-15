// v3.2.2: 我的清单 travels with the user into 网申浏览器 (a 清单 side panel), keeps
// where they got to (打开过 / 上次到这里 / scroll position) and offers the next
// link not yet applied to. Links and paths here are made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

function loadTs(relPath) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", relPath), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, require);
  return mod.exports;
}
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const progress = loadTs("src/lib/md-list-progress.ts");

function memoryStore() {
  const data = new Map();
  return { getItem: (key) => (data.has(key) ? data.get(key) : null), setItem: (key, value) => data.set(key, String(value)), data };
}

test("v3.2.2 lists: opened links are kept per file, newest last-opened wins", () => {
  const store = memoryStore();
  progress.markOpened("/lists/a.md", "https://jobs.example.invalid/1", 1000, store);
  progress.markOpened("/lists/a.md", "https://jobs.example.invalid/2", 2000, store);
  progress.markOpened("/lists/b.md", "https://jobs.example.invalid/9", 3000, store);
  progress.markOpened("/lists/a.md", "https://jobs.example.invalid/1", 4000, store);
  const all = progress.parseProgress(progress.readProgressRaw(store));
  assert.deepEqual(Object.keys(all).sort(), ["/lists/a.md", "/lists/b.md"]);
  assert.equal(progress.lastOpened(all["/lists/a.md"]), "https://jobs.example.invalid/1", "opened again → it is where the user is");
  assert.equal(progress.lastOpened(all["/lists/b.md"]), "https://jobs.example.invalid/9");
  assert.equal(progress.lastOpened(undefined), null);
  assert.deepEqual(progress.parseProgress("not json"), {});
  assert.deepEqual(progress.parseProgress("[1,2]"), {});
});

test("v3.2.2 lists: 下一个没投的 skips applied and opened links and wraps to the top", () => {
  const links = [
    { href: "https://a.example.invalid", applied: false },
    { href: "https://b.example.invalid", applied: true },
    { href: "https://c.example.invalid", applied: false },
    { href: "https://a.example.invalid", applied: false },
    { href: "https://d.example.invalid", applied: false },
  ];
  assert.equal(progress.nextUnvisited(links, {}, null), "https://a.example.invalid");
  assert.equal(progress.nextUnvisited(links, { "https://a.example.invalid": 1 }, "https://a.example.invalid"), "https://c.example.invalid", "b is already in 投递记录");
  assert.equal(progress.nextUnvisited(links, { "https://c.example.invalid": 1, "https://d.example.invalid": 2 }, "https://d.example.invalid"), "https://a.example.invalid", "wraps back to the top");
  assert.equal(progress.nextUnvisited(links, { "https://a.example.invalid": 1, "https://c.example.invalid": 1, "https://d.example.invalid": 1 }, "https://c.example.invalid"), null);
});

test("v3.2.2 lists: scroll positions are kept apart for the page and the panel", () => {
  const store = memoryStore();
  progress.saveScroll("page", "/lists/a.md", 812.4, store);
  progress.saveScroll("panel", "/lists/a.md", 300, store);
  assert.equal(progress.readScroll("page", "/lists/a.md", store), 812);
  assert.equal(progress.readScroll("panel", "/lists/a.md", store), 300);
  assert.equal(progress.readScroll("page", "/lists/other.md", store), null);
  progress.saveScroll("page", "/lists/a.md", 0, store);
  assert.equal(progress.readScroll("page", "/lists/a.md", store), null, "top of the page is no position to come back to");
});

test("v3.2.2 lists: the 网申浏览器 has a 清单 button and side panel; list links bring it along", () => {
  const browser = read("src/components/browser/embedded-browser.tsx");
  assert.match(browser, /aria-label=\{listsOpen && !agentOpen \? "关闭我的清单" : "我的清单"\}/);
  assert.match(browser, /<MdListsPanel\s+currentUrl=\{currentUrl\}/);
  assert.match(browser, /if \(!bridge\.openUrl\) \{\s*void bridge\.newTab\(url\);[\s\S]{0,80}?await bridge\.openUrl\(url\)/, "a list link opens in a tab of its own, or goes back to the one showing it");
  assert.match(browser, /function openLists\(\) \{[\s\S]*?setAgentOpen\(false\);[\s\S]*?setPanelOverride\(false\)/, "one side panel at a time");
  assert.match(browser, /onOpenLists=\{listsOpen && !agentOpen \? undefined : openLists\}/);
  assert.match(read("src/app/(dashboard)/browser/page.tsx"), /initialListsOpen=\{lists === "1"\}/);
  assert.match(read("src/components/browser/new-tab-page.tsx"), /按我的清单投/);

  const lists = read("src/components/lists/md-lists-client.tsx");
  assert.match(lists, /`\/browser\?url=\$\{encodeURIComponent\(href\)\}&lists=1`/);
  assert.match(lists, /saveScroll\("page", doc\.path, window\.scrollY\);\s*markOpened\(doc\.path, href\)/, "leaving for a link remembers where the page was");
  assert.match(lists, /readScroll\("page", path\)/);
  assert.match(lists, /readScroll\("panel", path\)/);
  for (const label of ["上次到这里", "打开过", "正在看", "下一个没投的", "回到上次位置"]) assert.ok(lists.includes(label), label);
  assert.match(read("src/lib/actions/md-lists.ts"), /^"use server";/);
});
