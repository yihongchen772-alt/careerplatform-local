const crypto = require("node:crypto");
const { ipcMain, WebContentsView, BrowserWindow, Menu, session, shell, app, clipboard, dialog } = require("electron");
const fs = require("fs");
const path = require("path");
const { createLoginStore, loginRealm, realmLabel, noteLanding, inheritedJdFits, loginIdKind, sameAccountSpace } = require("./saved-logins");
const { historyMarkAt, historySinceMark, recordedMark } = require("./history-mark");
const { browserPartitionForProfile, DEFAULT_BROWSER_PARTITION } = require("./profiles.cjs");
const {
  createInitialAutopilotTabState,
  summarizeValidationIssues,
  formatValidationSummary,
  planValidationRepairs,
  formStepKey,
  mergeFrameSnapshots,
  decideNextAutopilotAction,
} = require("./autopilot-core.cjs");

// Inject pure semantic scoring/normalization helper before loading autofill-core.js
// so autofill-core.js stays free of CommonJS loader calls for the Chrome extension bundle.
if (!globalThis.JobCompassSemantics) {
  globalThis.JobCompassSemantics = require("./autofill-semantics.cjs");
}

// The page-injected helpers and field matchers live in autofill-core.js so
// the Chrome extension can reuse them unchanged.
const {
  BASIC_FIELD_RULES,
  CHINESE_ORDINALS,
  DEGREE_LEVELS,
  DEGREE_SYNONYMS,
  END_LABEL,
  NEEDS_MANUAL_INPUT,
  NEVER_GUESS_KEYWORDS,
  RANGE_LABEL,
  START_LABEL,
  UNTIL_NOW,
  bareLabel,
  blockAwareMatcher,
  nonDegreeFieldIds,
  capturePageText,
  readFormAnswers,
  clearFillMarks,
  clearSavedUserEdits,
  clickAddBlock,
  countFillableFields,
  dateFormatFor,
  dateParts,
  dateRangeValue,
  degreeAlternatives,
  degreeLevel,
  detectApplicationSuccess,
  educationFieldKind,
  educationRows,
  experienceFieldKind,
  fieldHaystack,
  fieldMemoryKey,
  fillCustomSelects,
  fillDetail,
  fillFields,
  formatDateForField,
  hasUserEditedFields,
  highestEducation,
  isForbiddenMemoryField,
  isNeverGuessField,
  isOpenEndedQuestionField,
  isSensitiveMemoryField,
  isSplitNameField,
  isThirdPartyField,
  enrichProfileWithDerived,
  fillFrames,
  markResumeFileInputs,
  markTypedFileInputs,
  matchBasicField,
  matchDegreeOption,
  matchFieldOption,
  matchFlatField,
  matchRememberedField,
  memoryCandidate,
  missingRepeatBlocks,
  missingRepeatCounts,
  portalContext,
  profileSecrets,
  projectFieldKind,
  readFieldValues,
  repeatFieldGoesToAi,
  repeatFieldValue,
  resolveRepeatField,
  rowDateValue,
  scanPageFields,
  scanUploadSlots,
  formSkeleton,
  sectionGroup,
  sectionOrdinal,
  fieldModule,
  snapshotFormStructure,
  applyAutofillPlan, focusFormField, highlightUnfilledFields, collectApplicationFields, readCurrentApplicationFields, validatePageFields, suggestValidationRepair,
  trackUserEdits,
  insertIntoLastField, lastFieldFocusAt, pickPageRegion, iframeOffsets,
  runAutofillCore,
  resetAutofillInFrame,
  undoSingleField,
  installFieldInspector,
  waitForDomQuiet,
  scanUploadTriggers,
  inspectPageState,
  clickAutopilotAction,
  saveCorrectionsCore,
} = require("./autofill-core.js");

// Page-internal find: Electron's webContents.findInPage never emits
// found-in-page in this build (confirmed on the main window too), so the
// classic window.find() does the highlighting and scrolling instead. The
// total is counted over the visible text; `active` walks with each call.
function findInPageText(text, forward, restart) {
  if (!text) {
    window.getSelection().removeAllRanges();
    window.__cpFindState = null;
    return { active: 0, total: 0 };
  }
  const haystack = (document.body && document.body.innerText) || "";
  const needle = text.toLowerCase();
  let total = 0;
  let idx = haystack.toLowerCase().indexOf(needle);
  while (idx !== -1) {
    total++;
    idx = haystack.toLowerCase().indexOf(needle, idx + needle.length);
  }
  if (total === 0) {
    window.getSelection().removeAllRanges();
    window.__cpFindState = null;
    return { active: 0, total: 0 };
  }
  const state = window.__cpFindState && window.__cpFindState.text === text ? window.__cpFindState : null;
  if (restart || !state) {
    window.getSelection().removeAllRanges();
    window.__cpFindState = { text, active: 0 };
  }
  // window.find(text, caseSensitive, backwards, wrap, wholeWord, searchInFrames, showDialog)
  const found = window.find(text, false, !forward, true, false, true, false);
  if (found) {
    const st = window.__cpFindState;
    st.active = forward ? (st.active % total) + 1 : st.active <= 1 ? total : st.active - 1;
    return { active: st.active, total };
  }
  return { active: 0, total };
}

function normalizeUrl(input) {
  const trimmed = (input || "").trim();
  if (!trimmed) return "about:blank";
  if (/^(https?|file|about):/i.test(trimmed)) return trimmed;
  // Something without a dot is a search, not a host.
  if (!/\./.test(trimmed) || /\s/.test(trimmed)) {
    return `https://www.bing.com/search?q=${encodeURIComponent(trimmed)}`;
  }
  return `https://${trimmed}`;
}

function comparableUrl(input) {
  const norm = normalizeUrl(input);
  if (!norm || norm === "about:blank") return "";
  return norm.replace(/\/$/, "");
}

const ZOOM_STEP = 0.1;
const ZOOM_MIN = 0.5;
const ZOOM_MAX = 2;
const MAX_BATCH_TABS = 50;
const OAUTH_SSO_URL_RE = /(?:oauth|sso|authorize|weixin|okta|auth0|microsoftonline|passport|\/cas\/login)/i;
const AUTH_PROVIDER_HOST_RE = /(?:^|\.)(?:(?:open|graph|ssl|xui|ptlogin2?|login|connect)\.(?:qq|weixin\.qq)\.com|(?:login|oapi|auth)\.dingtalk\.com|(?:accounts|open|passport|login)\.feishu\.cn)$/i;
const CAREER_PORTAL_HOST_RE = /(?:^|\.)(?:jobs\.feishu\.cn|join\.qq\.com|careers\.qq\.com|campus\.qq\.com)$/i;
const AUTH_PATH_RE = /(?:oauth|sso|authorize|login|signin|passport|qrconnect|connect\/|\/cas\/login)/i;

function isOauthSsoPopupUrl(rawUrl) {
  const urlStr = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (!urlStr || !/^https?:\/\//i.test(urlStr)) return false;
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return false;
  }
  const host = parsed.hostname.toLowerCase();
  const pathAndQuery = `${parsed.pathname}${parsed.search}`;
  // Normal job links on *.jobs.feishu.cn or join.qq.com open in tabs, not popups.
  if (CAREER_PORTAL_HOST_RE.test(host)) {
    return AUTH_PATH_RE.test(pathAndQuery);
  }
  if (AUTH_PROVIDER_HOST_RE.test(host)) return true;
  if (OAUTH_SSO_URL_RE.test(urlStr)) return true;
  if (/(?:dingtalk|feishu|qq\.com)/i.test(host) && AUTH_PATH_RE.test(pathAndQuery)) return true;
  return false;
}

function shouldOpenAsPopup(details) {
  if (!details || typeof details !== "object") return false;
  if (details.disposition === "new-window" && details.features) return true;
  if (details.disposition === "background-tab") return false;
  return isOauthSsoPopupUrl(details.url);
}

function dedupeBatchJobs(jobs, existingTabs = [], limit = MAX_BATCH_TABS) {
  const openUrls = new Set();
  const openTabByUrl = new Map();
  for (const t of existingTabs || []) {
    if (!t) continue;
    const candidates = [
      t.deferredUrl,
      t.initialUrl,
      t.url,
      t.view && t.view.webContents && !t.view.webContents.isDestroyed?.() ? t.view.webContents.getURL() : "",
    ];
    for (const raw of candidates) {
      const key = comparableUrl(raw);
      if (key) {
        openUrls.add(key);
        if (!openTabByUrl.has(key)) openTabByUrl.set(key, t);
      }
    }
  }
  const unique = [];
  const seenBatch = new Set();
  let skipped = 0;
  let firstMatchedTab = null;
  for (const job of Array.isArray(jobs) ? jobs : []) {
    if (!job || typeof job.url !== "string" || !/^https?:\/\//i.test(job.url.trim())) continue;
    const key = comparableUrl(job.url.trim());
    if (!key) continue;
    if (openUrls.has(key)) {
      skipped++;
      if (!firstMatchedTab) firstMatchedTab = openTabByUrl.get(key) || null;
      continue;
    }
    if (seenBatch.has(key)) {
      skipped++;
      continue;
    }
    seenBatch.add(key);
    unique.push(job);
    if (unique.length >= limit) break;
  }
  return { jobs: unique, skipped, firstMatchedTab };
}

const CLOSED_TAB_STACK_LIMIT = 15;
const SESSION_TAB_LIMIT = 40;

/** Keep all pinned tabs at the front (left) of the strip while preserving relative order. */
function reorderTabsByPin(tabList) {
  if (!Array.isArray(tabList) || tabList.length <= 1) return tabList;
  const pinned = [];
  const normal = [];
  for (const t of tabList) {
    if (t && t.pinned) pinned.push(t);
    else if (t) normal.push(t);
  }
  tabList.splice(0, tabList.length, ...pinned, ...normal);
  return tabList;
}

function pushClosedTabStack(stack, entry, limit = CLOSED_TAB_STACK_LIMIT) {
  if (!Array.isArray(stack) || !entry || typeof entry.url !== "string" || !/^https?:\/\//i.test(entry.url)) return stack;
  stack.push(entry);
  if (stack.length > limit) stack.splice(0, stack.length - limit);
  return stack;
}

function popClosedTabStack(stack) {
  if (!Array.isArray(stack) || !stack.length) return null;
  return stack.pop() || null;
}

/** Reorder a tab inside its pin group (`pinned` or unpinned) for Batch Queue 2.0. */
function reorderTabInList(tabList, tabId, direction) {
  if (!Array.isArray(tabList)) return false;
  if (Array.isArray(direction)) {
    const orderMap = new Map(direction.map((id, idx) => [id, idx]));
    tabList.sort((a, b) => {
      if (!!a.pinned !== !!b.pinned) return a.pinned ? -1 : 1;
      const ia = orderMap.has(a.id) ? orderMap.get(a.id) : Number.MAX_SAFE_INTEGER;
      const ib = orderMap.has(b.id) ? orderMap.get(b.id) : Number.MAX_SAFE_INTEGER;
      return ia - ib;
    });
    return true;
  }
  const idx = tabList.findIndex((t) => t && t.id === tabId);
  if (idx === -1) return false;
  const target = tabList[idx];
  const isPinned = !!target.pinned;
  const groupIndices = [];
  for (let i = 0; i < tabList.length; i++) {
    if (!!tabList[i].pinned === isPinned) groupIndices.push(i);
  }
  const posInGroup = groupIndices.indexOf(idx);
  if (posInGroup === -1) return false;
  if (direction === "up" && posInGroup > 0) {
    const swapIdx = groupIndices[posInGroup - 1];
    [tabList[idx], tabList[swapIdx]] = [tabList[swapIdx], tabList[idx]];
    return true;
  }
  if (direction === "down" && posInGroup < groupIndices.length - 1) {
    const swapIdx = groupIndices[posInGroup + 1];
    [tabList[idx], tabList[swapIdx]] = [tabList[swapIdx], tabList[idx]];
    return true;
  }
  if (direction === "top" && posInGroup > 0) {
    const firstIdx = groupIndices[0];
    tabList.splice(idx, 1);
    tabList.splice(firstIdx, 0, target);
    return true;
  }
  return false;
}

/** Find the next tab with `fillState.status === "ready"` after `activeTabId` (wrapping around). */
function findNextReadyTab(tabList, activeTabId) {
  if (!Array.isArray(tabList) || !tabList.length) return { tab: null, remainingReady: 0 };
  const readyTabs = tabList.filter((t) => t && t.fillState?.status === "ready");
  if (!readyTabs.length) return { tab: null, remainingReady: 0 };
  const activeIdx = tabList.findIndex((t) => t && t.id === activeTabId);
  let next = null;
  if (activeIdx >= 0) {
    for (let offset = 1; offset <= tabList.length; offset++) {
      const candidate = tabList[(activeIdx + offset) % tabList.length];
      if (candidate && candidate.fillState?.status === "ready" && (readyTabs.length === 1 || candidate.id !== activeTabId)) {
        next = candidate;
        break;
      }
    }
  }
  if (!next) next = readyTabs[0];
  return { tab: next, remainingReady: readyTabs.length };
}

function sanitizeSessionEntries(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  const seen = new Set();
  for (const item of raw) {
    if (!item || typeof item.url !== "string") continue;
    const url = item.url.trim();
    if (!/^https?:\/\//i.test(url)) continue;
    const key = comparableUrl(url);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    out.push({
      url: url.slice(0, 2000),
      title: typeof item.title === "string" ? item.title.slice(0, 200) : "",
      pinned: !!item.pinned,
      positionId: typeof item.positionId === "string" && item.positionId ? item.positionId.slice(0, 100) : undefined,
      resumeVersionId: typeof item.resumeVersionId === "string" && item.resumeVersionId ? item.resumeVersionId.slice(0, 100) : undefined,
      variantId: typeof item.variantId === "string" && item.variantId ? item.variantId.slice(0, 100) : undefined,
      active: !!item.active,
    });
    if (out.length >= SESSION_TAB_LIMIT) break;
  }
  return out;
}

function buildTabMenuTemplate(tab, state, handlers) {
  const isMac = process.platform === "darwin";
  return [
    {
      label: tab?.pinned ? "取消固定标签页" : "固定标签页",
      click: () => handlers.onTogglePin?.(),
    },
    {
      label: "复制标签页",
      click: () => handlers.onDuplicate?.(),
    },
    {
      label: "重新打开关闭的标签",
      accelerator: isMac ? "Cmd+Shift+T" : "Ctrl+Shift+T",
      enabled: !!state?.hasClosed,
      click: () => handlers.onReopenClosed?.(),
    },
    { type: "separator" },
    {
      label: state?.isMuted ? "取消标签页静音" : "将标签页静音",
      click: () => handlers.onToggleMute?.(),
    },
    {
      label: "刷新标签页",
      enabled: !!state?.hasPage,
      click: () => handlers.onReload?.(),
    },
    { type: "separator" },
    {
      label: "关闭其他标签",
      enabled: !!state?.hasOthers,
      click: () => handlers.onCloseOthers?.(),
    },
    {
      label: "关闭右侧标签",
      enabled: !!state?.hasRight,
      click: () => handlers.onCloseRight?.(),
    },
    {
      label: "关闭标签页",
      click: () => handlers.onClose?.(),
    },
    { type: "separator" },
    {
      label: state?.isDevToolsOpen ? "关闭网页调试 (DevTools)" : "打开网页调试 (DevTools)",
      enabled: !!state?.hasPage,
      click: () => handlers.onToggleDevtools?.(),
    },
  ];
}

const PARTITION = DEFAULT_BROWSER_PARTITION;
let activePartition = PARTITION;
let activeBrowserDataDir = null;
const configuredPartitions = new Set();
function currentPartition() {
  return activePartition || PARTITION;
}
function currentBrowserDataDir() {
  return activeBrowserDataDir || app.getPath("userData");
}
const HISTORY_LIMIT = 50;
// Login detection runs in every frame of a tab, isolated from the page (see
// browser-guest-preload.js).
const guestPreload = () => path.join(__dirname, "browser-guest-preload.js");

// ---- saved passwords ----
let loginStore = null;
function logins() {
  if (!loginStore) loginStore = createLoginStore({ dir: currentBrowserDataDir() });
  return loginStore;
}
// A typed account waiting for 保存 / 不保存, per tab (the password stays here,
// never in the App window).
const pendingLogins = new Map();
// What the key icon shows for a tab: the site's kept accounts.
const loginStates = new Map();
// Whether an email/verification OTP box is visible on the tab.
const otpStates = new Map();
// Pop-up windows (微信扫码登录 and the like) belong to the tab that opened them.
const popupTabs = new Map();

function sendOtpState(tab, state) {
  if (state && state.visible) {
    otpStates.set(tab.id, state);
  } else {
    otpStates.delete(tab.id);
  }
  send("browser:otp-state", { tabId: tab.id, state: state && state.visible ? state : null });
}

function tabForSender(sender) {
  return tabs.find((t) => t.view.webContents === sender) || tabs.find((t) => t.id === popupTabs.get(sender.id)) || null;
}

// A secure page (or this machine): a kept password is filled in by itself
// only there; anywhere else it waits for a click on the key icon.
function autoFillAllowed(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:" || ["localhost", "127.0.0.1"].includes(parsed.hostname);
  } catch {
    return false;
  }
}

// Injected into one frame: puts an account into its login form, the way a
// person typing would (React/Vue see the input events). `overwrite`: the
// applicant picked this account, so replace what is there.
function fillLoginFields(username, password, overwrite) {
  const NOT_USERNAME = /验证码|校验码|动态码|短信|图形|captcha|verif|otp|\bcode\b/i;
  const HINT = /user|account|login|email|mail|phone|mobile|tel|账号|帐号|用户名|手机|邮箱|登录名/i;
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const describe = (el) => [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("autocomplete")].filter(Boolean).join(" ");
  const boxes = Array.from(document.querySelectorAll('input[type="password"]')).filter(visible);
  const box = boxes[0];
  if (!box) return { filled: false };
  // 注册 / 改密码 (两个密码框，或标了 new-password): not a login — only fill
  // there when the applicant picked an account themselves.
  if (!overwrite && (boxes.length > 1 || box.getAttribute("autocomplete") === "new-password")) return { filled: false };
  let scope = box.closest("form");
  if (!scope) {
    scope = document.body;
    let node = box.parentElement;
    for (let depth = 0; node && depth < 7; depth++, node = node.parentElement) {
      if (node.querySelectorAll("input").length >= 2) { scope = node; break; }
    }
  }
  const before = Array.from(scope.querySelectorAll("input")).filter((input) =>
    visible(input) && /^(?:text|email|tel|number|)$/i.test(input.getAttribute("type") || "text") && !NOT_USERNAME.test(describe(input)) && (input.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING));
  const user = before.find((input) => HINT.test(describe(input)) || input.getAttribute("autocomplete") === "username") || before[before.length - 1] || null;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  const put = (el, value) => {
    el.focus();
    setter.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.setAttribute("data-cp-saved-login", "1");
    el.style.backgroundColor = "rgb(232, 240, 254)";
  };
  let changed = false;
  if (user && username && (overwrite || !user.value)) { put(user, username); changed = true; }
  if (overwrite || !box.value) { put(box, password); changed = true; }
  box.blur();
  return { filled: changed };
}

// Injected into one frame: the login name last used there (手机号 / 邮箱) into
// the empty box browser-guest-preload.js marked as asking for it.
function fillLoginIdentifier(value, kind) {
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
  const box = Array.from(document.querySelectorAll("input[data-cp-login-id]"))
    .find((el) => el.getAttribute("data-cp-login-id") === kind && visible(el) && !el.value && !el.disabled && !el.readOnly);
  if (!box) return { filled: false };
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
  setter.call(box, value);
  box.dispatchEvent(new Event("input", { bubbles: true }));
  box.dispatchEvent(new Event("change", { bubbles: true }));
  box.setAttribute("data-cp-saved-login", "1");
  box.style.backgroundColor = "rgb(232, 240, 254)";
  return { filled: true };
}

// A phone / email from 网申资料 goes into a login box no login name was kept
// for only on a secure recruiting site — not on any page that draws a 手机号 box.
const RECRUITING_HOST = /(?:^|[.-])(?:career|careers|job|jobs|hr|zhaopin|campus|recruit|recruitment|talent|talents|hire|hiring|xiaozhao|joinus)(?:[.-]|$)|(?:^|\.)(?:zhiye\.com|beisen\.com|mokahr\.com|hotjob\.cn|dayee\.com|italent\.cn|feishu\.cn|nowcoder\.com|liepin\.com|51job\.com|zhipin\.com|lagou\.com|shixiseng\.com|wintalent\.cn|zhaopin\.com)$/i;
function profileFallbackAllowed(url, tab) {
  if (!autoFillAllowed(url)) return false;
  try {
    return !!tab?.positionId || RECRUITING_HOST.test(new URL(url).hostname);
  } catch {
    return false;
  }
}
let contactCache = null;
async function profileContact(kind, pageUrl) {
  if (!contactCache || Date.now() - contactCache.at > 5 * 60_000) {
    try {
      const res = await fetch(`http://localhost:${port}/api/desktop-browser/profile?contextKey=${encodeURIComponent(portalContext(pageUrl))}&url=${encodeURIComponent(pageUrl)}`, { signal: AbortSignal.timeout(5000) });
      const profile = res.ok ? await res.json() : null;
      contactCache = { at: Date.now(), phone: typeof profile?.phone === "string" ? profile.phone.trim() : "", email: typeof profile?.email === "string" ? profile.email.trim() : "" };
    } catch {
      return null;
    }
  }
  const value = kind === "email" ? contactCache.email : contactCache.phone;
  return value && loginIdKind(value) === (kind === "email" ? "email" : "phone") ? value.replace(/^\+86[-\s]?(?=1\d{10}$)/, "") : null;
}

function fillOtpInPage(rawCode) {
  const code = String(rawCode || "").trim();
  if (!code) return { filled: false };
  const OTP_HINT = /验证码|校验码|动态码|邮箱验证|email.*code|mail.*code|verif.*code|auth.*code|one-time-code|passcode|\botp\b/i;
  const GRAPHIC_CAPTCHA = /图形|图片验证|图像|滑块|滑动|slider|image.?captcha/i;
  const USER_ONLY = /user|account|login|email|mail|phone|mobile|tel|账号|帐号|用户名|手机|邮箱|登录名/i;
  const visible = (el) => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden" && !el.disabled && !el.readOnly;
  const describe = (el) => [el.name, el.id, el.placeholder, el.getAttribute("aria-label"), el.getAttribute("autocomplete")].filter(Boolean).join(" ");
  const rowText = (el) => {
    const wrap = el.closest("form, [class*='item'], [class*='field'], [class*='row'], [class*='group']") || el.parentElement;
    return String((wrap && (wrap.innerText || wrap.textContent)) || "").replace(/\s+/g, " ").slice(0, 120);
  };
  const setNativeValue = (el, val) => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    el.focus();
    if (setter) setter.call(el, val);
    else el.value = val;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
    el.style.backgroundColor = "rgb(232, 240, 254)";
  };

  const inputs = Array.from(document.querySelectorAll("input")).filter((input) => {
    if (!visible(input)) return false;
    const t = (input.getAttribute("type") || "text").toLowerCase();
    return /^(?:text|tel|number|)$/.test(t);
  });

  // 1. Segmented 1-char OTP boxes (e.g., 4 or 6 separate maxLength=1 inputs)
  const chars = code.split("");
  const segGroups = new Map();
  for (const input of inputs) {
    if (input.maxLength !== 1) continue;
    const box = input.parentElement?.parentElement || input.parentElement;
    if (!box) continue;
    const text = String(box.innerText || "").slice(0, 120);
    if (GRAPHIC_CAPTCHA.test(text)) continue;
    if (!segGroups.has(box)) segGroups.set(box, []);
    segGroups.get(box).push(input);
  }
  for (const group of segGroups.values()) {
    if (group.length >= chars.length && group.length <= 8) {
      for (let i = 0; i < chars.length; i++) setNativeValue(group[i], chars[i]);
      group[chars.length - 1]?.blur();
      return { filled: true, segmented: true };
    }
  }

  // 2. Single OTP input (prefer email-labeled, empty, non-graphic)
  const candidates = inputs
    .map((el) => {
      const desc = describe(el);
      const row = rowText(el);
      if (GRAPHIC_CAPTCHA.test(desc) || GRAPHIC_CAPTCHA.test(row)) return null;
      const isOtp =
        el.getAttribute("autocomplete") === "one-time-code" ||
        OTP_HINT.test(desc) ||
        (/验证码|动态码|校验码|verification code|\botp\b/i.test(row) && !(USER_ONLY.test(desc) && !OTP_HINT.test(desc)));
      if (!isOtp) return null;
      const score =
        (/邮箱|email|mail/i.test(`${desc} ${row}`) ? 10 : 0) +
        (OTP_HINT.test(desc) ? 5 : 0) +
        (el.value ? -3 : 4) +
        (document.activeElement === el ? 2 : 0);
      return { el, score };
    })
    .filter(Boolean)
    .sort((a, b) => b.score - a.score);

  if (!candidates.length) return { filled: false };
  setNativeValue(candidates[0].el, code);
  candidates[0].el.blur();
  return { filled: true, segmented: false };
}

let batchQueueToken = null;
let batchRunning = false;

function sendLoginState(tab, state) {
  if (state) {
    loginStates.set(tab.id, state);
    if (!tab.fillState || tab.fillState.status === "idle" || tab.fillState.status === "queued") {
      tab.fillState = {
        status: "needs_login",
        filled: tab.fillState?.filled || 0,
        manual: tab.fillState?.manual || 0,
        uploaded: tab.fillState?.uploaded || 0,
        message: "网页要求先登录账号",
        updatedAt: Date.now(),
      };
      sendTabsState();
    }
  } else {
    loginStates.delete(tab.id);
    if (tab.fillState?.status === "needs_login") {
      tab.fillState = { ...tab.fillState, status: "idle", message: undefined, updatedAt: Date.now() };
      sendTabsState();
    }
  }
  send("browser:login-state", { tabId: tab.id, state: state || null });
}

// Frames of a tab that show a password box and belong to `realm`.
async function loginFramesFor(tab, realm, sameOrigin = false) {
  const frames = [];
  for (const frame of allFrames(tab.view.webContents)) {
    const frameRealm = loginRealm(frame.url);
    if (!frameRealm) continue;
    // 「其他账号」: another company's part of the same host or recruiting platform.
    const matches = frameRealm === realm || (sameOrigin && sameAccountSpace(frameRealm, realm));
    if (!matches) continue;
    const hasBox = await frame.executeJavaScript('Array.from(document.querySelectorAll(\'input[type="password"]\')).some((el) => el.getClientRects().length > 0)').catch(() => false);
    if (hasBox) frames.push(frame);
  }
  return frames;
}

// Module-level, not per-call: on mac, closing the window without background
// reminders on leaves the app running with zero windows, and `activate` then
// calls createWindow() again — a second real BrowserWindow, not a no-op.
// ipcMain.handle() throws if the same channel is registered twice, so the
// handlers below are wired up exactly once; only `currentWindow` (and the
// view's attachment to it) gets rebound on each call.
let registered = false;
let currentWindow = null;
let port = 0;
// Tabs: [{ id, view }]. Exactly one is attached to the window at a time.
const tabs = [];
let activeId = null;
let nextTabId = 1;
let lastBounds = null;
let attachedView = null;
// AI-answered fields from the most recent autofill run, per tab id —
// [{id, answerId, filledValue, frame}]. Reset on every autofill call.
const lastAiFilled = new Map();
const pendingPlans = new Map();
const savingAnswersForTabs = new Set();
const flushingTabs = new Set();
const fillingTabs = new Set();
const fillTasks = new Map();
const autopilotStates = new Map();
const autopilotTasks = new Map();
// 投递 opened the form in a new tab: the parent tab id → that tab's 领航 run, for 批量连投 to wait on.
const autopilotFollowups = new Map();
const closedTabsByPartition = new Map();
const lastSessionSnapshotByDir = new Map();
let sessionPersistTimer = null;
let resumeLoginHandler = null;
// 没见过的网站: checks whether the applicant pressed 投递 themselves and its form is up.
let ownApplyResumeHandler = null;
let flushTabCorrectionsHandler = null;
// The applicant pressed 暂停: what is filled stays, and 继续填写 runs the fill again for the rest.
const PAUSED = "已暂停填写，已填入的内容保留";
function stopAutopilot(tabId, reason = "已停止网申领航", phase = "stopped") {
  const running = autopilotTasks.get(tabId);
  if (running && !running.controller.signal.aborted) {
    running.reason = reason;
    running.controller.abort();
  }
  autopilotTasks.delete(tabId);
  // Cancel any in-flight autofill immediately so stopping autopilot never leaves background filling running.
  if (fillingTabs.has(tabId)) stopFillTask(tabId, PAUSED, { force: true });
  const existing = autopilotStates.get(tabId);
  if (existing) {
    const next = {
      ...existing,
      running: false,
      phase,
      pendingAction: null,
      confirmedStep: false,
      pauseReason: reason,
      updatedAt: Date.now(),
    };
    autopilotStates.set(tabId, next);
    send("browser:autopilot-state", next);
  }
}
function stopFillTask(tabId, reason = PAUSED, { force = false } = {}) {
  const task = fillTasks.get(tabId);
  if (!task || task.controller.signal.aborted) return;
  if (!force && task.allowBackground) return;
  task.reason = reason;
  task.controller.abort();
  const tab = tabs.find((t) => t.id === tabId);
  if (tab && !tab.view.webContents.isDestroyed()) {
    for (const frame of allFrames(tab.view.webContents)) frame.executeJavaScript('document.documentElement.removeAttribute("data-cp-task")').catch(() => {});
  }
}
const submittedSignatures = new Map();

function assertTrustedBrowserEvent(event, window, expectedOrigin) {
  if (!window || window.isDestroyed() || event.sender !== window.webContents || event.sender.isDestroyed()) {
    throw new Error("仅允许求职罗盘主窗口操作网申浏览器。");
  }
  const frame = event.senderFrame;
  if (!frame || frame !== window.webContents.mainFrame) throw new Error("网申浏览器请求来源不受信任。");
  try {
    if (new URL(frame.url).origin !== expectedOrigin || new URL(event.sender.getURL()).origin !== expectedOrigin) {
      throw new Error("origin");
    }
  } catch {
    throw new Error("网申浏览器请求来源不受信任。");
  }
}

function send(channel, payload) {
  if (currentWindow && !currentWindow.isDestroyed()) currentWindow.webContents.send(channel, payload);
}

function safeDownloadFilename(rawName) {
  const filename = path.basename(String(rawName || "").replace(/\\/g, "/"));
  return filename && filename !== "." && filename !== ".." ? filename : "download";
}

function openSafeExternalUrl(rawUrl) {
  try {
    const url = new URL(rawUrl);
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    shell.openExternal(url.href).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function historyFile() {
  return path.join(currentBrowserDataDir(), "browser-history.json");
}

function batchQueueFile() {
  return path.join(currentBrowserDataDir(), "batch-queue.json");
}

function sessionFile(dir = currentBrowserDataDir()) {
  return path.join(dir, "browser-session.json");
}

function closedTabStackForCurrentProfile() {
  const key = currentPartition();
  let stack = closedTabsByPartition.get(key);
  if (!stack) {
    stack = [];
    closedTabsByPartition.set(key, stack);
  }
  return stack;
}

function loadLastSessionSnapshot(dir = currentBrowserDataDir()) {
  if (lastSessionSnapshotByDir.has(dir)) return lastSessionSnapshotByDir.get(dir);
  let entries = [];
  try {
    const raw = JSON.parse(fs.readFileSync(sessionFile(dir), "utf8"));
    entries = sanitizeSessionEntries(raw);
  } catch {
    entries = [];
  }
  const snap = { entries, dismissed: false };
  lastSessionSnapshotByDir.set(dir, snap);
  return snap;
}

function persistBrowserSessionNow() {
  try {
    const dir = currentBrowserDataDir();
    // Snapshot prior session before the live session overwrites the file.
    loadLastSessionSnapshot(dir);
    const live = tabs.filter((t) => !t.batchMeta && hasPage(t) && t.view?.webContents && !t.view.webContents.isDestroyed());
    const entries = sanitizeSessionEntries(
      live.map((t) => {
        const wc = t.view.webContents;
        const rawUrl = wc.getURL();
        const url = rawUrl && rawUrl !== "about:blank" ? rawUrl : t.deferredUrl || t.initialUrl || "";
        return {
          url,
          title: wc.getTitle() || "",
          pinned: !!t.pinned,
          positionId: t.positionId || undefined,
          resumeVersionId: t.resumeVersionId || undefined,
          variantId: t.variantId || undefined,
          active: t.id === activeId,
        };
      })
    );
    const file = sessionFile(dir);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    if (!entries.length) {
      fs.rmSync(file, { force: true });
    } else {
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(entries));
      fs.renameSync(tmp, file);
    }
  } catch {
    // Non-fatal persistence failure.
  }
}

function scheduleSessionPersist() {
  if (sessionPersistTimer) clearTimeout(sessionPersistTimer);
  sessionPersistTimer = setTimeout(() => {
    sessionPersistTimer = null;
    persistBrowserSessionNow();
  }, 500);
  sessionPersistTimer.unref?.();
}

function readSavedBatchQueue() {
  try {
    const data = JSON.parse(fs.readFileSync(batchQueueFile(), "utf8"));
    if (!Array.isArray(data)) return [];
    const cutoff = Date.now() - 7 * 86_400_000;
    return data.filter((item) => item && typeof item.url === "string" && (!item.updatedAt || item.updatedAt >= cutoff));
  } catch {
    return [];
  }
}

function persistBatchQueue(allowClear = false) {
  try {
    const batchTabs = tabs.filter((t) => t.batchMeta && hasPageOrPending(t));
    if (!batchTabs.length) {
      if (allowClear) fs.rmSync(batchQueueFile(), { force: true });
      return;
    }
    const unfinished = batchTabs
      .filter((t) => t.fillState?.status !== "recorded")
      .map((t) => ({
        url: t.initialUrl || t.view.webContents.getURL(),
        positionId: t.positionId || t.batchMeta?.positionId,
        company: t.batchMeta?.company,
        title: t.batchMeta?.title,
        sourceLabel: t.batchMeta?.sourceLabel,
        resumeVersionId: t.resumeVersionId || undefined,
        variantId: t.variantId || undefined,
        status: t.fillState?.status || "queued",
        updatedAt: Date.now(),
      }))
      .slice(0, MAX_BATCH_TABS);
    if (!unfinished.length) {
      fs.rmSync(batchQueueFile(), { force: true });
    } else {
      fs.writeFileSync(batchQueueFile(), JSON.stringify(unfinished));
    }
  } catch {
    // Non-fatal persistence failure.
  }
}

function readHistory() {
  try {
    const list = JSON.parse(fs.readFileSync(historyFile(), "utf8"));
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function recordHistory(url, title) {
  if (!url || /^(about:|chrome|devtools|file:)/.test(url)) return;
  const list = readHistory().filter((h) => h.url !== url);
  list.unshift({ url, title: (title || "").slice(0, 120), at: Date.now() });
  try {
    fs.writeFileSync(historyFile(), JSON.stringify(list.slice(0, HISTORY_LIMIT)));
  } catch {
    // History is a convenience; a write failure isn't worth surfacing.
  }
}

function activeTab() {
  return tabs.find((t) => t.id === activeId) || null;
}

function tabState(t) {
  const wc = t.view.webContents;
  const liveUrl = wc.getURL();
  const displayUrl = liveUrl && liveUrl !== "about:blank" ? liveUrl : (t.deferredUrl || liveUrl);
  const liveTitle = wc.getTitle();
  const fallbackTitle = t.batchMeta ? [t.batchMeta.company, t.batchMeta.title].filter(Boolean).join(" · ") : "";
  return {
    id: t.id,
    url: displayUrl,
    initialUrl: t.initialUrl || null,
    title: liveTitle || fallbackTitle,
    loading: wc.isLoading(),
    canGoBack: wc.navigationHistory.canGoBack(),
    canGoForward: wc.navigationHistory.canGoForward(),
    zoomFactor: wc.getZoomFactor(),
    pinned: !!t.pinned,
    muted: !!(!wc.isDestroyed() && typeof wc.isAudioMuted === "function" && wc.isAudioMuted()),
    favicon: t.favicon || null,
    fillState: t.fillState || null,
    batchMeta: t.batchMeta || null,
    positionId: t.positionId || t.batchMeta?.positionId || null,
    resumeVersionId: t.resumeVersionId || null,
    variantId: t.variantId || null,
    attachmentOverrides: t.attachmentOverrides && Object.keys(t.attachmentOverrides).length ? { ...t.attachmentOverrides } : undefined,
    lastStatus: t.lastStatus || null,
  };
}

// Tab icons are fetched through the 网申浏览器's own session (the page has
// already loaded them there), never from the App window, and handed to the
// renderer as small data URLs.
const faviconCache = new Map();
async function loadFavicon(tab, url) {
  tab.faviconUrl = url || null;
  if (!url) return;
  const show = (dataUrl) => {
    if (tab.faviconUrl !== url || tab.view.webContents.isDestroyed()) return;
    tab.favicon = dataUrl;
    sendTabsState();
  };
  if (url.startsWith("data:image/")) return show(url.length < 200000 ? url : null);
  if (!/^https?:\/\//i.test(url)) return;
  if (faviconCache.has(url)) return show(faviconCache.get(url));
  let dataUrl = null;
  try {
    const res = await session.fromPartition(currentPartition()).fetch(url, { signal: AbortSignal.timeout(5000) });
    const type = (res.headers.get("content-type") || "").split(";")[0].trim().toLowerCase();
    const bytes = res.ok && /^image\//.test(type) ? Buffer.from(await res.arrayBuffer()) : null;
    if (bytes && bytes.length > 0 && bytes.length <= 100 * 1024) dataUrl = `data:${type};base64,${bytes.toString("base64")}`;
  } catch {
    // No icon: the tab shows a globe.
  }
  faviconCache.set(url, dataUrl);
  if (faviconCache.size > 200) faviconCache.delete(faviconCache.keys().next().value);
  show(dataUrl);
}

// A blank tab shows the App's own 新标签页 underneath instead of a white page.
function hasPage(t) {
  if (t.deferredUrl) return true;
  const url = t.view.webContents.getURL();
  return !!url && url !== "about:blank";
}

// 批量连投 starts on tabs it opened a moment ago: until its first navigation commits a tab
// reports no URL at all, yet the page it was told to load is its page. (The view itself still
// waits for that commit, so a link that only downloads leaves the 新标签页 showing.)
function hasPageOrPending(t) {
  if (hasPage(t)) return true;
  return !t.view.webContents.getURL() && !!t.initialUrl;
}

function ensureTabLoaded(tab) {
  if (!tab || !tab.deferredUrl || tab.view.webContents.isDestroyed()) return false;
  const target = tab.deferredUrl;
  tab.deferredUrl = null;
  tab.view.webContents.loadURL(target);
  return true;
}

function sendTabsState() {
  // While quitting, tabs go one by one and each departure lands here with the
  // others' views already gone; reading those threw, and Electron turned that
  // into a blocking error dialog on quit.
  const live = tabs.filter((t) => { const wc = t.view.webContents; return wc && !wc.isDestroyed(); });
  send("browser:tabs", { tabs: live.map(tabState), activeId, batchRunning });
}

const MIN_VIEW_BOUNDS_SIZE = 24;

function isValidBounds(rect) {
  if (!rect || typeof rect !== "object") return false;
  const { x, y, width, height } = rect;
  return (
    Number.isFinite(x) &&
    Number.isFinite(y) &&
    Number.isFinite(width) &&
    Number.isFinite(height) &&
    x >= 0 &&
    y >= 0 &&
    width >= MIN_VIEW_BOUNDS_SIZE &&
    height >= MIN_VIEW_BOUNDS_SIZE
  );
}

function normalizeSafeBounds(rect, zoom = 1) {
  if (!rect || typeof rect !== "object") return null;
  const scale = Number.isFinite(zoom) && zoom > 0 ? zoom : 1;
  const rawX = Number(rect.x);
  const rawY = Number(rect.y);
  const rawW = Number(rect.width);
  const rawH = Number(rect.height);
  if (
    !Number.isFinite(rawX) ||
    !Number.isFinite(rawY) ||
    !Number.isFinite(rawW) ||
    !Number.isFinite(rawH) ||
    rawY < 0 ||
    rawW < MIN_VIEW_BOUNDS_SIZE ||
    rawH < MIN_VIEW_BOUNDS_SIZE
  ) {
    return null;
  }
  const scaled = {
    x: Math.max(0, Math.floor(rawX * scale)),
    y: Math.ceil(rawY * scale),
    width: Math.floor(rawW * scale),
    height: Math.floor(rawH * scale),
  };
  return isValidBounds(scaled) ? scaled : null;
}

function attach(t) {
  if (!currentWindow || currentWindow.isDestroyed()) return;
  if (!isValidBounds(lastBounds)) {
    detach();
    return;
  }
  if (attachedView && (attachedView !== t.view || !hasPage(t))) {
    currentWindow.contentView.removeChildView(attachedView);
    attachedView = null;
  }
  if (!hasPage(t)) return;
  if (attachedView !== t.view) {
    currentWindow.contentView.addChildView(t.view);
    attachedView = t.view;
  }
  t.view.setBounds(lastBounds);
}

function detach() {
  if (attachedView && currentWindow && !currentWindow.isDestroyed()) {
    currentWindow.contentView.removeChildView(attachedView);
  }
  attachedView = null;
}

// The last job description this tab showed, for 记为已投递: the success page
// after a 网申 rarely repeats the JD. A JD page names both duties and
// requirements and is not itself a form; read a moment after it settles,
// since SPA job pages draw late.
const JD_DUTIES = /岗位职责|工作职责|职位描述|岗位描述|工作内容|job description|responsibilit/i;
const JD_NEEDS = /任职要求|岗位要求|职位要求|任职资格|任职条件|申请条件|requirements|qualifications/i;
function readJobPageInPage() {
  const fields = document.querySelectorAll("input:not([type=hidden]), textarea, select").length;
  const text = ((document.body && document.body.innerText) || "").slice(0, 30000);
  // A job page prints the job's name large: the biggest short texts above the
  // duties heading, which tell it from the category and department lines around it.
  const headings = [];
  if (/岗位职责|工作职责|职位描述|岗位描述|工作内容|职位详情|job description|responsibilit/i.test(text)) {
    const own = (el) => Array.from(el.childNodes).filter((node) => node.nodeType === 3).map((node) => node.textContent).join("").replace(/\s+/g, " ").trim();
    const items = [];
    let dutiesTop = Infinity;
    for (const el of Array.from(document.querySelectorAll("h1, h2, h3, h4, h5, div, span, p, a, strong, b, li, td")).slice(0, 4000)) {
      const line = own(el);
      // 138****0000: the signed-in account in the header, never part of a job.
      if (line.length < 2 || line.length > 60 || /\*{2,}/.test(line) || el.closest("nav, footer")) continue;
      const box = el.getBoundingClientRect();
      if (!box.width || !box.height) continue;
      const top = box.top + window.scrollY;
      if (top < dutiesTop && /^[\d.、一二三四（(\s]*(?:岗位职责|工作职责|职位描述|岗位描述|工作内容|job description|responsibilit)/i.test(line)) dutiesTop = top;
      items.push({ line, top, size: parseFloat(getComputedStyle(el).fontSize) || 0 });
    }
    const seen = new Set();
    for (const item of items.filter((entry) => entry.top < dutiesTop).sort((a, b) => b.size - a.size || a.top - b.top)) {
      if (seen.has(item.line)) continue;
      seen.add(item.line);
      headings.push(item.line);
      if (headings.length >= 6) break;
    }
  }
  return { fields, text, headings };
}
async function captureJobPage(tab) {
  const wc = tab.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  const page = await wc.executeJavaScript(`(${readJobPageInPage.toString()})()`).catch(() => null);
  if (wc.isDestroyed()) return;
  const text = page && typeof page.text === "string" ? page.text.replace(/\n{3,}/g, "\n\n") : "";
  // 职位详情 only as a last resort: on many sites it's just the breadcrumb, above the job's name.
  const duties = text.search(JD_DUTIES) >= 0 ? text.search(JD_DUTIES) : text.search(/职位详情/);
  if (!page || page.fields >= 12 || text.length < 150 || duties < 0 || !JD_NEEDS.test(text)) return;
  // Start a little above the duties heading, where the job title usually is.
  const start = Math.max(0, duties - 300);
  tab.jdPage = { url: wc.getURL().slice(0, 2000), title: String(wc.getTitle() || "").slice(0, 300), text: text.slice(start, start + 8000).trim(), headings: Array.isArray(page.headings) ? page.headings.slice(0, 6).map((line) => String(line).slice(0, 60)) : [], at: Date.now() };
}
function scheduleJobPageCapture(tab) {
  clearTimeout(tab.jdTimer);
  tab.jdTimer = setTimeout(() => { void captureJobPage(tab); }, 2500);
}
// 「立即投递」 often opens the form in a new tab, away from the JD: the new tab
// takes the JD its opener is showing right now (read now if the click came
// before the delayed read). The tab's own JD page, if it reaches one, replaces it;
// if the tab wanders off to another site, inheritedJdFits drops it at read time.
async function passJobPageOn(opener, opened) {
  const wc = opener.view.webContents;
  if (!wc || wc.isDestroyed()) return;
  const showing = wc.getURL().slice(0, 2000);
  if (opener.jdPage?.url !== showing) await captureJobPage(opener);
  if (opener.jdPage?.url === showing && !opened.jdPage) opened.jdPage = { ...opener.jdPage, fromOpener: true };
}

// Sites show HR the uploaded file's own name: 「张三-简历.pdf」, not the App's
// stored hex name. Each upload gets its own folder: a page may only read the
// file when the form is finally sent, so an earlier copy must stay put.
async function friendlyUploadCopy(filePath, uploadName) {
  const safe = String(uploadName || "").replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 80);
  if (!safe || !/\.[a-z0-9]{2,5}$/i.test(safe)) return filePath;
  try {
    const dir = path.join(app.getPath("temp"), "cp-resume-upload", crypto.randomBytes(6).toString("hex"));
    await fs.promises.mkdir(dir, { recursive: true });
    const target = path.join(dir, safe);
    await fs.promises.copyFile(filePath, target);
    return target;
  } catch {
    return filePath;
  }
}

// Copies from earlier days: the forms that needed them are long sent.
function cleanOldUploadCopies() {
  const root = path.join(app.getPath("temp"), "cp-resume-upload");
  fs.promises.readdir(root).then((names) => Promise.all(names.map(async (name) => {
    const dir = path.join(root, name);
    const info = await fs.promises.stat(dir).catch(() => null);
    if (info && Date.now() - info.mtimeMs > 24 * 3600_000) await fs.promises.rm(dir, { recursive: true, force: true });
  }))).catch(() => {});
}

function createTab(url, { activate = true, deferLoad = false, pinned = false } = {}) {
  const view = new WebContentsView({
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      session: session.fromPartition(currentPartition()),
      // Not Node: with sandbox on, this only lets the login watcher run in
      // iframes too (many 网申 login boxes live in one).
      preload: guestPreload(),
      nodeIntegrationInSubFrames: true,
    },
  });
  view.setBackgroundColor("#ffffff");
  const initialTarget = normalizeUrl(url || "about:blank");
  // resumeUploads / jdPage: what 记为已投递 needs to know about this application (see below).
  const tab = {
    id: nextTabId++,
    view,
    revision: 0,
    pinned: !!pinned,
    attachmentOverrides: {},
    resumeUploads: [],
    jdPage: null,
    sentForms: [],
    initialUrl: initialTarget !== "about:blank" ? initialTarget : null,
    deferredUrl: deferLoad && initialTarget !== "about:blank" ? initialTarget : null,
  };
  tabs.push(tab);
  reorderTabsByPin(tabs);
  const wc = view.webContents;

  wc.on("will-navigate", (_event, targetUrl) => {
    const current = wc.getURL();
    if (comparableUrl(targetUrl) && comparableUrl(targetUrl) !== comparableUrl(current)) {
      void flushTabCorrectionsHandler?.(tab, "will-navigate");
    }
  });
  wc.on("did-start-navigation", (_event, navUrl, isInPlace, isMainFrame) => {
    if (isMainFrame && !isInPlace && comparableUrl(navUrl) && comparableUrl(navUrl) !== comparableUrl(wc.getURL())) {
      void flushTabCorrectionsHandler?.(tab, "did-start-navigation");
    }
    tab.revision++;
    pendingPlans.delete(tab.id);
    stopFillTask(tab.id, "页面已变化，已停止填写；请在当前页面重新填写", { force: true });
  });
  wc.on("did-navigate", (_event, url) => {
    tab.landing = noteLanding(tab.landing, url);
    lastAiFilled.delete(tab.id);
    // A new page: its own login box (if any) will announce itself.
    if (loginStates.has(tab.id)) sendLoginState(tab, null);
    if (otpStates.has(tab.id)) sendOtpState(tab, null);
    // A new document brings its own icon; keep none rather than the last site's.
    tab.favicon = null;
    tab.faviconUrl = null;
    if (tab.id === activeId) attach(tab);
    sendTabsState();
    scheduleSessionPersist();
  });
  wc.on("page-favicon-updated", (_event, favicons) => { void loadFavicon(tab, Array.isArray(favicons) ? favicons[0] : null); });
  wc.on("did-navigate-in-page", () => {
    tab.revision++;
    pendingPlans.delete(tab.id);
    stopFillTask(tab.id, "页面已变化，已停止填写；请在当前页面重新填写", { force: true });
    sendTabsState();
    scheduleSessionPersist();
    scheduleJobPageCapture(tab);
    if (tab.resumeAfterLogin) void resumeLoginHandler?.();
    ownApplyResumeHandler?.(tab);
  });
  wc.on("page-title-updated", () => {
    recordHistory(wc.getURL(), wc.getTitle());
    sendTabsState();
    scheduleSessionPersist();
  });
  wc.on("did-start-loading", () => {
    send("browser:page-problem", { tabId: tab.id, kind: null });
    sendTabsState();
  });
  // Chrome shows its own page when a site can't be reached (a dead 国企 server,
  // no network, a bad certificate) or the page crashed; a view here stays white.
  wc.on("did-fail-load", (_event, code, description, url, isMainFrame) => {
    // -3: replaced by another navigation, not a failure.
    if (!isMainFrame || code === -3) return;
    send("browser:page-problem", { tabId: tab.id, kind: "load", code, description: String(description || ""), url: String(url || "") });
  });
  wc.on("render-process-gone", (_event, details) => {
    if (details?.reason === "clean-exit") return;
    send("browser:page-problem", { tabId: tab.id, kind: "crash", description: String(details?.reason || "") });
  });
  wc.on("unresponsive", () => send("browser:page-problem", { tabId: tab.id, kind: "hang" }));
  wc.on("responsive", () => send("browser:page-problem", { tabId: tab.id, kind: null }));
  wc.on("did-stop-loading", () => {
    recordHistory(wc.getURL(), wc.getTitle());
    sendTabsState();
    void installUserEditTrackers(wc);
    scheduleJobPageCapture(tab);
    if (tab.resumeAfterLogin) void resumeLoginHandler?.();
    ownApplyResumeHandler?.(tab);
  });
  // Cmd/Ctrl shortcuts land in the guest page when it has focus, which is
  // most of the time — forward the browser-chrome ones to our own UI.
  wc.on("before-input-event", (event, input) => {
    if (input.type !== "keyDown" || !(input.meta || input.control)) return;
    const key = input.key.toLowerCase();
    if (/^[1-9]$/.test(key) && !input.shift && !input.alt) {
      const idx = key === "9" ? tabs.length - 1 : Number(key) - 1;
      if (tabs[idx]) {
        event.preventDefault();
        switchTab(tabs[idx].id);
      }
      return;
    }
    if (input.shift && key === "t") {
      event.preventDefault();
      send("browser:shortcut", { action: "reopen-closed-tab", tabId: tab.id });
      return;
    }
    if (input.shift && (key === "]" || key === "}" || input.code === "BracketRight")) {
      event.preventDefault();
      send("browser:shortcut", { action: "batch-next-ready", tabId: tab.id });
      return;
    }
    if (input.shift && (key === "f" || key === "a")) {
      event.preventDefault();
      send("browser:shortcut", { action: key === "f" ? "autofill" : "toggle-assistant", tabId: tab.id });
      return;
    }
    const map = { t: "new-tab", w: "close-tab", l: "focus-address", f: "find", r: "reload", "[": "back", "]": "forward" };
    if (!map[key]) return;
    event.preventDefault();
    if (map[key] === "reload") wc.reload();
    else if (map[key] === "back" && wc.navigationHistory.canGoBack()) wc.navigationHistory.goBack();
    else if (map[key] === "forward" && wc.navigationHistory.canGoForward()) wc.navigationHistory.goForward();
    else {
      // The address bar and find box live in the App window: give it the
      // keyboard first, or the focus call there would land nowhere.
      if ((map[key] === "focus-address" || map[key] === "find") && currentWindow && !currentWindow.isDestroyed()) currentWindow.webContents.focus();
      send("browser:shortcut", { action: map[key], tabId: tab.id });
    }
  });
  // target=_blank links (JD pages, 投递入口) become tabs. Actual popups
  // (window.open with a size — 微信/企业微信扫码登录 lives in these) stay
  // real child windows so window.opener keeps working and the login round-
  // trips back into the page that started it; they share the partition, so
  // the cookies land where the tab expects them.
  wc.setWindowOpenHandler((details) => {
    if (shouldOpenAsPopup(details)) {
      return {
        action: "allow",
        overrideBrowserWindowOptions: {
          parent: currentWindow,
          width: 520,
          height: 640,
          autoHideMenuBar: true,
          webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true, session: session.fromPartition(currentPartition()), preload: guestPreload(), nodeIntegrationInSubFrames: true },
        },
      };
    }
    const opened = createTab(details.url, { activate: true });
    // 领航 follows a 投递 button that opens the form in a new tab.
    tab.lastOpenedChild = { id: opened.id, at: Date.now() };
    void passJobPageOn(tab, opened);
    return { action: "deny" };
  });
  // Electron pages have no context menu at all by default — right-click
  // does nothing, which on a form-heavy site feels broken. A small,
  // browser-like one.
  wc.on("context-menu", (_e, params) => {
    const template = [];
    if (params.linkURL) {
      template.push(
        { label: "在新标签页中打开链接", click: () => createTab(params.linkURL) },
        { label: "复制链接地址", click: () => clipboard.writeText(params.linkURL) },
        { type: "separator" }
      );
    }
    if (params.isEditable) {
      template.push(
        { label: "撤销", role: "undo" },
        { label: "重做", role: "redo" },
        { type: "separator" },
        { label: "剪切", role: "cut" },
        { label: "复制", role: "copy" },
        { label: "粘贴", role: "paste" },
        { label: "全选", role: "selectAll" },
        { type: "separator" }
      );
    } else if (params.selectionText) {
      template.push({ label: "复制", role: "copy" }, { type: "separator" });
    }
    template.push(
      { label: "后退", enabled: wc.navigationHistory.canGoBack(), click: () => wc.navigationHistory.goBack() },
      { label: "前进", enabled: wc.navigationHistory.canGoForward(), click: () => wc.navigationHistory.goForward() },
      { label: "刷新", click: () => wc.reload() },
      { type: "separator" },
      { label: "复制当前页面地址", click: () => clipboard.writeText(wc.getURL()) },
        { label: "在系统浏览器中打开", enabled: /^https?:\/\//i.test(wc.getURL()), click: () => openSafeExternalUrl(wc.getURL()) }
    );
    // Focus stays with the page: after 粘贴 / 全选 the next keystrokes belong in
    // the field that was right-clicked, not in the App around it.
    Menu.buildFromTemplate(template).popup({ window: currentWindow });
  });
  wc.on("did-create-window", (child) => {
    const childId = child.webContents.id;
    popupTabs.set(childId, tab.id);
    child.on("closed", () => popupTabs.delete(childId));
  });
  wc.on("destroyed", () => sendTabsState());

  if (!tab.deferredUrl) {
    wc.loadURL(initialTarget);
  }
  if (activate) {
    if (activeId !== tab.id) stopFillTask(activeId, "标签页已切换，填写已停止");
    activeId = tab.id;
    ensureTabLoaded(tab);
    attach(tab);
  }
  sendTabsState();
  scheduleSessionPersist();
  return tab;
}

function closeTab(id) {
  const index = tabs.findIndex((t) => t.id === id);
  if (index === -1) return;
  stopFillTask(id, "标签页已关闭，填写已停止", { force: true });
  stopAutopilot(id, "标签页已关闭", "stopped");
  autopilotStates.delete(id);
  const [tab] = tabs.splice(index, 1);
  const wc = tab.view?.webContents;
  const closedUrl = wc && !wc.isDestroyed() ? wc.getURL() : "";
  const effectiveUrl = closedUrl && closedUrl !== "about:blank" ? closedUrl : (tab.deferredUrl || tab.initialUrl || "");
  if (effectiveUrl && /^https?:\/\//i.test(effectiveUrl)) {
    pushClosedTabStack(closedTabStackForCurrentProfile(), {
      url: effectiveUrl.slice(0, 2000),
      title: String((wc && !wc.isDestroyed() ? wc.getTitle() : "") || (tab.batchMeta ? [tab.batchMeta.company, tab.batchMeta.title].filter(Boolean).join(" · ") : "")).slice(0, 200),
      pinned: !!tab.pinned,
      positionId: tab.positionId || undefined,
      resumeVersionId: tab.resumeVersionId || undefined,
      variantId: tab.variantId || undefined,
      batchMeta: tab.batchMeta ? { ...tab.batchMeta } : null,
      closedAt: Date.now(),
    });
  }
  if (tab.batchMeta) persistBatchQueue(true);
  if (attachedView === tab.view) detach();
  if (tab.jdTimer) { clearTimeout(tab.jdTimer); tab.jdTimer = null; }
  formWatch.lastSignature.delete(id);
  formWatch.settled.delete(id);
  submittedSignatures.delete(id);
  pendingPlans.delete(id);
  pendingLogins.delete(id);
  loginStates.delete(id);
  otpStates.delete(id);
  const finalizeClose = () => {
    lastAiFilled.delete(id);
    try {
      if (wc && !wc.isDestroyed()) wc.close();
    } catch {}
  };
  if (flushTabCorrectionsHandler && hasPage(tab) && wc && !wc.isDestroyed() && /^https?:\/\//i.test(wc.getURL())) {
    Promise.race([
      Promise.resolve().then(() => flushTabCorrectionsHandler(tab, "close-tab")).catch(() => {}),
      new Promise((resolve) => setTimeout(resolve, 700)),
    ]).finally(finalizeClose);
  } else {
    finalizeClose();
  }
  if (activeId === id) {
    const next = tabs[index] || tabs[index - 1] || null;
    if (next) {
      activeId = next.id;
      attach(next);
    } else {
      activeId = null;
      createTab("about:blank");
      scheduleSessionPersist();
      return;
    }
  }
  sendTabsState();
  scheduleSessionPersist();
}

function switchTab(id) {
  const tab = tabs.find((t) => t.id === id);
  if (!tab) return;
  if (activeId !== id) stopFillTask(activeId, "标签页已切换，填写已停止");
  activeId = id;
  ensureTabLoaded(tab);
  attach(tab);
  sendTabsState();
}

function withActive(fn) {
  const tab = activeTab();
  if (!tab) return undefined;
  return fn(tab.view.webContents, tab);
}

// Every frame in the page, main frame first. Cross-origin frames are fine:
// this runs with main-process privilege, not from the page.
function allFrames(wc) {
  const main = wc.mainFrame;
  return [main, ...main.framesInSubtree.filter((f) => f !== main)];
}

async function installUserEditTrackers(wc) {
  for (const frame of allFrames(wc)) {
    await frame.executeJavaScript(`(${trackUserEdits.toString()})()`).catch(() => {});
  }
}

async function scanAllFrames(wc, opts = {}) {
  const frames = allFrames(wc);
  const fields = [];
  const frameById = new Map();
  const run = Date.now().toString(36).slice(-4);
  const preserveIds = !!opts.preserveIds;
  for (let i = 0; i < frames.length; i++) {
    try {
      await frames[i].executeJavaScript(`(${trackUserEdits.toString()})()`);
      const found = await frames[i].executeJavaScript(
        `(${scanPageFields.toString()})(${JSON.stringify(`c${i}${run}-`)}, false, ${JSON.stringify(preserveIds)})`
      );
      for (const f of found || []) {
        f.frameIndex = i;
        frameById.set(f.id, frames[i]);
        if (!frameById.mappingKeys) frameById.mappingKeys = new Map();
        frameById.mappingKeys.set(f.id, f.mappingKey);
        fields.push(f);
      }
    } catch {
      // A frame that refuses scripts (sandboxed ad iframe, about:blank) has no form anyway.
    }
  }
  return { fields, frameById };
}

async function setInputFilesByAttr(wc, attrName, attrValue, filePath, stillOnPage = () => true, cancelError = "页面已切换，已停止上传文件") {
  const dbg = wc.debugger;
  const ownedAttachment = !dbg.isAttached();
  if (ownedAttachment) dbg.attach("1.3");
  try {
    await dbg.sendCommand("DOM.enable");
    const { nodes } = await dbg.sendCommand("DOM.getFlattenedDocument", { depth: -1, pierce: true });
    const targets = (nodes || []).filter((node) => {
      if (node.nodeName !== "INPUT" || !node.backendNodeId) return false;
      const attrs = node.attributes || [];
      for (let i = 0; i < attrs.length; i += 2) {
        if (attrs[i] === attrName && attrs[i + 1] === attrValue) return true;
      }
      return false;
    });
    let uploaded = 0;
    const ext = path.extname(filePath || "").toLowerCase();
    for (const node of targets) {
      if (!stillOnPage()) throw new Error(cancelError);
      const { object } = await dbg.sendCommand("DOM.resolveNode", { backendNodeId: node.backendNodeId });
      const state = await dbg.sendCommand("Runtime.callFunctionOn", {
        objectId: object.objectId,
        arguments: [{ value: ext }],
        functionDeclaration: `function (fileExt) {
          if (this.disabled || !!(this.files && this.files.length)) return { skip: true };
          const acc = String(this.accept || "").trim().toLowerCase();
          if (acc && fileExt) {
            const tokens = acc.split(",").map((s) => s.trim()).filter(Boolean);
            if (tokens.length && !tokens.includes("*/*")) {
              const isPdf = fileExt === ".pdf";
              const isDoc = fileExt === ".doc" || fileExt === ".docx";
              const isImg = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".bmp"].includes(fileExt);
              const ok = tokens.some((t) =>
                t === fileExt ||
                (isPdf && (t === "application/pdf" || t === ".pdf")) ||
                (isDoc && (t.includes("word") || t === ".doc" || t === ".docx")) ||
                (isImg && (t === "image/*" || t.startsWith("image/")))
              );
              if (!ok) return { skip: true };
            }
          }
          return { skip: false };
        }`,
        returnByValue: true,
      });
      if (state.result?.value?.skip !== false) continue;
      if (!stillOnPage()) throw new Error(cancelError);
      await dbg.sendCommand("DOM.setFileInputFiles", { files: [filePath], backendNodeId: node.backendNodeId });
      await new Promise((r) => setTimeout(r, 250));
      const post = await dbg.sendCommand("Runtime.callFunctionOn", {
        objectId: object.objectId,
        functionDeclaration: `function () {
          const wrap = this.closest(".ant-upload-wrapper, .ant-upload, .el-upload, .arco-upload, .semi-upload, form") || this.parentElement;
          const failNode = wrap && wrap.querySelector(".ant-upload-list-item-error, .el-upload-list__item.is-fail, .el-upload-list__item.is-error, .arco-upload-list-item-error, .semi-upload-file-card-fail");
          return { failed: !!failNode };
        }`,
        returnByValue: true,
      }).catch(() => null);
      if (post?.result?.value?.failed) continue;
      uploaded++;
    }
    return uploaded;
  } finally {
    if (ownedAttachment && dbg.isAttached()) dbg.detach();
  }
}

// Fallback for SPA portals that dynamically create <input type="file"> on button click
// (no static <input type="file"> in DOM): intercepts Chromium's native file chooser via CDP
// and hands it the local file without popping an OS file dialog.
async function uploadViaFileChooser(wc, role, filePath, stillOnPage = () => true) {
  if (!wc || wc.isDestroyed() || !filePath) return 0;
  let triggerFrame = null;
  for (const frame of allFrames(wc)) {
    if (!stillOnPage()) return 0;
    const found = await frame.executeJavaScript(`(${scanUploadTriggers.toString()})(${JSON.stringify(role)})`).catch(() => null);
    if (found && found.found) {
      triggerFrame = frame;
      break;
    }
  }
  if (!triggerFrame || !stillOnPage()) return 0;

  const dbg = wc.debugger;
  const ownedAttachment = !dbg.isAttached();
  if (ownedAttachment) {
    try {
      dbg.attach("1.3");
    } catch {
      return 0;
    }
  }
  let handled = false;
  let onMessage = null;
  try {
    await dbg.sendCommand("Page.enable");
    await dbg.sendCommand("DOM.enable");
    await dbg.sendCommand("Page.setInterceptFileChooserDialog", { enabled: true });

    const chooserPromise = new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), 4500);
      onMessage = async (_event, method, params) => {
        if (method !== "Page.fileChooserOpened" || handled) return;
        handled = true;
        clearTimeout(timer);
        try {
          if (!stillOnPage()) {
            resolve(false);
            return;
          }
          if (params && params.backendNodeId) {
            await dbg.sendCommand("DOM.setFileInputFiles", { files: [filePath], backendNodeId: params.backendNodeId });
            resolve(true);
            return;
          }
          resolve(false);
        } catch {
          resolve(false);
        }
      };
      dbg.on("message", onMessage);
    });

    await triggerFrame.executeJavaScript(`(() => {
      const roots = [document];
      for (let i = 0; i < roots.length; i++) Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((n) => { if (n.shadowRoot) roots.push(n.shadowRoot); });
      let btn = null;
      for (const r of roots) { btn = r.querySelector && r.querySelector('[data-cp-upload-trigger=${JSON.stringify(role)}]'); if (btn) break; }
      if (!btn) return false;
      btn.scrollIntoView && btn.scrollIntoView({ block: "center" });
      btn.click();
      return true;
    })()`).catch(() => false);

    const ok = await chooserPromise;
    if (ok) {
      await new Promise((r) => setTimeout(r, 350));
      return 1;
    }
    return 0;
  } catch {
    return 0;
  } finally {
    if (onMessage) dbg.removeListener("message", onMessage);
    await dbg.sendCommand("Page.setInterceptFileChooserDialog", { enabled: false }).catch(() => {});
    await triggerFrame.executeJavaScript(`document.querySelectorAll('[data-cp-upload-trigger]').forEach((n) => n.removeAttribute('data-cp-upload-trigger'))`).catch(() => {});
    if (ownedAttachment && dbg.isAttached()) dbg.detach();
  }
}

async function uploadResumeFiles(wc, filePath, stillOnPage = () => true) {
  const isEnglishResume = /english|英文|(?:^|[-_\s])en(?:[-_\s.]|$)/i.test(path.basename(filePath || ""));
  let candidates = 0;
  for (const frame of allFrames(wc)) {
    if (!stillOnPage()) throw new Error("页面已切换，已停止上传简历");
    try {
      candidates += await frame.executeJavaScript(`(${markResumeFileInputs.toString()})(${JSON.stringify({ isEnglishResume })})`);
    } catch {
      // inaccessible/disappearing frame
    }
  }
  const uploaded = candidates
    ? await setInputFilesByAttr(wc, "data-cp-resume-upload", "1", filePath, stillOnPage, "页面已切换，已停止上传简历")
    : 0;
  if (uploaded > 0) return uploaded;
  // Fallback: SPA portal creates <input type="file"> only when clicking an upload button.
  return uploadViaFileChooser(wc, "resume", filePath, stillOnPage);
}

async function uploadTypedFiles(wc, role, filePath, stillOnPage = () => true) {
  const uploaded = await setInputFilesByAttr(wc, "data-cp-upload-role", role, filePath, stillOnPage, "页面已切换，已停止上传附件");
  if (uploaded > 0) return uploaded;
  return uploadViaFileChooser(wc, role, filePath, stillOnPage);
}

// ---- multi-step form watcher ----
// 网申 wizards (基本信息 → 教育经历 → 实习 → 开放题) swap forms without a
// page load, so the "new form appeared" signal has to come from polling the
// active tab for a change in what's fillable. Signatures already filled or
// dismissed are remembered per tab so the hint doesn't nag.
const formWatch = { lastSignature: new Map(), settled: new Map(), timer: null };

async function checkForms() {
  const tab = activeTab();
  if (!tab || !lastBounds || tab.view.webContents.isLoading()) return;
  const wc = tab.view.webContents;
  let count = 0;
  const sigs = [];
  for (const frame of allFrames(wc)) {
    try {
      const r = await frame.executeJavaScript(`(${countFillableFields.toString()})(${scanPageFields.toString()})`);
      count += r.count;
      sigs.push(r.signature);
    } catch {
      // frame gone / scripts blocked
    }
  }
  const signature = sigs.join("||");
  if (signature === formWatch.lastSignature.get(tab.id)) return;
  formWatch.lastSignature.set(tab.id, signature);
  const settled = formWatch.settled.get(tab.id) || new Set();
  if (count >= 3 && !settled.has(signature)) {
    send("browser:form-detected", { tabId: tab.id, count, signature });
  }
}

// One 网申 can say so twice (a toast, then a success page). Once it's recorded the
// rest is noise — until the next send button, which is the next 网申.
function justRecorded(tab) {
  return !!tab.recordedAt && Date.now() - tab.recordedAt < 3 * 60000 && !(tab.lastSendAt > tab.recordedAt);
}

function markHistory(tab, recorded) {
  const nav = tab.view.webContents.navigationHistory;
  tab.historyMark = historyMarkAt(nav.getAllEntries(), nav.getActiveIndex(), recorded);
}

async function checkApplicationSubmitted() {
  const tab = activeTab();
  if (!tab || tab.view.webContents.isLoading() || justRecorded(tab)) return;
  const wc = tab.view.webContents;
  let result = null;
  for (const frame of allFrames(wc)) {
    try {
      result = await frame.executeJavaScript(`(${detectApplicationSuccess.toString()})()`);
      if (result) break;
    } catch {
      // frame navigated or blocks script execution
    }
  }
  if (!result) return;
  const signature = `${result.url}|${result.evidence}`;
  if (submittedSignatures.get(tab.id) === signature) return;
  submittedSignatures.set(tab.id, signature);
  if (!tab.historyMark?.recorded || tab.lastSendAt > tab.historyMark.at) markHistory(tab, false);
  send("browser:application-submitted", { tabId: tab.id, ...result });
}

function markFormSettled(tabId, signature) {
  if (!formWatch.settled.has(tabId)) formWatch.settled.set(tabId, new Set());
  formWatch.settled.get(tabId).add(signature);
}

/**
 * Sets up the embedded 网申浏览器 panel: tabs of WebContentsViews layered on
 * top of the main window's own content, positioned by whatever bounds the
 * renderer reports for its placeholder div. Isolated from the main window's
 * own session (own partition) so it behaves like a real browser — logins on
 * job-application sites persist across restarts — but never shares any
 * bridge/preload with the arbitrary third-party pages it loads.
 */
// Where the extension is copied for Chrome to load: the home folder, because
// Chrome's "加载已解压的扩展程序" picker hides ~/Library (and Windows hides
// AppData), and Documents may be iCloud-evicted. Packaged builds carry a
// ready copy in Resources; a dev run builds one from extension/ on demand.
function chromeExtensionDir() {
  // Test runs use an isolated data folder and must not touch the real home.
  if (process.env.CAREERPLATFORM_TEST_MODE === "1") return path.join(app.getPath("userData"), "chrome-extension");
  return path.join(app.getPath("home"), "求职罗盘浏览器插件");
}

function syncChromeExtension({ force = false } = {}) {
  const target = chromeExtensionDir();
  let source = path.join(process.resourcesPath || "", "chrome-extension");
  if (!app.isPackaged || !fs.existsSync(source)) {
    source = require("../scripts/build-extension.cjs").buildExtension().outDir;
  }
  const version = (dir) => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, "manifest.json"), "utf8")).version;
    } catch {
      return null;
    }
  };
  // Refresh only when asked, or when an existing copy is from an older app —
  // never create one the applicant didn't ask for.
  if (force || (fs.existsSync(target) && version(target) !== version(source))) {
    fs.rmSync(target, { recursive: true, force: true });
    fs.cpSync(source, target, { recursive: true });
  }
  return target;
}

function ensurePartitionDownloadHandler(partitionName) {
  if (!partitionName || configuredPartitions.has(partitionName)) return;
  if (!session || typeof session.fromPartition !== "function") return;
  const targetSession = session.fromPartition(partitionName);
  if (!targetSession || typeof targetSession.on !== "function") return;
  configuredPartitions.add(partitionName);
  // 网申 sites hand out 测评说明/offer letters as downloads. Save straight
  // to ~/Downloads (no dialog — the page is already inside a panel) and tell
  // the renderer where it went.
  targetSession.on("will-download", (_event, item) => {
    const dir = app.getPath("downloads");
    const filename = safeDownloadFilename(item.getFilename());
    let target = path.join(dir, filename);
    let n = 1;
    while (fs.existsSync(target)) {
      const ext = path.extname(filename);
      target = path.join(dir, `${path.basename(filename, ext)} (${n++})${ext}`);
    }
    item.setSavePath(target);
    item.once("done", (_e, state) => {
      send("browser:download", { state, filename: path.basename(target), path: target });
    });
  });
}

/**
 * Safely tears down all open recruitment browser tabs, login prompts, and
 * saved-login caches for the outgoing profile, then rebinds the embedded
 * browser to the incoming profile's isolated Chromium session partition and
 * data directory.
 */
function switchBrowserProfile({ profileId, dataDir } = {}) {
  const nextPartition = browserPartitionForProfile(profileId);
  const nextDataDir = dataDir || null;

  persistBrowserSessionNow();
  batchQueueToken = null;
  batchRunning = false;
  for (const tab of tabs) {
    tab.resumeAfterLogin = null;
    stopFillTask(tab.id, "正在切换求职人档案，已停止填写", { force: true });
  }
  if (tabs.length) {
    persistBatchQueue();
  }
  lastBounds = null;
  detach();

  if (BrowserWindow && typeof BrowserWindow.getAllWindows === "function") {
    for (const win of BrowserWindow.getAllWindows()) {
      try {
        if (!win.isDestroyed() && win.webContents && popupTabs.has(win.webContents.id)) {
          win.close();
        }
      } catch { /* ignore */ }
    }
  }

  for (const tab of tabs.splice(0)) {
    if (tab.jdTimer) {
      clearTimeout(tab.jdTimer);
      tab.jdTimer = null;
    }
    try {
      if (tab.view?.webContents && !tab.view.webContents.isDestroyed()) {
        tab.view.webContents.close();
      }
    } catch { /* ignore */ }
  }

  activeId = null;
  loginStore = null;
  formWatch.lastSignature.clear();
  formWatch.settled.clear();
  submittedSignatures.clear();
  lastAiFilled.clear();
  pendingPlans.clear();
  savingAnswersForTabs.clear();
  flushingTabs.clear();
  fillingTabs.clear();
  fillTasks.clear();
  pendingLogins.clear();
  loginStates.clear();
  otpStates.clear();
  popupTabs.clear();
  faviconCache.clear();

  activePartition = nextPartition;
  activeBrowserDataDir = nextDataDir;
  loadLastSessionSnapshot(currentBrowserDataDir());
  if (registered) {
    ensurePartitionDownloadHandler(activePartition);
  }
  sendTabsState();
  return { partition: activePartition, dataDir: activeBrowserDataDir };
}

function setupBrowserViewIpc(mainWindow, serverPort) {
  cleanOldUploadCopies();
  currentWindow = mainWindow;
  port = serverPort;
  loadLastSessionSnapshot(currentBrowserDataDir());
  // A fresh window never has a view attached yet, even if a previous
  // window did — that attachment died with the old window.
  attachedView = null;
  if (registered) return;
  registered = true;
  if (app && typeof app.on === "function") {
    app.on("before-quit", () => {
      if (sessionPersistTimer) {
        clearTimeout(sessionPersistTimer);
        sessionPersistTimer = null;
      }
      persistBrowserSessionNow();
    });
  }

  const handle = (channel, handler) => ipcMain.handle(channel, (event, ...args) => {
    assertTrustedBrowserEvent(event, currentWindow, `http://localhost:${port}`);
    return handler(event, ...args);
  });

  ensurePartitionDownloadHandler(currentPartition());

  // ---- tabs & navigation ----
  handle("browser:new-tab", (_e, url) => createTab(url || "about:blank").id);
  handle("browser:switch-tab", (_e, id) => switchTab(id));
  handle("browser:close-tab", (_e, id) => closeTab(id));
  handle("browser:get-tabs", () => ({ tabs: tabs.map(tabState), activeId, batchRunning }));
  handle("browser:bind-position", (_e, positionId, tabId) => {
    const tab = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!tab) return;
    tab.positionId = typeof positionId === "string" && positionId ? positionId : undefined;
    if (tab.batchMeta) tab.batchMeta = { ...tab.batchMeta, positionId: tab.positionId };
    sendTabsState();
  });
  handle("browser:open-batch", async (_e, jobs, options = {}) => {
    const { jobs: list, skipped, firstMatchedTab } = dedupeBatchJobs(jobs, tabs, MAX_BATCH_TABS);
    if (!list.length) {
      if (firstMatchedTab && firstMatchedTab.id !== activeId) switchTab(firstMatchedTab.id);
      return { opened: 0, skipped, tabIds: [] };
    }
    const openedIds = [];
    const firstBlank = tabs.length === 1 && !hasPage(tabs[0]) && !tabs[0].batchMeta ? tabs[0] : null;
    for (let i = 0; i < list.length; i++) {
      const job = list[i];
      const url = normalizeUrl(job.url.trim());
      let tab;
      if (i === 0 && firstBlank) {
        tab = firstBlank;
        tab.initialUrl = url;
        tab.view.webContents.loadURL(url);
        switchTab(tab.id);
      } else {
        tab = createTab(url, { activate: i === 0, deferLoad: i >= 2 });
      }
      tab.positionId = typeof job.positionId === "string" ? job.positionId : undefined;
      tab.resumeVersionId = typeof options?.resumeVersionId === "string" && options.resumeVersionId ? options.resumeVersionId : undefined;
      tab.variantId = typeof options?.variantId === "string" && options.variantId ? options.variantId : undefined;
      tab.batchMeta = {
        positionId: tab.positionId,
        company: typeof job.company === "string" ? job.company.slice(0, 100) : undefined,
        title: typeof job.title === "string" ? job.title.slice(0, 120) : undefined,
        sourceLabel: typeof job.sourceLabel === "string" ? job.sourceLabel.slice(0, 60) : undefined,
      };
      tab.fillState = {
        status: options?.autoFill ? "queued" : "idle",
        filled: 0,
        manual: 0,
        uploaded: 0,
        message: options?.autoFill ? "排队等待后台预填…" : "待填写",
        updatedAt: Date.now(),
      };
      openedIds.push(tab.id);
    }
    sendTabsState();
    persistBatchQueue();
    if (options?.autoFill) {
      void startBatchPrefill(openedIds, options.resumeVersionId, {
        variantId: options.variantId,
        modules: options.modules,
        expandBlocks: options.expandBlocks !== false,
        saveBlocks: options.saveBlocks !== false,
      });
    }
    return { opened: openedIds.length, skipped, tabIds: openedIds };
  });
  handle("browser:get-saved-batch", () => {
    const saved = readSavedBatchQueue();
    if (!saved.length) return [];
    const openUrls = new Set(tabs.filter(hasPage).map((t) => comparableUrl(t.deferredUrl || t.initialUrl || t.view.webContents.getURL())));
    return saved.filter((item) => !openUrls.has(comparableUrl(item.url)));
  });
  handle("browser:resume-saved-batch", async () => {
    const saved = readSavedBatchQueue();
    const { jobs: pending } = dedupeBatchJobs(saved, tabs, MAX_BATCH_TABS);
    if (!pending.length) return { opened: 0, tabIds: [] };
    const openedIds = [];
    const firstBlank = tabs.length === 1 && !hasPage(tabs[0]) && !tabs[0].batchMeta ? tabs[0] : null;
    for (let i = 0; i < pending.length; i++) {
      const job = pending[i];
      const url = normalizeUrl(job.url.trim());
      let tab;
      if (i === 0 && firstBlank) {
        tab = firstBlank;
        tab.initialUrl = url;
        tab.view.webContents.loadURL(url);
        switchTab(tab.id);
      } else {
        tab = createTab(url, { activate: i === 0, deferLoad: i >= 2 });
      }
      tab.positionId = typeof job.positionId === "string" ? job.positionId : undefined;
      tab.resumeVersionId = typeof job.resumeVersionId === "string" && job.resumeVersionId ? job.resumeVersionId : undefined;
      tab.variantId = typeof job.variantId === "string" && job.variantId ? job.variantId : undefined;
      tab.batchMeta = {
        positionId: tab.positionId,
        company: job.company,
        title: job.title,
        sourceLabel: job.sourceLabel,
      };
      tab.fillState = {
        status: "queued",
        filled: 0,
        manual: 0,
        uploaded: 0,
        message: "断点续投排队中…",
        updatedAt: Date.now(),
      };
      openedIds.push(tab.id);
    }
    sendTabsState();
    persistBatchQueue();
    void startBatchPrefill(openedIds, undefined, {
      expandBlocks: true,
      saveBlocks: true,
    });
    return { opened: openedIds.length, tabIds: openedIds };
  });
  handle("browser:set-tab-profile", (_e, profile, tabId) => {
    if (!profile || typeof profile !== "object") return false;
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab) return false;
    if ("resumeVersionId" in profile) {
      tab.resumeVersionId = typeof profile.resumeVersionId === "string" && profile.resumeVersionId.trim() ? profile.resumeVersionId.trim() : undefined;
    }
    if ("variantId" in profile) {
      tab.variantId = typeof profile.variantId === "string" && profile.variantId.trim() ? profile.variantId.trim() : undefined;
    }
    if (profile.attachmentOverrides && typeof profile.attachmentOverrides === "object") {
      tab.attachmentOverrides = tab.attachmentOverrides || {};
      for (const [role, val] of Object.entries(profile.attachmentOverrides)) {
        if (typeof role !== "string" || !role) continue;
        if (val === null || val === undefined) {
          delete tab.attachmentOverrides[role];
        } else if (typeof val === "string") {
          tab.attachmentOverrides[role] = val.trim().slice(0, 64);
        }
      }
    }
    sendTabsState();
    scheduleSessionPersist();
    if (tab.batchMeta) persistBatchQueue(true);
    return true;
  });
  handle("browser:clear-saved-batch", () => {
    try { fs.rmSync(batchQueueFile(), { force: true }); } catch {}
  });
  handle("browser:fill-all-pending", async (_e, resumeVersionId, options = {}) => {
    const candidates = tabs.filter((t) => {
      if (!hasPage(t)) return false;
      const st = t.fillState?.status;
      return st !== "ready" && st !== "recorded" && st !== "filling" && st !== "skipped";
    });
    if (!candidates.length) return { started: 0 };
    for (const tab of candidates) {
      tab.fillState = {
        ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
        status: "queued",
        message: "排队等待批量预填…",
        updatedAt: Date.now(),
      };
    }
    sendTabsState();
    void startBatchPrefill(candidates.map((t) => t.id), resumeVersionId, options);
    return { started: candidates.length };
  });
  handle("browser:stop-batch", () => {
    batchQueueToken = null;
    batchRunning = false;
    for (const tab of tabs) {
      if (tab.fillState?.status === "queued" || tab.fillState?.status === "loading") {
        tab.fillState = { ...tab.fillState, status: "idle", message: "已暂停队列", updatedAt: Date.now() };
      }
      if (fillingTabs.has(tab.id)) stopFillTask(tab.id, "已暂停批量预填", { force: true });
      if (tab.batchAutopilot && autopilotTasks.has(tab.id)) stopAutopilot(tab.id, "已暂停批量预填", "stopped");
    }
    sendTabsState();
  });
  handle("browser:clear-recorded-tabs", () => {
    const targets = tabs.filter((t) => t.fillState?.status === "recorded").map((t) => t.id);
    for (const id of targets) closeTab(id);
    return { closed: targets.length };
  });

  // ---- Desktop-grade tab management & session restore ----
  function togglePinTab(tabId, pinned) {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab) return { ok: false, pinned: false };
    tab.pinned = typeof pinned === "boolean" ? pinned : !tab.pinned;
    reorderTabsByPin(tabs);
    sendTabsState();
    scheduleSessionPersist();
    return { ok: true, pinned: !!tab.pinned };
  }

  function reopenClosedTab() {
    const entry = popClosedTabStack(closedTabStackForCurrentProfile());
    if (!entry) return { reopened: false };
    const live = tabs.filter((t) => t.view.webContents && !t.view.webContents.isDestroyed());
    const singleBlank = live.length === 1 && !hasPage(live[0]) && !live[0].batchMeta && !live[0].pinned ? live[0] : null;
    let tab;
    if (singleBlank) {
      tab = singleBlank;
      tab.initialUrl = entry.url;
      tab.pinned = !!entry.pinned;
      tab.view.webContents.loadURL(entry.url);
    } else {
      tab = createTab(entry.url, { activate: true, pinned: !!entry.pinned });
    }
    tab.positionId = entry.positionId || undefined;
    tab.resumeVersionId = entry.resumeVersionId || undefined;
    tab.variantId = entry.variantId || undefined;
    tab.batchMeta = entry.batchMeta ? { ...entry.batchMeta } : null;
    reorderTabsByPin(tabs);
    if (activeId !== tab.id) switchTab(tab.id);
    else sendTabsState();
    scheduleSessionPersist();
    return { reopened: true, tabId: tab.id, url: entry.url };
  }

  function duplicateTab(tabId) {
    const src = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!src) return { tabId: null };
    const wc = src.view?.webContents;
    const rawUrl = wc && !wc.isDestroyed() ? wc.getURL() : "";
    const url = rawUrl && rawUrl !== "about:blank" ? rawUrl : (src.deferredUrl || src.initialUrl || "about:blank");
    const created = createTab(url, { activate: true, pinned: false });
    created.positionId = src.positionId || undefined;
    created.resumeVersionId = src.resumeVersionId || undefined;
    created.variantId = src.variantId || undefined;
    sendTabsState();
    scheduleSessionPersist();
    return { tabId: created.id };
  }

  function closeOtherTabs(tabId) {
    const target = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!target) return { closed: 0 };
    const toClose = tabs.filter((t) => t.id !== target.id && !t.pinned).map((t) => t.id);
    for (const id of toClose) closeTab(id);
    if (tabs.some((t) => t.id === target.id) && activeId !== target.id) switchTab(target.id);
    return { closed: toClose.length };
  }

  function closeRightTabs(tabId) {
    const target = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!target) return { closed: 0 };
    const idx = tabs.findIndex((t) => t.id === target.id);
    if (idx === -1) return { closed: 0 };
    const toClose = tabs.slice(idx + 1).filter((t) => !t.pinned).map((t) => t.id);
    for (const id of toClose) closeTab(id);
    return { closed: toClose.length };
  }

  function toggleMuteTab(tabId, muted) {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab || !tab.view?.webContents || tab.view.webContents.isDestroyed()) return { ok: false, muted: false };
    const wc = tab.view.webContents;
    const nextMuted = typeof muted === "boolean" ? muted : !wc.isAudioMuted();
    wc.setAudioMuted(nextMuted);
    sendTabsState();
    return { ok: true, muted: nextMuted };
  }

  function toggleDevtoolsTab(tabId) {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab || !tab.view?.webContents || tab.view.webContents.isDestroyed() || !hasPage(tab)) return { opened: false };
    const wc = tab.view.webContents;
    if (wc.isDevToolsOpened()) {
      wc.closeDevTools();
      return { opened: false };
    }
    wc.openDevTools({ mode: "detach" });
    return { opened: true };
  }

  handle("browser:tab-pin", (_e, tabId, pinned) => togglePinTab(tabId, pinned));
  handle("browser:tab-reopen-closed", () => reopenClosedTab());
  handle("browser:tab-duplicate", (_e, tabId) => duplicateTab(tabId));
  handle("browser:tab-close-others", (_e, tabId) => closeOtherTabs(tabId));
  handle("browser:tab-close-right", (_e, tabId) => closeRightTabs(tabId));
  handle("browser:tab-mute", (_e, tabId, muted) => toggleMuteTab(tabId, muted));
  handle("browser:toggle-devtools", (_e, tabId) => toggleDevtoolsTab(tabId));
  handle("browser:show-tab-menu", (_e, tabId) => {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab || !currentWindow || currentWindow.isDestroyed()) return;
    const wc = tab.view?.webContents;
    const idx = tabs.findIndex((t) => t.id === tab.id);
    const hasOthers = tabs.some((t) => t.id !== tab.id && !t.pinned);
    const hasRight = idx >= 0 && tabs.slice(idx + 1).some((t) => !t.pinned);
    const isMuted = !!(wc && !wc.isDestroyed() && wc.isAudioMuted());
    const isDevToolsOpen = !!(wc && !wc.isDestroyed() && wc.isDevToolsOpened());
    const template = buildTabMenuTemplate(
      tab,
      {
        hasClosed: closedTabStackForCurrentProfile().length > 0,
        hasOthers,
        hasRight,
        isMuted,
        isDevToolsOpen,
        hasPage: hasPage(tab),
      },
      {
        onTogglePin: () => togglePinTab(tab.id),
        onDuplicate: () => duplicateTab(tab.id),
        onReopenClosed: () => reopenClosedTab(),
        onToggleMute: () => toggleMuteTab(tab.id),
        onReload: () => { if (wc && !wc.isDestroyed()) wc.reload(); },
        onCloseOthers: () => closeOtherTabs(tab.id),
        onCloseRight: () => closeRightTabs(tab.id),
        onClose: () => closeTab(tab.id),
        onToggleDevtools: () => toggleDevtoolsTab(tab.id),
      }
    );
    Menu.buildFromTemplate(template).popup({
      window: currentWindow,
      callback: () => {
        if (currentWindow && !currentWindow.isDestroyed()) {
          try { currentWindow.webContents.focus(); } catch {}
        }
      },
    });
  });

  handle("browser:get-last-session", () => {
    const snap = loadLastSessionSnapshot(currentBrowserDataDir());
    if (snap.dismissed || !snap.entries.length) return [];
    const openUrls = new Set(
      tabs.filter(hasPage).map((t) => comparableUrl(t.deferredUrl || t.initialUrl || t.view.webContents.getURL())).filter(Boolean)
    );
    return snap.entries.filter((item) => !openUrls.has(comparableUrl(item.url)));
  });

  handle("browser:restore-session", () => {
    const snap = loadLastSessionSnapshot(currentBrowserDataDir());
    if (snap.dismissed || !snap.entries.length) return { restored: 0, tabIds: [] };
    const openUrls = new Set(
      tabs.filter(hasPage).map((t) => comparableUrl(t.deferredUrl || t.initialUrl || t.view.webContents.getURL())).filter(Boolean)
    );
    const toOpen = snap.entries.filter((item) => !openUrls.has(comparableUrl(item.url)));
    snap.dismissed = true;
    if (!toOpen.length) return { restored: 0, tabIds: [] };
    const firstBlank = tabs.length === 1 && !hasPage(tabs[0]) && !tabs[0].batchMeta && !tabs[0].pinned ? tabs[0] : null;
    const restoredIds = [];
    let preferredActiveId = null;
    for (let i = 0; i < toOpen.length; i++) {
      const entry = toOpen[i];
      let tab;
      if (i === 0 && firstBlank) {
        tab = firstBlank;
        tab.initialUrl = entry.url;
        tab.pinned = !!entry.pinned;
        tab.view.webContents.loadURL(entry.url);
      } else {
        tab = createTab(entry.url, { activate: false, deferLoad: i >= 2, pinned: !!entry.pinned });
      }
      tab.positionId = entry.positionId || undefined;
      tab.resumeVersionId = entry.resumeVersionId || undefined;
      tab.variantId = entry.variantId || undefined;
      restoredIds.push(tab.id);
      if (entry.active) preferredActiveId = tab.id;
    }
    reorderTabsByPin(tabs);
    switchTab(preferredActiveId || restoredIds[0]);
    scheduleSessionPersist();
    return { restored: restoredIds.length, tabIds: restoredIds };
  });

  handle("browser:dismiss-last-session", () => {
    const snap = loadLastSessionSnapshot(currentBrowserDataDir());
    snap.dismissed = true;
  });

  // ---- Batch Apply Queue 2.0 ----
  handle("browser:batch-reorder", (_e, tabId, direction) => {
    const ok = reorderTabInList(tabs, tabId, direction);
    if (ok) {
      sendTabsState();
      persistBatchQueue(true);
      scheduleSessionPersist();
    }
    return { ok };
  });

  handle("browser:batch-skip", (_e, tabId) => {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab) return { ok: false };
    tab.resumeAfterLogin = null;
    if (fillingTabs.has(tab.id)) stopFillTask(tab.id, "已跳过该岗位", { force: true });
    tab.fillState = {
      ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
      status: "skipped",
      message: "已跳过，稍后可重试",
      updatedAt: Date.now(),
    };
    sendTabsState();
    if (tab.batchMeta) persistBatchQueue(true);
    return { ok: true };
  });

  handle("browser:batch-retry", async (_e, tabId, resumeVersionId, options = {}) => {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab || !tab.view?.webContents || tab.view.webContents.isDestroyed() || !hasPageOrPending(tab)) return null;
    tab.resumeAfterLogin = null;
    ensureTabLoaded(tab);
    const alive = await waitForTabReady(tab, 12000);
    if (!alive || tab.view.webContents.isDestroyed()) return null;
    // Still (or again) on the job's page, e.g. after picking the job from a list: 领航 takes it to the form.
    if (options?.viaJobPage !== false && !fillingTabs.has(tab.id)) {
      const viaJobPage = await batchAutopilotFromJobPage(tab, {
        resumeVersionId: resumeVersionId ?? tab.resumeVersionId,
        variantId: options?.variantId ?? tab.variantId,
        positionId: options?.positionId ?? tab.positionId ?? tab.batchMeta?.positionId,
        modules: options?.modules,
        expandBlocks: options?.expandBlocks,
        saveBlocks: options?.saveBlocks,
        agreeTerms: options?.agreeTerms,
        uploadResume: options?.uploadResume,
        uploadAttachments: options?.uploadAttachments,
        aiMode: options?.aiMode,
      }, () => true);
      if (viaJobPage) return tab.lastStatus || null;
    }
    return runAutofillOnTab(tab, resumeVersionId ?? tab.resumeVersionId, {
      ...(options || {}),
      aiMode: options?.aiMode === "fill" || options?.aiMode === "off" || options?.aiMode === "cache" ? options.aiMode : "cache",
      forceRefill: true,
      allowBackground: activeId !== tab.id,
      variantId: options?.variantId ?? tab.variantId,
      positionId: options?.positionId ?? tab.positionId ?? tab.batchMeta?.positionId,
    });
  });

  handle("browser:batch-next-ready", () => {
    const { tab: next, remainingReady } = findNextReadyTab(tabs, activeId);
    if (!next) return { switched: false, tabId: null, remainingReady: 0 };
    if (next.id !== activeId) switchTab(next.id);
    return { switched: true, tabId: next.id, remainingReady };
  });

  handle("browser:remember-field", async (_e, payload) => {
    if (!payload || typeof payload !== "object") throw new Error("参数无效");
    const tab = (typeof payload.tabId === "number" ? tabs.find((t) => t.id === payload.tabId) : null) || activeTab();
    const pageUrl = typeof payload.pageUrl === "string" && payload.pageUrl
      ? payload.pageUrl
      : (tab && tab.view?.webContents && !tab.view.webContents.isDestroyed() ? tab.view.webContents.getURL() : "");
    let host = typeof payload.host === "string" ? payload.host : "";
    if (!host && pageUrl) {
      try { host = new URL(pageUrl).hostname; } catch {}
    }
    const res = await fetch(`http://localhost:${port}/api/desktop-browser/remember-field`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        label: String(payload.label || "").slice(0, 200),
        value: String(payload.value || "").trim().slice(0, 2000),
        mappingKey: String(payload.mappingKey || "").slice(0, 400),
        fieldId: String(payload.fieldId || "").slice(0, 160),
        host,
        pageUrl,
        crossSite: Boolean(payload.crossSite),
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || "记住字段失败");
    return body;
  });
  handle("browser:navigate", (_e, url) => {
    const target = normalizeUrl(url);
    const tab = activeTab();
    if (tab) {
      if (!hasPage(tab) && target !== "about:blank") tab.initialUrl = target;
      tab.view.webContents.loadURL(target);
    } else {
      createTab(url);
    }
  });
  handle("browser:open-url", (_e, url, options = {}) => {
    const target = normalizeUrl(url);
    const targetKey = comparableUrl(target);
    const live = tabs.filter((t) => t.view.webContents && !t.view.webContents.isDestroyed());
    const existing = targetKey
      ? live.find((t) => comparableUrl(t.view.webContents.getURL()) === targetKey || comparableUrl(t.initialUrl) === targetKey)
      : null;
    if (existing) {
      if (typeof options?.positionId === "string" && options.positionId) existing.positionId = options.positionId;
      if (typeof options?.resumeVersionId === "string" && options.resumeVersionId) existing.resumeVersionId = options.resumeVersionId;
      if (typeof options?.variantId === "string" && options.variantId) existing.variantId = options.variantId;
      if (activeId !== existing.id) switchTab(existing.id);
      else sendTabsState();
      return { tabId: existing.id, reused: true };
    }
    const cur = activeTab();
    const blank = cur && !hasPage(cur) && !cur.batchMeta ? cur : (live.length === 1 && !hasPage(live[0]) && !live[0].batchMeta ? live[0] : null);
    let tab;
    if (blank) {
      tab = blank;
      tab.initialUrl = target !== "about:blank" ? target : null;
      tab.view.webContents.loadURL(target);
      if (activeId !== tab.id) switchTab(tab.id);
    } else {
      tab = createTab(target, { activate: true });
    }
    if (typeof options?.positionId === "string" && options.positionId) tab.positionId = options.positionId;
    if (typeof options?.resumeVersionId === "string" && options.resumeVersionId) tab.resumeVersionId = options.resumeVersionId;
    if (typeof options?.variantId === "string" && options.variantId) tab.variantId = options.variantId;
    sendTabsState();
    return { tabId: tab.id, reused: false };
  });
  handle("browser:back", () => withActive((wc) => wc.navigationHistory.canGoBack() && wc.navigationHistory.goBack()));
  handle("browser:forward", () => withActive((wc) => wc.navigationHistory.canGoForward() && wc.navigationHistory.goForward()));
  handle("browser:reload", () => withActive((wc) => wc.reload()));
  handle("browser:stop", () => withActive((wc) => wc.stop()));
  handle("browser:zoom-in", () =>
    withActive((wc) => {
      wc.setZoomFactor(Math.min(wc.getZoomFactor() + ZOOM_STEP, ZOOM_MAX));
      sendTabsState();
    })
  );
  handle("browser:zoom-out", () =>
    withActive((wc) => {
      wc.setZoomFactor(Math.max(wc.getZoomFactor() - ZOOM_STEP, ZOOM_MIN));
      sendTabsState();
    })
  );
  handle("browser:zoom-reset", () =>
    withActive((wc) => {
      wc.setZoomFactor(1);
      sendTabsState();
    })
  );
  handle("browser:open-external", () => withActive((wc) => openSafeExternalUrl(wc.getURL())));
  handle("browser:copy-url", () => withActive((wc) => clipboard.writeText(wc.getURL())));
  // Copy buttons in the App's panels: the page view has the focus, so the
  // renderer's navigator.clipboard is refused there.
  handle("browser:copy-text", (_e, text) => {
    if (typeof text !== "string" || text.length > 200000) throw new Error("复制的内容不对");
    clipboard.writeText(text);
  });
  handle("browser:history", () => readHistory());
  handle("browser:clear-history", () => {
    fs.rmSync(historyFile(), { force: true });
  });
  handle("browser:show-download", (_e, file) => shell.showItemInFolder(file));
  // Logging out of every 网申 site at once — for switching accounts, or
  // just not leaving a term's worth of sessions lying around.
  handle("browser:clear-site-data", async () => {
    const curSession = session.fromPartition(currentPartition());
    await curSession.clearStorageData();
    if (typeof curSession.clearCache === "function") await curSession.clearCache();
    for (const t of tabs) t.view.webContents.reload();
  });

  // ---- saved passwords ----
  // From the pages (browser-guest-preload.js): only a tab's own frames and
  // its pop-ups are listened to; the site is taken from the frame that
  // sent it, never from what the page says.
  ipcMain.on("browser-guest:login", (event, payload) => {
    const tab = tabForSender(event.sender);
    const frameUrl = event.senderFrame && event.senderFrame.url;
    const realm = frameUrl ? loginRealm(frameUrl) : null;
    if (!tab || !realm || !payload || typeof payload !== "object") return;
    const username = typeof payload.username === "string" ? payload.username.trim().slice(0, 200) : "";
    const password = typeof payload.password === "string" ? payload.password.slice(0, 500) : "";
    if (!password) return;
    try {
      const store = logins();
      if (store.isNever(realm)) return;
      if (username) store.rememberId(realm, username);
      const status = store.status(realm, username, password);
      if (status === "same") return;
      // The same account and password kept for another company of this platform:
      // the applicant already said yes to keeping it, so this company gets it too.
      if (status === "new" && store.keptNearby(realm, username, password)) {
        store.save(realm, username, password);
        sendLoginState(tab, { site: realmLabel(realm), realm, accounts: store.forRealm(realm).map(({ id, username: name }) => ({ id, username: name })), nearby: [], filled: null });
        return;
      }
      pendingLogins.set(tab.id, { realm, username, password, at: Date.now() });
      send("browser:login-offer", { tabId: tab.id, site: realmLabel(realm), username, update: status === "changed" });
    } catch (error) {
      console.error("[saved-logins] could not check a login", error.message);
    }
  });
  // A file the applicant picked or dropped on a 网申 page: name and size only,
  // for telling which 简历版本 went out. 一键填写's own upload fires the same
  // change event a moment later — it is already noted, with its version.
  ipcMain.on("browser-guest:files", (event, files) => {
    const tab = tabForSender(event.sender);
    if (!tab || !Array.isArray(files)) return;
    const now = Date.now();
    const last = (tab.resumeUploads || [])[0];
    if (last && last.by === "autofill" && now - last.at < 8000) return;
    const resume = files.slice(0, 5)
      .map((file) => ({ name: typeof file?.name === "string" ? file.name.slice(0, 200) : "", size: Number(file?.size) || 0 }))
      .find((file) => file.name && file.size > 0 && /\.(?:pdf|docx?)$/i.test(file.name));
    if (!resume) return;
    tab.resumeUploads = [{ by: "page", at: now, name: resume.name, size: resume.size, url: tab.view.webContents.getURL().slice(0, 2000) }, ...(tab.resumeUploads || [])].slice(0, 8);
  });
  // The form as it was sent (browser-guest-preload.js), each step of it: on the
  // 投递成功 page the form is gone, and 记为已投递 needs its job and answers.
  // The same page sent again (a failed submit, 下一步 twice) replaces its reading.
  ipcMain.on("browser-guest:form-sent", async (event, payload) => {
    const tab = tabForSender(event.sender);
    if (!tab || !payload || !Array.isArray(payload.fields)) return;
    void flushTabCorrectionsHandler?.(tab, "form-sent");
    const now = Date.now();
    // A real send (not 下一步 / 保存), form or not: one-click 投递 buttons have none.
    // It's a new 网申, so a success message like the last one counts again.
    if (payload.final === true) {
      tab.lastSendAt = now;
      submittedSignatures.delete(tab.id);
    }
    const quick = payload.fields.slice(0, 250)
      .map((field) => ({ label: typeof field?.label === "string" ? field.label.slice(0, 200) : "", value: typeof field?.value === "string" ? field.value.slice(0, 5000) : "" }))
      .filter((field) => field.label && field.value);
    const wc = tab.view.webContents;
    const url = wc.getURL().slice(0, 2000);
    const remember = (fields) => {
      if (fields.length < 3) return;
      tab.sentForms = [{ url, fields, at: now }, ...(tab.sentForms || []).filter((step) => step.url !== url && now - step.at < 3 * 3600_000)].slice(0, 8);
    };
    // The page's own quick copy first: it was read before the click could change anything.
    remember(quick);
    // Then the engine's reading, which also knows component dropdowns and date
    // pickers. It runs at once, normally before a submit's navigation completes;
    // if the page has moved on by then, the quick copy stands.
    const read = [];
    for (const frame of allFrames(wc)) {
      const answers = await frame.executeJavaScript(`(${readFormAnswers.toString()})(${scanPageFields.toString()})`).catch(() => null);
      if (Array.isArray(answers)) read.push(...answers);
    }
    if (wc.isDestroyed() || wc.getURL().slice(0, 2000) !== url || !read.length) return;
    // What only the quick copy has (fields the engine skips), unless it's the same answer under another label.
    const labels = new Set(read.map((field) => field.label));
    const values = new Set(read.map((field) => field.value));
    remember([...read, ...quick.filter((field) => !labels.has(field.label) && !values.has(field.value))].slice(0, 250));
  });
  // A brief 投递成功 toast seen right after a send, over a page still showing its form.
  ipcMain.on("browser-guest:success-seen", (event, payload) => {
    const tab = tabForSender(event.sender);
    const evidence = typeof payload?.evidence === "string" ? payload.evidence.slice(0, 40) : "";
    if (!tab || !evidence || justRecorded(tab)) return;
    const wc = tab.view.webContents;
    const signature = `${wc.getURL()}|${evidence}`;
    if (submittedSignatures.get(tab.id) === signature) return;
    submittedSignatures.set(tab.id, signature);
    if (!tab.historyMark?.recorded || tab.lastSendAt > tab.historyMark.at) markHistory(tab, false);
    send("browser:application-submitted", { tabId: tab.id, url: wc.getURL(), title: wc.getTitle(), evidence });
  });
  // Recorded: this application's form, JD and send are spoken for, and the next
  // one in this tab starts clean. 撤销 brings them back, to record it again.
  handle("browser:application-recorded", (_e, undone, tabId) => {
    const tab = (tabId != null ? tabs.find((t) => t.id === tabId) : null) || activeTab();
    if (!tab) return;
    if (undone) {
      if (tab.recordedState) Object.assign(tab, tab.recordedState, { lastSendAt: null });
      tab.recordedState = null;
      tab.recordedAt = null;
      if (tab.fillState) tab.fillState = { ...tab.fillState, status: "ready", updatedAt: Date.now() };
      sendTabsState();
      if (tab.batchMeta) persistBatchQueue(true);
      return;
    }
    tab.recordedAt = Date.now();
    tab.recordedState = { sentForms: tab.sentForms, jdPage: tab.jdPage, historyMark: tab.historyMark, positionId: tab.positionId };
    const nav = tab.view.webContents.navigationHistory;
    tab.historyMark = recordedMark(tab.historyMark, tab.lastSendAt, nav.getAllEntries(), nav.getActiveIndex());
    // The job linked for that 网申 is done; the next one in this tab is another job.
    tab.positionId = undefined;
    tab.sentForms = [];
    tab.jdPage = null;
    tab.lastSendAt = null;
    tab.fillState = { ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }), status: "recorded", updatedAt: Date.now() };
    sendTabsState();
    if (tab.batchMeta) persistBatchQueue(true);
  });
  ipcMain.on("browser-guest:login-form", async (event) => {
    const tab = tabForSender(event.sender);
    const frame = event.senderFrame;
    const realm = frame ? loginRealm(frame.url) : null;
    if (!tab || !realm) return;
    try {
      const store = logins();
      const accounts = store.forRealm(realm).map(({ id, username }) => ({ id, username }));
      const nearby = store.nearby(realm).map(({ id, username, site }) => ({ id, username, site }));
      let filled = null;
      let filledFrom = null;
      // One kept account for this site and an empty form: fill it, like Chrome.
      // None here, but one account kept at the platform's other companies
      // (two companies both on 北森): that one, said where it came from.
      const login = !autoFillAllowed(frame.url) ? null
        : accounts.length === 1 ? store.get(accounts[0].id)
          : !accounts.length ? store.onlyNearby(realm) : null;
      if (login) {
        const result = await frame.executeJavaScript(`(${fillLoginFields.toString()})(${JSON.stringify(login.username)}, ${JSON.stringify(login.password)}, false)`).catch(() => null);
        if (result && result.filled) {
          filled = login.username;
          if (login.realm !== realm) filledFrom = login.site;
          store.touch(login.id);
        }
      }
      // Like Chrome, the key icon only shows when there is something to fill.
      sendLoginState(tab, accounts.length || nearby.length ? { site: realmLabel(realm), realm, accounts, nearby, filled, filledFrom } : null);
    } catch (error) {
      console.error("[saved-logins] could not offer a login", error.message);
    }
  });
  handle("browser:login-state", (_e, tabId) => loginStates.get(tabId) || null);
  // 获取验证码 / 登录 clicked with a 手机号 or 邮箱 typed: kept for this site.
  ipcMain.on("browser-guest:login-id", (event, payload) => {
    const tab = tabForSender(event.sender);
    const frame = event.senderFrame;
    const realm = frame ? loginRealm(frame.url) : null;
    const value = typeof payload?.value === "string" ? payload.value.trim().slice(0, 80) : "";
    const boxKind = typeof payload?.kind === "string" ? payload.kind : "";
    if (!tab || !realm || !value) return;
    const kind = loginIdKind(value.replace(/^\+86[-\s]?(?=1\d{10}$)/, ""));
    const fits = boxKind === "phone" ? kind === "phone" : boxKind === "email" ? kind === "email" : boxKind === "either" ? kind === "phone" || kind === "email" : boxKind === "account" ? !!kind : false;
    if (!fits) return;
    try {
      logins().rememberId(realm, value);
    } catch (error) {
      console.error("[saved-logins] could not keep a login name", error.message);
    }
  });
  // An empty login box asking for a 手机号 / 邮箱: the one last used here (or at
  // another company of the same platform), else 网申资料's on a recruiting site.
  ipcMain.on("browser-guest:login-id-form", async (event, payload) => {
    const tab = tabForSender(event.sender);
    const frame = event.senderFrame;
    const realm = frame ? loginRealm(frame.url) : null;
    if (!tab || !frame || !realm || !autoFillAllowed(frame.url)) return;
    const kinds = (Array.isArray(payload?.kinds) ? payload.kinds : []).filter((kind) => ["phone", "email", "either", "account"].includes(kind)).slice(0, 4);
    if (!kinds.length) return;
    try {
      const store = logins();
      if (!store.idsEnabled() || store.isNever(realm)) return;
      // A kept password account fills this form itself, name and password together.
      if (payload.hasPassword && (store.forRealm(realm).length || store.onlyNearby(realm))) return;
      for (const kind of kinds) {
        let value = store.idFor(realm, kind === "either" ? "account" : kind)?.value || null;
        if (value && kind === "either" && !["phone", "email"].includes(loginIdKind(value))) value = null;
        if (!value && kind !== "account" && profileFallbackAllowed(frame.url, tab)) value = await profileContact(kind === "email" ? "email" : "phone", frame.url);
        if (!value || frame.isDestroyed?.()) continue;
        await frame.executeJavaScript(`(${fillLoginIdentifier.toString()})(${JSON.stringify(value)}, ${JSON.stringify(kind)})`).catch(() => null);
      }
    } catch (error) {
      console.error("[saved-logins] could not fill a login name", error.message);
    }
  });
  handle("browser:login-ids", () => {
    const store = logins();
    return { enabled: store.idsEnabled(), ids: store.idList() };
  });
  handle("browser:login-id-delete", (_e, id) => ({ ok: typeof id === "string" && logins().removeId(id) }));
  handle("browser:login-ids-enabled", (_e, enabled) => {
    logins().setIdsEnabled(enabled !== false);
    return { enabled: logins().idsEnabled() };
  });
  ipcMain.on("browser-guest:otp-form", (event, payload) => {
    const tab = tabForSender(event.sender);
    if (!tab) return;
    if (payload && payload.visible) {
      const next = { visible: true, emailLikely: !!payload.emailLikely };
      if (payload.otpKind === "sms" || payload.otpKind === "email" || payload.otpKind === "unknown") {
        next.otpKind = payload.otpKind;
      }
      sendOtpState(tab, next);
    } else if (otpStates.has(tab.id)) {
      sendOtpState(tab, null);
    }
  });
  ipcMain.on("browser-guest:inspector-action", async (event, payload) => {
    const tab = tabForSender(event.sender);
    if (!tab || !payload || typeof payload !== "object") return;
    // Per-tab secret nonce prevents arbitrary web scripts from spoofing HUD actions.
    if (!tab.inspectorNonce || typeof payload.nonce !== "string" || payload.nonce !== tab.inspectorNonce) return;
    const action = String(payload.action || "");
    if (!["undo-field", "remember-field", "ask-xiaoou"].includes(action)) return;
    const fieldId = String(payload.fieldId || "").slice(0, 160);
    const label = String(payload.label || "").slice(0, 200);
    const mappingKey = String(payload.mappingKey || "").slice(0, 400);
    const value = String(payload.value || "").trim().slice(0, 2000);
    const crossSite = Boolean(payload.crossSite);
    const isChoice = Boolean(payload.isChoice);
    const pageUrl = tab.view?.webContents && !tab.view.webContents.isDestroyed() ? tab.view.webContents.getURL().slice(0, 2000) : "";
    const source = String(payload.source || "").slice(0, 40);
    const confidence = String(payload.confidence || "").slice(0, 20);
    if (action === "undo-field" && fieldId && !tab.view.webContents.isDestroyed()) {
      let undone = false;
      for (const frame of allFrames(tab.view.webContents)) {
        const res = await frame.executeJavaScript(`(${undoSingleField.toString()})(${JSON.stringify(fieldId)})`).catch(() => null);
        if (res && res.undone) { undone = true; break; }
      }
      send("browser:inspector-action", { tabId: tab.id, action, fieldId, mappingKey, label, value, crossSite, isChoice, pageUrl, source, confidence, undone });
      return;
    }
    send("browser:inspector-action", { tabId: tab.id, action, fieldId, mappingKey, label, value, crossSite, isChoice, pageUrl, source, confidence });
  });
  handle("browser:otp-state", (_e, tabId) => otpStates.get(tabId ?? activeId) || null);
  handle("browser:fill-otp", async (_e, code, tabId) => {
    const target = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!target) return { filled: false, message: "没有打开的页面" };
    const clean = typeof code === "string" ? code.trim().slice(0, 16) : "";
    if (!clean) return { filled: false, message: "验证码不能为空" };
    for (const frame of allFrames(target.view.webContents)) {
      const res = await frame.executeJavaScript(`(${fillOtpInPage.toString()})(${JSON.stringify(clean)})`).catch(() => null);
      if (res && res.filled) {
        sendOtpState(target, null);
        return { filled: true, segmented: !!res.segmented };
      }
    }
    return { filled: false, message: "当前页面没找到验证码输入框，已将验证码复制到剪贴板，请直接粘贴" };
  });
  handle("browser:login-save", (_e, tabId) => {
    const pending = pendingLogins.get(tabId);
    if (!pending || Date.now() - pending.at > 10 * 60 * 1000) {
      pendingLogins.delete(tabId);
      return { ok: false, message: "这次登录的信息已过期，请重新登录后再保存" };
    }
    pendingLogins.delete(tabId);
    logins().save(pending.realm, pending.username, pending.password);
    const tab = tabs.find((t) => t.id === tabId);
    if (tab) {
      const store = logins();
      sendLoginState(tab, { site: realmLabel(pending.realm), realm: pending.realm, accounts: store.forRealm(pending.realm).map(({ id, username }) => ({ id, username })), nearby: [], filled: null });
    }
    return { ok: true, site: realmLabel(pending.realm) };
  });
  handle("browser:login-dismiss", (_e, tabId) => {
    pendingLogins.delete(tabId);
  });
  handle("browser:login-never", (_e, tabId) => {
    const pending = pendingLogins.get(tabId);
    pendingLogins.delete(tabId);
    if (pending) logins().addNever(pending.realm);
    return { ok: !!pending };
  });
  // The applicant picked an account from the key icon: fill it on this
  // tab's login form of that site (or the same host, for 「其他账号」).
  handle("browser:login-fill", async (_e, tabId, loginId) => {
    const tab = tabs.find((t) => t.id === tabId);
    const login = typeof loginId === "string" ? logins().get(loginId) : null;
    if (!tab || !login) return { ok: false, message: "这个账号已经删除了" };
    const frames = await loginFramesFor(tab, login.realm, true);
    for (const frame of frames) {
      const result = await frame.executeJavaScript(`(${fillLoginFields.toString()})(${JSON.stringify(login.username)}, ${JSON.stringify(login.password)}, true)`).catch(() => null);
      if (result && result.filled) {
        logins().touch(login.id);
        return { ok: true, username: login.username };
      }
    }
    return { ok: false, message: "这页没有找到这个网站的登录框" };
  });
  handle("browser:logins", () => {
    const store = logins();
    return { logins: store.list(), never: store.neverList() };
  });
  // Showing a kept password asks for the Mac's Touch ID first where there is
  // one, as Chrome asks for the system password.
  handle("browser:login-reveal", async (_e, id) => {
    const login = typeof id === "string" ? logins().get(id) : null;
    if (!login) return { ok: false, message: "这个账号已经删除了" };
    const { systemPreferences } = require("electron");
    if (process.platform === "darwin" && process.env.CAREERPLATFORM_TEST_MODE !== "1" && systemPreferences.canPromptTouchID()) {
      try {
        await systemPreferences.promptTouchID(`查看 ${login.site} 保存的密码`);
      } catch {
        return { ok: false, message: "没有通过验证，密码未显示" };
      }
    }
    return { ok: true, password: login.password };
  });
  handle("browser:login-copy", (_e, id) => {
    const login = typeof id === "string" ? logins().get(id) : null;
    if (!login) return { ok: false, message: "这个账号已经删除了" };
    clipboard.writeText(login.password);
    // Not left on the clipboard for long.
    setTimeout(() => { if (clipboard.readText() === login.password) clipboard.writeText(""); }, 60 * 1000);
    return { ok: true };
  });
  handle("browser:login-delete", (_e, id) => {
    const removed = typeof id === "string" && logins().remove(id);
    for (const [tabId, state] of loginStates) {
      if (state && state.accounts.some((account) => account.id === id)) {
        const tab = tabs.find((t) => t.id === tabId);
        if (tab) sendLoginState(tab, { ...state, accounts: state.accounts.filter((account) => account.id !== id), filled: null });
      }
    }
    return { ok: removed };
  });
  handle("browser:login-never-remove", (_e, realm) => {
    if (typeof realm === "string") logins().removeNever(realm);
  });

  // ---- find in page ----
  handle("browser:find", async (_e, { text, forward = true, findNext = false }) => {
    const tab = activeTab();
    if (!tab) return { active: 0, total: 0 };
    const result = await tab.view.webContents
      .executeJavaScript(`(${findInPageText.toString()})(${JSON.stringify(text)}, ${!!forward}, ${!findNext})`)
      .catch(() => ({ active: 0, total: 0 }));
    send("browser:find-result", { tabId: tab.id, active: result.active, total: result.total });
    return result;
  });
  handle("browser:find-stop", () =>
    withActive((wc) => wc.executeJavaScript(`(${findInPageText.toString()})("", true, true)`).catch(() => {}))
  );

  handle("browser:set-bounds", (e, rect) => {
    if (!rect) {
      lastBounds = null;
      detach();
      return;
    }
    // The page measures in CSS pixels; the window places views in its own.
    // They differ by the app's zoom (⌘+/⌘−, or fitting a narrow window).
    const zoom = e.sender.getZoomFactor() || 1;
    const safeBounds = normalizeSafeBounds(rect, zoom);
    if (!safeBounds) {
      lastBounds = null;
      detach();
      return;
    }
    lastBounds = safeBounds;
    const tab = activeTab() || createTab("about:blank");
    attach(tab);
  });

  handle("browser:capture-page", async () => {
    const tab = activeTab();
    if (!tab) return { url: "", title: "", text: "" };
    const wc = tab.view.webContents;
    const text = await wc.executeJavaScript(`(${capturePageText.toString()})()`);
    return { url: wc.getURL(), title: wc.getTitle(), text };
  });

  // Full-page-visible screenshot of the current tab as a PNG data URL —
  // the renderer posts it to the Next server to file as an attachment
  // (投递成功页 proof, 测评 instructions).
  // 导出表单结构: one self-contained HTML file in Downloads with each frame's
  // redacted DOM plus how the matcher classified every field — enough to
  // rebuild the page as a fixture without anyone's personal details.
  handle("browser:export-form-structure", async () => {
    const tab = activeTab();
    if (!tab) throw new Error("没有打开的页面");
    const wc = tab.view.webContents;
    const pageUrl = wc.getURL();
    const profileRes = await fetch(`http://localhost:${port}/api/desktop-browser/profile?contextKey=${encodeURIComponent(portalContext(pageUrl))}&url=${encodeURIComponent(pageUrl)}`);
    const profile = profileRes.ok ? await profileRes.json() : {};
    const secrets = profileSecrets(profile);
    const { fields } = await scanAllFrames(wc);
    const rowIndexes = new Map();
    const scan = fields.map((field) => {
      const repeat = resolveRepeatField(field, rowIndexes);
      return { id: field.id, tag: field.tag, type: field.type, label: field.label, placeholder: field.placeholder, name: field.name, section: field.section, options: field.options, hasValue: field.hasValue, matched: repeat ? `${repeat.group}:${repeat.kind}#${repeat.row}${repeat.degreeHint ? ` 学历层级${repeat.degreeHint}` : ""}` : null };
    });
    const frames = [];
    for (const frame of allFrames(wc)) {
      const snapshot = await frame.executeJavaScript(`(${snapshotFormStructure.toString()})(${JSON.stringify(secrets)})`).catch(() => null);
      if (snapshot && snapshot.html.trim()) frames.push(snapshot);
    }
    const scrub = (text) => secrets.reduce((out, needle) => out.split(needle).join("[已隐藏]"), String(text || ""));
    const safeJson = scrub(JSON.stringify({ exportedAt: new Date().toISOString(), page: new URL(pageUrl).origin + new URL(pageUrl).pathname, fields: scan }, null, 2)).replace(/</g, "\\u003c");
    const html = `<!doctype html>\n<html lang="zh-CN"><head><meta charset="utf-8"><title>表单结构 · ${scrub(wc.getTitle()).replace(/</g, "&lt;")}</title></head><body>\n` +
      `<!-- 求职罗盘导出的网申表单结构：已去掉填写内容、个人资料、链接和图片，可放心发给开发者排查填写问题。 -->\n` +
      `<script type="application/json" id="cp-scan">${safeJson}</script>\n` +
      frames.map((frame, index) => `<section data-frame="${index}" data-url="${frame.url.replace(/"/g, "&quot;")}">\n${frame.html}\n</section>`).join("\n") +
      "\n</body></html>\n";
    const host = new URL(pageUrl).hostname.replace(/[^\w.-]/g, "_");
    const stamp = new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-");
    const file = path.join(app.getPath("downloads"), `网申表单结构-${host}-${stamp}.html`);
    fs.writeFileSync(file, html, "utf8");
    shell.showItemInFolder(file);
    return { path: file, fields: scan.length, frames: frames.length };
  });

  // 定制简历 export. The page is our own escaped template, but it is still
  // rendered with JavaScript off in a throwaway hidden window, then printed
  // to A4 PDF (or written as a Word-readable .doc) into Downloads.
  handle("browser:export-document", async (_e, { format, html, fileName }) => {
    if (!["pdf", "doc", "png"].includes(format)) throw new Error("不支持的导出格式");
    if (typeof html !== "string" || html.length > 2000000) throw new Error("导出内容过大");
    const base = safeDownloadFilename(String(fileName || "定制简历").replace(/[\\/:*?"<>|]+/g, " ").trim().slice(0, 80) || "定制简历");
    const file = path.join(app.getPath("downloads"), `${base}.${format}`);
    if (format === "doc") {
      fs.writeFileSync(file, html, "utf8");
    } else if (format === "png") {
      // 战绩卡: a fixed 420×746 page, zoomed so the picture is sharp on any
      // screen, then saved at one width whatever the display's density.
      const win = new BrowserWindow({ show: false, useContentSize: true, width: 1050, height: 1865, webPreferences: { javascript: false, sandbox: true, partition: "cp-document-export", zoomFactor: 2.5 } });
      try {
        await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        await new Promise((resolve) => setTimeout(resolve, 250));
        const shot = await win.webContents.capturePage();
        const { width } = shot.getSize();
        fs.writeFileSync(file, (width === 1080 ? shot : shot.resize({ width: 1080, quality: "best" })).toPNG());
      } finally {
        win.destroy();
      }
    } else {
      const win = new BrowserWindow({ show: false, width: 900, height: 1200, webPreferences: { javascript: false, sandbox: true, partition: "cp-document-export" } });
      try {
        await win.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        const pdf = await win.webContents.printToPDF({ pageSize: "A4", printBackground: true, preferCSSPageSize: true });
        fs.writeFileSync(file, pdf);
      } finally {
        win.destroy();
      }
    }
    shell.showItemInFolder(file);
    return { path: file };
  });

  // Settings → 浏览器插件: put an unpacked copy of the extension in a stable,
  // visible folder Chrome can keep loading across app updates, and show it,
  // for chrome://extensions → 加载已解压的扩展程序.
  async function fillSingleFieldByLabel(tab, label, value, overwrite = false, preScanned = null, { section = "", modules = null, profile = null } = {}) {
    const wc = tab.view.webContents;
    const { fields, frameById } = preScanned || (await scanAllFrames(wc));
    const norm = (text) => String(text || "").normalize("NFKC").replace(/[\s*＊:：?？。.，,、（）()「」“”"'【】\[\]]/g, "").toLowerCase();
    // 小欧 may write 「实习经历 · 描述」 as one label: the part before the dot is the section.
    const dotted = String(label).split(/\s*[·•]\s*/);
    const wantSection = norm(section || (dotted.length > 1 ? dotted.slice(0, -1).join("") : ""));
    const want = norm(dotted.length > 1 ? dotted[dotted.length - 1] : label);
    // Modules left out of 填写范围 stay untouched, whoever drafted the answer.
    const allowed = Array.isArray(modules) && modules.length ? new Set(modules) : null;
    const ownerOnly = nonDegreeFieldIds(fields, profile);
    const boxes = fields.filter((field) => field.type !== "file" && field.type !== "password" && !ownerOnly.has(field.id) && (!allowed || allowed.has(fieldModule(field))));
    const matchesExact = boxes.filter((item) => norm(item.label) === want);
    const matchesLabel = matchesExact.length
      ? matchesExact
      : boxes.filter((item) => {
          const own = norm(item.label);
          return own.length >= 2 && (own.includes(want.slice(0, 24)) || want.includes(own));
        });
    // 实习、项目、获奖 all have a 「描述」: the box under the named section wins.
    const inSection = wantSection ? matchesLabel.filter((item) => { const own = norm(item.section); return own && (own.includes(wantSection) || wantSection.includes(own)); }) : [];
    const matchesFuzzy = inSection.length ? inSection : matchesLabel;
    // Prefer an unfilled matching field first so multi-entry sections don't collide blindly;
    // when explicitly overwriting (e.g. fixing a validation error or editing a filled box), prefer the filled one.
    const field = overwrite
      ? (matchesFuzzy.find((item) => item.hasValue) || matchesFuzzy[0])
      : (matchesFuzzy.find((item) => !item.hasValue) || matchesFuzzy[0]);
    if (!field) return { ok: false, reason: allowed && fields.some((item) => norm(item.label) === want) ? "这一栏不在你勾选的填写范围里，已跳过" : "没在页面上找到这一栏，可能换页了；可以复制后自己粘贴" };
    if (field.hasValue && !overwrite) return { ok: false, needsConfirm: true };
    const frame = frameById.get(field.id);
    if (field.hasValue && field.tag !== "custom-select" && field.tag !== "radio" && field.tag !== "select") {
      await frame.executeJavaScript(`(() => { const el = document.querySelector('[data-cp-fill-id="${field.id}"]'); if (!el) return; el.removeAttribute("data-cp-user-edited"); const setter = Object.getOwnPropertyDescriptor(el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, "value"); if (setter && "value" in el) { setter.set.call(el, ""); el.dispatchEvent(new Event("input", { bubbles: true })); } else if (el.isContentEditable) { el.textContent = ""; } })()`).catch(() => {});
    }
    const pair = {
      id: field.id,
      value,
      source: "ai",
      label: field.label,
      tag: field.tag,
      type: field.type,
      options: field.options,
      retry: overwrite,
      forceOverwrite: overwrite,
    };
    let ok = false;
    if (field.tag === "custom-select") {
      const customRes = await frame.executeJavaScript(`(${fillCustomSelects.toString()})(${JSON.stringify([pair])})`).catch(() => null);
      ok = !!customRes?.filled?.includes(field.id);
    }
    if (!ok) {
      const result = await frame.executeJavaScript(`(${fillFields.toString()})(${JSON.stringify([pair])})`).catch(() => null);
      ok = !!result?.filled?.includes(field.id);
    }
    if (ok) field.hasValue = true;
    await frame.executeJavaScript(`(${focusFormField.toString()})(${JSON.stringify(field.id)})`).catch(() => {});
    const contextKey = tab.positionId ? `job:v1:${tab.positionId}` : portalContext(tab.archiveUrl || wc.getURL());
    return {
      ok,
      tag: field.tag,
      label: field.label || label,
      section: field.section || undefined,
      contextKey,
      reason: ok ? undefined : "这一栏没填进去，可以复制后自己粘贴",
    };
  }

  // 小欧's 「填进这一栏」: one drafted answer into the page box with that
  // question. A box already holding text is only replaced when asked.
  handle("browser:fill-field", async (_e, label, value, overwrite = false, section = "") => {
    const tab = activeTab();
    if (!tab) throw new Error("先打开网申页面");
    if (typeof label !== "string" || typeof value !== "string" || !value.trim() || value.length > 20000) throw new Error("回答内容不对");
    return fillSingleFieldByLabel(tab, label, value, overwrite, null, { section: typeof section === "string" ? section.slice(0, 80) : "" });
  });

  // Batch fill drafted fields proposed by 小欧 (textboxes, selects, dates, essays).
  handle("browser:fill-fields", async (_e, items, options = {}) => {
    const tab = activeTab();
    if (!tab) throw new Error("先打开网申页面");
    if (!Array.isArray(items) || !items.length) return { filled: [], skipped: [] };
    const wc = tab.view.webContents;
    const contextKey = tab.positionId ? `job:v1:${tab.positionId}` : portalContext(tab.archiveUrl || wc.getURL());
    let scan = await scanAllFrames(wc);
    // 一批补填只认栏目名，会把「学硕」「论文：无」写进交流 / 暑校那一段；要知道每一段是哪条经历才能避开。
    const profile = await fetchTabProfileForRepair(tab, {}, null);
    const filled = [];
    const skipped = [];
    for (const raw of items.slice(0, 50)) {
      const label = typeof raw?.label === "string" ? raw.label.trim() : "";
      const value = typeof raw?.value === "string" ? raw.value.trim() : "";
      if (!label || !value || value.length > 20000) continue;
      const modules = Array.isArray(options?.modules) ? options.modules.filter((id) => typeof id === "string").slice(0, 20) : null;
      const where = { section: typeof raw?.section === "string" ? raw.section.slice(0, 80) : "", modules, profile };
      const itemOverwrite = !!(raw?.overwrite ?? options?.overwrite);
      let res = await fillSingleFieldByLabel(tab, label, value, itemOverwrite, scan, where);
      // Another scan (自动填每一页 right after 领航 stopped) renumbers the boxes: look again once.
      if (!res.ok && !res.needsConfirm) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        scan = await scanAllFrames(wc);
        res = await fillSingleFieldByLabel(tab, label, value, itemOverwrite, scan, where);
      }
      if (res.ok) {
        filled.push({ label: res.label || label, value, section: res.section });
        // Only dropdown/radio choices can mount dependent fields — avoid rescanning the whole page after plain textboxes.
        if (res.tag === "custom-select" || res.tag === "select" || res.tag === "radio") {
          scan = await scanAllFrames(wc);
        }
      } else {
        skipped.push({ label, reason: res.needsConfirm ? "这一栏已有内容" : res.reason || "未填进去", needsConfirm: !!res.needsConfirm });
      }
    }
    return { filled, skipped, contextKey };
  });

  handle("browser:fill-stats", () => {
    const dir = sampleDir();
    let stats = {};
    try { stats = JSON.parse(fs.readFileSync(path.join(dir, "填写统计.json"), "utf8")) || {}; } catch { stats = {}; }
    let samples = 0;
    try { samples = fs.readdirSync(dir).filter((name) => name.endsWith(".json") && name !== "填写统计.json").length; } catch { samples = 0; }
    return { stats, samples };
  });
  handle("browser:open-samples", () => {
    const dir = sampleDir();
    fs.mkdirSync(dir, { recursive: true });
    shell.openPath(dir);
  });

  handle("browser:open-extension-folder", () => {
    const dir = syncChromeExtension({ force: true });
    // The picker's "go to folder" (⌘⇧G / address bar) takes a pasted path.
    clipboard.writeText(dir);
    shell.openPath(dir);
    return { path: dir };
  });

  // Settings → 自动备份's folder picker. Lives on this trusted bridge because
  // it is the one already restricted to the app's own main frame.
  handle("browser:choose-directory", async () => {
    const options = { title: "选择自动备份文件夹", properties: ["openDirectory", "createDirectory"] };
    const result = currentWindow && !currentWindow.isDestroyed() ? await dialog.showOpenDialog(currentWindow, options) : await dialog.showOpenDialog(options);
    return result.canceled ? null : result.filePaths[0] || null;
  });

  // A still of the page for the App to show while its own menus or dialogs
  // are open: the page itself is a native layer drawn above the App and
  // would cover them, so it steps aside and this picture stands in for it.
  handle("browser:preview-frame", async () => {
    const tab = activeTab();
    if (!tab || !attachedView || attachedView !== tab.view || tab.view.webContents.isDestroyed()) return null;
    let timer = null;
    const image = await Promise.race([
      tab.view.webContents.capturePage().catch(() => null),
      new Promise((resolve) => {
        timer = setTimeout(() => resolve(null), 800);
        timer.unref?.();
      }),
    ]).finally(() => {
      if (timer) clearTimeout(timer);
    });
    if (!image || image.isEmpty()) return null;
    return `data:image/jpeg;base64,${image.toJPEG(82).toString("base64")}`;
  });

  handle("browser:screenshot", async () => {
    const tab = activeTab();
    if (!tab) throw new Error("没有打开的页面");
    const image = await tab.view.webContents.capturePage();
    return { dataUrl: image.toDataURL(), url: tab.view.webContents.getURL(), title: tab.view.webContents.getTitle() };
  });

  handle("browser:form-dismiss", (_e, { tabId, signature }) => markFormSettled(tabId, signature));
  if (!formWatch.timer) {
    formWatch.timer = setInterval(() => {
      checkForms().catch(() => {});
      checkApplicationSubmitted().catch(() => {});
      resumeLoginHandler?.().catch(() => {});
    }, 2500);
    formWatch.timer.unref?.();
  }

  handle("browser:clear-marks", async () => {
    const tab = activeTab();
    if (!tab) return;
    for (const frame of allFrames(tab.view.webContents)) {
      await frame.executeJavaScript(`(${clearFillMarks.toString()})()`).catch(() => {});
    }
  });

  // The autofill flow itself lives in autofill-core.js (shared with the
  // Chrome extension); this adapter is everything Electron-specific about it.
  function electronAdapter(tab, task, opts = {}) {
    const wc = tab.view.webContents;
    const revision = tab.revision;
    const isActive = (url) => !wc.isDestroyed() && wc.getURL() === url && (opts.allowBackground || activeId === tab.id) && revision === tab.revision && !task?.controller.signal.aborted;
    return {
      url: () => wc.getURL(),
      stillOnPage: isActive,
      taskId: task?.id,
      stopReason: () => task?.reason,
      frames: async () => allFrames(wc),
      run: (frame, fn, args = []) => frame.executeJavaScript(`(${fn.toString()})(${args.map((arg) => JSON.stringify(arg)).join(",")})`),
      api: (name, init) => fetch(`http://localhost:${port}/api/desktop-browser/${name}`, { ...init, signal: task?.controller.signal }),
      status: (payload) => {
        if (payload) {
          const { plan: _ignoredPlan, ...compact } = payload;
          tab.lastStatus = { ...compact, tabId: tab.id };
        }
        if (!opts.allowBackground || activeId === tab.id || ["done", "error", "preview"].includes(payload?.phase)) {
          send("browser:autofill-status", { ...payload, tabId: tab.id });
        }
      },
      uploadResume: async (resumeVersionId) => {
        const initialUrl = wc.getURL();
        const stillOnPage = () => isActive(initialUrl);
        const fileRes = await fetch(`http://localhost:${port}/api/desktop-browser/resume-file?resumeVersionId=${encodeURIComponent(resumeVersionId)}`, { signal: task?.controller.signal });
        if (!fileRes.ok) throw new Error((await fileRes.json().catch(() => ({}))).error || "简历附件上传失败");
        const file = await fileRes.json();
        if (!stillOnPage()) throw new Error("页面已切换，已停止上传简历");
        const uploaded = await uploadResumeFiles(wc, await friendlyUploadCopy(file.path, file.uploadName), stillOnPage);
        // The page's change event for this very file arrives first: drop that echo.
        if (uploaded) tab.resumeUploads = [{ by: "autofill", at: Date.now(), resumeVersionId, url: wc.getURL().slice(0, 2000) }, ...(tab.resumeUploads || []).filter((u) => !(u.by === "page" && Date.now() - u.at < 8000))].slice(0, 8);
        return uploaded;
      },
      uploadAttachments: async () => {
        const initialUrl = wc.getURL();
        const stillOnPage = () => isActive(initialUrl);
        const listRes = await fetch(`http://localhost:${port}/api/desktop-browser/attachments`, { signal: task?.controller.signal }).catch(() => null);
        if (!listRes || !listRes.ok) return { count: 0, labels: [] };
        const { attachments } = await listRes.json().catch(() => ({ attachments: [] }));
        const overrides = tab.attachmentOverrides || {};
        const byRole = new Map();
        for (const item of Array.isArray(attachments) ? attachments : []) {
          if (item?.role && !byRole.has(item.role)) byRole.set(item.role, item);
        }
        for (const [role, overrideId] of Object.entries(overrides)) {
          if (overrideId === "") {
            byRole.delete(role);
          } else if (typeof overrideId === "string" && overrideId) {
            const existing = byRole.get(role);
            byRole.set(role, {
              id: overrideId,
              role,
              category: existing?.category || role,
              uploadName: existing?.uploadName,
            });
          }
        }
        if (!byRole.size) return { count: 0, labels: [] };
        const foundRoles = new Set();
        for (const frame of allFrames(wc)) {
          if (!stillOnPage()) break;
          const matched = await frame.executeJavaScript(`(${markTypedFileInputs.toString()})(${JSON.stringify([...byRole.keys()])})`).catch(() => []);
          if (Array.isArray(matched)) matched.forEach((role) => foundRoles.add(role));
        }
        if (!foundRoles.size) return { count: 0, labels: [] };
        let count = 0;
        const labels = [];
        for (const role of foundRoles) {
          const item = byRole.get(role);
          if (!item || !stillOnPage()) continue;
          const fileRes = await fetch(`http://localhost:${port}/api/desktop-browser/attachment-file?attachmentId=${encodeURIComponent(item.id)}`, { signal: task?.controller.signal }).catch(() => null);
          if (!fileRes || !fileRes.ok) continue;
          const file = await fileRes.json().catch(() => null);
          if (!file?.path || !stillOnPage()) continue;
          const copyPath = await friendlyUploadCopy(file.path, file.uploadName || item.uploadName);
          const uploaded = await uploadTypedFiles(wc, role, copyPath, stillOnPage);
          if (uploaded > 0) {
            count += uploaded;
            const cat = item.category || file.role || role;
            if (!labels.includes(cat)) labels.push(cat);
          }
        }
        return { count, labels };
      },
      jobId: () => tab.positionId,
      // Where a child frame sits in the top frame's viewport: its <iframe>, found by address, up each level.
      frameOffset: async (frame) => {
        let x = 0;
        let y = 0;
        for (let current = frame; current.parent; current = current.parent) {
          const frames = (await current.parent.executeJavaScript(`(${iframeOffsets.toString()})()`).catch(() => [])) || [];
          let match = frames.filter((item) => item.src && item.src === current.url);
          if (!match.length && current.url) {
            try {
              const targetUrl = new URL(current.url);
              match = frames.filter((item) => {
                if (!item.src) return false;
                try {
                  const candidateUrl = new URL(item.src, current.parent.url);
                  return candidateUrl.origin === targetUrl.origin && candidateUrl.pathname === targetUrl.pathname;
                } catch {
                  return false;
                }
              });
            } catch {}
          }
          const only = match.length === 1 ? match[0] : frames.length === 1 ? frames[0] : null;
          if (!only) return null;
          x += only.x;
          y += only.y;
        }
        return { x, y };
      },
      archiveScope: () => tab.positionId ? `job:v1:${tab.positionId}` : portalContext(tab.archiveUrl || wc.getURL()),
      getPlan: () => { const plan = pendingPlans.get(tab.id); return plan?.revision === tab.revision ? plan : null; },
      setPlan: (plan) => plan ? pendingPlans.set(tab.id, { ...plan, revision: tab.revision }) : pendingPlans.delete(tab.id),
      getDrafts: () => lastAiFilled.get(tab.id) || [],
      getDraftSignature: () => tab.draftSignature,
      setDraftSignature: (signature) => { tab.draftSignature = signature; },
      setDrafts: (list) => lastAiFilled.set(tab.id, list),
      // Whatever this page looked like, it's handled — don't re-prompt for it.
      onFilled: async () => {
        for (const frame of allFrames(wc)) {
          const r = await frame.executeJavaScript(`(${countFillableFields.toString()})(${scanPageFields.toString()})`).catch(() => null);
          if (r) markFormSettled(tab.id, r.signature);
        }
        formWatch.lastSignature.delete(tab.id);
      },
    };
  }

  async function mountFieldInspector(tab, wc, result) {
    if (!tab || !wc || wc.isDestroyed()) return;
    if (!tab.inspectorNonce) tab.inspectorNonce = crypto.randomBytes(16).toString("hex");
    const metaById = {};
    for (const d of result?.details || []) {
      if (!d?.id) continue;
      metaById[d.id] = {
        id: d.id,
        label: d.label || "字段",
        source: d.source || "profile",
        confidence: d.confidence || (d.source === "ai" ? "low" : "high"),
        mappingKey: d.mappingKey || "",
      };
    }
    for (const frame of allFrames(wc)) {
      await frame.executeJavaScript(`(${installFieldInspector.toString()})(${JSON.stringify(metaById)}, ${JSON.stringify(tab.inspectorNonce)})`).catch(() => null);
    }
  }

  async function runAutofillOnTab(tab, resumeVersionId, options) {
    if (!tab) return null;
    const wc = tab.view.webContents;
    if (!wc || wc.isDestroyed()) return null;
    if (fillingTabs.has(tab.id)) return null;
    fillingTabs.add(tab.id);
    const task = { id: crypto.randomUUID(), controller: new AbortController(), reason: null, allowBackground: !!options?.allowBackground };
    fillTasks.set(tab.id, task);
    tab.fillState = {
      ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
      status: "filling",
      message: "正在填写当前页面…",
      updatedAt: Date.now(),
    };
    sendTabsState();
    try {
      for (const frame of allFrames(wc)) await frame.executeJavaScript(`document.documentElement.setAttribute("data-cp-task", ${JSON.stringify(task.id)})`).catch(() => {});
      let result = null;
      const adapter = electronAdapter(tab, task, { allowBackground: !!options?.allowBackground });
      const resolvedResumeId = resumeVersionId !== undefined ? resumeVersionId : tab.resumeVersionId;
      const resolvedVariantId = options?.variantId !== undefined ? options.variantId : tab.variantId;
      if (options?.mode === "apply") {
        tab.archiveUrl = tab.archiveUrl || wc.getURL();
        result = await applyAutofillPlan(adapter, options);
      } else {
        tab.archiveUrl = wc.getURL();
        tab.positionId = options?.positionId ?? tab.positionId;
        tab.resumeVersionId = resolvedResumeId;
        tab.variantId = resolvedVariantId;
        await rememberPreFill(tab);
        const fallbackJd = !options?.positionId && !tab.positionId && !options?.jdContext ? validJdPageForTab(tab, wc) : null;
        const resolvedAiMode = options?.aiMode === "fill" || options?.aiMode === "off" || options?.aiMode === "cache" ? options.aiMode : "cache";
        result = await runAutofillCore(adapter, resolvedResumeId, {
          ...(options || {}),
          aiMode: resolvedAiMode,
          variantId: resolvedVariantId,
          ...(fallbackJd ? { jdContext: { title: fallbackJd.title, url: fallbackJd.url, text: fallbackJd.text.slice(0, 6000) } } : {}),
        });
      }
      if (result?.phase === "done" && result.summary) {
        tab.filledAt = Date.now();
        tab.typedSinceFill = 0;
        tab.typedPage = wc.getURL().split("#")[0];
        recordFillStats(tab.archiveUrl || wc.getURL(), { fills: 1, filled: result.summary.filled || 0, manual: result.summary.manual || 0, deliberate: result.summary.deliberate || 0 });
        noteMissedFields(tab, result);
        // Mount in-page floating field inspector HUD with per-tab unguessable nonce (both auto-fill & preview-apply).
        await mountFieldInspector(tab, wc, result);
      } else if (result?.phase === "error" && !/已停止|已暂停/.test(result.message || "")) {
        recordFillStats(tab.archiveUrl || wc.getURL(), { errors: 1, lastError: String(result.message || "").slice(0, 80) });
      }
      if (result?.phase === "done" && result.summary) {
        const hasLoginBox = loginStates.has(tab.id);
        const status = hasLoginBox && !result.summary.filled && !result.summary.manual ? "needs_login" : "ready";
        const notes = [...(result.summary.notes || [])];
        const strategy = siteStrategyFor(readSiteStats(tab.archiveUrl || wc.getURL()));
        if (options?.isAutoResume && !notes.includes("登录后已自动续填")) notes.unshift("登录后已自动续填");
        if (strategy.hint && (result.summary.manual || 0) > 0 && !notes.includes(strategy.hint)) notes.push(strategy.hint);
        if (notes.length !== (result.summary.notes || []).length || notes.some((line, index) => line !== result.summary.notes?.[index])) {
          result.summary.notes = notes;
          const extra = notes.filter((line) => !String(result.message || "").includes(line));
          if (extra.length) result.message = [result.message, ...extra].filter(Boolean).join("；");
          const { plan: _ignoredPlan, ...compact } = result;
          tab.lastStatus = { ...compact, tabId: tab.id };
          if (!options?.allowBackground || activeId === tab.id) {
            send("browser:autofill-status", { ...result, tabId: tab.id });
          }
        }
        if (status === "needs_login" && options?.mode !== "apply") {
          if (!tab.resumeAfterLogin) {
            tab.resumeAfterLogin = {
              resumeVersionId: resolvedResumeId,
              options: {
                ...(options || {}),
                variantId: resolvedVariantId,
                mode: options?.mode === "preview" ? "preview" : "fill",
              },
              since: Date.now(),
              attempts: 0,
            };
          }
        } else {
          tab.resumeAfterLogin = null;
        }
        tab.fillState = {
          status,
          filled: result.summary.filled || 0,
          manual: result.summary.manual || 0,
          deliberate: result.summary.deliberate || 0,
          uploaded: result.summary.uploaded || 0,
          uploadedNames: result.summary.uploadedAttachments || [],
          aiMode: result.aiMode || result.summary.aiMode || "cache",
          aiCalls: result.aiCalls ?? result.summary.aiCalls ?? 0,
          aiSkippedCount: result.aiSkippedCount ?? result.summary.aiSkippedCount ?? 0,
          unfilledForAi: result.unfilledForAi ?? result.summary.unfilledForAi ?? 0,
          message: status === "needs_login" ? "网页要求先登录账号" : result.message,
          updatedAt: Date.now(),
        };
      } else if (result?.phase === "preview") {
        tab.resumeAfterLogin = null;
        tab.fillState = {
          ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
          status: "idle",
          message: "待确认填写建议",
          updatedAt: Date.now(),
        };
      } else if (result?.phase === "error") {
        const stopped = /已停止|已暂停/.test(result.message || "");
        tab.fillState = {
          ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
          status: stopped ? "idle" : "error",
          message: result.message || "填写失败",
          updatedAt: Date.now(),
        };
      }
      sendTabsState();
      return result;
    } finally {
      fillingTabs.delete(tab.id);
      fillTasks.delete(tab.id);
    }
  }

  function sleepAbortable(ms, signal) {
    if (signal?.aborted) return Promise.resolve();
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      const onAbort = signal
        ? () => {
            clearTimeout(timer);
            resolve();
          }
        : null;
      if (signal && onAbort) signal.addEventListener("abort", onAbort, { once: true });
    });
  }

  async function waitForTabReady(tab, timeoutMs = 15000, signal = null) {
    const wc = tab.view.webContents;
    if (!wc || wc.isDestroyed() || signal?.aborted) return false;
    if (wc.isLoading()) {
      await new Promise((resolve) => {
        const cleanup = () => {
          clearTimeout(timer);
          wc.removeListener?.("did-stop-loading", done);
          wc.removeListener?.("did-fail-load", onFailLoad);
          if (signal && onAbort) signal.removeEventListener("abort", onAbort);
        };
        const done = () => {
          cleanup();
          resolve();
        };
        const onAbort = signal ? () => done() : null;
        const onFailLoad = (_event, code, _description, _url, isMainFrame) => {
          if (!isMainFrame || code === -3) return;
          done();
        };
        const timer = setTimeout(done, timeoutMs);
        wc.on("did-stop-loading", done);
        wc.on("did-fail-load", onFailLoad);
        if (signal && onAbort) signal.addEventListener("abort", onAbort, { once: true });
      });
    }
    if (wc.isDestroyed() || signal?.aborted) return false;
    const strategy = siteStrategyFor(readSiteStats(wc.getURL()));
    const settleBudgetMs = Math.min(timeoutMs, 1500 + strategy.extraWaitMs);
    const startedAt = Date.now();
    let prevCount = -1;
    let stableTicks = 0;
    while (!wc.isDestroyed() && !signal?.aborted) {
      const elapsed = Date.now() - startedAt;
      let count = 0;
      for (const frame of allFrames(wc)) {
        const scanned = await frame.executeJavaScript(`(${countFillableFields.toString()})(${scanPageFields.toString()})`).catch(() => null);
        count += scanned?.count || 0;
      }
      stableTicks = count === prevCount ? stableTicks + 1 : 0;
      prevCount = count;
      if (elapsed >= 350 && ((count >= 3 && stableTicks >= 1) || (loginStates.has(tab.id) && elapsed >= 650 && stableTicks >= 1))) break;
      if (elapsed >= settleBudgetMs) break;
      await sleepAbortable(180, signal);
    }
    return !wc.isDestroyed() && !signal?.aborted;
  }

  let resumingLogins = false;
  async function checkPendingLoginResumes() {
    if (resumingLogins) return;
    resumingLogins = true;
    try {
      const now = Date.now();
      for (const tab of [...tabs]) {
        const pending = tab.resumeAfterLogin;
        if (!pending) continue;
        const wc = tab.view?.webContents;
        if (!wc || wc.isDestroyed() || now - pending.since > 15 * 60 * 1000 || (pending.attempts || 0) >= 2) {
          tab.resumeAfterLogin = null;
          continue;
        }
        if (wc.isLoading() || fillingTabs.has(tab.id)) continue;
        const checks = [];
        for (const frame of allFrames(wc)) {
          const check = await frame.executeJavaScript(`(${detectLoginGateCleared.toString()})(${scanPageFields.toString()})`).catch(() => null);
          if (check) checks.push(check);
        }
        const totalFillable = checks.reduce((sum, item) => sum + (item.fillable || 0), 0);
        const anyLoginWall = checks.some((item) => item.hasPasswordInput || item.looksLikeLoginWall);
        if (totalFillable < 4 || anyLoginWall) continue;
        tab.resumeAfterLogin = { ...pending, attempts: (pending.attempts || 0) + 1 };
        const alive = await waitForTabReady(tab);
        if (!alive || wc.isDestroyed() || fillingTabs.has(tab.id)) continue;
        tab.fillState = {
          ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
          status: "filling",
          message: "检测到登录完成，正在自动续填…",
          updatedAt: Date.now(),
        };
        sendTabsState();
        await runAutofillOnTab(tab, pending.resumeVersionId, {
          ...(pending.options || {}),
          allowBackground: Boolean(pending.options?.allowBackground || activeId !== tab.id),
          isAutoResume: true,
        }).catch(() => null);
      }
      // Also auto-resume any Autopilot tab waiting on a login wall once cleared.
      for (const tab of [...tabs]) {
        const ap = autopilotStates.get(tab.id);
        if (!ap || ap.phase !== "paused_login" || ap.running || !tab.autopilotRunOpts) continue;
        const wc = tab.view?.webContents;
        if (!wc || wc.isDestroyed() || wc.isLoading() || fillingTabs.has(tab.id)) continue;
        if (now - (ap.updatedAt || 0) > 15 * 60 * 1000) continue;
        const snapshot = await inspectTabPageState(tab).catch(() => null);
        if (!snapshot || snapshot.state === "LOGIN_WALL" || snapshot.state === "CAPTCHA_GATE" || snapshot.state === "OTP_GATE") continue;
        if (["FORM_STEP", "RESUME_IMPORT_STEP", "JOB_LISTING", "REVIEW_AND_SUBMIT"].includes(snapshot.state)) {
          void runAutopilotLoop(tab, tab.autopilotRunOpts, { resume: true });
        }
      }
    } finally {
      resumingLogins = false;
    }
  }
  resumeLoginHandler = checkPendingLoginResumes;

  // 批量连投 links often point at the job's page, not its form: 领航 presses 投递 / 申请 and fills
  // up to the site's own submit button, never further. True when the tab was dealt with here.
  async function batchAutopilotFromJobPage(tab, runOpts, isCurrent) {
    if (autopilotTasks.has(tab.id)) return false;
    const snapshot = await inspectStableTabSnapshot(tab, {}).catch(() => null);
    if (!snapshot || !isCurrent() || tab.view.webContents.isDestroyed()) return !!snapshot;
    const base = tab.fillState || { filled: 0, manual: 0, uploaded: 0 };
    if (snapshot.state === "JOB_CLOSED") {
      tab.fillState = { ...base, status: "skipped", message: "这个岗位在网站上已经关闭或下线了，已跳过", updatedAt: Date.now() };
      sendTabsState();
      return true;
    }
    if (snapshot.state === "JOB_LIST") {
      tab.fillState = { ...base, status: "error", message: "这是岗位列表页：点进要投的那个岗位后，再点「重试」", updatedAt: Date.now() };
      sendTabsState();
      return true;
    }
    if (snapshot.state === "SUBMITTED_SUCCESS" && snapshot.alreadyApplied) {
      tab.fillState = { ...base, status: "skipped", message: "这个岗位已经投过了（页面显示「已投递」）", updatedAt: Date.now() };
      sendTabsState();
      return true;
    }
    if (snapshot.state !== "JOB_LISTING") return false;
    tab.fillState = { ...base, status: "filling", message: "岗位页：领航正在点投递、进入网申表单…", updatedAt: Date.now() };
    sendTabsState();
    tab.batchAutopilot = true;
    let runTab = tab;
    let final = null;
    try {
      final = await runAutopilotLoop(tab, { ...runOpts, mode: "autorun", background: true, autoStarted: true }, { resume: false });
      const follow = autopilotFollowups.get(tab.id);
      if (follow) {
        runTab = tabs.find((t) => t.id === follow.childId) || tab;
        final = await follow.run;
      }
    } finally {
      tab.batchAutopilot = false;
      if (runTab !== tab) runTab.batchAutopilot = false;
    }
    noteBatchAutopilotOutcome(runTab, final, isCurrent());
    return true;
  }

  function noteBatchAutopilotOutcome(tab, final, stillRunning) {
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const base = tab.fillState || { filled: 0, manual: 0, uploaded: 0 };
    const reason = final?.pauseReason || "";
    const lastLog = final?.logs?.length ? final.logs[final.logs.length - 1].message : "";
    const filledHere = (final?.filledFingerprints || []).length > 0 && base.status === "ready";
    let next;
    if (!stillRunning && (!final || final.phase === "stopped")) next = { status: "idle", message: "已暂停队列" };
    else if (!final) next = { status: "error", message: "领航没能打开这个岗位的网申表单" };
    else if (final.phase === "ready_to_submit") next = { status: "ready", message: reason || base.message };
    else if (final.phase === "paused_login") next = { status: "needs_login", message: "要先登录这个网站：登录好后，领航会接着点投递、填表" };
    else if (final.phase === "submitted") next = { status: "skipped", message: lastLog || "这个岗位已经投过了" };
    // Stopped on purpose for the applicant: an unknown site's 投递, a 验证码, a 协议 to tick.
    else if (/^(?:paused_(?:user_input|captcha|otp_)|awaiting_confirm)/.test(final.phase || "")) next = { status: "needs_user", message: reason || lastLog || "领航停下来等你操作这个页面" };
    else if (filledHere) next = { status: "ready", message: reason || base.message };
    else next = { status: "error", message: reason || lastLog || "领航停下了，请看一下这个页面" };
    tab.fillState = { ...base, ...next, updatedAt: Date.now() };
    sendTabsState();
    if (tab.batchMeta) persistBatchQueue();
  }

  // The job (and a 批量连投 entry) travels with its form into the tab 投递 opened.
  function handOverToChild(tab, child) {
    for (const key of ["positionId", "resumeVersionId", "variantId"]) if (tab[key] && !child[key]) child[key] = tab[key];
    if (tab.batchMeta && !child.batchMeta) {
      child.batchMeta = tab.batchMeta;
      tab.batchMeta = null;
      tab.fillState = { ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }), status: "idle", message: "网申表单在新标签页打开了，已跟过去", updatedAt: Date.now() };
      sendTabsState();
      persistBatchQueue();
    }
  }

  // How 领航 the applicant ran on a 批量连投 tab ended, on that tab's entry.
  function noteFollowedBatchEntry(tab, final, prior) {
    if (!tab || tab.view.webContents.isDestroyed()) return;
    const phase = final?.phase || "";
    // Sent already: recording it is the 投递记录's business, not this badge's.
    if (phase === "submitted") {
      tab.fillState = prior ? { ...prior, updatedAt: Date.now() } : { filled: 0, manual: 0, uploaded: 0, status: "idle", updatedAt: Date.now() };
      sendTabsState();
      return;
    }
    if (!final || phase === "stopped" || phase === "idle") {
      tab.fillState = { ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }), status: "needs_user", message: final?.pauseReason || "领航停下了：这个岗位等你处理", updatedAt: Date.now() };
      sendTabsState();
      if (tab.batchMeta) persistBatchQueue();
      return;
    }
    noteBatchAutopilotOutcome(tab, final, true);
  }

  // 没见过的网站: 领航 left 投递 to the applicant. Once they press it themselves and its form shows
  // (in the same tab, a page change inside it, or a new tab), 领航 goes on filling, up to the
  // site's submit button and never further. Their own click is their go-ahead on that site.
  const OWN_APPLY_WAIT_MS = 20 * 60 * 1000;
  const ownApplyChecks = new Map();
  const ownApplyBusy = new Set();
  function ownApplyWait(tab) {
    const awaiting = (ap) => !!ap && !ap.running && ap.phase === "paused_user_input" && !!ap.awaitingOwnApply && Date.now() - ap.awaitingOwnApply < OWN_APPLY_WAIT_MS;
    const own = autopilotStates.get(tab.id);
    if (awaiting(own)) return { from: tab, since: own.awaitingOwnApply };
    for (const opener of tabs) {
      if (opener === tab || opener.lastOpenedChild?.id !== tab.id) continue;
      const ap = autopilotStates.get(opener.id);
      if (awaiting(ap) && opener.lastOpenedChild.at >= ap.awaitingOwnApply) return { from: opener, since: ap.awaitingOwnApply };
    }
    return null;
  }
  async function resumeAfterOwnApply(tab) {
    const wait = ownApplyWait(tab);
    const wc = tab.view?.webContents;
    if (!wait || ownApplyBusy.has(tab.id) || !wc || wc.isDestroyed() || wc.isLoading()) return false;
    if (autopilotTasks.has(tab.id) || autopilotTasks.has(wait.from.id) || fillingTabs.has(tab.id)) return false;
    ownApplyBusy.add(tab.id);
    try {
      const snapshot = await inspectTabPageState(tab).catch(() => null);
      // A one-page form with only 提交 reads as the submit step: 领航 fills it and stops before 提交.
      if (!snapshot || !["FORM_STEP", "RESUME_IMPORT_STEP", "REVIEW_AND_SUBMIT"].includes(snapshot.state)) return false;
      // Still the same wait after the look: 开始 or 停止 pressed meanwhile ends it.
      const again = ownApplyWait(tab);
      if (!again || again.from !== wait.from || again.since !== wait.since || autopilotTasks.has(tab.id) || wc.isDestroyed()) return false;
      const from = wait.from;
      const opts = { ...(from.autopilotRunOpts || {}) };
      if (from === tab) {
        void runAutopilotLoop(tab, opts, { resume: true, byUser: true });
        return true;
      }
      // Their 投递 opened the form in a new tab: 领航 follows it there.
      from.lastOpenedChild = null;
      handOverToChild(from, tab);
      const ap = autopilotStates.get(from.id);
      if (ap) emitAutopilotState(from, { ...ap, phase: "stopped", awaitingOwnApply: null, pauseReason: "网申表单在新标签页打开了，领航已跟过去" });
      void runAutopilotLoop(tab, opts, { resume: false });
      return true;
    } finally {
      ownApplyBusy.delete(tab.id);
    }
  }
  // A page that changed (or a new tab that loaded) gets a few looks while its form renders.
  function scheduleOwnApplyCheck(tab) {
    if (!tab || ownApplyChecks.has(tab.id) || !ownApplyWait(tab)) return;
    const delays = [500, 1500, 3500, 7000];
    const startedAt = Date.now();
    let next = 0;
    const look = async () => {
      if (tab.view.webContents.isDestroyed()) return ownApplyChecks.delete(tab.id);
      // 打开表单自动填 (or the page) may still be busy: look again once it is done.
      if (fillingTabs.has(tab.id) || tab.view.webContents.isLoading()) {
        if (Date.now() - startedAt < 90000) return ownApplyChecks.set(tab.id, setTimeout(look, 1000));
        return ownApplyChecks.delete(tab.id);
      }
      const done = await resumeAfterOwnApply(tab).catch(() => false);
      if (done || next >= delays.length || !ownApplyWait(tab)) return ownApplyChecks.delete(tab.id);
      ownApplyChecks.set(tab.id, setTimeout(look, delays[next++]));
    };
    ownApplyChecks.set(tab.id, setTimeout(look, delays[next++]));
  }
  ownApplyResumeHandler = scheduleOwnApplyCheck;
  // A form that opens in place (a pop-up, no page change) shows up on the tab being looked at.
  setInterval(() => {
    const tab = activeTab();
    if (tab && !ownApplyChecks.has(tab.id) && ownApplyWait(tab)) void resumeAfterOwnApply(tab).catch(() => false);
  }, 3000).unref?.();

  async function startBatchPrefill(tabIds, resumeVersionId, options = {}) {
    const BATCH_PREFETCH_WINDOW = 2;
    const token = crypto.randomUUID();
    batchQueueToken = token;
    batchRunning = true;
    sendTabsState();
    const readyWaiters = new Map();
    const primeWindow = (startIdx) => {
      for (let k = startIdx; k < Math.min(tabIds.length, startIdx + BATCH_PREFETCH_WINDOW); k++) {
        const nextId = tabIds[k];
        if (readyWaiters.has(nextId)) continue;
        const nextTab = tabs.find((t) => t.id === nextId);
        if (!nextTab || nextTab.view.webContents.isDestroyed() || !hasPageOrPending(nextTab)) continue;
        ensureTabLoaded(nextTab);
        readyWaiters.set(nextId, waitForTabReady(nextTab));
      }
    };
    primeWindow(0);
    try {
      for (let idx = 0; idx < tabIds.length; idx++) {
        const id = tabIds[idx];
        if (batchQueueToken !== token) break;
        primeWindow(idx);
        const tab = tabs.find((t) => t.id === id);
        if (!tab || tab.view.webContents.isDestroyed()) continue;
        if (!hasPageOrPending(tab)) continue;
        ensureTabLoaded(tab);
        if (tab.view.webContents.isLoading()) {
          tab.fillState = {
            ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
            status: "loading",
            message: "等待页面加载完成…",
            updatedAt: Date.now(),
          };
          sendTabsState();
        }
        const alive = await (readyWaiters.get(id) || waitForTabReady(tab));
        if (batchQueueToken !== token) break;
        if (!alive || tab.view.webContents.isDestroyed()) continue;
        const tabResumeId = tab.resumeVersionId ?? resumeVersionId;
        const tabVariantId = tab.variantId ?? options.variantId;
        const viaJobPage = options.viaJobPage !== false && await batchAutopilotFromJobPage(tab, {
          resumeVersionId: tabResumeId,
          variantId: tabVariantId,
          positionId: tab.positionId ?? tab.batchMeta?.positionId ?? options.positionId,
          modules: options.modules,
          expandBlocks: options.expandBlocks,
          saveBlocks: options.saveBlocks,
          agreeTerms: options.agreeTerms,
          uploadResume: options.uploadResume,
          uploadAttachments: options.uploadAttachments,
          aiMode: options.aiMode,
        }, () => batchQueueToken === token);
        if (batchQueueToken !== token) break;
        if (viaJobPage) continue;
        if (loginStates.has(tab.id)) {
          let fillable = 0;
          for (const frame of allFrames(tab.view.webContents)) {
            const scanned = await frame.executeJavaScript(`(${countFillableFields.toString()})(${scanPageFields.toString()})`).catch(() => null);
            fillable += scanned?.count || 0;
          }
          if (fillable < 4) {
            tab.resumeAfterLogin = {
              resumeVersionId: tabResumeId,
              options: {
                ...options,
                variantId: tabVariantId,
                mode: "fill",
                allowBackground: true,
                positionId: tab.positionId ?? tab.batchMeta?.positionId ?? options.positionId,
              },
              since: Date.now(),
              attempts: 0,
            };
            tab.fillState = {
              ...(tab.fillState || { filled: 0, manual: 0, uploaded: 0 }),
              status: "needs_login",
              message: "需要登录账号后才能填写",
              updatedAt: Date.now(),
            };
            sendTabsState();
            continue;
          }
        }
        await runAutofillOnTab(tab, tabResumeId, {
          ...options,
          variantId: tabVariantId,
          mode: "fill",
          allowBackground: true,
          positionId: tab.positionId ?? tab.batchMeta?.positionId ?? options.positionId,
        }).catch(() => null);
      }
    } finally {
      if (batchQueueToken === token) {
        batchQueueToken = null;
        batchRunning = false;
        sendTabsState();
        persistBatchQueue();
      }
    }
  }

  // `options.expandBlocks`: when the profile has more 教育/实习/项目 rows than
  // the page shows, silently press the page's own 添加 button and fill again (default on).
  // `options.aiMode`: "off" | "cache" (default, 0 LLM calls) | "fill".
  handle("browser:autofill", async (_e, resumeVersionId, options) => {
    const tab = activeTab();
    if (!tab) return null;
    const aiMode = options?.aiMode === "fill" || options?.aiMode === "off" || options?.aiMode === "cache" ? options.aiMode : "cache";
    const normalizedOptions = { ...(options || {}), aiMode, expandBlocks: options?.expandBlocks !== false };
    return runAutofillOnTab(tab, resumeVersionId, normalizedOptions);
  });

  handle("browser:undo-autofill", async () => {
    const tab = activeTab();
    if (!tab || tab.view.webContents.isDestroyed()) return { cleared: 0 };
    if (fillingTabs.has(tab.id)) stopFillTask(tab.id, PAUSED, { force: true });
    let cleared = 0;
    for (const frame of allFrames(tab.view.webContents)) {
      const res = await frame.executeJavaScript(`(${resetAutofillInFrame.toString()})(false)`).catch(() => ({ cleared: 0 }));
      cleared += res?.cleared || 0;
    }
    lastAiFilled.delete(tab.id);
    pendingPlans.delete(tab.id);
    tab.resumeAfterLogin = null;
    tab.fillState = { status: "idle", filled: 0, manual: 0, uploaded: 0, message: cleared ? `已撤销 ${cleared} 个自动填写字段` : "没有可撤销的自动填写内容", updatedAt: Date.now() };
    sendTabsState();
    return { cleared };
  });

  handle("browser:undo-field", async (_e, fieldId, tabId) => {
    const tab = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!tab || tab.view.webContents.isDestroyed() || typeof fieldId !== "string" || !fieldId.trim()) {
      return { undone: false, id: fieldId || "" };
    }
    const cleanId = fieldId.trim().slice(0, 160);
    for (const frame of allFrames(tab.view.webContents)) {
      const res = await frame.executeJavaScript(`(${undoSingleField.toString()})(${JSON.stringify(cleanId)})`).catch(() => null);
      if (res && res.undone) return res;
    }
    return { undone: false, id: cleanId };
  });

  // ---- Auto-Apply Copilot (网申领航) ----
  async function inspectTabPageState(tab) {
    if (!tab || tab.view.webContents.isDestroyed()) {
      return mergeFrameSnapshots([]);
    }
    const frames = allFrames(tab.view.webContents);
    const collected = [];
    for (let i = 0; i < frames.length; i++) {
      const snapshot = await frames[i].executeJavaScript(`(${inspectPageState.toString()})()`).catch(() => null);
      if (snapshot) collected.push({ frameIndex: i, snapshot });
    }
    return mergeFrameSnapshots(collected);
  }

  function emitAutopilotState(tab, state) {
    const next = { ...state, updatedAt: Date.now() };
    autopilotStates.set(tab.id, next);
    send("browser:autopilot-state", next);
    return next;
  }

  function appendAutopilotLog(state, phase, pageState, message, detail) {
    const logs = [
      ...(state.logs || []),
      { at: Date.now(), step: state.stepCount || 0, phase, pageState: pageState || "UNKNOWN", message, ...(detail ? { detail } : {}) },
    ].slice(-40);
    state.logs = logs;
  }

  async function waitDomQuietOnTab(tab, quietMs = 500, maxMs = 2800, signal = null) {
    if (!tab || tab.view.webContents.isDestroyed() || signal?.aborted) return;
    const main = tab.view.webContents.mainFrame;
    if (!main) return;
    const waitPromise = main.executeJavaScript(`(${waitForDomQuiet.toString()})(${quietMs}, ${maxMs})`).catch(() => null);
    if (!signal) {
      await waitPromise;
      return;
    }
    await new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        signal.removeEventListener("abort", finish);
        resolve();
      };
      signal.addEventListener("abort", finish, { once: true });
      waitPromise.finally(finish);
    });
  }

  async function fetchTabProfileForRepair(tab, opts = {}, signal = null) {
    if (!tab || tab.view.webContents.isDestroyed() || !port) return null;
    const url = tab.view.webContents.getURL();
    if (!url || !/^https?:/i.test(url)) return null;
    try {
      const positionId = opts?.positionId || tab.positionId || undefined;
      const variantId = opts?.variantId || tab.variantId || undefined;
      const resumeVersionId = opts?.resumeVersionId || tab.resumeVersionId || undefined;
      const query = new URLSearchParams({
        contextKey: positionId ? `job:v1:${positionId}` : portalContext(url),
        url,
      });
      if (variantId && variantId !== "default") query.set("variantId", variantId);
      if (resumeVersionId) query.set("resumeVersionId", resumeVersionId);
      const res = await fetch(`http://localhost:${port}/api/desktop-browser/profile?${query}`, { signal: signal || undefined });
      if (!res?.ok) return null;
      const raw = await res.json().catch(() => null);
      return raw ? enrichProfileWithDerived(raw) : null;
    } catch {
      return null;
    }
  }

  async function collectValidationPlanOnTab(tab, opts = {}, { signal = null, withProfile = true } = {}) {
    if (!tab || tab.view.webContents.isDestroyed()) {
      return { report: summarizeValidationIssues([]), repairPairs: [], fields: [], frameById: new Map() };
    }
    const wc = tab.view.webContents;
    const { fields, frameById } = await scanAllFrames(wc, { preserveIds: true });
    if (signal?.aborted || wc.isDestroyed()) {
      return { report: summarizeValidationIssues([]), repairPairs: [], fields, frameById };
    }
    const frames = allFrames(wc);
    const rawIssues = [];
    for (let i = 0; i < frames.length; i++) {
      const issues = await frames[i].executeJavaScript(`(${validatePageFields.toString()})()`).catch(() => []);
      for (const issue of Array.isArray(issues) ? issues : []) {
        if (issue?.id) rawIssues.push({ ...issue, frameIndex: i });
      }
    }
    const hasCandidateGap =
      rawIssues.length > 0 ||
      fields.some((f) => f && f.required && !f.hasValue && f.type !== "password" && f.type !== "file");
    const profile = withProfile && hasCandidateGap ? await fetchTabProfileForRepair(tab, opts, signal) : null;
    const { report, repairPairs } = planValidationRepairs({
      fields,
      rawIssues,
      profile,
      suggestValidationRepair,
      isNeverGuessField,
      isThirdPartyField,
      matchBasicField: blockAwareMatcher(fields, profile),
      matchFieldOption,
    });
    return { report, repairPairs, fields, frameById };
  }

  function syncTabStatusValidation(tab, report, healedDelta = 0) {
    if (!tab || !report) return;
    if (tab.lastStatus && tab.lastStatus.phase === "done" && tab.lastStatus.summary) {
      const prevSummary = tab.lastStatus.summary;
      const prevPreflight = prevSummary.preflight || {
        requiredMissing: 0,
        validationErrors: 0,
        conflicts: 0,
        shortened: 0,
        reviewCount: 0,
        uploaded: prevSummary.uploaded || 0,
      };
      const nextUnfilledRequiredIds = report.items
        .filter((it) => it.kind === "empty_required" || it.kind === "validation_error")
        .map((it) => it.id);
      const nextSummary = {
        ...prevSummary,
        healed: (prevSummary.healed || 0) + Math.max(0, healedDelta),
        unfilledRequiredIds: nextUnfilledRequiredIds.length ? nextUnfilledRequiredIds : undefined,
        preflight: {
          ...prevPreflight,
          validationErrors: report.validationErrorCount,
          requiredMissing: report.emptyRequiredCount,
        },
      };
      const nextStatus = { ...tab.lastStatus, summary: nextSummary, tabId: tab.id };
      tab.lastStatus = nextStatus;
      if (activeId === tab.id) {
        send("browser:autofill-status", nextStatus);
      }
    }
  }

  async function inspectStableTabSnapshot(tab, { prevFingerprint = null, afterStepChange = false, signal = null } = {}) {
    await waitForTabReady(tab, 12000, signal);
    if (signal?.aborted || !tab || tab.view.webContents.isDestroyed()) return mergeFrameSnapshots([]);
    if (afterStepChange) {
      await waitDomQuietOnTab(tab, 450, 2600);
      if (signal?.aborted || tab.view.webContents.isDestroyed()) return mergeFrameSnapshots([]);
    }
    let snapshot = await inspectTabPageState(tab);
    const retryDelays = [300, 450, 600, 900, 1200, 2000];
    for (const [attempt, delay] of retryDelays.entries()) {
      if (signal?.aborted || tab.view.webContents.isDestroyed()) break;
      const needsWaitForStep =
        afterStepChange &&
        !!prevFingerprint &&
        snapshot.pageFingerprint === prevFingerprint &&
        (snapshot.fieldStats?.validationErrors || 0) === 0 &&
        (snapshot.fieldStats?.emptyRequired || 0) === 0;
      const isTransientUnknown = snapshot.state === "UNKNOWN";
      if (!isTransientUnknown && !needsWaitForStep) break;
      if (!isTransientUnknown && attempt >= 3) break;
      await sleepAbortable(delay, signal);
      if (signal?.aborted || tab.view.webContents.isDestroyed()) break;
      if (tab.view.webContents.isLoading()) {
        await waitForTabReady(tab, 6000, signal);
      } else {
        await waitDomQuietOnTab(tab, 280, 1400);
      }
      if (signal?.aborted || tab.view.webContents.isDestroyed()) break;
      snapshot = await inspectTabPageState(tab);
    }
    return snapshot;
  }

  async function runValidationRepairOnTab(tab, opts = {}, { userTriggered = true, signal = null, existingState = null } = {}) {
    const emptyReport = summarizeValidationIssues([]);
    if (!tab || tab.view.webContents.isDestroyed()) {
      return {
        ok: false,
        attempted: 0,
        repaired: 0,
        remaining: 0,
        repairedLabels: [],
        skippedReasons: ["页面已关闭"],
        report: emptyReport,
        snapshot: null,
        state: null,
        message: "当前标签页不可用",
      };
    }

    const wc = tab.view.webContents;
    const initialUrl = wc.getURL();
    const preSnapshot = await inspectTabPageState(tab);

    // HARD SAFETY INVARIANT: never run automated repair over CAPTCHA / OTP / Login walls.
    if (preSnapshot.state === "CAPTCHA_GATE" || preSnapshot.captchaReason) {
      const msg = preSnapshot.captchaReason || "检测到人机验证，请先亲自完成验证";
      return {
        ok: false,
        attempted: 0,
        repaired: 0,
        remaining: 0,
        repairedLabels: [],
        skippedReasons: [msg],
        report: emptyReport,
        snapshot: preSnapshot,
        state: autopilotStates.get(tab.id) || null,
        message: msg,
      };
    }
    if (preSnapshot.state === "OTP_GATE" || preSnapshot.otpKind) {
      const msg = "当前处于验证码验证环节，请先完成验证后再执行自愈修复";
      return {
        ok: false,
        attempted: 0,
        repaired: 0,
        remaining: 0,
        repairedLabels: [],
        skippedReasons: [msg],
        report: emptyReport,
        snapshot: preSnapshot,
        state: autopilotStates.get(tab.id) || null,
        message: msg,
      };
    }
    if (preSnapshot.state === "LOGIN_WALL") {
      const msg = "当前页面需要先登录账号，请登录后再执行自愈修复";
      return {
        ok: false,
        attempted: 0,
        repaired: 0,
        remaining: 0,
        repairedLabels: [],
        skippedReasons: [msg],
        report: emptyReport,
        snapshot: preSnapshot,
        state: autopilotStates.get(tab.id) || null,
        message: msg,
      };
    }

    const plan = await collectValidationPlanOnTab(tab, opts, { signal });
    const beforeIds = new Set(plan.report.items.map((item) => item.id));
    const repairablePairs = plan.repairPairs || [];

    const stateBase =
      existingState ||
      autopilotStates.get(tab.id) ||
      (userTriggered
        ? createInitialAutopilotTabState(tab.id, { mode: tab.autopilotRunOpts?.mode || "copilot" })
        : null);

    if (!repairablePairs.length) {
      const message =
        plan.report.total === 0
          ? "当前页面校验体检通过，未发现报错或必填空缺"
          : `当前 ${plan.report.total} 项校验问题均需人工核对或补充（已避免无依据猜测）`;
      let updatedState = stateBase;
      if (updatedState) {
        updatedState = {
          ...updatedState,
          validationReport: plan.report,
          lastRepairSummary: {
            attempted: 0,
            repaired: 0,
            remaining: plan.report.total,
            at: Date.now(),
            message,
          },
          manualCount: plan.report.manualCount,
          lastPageState: preSnapshot.state,
          stepInfo: preSnapshot.stepInfo || updatedState.stepInfo,
        };
        if (!existingState) {
          updatedState = emitAutopilotState(tab, updatedState);
        }
      }
      syncTabStatusValidation(tab, plan.report, 0);
      return {
        ok: true,
        attempted: 0,
        repaired: 0,
        remaining: plan.report.total,
        repairedLabels: [],
        skippedReasons: plan.report.items.filter((i) => !i.repairable).map((i) => `${i.label}：需人工处理`),
        report: plan.report,
        snapshot: { ...preSnapshot, validationReport: plan.report },
        state: updatedState,
        message,
      };
    }

    if (stateBase && !existingState) {
      emitAutopilotState(tab, {
        ...stateBase,
        phase: "healing",
        validationReport: plan.report,
        pauseReason: `正在安全自愈 ${repairablePairs.length} 项校验问题…`,
      });
    }

    // Build an adapter without taskId so fillFields doesn't fail on absent data-cp-task,
    // while strictly checking navigation/abort via stillOnPage.
    const repairAdapter = {
      ...electronAdapter(tab, null, { allowBackground: true }),
      taskId: undefined,
      stillOnPage: (url) => !wc.isDestroyed() && wc.getURL() === url && !signal?.aborted,
    };

    const fillBatch = repairablePairs.map((pair) => ({
      ...pair,
      retry: true,
      forceOverwrite: true,
      manualOverride: !!userTriggered,
    }));

    const fillRes = await fillFrames(repairAdapter, fillBatch, plan.frameById, initialUrl).catch(() => ({
      filled: [],
      failed: repairablePairs.map((p) => p.label || p.id),
      skipped: [],
      reasons: {},
    }));

    await waitDomQuietOnTab(tab, 320, 1800);
    await sleepAbortable(150, signal);

    // Re-validate immediately after repair to refresh exact remaining error count!
    const afterPlan = await collectValidationPlanOnTab(tab, opts, { signal });
    const afterSnapshot = await inspectTabPageState(tab);
    afterSnapshot.validationReport = afterPlan.report;
    afterSnapshot.fieldStats = {
      ...afterSnapshot.fieldStats,
      validationErrors: Math.max(afterSnapshot.fieldStats?.validationErrors || 0, afterPlan.report.validationErrorCount),
      emptyRequired: Math.max(afterSnapshot.fieldStats?.emptyRequired || 0, afterPlan.report.emptyRequiredCount),
      uncheckedAgreements: Math.max(afterSnapshot.fieldStats?.uncheckedAgreements || 0, afterPlan.report.uncheckedAgreementCount),
    };

    const afterIds = new Set(afterPlan.report.items.map((item) => item.id));
    const repairedIds = [...beforeIds].filter((id) => !afterIds.has(id));
    const repairedSet = new Set(repairedIds);
    const repairedLabels = repairablePairs
      .filter((p) => repairedSet.has(p.id) || (fillRes.filled || []).includes(p.id))
      .map((p) => p.label || p.id);
    const repaired = repairedIds.length;
    const remaining = afterPlan.report.total;
    const skippedReasons = Object.entries(fillRes.reasons || {}).map(([k, v]) => `${k}：${v}`);

    const message =
      repaired > 0 && remaining === 0
        ? `已自愈修复 ${repaired} 项，复检全部通过`
        : repaired > 0
          ? `已自愈修复 ${repaired} 项，复检剩余 ${remaining} 项（可自动修复 ${afterPlan.report.repairableCount} 项、需人工处理 ${afterPlan.report.manualCount} 项）`
          : remaining === 0
            ? "复检已无校验报错"
            : `尝试修复 ${repairablePairs.length} 项后仍有 ${remaining} 项报错，建议定位到网页手动核对`;

    let updatedState = stateBase;
    if (updatedState) {
      const fp = afterSnapshot.pageFingerprint || preSnapshot.pageFingerprint || "";
      const healedFingerprints = [...(updatedState.healedFingerprints || [])];
      if (fp && !healedFingerprints.includes(fp)) healedFingerprints.push(fp);

      const nextState = {
        ...updatedState,
        healedCount: (updatedState.healedCount || 0) + repaired,
        manualCount: afterPlan.report.manualCount,
        healedFingerprints,
        validationReport: afterPlan.report,
        lastRepairSummary: {
          attempted: repairablePairs.length,
          repaired,
          remaining,
          at: Date.now(),
          message,
        },
        lastPageState: afterSnapshot.state,
        stepInfo: afterSnapshot.stepInfo || updatedState.stepInfo,
        sameFingerprintCount: repaired > 0 ? 0 : updatedState.sameFingerprintCount || 0,
      };
      appendAutopilotLog(nextState, "healing", afterSnapshot.state, message);

      // Only transition resting phase when invoked standalone outside an active runAutopilotLoop.
      if (!existingState && !nextState.running) {
        if (afterSnapshot.state === "REVIEW_AND_SUBMIT") {
          nextState.phase = "ready_to_submit";
          nextState.pendingAction = null;
          nextState.pauseReason =
            remaining > 0
              ? `已到达最终提交页（${formatValidationSummary(afterPlan.report, afterSnapshot.fieldStats)}），请处理核对后再亲自点击提交`
              : "已自愈并通过校验，表单已准备就绪——出于安全保护不会代点最终提交，请核对后亲自点击提交";
        } else if (remaining === 0 && afterSnapshot.ctas?.next && !afterSnapshot.ctas.next.disabled) {
          nextState.phase = "awaiting_confirm";
          nextState.pendingAction = {
            kind: "next",
            text: afterSnapshot.ctas.next.text,
            selectorHint: afterSnapshot.ctas.next.selectorHint,
            frameIndex: afterSnapshot.ctas.next.frameIndex,
          };
          nextState.pauseReason = `自愈复检通过，确认点击「${afterSnapshot.ctas.next.text}」进入下一步？`;
        } else if (remaining > 0) {
          nextState.phase = "paused_user_input";
          nextState.pendingAction = null;
          nextState.pauseReason = `${formatValidationSummary(afterPlan.report, afterSnapshot.fieldStats)}，请定位处理后再继续`;
        } else {
          nextState.phase = nextState.phase === "healing" ? "idle" : nextState.phase;
          nextState.pendingAction = null;
          nextState.pauseReason = null;
        }
        updatedState = emitAutopilotState(tab, nextState);
      } else {
        updatedState = nextState;
      }
    }

    syncTabStatusValidation(tab, afterPlan.report, repaired);

    return {
      ok: true,
      attempted: repairablePairs.length,
      repaired,
      remaining,
      repairedLabels,
      skippedReasons,
      report: afterPlan.report,
      snapshot: afterSnapshot,
      state: updatedState,
      message,
    };
  }

  async function locateValidationIssueOnTab(tab, options = {}) {
    if (!tab || tab.view.webContents.isDestroyed()) {
      return { highlighted: 0, focused: false, total: 0, index: 0, targetId: null, targetLabel: null, targetMessage: null };
    }
    const wc = tab.view.webContents;
    const existingAp = autopilotStates.get(tab.id);
    let report = !options?.refresh ? existingAp?.validationReport || null : null;
    if (!report || !report.items?.length) {
      const plan = await collectValidationPlanOnTab(tab, tab.autopilotRunOpts || {}, { withProfile: false });
      report = plan.report;
      if (existingAp) {
        emitAutopilotState(tab, { ...existingAp, validationReport: report });
      }
    }
    const items = report?.items || [];
    if (!items.length) {
      return { highlighted: 0, focused: false, total: 0, index: 0, targetId: null, targetLabel: null, targetMessage: null };
    }

    const ids = items.map((item) => item.id).filter(Boolean);
    let targetIdx = 0;
    if (typeof options?.focusId === "string" && options.focusId) {
      const hit = items.findIndex((item) => item.id === options.focusId);
      targetIdx = hit >= 0 ? hit : 0;
    } else if (typeof options?.index === "number" && Number.isFinite(options.index)) {
      targetIdx = ((Math.floor(options.index) % items.length) + items.length) % items.length;
    }
    const target = items[targetIdx];
    const targetId = target?.id || ids[0] || null;

    wc.focus?.();
    let highlighted = 0;
    let focused = false;
    const runHighlight = async (allIds, focusTarget) => {
      let h = 0;
      let f = false;
      for (const frame of allFrames(wc)) {
        const res = await frame
          .executeJavaScript(`(${highlightUnfilledFields.toString()})(${JSON.stringify(allIds)}, ${JSON.stringify(focusTarget || "")})`)
          .catch(() => null);
        if (res) {
          h += res.highlighted || 0;
          if (res.focused) f = true;
        }
      }
      return { h, f };
    };

    const firstPass = await runHighlight(ids, targetId);
    highlighted = firstPass.h;
    focused = firstPass.f;

    // If DOM re-rendered and dropped data-cp-fill-id markers, refresh tags once and retry locate.
    if (!focused && targetId) {
      const refreshed = await collectValidationPlanOnTab(tab, tab.autopilotRunOpts || {}, { withProfile: false });
      const freshItems = refreshed.report.items || [];
      if (freshItems.length) {
        const freshIds = freshItems.map((it) => it.id).filter(Boolean);
        const freshIdx = Math.min(targetIdx, freshItems.length - 1);
        const freshTarget = freshItems[freshIdx];
        const secondPass = await runHighlight(freshIds, freshTarget.id);
        highlighted = secondPass.h;
        focused = secondPass.f;
        if (existingAp) emitAutopilotState(tab, { ...existingAp, validationReport: refreshed.report });
        return {
          highlighted,
          focused,
          total: freshItems.length,
          index: freshIdx,
          targetId: freshTarget.id,
          targetLabel: freshTarget.label,
          targetMessage: freshTarget.message,
        };
      }
    }

    return {
      highlighted,
      focused,
      total: items.length,
      index: targetIdx,
      targetId,
      targetLabel: target?.label || null,
      targetMessage: target?.message || null,
    };
  }

  async function runAutopilotLoop(tab, runOpts = {}, { resume = false, confirmStep = false, repairRequested = false, byUser = false } = {}) {
    if (!tab || tab.view.webContents.isDestroyed()) return null;
    if (autopilotTasks.has(tab.id)) {
      stopAutopilot(tab.id, "重新启动网申领航", "idle");
    }
    const controller = new AbortController();
    const signal = controller.signal;
    // autoStarted: 批量连投 or 我的清单 started this run, not the applicant pressing 开始 on this page.
    // It holds for this run only, never for a later 开始.
    const autoStarted = !!runOpts.autoStarted;
    tab.autopilotRunOpts = {
      ...(tab.autopilotRunOpts || {}),
      ...runOpts,
    };
    delete tab.autopilotRunOpts.autoStarted;
    const effectiveOpts = tab.autopilotRunOpts;
    let state = resume && autopilotStates.get(tab.id)
      ? {
          ...autopilotStates.get(tab.id),
          mode: effectiveOpts.mode === "autorun" ? "autorun" : autopilotStates.get(tab.id).mode || "copilot",
          running: true,
          pauseReason: null,
          confirmedStep: !!confirmStep,
          repairRequested: !!repairRequested,
          sameFingerprintCount: 0,
          sameActionCount: 0,
          lastActionSignature: null,
          totalIterations: 0,
          // The user acted (logged in, closed a pop-up, ticked a box): 投递 may be pressed again.
          applyClickedFingerprints: [],
          // 继续 pressed by the applicant counts as their own go-ahead on this site.
          requireKnownSite: byUser ? false : !!autopilotStates.get(tab.id).requireKnownSite,
          awaitingOwnApply: null,
        }
      : {
          ...createInitialAutopilotTabState(tab.id, {
            mode: effectiveOpts.mode === "autorun" ? "autorun" : "copilot",
            maxSteps: effectiveOpts.maxSteps,
            requireKnownSite: autoStarted,
          }),
          running: true,
          phase: "inspecting",
          confirmedStep: !!confirmStep,
          repairRequested: !!repairRequested,
          // An auto-started run keeps its bar hidden until it knows the page is worth one.
          quietLook: autoStarted,
        };
    autopilotTasks.set(tab.id, { controller, options: effectiveOpts });
    state = emitAutopilotState(tab, state);
    // A 批量连投 tab's entry follows 领航 the applicant runs on it (继续, 开始, or after pressing 投递
    // themselves). The batch's own runs report through the batch instead.
    const priorFill = tab.fillState ? { ...tab.fillState } : null;
    const tracksBatchEntry = !!tab.batchMeta && !tab.batchAutopilot && priorFill?.status !== "recorded";
    if (tracksBatchEntry) {
      tab.fillState = { ...(priorFill || { filled: 0, manual: 0, uploaded: 0 }), status: "filling", message: "领航正在接着处理这个岗位…", updatedAt: Date.now() };
      sendTabsState();
    }
    let superseded = false;

    let afterStepChange = false;
    let prevFingerprint = state.lastFingerprint || null;
    const maxLoopIterations = Math.max((state.maxSteps || MAX_AUTOPILOT_STEPS) * 2, 16);
    // 填表会加段落、露出联动字段、冒出校验提示，页面指纹跟着变。只认指纹的话，同一步会被当成
    // 没填过的新页面整页重填好几遍，最后被防循环拦下。这里记住「这一步填过 / 自愈过」，点了下一步才清掉。
    let filledStepKey = null;
    let healedStepKey = null;

    try {
      while (!signal.aborted && state.running && !tab.view.webContents.isDestroyed()) {
        state.totalIterations = (state.totalIterations || 0) + 1;
        if (state.totalIterations > maxLoopIterations) {
          state.running = false;
          state.phase = "paused_user_input";
          state.pendingAction = null;
          state.pauseReason = `领航已执行 ${maxLoopIterations} 轮仍未结束，已自动暂停以防反复循环，请检查当前页面`;
          appendAutopilotLog(state, "paused_user_input", state.lastPageState || "UNKNOWN", state.pauseReason);
          emitAutopilotState(tab, state);
          break;
        }
        state.phase = "inspecting";
        emitAutopilotState(tab, state);
        const snapshot = await inspectStableTabSnapshot(tab, { prevFingerprint, afterStepChange, signal });
        if (signal.aborted || tab.view.webContents.isDestroyed()) break;

        const fp = snapshot.pageFingerprint || "";
        const stepKey = formStepKey(fp);
        if (stepKey && stepKey === filledStepKey && !state.filledFingerprints.includes(fp)) state.filledFingerprints.push(fp);
        if (stepKey && stepKey === healedStepKey && !(state.healedFingerprints || []).includes(fp)) {
          state.healedFingerprints = [...(state.healedFingerprints || []), fp];
        }
        const alreadyFilledHere = !!fp && (state.filledFingerprints || []).includes(fp);

        // Run validatePageFields() & repairability classification before deciding to advance or submit.
        const shouldInspectValidation =
          (snapshot.state === "FORM_STEP" || snapshot.state === "REVIEW_AND_SUBMIT") &&
          (alreadyFilledHere ||
            afterStepChange ||
            (snapshot.fieldStats?.validationErrors || 0) > 0 ||
            (snapshot.fieldStats?.emptyRequired || 0) > 0 ||
            (snapshot.fieldStats?.uncheckedAgreements || 0) > 0);

        if (shouldInspectValidation) {
          const valPlan = await collectValidationPlanOnTab(tab, effectiveOpts, { signal });
          if (signal.aborted || tab.view.webContents.isDestroyed()) break;
          snapshot.validationReport = valPlan.report;
          snapshot.fieldStats = {
            ...snapshot.fieldStats,
            validationErrors: Math.max(snapshot.fieldStats?.validationErrors || 0, valPlan.report.validationErrorCount),
            emptyRequired: Math.max(snapshot.fieldStats?.emptyRequired || 0, valPlan.report.emptyRequiredCount),
            uncheckedAgreements: Math.max(snapshot.fieldStats?.uncheckedAgreements || 0, valPlan.report.uncheckedAgreementCount),
          };
          state.validationReport = valPlan.report;
          state.manualCount = valPlan.report.manualCount;
        } else if (snapshot.state !== "FORM_STEP" && snapshot.state !== "REVIEW_AND_SUBMIT") {
          state.validationReport = null;
        }

        const clickedNextTriggeredErrors =
          afterStepChange &&
          fp &&
          fp === state.lastFingerprint &&
          (snapshot.validationReport?.total || 0) > 0 &&
          !(state.healedFingerprints || []).includes(fp);

        if (fp && fp === state.lastFingerprint) {
          state.sameFingerprintCount = clickedNextTriggeredErrors ? 1 : (state.sameFingerprintCount || 0) + 1;
        } else {
          state.lastFingerprint = fp;
          state.sameFingerprintCount = 0;
        }
        prevFingerprint = fp;
        afterStepChange = false;

        state.lastPageState = snapshot.state;
        state.stepInfo = snapshot.stepInfo || state.stepInfo;
        state.otpKind = snapshot.otpKind || null;
        state.captchaReason = snapshot.captchaReason || null;

        const decision = decideNextAutopilotAction(snapshot, state);
        if (decision.type === "FILL_FORM" || decision.type === "REPAIR_VALIDATION" || decision.type === "CLICK_NEXT" || decision.type === "CLICK_APPLY" || decision.type === "UPLOAD_RESUME" || decision.type === "FETCH_EMAIL_OTP") {
          const sig = `${decision.type}|${snapshot.state}`;
          if (sig === state.lastActionSignature) {
            state.sameActionCount = (state.sameActionCount || 0) + 1;
          } else {
            state.lastActionSignature = sig;
            state.sameActionCount = 1;
          }
          if (state.sameActionCount > 3) {
            state.running = false;
            state.phase = "paused_user_input";
            state.pendingAction = null;
            state.pauseReason = "连续多次执行相同操作但页面没有进展，已自动暂停以防反复循环，请检查当前页面后再决定是否继续";
            appendAutopilotLog(state, "paused_user_input", snapshot.state, state.pauseReason);
            emitAutopilotState(tab, state);
            break;
          }
        } else {
          state.lastActionSignature = null;
          state.sameActionCount = 0;
        }
        // A page with nothing to apply on (a list, a home page) opened that way stays as it is,
        // with no 领航 bar popping up over it.
        if (autoStarted && state.stepCount === 0 && (snapshot.state === "JOB_LIST" || snapshot.state === "UNKNOWN")) {
          state.running = false;
          state.phase = "idle";
          state.pendingAction = null;
          state.pauseReason = null;
          state.quietLook = false;
          emitAutopilotState(tab, state);
          break;
        }
        state.quietLook = false;
        appendAutopilotLog(state, decision.phase, snapshot.state, decision.message);

        if (decision.type === "COMPLETE") {
          state.running = false;
          state.phase = "submitted";
          state.pendingAction = null;
          state.pauseReason = null;
          state.validationReport = null;
          emitAutopilotState(tab, state);
          break;
        }

        if (decision.type === "PAUSE") {
          state.running = false;
          state.phase = decision.phase;
          state.pendingAction = null;
          state.confirmedStep = false;
          state.repairRequested = false;
          state.pauseReason = decision.reason;
          // An unknown site's 投递 is the applicant's: once they press it and its form shows, 领航 goes on.
          state.awaitingOwnApply = decision.gate === "unknown_site" ? Date.now() : null;
          emitAutopilotState(tab, state);
          break;
        }

        if (decision.type === "AWAIT_CONFIRM") {
          state.running = false;
          state.phase = "awaiting_confirm";
          state.pendingAction = {
            kind: decision.actionKind,
            text: decision.cta.text,
            selectorHint: decision.cta.selectorHint,
            frameIndex: decision.cta.frameIndex,
          };
          state.pauseReason = decision.message;
          emitAutopilotState(tab, state);
          break;
        }

        if (decision.type === "FETCH_EMAIL_OTP") {
          state.phase = "paused_otp_email";
          emitAutopilotState(tab, state);
          let otpFilled = false;
          try {
            const wc = tab.view.webContents;
            const res = await fetch(`http://localhost:${port}/api/desktop-browser/email-otp`, {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ url: wc.getURL(), title: wc.getTitle() }),
              signal,
            });
            const data = res.ok ? await res.json().catch(() => null) : null;
            const code = data?.candidates?.[0]?.code;
            if (code && !signal.aborted) {
              for (const frame of allFrames(wc)) {
                const fillRes = await frame.executeJavaScript(`(${fillOtpInPage.toString()})(${JSON.stringify(String(code))})`).catch(() => null);
                if (fillRes && fillRes.filled) {
                  otpFilled = true;
                  appendAutopilotLog(state, "filling", snapshot.state, `已自动填入邮箱验证码（${String(code).slice(0, 2)}****）`);
                  sendOtpState(tab, null);
                  break;
                }
              }
            }
          } catch {
            // Fall through to manual OTP pause cleanly.
          }
          if (!otpFilled) {
            state.running = false;
            state.phase = "paused_otp_email";
            state.pauseReason = "暂未在已绑定邮箱中找到新验证码，请查收邮箱后手动填写验证码再点继续";
            emitAutopilotState(tab, state);
            break;
          }
          await waitDomQuietOnTab(tab, 600, 3000, signal);
          if (signal.aborted) break;
          state.stepCount += 1;
          afterStepChange = true;
          continue;
        }

        if (decision.type === "UPLOAD_RESUME") {
          const resumeId = effectiveOpts.resumeVersionId || tab.resumeVersionId;
          if (!resumeId) {
            state.running = false;
            state.phase = "paused_user_input";
            state.pauseReason = "请先在顶部工具栏选择要上传的简历版本，再点继续";
            emitAutopilotState(tab, state);
            break;
          }
          state.phase = "filling";
          emitAutopilotState(tab, state);
          const task = { id: crypto.randomUUID(), controller, reason: null, allowBackground: !!effectiveOpts.background };
          const adapter = electronAdapter(tab, task, { allowBackground: !!effectiveOpts.background });
          const uploaded = await adapter.uploadResume(resumeId).catch(() => 0);
          if (fp && !state.uploadedFingerprints.includes(fp)) state.uploadedFingerprints.push(fp);
          if (uploaded > 0) {
            appendAutopilotLog(state, "filling", snapshot.state, `已上传简历（${uploaded} 处），等待网页解析完成…`);
            filledStepKey = null;
            healedStepKey = null;
            await waitDomQuietOnTab(tab, 700, 4000, signal);
            if (signal.aborted) break;
            state.stepCount += 1;
            afterStepChange = true;
            continue;
          }
          state.running = false;
          state.phase = "paused_user_input";
          state.pauseReason = "未能自动触发该页面的简历上传按钮，请手动上传简历后再点继续";
          emitAutopilotState(tab, state);
          break;
        }

        if (decision.type === "FILL_FORM") {
          state.phase = "filling";
          emitAutopilotState(tab, state);
          const fillResult = await runAutofillOnTab(tab, effectiveOpts.resumeVersionId || tab.resumeVersionId, {
            allowBackground: !!effectiveOpts.background,
            positionId: effectiveOpts.positionId || tab.positionId || undefined,
            variantId: effectiveOpts.variantId || tab.variantId || undefined,
            modules: effectiveOpts.modules,
            expandBlocks: effectiveOpts.expandBlocks !== false,
            saveBlocks: !!effectiveOpts.saveBlocks,
            agreeTerms: !!effectiveOpts.agreeTerms,
            uploadResume: effectiveOpts.uploadResume !== false,
            uploadAttachments: effectiveOpts.uploadAttachments !== false,
            aiMode: effectiveOpts.aiMode === "fill" || effectiveOpts.aiMode === "off" || effectiveOpts.aiMode === "cache" ? effectiveOpts.aiMode : "cache",
          }).catch((err) => ({ phase: "error", message: err?.message || "填表失败" }));
          if (signal.aborted) break;
          if (fillResult?.phase === "error") {
            state.running = false;
            state.phase = /已暂停|已停止/.test(fillResult.message || "") ? "stopped" : "error";
            state.pauseReason = fillResult.message || "自动填写失败";
            emitAutopilotState(tab, state);
            break;
          }
          if (fillResult?.summary) {
            state.filledCount += fillResult.summary.filled || 0;
            state.aiFilledCount += fillResult.summary.aiFilled || 0;
            state.healedCount += fillResult.summary.healed || 0;
            state.manualCount = fillResult.summary.manual || 0;
          }
          if (fp && !state.filledFingerprints.includes(fp)) state.filledFingerprints.push(fp);
          filledStepKey = stepKey;
          appendAutopilotLog(
            state,
            fillResult?.summary?.healed ? "healing" : "filling",
            snapshot.state,
            fillResult?.message || `本页已填 ${fillResult?.summary?.filled || 0} 项`
          );
          // Give delayed blur/change validators a brief window to surface errors before next inspect.
          await waitDomQuietOnTab(tab, 450, 2200, signal);
          if (signal.aborted) break;
          await sleepAbortable(150, signal);
          continue;
        }

        if (decision.type === "REPAIR_VALIDATION") {
          state.phase = "healing";
          state.repairRequested = false;
          emitAutopilotState(tab, state);
          const repairRes = await runValidationRepairOnTab(tab, effectiveOpts, {
            userTriggered: false,
            signal,
            existingState: state,
          });
          if (signal.aborted) break;
          if (repairRes?.state) {
            state = {
              ...repairRes.state,
              running: true,
              repairRequested: false,
            };
          }
          if (fp && !(state.healedFingerprints || []).includes(fp)) {
            state.healedFingerprints = [...(state.healedFingerprints || []), fp];
          }
          healedStepKey = stepKey;
          if (repairRes?.repaired > 0) {
            state.sameFingerprintCount = 0;
          }
          emitAutopilotState(tab, state);
          continue;
        }

        if (decision.type === "CLICK_APPLY" || decision.type === "CLICK_NEXT") {
          // HARD SAFETY INVARIANT: never invoke clickAutopilotAction with "submit".
          const safeActionKind = decision.type === "CLICK_APPLY" ? "apply" : "next";
          state.phase = decision.phase;
          state.pendingAction = null;
          state.confirmedStep = false;
          state.repairRequested = false;
          emitAutopilotState(tab, state);
          const frames = allFrames(tab.view.webContents);
          const targetFrame = frames[decision.cta?.frameIndex] || frames[0];
          const clickedAt = Date.now();
          const clickRes = targetFrame
            ? await targetFrame.executeJavaScript(
                `(${clickAutopilotAction.toString()})(${JSON.stringify(safeActionKind)}, ${JSON.stringify(decision.cta?.text || "")})`
              ).catch(() => ({ clicked: false, reason: "execute_failed" }))
            : { clicked: false, reason: "no_frame" };
          if (!clickRes || !clickRes.clicked) {
            state.running = false;
            state.phase = "paused_user_input";
            state.pauseReason = `未能自动点击「${decision.cta?.text || "下一步"}」（${clickRes?.reason || "按钮不可点"}），请手动点击后继续`;
            emitAutopilotState(tab, state);
            break;
          }
          state.stepCount += 1;
          afterStepChange = true;
          filledStepKey = null;
          healedStepKey = null;
          if (safeActionKind === "apply" && fp) {
            state.applyClickedFingerprints = [...new Set([...(state.applyClickedFingerprints || []), fp])].slice(-20);
          }
          appendAutopilotLog(state, decision.phase, snapshot.state, `已点击「${clickRes.text || decision.cta?.text || "下一步"}」，等待页面切换…`);
          await sleepAbortable(450, signal);
          await waitDomQuietOnTab(tab, 600, 3500, signal);
          if (signal.aborted) break;
          const child = tab.lastOpenedChild && tab.lastOpenedChild.at >= clickedAt
            ? tabs.find((t) => t.id === tab.lastOpenedChild.id && !t.view.webContents.isDestroyed())
            : null;
          if (child) {
            tab.lastOpenedChild = null;
            appendAutopilotLog(state, decision.phase, snapshot.state, "网申表单在新标签页打开了，领航跟过去接着填");
            state.running = false;
            state.phase = "stopped";
            state.pauseReason = "网申表单在新标签页打开了，领航已跟过去";
            emitAutopilotState(tab, state);
            handOverToChild(tab, child);
            child.batchAutopilot = !!tab.batchAutopilot;
            const childOpts = { ...effectiveOpts, autoStarted: !!state.requireKnownSite };
            const run = new Promise((resolve) => {
              setTimeout(() => resolve(runAutopilotLoop(child, childOpts, { resume: false }).catch(() => null)), 0);
            });
            autopilotFollowups.set(tab.id, { childId: child.id, run });
            void run.finally(() => { if (autopilotFollowups.get(tab.id)?.run === run) autopilotFollowups.delete(tab.id); });
            break;
          }
          continue;
        }

        // Defensive fallback: never spin infinitely on unknown decision.
        state.running = false;
        state.phase = "paused_user_input";
        state.pauseReason = "领航已暂停，请检查当前页面";
        emitAutopilotState(tab, state);
        break;
      }
    } catch (err) {
      if (!signal.aborted) {
        state.running = false;
        state.phase = "error";
        state.pauseReason = err?.message || "网申领航异常中断";
        emitAutopilotState(tab, state);
      }
    } finally {
      const current = autopilotTasks.get(tab.id);
      if (current && current.controller === controller) {
        autopilotTasks.delete(tab.id);
      }
      // 重新启动 started another run on this tab: that run reports the entry.
      superseded = !!current && current.controller !== controller;
    }
    const finalState = autopilotStates.get(tab.id) || state;
    if (tracksBatchEntry && !superseded && !autopilotFollowups.has(tab.id)) noteFollowedBatchEntry(tab, finalState, priorFill);
    return finalState;
  }

  handle("browser:autopilot-inspect", async (_e, tabId) => {
    const tab = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!tab) return null;
    return inspectTabPageState(tab);
  });

  handle("browser:autopilot-validate", async (_e, tabId) => {
    const tab = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!tab) return summarizeValidationIssues([]);
    const plan = await collectValidationPlanOnTab(tab, tab.autopilotRunOpts || {});
    const existing = autopilotStates.get(tab.id);
    if (existing && !existing.running) {
      emitAutopilotState(tab, {
        ...existing,
        validationReport: plan.report,
        manualCount: plan.report.manualCount,
      });
    }
    syncTabStatusValidation(tab, plan.report, 0);
    return plan.report;
  });

  handle("browser:autopilot-repair", async (_e, options = {}) => {
    const tab = typeof options?.tabId === "number" ? tabs.find((t) => t.id === options.tabId) : activeTab();
    if (!tab) return null;
    const opts = { ...(tab.autopilotRunOpts || {}), ...(options || {}) };
    return runValidationRepairOnTab(tab, opts, { userTriggered: true });
  });

  handle("browser:autopilot-locate", async (_e, options = {}) => {
    const tab = typeof options?.tabId === "number" ? tabs.find((t) => t.id === options.tabId) : activeTab();
    if (!tab) {
      return { highlighted: 0, focused: false, total: 0, index: 0, targetId: null, targetLabel: null, targetMessage: null };
    }
    return locateValidationIssueOnTab(tab, options || {});
  });

  handle("browser:autopilot-state", (_e, tabId) => {
    const targetId = typeof tabId === "number" ? tabId : activeId;
    return targetId != null ? autopilotStates.get(targetId) || null : null;
  });

  handle("browser:autopilot-start", async (_e, options = {}) => {
    const tab = typeof options?.tabId === "number" ? tabs.find((t) => t.id === options.tabId) : activeTab();
    if (!tab) return null;
    // Start non-blocking so the UI receives live phase updates immediately.
    void runAutopilotLoop(tab, options || {}, { resume: false, confirmStep: false });
    return autopilotStates.get(tab.id) || createInitialAutopilotTabState(tab.id, options);
  });

  handle("browser:autopilot-confirm", async (_e, tabId) => {
    const tab = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!tab) return null;
    void runAutopilotLoop(tab, tab.autopilotRunOpts || {}, { resume: true, confirmStep: true, byUser: true });
    return autopilotStates.get(tab.id) || null;
  });

  handle("browser:autopilot-resume", async (_e, tabId) => {
    const tab = typeof tabId === "number" ? tabs.find((t) => t.id === tabId) : activeTab();
    if (!tab) return null;
    void runAutopilotLoop(tab, tab.autopilotRunOpts || {}, { resume: true, confirmStep: false, byUser: true });
    return autopilotStates.get(tab.id) || null;
  });

  handle("browser:autopilot-stop", (_e, tabId) => {
    const targetId = typeof tabId === "number" ? tabId : activeId;
    if (targetId == null) return { ok: false };
    stopAutopilot(targetId, "已手动停止网申领航", "stopped");
    if (fillingTabs.has(targetId)) stopFillTask(targetId, PAUSED, { force: true });
    return { ok: true };
  });

  handle("browser:focus-field", async (_e, id) => {
    const tab = activeTab(); if (!tab || typeof id !== "string") return;
    tab.view.webContents.focus?.();
    for (const frame of allFrames(tab.view.webContents)) if (await frame.executeJavaScript(`(${focusFormField.toString()})(${JSON.stringify(id)})`).catch(() => false)) break;
  });
  handle("browser:locate-unfilled", async (_e, ids, focusId) => {
    const tab = activeTab();
    if (!tab || !Array.isArray(ids) || !ids.length) return { highlighted: 0, focused: false };
    tab.view.webContents.focus?.();
    let highlighted = 0;
    let focused = false;
    for (const frame of allFrames(tab.view.webContents)) {
      const res = await frame.executeJavaScript(`(${highlightUnfilledFields.toString()})(${JSON.stringify(ids)}, ${JSON.stringify(focusId || "")})`).catch(() => null);
      if (res) {
        highlighted += res.highlighted || 0;
        if (res.focused) focused = true;
      }
    }
    return { highlighted, focused };
  });
  // 资料卡: the value goes into the box last clicked into on the page, in whichever frame that was.
  handle("browser:insert-profile-value", async (_e, value) => {
    const tab = activeTab();
    if (!tab || typeof value !== "string" || !value || value.length > 20000) return { ok: false, reason: "先打开网申页面" };
    const wc = tab.view.webContents;
    let target = null;
    let latest = 0;
    for (const frame of allFrames(wc)) {
      const at = await frame.executeJavaScript(`(${lastFieldFocusAt.toString()})()`).catch(() => 0);
      if (at > latest) { latest = at; target = frame; }
    }
    if (!target) return { ok: false, reason: "先在网页上点一下要填的输入框" };
    wc.focus();
    return target.executeJavaScript(`(${insertIntoLastField.toString()})(${JSON.stringify(value)})`).catch(() => ({ ok: false, reason: "这个页面不让写入，请复制后粘贴" }));
  });

  // 框选填写: the applicant drags a box over the page; null when cancelled.
  handle("browser:pick-region", async () => {
    const tab = activeTab();
    if (!tab) return null;
    const wc = tab.view.webContents;
    wc.focus();
    const rect = await wc.mainFrame.executeJavaScript(`(${pickPageRegion.toString()})()`, true).catch(() => null);
    return rect && activeTab() === tab ? rect : null;
  });

  function validJdPageForTab(tab, wc) {
    if (!tab?.jdPage) return null;
    const visited = new Set(wc.navigationHistory.getAllEntries().map((entry) => entry.url));
    const lastSent = [...(tab.sentForms || [])].sort((a, b) => b.at - a.at)[0];
    const jdHere = tab.jdPage?.fromOpener ? inheritedJdFits(tab.jdPage.url, tab.landing, [wc.getURL(), lastSent?.url].filter(Boolean)) : visited.has(tab.jdPage?.url);
    return Date.now() - tab.jdPage.at < 2 * 3600_000 && jdHere ? tab.jdPage : null;
  }

  handle("browser:application-snapshot", async (_e, snapshotOptions = {}) => {
    const tab = activeTab(); if (!tab) return null;
    const wc = tab.view.webContents;
    const fields = [];
    for (const frame of allFrames(wc)) {
      await frame.executeJavaScript(`(${readCurrentApplicationFields.toString()})()`).catch(() => {});
      fields.push(...((await frame.executeJavaScript(`(${collectApplicationFields.toString()})(${JSON.stringify(tab.positionId ? `job:v1:${tab.positionId}` : portalContext(tab.archiveUrl || wc.getURL()))})`).catch(() => [])) || []));
    }
    // What the tab went through before the success page — the job page's
    // title usually names both the role and the employer — for working out
    // which application this was.
    const visited = new Set(wc.navigationHistory.getAllEntries().map((entry) => entry.url));
    const history = historySinceMark(tab.historyMark, tab.lastSendAt, wc.navigationHistory.getAllEntries().slice(0, wc.navigationHistory.getActiveIndex() + 1))
      .filter((entry) => /^https?:/i.test(entry.url)).slice(-15).map((entry) => ({ url: entry.url.slice(0, 2000), title: String(entry.title || "").slice(0, 300) }));
    const page = await wc.executeJavaScript(`(() => ({ text: (${capturePageText.toString()})().slice(0, 4000), siteName: (document.querySelector('meta[property="og:site_name"], meta[name="application-name"]') || {}).content || "" }))()`).catch(() => ({ text: "", siteName: "" }));
    const jdPage = validJdPageForTab(tab, wc);
    // Nothing readable here (the 投递成功 page): the form as it was sent, all its
    // steps — the newest, then the earlier ones on the same site within the hour
    // before each — merged, later answers winning.
    if (!fields.length) {
      const steps = [];
      const hostOf = (url) => { try { return new URL(url).hostname; } catch { return ""; } };
      for (const step of [...(tab.sentForms || [])].sort((a, b) => b.at - a.at)) {
        const newer = steps[steps.length - 1];
        if (!newer) {
          if (Date.now() - step.at > 3 * 3600_000 || !(visited.has(step.url) || hostOf(step.url) === hostOf(wc.getURL()))) break;
          steps.push(step);
        } else if (hostOf(step.url) === hostOf(newer.url) && newer.at - step.at < 3600_000) steps.push(step);
        else break;
      }
      // A later step's answer replaces the same question from an earlier step; within
      // one step a repeated label is kept (two 教育经历 both ask for 学校).
      let merged = [];
      for (const step of steps.reverse()) {
        const asked = new Set(step.fields.map((field) => field.label));
        merged = [...merged.filter((field) => !asked.has(field.label)), ...step.fields];
      }
      fields.push(...merged.slice(0, 250));
    }
    const contextKey = tab.positionId ? `job:v1:${tab.positionId}` : portalContext(tab.archiveUrl || wc.getURL());
    let formFields;
    let uploadSlots;
    if (snapshotOptions?.detailed) {
      const scanned = await scanAllFrames(wc, { preserveIds: true }).catch(() => ({ fields: [], frameById: new Map() }));
      const errById = new Map();
      for (const frame of allFrames(wc)) {
        const issues = await frame.executeJavaScript(`(${validatePageFields.toString()})()`).catch(() => []);
        for (const issue of Array.isArray(issues) ? issues : []) {
          if (issue?.id && issue?.message) errById.set(issue.id, String(issue.message).slice(0, 200));
        }
      }
      const rawSlots = [];
      for (const frame of allFrames(wc)) {
        const slots = await frame.executeJavaScript(`(${scanUploadSlots.toString()})()`).catch(() => []);
        if (Array.isArray(slots)) rawSlots.push(...slots);
      }
      uploadSlots = rawSlots.length
        ? rawSlots.slice(0, 12)
        : scanned.fields
            .filter((f) => f.type === "file")
            .slice(0, 10)
            .map((f) => ({
              label: String(f.label || f.fileKind || "文件上传").slice(0, 120),
              fileKind: String(f.fileKind || "attachment"),
              uploaded: !!f.hasValue,
            }));
      formFields = scanned.fields
        .filter((f) => f.type !== "file" && f.type !== "password")
        .slice(0, 160)
        .map((f) => ({
          id: f.id,
          label: String(f.label || f.placeholder || f.name || "").slice(0, 200),
          section: f.section ? String(f.section).slice(0, 80) : undefined,
          tag: String(f.tag || "input"),
          type: String(f.type || "text"),
          required: !!f.required,
          filled: !!f.hasValue,
          value: String(f.currentValue || "").slice(0, 800),
          options: Array.isArray(f.options) && f.options.length ? f.options.slice(0, 25) : undefined,
          maxLength: f.maxLength || undefined,
          validationError: errById.get(f.id),
        }));
    }
    return { fields, url: wc.getURL(), title: wc.getTitle(), text: page.text, siteName: String(page.siteName || "").slice(0, 100), history, contextKey, positionId: tab.positionId, resumeVersionId: tab.resumeVersionId, variantId: tab.variantId, uploads: tab.resumeUploads || [], jdPage, lastSendAt: tab.lastSendAt || null, ...(formFields ? { formFields } : {}), ...(uploadSlots ? { uploadSlots } : {}) };
  });
  handle("browser:cancel-autofill", (_e, tabId) => {
    const resolvedId = tabId ?? activeId;
    const target = tabs.find((t) => t.id === resolvedId);
    if (target) target.resumeAfterLogin = null;
    stopFillTask(resolvedId, PAUSED, { force: true });
  });

  // Remember manually entered facts and essays; never save untouched drafts.
  // 「这页没填好」: the current page's form structure, what the applicant wrote
  // taken out, saved as a file they can send so the problem can be reproduced.
  handle("browser:capture-sample", async (_e, note) => {
    const tab = activeTab();
    if (!tab) throw new Error("先打开一个网申页面");
    const result = await captureSample(tab, note);
    if (process.env.CAREERPLATFORM_TEST_MODE !== "1") shell.showItemInFolder(result.file);
    return result;
  });

  async function flushTabCorrections(tab, _reason = "nav") {
    if (!tab || !tab.view?.webContents || tab.view.webContents.isDestroyed()) return { saved: 0 };
    if (savingAnswersForTabs.has(tab.id) || flushingTabs.has(tab.id)) return { saved: 0 };
    const wc = tab.view.webContents;
    const url = wc.getURL();
    if (!/^https?:/i.test(url)) return { saved: 0 };
    const now = Date.now();
    if (tab.lastFlushAt && tab.lastFlushUrl === url && now - tab.lastFlushAt < 800) return { saved: 0 };
    let shouldFlush = !!tab.filledAt || (lastAiFilled.get(tab.id) || []).length > 0;
    if (!shouldFlush) {
      for (const frame of allFrames(wc)) {
        if (await frame.executeJavaScript(`(${hasUserEditedFields.toString()})()`).catch(() => false)) {
          shouldFlush = true;
          break;
        }
      }
    }
    if (!shouldFlush) return { saved: 0 };
    tab.lastFlushAt = now;
    tab.lastFlushUrl = url;
    flushingTabs.add(tab.id);
    savingAnswersForTabs.add(tab.id);
    try {
      const result = await saveCorrectionsCore(
        electronAdapter(tab, null, { allowBackground: true }),
        tab.resumeVersionId,
        true,
        tab.variantId,
        true,
        { flushImmediately: true, immediateConfirm: true }
      );
      const fresh = freshHandTyped(tab, url, result);
      if (fresh) recordFillStats(url, { typed: fresh });
      return result || { saved: 0 };
    } catch {
      return { saved: 0 };
    } finally {
      savingAnswersForTabs.delete(tab.id);
      flushingTabs.delete(tab.id);
    }
  }
  flushTabCorrectionsHandler = flushTabCorrections;

  handle("browser:save-corrections", async (_e, resumeVersionId, onlyUserEdited = false, positionId, variantId, discover = true, options = undefined) => {
    const tab = activeTab();
    if (!tab) return { saved: 0 };
    if (typeof positionId === "string" && positionId) tab.positionId = positionId;
    if (savingAnswersForTabs.has(tab.id)) return { saved: 0 };
    savingAnswersForTabs.add(tab.id);
    try {
      const result = await saveCorrectionsCore(electronAdapter(tab), resumeVersionId, onlyUserEdited, variantId ?? tab.variantId, discover !== false, options);
      // Several boxes typed by hand after 一键填写 = boxes it missed: keep the
      // page's structure (never the values) so the next round can fix them.
      // Counted per page since the fill: captures run on every blur, one box at a time.
      const fresh = freshHandTyped(tab, tab.view.webContents.getURL(), result);
      if (fresh && tab.filledAt && Date.now() - tab.filledAt < 6 * 3_600_000) {
        const page = tab.view.webContents.getURL().split("#")[0];
        if (tab.typedPage !== page) { tab.typedPage = page; tab.typedSinceFill = 0; }
        tab.typedSinceFill = (tab.typedSinceFill || 0) + fresh;
        if (tab.typedSinceFill >= AUTO_SAMPLE_TYPED) captureSample(tab, `自动保存：一键填写后手填了 ${tab.typedSinceFill} 个字段`, { auto: true }).catch(() => {});
      }
      // Typed by hand where 一键填写 never ran (国机 / 猎聘 on 10-31): keep the page's structure
      // too once several boxes went that way, so why it wasn't filled can be looked at.
      else if (fresh && !tab.filledAt) {
        const page = tab.view.webContents.getURL().split("#")[0];
        if (tab.unfilledPage !== page) { tab.unfilledPage = page; tab.typedUnfilled = 0; }
        tab.typedUnfilled = (tab.typedUnfilled || 0) + fresh;
        if (tab.typedUnfilled >= AUTO_SAMPLE_UNFILLED) captureSample(tab, `自动保存：没用一键填写，手填了 ${tab.typedUnfilled} 个字段`, { auto: true }).catch(() => {});
      }
      if (fresh) recordFillStats(tab.view.webContents.getURL(), { typed: fresh });
      nudgeToFill(tab).catch(() => {});
      return result;
    } finally {
      savingAnswersForTabs.delete(tab.id);
    }
  });
}

/** Boxes typed by hand that were not counted yet on this page: saving runs on every blur and
 * reports every typed box on the page each time, so each one is counted once per page. */
function freshHandTyped(tab, rawUrl, result) {
  if (!result?.handTyped) return 0;
  const keys = Array.isArray(result.handTypedKeys) ? result.handTypedKeys : null;
  if (!keys || !keys.length) return 0;
  const page = String(rawUrl || "").split("#")[0];
  if (tab.typedKeysPage !== page) { tab.typedKeysPage = page; tab.typedKeys = new Set(); }
  let fresh = 0;
  for (const key of keys) {
    if (tab.typedKeys.has(key)) continue;
    tab.typedKeys.add(key);
    fresh++;
  }
  return fresh;
}

// 网申样本: form structures saved for fixing autofill — by 「这页没填好」 or
// by themselves when a filled page still needed several boxes typed in.
const AUTO_SAMPLE_TYPED = 3;
// Higher than after a fill: a login or search box is a few boxes too.
const AUTO_SAMPLE_UNFILLED = 5;
const AUTO_SAMPLE_LIMIT = 120;
const AUTO_SAMPLE_MISSED = 8;
const NUDGE_EMPTY_FIELDS = 4;
const sampleDir = () => path.join(currentBrowserDataDir(), "网申样本");

/** The page as it is right before 一键填写 runs, kept for an automatic sample (see captureSample). */
async function rememberPreFill(tab) {
  try {
    const url = new URL(tab.view.webContents.getURL());
    const pageKey = `${url.origin}${url.pathname}`;
    if (tab.preFill?.page === pageKey && Date.now() - tab.preFill.at < 30_000) return;
    tab.preFill = { page: pageKey, at: Date.now(), frames: await snapshotFrames(tab.view.webContents) };
  } catch { tab.preFill = null; }
}

/** What 一键填写 left to the user that it should have filled: remembered for the sample, and a page that
 * still needs many boxes saves one by itself even if the user fixes them without typing (数据 for the next round). */
function noteMissedFields(tab, result) {
  const missed = (result?.details || []).filter((d) => d.source === "manual" && !d.deliberate).map((d) => ({ label: String(d.label || "").slice(0, 60), state: String(d.state || "").slice(0, 60) })).slice(0, 80);
  tab.lastMissed = missed;
  if (missed.length >= AUTO_SAMPLE_MISSED) captureSample(tab, `自动保存：一键填写后仍有 ${missed.length} 项没填上`, { auto: true }).catch(() => {});
}

/** Typing a form in by hand with 一键填写 never run on this page (it was dismissed, or never noticed):
 * say once per page that the boxes still empty can be filled in one click. */
async function nudgeToFill(tab) {
  const wc = tab.view.webContents;
  const page = wc.getURL().split("#")[0];
  if (!/^https?:/i.test(page) || wc.isLoading()) return;
  if (tab.filledAt && tab.typedPage === page) return;
  tab.nudged = tab.nudged || new Set();
  if (tab.nudged.has(page)) return;
  // Only once the applicant has really typed something in this page.
  let edited = false;
  for (const frame of allFrames(wc)) if (await frame.executeJavaScript(`(${hasUserEditedFields.toString()})()`).catch(() => false)) { edited = true; break; }
  if (!edited) return;
  let count = 0;
  const sigs = [];
  for (const frame of allFrames(wc)) {
    const r = await frame.executeJavaScript(`(${countFillableFields.toString()})(${scanPageFields.toString()})`).catch(() => null);
    if (r) { count += r.count; sigs.push(r.signature); }
  }
  if (count < NUDGE_EMPTY_FIELDS || activeTab()?.id !== tab.id) return;
  tab.nudged.add(page);
  send("browser:form-detected", { tabId: tab.id, count, signature: sigs.join("||"), typing: true });
}

/** Form structure of every frame, labels only: no current values or saved entries. */
async function snapshotFrames(wc) {
  const frames = [];
  for (const frame of allFrames(wc)) {
    try {
      const fields = await frame.executeJavaScript(`(${scanPageFields.toString()})("s-", true)`);
      const html = await frame.executeJavaScript(`(${formSkeleton.toString()})()`);
      let frameUrl = "";
      try { const u = new URL(frame.url); frameUrl = `${u.origin}${u.pathname}`; } catch { /* about:blank */ }
      frames.push({
        url: frameUrl,
        // Labels and structure only: no current values or saved entries.
        fields: (fields || []).map((f) => ({ tag: f.tag, type: f.type, label: f.label, placeholder: f.placeholder, name: f.name, section: f.section, options: f.options, required: f.required, maxLength: f.maxLength, hadValue: !!f.hasValue, savedEntries: f.savedEntries ? f.savedEntries.length : 0, blockKey: f.blockKey ? "yes" : undefined })),
        html,
      });
    } catch { /* A frame that refuses scripts has no form to show. */ }
  }
  return frames;
}

function realAppVersion() {
  const ver = app.getVersion();
  if (ver && ver !== process.versions?.electron) return ver;
  try {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "package.json"), "utf8"));
    if (pkg?.version) return String(pkg.version);
  } catch { /* fallback below */ }
  return ver;
}
async function captureSample(tab, note, { auto = false } = {}) {
  const wc = tab.view.webContents;
  let page;
  try { const url = new URL(wc.getURL()); page = `${url.origin}${url.pathname}`; } catch { throw new Error("先打开一个网申页面"); }
  const dir = sampleDir();
  const host = new URL(page).hostname;
  const day = new Date().toISOString().slice(0, 10);
  // One automatic sample per page a day; a click on 「这页没填好」 always saves.
  const key = crypto.createHash("sha1").update(page).digest("hex").slice(0, 8);
  if (auto && fs.existsSync(dir) && fs.readdirSync(dir).some((name) => name.startsWith(`auto-${day}-${host}-${key}`))) return { file: "", fields: 0, skipped: true };
  // A fill ran on this page a moment ago: its clean "before" structure beats today's
  // state, where chosen values have replaced the labels of dropdowns.
  const before = tab.preFill && tab.preFill.page === page && Date.now() - tab.preFill.at < 6 * 3_600_000 ? tab.preFill : null;
  const frames = before ? before.frames : await snapshotFrames(wc);
  if (!frames.some((frame) => frame.fields.length)) throw new Error("这个页面上没找到表单");
  fs.mkdirSync(dir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const file = path.join(dir, auto ? `auto-${day}-${host}-${key}.json` : `${host}-${stamp}.json`);
  fs.writeFileSync(file, JSON.stringify({ app: realAppVersion(), page, title: wc.getTitle(), capturedAt: new Date().toISOString(), auto, state: before ? "before" : "after", note: typeof note === "string" ? note.slice(0, 1000) : "", missed: before ? tab.lastMissed || [] : undefined, frames }, null, 1));
  if (auto) {
    const autos = fs.readdirSync(dir).filter((name) => name.startsWith("auto-")).sort();
    for (const name of autos.slice(0, Math.max(0, autos.length - AUTO_SAMPLE_LIMIT))) fs.rmSync(path.join(dir, name), { force: true });
    recordFillStats(page, { samples: 1 });
  }
  return { file, fields: frames.reduce((sum, frame) => sum + frame.fields.length, 0) };
}

function detectLoginGateCleared(scanFn, rootDoc) {
  const doc = rootDoc || document;
  const fields = typeof scanFn === "function" ? scanFn("readonly-", true, false, true) : [];
  const fillable = Array.isArray(fields) ? fields.filter((f) => !f?.hasValue).length : 0;
  const isVisible = (el) => {
    if (!el || el.hidden || el.getAttribute?.("aria-hidden") === "true") return false;
    if (el.style?.display === "none" || el.style?.visibility === "hidden") return false;
    if (typeof window !== "undefined" && typeof window.getComputedStyle === "function" && typeof Element !== "undefined" && el instanceof Element) {
      const style = window.getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden" || parseFloat(style.opacity || "1") === 0) return false;
      const rects = el.getClientRects?.();
      if (rects && rects.length === 0) return false;
    }
    return true;
  };
  const passwordInputs = Array.from(doc.querySelectorAll?.('input[type="password"]') || []).filter(isVisible);
  let hasOtpOrQrLoginCue = false;
  if (fillable < 4 && passwordInputs.length === 0) {
    const inputs = Array.from(doc.querySelectorAll?.("input") || []).filter(isVisible);
    const otpInput = inputs.some((el) => /验证码|短信|otp|sms|手机|邮箱/i.test(`${el.placeholder || ""} ${el.getAttribute?.("aria-label") || ""} ${el.name || ""} ${el.id || ""}`));
    const bodyText = String(doc.body?.innerText || "").slice(0, 600);
    hasOtpOrQrLoginCue = otpInput || /(扫码登录|微信扫码|验证码登录|账号密码登录)/.test(bodyText);
  }
  return {
    fillable,
    hasPasswordInput: passwordInputs.length > 0,
    looksLikeLoginWall: passwordInputs.length > 0 || hasOtpOrQrLoginCue,
    cleared: fillable >= 4 && passwordInputs.length === 0 && !hasOtpOrQrLoginCue,
  };
}

/** Adaptive wait/hint strategy derived from per-site 填写统计.json history. */
function siteStrategyFor(row) {
  if (!row || typeof row !== "object") return { extraWaitMs: 0, preferAi: false, hint: null };
  const fills = row.fills || 0;
  const errors = row.errors || 0;
  const filled = row.filled || 0;
  const manual = row.manual || 0;
  const total = filled + manual;
  const manualRate = total > 0 ? manual / total : 0;
  const highManual = fills >= 2 && total >= 6 && manualRate > 0.55;
  const flakyErrors = errors >= 2;
  const extraWaitMs = highManual || flakyErrors ? 900 : 0;
  let hint = null;
  if (highManual) {
    hint = "该站点历史待手填比例较高，遇到联动选择器可试试「AI 辅助」或「框选填写」局部重试";
  } else if (flakyErrors && row.lastError) {
    hint = `该站点曾出现加载/填写异常（${String(row.lastError).slice(0, 32)}），已自动延长页面就绪等待`;
  }
  return { extraWaitMs, preferAi: highManual, hint };
}

function readSiteStats(rawUrl) {
  try {
    const host = new URL(rawUrl).hostname;
    if (!host) return null;
    const file = path.join(sampleDir(), "填写统计.json");
    const stats = JSON.parse(fs.readFileSync(file, "utf8")) || {};
    return stats[host] || null;
  } catch {
    return null;
  }
}

/** Per-site counts (填写统计.json): how much 一键填写 filled and how much was still typed by hand. */
function recordFillStats(rawUrl, patch) {
  try {
    const host = new URL(rawUrl).hostname;
    if (!host) return;
    const dir = sampleDir();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "填写统计.json");
    let stats = {};
    try { stats = JSON.parse(fs.readFileSync(file, "utf8")) || {}; } catch { stats = {}; }
    const row = stats[host] || { fills: 0, filled: 0, manual: 0, typed: 0, samples: 0 };
    for (const [key, value] of Object.entries(patch)) row[key] = typeof value === "string" ? value : (row[key] || 0) + value;
    row.lastAt = new Date().toISOString();
    stats[host] = row;
    const tmp = `${file}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(stats, null, 1));
    fs.renameSync(tmp, file);
  } catch { /* Statistics never get in the way of filling. */ }
}

module.exports = {
  setupBrowserViewIpc,
  syncChromeExtension,
  switchBrowserProfile,
  getActiveBrowserPartition: () => currentPartition(),
  __test: {
    detectLoginGateCleared,
    siteStrategyFor,
    isOauthSsoPopupUrl,
    shouldOpenAsPopup,
    dedupeBatchJobs,
    MAX_BATCH_TABS,
    reorderTabsByPin,
    pushClosedTabStack,
    popClosedTabStack,
    reorderTabInList,
    findNextReadyTab,
    sanitizeSessionEntries,
    buildTabMenuTemplate,
    isValidBounds,
    normalizeSafeBounds,
  },
};
