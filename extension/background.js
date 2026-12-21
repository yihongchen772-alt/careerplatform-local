// 求职罗盘 网申助手 — service worker. The form engine is the desktop app's own
// (lib/autofill-core.js, generated from electron/autofill-core.js by
// scripts/build-extension.cjs); this file only adapts it to Chrome's APIs and
// talks to the running 求职罗盘 App on localhost, where all data stays.
importScripts("lib/autofill-core.js");
const core = self.JobCompassCore;

const DEFAULT_BASE = "http://localhost:3210";
const drafts = new Map(); // tabId -> AI drafts filled there (for 记住本页)
const tasks = new Map();
const plans = new Map();
const running = new Set(); // tabIds with an autofill in progress
const remembering = new Set();
const inspectorNonces = new Map(); // tabId -> per-document secret nonce
const unfilledCursors = new Map(); // tabId -> next index for cycling unfilled fields
const pickingTabs = new Set(); // tabIds currently picking a page region
const ALLOWED_INSPECTOR_ACTIONS = new Set(["undo-field", "remember-field", "ask-xiaoou"]);

function newInspectorNonce() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualString(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length === 0 || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function getOrCreateInspectorNonce(tabId) {
  const cached = inspectorNonces.get(tabId);
  if (cached) return cached;
  const key = `inspector-nonce:${tabId}`;
  const stored = (await chrome.storage.session.get(key).catch(() => ({})))[key];
  if (typeof stored === "string" && stored.length >= 16) {
    inspectorNonces.set(tabId, stored);
    return stored;
  }
  const nonce = newInspectorNonce();
  inspectorNonces.set(tabId, nonce);
  await chrome.storage.session.set({ [key]: nonce }).catch(() => {});
  return nonce;
}

async function readInspectorNonce(tabId) {
  const cached = inspectorNonces.get(tabId);
  if (cached) return cached;
  const key = `inspector-nonce:${tabId}`;
  const stored = (await chrome.storage.session.get(key).catch(() => ({})))[key];
  if (typeof stored === "string" && stored.length >= 16) {
    inspectorNonces.set(tabId, stored);
    return stored;
  }
  return "";
}

function clearInspectorNonce(tabId) {
  inspectorNonces.delete(tabId);
  chrome.storage.session.remove(`inspector-nonce:${tabId}`).catch(() => {});
}

function sanitizeInspectorPayload(data) {
  if (!data || typeof data !== "object") return null;
  let detail = null;
  if (data.__cpInspectorAction === true && data.detail && typeof data.detail === "object") {
    detail = data.detail;
  } else if (data.source === "jobcompass-hud") {
    detail = data.detail && typeof data.detail === "object" ? data.detail : data;
  } else if (typeof data.action === "string") {
    detail = data;
  } else {
    return null;
  }
  const action = String(detail.action || "");
  if (!ALLOWED_INSPECTOR_ACTIONS.has(action)) return null;
  return {
    nonce: typeof data.nonce === "string" ? data.nonce.slice(0, 128) : "",
    action,
    fieldId: String(detail.fieldId || "").slice(0, 160),
    mappingKey: String(detail.mappingKey || "").slice(0, 400),
    label: String(detail.label || "").slice(0, 200),
    value: String(detail.value || "").trim().slice(0, 2000),
    crossSite: Boolean(detail.crossSite),
    isChoice: Boolean(detail.isChoice),
    source: String(detail.source || "").slice(0, 40),
    confidence: String(detail.confidence || "").slice(0, 20),
  };
}

// Isolated-world content bridge for the floating field inspector HUD.
// Validates per-tab nonce + action allowlist before relaying to background.js,
// and renders in-page Shadow-DOM toast feedback once the App persists the memory.
function installInspectorBridge(nonce) {
  window.__cpInspectorBridgeNonce = typeof nonce === "string" ? nonce : "";
  if (window.__cpInspectorBridgeInstalled) return true;
  window.__cpInspectorBridgeInstalled = true;
  const ALLOWED = new Set(["undo-field", "remember-field", "ask-xiaoou"]);
  const sanitize = (data) => {
    if (!data || typeof data !== "object") return null;
    let detail = null;
    if (data.__cpInspectorAction === true && data.detail && typeof data.detail === "object") {
      detail = data.detail;
    } else if (data.source === "jobcompass-hud") {
      detail = data.detail && typeof data.detail === "object" ? data.detail : data;
    } else {
      return null;
    }
    const action = String(detail.action || "");
    if (!ALLOWED.has(action)) return null;
    return {
      nonce: typeof data.nonce === "string" ? data.nonce.slice(0, 128) : "",
      action,
      fieldId: String(detail.fieldId || "").slice(0, 160),
      mappingKey: String(detail.mappingKey || "").slice(0, 400),
      label: String(detail.label || "").slice(0, 200),
      value: String(detail.value || "").trim().slice(0, 2000),
      crossSite: Boolean(detail.crossSite),
      isChoice: Boolean(detail.isChoice),
      source: String(detail.source || "").slice(0, 40),
      confidence: String(detail.confidence || "").slice(0, 20),
    };
  };
  const findFieldNode = (fieldId) => {
    if (!fieldId) return null;
    const esc = (s) => (typeof CSS !== "undefined" && CSS.escape ? CSS.escape(s) : String(s).replace(/["\\]/g, "\\$&"));
    const sel = `[data-cp-hud-id="${esc(fieldId)}"], [data-cp-fill-id="${esc(fieldId)}"], [data-cp-fill-id="${esc(fieldId)}:0"]`;
    const roots = [document];
    for (let i = 0; i < roots.length; i++) {
      const hit = roots[i].querySelector?.(sel);
      if (hit) return hit;
      Array.from(roots[i].querySelectorAll ? roots[i].querySelectorAll("*") : []).forEach((node) => {
        if (node.shadowRoot) roots.push(node.shadowRoot);
      });
    }
    return null;
  };
  const markFieldFeedback = (fieldId, ok) => {
    const el = findFieldNode(fieldId);
    if (!el || !el.style) return;
    el.style.setProperty("outline", ok ? "2px solid #16a34a" : "2px solid #ef4444", "important");
  };
  let toastTimer = null;
  const showHudToast = (kind, text) => {
    const feedback = { kind: kind || "info", message: String(text || ""), at: Date.now() };
    window.__jcInspectorLastFeedback = feedback;
    try { window.dispatchEvent(new CustomEvent("jobcompass:inspector-feedback", { detail: feedback })); } catch {}
    let host = document.getElementById("jobcompass-field-inspector");
    if (!host || !host.shadowRoot) {
      host = document.getElementById("jobcompass-hud-toast");
      if (!host) {
        host = document.createElement("div");
        host.id = "jobcompass-hud-toast";
        host.style.cssText = "position:fixed;top:0;left:0;z-index:2147483647;pointer-events:none;";
        host.attachShadow({ mode: "open" });
        document.documentElement.appendChild(host);
      }
    }
    const shadow = host.shadowRoot;
    if (!shadow) return;
    if (!shadow.querySelector("style[data-jc-toast]")) {
      const st = document.createElement("style");
      st.setAttribute("data-jc-toast", "1");
      st.textContent =
        ".jc-hud-toast{position:fixed;top:14px;left:50%;transform:translateX(-50%);z-index:2147483647;display:flex;align-items:center;gap:8px;max-width:min(420px,calc(100vw - 24px));padding:8px 12px;border-radius:999px;background:rgba(24,24,27,.95);color:#fafafa;border:1px solid rgba(255,255,255,.18);box-shadow:0 8px 24px rgba(0,0,0,.32);font:12.5px/1.35 -apple-system,'PingFang SC','Microsoft YaHei',sans-serif;pointer-events:auto}" +
        ".jc-hud-toast.ok{border-color:rgba(34,197,94,.65)}" +
        ".jc-hud-toast.error{border-color:rgba(239,68,68,.75);background:rgba(69,10,10,.95)}" +
        ".jc-hud-toast.info{border-color:rgba(167,139,250,.65)}" +
        ".jc-hud-toast-dot{width:7px;height:7px;border-radius:999px;flex:none;background:#a78bfa}" +
        ".jc-hud-toast.ok .jc-hud-toast-dot{background:#4ade80}" +
        ".jc-hud-toast.error .jc-hud-toast-dot{background:#f87171}" +
        ".jc-hud-toast-msg{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}" +
        ".jc-hud-toast-close{cursor:pointer;border:0;background:none;color:rgba(255,255,255,.7);font-size:14px;line-height:1;padding:0 2px}";
      shadow.appendChild(st);
    }
    let toast = shadow.querySelector(".jc-hud-toast");
    if (!toast) {
      toast = document.createElement("div");
      toast.setAttribute("role", "status");
      const dot = document.createElement("span");
      dot.className = "jc-hud-toast-dot";
      const msg = document.createElement("span");
      msg.className = "jc-hud-toast-msg";
      const close = document.createElement("button");
      close.type = "button";
      close.className = "jc-hud-toast-close";
      close.textContent = "×";
      close.addEventListener("click", () => { toast.style.display = "none"; });
      toast.append(dot, msg, close);
      shadow.appendChild(toast);
    }
    toast.className = `jc-hud-toast ${feedback.kind}`;
    const msgEl = toast.querySelector(".jc-hud-toast-msg");
    if (msgEl) msgEl.textContent = feedback.message;
    toast.style.display = "flex";
    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toast.style.display = "none"; }, feedback.kind === "error" ? 5000 : 3600);
  };
  window.addEventListener("message", (event) => {
    if (event.source !== window) return;
    const sanitized = sanitize(event.data);
    if (!sanitized) return;
    const expected = typeof window.__cpInspectorBridgeNonce === "string" ? window.__cpInspectorBridgeNonce : "";
    if (!expected || !sanitized.nonce || sanitized.nonce !== expected) return;
    if (sanitized.action === "remember-field") showHudToast("info", "正在记住该字段到求职罗盘…");
    Promise.resolve(chrome.runtime.sendMessage({ type: "inspector-action", ...sanitized, frameUrl: location.href }))
      .then((res) => {
        if (res && res.ok) {
          const data = res.data || {};
          showHudToast(data.kind || "ok", data.message || "已保存到求职罗盘");
          if (sanitized.action === "remember-field" && sanitized.fieldId) markFieldFeedback(sanitized.fieldId, true);
        } else {
          showHudToast("error", (res && res.error) || "保存失败，请确认求职罗盘 App 已打开");
          if (sanitized.action === "remember-field" && sanitized.fieldId) markFieldFeedback(sanitized.fieldId, false);
        }
      })
      .catch(() => {
        showHudToast("error", "插件后台未响应，请刷新页面后重试");
        if (sanitized.action === "remember-field" && sanitized.fieldId) markFieldFeedback(sanitized.fieldId, false);
      });
  });
  return true;
}

async function mountFieldInspector(tabId, result) {
  if (typeof core.installFieldInspector !== "function") return;
  const nonce = await getOrCreateInspectorNonce(tabId);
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
  for (const frameId of await tabFrames(tabId).catch(() => [])) {
    await runInFrame(tabId, frameId, installInspectorBridge, [nonce]).catch(() => {});
    await runInFrame(tabId, frameId, core.installFieldInspector, [metaById, nonce]).catch(() => {});
  }
}

async function handleInspectorAction(sender, message) {
  const tabId = sender.tab?.id;
  if (!tabId) throw new Error("找不到当前标签页");
  const sanitized = sanitizeInspectorPayload(message);
  if (!sanitized) throw new Error("不支持的字段检查器操作");
  const expectedNonce = await readInspectorNonce(tabId);
  if (!expectedNonce || !timingSafeEqualString(sanitized.nonce, expectedNonce)) {
    throw new Error("安全校验未通过，请重新填写页面后再试");
  }
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  const pageUrl = String(tab?.url || sender.url || "").slice(0, 2000);
  let host = "";
  if (pageUrl) {
    try { host = new URL(pageUrl).hostname.toLowerCase(); } catch {}
  }
  const positionId = (await chrome.storage.session.get(`job:${tabId}`).catch(() => ({})))[`job:${tabId}`] || "";

  if (sanitized.action === "undo-field") {
    let undone = false;
    if (sanitized.fieldId && typeof core.undoSingleField === "function") {
      for (const frameId of await tabFrames(tabId).catch(() => [])) {
        const res = await runInFrame(tabId, frameId, core.undoSingleField, [sanitized.fieldId]).catch(() => null);
        if (res && res.undone) { undone = true; break; }
      }
    }
    const feedback = {
      action: sanitized.action,
      fieldId: sanitized.fieldId,
      label: sanitized.label,
      undone,
      ok: true,
      kind: undone ? "ok" : "info",
      message: undone ? `已撤回「${sanitized.label || "该字段"}」` : `未能撤回「${sanitized.label || "该字段"}」`,
    };
    chrome.runtime.sendMessage({ type: "inspector-feedback", tabId, ...feedback }).catch(() => {});
    return feedback;
  }

  if (sanitized.action === "ask-xiaoou") {
    const prompt = `网申页面上的「${sanitized.label || "这个字段"}」${sanitized.value ? `（当前内容：「${sanitized.value.slice(0, 120)}」）` : ""}应该怎么填更合适？请结合我的简历给出直接可填入的建议。`;
    runAgentTurn(tabId, prompt).catch(() => {});
    const feedback = {
      action: sanitized.action,
      fieldId: sanitized.fieldId,
      label: sanitized.label,
      ok: true,
      kind: "info",
      message: `已发给小欧分析「${sanitized.label || "该字段"}」，请在插件侧栏查看建议`,
    };
    chrome.runtime.sendMessage({ type: "inspector-feedback", tabId, ...feedback }).catch(() => {});
    return feedback;
  }

  if (sanitized.action === "remember-field") {
    if (sanitized.value) {
      const saved = await jsonOrThrow(await api("remember-field", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          label: sanitized.label || "字段",
          value: sanitized.value,
          mappingKey: sanitized.mappingKey,
          fieldId: sanitized.fieldId,
          host,
          pageUrl,
          ...(positionId ? { contextKey: `job:v1:${positionId}` } : {}),
          crossSite: sanitized.crossSite,
        }),
      }));
      const preview = sanitized.value.length > 24 ? `${sanitized.value.slice(0, 24)}…` : sanitized.value;
      const scopeText = sanitized.crossSite ? "跨站通用" : "当前网站";
      const feedback = {
        ...saved,
        action: sanitized.action,
        fieldId: sanitized.fieldId,
        ok: true,
        kind: "ok",
        message: `已记住「${sanitized.label || saved.label || "该字段"}」= ${preview}（${scopeText}）`,
      };
      chrome.runtime.sendMessage({ type: "inspector-feedback", tabId, ...feedback }).catch(() => {});
      return feedback;
    }
    const res = await saveTab(tabId, true, { flushImmediately: true });
    const savedAny = (res?.saved || 0) > 0 || (res?.handTyped || 0) > 0 || (res?.pending || 0) > 0;
    const feedback = {
      action: sanitized.action,
      fieldId: sanitized.fieldId,
      label: sanitized.label,
      ok: true,
      kind: savedAny ? "ok" : "info",
      message: savedAny
        ? `已记住「${sanitized.label || "该字段"}」的新内容，后续网申自动复用`
        : `请先在网页上修改「${sanitized.label || "该字段"}」后再点击「修正并记住」`,
    };
    chrome.runtime.sendMessage({ type: "inspector-feedback", tabId, ...feedback }).catch(() => {});
    return feedback;
  }

  throw new Error("不支持的字段检查器操作");
}

async function settings() {
  const stored = await chrome.storage.local.get(["token", "appBase", "resumeVersionId", "variantId", "expandBlocks", "saveBlocks", "fillModules", "fillModulesVersion", "positionId", "autoRemember", "autoRecord"]);
  // Saved before 校园经历 existed: on for whoever fills 实习/工作经历 (as the popup does).
  if (Array.isArray(stored.fillModules) && (stored.fillModulesVersion ?? 0) < 3 && stored.fillModules.includes("experience") && !stored.fillModules.includes("campus")) stored.fillModules = [...stored.fillModules, "campus"];
  // 专业技能 boxes were filled as 其他字段 before they had a module of their own.
  if (Array.isArray(stored.fillModules) && (stored.fillModulesVersion ?? 0) < 4 && stored.fillModules.includes("other") && !stored.fillModules.includes("skill")) stored.fillModules = [...stored.fillModules, "skill"];
  // v5 added 个人材料（证件照/成绩单/证书）: on for whoever already fills 简历附件.
  if (Array.isArray(stored.fillModules) && (stored.fillModulesVersion ?? 0) < 5 && stored.fillModules.includes("resume") && !stored.fillModules.includes("attachment")) stored.fillModules = [...stored.fillModules, "attachment"];
  return { base: stored.appBase || DEFAULT_BASE, ...stored };
}

async function api(path, init = {}) {
  const { base, token } = await settings();
  if (!token) {
    const error = new Error("还没配对：在求职罗盘 App 的账号设置 → 浏览器插件里生成配对码，填到插件里");
    error.code = "unpaired";
    throw error;
  }
  let res;
  try {
    res = await fetch(`${base}/api/extension/${path}`, { ...init, headers: { ...(init.headers || {}), "x-jobcompass-token": token } });
  } catch {
    const error = new Error("连不上求职罗盘 App：请先打开 App（插件的数据都来自它）");
    error.code = "offline";
    throw error;
  }
  if (res.status === 401) {
    const error = new Error((await res.json().catch(() => ({}))).error || "配对码无效，请重新填写");
    error.code = "unpaired";
    throw error;
  }
  return res;
}

async function jsonOrThrow(res) {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `求职罗盘返回错误（${res.status}）`);
  return body;
}

async function runInFrame(tabId, frameId, func, args = []) {
  const [result] = await chrome.scripting.executeScript({ target: { tabId, frameIds: [frameId] }, func, args });
  return result ? result.result : undefined;
}

async function tabFrames(tabId) {
  const frames = (await chrome.webNavigation.getAllFrames({ tabId })) || [];
  return frames
    .filter((frame) => !frame.errorOccurred && /^https?:|^about:blank|^about:srcdoc/.test(frame.url))
    .sort((a, b) => (a.frameId === 0 ? -1 : b.frameId === 0 ? 1 : 0))
    .map((frame) => frame.frameId);
}

function bytesToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

function broadcast(tabId, status) {
  chrome.storage.session.set({ [`status:${tabId}`]: { ...status, at: Date.now() } }).catch(() => {});
  chrome.runtime.sendMessage({ type: "status", tabId, status }).catch(() => {});
  runInFrame(tabId, 0, core.showPageStatus, [status]).catch(() => {});
}

// Chrome's API calls keep a service worker alive; a 60s AI request alone might not.
function keepAlive() {
  const timer = setInterval(() => chrome.runtime.getPlatformInfo().catch(() => {}), 20000);
  return () => clearInterval(timer);
}

// Drafts also go to session storage: Chrome suspends an idle worker, and the
// in-memory map would be empty by the time 记住本页 is pressed.
async function loadDrafts(tabId) {
  if (!drafts.has(tabId)) {
    const key = `drafts:${tabId}`;
    drafts.set(tabId, (await chrome.storage.session.get(key))[key] || []);
  }
}

function storeDrafts(tabId, list) {
  drafts.set(tabId, list);
  chrome.storage.session.set({ [`drafts:${tabId}`]: list }).catch(() => {});
}

async function adapterFor(tabId, task) {
  await loadDrafts(tabId);
  const tab = await chrome.tabs.get(tabId);
  const boundJob = (await chrome.storage.session.get(`job:${tabId}`))[`job:${tabId}`];
  let draftSignature = (await chrome.storage.session.get(`draft-signature:${tabId}`))[`draft-signature:${tabId}`];
  let liveUrl = tab.url;
  const onUpdated = (id, info) => {
    if (id !== tabId) return;
    if (info.url) liveUrl = info.url;
    if (task && (info.url || info.status === "loading")) cancelFill(tabId, "页面已变化，填写已停止");
  };
  chrome.tabs.onUpdated.addListener(onUpdated);
  return {
    dispose: () => chrome.tabs.onUpdated.removeListener(onUpdated),
    adapter: {
      url: () => liveUrl,
      stillOnPage: (initialUrl) => liveUrl === initialUrl && !task?.controller.signal.aborted,
      taskId: task?.id,
      stopReason: () => task?.reason,
      frames: () => tabFrames(tabId),
      run: (frameId, fn, args) => runInFrame(tabId, frameId, fn, args),
      api: (name, init) => api(name, { ...init, signal: task?.controller.signal }),
      status: (payload) => broadcast(tabId, payload),
      uploadResume: async (resumeVersionId) => {
        const initialUrl = liveUrl;
        let candidates = 0;
        const frames = await tabFrames(tabId);
        for (const frameId of frames) candidates += (await runInFrame(tabId, frameId, core.markResumeFileInputs).catch(() => 0)) || 0;
        if (!candidates) return 0;
        const res = await api(`resume-file?resumeVersionId=${encodeURIComponent(resumeVersionId)}`, { signal: task?.controller.signal });
        if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || "简历附件上传失败");
        const filename = decodeURIComponent(res.headers.get("x-file-name") || "resume.pdf");
        const base64 = bytesToBase64(await res.arrayBuffer());
        let attached = 0;
        for (const frameId of frames) {
          if (liveUrl !== initialUrl || task?.controller.signal.aborted) throw new Error("页面已切换，已停止上传简历");
          attached += (await runInFrame(tabId, frameId, core.attachResumeFile, [base64, filename, res.headers.get("content-type")]).catch(() => 0)) || 0;
        }
        if (attached > 0) await recordUpload(tabId, filename, "resume");
        return attached;
      },
      uploadAttachments: async () => {
        const initialUrl = liveUrl;
        const listRes = await api("attachments", { signal: task?.controller.signal }).catch(() => null);
        if (!listRes || !listRes.ok) return { count: 0, labels: [] };
        const { attachments } = await listRes.json().catch(() => ({ attachments: [] }));
        if (!Array.isArray(attachments) || !attachments.length) return { count: 0, labels: [] };
        const byRole = new Map(attachments.map((item) => [item.role, item]));
        const frames = await tabFrames(tabId);
        const foundRoles = new Set();
        for (const frameId of frames) {
          const matched = await runInFrame(tabId, frameId, core.markTypedFileInputs, [[...byRole.keys()]]).catch(() => []);
          if (Array.isArray(matched)) matched.forEach((role) => foundRoles.add(role));
        }
        if (!foundRoles.size) return { count: 0, labels: [] };
        let count = 0;
        const labels = [];
        for (const role of foundRoles) {
          const item = byRole.get(role);
          if (!item) continue;
          if (liveUrl !== initialUrl || task?.controller.signal.aborted) break;
          const fileRes = await api(`attachment-file?attachmentId=${encodeURIComponent(item.id)}`, { signal: task?.controller.signal }).catch(() => null);
          if (!fileRes || !fileRes.ok) continue;
          const filename = decodeURIComponent(fileRes.headers.get("x-file-name") || item.uploadName || item.name);
          const base64 = bytesToBase64(await fileRes.arrayBuffer());
          let attached = 0;
          for (const frameId of frames) {
            if (liveUrl !== initialUrl || task?.controller.signal.aborted) break;
            attached += (await runInFrame(tabId, frameId, core.attachTypedFile, [role, base64, filename, fileRes.headers.get("content-type")]).catch(() => 0)) || 0;
          }
          if (attached > 0) {
            count += attached;
            if (!labels.includes(item.category)) labels.push(item.category);
            await recordUpload(tabId, filename, item.category || role);
          }
        }
        return { count, labels };
      },
      jobId: () => task?.positionId ?? boundJob,
      // Where a child frame sits in the top frame's viewport: used by 框选局部填写 across iframes.
      frameOffset: async (frameId) => {
        if (frameId === 0) return { x: 0, y: 0 };
        if (typeof core.iframeOffsets !== "function") return null;
        const all = (await chrome.webNavigation.getAllFrames({ tabId }).catch(() => [])) || [];
        const byId = new Map(all.map((f) => [f.frameId, f]));
        let x = 0;
        let y = 0;
        let current = byId.get(frameId);
        const seen = new Set();
        while (current && current.frameId !== 0 && !seen.has(current.frameId)) {
          seen.add(current.frameId);
          const parentId = current.parentFrameId;
          if (parentId == null || parentId < 0) return null;
          const parent = byId.get(parentId);
          const frames = (await runInFrame(tabId, parentId, core.iframeOffsets).catch(() => [])) || [];
          let match = frames.filter((item) => item.src && item.src === current.url);
          if (!match.length && current.url) {
            try {
              const targetUrl = new URL(current.url);
              match = frames.filter((item) => {
                if (!item.src) return false;
                try {
                  const candidateUrl = new URL(item.src, parent?.url || liveUrl);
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
          current = parent;
        }
        return { x, y };
      },
      archiveScope: () => (task?.positionId ?? boundJob) ? `job:v1:${task?.positionId ?? boundJob}` : core.portalContext(liveUrl),
      getPlan: () => plans.get(tabId),
      setPlan: async (plan) => { if (plan) { plans.set(tabId, plan); await chrome.storage.session.set({ [`plan:${tabId}`]: { ...plan, frameById: [...plan.frameById] } }); } else { plans.delete(tabId); await chrome.storage.session.remove(`plan:${tabId}`); } },
      getDrafts: () => drafts.get(tabId) || [],
      getDraftSignature: () => draftSignature,
      setDraftSignature: (signature) => { draftSignature = signature; chrome.storage.session.set({ [`draft-signature:${tabId}`]: signature }).catch(() => {}); },
      setDrafts: (list) => storeDrafts(tabId, list),
    },
  };
}

async function recordUpload(tabId, name, category) {
  const key = `archive:${tabId}`;
  const prev = (await chrome.storage.session.get(key))[key] || {};
  const uploads = Array.isArray(prev.uploads) ? prev.uploads : [];
  const next = [...uploads.filter((item) => item.name !== name), { name: String(name).slice(0, 120), category: String(category || "").slice(0, 60) }].slice(-20);
  await chrome.storage.session.set({ [key]: { ...prev, uploads: next } }).catch(() => {});
}

async function installArchiveWatchers(tabId, contextKey) {
  for (const frameId of await tabFrames(tabId).catch(() => [])) {
    await runInFrame(tabId, frameId, core.readCurrentApplicationFields).catch(() => {});
    await runInFrame(tabId, frameId, core.watchApplicationFields, [contextKey]).catch(() => {});
  }
}

async function undoTabAutofill(tabId, keepUserEdited = true) {
  let cleared = 0;
  for (const frameId of await tabFrames(tabId).catch(() => [])) {
    const res = await runInFrame(tabId, frameId, core.resetAutofillInFrame, [keepUserEdited]).catch(() => ({ cleared: 0 }));
    cleared += res?.cleared || 0;
  }
  plans.delete(tabId);
  await chrome.storage.session.remove(`plan:${tabId}`).catch(() => {});
  return cleared;
}

async function fillTab(tabId, options) {
  if (running.has(tabId)) return { phase: "error", message: "这页正在填写中" };
  running.add(tabId);
  const stop = keepAlive();
  const task = { id: crypto.randomUUID(), controller: new AbortController(), reason: null };
  tasks.set(tabId, task);
  let dispose = () => {};
  const onNavigation = (id, info) => {
    if (id === tabId && (info.url || info.status === "loading")) cancelFill(tabId, "页面已变化，填写已停止");
  };
  chrome.tabs.onUpdated.addListener(onNavigation);
  try {
    if (options.forceRefill) await undoTabAutofill(tabId, true);
    const ready = await adapterFor(tabId, task);
    dispose = ready.dispose;
    const adapter = ready.adapter;
    for (const frameId of await tabFrames(tabId)) await runInFrame(tabId, frameId, (id) => document.documentElement.setAttribute("data-cp-task", id), [task.id]).catch(() => {});
    const prefs = await settings();
    const session = await chrome.storage.session.get([`plan:${tabId}`, `job:${tabId}`, `archive:${tabId}`]);
    if (!plans.has(tabId) && session[`plan:${tabId}`]) { const plan = session[`plan:${tabId}`]; plans.set(tabId, { ...plan, frameById: new Map(plan.frameById) }); }
    const resumeVersionId = options.resumeVersionId ?? prefs.resumeVersionId ?? undefined;
    task.positionId = options.positionId ?? session[`job:${tabId}`];
    if (options.mode === "apply") {
      const applied = await core.applyAutofillPlan(adapter, options);
      await installArchiveWatchers(tabId, adapter.archiveScope());
      if (applied?.phase === "done" && applied.summary) {
        chrome.storage.session.set({ [`filled-at:${tabId}`]: Date.now() }).catch(() => {});
        chrome.storage.session.remove(`typed:${tabId}`).catch(() => {});
        api("fill-stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: adapter.url(), fills: 1, filled: applied.summary.filled || 0, manual: applied.summary.manual || 0 }) }).catch(() => {});
        await mountFieldInspector(tabId, applied);
      }
      return applied;
    }
    const prevArchive = session[`archive:${tabId}`] || {};
    const contextKey = task.positionId ? `job:v1:${task.positionId}` : core.portalContext(adapter.url());
    await chrome.storage.session.set({ [`archive:${tabId}`]: { ...prevArchive, resumeVersionId: resumeVersionId || undefined, variantId: options.variantId ?? prefs.variantId, positionId: task.positionId, contextKey } });
    await trackTabVisit(tabId, adapter.url(), (await chrome.tabs.get(tabId).catch(() => ({}))).title || "").catch(() => {});
    const aiMode = options.aiMode === "fill" || options.aiMode === "off" ? options.aiMode : options.regenerate ? "fill" : "cache";
    const result = await core.runAutofillCore(adapter, resumeVersionId || undefined, {
      mode: options.mode, aiMode, questionIds: options.questionIds, previewEdits: options.previewEdits, positionId: task.positionId, regenerate: options.regenerate, answerLength: options.answerLength,
      variantId: options.variantId ?? prefs.variantId ?? undefined,
      expandBlocks: options.region ? false : (options.expandBlocks ?? !!prefs.expandBlocks),
      // 只有在弹出窗口/快捷键显式触发时才按设置逐段保存。
      saveBlocks: options.region ? false : !!options.saveBlocks,
      modules: options.modules ?? prefs.fillModules,
      ...(options.region ? { region: options.region } : {}),
    });
    await installArchiveWatchers(tabId, contextKey);
    // 填写统计: what this fill did, and when (a later hand-typed page saves a sample).
    if (result?.phase === "done" && result.summary) {
      chrome.storage.session.set({ [`filled-at:${tabId}`]: Date.now() }).catch(() => {});
      chrome.storage.session.remove(`typed:${tabId}`).catch(() => {});
      api("fill-stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: adapter.url(), fills: 1, filled: result.summary.filled || 0, manual: result.summary.manual || 0 }) }).catch(() => {});
      await mountFieldInspector(tabId, result);
    }
    return result;
  } catch (err) {
    const status = { phase: "error", message: task.reason || err.message || "填写失败" };
    broadcast(tabId, status);
    return status;
  } finally {
    dispose();
    chrome.tabs.onUpdated.removeListener(onNavigation);
    stop();
    running.delete(tabId);
    tasks.delete(tabId);
  }
}

// Several boxes typed by hand after 一键填写 = boxes it missed: the page's
// structure (never the values) goes to 网申样本 in the App, one per page a day.
const AUTO_SAMPLE_TYPED = 3;

async function captureSample(tabId, note) {
  const tab = await chrome.tabs.get(tabId);
  const url = new URL(tab.url);
  const frames = [];
  for (const frameId of await tabFrames(tabId)) {
    try {
      const fields = (await runInFrame(tabId, frameId, core.scanPageFields, ["s-", true])) || [];
      const html = await runInFrame(tabId, frameId, core.formSkeleton);
      frames.push({
        url: frameId === 0 ? `${url.origin}${url.pathname}` : "",
        fields: fields.map((f) => ({ tag: f.tag, type: f.type, label: f.label, placeholder: f.placeholder, name: f.name, section: f.section, options: f.options, required: f.required, maxLength: f.maxLength, hadValue: !!f.hasValue, savedEntries: f.savedEntries ? f.savedEntries.length : 0, blockKey: f.blockKey ? "yes" : undefined })),
        html: typeof html === "string" ? html.slice(0, 400000) : undefined,
      });
    } catch { /* A frame that refuses scripts has no form to show. */ }
  }
  if (!frames.some((frame) => frame.fields.length)) return;
  return jsonOrThrow(await api("sample", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ page: `${url.origin}${url.pathname}`, title: (tab.title || "").slice(0, 300), note, frames: frames.slice(0, 20) }) }));
}

// A 网申 box asking something to write, not a fact: what 小欧 can draft.
const OPEN_QUESTION = /[?？]|请(?:简述|描述|介绍|谈谈|说明|列举|举例)|为什么|为何|如何|怎样|谈谈|简述|描述|介绍一下|你的|你在|经历中|why|how|describe|tell us|explain/i;

/** What 小欧 sees of the tab: title, address, visible text and the open questions on it. */
async function pageContext(tabId) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/i.test(tab.url || "")) return null;
  const text = (await runInFrame(tabId, 0, () => (document.body ? document.body.innerText : "").replace(/\s+\n/g, "\n").slice(0, 6000)).catch(() => "")) || "";
  const questions = [];
  for (const frameId of await tabFrames(tabId)) {
    const fields = (await runInFrame(tabId, frameId, core.scanPageFields, ["s-", true]).catch(() => [])) || [];
    for (const field of fields) if ((field.label || "").length >= 6 && OPEN_QUESTION.test(field.label) && questions.length < 20) questions.push({ label: field.label.slice(0, 500), value: String(field.currentValue || "").slice(0, 3000) });
  }
  const positionId = (await chrome.storage.session.get(`job:${tabId}`))[`job:${tabId}`] || undefined;
  return { url: tab.url.slice(0, 2000), title: (tab.title || "").slice(0, 300), text, questions, positionId };
}

/** 小欧's 「填进这一栏」: the drafted answer into the box with that question. */
async function fillField(tabId, label, value, overwrite) {
  const norm = (text) => String(text || "").normalize("NFKC").replace(/[\s*＊:：?？。.，,、（）()「」“”"'【】[\]]/g, "").toLowerCase();
  const want = norm(label);
  const run = Date.now().toString(36).slice(-4);
  const frames = await tabFrames(tabId);
  for (const [index, frameId] of frames.entries()) {
    const fields = (await runInFrame(tabId, frameId, core.scanPageFields, [`x${index}${run}-`]).catch(() => [])) || [];
    const boxes = fields.filter((field) => ["input", "textarea", "richtext"].includes(field.tag) && !field.options && !["date", "month", "number", "email", "tel"].includes(field.type));
    const field = boxes.find((item) => norm(item.label) === want) || boxes.find((item) => { const own = norm(item.label); return own.length >= 6 && (own.includes(want.slice(0, 24)) || want.includes(own)); });
    if (!field) continue;
    if (field.hasValue && !overwrite) return { ok: false, needsConfirm: true };
    if (field.hasValue) {
      await runInFrame(tabId, frameId, (id) => {
        const findById = (root, targetId) => {
          const hit = root.querySelector(`[data-cp-fill-id="${CSS.escape(targetId)}"]`);
          if (hit) return hit;
          for (const node of root.querySelectorAll("*")) {
            if (node.shadowRoot) { const nested = findById(node.shadowRoot, targetId); if (nested) return nested; }
          }
          return null;
        };
        const el = findById(document, id);
        if (!el) return;
        el.removeAttribute("data-cp-user-edited");
        const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
        const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
        if (setter && "value" in el) {
          const prev = el.value;
          setter.call(el, "");
          if (el._valueTracker && typeof el._valueTracker.setValue === "function") el._valueTracker.setValue(prev);
          el.dispatchEvent(new Event("input", { bubbles: true }));
        } else if (el.isContentEditable) el.textContent = "";
      }, [field.id]).catch(() => {});
    }
    const result = await runInFrame(tabId, frameId, core.fillFields, [[{ id: field.id, value, source: "ai", label: field.label, tag: field.tag }]]);
    await runInFrame(tabId, frameId, core.focusFormField, [field.id]).catch(() => {});
    return result?.filled?.includes(field.id) ? { ok: true } : { ok: false, reason: "这一栏没填进去，可以复制后自己粘贴" };
  }
  return { ok: false, reason: "没在页面上找到这道题，可能换页了；可以复制后自己粘贴" };
}

function cancelFill(tabId, reason = "已停止填写，已填入的内容保留") {
  if (pickingTabs.has(tabId)) {
    pickingTabs.delete(tabId);
    runInFrame(tabId, 0, () => {
      const layer = document.getElementById("cp-region-picker");
      if (layer) window.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    }).catch(() => {});
  }
  const task = tasks.get(tabId);
  if (!task || task.controller.signal.aborted) return;
  task.reason = reason;
  task.controller.abort();
  tabFrames(tabId).then((frames) => Promise.all(frames.map((frameId) => runInFrame(tabId, frameId, () => document.documentElement.removeAttribute("data-cp-task")).catch(() => {})))).catch(() => {});
}

async function locateUnfilledFields(tabId, options = {}) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/i.test(tab.url || "")) throw new Error("请在网申网页中使用定位未填项");
  if (typeof core.highlightUnfilledFields !== "function") throw new Error("当前扩展核心版本不支持高亮未填项");
  const frames = await tabFrames(tabId);
  let targetIds = [];
  let requiredIds = [];
  let allEmptyCount = 0;
  const labelById = new Map();
  let items = [];

  if (Array.isArray(options.ids) && options.ids.length > 0) {
    targetIds = [...new Set(options.ids.filter((id) => typeof id === "string" && id.trim()).map((id) => id.trim()))].slice(0, 200);
    allEmptyCount = targetIds.length;
  } else {
    const run = Date.now().toString(36).slice(-4);
    const scanned = [];
    if (typeof core.scanPageFields === "function") {
      for (let i = 0; i < frames.length; i++) {
        const found = (await runInFrame(tabId, frames[i], core.scanPageFields, [`u${i}${run}-`, false, true]).catch(() => [])) || [];
        for (const f of found) scanned.push(f);
      }
    }
    const emptyFields = scanned.filter((f) => f && f.id && !f.hasValue && f.type !== "file" && f.type !== "password" && f.type !== "hidden");
    const requiredFields = emptyFields.filter((f) => f.required);
    const lastStatus = (await chrome.storage.session.get(`status:${tabId}`).catch(() => ({})))[`status:${tabId}`] || null;
    for (const d of lastStatus?.details || []) {
      if (d?.id && d.label) labelById.set(d.id, d.label);
    }
    for (const f of emptyFields) {
      const cleanLabel = f.section && f.label && !f.label.includes(f.section) ? `${f.section} · ${f.label}` : (f.label || f.placeholder || f.name || "未命名字段");
      labelById.set(f.id, cleanLabel);
    }

    if (emptyFields.length > 0) {
      allEmptyCount = emptyFields.length;
      requiredIds = requiredFields.map((f) => f.id);
      const chosen = requiredFields.length > 0 ? requiredFields : emptyFields;
      targetIds = chosen.map((f) => f.id).slice(0, 200);
      items = chosen.slice(0, 30).map((f) => ({ id: f.id, label: labelById.get(f.id) || "未命名字段", required: !!f.required }));
    } else if (lastStatus) {
      const statusReq = Array.isArray(lastStatus.summary?.unfilledRequiredIds) ? lastStatus.summary.unfilledRequiredIds.filter(Boolean) : [];
      const statusAll = Array.isArray(lastStatus.summary?.unfilledIds)
        ? lastStatus.summary.unfilledIds.filter(Boolean)
        : (lastStatus.details || []).filter((d) => d.source === "manual" && !d.deliberate && d.id).map((d) => d.id);
      requiredIds = statusReq;
      targetIds = (statusReq.length > 0 ? statusReq : statusAll).slice(0, 200);
      allEmptyCount = Math.max(statusAll.length, targetIds.length);
      items = targetIds.slice(0, 30).map((id) => ({ id, label: labelById.get(id) || "未命名字段", required: statusReq.includes(id) }));
    }
  }

  if (!targetIds.length) {
    unfilledCursors.delete(tabId);
    chrome.storage.session.remove(`unfilled-cursor:${tabId}`).catch(() => {});
    return { total: 0, allEmptyCount: 0, requiredCount: 0, highlighted: 0, focused: false, focusId: "", focusIndex: -1, focusLabel: "", ids: [], requiredIds: [], items: [] };
  }

  const cursorKey = `unfilled-cursor:${tabId}`;
  let cursor = unfilledCursors.get(tabId);
  if (typeof cursor !== "number") {
    const storedCursor = (await chrome.storage.session.get(cursorKey).catch(() => ({})))[cursorKey];
    cursor = typeof storedCursor === "number" ? storedCursor : 0;
  }
  const desiredIndex = Number.isInteger(options.index)
    ? ((options.index % targetIds.length) + targetIds.length) % targetIds.length
    : cursor % targetIds.length;
  const focusId = typeof options.focusId === "string" && options.focusId && targetIds.includes(options.focusId)
    ? options.focusId
    : targetIds[desiredIndex];
  const focusIndex = targetIds.indexOf(focusId);
  const nextCursor = (focusIndex + 1) % targetIds.length;
  unfilledCursors.set(tabId, nextCursor);
  chrome.storage.session.set({ [cursorKey]: nextCursor }).catch(() => {});

  let highlighted = 0;
  let focused = false;
  for (const frameId of frames) {
    const res = await runInFrame(tabId, frameId, core.highlightUnfilledFields, [targetIds, focusId]).catch(() => null);
    if (res) {
      highlighted += res.highlighted || 0;
      if (res.focused) focused = true;
    }
  }

  return {
    total: targetIds.length,
    allEmptyCount: allEmptyCount || targetIds.length,
    requiredCount: requiredIds.length,
    highlighted,
    focused,
    focusId,
    focusIndex,
    focusLabel: labelById.get(focusId) || "",
    ids: targetIds,
    requiredIds,
    items,
  };
}

async function regionFillTab(tabId, options = {}) {
  if (running.has(tabId)) return { phase: "error", message: "这页正在填写中" };
  if (pickingTabs.has(tabId)) return { phase: "error", message: "正在框选区域，请在页面上拖动或按 Esc 取消" };
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/i.test(tab.url || "")) {
    const status = { phase: "error", message: "请在网申网页中使用框选局部填写" };
    broadcast(tabId, status);
    return status;
  }
  if (typeof core.pickPageRegion !== "function") {
    const status = { phase: "error", message: "当前扩展核心版本不支持框选局部填写" };
    broadcast(tabId, status);
    return status;
  }
  pickingTabs.add(tabId);
  const stop = keepAlive();
  const initialUrl = tab.url;
  let navigated = false;
  const onUpdated = (id, info) => {
    if (id === tabId && (info.url || info.status === "loading")) navigated = true;
  };
  chrome.tabs.onUpdated.addListener(onUpdated);
  const pickingStatus = { phase: "picking", message: "请在网页上拖动鼠标框选要填写的区域（按 Esc 取消）…" };
  chrome.storage.session.set({ [`status:${tabId}`]: { ...pickingStatus, at: Date.now() } }).catch(() => {});
  chrome.runtime.sendMessage({ type: "status", tabId, status: pickingStatus }).catch(() => {});
  let rect = null;
  try {
    rect = await runInFrame(tabId, 0, core.pickPageRegion).catch(() => null);
  } finally {
    chrome.tabs.onUpdated.removeListener(onUpdated);
    pickingTabs.delete(tabId);
    stop();
  }
  const currentTab = await chrome.tabs.get(tabId).catch(() => null);
  if (!rect || navigated || !currentTab || currentTab.url !== initialUrl || !["x", "y", "width", "height"].every((k) => Number.isFinite(rect[k]))) {
    const cancelledStatus = {
      phase: "done",
      cancelled: true,
      message: navigated ? "页面已变化，框选填写已取消" : "已取消框选填写",
      details: [],
      summary: { filled: 0, manual: 0, preserved: 0, excluded: 0, uploaded: 0 },
    };
    chrome.storage.session.set({ [`status:${tabId}`]: { ...cancelledStatus, at: Date.now() } }).catch(() => {});
    chrome.runtime.sendMessage({ type: "status", tabId, status: cancelledStatus }).catch(() => {});
    return cancelledStatus;
  }
  const nonFileModules = Array.isArray(options.modules)
    ? options.modules.filter((m) => m !== "resume" && m !== "attachment")
    : undefined;
  return fillTab(tabId, {
    ...options,
    modules: nonFileModules && nonFileModules.length > 0 ? nonFileModules : undefined,
    region: rect,
    expandBlocks: false,
    saveBlocks: false,
  });
}

async function saveTab(tabId, onlyUserEdited = false, opts = {}) {
  if (remembering.has(tabId) || running.has(tabId)) return { saved: 0 };
  remembering.add(tabId);
  let dispose;
  try {
    const context = await adapterFor(tabId); dispose = context.dispose;
    const { resumeVersionId, variantId, autoRemember } = await settings();
    const result = await core.saveCorrectionsCore(context.adapter, resumeVersionId || undefined, onlyUserEdited, variantId || undefined, !onlyUserEdited || autoRemember !== false, opts);
    if (result?.handTyped) {
      const url = context.adapter.url();
      api("fill-stats", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url, typed: result.handTyped }) }).catch(() => {});
      const filledAt = (await chrome.storage.session.get(`filled-at:${tabId}`))[`filled-at:${tabId}`];
      if (filledAt && Date.now() - filledAt < 6 * 3_600_000) {
        // Counted per page since the fill: captures run on every blur, one box at a time.
        const key = `typed:${tabId}`;
        const page = url.split("#")[0];
        const before = (await chrome.storage.session.get(key))[key];
        const typed = (before && before.page === page ? before.count : 0) + result.handTyped;
        await chrome.storage.session.set({ [key]: { page, count: typed } });
        if (typed >= AUTO_SAMPLE_TYPED) captureSample(tabId, `自动保存（插件）：一键填写后手填了 ${typed} 个字段`).catch(() => {});
      }
    }
    return result;
  } finally {
    dispose?.(); remembering.delete(tabId);
  }
}

// This listener lives in Chrome's isolated world. It only requests a reread
// by our engine; the website cannot send personal data into the library.
function installMemoryWatcher(enabled) {
  window.__cpAutoMemoryEnabled = enabled;
  if (window.__cpAutoMemoryInstalled) return;
  window.__cpAutoMemoryInstalled = true;
  let timer;
  const queue = (event) => {
    if (!window.__cpAutoMemoryEnabled || !event.isTrusted) return;
    if (!event.target?.closest?.("input, textarea, select, .ant-select, .atsx-select, .el-select, .arco-select, .semi-select, .next-select, .phoenix-select, [class*='sd-Select-container'], [role='option'], [role='combobox'], [role='radio'], [role='checkbox'], [contenteditable='true'], [contenteditable='']")) return;
    clearTimeout(timer);
    timer = setTimeout(() => {
      if (window.__cpAutoMemoryEnabled) chrome.runtime.sendMessage({ type: "auto-memory", url: location.href }).catch(() => {});
    }, 2800);
  };
  for (const event of ["input", "change", "focusout", "click"]) document.addEventListener(event, queue, true);
  document.addEventListener("keydown", (event) => {
    if (event.key === "Enter" || event.key === " ") queue(event);
  }, true);
}

function installSubmitFlush() {
  if (window.__cpSubmitFlushInstalled) return;
  window.__cpSubmitFlushInstalled = true;
  const captureNow = () => {
    try {
      const fields = typeof window.__cpReadApplicationFields === "function" ? window.__cpReadApplicationFields() : [];
      if (!fields.length) return;
      const prev = JSON.parse(sessionStorage.getItem("cp-submission-fields") || "null");
      sessionStorage.setItem("cp-submission-fields", JSON.stringify({ at: Date.now(), url: location.href, fields, contextKey: prev?.contextKey || window.__cpArchiveContextKey || location.origin }));
    } catch {}
  };
  document.addEventListener("submit", captureNow, true);
  document.addEventListener("click", (event) => {
    if (event.target?.closest?.("button, input[type='submit'], [role='button']")) captureNow();
  }, true);
}

async function watchMemory(tabId, enabled) {
  const tab = await chrome.tabs.get(tabId);
  if (!/^https?:/.test(tab.url || "")) return { enabled: false };
  const origin = new URL(tab.url).origin;
  await chrome.storage.session.set({ [`memory:${tabId}`]: { enabled: true, discover: enabled, origin } });
  const { adapter, dispose } = await adapterFor(tabId);
  try {
    // Register field ids and tracking before the first handwritten value,
    // including pages where the applicant never clicks Autofill.
    await core.scanFrames(adapter);
    const contextKey = adapter.archiveScope();
    for (const frame of await tabFrames(tabId)) {
      await runInFrame(tabId, frame, installMemoryWatcher, [true]).catch(() => {});
      await runInFrame(tabId, frame, installSubmitFlush).catch(() => {});
      await runInFrame(tabId, frame, core.readCurrentApplicationFields).catch(() => {});
      await runInFrame(tabId, frame, core.watchApplicationFields, [contextKey]).catch(() => {});
    }
  } finally { dispose(); }
  return { enabled };
}

async function rememberAutomatically(sender, message) {
  const tabId = sender.tab.id;
  const state = (await chrome.storage.session.get(`memory:${tabId}`))[`memory:${tabId}`];
  const tab = await chrome.tabs.get(tabId);
  if (!state?.enabled || new URL(tab.url).origin !== state.origin || sender.url !== message.url) return { saved: 0 };
  try {
    const result = await saveTab(tabId, true);
    if (result.draftSaved || result.pendingTotal !== undefined) {
      // Everything this page wrote into 网申资料 so far, for one 撤销 in the popup.
      const previous = (await chrome.storage.session.get(`memory-status:${tabId}`))[`memory-status:${tabId}`];
      const earlier = previous?.url === tab.url && Array.isArray(previous.learned) ? previous.learned : [];
      const learned = [...earlier.filter((item) => !(result.learned || []).some((next) => next.id === item.id)), ...(result.learned || [])].slice(-40);
      const status = { pending: result.pendingTotal || 0, draftSaved: result.draftSaved, url: tab.url, at: Date.now(), learned };
      await chrome.storage.session.set({ [`memory-status:${tabId}`]: status });
      chrome.runtime.sendMessage({ type: "memory-status", tabId, status }).catch(() => {});
    }
    return result;
  } catch (error) {
    const status = { error: error.message, at: Date.now() };
    await chrome.storage.session.set({ [`memory-status:${tabId}`]: status });
    chrome.runtime.sendMessage({ type: "memory-status", tabId, status }).catch(() => {});
    throw error;
  }
}

async function trackTabVisit(tabId, url, title) {
  if (!/^https?:/i.test(url || "")) return;
  const { base } = await settings();
  try {
    if (new URL(url).origin === new URL(base).origin) return;
  } catch {}
  const key = `history:${tabId}`;
  const stored = (await chrome.storage.session.get(key))[key] || [];
  const nextItem = { url: url.slice(0, 16384), title: String(title || "").slice(0, 300) };
  const last = stored[stored.length - 1];
  const next = last && last.url === nextItem.url ? [...stored.slice(0, -1), nextItem] : [...stored, nextItem].slice(-15);
  await chrome.storage.session.set({ [key]: next }).catch(() => {});
  // Capture JD page snippet cleanly if it looks like a job listing rather than a long form.
  const jdInfo = await runInFrame(tabId, 0, () => {
    const editable = Array.from(document.querySelectorAll("input:not([type='hidden']), textarea, select")).filter((el) => {
      const r = el.getBoundingClientRect();
      return !el.disabled && r.width > 0 && r.height > 0;
    }).length;
    const text = (document.body?.innerText || "").replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
    const looksLikeJd = /职位描述|岗位职责|任职要求|工作职责|职位要求|工作地点|job description|responsibilities|qualifications/i.test(text);
    if (!looksLikeJd && editable > 5) return null;
    if (editable > 10 || text.length < 60) return null;
    const headings = [];
    const seen = new Set();
    for (const el of document.querySelectorAll("h1, h2, h3, [class*='title' i], [class*='job-name' i], [class*='position' i]")) {
      const line = (el.textContent || "").replace(/\s+/g, " ").trim();
      if (line.length >= 2 && line.length <= 60 && !seen.has(line)) {
        seen.add(line);
        headings.push(line);
        if (headings.length >= 6) break;
      }
    }
    return { text: text.slice(0, 4000), headings };
  }).catch(() => null);
  if (jdInfo?.text) {
    await chrome.storage.session.set({ [`jd:${tabId}`]: { url: url.slice(0, 2000), ...jdInfo } }).catch(() => {});
  }
}

async function pageInfo(tabId) {
  const tab = await chrome.tabs.get(tabId);
  const text = (await runInFrame(tabId, 0, core.capturePageText).catch(() => "")) || "";
  const success = await runInFrame(tabId, 0, core.detectApplicationSuccess).catch(() => null);
  return { url: tab.url || "", title: tab.title || "", text, success };
}

// What the submitted form said (this page's fields, or the previous step's
// kept for the success page), for the material package and for naming the job.
async function submittedFields(tabId, url) {
  const session = await chrome.storage.session.get([`job:${tabId}`, `archive:${tabId}`, `history:${tabId}`, `jd:${tabId}`]);
  const archive = session[`archive:${tabId}`] || {};
  const positionId = session[`job:${tabId}`] || undefined;
  const fields = [];
  const contextKey = archive.contextKey || (positionId ? `job:v1:${positionId}` : core.portalContext(url));
  const frames = await tabFrames(tabId).catch(() => []);
  for (const frame of frames) {
    await runInFrame(tabId, frame, core.readCurrentApplicationFields).catch(() => {});
    fields.push(...((await runInFrame(tabId, frame, core.collectApplicationFields, [contextKey]).catch(() => [])) || []));
  }
  if (!fields.length) {
    const seen = new Set();
    for (const frame of frames) {
      const scanned = (await runInFrame(tabId, frame, core.scanPageFields, ["ro-", true]).catch(() => [])) || [];
      for (const f of scanned) {
        const label = String(f.label || f.placeholder || f.name || "").replace(/\s+/g, " ").trim().slice(0, 200);
        const value = String(f.currentValue || "").trim().slice(0, 5000);
        if (!label || !value || f.type === "password" || f.type === "file") continue;
        if (/密码|验证码|证件|身份证|银行卡|护照|家庭住址|password|captcha|passport|social security|bank account/i.test(label) || /\d{17}[\dXx]/.test(value) || /^\+\d{1,4}$/.test(value)) continue;
        const key = `${label}:${value}`;
        if (!seen.has(key) && fields.length < 250) {
          seen.add(key);
          fields.push({ label, value });
        }
      }
    }
  }
  return { fields, archive, positionId, history: session[`history:${tabId}`] || [], jd: session[`jd:${tabId}`] || null };
}

async function insertIntoFocusedTab(tabId, value) {
  const frames = await tabFrames(tabId);
  let bestFrame = frames[0] ?? 0;
  let bestAt = 0;
  for (const frameId of frames) {
    const at = (await runInFrame(tabId, frameId, core.lastFieldFocusAt).catch(() => 0)) || 0;
    if (at > bestAt) { bestAt = at; bestFrame = frameId; }
  }
  return (await runInFrame(tabId, bestFrame, core.insertIntoLastField, [String(value)]).catch(() => null)) || { ok: false, reason: "先在网页上点一下要填的输入框" };
}

async function runAgentTurn(tabId, text) {
  const content = String(text || "").trim();
  if (!content) return;
  const agentKey = `agent:${tabId}`;
  const stateKey = `agent-state:${tabId}`;
  const curState = (await chrome.storage.session.get(stateKey))[stateKey];
  if (curState?.busy) throw new Error("小欧还在思考上一条消息");
  const history = ((await chrome.storage.session.get(agentKey))[agentKey] || []).slice(-40);
  const compactHistory = history.map(({ role, content: itemContent }) => ({ role, content: itemContent })).slice(-20);
  history.push({ role: "user", content });
  await chrome.storage.session.set({
    [agentKey]: history.slice(-40),
    [stateKey]: { busy: true, working: "小欧在想该怎么做…" },
  });
  chrome.runtime.sendMessage({ type: "agent-state", tabId, busy: true, working: "小欧在想该怎么做…", history: history.slice(-40) }).catch(() => {});
  const stop = keepAlive();
  try {
    const page = await pageContext(tabId).catch(() => null);
    const res = await api("agent", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: content, history: compactHistory, ...(page ? { page } : {}) }),
    });
    if (!res.ok || !res.body) throw new Error((await res.json().catch(() => ({}))).error || "小欧暂时连不上，请确认求职罗盘 App 开着");
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = "", done = null;
    while (!done) {
      const chunk = await reader.read();
      buffer += decoder.decode(chunk.value, { stream: !chunk.done });
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        const event = JSON.parse(line);
        if (event.type === "step" && event.step) {
          const working = `小欧正在做：${event.step.label}`;
          chrome.storage.session.set({ [stateKey]: { busy: true, working } }).catch(() => {});
          chrome.runtime.sendMessage({ type: "agent-state", tabId, busy: true, working }).catch(() => {});
        } else if (event.type === "note" && event.text) {
          chrome.storage.session.set({ [stateKey]: { busy: true, working: event.text } }).catch(() => {});
          chrome.runtime.sendMessage({ type: "agent-state", tabId, busy: true, working: event.text }).catch(() => {});
        } else if (event.type === "done" || event.type === "error") done = event;
      }
      if (chunk.done && !done) throw new Error("连接中断，本次请求未完成");
    }
    if (done.type === "error") throw new Error(done.message);
    const reply = { role: "assistant", content: done.reply, drafts: done.drafts || [], actionsNote: done.actions?.length ? "小欧建议改的记录（记投递、改进度等）请在求职罗盘 App 里的小欧点按钮确认。" : "" };
    const nextHistory = [...history, reply].slice(-40);
    await chrome.storage.session.set({ [agentKey]: nextHistory, [stateKey]: { busy: false, working: "" } });
    chrome.runtime.sendMessage({ type: "agent-state", tabId, busy: false, working: "", history: nextHistory }).catch(() => {});
  } catch (error) {
    const nextHistory = history.slice(0, -1);
    const errMsg = error.message || "小欧这次没跑完";
    await chrome.storage.session.set({ [agentKey]: nextHistory, [stateKey]: { busy: false, working: "", error: errMsg } });
    chrome.runtime.sendMessage({ type: "agent-state", tabId, busy: false, working: "", error: errMsg, history: nextHistory }).catch(() => {});
  } finally {
    stop();
  }
}

const BATCH_KEY = "batch-queue";
let batchDraining = false;
let batchStopRequested = false;

async function readBatchQueue() {
  return (await chrome.storage.session.get(BATCH_KEY))[BATCH_KEY] || [];
}

async function writeBatchQueue(list) {
  await chrome.storage.session.set({ [BATCH_KEY]: list }).catch(() => {});
  chrome.runtime.sendMessage({ type: "batch-update", queue: list }).catch(() => {});
}

async function updateBatchItem(tabId, patch) {
  const list = await readBatchQueue();
  const next = list.map((item) => item.tabId === tabId ? { ...item, ...patch, updatedAt: Date.now() } : item);
  await writeBatchQueue(next);
}

async function drainBatchQueue(fallbackOptions = {}) {
  if (batchDraining) return;
  batchDraining = true;
  batchStopRequested = false;
  const stop = keepAlive();
  try {
    const worker = async () => {
      while (!batchStopRequested) {
        const list = await readBatchQueue();
        const nextItem = list.find((item) => item.status === "queued");
        if (!nextItem) return;
        const itemOptions = nextItem.options ? { ...fallbackOptions, ...nextItem.options } : fallbackOptions;
        await updateBatchItem(nextItem.tabId, { status: "filling", message: "正在自动填写…" });
        try {
          const tab = await chrome.tabs.get(nextItem.tabId);
          if (!/^https?:/i.test(tab.url || "")) {
            await updateBatchItem(nextItem.tabId, { status: "error", message: "非网页标签页，已跳过" });
            continue;
          }
          const result = await fillTab(nextItem.tabId, itemOptions);
          if (batchStopRequested) break;
          const filled = result?.summary?.filled || 0;
          const manual = result?.summary?.manual || 0;
          const uploaded = result?.summary?.uploaded || 0;
          const uploadedNames = Array.isArray(result?.summary?.uploadedAttachments) ? result.summary.uploadedAttachments : [];
          const page = filled === 0 ? await pageInfo(nextItem.tabId).catch(() => ({ text: "" })) : null;
          const needsLogin = result?.phase === "error"
            ? false
            : filled === 0 && /登录|注册|请先登录|扫码登录|sign in|log in|verify|验证码/i.test((page?.text || "").slice(0, 1500));
          const attachNote = uploaded > 0 ? `，附传 ${uploaded} 份附件` : "";
          await updateBatchItem(nextItem.tabId, {
            title: tab.title || nextItem.title,
            url: tab.url || nextItem.url,
            status: needsLogin ? "needs_login" : result?.phase === "error" ? "error" : "ready",
            filled,
            manual,
            uploaded,
            uploadedNames,
            message: needsLogin ? "可能需要登录或验证，完成后点「重填」" : (result?.message || `已填 ${filled} 项${attachNote}，待确认提交`),
          });
        } catch (err) {
          if (batchStopRequested) break;
          await updateBatchItem(nextItem.tabId, { status: "error", message: err?.message || "标签页已关闭或无法访问" });
        }
      }
    };
    await Promise.all([worker(), worker()]);
  } finally {
    stop();
    batchDraining = false;
  }
}

const handlers = {
  async pageContext({ tabId }) { return pageContext(tabId); },
  async fillField({ tabId, label, value, overwrite }) {
    if (typeof label !== "string" || typeof value !== "string" || !value.trim() || value.length > 20000) throw new Error("回答内容不对");
    return fillField(tabId, label, value, overwrite === true);
  },
  async insert({ tabId, value }) {
    if (typeof value !== "string" || !value) throw new Error("没有可填入的内容");
    return insertIntoFocusedTab(tabId, value);
  },
  async undoFill({ tabId }) {
    const cleared = await undoTabAutofill(tabId, true);
    broadcast(tabId, { phase: "done", message: cleared > 0 ? `已撤销刚才填入的 ${cleared} 处内容（你手填的已保留）` : "这页没有可撤销的自动填写内容", details: [], summary: { filled: 0, manual: 0, preserved: 0, excluded: 0, uploaded: 0 } });
    return { cleared };
  },
  async undoField({ tabId, fieldId }) {
    if (typeof fieldId !== "string" || !fieldId.trim()) return { undone: false, id: "" };
    const cleanId = fieldId.trim().slice(0, 160);
    for (const frameId of await tabFrames(tabId).catch(() => [])) {
      const res = await runInFrame(tabId, frameId, core.undoSingleField, [cleanId]).catch(() => null);
      if (res && res.undone) return res;
    }
    return { undone: false, id: cleanId };
  },
  async watchMemory({ tabId, enabled }) { return watchMemory(tabId, enabled === true); },
  async undoLearned({ tabId, ids }) {
    const result = await jsonOrThrow(await api("undo-learned", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids }) }));
    const key = `memory-status:${tabId}`;
    const status = (await chrome.storage.session.get(key))[key];
    if (status) await chrome.storage.session.set({ [key]: { ...status, learned: [] } });
    return result;
  },
  async memoryStatus({ tabId }) { const status = (await chrome.storage.session.get(`memory-status:${tabId}`))[`memory-status:${tabId}`]; const tab = await chrome.tabs.get(tabId); return status?.url === tab.url ? status : null; },
  async saveDraft({ draft }) { return jsonOrThrow(await api("application-draft", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(draft) })); },
  async context({ tabId }) { const data = await jsonOrThrow(await api("application-context")); const session = await chrome.storage.session.get(`job:${tabId}`); return { ...data, positionId: session[`job:${tabId}`] || "" }; },
  async bind({ tabId, positionId }) { await chrome.storage.session.set({ [`job:${tabId}`]: positionId || "" }); plans.delete(tabId); await chrome.storage.session.remove(`plan:${tabId}`); },
  async profile({ resumeVersionId, variantId }) { return jsonOrThrow(await api(`profile?${new URLSearchParams({ resumeVersionId: resumeVersionId || "", variantId: variantId || "" })}`)); },
  async focus({ tabId, id }) { for (const frame of await tabFrames(tabId)) if (await runInFrame(tabId, frame, core.focusFormField, [id]).catch(() => false)) break; },
  async locateUnfilled({ tabId, ids, focusId, index }) { return locateUnfilledFields(tabId, { ids, focusId, index }); },
  async regionFill({ tabId, ...options }) {
    if (running.has(tabId)) throw new Error("这页正在填写中");
    if (pickingTabs.has(tabId)) throw new Error("正在框选区域，请在页面上拖动或按 Esc 取消");
    const tab = await chrome.tabs.get(tabId);
    if (!/^https?:/i.test(tab.url || "")) throw new Error("请在网申网页中使用框选局部填写");
    if (typeof core.pickPageRegion !== "function") throw new Error("当前扩展核心版本不支持框选局部填写");
    // Fire and forget: the toolbar popup closes as soon as the applicant drags on the page.
    regionFillTab(tabId, options);
    return { started: true };
  },
  async sidepanel({ tabId }) { await chrome.sidePanel.open({ tabId }); },
  async status() {
    return jsonOrThrow(await api("status"));
  },
  async pair({ token, appBase }) {
    await chrome.storage.local.set({ token: token.trim(), ...(appBase ? { appBase } : {}) });
    return jsonOrThrow(await api("status"));
  },
  async site({ tabId }) {
    const page = await pageInfo(tabId);
    if (!/^https?:/.test(page.url)) return { page, match: null };
    const site = await jsonOrThrow(await api("site", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: page.url, title: page.title, text: page.text.slice(0, 20000) }) }));
    return { page: { url: page.url, title: page.title, success: page.success }, ...site };
  },
  async fill({ tabId, ...options }) {
    // Fire and forget: the popup may close while the AI is still answering.
    fillTab(tabId, options);
    return { started: true };
  },
  async cancel({ tabId }) { cancelFill(tabId); return { stopped: true }; },
  async save({ tabId, flushImmediately = true, immediateConfirm = true }) {
    return saveTab(tabId, false, { flushImmediately, immediateConfirm });
  },
  async capture({ tabId }) {
    const page = await pageInfo(tabId);
    return jsonOrThrow(await api("capture-job", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: page.url, title: page.title, text: page.text }) }));
  },
  async identify({ tabId }) {
    const page = await pageInfo(tabId);
    if (!/^https?:/.test(page.url)) return { companyName: "", title: "", evidence: [] };
    const { fields, history, jd } = await submittedFields(tabId, page.url);
    return jsonOrThrow(await api("identify-application", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url: page.url,
        title: page.title.slice(0, 300),
        text: page.text.slice(0, 4000),
        history,
        fields: fields.slice(0, 250),
        ...(jd ? { jdText: jd.text.slice(0, 4000), jdHeadings: (jd.headings || []).slice(0, 6) } : {}),
      }),
    }));
  },
  async record({ tabId, companyName, title, applyUrl, resumeVersionId, recognizedPositionId, city, auto }) {
    const prefs = await settings();
    const { fields, archive, positionId: bound, jd } = await submittedFields(tabId, applyUrl);
    // A recognised pool job is linked only when nothing was bound while filling.
    const positionId = bound || (!archive.positionId && recognizedPositionId) || undefined;
    const saved = await jsonOrThrow(await api("record-application", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        companyName,
        title,
        applyUrl,
        appliedDate: new Date().toISOString(),
        resumeVersionId,
        positionId,
        ...(city ? { city } : {}),
        ...(auto ? { auto: true } : {}),
        ...(jd ? { jd: { url: jd.url, text: jd.text.slice(0, 8000) } } : {}),
        snapshot: {
          fields,
          url: applyUrl,
          resumeVersionId: archive.resumeVersionId || resumeVersionId,
          variantId: archive.variantId || prefs.variantId,
          positionId: archive.positionId || positionId,
        },
      }),
    }));
    await updateBatchItem(tabId, { status: "confirmed", companyName, jobTitle: title, message: "已记入投递记录" });
    return saved;
  },
  async portal({ companyId, url }) {
    return jsonOrThrow(await api("portal", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyId, url }) }));
  },
  async lastStatus({ tabId }) {
    const key = `status:${tabId}`;
    return (await chrome.storage.session.get(key))[key] || null;
  },
  async askAgent({ tabId, text }) {
    runAgentTurn(tabId, text);
    return { started: true };
  },
  async agentState({ tabId }) {
    const data = await chrome.storage.session.get([`agent:${tabId}`, `agent-state:${tabId}`]);
    return { history: data[`agent:${tabId}`] || [], state: data[`agent-state:${tabId}`] || { busy: false, working: "" } };
  },
  async clearAgent({ tabId }) {
    await chrome.storage.session.remove([`agent:${tabId}`, `agent-state:${tabId}`]);
    return { cleared: true };
  },
  async listTabs() {
    const { base } = await settings();
    let appOrigin = "";
    try { appOrigin = new URL(base).origin; } catch {}
    const tabs = await chrome.tabs.query({ currentWindow: true });
    const webTabs = tabs
      .filter((t) => /^https?:/i.test(t.url || "") && (!appOrigin || !t.url.startsWith(appOrigin)))
      .map((t) => ({ id: t.id, title: t.title || t.url, url: t.url, active: !!t.active }));
    const queue = await readBatchQueue();
    return { tabs: webTabs, queue };
  },
  async batchFill({ tabIds, ...options }) {
    const selectedIds = Array.isArray(tabIds) ? tabIds.filter((id) => Number.isInteger(id)) : [];
    if (!selectedIds.length) throw new Error("请至少勾选一个网页标签页");
    const batchOptions = { ...options, aiMode: options.aiMode === "fill" || options.aiMode === "off" ? options.aiMode : "cache" };
    const existing = await readBatchQueue();
    const byId = new Map(existing.map((item) => [item.tabId, item]));
    for (const id of selectedIds) {
      const tab = await chrome.tabs.get(id).catch(() => null);
      if (!tab || !/^https?:/i.test(tab.url || "")) continue;
      byId.set(id, {
        tabId: id,
        url: tab.url,
        title: tab.title || tab.url,
        status: "queued",
        filled: 0,
        manual: 0,
        uploaded: 0,
        uploadedNames: [],
        options: batchOptions,
        message: "排队等待自动填写…",
        updatedAt: Date.now(),
      });
    }
    const queue = [...byId.values()];
    await writeBatchQueue(queue);
    drainBatchQueue(batchOptions);
    return { started: true, queue };
  },
  async batchRefill({ tabId, ...options }) {
    const list = await readBatchQueue();
    const existing = list.find((item) => item.tabId === tabId);
    const mergedOptions = { ...(existing?.options || {}), ...options, forceRefill: true };
    await updateBatchItem(tabId, { status: "queued", options: mergedOptions, message: "重新排队填写…" });
    drainBatchQueue(mergedOptions);
    return { started: true };
  },
  async batchStop() {
    batchStopRequested = true;
    const list = await readBatchQueue();
    const next = list.map((item) => {
      if (item.status === "filling") cancelFill(item.tabId);
      if (item.status === "queued" || item.status === "filling") {
        return { ...item, status: "error", message: "已暂停批量填写", updatedAt: Date.now() };
      }
      return item;
    });
    await writeBatchQueue(next);
    return { stopped: true, queue: next };
  },
  async batchRemove({ tabId }) {
    const next = (await readBatchQueue()).filter((item) => item.tabId !== tabId);
    await writeBatchQueue(next);
    return { queue: next };
  },
  async batchClearDone() {
    const next = (await readBatchQueue()).filter((item) => !["confirmed", "error"].includes(item.status));
    await writeBatchQueue(next);
    return { queue: next };
  },
  async focusTab({ tabId }) {
    const tab = await chrome.tabs.update(tabId, { active: true });
    if (tab?.windowId) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
    return { focused: true };
  },
};

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender.id === chrome.runtime.id && sender.tab?.id && /^https?:/.test(sender.url || "") && message?.type === "auto-memory") {
    rememberAutomatically(sender, message).then((data) => sendResponse({ ok: true, data })).catch((error) => sendResponse({ ok: false, error: error.message }));
    return true;
  }
  if (sender.id === chrome.runtime.id && sender.tab?.id && /^https?:/.test(sender.url || "") && message?.type === "inspector-action") {
    handleInspectorAction(sender, message).then((data) => sendResponse({ ok: true, data })).catch((error) => sendResponse({ ok: false, error: error.message || "操作失败", code: error.code }));
    return true;
  }
  // All other operations are restricted to our own extension UI.
  if (sender.id !== chrome.runtime.id || !(sender.url || "").startsWith(chrome.runtime.getURL(""))) return false;
  const handler = handlers[message && message.type];
  if (!handler) return false;
  handler(message)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((err) => sendResponse({ ok: false, error: err.message || "出错了", code: err.code }));
  return true;
});

chrome.commands.onCommand.addListener(async (command, tab) => {
  if (command !== "fill-page" || !tab || !tab.id) return;
  const prefs = await settings().catch(() => ({}));
  fillTab(tab.id, { aiMode: "cache", saveBlocks: !!(prefs.expandBlocks && prefs.saveBlocks !== false) });
});

async function tryAutoRecordOnSuccess(tabId, tab) {
  const prefs = await settings().catch(() => ({}));
  if (!prefs.autoRecord) return;
  const filledAt = (await chrome.storage.session.get(`filled-at:${tabId}`))[`filled-at:${tabId}`];
  if (!filledAt || Date.now() - filledAt > 4 * 3_600_000) return;
  const page = await pageInfo(tabId).catch(() => null);
  if (!page?.success || !/^https?:/i.test(page.url)) return;
  const found = await handlers.identify({ tabId }).catch(() => null);
  if (!found?.companyName || !found?.title) return;
  const res = await handlers.record({
    tabId,
    companyName: found.companyName,
    title: found.title,
    applyUrl: tab.url || page.url,
    resumeVersionId: prefs.resumeVersionId || undefined,
    recognizedPositionId: found.positionId,
    auto: true,
  }).catch(() => null);
  if (res && !res.duplicate) {
    broadcast(tabId, {
      phase: "done",
      message: `已自动记入投递记录：${found.companyName} · ${found.title}`,
      details: [],
      summary: { filled: 0, manual: 0, preserved: 0, excluded: 0, uploaded: 0 },
    });
  }
}

chrome.webNavigation.onHistoryStateUpdated.addListener(({ tabId, url }) => {
  plans.delete(tabId);
  unfilledCursors.delete(tabId);
  chrome.storage.session.remove([`plan:${tabId}`, `unfilled-cursor:${tabId}`]).catch(() => {});
  cancelFill(tabId, "页面已变化，填写已停止");
  if (url) chrome.tabs.get(tabId).then((t) => trackTabVisit(tabId, t.url || url, t.title)).catch(() => {});
});
chrome.tabs.onUpdated.addListener((tabId, info, tab) => {
  if (info.url || info.status === "loading") {
    plans.delete(tabId);
    unfilledCursors.delete(tabId);
    chrome.storage.session.remove([`plan:${tabId}`, `memory-status:${tabId}`, `draft-signature:${tabId}`, `unfilled-cursor:${tabId}`]).catch(() => {});
  }
  if (info.status === "loading") {
    clearInspectorNonce(tabId);
  }
  if (info.status === "complete" && tab?.url) {
    trackTabVisit(tabId, tab.url, tab.title).catch(() => {});
    tryAutoRecordOnSuccess(tabId, tab).catch(() => {});
    chrome.storage.session.get(`memory:${tabId}`).then(async (stored) => {
      const state = stored[`memory:${tabId}`]; if (!state?.enabled) return;
      if (/^https?:/.test(tab.url || "") && new URL(tab.url).origin === state.origin) await watchMemory(tabId, true);
    }).catch(() => {});
  }
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  cancelFill(tabId, "标签页已关闭，填写已停止");
  drafts.delete(tabId);
  plans.delete(tabId);
  unfilledCursors.delete(tabId);
  pickingTabs.delete(tabId);
  clearInspectorNonce(tabId);
  chrome.storage.session.remove([`status:${tabId}`, `drafts:${tabId}`, `plan:${tabId}`, `job:${tabId}`, `archive:${tabId}`, `memory:${tabId}`, `memory-status:${tabId}`, `history:${tabId}`, `jd:${tabId}`, `agent:${tabId}`, `agent-state:${tabId}`, `unfilled-cursor:${tabId}`, `inspector-nonce:${tabId}`]).catch(() => {});
  const nextQueue = (await readBatchQueue().catch(() => [])).filter((item) => item.tabId !== tabId);
  await writeBatchQueue(nextQueue).catch(() => {});
});
