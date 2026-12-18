"use client";

import { useEffect, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Crosshair,
  Loader2,
  MailCheck,
  Pause,
  Play,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  TriangleAlert,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  computeAutopilotRail,
  type AutopilotMode,
  type AutopilotTabState,
  type AutopilotValidationIssue,
  type AutopilotValidationReport,
} from "@/lib/autopilot-engine";

export function AutopilotBar({
  state,
  mode,
  onModeChange,
  hasPage,
  disabled,
  validationReport,
  repairing,
  validating,
  locating,
  locateCursor,
  maxDrawerHeight = 120,
  onStart,
  onConfirm,
  onResume,
  onStop,
  onValidate,
  onRepair,
  onLocateIssue,
  onAskAssistant,
  onLayoutChange,
  onClose,
}: {
  state: AutopilotTabState | null;
  mode: AutopilotMode;
  onModeChange: (mode: AutopilotMode) => void;
  hasPage: boolean;
  disabled?: boolean;
  validationReport?: AutopilotValidationReport | null;
  repairing?: boolean;
  validating?: boolean;
  locating?: boolean;
  locateCursor?: { index: number; total: number } | null;
  maxDrawerHeight?: number;
  onStart: () => void;
  onConfirm: () => void;
  onResume: () => void;
  onStop: () => void;
  onValidate?: () => void;
  onRepair?: () => void;
  onLocateIssue?: (issueId?: string) => void;
  onAskAssistant?: (item: AutopilotValidationIssue) => void;
  onLayoutChange?: () => void;
  onClose?: () => void;
}) {
  const [logsOpen, setLogsOpen] = useState(false);
  const [issuesOpen, setIssuesOpen] = useState(false);
  const phase = state?.phase ?? "idle";
  const running = !!state?.running;
  const report = validationReport ?? state?.validationReport ?? null;
  const lastRepair = state?.lastRepairSummary ?? null;
  const effectiveState = state ? { ...state, validationReport: report } : report ? { validationReport: report } : null;
  const rail = computeAutopilotRail(phase, effectiveState);

  const issueTotal = report?.total ?? 0;
  const repairableCount = report?.repairableCount ?? 0;
  const manualCount = report?.manualCount ?? 0;
  const showValidationStrip =
    issueTotal > 0 || (!!lastRepair && lastRepair.repaired > 0 && issueTotal === 0);
  const effectiveIssuesOpen = issuesOpen && issueTotal > 0;
  const drawerCap = Math.max(64, Math.min(160, Math.floor(maxDrawerHeight)));

  // Keep native WebContentsView bounds immediately aligned whenever the bar's height changes.
  useEffect(() => {
    onLayoutChange?.();
  }, [
    onLayoutChange,
    logsOpen,
    effectiveIssuesOpen,
    showValidationStrip,
    issueTotal,
    repairableCount,
    phase,
    state?.pauseReason,
  ]);

  const isPaused =
    phase === "paused_login" ||
    phase === "paused_otp_email" ||
    phase === "paused_otp_sms" ||
    phase === "paused_captcha" ||
    phase === "paused_user_input" ||
    phase === "error";

  const toneClass =
    phase === "paused_captcha" || phase === "error"
      ? "border-red-500/35 bg-red-500/8"
      : phase === "ready_to_submit" || phase === "submitted"
        ? "border-emerald-500/35 bg-emerald-500/8"
        : phase === "awaiting_confirm" || isPaused || issueTotal > 0
          ? "border-amber-500/35 bg-amber-500/8"
          : "border-primary/25 bg-primary/5";

  const statusBadge = (() => {
    if (repairing) return "正在安全自愈校验报错并复检…";
    switch (phase) {
      case "inspecting":
        return "正在分析页面结构…";
      case "navigating":
        return "正在进入网申表单…";
      case "filling":
        return "正在智能填表…";
      case "healing":
        return "正在自愈校验问题并复检…";
      case "advancing":
        return "正在前往下一步…";
      case "awaiting_confirm":
        return state?.pendingAction ? `等待确认：点击「${state.pendingAction.text}」` : "等待你确认下一步";
      case "paused_login":
        return "等待登录账号（登录后自动续跑）";
      case "paused_otp_email":
        return "等待邮箱验证码";
      case "paused_otp_sms":
        return "等待短信验证码（请亲自输入）";
      case "paused_captcha":
        return "人机验证暂停（请亲自完成验证）";
      case "paused_user_input":
        return issueTotal > 0
          ? `校验拦截：${issueTotal} 项待处理（可自愈 ${repairableCount} · 需人工 ${manualCount}）`
          : "需要人工处理后继续";
      case "ready_to_submit":
        return "已到达提交前核对页 — 安全保护不会自动提交";
      case "submitted":
        return "投递已完成";
      case "stopped":
        return "已停止领航";
      case "error":
        return "领航遇到异常";
      default:
        return "半自动网申领航 · 自动推进多步表单，关键关口与最终提交交给你";
    }
  })();

  const phaseIcon =
    running || repairing ? (
      <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
    ) : phase === "paused_captcha" ? (
      <ShieldAlert className="size-3.5 shrink-0 text-red-600 dark:text-red-400" />
    ) : phase === "paused_otp_email" || phase === "paused_otp_sms" ? (
      <MailCheck className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
    ) : phase === "ready_to_submit" || phase === "submitted" ? (
      <ShieldCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
    ) : isPaused || issueTotal > 0 ? (
      <TriangleAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
    ) : (
      <Compass className="size-3.5 shrink-0 text-primary" />
    );

  const locateLabel =
    issueTotal <= 1
      ? "定位首个报错"
      : locateCursor && locateCursor.total === issueTotal
        ? `下一处 (${((locateCursor.index + 1) % issueTotal) + 1}/${issueTotal})`
        : `定位首个报错 (1/${issueTotal})`;

  return (
    <div
      data-slot="autopilot-bar"
      className={cn("border-b px-3 py-2 text-xs transition-colors", toneClass)}
      role="region"
      aria-label="网申领航"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {phaseIcon}
          <span className="font-medium text-foreground">网申领航</span>
          {state?.stepInfo && (
            <span className="rounded-full border bg-background/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground">
              步骤 {state.stepInfo.current}/{state.stepInfo.total}
            </span>
          )}
          <span className="truncate text-muted-foreground" title={state?.pauseReason || statusBadge}>
            {statusBadge}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {/* Mode toggle: Copilot (confirm each page step) vs Autorun (auto-advance Next, still never submits) */}
          <div className="inline-flex rounded-md border bg-background/80 p-0.5 text-[11px]">
            <button
              type="button"
              disabled={running || repairing}
              onClick={() => onModeChange("copilot")}
              className={cn(
                "rounded px-1.5 py-0.5 transition-colors disabled:opacity-60",
                mode === "copilot" ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
              title="每一步跳页前先征求你的确认，最稳妥"
            >
              逐步确认
            </button>
            <button
              type="button"
              disabled={running || repairing}
              onClick={() => onModeChange("autorun")}
              className={cn(
                "rounded px-1.5 py-0.5 transition-colors disabled:opacity-60",
                mode === "autorun" ? "bg-primary font-medium text-primary-foreground" : "text-muted-foreground hover:text-foreground"
              )}
              title="自动点击「下一步」推进多页表单；遇到验证码/登录/协议/最终提交仍强制暂停"
            >
              半自动续跑
            </button>
          </div>

          {phase === "awaiting_confirm" && (
            <Button size="xs" onClick={onConfirm} disabled={!hasPage || repairing}>
              <Play className="size-3" />
              确认点击「{state?.pendingAction?.text || "下一步"}」
            </Button>
          )}

          {isPaused && (
            <Button size="xs" onClick={onResume} disabled={!hasPage || repairing}>
              <Play className="size-3" />
              我已处理，继续
            </Button>
          )}

          {running || repairing ? (
            <Button size="xs" variant="destructive" onClick={onStop} title="立即停止领航与当前自动填写（也可按 Esc）">
              <Square className="size-3" />
              停止 (Esc)
            </Button>
          ) : phase === "idle" || phase === "stopped" || phase === "submitted" ? (
            <Button size="xs" onClick={onStart} disabled={!hasPage || disabled || repairing}>
              <Compass className="size-3" />
              开始领航
            </Button>
          ) : phase === "ready_to_submit" ? (
            <Button size="xs" variant="outline" onClick={onStop}>
              完成收起
            </Button>
          ) : (
            <Button size="xs" variant="ghost" onClick={onStop}>
              <Pause className="size-3" />
              结束
            </Button>
          )}

          {!!state?.logs?.length && (
            <button
              type="button"
              onClick={() => setLogsOpen((v) => !v)}
              className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-background/70 hover:text-foreground"
            >
              日志({state.logs.length})
              {logsOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
            </button>
          )}

          {onClose && !running && !repairing && (
            <button
              type="button"
              aria-label="收起网申领航栏"
              onClick={onClose}
              className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground hover:bg-background/70 hover:text-foreground"
            >
              收起
            </button>
          )}
        </div>
      </div>

      {/* 6-Stage Visual Progress Rail */}
      <div className="mt-2 grid grid-cols-6 gap-1" aria-label="领航进度">
        {rail.map((stage) => (
          <div
            key={stage.id}
            className={cn(
              "flex items-center gap-1 rounded-md border px-1.5 py-1 text-[11px] transition-colors",
              stage.status === "done" && "border-emerald-500/35 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300",
              stage.status === "active" && "border-primary/50 bg-primary/12 font-medium text-primary",
              stage.status === "paused" && "border-amber-500/50 bg-amber-500/15 font-medium text-amber-800 dark:text-amber-300",
              stage.status === "pending" && "border-border/60 bg-background/50 text-muted-foreground"
            )}
          >
            <span className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full text-[9px]">
              {stage.status === "done" ? (
                <Check className="size-3" />
              ) : stage.status === "active" ? (
                <Loader2 className="size-2.5 animate-spin" />
              ) : (
                stage.index
              )}
            </span>
            <span className="truncate">{stage.label}</span>
          </div>
        ))}
      </div>

      {/* Validation Self-Healing Strip: issue breakdown + One-click repair + Locate first/next */}
      {showValidationStrip && (
        <div
          data-slot="autopilot-validation-strip"
          className={cn(
            "mt-2 flex flex-wrap items-center justify-between gap-2 rounded-md border px-2.5 py-1.5",
            issueTotal > 0
              ? "border-amber-500/35 bg-background/85"
              : "border-emerald-500/35 bg-emerald-500/10"
          )}
        >
          <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11px]">
            {issueTotal > 0 ? (
              <>
                <span className="font-medium text-foreground">校验发现 {issueTotal} 项</span>
                {repairableCount > 0 && (
                  <span className="rounded-full bg-violet-500/15 px-1.5 py-0.5 font-medium text-violet-700 dark:text-violet-300">
                    可自动修复 {repairableCount}
                  </span>
                )}
                {manualCount > 0 && (
                  <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 font-medium text-amber-800 dark:text-amber-300">
                    需人工处理 {manualCount}
                  </span>
                )}
                {lastRepair && lastRepair.repaired > 0 && (
                  <span className="text-emerald-700 dark:text-emerald-400">
                    （已自愈 {lastRepair.repaired} 项）
                  </span>
                )}
              </>
            ) : (
              <span className="flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                <Check className="size-3.5" />
                {lastRepair?.message || `已自愈修复 ${lastRepair?.repaired ?? 0} 项 · 复检通过`}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {repairableCount > 0 && onRepair && (
              <Button
                size="xs"
                onClick={onRepair}
                disabled={!hasPage || running || repairing || disabled}
                title="仅执行安全的格式与档案确定性修复，绝不自动提交、不绕过验证码、不编造未知必填项"
              >
                {repairing ? <Loader2 className="size-3 animate-spin" /> : <Wand2 className="size-3" />}
                {repairing ? "自愈修复中…" : `一键自愈修复 (${repairableCount})`}
              </Button>
            )}

            {issueTotal > 0 && onLocateIssue && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => onLocateIssue()}
                disabled={!hasPage || locating || repairing}
                title="高亮全部报错/未填控件，并平滑滚动聚焦到首个或下一处问题字段"
              >
                <Crosshair className="size-3" />
                {locateLabel}
              </Button>
            )}

            {onValidate && (
              <Button
                size="xs"
                variant="ghost"
                onClick={onValidate}
                disabled={!hasPage || running || validating || repairing}
                title="重新检测本页必填漏填与格式校验报错"
              >
                <RefreshCw className={cn("size-3", validating && "animate-spin")} />
                复检
              </Button>
            )}

            {issueTotal > 0 && (
              <button
                type="button"
                onClick={() => setIssuesOpen((v) => !v)}
                className="inline-flex items-center gap-0.5 rounded px-1.5 py-1 text-[11px] text-muted-foreground hover:bg-muted hover:text-foreground"
              >
                明细({issueTotal})
                {effectiveIssuesOpen ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />}
              </button>
            )}
          </div>
        </div>
      )}

      {/* Collapsible compact validation issue breakdown (height-capped to protect WebContentsView) */}
      {effectiveIssuesOpen && report && report.items.length > 0 && (
        <ul
          data-slot="autopilot-validation-list"
          style={{ maxHeight: drawerCap }}
          className="mt-1.5 space-y-1 overflow-y-auto rounded-md border bg-background/90 p-1.5 text-[11px]"
        >
          {report.items.map((item) => (
            <li key={item.id} className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => onLocateIssue?.(item.id)}
                className="group flex min-w-0 flex-1 items-center gap-1.5 rounded px-1.5 py-1 text-left hover:bg-muted"
                title="点击在网页上高亮并定位到该字段"
              >
                <span
                  className={cn(
                    "shrink-0 rounded px-1 py-0.5 text-[10px] font-medium",
                    item.repairable
                      ? "bg-violet-500/15 text-violet-700 dark:text-violet-300"
                      : item.kind === "agreement"
                        ? "bg-amber-500/15 text-amber-800 dark:text-amber-300"
                        : "bg-red-500/15 text-red-700 dark:text-red-300"
                  )}
                >
                  {item.repairable ? `可自愈${item.repairReason ? `·${item.repairReason}` : ""}` : item.kind === "agreement" ? "需亲勾" : "需人工"}
                </span>
                <span className="max-w-[10rem] shrink-0 truncate font-medium text-foreground">{item.label}</span>
                <span className="min-w-0 flex-1 truncate text-muted-foreground">
                  {item.message}
                  {item.repairable && item.suggestedValue ? ` → ${item.suggestedValue}` : ""}
                </span>
                <Crosshair className="size-3 shrink-0 text-muted-foreground opacity-50 group-hover:opacity-100" />
              </button>
              {!item.repairable && item.kind !== "agreement" && onAskAssistant && (
                <button
                  type="button"
                  onClick={() => onAskAssistant(item)}
                  className="inline-flex shrink-0 items-center gap-1 rounded border border-primary/30 bg-primary/8 px-1.5 py-0.5 text-[10px] font-medium text-primary hover:bg-primary/15"
                  title="打开小欧侧栏补齐或按报错重写此栏"
                >
                  <Sparkles className="size-2.5" />
                  交给小欧
                </button>
              )}
            </li>
          ))}
        </ul>
      )}

      {/* Explicit pause/safety guidance message */}
      {state?.pauseReason && (
        <p className="mt-1.5 text-[11px] leading-relaxed text-foreground/90">
          {state.pauseReason}
          {phase === "ready_to_submit" && (
            <span className="ml-1.5 font-medium text-emerald-700 dark:text-emerald-400">
              （请核对紫色高亮框内容并在网页亲自点击提交）
            </span>
          )}
        </p>
      )}

      {/* Collapsible step logs (height-capped to protect WebContentsView) */}
      {logsOpen && !!state?.logs?.length && (
        <ul
          style={{ maxHeight: drawerCap }}
          className="mt-2 space-y-1 overflow-y-auto rounded-md border bg-background/80 p-2 text-[11px] text-muted-foreground"
        >
          {[...state.logs].reverse().map((log, i) => (
            <li key={`${log.at}-${i}`} className="flex items-start gap-1.5">
              <span className="shrink-0 tabular-nums opacity-60">
                {new Date(log.at).toLocaleTimeString("zh-CN", { hour12: false, hour: "2-digit", minute: "2-digit", second: "2-digit" })}
              </span>
              <span className="text-foreground/90">{log.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
