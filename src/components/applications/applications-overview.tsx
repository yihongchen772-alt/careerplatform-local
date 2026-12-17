"use client";

import type { ReactNode } from "react";
import type { ApplicationStage } from "@prisma/client";
import { ChevronDown, Clock, Send, Trophy, Video, XCircle, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { STALE_DAYS, interviewBreakdown, type ApplicationFilter } from "@/lib/application-filters";
import { useStoredChoice } from "@/components/applications/use-stored-choice";

type OverviewApplication = { currentStage: ApplicationStage; appliedDate: string; currentStageDate: string; waiting?: boolean; interviewReach?: ApplicationStage | null; company: { name: string } };

const TERMINAL: ApplicationStage[] = ["REJECTED", "ACCEPTED", "DECLINED", "WITHDRAWN", "CANCELLED"];

// One row per place a 投递 can be in now; each row is also the filter that opens those 投递.
const ROWS: { label: string; hint: string; filter: ApplicationFilter; bar: string; match: (app: OverviewApplication) => boolean }[] = [
  { label: "已投递 · 筛选中", hint: "等简历反馈", filter: "applied", bar: "bg-primary/60", match: (app) => app.currentStage === "APPLIED" || app.currentStage === "SCREENING" },
  { label: "测评 · 笔试 · AI 面", hint: "含考完等结果", filter: "exam", bar: "bg-sky-500/70", match: (app) => app.currentStage === "ASSESSMENT" || app.currentStage === "OA" || app.currentStage === "AI_INTERVIEW" },
  { label: "面试中", hint: "一面到 HR 面", filter: "interview", bar: "bg-violet-500/70", match: (app) => ["INTERVIEW_1", "INTERVIEW_2", "INTERVIEW_3", "HR_INTERVIEW"].includes(app.currentStage) },
  { label: "Offer", hint: "含已接受 / 已拒绝", filter: "offer", bar: "bg-emerald-500/70", match: (app) => ["OFFER", "ACCEPTED", "DECLINED"].includes(app.currentStage) },
  { label: "未通过", hint: "企业未通过", filter: "rejected", bar: "bg-rose-500/60", match: (app) => app.currentStage === "REJECTED" },
  { label: "撤回 · 岗位取消", hint: "流程没走完", filter: "closed", bar: "bg-slate-400/70", match: (app) => app.currentStage === "WITHDRAWN" || app.currentStage === "CANCELLED" },
];

const DAY = 86_400_000;

// Interview outcome columns that get a colour.
const OUTCOME_TONE: Record<string, string> = { failed: "text-rose-600 dark:text-rose-400", offer: "text-emerald-600 dark:text-emerald-400" };

/**
 * 投递情况总表: the 总览's numbers, here next to the 投递 themselves — and every
 * number opens the 投递 it counts. `funnel` is the shared 阶段覆盖 card.
 */
export function ApplicationsOverview({ applications, now, filter, selectedRound = null, onFilter, funnel }: { applications: OverviewApplication[]; now: number; filter: ApplicationFilter; selectedRound?: ApplicationStage | null; onFilter: (filter: ApplicationFilter, round?: ApplicationStage | null) => void; funnel?: ReactNode }) {
  // The tables fold away by default so the list itself is on the first screen; the numbers stay.
  const [open, setOpen] = useStoredChoice("careerplatform.applications.overview.v2", ["open", "closed"] as const, "closed");
  const total = applications.length;
  if (!total) return null;
  const weekAgo = now - 7 * DAY;
  const active = applications.filter((app) => !TERMINAL.includes(app.currentStage));
  const interviewing = applications.filter(ROWS[2].match).length;
  const interviews = interviewBreakdown(applications);
  const offers = applications.filter(ROWS[3].match).length;
  const closed = total - active.length;
  const companies = new Set(applications.map((app) => app.company.name)).size;
  const newThisWeek = applications.filter((app) => new Date(app.appliedDate).getTime() >= weekAgo).length;
  // Heard back at all: anything past 已投递 / 筛选中.
  const answered = applications.filter((app) => !ROWS[0].match(app)).length;
  const rows = ROWS.map((row) => {
    const items = applications.filter(row.match);
    // 未通过 that came after an interview, so 「14 条未通过」 doesn't read as 14 简历挂.
    const afterInterview = row.filter === "rejected" ? items.filter((app) => app.interviewReach).length : 0;
    return {
      ...row,
      hint: afterInterview ? `${row.hint} · 其中 ${afterInterview} 条是面试后` : row.hint,
      count: items.length,
      movedThisWeek: items.filter((app) => new Date(app.currentStageDate).getTime() >= weekAgo).length,
      stale: items.filter((app) => !TERMINAL.includes(app.currentStage) && now - new Date(app.currentStageDate).getTime() >= STALE_DAYS * DAY).length,
    };
  });

  return (
    <section className="space-y-3" aria-label="投递情况总表">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-muted-foreground">
          <h2 className="text-sm font-semibold tracking-tight text-foreground">流水线总览</h2>
          <span aria-hidden className="text-border">·</span>
          <span className="tabular-nums">{total} 条投递 · {companies} 家公司 · 近 7 天 +{newThisWeek} · 回音率 {Math.round((answered / total) * 100)}%</span>
        </div>
        <button type="button" onClick={() => setOpen(open === "open" ? "closed" : "open")} aria-expanded={open === "open"} className="inline-flex h-7 items-center gap-1 rounded-full border border-border/60 bg-background/60 px-2.5 text-xs font-medium text-muted-foreground transition-colors hover:border-primary/35 hover:text-foreground">
          {open === "open" ? "收起明细" : "展开分布明细"}
          <ChevronDown className={cn("size-3.5 transition-transform", open === "open" && "rotate-180")} />
        </button>
      </div>
      {/* Linear-style compact KPI status filter pill strip */}
      <div className="flex flex-wrap items-center gap-2">
        <Tile label="总投递" value={total} icon={Send} tone="brand" selected={filter === "all"} onClick={() => onFilter("all")} />
        <Tile label="进行中" value={active.length} icon={Clock} tone="amber" selected={filter === "active"} onClick={() => onFilter("active")} />
        <Tile label="进过面试" value={interviews.total} note={interviewing ? `在面 ${interviewing}` : undefined} icon={Video} tone="violet" selected={filter === "interviewed"} onClick={() => onFilter("interviewed")} />
        <Tile label="Offer" value={offers} icon={Trophy} tone="emerald" selected={filter === "offer"} onClick={() => onFilter("offer")} />
        <Tile label="已结束" value={closed} icon={XCircle} tone="slate" selected={filter === "closed"} onClick={() => onFilter("closed")} />
      </div>
      {open === "open" && <>
        <div className={cn("grid gap-4", funnel && "xl:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)]")}>
          <div className="surface-card overflow-hidden rounded-xl">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-border/60 text-left text-xs text-muted-foreground">
                  <th className="px-4 py-2.5 font-medium">现在在哪一步</th>
                  <th className="px-2 py-2.5 text-right font-medium">数量</th>
                  <th className="hidden w-[32%] px-3 py-2.5 font-medium sm:table-cell">占比</th>
                  <th className="px-2 py-2.5 text-right font-medium">近 7 天变动</th>
                  <th className="px-4 py-2.5 text-right font-medium">{STALE_DAYS} 天没动静</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr
                    key={row.label}
                    onClick={() => row.count && onFilter(row.filter)}
                    className={cn("border-b border-border/40 last:border-0 transition-colors", row.count ? "cursor-pointer hover:bg-muted/50" : "text-muted-foreground", filter === row.filter && row.filter !== "all" && "bg-primary/5")}
                  >
                    <td className="px-4 py-2.5">
                      <button type="button" disabled={!row.count} onClick={(event) => { event.stopPropagation(); onFilter(row.filter); }} className="text-left font-medium disabled:font-normal">
                        {row.label}
                      </button>
                      <span className="ml-2 hidden text-xs text-muted-foreground md:inline">{row.hint}</span>
                    </td>
                    <td className="px-2 py-2.5 text-right font-semibold tabular-nums">{row.count}</td>
                    <td className="hidden px-3 py-2.5 sm:table-cell">
                      <div className="flex items-center gap-2">
                        <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                          <div className={cn("h-full rounded-full", row.bar)} style={{ width: `${(row.count / total) * 100}%` }} />
                        </div>
                        <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{Math.round((row.count / total) * 100)}%</span>
                      </div>
                    </td>
                    <td className="px-2 py-2.5 text-right tabular-nums text-muted-foreground">{row.movedThisWeek || "—"}</td>
                    <td className={cn("px-4 py-2.5 text-right tabular-nums", row.stale ? "font-medium text-amber-700 dark:text-amber-400" : "text-muted-foreground")}>
                      {row.stale ? <button type="button" onClick={(event) => { event.stopPropagation(); onFilter("stale"); }} className="hover:underline" title="打开所有久未更新的投递">{row.stale}</button> : "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="space-y-4">
            {interviews.total > 0 && <InterviewTable breakdown={interviews} total={total} selected={filter === "interviewed"} selectedRound={selectedRound} onOpen={(round) => onFilter("interviewed", round ?? null)} />}
            {funnel}
          </div>
        </div>
      </>}
    </section>
  );
}

function InterviewTable({ breakdown, total, selected, selectedRound, onOpen }: { breakdown: ReturnType<typeof interviewBreakdown>; total: number; selected: boolean; selectedRound: ApplicationStage | null; onOpen: (round?: ApplicationStage | null) => void }) {
  return (
    <div className={cn("surface-card overflow-hidden rounded-xl", selected && "ring-2 ring-primary/30")} aria-label="面试走到哪一轮">
      <button type="button" onClick={() => onOpen(null)} className="block w-full px-4 pt-3 text-left">
        <span className="text-sm font-semibold">进过面试 {breakdown.total} 条</span>
        <span className="ml-2 text-xs text-muted-foreground">占全部 {Math.round((breakdown.total / total) * 100)}% · 按面到的最后一轮算，点某一行只看那一轮</span>
      </button>
      <table className="mt-2 w-full text-sm">
        <thead>
          <tr className="border-b border-border/60 text-xs text-muted-foreground">
            <th className="px-4 py-2 text-left font-medium">面到</th>
            {breakdown.columns.map((column) => <th key={column.key} className="px-2 py-2 text-right font-medium">{column.label}</th>)}
            <th className="px-4 py-2 text-right font-medium">合计</th>
          </tr>
        </thead>
        <tbody>
          {breakdown.rows.map((row) => {
            const active = selected && selectedRound === row.stage;
            return (
              <tr key={row.stage} onClick={() => row.total && onOpen(active ? null : row.stage)} className={cn("border-b border-border/40 last:border-0 transition-colors", row.total ? "cursor-pointer hover:bg-muted/50" : "text-muted-foreground", active && "bg-primary/5")}>
                <td className="px-4 py-2 font-medium">{row.label}</td>
                {breakdown.columns.map((column) => {
                  const value = row.cells[column.key];
                  return <td key={column.key} className={cn("px-2 py-2 text-right tabular-nums", value ? OUTCOME_TONE[column.key] : "text-muted-foreground")}>{value || "—"}</td>;
                })}
                <td className="px-4 py-2 text-right font-semibold tabular-nums">{row.total || "—"}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function Tile({ label, value, note, icon: Icon, tone, selected, onClick }: { label: string; value: number; note?: string; icon: LucideIcon; tone: "brand" | "amber" | "violet" | "emerald" | "slate"; selected: boolean; onClick: () => void }) {
  const dot = {
    brand: "bg-indigo-500",
    amber: "bg-amber-500",
    violet: "bg-violet-500",
    emerald: "bg-emerald-500",
    slate: "bg-slate-400",
  }[tone];
  const activeStyle = {
    brand: "border-indigo-500/45 bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 ring-1 ring-indigo-500/30",
    amber: "border-amber-500/45 bg-amber-500/10 text-amber-800 dark:text-amber-300 ring-1 ring-amber-500/30",
    violet: "border-violet-500/45 bg-violet-500/10 text-violet-700 dark:text-violet-300 ring-1 ring-violet-500/30",
    emerald: "border-emerald-500/45 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300 ring-1 ring-emerald-500/30",
    slate: "border-slate-500/45 bg-slate-500/10 text-slate-700 dark:text-slate-300 ring-1 ring-slate-500/30",
  }[tone];

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={selected}
      className={cn(
        "group inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-left transition-all duration-150",
        selected
          ? activeStyle
          : "border-border/70 bg-card/75 text-foreground hover:border-primary/35 hover:bg-card"
      )}
    >
      <span aria-hidden className={cn("size-2 shrink-0 rounded-full", dot)} />
      <Icon className="size-3.5 shrink-0 opacity-70" strokeWidth={2} />
      <span className="text-xs font-medium">{label}</span>
      <span className="text-sm font-bold tracking-tight tabular-nums">{value}</span>
      {note && (
        <span className="rounded-full bg-violet-500/12 px-1.5 py-px text-[10.5px] font-medium text-violet-700 dark:text-violet-300">
          {note}
        </span>
      )}
    </button>
  );
}
