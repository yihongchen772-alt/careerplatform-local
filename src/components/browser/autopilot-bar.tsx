"use client";

import { useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Compass,
  Loader2,
  MailCheck,
  Pause,
  Play,
  ShieldAlert,
  ShieldCheck,
  Square,
  TriangleAlert,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import {
  computeAutopilotRail,
  type AutopilotMode,
  type AutopilotTabState,
} from "@/lib/autopilot-engine";

export function AutopilotBar({
  state,
  mode,
  onModeChange,
  hasPage,
  disabled,
  onStart,
  onConfirm,
  onResume,
  onStop,
  onClose,
}: {
  state: AutopilotTabState | null;
  mode: AutopilotMode;
  onModeChange: (mode: AutopilotMode) => void;
  hasPage: boolean;
  disabled?: boolean;
  onStart: () => void;
  onConfirm: () => void;
  onResume: () => void;
  onStop: () => void;
  onClose?: () => void;
}) {
  const [logsOpen, setLogsOpen] = useState(false);
  const phase = state?.phase ?? "idle";
  const running = !!state?.running;
  const rail = computeAutopilotRail(phase, state);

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
        : phase === "awaiting_confirm" || isPaused
          ? "border-amber-500/35 bg-amber-500/8"
          : "border-primary/25 bg-primary/5";

  const statusBadge = (() => {
    switch (phase) {
      case "inspecting":
        return "正在分析页面结构…";
      case "navigating":
        return "正在进入网申表单…";
      case "filling":
        return "正在智能填表…";
      case "healing":
        return "正在自愈校验问题…";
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
        return "需要人工处理后继续";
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

  const phaseIcon = running ? (
    <Loader2 className="size-3.5 shrink-0 animate-spin text-primary" />
  ) : phase === "paused_captcha" ? (
    <ShieldAlert className="size-3.5 shrink-0 text-red-600 dark:text-red-400" />
  ) : phase === "paused_otp_email" || phase === "paused_otp_sms" ? (
    <MailCheck className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
  ) : phase === "ready_to_submit" || phase === "submitted" ? (
    <ShieldCheck className="size-3.5 shrink-0 text-emerald-600 dark:text-emerald-400" />
  ) : isPaused ? (
    <TriangleAlert className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
  ) : (
    <Compass className="size-3.5 shrink-0 text-primary" />
  );

  return (
    <div
      className={cn("border-b px-3 py-2 text-xs transition-colors", toneClass)}
      role="region"
      aria-label="网申领航"
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-1.5">
          {phaseIcon}
          <span className="font-medium text-foreground">网申领航</span>
          {state?.stepInfo && (
            <span className="rounded-full bg-background/80 px-1.5 py-0.5 text-[10px] font-medium tabular-nums text-muted-foreground border">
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
              disabled={running}
              onClick={() => onModeChange("copilot")}
              className={cn(
                "rounded px-1.5 py-0.5 transition-colors disabled:opacity-60",
                mode === "copilot" ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground hover:text-foreground"
              )}
              title="每一步跳页前先征求你的确认，最稳妥"
            >
              逐步确认
            </button>
            <button
              type="button"
              disabled={running}
              onClick={() => onModeChange("autorun")}
              className={cn(
                "rounded px-1.5 py-0.5 transition-colors disabled:opacity-60",
                mode === "autorun" ? "bg-primary text-primary-foreground font-medium" : "text-muted-foreground hover:text-foreground"
              )}
              title="自动点击「下一步」推进多页表单；遇到验证码/登录/协议/最终提交仍强制暂停"
            >
              半自动续跑
            </button>
          </div>

          {phase === "awaiting_confirm" && (
            <Button size="xs" onClick={onConfirm} disabled={!hasPage}>
              <Play className="size-3" />
              确认点击「{state?.pendingAction?.text || "下一步"}」
            </Button>
          )}

          {isPaused && (
            <Button size="xs" onClick={onResume} disabled={!hasPage}>
              <Play className="size-3" />
              我已处理，继续
            </Button>
          )}

          {running ? (
            <Button size="xs" variant="destructive" onClick={onStop}>
              <Square className="size-3" />
              停止
            </Button>
          ) : phase === "idle" || phase === "stopped" || phase === "submitted" ? (
            <Button size="xs" onClick={onStart} disabled={!hasPage || disabled}>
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

          {onClose && !running && (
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
              stage.status === "active" && "border-primary/50 bg-primary/12 text-primary font-medium",
              stage.status === "paused" && "border-amber-500/50 bg-amber-500/15 text-amber-800 dark:text-amber-300 font-medium",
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

      {/* Collapsible step logs */}
      {logsOpen && !!state?.logs?.length && (
        <ul className="mt-2 max-h-32 space-y-1 overflow-y-auto rounded-md border bg-background/80 p-2 text-[11px] text-muted-foreground">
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
