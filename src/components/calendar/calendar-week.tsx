"use client";

import { useMemo, useRef, useState, type DragEvent, type PointerEvent, type ReactNode } from "react";
import { Mail } from "lucide-react";
import { KIND_BLOCK } from "@/components/schedule/kind-style";
import { useNow } from "@/components/schedule/use-now";
import { clockText, layoutDay, layoutWeek, localKey, minutesOfDay, plusDays, type CalendarEntry } from "@/lib/calendar-entries";
import { cn } from "@/lib/utils";

const HOUR_PX = 44;
const SNAP = 15;
const WEEK_HEAD = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];

type Drag = { key: string; x: number; y: number; col: number; start: number; moved: boolean; toCol: number; toStart: number };

/**
 * 周视图: the week's timed items on a time grid, side by side where they
 * overlap, and everything without a clock time in a 全天 strip above it.
 * Drag a block to another day or time (snaps to 15 minutes); drag a 全天 item
 * to another day; click an empty slot to add one at that time.
 */
export function CalendarWeek({
  monday,
  today,
  now: serverNow,
  entries,
  clashes,
  focusDay,
  onOpen,
  onMove,
  onAdd,
  onDay,
  chip,
  dragOver,
  drop,
  target,
}: {
  monday: string;
  today: string;
  now: number;
  entries: CalendarEntry[];
  clashes: Map<string, string[]>;
  focusDay: string | null;
  onOpen: (entry: CalendarEntry) => void;
  onMove: (entry: CalendarEntry, days: number, minutes: number) => void;
  onAdd: (day: string, time?: string) => void;
  onDay: (day: string) => void;
  /** The board's chip, so 全天 items look and drag the same as on the month. */
  chip: (entry: CalendarEntry, monday: string, bar?: { before: boolean; after: boolean }) => ReactNode;
  dragOver: (event: DragEvent<HTMLDivElement>, monday: string) => void;
  drop: (event: DragEvent<HTMLDivElement>, monday: string) => void;
  target: { start: string; end: string } | null;
}) {
  const now = useNow(serverNow, 60_000);
  const grid = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<Drag | null>(null);
  // When a drag ended: the click some browsers fire right after it must not open the item.
  const draggedAt = useRef(0);
  const days = Array.from({ length: 7 }, (_, col) => plusDays(monday, col));

  const allDay = useMemo(() => layoutWeek(monday, entries.filter((entry) => !entry.timed)), [monday, entries]);
  const timedByDay = useMemo(
    () => days.map((day) => layoutDay(entries.filter((entry) => entry.timed && localKey(new Date(entry.startsAt)) === day))),
    // days is derived from monday
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [monday, entries]
  );
  // 8:00–22:00, widened to whatever is booked earlier or later this week.
  const [startHour, endHour] = useMemo(() => {
    const blocks = timedByDay.flat();
    const first = Math.min(8, ...blocks.map((block) => Math.floor(block.start / 60)));
    const last = Math.max(22, ...blocks.map((block) => Math.ceil(block.end / 60)));
    return [first, Math.min(24, last)];
  }, [timedByDay]);
  const hours = Array.from({ length: endHour - startHour }, (_, index) => startHour + index);
  const top = (minutes: number) => ((minutes - startHour * 60) / 60) * HOUR_PX;

  function slotAt(event: { clientX: number; clientY: number }): { col: number; minutes: number } | null {
    const box = grid.current?.getBoundingClientRect();
    if (!box) return null;
    const col = Math.min(6, Math.max(0, Math.floor(((event.clientX - box.left) / Math.max(box.width, 1)) * 7)));
    const minutes = startHour * 60 + Math.floor((((event.clientY - box.top) / HOUR_PX) * 60) / SNAP) * SNAP;
    return { col, minutes: Math.min(Math.max(minutes, 0), 24 * 60 - SNAP) };
  }

  function pointerDown(event: PointerEvent<HTMLButtonElement>, entry: CalendarEntry, col: number, start: number) {
    if (entry.done || event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    setDrag({ key: entry.key, x: event.clientX, y: event.clientY, col, start, moved: false, toCol: col, toStart: start });
  }

  function pointerMove(event: PointerEvent<HTMLButtonElement>) {
    if (!drag) return;
    const dx = event.clientX - drag.x;
    const dy = event.clientY - drag.y;
    if (!drag.moved && Math.hypot(dx, dy) < 5) return;
    const box = grid.current?.getBoundingClientRect();
    const toCol = box ? Math.min(6, Math.max(0, Math.floor(((event.clientX - box.left) / Math.max(box.width, 1)) * 7))) : drag.col;
    const toStart = Math.min(Math.max(drag.start + Math.round(((dy / HOUR_PX) * 60) / SNAP) * SNAP, 0), 24 * 60 - SNAP);
    setDrag({ ...drag, moved: true, toCol, toStart });
  }

  function pointerUp(event: PointerEvent<HTMLButtonElement>, entry: CalendarEntry) {
    if (!drag) return;
    const { moved, col, toCol, start, toStart } = drag;
    setDrag(null);
    if (!moved) return;
    draggedAt.current = event.timeStamp;
    if (toCol !== col || toStart !== start) onMove(entry, toCol - col, toStart - start);
  }

  const nowKey = localKey(new Date(now));
  const nowMinutes = minutesOfDay(new Date(now).toISOString());

  return (
    <div className="overflow-hidden rounded-xl border border-border/60">
      {/* Day heads */}
      <div className="grid grid-cols-[3.25rem_repeat(7,minmax(0,1fr))] border-b border-border/60 bg-muted/40">
        <div />
        {days.map((day, col) => (
          <button
            key={day}
            type="button"
            onClick={() => onDay(day)}
            aria-label={`看 ${day} 的安排`}
            className={cn(
              "flex items-center justify-center gap-1.5 border-l border-border/40 py-1.5 text-[11.5px] transition-colors hover:bg-muted",
              col >= 5 ? "text-muted-foreground/75" : "text-muted-foreground",
              focusDay === day && "ring-2 ring-inset ring-primary/50"
            )}
          >
            {WEEK_HEAD[col]}
            <span className={cn("grid h-5 min-w-5 place-items-center rounded-full px-1 text-xs font-semibold tabular-nums", day === today ? "bg-primary text-primary-foreground" : "text-foreground")}>
              {Number(day.slice(8, 10))}
            </span>
          </button>
        ))}
      </div>

      {/* 全天: deadlines, windows, 待办 without a time */}
      <div className="grid grid-cols-[3.25rem_minmax(0,1fr)] border-b border-border/60">
        <div className="pt-1.5 pr-2 text-right text-[10.5px] text-muted-foreground">全天</div>
        <div
          data-week={monday}
          className="relative grid min-h-9 grid-cols-7"
          style={{ gridTemplateRows: [...Array.from({ length: allDay.lanes }, () => "auto"), "1fr"].join(" ") }}
          onDragOver={(event) => dragOver(event, monday)}
          onDrop={(event) => drop(event, monday)}
        >
          {days.map((day, col) => {
            const lit = !!target && target.start <= day && day <= target.end;
            return <div key={`bg-${day}`} style={{ gridColumn: col + 1, gridRow: "1 / -1" }} className={cn("border-l border-border/40", day < today && "bg-muted/15", lit && "bg-primary/10 ring-2 ring-inset ring-primary/40")} />;
          })}
          {allDay.spans.map((span) => (
            <div key={`span-${span.entry.key}`} style={{ gridColumn: `${span.from + 1} / ${span.to + 2}`, gridRow: span.lane + 1 }} className={cn("pointer-events-none relative z-[1] py-px", span.before ? "pl-0" : "pl-1", span.after ? "pr-0" : "pr-1")}>
              {chip(span.entry, monday, { before: span.before, after: span.after })}
            </div>
          ))}
          {allDay.days.map((list, col) => (
            <div key={`list-${col}`} style={{ gridColumn: col + 1, gridRow: allDay.lanes + 1 }} className="pointer-events-none relative z-[1] flex min-w-0 flex-col gap-0.5 px-1 py-1">
              {list.map((entry) => <div key={entry.key} className="min-w-0">{chip(entry, monday)}</div>)}
            </div>
          ))}
        </div>
      </div>

      {/* Time grid */}
      <div className="grid grid-cols-[3.25rem_minmax(0,1fr)]">
        <div className="relative" style={{ height: hours.length * HOUR_PX }}>
          {hours.map((hour, index) => (
            <span key={hour} className="absolute right-2 text-[10.5px] leading-none tabular-nums text-muted-foreground" style={{ top: index * HOUR_PX + 4 }}>
              {String(hour).padStart(2, "0")}:00
            </span>
          ))}
        </div>
        <div
          ref={grid}
          className="relative grid grid-cols-7"
          style={{
            height: hours.length * HOUR_PX,
            backgroundImage: `repeating-linear-gradient(to bottom, transparent 0, transparent ${HOUR_PX - 1}px, color-mix(in oklch, var(--foreground) 7%, transparent) ${HOUR_PX - 1}px, color-mix(in oklch, var(--foreground) 7%, transparent) ${HOUR_PX}px)`,
          }}
        >
          {days.map((day, col) => (
            <div
              key={day}
              data-day={day}
              onClick={(event) => {
                if (day < today) return;
                const slot = slotAt(event);
                if (slot) onAdd(day, clockText(slot.minutes));
              }}
              title={day >= today ? "点空白处在这个时间加日程" : undefined}
              className={cn("relative border-l border-border/40", day < today ? "bg-muted/15" : "cursor-copy hover:bg-primary/[0.03]", col >= 5 && day >= today && "bg-muted/[0.06]")}
            >
              {timedByDay[col].map((block) => {
                const { entry } = block;
                const dragging = drag?.key === entry.key && drag.moved;
                const clash = clashes.get(entry.key);
                const height = Math.max(((block.end - block.start) / 60) * HOUR_PX - 2, 20);
                return (
                  <button
                    key={entry.key}
                    type="button"
                    data-entry={entry.key}
                    onPointerDown={(event) => pointerDown(event, entry, col, block.start)}
                    onPointerMove={pointerMove}
                    onPointerUp={(event) => pointerUp(event, entry)}
                    onPointerCancel={() => setDrag(null)}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (draggedAt.current && event.timeStamp - draggedAt.current < 400) return;
                      onOpen(entry);
                    }}
                    title={[`${entry.title}${entry.detail ? `（${entry.detail}）` : ""}`, `${clockText(block.start)}–${clockText(block.end)}`, clash ? `和「${clash.join("」「")}」时间重叠` : "", entry.done ? "" : "拖动可改到别的时间或日子，右键有快捷操作"].filter(Boolean).join("\n")}
                    className={cn(
                      "absolute z-[2] touch-none overflow-hidden rounded-md border-l-[3px] px-1.5 text-left text-[11px] leading-tight shadow-[0_1px_2px_rgba(15,23,42,0.06)] transition-[box-shadow,opacity] hover:shadow-md",
                      entry.done
                        ? "border-l-muted-foreground/35 bg-muted/50 text-muted-foreground/65 line-through decoration-muted-foreground/55 saturate-0 opacity-75 hover:opacity-95 dark:bg-white/[0.04] dark:text-muted-foreground/60"
                        : cn(KIND_BLOCK[entry.look], "cursor-grab active:cursor-grabbing"),
                      clash && !entry.done && "ring-2 ring-rose-500/70",
                      dragging && "opacity-30"
                    )}
                    style={{ top: top(block.start) + 1, height, paddingBlock: height < 34 ? 2 : 4, left: `calc(${(block.col / block.cols) * 100}% + 2px)`, width: `calc(${100 / block.cols}% - 4px)` }}
                  >
                    <span className="flex min-w-0 items-center gap-1">
                      <span className="shrink-0 font-semibold tabular-nums">{clockText(block.start)}</span>
                      {height < 34 && <span className="min-w-0 truncate font-medium">{entry.title}</span>}
                      {entry.mail && <Mail aria-label="来自邮件" className="size-2.5 shrink-0 opacity-60" />}
                      {clash && !entry.done && <span className="ml-auto shrink-0 rounded bg-rose-500 px-1 text-[9.5px] leading-[14px] font-bold text-white">撞</span>}
                    </span>
                    {height >= 34 && <span className="block truncate font-medium">{entry.title}</span>}
                    {height > 52 && entry.detail && <span className="block truncate opacity-70">{entry.detail}</span>}
                  </button>
                );
              })}

              {/* Where a dragged block would land */}
              {drag?.moved && drag.toCol === col && (() => {
                const block = timedByDay[drag.col].find((candidate) => candidate.entry.key === drag.key);
                if (!block) return null;
                const length = block.end - block.start;
                return (
                  <div
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-x-0.5 z-[3] rounded-md border-2 border-dashed border-primary bg-primary/10 px-1.5 py-1 text-[11px] font-semibold text-primary tabular-nums"
                    style={{ top: top(drag.toStart) + 1, height: Math.max((length / 60) * HOUR_PX - 2, 20) }}
                  >
                    {clockText(drag.toStart)}–{clockText(Math.min(drag.toStart + length, 24 * 60))}
                  </div>
                );
              })()}

              {day === nowKey && nowMinutes >= startHour * 60 && nowMinutes <= endHour * 60 && (
                <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 z-[4] flex items-center" style={{ top: top(nowMinutes) }}>
                  <span className="-ml-1 size-2 rounded-full bg-rose-500" />
                  <span className="h-px flex-1 bg-rose-500" />
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

/** Week title: 「12月8日 – 14日」 or across months 「12月29日 – 1月4日」. */
export function weekTitle(monday: string): string {
  const sunday = plusDays(monday, 6);
  const short = (key: string) => `${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日`;
  return monday.slice(5, 7) === sunday.slice(5, 7) ? `${short(monday)} – ${Number(sunday.slice(8, 10))}日` : `${short(monday)} – ${short(sunday)}`;
}
