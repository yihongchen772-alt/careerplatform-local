// v3.3.0 网申领航：岗位页 → 投递入口 → 表单这一段的决策规则和点击安全。
// 真实浏览器里的认页另有 tests/fill-lab/autopilot-pages.mjs（npm run test:autopilot-lab）。
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

const core = require("../electron/autofill-core.js");
const autopilotCjs = require("../electron/autopilot-core.cjs");

function loadTsModule(relPath) {
  const src = fs.readFileSync(path.join(__dirname, "..", relPath), "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  new Function("exports", "require", "module", outputText)(mod.exports, require, mod);
  return mod.exports;
}
const engineTs = loadTsModule("src/lib/autopilot-engine.ts");

const stats = (over = {}) => ({ total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0, ...over });
const cta = (text, kind, disabled = false) => ({ selectorHint: "div.btn", text, disabled, kind });
const snap = (state, ctas = {}, over = {}) => ({
  state, url: "https://campus.example.test/job/1", otpKind: null, captchaReason: null, stepInfo: null,
  ctas, fieldStats: stats(over.fieldStats), pageFingerprint: over.pageFingerprint || `fp-${state}`, ...over,
});

function decideBoth(snapshot, extra = {}) {
  const mk = (mod) => ({ ...mod.createInitialAutopilotTabState(1, { mode: extra.mode || "autorun" }), ...extra.state });
  const dCjs = autopilotCjs.decideNextAutopilotAction(snapshot, mk(autopilotCjs));
  const dTs = engineTs.decideNextAutopilotAction(snapshot, mk(engineTs));
  assert.equal(dTs.type, dCjs.type, "ts/cjs type parity");
  assert.equal(dTs.phase, dCjs.phase, "ts/cjs phase parity");
  assert.equal(dTs.message, dCjs.message, "ts/cjs message parity");
  return dCjs;
}

test("v3.3.0: 岗位列表页和已关闭岗位停下说明原因，不乱点", () => {
  const list = decideBoth(snap("JOB_LIST", { apply: cta("立即投递", "apply") }, { applyCount: 8 }));
  assert.equal(list.type, "PAUSE");
  assert.equal(list.phase, "paused_user_input");
  assert.match(list.message, /岗位列表页/);
  assert.match(list.message, /点进/);

  const closed = decideBoth(snap("JOB_CLOSED"));
  assert.equal(closed.type, "PAUSE");
  assert.match(closed.message, /关闭|下线/);
  assert.match(closed.message, /下一家/);
});

test("v3.3.0: 岗位页点「投递 / 立即投递 / 申请职位」，一键投递只提示不点", () => {
  for (const text of ["投递", "立即投递", "申请职位", "Apply"]) {
    const d = decideBoth(snap("JOB_LISTING", { apply: cta(text, "apply") }));
    assert.equal(d.type, "CLICK_APPLY", text);
    assert.equal(d.cta.text, text);
  }
  // copilot mode asks first
  const ask = decideBoth(snap("JOB_LISTING", { apply: cta("投递", "apply") }), { mode: "copilot" });
  assert.equal(ask.type, "AWAIT_CONFIRM");

  const quickOnly = decideBoth(snap("JOB_LISTING", { quickApply: cta("一键投递", "quick_apply") }));
  assert.equal(quickOnly.type, "PAUSE");
  assert.match(quickOnly.message, /一键投递/);
  assert.match(quickOnly.message, /你自己点/);

  const both = decideBoth(snap("JOB_LISTING", { apply: cta("投递简历", "apply"), quickApply: cta("快速投递", "quick_apply") }));
  assert.equal(both.type, "CLICK_APPLY");
  assert.equal(both.cta.text, "投递简历", "the ordinary entry is used, never the quick one");
});

test("v3.3.0: 点了投递页面没变、或要先勾协议时停下", () => {
  const fp = "fp-same-job";
  const again = decideBoth(snap("JOB_LISTING", { apply: cta("立即投递", "apply") }, { pageFingerprint: fp }), { state: { applyClickedFingerprints: [fp] } });
  assert.equal(again.type, "PAUSE");
  assert.match(again.message, /没有变化/);

  const otherPage = decideBoth(snap("JOB_LISTING", { apply: cta("立即投递", "apply") }, { pageFingerprint: "fp-other" }), { state: { applyClickedFingerprints: [fp] } });
  assert.equal(otherPage.type, "CLICK_APPLY");

  const agree = decideBoth(snap("JOB_LISTING", { apply: cta("投递", "apply") }, { fieldStats: { uncheckedAgreements: 1 } }));
  assert.equal(agree.type, "PAUSE");
  assert.match(agree.message, /勾选/);

  const disabled = decideBoth(snap("JOB_LISTING", { apply: cta("投递", "apply", true) }));
  assert.equal(disabled.type, "PAUSE");
});

test("v3.3.0: 提交前停下时用网站自己的按钮名，已投递算结束", () => {
  const review = decideBoth(
    snap("REVIEW_AND_SUBMIT", { submit: cta("预览并提交", "submit") }, { fieldStats: { total: 6 }, pageFingerprint: "fp-r" }),
    { state: { filledFingerprints: ["fp-r"] } },
  );
  assert.equal(review.type, "PAUSE");
  assert.equal(review.phase, "ready_to_submit");
  assert.match(review.message, /「预览并提交」/);

  const applied = decideBoth(snap("SUBMITTED_SUCCESS", {}, { alreadyApplied: true }));
  assert.equal(applied.type, "COMPLETE");
  assert.match(applied.message, /已经投过/);
  const success = decideBoth(snap("SUBMITTED_SUCCESS"));
  assert.match(success.message, /投递成功/);

  const unknown = decideBoth(snap("UNKNOWN"));
  assert.equal(unknown.type, "PAUSE");
  assert.match(unknown.message, /岗位页|网申表单/);
});

test("v3.3.0: 多框架合并保留一键投递按钮、已投递标记，列表 / 关闭页优先级正确", () => {
  const merged = autopilotCjs.mergeFrameSnapshots([
    { frameIndex: 0, snapshot: snap("JOB_LIST", {}, { applyCount: 5 }) },
    { frameIndex: 1, snapshot: snap("JOB_LISTING", { quickApply: cta("一键投递", "quick_apply") }, { applyCount: 1 }) },
  ]);
  assert.equal(merged.state, "JOB_LISTING");
  assert.equal(merged.ctas.quickApply.text, "一键投递");
  assert.equal(merged.ctas.quickApply.frameIndex, 1);
  assert.equal(merged.applyCount, 6);

  const closed = autopilotCjs.mergeFrameSnapshots([
    { frameIndex: 0, snapshot: snap("JOB_LISTING", { apply: cta("投递", "apply") }) },
    { frameIndex: 1, snapshot: snap("JOB_CLOSED") },
  ]);
  assert.equal(closed.state, "JOB_CLOSED");

  const applied = autopilotCjs.mergeFrameSnapshots([
    { frameIndex: 0, snapshot: snap("UNKNOWN") },
    { frameIndex: 1, snapshot: snap("SUBMITTED_SUCCESS", {}, { alreadyApplied: true }) },
  ]);
  assert.equal(applied.state, "SUBMITTED_SUCCESS");
  assert.equal(applied.alreadyApplied, true);
  assert.equal(autopilotCjs.decideNextAutopilotAction(applied, autopilotCjs.createInitialAutopilotTabState(1, { mode: "autorun" })).type, "COMPLETE");
});

// A tiny fake DOM, enough for clickAutopilotAction: buttons, inputs and one inner "hit" node.
function fakePage({ buttons = [], inputs = 0 }) {
  const events = [];
  const mkEl = (tag, text, attrs = {}) => {
    const el = {
      tagName: tag, type: attrs.type || "", disabled: false, innerText: text, textContent: text, value: "",
      className: attrs.className || "", id: "", parentElement: null, attrs: { ...attrs },
      getAttribute(k) { return this.attrs[k] ?? null; },
      setAttribute(k, v) { this.attrs[k] = String(v); },
      closest() { return null; },
      querySelector(sel) { const m = /data-cp-cta-hit="(\w+)"/.exec(sel); return (m && this.inner && this.inner.attrs["data-cp-cta-hit"] === m[1]) ? this.inner : null; },
      getBoundingClientRect() { return { width: 120, height: 36, top: 20, left: 20 }; },
      scrollIntoView() {},
      dispatchEvent(ev) { events.push(`${ev.type}:${this.name}`); return true; },
      click() { events.push(`click:${this.name}`); },
    };
    return el;
  };
  const els = buttons.map((b) => {
    const el = mkEl("DIV", b.text, { "data-cp-cta-kind": b.kind });
    el.name = b.name;
    if (b.inner) {
      el.inner = mkEl("SPAN", b.text, { "data-cp-cta-hit": b.kind });
      el.inner.name = `${b.name}-inner`;
      el.inner.parentElement = el;
    }
    return el;
  });
  const boxes = Array.from({ length: inputs }, (_, i) => { const el = mkEl("INPUT", "", { type: "text" }); el.type = "text"; el.name = `input${i}`; return el; });
  const sandbox = {
    document: {
      querySelectorAll(sel) {
        if (sel === "*") return [...els, ...boxes];
        const m = /data-cp-cta-kind="(\w+)"/.exec(sel);
        if (m) return els.filter((e) => e.attrs["data-cp-cta-kind"] === m[1]);
        if (sel.startsWith("input")) return boxes;
        if (sel.includes("button")) return els;
        return [];
      },
    },
    getComputedStyle: () => ({ display: "block", visibility: "visible" }),
    MouseEvent: class { constructor(type) { this.type = type; } },
  };
  vm.createContext(sandbox);
  return { click: vm.runInContext(`(${core.clickAutopilotAction.toString()})`, sandbox), events };
}

test("v3.3.0: 点投递点里层的字，事件冒泡到外层 div 按钮", () => {
  const p = fakePage({ buttons: [{ name: "apply", text: "立即投递", kind: "apply", inner: true }] });
  const r = p.click("apply", "立即投递");
  assert.equal(r.clicked, true);
  assert.deepEqual(p.events, ["mousedown:apply-inner", "mouseup:apply-inner", "click:apply-inner"]);
});

test("v3.3.0: 一键投递 / 快速申请这类直接投出去的按钮绝不点", () => {
  for (const text of ["一键投递", "快速投递", "一键申请", "极速投递", "Quick Apply", "预览并提交", "确认提交"]) {
    const p = fakePage({ buttons: [{ name: "b", text, kind: "apply" }] });
    const r = p.click("apply", text);
    assert.equal(r.clicked, false, text);
    assert.equal(r.refused, true, text);
    assert.equal(p.events.length, 0, text);
  }
});

test("v3.3.0: 页面上已经有表单时，「投递 / 申请」就是提交，拒绝点", () => {
  const p = fakePage({ buttons: [{ name: "b", text: "投递", kind: "apply" }], inputs: 3 });
  const r = p.click("apply", "投递");
  assert.equal(r.clicked, false);
  assert.equal(r.reason, "SAFETY_REFUSED_FORM_PRESENT");
  assert.equal(p.events.length, 0);
  // One stray box (a search field the scanner could not tell apart) does not block a real job page.
  const ok = fakePage({ buttons: [{ name: "b", text: "投递", kind: "apply" }], inputs: 1 });
  assert.equal(ok.click("apply", "投递").clicked, true);
});

test("v3.3.0: 认页逻辑覆盖飞书 / 北森 div 按钮 / 扫码登录 / 翻页条 / 已关闭岗位", () => {
  const src = core.inspectPageState.toString();
  assert.match(src, /createTreeWalker/, "reads button text from text nodes, not only <button>");
  assert.match(src, /JOB_LIST"/);
  assert.match(src, /JOB_CLOSED"/);
  assert.match(src, /QR_LOGIN/, "WeChat QR login pages count as a login wall");
  assert.match(src, /inPager\(/, "下一页 in a page bar is not a form step");
  assert.match(src, /QUICK_APPLY_RE/);
  assert.match(src, /data-cp-cta-hit/);
  // The APPLY words include the bare 投递 that 飞书 uses, and 申请职位 that Moka uses.
  const applyRe = new RegExp(/const APPLY_RE = \/(.+?)\/i;/.exec(src)[1], "i");
  for (const word of ["投递", "立即投递", "申请职位", "投递简历", "Apply", "Apply now"]) {
    assert.ok(applyRe.test(word), word);
  }
  for (const word of ["投递进度查询", "我的投递", "申请样机", "提交申请"]) {
    assert.ok(!applyRe.test(word), word);
  }
});

test("v3.3.0: 投递后网申表单在新标签页打开时，领航跟过去接着填", () => {
  const view = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  assert.match(view, /tab\.lastOpenedChild = \{ id: opened\.id, at: Date\.now\(\) \}/);
  assert.match(view, /lastOpenedChild\.at >= clickedAt/);
  assert.match(view, /领航跟过去接着填/);
  assert.match(view, /applyClickedFingerprints/);
});

test("v3.3.0: 自动启动（批量连投 / 我的清单）只在认得的网申系统上点投递", () => {
  const job = (ats) => snap("JOB_LISTING", { apply: cta("立即投递", "apply") }, { ats });
  const auto = { state: { requireKnownSite: true } };
  for (const ats of ["feishu", "beisen", "moka", "hotjob", "workday"]) {
    assert.equal(decideBoth(job(ats), auto).type, "CLICK_APPLY", ats);
  }
  const unknown = decideBoth(job(null), auto);
  assert.equal(unknown.type, "PAUSE");
  assert.match(unknown.message, /没见过这个网站/);
  assert.match(unknown.message, /继续/);
  // Both engines mark the wait for the applicant's own 投递 click.
  assert.equal(unknown.gate, "unknown_site");
  assert.equal(autopilotCjs.decideNextAutopilotAction(job(null), { ...autopilotCjs.createInitialAutopilotTabState(1, { mode: "autorun" }), requireKnownSite: true }).gate, "unknown_site");
  assert.equal(engineTs.decideNextAutopilotAction(job(null), { ...engineTs.createInitialAutopilotTabState(1, { mode: "autorun" }), requireKnownSite: true }).gate, "unknown_site");
  // Started by hand with 开始 on that page: the applicant asked for it.
  assert.equal(decideBoth(job(null)).type, "CLICK_APPLY");
  // The initial state carries the flag in both engines.
  assert.equal(autopilotCjs.createInitialAutopilotTabState(1, { requireKnownSite: true }).requireKnownSite, true);
  assert.equal(engineTs.createInitialAutopilotTabState(1, { requireKnownSite: true }).requireKnownSite, true);
  assert.equal(autopilotCjs.createInitialAutopilotTabState(1, {}).requireKnownSite, false);

  const merged = autopilotCjs.mergeFrameSnapshots([
    { frameIndex: 0, snapshot: snap("UNKNOWN", {}, { ats: null }) },
    { frameIndex: 1, snapshot: snap("JOB_LISTING", { apply: cta("投递", "apply") }, { ats: "beisen" }) },
  ]);
  assert.equal(merged.ats, "beisen");
  const board = autopilotCjs.mergeFrameSnapshots([{ frameIndex: 0, snapshot: snap("JOB_LISTING", { quickApply: cta("申请职位", "quick_apply") }, { directSendSite: true }) }]);
  assert.equal(board.directSendSite, true);
  assert.equal(autopilotCjs.decideNextAutopilotAction(board, autopilotCjs.createInitialAutopilotTabState(1, { mode: "autorun" })).type, "PAUSE");
});

test("v3.3.0: 按文字找到的按钮若被认成提交 / 一键投递，绝不点", () => {
  const p = fakePage({ buttons: [{ name: "b", text: "申请职位", kind: "quick_apply" }] });
  // No [data-cp-cta-kind="apply"] on the page, so the clicker looks the words up: still refused.
  const r = p.click("apply", "申请职位");
  assert.equal(r.clicked, false);
  assert.equal(r.refused, true);
  assert.equal(p.events.length, 0);
});

test("v3.3.0: 认页识别网申系统和直投求职网站", () => {
  const src = core.inspectPageState.toString();
  assert.match(src, /ATS_HOSTS/);
  for (const host of ["jobs\\\\.feishu\\\\.cn", "mokahr", "zhiye", "hotjob", "myworkday"]) assert.match(src, new RegExp(host), host);
  assert.match(src, /atsx-throne/, "飞书 on a company's own domain");
  assert.match(src, /Powered by Beisen/, "北森 on a company's own domain");
  assert.match(src, /directSendSite/);
  for (const board of ["51job", "zhaopin", "liepin", "zhipin", "linkedin"]) assert.ok(src.includes(board), board);
});

test("v3.3.0: 批量连投遇到岗位页交给领航，清单可选打开后自动领航", () => {
  const view = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  assert.match(view, /async function batchAutopilotFromJobPage/);
  assert.match(view, /options\.viaJobPage !== false && await batchAutopilotFromJobPage/);
  assert.match(view, /autoStarted: true \}, \{ resume: false \}/);
  assert.match(view, /requireKnownSite: autoStarted/);
  assert.match(view, /requireKnownSite: byUser \? false/);
  assert.match(view, /delete tab\.autopilotRunOpts\.autoStarted/, "an auto start never leaks into a later 开始");
  assert.match(view, /tab\.batchAutopilot && autopilotTasks\.has\(tab\.id\)\) stopAutopilot/, "暂停队列 stops 领航 too");
  assert.match(view, /child\.batchMeta = tab\.batchMeta/, "the batch entry follows a form opened in a new tab");
  const browser = fs.readFileSync(path.join(__dirname, "../src/components/browser/embedded-browser.tsx"), "utf8");
  assert.match(browser, /async function openFromLists/);
  assert.match(browser, /autoStarted: true/);
  assert.match(browser, /opened\.reused/);
  assert.match(browser, /activeAp\?\.quietLook/);
  const lists = fs.readFileSync(path.join(__dirname, "../src/components/lists/md-lists-client.tsx"), "utf8");
  assert.match(lists, /cp\.lists\.autopilot/);
  assert.match(lists, /打开岗位后自动领航/);
});

test("v3.3.0: 批量连投刚开的标签在首次导航提交前也算有页面（不再被整批跳过、卡在排队中）", () => {
  const view = require("node:fs").readFileSync(require("node:path").resolve(__dirname, "../electron/browser-view.js"), "utf8");
  const hasPage = /function hasPage\(t\) \{[\s\S]*?\n\}/.exec(view)?.[0] || "";
  const pending = /function hasPageOrPending\(t\) \{[\s\S]*?\n\}/.exec(view)?.[0] || "";
  assert.ok(hasPage && pending);
  // The view itself still waits for the first commit: hasPage is unchanged.
  assert.doesNotMatch(hasPage, /initialUrl/);
  // The batch loop, its look-ahead, 重试 and the saved queue go by the pending page.
  const prefill = view.slice(view.indexOf("async function startBatchPrefill"), view.indexOf("async function startBatchPrefill") + 2600);
  assert.match(prefill, /!hasPageOrPending\(nextTab\)\) continue;/);
  assert.match(prefill, /if \(!hasPageOrPending\(tab\)\) continue;/);
  assert.match(view, /const batchTabs = tabs\.filter\(\(t\) => t\.batchMeta && hasPageOrPending\(t\)\);/);
  assert.match(view, /handle\("browser:batch-retry"[\s\S]{0,260}?!hasPageOrPending\(tab\)\) return null;/);
  // Both places that reuse the blank first tab for a batch remember what they load into it.
  const reuse = view.match(/tab = firstBlank;\s*\n\s*tab\.initialUrl = url;\s*\n\s*tab\.view\.webContents\.loadURL\(url\);/g) || [];
  assert.equal(reuse.length, 2);
  // Run the functions themselves.
  const fn = new Function(`${hasPage}\n${pending}\nreturn { hasPage, hasPageOrPending };`)();
  const tab = (url, initialUrl = null, deferredUrl = null) => ({ deferredUrl, initialUrl, view: { webContents: { getURL: () => url } } });
  assert.equal(fn.hasPageOrPending(tab("", "https://jobs.example.com/1")), true, "还没提交首次导航，但让它打开的就是这个岗位");
  assert.equal(fn.hasPage(tab("", "https://jobs.example.com/1")), false, "视图照旧等首次导航提交");
  assert.equal(fn.hasPageOrPending(tab("", null)), false);
  assert.equal(fn.hasPageOrPending(tab("about:blank", "https://jobs.example.com/1")), false, "回到新标签页就没有页面了");
  assert.equal(fn.hasPageOrPending(tab("", null, "https://jobs.example.com/2")), true);
  assert.equal(fn.hasPageOrPending(tab("https://jobs.example.com/3")), true);
});


test("v3.3.0: 没见过的网站，自己点了投递，表单出来后领航接着填（同一页、页内切换、新标签页、弹窗）", () => {
  const view = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  // The pause remembers that it waits for the applicant's click; any resumed run forgets it.
  assert.match(view, /state\.awaitingOwnApply = decision\.gate === "unknown_site" \? Date\.now\(\) : null;/);
  assert.match(view, /requireKnownSite: byUser \? false : [^\n]+\n\s*awaitingOwnApply: null,/);
  // Page changes, loads and new tabs bring the check; a form in place is caught on the tab in view.
  const navInPage = view.slice(view.indexOf('wc.on("did-navigate-in-page"'), view.indexOf('wc.on("page-title-updated"'));
  assert.match(navInPage, /ownApplyResumeHandler\?\.\(tab\);/);
  const stopLoading = view.slice(view.indexOf('wc.on("did-stop-loading"'), view.indexOf('wc.on("did-stop-loading"') + 400);
  assert.match(stopLoading, /ownApplyResumeHandler\?\.\(tab\);/);
  assert.match(view, /ownApplyResumeHandler = scheduleOwnApplyCheck;/);
  assert.match(view, /setInterval\(\(\) => \{\s*const tab = activeTab\(\);[\s\S]{0,160}?resumeAfterOwnApply\(tab\)[\s\S]{0,40}?\}, 3000\)\.unref\?\.\(\);/);
  // Only a form goes on (never a login page, a list or a review page), and as the applicant's own go-ahead.
  const resume = view.slice(view.indexOf("async function resumeAfterOwnApply"), view.indexOf("function scheduleOwnApplyCheck"));
  assert.match(resume, /\["FORM_STEP", "RESUME_IMPORT_STEP", "REVIEW_AND_SUBMIT"\]\.includes\(snapshot\.state\)/);
  // 打开表单自动填 still at work: wait for it instead of giving up.
  const schedule = view.slice(view.indexOf("function scheduleOwnApplyCheck"), view.indexOf("ownApplyResumeHandler = scheduleOwnApplyCheck;"));
  assert.match(schedule, /if \(fillingTabs\.has\(tab\.id\) \|\| tab\.view\.webContents\.isLoading\(\)\) \{/);
  assert.match(resume, /runAutopilotLoop\(tab, opts, \{ resume: true, byUser: true \}\)/);
  assert.match(resume, /handOverToChild\(from, tab\);/);
  // It only hands the page back to the 领航 loop (which never presses 提交); it clicks nothing itself.
  assert.doesNotMatch(resume, /clickAutopilotAction|\.click\(|executeJavaScript/, "接着填，不点任何按钮");

  // ownApplyWait itself: the tab's own pause, or a new tab its 投递 opened after the pause.
  const body = /function ownApplyWait\(tab\) \{[\s\S]*?\n  \}/.exec(view)?.[0];
  assert.ok(body);
  const make = (states, tabs) => new Function("autopilotStates", "tabs", "OWN_APPLY_WAIT_MS", `${body}; return ownApplyWait;`)(states, tabs, 20 * 60 * 1000);
  const now = Date.now();
  const jd = { id: 1, lastOpenedChild: { id: 2, at: now } };
  const form = { id: 2 };
  const old = { id: 3 };
  const paused = { running: false, phase: "paused_user_input", awaitingOwnApply: now - 1000 };
  const wait = make(new Map([[1, paused]]), [jd, form, old]);
  assert.equal(wait(jd)?.from, jd);
  assert.equal(wait(form)?.from, jd, "投递在新标签页打开了表单");
  assert.equal(wait(old), null);
  assert.equal(make(new Map([[1, { ...paused, awaitingOwnApply: null }]]), [jd, form])(jd), null, "别的原因停下的不算");
  assert.equal(make(new Map([[1, { ...paused, running: true }]]), [jd, form])(jd), null);
  assert.equal(make(new Map([[1, { ...paused, awaitingOwnApply: now - 21 * 60 * 1000 }]]), [jd, form])(jd), null, "等太久就不接了");
  assert.equal(make(new Map([[1, paused]]), [{ ...jd, lastOpenedChild: { id: 2, at: now - 5000 } }, form])(form), null, "停下之前就开着的标签不算");
});

test("v3.3.0: 批量连投的标签上自己跑领航（继续/开始/自己点投递），清单状态跟着领航结果走", () => {
  const view = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  // The batch's own runs report through the batch; the applicant's runs on a batch tab report here.
  assert.match(view, /const tracksBatchEntry = !!tab\.batchMeta && !tab\.batchAutopilot && priorFill\?\.status !== "recorded";/);
  assert.match(view, /if \(tracksBatchEntry && !superseded && !autopilotFollowups\.has\(tab\.id\)\) noteFollowedBatchEntry\(tab, finalState, priorFill\);/);
  assert.match(view, /superseded = !!current && current\.controller !== controller;/);
  // The followed-into tab gets the entry, by one helper for both the 领航 click and the applicant's own.
  assert.equal((view.match(/handOverToChild\((?:tab, child|from, tab)\);/g) || []).length, 2);
  // How a run ends maps onto the entry.
  const note = /function noteFollowedBatchEntry\(tab, final, prior\) \{[\s\S]*?\n  \}/.exec(view)?.[0];
  assert.ok(note);
  const calls = [];
  const fn = new Function("sendTabsState", "persistBatchQueue", "noteBatchAutopilotOutcome", `${note}; return noteFollowedBatchEntry;`)(
    () => {}, () => {}, (tab, final) => calls.push(final.phase),
  );
  const tab = () => ({ view: { webContents: { isDestroyed: () => false } }, batchMeta: { company: "示例科技" }, fillState: { status: "filling", filled: 0, manual: 0, uploaded: 0 } });
  const stopped = tab();
  fn(stopped, { phase: "stopped", pauseReason: "已停止网申领航" }, null);
  assert.equal(stopped.fillState.status, "needs_user");
  assert.match(stopped.fillState.message, /已停止/);
  const sent = tab();
  fn(sent, { phase: "submitted" }, { status: "ready", filled: 3, manual: 0, uploaded: 0 });
  assert.equal(sent.fillState.status, "ready", "已经投出去的交给投递记录，不改成已跳过");
  fn(tab(), { phase: "ready_to_submit" }, null);
  assert.deepEqual(calls, ["ready_to_submit"]);
  // 待确认 steps in copilot mode wait for the applicant too.
  assert.match(view, /paused_\(\?:user_input\|captcha\|otp_\)\|awaiting_confirm/);
});
