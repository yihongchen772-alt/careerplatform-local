const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

function loadElectronModule(relPath, mocks = {}) {
  const fullPath = path.join(__dirname, "..", relPath);
  const origLoad = Module._load;
  delete require.cache[fullPath];
  Module._load = function (request, parent, isMain) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return origLoad.apply(this, arguments);
  };
  try {
    return require(fullPath);
  } finally {
    Module._load = origLoad;
  }
}

function createElectronHarness(userDataDir) {
  const ipcHandlers = new Map();
  const ipcOnListeners = new Map();
  const sentToMain = [];
  const menuPopups = [];
  const createdViews = [];

  class MockWebContents {
    constructor(initialUrl = "about:blank") {
      this._url = initialUrl;
      this._title = "";
      this._muted = false;
      this._devtools = false;
      this._destroyed = false;
      this._listeners = new Map();
      this._zoom = 1;
      this.mainFrame = { url: initialUrl, framesInSubtree: [], executeJavaScript: async () => null };
      this.navigationHistory = {
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: () => {},
        goForward: () => {},
        getAllEntries: () => (this._url && this._url !== "about:blank" ? [{ url: this._url, title: this._title }] : []),
        getActiveIndex: () => 0,
      };
    }
    on(evt, fn) {
      if (!this._listeners.has(evt)) this._listeners.set(evt, []);
      this._listeners.get(evt).push(fn);
    }
    emit(evt, ...args) {
      for (const fn of this._listeners.get(evt) || []) fn(...args);
    }
    loadURL(url) {
      this._url = url;
      this._title = url;
      this.mainFrame.url = url;
      this.emit("did-navigate", {}, url);
    }
    getURL() { return this._url; }
    getTitle() { return this._title; }
    isLoading() { return false; }
    isDestroyed() { return this._destroyed; }
    close() { this._destroyed = true; }
    reload() {}
    stop() {}
    setZoomFactor(z) { this._zoom = z; }
    getZoomFactor() { return this._zoom; }
    setAudioMuted(m) { this._muted = !!m; }
    isAudioMuted() { return this._muted; }
    isDevToolsOpened() { return this._devtools; }
    openDevTools() { this._devtools = true; }
    closeDevTools() { this._devtools = false; }
    setWindowOpenHandler() {}
    executeJavaScript() { return Promise.resolve(null); }
  }

  class MockWebContentsView {
    constructor() {
      this.webContents = new MockWebContents();
      createdViews.push(this);
    }
    setBackgroundColor() {}
    setBounds() {}
  }

  const mainWebContents = {
    url: "http://localhost:3100/browser",
    isDestroyed: () => false,
    getURL: () => "http://localhost:3100/browser",
    getZoomFactor: () => 1,
    focus: () => {},
    send: (channel, payload) => sentToMain.push({ channel, payload }),
  };
  mainWebContents.mainFrame = mainWebContents;

  const mainWindow = {
    isDestroyed: () => false,
    webContents: mainWebContents,
    contentView: {
      addChildView: () => {},
      removeChildView: () => {},
    },
  };

  const electronMock = {
    ipcMain: {
      handle: (ch, fn) => ipcHandlers.set(ch, fn),
      on: (ch, fn) => ipcOnListeners.set(ch, fn),
    },
    WebContentsView: MockWebContentsView,
    BrowserWindow: { getAllWindows: () => [] },
    Menu: {
      buildFromTemplate: (template) => ({
        template,
        popup: (opts) => menuPopups.push({ template, opts }),
      }),
    },
    session: {
      fromPartition: () => ({ on: () => {}, clearStorageData: async () => {}, clearCache: async () => {} }),
    },
    shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: async () => {} },
    app: {
      getPath: (name) => (name === "userData" ? userDataDir : userDataDir),
      getVersion: () => "2.6.0",
      isPackaged: false,
      on: () => {},
    },
    clipboard: { writeText: () => {}, readText: () => "" },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  };

  const trustedEvent = (sender) => ({
    sender: sender || mainWebContents,
    senderFrame: mainWebContents,
  });

  return { electronMock, ipcHandlers, ipcOnListeners, sentToMain, menuPopups, mainWindow, trustedEvent };
}

test("v2.6.0: browser-guest-preload sanitizes jobcompass-hud and legacy inspector-action payloads", () => {
  const sent = [];
  const listeners = new Map();
  const prevWin = globalThis.window;
  const prevDoc = globalThis.document;
  const prevNode = globalThis.Node;

  const fakeWin = {
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
  };
  globalThis.window = fakeWin;
  globalThis.document = {
    documentElement: null,
    addEventListener: () => {},
    querySelectorAll: () => [],
  };
  globalThis.Node = { DOCUMENT_POSITION_FOLLOWING: 4 };

  try {
    const preload = loadElectronModule("electron/browser-guest-preload.js", {
      electron: { ipcRenderer: { send: (ch, data) => sent.push({ ch, data }) } },
    });

    // 1. Track A's jobcompass-hud format with whitespace + oversized value + crossSite/isChoice
    const longVal = "  " + "x".repeat(2500) + "  ";
    const msgListeners = listeners.get("message") || [];
    assert.equal(msgListeners.length, 1);

    msgListeners[0]({
      source: fakeWin,
      data: {
        source: "jobcompass-hud",
        nonce: "nonce-123",
        action: "remember-field",
        fieldId: "f-1",
        mappingKey: "custom:github",
        label: "GitHub 主页",
        value: longVal,
        crossSite: true,
        isChoice: false,
      },
    });
    assert.equal(sent.length, 1);
    assert.equal(sent[0].ch, "browser-guest:inspector-action");
    assert.equal(sent[0].data.nonce, "nonce-123");
    assert.equal(sent[0].data.action, "remember-field");
    assert.equal(sent[0].data.value.length, 2000);
    assert.equal(sent[0].data.crossSite, true);
    assert.equal(sent[0].data.isChoice, false);

    // 2. Legacy __cpInspectorAction format remains supported
    const legacy = preload.sanitizeInspectorActionMessage({
      __cpInspectorAction: true,
      nonce: "nonce-abc",
      detail: {
        action: "undo-field",
        fieldId: "f-2",
        mappingKey: "name",
        label: "姓名",
        value: " 陈测试 ",
        crossSite: false,
        isChoice: true,
      },
    });
    assert.deepEqual(legacy, {
      nonce: "nonce-abc",
      action: "undo-field",
      fieldId: "f-2",
      mappingKey: "name",
      label: "姓名",
      value: "陈测试",
      crossSite: false,
      isChoice: true,
      source: "",
      confidence: "",
    });

    // 3. Rejects spoofed source window or disallowed action
    msgListeners[0]({
      source: {},
      data: { source: "jobcompass-hud", nonce: "nonce-123", action: "remember-field", value: "evil" },
    });
    assert.equal(sent.length, 1);
    assert.equal(preload.sanitizeInspectorActionMessage({ source: "jobcompass-hud", action: "delete-all" }), null);
  } finally {
    globalThis.window = prevWin;
    globalThis.document = prevDoc;
    globalThis.Node = prevNode;
  }
});

test("v2.6.0: browser-view pure helpers cover pinning, reordering, deduping, next-ready, and session sanitization", () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v260-helpers-"));
  const harness = createElectronHarness(tmpDir);
  const bv = loadElectronModule("electron/browser-view.js", { electron: harness.electronMock });
  const t = bv.__test;

  // Pinning keeps pinned tabs on the left while preserving relative order
  const list = [
    { id: 1, pinned: false },
    { id: 2, pinned: true },
    { id: 3, pinned: false },
    { id: 4, pinned: true },
  ];
  t.reorderTabsByPin(list);
  assert.deepEqual(list.map((x) => x.id), [2, 4, 1, 3]);

  // Reordering stays inside pin group
  assert.equal(t.reorderTabInList(list, 3, "up"), true);
  assert.deepEqual(list.map((x) => x.id), [2, 4, 3, 1]);
  assert.equal(t.reorderTabInList(list, 3, "up"), false); // cannot cross into pinned zone!
  assert.equal(t.reorderTabInList(list, 1, "top"), true);
  assert.deepEqual(list.map((x) => x.id), [2, 4, 1, 3]);

  // Dedupe batch jobs
  const deduped = t.dedupeBatchJobs(
    [
      { url: "https://a.com/job/1" },
      { url: "https://a.com/job/1/" },
      { url: "https://b.com/job/2" },
      { url: "https://open.com/job/3" },
    ],
    [{ id: 9, url: "https://open.com/job/3" }]
  );
  assert.equal(deduped.jobs.length, 2);
  assert.equal(deduped.skipped, 2);

  // Next ready wraps around
  const queue = [
    { id: 10, fillState: { status: "ready" } },
    { id: 11, fillState: { status: "filling" } },
    { id: 12, fillState: { status: "ready" } },
  ];
  assert.equal(t.findNextReadyTab(queue, 10).tab.id, 12);
  assert.equal(t.findNextReadyTab(queue, 12).tab.id, 10);
  assert.equal(t.findNextReadyTab(queue, 12).remainingReady, 2);
  assert.equal(t.findNextReadyTab([{ id: 1, fillState: { status: "idle" } }], 1).tab, null);

  // Closed tab stack cap at 15
  const stack = [];
  for (let i = 1; i <= 20; i++) {
    t.pushClosedTabStack(stack, { url: `https://example.com/${i}`, title: `T${i}` });
  }
  assert.equal(stack.length, 15);
  assert.equal(t.popClosedTabStack(stack).url, "https://example.com/20");

  // Session sanitization drops blank/file/duplicates
  const cleaned = t.sanitizeSessionEntries([
    { url: "about:blank", title: "Blank" },
    { url: "file:///etc/passwd", title: "Local" },
    { url: "https://jobs.test.com/1", title: "Job 1", pinned: true, active: true },
    { url: "https://jobs.test.com/1/", title: "Dup" },
  ]);
  assert.equal(cleaned.length, 1);
  assert.equal(cleaned[0].pinned, true);
  assert.equal(cleaned[0].active, true);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("v2.6.0: browser-view IPC handles tab pin, reopen closed, context menu, session restore per profile, and batch 2.0", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v260-ipc-"));
  const profile1Dir = path.join(tmpDir, "profile-1");
  const profile2Dir = path.join(tmpDir, "profile-2");
  fs.mkdirSync(profile1Dir, { recursive: true });
  fs.mkdirSync(profile2Dir, { recursive: true });
  fs.writeFileSync(
    path.join(profile1Dir, "browser-session.json"),
    JSON.stringify([
      { url: "https://corp-a.example.com/apply", title: "Corp A", pinned: true, active: false },
      { url: "https://corp-b.example.com/apply", title: "Corp B", pinned: false, active: true },
    ])
  );

  const harness = createElectronHarness(tmpDir);
  const bv = loadElectronModule("electron/browser-view.js", { electron: harness.electronMock });
  bv.switchBrowserProfile({ profileId: "p1", dataDir: profile1Dir });
  bv.setupBrowserViewIpc(harness.mainWindow, 3100);

  const invoke = (ch, ...args) => harness.ipcHandlers.get(ch)(harness.trustedEvent(), ...args);

  // Per-profile session restore
  const last1 = await invoke("browser:get-last-session");
  assert.equal(last1.length, 2);
  const restored = await invoke("browser:restore-session");
  assert.equal(restored.restored, 2);
  assert.equal((await invoke("browser:get-last-session")).length, 0);

  let state = await invoke("browser:get-tabs");
  assert.equal(state.tabs.length, 2);
  assert.equal(state.tabs[0].pinned, true);
  assert.equal(state.activeId, state.tabs[1].id); // Corp B was active

  // Duplicate + Mute + DevTools + Show Tab Menu
  const dup = await invoke("browser:tab-duplicate", state.tabs[1].id);
  assert.ok(dup.tabId);
  const muteRes = await invoke("browser:tab-mute", dup.tabId);
  assert.equal(muteRes.muted, true);
  const devRes = await invoke("browser:toggle-devtools", dup.tabId);
  assert.equal(devRes.opened, true);
  await invoke("browser:show-tab-menu", dup.tabId);
  assert.equal(harness.menuPopups.length, 1);
  const menuLabels = harness.menuPopups[0].template.map((item) => item.label).filter(Boolean);
  assert.ok(menuLabels.includes("固定标签页"));
  assert.ok(menuLabels.includes("复制标签页"));
  assert.ok(menuLabels.includes("关闭其他标签"));
  assert.ok(menuLabels.includes("关闭右侧标签"));
  assert.ok(menuLabels.some((l) => l.includes("DevTools")));

  // Close others preserves pinned tab!
  const closeOthersRes = await invoke("browser:tab-close-others", dup.tabId);
  assert.equal(closeOthersRes.closed, 1); // Corp B closed, Corp A (pinned) preserved!
  state = await invoke("browser:get-tabs");
  assert.equal(state.tabs.length, 2);
  assert.ok(state.tabs.some((t) => t.pinned));

  // Reopen closed tab restores Corp B
  const reopened = await invoke("browser:tab-reopen-closed");
  assert.equal(reopened.reopened, true);
  assert.equal(reopened.url, "https://corp-b.example.com/apply");

  // Batch skip & next-ready
  state = await invoke("browser:get-tabs");
  const targetId = state.tabs[1].id;
  await invoke("browser:batch-skip", targetId);
  state = await invoke("browser:get-tabs");
  assert.equal(state.tabs.find((t) => t.id === targetId).fillState.status, "skipped");

  // Profile isolation: switching to profile-2 has empty session and clean tabs
  bv.switchBrowserProfile({ profileId: "p2", dataDir: profile2Dir });
  assert.equal((await invoke("browser:get-last-session")).length, 0);

  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test("v2.6.0: PendingConfirmDialog sortBatchTabs prioritizes ready and needs_login tabs", () => {
  const fullPath = path.join(__dirname, "..", "src/components/browser/pending-confirm-dialog.tsx");
  const src = fs.readFileSync(fullPath, "utf8");
  const { outputText } = ts.transpileModule(src, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  });
  const mod = { exports: {} };
  const mockRequire = (id) => {
    if (id === "react" || id === "react/jsx-runtime") return { createElement: () => null, Fragment: "Fragment" };
    if (id === "lucide-react") return new Proxy({}, { get: () => () => null });
    if (id.startsWith("@/components/ui/")) return new Proxy({}, { get: () => () => null });
    return require(id);
  };
  new Function("exports", "require", "module", outputText)(mod.exports, mockRequire, mod);

  const sorted = mod.exports.sortBatchTabs([
    { id: 1, url: "https://a.com", fillState: { status: "recorded" } },
    { id: 2, url: "https://b.com", fillState: { status: "skipped" } },
    { id: 3, url: "https://c.com", fillState: { status: "needs_login" } },
    { id: 4, url: "https://d.com", fillState: { status: "ready" } },
    { id: 5, url: "https://e.com", fillState: { status: "error" } },
  ]);
  assert.deepEqual(sorted.map((t) => t.id), [4, 3, 5, 2, 1]);
});

test("v2.6.0: mode:apply HUD & stats wiring, flush hooks, remember-field client, and quick workbench exist", () => {
  const browserViewSrc = fs.readFileSync(path.join(__dirname, "..", "electron/browser-view.js"), "utf8");
  const embeddedSrc = fs.readFileSync(path.join(__dirname, "..", "src/components/browser/embedded-browser.tsx"), "utf8");
  const assistantSrc = fs.readFileSync(path.join(__dirname, "..", "src/components/browser/application-assistant.tsx"), "utf8");

  // 1. mode: "apply" runs mountFieldInspector + recordFillStats + noteMissedFields outside the else branch
  const applyIdx = browserViewSrc.indexOf('if (options?.mode === "apply")');
  const mountAfterApplyIdx = browserViewSrc.indexOf("await mountFieldInspector(tab, wc, result);", applyIdx);
  assert.ok(applyIdx > 0 && mountAfterApplyIdx > applyIdx && mountAfterApplyIdx - applyIdx < 1600);

  // 2. Flush hooks on will-navigate, did-start-navigation, closeTab, and form-sent with flushImmediately: true
  assert.match(browserViewSrc, /wc\.on\("will-navigate"[\s\S]{0,300}flushTabCorrectionsHandler/);
  assert.match(browserViewSrc, /flushTabCorrections\([\s\S]{0,1200}flushImmediately:\s*true/);
  assert.match(browserViewSrc, /browser-guest:form-sent"[\s\S]{0,250}flushTabCorrectionsHandler/);

  // 3. embedded-browser.tsx handles remember-field direct save + empty-value flush fallback + next-ready + pinned guard
  assert.match(embeddedSrc, /\/api\/desktop-browser\/remember-field/);
  assert.match(embeddedSrc, /已记住「\$\{evt\.label \|\| "该字段"\}」= \$\{preview\}（\$\{crossSite \? "跨站通用" : "当前网站"\}）/);
  assert.match(embeddedSrc, /flushImmediately:\s*true/);
  assert.match(embeddedSrc, /下一个待核对/);
  assert.match(embeddedSrc, /已固定标签页不能通过快捷键关闭/);

  // 4. application-assistant.tsx includes inline quick record drawer and attachment preview/gap check workbench
  assert.match(assistantSrc, /快速补录经历/);
  assert.match(assistantSrc, /PageGapAndAttachmentWorkbench/);
  assert.match(assistantSrc, /自检本页缺口/);
});
