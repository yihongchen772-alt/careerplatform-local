// v3.2: 网申浏览器 remembers the 手机号 / 邮箱 typed to log in, and an account kept at
// one company of a recruiting platform (北森 starsea.zhiye.com) is offered and
// filled at another company of it (yunfan.zhiye.com). All data here is made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const Module = require("module");

const { createLoginStore, loginPlatform, loginIdKind, sameAccountSpace } = require("../electron/saved-logins.js");

function tempStore() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-logins-"));
  fs.writeFileSync(path.join(dir, ".secret"), "test-secret-not-real");
  return { dir, store: createLoginStore({ dir }), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

function loadElectronModule(relPath, mocks = {}) {
  const fullPath = path.join(__dirname, "..", relPath);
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

test("v3.2 store: recruiting platforms share accounts across companies, ordinary domains never do", () => {
  assert.equal(loginPlatform("https://starsea.zhiye.com"), "zhiye.com");
  assert.equal(loginPlatform("https://app.mokahr.com/acme"), "mokahr.com");
  assert.equal(loginPlatform("https://someone.github.io"), null);
  assert.equal(sameAccountSpace("https://starsea.zhiye.com", "https://yunfan.zhiye.com"), true);
  assert.equal(sameAccountSpace("https://app.mokahr.com/a", "https://app.mokahr.com/b"), true);
  assert.equal(sameAccountSpace("https://a.github.io", "https://b.github.io"), false);
  // A look-alike host is not the platform.
  assert.equal(sameAccountSpace("https://app.mokahr.com.example.cn", "https://app.mokahr.com/b"), false);
  assert.equal(sameAccountSpace("https://starsea.zhiye.com", "https://starsea.zhiye.com"), false);
  assert.equal(loginIdKind("13812345678"), "phone");
  assert.equal(loginIdKind("+86 13812345678"), "phone");
  assert.equal(loginIdKind("someone@example.invalid"), "email");
  assert.equal(loginIdKind("1381234"), "account");
  assert.equal(loginIdKind("ab"), null);
});

test("v3.2 store: one account kept on the platform is the one to fill; two different ones are a choice", () => {
  const { store, cleanup } = tempStore();
  try {
    store.save("https://starsea.zhiye.com", "13800000001", "pw-one");
    const only = store.onlyNearby("https://yunfan.zhiye.com");
    assert.equal(only.username, "13800000001");
    assert.equal(only.password, "pw-one");
    assert.equal(only.site, "starsea.zhiye.com");
    assert.equal(store.keptNearby("https://yunfan.zhiye.com", "13800000001", "pw-one"), true);
    assert.equal(store.keptNearby("https://yunfan.zhiye.com", "13800000001", "other"), false);
    // The same name and password kept twice is still one account.
    store.save("https://chengming.zhiye.com", "13800000001", "pw-one");
    assert.equal(store.onlyNearby("https://yunfan.zhiye.com").username, "13800000001");
    store.save("https://qingshan.zhiye.com", "13800000001", "pw-two");
    assert.equal(store.onlyNearby("https://yunfan.zhiye.com"), null);
    assert.equal(store.nearby("https://yunfan.zhiye.com").length, 3);
    assert.equal(store.onlyNearby("https://example.com"), null);
    assert.deepEqual(store.nearby("https://example.com"), []);
  } finally {
    cleanup();
  }
});

test("v3.2 store: login names are kept per site, found on the platform, and can be switched off", () => {
  const { dir, store, cleanup } = tempStore();
  try {
    assert.equal(store.rememberId("https://haiguang.zhiye.com", "+86 13900000002"), "phone");
    assert.equal(store.rememberId("https://haiguang.zhiye.com", "someone@example.invalid"), "email");
    assert.equal(store.idFor("https://haiguang.zhiye.com", "phone").value, "13900000002");
    assert.equal(store.idFor("https://haiguang.zhiye.com", "email").value, "someone@example.invalid");
    const near = store.idFor("https://chengming.zhiye.com", "phone");
    assert.equal(near.value, "13900000002");
    assert.equal(near.from, "platform");
    assert.equal(store.idFor("https://example.com", "phone"), null);
    // A site the applicant said 不再询问 keeps nothing.
    store.addNever("https://quiet.example.com");
    assert.equal(store.rememberId("https://quiet.example.com", "13900000003"), null);
    store.setIdsEnabled(false);
    assert.equal(store.idFor("https://haiguang.zhiye.com", "phone"), null);
    assert.equal(store.rememberId("https://haiguang.zhiye.com", "13900000004"), null);
    store.setIdsEnabled(true);
    // Passwords and login names live side by side in one file, readable by this user only.
    store.save("https://starsea.zhiye.com", "13800000001", "pw-one");
    const raw = JSON.parse(fs.readFileSync(path.join(dir, "saved-logins.json"), "utf8"));
    assert.equal(raw.logins.length, 1);
    assert.equal(raw.ids.length, 2);
    assert.ok(!JSON.stringify(raw).includes("pw-one"), "password is sealed");
    if (process.platform !== "win32") assert.equal(fs.statSync(path.join(dir, "saved-logins.json")).mode & 0o777, 0o600);
    const id = store.idList()[0].id;
    assert.equal(store.removeId(id), true);
    assert.equal(store.idList().length, 1);
  } finally {
    cleanup();
  }
});

function browserHarness(dataDir, pageUrl) {
  const handles = new Map();
  const onHandlers = new Map();
  const sentToHost = [];
  const executed = [];
  const frame = {
    url: pageUrl,
    executeJavaScript: async (code) => {
      executed.push(code);
      if (code.includes("fillLoginFields")) return { filled: true };
      if (code.includes("fillLoginIdentifier")) return { filled: true };
      return null;
    },
    framesInSubtree: [],
  };
  frame.framesInSubtree = [frame];
  const fakeWc = {
    getURL: () => pageUrl,
    getTitle: () => "登录",
    isLoading: () => false,
    isDestroyed: () => false,
    sendInputEvent: () => {},
    executeJavaScript: frame.executeJavaScript,
    navigationHistory: { canGoBack: () => false, canGoForward: () => false, getAllEntries: () => [{ url: pageUrl, title: "登录" }], getActiveIndex: () => 0 },
    getZoomFactor: () => 1,
    setZoomFactor: () => {},
    setWindowOpenHandler: () => {},
    loadURL: () => {},
    stop: () => {},
    close: () => {},
    on: () => {},
    once: () => {},
    mainFrame: frame,
  };
  const hostFrame = { url: "http://localhost:3000/browser" };
  const fakeWin = {
    isDestroyed: () => false,
    webContents: { id: 1, send: (ch, data) => sentToHost.push({ ch, data }), isDestroyed: () => false, getURL: () => "http://localhost:3000/browser", mainFrame: hostFrame },
    contentView: { addChildView: () => {}, removeChildView: () => {} },
  };
  const trustedEvent = { sender: fakeWin.webContents, senderFrame: hostFrame };
  const mod = loadElectronModule("electron/browser-view.js", {
    electron: {
      app: { getPath: () => dataDir },
      session: { fromPartition: () => ({ on: () => {}, clearStorageData: async () => {}, setUserAgent: () => {} }) },
      ipcMain: { handle: (ch, fn) => handles.set(ch, fn), on: (ch, fn) => onHandlers.set(ch, fn), removeHandler: () => {} },
      clipboard: { readText: () => "" },
      WebContentsView: function () {
        return { webContents: fakeWc, setBounds: () => {}, setBackgroundColor: () => {} };
      },
      Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
    },
  });
  mod.setupBrowserViewIpc(fakeWin, 3000);
  return { handles, onHandlers, sentToHost, executed, frame, fakeWc, trustedEvent };
}

test("v3.2 browser: a 北森 account kept at one company fills the login of another, and is kept there after login", async () => {
  const { dir, store, cleanup } = tempStore();
  try {
    store.save("https://starsea.zhiye.com", "13800000001", "pw-one");
    const h = browserHarness(dir, "https://yunfan.zhiye.com/login");
    await h.handles.get("browser:new-tab")(h.trustedEvent, "https://yunfan.zhiye.com/login");
    const guest = { sender: h.fakeWc, senderFrame: h.frame };
    await h.onHandlers.get("browser-guest:login-form")(guest);
    const fill = h.executed.find((code) => code.includes("fillLoginFields"));
    assert.ok(fill, "the login form was filled");
    assert.match(fill, /13800000001/);
    const state = h.sentToHost.filter((m) => m.ch === "browser:login-state").pop().data.state;
    assert.equal(state.filled, "13800000001");
    assert.equal(state.filledFrom, "starsea.zhiye.com");
    assert.equal(state.accounts.length, 0);
    assert.equal(state.nearby.length, 1);
    // Logging in with it: kept for this company too, without asking again.
    h.onHandlers.get("browser-guest:login")(guest, { username: "13800000001", password: "pw-one", kind: "login" });
    assert.equal(h.sentToHost.some((m) => m.ch === "browser:login-offer"), false);
    assert.equal(store.forRealm("https://yunfan.zhiye.com").length, 1);
    // Another password is a new account: asked as usual.
    h.onHandlers.get("browser-guest:login")(guest, { username: "13800000009", password: "pw-new", kind: "login" });
    assert.equal(h.sentToHost.some((m) => m.ch === "browser:login-offer"), true);
  } finally {
    cleanup();
  }
});

test("v3.2 browser: a phone typed before 获取验证码 is filled into the empty login box next time", async () => {
  const { dir, store, cleanup } = tempStore();
  try {
    const h = browserHarness(dir, "https://campus.example-robotics.com/login");
    await h.handles.get("browser:new-tab")(h.trustedEvent, "https://campus.example-robotics.com/login");
    const guest = { sender: h.fakeWc, senderFrame: h.frame };
    // Half a number in a 手机号 box is not kept; a whole one is.
    h.onHandlers.get("browser-guest:login-id")(guest, { value: "1391234", kind: "phone" });
    assert.equal(store.idList().length, 0);
    h.onHandlers.get("browser-guest:login-id")(guest, { value: "13912345678", kind: "phone" });
    assert.equal(store.idList()[0].value, "13912345678");
    await h.onHandlers.get("browser-guest:login-id-form")(guest, { kinds: ["phone"], hasPassword: false });
    const fill = h.executed.find((code) => code.includes("fillLoginIdentifier"));
    assert.ok(fill);
    assert.match(fill, /"13912345678", "phone"/);
    // Switched off in 密码管理: nothing is filled.
    await h.handles.get("browser:login-ids-enabled")(h.trustedEvent, false);
    h.executed.length = 0;
    await h.onHandlers.get("browser-guest:login-id-form")(guest, { kinds: ["phone"], hasPassword: false });
    assert.equal(h.executed.some((code) => code.includes("fillLoginIdentifier")), false);
    const listed = await h.handles.get("browser:login-ids")(h.trustedEvent);
    assert.equal(listed.enabled, false);
    assert.equal(listed.ids.length, 1);
  } finally {
    cleanup();
  }
});

test("v3.2 browser: a plain http page never gets a login name filled by itself", async () => {
  const { dir, store, cleanup } = tempStore();
  try {
    store.rememberId("http://insecure.example.com", "13912345678");
    const h = browserHarness(dir, "http://insecure.example.com/login");
    await h.handles.get("browser:new-tab")(h.trustedEvent, "http://insecure.example.com/login");
    await h.onHandlers.get("browser-guest:login-id-form")({ sender: h.fakeWc, senderFrame: h.frame }, { kinds: ["phone"], hasPassword: false });
    assert.equal(h.executed.some((code) => code.includes("fillLoginIdentifier")), false);
  } finally {
    cleanup();
  }
});

test("v3.2 page: login boxes are told apart from application forms and other people's phones", async () => {
  let chromium;
  try {
    ({ chromium } = require("playwright"));
  } catch {
    return;
  }
  const execPath = typeof chromium?.executablePath === "function" ? chromium.executablePath() : "";
  if (!execPath || !fs.existsSync(execPath)) return;
  const preload = fs.readFileSync(path.join(__dirname, "..", "electron/browser-guest-preload.js"), "utf8");
  const viewSource = fs.readFileSync(path.join(__dirname, "..", "electron/browser-view.js"), "utf8");
  const fillLoginIdentifier = viewSource.slice(viewSource.indexOf("function fillLoginIdentifier("), viewSource.indexOf("// A phone / email from 网申资料"));
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage();
    await page.setContent(`
      <div class="login-card">
        <div class="form-item"><label>手机号</label><input id="phone" placeholder="请输入手机号"></div>
        <div class="form-item"><input id="code" placeholder="请输入短信验证码"><span class="send-code">获取验证码</span></div>
        <button id="go">登录</button>
      </div>
      <form id="apply">
        ${["姓名", "手机", "邮箱", "身份证号", "毕业院校", "专业", "紧急联系人电话"].map((label, i) => `<div class="form-item"><label>${label}</label><input id="f${i}"></div>`).join("")}
        <button type="button">下一步</button>
      </form>
      <div class="contact"><div class="form-item"><label>紧急联系人手机号</label><input id="emergency"></div><button>登录</button></div>`);
    await page.evaluate(`(() => {
      window.__sent = [];
      const require = () => ({ ipcRenderer: { send: (ch, payload) => window.__sent.push([ch, payload]) } });
      ${preload}
    })()`);
    await page.waitForTimeout(700);
    const marks = await page.evaluate(() => Array.from(document.querySelectorAll("[data-cp-login-id]")).map((el) => `${el.id}:${el.getAttribute("data-cp-login-id")}`));
    assert.deepEqual(marks, ["phone:phone"]);
    const asked = await page.evaluate(() => window.__sent.filter(([ch]) => ch === "browser-guest:login-id-form").map(([, p]) => p));
    assert.deepEqual(asked, [{ kinds: ["phone"], hasPassword: false }]);
    await page.fill("#phone", "13912345678");
    await page.click(".send-code");
    const told = await page.evaluate(() => window.__sent.filter(([ch]) => ch === "browser-guest:login-id").map(([, p]) => p));
    assert.deepEqual(told, [{ value: "13912345678", kind: "phone" }]);
    // The main process's fill goes into the marked box only, and only while it is empty.
    await page.fill("#phone", "");
    const result = await page.evaluate(`(${fillLoginIdentifier})("13900000005", "phone")`);
    assert.deepEqual(result, { filled: true });
    assert.equal(await page.inputValue("#phone"), "13900000005");
    assert.equal(await page.inputValue("#f1"), "");
    assert.equal(await page.inputValue("#emergency"), "");
    assert.deepEqual(await page.evaluate(`(${fillLoginIdentifier})("13900000006", "phone")`), { filled: false });
  } finally {
    await browser.close();
  }
});
