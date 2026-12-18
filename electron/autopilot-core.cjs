/**
 * CommonJS runtime mirror of src/lib/autopilot-engine.ts for Electron's
 * browser-view.js orchestrator (keeps hard safety invariants identical).
 *
 * Hard safety invariants:
 * 1. NEVER emit a decision to click final submit buttons.
 * 2. NEVER emit a decision to bypass or solve CAPTCHAs / anti-bot challenges.
 * 3. NEVER auto-check legal/privacy agreements.
 * 4. NEVER guess unbacked required answers during validation self-healing.
 * 5. Always enforce max-step cap and page-fingerprint loop protection.
 */

const MAX_AUTOPILOT_STEPS = 12;

const SENSITIVE_PREVIEW_RE = /身份证|证件号|护照|银行卡|id.?card|id.?number|passport/i;
const FORBIDDEN_REPAIR_RE = /验证码|校验码|动态码|图形|滑块|人机|安全验证|captcha|otp|passcode|密码|password/i;
const OPEN_ENDED_RE = /自我评价|自我介绍|个人简介|职业规划|为什么|为何|谈谈|简述|描述|理由|期望|优缺点|项目经历|工作内容|职责|成果|cover\s*letter|why\s+/i;

function createInitialAutopilotTabState(tabId, options = {}) {
  return {
    tabId,
    mode: options?.mode === "autorun" ? "autorun" : "copilot",
    phase: "idle",
    running: false,
    stepCount: 0,
    maxSteps: Math.max(1, Math.min(24, options?.maxSteps ?? MAX_AUTOPILOT_STEPS)),
    lastFingerprint: null,
    sameFingerprintCount: 0,
    lastActionSignature: null,
    sameActionCount: 0,
    totalIterations: 0,
    filledFingerprints: [],
    uploadedFingerprints: [],
    healedFingerprints: [],
    applyClickedFingerprints: [],
    // Started without the applicant pressing 开始 on this page (批量连投 / 我的清单): 投递 is pressed
    // only on 网申 systems known to open a form with it.
    requireKnownSite: !!options?.requireKnownSite,
    lastPageState: null,
    stepInfo: null,
    pendingAction: null,
    confirmedStep: false,
    repairRequested: false,
    pauseReason: null,
    otpKind: null,
    captchaReason: null,
    filledCount: 0,
    aiFilledCount: 0,
    healedCount: 0,
    manualCount: 0,
    validationReport: null,
    lastRepairSummary: null,
    logs: [],
    updatedAt: Date.now(),
  };
}

const STATE_PRIORITY = {
  CAPTCHA_GATE: 90,
  OTP_GATE: 80,
  LOGIN_WALL: 70,
  SUBMITTED_SUCCESS: 65,
  REVIEW_AND_SUBMIT: 55,
  FORM_STEP: 50,
  RESUME_IMPORT_STEP: 40,
  JOB_CLOSED: 35,
  JOB_LISTING: 30,
  JOB_LIST: 20,
  UNKNOWN: 10,
};

const ISSUE_KIND_ORDER = {
  validation_error: 0,
  empty_required: 1,
  agreement: 2,
};

function sanitizePreviewValue(label, value) {
  const str = String(value || "").trim();
  if (!str) return undefined;
  if (SENSITIVE_PREVIEW_RE.test(String(label || "")) || /^\d{17}[\dXx]$/.test(str)) {
    if (str.length >= 10) return `${str.slice(0, 4)}****${str.slice(-4)}`;
    return "****";
  }
  return str.length > 48 ? `${str.slice(0, 48)}…` : str;
}

function summarizeValidationIssues(rawItems = [], checkedAt = Date.now()) {
  const byId = new Map();
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    if (!raw || !raw.id) continue;
    const kind =
      raw.kind === "agreement"
        ? "agreement"
        : raw.kind === "empty_required"
          ? "empty_required"
          : "validation_error";
    // HARD SAFETY INVARIANT: legal/privacy agreements are NEVER auto-repairable.
    const repairable = kind === "agreement" ? false : !!raw.repairable;
    const normalized = {
      id: String(raw.id),
      label: String(raw.label || "字段").trim().slice(0, 80) || "字段",
      message: String(raw.message || (kind === "agreement" ? "需本人亲自勾选确认" : kind === "empty_required" ? "必填项尚未填写" : "内容未通过校验"))
        .trim()
        .slice(0, 160),
      kind,
      repairable,
      ...(repairable && raw.repairReason ? { repairReason: String(raw.repairReason).slice(0, 40) } : {}),
      ...(repairable && raw.suggestedValue ? { suggestedValue: sanitizePreviewValue(raw.label, raw.suggestedValue) } : {}),
      repairSource: repairable ? (raw.repairSource === "profile_rule" ? "profile_rule" : "format_rule") : "manual",
      ...(typeof raw.frameIndex === "number" ? { frameIndex: raw.frameIndex } : {}),
    };
    const existing = byId.get(normalized.id);
    if (!existing) {
      byId.set(normalized.id, normalized);
      continue;
    }
    // Prefer agreement > validation_error > empty_required; keep repairable info if same kind.
    if (normalized.kind === "agreement" || (existing.kind === "empty_required" && normalized.kind === "validation_error")) {
      byId.set(normalized.id, normalized);
    } else if (existing.kind === normalized.kind && !existing.repairable && normalized.repairable) {
      byId.set(normalized.id, normalized);
    }
  }

  const items = [...byId.values()].sort((a, b) => {
    const ka = ISSUE_KIND_ORDER[a.kind] ?? 9;
    const kb = ISSUE_KIND_ORDER[b.kind] ?? 9;
    if (ka !== kb) return ka - kb;
    if (a.repairable !== b.repairable) return a.repairable ? -1 : 1;
    return 0;
  });

  let validationErrorCount = 0;
  let emptyRequiredCount = 0;
  let uncheckedAgreementCount = 0;
  let repairableCount = 0;
  for (const item of items) {
    if (item.kind === "validation_error") validationErrorCount++;
    else if (item.kind === "empty_required") emptyRequiredCount++;
    else if (item.kind === "agreement") uncheckedAgreementCount++;
    if (item.repairable && item.kind !== "agreement") repairableCount++;
  }

  return {
    total: items.length,
    validationErrorCount,
    emptyRequiredCount,
    uncheckedAgreementCount,
    repairableCount,
    manualCount: items.length - repairableCount,
    items,
    checkedAt,
  };
}

function formatValidationSummary(report, fieldStats) {
  const valErrs = Math.max(report?.validationErrorCount || 0, fieldStats?.validationErrors || 0);
  const emptyReq = Math.max(report?.emptyRequiredCount || 0, fieldStats?.emptyRequired || 0);
  const agreements = Math.max(report?.uncheckedAgreementCount || 0, fieldStats?.uncheckedAgreements || 0);
  const total = Math.max(report?.total || 0, valErrs + emptyReq + agreements);
  if (total <= 0) return "";
  const repairable = report?.repairableCount || 0;
  const manual = report ? report.manualCount : total;
  const breakdown = [];
  if (repairable > 0) breakdown.push(`可自动修复 ${repairable} 项`);
  if (manual > 0) breakdown.push(`需人工处理 ${manual} 项`);
  const detailParts = [];
  if (valErrs > 0) detailParts.push(`${valErrs} 项校验报错`);
  if (emptyReq > 0) detailParts.push(`${emptyReq} 项必填漏填`);
  if (agreements > 0) detailParts.push(`${agreements} 项协议需勾选`);
  if (breakdown.length) {
    return `发现 ${total} 项校验问题（${breakdown.join("、")}）`;
  }
  return `发现 ${detailParts.join("、")}`;
}

function toHalfWidthAscii(str) {
  return String(str || "")
    .replace(/[\uFF01-\uFF5E]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .replace(/\u3000/g, " ")
    .replace(/。/g, ".");
}

/**
 * Deterministic, zero-guessing format normalizer that complements autofill-core's
 * suggestValidationRepair (postcode, email whitespace/fullwidth, ID casing/spacing,
 * fullwidth phone digits, spaced dates). Only normalizes EXISTING non-empty values.
 */
function suggestSupplementaryFormatRepair(field, currentValue, issueMessage = "") {
  if (!field || field.agreement || field.readonlyPicker || field.type === "file" || field.type === "password") {
    return null;
  }
  const value = String(currentValue || "").trim();
  if (!value) return null;
  const haystack = `${field.label || ""} ${field.name || ""} ${field.placeholder || ""} ${issueMessage || ""}`;
  if (FORBIDDEN_REPAIR_RE.test(haystack)) return null;

  const half = toHalfWidthAscii(value).trim();

  // 1. Postcode / 邮编: strip spaces/hyphens to 6 digits
  if (/邮编|邮政编码|postal|zip/i.test(haystack)) {
    const digits = half.replace(/\D/g, "");
    if (/^\d{6}$/.test(digits) && digits !== value) {
      return { value: digits, reason: "邮编格式" };
    }
  }

  // 2. Email: strip whitespace & normalize fullwidth @ / .
  if (/邮箱|电子邮件|email|e-mail/i.test(haystack) || field.type === "email") {
    const cleaned = half.replace(/\s+/g, "");
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleaned) && cleaned !== value) {
      return { value: cleaned, reason: "邮箱格式" };
    }
  }

  // 3. ID card formatting cleanup ONLY on an existing 18-char ID (never fabricated)
  if (/身份证|证件号|id.?card|id.?num/i.test(haystack)) {
    const cleaned = half.replace(/[\s-]+/g, "").toUpperCase();
    if (/^\d{17}[\dX]$/.test(cleaned) && cleaned !== value) {
      return { value: cleaned, reason: "证件号格式" };
    }
  }

  // 4. Fullwidth/spaced mobile phone normalization
  if (/手机|电话|联系方式|mobile|phone|tel/i.test(haystack)) {
    let digits = half.replace(/\D/g, "");
    if (/^86(\d{11})$/.test(digits)) digits = digits.slice(2);
    if (/^1\d{10}$/.test(digits) && digits !== value) {
      return { value: digits, reason: "手机号格式" };
    }
  }

  // 5. Spaced date cleanup (e.g. "2026 - 06 - 01" or "2026年 6月")
  const spacedDate = /^(\d{4})\s*[-/.年]\s*(\d{1,2})(?:\s*[-/.月]\s*(\d{1,2}))?\s*日?$/.exec(half);
  if (spacedDate && !(field.tag === "input" && (field.type === "date" || field.type === "month"))) {
    const y = spacedDate[1];
    const mo = spacedDate[2].padStart(2, "0");
    const da = spacedDate[3] ? spacedDate[3].padStart(2, "0") : null;
    const hint = `${issueMessage || ""} ${field.placeholder || ""}`;
    let formatted = `${y}-${mo}${da ? `-${da}` : ""}`;
    if (/yyyy\s*\/\s*mm\s*\/\s*dd/i.test(hint)) formatted = `${y}/${mo}/${da || "01"}`;
    else if (/yyyy\s*\/\s*mm(?![/\w])/i.test(hint)) formatted = `${y}/${mo}`;
    else if (/yyyy\s*\.\s*mm\s*\.\s*dd/i.test(hint)) formatted = `${y}.${mo}.${da || "01"}`;
    else if (/yyyy\s*\.\s*mm(?![.\w])/i.test(hint)) formatted = `${y}.${mo}`;
    else if (/\byyyymmdd\b/i.test(hint)) formatted = `${y}${mo}${da || "01"}`;
    else if (/\byyyymm\b/i.test(hint)) formatted = `${y}${mo}`;
    else if (/yyyy\s*-\s*mm\s*-\s*dd/i.test(hint)) formatted = `${y}-${mo}-${da || "01"}`;
    else if (/yyyy\s*-\s*mm(?![-\w])/i.test(hint)) formatted = `${y}-${mo}`;
    if (formatted !== value) return { value: formatted, reason: "日期格式" };
  }

  return null;
}

/**
 * Classifies validation issues & missing required fields into safe auto-repairable
 * items vs manual-only items. Enforces strict guardrails:
 * - Agreements are NEVER auto-checked.
 * - CAPTCHA / OTP / password / third-party / readonly pickers are NEVER auto-repaired.
 * - Empty required fields are ONLY repairable when unambiguously backed by user profile.
 */
function planValidationRepairs({
  fields = [],
  rawIssues = [],
  profile = null,
  suggestValidationRepair = null,
  isNeverGuessField = null,
  isThirdPartyField = null,
  matchBasicField = null,
  matchFieldOption = null,
  checkedAt = Date.now(),
} = {}) {
  const fieldById = new Map();
  for (const f of Array.isArray(fields) ? fields : []) {
    if (f && f.id) fieldById.set(f.id, f);
  }

  const labelFor = (field, fallbackId) => {
    if (!field) return fallbackId || "字段";
    const base = String(field.label || field.placeholder || field.name || fallbackId || "字段")
      .replace(/^[*＊\s]+|[*＊:：\s]+$/g, "")
      .trim();
    return field.section ? `${field.section} · ${base}` : base || "字段";
  };

  const isForbiddenField = (field) => {
    if (!field) return true;
    if (field.agreement || field.readonlyPicker || field.type === "file" || field.type === "password") return true;
    const text = `${field.label || ""} ${field.name || ""} ${field.placeholder || ""}`;
    if (FORBIDDEN_REPAIR_RE.test(text)) return true;
    if (typeof isThirdPartyField === "function" && isThirdPartyField(field)) return true;
    return false;
  };

  const safeProfileRepairForEmpty = (field, issueMessage) => {
    if (!profile || !field || isForbiddenField(field)) return null;
    if (typeof isNeverGuessField === "function" && isNeverGuessField(field)) return null;
    if (field.tag === "textarea" || field.tag === "richtext") return null;
    if (OPEN_ENDED_RE.test(`${field.label || ""} ${field.placeholder || ""}`)) return null;
    if (typeof matchBasicField !== "function") return null;

    let candidate = null;
    try {
      candidate = matchBasicField(field, profile);
    } catch {
      candidate = null;
    }
    if (!candidate || typeof candidate !== "string" || !candidate.trim()) return null;
    let value = candidate.trim();

    if (Array.isArray(field.options) && field.options.length > 0 && typeof matchFieldOption === "function") {
      const matched = matchFieldOption(field, value);
      if (!matched) return null;
      value = String(matched).trim();
    }

    if (typeof suggestValidationRepair === "function") {
      const adapted = suggestValidationRepair(field, { id: field.id, value, source: "profile" }, issueMessage || "");
      if (adapted && adapted.value) value = String(adapted.value).trim();
    }
    if (!value) return null;
    return { value, reason: "资料补填", source: "profile_rule" };
  };

  const evaluateIssue = (field, issueMessage, kind, frameIndex) => {
    const id = field?.id || "";
    const label = labelFor(field, id);
    if (!field || field.agreement || kind === "agreement") {
      return {
        issue: {
          id,
          label,
          message: issueMessage || "隐私/承诺协议需本人亲自勾选确认",
          kind: "agreement",
          repairable: false,
          repairSource: "manual",
          frameIndex,
        },
        pair: null,
      };
    }

    const currentVal = String(field.currentValue ?? field.value ?? "").trim();

    // 1. Existing value failed format/length validation: try deterministic format repair first.
    if (currentVal && !isForbiddenField(field)) {
      const pair = {
        id: field.id,
        value: currentVal,
        source: field.filledSource || "page",
      };
      let fix = null;
      if (typeof suggestValidationRepair === "function") {
        try {
          fix = suggestValidationRepair(field, pair, issueMessage || "");
        } catch {
          fix = null;
        }
      }
      if (!fix) {
        fix = suggestSupplementaryFormatRepair(field, currentVal, issueMessage || "");
      }
      if (!fix && Array.isArray(field.options) && field.options.length > 0 && typeof matchFieldOption === "function") {
        const matched = matchFieldOption(field, currentVal);
        if (matched && String(matched).trim() !== currentVal) {
          fix = { value: String(matched).trim(), reason: "选项匹配" };
        }
      }
      if (fix && fix.value && String(fix.value).trim() !== currentVal) {
        const nextVal = String(fix.value).trim();
        return {
          issue: {
            id: field.id,
            label,
            message: issueMessage || "内容未通过校验",
            kind,
            repairable: true,
            repairReason: fix.reason || "格式修正",
            suggestedValue: nextVal,
            repairSource: "format_rule",
            frameIndex,
          },
          pair: {
            id: field.id,
            label,
            tag: field.tag,
            value: nextVal,
            source: "profile",
            reason: fix.reason || "格式修正",
            frameIndex,
          },
        };
      }

      // If format cleanup couldn't fix it, check if profile has a different deterministic value (non-sensitive only).
      const profFix = safeProfileRepairForEmpty(field, issueMessage);
      if (profFix && profFix.value !== currentVal && !sameValueIgnoringSuffix(profFix.value, currentVal)) {
        return {
          issue: {
            id: field.id,
            label,
            message: issueMessage || "内容未通过校验",
            kind,
            repairable: true,
            repairReason: "资料格式修正",
            suggestedValue: profFix.value,
            repairSource: "profile_rule",
            frameIndex,
          },
          pair: {
            id: field.id,
            label,
            tag: field.tag,
            value: profFix.value,
            source: "profile",
            reason: "资料格式修正",
            frameIndex,
          },
        };
      }
    }

    // 2. Empty required / valueMissing field: ONLY repair if backed by unambiguous user profile data.
    if (!currentVal) {
      const profFix = safeProfileRepairForEmpty(field, issueMessage);
      if (profFix && profFix.value) {
        return {
          issue: {
            id: field.id,
            label,
            message: issueMessage || "必填项尚未填写",
            kind,
            repairable: true,
            repairReason: profFix.reason,
            suggestedValue: profFix.value,
            repairSource: "profile_rule",
            frameIndex,
          },
          pair: {
            id: field.id,
            label,
            tag: field.tag,
            value: profFix.value,
            source: "profile",
            reason: profFix.reason,
            frameIndex,
          },
        };
      }
    }

    // 3. Otherwise: strictly manual — never guess!
    return {
      issue: {
        id: field.id,
        label,
        message: issueMessage || (kind === "empty_required" ? "必填项尚未填写，需人工补全" : "校验未通过，需人工核对"),
        kind,
        repairable: false,
        repairSource: "manual",
        frameIndex,
      },
      pair: null,
    };
  };

  const collectedIssues = [];
  const repairPairById = new Map();
  const seenIds = new Set();

  // Pass 1: Explicit validation errors reported by validatePageFields()
  for (const raw of Array.isArray(rawIssues) ? rawIssues : []) {
    if (!raw || !raw.id) continue;
    const field = fieldById.get(raw.id) || null;
    const msg = String(raw.message || "内容未通过校验").trim();
    const kind = field?.agreement ? "agreement" : /必填项尚未填写/.test(msg) && !field?.hasValue ? "empty_required" : "validation_error";
    seenIds.add(raw.id);
    // 页面上这一栏明明已经有值，网页却还留着一句空洞的「必填」：是页面没刷新的旧提示。再写一遍同样的值
    // 页面不会变，反而让「连续相同操作」把整个领航暂停，所以不当作要修的问题。
    if (field && field.hasValue && !field.agreement && isStaleRequiredHint(msg)) continue;
    if (!field) {
      collectedIssues.push({
        id: String(raw.id),
        label: String(raw.label || "表单字段"),
        message: msg,
        kind,
        repairable: false,
        repairSource: "manual",
        ...(typeof raw.frameIndex === "number" ? { frameIndex: raw.frameIndex } : {}),
      });
      continue;
    }
    const { issue, pair } = evaluateIssue(field, msg, kind, raw.frameIndex ?? field.frameIndex);
    collectedIssues.push(issue);
    if (pair) repairPairById.set(field.id, pair);
  }

  // Pass 2: Remaining required empty fields & unchecked agreements discovered by scanPageFields()
  for (const field of Array.isArray(fields) ? fields : []) {
    if (!field || !field.id || seenIds.has(field.id)) continue;
    if (field.type === "password" || field.type === "file") continue;
    if (field.agreement && !field.hasValue) {
      seenIds.add(field.id);
      const { issue } = evaluateIssue(field, "隐私/承诺协议需本人亲自勾选确认", "agreement", field.frameIndex);
      collectedIssues.push(issue);
      continue;
    }
    if (field.required && !field.hasValue) {
      seenIds.add(field.id);
      const { issue, pair } = evaluateIssue(field, "必填项尚未填写", "empty_required", field.frameIndex);
      collectedIssues.push(issue);
      if (pair) repairPairById.set(field.id, pair);
    }
  }

  const report = summarizeValidationIssues(collectedIssues, checkedAt);
  const repairPairs = report.items
    .filter((item) => item.repairable && item.kind !== "agreement" && repairPairById.has(item.id))
    .map((item) => repairPairById.get(item.id));

  return { report, repairPairs };
}

/**
 * 「哪个页面的第几步」：从页面指纹里去掉会被填表本身改变的部分（页面状态、控件数量、字段名）。
 * 指纹格式见 autofill-core.js inspectPageState；多个 frame 用 "||" 相连，取第一个。
 */
function formStepKey(fingerprint) {
  const [page, , step] = String(fingerprint || "").split("||")[0].split("|");
  return page && step !== undefined ? `${page}|${step}` : "";
}

/** 网页只说一句「必填 / 请选择 / 不能为空」，没有格式、长度等具体要求。 */
function isStaleRequiredHint(message) {
  const text = String(message || "").replace(/[\s*＊:：。！!.]/g, "");
  return /^(?:此项|该项|本项)?(?:必填(?:项)?|必选|不能为空|不可为空|不得为空|请(?:输入|选择|填写|选)[^，,;；]{0,14}|required)$/i.test(text);
}

/** 「天津」与「天津市」、「云南」与「云南省」只差行政区后缀，是同一个值。 */
function sameValueIgnoringSuffix(a, b) {
  const norm = (v) => String(v || "").replace(/\s+/g, "").replace(/(?:壮族自治区|回族自治区|维吾尔自治区|自治区|特别行政区|省|市|族)$/, "");
  const x = norm(a);
  const y = norm(b);
  return !!x && !!y && x === y;
}

/**
 * Merges inspectPageState() outputs collected across main + child frames.
 * Tracks `frameIndex` on each CTA so clicks run in the exact frame that owns it.
 */
function mergeFrameSnapshots(frameSnapshots = []) {
  const valid = frameSnapshots.filter((item) => item && item.snapshot);
  if (!valid.length) {
    return {
      state: "UNKNOWN",
      otpKind: null,
      captchaReason: null,
      stepInfo: null,
      ctas: {},
      fieldStats: { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 },
      pageFingerprint: "empty",
      validationReport: null,
    };
  }
  let bestState = "UNKNOWN";
  let otpKind = null;
  let captchaReason = null;
  let stepInfo = null;
  let url = "";
  const ctas = {};
  const fieldStats = { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 };
  const fpParts = [];
  const mergedIssues = [];
  let hasValidationReport = false;
  let alreadyApplied = false;
  let applyCount = 0;
  let ats = null;
  let directSendSite = false;

  for (const { frameIndex, snapshot } of valid) {
    if (!url && snapshot.url) url = snapshot.url;
    if ((STATE_PRIORITY[snapshot.state] || 0) > (STATE_PRIORITY[bestState] || 0)) {
      bestState = snapshot.state;
      alreadyApplied = !!snapshot.alreadyApplied;
    }
    applyCount += snapshot.applyCount || 0;
    if (!ats && snapshot.ats) ats = snapshot.ats;
    if (snapshot.directSendSite) directSendSite = true;
    if (snapshot.captchaReason && !captchaReason) captchaReason = snapshot.captchaReason;
    if (snapshot.otpKind && (!otpKind || (otpKind !== "email" && snapshot.otpKind === "email"))) {
      otpKind = snapshot.otpKind;
    }
    if (snapshot.stepInfo && !stepInfo) stepInfo = snapshot.stepInfo;
    if (snapshot.fieldStats) {
      fieldStats.total += snapshot.fieldStats.total || 0;
      fieldStats.emptyRequired += snapshot.fieldStats.emptyRequired || 0;
      fieldStats.validationErrors += snapshot.fieldStats.validationErrors || 0;
      fieldStats.uncheckedAgreements += snapshot.fieldStats.uncheckedAgreements || 0;
      fieldStats.uploadMissing += snapshot.fieldStats.uploadMissing || 0;
    }
    if (snapshot.validationReport && Array.isArray(snapshot.validationReport.items)) {
      hasValidationReport = true;
      for (const item of snapshot.validationReport.items) {
        mergedIssues.push({ ...item, frameIndex: item.frameIndex ?? frameIndex });
      }
    }
    for (const key of ["apply", "next", "submit", "quickApply", "resumeUpload"]) {
      const ref = snapshot.ctas?.[key];
      if (ref && (!ctas[key] || (ctas[key].disabled && !ref.disabled))) {
        ctas[key] = { ...ref, frameIndex };
      }
    }
    if (snapshot.pageFingerprint) fpParts.push(snapshot.pageFingerprint);
  }

  // Upgrade FORM_STEP → REVIEW_AND_SUBMIT if any frame has submit CTA without a next CTA
  if (bestState === "FORM_STEP" && ctas.submit && !ctas.next) {
    bestState = "REVIEW_AND_SUBMIT";
  }

  return {
    state: bestState,
    url,
    otpKind,
    captchaReason,
    stepInfo,
    ctas,
    fieldStats,
    pageFingerprint: fpParts.join("||") || "empty",
    validationReport: hasValidationReport ? summarizeValidationIssues(mergedIssues) : null,
    ...(alreadyApplied ? { alreadyApplied: true } : {}),
    applyCount,
    ats,
    ...(directSendSite ? { directSendSite: true } : {}),
  };
}

function effectiveValidationCounts(snapshot) {
  const report = snapshot?.validationReport || null;
  const fs = snapshot?.fieldStats || {};
  const validationErrors = Math.max(fs.validationErrors || 0, report?.validationErrorCount || 0);
  const emptyRequired = Math.max(fs.emptyRequired || 0, report?.emptyRequiredCount || 0);
  const uncheckedAgreements = Math.max(fs.uncheckedAgreements || 0, report?.uncheckedAgreementCount || 0);
  const total = Math.max(report?.total || 0, validationErrors + emptyRequired + uncheckedAgreements);
  const repairable = report?.repairableCount || 0;
  const manual = report ? Math.max(report.manualCount || 0, total - repairable) : total;
  return { report, validationErrors, emptyRequired, uncheckedAgreements, total, repairable, manual };
}

function decideNextAutopilotAction(snapshot, tabState) {
  const maxSteps = tabState.maxSteps || MAX_AUTOPILOT_STEPS;
  const fp = snapshot.pageFingerprint || "";
  const alreadyFilledHere = !!fp && (tabState.filledFingerprints || []).includes(fp);
  const alreadyUploadedHere = !!fp && (tabState.uploadedFingerprints || []).includes(fp);
  const alreadyHealedHere = !!fp && (tabState.healedFingerprints || []).includes(fp);
  const isAutorun = tabState.mode === "autorun";
  const confirmed = !!tabState.confirmedStep;
  const repairRequested = !!tabState.repairRequested;
  const v = effectiveValidationCounts(snapshot);

  // 1. Hard ethical & safety stops — ALWAYS evaluated first.
  if (snapshot.state === "CAPTCHA_GATE" || snapshot.captchaReason) {
    const reason = snapshot.captchaReason || "检测到人机验证 / 图形滑块，请亲自完成验证";
    return {
      type: "PAUSE",
      phase: "paused_captcha",
      reason,
      message: `${reason}（完成后可自动继续）`,
    };
  }

  // A 验证码 box inside a real form (Moka asks for one next to 手机号): fill the form first, once;
  // the code itself is the applicant's. A page that is only a code prompt still pauses right away.
  if ((snapshot.state === "OTP_GATE" || snapshot.otpKind) && !alreadyFilledHere && (snapshot.fieldStats?.total || 0) >= 8) {
    return {
      type: "FILL_FORM",
      phase: "filling",
      message: "先把表单填好，验证码留给你输入…",
    };
  }

  if (snapshot.state === "OTP_GATE" || snapshot.otpKind) {
    if (snapshot.otpKind === "email") {
      return {
        type: "FETCH_EMAIL_OTP",
        phase: "paused_otp_email",
        message: "检测到邮箱验证码，正在尝试从已绑定的邮箱读取验证码…",
      };
    }
    const reason =
      snapshot.otpKind === "sms"
        ? "检测到手机短信验证码，请亲自输入短信验证码后继续"
        : "检测到动态验证码，请亲自输入验证码后继续";
    return {
      type: "PAUSE",
      phase: "paused_otp_sms",
      reason,
      message: reason,
    };
  }

  if (snapshot.state === "LOGIN_WALL") {
    const reason = "当前页面需要先登录招聘账号，登录完成后将自动续跑";
    return {
      type: "PAUSE",
      phase: "paused_login",
      reason,
      message: reason,
    };
  }

  if (snapshot.state === "SUBMITTED_SUCCESS") {
    return {
      type: "COMPLETE",
      phase: "submitted",
      message: snapshot.alreadyApplied ? "这个岗位已经投过了（页面显示「已投递」），领航已结束" : "检测到投递成功页面，领航已自动结束",
    };
  }

  // 2. Step limit and infinite-loop protection.
  if (tabState.stepCount >= maxSteps) {
    const reason = `已达到单次领航最大步数上限（${maxSteps} 步），已暂停以防循环`;
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  if ((tabState.sameActionCount || 0) >= 3) {
    const reason = "连续多次执行相同操作但页面没有进展，已自动暂停以防反复循环，请检查当前页面后再决定是否继续";
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  if (tabState.sameFingerprintCount >= 2 && alreadyFilledHere) {
    const summary = formatValidationSummary(v.report, snapshot.fieldStats);
    const reason = summary
      ? `页面未前进到下一步：${summary}，请修复或定位处理后再继续`
      : "连续操作后页面未前进到下一步，请检查是否有遗漏必填项或网页校验拦截";
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  if ((tabState.sameFingerprintCount || 0) >= 3) {
    const summary = formatValidationSummary(v.report, snapshot.fieldStats);
    const reason = summary
      ? `页面多次未变化：${summary}，已暂停以防反复执行`
      : "页面连续多次没有变化，已自动暂停以防反复执行，请检查页面后手动操作或点「继续」";
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  // 3. Pages that are not a form yet.
  if (snapshot.state === "JOB_CLOSED") {
    const reason = "这个岗位在网站上已经关闭或下线了，不用再投，去看下一家吧";
    return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
  }

  if (snapshot.state === "JOB_LIST") {
    const reason = "这是岗位列表页：先点进你要投的那个岗位，再点「继续」，领航会接着点投递、填表";
    return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
  }

  // Job page → click its 投递 / 申请 entry (never submit).
  if (snapshot.state === "JOB_LISTING") {
    const applyCta = snapshot.ctas?.apply;
    if (!applyCta && snapshot.ctas?.quickApply) {
      const reason = `这个网站的「${snapshot.ctas.quickApply.text}」会直接用网站上存的简历投出去，要不要投请你自己点`;
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
    }
    if (applyCta && !applyCta.disabled && tabState.requireKnownSite && !snapshot.ats) {
      const reason = `没见过这个网站，点「${applyCta.text}」可能会直接投出去：要投就你自己点，表单出来后领航接着填；也可以点「继续」让领航来点`;
      // gate: the applicant's own 投递 click is awaited, and 领航 goes on once its form shows.
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason, gate: "unknown_site" };
    }
    if (applyCta && !applyCta.disabled && (snapshot.fieldStats?.uncheckedAgreements || 0) > 0) {
      const reason = `点「${applyCta.text}」之前要先勾选页面上的同意协议 / 隐私政策，这一步得你自己勾，勾好后点「继续」`;
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
    }
    if (applyCta && !applyCta.disabled && !!fp && (tabState.applyClickedFingerprints || []).includes(fp)) {
      const reason = `点了「${applyCta.text}」页面没有变化：可能要先登录、关掉弹窗或勾选协议，处理好后点「继续」`;
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
    }
    if (applyCta && !applyCta.disabled) {
      if (isAutorun || confirmed) {
        return {
          type: "CLICK_APPLY",
          phase: "navigating",
          cta: applyCta,
          message: `识别到岗位详情页，正在点击「${applyCta.text}」进入网申表单…`,
        };
      }
      return {
        type: "AWAIT_CONFIRM",
        phase: "awaiting_confirm",
        actionKind: "apply",
        cta: applyCta,
        message: `识别到岗位详情页，是否点击「${applyCta.text}」进入填写？`,
      };
    }
    const reason = "当前在岗位详情页，未找到可点击的申请入口按钮，请手动点击投递";
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  // 4. Dedicated resume import step.
  if (snapshot.state === "RESUME_IMPORT_STEP") {
    if (!alreadyUploadedHere) {
      return {
        type: "UPLOAD_RESUME",
        phase: "filling",
        cta: snapshot.ctas?.resumeUpload,
        message: "识别到简历导入步骤，正在自动上传所选简历…",
      };
    }
    if (snapshot.ctas?.next && !snapshot.ctas.next.disabled) {
      if (isAutorun || confirmed) {
        return {
          type: "CLICK_NEXT",
          phase: "advancing",
          cta: snapshot.ctas.next,
          message: `简历已导入，正在点击「${snapshot.ctas.next.text}」进入下一步…`,
        };
      }
      return {
        type: "AWAIT_CONFIRM",
        phase: "awaiting_confirm",
        actionKind: "next",
        cta: snapshot.ctas.next,
        message: `简历已上传，确认点击「${snapshot.ctas.next.text}」进入下一步？`,
      };
    }
    const reason = "简历已上传，请确认简历解析结果后手动继续";
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  // 5. Final review & submit step: fill once → optionally heal repairable format issues → HARD-STOP (NEVER submit!).
  if (snapshot.state === "REVIEW_AND_SUBMIT") {
    if (!alreadyFilledHere && (snapshot.fieldStats?.total || 0) > 0) {
      return {
        type: "FILL_FORM",
        phase: "filling",
        message: "正在填充当前核对页中的表单字段…",
      };
    }
    if (v.repairable > 0 && !alreadyHealedHere && (isAutorun || repairRequested)) {
      return {
        type: "REPAIR_VALIDATION",
        phase: "healing",
        repairableCount: v.repairable,
        manualCount: v.manual,
        message: `最终核对页检测到 ${v.repairable} 项可自动修复的校验报错，正在安全自愈并复检…`,
      };
    }
    const blockers = [];
    if (v.repairable > 0) blockers.push(`可自动修复 ${v.repairable} 项`);
    if (v.manual > 0 && v.report) {
      blockers.push(`需人工处理 ${v.manual} 项`);
    } else {
      if (v.validationErrors > 0) blockers.push(`${v.validationErrors} 项校验报错`);
      if (v.emptyRequired > 0) blockers.push(`${v.emptyRequired} 个必填项待补全`);
      if (v.uncheckedAgreements > 0) blockers.push(`${v.uncheckedAgreements} 项协议需亲自勾选`);
    }
    const submitText = snapshot.ctas?.submit?.text || "提交";
    const reason = blockers.length
      ? `已到达最终提交页（${blockers.join("、")}），请先处理核对后再亲自点「${submitText}」`
      : `表单已填好，停在提交前：出于安全不会替你点最终提交，请核对后亲自点「${submitText}」`;
    return {
      type: "PAUSE",
      phase: "ready_to_submit",
      reason,
      message: reason,
    };
  }

  // 6. Standard form step: fill first → validate & self-heal → check blockers → advance to Next (never Submit).
  if (snapshot.state === "FORM_STEP") {
    if (!alreadyFilledHere) {
      return {
        type: "FILL_FORM",
        phase: "filling",
        message: snapshot.stepInfo
          ? `正在智能填写第 ${snapshot.stepInfo.current}/${snapshot.stepInfo.total} 步表单…`
          : "正在智能填写当前表单步骤…",
      };
    }

    // HARD GATE: never blindly click Next while validation errors, missing required fields, or unchecked agreements remain.
    if (v.total > 0) {
      if (v.repairable > 0 && !alreadyHealedHere && (isAutorun || repairRequested)) {
        return {
          type: "REPAIR_VALIDATION",
          phase: "healing",
          repairableCount: v.repairable,
          manualCount: v.manual,
          message: `检测到 ${v.repairable} 项可自动修复的校验问题${v.manual > 0 ? `（另有 ${v.manual} 项需人工处理）` : ""}，正在执行安全自愈并复检…`,
        };
      }
      if (v.repairable > 0) {
        const summary = formatValidationSummary(v.report, snapshot.fieldStats);
        const reason = `${summary}，可点「一键自愈修复」或定位修正后再继续`;
        return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
      }
      if (v.validationErrors > 0) {
        const extra = [];
        if (v.emptyRequired > 0) extra.push(`${v.emptyRequired} 个必填项未填`);
        if (v.uncheckedAgreements > 0) extra.push(`${v.uncheckedAgreements} 项协议需勾选`);
        const reason = `网页仍有 ${v.validationErrors} 项校验报错需人工处理${extra.length ? `（另有 ${extra.join("、")}）` : ""}，请定位修正后再继续`;
        return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
      }
      if (v.emptyRequired > 0) {
        const reason = `当前步骤还有 ${v.emptyRequired} 个必填项未填需人工补全${v.uncheckedAgreements > 0 ? `（另有 ${v.uncheckedAgreements} 项协议需勾选）` : ""}，请定位补全后再继续`;
        return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
      }
      if (v.uncheckedAgreements > 0) {
        const reason = `有 ${v.uncheckedAgreements} 项隐私/承诺协议，需本人亲自勾选确认`;
        return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
      }
    }

    const nextCta = snapshot.ctas?.next;
    if (nextCta && !nextCta.disabled) {
      if (isAutorun || confirmed) {
        return {
          type: "CLICK_NEXT",
          phase: "advancing",
          cta: nextCta,
          message: `本步已填写并通过校验体检，正在点击「${nextCta.text}」前进…`,
        };
      }
      return {
        type: "AWAIT_CONFIRM",
        phase: "awaiting_confirm",
        actionKind: "next",
        cta: nextCta,
        message: `本步已填写并通过校验，确认点击「${nextCta.text}」进入下一步？`,
      };
    }
    if (snapshot.ctas?.submit) {
      const reason = `表单已全部填写完成，请核对页面内容后亲自点「${snapshot.ctas.submit.text || "提交"}」`;
      return { type: "PAUSE", phase: "ready_to_submit", reason, message: reason };
    }
    const reason = "本页已填完，未检测到下一步按钮，请核对网页内容并操作";
    return { type: "PAUSE", phase: "ready_to_submit", reason, message: reason };
  }

  // 7. Unknown page.
  const reason = "没在这一页找到投递入口或网申表单：先打开具体的岗位页（或网申表单），再点「开始」";
  return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
}

module.exports = {
  MAX_AUTOPILOT_STEPS,
  createInitialAutopilotTabState,
  summarizeValidationIssues,
  formatValidationSummary,
  suggestSupplementaryFormatRepair,
  planValidationRepairs,
  formStepKey,
  mergeFrameSnapshots,
  decideNextAutopilotAction,
};
