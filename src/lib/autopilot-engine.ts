/**
 * Pure TypeScript Auto-Apply Copilot state machine (自动网申领航状态机).
 *
 * Hard safety invariants enforced here (and doubly enforced in page-injected
 * clickAutopilotAction):
 * 1. NEVER emit a decision to click final submit buttons (提交申请 / 确认投递 / Submit).
 * 2. NEVER emit a decision to bypass or solve CAPTCHAs / anti-bot challenges.
 * 3. NEVER auto-check legal/privacy agreements.
 * 4. Always enforce max-step cap and page-fingerprint loop protection.
 *
 * Zero Electron / Next.js / DB imports so UI components, Electron orchestration,
 * and unit tests share one deterministic source of truth.
 */

export type AutopilotMode = "copilot" | "autorun";

export type AutopilotPageState =
  | "JOB_LISTING"
  | "LOGIN_WALL"
  | "OTP_GATE"
  | "CAPTCHA_GATE"
  | "RESUME_IMPORT_STEP"
  | "FORM_STEP"
  | "REVIEW_AND_SUBMIT"
  | "SUBMITTED_SUCCESS"
  | "UNKNOWN";

export type AutopilotOtpKind = "email" | "sms" | "unknown" | null;

export type AutopilotCtaKind = "apply" | "next" | "submit" | "open_upload";

export type AutopilotCtaRef = {
  selectorHint: string;
  text: string;
  disabled: boolean;
  kind: AutopilotCtaKind;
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
    resumeUpload?: AutopilotCtaRef;
  };
  fieldStats: AutopilotFieldStats;
  pageFingerprint: string;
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
  filledFingerprints: string[];
  uploadedFingerprints: string[];
  lastPageState: AutopilotPageState | null;
  stepInfo: AutopilotStepInfo | null;
  pendingAction: {
    kind: "apply" | "next" | "open_upload";
    text: string;
    selectorHint: string;
  } | null;
  /** Set transiently when the user explicitly confirms a copilot step. */
  confirmedStep?: boolean;
  pauseReason: string | null;
  otpKind?: AutopilotOtpKind;
  captchaReason?: string | null;
  filledCount: number;
  aiFilledCount: number;
  healedCount: number;
  manualCount: number;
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

export function createInitialAutopilotTabState(
  tabId: number,
  options?: { mode?: AutopilotMode; maxSteps?: number }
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
    filledFingerprints: [],
    uploadedFingerprints: [],
    lastPageState: null,
    stepInfo: null,
    pendingAction: null,
    pauseReason: null,
    otpKind: null,
    captchaReason: null,
    filledCount: 0,
    aiFilledCount: 0,
    healedCount: 0,
    manualCount: 0,
    logs: [],
    updatedAt: Date.now(),
  };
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
  const alreadyFilledHere = !!fp && tabState.filledFingerprints.includes(fp);
  const alreadyUploadedHere = !!fp && tabState.uploadedFingerprints.includes(fp);
  const isAutorun = tabState.mode === "autorun";
  const confirmed = !!tabState.confirmedStep;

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
      message: "检测到投递成功页面，领航已自动结束",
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

  if (tabState.sameFingerprintCount >= 2 && alreadyFilledHere) {
    const reason = "连续操作后页面未前进到下一步，请检查是否有遗漏必填项或网页校验拦截";
    return {
      type: "PAUSE",
      phase: "paused_user_input",
      reason,
      message: reason,
    };
  }

  // 3. Job listing → click Apply entry (never submit).
  if (snapshot.state === "JOB_LISTING") {
    const applyCta = snapshot.ctas?.apply;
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

  // 5. Final review & submit step: fill once if there are empty fields, then HARD-STOP!
  if (snapshot.state === "REVIEW_AND_SUBMIT") {
    if (!alreadyFilledHere && snapshot.fieldStats.total > 0) {
      return {
        type: "FILL_FORM",
        phase: "filling",
        message: "正在填充当前核对页中的表单字段…",
      };
    }
    const blockers: string[] = [];
    if (snapshot.fieldStats.validationErrors > 0) blockers.push(`${snapshot.fieldStats.validationErrors} 项校验报错`);
    if (snapshot.fieldStats.emptyRequired > 0) blockers.push(`${snapshot.fieldStats.emptyRequired} 个必填项待补全`);
    if (snapshot.fieldStats.uncheckedAgreements > 0) blockers.push(`${snapshot.fieldStats.uncheckedAgreements} 项协议需亲自勾选`);
    const reason = blockers.length
      ? `已到达最终提交页（还有 ${blockers.join("、")}），请核对处理后亲自点击提交`
      : "已到达提交前核对页，表单已准备就绪——出于安全保护不会代点最终提交，请核对后亲自点击提交";
    return {
      type: "PAUSE",
      phase: "ready_to_submit",
      reason,
      message: reason,
    };
  }

  // 6. Standard form step: fill first → check blockers → advance to Next (never Submit).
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

    if (snapshot.fieldStats.validationErrors > 0) {
      const reason = `网页仍有 ${snapshot.fieldStats.validationErrors} 项格式校验报错，请先修正后再继续`;
      return {
        type: "PAUSE",
        phase: "paused_user_input",
        reason,
        message: reason,
      };
    }

    if (snapshot.fieldStats.emptyRequired > 0) {
      const reason = `当前步骤还有 ${snapshot.fieldStats.emptyRequired} 个必填项未填，请补全后再继续`;
      return {
        type: "PAUSE",
        phase: "paused_user_input",
        reason,
        message: reason,
      };
    }

    if (snapshot.fieldStats.uncheckedAgreements > 0) {
      const reason = `有 ${snapshot.fieldStats.uncheckedAgreements} 项隐私/承诺协议，需本人亲自勾选确认`;
      return {
        type: "PAUSE",
        phase: "paused_user_input",
        reason,
        message: reason,
      };
    }

    const nextCta = snapshot.ctas?.next;
    if (nextCta && !nextCta.disabled) {
      if (isAutorun || confirmed) {
        return {
          type: "CLICK_NEXT",
          phase: "advancing",
          cta: nextCta,
          message: `本步已填写并通过体检，正在点击「${nextCta.text}」前进…`,
        };
      }
      return {
        type: "AWAIT_CONFIRM",
        phase: "awaiting_confirm",
        actionKind: "next",
        cta: nextCta,
        message: `本步已填写完成，确认点击「${nextCta.text}」进入下一步？`,
      };
    }

    if (snapshot.ctas?.submit) {
      const reason = "表单已全部填写完成，请核对页面内容后亲自点击「提交」";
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
  const reason = "当前页面不是标准网申流程页，请先进入岗位详情或网申表单页";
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

  let activeIndex = 0; // 0 means idle (all pending)
  let paused = false;

  switch (phase) {
    case "idle":
    case "stopped":
      activeIndex = filled > 0 ? 6 : 0;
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
      activeIndex = filled > 0 ? 4 : 2;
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
      // Skip marking AI/heal as done if never needed? In a linear rail, prior stages are done.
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
