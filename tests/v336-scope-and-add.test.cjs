// v3.3.6: 一键填写 keeps to 填写范围 (小欧's drafts included), drafts land in the named module,
// and 飞书's 「添加」 under a filled card is found through the module's title box.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const core = require("../electron/autofill-core.js");

const read = (rel) => fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8");

test("飞书: the 「添加」 under a filled card belongs to the module named in its title box", async () => {
  let chromium;
  try { ({ chromium } = require("playwright")); } catch { return; }
  const execPath = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
  if (!execPath || !fs.existsSync(execPath)) return;
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    const module = (title, body) => `<div class="moduleWrapper"><div class="moduleWrapper-left"><div class="moduleWrapper-title"><p>${title}</p></div><p class="moduleWrapper-desc"></p></div><div class="moduleWrapper-right">${body}</div></div>`;
    const card = `<div class="array-card"><div class="item"><label>学校名称</label><input value="示例大学"></div><div class="item"><label>专业</label><input value="示例专业"></div><div class="array-card-operate"><span></span><button type="button">删除</button></div></div>`;
    await page.setContent(`<!doctype html><meta charset="utf-8"><form>
      ${module("教育经历", `${card}<div class="array-card-operate"><span></span><button type="button"><span class="icon"></span>添加</button></div>`)}
      ${module("作品", `<button type="button">添加</button>`)}
    </form>`);
    const probe = (group) => page.evaluate(`(${core.clickAddBlock.toString()})(${JSON.stringify(group)}, true)`);
    assert.equal((await probe("education")).found, true);
    assert.equal((await probe("project")).found, false);
    assert.equal((await probe("award")).found, false);
  } finally {
    await browser.close();
  }
});

test("小欧's drafts: matched by module + label, and never written into an unticked module", () => {
  const src = read("electron/browser-view.js");
  assert.match(src, /fillSingleFieldByLabel\(tab, label, value, overwrite = false, preScanned = null, \{ section = "", modules = null \} = \{\}\)/);
  assert.match(src, /allowed\.has\(fieldModule\(field\)\)/);
  assert.match(src, /inSection\.length \? inSection : matchesLabel/);
  assert.match(src, /不在你勾选的填写范围里/);
  assert.match(src, /browser:fill-fields", async \(_e, items, options = \{\}\)/);
  assert.match(read("electron/preload.js"), /fillFields: \(items, options\) => ipcRenderer\.invoke\("browser:fill-fields", items, options\)/);
  const browser = read("src/components/browser/embedded-browser.tsx");
  assert.match(browser, /fillModules\.length < ALL_FILL_MODULES\.length \? \{ modules: fillModules \} : undefined/);
  assert.match(browser, /section: d\.section/);
  assert.match(browser, /skippedModules,/);
  assert.match(browser, /excluded\.has\(item\.id\) \? OUT_OF_SCOPE : ""/);
});

test("小欧 is told the 填写范围 and only repairs self-check items inside it", () => {
  const chat = read("src/components/assistant/agent-chat.tsx");
  assert.match(chat, /export const OUT_OF_SCOPE = /);
  assert.match(chat, /report\.skippedModules\?\.length\) scopeNote = /);
  assert.match(chat, /\$\{notice\}\$\{scopeNote\}/);
  assert.match(chat, /section 填「·」前面的模块名/);
  assert.match(chat, /fixable = issues\?\.filter\(\(item\) => !item\.endsWith\(OUT_OF_SCOPE\)\)/);
  assert.match(chat, /selfCheck\(convo, otp, scopeNote\)/);
});

test("fieldModule sorts a 飞书 「实习经历 · 描述」 box into 实习, so an unticked module stays out", () => {
  assert.equal(core.fieldModule({ label: "描述", section: "实习经历" }), "experience");
  assert.equal(core.fieldModule({ label: "描述", section: "项目经历" }), "project");
  assert.equal(core.fieldModule({ label: "获奖名称", section: "获奖" }), "award");
});

test("一键填写's follow-up turns run quick: DeepSeek's thinking is switched off for them, with a retry without the switch", () => {
  const route = read("src/app/api/agent/route.ts");
  assert.match(route, /const effectiveThinking = autoFollowUp \? "fast" : routeThinkingDepth\(/);
  const llm = read("src/lib/agent/llm.ts");
  assert.match(llm, /config\.provider === "deepseek" && !config\.baseUrl && thinking === "fast" \? \{ thinking: \{ type: "disabled" \} \}/);
  assert.match(llm, /response\.status === 400 && "thinking" in body/);
  const chat = read("src/components/assistant/agent-chat.tsx");
  assert.match(chat, /一段写一条、question 都写同一个栏目名，会依次填进第 1、2、3 段/);
  assert.match(read("src/components/browser/embedded-browser.tsx"), /busyTabsRef\.current\.has\(tabId\) && waited < 120_000/);
});

test("小欧's drafts survive a scan running beside them: wait for the fill, then look again once", () => {
  const src = read("electron/browser-view.js");
  assert.match(src, /if \(!res\.ok && !res\.needsConfirm\) \{\s*await new Promise\(\(resolve\) => setTimeout\(resolve, 300\)\);\s*scan = await scanAllFrames\(wc\);/);
  assert.match(read("src/components/browser/embedded-browser.tsx"), /busyTabsRef\.current\.has\(tabId\) && waited < 30_000/);
});
