const { contextBridge, ipcRenderer, webUtils } = require("electron");

contextBridge.exposeInMainWorld("desktopUpdates", {
  getState: () => ipcRenderer.invoke("updates:get-state"),
  check: () => ipcRenderer.invoke("updates:check"),
  download: () => ipcRenderer.invoke("updates:download"),
  install: () => ipcRenderer.invoke("updates:install"),
  openReleases: () => ipcRenderer.invoke("updates:open-releases"),
  onState: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("updates:state", listener);
    return () => ipcRenderer.removeListener("updates:state", listener);
  },
});

// Lets the mock interview's mic button check real OS-level microphone
// authorization before recording, instead of only finding out after the
// fact that a "successful" recording was actually silent (see main.js's
// askForMediaAccess call for why getUserMedia succeeding isn't enough).
contextBridge.exposeInMainWorld("desktopMic", {
  status: () => ipcRenderer.invoke("mic:status"),
  openSettings: () => ipcRenderer.invoke("mic:open-settings"),
});

contextBridge.exposeInMainWorld("desktopTheme", {
  sync: (payload) => ipcRenderer.invoke("app:set-theme", payload),
});

// This app's first contextBridge. Kept deliberately narrow — only what the
// embedded 网申浏览器 panel needs — since anything exposed here is reachable
// from every page this window ever loads (all of them are our own Next app,
// but no reason to widen the surface beyond what's used).
contextBridge.exposeInMainWorld("desktopBridge", {
  navigate: (url) => ipcRenderer.invoke("browser:navigate", url),
  openUrl: (url, options) => ipcRenderer.invoke("browser:open-url", url, options),
  // 我的清单: Markdown 投递清单 read from disk (only files the applicant picked or dropped).
  listsRecent: () => ipcRenderer.invoke("lists:recent"),
  listsPick: () => ipcRenderer.invoke("lists:pick"),
  listsAdd: (paths) => ipcRenderer.invoke("lists:add", paths),
  listsRead: (filePath) => ipcRenderer.invoke("lists:read", filePath),
  listsRemove: (filePath) => ipcRenderer.invoke("lists:remove", filePath),
  listsReveal: (filePath) => ipcRenderer.invoke("lists:reveal", filePath),
  pathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file) || "";
    } catch {
      return "";
    }
  },
  back: () => ipcRenderer.invoke("browser:back"),
  forward: () => ipcRenderer.invoke("browser:forward"),
  reload: () => ipcRenderer.invoke("browser:reload"),
  stop: () => ipcRenderer.invoke("browser:stop"),
  setBounds: (rect) => ipcRenderer.invoke("browser:set-bounds", rect),
  focusField: (id) => ipcRenderer.invoke("browser:focus-field", id),
  locateUnfilled: (ids, focusId) => ipcRenderer.invoke("browser:locate-unfilled", ids, focusId),
  insertProfileValue: (value) => ipcRenderer.invoke("browser:insert-profile-value", value),
  pickRegion: () => ipcRenderer.invoke("browser:pick-region"),
  applicationSnapshot: (options) => ipcRenderer.invoke("browser:application-snapshot", options),
  applicationRecorded: (undone, tabId) => ipcRenderer.invoke("browser:application-recorded", !!undone, tabId),
  autofill: (resumeVersionId, options) => ipcRenderer.invoke("browser:autofill", resumeVersionId, options),
  undoAutofill: () => ipcRenderer.invoke("browser:undo-autofill"),
  undoField: (fieldId, tabId) => ipcRenderer.invoke("browser:undo-field", fieldId, tabId),
  cancelAutofill: (tabId) => ipcRenderer.invoke("browser:cancel-autofill", tabId),
  saveCorrections: (resumeVersionId, onlyUserEdited, positionId, variantId, discover, options) => ipcRenderer.invoke("browser:save-corrections", resumeVersionId, onlyUserEdited, positionId, variantId, discover, options),
  rememberField: (payload) => ipcRenderer.invoke("browser:remember-field", payload),
  captureSample: (note) => ipcRenderer.invoke("browser:capture-sample", note),
  fillStats: () => ipcRenderer.invoke("browser:fill-stats"),
  fillField: (label, value, overwrite, section) => ipcRenderer.invoke("browser:fill-field", label, value, overwrite, section),
  fillFields: (items, options) => ipcRenderer.invoke("browser:fill-fields", items, options),
  openSamples: () => ipcRenderer.invoke("browser:open-samples"),
  clearMarks: () => ipcRenderer.invoke("browser:clear-marks"),
  capturePage: () => ipcRenderer.invoke("browser:capture-page"),
  screenshot: () => ipcRenderer.invoke("browser:screenshot"),
  previewFrame: () => ipcRenderer.invoke("browser:preview-frame"),
  exportFormStructure: () => ipcRenderer.invoke("browser:export-form-structure"),
  chooseDirectory: () => ipcRenderer.invoke("browser:choose-directory"),
  exportDocument: (payload) => ipcRenderer.invoke("browser:export-document", payload),
  openExtensionFolder: () => ipcRenderer.invoke("browser:open-extension-folder"),
  zoomIn: () => ipcRenderer.invoke("browser:zoom-in"),
  zoomOut: () => ipcRenderer.invoke("browser:zoom-out"),
  zoomReset: () => ipcRenderer.invoke("browser:zoom-reset"),
  newTab: (url) => ipcRenderer.invoke("browser:new-tab", url),
  switchTab: (id) => ipcRenderer.invoke("browser:switch-tab", id),
  closeTab: (id) => ipcRenderer.invoke("browser:close-tab", id),
  getTabs: () => ipcRenderer.invoke("browser:get-tabs"),
  tabPin: (tabId, pinned) => ipcRenderer.invoke("browser:tab-pin", tabId, pinned),
  tabReopenClosed: () => ipcRenderer.invoke("browser:tab-reopen-closed"),
  tabDuplicate: (tabId) => ipcRenderer.invoke("browser:tab-duplicate", tabId),
  tabCloseOthers: (tabId) => ipcRenderer.invoke("browser:tab-close-others", tabId),
  tabCloseRight: (tabId) => ipcRenderer.invoke("browser:tab-close-right", tabId),
  tabMute: (tabId, muted) => ipcRenderer.invoke("browser:tab-mute", tabId, muted),
  toggleDevtools: (tabId) => ipcRenderer.invoke("browser:toggle-devtools", tabId),
  showTabMenu: (tabId) => ipcRenderer.invoke("browser:show-tab-menu", tabId),
  getLastSession: () => ipcRenderer.invoke("browser:get-last-session"),
  restoreSession: () => ipcRenderer.invoke("browser:restore-session"),
  dismissLastSession: () => ipcRenderer.invoke("browser:dismiss-last-session"),
  bindPosition: (positionId, tabId) => ipcRenderer.invoke("browser:bind-position", positionId, tabId),
  setTabProfile: (profile, tabId) => ipcRenderer.invoke("browser:set-tab-profile", profile, tabId),
  openBatch: (jobs, options) => ipcRenderer.invoke("browser:open-batch", jobs, options),
  fillAllPending: (resumeVersionId, options) => ipcRenderer.invoke("browser:fill-all-pending", resumeVersionId, options),
  stopBatch: () => ipcRenderer.invoke("browser:stop-batch"),
  batchReorder: (tabId, direction) => ipcRenderer.invoke("browser:batch-reorder", tabId, direction),
  batchSkip: (tabId) => ipcRenderer.invoke("browser:batch-skip", tabId),
  batchRetry: (tabId, resumeVersionId, options) => ipcRenderer.invoke("browser:batch-retry", tabId, resumeVersionId, options),
  batchNextReady: () => ipcRenderer.invoke("browser:batch-next-ready"),
  getSavedBatchQueue: () => ipcRenderer.invoke("browser:get-saved-batch"),
  resumeBatchQueue: () => ipcRenderer.invoke("browser:resume-saved-batch"),
  clearSavedBatchQueue: () => ipcRenderer.invoke("browser:clear-saved-batch"),
  clearRecordedTabs: () => ipcRenderer.invoke("browser:clear-recorded-tabs"),
  openExternal: () => ipcRenderer.invoke("browser:open-external"),
  copyUrl: () => ipcRenderer.invoke("browser:copy-url"),
  copyText: (text) => ipcRenderer.invoke("browser:copy-text", text),
  history: () => ipcRenderer.invoke("browser:history"),
  clearHistory: () => ipcRenderer.invoke("browser:clear-history"),
  showDownload: (file) => ipcRenderer.invoke("browser:show-download", file),
  clearSiteData: () => ipcRenderer.invoke("browser:clear-site-data"),
  dismissForm: (payload) => ipcRenderer.invoke("browser:form-dismiss", payload),
  onFormDetected: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:form-detected", listener);
    return () => ipcRenderer.removeListener("browser:form-detected", listener);
  },
  onApplicationSubmitted: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:application-submitted", listener);
    return () => ipcRenderer.removeListener("browser:application-submitted", listener);
  },
  find: (options) => ipcRenderer.invoke("browser:find", options),
  findStop: () => ipcRenderer.invoke("browser:find-stop"),
  onTabs: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("browser:tabs", listener);
    return () => ipcRenderer.removeListener("browser:tabs", listener);
  },
  onAutofillStatus: (callback) => {
    const listener = (_event, status) => callback(status);
    ipcRenderer.on("browser:autofill-status", listener);
    return () => ipcRenderer.removeListener("browser:autofill-status", listener);
  },
  onShortcut: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:shortcut", listener);
    return () => ipcRenderer.removeListener("browser:shortcut", listener);
  },
  onDownload: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:download", listener);
    return () => ipcRenderer.removeListener("browser:download", listener);
  },
  // A page that failed to load, crashed or hangs (kind null: fine again).
  onPageProblem: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:page-problem", listener);
    return () => ipcRenderer.removeListener("browser:page-problem", listener);
  },
  onFindResult: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:find-result", listener);
    return () => ipcRenderer.removeListener("browser:find-result", listener);
  },
  // Saved passwords. Passwords only come back through loginReveal, on an
  // explicit click in 密码管理.
  loginState: (tabId) => ipcRenderer.invoke("browser:login-state", tabId),
  loginSave: (tabId) => ipcRenderer.invoke("browser:login-save", tabId),
  loginDismiss: (tabId) => ipcRenderer.invoke("browser:login-dismiss", tabId),
  loginNever: (tabId) => ipcRenderer.invoke("browser:login-never", tabId),
  loginFill: (tabId, loginId) => ipcRenderer.invoke("browser:login-fill", tabId, loginId),
  logins: () => ipcRenderer.invoke("browser:logins"),
  loginReveal: (id) => ipcRenderer.invoke("browser:login-reveal", id),
  loginCopy: (id) => ipcRenderer.invoke("browser:login-copy", id),
  loginDelete: (id) => ipcRenderer.invoke("browser:login-delete", id),
  loginNeverRemove: (realm) => ipcRenderer.invoke("browser:login-never-remove", realm),
  // 手机号 / 邮箱 typed to log in: kept to fill the login box next time.
  loginIds: () => ipcRenderer.invoke("browser:login-ids"),
  loginIdDelete: (id) => ipcRenderer.invoke("browser:login-id-delete", id),
  loginIdsEnabled: (enabled) => ipcRenderer.invoke("browser:login-ids-enabled", enabled),
  onLoginOffer: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:login-offer", listener);
    return () => ipcRenderer.removeListener("browser:login-offer", listener);
  },
  onLoginState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:login-state", listener);
    return () => ipcRenderer.removeListener("browser:login-state", listener);
  },
  otpState: (tabId) => ipcRenderer.invoke("browser:otp-state", tabId),
  fillOtp: (code, tabId) => ipcRenderer.invoke("browser:fill-otp", code, tabId),
  onOtpState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:otp-state", listener);
    return () => ipcRenderer.removeListener("browser:otp-state", listener);
  },
  autopilotInspect: (tabId) => ipcRenderer.invoke("browser:autopilot-inspect", tabId),
  autopilotValidate: (tabId) => ipcRenderer.invoke("browser:autopilot-validate", tabId),
  autopilotRepair: (options) => ipcRenderer.invoke("browser:autopilot-repair", options),
  autopilotLocate: (options) => ipcRenderer.invoke("browser:autopilot-locate", options),
  autopilotState: (tabId) => ipcRenderer.invoke("browser:autopilot-state", tabId),
  autopilotStart: (options) => ipcRenderer.invoke("browser:autopilot-start", options),
  autopilotConfirm: (tabId) => ipcRenderer.invoke("browser:autopilot-confirm", tabId),
  autopilotResume: (tabId) => ipcRenderer.invoke("browser:autopilot-resume", tabId),
  autopilotStop: (tabId) => ipcRenderer.invoke("browser:autopilot-stop", tabId),
  onAutopilotState: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:autopilot-state", listener);
    return () => ipcRenderer.removeListener("browser:autopilot-state", listener);
  },
  onInspectorAction: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on("browser:inspector-action", listener);
    return () => ipcRenderer.removeListener("browser:inspector-action", listener);
  },
});

contextBridge.exposeInMainWorld("desktopProductivity", {
  open: (kind, id, newWindow) => ipcRenderer.invoke("productivity:open", kind, id, newWindow),
  openPosition: (id) => ipcRenderer.invoke("productivity:position", id),
  openApplication: (id) => ipcRenderer.invoke("productivity:application", id),
  openExternal: (url) => ipcRenderer.invoke("productivity:external", url),
  pin: (value) => ipcRenderer.invoke("productivity:pin", value),
  setLayer: (layer) => ipcRenderer.invoke("productivity:layer", layer),
  state: () => ipcRenderer.invoke("productivity:state"),
  selectNote: (id) => ipcRenderer.invoke("productivity:note", id),
  setColor: (color) => ipcRenderer.invoke("productivity:color", color),
  openMain: () => ipcRenderer.invoke("productivity:main"),
  setNotesAtLogin: (value) => ipcRenderer.invoke("productivity:notes-at-login", value),
});

contextBridge.exposeInMainWorld("desktopLanSync", {
  status: () => ipcRenderer.invoke("lan-sync:status"),
  startShare: () => ipcRenderer.invoke("lan-sync:start"),
  stopShare: () => ipcRenderer.invoke("lan-sync:stop"),
  pull: (args) => ipcRenderer.invoke("lan-sync:pull", args),
  confirmImport: (stagingId) => ipcRenderer.invoke("lan-sync:confirm-import", stagingId),
  discardStaged: (stagingId) => ipcRenderer.invoke("lan-sync:discard", stagingId),
});

contextBridge.exposeInMainWorld("desktopProfiles", {
  list: () => ipcRenderer.invoke("profiles:list"),
  create: (payload) => ipcRenderer.invoke("profiles:create", payload),
  switch: (profileId) => ipcRenderer.invoke("profiles:switch", profileId),
  rename: (profileId, name) => ipcRenderer.invoke("profiles:rename", profileId, name),
  delete: (profileId) => ipcRenderer.invoke("profiles:delete", profileId),
  syncAiKeys: (profileId) => ipcRenderer.invoke("profiles:sync-ai-keys", profileId),
  syncAutofillRules: (payload) => ipcRenderer.invoke("profiles:sync-autofill-rules", payload),
  onSwitching: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("profiles:switching", listener);
    return () => ipcRenderer.removeListener("profiles:switching", listener);
  },
  onChanged: (callback) => {
    const listener = (_event, state) => callback(state);
    ipcRenderer.on("profiles:changed", listener);
    return () => ipcRenderer.removeListener("profiles:changed", listener);
  },
  onOpenCreateDialog: (callback) => {
    const listener = () => callback();
    ipcRenderer.on("profiles:open-create-dialog", listener);
    return () => ipcRenderer.removeListener("profiles:open-create-dialog", listener);
  },
});
