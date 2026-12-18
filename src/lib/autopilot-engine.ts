/**
 * Pure TypeScript Auto-Apply Copilot state machine (自动网申领航状态机).
 *
 * Hard safety invariants enforced here (and doubly enforced in page-injected
 * clickAutopilotAction):
 * 1. NEVER emit a decision to click final submit buttons (提交申请 / 确认投递 / Submit).
 * 2. NEVER emit a decision to bypass or solve CAPTCHAs / anti-bot challenges.
 * 3. NEVER auto-check legal/privacy agreements.
 * 4. NEVER guess unbacked required answers during validation self-healing.
 * 5. Always enforce max-step cap and page-fingerprint loop protection.
 *
 * Zero Electron / Next.js / DB imports so UI components, Electron orchestration,
 * and unit tests share one deterministic source of truth.
 */

export type AutopilotMode = "copilot" | "autorun";

export type AutopilotPageState =
  | "JOB_LISTING"
  | "JOB_LIST"
  | "JOB_CLOSED"
  | "LOGIN_WALL"
  | "OTP_GATE"
  | "CAPTCHA_GATE"
  | "RESUME_IMPORT_STEP"
  | "FORM_STEP"
  | "REVIEW_AND_SUBMIT"
  | "SUBMITTED_SUCCESS"
  | "UNKNOWN";

export type AutopilotOtpKind = "email" | "sms" | "unknown" | null;

export type AutopilotCtaKind = "apply" | "next" | "submit" | "open_upload" | "quick_apply";

export type AutopilotCtaRef = {
  selectorHint: string;
  text: string;
  disabled: boolean;
  kind: AutopilotCtaKind;
  frameIndex?: number;
};

export type AutopilotStepInfo = {
  current: number;
  total: number;
  labels: string[];
};

export type AutopilotFieldStats = {
  total: number;
  emptyRequired: number;
  validationErrors: number;
  uncheckedAgreements: number;
  uploadMissing: number;
};

export type AutopilotValidationIssueKind = "validation_error" | "empty_required" | "agreement";

export type AutopilotValidationIssue = {
  id: string;
  label: string;
  message: string;
  kind: AutopilotValidationIssueKind;
  repairable: boolean;
  repairReason?: string;
  suggestedValue?: string;
  repairSource?: "format_rule" | "profile_rule" | "manual";
  frameIndex?: number;
};

export type AutopilotValidationReport = {
  total: number;
  validationErrorCount: number;
  emptyRequiredCount: number;
  uncheckedAgreementCount: number;
  repairableCount: number;
  manualCount: number;
  items: AutopilotValidationIssue[];
  checkedAt: number;
};

export type AutopilotRepairSummary = {
  attempted: number;
  repaired: number;
  remaining: number;
  at: number;
  message: string;
};

export type AutopilotRepairResult = {
  ok: boolean;
  attempted: number;
  repaired: number;
  remaining: number;
  repairedLabels: string[];
  skippedReasons: string[];
  report: AutopilotValidationReport;
  snapshot?: PageStateSnapshot | null;
  state?: AutopilotTabState | null;
  message: string;
};

export type AutopilotLocateResult = {
  highlighted: number;
  focused: boolean;
  total: number;
  index: number;
  targetId: string | null;
  targetLabel: string | null;
  targetMessage: string | null;
};

export type PageStateSnapshot = {
  state: AutopilotPageState;
  url?: string;
  otpKind: AutopilotOtpKind;
  captchaReason: string | null;
  stepInfo: AutopilotStepInfo | null;
  ctas: {
    apply?: AutopilotCtaRef;
    next?: AutopilotCtaRef;
    submit?: AutopilotCtaRef;
    /** 一键投递 / 快速投递: sends the résumé the site holds; never clicked. */
    quickApply?: AutopilotCtaRef;
    resumeUpload?: AutopilotCtaRef;
  };
  fieldStats: AutopilotFieldStats;
  pageFingerprint: string;
  validationReport?: AutopilotValidationReport | null;
  /** The page's own button says 已投递. */
  alreadyApplied?: boolean;
  applyCount?: number;
  /** The 网申 system drawing the page (feishu, moka, beisen, hotjob, workday …), when known. */
  ats?: string | null;
  /** A job board whose apply button sends the stored resume at once. */
  directSendSite?: boolean;
};

export type AutopilotPhase =
  | "idle"
  | "inspecting"
  | "navigating"
  | "filling"
  | "healing"
  | "advancing"
  | "awaiting_confirm"
  | "paused_login"
  | "paused_otp_email"
  | "paused_otp_sms"
  | "paused_captcha"
  | "paused_user_input"
  | "ready_to_submit"
  | "submitted"
  | "stopped"
  | "error";

export type AutopilotStepLog = {
  at: number;
  step: number;
  phase: AutopilotPhase;
  pageState: AutopilotPageState;
  message: string;
  detail?: string;
};

export type AutopilotTabState = {
  tabId: number;
  mode: AutopilotMode;
  phase: AutopilotPhase;
  running: boolean;
  stepCount: number;
  maxSteps: number;
  lastFingerprint: string | null;
  sameFingerprintCount: number;
  lastActionSignature?: string | null;
  sameActionCount?: number;
  totalIterations?: number;
  filledFingerprints: string[];
  uploadedFingerprints: string[];
  healedFingerprints?: string[];
  /** Pages where 投递 / 申请 was already clicked once (a second click that changes nothing pauses). */
  applyClickedFingerprints?: string[];
  /** Started without the applicant pressing 开始 here: 投递 only on known 网申 systems. */
  requireKnownSite?: boolean;
  /** An auto-started run's first look: no bar until the page turns out to be worth one. */
  quietLook?: boolean;
  /** Paused at an unknown site's 投递 (time of the pause): the applicant's own click is awaited. */
  awaitingOwnApply?: number | null;
  lastPageState: AutopilotPageState | null;
  stepInfo: AutopilotStepInfo | null;
  pendingAction: {
    kind: "apply" | "next" | "open_upload";
    text: string;
    selectorHint: string;
    frameIndex?: number;
  } | null;
  /** Set transiently when the user explicitly confirms a copilot step. */
  confirmedStep?: boolean;
  /** Set transiently when the user explicitly requests one-click self-heal repair. */
  repairRequested?: boolean;
  pauseReason: string | null;
  otpKind?: AutopilotOtpKind;
  captchaReason?: string | null;
  filledCount: number;
  aiFilledCount: number;
  healedCount: number;
  manualCount: number;
  validationReport?: AutopilotValidationReport | null;
  lastRepairSummary?: AutopilotRepairSummary | null;
  logs: AutopilotStepLog[];
  updatedAt: number;
};

export type AutopilotDecision =
  | {
      type: "CLICK_APPLY";
      phase: "navigating";
      cta: AutopilotCtaRef;
      message: string;
    }
  | {
      type: "UPLOAD_RESUME";
      phase: "filling";
      cta?: AutopilotCtaRef;
      message: string;
    }
  | {
      type: "FILL_FORM";
      phase: "filling";
      message: string;
    }
  | {
      type: "REPAIR_VALIDATION";
      phase: "healing";
      repairableCount: number;
      manualCount: number;
      message: string;
    }
  | {
      type: "CLICK_NEXT";
      phase: "advancing";
      cta: AutopilotCtaRef;
      message: string;
    }
  | {
      type: "AWAIT_CONFIRM";
      phase: "awaiting_confirm";
      actionKind: "apply" | "next" | "open_upload";
      cta: AutopilotCtaRef;
      message: string;
    }
  | {
      type: "FETCH_EMAIL_OTP";
      phase: "paused_otp_email";
      message: string;
    }
  | {
      type: "PAUSE";
      phase:
        | "paused_login"
        | "paused_otp_sms"
        | "paused_captcha"
        | "paused_user_input"
        | "ready_to_submit";
      reason: string;
      message: string;
      /** unknown_site: 投递 on a site 领航 does not know is left to the applicant. */
      gate?: "unknown_site";
    }
  | {
      type: "COMPLETE";
      phase: "submitted";
      message: string;
    };

export type AutopilotRailStageId =
  | "identify"
  | "upload_fill"
  | "ai_complete"
  | "validate_heal"
  | "multi_step"
  | "review_submit";

export type AutopilotRailStageStatus = "pending" | "active" | "done" | "paused";

export type AutopilotRailStage = {
  id: AutopilotRailStageId;
  index: number;
  label: string;
  status: AutopilotRailStageStatus;
};

export const MAX_AUTOPILOT_STEPS = 12;

export const AUTOPILOT_RAIL_STAGES: readonly { id: AutopilotRailStageId; index: number; label: string }[] = [
  { id: "identify", index: 1, label: "识别岗位" },
  { id: "upload_fill", index: 2, label: "上传与填表" },
  { id: "ai_complete", index: 3, label: "AI 补全" },
  { id: "validate_heal", index: 4, label: "校验自愈" },
  { id: "multi_step", index: 5, label: "多步前进" },
  { id: "review_submit", index: 6, label: "提交前核对" },
];

const SENSITIVE_PREVIEW_RE = /身份证|证件号|护照|银行卡|id.?card|id.?number|passport/i;

const ISSUE_KIND_ORDER: Record<AutopilotValidationIssueKind, number> = {
  validation_error: 0,
  empty_required: 1,
  agreement: 2,
};

function sanitizePreviewValue(label: string | undefined, value: string | undefined): string | undefined {
  const str = String(value || "").trim();
  if (!str) return undefined;
  if (SENSITIVE_PREVIEW_RE.test(String(label || "")) || /^\d{17}[\dXx]$/.test(str)) {
    if (str.length >= 10) return `${str.slice(0, 4)}****${str.slice(-4)}`;
    return "****";
  }
  return str.length > 48 ? `${str.slice(0, 48)}…` : str;
}

export function summarizeValidationIssues(
  rawItems: Partial<AutopilotValidationIssue>[] = [],
  checkedAt = Date.now()
): AutopilotValidationReport {
  const byId = new Map<string, AutopilotValidationIssue>();
  for (const raw of Array.isArray(rawItems) ? rawItems : []) {
    if (!raw || !raw.id) continue;
    const kind: AutopilotValidationIssueKind =
      raw.kind === "agreement"
        ? "agreement"
        : raw.kind === "empty_required"
          ? "empty_required"
          : "validation_error";
    // HARD SAFETY INVARIANT: legal/privacy agreements are NEVER auto-repairable.
    const repairable = kind === "agreement" ? false : !!raw.repairable;
    const normalized: AutopilotValidationIssue = {
      id: String(raw.id),
      label: String(raw.label || "字段").trim().slice(0, 80) || "字段",
      message: String(
        raw.message ||
          (kind === "agreement"
            ? "需本人亲自勾选确认"
            : kind === "empty_required"
              ? "必填项尚未填写"
              : "内容未通过校验")
      )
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

export function formatValidationSummary(
  report?: AutopilotValidationReport | null,
  fieldStats?: Partial<AutopilotFieldStats> | null
): string {
  const valErrs = Math.max(report?.validationErrorCount || 0, fieldStats?.validationErrors || 0);
  const emptyReq = Math.max(report?.emptyRequiredCount || 0, fieldStats?.emptyRequired || 0);
  const agreements = Math.max(report?.uncheckedAgreementCount || 0, fieldStats?.uncheckedAgreements || 0);
  const total = Math.max(report?.total || 0, valErrs + emptyReq + agreements);
  if (total <= 0) return "";
  const repairable = report?.repairableCount || 0;
  const manual = report ? report.manualCount : total;
  const breakdown: string[] = [];
  if (repairable > 0) breakdown.push(`可自动修复 ${repairable} 项`);
  if (manual > 0) breakdown.push(`需人工处理 ${manual} 项`);
  const detailParts: string[] = [];
  if (valErrs > 0) detailParts.push(`${valErrs} 项校验报错`);
  if (emptyReq > 0) detailParts.push(`${emptyReq} 项必填漏填`);
  if (agreements > 0) detailParts.push(`${agreements} 项协议需勾选`);
  if (breakdown.length) {
    return `发现 ${total} 项校验问题（${breakdown.join("、")}）`;
  }
  return `发现 ${detailParts.join("、")}`;
}

export function createInitialAutopilotTabState(
  tabId: number,
  options?: { mode?: AutopilotMode; maxSteps?: number; requireKnownSite?: boolean }
): AutopilotTabState {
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

function effectiveValidationCounts(snapshot: PageStateSnapshot) {
  const report = snapshot.validationReport || null;
  const fs = snapshot.fieldStats || { total: 0, emptyRequired: 0, validationErrors: 0, uncheckedAgreements: 0, uploadMissing: 0 };
  const validationErrors = Math.max(fs.validationErrors || 0, report?.validationErrorCount || 0);
  const emptyRequired = Math.max(fs.emptyRequired || 0, report?.emptyRequiredCount || 0);
  const uncheckedAgreements = Math.max(fs.uncheckedAgreements || 0, report?.uncheckedAgreementCount || 0);
  const total = Math.max(report?.total || 0, validationErrors + emptyRequired + uncheckedAgreements);
  const repairable = report?.repairableCount || 0;
  const manual = report ? Math.max(report.manualCount || 0, total - repairable) : total;
  return { report, validationErrors, emptyRequired, uncheckedAgreements, total, repairable, manual };
}

/**
 * Pure decision function for one turn of the Auto-Apply Copilot loop.
 */
export function decideNextAutopilotAction(
  snapshot: PageStateSnapshot,
  tabState: AutopilotTabState
): AutopilotDecision {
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
  if ((snapshot.state === "OTP_GATE" || snapshot.otpKind) && !alreadyFilledHere && snapshot.fieldStats.total >= 8) {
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

  // 4. Dedicated resume import step (before structured form fields appear).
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

  // 5. Final review & submit step: fill once → optionally heal repairable format issues → HARD-STOP!
  if (snapshot.state === "REVIEW_AND_SUBMIT") {
    if (!alreadyFilledHere && snapshot.fieldStats.total > 0) {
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
    const blockers: string[] = [];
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
        return {
          type: "PAUSE",
          phase: "paused_user_input",
          reason,
          message: reason,
        };
      }
      if (v.validationErrors > 0) {
        const extra: string[] = [];
        if (v.emptyRequired > 0) extra.push(`${v.emptyRequired} 个必填项未填`);
        if (v.uncheckedAgreements > 0) extra.push(`${v.uncheckedAgreements} 项协议需勾选`);
        const reason = `网页仍有 ${v.validationErrors} 项校验报错需人工处理${extra.length ? `（另有 ${extra.join("、")}）` : ""}，请定位修正后再继续`;
        return {
          type: "PAUSE",
          phase: "paused_user_input",
          reason,
          message: reason,
        };
      }
      if (v.emptyRequired > 0) {
        const reason = `当前步骤还有 ${v.emptyRequired} 个必填项未填需人工补全${v.uncheckedAgreements > 0 ? `（另有 ${v.uncheckedAgreements} 项协议需勾选）` : ""}，请定位补全后再继续`;
        return {
          type: "PAUSE",
          phase: "paused_user_input",
          reason,
          message: reason,
        };
      }
      if (v.uncheckedAgreements > 0) {
        const reason = `有 ${v.uncheckedAgreements} 项隐私/承诺协议，需本人亲自勾选确认`;
        return {
          type: "PAUSE",
          phase: "paused_user_input",
          reason,
          message: reason,
        };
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
      return {
        type: "PAUSE",
        phase: "ready_to_submit",
        reason,
        message: reason,
      };
    }

    const reason = "本页已填完，未检测到下一步按钮，请核对网页内容并操作";
    return {
      type: "PAUSE",
      phase: "ready_to_submit",
      reason,
      message: reason,
    };
  }

  // 7. Unknown page.
  const reason = "没在这一页找到投递入口或网申表单：先打开具体的岗位页（或网申表单），再点「开始」";
  return {
    type: "PAUSE",
    phase: "paused_user_input",
    reason,
    message: reason,
  };
}

/**
 * Computes the 6-stage visual progress rail state for the Copilot UI.
 */
export function computeAutopilotRail(
  phase: AutopilotPhase,
  tabState?: Partial<AutopilotTabState> | null
): AutopilotRailStage[] {
  const aiFilled = tabState?.aiFilledCount || 0;
  const healed = tabState?.healedCount || 0;
  const filled = tabState?.filledCount || 0;
  const stepCount = tabState?.stepCount || 0;
  const hasValidationIssues = (tabState?.validationReport?.total || 0) > 0;

  let activeIndex = 0; // 0 means idle (all pending)
  let paused = false;

  switch (phase) {
    case "idle":
    case "stopped":
      activeIndex = hasValidationIssues ? 4 : filled > 0 ? 6 : 0;
      paused = hasValidationIssues;
      break;
    case "inspecting":
    case "navigating":
      activeIndex = 1;
      break;
    case "filling":
      activeIndex = aiFilled > 0 ? 3 : 2;
      break;
    case "healing":
      activeIndex = 4;
      break;
    case "advancing":
    case "awaiting_confirm":
      activeIndex = 5;
      paused = phase === "awaiting_confirm";
      break;
    case "paused_login":
    case "paused_otp_email":
    case "paused_otp_sms":
    case "paused_captcha":
      activeIndex = filled > 0 ? 5 : 1;
      paused = true;
      break;
    case "paused_user_input":
    case "error":
      activeIndex = filled > 0 || hasValidationIssues ? 4 : 2;
      paused = true;
      break;
    case "ready_to_submit":
      activeIndex = 6;
      paused = true;
      break;
    case "submitted":
      activeIndex = 7; // all 6 stages done
      break;
  }

  return AUTOPILOT_RAIL_STAGES.map((stage) => {
    if (activeIndex === 0) {
      return { ...stage, status: "pending" };
    }
    if (activeIndex > 6) {
      return { ...stage, status: "done" };
    }
    if (stage.index < activeIndex) {
      if (stage.id === "multi_step" && stepCount === 0 && activeIndex === 6 && !healed && filled === 0) {
        return { ...stage, status: "pending" };
      }
      return { ...stage, status: "done" };
    }
    if (stage.index === activeIndex) {
      return { ...stage, status: paused ? "paused" : "active" };
    }
    return { ...stage, status: "pending" };
  });
}
