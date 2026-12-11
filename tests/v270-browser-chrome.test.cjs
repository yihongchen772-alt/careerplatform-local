// v2.7.0: 网申浏览器顶部栏点不了 — the native page must never sit over the tab
// row / toolbar / bars, the toolbar must never push its own buttons out of
// sight, toasts must not park on the address bar, and the page's right-click
// menu must leave focus in the page.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

function loadTsModule(relPath) {
  const { outputText } = ts.transpileModule(read(relPath), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, require);
  return mod.exports;
}

function loadElectronModule(relPath, mocks) {
  const fullPath = path.join(root, relPath);
  const origLoad = Module._load;
  delete require.cache[fullPath];
  Module._load = function (request) {
    if (Object.prototype.hasOwnProperty.call(mocks, request)) return mocks[request];
    return origLoad.apply(this, arguments);
  };
  try {
    return require(fullPath);
  } finally {
    Module._load = origLoad;
  }
}

function createHarness(userDataDir, { capturePage } = {}) {
  const ipcHandlers = new Map();
  const menuPopups = [];
  const createdViews = [];
  const childViews = { added: 0, removed: 0 };

  class MockWebContents {
    constructor() {
      this._url = "about:blank";
      this._listeners = new Map();
      this.mainFrame = { url: this._url, framesInSubtree: [], executeJavaScript: async () => null };
      this.navigationHistory = {
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: () => {},
        goForward: () => {},
        getAllEntries: () => [],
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
      this.mainFrame.url = url;
      this.emit("did-navigate", {}, url);
      return Promise.resolve();
    }
    getURL() { return this._url; }
    getTitle() { return this._url; }
    isLoading() { return false; }
    isDestroyed() { return false; }
    close() {}
    reload() {}
    stop() {}
    focus() {}
    setZoomFactor() {}
    getZoomFactor() { return 1; }
    setAudioMuted() {}
    isAudioMuted() { return false; }
    isDevToolsOpened() { return false; }
    openDevTools() {}
    closeDevTools() {}
    setWindowOpenHandler() {}
    executeJavaScript() { return Promise.resolve(null); }
    capturePage() {
      return capturePage ? capturePage() : Promise.resolve({ isEmpty: () => true });
    }
  }

  class MockWebContentsView {
    constructor() {
      this.webContents = new MockWebContents();
      this.bounds = [];
      createdViews.push(this);
    }
    setBackgroundColor() {}
    setBounds(rect) { this.bounds.push(rect); }
  }

  let appZoom = 1;
  const mainWebContents = {
    url: "http://localhost:3100/browser",
    getURL: () => "http://localhost:3100/browser",
    isDestroyed: () => false,
    getZoomFactor: () => appZoom,
    focus: () => {},
    send: () => {},
  };
  mainWebContents.mainFrame = mainWebContents;
  const mainWindow = {
    isDestroyed: () => false,
    webContents: mainWebContents,
    contentView: {
      addChildView: () => { childViews.added += 1; },
      removeChildView: () => { childViews.removed += 1; },
    },
  };

  const electronMock = {
    ipcMain: { handle: (ch, fn) => ipcHandlers.set(ch, fn), on: () => {} },
    WebContentsView: MockWebContentsView,
    BrowserWindow: { getAllWindows: () => [] },
    Menu: {
      buildFromTemplate: (template) => ({ template, popup: (opts) => menuPopups.push({ template, opts }) }),
    },
    session: { fromPartition: () => ({ on: () => {}, clearStorageData: async () => {}, clearCache: async () => {} }) },
    shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: async () => {} },
    app: { getPath: () => userDataDir, getVersion: () => "2.7.0", isPackaged: false, on: () => {} },
    clipboard: { writeText: () => {}, readText: () => "" },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  };

  const event = () => ({ sender: mainWebContents, senderFrame: mainWebContents });
  const invoke = (ch, ...args) => ipcHandlers.get(ch)(event(), ...args);
  const invokeZoomed = async (zoom, ch, ...args) => {
    appZoom = zoom;
    try {
      return await ipcHandlers.get(ch)(event(), ...args);
    } finally {
      appZoom = 1;
    }
  };
  return { electronMock, mainWindow, invoke, invokeZoomed, menuPopups, createdViews, childViews };
}

function setupMain(opts) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v270-chrome-"));
  const harness = createHarness(dir, opts);
  const bv = loadElectronModule("electron/browser-view.js", { electron: harness.electronMock });
  bv.switchBrowserProfile({ profileId: "p1", dataDir: dir });
  bv.setupBrowserViewIpc(harness.mainWindow, 3100);
  return { bv, harness, cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

const geometry = loadTsModule("src/lib/browser-bounds.ts");

test("v2.7.0: the native page follows the page box when a bar appears above it, never covering the controls", () => {
  const { computeBrowserViewBounds, boundsKey } = geometry;
  const viewport = { width: 1280, height: 800 };
  // 自定义高度: a fixed 650px page box under tabs + toolbar.
  const before = computeBrowserViewBounds(
    { left: 256, right: 1264, top: 97, bottom: 747 },
    { left: 256, right: 1264, top: 13, bottom: 97 },
    viewport
  );
  assert.deepEqual(before, { x: 256, y: 97, width: 1008, height: 650 });
  // The 领航 bar opens (+40px): the page box moves down without resizing.
  const after = computeBrowserViewBounds(
    { left: 256, right: 1264, top: 137, bottom: 787 },
    { left: 256, right: 1264, top: 13, bottom: 137 },
    viewport
  );
  assert.equal(after.y, 137, "the page moves down with its box, off the new bar");
  assert.notEqual(boundsKey(before), boundsKey(after), "a move alone is a change worth reporting");

  // Even a page box measured over the controls is cut at their bottom edge.
  const clamped = computeBrowserViewBounds(
    { left: 0, right: 1280, top: 40, bottom: 800 },
    { left: 0, right: 1280, top: 0, bottom: 124 },
    viewport
  );
  assert.equal(clamped.y, 124);
  assert.equal(clamped.height, 800 - 124);

  // Cut to the window; nothing for slivers or bad numbers.
  assert.equal(computeBrowserViewBounds({ left: 0, right: 1400, top: 100, bottom: 900 }, null, viewport).width, 1280);
  assert.equal(computeBrowserViewBounds({ left: 0, right: 1280, top: 790, bottom: 800 }, null, viewport), null);
  assert.equal(computeBrowserViewBounds({ left: NaN, right: 1280, top: 0, bottom: 800 }, null, viewport), null);
  assert.equal(computeBrowserViewBounds(null, null, viewport), null);
  assert.equal(boundsKey(null), "none");
});

test("v2.7.0: toolbar labels give way before its own buttons are pushed out of the bar", () => {
  const { pickToolbarDensity, toolbarWidthNeeded } = geometry;
  const everything = { password: true, pending: true, confirm: true, nextReady: true, autopilot: true, busy: false, fillLabelChars: 4 };
  const quiet = { password: false, pending: false, confirm: false, nextReady: false, autopilot: true, busy: false, fillLabelChars: 4 };

  assert.ok(toolbarWidthNeeded("full", everything) > toolbarWidthNeeded("compact", everything));
  assert.ok(toolbarWidthNeeded("compact", everything) > toolbarWidthNeeded("tight", everything));
  assert.equal(pickToolbarDensity(1240, everything), "full");
  // 1280-wide window, App sidebar open: the browser is about 1008px.
  assert.equal(pickToolbarDensity(1008, everything), "compact");
  assert.equal(pickToolbarDensity(760, everything), "tight");
  assert.equal(pickToolbarDensity(760, quiet), "full", "nothing extra showing: every label fits");
  assert.equal(pickToolbarDensity(0, everything), "full", "not measured yet");
  // A longer fill label (填写所选模块) needs more room.
  assert.ok(toolbarWidthNeeded("full", { ...everything, fillLabelChars: 6 }) > toolbarWidthNeeded("full", everything));

  // The narrowest window (900px) with the App sidebar open leaves ~628px: the
  // controls that must always be reachable (nav, address bar, 一键填写, 领航,
  // 小欧, 填写助手, ⋮) fit even then; only status pills can be cut.
  const essentials = { ...everything, pending: false, confirm: false, nextReady: false };
  assert.ok(toolbarWidthNeeded("tight", essentials) <= 900 - 240 - 32, `${toolbarWidthNeeded("tight", essentials)}`);
});

test("v2.7.0: toasts go where the page can't cover them and never onto the address bar", () => {
  const { pickBrowserToastSlot, toastSlotKey, TOAST_WIDTH } = geometry;
  const viewport = { width: 1280, height: 800 };

  // Normal layout: the App sidebar is beside the browser.
  const beside = pickBrowserToastSlot({
    viewport,
    root: { left: 256, right: 1264, top: 12, bottom: 788 },
    sidebar: { left: 0, right: 240, top: 0, bottom: 800 },
    sidePanel: null,
    header: { left: 256, right: 1264, top: 13, bottom: 97 },
  });
  assert.equal(beside.position, "bottom-left");
  assert.ok(beside.width <= 240 - 24, "fits inside the sidebar column");
  assert.equal(beside.compact, false);

  // 全屏浏览 covers the sidebar: use the 填写助手 / 小欧 panel beside the page.
  const panel = pickBrowserToastSlot({
    viewport,
    root: { left: 0, right: 1280, top: 0, bottom: 800 },
    sidebar: { left: 0, right: 240, top: 0, bottom: 800 },
    sidePanel: { left: 880, right: 1280, top: 84, bottom: 800 },
    header: { left: 0, right: 1280, top: 0, bottom: 84 },
  });
  assert.equal(panel.position, "bottom-right");
  assert.equal(panel.offset.right, 12);
  assert.ok(panel.offset.bottom >= 76, "clear of the panel's own input / buttons");
  assert.ok(panel.width <= TOAST_WIDTH && 1280 - panel.offset.right - panel.width >= 880, "inside the panel");

  // Nothing beside the page: a slim click-through line over the right end of the tab row.
  const fallback = pickBrowserToastSlot({
    viewport,
    root: { left: 0, right: 1280, top: 0, bottom: 800 },
    sidebar: null,
    sidePanel: null,
    header: { left: 0, right: 1280, top: 0, bottom: 84 },
  });
  assert.equal(fallback.position, "top-right");
  assert.equal(fallback.compact, true);
  assert.equal(fallback.offset.top, 4);
  assert.ok(fallback.offset.right >= 44, "leaves the full-window toggle at the far right free");

  // A folded (72px) App sidebar is too narrow for toasts.
  const folded = pickBrowserToastSlot({
    viewport,
    root: { left: 88, right: 1264, top: 12, bottom: 788 },
    sidebar: { left: 0, right: 72, top: 0, bottom: 800 },
    sidePanel: null,
    header: { left: 88, right: 1264, top: 13, bottom: 97 },
  });
  assert.equal(folded.position, "top-right");
  for (const slot of [beside, panel, fallback, folded]) assert.notEqual(slot.position, "top-center");
  assert.notEqual(toastSlotKey(beside), toastSlotKey(panel));
});

test("v2.7.0: main process attaches the page only for sane bounds, scaled by the App zoom", async () => {
  const { bv, harness, cleanup } = setupMain();
  try {
    const { normalizeSafeBounds, isValidBounds } = bv.__test;
    assert.deepEqual(normalizeSafeBounds({ x: 10.4, y: 20.2, width: 500.9, height: 300.6 }, 1), { x: 10, y: 21, width: 500, height: 300 });
    assert.deepEqual(normalizeSafeBounds({ x: 100, y: 100, width: 400, height: 400 }, 1.25), { x: 125, y: 125, width: 500, height: 500 });
    assert.equal(normalizeSafeBounds({ x: 0, y: -5, width: 400, height: 400 }, 1), null);
    assert.equal(normalizeSafeBounds({ x: 0, y: 0, width: NaN, height: 400 }, 1), null);
    assert.equal(normalizeSafeBounds({ x: 0, y: 0, width: 10, height: 400 }, 1), null);
    assert.equal(isValidBounds(null), false);

    await harness.invoke("browser:new-tab", "https://corp.example.com/apply");
    const view = harness.createdViews.at(-1);
    await harness.invokeZoomed(1.25, "browser:set-bounds", { x: 100, y: 120, width: 800, height: 600 });
    assert.equal(harness.childViews.added, 1);
    assert.deepEqual(view.bounds.at(-1), { x: 125, y: 150, width: 1000, height: 750 });

    // A menu opens: the page goes aside.
    await harness.invoke("browser:set-bounds", null);
    assert.equal(harness.childViews.removed, 1);
    // Bad numbers never bring it back over the App.
    await harness.invoke("browser:set-bounds", { x: 0, y: -40, width: 800, height: 600 });
    await harness.invoke("browser:set-bounds", { x: 0, y: 0, width: Infinity, height: 600 });
    assert.equal(harness.childViews.added, 1);
    // A sane box again: back in place.
    await harness.invoke("browser:set-bounds", { x: 0, y: 97, width: 800, height: 600 });
    assert.equal(harness.childViews.added, 2);
    assert.deepEqual(view.bounds.at(-1), { x: 0, y: 97, width: 800, height: 600 });
  } finally {
    cleanup();
  }
});

test("v2.7.0: a page still that never comes doesn't hold anything up", async () => {
  const { harness, cleanup } = setupMain({ capturePage: () => new Promise(() => {}) });
  try {
    await harness.invoke("browser:new-tab", "https://corp.example.com/apply");
    await harness.invoke("browser:set-bounds", { x: 0, y: 97, width: 800, height: 600 });
    const started = Date.now();
    const still = await harness.invoke("browser:preview-frame");
    assert.equal(still, null);
    assert.ok(Date.now() - started < 2000, "gives up within the timeout");
  } finally {
    cleanup();
  }
});

test("v2.7.0: the page's right-click menu leaves focus in the page; the tab menu hands it back to the App", async () => {
  const { harness, cleanup } = setupMain();
  try {
    const tabId = await harness.invoke("browser:new-tab", "https://corp.example.com/apply");
    const wc = harness.createdViews.at(-1).webContents;
    wc.emit("context-menu", {}, { isEditable: true, linkURL: "", selectionText: "" });
    const pageMenu = harness.menuPopups.at(-1);
    assert.ok(pageMenu.template.some((item) => item.label === "粘贴"));
    assert.equal(pageMenu.opts.callback, undefined, "no focus moved to the App after 粘贴 / 全选");

    await harness.invoke("browser:show-tab-menu", tabId);
    const tabMenu = harness.menuPopups.at(-1);
    assert.equal(typeof tabMenu.opts.callback, "function");
  } finally {
    cleanup();
  }
});

test("v2.7.0: browser wiring — controls' box watched, overlays complete, toasts off the top, slim toast style", () => {
  const src = read("src/components/browser/embedded-browser.tsx");
  assert.ok(!src.includes('setToasterPosition("top-center")'), "toasts no longer parked over the tabs and address bar");
  assert.ok(src.includes("pickBrowserToastSlot("));
  assert.ok(src.includes("computeBrowserViewBounds("));
  assert.ok(src.includes("observer.observe(chromeRef.current)"), "the controls' box is watched, not only the page box");
  assert.ok(src.includes("window.setInterval(() => {"), "a slow safety check catches moves no observer sees");
  assert.ok(src.includes('[data-slot="select-content"]'), "select popups count as overlays");
  assert.ok(src.includes("onOpenChange={setKeyMenuOpen}"));
  assert.ok(/overlayOpen = [^;]*keyMenuOpen \|\| passwordsOpen/.test(src));
  assert.ok(src.includes('className="mx-1 min-w-[7.5rem] flex-1"'), "the address bar can't be squeezed to nothing");
  assert.ok(src.includes("data-density={toolbarDensity}"));
  // 小欧, 填写助手 and (v3.2.2) 我的清单.
  assert.equal((src.match(/data-browser-side-panel=""/g) || []).length, 3);
  // The overlay branch no longer waits on a capture of a page that's already gone.
  assert.ok(!src.includes("captureFrame().finally"));

  const sonner = read("src/components/ui/sonner.tsx");
  assert.ok(sonner.includes("visibleToasts={override?.compact ? 1 : props.visibleToasts}"));
  assert.ok(sonner.includes('"--width"'));
  const css = read("src/app/globals.css");
  assert.ok(css.includes(".cp-toaster-compact [data-sonner-toast] {"));
  assert.ok(/\.cp-toaster-compact \[data-sonner-toast\] \{\s*pointer-events: none;/.test(css));

  const passwords = read("src/components/browser/passwords.tsx");
  assert.ok(passwords.includes("<DropdownMenu onOpenChange={onOpenChange}>"));
});
