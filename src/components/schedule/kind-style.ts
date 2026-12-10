import type { ScheduleKind } from "@/lib/interview-schedule";

/** One color per kind of 安排, the same on 接下来, 日历 and wherever else they are listed. */
export const KIND_STYLE: Record<ScheduleKind, string> = {
  interview: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
  exam: "bg-amber-500/12 text-amber-700 dark:text-amber-300",
  deadline: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
  event: "bg-sky-500/12 text-sky-700 dark:text-sky-300",
};

/** The same colors, stronger, for a block on the week view's time grid. */
export const KIND_BLOCK: Record<ScheduleKind, string> = {
  interview: "border-violet-500 bg-violet-500/14 text-violet-950 dark:bg-violet-400/20 dark:text-violet-100",
  exam: "border-amber-500 bg-amber-500/16 text-amber-950 dark:bg-amber-400/20 dark:text-amber-100",
  deadline: "border-slate-500 bg-slate-500/14 text-slate-900 dark:bg-slate-400/20 dark:text-slate-100",
  event: "border-sky-500 bg-sky-500/14 text-sky-950 dark:bg-sky-400/20 dark:text-sky-100",
};
