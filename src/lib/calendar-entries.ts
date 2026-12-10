import type { ScheduleItem, ScheduleKind } from "@/lib/interview-schedule";

/**
 * 日历表's items and how they sit on a month grid. Pure and client-safe: the
 * page builds the entries on the server, the board lays them out and moves
 * them in the browser.
 *
 * Times follow the rest of the app: a timed value is an exact instant shown
 * in this machine's zone; a date-only value (a deadline, a 笔试 window) is the
 * UTC midnight of its day, so its day never shifts with a timezone.
 */

/** The mail an item was read from (when it was read, the sentence the time came from), for 「看原邮件」. */
export type MailSource = NonNullable<ScheduleItem["mailSource"]>;

export type EntryKind = "stage" | "event" | "task" | "position" | "contact";

export type CalendarEntry = {
  /** `${kind}:${id}`. */
  key: string;
  /** What the item is in the database, and its id there (drag / edit / 完成). */
  kind: EntryKind;
  id: string;
  /** Color: 面试 / 笔试 / 截止 / 日程. */
  look: ScheduleKind;
  /** Short, for a chip: 「某公司 · 一面」. */
  title: string;
  /** The job, or what kind of item this is, for the list and the tooltip. */
  detail: string | null;
  startsAt: string;
  /** Timed: when it ends (same day). Date-only: the last day of a window. */
  endsAt: string | null;
  timed: boolean;
  done: boolean;
  /** 打开: the 投递, 岗位池, 人脉… */
  href: string | null;
  /** Stage rows and calendar items open the full edit dialog. */
  item: ScheduleItem | null;
  mail: MailSource | null;
};

const DAY = 86_400_000;
const pad = (value: number) => String(value).padStart(2, "0");

/** YYYY-MM-DD of an instant in this machine's zone. */
export function localKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** Days are counted in UTC fields, so no DST change gets in the way. */
export function plusDays(key: string, days: number): string {
  return new Date(Date.parse(`${key}T00:00:00.000Z`) + days * DAY).toISOString().slice(0, 10);
}

/** Whole days from `from` to `to` (both YYYY-MM-DD). */
export function daysBetween(from: string, to: string): number {
  return Math.round((Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / DAY);
}

/** 0 = Monday … 6 = Sunday. */
export function weekdayIndex(key: string): number {
  return (new Date(`${key}T00:00:00.000Z`).getUTCDay() + 6) % 7;
}

/** The first and the last day an entry covers. */
export function entryDays(entry: Pick<CalendarEntry, "startsAt" | "endsAt" | "timed">): { start: string; end: string } {
  if (entry.timed) {
    const start = localKey(new Date(entry.startsAt));
    return { start, end: start };
  }
  const start = entry.startsAt.slice(0, 10);
  const last = entry.endsAt ? entry.endsAt.slice(0, 10) : start;
  return { start, end: last > start ? last : start };
}

/**
 * The entry `days` later, the way the server moves it: a timed one keeps its
 * wall-clock time, a window keeps its length.
 */
export function shiftEntry<T extends Pick<CalendarEntry, "startsAt" | "endsAt" | "timed">>(entry: T, days: number): T {
  if (!days) return entry;
  if (entry.timed) {
    const later = (iso: string) => {
      const date = new Date(iso);
      return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, date.getHours(), date.getMinutes(), date.getSeconds()).toISOString();
    };
    return { ...entry, startsAt: later(entry.startsAt), endsAt: entry.endsAt ? later(entry.endsAt) : null };
  }
  const later = (iso: string) => `${plusDays(iso.slice(0, 10), days)}T00:00:00.000Z`;
  return { ...entry, startsAt: later(entry.startsAt), endsAt: entry.endsAt ? later(entry.endsAt) : null };
}

/** Mondays of the weeks a month's grid shows (the month is YYYY-MM). */
export function monthWeeks(month: string): string[] {
  const first = `${month}-01`;
  const start = plusDays(first, -weekdayIndex(first));
  const [y, m] = month.split("-").map(Number);
  const last = `${month}-${pad(new Date(Date.UTC(y, m, 0)).getUTCDate())}`;
  const weeks: string[] = [];
  for (let monday = start; monday <= last; monday = plusDays(monday, 7)) weeks.push(monday);
  return weeks;
}

export function monthOf(key: string): string {
  return key.slice(0, 7);
}

export function plusMonths(month: string, months: number): string {
  const [y, m] = month.split("-").map(Number);
  const date = new Date(Date.UTC(y, m - 1 + months, 1));
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}`;
}

/** Deadlines first (they have no clock time), then by time; finished ones last. */
export function compareEntries(a: CalendarEntry, b: CalendarEntry): number {
  if (a.done !== b.done) return a.done ? 1 : -1;
  if (a.timed !== b.timed) return a.timed ? 1 : -1;
  return a.startsAt.localeCompare(b.startsAt) || a.title.localeCompare(b.title, "zh-CN");
}

export type WeekSpan = {
  entry: CalendarEntry;
  /** Columns 0–6 (Monday–Sunday) the bar covers in this week. */
  from: number;
  to: number;
  lane: number;
  /** The window started before this week / goes on after it. */
  before: boolean;
  after: boolean;
};

/**
 * One week of the grid: windows that span days become bars in lanes across
 * the top, everything else is listed in its day.
 */
export function layoutWeek(monday: string, entries: CalendarEntry[]): { spans: WeekSpan[]; lanes: number; days: CalendarEntry[][] } {
  const sunday = plusDays(monday, 6);
  const days: CalendarEntry[][] = Array.from({ length: 7 }, () => []);
  const bars: (Omit<WeekSpan, "lane"> & { start: string })[] = [];
  for (const entry of entries) {
    const { start, end } = entryDays(entry);
    if (end < monday || start > sunday) continue;
    if (start === end) {
      days[daysBetween(monday, start)].push(entry);
      continue;
    }
    const from = start < monday ? 0 : daysBetween(monday, start);
    const to = end > sunday ? 6 : daysBetween(monday, end);
    bars.push({ entry, from, to, before: start < monday, after: end > sunday, start });
  }
  // A window carried over from last week keeps the top; then the longer one first.
  bars.sort((a, b) => a.from - b.from || a.start.localeCompare(b.start) || b.to - a.to || compareEntries(a.entry, b.entry));
  const laneEnds: number[] = [];
  const spans: WeekSpan[] = bars.map((bar) => {
    let lane = laneEnds.findIndex((end) => end < bar.from);
    if (lane < 0) {
      lane = laneEnds.length;
      laneEnds.push(bar.to);
    } else laneEnds[lane] = bar.to;
    return { entry: bar.entry, from: bar.from, to: bar.to, before: bar.before, after: bar.after, lane };
  });
  for (const list of days) list.sort(compareEntries);
  return { spans, lanes: laneEnds.length, days };
}

/** Everything on one day, windows open that day included. */
export function entriesOn(key: string, entries: CalendarEntry[]): CalendarEntry[] {
  return entries
    .filter((entry) => {
      const { start, end } = entryDays(entry);
      return start <= key && key <= end;
    })
    .sort(compareEntries);
}

/** 「12月12日 周五」 for a day key. */
export function dayTitle(key: string): string {
  const [, m, d] = key.split("-").map(Number);
  return `${m}月${d}日 ${["周一", "周二", "周三", "周四", "周五", "周六", "周日"][weekdayIndex(key)]}`;
}

/** When an entry is, in a line: 「14:00–15:00」「截止」「12月1日–12月5日」. */
export function entryWhen(entry: CalendarEntry): string {
  if (entry.timed) {
    const start = new Date(entry.startsAt);
    const clock = (date: Date) => `${pad(date.getHours())}:${pad(date.getMinutes())}`;
    return entry.endsAt ? `${clock(start)}–${clock(new Date(entry.endsAt))}` : clock(start);
  }
  const { start, end } = entryDays(entry);
  if (start === end) return entry.look === "deadline" || entry.look === "exam" ? "当天截止" : "全天";
  const short = (key: string) => `${Number(key.slice(5, 7))}月${Number(key.slice(8, 10))}日`;
  return `${short(start)}–${short(end)}`;
}

// ---- 周视图、撞车、空闲时间 ----

/** The Monday of a day's week. */
export function mondayOf(key: string): string {
  return plusDays(key, -weekdayIndex(key));
}

/** Minutes since this machine's midnight, for an instant. */
export function minutesOfDay(iso: string): number {
  const date = new Date(iso);
  return date.getHours() * 60 + date.getMinutes();
}

/** A booking without an end time is taken as an hour long (an interview is booked by its start). */
export const ASSUMED_LENGTH_MINUTES = 60;

function endMs(entry: Pick<CalendarEntry, "startsAt" | "endsAt">): number {
  const start = Date.parse(entry.startsAt);
  const end = entry.endsAt ? Date.parse(entry.endsAt) : NaN;
  return Number.isFinite(end) && end > start ? end : start + ASSUMED_LENGTH_MINUTES * 60_000;
}

/**
 * 撞车: unfinished timed entries whose times overlap. Each key maps to the
 * titles it clashes with. Touching end-to-start is not a clash.
 */
export function findClashes(entries: CalendarEntry[]): Map<string, string[]> {
  const timed = entries.filter((entry) => entry.timed && !entry.done).sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  const clashes = new Map<string, string[]>();
  const add = (key: string, title: string) => clashes.set(key, [...(clashes.get(key) ?? []), title]);
  for (let i = 0; i < timed.length; i++) {
    const end = endMs(timed[i]);
    for (let j = i + 1; j < timed.length && Date.parse(timed[j].startsAt) < end; j++) {
      add(timed[i].key, timed[j].title);
      add(timed[j].key, timed[i].title);
    }
  }
  return clashes;
}

export type DayBlock = { entry: CalendarEntry; start: number; end: number; col: number; cols: number };

/**
 * One day's timed entries for the week view: minutes from midnight, and side
 * by side (col of cols) where they overlap.
 */
export function layoutDay(entries: CalendarEntry[]): DayBlock[] {
  const blocks = entries
    .filter((entry) => entry.timed)
    .map((entry) => {
      const start = minutesOfDay(entry.startsAt);
      const length = Math.round((endMs(entry) - Date.parse(entry.startsAt)) / 60_000);
      return { entry, start, end: Math.min(24 * 60, start + Math.max(length, 15)), col: 0, cols: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let cluster: DayBlock[] = [];
  let clusterEnd = -1;
  const close = () => {
    const cols = Math.max(1, ...cluster.map((block) => block.col + 1));
    for (const block of cluster) block.cols = cols;
    cluster = [];
  };
  for (const block of blocks) {
    if (block.start >= clusterEnd && cluster.length) close();
    const taken = new Set(cluster.filter((other) => other.end > block.start).map((other) => other.col));
    let col = 0;
    while (taken.has(col)) col++;
    block.col = col;
    cluster.push(block);
    clusterEnd = Math.max(clusterEnd, block.end);
  }
  if (cluster.length) close();
  return blocks;
}

export type FreeSlot = { day: string; start: number; end: number };
export type FreeSlotOptions = {
  from: string;
  days: number;
  /** Minutes from midnight. */
  dayStart: number;
  dayEnd: number;
  minLength: number;
  skipWeekends: boolean;
  /** Breathing room kept before and after each booking. */
  gap: number;
  nowMs: number;
};

/**
 * 找空闲时间: the stretches of at least `minLength` minutes inside the daily
 * window with nothing timed booked (unfinished, with `gap` around each), from
 * `from` for `days` days. Starts round up and ends round down to a quarter hour.
 */
export function freeSlots(entries: CalendarEntry[], options: FreeSlotOptions): FreeSlot[] {
  const slots: FreeSlot[] = [];
  const timed = entries.filter((entry) => entry.timed && !entry.done);
  const nowKey = localKey(new Date(options.nowMs));
  const nowMinutes = minutesOfDay(new Date(options.nowMs).toISOString());
  for (let offset = 0; offset < options.days; offset++) {
    const day = plusDays(options.from, offset);
    if (day < nowKey) continue;
    if (options.skipWeekends && weekdayIndex(day) >= 5) continue;
    const busy: [number, number][] = timed
      .filter((entry) => localKey(new Date(entry.startsAt)) === day)
      .map((entry) => {
        const start = minutesOfDay(entry.startsAt);
        const length = Math.round((endMs(entry) - Date.parse(entry.startsAt)) / 60_000);
        return [start - options.gap, start + length + options.gap] as [number, number];
      });
    if (day === nowKey) busy.push([0, nowMinutes]);
    busy.sort((a, b) => a[0] - b[0]);
    let cursor = options.dayStart;
    const push = (start: number, end: number) => {
      const from = Math.ceil(start / 15) * 15;
      const to = Math.floor(end / 15) * 15;
      if (to - from >= options.minLength) slots.push({ day, start: from, end: to });
    };
    for (const [start, end] of busy) {
      if (end <= cursor) continue;
      if (start >= options.dayEnd) break;
      if (start > cursor) push(cursor, Math.min(start, options.dayEnd));
      cursor = Math.max(cursor, end);
    }
    if (cursor < options.dayEnd) push(cursor, options.dayEnd);
  }
  return slots;
}

export function clockText(minutes: number): string {
  return `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;
}

/** The reply to paste back to HR: one line per free stretch. */
export function freeSlotsText(slots: FreeSlot[]): string {
  const lines = slots.map((slot) => {
    const [, m, d] = slot.day.split("-").map(Number);
    return `${m}月${d}日（${["周一", "周二", "周三", "周四", "周五", "周六", "周日"][weekdayIndex(slot.day)]}）${clockText(slot.start)}–${clockText(slot.end)}`;
  });
  return `您好，感谢安排！以下时间我都可以：\n${lines.join("\n")}\n如需调整请随时告诉我，谢谢！`;
}
