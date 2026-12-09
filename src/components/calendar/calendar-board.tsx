"use client";

import { useMemo, useState, type DragEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarDays, CheckCircle2, ChevronLeft, ChevronRight, ExternalLink, Mail, Plus, Undo2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AddScheduleDialog, type ScheduleApplication } from "@/components/calendar/add-schedule-dialog";
import { QuickDateDialog } from "@/components/calendar/quick-date-dialog";
import { EditScheduleDialog } from "@/components/schedule/edit-schedule-dialog";
import { KIND_STYLE } from "@/components/schedule/kind-style";
import { dayLabel, SCHEDULE_KIND_LABELS, type ScheduleItem } from "@/lib/interview-schedule";
import {
  daysBetween,
  dayTitle,
  entriesOn,
  entryDays,
  entryWhen,
  layoutWeek,
  localKey,
  monthOf,
  monthWeeks,
  plusDays,
  plusMonths,
  shiftEntry,
  type CalendarEntry,
} from "@/lib/calendar-entries";
import { shiftCalendarEntry } from "@/lib/actions/calendar-smart";
import { setEventCompleted, setStepCompleted } from "@/lib/actions/schedule";
import { toggleTaskDone } from "@/lib/actions/personal-tasks";
import { cn } from "@/lib/utils";

const WEEK_HEAD = ["一", "二", "三", "四", "五", "六", "日"];
/** Chips listed in one day before 「还有 N 项」. */
const DAY_LIMIT = 3;
const pad = (value: number) => String(value).padStart(2, "0");

/** 「12月12日 周五 14:00」 for where a moved item landed. */
function landedText(startsAt: string, hasTime: boolean): string {
  if (!hasTime) return dayTitle(startsAt.slice(0, 10));
  const at = new Date(startsAt);
  return `${dayTitle(localKey(at))} ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

const canComplete = (entry: CalendarEntry) => entry.kind === "stage" || entry.kind === "event" || entry.kind === "task";

/**
 * 日历表: a month at a glance. Drag an item to another day to move it (with
 * 撤销), click it to change its time, link or title right here, click a day
 * to see it whole or add to it. Below it, 近期事项 lists what is coming up.
 */
export function CalendarBoard({ entries, now, scheduleApps }: { entries: CalendarEntry[]; now: number; scheduleApps: ScheduleApplication[] }) {
  const router = useRouter();
  const today = localKey(new Date(now));
  const [month, setMonth] = useState(() => monthOf(today));
  // Moves on their way to the server, drawn at once; a fresh list from the server replaces them.
  const [moves, setMoves] = useState<{ base: CalendarEntry[]; shift: Record<string, number> }>({ base: entries, shift: {} });
  const shift = useMemo(() => (moves.base === entries ? moves.shift : {}), [moves, entries]);
  const shown = useMemo(() => entries.map((entry) => (shift[entry.key] ? shiftEntry(entry, shift[entry.key]) : entry)), [entries, shift]);
  const [drag, setDrag] = useState<{ key: string; grab: string } | null>(null);
  const [over, setOver] = useState<string | null>(null);
  const [editing, setEditing] = useState<ScheduleItem | null>(null);
  const [quick, setQuick] = useState<CalendarEntry | null>(null);
  const [day, setDay] = useState<string | null>(null);
  const [adding, setAdding] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [showDone, setShowDone] = useState(false);

  const weeks = useMemo(() => monthWeeks(month).map((monday) => ({ monday, ...layoutWeek(monday, shown) })), [month, shown]);

  // Where the dragged item would land: every day it would cover lights up.
  const target = useMemo(() => {
    if (!drag || !over) return null;
    const entry = shown.find((candidate) => candidate.key === drag.key);
    if (!entry) return null;
    return entryDays(shiftEntry(entry, daysBetween(drag.grab, over)));
  }, [drag, over, shown]);

  function open(entry: CalendarEntry) {
    setDay(null);
    if (entry.item) setEditing(entry.item);
    else if (entry.kind === "task" || entry.kind === "position" || entry.kind === "contact") setQuick(entry);
    else if (entry.href) router.push(entry.href);
  }

  function setShift(key: string, by: number) {
    setMoves((previous) => {
      const current = previous.base === entries ? previous.shift : {};
      const total = (current[key] ?? 0) + by;
      const next = { ...current };
      if (total) next[key] = total;
      else delete next[key];
      return { base: entries, shift: next };
    });
  }

  async function move(entry: CalendarEntry, days: number) {
    setShift(entry.key, days);
    const result = await shiftCalendarEntry({ kind: entry.kind, id: entry.id, days }).catch(() => null);
    if (!result?.ok) {
      setShift(entry.key, -days);
      toast.error(result?.message ?? "没改成，请重试");
      return;
    }
    toast.success(`已把「${result.data.label}」改到 ${landedText(result.data.startsAt, result.data.hasTime)}`, {
      duration: 8000,
      action: { label: "撤销", onClick: () => void undo(entry, days, result.data.source) },
    });
    router.refresh();
  }

  async function undo(entry: CalendarEntry, days: number, source: "email" | null) {
    const result = await shiftCalendarEntry({ kind: entry.kind, id: entry.id, days: -days, source }).catch(() => null);
    if (!result?.ok) return void toast.error(result?.message ?? "撤销失败，请重试");
    toast.success("已撤销，改回原来的日子");
    router.refresh();
  }

  async function toggleDone(entry: CalendarEntry) {
    const done = !entry.done;
    setBusy(entry.key);
    try {
      if (entry.kind === "task") await toggleTaskDone(entry.id, done);
      else {
        const result = entry.kind === "event" ? await setEventCompleted(entry.id, done) : await setStepCompleted(entry.id, done);
        if (!result.ok) return void toast.error(result.message);
      }
      toast.success(done ? "已完成" : "已恢复为未完成");
      router.refresh();
    } catch {
      toast.error("更新状态失败，请重试");
    } finally {
      setBusy(null);
    }
  }

  // ---- dragging ----

  function columnKey(event: DragEvent<HTMLElement>, row: Element, monday: string): string {
    const rect = row.getBoundingClientRect();
    const col = Math.min(6, Math.max(0, Math.floor(((event.clientX - rect.left) / Math.max(rect.width, 1)) * 7)));
    return plusDays(monday, col);
  }

  function startDrag(event: DragEvent<HTMLElement>, entry: CalendarEntry, monday: string) {
    const row = event.currentTarget.closest("[data-week]");
    if (!row) return;
    event.dataTransfer.effectAllowed = "move";
    event.dataTransfer.setData("text/plain", entry.title);
    setDrag({ key: entry.key, grab: columnKey(event, row, monday) });
  }

  function endDrag() {
    setDrag(null);
    setOver(null);
  }

  function dragOver(event: DragEvent<HTMLDivElement>, monday: string) {
    if (!drag) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = "move";
    const key = columnKey(event, event.currentTarget, monday);
    if (key !== over) setOver(key);
  }

  function drop(event: DragEvent<HTMLDivElement>, monday: string) {
    if (!drag) return;
    event.preventDefault();
    const key = columnKey(event, event.currentTarget, monday);
    const entry = shown.find((candidate) => candidate.key === drag.key);
    const days = daysBetween(drag.grab, key);
    endDrag();
    if (entry && days) void move(entry, days);
  }

  // ---- drawing ----

  function chipTitle(entry: CalendarEntry, movable: boolean): string {
    return [
      `${entry.title}${entry.detail ? `（${entry.detail}）` : ""}`,
      entryWhen(entry),
      entry.mail ? `来自邮件：${entry.mail.subject || "（无主题）"}` : "",
      movable ? "拖到别的日子可改期，点一下可改时间" : "点一下打开",
    ].filter(Boolean).join("\n");
  }

  function chip(entry: CalendarEntry, monday: string, bar?: { before: boolean; after: boolean }) {
    const movable = !entry.done;
    const at = entry.timed ? new Date(entry.startsAt) : null;
    return (
      <button
        type="button"
        draggable={movable}
        onDragStart={(event) => startDrag(event, entry, monday)}
        onDragEnd={endDrag}
        onClick={(event) => {
          event.stopPropagation();
          open(entry);
        }}
        title={chipTitle(entry, movable)}
        className={cn(
          "pointer-events-auto flex w-full min-w-0 items-center gap-1 px-1.5 py-[3px] text-left text-[11px] leading-4 transition-[opacity,box-shadow] hover:shadow-sm hover:ring-1 hover:ring-foreground/10",
          KIND_STYLE[entry.look],
          bar ? cn(bar.before ? "rounded-l-none" : "rounded-l-md", bar.after ? "rounded-r-none" : "rounded-r-md") : "rounded-md",
          entry.done && "line-through opacity-50",
          drag?.key === entry.key && "opacity-40",
          movable && "cursor-grab active:cursor-grabbing"
        )}
      >
        {bar?.before && <span aria-hidden className="shrink-0 opacity-60">‹</span>}
        {at && <span className="shrink-0 font-semibold tabular-nums">{pad(at.getHours())}:{pad(at.getMinutes())}</span>}
        <span className="min-w-0 flex-1 truncate">{entry.title}</span>
        {entry.mail && <Mail aria-label="来自邮件" className="size-2.5 shrink-0 opacity-50" />}
        {bar && !bar.after && <span className="shrink-0 text-[10px] opacity-70">截止</span>}
        {bar?.after && <span aria-hidden className="shrink-0 opacity-60">›</span>}
      </button>
    );
  }

  const [year, monthNumber] = month.split("-").map(Number);
  const dayEntries = day ? entriesOn(day, shown) : [];

  // ---- 近期事项 ----
  const upcoming = useMemo(
    () =>
      shown
        .filter((entry) => entryDays(entry).end >= today)
        .sort((a, b) => entryDays(a).start.localeCompare(entryDays(b).start) || a.startsAt.localeCompare(b.startsAt)),
    [shown, today]
  );
  const openItems = upcoming.filter((entry) => !entry.done);
  const doneItems = upcoming.filter((entry) => entry.done);
  const groups: { key: string; label: string; items: CalendarEntry[] }[] = [];
  for (const entry of openItems) {
    const { start } = entryDays(entry);
    // A window already open stays under today until it closes.
    const key = start < today ? today : start;
    const group = groups.find((candidate) => candidate.key === key);
    if (group) group.items.push(entry);
    else {
      const label = dayLabel(key, now);
      const named = label.day.startsWith("周") || ["今天", "明天", "后天", "昨天"].includes(label.day);
      groups.push({ key, label: `${label.day}${named ? ` · ${label.date}` : ""}`, items: [entry] });
    }
  }
  groups.sort((a, b) => a.key.localeCompare(b.key));

  function row(entry: CalendarEntry) {
    return (
      <li key={entry.key} className={cn("flex items-center gap-2 rounded-xl border border-border/60 bg-background/55 px-3 py-2 text-sm transition-colors hover:bg-muted/60", entry.done && "opacity-60")}>
        <button type="button" onClick={() => open(entry)} className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left" title="点一下修改">
          <span className="flex min-w-0 items-center gap-2">
            {entry.look !== "event" && <span className={cn("shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold", KIND_STYLE[entry.look])}>{SCHEDULE_KIND_LABELS[entry.look]}</span>}
            <span className={cn("min-w-0 [overflow-wrap:anywhere]", entry.done && "line-through")}>
              {entry.title}
              {entry.detail && <span className="text-muted-foreground">（{entry.detail}）</span>}
            </span>
            {entry.mail && <Mail aria-label="来自邮件" className="size-3 shrink-0 text-muted-foreground/70" />}
          </span>
          <span className="shrink-0 pl-2 text-xs tabular-nums text-muted-foreground">
            {entry.timed ? `${dayTitle(entryDays(entry).start)} ${entryWhen(entry)}` : entryDays(entry).start === entryDays(entry).end ? dayTitle(entryDays(entry).start) : entryWhen(entry)}
          </span>
        </button>
        {entry.href && (
          <Link href={entry.href} className="shrink-0 rounded-md p-1 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={`打开：${entry.title}`} title="打开所在页面">
            <ExternalLink className="size-3.5" />
          </Link>
        )}
        {canComplete(entry) && (
          <Button type="button" size="sm" variant="ghost" className="h-7 shrink-0 gap-1 px-2 text-xs text-muted-foreground" disabled={busy === entry.key} onClick={() => void toggleDone(entry)} aria-label={`${entry.done ? "撤销完成" : "标为已完成"}：${entry.title}`}>
            {entry.done ? <Undo2 className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
            {entry.done ? "撤销" : "已完成"}
          </Button>
        )}
      </li>
    );
  }

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-3 pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-1.5">
              <p className="min-w-[7.5rem] text-lg font-semibold tracking-tight tabular-nums">{year}年{monthNumber}月</p>
              <Button size="icon-sm" variant="ghost" aria-label="上个月" onClick={() => setMonth(plusMonths(month, -1))}><ChevronLeft /></Button>
              <Button size="icon-sm" variant="ghost" aria-label="下个月" onClick={() => setMonth(plusMonths(month, 1))}><ChevronRight /></Button>
              {month !== monthOf(today) && <Button size="sm" variant="outline" onClick={() => setMonth(monthOf(today))}>回到本月</Button>}
            </div>
            <p className="text-xs text-muted-foreground">拖动卡片到别的日子就能改期（可撤销）· 点卡片直接改时间 · 点空白处看这天或加日程</p>
          </div>

          <div className="overflow-hidden rounded-xl border border-border/60" onDragLeave={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(null); }}>
            <div className="grid grid-cols-7 border-b border-border/60 bg-muted/40 text-center text-[11px] font-medium text-muted-foreground">
              {WEEK_HEAD.map((name, index) => <div key={name} className={cn("py-1.5", index >= 5 && "text-muted-foreground/70")}>周{name}</div>)}
            </div>
            {weeks.map(({ monday, spans, lanes, days }) => (
              <div
                key={monday}
                data-week={monday}
                className="relative grid grid-cols-7 border-b border-border/50 last:border-b-0"
                // Day numbers, one row per lane of windows, then the day's own items (repeat(0, …) would be invalid CSS).
                style={{ gridTemplateRows: ["auto", ...Array.from({ length: lanes }, () => "auto"), "1fr"].join(" ") }}
                onDragOver={(event) => dragOver(event, monday)}
                onDrop={(event) => drop(event, monday)}
              >
                {days.map((_, col) => {
                  const key = plusDays(monday, col);
                  const inMonth = monthOf(key) === month;
                  const lit = !!target && target.start <= key && key <= target.end;
                  const hasAny = entriesOn(key, shown).length > 0;
                  return (
                    <div
                      key={`bg-${key}`}
                      style={{ gridColumn: col + 1, gridRow: "1 / -1" }}
                      onClick={() => (hasAny ? setDay(key) : key >= today ? setAdding(key) : undefined)}
                      className={cn(
                        "min-h-[7.25rem] cursor-pointer border-r border-border/40 transition-colors last:border-r-0 hover:bg-muted/40",
                        !inMonth ? "bg-muted/30" : key < today ? "bg-muted/15" : col >= 5 && "bg-muted/[0.08]",
                        lit && "bg-primary/10 ring-2 ring-inset ring-primary/40"
                      )}
                    />
                  );
                })}
                {days.map((_, col) => {
                  const key = plusDays(monday, col);
                  const inMonth = monthOf(key) === month;
                  const dayNumber = Number(key.slice(8, 10));
                  return (
                    <div key={`head-${key}`} style={{ gridColumn: col + 1, gridRow: 1 }} className="group pointer-events-none relative z-[1] flex items-center justify-between px-1.5 pb-0.5 pt-1">
                      <button
                        type="button"
                        onClick={() => setDay(key)}
                        aria-label={`看 ${dayTitle(key)} 的安排`}
                        className={cn(
                          "pointer-events-auto flex h-5 min-w-5 items-center justify-center rounded-full px-1 text-xs tabular-nums hover:bg-muted",
                          key === today ? "bg-primary font-semibold text-primary-foreground hover:bg-primary/90" : inMonth ? "text-foreground" : "text-muted-foreground/60"
                        )}
                      >
                        {dayNumber === 1 ? `${Number(key.slice(5, 7))}月${dayNumber}日` : dayNumber}
                      </button>
                      {key >= today && (
                        <button
                          type="button"
                          onClick={() => setAdding(key)}
                          aria-label={`在 ${dayTitle(key)} 加日程`}
                          title="这天加日程"
                          className="pointer-events-auto rounded p-0.5 text-muted-foreground opacity-0 transition-opacity hover:bg-muted hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
                {spans.map((span) => (
                  <div key={`span-${span.entry.key}`} style={{ gridColumn: `${span.from + 1} / ${span.to + 2}`, gridRow: span.lane + 2 }} className={cn("pointer-events-none relative z-[1] py-px", span.before ? "pl-0" : "pl-1", span.after ? "pr-0" : "pr-1")}>
                    {chip(span.entry, monday, { before: span.before, after: span.after })}
                  </div>
                ))}
                {days.map((list, col) => {
                  const key = plusDays(monday, col);
                  const visible = list.length > DAY_LIMIT ? list.slice(0, DAY_LIMIT - 1) : list;
                  const hidden = list.length - visible.length;
                  return (
                    <div key={`list-${key}`} style={{ gridColumn: col + 1, gridRow: lanes + 2 }} className="pointer-events-none relative z-[1] flex min-w-0 flex-col gap-0.5 px-1 pb-1.5 pt-px">
                      {visible.map((entry) => <div key={entry.key} className="min-w-0">{chip(entry, monday)}</div>)}
                      {hidden > 0 && (
                        <button type="button" onClick={() => setDay(key)} className="pointer-events-auto rounded px-1.5 text-left text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground">
                          还有 {hidden} 项
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-3 pt-6">
          <div>
            <p className="text-base font-semibold tracking-tight">近期事项</p>
            <p className="mt-0.5 text-xs text-muted-foreground">今天起 {openItems.length} 项{doneItems.length ? ` · 已完成 ${doneItems.length}` : ""} · 点一项就能改时间</p>
          </div>
          {openItems.length === 0 && doneItems.length === 0 ? (
            <div className="flex flex-col items-center gap-2 py-10 text-center text-muted-foreground">
              <CalendarDays className="size-8 text-muted-foreground/50" />
              <span className="text-sm">暂无即将到来的安排</span>
            </div>
          ) : (
            <div className="space-y-3">
              {groups.map((group) => (
                <div key={group.key}>
                  <p className="mb-1.5 text-xs font-semibold tracking-wide text-muted-foreground">{group.label}</p>
                  <ul className="space-y-1.5">{group.items.map(row)}</ul>
                </div>
              ))}
              {doneItems.length > 0 && (
                <div>
                  <button type="button" className="text-xs font-medium text-muted-foreground hover:text-foreground" onClick={() => setShowDone((value) => !value)}>
                    {showDone ? "收起已完成" : `已完成 ${doneItems.length} 项`}
                  </button>
                  {showDone && <ul className="mt-1.5 space-y-1.5">{doneItems.map(row)}</ul>}
                </div>
              )}
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={!!day} onOpenChange={(next) => { if (!next) setDay(null); }}>
        {day && (
          <DialogContent className="sm:max-w-lg [&>*]:min-w-0">
            <DialogHeader>
              <DialogTitle>{dayTitle(day)}</DialogTitle>
              <DialogDescription>{dayEntries.length ? `${dayEntries.length} 项安排，点一项就能改时间` : "这天没有安排"}</DialogDescription>
            </DialogHeader>
            {dayEntries.length > 0 && <ul className="max-h-[55vh] space-y-1.5 overflow-y-auto">{dayEntries.map(row)}</ul>}
            <DialogFooter>
              <Button variant="outline" onClick={() => setDay(null)}>关闭</Button>
              <Button onClick={() => { setAdding(day); setDay(null); }}><Plus />这天加日程</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <EditScheduleDialog item={editing} applications={scheduleApps} onClose={() => setEditing(null)} />
      <QuickDateDialog entry={quick} onClose={() => setQuick(null)} />
      {adding && <AddScheduleDialog key={adding} applications={scheduleApps} defaultDate={adding} open onOpenChange={(next) => { if (!next) setAdding(null); }} />}
    </div>
  );
}
