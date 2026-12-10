import type { MailEventDraft } from "@/lib/mail-calendar";
import { mailTime } from "@/lib/mail-time";

/**
 * A backstop for the AI's reading of an invitation. Recruiting systems write
 * their times in a few fixed ways — 「考试时间：(UTC+08:00) 2026-10-28 19:00:00 ~ …」,
 * 「面试时间：October 30, 2026 Friday 14:00 (GMT+8)」, 「请于 2026-10-30 00:00:00 之前
 * 完成」 — and when the model leaves them out, the calendar stays empty even
 * though the mail says it plainly. This reads those by rule; it only fills in
 * what the model did not.
 */

export type ExtractedTime = {
  /** slot: a booked time; deadline: finish before; booking: the last moment to pick a slot. */
  kind: "slot" | "deadline" | "booking";
  localStart: string;
  localEnd: string;
  timeZone: string;
  deadline: string;
  windowStart: string;
  evidence: string;
  meetingUrl: string;
};

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_WORDS = "Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|June?|July?|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?";
const DAY_MS = 86_400_000;

type Moment = { y: number; m: number; d: number; hh: number | null; mm: number; offsetMinutes: number | null; start: number; end: number };

const pad = (value: number) => String(value).padStart(2, "0");

function validDay(y: number, m: number, d: number): boolean {
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}

const OFFSET = /(?:UTC|GMT)\s*([+-])\s*(\d{1,2})(?::?(\d{2}))?/i;

function offsetFrom(text: string): number | null {
  const match = OFFSET.exec(text);
  if (!match) return null;
  const minutes = Number(match[2]) * 60 + Number(match[3] ?? 0);
  return match[1] === "-" ? -minutes : minutes;
}

/** The clock time right after a date: 「19:00:00」「下午4点00分」「上午10:15」「2:30 PM」. */
function clockAfter(rest: string): { hh: number; mm: number; length: number } | null {
  const match = /^[\s,，]*(?:[(（]?\s*(?:周|星期)[一二三四五六日天]\s*[)）]?|(?:Mon|Tues?|Wed(?:nes)?|Thu(?:rs)?|Fri|Sat(?:ur)?|Sun)[a-z]*\.?)?[\s,，]*(?:at\s+)?(上午|下午|晚上|中午|早上|AM|PM|am|pm)?\s*(\d{1,2})\s*(?::|：|点|时|h)\s*(\d{1,2})?\s*分?(?::\d{2})?\s*(am|pm|AM|PM)?/.exec(rest);
  if (!match) return null;
  let hh = Number(match[2]);
  const mm = match[3] === undefined ? 0 : Number(match[3]);
  const period = (match[1] ?? match[4] ?? "").toLowerCase();
  if ((period === "下午" || period === "晚上" || period === "pm") && hh < 12) hh += 12;
  if (period === "中午" && hh < 11) hh += 12;
  if ((period === "am" || period === "上午") && hh === 12) hh = 0;
  if (hh > 23 || mm > 59) return null;
  return { hh, mm, length: match[0].length };
}

/**
 * 「05/11/2026」: day first (as most systems outside the US write it) unless
 * that reading is impossible; when both are possible, the one not before the
 * mail's own day, nearest first.
 */
export function slashDate(a: number, b: number, y: number, mailDate: Date): { y: number; m: number; d: number } | null {
  const dayFirst = validDay(y, b, a) ? { y, m: b, d: a } : null;
  const monthFirst = validDay(y, a, b) ? { y, m: a, d: b } : null;
  if (!dayFirst || !monthFirst || a === b) return dayFirst ?? monthFirst;
  const sent = Date.UTC(mailDate.getFullYear(), mailDate.getMonth(), mailDate.getDate());
  const at = (value: { y: number; m: number; d: number }) => Date.UTC(value.y, value.m - 1, value.d);
  const ahead = [dayFirst, monthFirst].filter((value) => at(value) >= sent).sort((p, q) => at(p) - at(q));
  return ahead[0] ?? dayFirst;
}

/**
 * The first date at or after `from` (and the clock time that follows it).
 * `mailYear` fills in a year the text leaves out (「10月30日」).
 */
function momentAt(text: string, from: number, mailDate: Date): Moment | null {
  const slice = text.slice(from);
  const patterns: { re: RegExp; read: (match: RegExpExecArray) => { y: number | null; m: number; d: number } | null }[] = [
    { re: /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?/, read: (m) => ({ y: Number(m[1]), m: Number(m[2]), d: Number(m[3]) }) },
    { re: new RegExp(`(${MONTH_WORDS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\s*,?\\s*(\\d{4})`, "i"), read: (m) => ({ y: Number(m[3]), m: MONTHS[m[1].slice(0, 4).toLowerCase()] ?? MONTHS[m[1].slice(0, 3).toLowerCase()], d: Number(m[2]) }) },
    { re: new RegExp(`(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_WORDS})\\.?\\s*,?\\s*(\\d{4})`, "i"), read: (m) => ({ y: Number(m[3]), m: MONTHS[m[2].slice(0, 4).toLowerCase()] ?? MONTHS[m[2].slice(0, 3).toLowerCase()], d: Number(m[1]) }) },
    // 「19/11/2026」「11/19/2026」
    { re: /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\d/])/, read: (m) => slashDate(Number(m[1]), Number(m[2]), Number(m[3]), mailDate) },
    // 「11月17日」, and 「11月17-18日」 (one 日 for both days)
    { re: /(?<![\d/.-])(\d{1,2})\s*月\s*(\d{1,2})\s*(?:[日号]|(?=\s*[-~～—–至到]\s*\d{1,2}\s*[日号]))/, read: (m) => ({ y: null, m: Number(m[1]), d: Number(m[2]) }) },
  ];
  let best: { index: number; length: number; y: number | null; m: number; d: number } | null = null;
  for (const { re, read } of patterns) {
    const match = re.exec(slice);
    if (!match) continue;
    const parts = read(match);
    if (!parts || !parts.m || (best && match.index >= best.index)) continue;
    best = { index: match.index, length: match[0].length, ...parts };
  }
  if (!best) return null;
  let year = best.y;
  if (year === null) {
    year = mailDate.getFullYear();
    // 「1月5日」 in a December mail is next year's.
    if (Date.UTC(year, best.m - 1, best.d) < mailDate.getTime() - 60 * DAY_MS) year += 1;
  }
  if (!validDay(year, best.m, best.d)) return null;
  const start = from + best.index;
  const end = start + best.length;
  const clock = clockAfter(text.slice(end, end + 48));
  const tail = text.slice(end + (clock?.length ?? 0), end + (clock?.length ?? 0) + 24);
  // The zone is written either in front (「(UTC+08:00) 2026-…」) or after the time.
  const offset = offsetFrom(text.slice(Math.max(0, start - 16), start)) ?? offsetFrom(tail) ?? (/^\s*[(（]?\s*北京时间|^\s*[(（]?\s*(?:CST|SGT)\b/.test(tail) ? 480 : null);
  return { y: year, m: best.m, d: best.d, hh: clock?.hh ?? null, mm: clock?.mm ?? 0, offsetMinutes: offset, start, end: end + (clock?.length ?? 0) };
}

/** Whole-hour offsets get a zone name the app understands; others are converted to UTC. */
function zoneFor(offsetMinutes: number | null): { zone: string; shift: number } {
  if (offsetMinutes === null) return { zone: "", shift: 0 };
  if (offsetMinutes === 480) return { zone: "Asia/Shanghai", shift: 0 };
  if (offsetMinutes === 0) return { zone: "UTC", shift: 0 };
  if (offsetMinutes % 60 === 0 && Math.abs(offsetMinutes) <= 14 * 60) {
    const hours = Math.abs(offsetMinutes) / 60;
    // Etc/GMT zones are written with the opposite sign.
    return { zone: `Etc/GMT${offsetMinutes > 0 ? "-" : "+"}${hours}`, shift: 0 };
  }
  return { zone: "UTC", shift: -offsetMinutes };
}

function localString(moment: Moment, shiftMinutes: number): string {
  const base = Date.UTC(moment.y, moment.m - 1, moment.d, moment.hh ?? 0, moment.mm) + shiftMinutes * 60_000;
  const date = new Date(base);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}T${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
}

const SLOT_LABEL = new RegExp(
  [
    "(?:面试|笔试|考试|测评|开考|宣讲|会议|场次)(?:开始)?(?:时间|日期)",
    "(?:面试|笔试|考试|测评)(?:安排|场次)",
    "interview\\s+(?:time|date|schedule|slot)",
    "(?:exam|test|assessment|online\\s+assessment)\\s+(?:time|date)",
    "scheduled\\s+(?:for|at|on)",
    // 「面试将于 2026 年 10 月 30 日 14:00 进行」「已调整为 …」
    "(?:将于|定于|安排于|安排在|改期至|调整至|调整为|更改为)",
    // 「请于 3 月 8 日 14:00-15:00 参加一面」: a clock time in the same sentence, and no 「前」 (that is a cut-off).
    // Not the 请 of 邀请 / 申请 (「测试邀请于…生效」 is when a link starts to work).
    "(?<![邀申聘声])请(?:您)?(?:准时)?于(?=[^。！？\\n]{0,40}?\\d{1,2}\\s*[:：]\\s*\\d{2})(?![^。！？\\n]{0,40}?(?:之前|以前|前))",
    "(?<![A-Za-z发邮送截止预约有效期限])时间\\s*[：:]",
  ].join("|"),
  "gi"
);
const BOOKING_LABEL = /(?:可预约期限时间|预约(?:面试|笔试|测评)?截止(?:时间|日期)?|预约期限|选择截止(?:时间)?|反馈截止(?:时间)?|Appointment\s+Deadline(?:\s+Time)?|Booking\s+Deadline|select\s+(?:a\s+)?(?:slot|time)\s+(?:before|by))/gi;
const DEADLINE_LABEL = /(?:截止(?:时间|日期)?|完成期限|有效期至?|最晚|deadline|due\s+(?:date|by)|(?:before|until|by))\s*[：:（(]?\s*/gi;
const DEADLINE_VERB = /完成|参加|反馈|作答|提交|回复|预约|确认|登录|答题|测评|考试|笔试|complete|submit|respond|finish/i;
const URL_RE = /https?:\/\/[^\s<>()（）\]\[|"',;，。；\u4e00-\u9fff]+/i;

function snippet(text: string, from: number, to: number): string {
  return text.slice(Math.max(0, from), Math.min(text.length, to)).replace(/\s+/g, " ").trim().slice(0, 160);
}

function normalize(text: string): string {
  return text.normalize("NFKC").replace(/[​-‍﻿]/g, "").replace(/\s+/g, " ");
}

function nextDay(key: string, delta: number): string {
  const date = new Date(`${key}T00:00:00Z`);
  return new Date(date.getTime() + delta * DAY_MS).toISOString().slice(0, 10);
}

/** 「2026-10-30 00:00 之前」 means the end of the 29th. */
function deadlineValue(moment: Moment, shift: number): string {
  const local = localString(moment, shift);
  const [day, clock] = local.split("T");
  if (moment.hh === null) return day;
  if (clock === "00:00") return `${nextDay(day, -1)}T23:59`;
  return local;
}

function urlNear(text: string, from: number, span = 160): string {
  const match = URL_RE.exec(text.slice(from, from + span));
  return match ? match[0].replace(/[.,;:]+$/, "").slice(0, 2000) : "";
}

const MEETING_URL_LABEL = /(?:面试地点\/?链接|面试链接|会议链接|考试链接|测评网址|测评地址|测评链接|笔试链接|作答链接|答题链接|入口|地点\/链接|Meeting\s+Link|Join\s+Link|Link)\s*[：:]?/gi;

function findMeetingUrl(text: string): string {
  MEETING_URL_LABEL.lastIndex = 0;
  for (let match = MEETING_URL_LABEL.exec(text); match; match = MEETING_URL_LABEL.exec(text)) {
    const url = urlNear(text, match.index + match[0].length, 140);
    if (url) return url;
  }
  return "";
}

/** A slot from the moment after its label: its end (「14:00-15:00」「至 16:00」), its link. */
function slotFrom(text: string, first: Moment, labelAt: number, mailDate: Date, meetingUrl: string): ExtractedTime {
  const { zone, shift } = zoneFor(first.offsetMinutes);
  const start = localString(first, shift);
  let end = "";
  const range = /^\s*(?:[~～—–-]|至|到|to)\s*/i.exec(text.slice(first.end, first.end + 12));
  if (range) {
    const at = first.end + range[0].length;
    const second = momentAt(text.slice(0, at + 40), at, mailDate);
    if (second && second.hh !== null && text.slice(at, at + 6).search(/\d{4}|月|[A-Za-z]/) >= 0) {
      end = localString({ ...second, offsetMinutes: second.offsetMinutes ?? first.offsetMinutes }, shift);
    } else {
      const only = /^(\d{1,2})\s*(?::|：|点)\s*(\d{2})?/.exec(text.slice(at, at + 10));
      if (only) {
        let hh = Number(only[1]);
        // 「下午 2:30-3:15」: the end carries no 下午 of its own.
        if (hh < (first.hh ?? 0) && hh + 12 <= 23) hh += 12;
        end = localString({ ...first, hh, mm: Number(only[2] ?? 0) }, shift);
      }
    }
  }
  if (end && end <= start) end = "";
  const evidence = snippet(text, labelAt, first.end + (range ? 30 : 6));
  // 「测评时间：12月1日 9:00 至 12月3日 18:00」: open for days, not one sitting.
  if (end && end.slice(0, 10) !== start.slice(0, 10)) {
    return { kind: "deadline", localStart: "", localEnd: "", timeZone: zone, deadline: end, windowStart: start.slice(0, 10), evidence, meetingUrl };
  }
  return { kind: "slot", localStart: start, localEnd: end, timeZone: zone, deadline: "", windowStart: "", evidence, meetingUrl: meetingUrl || urlNear(text, first.end, 400) };
}

/** 「11月17日-18日」「12月1日至12月3日」「2026-12-01 - 2026-12-03」 right after a date: the window's last day. */
function dayRangeAfter(text: string, first: Moment): { key: string; length: number } | null {
  const range = /^\s*(?:[~～—–-]|至|到)\s*(?:(\d{4})\s*[-/.年]\s*)?(?:(\d{1,2})\s*[-/.月]\s*)?(\d{1,2})(?!\s*[:：点时]|\d)\s*[日号]?/.exec(text.slice(first.end, first.end + 24));
  if (!range) return null;
  const month = range[2] ? Number(range[2]) : first.m;
  const year = range[1] ? Number(range[1]) : month < first.m ? first.y + 1 : first.y;
  const day = Number(range[3]);
  if (!validDay(year, month, day)) return null;
  const span = Date.UTC(year, month - 1, day) - Date.UTC(first.y, first.m - 1, first.d);
  if (span <= 0 || span > 31 * DAY_MS) return null;
  return { key: `${year}-${pad(month)}-${pad(day)}`, length: range[0].length };
}

function dayWindow(text: string, first: Moment, labelAt: number, meetingUrl: string): ExtractedTime | null {
  const range = dayRangeAfter(text, first);
  if (!range) return null;
  return {
    kind: "deadline",
    localStart: "",
    localEnd: "",
    timeZone: "",
    deadline: range.key,
    windowStart: `${first.y}-${pad(first.m)}-${pad(first.d)}`,
    evidence: snippet(text, labelAt, first.end + range.length + 4),
    meetingUrl,
  };
}

/**
 * 「面试日期：2026-11-06 面试时间：14:40 - 15:10」: a template that puts the
 * day and the clock under two labels. The clock right after this label, on
 * the day written under a 日期 label just before it.
 */
function clockUnderLabel(text: string, labelAt: number, from: number, mailDate: Date): Moment | null {
  const lead = /^[\s:：为是]*/.exec(text.slice(from))![0].length;
  const clock = clockAfter(text.slice(from + lead, from + lead + 40));
  if (!clock) return null;
  let day: Moment | null = null;
  for (let at = Math.max(0, labelAt - 60); at < labelAt; ) {
    const moment = momentAt(text.slice(0, labelAt), at, mailDate);
    if (!moment) break;
    day = moment.hh === null ? moment : null;
    at = moment.end;
  }
  if (!day || labelAt - day.end > 16 || /[。！？]/.test(text.slice(day.end, labelAt))) return null;
  if (!/日期|date/i.test(text.slice(Math.max(0, day.start - 12), day.start))) return null;
  return { ...day, hh: clock.hh, mm: clock.mm, end: from + lead + clock.length };
}

/**
 * The time a mail names, or null. `mailDate` is when it was sent (it settles a
 * missing year and 「48 小时内」); `exam` says it is a 笔试 / 测评, which often
 * gives a deadline instead of a slot.
 */
export function extractMailTime(input: { subject?: string; body: string; mailDate: Date; exam?: boolean }): ExtractedTime | null {
  const text = normalize(`${input.subject ?? ""} ${input.body}`);
  if (!text.trim()) return null;
  const meetingUrl = findMeetingUrl(text);

  // 1. A booked slot, introduced by its label.
  let window: ExtractedTime | null = null;
  SLOT_LABEL.lastIndex = 0;
  for (let label = SLOT_LABEL.exec(text); label; label = SLOT_LABEL.exec(text)) {
    const from = label.index + label[0].length;
    let first = momentAt(text.slice(0, from + 90), from, input.mailDate);
    // A date in some later sentence is not this label's.
    if (first && (first.start - from > 40 || /[。！？]/.test(text.slice(from, first.start)))) first = null;
    if (first && first.hh === null) {
      // 「预计面试时间为11月17日-18日」「测评时间：12月1日至3日」: some day in a window, no clock time.
      window ??= dayWindow(text, first, label.index, meetingUrl);
      continue;
    }
    // 「面试日期：2026-11-06 面试时间：14:40 - 15:10」: the clock under its own label, the day just before it.
    first ??= clockUnderLabel(text, label.index, from, input.mailDate);
    if (!first) continue;
    return slotFrom(text, first, label.index, input.mailDate, meetingUrl);
  }

  // 2. The last moment to pick a slot (自主预约).
  const booked = findBooking(text, input.mailDate);
  if (booked) return { kind: "booking", localStart: "", localEnd: "", timeZone: booked.zone, deadline: booked.value, windowStart: "", evidence: booked.evidence, meetingUrl };

  // 2b. A run of days the mail names for the event itself.
  if (window) return window;

  // 3. A cut-off for finishing a 笔试 / 测评.
  const cutoff = findDeadline(text, input.mailDate);
  if (cutoff) return { kind: "deadline", localStart: "", localEnd: "", timeZone: cutoff.zone, deadline: cutoff.value, windowStart: "", evidence: cutoff.evidence, meetingUrl };

  // 3b. 「明天下午 3 点」, counted from the day the mail was sent.
  const relativeSlot = findRelativeSlot(text, input.mailDate);
  if (relativeSlot) return { kind: "slot", localStart: relativeSlot.start, localEnd: "", timeZone: "", deadline: "", windowStart: "", evidence: relativeSlot.evidence, meetingUrl: meetingUrl || urlNear(text, relativeSlot.at, 400) };

  // 4. 「48 小时内完成」「七日内有效」「72h有效」: a span counted from the mail's
  //    own date, or from the moment it says the link took effect.
  if (input.exam) {
    const span = findSpan(text);
    if (span && span.hours >= 1 && span.hours <= 24 * 30) {
      const anchor = findAnchor(text, input.mailDate);
      if (span.workdays) {
        // 「收到邮件3个工作日内」: Saturdays and Sundays do not count; the whole last day does.
        let at = anchor.wall;
        for (let left = span.workdays; left > 0; ) {
          at += DAY_MS;
          const weekday = new Date(at).getUTCDay();
          if (weekday !== 0 && weekday !== 6) left -= 1;
        }
        const last = new Date(at);
        return { kind: "deadline", localStart: "", localEnd: "", timeZone: "", deadline: `${last.getUTCFullYear()}-${pad(last.getUTCMonth() + 1)}-${pad(last.getUTCDate())}`, windowStart: "", evidence: span.evidence, meetingUrl };
      }
      const until = new Date(anchor.wall + span.hours * 3_600_000);
      const wall = `${until.getUTCFullYear()}-${pad(until.getUTCMonth() + 1)}-${pad(until.getUTCDate())}T${pad(until.getUTCHours())}:${pad(until.getUTCMinutes())}`;
      return { kind: "deadline", localStart: "", localEnd: "", timeZone: "", deadline: wall, windowStart: "", evidence: span.evidence, meetingUrl };
    }
  }
  return null;
}


const ZH_DIGIT: Record<string, number> = { 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 「7」「七」「十二」「二十四」. */
function zhNumber(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  const ten = text.indexOf("十");
  if (ten < 0) return text.length === 1 && ZH_DIGIT[text] ? ZH_DIGIT[text] : null;
  const tens = ten === 0 ? 1 : ZH_DIGIT[text.slice(0, ten)];
  const ones = text.length > ten + 1 ? ZH_DIGIT[text.slice(ten + 1)] : 0;
  return tens && ones !== undefined ? tens * 10 + ones : null;
}

const NUM = "(\\d{1,3}|[一二两三四五六七八九十]{1,3})";
const UNIT = "(小时|h|个?自然日|个?工作日|日|天)";
const SPAN_PATTERNS: RegExp[] = [
  // 「请在 48 小时内完成」「7 天内完成测评」
  new RegExp(`${NUM}\\s*${UNIT}\\s*内[^。]{0,16}?(?:完成|作答|参加)`, "i"),
  // 「完成…七日内」
  new RegExp(`(?:完成|作答)[^。]{0,16}?${NUM}\\s*${UNIT}\\s*内`, "i"),
  // 「七日内有效」「72h有效」「3 天有效」
  new RegExp(`${NUM}\\s*${UNIT}\\s*(?:内)?\\s*有效`, "i"),
  // 「有效期为 3 天」
  new RegExp(`有效期(?:为|：|:)?\\s*${NUM}\\s*${UNIT}`, "i"),
];

function findSpan(text: string): { hours: number; workdays?: number; evidence: string } | null {
  for (const re of SPAN_PATTERNS) {
    const match = re.exec(text);
    if (!match) continue;
    const amount = zhNumber(match[1]);
    if (amount === null) continue;
    const evidence = snippet(text, match.index, match.index + match[0].length);
    if (/工作日/.test(match[2])) return { hours: amount * 24, workdays: amount, evidence };
    return { hours: /小时|h/i.test(match[2]) ? amount : amount * 24, evidence };
  }
  return null;
}

/**
 * Where a span starts: the moment the mail says the invitation took effect
 * (「于 2026 年 10 月 27 日 03:11 生效」), else the day it was sent. `wall` is a
 * wall-clock reading in UTC fields, so adding hours never meets a time zone.
 */
function findAnchor(text: string, mailDate: Date): { wall: number } {
  for (let at = 0; at < text.length; ) {
    const moment = momentAt(text, at, mailDate);
    if (!moment) break;
    if (moment.hh !== null && /^\s*(?:起)?\s*(?:生效|发起|发出|发送|开放|开启|开始)/.test(text.slice(moment.end, moment.end + 8))) {
      return { wall: Date.UTC(moment.y, moment.m - 1, moment.d, moment.hh, moment.mm) };
    }
    at = moment.end;
  }
  return { wall: Date.UTC(mailDate.getFullYear(), mailDate.getMonth(), mailDate.getDate(), mailDate.getHours(), mailDate.getMinutes()) };
}

const REL_DAY: Record<string, number> = { 今天: 0, 今晚: 0, 明天: 1, 明晚: 1, 后天: 2, 大后天: 3 };
const WEEK_DAY: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0 };

/** 「面试安排在明天下午 3 点」「下周三 10:00」: only right after a word about the event. */
function findRelativeSlot(text: string, mailDate: Date): { start: string; evidence: string; at: number } | null {
  const re = /(今天|今晚|明天|明晚|后天|大后天|(?:本周|这周|下周)\s*(?:周|星期)?([一二三四五六日天]))\s*(?:上午|下午|晚上|中午|早上)?\s*\d{1,2}\s*(?::|：|点|时)\s*\d{0,2}/g;
  for (let match = re.exec(text); match; match = re.exec(text)) {
    if (!/面试|笔试|考试|测评|宣讲|会议|安排|时间|将于|定于/.test(text.slice(Math.max(0, match.index - 30), match.index))) continue;
    const base = new Date(Date.UTC(mailDate.getFullYear(), mailDate.getMonth(), mailDate.getDate()));
    let target = base;
    if (match[2] !== undefined) {
      const week = /^下周/.test(match[1]) ? 1 : 0;
      const monday = new Date(base.getTime() - ((base.getUTCDay() + 6) % 7) * DAY_MS + week * 7 * DAY_MS);
      target = new Date(monday.getTime() + ((WEEK_DAY[match[2]] + 6) % 7) * DAY_MS);
    } else {
      target = new Date(base.getTime() + (REL_DAY[match[1]] ?? 0) * DAY_MS);
    }
    const clock = clockAfter(match[0].slice(match[1].length));
    if (!clock) continue;
    let hh = clock.hh;
    // 「明晚 8 点」「今晚 7 点」
    if (/晚/.test(match[1]) && hh < 12) hh += 12;
    return { start: `${target.getUTCFullYear()}-${pad(target.getUTCMonth() + 1)}-${pad(target.getUTCDate())}T${pad(hh)}:${pad(clock.mm)}`, evidence: snippet(text, Math.max(0, match.index - 12), match.index + match[0].length + 2), at: match.index + match[0].length };
  }
  return null;
}

function findBooking(text: string, mailDate: Date): { value: string; zone: string; evidence: string } | null {
  BOOKING_LABEL.lastIndex = 0;
  for (let label = BOOKING_LABEL.exec(text); label; label = BOOKING_LABEL.exec(text)) {
    const from = label.index + label[0].length;
    const moment = momentAt(text.slice(0, from + 60), from, mailDate);
    if (!moment || moment.start - from > 24) continue;
    const { zone, shift } = zoneFor(moment.offsetMinutes);
    return { value: deadlineValue(moment, shift), zone, evidence: snippet(text, label.index, moment.end) };
  }
  return null;
}

function findDeadline(text: string, mailDate: Date): { value: string; zone: string; evidence: string } | null {
  // 「2026-10-30 00:00:00 之前完成」: a date, then 前 / 之前 / 止.
  const dates: Moment[] = [];
  for (let at = 0; at < text.length; ) {
    const moment = momentAt(text, at, mailDate);
    if (!moment) break;
    dates.push(moment);
    at = moment.end;
  }
  for (const moment of dates) {
    const after = text.slice(moment.end, moment.end + 10);
    if (!/^\s*(?:之前|以前|前|止|截止|\)?\s*(?:before|at the latest))/i.test(after)) continue;
    const before = text.slice(Math.max(0, moment.end - 70), moment.end);
    const next = text.slice(moment.end, moment.end + 40);
    if (!DEADLINE_VERB.test(before) && !DEADLINE_VERB.test(next)) continue;
    const { zone, shift } = zoneFor(moment.offsetMinutes);
    return { value: deadlineValue(moment, shift), zone, evidence: snippet(text, moment.end - 36, moment.end + 16) };
  }
  DEADLINE_LABEL.lastIndex = 0;
  for (let label = DEADLINE_LABEL.exec(text); label; label = DEADLINE_LABEL.exec(text)) {
    const from = label.index + label[0].length;
    const moment = momentAt(text.slice(0, from + 50), from, mailDate);
    // Only right after the label, not the next date in some later sentence.
    if (!moment || moment.start - from > 16 || /[。！？]/.test(text.slice(from, moment.start))) continue;
    const { zone, shift } = zoneFor(moment.offsetMinutes);
    return { value: deadlineValue(moment, shift), zone, evidence: snippet(text, label.index, moment.end) };
  }
  return null;
}

/** 「预约面试成功」: a slot is already booked, and the mail does not say which. */
const BOOKED = /选择时间成功(?!后)|预约(?:面试)?成功(?!后)|已(?:成功)?预约|successfully\s+(?:booked|scheduled|selected)|slot\s+(?:is\s+)?confirmed|confirms\s+receiving\s+your\s+available\s+slot/i;

const NEGATIVE = /取消|cancel|不合适|遗憾|unfortunately|未通过|not\s+(?:been\s+)?selected|reject|已满|验证码|verification\s+code/i;

/** Mail the reader should not take a time from: cancellations, rejections, codes. */
export function mailRulesOutTime(subject: string, type: string, body: string): boolean {
  return NEGATIVE.test(`${subject} ${type}`) || NEGATIVE.test(body.slice(0, 300));
}

export const EXAM_OR_INTERVIEW = /面试|笔试|测评|考试|机试|OA\b|在线测试|interview|assessment|online\s+test|written\s+test|exam/i;
/** Recruiting events with a time of their own: they go on the calendar too. */
export const RECRUIT_EVENT = /宣讲|双选会|说明会|见面会|开放日|招聘会|交流会|分享会|恳谈会/;
/** A questionnaire after the interview: its 面试时间 is history, not an appointment. */
export function mailIsAfterthought(subject: string, type: string, summary = ""): boolean {
  const text = `${type} ${subject}`;
  // 「经面试评价，未通过」 is a result.
  if (NEGATIVE.test(`${text} ${summary}`)) return false;
  if (/满意度|体验(?:评价|调研|调查|反馈)|experience\s+survey|satisfaction/i.test(`${text} ${summary}`)) return true;
  if (/(?:面试|本次)[^，。]{0,8}(?:评价|评分)|评价[^，。]{0,6}面试/.test(text) || /邀请[^。]{0,12}(?:评价|评分)/.test(summary)) return true;
  // A 性格问卷 is a 测评 to do, not a questionnaire about one.
  return /问卷|survey/i.test(text) && !/测评|测试|性格|职业|人才|登记|笔试|assessment/i.test(text);
}
// 「请在今天13:30前根据时间段预约」: the deadline is for picking a slot, not for the interview.
const BOOK_BY = /前[^。；;\n]{0,24}(?:预约|选择[^。；;\n]{0,8}时间)|预约[^。；;\n]{0,8}截止/;
/** AI 面试 / 单向视频面试: recorded on your own, any time before the link expires. */
export const AI_INTERVIEW = /AI\s*(?:视频)?面试|AI\s*interview|单向视频|录播面试|视频录制|录制视频/i;
/** A cut-off for something to do (加群、回复确认、填表), not for the event itself. */
const ACTION_EVIDENCE = /扫码|二维码|加群|进群|入群|加入[^。；;]{0,10}群|回复|回执|确认(?:是否)?(?:参加|出席)|填写|提交|上传|报名|签署|签到/;

/** 「请您于11月11日17:00前扫附件二维码加入面试沟通群」 → 「扫附件二维码加入面试沟通群」. */
function actionClause(evidence: string): string {
  const clauses = evidence.split(/[，,。；;！!\n]/).map((part) => part.trim()).filter(Boolean);
  const clause = clauses.find((part) => ACTION_EVIDENCE.test(part)) ?? evidence;
  return clause.replace(/^.*?(?:之前|以前|前)\s*/, "").replace(/^(?:请您?|务必|需要?)\s*/, "").slice(0, 60) || clause.slice(0, 60);
}

/**
 * A mail that moves an appointment already made: 「面试时间调整为…」「改期至」
 * 「时间变更」「rescheduled」. Its time replaces the old one instead of
 * standing next to it.
 */
export const MAIL_RESCHEDULE = /改期|调整(?:为|至|到)|(?:时间|安排)(?:有)?(?:调整|变更|更改|修改|变动|有变)|变更(?:为|至|到)|更改(?:为|至|到)|推迟(?:到|至)|延期(?:到|至)|延后(?:到|至)|提前(?:到|至)|重新安排|新的(?:面试|笔试|测评)?时间|reschedul|(?:time|date)\s+(?:has\s+been\s+)?(?:changed|updated|moved)|moved\s+to/i;

const clean = (value: string | null | undefined) => (value ?? "").trim();

const ACCESS_CODE_RE = /(?<!验证|动态|校验)(?:入会密码|参会密码|会议密码|会议口令|笔试口令|考试口令|测试密码|测试口令|口令|密码|密码为|考试码|测评码|准考证号|Meeting\s*(?:Password|Passcode)|Passcode|Access\s*Code|Exam\s*Code|PIN)\s*[：:为是]?\s*([A-Za-z0-9#*_.-]{3,32})/gi;
const ACTION_CLAUSE_RE = /(确认(?:是否)?(?:参加|接受|入职|Offer|offer|意向|面试|时间)|回复(?:确认|邮件|可面试时间)?|反馈(?:结果|时间|意愿|选择)?|上传(?:材料|资料|证明|成绩单|身份证|简历)?|补充(?:资料|材料|信息|简历)|签署(?:三方|协议|合同|Offer|offer)?|填写(?:问卷|信息表|调研|登记|确认)?|提交(?:材料|资料|信息|登记表)?|预约(?:面试|时间|场次)?|完成(?:测评|笔试|确认|问卷|登记)|confirm|accept|decline|reply|upload|submit|sign|complete)/i;

/** Extract an explicit meeting/exam passcode or access code (never login OTPs). */
export function extractMailAccessCode(text: string): string {
  const norm = normalize(text).slice(0, 3000);
  if (!norm) return "";
  ACCESS_CODE_RE.lastIndex = 0;
  for (let m = ACCESS_CODE_RE.exec(norm); m; m = ACCESS_CODE_RE.exec(norm)) {
    const code = m[1].replace(/[.,;:。；，）)]+$/, "");
    // Require at least one digit so English prose words after "passcode/pin" are skipped.
    if (code.length >= 3 && /\d/.test(code)) return code.slice(0, 60);
  }
  return "";
}

/**
 * Extract a concrete candidate action requirement + deadline from mail text when
 * the sender asks the applicant to reply, confirm, upload docs, or fill a form.
 */
export function extractMailActionItem(
  subject: string,
  body: string,
  mailDate: Date,
): { actionRequired: string; actionDeadline: string } | null {
  const norm = normalize(`${subject} ${body.slice(0, 2000)}`);
  if (!norm.trim() || NEGATIVE.test(`${subject} ${body.slice(0, 200)}`)) return null;
  const dl = findDeadline(norm, mailDate);
  const booking = !dl ? findBooking(norm, mailDate) : null;
  const deadline = dl?.value || booking?.value || "";
  const context = dl?.evidence || booking?.evidence || norm.slice(0, 600);
  const match = ACTION_CLAUSE_RE.exec(context) || ACTION_CLAUSE_RE.exec(norm.slice(0, 800));
  if (!match && !dl) return null;
  const clauseSource = match ? context : dl?.evidence ?? "";
  const start = Math.max(0, (match?.index ?? 0) - 6);
  const rawClause = clauseSource.slice(start, start + 48).replace(/https?:\/\/\S+/g, "").replace(/[。！？；;\n].*$/, "").trim();
  const actionRequired = rawClause.slice(0, 80) || (match ? match[1] : "请在截止前查看邮件并处理");
  if (!deadline && !match) return null;
  return { actionRequired, actionDeadline: deadline };
}

/**
 * The draft to keep for a mail: the AI's when it already names a usable time,
 * else one completed from what the mail's text says. null = nothing to add.
 */
export function completeMailDraft(input: {
  ai: Partial<MailEventDraft> | null | undefined;
  subject: string;
  body: string;
  mailDate: Date;
  type: string;
  company?: string | null;
}): MailEventDraft | null {
  const { ai } = input;
  if (mailIsAfterthought(input.subject, input.type)) return null;
  const extractedCode = extractMailAccessCode(`${input.subject} ${input.body}`);
  const extractedAction = extractMailActionItem(input.subject, input.body, input.mailDate);
  const base: MailEventDraft = {
    title: clean(ai?.title), localStart: clean(ai?.localStart), localEnd: clean(ai?.localEnd), timeZone: clean(ai?.timeZone), location: clean(ai?.location),
    meetingUrl: clean(ai?.meetingUrl), evidence: clean(ai?.evidence), deadline: clean(ai?.deadline), windowStart: clean(ai?.windowStart), booking: !!ai?.booking,
    accessCode: clean(ai?.accessCode) || extractedCode,
    actionRequired: clean(ai?.actionRequired) || extractedAction?.actionRequired || "",
    actionDeadline: clean(ai?.actionDeadline) || extractedAction?.actionDeadline || "",
  };
  const exam = (/笔试|测评|考试|机试|OA\b|在线测试|assessment|online\s+test|written\s+test|exam/i.test(`${input.type} ${input.subject}`) && !/面试|interview/i.test(input.type))
    // An AI / one-way video interview is done any time within its window, like a 测评.
    || AI_INTERVIEW.test(`${input.type} ${input.subject}`);
  // The AI already got a time the app can use.
  if (ai && mailTime(base)) {
    // An interview mail whose only date is the last moment to do something (扫码加群、回复确认):
    // that is a 待办 of its own, not the interview's time. The interview's own day, if the mail names one, is looked for.
    if (!base.localStart && base.deadline && !base.booking && !exam && /面试|interview/i.test(`${input.type} ${input.subject}`) && ACTION_EVIDENCE.test(base.evidence) && !BOOK_BY.test(base.evidence)) {
      const action: MailEventDraft = { ...base, deadline: "", windowStart: "", actionRequired: base.actionRequired || actionClause(base.evidence), actionDeadline: base.actionDeadline || base.deadline };
      const own = mailRulesOutTime(input.subject, input.type, input.body) ? null : extractMailTime({ subject: input.subject, body: input.body, mailDate: input.mailDate, exam });
      if (own && own.kind !== "booking" && own.deadline !== base.deadline) {
        const merged: MailEventDraft = { ...action, localStart: own.localStart, localEnd: own.localEnd, timeZone: own.timeZone || action.timeZone, deadline: own.deadline, windowStart: own.windowStart, meetingUrl: action.meetingUrl || own.meetingUrl, evidence: own.evidence || action.evidence };
        if (mailTime(merged)) return merged;
      }
      return action;
    }
    if (base.localStart || base.booking || !BOOK_BY.test(base.evidence)) return base;
    return { ...base, booking: true, title: (/预约|选择/.test(base.title) ? base.title : `预约面试时间 · ${base.title}`).slice(0, 200) };
  }
  if (!EXAM_OR_INTERVIEW.test(`${input.type} ${input.subject}`) && !RECRUIT_EVENT.test(`${input.type} ${input.subject}`)) return ai ? base : null;
  if (mailRulesOutTime(input.subject, input.type, input.body)) return ai ? base : null;
  const found = extractMailTime({ subject: input.subject, body: input.body, mailDate: input.mailDate, exam });
  if (!found) return ai ? base : null;
  // Already booked: the date in such a mail is the booking window, no use now.
  if (found.kind === "booking" && BOOKED.test(`${input.subject} ${input.body.slice(0, 400)}`)) return ai ? base : null;
  // 「华为 笔试」, not the mail's own 「笔试通知：华为」.
  const short = input.type.replace(/(通知|邀请|提醒)$/, "").trim() || input.type;
  const what = clean(base.title) || (input.company ? `${input.company} ${short}` : input.type);
  const title = found.kind === "booking" ? (/预约|选择/.test(what) ? what : `预约面试时间 · ${what}`) : what;
  const merged: MailEventDraft = {
    ...base,
    title: title.slice(0, 200),
    localStart: found.localStart,
    localEnd: found.localEnd,
    timeZone: found.timeZone || base.timeZone,
    deadline: found.deadline,
    windowStart: found.kind === "slot" ? "" : found.windowStart || base.windowStart,
    meetingUrl: base.meetingUrl || found.meetingUrl,
    evidence: found.evidence || base.evidence,
    booking: found.kind === "booking",
    actionDeadline: base.actionDeadline || found.deadline,
  };
  // A slot has no deadline of its own; a deadline has no slot.
  if (found.kind !== "slot") merged.localStart = merged.localEnd = "";
  else merged.deadline = "";
  return mailTime(merged) ? merged : ai ? base : null;
}

export type TimeCandidate = {
  /** Where it sits in `text` (the normalized mail text returned alongside). */
  index: number;
  length: number;
  /** The words just before it: 「面试时间：」「请于」. */
  label: string;
  /** slot: a time to be there; deadline: finish before; window: some day in a run of days; day: a date alone. */
  kind: "slot" | "deadline" | "window" | "day";
  /** As written, in the mail's zone: YYYY-MM-DD or YYYY-MM-DDTHH:mm. */
  localStart: string;
  /** A slot's end (same form), or a window's last day. */
  localEnd: string;
  timeZone: string;
};

/**
 * Every date (and the time with it) a mail's text names, in order — for
 * 「点一下正确的时间」 when the reading got it wrong. `text` is what the
 * indexes point into.
 */
export function findTimeCandidates(body: string, mailDate: Date): { text: string; candidates: TimeCandidate[] } {
  const text = normalize(body).slice(0, 12000);
  const candidates: TimeCandidate[] = [];
  for (let at = 0; at < text.length && candidates.length < 40; ) {
    const moment = momentAt(text, at, mailDate);
    if (!moment) break;
    const { zone, shift } = zoneFor(moment.offsetMinutes);
    const before = text.slice(Math.max(0, moment.start - 18), moment.start);
    const label = (before.split(/[。！？；;!?\n]/).pop() ?? "").replace(/^[\s，,、]+/, "").trim().slice(-14);
    let kind: TimeCandidate["kind"] = moment.hh === null ? "day" : "slot";
    let localStart = moment.hh === null ? `${moment.y}-${pad(moment.m)}-${pad(moment.d)}` : localString(moment, shift);
    let localEnd = "";
    let end = moment.end;
    if (moment.hh !== null) {
      const slot = slotFrom(text, moment, moment.start, mailDate, "");
      if (slot.kind === "slot") localEnd = slot.localEnd;
      else {
        kind = "window";
        localStart = slot.windowStart;
        localEnd = slot.deadline;
      }
      const range = /^\s*(?:[~～—–-]|至|到|to)\s*(?:\d{4}\s*[-/.年]\s*\d{1,2}\s*[-/.月]\s*\d{1,2}\s*日?\s*)?(?:[(（]?\s*(?:周|星期)[一二三四五六日天]\s*[)）]?\s*)?(?:上午|下午|晚上|中午)?\s*\d{1,2}\s*(?::|：|点)\s*\d{0,2}(?::\d{2})?/i.exec(text.slice(moment.end, moment.end + 40));
      if (range && (localEnd || kind === "window")) end += range[0].length;
    } else {
      const range = dayRangeAfter(text, moment);
      if (range) {
        kind = "window";
        localEnd = range.key;
        end += range.length;
      }
    }
    const after = text.slice(end, end + 10);
    if ((kind === "slot" || kind === "day") && (/^\s*\)?\s*(?:之前|以前|前|止|截止|before)/i.test(after) || /截止|最晚|有效期至|有效期|deadline|due|before|by\s*$/i.test(before.slice(-10)))) kind = "deadline";
    candidates.push({ index: moment.start, length: end - moment.start, label, kind, localStart, localEnd, timeZone: zone });
    at = Math.max(end, moment.end);
  }
  // 「明天下午3点」, counted from the day the mail was sent.
  const relative = findRelativeSlot(text, mailDate);
  if (relative && !candidates.some((candidate) => candidate.localStart === relative.start)) {
    const match = /(今天|今晚|明天|明晚|后天|大后天|(?:本周|这周|下周)\s*(?:周|星期)?[一二三四五六日天])/.exec(text.slice(Math.max(0, relative.at - 30), relative.at));
    const index = match ? Math.max(0, relative.at - 30) + match.index : Math.max(0, relative.at - 8);
    candidates.push({ index, length: relative.at - index, label: "", kind: "slot", localStart: relative.start, localEnd: "", timeZone: "" });
  }
  return { text, candidates: candidates.sort((a, b) => a.index - b.index) };
}
