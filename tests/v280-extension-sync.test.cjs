const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");

const root = path.resolve(__dirname, "..");

async function createExtensionRouteFixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v280-ext-"));
  const file = path.join(dir, "test.db");
  const sql = new DatabaseSync(file);
  for (const migration of fs.readdirSync(path.join(root, "prisma/migrations")).filter((name) => /^\d/.test(name)).sort()) {
    sql.exec(fs.readFileSync(path.join(root, "prisma/migrations", migration, "migration.sql"), "utf8"));
  }
  sql.close();
  const db = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
  const userId = "local-user";
  await db.user.create({ data: { id: userId, email: "fixture@example.invalid" } });
  const mocks = {
    "@/lib/db": { db },
    "@/lib/session": {
      LOCAL_USER_ID: userId,
      requireUser: () => db.user.findUniqueOrThrow({ where: { id: userId } }),
    },
    "next/cache": { revalidatePath() {} },
    "next/server": { NextResponse: { json: (data, options) => ({ data, status: options?.status || 200 }) } },
  };
  const cache = new Map();
  function load(relFile) {
    if (cache.has(relFile)) return cache.get(relFile);
    const mod = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(path.join(root, relFile), "utf8"), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
    }).outputText;
    vm.runInNewContext(source, {
      module: mod,
      exports: mod.exports,
      require: (id) => {
        if (mocks[id]) return mocks[id];
        if (id.startsWith("@/")) return load(`src/${id.slice(2)}.ts`);
        if (id.startsWith("./") || id.startsWith("../")) {
          const base = path.resolve(path.dirname(path.join(root, relFile)), id);
          for (const cand of [base, `${base}.ts`, `${base}.cjs`]) {
            if (fs.existsSync(cand) && fs.statSync(cand).isFile()) return cand.endsWith(".ts") ? load(path.relative(root, cand)) : require(cand);
          }
        }
        return require(id);
      },
      console,
      Date,
      Error,
      URL,
      URLSearchParams,
      Buffer,
      process,
      Headers,
      Request,
    });
    cache.set(relFile, mod.exports);
    return mod.exports;
  }
  t.after(async () => {
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, load, userId };
}

function createWorkerHarness(overrides = {}) {
  const makeEvent = () => {
    const listeners = new Set();
    return {
      addListener: (fn) => listeners.add(fn),
      removeListener: (fn) => listeners.delete(fn),
      fire: (...args) => [...listeners].map((fn) => fn(...args)),
      size: () => listeners.size,
    };
  };

  const sessionStore = { ...(overrides.session || {}) };
  const localStore = {
    token: "test-pair-token",
    appBase: "http://localhost:3210",
    ...(overrides.local || {}),
  };
  const tabsById = new Map(
    (overrides.tabs || [{ id: 10, url: "https://careers.example.com/apply/form", title: "示例校招" }]).map((t) => [t.id, { ...t }])
  );
  const framesByTab = new Map(
    Object.entries(overrides.framesByTab || { 10: [{ frameId: 0, parentFrameId: -1, url: "https://careers.example.com/apply/form" }] }).map(([k, v]) => [Number(k), v])
  );
  const runtimeMessages = [];
  const fetchCalls = [];
  const scriptCalls = [];
  const onUpdated = makeEvent();
  const onRemoved = makeEvent();
  const onHistory = makeEvent();
  const onMessage = makeEvent();
  const onCommand = makeEvent();

  const core = {
    portalContext: (u) => `portal:${u}`,
    showPageStatus: () => true,
    readCurrentApplicationFields: () => {},
    watchApplicationFields: () => true,
    resetAutofillInFrame: () => ({ cleared: 0 }),
    runAutofillCore: async (_adapter, _resumeId, opts) => ({
      phase: "done",
      message: opts?.region ? "已按框选范围填入 2 项" : "已填入 2 项",
      details: [
        { id: "c0-f0", label: "期望薪资", source: "profile", confidence: "high", mappingKey: "k-salary" },
        { id: "c0-f1", label: "内推码", source: "manual", confidence: "low", mappingKey: "k-ref" },
      ],
      summary: { filled: 1, manual: 1, preserved: 0, excluded: 0, uploaded: 0, unfilledIds: ["c0-f1"], unfilledRequiredIds: ["c0-f1"] },
    }),
    applyAutofillPlan: async () => ({
      phase: "done",
      message: "已写入 1 项",
      details: [{ id: "c0-f0", label: "期望薪资", source: "profile", confidence: "high", mappingKey: "k-salary" }],
      summary: { filled: 1, manual: 0, preserved: 0, excluded: 0, uploaded: 0 },
    }),
    installFieldInspector: (meta, nonce) => ({ installed: true, tagged: Object.keys(meta || {}).length, nonce }),
    undoSingleField: (id) => ({ undone: id === "c0-f0", id }),
    highlightUnfilledFields: (ids, focusId) => ({ highlighted: ids.length, focused: Boolean(focusId) }),
    pickPageRegion: () => ({ x: 40, y: 120, width: 360, height: 220 }),
    iframeOffsets: () => [],
    scanPageFields: () => [],
    saveCorrectionsCore: async () => ({ saved: 1, handTyped: 1, pending: 0 }),
    ...(overrides.core || {}),
  };

  const sandbox = {
    self: { JobCompassCore: core },
    importScripts() {},
    fetch: async (url, init = {}) => {
      fetchCalls.push({ url, init });
      if (overrides.fetch) return overrides.fetch(url, init);
      return {
        ok: true,
        status: 200,
        json: async () => ({ ok: true, memoryId: "mem-1", scope: "crossSite", label: "期望薪资", value: "30k", mappingSaved: true, profileUpdated: false }),
      };
    },
    chrome: {
      tabs: {
        get: async (id) => {
          const tab = tabsById.get(id);
          if (!tab) throw new Error(`No tab ${id}`);
          return { ...tab };
        },
        update: async (id, patch) => {
          const tab = tabsById.get(id);
          if (tab) Object.assign(tab, patch);
          return tab;
        },
        query: async () => [...tabsById.values()],
        onUpdated,
        onRemoved,
      },
      webNavigation: {
        getAllFrames: async ({ tabId }) => framesByTab.get(tabId) || [],
        onHistoryStateUpdated: onHistory,
      },
      scripting: {
        executeScript: async ({ target, func, args }) => {
          scriptCalls.push({ tabId: target.tabId, frameId: target.frameIds?.[0], funcName: func?.name || "(anon)", func, args: args || [] });
          if (overrides.executeScript) {
            const custom = await overrides.executeScript({ target, func, args: args || [] });
            if (custom !== undefined) return custom;
          }
          if (func && func.name === "installInspectorBridge") return [{ result: true }];
          return [{ result: func ? await func(...(args || [])) : null }];
        },
      },
      storage: {
        session: {
          get: async (keys) => {
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const k of list) if (k in sessionStore) out[k] = sessionStore[k];
            return out;
          },
          set: async (obj) => { Object.assign(sessionStore, obj); },
          remove: async (keys) => { for (const k of Array.isArray(keys) ? keys : [keys]) delete sessionStore[k]; },
        },
        local: {
          get: async (keys) => {
            const list = Array.isArray(keys) ? keys : [keys];
            const out = {};
            for (const k of list) if (k in localStore) out[k] = localStore[k];
            return out;
          },
          set: async (obj) => { Object.assign(localStore, obj); },
        },
      },
      runtime: {
        id: "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        getURL: (p = "") => `chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/${p}`,
        sendMessage: async (msg) => { runtimeMessages.push(msg); },
        onMessage,
        getPlatformInfo: async () => ({ os: "mac" }),
      },
      commands: { onCommand },
      sidePanel: { open: async () => {} },
    },
    crypto: require("node:crypto").webcrypto,
    AbortController,
    URL,
    URLSearchParams,
    setInterval: () => 1,
    clearInterval: () => {},
    console,
  };

  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(root, "extension/background.js"), "utf8"), sandbox);
  return {
    sandbox,
    core,
    sessionStore,
    localStore,
    tabsById,
    framesByTab,
    runtimeMessages,
    fetchCalls,
    scriptCalls,
    onUpdated,
    onRemoved,
    onHistory,
    onMessage,
  };
}

function sendRuntimeMessage(harness, message, sender) {
  return new Promise((resolve) => {
    const responses = harness.onMessage.fire(message, sender, (resp) => resolve(resp));
    if (!responses.some(Boolean)) resolve(undefined);
  });
}

test("v2.8.0: /api/extension/remember-field enforces pairing auth and persists crossSite & host-scoped memories", async (t) => {
  const { db, load, userId } = await createExtensionRouteFixture(t);
  const auth = load("src/lib/extension-auth.ts");
  const guard = load("src/lib/local-request-guard.ts");
  const extRemember = load("src/app/api/extension/remember-field/route.ts");

  const extOrigin = `chrome-extension://${"a".repeat(32)}`;
  assert.equal(
    guard.isExtensionApiRequest("/api/extension/remember-field", new Headers({ host: "localhost:3210", origin: extOrigin, "x-jobcompass-token": "t" })),
    true
  );
  assert.equal(
    guard.isExtensionApiRequest("/api/extension/remember-field", new Headers({ host: "localhost:3210", origin: "https://evil.example", "x-jobcompass-token": "t" })),
    false
  );

  const token = auth.newExtensionToken();
  await db.user.update({ where: { id: userId }, data: { extensionTokenHash: auth.hashExtensionToken(token) } });

  const mkReq = (body, headerToken) =>
    new Request("http://localhost:3210/api/extension/remember-field", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(headerToken ? { "x-jobcompass-token": headerToken } : {}),
      },
      body: JSON.stringify(body),
    });

  // 1. Missing or wrong token returns 401 and writes nothing
  const noAuth = await extRemember.POST(mkReq({ label: "期望薪资", value: "28k", crossSite: true }));
  assert.equal(noAuth.status, 401);
  const badAuth = await extRemember.POST(mkReq({ label: "期望薪资", value: "28k", crossSite: true }, `${token}-bad`));
  assert.equal(badAuth.status, 401);
  assert.equal(await db.autofillAnswer.count(), 0);

  // 2. Valid paired token saves global cross-site memory and accepts matching pending change
  await db.pendingApplicationChange.create({
    data: {
      userId,
      kind: "answer",
      label: "期望薪资",
      sourceUrl: "https://careers.example.com/apply",
      fingerprint: "fp-k-sal",
      status: "pending",
      payload: { questionLabel: "期望薪资", fieldKey: "k-sal", answer: "25k" },
    },
  });
  const okGlobal = await extRemember.POST(
    mkReq({ label: "期望薪资", value: "30k", mappingKey: "k-sal", profileRef: "expectedSalary", host: "careers.example.com", pageUrl: "https://careers.example.com/apply", crossSite: true }, token)
  );
  assert.equal(okGlobal.status, 200);
  assert.equal(okGlobal.data.ok, true);
  assert.equal(okGlobal.data.scope, "crossSite");
  assert.equal(okGlobal.data.mappingSaved, true);
  assert.equal(okGlobal.data.profileUpdated, true);
  assert.equal(await db.pendingApplicationChange.count({ where: { status: "pending" } }), 0);

  // 3. Host-scoped memory (`crossSite: false`) binds to host:careers.example.com
  const okHost = await extRemember.POST(
    mkReq({ label: "校招内推码", value: "NEITUI888", host: "careers.example.com", pageUrl: "https://careers.example.com/apply", crossSite: false }, token)
  );
  assert.equal(okHost.status, 200);
  assert.equal(okHost.data.scope, "host:careers.example.com");

  // 4. Sensitive field rejected with 400
  const forbidden = await extRemember.POST(
    mkReq({ label: "登录密码", value: "secret123", crossSite: true }, token)
  );
  assert.equal(forbidden.status, 400);

  // 5. Host-scoped without host/pageUrl/contextKey rejected with 400
  const missingHost = await extRemember.POST(
    mkReq({ label: "仅本站备注", value: "abc", crossSite: false }, token)
  );
  assert.equal(missingHost.status, 400);
});

test("v2.8.0: HUD bridge enforces per-tab nonce anti-forgery, relays remember-field/undo/ask-xiaoou, and renders feedback toast", async () => {
  const h = createWorkerHarness();

  // 1. Auto-fill mounts both installInspectorBridge and core.installFieldInspector with matching non-empty nonce
  await vm.runInContext("fillTab(10, {})", h.sandbox);
  const bridgeCall = h.scriptCalls.find((c) => c.funcName === "installInspectorBridge");
  const hudCall = h.scriptCalls.find((c) => c.func === h.core.installFieldInspector);
  assert.ok(bridgeCall, "fillTab must inject installInspectorBridge");
  assert.ok(hudCall, "fillTab must inject core.installFieldInspector");
  const nonce = bridgeCall.args[0];
  assert.match(nonce, /^[0-9a-f]{32}$/, "per-tab nonce must be 128-bit hex");
  assert.equal(hudCall.args[1], nonce, "HUD and bridge must receive identical per-tab nonce");
  assert.equal(h.sessionStore["inspector-nonce:10"], nonce, "nonce persisted to chrome.storage.session");

  // 2. Preview apply (mode: "apply") also mounts HUD + reuses same nonce on the same document
  h.scriptCalls.length = 0;
  await vm.runInContext('fillTab(10, { mode: "apply", planId: "p1", approved: [] })', h.sandbox);
  const applyHudCall = h.scriptCalls.find((c) => c.func === h.core.installFieldInspector);
  assert.ok(applyHudCall, "mode:apply must also mount field inspector HUD");
  assert.equal(applyHudCall.args[1], nonce, "same document reuses existing nonce");

  // 3. Test isolated-world installInspectorBridge DOM execution: drops spoofed messages, forwards valid nonce & shows toast
  const listeners = new Map();
  const dispatched = [];
  const relayed = [];
  let nextReply = { ok: true, data: { kind: "ok", message: "已记住「期望薪资」= 32k（跨站通用）" } };

  const makeEl = (tag) => {
    const attrs = {};
    const children = [];
    const el = {
      tagName: tag.toUpperCase(),
      id: "",
      className: "",
      textContent: "",
      style: {
        cssText: "",
        props: {},
        setProperty(k, v) { this.props[k] = v; },
      },
      children,
      shadowRoot: null,
      setAttribute(k, v) { attrs[k] = v; },
      getAttribute(k) { return attrs[k] ?? null; },
      appendChild(child) { children.push(child); return child; },
      append(...nodes) { children.push(...nodes); },
      addEventListener() {},
      attachShadow() {
        this.shadowRoot = makeEl("shadow-root");
        return this.shadowRoot;
      },
      querySelector(sel) {
        for (const c of children) {
          if (sel === "style[data-jc-toast]" && c.tagName === "STYLE" && c.getAttribute("data-jc-toast")) return c;
          if (sel === ".jc-hud-toast" && c.className.includes("jc-hud-toast")) return c;
          if (sel === ".jc-hud-toast-msg" && c.className.includes("jc-hud-toast-msg")) return c;
          if (sel.includes('data-cp-hud-id="c0-f0"') && c.getAttribute("data-cp-hud-id") === "c0-f0") return c;
          const nested = c.querySelector?.(sel);
          if (nested) return nested;
        }
        return null;
      },
      querySelectorAll() { return children; },
    };
    return el;
  };

  const docRoot = makeEl("html");
  const fieldNode = makeEl("input");
  fieldNode.setAttribute("data-cp-hud-id", "c0-f0");
  docRoot.appendChild(fieldNode);
  const domSandbox = {
    window: null,
    document: {
      documentElement: docRoot,
      createElement: (tag) => makeEl(tag),
      getElementById: (id) => docRoot.children.find((c) => c.id === id) || null,
      querySelector: (sel) => docRoot.querySelector(sel),
      querySelectorAll: () => docRoot.children,
    },
    location: { href: "https://careers.example.com/apply/form" },
    CustomEvent: class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } },
    CSS: { escape: (s) => s },
    setTimeout: () => 1,
    clearTimeout: () => {},
    chrome: {
      runtime: {
        sendMessage: async (msg) => {
          relayed.push(msg);
          return nextReply;
        },
      },
    },
  };
  domSandbox.window = {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    dispatchEvent: (ev) => dispatched.push(ev),
  };
  const bridgeFn = vm.runInNewContext(`(${bridgeCall.func.toString()})`, domSandbox);
  assert.equal(bridgeFn(nonce), true);
  const onMsg = listeners.get("message")[0];

  // Spoofed wrong nonce -> dropped!
  onMsg({ source: domSandbox.window, data: { __cpInspectorAction: true, nonce: "00000000000000000000000000000000", detail: { action: "remember-field", label: "姓名", value: "黑客" } } });
  // Spoofed empty nonce -> dropped!
  onMsg({ source: domSandbox.window, data: { __cpInspectorAction: true, nonce: "", detail: { action: "remember-field", label: "姓名", value: "黑客" } } });
  // Spoofed cross-window source -> dropped!
  onMsg({ source: {}, data: { __cpInspectorAction: true, nonce, detail: { action: "remember-field", label: "姓名", value: "黑客" } } });
  // Disallowed action -> dropped!
  onMsg({ source: domSandbox.window, data: { __cpInspectorAction: true, nonce, detail: { action: "eval-code", label: "x", value: "y" } } });
  assert.equal(relayed.length, 0, "all spoofed/disallowed messages must be dropped before sendMessage");

  // Legitimate message -> relayed & renders green toast feedback
  onMsg({
    source: domSandbox.window,
    data: {
      __cpInspectorAction: true,
      nonce,
      detail: { action: "remember-field", fieldId: "c0-f0", mappingKey: "k-salary", label: "期望薪资", value: "32k", crossSite: true },
    },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(relayed.length, 1);
  assert.equal(relayed[0].type, "inspector-action");
  assert.equal(relayed[0].nonce, nonce);
  assert.equal(relayed[0].value, "32k");
  assert.equal(domSandbox.window.__jcInspectorLastFeedback.kind, "ok");
  assert.match(domSandbox.window.__jcInspectorLastFeedback.message, /已记住/);
  assert.equal(fieldNode.style.props.outline, "2px solid #16a34a");

  // Failed persistence -> renders red error toast & marks field red
  nextReply = { ok: false, error: "敏感认证字段不会写入记忆库" };
  onMsg({
    source: domSandbox.window,
    data: {
      source: "jobcompass-hud",
      nonce,
      action: "remember-field",
      fieldId: "c0-f0",
      label: "验证码",
      value: "1234",
      crossSite: false,
    },
  });
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(domSandbox.window.__jcInspectorLastFeedback.kind, "error");
  assert.match(domSandbox.window.__jcInspectorLastFeedback.message, /敏感认证字段/);
  assert.equal(fieldNode.style.props.outline, "2px solid #ef4444");

  // 4. Background worker rejects forged inspector-action directly & accepts valid nonce
  const contentSender = {
    id: h.sandbox.chrome.runtime.id,
    url: "https://iframe.cdn.example/embedded-form",
    tab: { id: 10 },
  };
  const rejected = await sendRuntimeMessage(
    h,
    { type: "inspector-action", nonce: "wrong-nonce", action: "remember-field", label: "姓名", value: "攻击者", crossSite: true },
    contentSender
  );
  assert.equal(rejected.ok, false);
  assert.match(rejected.error, /安全校验未通过/);
  assert.equal(h.fetchCalls.filter((c) => c.url.includes("remember-field")).length, 0);

  // Evict in-memory map to simulate MV3 service worker suspension; nonce must still verify from session storage!
  vm.runInContext("inspectorNonces.clear()", h.sandbox);
  const saved = await sendRuntimeMessage(
    h,
    {
      type: "inspector-action",
      nonce,
      action: "remember-field",
      fieldId: "c0-f0",
      mappingKey: "k-salary",
      label: "期望薪资",
      value: "32k",
      crossSite: false,
      host: "evil-spoofed.example",
      pageUrl: "https://evil-spoofed.example/phish",
    },
    contentSender
  );
  assert.equal(saved.ok, true);
  assert.match(saved.data.message, /当前网站/);
  const remCall = h.fetchCalls.find((c) => c.url.endsWith("/api/extension/remember-field"));
  assert.ok(remCall, "must POST to /api/extension/remember-field");
  const sentBody = JSON.parse(remCall.init.body);
  assert.equal(sentBody.host, "careers.example.com", "host must come authoritatively from tab.url, never message payload");
  assert.equal(sentBody.pageUrl, "https://careers.example.com/apply/form");
  assert.equal(sentBody.crossSite, false);
  assert.equal(sentBody.value, "32k");

  // Undo-field via HUD action
  const undone = await sendRuntimeMessage(
    h,
    { type: "inspector-action", nonce, action: "undo-field", fieldId: "c0-f0", label: "期望薪资" },
    contentSender
  );
  assert.equal(undone.ok, true);
  assert.equal(undone.data.undone, true);
  assert.match(undone.data.message, /已撤回/);

  // Empty-value remember-field falls back to flushImmediately saveTab
  const fallbackSave = await sendRuntimeMessage(
    h,
    { type: "inspector-action", nonce, action: "remember-field", fieldId: "c0-f0", label: "期望薪资", value: "   " },
    contentSender
  );
  assert.equal(fallbackSave.ok, true);
  assert.match(fallbackSave.data.message, /已记住/);

  // Ask-xiaoou HUD action emits inspector-feedback for sidepanel
  h.runtimeMessages.length = 0;
  const askRes = await sendRuntimeMessage(
    h,
    { type: "inspector-action", nonce, action: "ask-xiaoou", fieldId: "c0-f1", label: "为什么加入我们", value: "" },
    contentSender
  );
  assert.equal(askRes.ok, true);
  assert.match(askRes.data.message, /小欧/);
  assert.ok(h.runtimeMessages.some((m) => m.type === "inspector-feedback" && m.action === "ask-xiaoou"));

  // Navigation reload clears old nonce
  h.onUpdated.fire(10, { status: "loading" }, { id: 10, url: "https://careers.example.com/next" });
  const afterReload = await sendRuntimeMessage(
    h,
    { type: "inspector-action", nonce, action: "remember-field", label: "期望薪资", value: "35k", crossSite: true },
    contentSender
  );
  assert.equal(afterReload.ok, false, "old nonce must be invalidated after page reload");
});

test("v2.8.0: locateUnfilled highlights required/empty fields, cycles cursor, and falls back to cached status", async () => {
  const highlightCalls = [];
  const h = createWorkerHarness({
    core: {
      scanPageFields: () => [
        { id: "f-filled", label: "姓名", hasValue: true, required: true, type: "text" },
        { id: "f-req-1", label: "期望薪资", section: "求职意向", hasValue: false, required: true, type: "text" },
        { id: "f-opt-1", label: "个人博客", hasValue: false, required: false, type: "text" },
        { id: "f-req-2", label: "到岗时间", hasValue: false, required: true, type: "text" },
      ],
      highlightUnfilledFields: (ids, focusId) => {
        highlightCalls.push({ ids: [...ids], focusId });
        return { highlighted: ids.length, focused: true };
      },
    },
  });

  // First click: prioritizes required unfilled fields (2 required out of 3 empty) and focuses #1
  const first = await vm.runInContext("handlers.locateUnfilled({ tabId: 10 })", h.sandbox);
  assert.equal(first.total, 2);
  assert.equal(first.requiredCount, 2);
  assert.equal(first.allEmptyCount, 3);
  assert.equal(first.focusId, "f-req-1");
  assert.equal(first.focusIndex, 0);
  assert.match(first.focusLabel, /期望薪资/);
  assert.deepEqual(highlightCalls[0], { ids: ["f-req-1", "f-req-2"], focusId: "f-req-1" });

  // Second click: cycles to #2
  const second = await vm.runInContext("handlers.locateUnfilled({ tabId: 10 })", h.sandbox);
  assert.equal(second.focusId, "f-req-2");
  assert.equal(second.focusIndex, 1);
  assert.equal(highlightCalls[1].focusId, "f-req-2");

  // Third click: wraps back to #1 even after worker in-memory map cleared
  vm.runInContext("unfilledCursors.clear()", h.sandbox);
  const third = await vm.runInContext("handlers.locateUnfilled({ tabId: 10 })", h.sandbox);
  assert.equal(third.focusId, "f-req-1");
  assert.equal(third.focusIndex, 0);

  // Fallback to cached status unfilledIds when live scan finds 0 fields
  h.core.scanPageFields = () => [];
  h.sessionStore["status:10"] = {
    phase: "done",
    summary: { unfilledIds: ["m-1", "m-2"] },
    details: [{ id: "m-1", label: "补充说明", source: "manual" }, { id: "m-2", label: "自我介绍", source: "manual" }],
  };
  vm.runInContext("unfilledCursors.clear()", h.sandbox);
  delete h.sessionStore["unfilled-cursor:10"];
  const fallback = await vm.runInContext("handlers.locateUnfilled({ tabId: 10 })", h.sandbox);
  assert.equal(fallback.total, 2);
  assert.equal(fallback.focusId, "m-1");
  assert.equal(fallback.focusLabel, "补充说明");

  // No empty fields at all -> clean 0 result
  delete h.sessionStore["status:10"];
  const empty = await vm.runInContext("handlers.locateUnfilled({ tabId: 10 })", h.sandbox);
  assert.equal(empty.total, 0);
  assert.equal(empty.highlighted, 0);
});

test("v2.8.0: regionFill picks page region, computes iframe frameOffset, runs region-scoped autofill, and handles cancel/navigation", async () => {
  const runCalls = [];
  const rect = { x: 80, y: 150, width: 420, height: 260 };
  let pickResult = rect;

  const h = createWorkerHarness({
    framesByTab: {
      10: [
        { frameId: 0, parentFrameId: -1, url: "https://careers.example.com/apply/form" },
        { frameId: 2, parentFrameId: 0, url: "https://ats.example.com/embed/edu" },
      ],
    },
    core: {
      pickPageRegion: () => pickResult,
      iframeOffsets: () => [{ src: "https://ats.example.com/embed/edu", x: 30, y: 90 }],
      runAutofillCore: async (adapter, _resumeId, opts) => {
        const offset = await adapter.frameOffset(2);
        runCalls.push({ opts, offset });
        return {
          phase: "done",
          message: "框选区域已填入 3 项",
          details: [{ id: "c1-f0", label: "学校", source: "profile", confidence: "high", mappingKey: "edu-school" }],
          summary: { filled: 3, manual: 0, preserved: 0, excluded: 0, uploaded: 0 },
        };
      },
    },
  });

  // 1. Successful region pick -> calls runAutofillCore with region rect, frameOffset works for child iframe, and mounts HUD
  const started = await vm.runInContext('handlers.regionFill({ tabId: 10, modules: ["resume", "attachment"] })', h.sandbox);
  assert.equal(started.started, true);
  await new Promise((r) => setTimeout(r, 30));
  assert.equal(runCalls.length, 1);
  assert.deepEqual(runCalls[0].opts.region, rect);
  assert.equal(runCalls[0].opts.expandBlocks, false);
  assert.equal(runCalls[0].opts.saveBlocks, false);
  assert.equal(runCalls[0].opts.modules, undefined, "file-only module selection falls back to all form modules for region fill");
  assert.deepEqual({ ...runCalls[0].offset }, { x: 30, y: 90 }, "adapter.frameOffset resolves child iframe position");
  assert.ok(h.scriptCalls.some((c) => c.func === h.core.installFieldInspector), "region fill mounts field inspector HUD");

  // 2. Esc / cancelled pick (null rect) -> never triggers runAutofillCore and emits cancelled status
  runCalls.length = 0;
  h.runtimeMessages.length = 0;
  pickResult = null;
  await vm.runInContext("regionFillTab(10, {})", h.sandbox);
  assert.equal(runCalls.length, 0);
  const cancelMsg = h.runtimeMessages.find((m) => m.type === "status" && m.status?.cancelled === true);
  assert.ok(cancelMsg, "cancelled region pick notifies popup/sidepanel");

  // 3. Navigation while picking aborts fill safely
  let resolvePick;
  h.core.pickPageRegion = () => new Promise((r) => { resolvePick = r; });
  const navPromise = vm.runInContext("regionFillTab(10, {})", h.sandbox);
  await new Promise((r) => setTimeout(r, 10));
  h.tabsById.get(10).url = "https://careers.example.com/other-page";
  h.onUpdated.fire(10, { url: "https://careers.example.com/other-page" }, h.tabsById.get(10));
  resolvePick(rect);
  const navRes = await navPromise;
  assert.equal(navRes.cancelled, true);
  assert.match(navRes.message, /页面已变化/);
  assert.equal(runCalls.length, 0);

  // 4. cancelFill while picking removes tab from pickingTabs and dispatches Escape on frame 0
  let escapeDispatched = false;
  h.core.pickPageRegion = () => new Promise((r) => { resolvePick = r; });
  const cancelPromise = vm.runInContext("regionFillTab(10, {})", h.sandbox);
  await new Promise((r) => setTimeout(r, 10));
  assert.equal(vm.runInContext("pickingTabs.has(10)", h.sandbox), true);
  const prevScripts = h.scriptCalls.length;
  vm.runInContext("cancelFill(10)", h.sandbox);
  assert.equal(vm.runInContext("pickingTabs.has(10)", h.sandbox), false);
  const escCall = h.scriptCalls.slice(prevScripts).find((c) => c.frameId === 0);
  if (escCall && escCall.func.toString().includes("cp-region-picker")) escapeDispatched = true;
  assert.equal(escapeDispatched, true, "cancelFill during picking must tear down #cp-region-picker");
  resolvePick(null);
  await cancelPromise;

  // 5. Non-http tab rejected cleanly before starting
  h.tabsById.set(99, { id: 99, url: "chrome://extensions", title: "Extensions" });
  await assert.rejects(
    vm.runInContext("handlers.regionFill({ tabId: 99 })", h.sandbox),
    /请在网申网页中使用框选局部填写/
  );
});

test("v2.8.0: build-extension verifies required core exports and popup UI wires region-fill & locate-unfilled", () => {
  const { buildExtension, REQUIRED_CORE_EXPORTS, verifyCoreBundle } = require("../scripts/build-extension.cjs");
  for (const name of ["installFieldInspector", "highlightUnfilledFields", "pickPageRegion", "fieldIdsInRect", "iframeOffsets", "undoSingleField", "runAutofillCore", "applyAutofillPlan"]) {
    assert.ok(REQUIRED_CORE_EXPORTS.includes(name), `REQUIRED_CORE_EXPORTS should include ${name}`);
  }

  // verifyCoreBundle rejects incomplete core bundles
  assert.throws(
    () => verifyCoreBundle("self.JobCompassCore = { runAutofillCore() {} };"),
    /missing required extension exports/
  );

  // Full build succeeds and bundles every required function
  const out = fs.mkdtempSync(path.join(os.tmpdir(), "jobcompass-v280-ext-"));
  try {
    buildExtension(out);
    const wrapped = fs.readFileSync(path.join(out, "lib/autofill-core.js"), "utf8");
    const keys = verifyCoreBundle(wrapped);
    for (const name of REQUIRED_CORE_EXPORTS) assert.ok(keys.includes(name), `built bundle exports ${name}`);
    assert.doesNotMatch(wrapped, /require\(/);
  } finally {
    fs.rmSync(out, { recursive: true, force: true });
  }

  // Popup HTML/CSS/JS wire the new controls cleanly
  const html = fs.readFileSync(path.join(root, "extension/popup.html"), "utf8");
  const css = fs.readFileSync(path.join(root, "extension/popup.css"), "utf8");
  const js = fs.readFileSync(path.join(root, "extension/popup.js"), "utf8");
  for (const token of ['id="region-fill"', 'id="locate-unfilled"', 'id="unfilled-badge"']) {
    assert.ok(html.includes(token), `popup.html should contain ${token}`);
  }
  assert.match(css, /#locate-unfilled/);
  assert.match(css, /#unfilled-badge/);
  assert.match(js, /send\("regionFill"/);
  assert.match(js, /send\("locateUnfilled"\)/);
  assert.match(js, /msg\.type === "inspector-feedback"/);
  assert.match(js, /closeIfPopup/);
});
