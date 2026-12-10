"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, Filter, Pencil, RefreshCw, ScanSearch, Search, Trash2, Undo2, Wand2 } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { MailEventDialog } from "@/components/dashboard/mail-event-dialog";
import { EditScheduleDialog } from "@/components/schedule/edit-schedule-dialog";
import { MailSourcePanel } from "@/components/schedule/mail-source-panel";
import { MailRuleDialog } from "@/components/calendar/mail-rule-dialog";
import { deleteMailRule } from "@/lib/actions/calendar-smart";
import { undoMailSchedule } from "@/lib/actions/schedule";
import { rereadMailSchedules, rereadOneMail } from "@/lib/actions/mail-reread";
import { absoluteWhen, clock, type ScheduleItem } from "@/lib/interview-schedule";
import { MAIL_LOG_GROUP } from "@/lib/mail-log-status";
import { MAIL_RULE_ACTION_LABELS, MAIL_RULE_FIELD_LABELS, type MailRule } from "@/lib/mail-rules";
import type { MailLogRow } from "@/lib/mail-log";
import { localKey } from "@/lib/calendar-entries";
import { cn } from "@/lib/utils";

type MoveTarget = { id: string; companyName: string; title: string; aliases?: string[] };
type Group = "all" | "in" | "todo" | "out";

const GROUP_LABEL: Record<Exclude<Group, "all">, string> = { in: "进了日历", todo: "等你处理", out: "没进日历" };
const GROUP_STYLE: Record<Exclude<Group, "all">, string> = {
  in: "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
  todo: "bg-amber-500/14 text-amber-800 dark:text-amber-200",
  out: "bg-slate-500/12 text-slate-600 dark:text-slate-300",
};

/** Mail about something with a time of its own (an 投递确认 has none to find). */
const SCHEDULED_MAIL = /面试|笔试|测评|考试|机试|宣讲|双选会|interview|assessment|exam/i;

/** The day 「在日历里看」 opens: where the item is now (it may have been moved since), else what the mail said. */
function calendarDay(row: MailLogRow): string | null {
  const at = row.item ?? (row.time ? { startsAt: row.time.startsAt, hasTime: row.time.hasTime } : null);
  if (!at) return null;
  return at.hasTime ? localKey(new Date(at.startsAt)) : at.startsAt.slice(0, 10);
}

function when(time: NonNullable<MailLogRow["time"]>): string {
  if (time.hasTime) return `${absoluteWhen(time.startsAt, true)}${time.endsAt ? `–${clock(new Date(time.endsAt))}` : ""}`;
  const start = time.startsAt.slice(0, 10);
  const end = time.endsAt ? time.endsAt.slice(0, 10) : start;
  const day = (key: string) => `${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日`;
  return end > start ? `${day(start)}–${day(end)}` : `${day(start)} 截止`;
}

/**
 * Every job-search mail read lately and what came of it — so when the reader
 * gets one wrong, the applicant can see why and fix it: change the time it
 * wrote, undo it, add what it left out, or set a rule for next time.
 */
export function MailLogView({ rows, rules, applications }: { rows: MailLogRow[]; rules: MailRule[]; applications: MoveTarget[] }) {
  const router = useRouter();
  const [group, setGroup] = useState<Group>("all");
  const [query, setQuery] = useState("");
  const [opened, setOpened] = useState<string | null>(null);
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [rereading, setRereading] = useState(false);

  const counts = useMemo(() => {
    const result = { all: rows.length, in: 0, todo: 0, out: 0 };
    for (const row of rows) result[MAIL_LOG_GROUP[row.status]] += 1;
    return result;
  }, [rows]);
  const shown = useMemo(() => {
    const term = query.trim().toLowerCase();
    return rows.filter((row) => (group === "all" || MAIL_LOG_GROUP[row.status] === group) && (!term || `${row.company ?? ""} ${row.type} ${row.subject} ${row.from} ${row.summary}`.toLowerCase().includes(term)));
  }, [rows, group, query]);

  async function undo(row: MailLogRow) {
    setBusy(row.taskId);
    try {
      const result = await undoMailSchedule(row.taskId);
      if (!result.ok) return void toast.error(result.message);
      toast.success(result.data.kept ? "已撤销；你后来改过的部分保留了" : "已撤销，日历和投递恢复原样");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function removeRule(rule: MailRule) {
    setBusy(rule.id);
    try {
      const result = await deleteMailRule(rule.id);
      if (!result.ok) return void toast.error(result.message);
      toast.success(`已删掉规则「${rule.text}」，以后的邮件不再按它处理`);
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function rereadOne(row: MailLogRow) {
    setBusy(row.taskId);
    try {
      const result = await rereadOneMail(row.taskId);
      if (!result.ok) return void toast.error(result.message);
      const { eligible, checked, filled, scheduled, failures } = result.data;
      if (failures.length) toast.error(failures.join("；"));
      else if (!eligible) toast.message("这封已经处理过（有时间、进了日历或待办已完成），不用重新识别");
      else if (!checked) toast.error("邮箱里没找到这封邮件，可能已经删掉或移到了别的文件夹");
      else if (!filled) toast.message("还是没读到明确的时间。约好之后点「加入日历…」自己填上就行");
      else toast.success(scheduled ? "读到时间了，已写进日历" : "读到时间了，核对一下再点「加入日历…」");
      router.refresh();
    } finally {
      setBusy(null);
    }
  }

  async function reread() {
    setRereading(true);
    try {
      const result = await rereadMailSchedules();
      if (!result.ok) return void toast.error(result.message);
      const { checked, filled, scheduled, failures } = result.data;
      if (failures.length) toast.error(failures.join("；"));
      else if (!checked) toast.message("没有需要重新读的邮件");
      else if (!filled) toast.message(`重新读了 ${checked} 封邮件，没有找到更多明确的时间`);
      else toast.success(`重新读了 ${checked} 封邮件，补出 ${filled} 个时间${scheduled ? `，${scheduled} 个已写进日历` : ""}`);
      router.refresh();
    } finally {
      setRereading(false);
    }
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <p className="flex items-center gap-1.5 text-base font-semibold tracking-tight"><Filter className="size-4 text-muted-foreground" />我的邮件规则</p>
              <p className="mt-0.5 text-xs text-muted-foreground">读邮件时先看这些规则：哪些邮件不用读，哪些只记待办、不自动进日历。</p>
            </div>
            <div className="flex gap-1.5">
              <Button size="sm" variant="outline" disabled={rereading} onClick={() => void reread()} title="对还没进日历的邮件，按现在的规则和识别再读一遍">
                <RefreshCw className={cn(rereading && "animate-spin")} />
                {rereading ? "正在读…" : "重新读一遍邮件"}
              </Button>
              <MailRuleDialog trigger={<Button size="sm"><Wand2 />新建规则</Button>} />
            </div>
          </div>
          {rules.length === 0 ? (
            <p className="rounded-xl border border-dashed border-border/70 px-3 py-3 text-xs text-muted-foreground">还没有规则。在下面某封邮件上点「以后这类邮件…」，会帮你填好关键字。</p>
          ) : (
            <ul className="space-y-1.5">
              {rules.map((rule) => (
                <li key={rule.id} className="flex items-center justify-between gap-2 rounded-xl border border-border/60 bg-background/55 px-3 py-1.5 text-sm">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="text-muted-foreground">{MAIL_RULE_FIELD_LABELS[rule.field]}</span>
                    <span className="font-medium">「{rule.text}」</span>
                    <span className="text-muted-foreground"> → {MAIL_RULE_ACTION_LABELS[rule.action]}</span>
                  </span>
                  <Button size="sm" variant="ghost" className="h-7 shrink-0 px-2 text-xs text-muted-foreground hover:text-destructive" disabled={busy === rule.id} onClick={() => void removeRule(rule)} aria-label={`删掉规则：${rule.text}`}>
                    <Trash2 className="size-3.5" />删掉
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="按结果筛选">
              {(["all", "todo", "in", "out"] as Group[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  aria-selected={group === key}
                  onClick={() => setGroup(key)}
                  className={cn("rounded-full border px-2.5 py-1 text-xs font-medium transition-colors", group === key ? "border-primary/50 bg-primary/10 text-foreground" : "border-border/70 text-muted-foreground hover:text-foreground")}
                >
                  {key === "all" ? "全部" : GROUP_LABEL[key]} {counts[key]}
                </button>
              ))}
            </div>
            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜公司、主题、发件人" className="h-8 pl-8" aria-label="搜索邮件记录" />
            </div>
          </div>

          {shown.length === 0 ? (
            <p className="py-10 text-center text-sm text-muted-foreground">{rows.length ? "没有符合条件的邮件" : "最近 60 天还没有读到求职邮件。到「设置 → 邮箱」连上邮箱后，读到的每封都会记在这里。"}</p>
          ) : (
            <ul className="space-y-2">
              {shown.map((row) => {
                const kind = MAIL_LOG_GROUP[row.status];
                const received = new Date(row.receivedAt);
                const day = row.onCalendar ? calendarDay(row) : null;
                return (
                  <li key={row.taskId} className="space-y-2 rounded-xl border border-border/60 bg-background/55 px-3 py-2.5">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0 flex-1 space-y-0.5">
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                          <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold", GROUP_STYLE[kind])}>{row.label}</span>
                          <span className="font-medium [overflow-wrap:anywhere]">{[row.company, row.type].filter(Boolean).join(" · ")}</span>
                          <span className="text-xs tabular-nums text-muted-foreground">{received.getMonth() + 1}月{received.getDate()}日 {clock(received)} 读到</span>
                        </p>
                        {(row.subject || row.from) && (
                          <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">《{row.subject || "（无主题）"}》{row.from ? ` · ${row.from}` : ""}</p>
                        )}
                        <p className="text-xs [overflow-wrap:anywhere]">
                          <span className="text-muted-foreground">读到的时间：</span>
                          {row.time ? <span className="font-medium">{when(row.time)}</span> : <span className="text-muted-foreground">没有</span>}
                          {row.evidence && <span className="text-muted-foreground">（按「{row.evidence.length > 60 ? `${row.evidence.slice(0, 60)}…` : row.evidence}」）</span>}
                        </p>
                        <p className="text-xs text-muted-foreground">{row.why}</p>
                      </div>
                      <div className="flex shrink-0 flex-wrap items-center justify-end gap-1.5">
                        {row.item && (
                          <Button size="sm" variant="outline" onClick={() => setEditing(row.item)}>
                            <Pencil />改时间
                          </Button>
                        )}
                        {day && (
                          <Link href={`/calendar?date=${day}`} className={buttonVariants({ size: "sm", variant: "ghost" })} title="打开日历，定位到这一天">
                            <CalendarDays />在日历里看
                          </Link>
                        )}
                        {row.canUndo && (
                          <Button size="sm" variant="ghost" disabled={busy === row.taskId} onClick={() => void undo(row)}>
                            <Undo2 />撤销
                          </Button>
                        )}
                        {!row.time && (row.status === "no-time" || (row.status === "todo" && SCHEDULED_MAIL.test(`${row.type} ${row.subject}`))) && (
                          <Button size="sm" variant="ghost" disabled={busy === row.taskId} onClick={() => void rereadOne(row)} title="从邮箱重新取这封邮件，按现在的识别再读一遍时间">
                            <ScanSearch className={cn(busy === row.taskId && "animate-pulse")} />重新识别
                          </Button>
                        )}
                        {row.canAdd && <MailEventDialog taskId={row.taskId} initial={row.draft} label="加入日历…" variant="outline" onSaved={() => router.refresh()} />}
                        <Button size="sm" variant="ghost" onClick={() => setOpened((current) => (current === row.taskId ? null : row.taskId))}>
                          {opened === row.taskId ? "收起" : "看原邮件"}
                        </Button>
                        <MailRuleDialog suggestion={row.suggestion} trigger={<Button size="sm" variant="ghost" className="text-muted-foreground">以后这类邮件…</Button>} />
                      </div>
                    </div>
                    {opened === row.taskId && <MailSourcePanel compact autoLoad source={{ taskId: row.taskId, subject: row.subject, from: row.from, receivedAt: row.receivedAt, evidence: row.evidence }} />}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <EditScheduleDialog item={editing} applications={applications} onClose={() => setEditing(null)} />
    </div>
  );
}
