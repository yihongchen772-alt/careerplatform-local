/**
 * CommonJS runtime mirror of src/lib/autopilot-engine.ts for Electron's
 * browser-view.js orchestrator (keeps hard safety invariants identical).
 *
 * Hard safety invariants:
 * 1. NEVER emit a decision to click final submit buttons.
 * 2. NEVER emit a decision to bypass or solve CAPTCHAs / anti-bot challenges.
 * 3. NEVER auto-check legal/privacy agreements.
 * 4. Always enforce max-step cap and page-fingerprint loop protection.
 */

const MAX_AUTOPILOT_STEPS = 12;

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
    filledFingerprints: [],
    uploadedFingerprints: [],
    lastPageState: null,
    stepInfo: null,
    pendingAction: null,
    confirmedStep: false,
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

const STATE_PRIORITY = {
  CAPTCHA_GATE: 90,
  OTP_GATE: 80,
  LOGIN_WALL: 70,
  SUBMITTED_SUCCESS: 65,
  REVIEW_AND_SUBMIT: 55,
  FORM_STEP: 50,
  RESUME_IMPORT_STEP: 40,
  JOB_LISTING: 30,
  UNKNOWN: 10,
};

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

  for (const { frameIndex, snapshot } of valid) {
    if (!url && snapshot.url) url = snapshot.url;
    if ((STATE_PRIORITY[snapshot.state] || 0) > (STATE_PRIORITY[bestState] || 0)) {
      bestState = snapshot.state;
    }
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
    for (const key of ["apply", "next", "submit", "resumeUpload"]) {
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
  };
}

function decideNextAutopilotAction(snapshot, tabState) {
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

  // 5. Final review & submit step: fill once if there are fields, then HARD-STOP!
  if (snapshot.state === "REVIEW_AND_SUBMIT") {
    if (!alreadyFilledHere && (snapshot.fieldStats?.total || 0) > 0) {
      return {
        type: "FILL_FORM",
        phase: "filling",
        message: "正在填充当前核对页中的表单字段…",
      };
    }
    const blockers = [];
    if ((snapshot.fieldStats?.validationErrors || 0) > 0) blockers.push(`${snapshot.fieldStats.validationErrors} 项校验报错`);
    if ((snapshot.fieldStats?.emptyRequired || 0) > 0) blockers.push(`${snapshot.fieldStats.emptyRequired} 个必填项待补全`);
    if ((snapshot.fieldStats?.uncheckedAgreements || 0) > 0) blockers.push(`${snapshot.fieldStats.uncheckedAgreements} 项协议需亲自勾选`);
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
    if ((snapshot.fieldStats?.validationErrors || 0) > 0) {
      const reason = `网页仍有 ${snapshot.fieldStats.validationErrors} 项格式校验报错，请先修正后再继续`;
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
    }
    if ((snapshot.fieldStats?.emptyRequired || 0) > 0) {
      const reason = `当前步骤还有 ${snapshot.fieldStats.emptyRequired} 个必填项未填，请补全后再继续`;
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
    }
    if ((snapshot.fieldStats?.uncheckedAgreements || 0) > 0) {
      const reason = `有 ${snapshot.fieldStats.uncheckedAgreements} 项隐私/承诺协议，需本人亲自勾选确认`;
      return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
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
      return { type: "PAUSE", phase: "ready_to_submit", reason, message: reason };
    }
    const reason = "本页已填完，未检测到下一步按钮，请核对网页内容并操作";
    return { type: "PAUSE", phase: "ready_to_submit", reason, message: reason };
  }

  // 7. Unknown page.
  const reason = "当前页面不是标准网申流程页，请先进入岗位详情或网申表单页";
  return { type: "PAUSE", phase: "paused_user_input", reason, message: reason };
}

module.exports = {
  MAX_AUTOPILOT_STEPS,
  createInitialAutopilotTabState,
  mergeFrameSnapshots,
  decideNextAutopilotAction,
};
