// v2.8.0 Track 3: Auto-Apply Copilot validation self-healing closed loop,
// safety guardrails, multi-step stability, IPC completeness, and bounds anti-occlusion.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const root = path.join(__dirname, "..");
const read = (rel) => fs.readFileSync(path.join(root, rel), "utf8");

const autofillCore = require("../electron/autofill-core.js");
const autopilotCjs = require("../electron/autopilot-core.cjs");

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

const autopilotTs = loadTsModule("src/lib/autopilot-engine.ts");
const boundsMod = loadTsModule("src/lib/browser-bounds.ts");

// ============================================================================
// 1. State Machine Parity & Validation Self-Healing Transitions
// ============================================================================

test("v2.8.0: state machine blocks Next on validation errors, distinguishes repairable vs manual, and recovers after heal", () => {
  const repairableReport = autopilotCjs.summarizeValidationIssues([
    { id: "f-phone", label: "手机号", message: "手机号格式不正确", kind: "validation_error", repairable: true, repairReason: "手机号格式", suggestedValue: "13800138000" },
    { id: "f-date", label: "毕业时间", message: "日期格式需为 yyyy/mm/dd", kind: "validation_error", repairable: true, repairReason: "日期格式", suggestedValue: "2026/06/01" },
    { id: "f-essay", label: "为什么加入我们", message: "必填项尚未填写", kind: "empty_required", repairable: false },
  ]);
  assert.equal(repairableReport.total, 3);
  assert.equal(repairableReport.repairableCount, 2);
  assert.equal(repairableReport.manualCount, 1);

  const formWithErrors = {
    state: "FORM_STEP",
    otpKind: null,
    captchaReason: null,
    stepInfo: { current: 2, total: 4, labels: ["基本信息", "教育", "经历", "核对"] },
    ctas: { next: { selectorHint: "button.next", text: "下一步", disabled: false, kind: "next" } },
    fieldStats: { total: 8, emptyRequired: 1, validationErrors: 2, uncheckedAgreements: 0, uploadMissing: 0 },
    pageFingerprint: "fp-step-2",
    validationReport: repairableReport,
  };

  // 1a. Copilot mode: MUST NOT click Next; pauses with explicit repairable vs manual breakdown.
  const copilotStateCjs = { ...autopilotCjs.createInitialAutopilotTabState(1, { mode: "copilot" }), filledFingerprints: ["fp-step-2"] };
  const copilotStateTs = { ...autopilotTs.createInitialAutopilotTabState(1, { mode: "copilot" }), filledFingerprints: ["fp-step-2"] };
  const dCopilotCjs = autopilotCjs.decideNextAutopilotAction(formWithErrors, copilotStateCjs);
  const dCopilotTs = autopilotTs.decideNextAutopilotAction(formWithErrors, copilotStateTs);
  assert.equal(dCopilotCjs.type, "PAUSE");
  assert.equal(dCopilotCjs.phase, "paused_user_input");
  assert.match(dCopilotCjs.reason, /可自动修复 2 项/);
  assert.match(dCopilotCjs.reason, /需人工处理 1 项/);
  assert.equal(dCopilotTs.type, dCopilotCjs.type);
  assert.equal(dCopilotTs.phase, dCopilotCjs.phase);

  // 1b. Autorun mode (not yet healed): emits REPAIR_VALIDATION (never blindly CLICK_NEXT!).
  const autoStateCjs = { ...autopilotCjs.createInitialAutopilotTabState(1, { mode: "autorun" }), filledFingerprints: ["fp-step-2"] };
  const autoStateTs = { ...autopilotTs.createInitialAutopilotTabState(1, { mode: "autorun" }), filledFingerprints: ["fp-step-2"] };
  const dAutoCjs = autopilotCjs.decideNextAutopilotAction(formWithErrors, autoStateCjs);
  const dAutoTs = autopilotTs.decideNextAutopilotAction(formWithErrors, autoStateTs);
  assert.equal(dAutoCjs.type, "REPAIR_VALIDATION");
  assert.equal(dAutoCjs.phase, "healing");
  assert.equal(dAutoCjs.repairableCount, 2);
  assert.equal(dAutoCjs.manualCount, 1);
  assert.equal(dAutoTs.type, dAutoCjs.type);
  assert.equal(dAutoTs.phase, dAutoCjs.phase);

  // 1c. After healing fixes the 2 repairable errors but 1 manual required field remains:
  //     MUST pause for manual input and NEVER loop or click Next.
  const manualOnlyReport = autopilotCjs.summarizeValidationIssues([
    { id: "f-essay", label: "为什么加入我们", message: "必填项尚未填写", kind: "empty_required", repairable: false },
  ]);
  const afterPartialHeal = {
    ...formWithErrors,
    fieldStats: { total: 8, emptyRequired: 1, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
    validationReport: manualOnlyReport,
  };
  const healedStateCjs = { ...autoStateCjs, healedFingerprints: ["fp-step-2"] };
  const healedStateTs = { ...autoStateTs, healedFingerprints: ["fp-step-2"] };
  const dPartialCjs = autopilotCjs.decideNextAutopilotAction(afterPartialHeal, healedStateCjs);
  const dPartialTs = autopilotTs.decideNextAutopilotAction(afterPartialHeal, healedStateTs);
  assert.equal(dPartialCjs.type, "PAUSE");
  assert.equal(dPartialCjs.phase, "paused_user_input");
  assert.equal(dPartialTs.type, dPartialCjs.type);
  assert.equal(dPartialTs.phase, dPartialCjs.phase);

  // 1d. After all issues are cleared (re-validation returns 0 issues): recovers cleanly!
  const cleanAfterHeal = {
    ...formWithErrors,
    fieldStats: { total: 8, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
    validationReport: autopilotCjs.summarizeValidationIssues([]),
  };
  const dCleanAutoCjs = autopilotCjs.decideNextAutopilotAction(cleanAfterHeal, healedStateCjs);
  const dCleanAutoTs = autopilotTs.decideNextAutopilotAction(cleanAfterHeal, healedStateTs);
  assert.equal(dCleanAutoCjs.type, "CLICK_NEXT");
  assert.equal(dCleanAutoCjs.phase, "advancing");
  assert.equal(dCleanAutoTs.type, dCleanAutoCjs.type);

  const dCleanCopilotTs = autopilotTs.decideNextAutopilotAction(cleanAfterHeal, {
    ...copilotStateTs,
    healedFingerprints: ["fp-step-2"],
  });
  assert.equal(dCleanCopilotTs.type, "AWAIT_CONFIRM");
  assert.equal(dCleanCopilotTs.phase, "awaiting_confirm");

  // 1e. Visual rail highlights stage 4 (validate_heal) during healing and validation pause.
  const railHealing = autopilotTs.computeAutopilotRail("healing", { filledCount: 5 });
  assert.equal(railHealing[3].id, "validate_heal");
  assert.equal(railHealing[3].status, "active");

  const railValPaused = autopilotTs.computeAutopilotRail("paused_user_input", {
    filledCount: 0,
    validationReport: repairableReport,
  });
  assert.equal(railValPaused[3].id, "validate_heal");
  assert.equal(railValPaused[3].status, "paused");
});

// ============================================================================
// 2. Hard Safety Guardrails Regression (No Submit, No CAPTCHA, No Agreements, No Guessing)
// ============================================================================

test("v2.8.0: hard safety guardrails block auto-submit, CAPTCHA bypass, agreement auto-check, and unbacked guessing", () => {
  // 2a. REVIEW_AND_SUBMIT with repairable issues can heal in autorun, then ALWAYS hard-stops at ready_to_submit (NEVER submits!)
  const reviewWithFix = {
    state: "REVIEW_AND_SUBMIT",
    otpKind: null,
    captchaReason: null,
    stepInfo: { current: 4, total: 4, labels: [] },
    ctas: { submit: { selectorHint: "button.submit", text: "提交申请", disabled: false, kind: "submit" } },
    fieldStats: { total: 4, emptyRequired: 0, validationErrors: 1, uncheckedAgreements: 0, uploadMissing: 0 },
    pageFingerprint: "fp-review",
    validationReport: autopilotCjs.summarizeValidationIssues([
      { id: "f-date", label: "入职时间", message: "日期格式 yyyy/mm/dd", kind: "validation_error", repairable: true, repairReason: "日期格式" },
    ]),
  };

  const reviewAuto = { ...autopilotCjs.createInitialAutopilotTabState(1, { mode: "autorun" }), filledFingerprints: ["fp-review"] };
  const step1 = autopilotCjs.decideNextAutopilotAction(reviewWithFix, reviewAuto);
  assert.equal(step1.type, "REPAIR_VALIDATION");
  assert.equal(step1.phase, "healing");

  const reviewAfterHeal = {
    ...reviewWithFix,
    fieldStats: { total: 4, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
    validationReport: autopilotCjs.summarizeValidationIssues([]),
  };
  const step2Cjs = autopilotCjs.decideNextAutopilotAction(reviewAfterHeal, { ...reviewAuto, healedFingerprints: ["fp-review"] });
  const step2Ts = autopilotTs.decideNextAutopilotAction(reviewAfterHeal, {
    ...autopilotTs.createInitialAutopilotTabState(1, { mode: "autorun" }),
    filledFingerprints: ["fp-review"],
    healedFingerprints: ["fp-review"],
  });
  assert.equal(step2Cjs.type, "PAUSE");
  assert.equal(step2Cjs.phase, "ready_to_submit");
  assert.equal(step2Ts.type, "PAUSE");
  assert.equal(step2Ts.phase, "ready_to_submit");

  // 2b. CAPTCHA always wins over validation repair even if repairableCount > 0 and repairRequested === true.
  const captchaSnap = {
    state: "CAPTCHA_GATE",
    otpKind: null,
    captchaReason: "检测到极验滑块验证",
    stepInfo: null,
    ctas: {},
    fieldStats: { total: 2, emptyRequired: 0, validationErrors: 1, uncheckedAgreements: 0, uploadMissing: 0 },
    pageFingerprint: "fp-cap",
    validationReport: reviewWithFix.validationReport,
  };
  const dCapCjs = autopilotCjs.decideNextAutopilotAction(captchaSnap, { ...reviewAuto, repairRequested: true });
  const dCapTs = autopilotTs.decideNextAutopilotAction(captchaSnap, {
    ...autopilotTs.createInitialAutopilotTabState(1, { mode: "autorun" }),
    repairRequested: true,
  });
  assert.equal(dCapCjs.type, "PAUSE");
  assert.equal(dCapCjs.phase, "paused_captcha");
  assert.equal(dCapTs.type, "PAUSE");
  assert.equal(dCapTs.phase, "paused_captcha");

  // 2c. planValidationRepairs: safe deterministic repairs vs strict refusal of unsafe/unbacked fields.
  const profile = {
    name: "林知远",
    phone: "13800138000",
    email: "lin@example.com",
    currentCity: "上海",
  };
  const fields = [
    { id: "f-date", tag: "input", type: "text", label: "毕业日期", placeholder: "yyyy/mm/dd", currentValue: "2026-06-01", hasValue: true, required: true },
    { id: "f-phone", tag: "input", type: "text", label: "手机号", placeholder: "请输入11位手机号", currentValue: "+86-138 0013 8000", hasValue: true, required: true },
    { id: "f-zip", tag: "input", type: "text", label: "邮政编码", placeholder: "6位邮编", currentValue: "200 433", hasValue: true, required: false },
    { id: "f-id", tag: "input", type: "text", label: "身份证号", placeholder: "", currentValue: "310104 20010819 002x", hasValue: true, required: true },
    { id: "f-email-empty", tag: "input", type: "email", label: "电子邮箱", placeholder: "", currentValue: "", hasValue: false, required: true },
    { id: "f-captcha", tag: "input", type: "text", label: "图形验证码", placeholder: "请输入验证码", currentValue: "ab 12", hasValue: true, required: true },
    { id: "f-agree", tag: "input", type: "checkbox", label: "我已阅读并同意隐私协议", agreement: true, hasValue: false, required: true },
    { id: "f-essay", tag: "textarea", type: "textarea", label: "请简述你最有成就感的项目", currentValue: "", hasValue: false, required: true },
    { id: "f-family", tag: "input", type: "text", label: "紧急联系人姓名", currentValue: "", hasValue: false, required: true },
    { id: "f-readonly", tag: "input", type: "text", label: "出生日期", currentValue: "2001-01-01", hasValue: true, readonlyPicker: true, required: true },
  ];
  const rawIssues = [
    { id: "f-date", message: "网页提示：日期格式应为 yyyy/mm/dd" },
    { id: "f-phone", message: "网页提示：请输入正确的11位手机号" },
    { id: "f-zip", message: "网页提示：请输入6位数字邮编" },
    { id: "f-id", message: "网页提示：身份证号格式不正确" },
    { id: "f-captcha", message: "网页提示：验证码错误" },
    { id: "f-readonly", message: "网页提示：日期格式错误" },
  ];

  const { report, repairPairs } = autopilotCjs.planValidationRepairs({
    fields,
    rawIssues,
    profile,
    suggestValidationRepair: autofillCore.suggestValidationRepair,
    isNeverGuessField: autofillCore.isNeverGuessField,
    isThirdPartyField: autofillCore.isThirdPartyField,
    matchBasicField: autofillCore.matchBasicField,
    matchFieldOption: autofillCore.matchFieldOption,
  });

  const pairById = new Map(repairPairs.map((p) => [p.id, p]));
  assert.equal(pairById.get("f-date")?.value, "2026/06/01");
  assert.equal(pairById.get("f-phone")?.value, "13800138000");
  assert.equal(pairById.get("f-zip")?.value, "200433");
  assert.equal(pairById.get("f-id")?.value, "31010420010819002X");
  assert.equal(pairById.get("f-email-empty")?.value, "lin@example.com");

  // Privacy check: ID card preview in UI-facing report is masked!
  const idItem = report.items.find((i) => i.id === "f-id");
  assert.equal(idItem?.repairable, true);
  assert.equal(idItem?.suggestedValue, "3101****002X");

  // Hard guardrails: NEVER repair captcha, agreement, unbacked essay, third-party contact, or readonly picker!
  for (const forbiddenId of ["f-captcha", "f-agree", "f-essay", "f-family", "f-readonly"]) {
    assert.equal(pairById.has(forbiddenId), false, `${forbiddenId} must NEVER be in repairPairs`);
    const item = report.items.find((i) => i.id === forbiddenId);
    assert.ok(item, `${forbiddenId} should be surfaced as manual issue`);
    assert.equal(item.repairable, false, `${forbiddenId} must be marked manual (repairable: false)`);
  }
  assert.equal(report.repairableCount, 5);
  assert.equal(report.manualCount, 5);
  assert.equal(report.uncheckedAgreementCount, 1);
});

// ============================================================================
// 3. Electron IPC Closed Loop: validate → repair → re-validate → locate
// ============================================================================

function createAutopilotIpcHarness(userDataDir, pageSimulation) {
  const ipcHandlers = new Map();
  const sentToMain = [];
  let focusCalls = 0;

  class MockWebContents {
    constructor() {
      this._url = "https://campus.example.com/apply/step2";
      this._title = "网申表单 - 第2步";
      this._listeners = new Map();
      this.mainFrame = {
        url: this._url,
        framesInSubtree: [],
        executeJavaScript: async (code) => pageSimulation.exec(code),
      };
      this.navigationHistory = {
        canGoBack: () => false,
        canGoForward: () => false,
        goBack: () => {},
        goForward: () => {},
        getAllEntries: () => [{ url: this._url, title: this._title }],
        getActiveIndex: () => 0,
      };
    }
    on(evt, fn) {
      if (!this._listeners.has(evt)) this._listeners.set(evt, []);
      this._listeners.get(evt).push(fn);
    }
    removeListener(evt, fn) {
      const list = this._listeners.get(evt);
      if (list) this._listeners.set(evt, list.filter((x) => x !== fn));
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
    getTitle() { return this._title; }
    isLoading() { return false; }
    isDestroyed() { return false; }
    close() {}
    reload() {}
    stop() {}
    focus() { focusCalls += 1; }
    setZoomFactor() {}
    getZoomFactor() { return 1; }
    setAudioMuted() {}
    isAudioMuted() { return false; }
    isDevToolsOpened() { return false; }
    openDevTools() {}
    closeDevTools() {}
    setWindowOpenHandler() {}
    executeJavaScript(code) { return pageSimulation.exec(code); }
  }

  class MockWebContentsView {
    constructor() { this.webContents = new MockWebContents(); }
    setBackgroundColor() {}
    setBounds() {}
  }

  const mainWebContents = {
    url: "http://localhost:3100/browser",
    getURL: () => "http://localhost:3100/browser",
    isDestroyed: () => false,
    getZoomFactor: () => 1,
    focus: () => {},
    send: (channel, payload) => sentToMain.push({ channel, payload }),
  };
  mainWebContents.mainFrame = mainWebContents;

  const mainWindow = {
    isDestroyed: () => false,
    webContents: mainWebContents,
    contentView: { addChildView: () => {}, removeChildView: () => {} },
  };

  const electronMock = {
    ipcMain: { handle: (ch, fn) => ipcHandlers.set(ch, fn), on: () => {} },
    WebContentsView: MockWebContentsView,
    BrowserWindow: { getAllWindows: () => [] },
    Menu: { buildFromTemplate: () => ({ popup: () => {} }) },
    session: { fromPartition: () => ({ on: () => {}, clearStorageData: async () => {}, clearCache: async () => {} }) },
    shell: { openExternal: async () => {}, showItemInFolder: () => {}, openPath: async () => {} },
    app: { getPath: () => userDataDir, getVersion: () => "2.8.0", isPackaged: false, on: () => {} },
    clipboard: { writeText: () => {}, readText: () => "" },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
  };

  const event = () => ({ sender: mainWebContents, senderFrame: mainWebContents });
  const invoke = (ch, ...args) => ipcHandlers.get(ch)(event(), ...args);

  return {
    electronMock,
    mainWindow,
    ipcHandlers,
    sentToMain,
    invoke,
    getFocusCalls: () => focusCalls,
  };
}

test("v2.8.0: browser-view IPC runs validate -> repair -> re-validate -> locate cycle and enforces CAPTCHA refusal", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v280-ipc-"));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => null });
  try {
    const state = {
      captchaActive: false,
      pageState: "FORM_STEP",
      phoneValue: "+86-138-0013-8000",
      dateValue: "2026-06-01",
      essayValue: "",
      locatedCalls: [],
      submitClicked: false,
    };

    const sim = {
      exec(code) {
        if (code.includes("function inspectPageState")) {
          if (state.captchaActive) {
            return {
              state: "CAPTCHA_GATE",
              url: "https://campus.example.com/apply/step2",
              otpKind: null,
              captchaReason: "检测到滑块人机验证",
              stepInfo: null,
              ctas: {},
              fieldStats: { total: 3, emptyRequired: 1, validationErrors: 2, uncheckedAgreements: 0, uploadMissing: 0 },
              pageFingerprint: "fp-cap",
            };
          }
          const valErrs = (state.phoneValue !== "13800138000" ? 1 : 0) + (state.dateValue !== "2026/06/01" ? 1 : 0);
          const emptyReq = state.essayValue ? 0 : 1;
          return {
            state: state.pageState,
            url: "https://campus.example.com/apply/step2",
            otpKind: null,
            captchaReason: null,
            stepInfo: { current: 2, total: 3, labels: ["基本", "详情", "提交"] },
            ctas:
              state.pageState === "REVIEW_AND_SUBMIT"
                ? { submit: { selectorHint: "#submit", text: "提交申请", disabled: false, kind: "submit" } }
                : { next: { selectorHint: "#next", text: "下一步", disabled: false, kind: "next" } },
            fieldStats: { total: 3, emptyRequired: emptyReq, validationErrors: valErrs, uncheckedAgreements: 0, uploadMissing: 0 },
            pageFingerprint: `fp-${state.pageState}`,
          };
        }
        if (code.includes("function scanPageFields")) {
          return [
            { id: "c0-phone", mappingKey: "m-phone", tag: "input", type: "text", label: "手机号", placeholder: "11位手机号", currentValue: state.phoneValue, hasValue: !!state.phoneValue, required: true },
            { id: "c0-date", mappingKey: "m-date", tag: "input", type: "text", label: "毕业日期", placeholder: "yyyy/mm/dd", currentValue: state.dateValue, hasValue: !!state.dateValue, required: true },
            { id: "c0-essay", mappingKey: "m-essay", tag: "textarea", type: "textarea", label: "自我介绍与求职动机", placeholder: "", currentValue: state.essayValue, hasValue: !!state.essayValue, required: true },
          ];
        }
        if (code.includes("function validatePageFields")) {
          const issues = [];
          if (state.phoneValue !== "13800138000") {
            issues.push({ id: "c0-phone", message: "网页提示：手机号格式错误" });
          }
          if (state.dateValue !== "2026/06/01") {
            issues.push({ id: "c0-date", message: "网页提示：日期格式应为 yyyy/mm/dd" });
          }
          return issues;
        }
        if (code.includes("async function fillFields")) {
          const match = /\)\((\[[\s\S]*?\]),/.exec(code);
          const pairs = match ? JSON.parse(match[1]) : [];
          const filled = [];
          for (const p of pairs) {
            if (p.id === "c0-phone") { state.phoneValue = p.value; filled.push(p.id); }
            if (p.id === "c0-date") { state.dateValue = p.value; filled.push(p.id); }
            if (p.id === "c0-essay") { state.essayValue = p.value; filled.push(p.id); }
          }
          return { filled, failed: [], skipped: [], reasons: {} };
        }
        if (code.includes("function readBackFilled")) return [];
        if (code.includes("function highlightUnfilledFields")) {
          const argsMatch = /\)\((\[[\s\S]*?\]),\s*("[\s\S]*?")\)$/.exec(code);
          const ids = argsMatch ? JSON.parse(argsMatch[1]) : [];
          const focusId = argsMatch ? JSON.parse(argsMatch[2]) : "";
          state.locatedCalls.push({ ids, focusId });
          return { highlighted: ids.length, focused: ids.includes(focusId) };
        }
        if (code.includes("function waitForDomQuiet")) return { settled: true };
        return null;
      },
    };

    const harness = createAutopilotIpcHarness(tmpDir, sim);
    const bv = loadElectronModule("electron/browser-view.js", { electron: harness.electronMock });
    bv.switchBrowserProfile({ profileId: "p1", dataDir: tmpDir });
    bv.setupBrowserViewIpc(harness.mainWindow, 3100);

    // All three new channels must be registered on ipcMain.
    assert.ok(harness.ipcHandlers.has("browser:autopilot-validate"));
    assert.ok(harness.ipcHandlers.has("browser:autopilot-repair"));
    assert.ok(harness.ipcHandlers.has("browser:autopilot-locate"));

    const tabId = await harness.invoke("browser:new-tab", "https://campus.example.com/apply/step2");

    // 1. Validate detects 3 issues: 2 auto-repairable format errors + 1 manual required essay.
    const report1 = await harness.invoke("browser:autopilot-validate", tabId);
    assert.equal(report1.total, 3);
    assert.equal(report1.repairableCount, 2);
    assert.equal(report1.manualCount, 1);

    // 2. CAPTCHA guardrail: when CAPTCHA_GATE is active, repair MUST refuse and touch 0 fields!
    state.captchaActive = true;
    const refusedCap = await harness.invoke("browser:autopilot-repair", { tabId });
    assert.equal(refusedCap.ok, false);
    assert.equal(refusedCap.repaired, 0);
    assert.equal(state.phoneValue, "+86-138-0013-8000");
    state.captchaActive = false;

    // 3. Locate cycles across issues (first -> second -> third) and focuses webContents on explicit click.
    const loc0 = await harness.invoke("browser:autopilot-locate", { tabId, index: 0 });
    assert.equal(loc0.focused, true);
    assert.equal(loc0.total, 3);
    assert.equal(loc0.index, 0);
    const loc1 = await harness.invoke("browser:autopilot-locate", { tabId, index: 1 });
    assert.equal(loc1.focused, true);
    assert.equal(loc1.index, 1);
    assert.notEqual(loc0.targetId, loc1.targetId);
    assert.ok(harness.getFocusCalls() >= 2, "explicit locate focuses guest webContents for immediate typing");

    // 4. One-click repair fixes phone + date, leaves manual essay untouched, and re-validates!
    const repairRes = await harness.invoke("browser:autopilot-repair", { tabId });
    assert.equal(repairRes.ok, true);
    assert.equal(repairRes.attempted, 2);
    assert.equal(repairRes.repaired, 2);
    assert.equal(repairRes.remaining, 1);
    assert.equal(state.phoneValue, "13800138000");
    assert.equal(state.dateValue, "2026/06/01");
    assert.equal(state.essayValue, "", "never guesses unbacked required essay");

    const apState = await harness.invoke("browser:autopilot-state", tabId);
    assert.equal(apState.healedCount, 2);
    assert.equal(apState.validationReport.total, 1);
    assert.equal(apState.validationReport.manualCount, 1);
    assert.equal(apState.phase, "paused_user_input");

    // 5. After user fills essay and switches to REVIEW_AND_SUBMIT, repair/re-validate lands on ready_to_submit (NEVER submits!).
    state.essayValue = "我对贵司岗位充满热情";
    state.pageState = "REVIEW_AND_SUBMIT";
    state.phoneValue = "+86 138 0013 8000";
    const finalRepair = await harness.invoke("browser:autopilot-repair", { tabId });
    assert.equal(finalRepair.ok, true);
    assert.equal(finalRepair.repaired, 1);
    assert.equal(finalRepair.remaining, 0);
    assert.equal(state.submitClicked, false);
    assert.equal(finalRepair.state.phase, "ready_to_submit");
  } finally {
    globalThis.fetch = origFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test("v2.8.0: autopilot loop tolerates delayed SPA step rendering without premature UNKNOWN pause", async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v280-spa-"));
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => ({ ok: false, status: 404, json: async () => null });
  try {
    let inspectCount = 0;
    const sim = {
      exec(code) {
        if (code.includes("function inspectPageState")) {
          inspectCount += 1;
          // First poll simulates SPA loading skeleton (UNKNOWN); second poll finishes rendering REVIEW_AND_SUBMIT!
          if (inspectCount === 1) {
            return {
              state: "UNKNOWN",
              url: "https://campus.example.com/apply/loading",
              otpKind: null,
              captchaReason: null,
              stepInfo: null,
              ctas: {},
              fieldStats: { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
              pageFingerprint: "fp-loading",
            };
          }
          return {
            state: "REVIEW_AND_SUBMIT",
            url: "https://campus.example.com/apply/review",
            otpKind: null,
            captchaReason: null,
            stepInfo: { current: 3, total: 3, labels: [] },
            ctas: { submit: { selectorHint: "#submit", text: "提交申请", disabled: false, kind: "submit" } },
            fieldStats: { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
            pageFingerprint: "fp-review-ready",
          };
        }
        if (code.includes("function countFillableFields")) return { count: 4, signature: "s" };
        if (code.includes("function scanPageFields")) return [];
        if (code.includes("function validatePageFields")) return [];
        if (code.includes("function waitForDomQuiet")) return { settled: true };
        return null;
      },
    };

    const harness = createAutopilotIpcHarness(tmpDir, sim);
    const bv = loadElectronModule("electron/browser-view.js", { electron: harness.electronMock });
    bv.switchBrowserProfile({ profileId: "p1", dataDir: tmpDir });
    bv.setupBrowserViewIpc(harness.mainWindow, 3100);

    const tabId = await harness.invoke("browser:new-tab", "https://campus.example.com/apply/loading");
    await harness.invoke("browser:autopilot-start", { tabId, mode: "copilot" });

    // Wait briefly for the async loop to settle after the transient UNKNOWN retry.
    const deadline = Date.now() + 3000;
    let ap = null;
    while (Date.now() < deadline) {
      ap = await harness.invoke("browser:autopilot-state", tabId);
      if (ap && !ap.running && ap.phase !== "inspecting") break;
      await new Promise((r) => setTimeout(r, 60));
    }
    assert.ok(inspectCount >= 2, `expected retry past transient UNKNOWN, got inspectCount=${inspectCount}`);
    assert.equal(ap?.phase, "ready_to_submit", `expected recovery to ready_to_submit, got ${ap?.phase}`);
  } finally {
    globalThis.fetch = origFetch;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

// ============================================================================
// 4. Browser Bounds Anti-Occlusion & Chrome Height Sync with AutopilotBar
// ============================================================================

test("v2.8.0: browser-bounds strictly avoids occluding AutopilotBar as validation strip and drawers expand/collapse", () => {
  const { computeBrowserViewBounds, boundsKey, computeMaxChromeDrawerHeight, MIN_USABLE_PAGE_HEIGHT } = boundsMod;
  const viewport = { width: 1280, height: 800 };

  // Progression of top chrome height:
  // base (tabs + toolbar = 97px) → Autopilot open (169px) → validation strip (209px) → issue drawer expanded (315px) → collapsed (169px)
  const heights = [97, 169, 209, 315, 169];
  const results = heights.map((chromeBottom) =>
    computeBrowserViewBounds(
      { left: 256, right: 1264, top: chromeBottom, bottom: viewport.height - 12 },
      { left: 256, right: 1264, top: 12, bottom: chromeBottom },
      viewport
    )
  );

  for (let i = 0; i < heights.length; i++) {
    const b = results[i];
    assert.ok(b, `bounds must stay valid at chromeBottom=${heights[i]}`);
    assert.ok(b.y >= heights[i], `WebContentsView y=${b.y} must never overlap chromeBottom=${heights[i]}`);
    assert.equal(b.height, viewport.height - 12 - heights[i]);
  }
  // Every height transition changes boundsKey so EmbeddedBrowser always updates main process.
  assert.notEqual(boundsKey(results[0]), boundsKey(results[1]));
  assert.notEqual(boundsKey(results[1]), boundsKey(results[2]));
  assert.notEqual(boundsKey(results[2]), boundsKey(results[3]));
  assert.equal(boundsKey(results[1]), boundsKey(results[4]));

  // Even if panelRect measurement lags behind newly opened validation strip, chromeRect clamps y strictly below it!
  const laggedPanel = computeBrowserViewBounds(
    { left: 256, right: 1264, top: 169, bottom: 788 },
    { left: 256, right: 1264, top: 12, bottom: 209 },
    viewport
  );
  assert.equal(laggedPanel.y, 209, "chromeRect.bottom protects the validation strip even if panelRect lags");

  // Drawer cap prevents expanded issue list / logs from crushing the web page on compact laptop screens (e.g. 640px tall).
  const compactCap = computeMaxChromeDrawerHeight(640, 220);
  assert.ok(compactCap >= 64 && compactCap <= 160);
  assert.ok(640 - 220 - compactCap >= MIN_USABLE_PAGE_HEIGHT, "guest page retains >= 240px usable height");

  const tinyCap = computeMaxChromeDrawerHeight(420, 200);
  assert.equal(tinyCap, 64, "drawer never collapses below readable minimum 64px");
});

// ============================================================================
// 5. Preload, Bridge Types & UI Wiring Completeness (Non-Focus-Stealing & Anti-Occlusion)
// ============================================================================

test("v2.8.0: preload, desktop-bridge types, AutopilotBar, EmbeddedBrowser, and ApplicationAssistant wiring are complete", () => {
  const preload = read("electron/preload.js");
  const bridgeTypes = read("src/types/desktop-bridge.d.ts");
  const autopilotBar = read("src/components/browser/autopilot-bar.tsx");
  const embeddedBrowser = read("src/components/browser/embedded-browser.tsx");
  const assistant = read("src/components/browser/application-assistant.tsx");

  // Preload exposes all 3 validation/repair/locate IPC channels
  assert.match(preload, /autopilotValidate:\s*\(tabId\)\s*=>\s*ipcRenderer\.invoke\("browser:autopilot-validate"/);
  assert.match(preload, /autopilotRepair:\s*\(options\)\s*=>\s*ipcRenderer\.invoke\("browser:autopilot-repair"/);
  assert.match(preload, /autopilotLocate:\s*\(options\)\s*=>\s*ipcRenderer\.invoke\("browser:autopilot-locate"/);

  // Type definitions match preload
  assert.match(bridgeTypes, /autopilotValidate\?\(tabId\?: number\): Promise<AutopilotValidationReport>/);
  assert.match(bridgeTypes, /autopilotRepair\?\(options\?: DesktopBridgeAutopilotRepairOptions\): Promise<AutopilotRepairResult \| null>/);
  assert.match(bridgeTypes, /autopilotLocate\?\(options\?: DesktopBridgeAutopilotLocateOptions\): Promise<AutopilotLocateResult>/);

  // AutopilotBar distinguishes repairable vs manual, exposes repair + locate + recheck, syncs layout, and never steals focus
  assert.match(autopilotBar, /可自动修复/);
  assert.match(autopilotBar, /需人工处理/);
  assert.match(autopilotBar, /一键自愈修复/);
  assert.match(autopilotBar, /定位首个报错/);
  assert.match(autopilotBar, /下一处/);
  assert.match(autopilotBar, /onLayoutChange\?\.\(\)/);
  assert.doesNotMatch(autopilotBar, /\.focus\(/, "AutopilotBar must never steal focus automatically");

  // EmbeddedBrowser connects validation/repair/locate and immediate bounds recalculation without breaking v2.7.0 guards
  assert.match(embeddedBrowser, /computeMaxChromeDrawerHeight\(/);
  assert.match(embeddedBrowser, /syncBoundsRef\.current/);
  assert.match(embeddedBrowser, /onLayoutChange=\{requestBoundsSync\}/);
  assert.match(embeddedBrowser, /bridge\.autopilotRepair/);
  assert.match(embeddedBrowser, /bridge\.autopilotLocate/);
  assert.match(embeddedBrowser, /bridge\.autopilotValidate/);

  // ApplicationAssistant surfaces validation/repair linkage cleanly in FillResult and GapCheck
  assert.match(assistant, /一键自愈修复/);
  assert.match(assistant, /一键自愈并复检/);
  assert.match(assistant, /定位首个报错 \/ 未填项/);
});

test("autopilot stops automatically on repeated actions or unchanged fingerprints and cancels in-flight fills", () => {
  const formSnap = {
    state: "FORM_STEP",
    otpKind: null,
    captchaReason: null,
    stepInfo: { current: 1, total: 3, labels: [] },
    ctas: { next: { selectorHint: "button", text: "下一步", disabled: false, kind: "next" } },
    fieldStats: { total: 5, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
    pageFingerprint: "fp-stuck",
    validationReport: null,
  };

  for (const mod of [autopilotCjs, autopilotTs]) {
    const base = mod.createInitialAutopilotTabState(1, { mode: "autorun" });
    const dAction = mod.decideNextAutopilotAction(formSnap, { ...base, sameActionCount: 3 });
    assert.equal(dAction.type, "PAUSE");
    assert.equal(dAction.phase, "paused_user_input");
    assert.match(dAction.reason, /反复循环/);

    const dFp = mod.decideNextAutopilotAction(
      { ...formSnap, state: "UNKNOWN", ctas: {}, fieldStats: { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 } },
      { ...base, sameFingerprintCount: 3 },
    );
    assert.equal(dFp.type, "PAUSE");
    assert.equal(dFp.phase, "paused_user_input");
    assert.match(dFp.reason, /连续多次没有变化/);
  }

  const browserView = fs.readFileSync(path.join(__dirname, "../electron/browser-view.js"), "utf8");
  const stopFnMatch = /function stopAutopilot\([\s\S]*?\n\}/.exec(browserView);
  assert.ok(stopFnMatch, "stopAutopilot must exist");
  assert.match(stopFnMatch[0], /stopFillTask\(tabId, PAUSED, \{ force: true \}\)/, "stopAutopilot must cancel in-flight autofill");
  assert.match(browserView, /const maxLoopIterations = Math\.max/, "runAutopilotLoop must enforce a hard iteration cap");
  assert.match(browserView, /function waitDomQuietOnTab\(tab, quietMs = 500, maxMs = 2800, signal = null\)/);

  const autopilotBar = fs.readFileSync(path.join(__dirname, "../src/components/browser/autopilot-bar.tsx"), "utf8");
  assert.match(autopilotBar, /running \|\| repairing/);
  assert.match(autopilotBar, /停止 \(Esc\)/);
});
