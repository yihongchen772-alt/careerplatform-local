import { extractMailTime } from "@/lib/mail-time-extract";
import { confirmedWallTime } from "@/lib/mail-calendar";
import { isValidTimeZone } from "@/lib/stage-schedule";

/**
 * 「一句话改时间」: what the applicant types into a schedule's time box —
 * 「明天下午3点」「下周三 10:00-11:00」「推迟1天」「提前半小时」「改到周五」
 * 「12月20日」「25号前」「12月1日-3日」 — or a paragraph pasted from a
 * rescheduling mail or an SMS, read into the fields of a schedule.
 *
 * Relative words count from `now`. What the text leaves out is kept from
 * `base`, the value being edited: 「改到周五」 keeps 14:00, 「改到下午4点」
 * keeps the day, and a slot keeps its length. Nothing here reads a clock or a
 * timezone of its own, so the same call gives the same answer in a test.
 */

export type SmartFields = { date: string; time: string; endTime: string; endDate: string };
export type SmartTime = SmartFields & {
  /** What was understood, for the preview: 「12月12日（周五）14:00–15:00」. */
  summary: string;
  via: "command" | "shift" | "mail";
};
export type SmartOutcome = { ok: true; value: SmartTime } | { ok: false; error: string };

const DAY_MS = 86_400_000;
const WEEK = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad = (value: number) => String(value).padStart(2, "0");

const ZH_DIGIT: Record<string, number> = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const NUM = "(\\d{1,2}|[零〇一二两三四五六七八九十]{1,3})";

/** 「7」「七」「十二」「二十四」「三十一」. */
export function smartNumber(text: string): number | null {
  if (/^\d+$/.test(text)) return Number(text);
  if (!/^[零〇一二两三四五六七八九十]+$/.test(text)) return null;
  const ten = text.indexOf("十");
  if (ten < 0) return text.length === 1 ? ZH_DIGIT[text] ?? null : null;
  if (ten > 1 || text.length - ten > 2) return null;
  const tens = ten === 0 ? 1 : ZH_DIGIT[text.slice(0, ten)];
  const rest = text.slice(ten + 1);
  const ones = rest ? ZH_DIGIT[rest] : 0;
  return tens === undefined || ones === undefined ? null : tens * 10 + ones;
}

// ---- day keys (YYYY-MM-DD), counted in UTC fields so no DST gets in the way ----

function validDay(y: number, m: number, d: number): boolean {
  const date = new Date(Date.UTC(y, m - 1, d));
  return y >= 1900 && y <= 2200 && date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
}
const keyOf = (y: number, m: number, d: number) => `${y}-${pad(m)}-${pad(d)}`;
function splitKey(key: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!match) return null;
  const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
  return validDay(y, m, d) ? { y, m, d } : null;
}
export function addDaysToKey(key: string, days: number): string {
  const parts = splitKey(key);
  if (!parts) return key;
  const date = new Date(Date.UTC(parts.y, parts.m - 1, parts.d) + days * DAY_MS);
  return keyOf(date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate());
}
const dayIndex = (key: string) => {
  const parts = splitKey(key)!;
  return Math.round(Date.UTC(parts.y, parts.m - 1, parts.d) / DAY_MS);
};
const weekdayOf = (key: string) => {
  const parts = splitKey(key)!;
  return new Date(Date.UTC(parts.y, parts.m - 1, parts.d)).getUTCDay();
};
const localKey = (date: Date) => keyOf(date.getFullYear(), date.getMonth() + 1, date.getDate());
const minutesOf = (clock: string) => {
  const match = /^(\d{2}):(\d{2})$/.exec(clock);
  return match ? Number(match[1]) * 60 + Number(match[2]) : null;
};
const clockOf = (minutes: number) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

/** 「12月12日（周五）」. */
export function smartDayText(key: string): string {
  const parts = splitKey(key);
  return parts ? `${parts.m}月${parts.d}日（${WEEK[weekdayOf(key)]}）` : key;
}

function summarize(fields: SmartFields, deadline = false): string {
  if (!fields.date) return "";
  if (fields.endDate && fields.endDate !== fields.date) return `${smartDayText(fields.date)} – ${smartDayText(fields.endDate)}（这几天内完成）`;
  if (!fields.time) return deadline ? `截止 ${smartDayText(fields.date)}` : smartDayText(fields.date);
  return `${smartDayText(fields.date)} ${fields.time}${fields.endTime ? `–${fields.endTime}` : ""}`;
}

// ---- clock times ----

const PM = new Set(["下午", "傍晚", "晚上", "夜里", "夜间", "晚", "pm", "p.m."]);
const AM = new Set(["凌晨", "早上", "早晨", "上午", "早", "am", "a.m."]);
const PERIOD = "(凌晨|早上|早晨|上午|中午|下午|傍晚|晚上|夜里|夜间|早|晚)";

/**
 * The hour a person means. With no 上午/下午 given, 1–7 o'clock is taken as
 * the afternoon or evening: nobody is invited to an interview at 3 a.m.
 */
function hourFor(hour: number, period: string | undefined, guess: boolean): number | null {
  if (hour > 24) return null;
  if (hour === 24) return 0;
  if (period && PM.has(period)) return hour < 12 ? hour + 12 : hour;
  if (period === "中午") return hour < 11 ? hour + 12 : hour;
  if (period && AM.has(period)) return period === "凌晨" && hour === 12 ? 0 : hour;
  if (guess && hour >= 1 && hour <= 7) return hour + 12;
  return hour;
}

type Clock = { start: number; end: number | null; index: number; length: number };

function minutesWord(text: string | undefined): number | null {
  if (text === undefined || text === "") return 0;
  if (text === "半") return 30;
  if (text === "一刻") return 15;
  if (text === "三刻") return 45;
  const value = smartNumber(text);
  return value !== null && value < 60 ? value : null;
}

/** The first clock time (or range) in `text`: 「下午3点半」「14:00-15:00」「下午2点到3点」「2-3点」「3pm」. */
function findClock(text: string, periodHint?: string): Clock | null {
  const found: Clock[] = [];
  // 「下午2-3点」「2到3点」: one 点 for both ends.
  const shared = new RegExp(`${PERIOD}?\\s*${NUM}\\s*(?:-|~|—|–|到|至)\\s*${NUM}\\s*[点时](半)?`, "g");
  for (let match = shared.exec(text); match; match = shared.exec(text)) {
    const period = match[1] ?? periodHint;
    const a = smartNumber(match[2]);
    const b = smartNumber(match[3]);
    if (a === null || b === null) continue;
    let start = hourFor(a, period, true);
    let end = hourFor(b, period, true);
    if (start === null || end === null) continue;
    if (end <= start && end + 12 <= 23) end += 12;
    if (end <= start) continue;
    start *= 60;
    end = end * 60 + (match[4] ? 30 : 0);
    found.push({ start, end, index: match.index, length: match[0].length });
    break;
  }
  const one = new RegExp(`${PERIOD}?\\s*${NUM}\\s*(?::\\s*(\\d{2})|[点时](?:\\s*(半|一刻|三刻|\\d{1,2}|[零〇一二三四五六七八九十]{1,3})\\s*分?)?)\\s*(am|pm|a\\.m\\.|p\\.m\\.)?`, "gi");
  const english = /(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/gi;
  const read = (match: RegExpExecArray, english = false): { minutes: number; period?: string } | null => {
    if (english) {
      const hour = hourFor(Number(match[1]), match[3].toLowerCase(), false);
      const minute = Number(match[2] ?? 0);
      return hour === null || minute > 59 ? null : { minutes: hour * 60 + minute };
    }
    const hourText = match[2];
    const hourValue = smartNumber(hourText);
    if (hourValue === null) return null;
    const period = match[1] ?? (match[5] ? match[5].toLowerCase() : undefined) ?? periodHint;
    const minute = match[3] !== undefined ? Number(match[3]) : minutesWord(match[4]);
    if (minute === null || minute > 59) return null;
    // 「15:00」 is already a 24-hour clock; 「3:00」 and 「3点」 follow the guess.
    const hour = hourFor(hourValue, period, hourValue <= 12);
    return hour === null ? null : { minutes: hour * 60 + minute, period: match[1] ?? match[5]?.toLowerCase() };
  };
  for (const [re, isEnglish] of [[one, false], [english, true]] as const) {
    re.lastIndex = 0;
    for (let match = re.exec(text); match; match = re.exec(text)) {
      // A bare 「12」 in 「12月」 or 「12号」 is no clock: one needs ":" or 点/时, or am/pm.
      const value = read(match, isEnglish);
      if (!value || value.minutes >= 24 * 60) continue;
      let end: number | null = null;
      let length = match[0].length;
      const rest = text.slice(match.index + length);
      const range = /^\s*(?:-|~|—|–|到|至)\s*/.exec(rest);
      if (range) {
        const after = rest.slice(range[0].length);
        const endMatch = new RegExp(`^${PERIOD}?\\s*${NUM}\\s*(?::\\s*(\\d{2})|[点时](?:\\s*(半|一刻|三刻|\\d{1,2}|[零〇一二三四五六七八九十]{1,3})\\s*分?)?)\\s*(am|pm|a\\.m\\.|p\\.m\\.)?`, "i").exec(after)
          ?? (isEnglish ? /^(\d{1,2})(?::(\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)/i.exec(after) : null);
        if (endMatch) {
          const endValue = isEnglish && !endMatch[0].match(/[点时]/) && endMatch.length === 4 ? read(endMatch as RegExpExecArray, true) : read(endMatch as RegExpExecArray);
          if (endValue) {
            let minutes = endValue.minutes;
            // 「下午2点到3点」: the end carries no 下午 of its own.
            if (minutes <= value.minutes && minutes + 12 * 60 < 24 * 60) minutes += 12 * 60;
            if (minutes > value.minutes) {
              end = minutes;
              length += range[0].length + endMatch[0].length;
            }
          }
        }
      }
      found.push({ start: value.minutes, end, index: match.index, length });
      break;
    }
  }
  if (!found.length) return null;
  return found.sort((a, b) => a.index - b.index)[0];
}

// ---- days ----

type DayHit = { key: string; endKey: string | null; index: number; length: number; periodHint?: string };

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
const MONTH_WORDS = "jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sept?(?:ember)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?";
const WEEKDAY_WORD: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 日: 0, 天: 0, "1": 1, "2": 2, "3": 3, "4": 4, "5": 5, "6": 6, "7": 0 };
const EN_WEEKDAY: Record<string, number> = { sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6 };
const REL_DAY: Record<string, { days: number; period?: string }> = {
  今天: { days: 0 }, 今日: { days: 0 }, 今晚: { days: 0, period: "晚上" }, 今早: { days: 0, period: "早上" },
  明天: { days: 1 }, 明日: { days: 1 }, 明早: { days: 1, period: "早上" }, 明晚: { days: 1, period: "晚上" },
  后天: { days: 2 }, 大后天: { days: 3 }, 昨天: { days: -1 },
  today: { days: 0 }, tonight: { days: 0, period: "晚上" }, tomorrow: { days: 1 },
};

/** A month and day with no year: this year's, unless it is long past — then next year's. */
function yearFor(m: number, d: number, today: string): number {
  const year = Number(today.slice(0, 4));
  if (!validDay(year, m, d)) return validDay(year + 1, m, d) ? year + 1 : year;
  return dayIndex(keyOf(year, m, d)) < dayIndex(today) - 60 ? year + 1 : year;
}

function monthDay(m: number, d: number, today: string): string | null {
  if (m < 1 || m > 12 || d < 1 || d > 31) return null;
  const y = yearFor(m, d, today);
  return validDay(y, m, d) ? keyOf(y, m, d) : null;
}

/** 「20号」: the next 20th, counted from the item's month when that is later than today. */
function nextDayOfMonth(d: number, today: string, base: string): string | null {
  if (d < 1 || d > 31) return null;
  const from = base && base > today ? `${base.slice(0, 8)}01` : today;
  const floor = from > today ? from : today;
  let { y, m } = splitKey(from)!;
  for (let i = 0; i < 14; i++) {
    if (validDay(y, m, d) && keyOf(y, m, d) >= floor) return keyOf(y, m, d);
    m += 1;
    if (m > 12) { m = 1; y += 1; }
  }
  return null;
}

/** Day/month/year or month/day/year in 「05/11/2026」: the reading that is not obviously wrong, else the nearest one ahead. */
export function slashDate(a: number, b: number, y: number, reference: string): string | null {
  const dm = validDay(y, b, a) ? keyOf(y, b, a) : null;
  const md = validDay(y, a, b) ? keyOf(y, a, b) : null;
  if (!dm || !md || dm === md) return dm ?? md;
  const ahead = [dm, md].filter((key) => key >= reference).sort();
  return ahead[0] ?? dm;
}

function findDay(text: string, today: string, base: string): DayHit | null {
  const hits: DayHit[] = [];
  const push = (key: string | null, index: number, length: number, endKey: string | null = null, periodHint?: string) => {
    if (key) hits.push({ key, endKey: endKey && endKey > key ? endKey : null, index, length, periodHint });
  };
  const rangeTail = (rest: string, y: number, m: number): { endKey: string | null; length: number } => {
    const match = new RegExp(`^\\s*(?:-|~|—|–|至|到)\\s*(?:${NUM}\\s*月\\s*)?${NUM}(?!\\s*[点时:：]|\\d)\\s*[日号]?`).exec(rest);
    if (!match) return { endKey: null, length: 0 };
    const month = match[1] ? smartNumber(match[1]) : m;
    const day = smartNumber(match[2]);
    if (!month || !day) return { endKey: null, length: 0 };
    const year = month < m ? y + 1 : y;
    return validDay(year, month, day) ? { endKey: keyOf(year, month, day), length: match[0].length } : { endKey: null, length: 0 };
  };

  // 2026-12-12, 2026/12/12, 2026年12月12日
  {
    const re = /(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*[日号]?/g;
    for (let match = re.exec(text); match; match = re.exec(text)) {
      const [y, m, d] = [Number(match[1]), Number(match[2]), Number(match[3])];
      if (!validDay(y, m, d)) continue;
      const tail = rangeTail(text.slice(match.index + match[0].length), y, m);
      push(keyOf(y, m, d), match.index, match[0].length + tail.length, tail.endKey);
      break;
    }
  }
  // 12/11/2026 (day first or month first)
  {
    const match = /(?<![\d/])(\d{1,2})\/(\d{1,2})\/(\d{4})(?![\d/])/.exec(text);
    if (match) push(slashDate(Number(match[1]), Number(match[2]), Number(match[3]), today), match.index, match[0].length);
  }
  // 12月12日, 十二月十二号, 11月17-18日
  {
    const re = new RegExp(`${NUM}\\s*月\\s*${NUM}(?!\\d)\\s*[日号]?`, "g");
    for (let match = re.exec(text); match; match = re.exec(text)) {
      const m = smartNumber(match[1]);
      const d = smartNumber(match[2]);
      if (!m || !d) continue;
      const key = monthDay(m, d, today);
      if (!key) continue;
      const tail = rangeTail(text.slice(match.index + match[0].length), Number(key.slice(0, 4)), m);
      push(key, match.index, match[0].length + tail.length, tail.endKey);
      break;
    }
  }
  // 12/20, 12.20, 12-20 — not a clock (14:00), not a span (3.5小时), not 「2-3点」.
  {
    const match = /(?<![\d:./-])(\d{1,2})\s*([/.-])\s*(\d{1,2})(?![\d:./-]|\s*(?:[点时号日天分周]|小时|个|h\b|min))/.exec(text);
    if (match) {
      const m = Number(match[1]);
      const d = Number(match[3]);
      if (m >= 1 && m <= 12 && d >= 1 && d <= 31) push(monthDay(m, d, today), match.index, match[0].length);
    }
  }
  // dec 12, 12 dec, december 12th 2026
  {
    const a = new RegExp(`\\b(${MONTH_WORDS})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b(?:,?\\s*(\\d{4}))?`, "i").exec(text);
    const b = new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_WORDS})\\.?(?:,?\\s*(\\d{4}))?\\b`, "i").exec(text);
    for (const [match, monthAt, dayAt] of [[a, 1, 2], [b, 2, 1]] as const) {
      if (!match) continue;
      const m = MONTHS[match[monthAt].slice(0, 3).toLowerCase()];
      const d = Number(match[dayAt]);
      const key = match[3] ? (validDay(Number(match[3]), m, d) ? keyOf(Number(match[3]), m, d) : null) : monthDay(m, d, today);
      push(key, match.index, match[0].length);
    }
  }
  // 今天 / 明晚 / 后天 / tomorrow
  {
    const match = /(大后天|今天|今日|今晚|今早|明天|明日|明早|明晚|后天|昨天|tomorrow|tonight|today)/i.exec(text);
    if (match) {
      const rel = REL_DAY[match[1].toLowerCase()] ?? REL_DAY[match[1]];
      if (rel) push(addDaysToKey(today, rel.days), match.index, match[0].length, null, rel.period);
    }
  }
  // 3天后 / 两天之后
  {
    const match = new RegExp(`${NUM}\\s*(?:个)?\\s*(?:天|日)\\s*(?:后|之后|以后)`).exec(text);
    const value = match ? smartNumber(match[1]) : null;
    if (match && value !== null) push(addDaysToKey(today, value), match.index, match[0].length);
  }
  // 下周三 / 这周五 / 周日 / 星期一 / 下下周一
  {
    const match = /(下下|下|这|本|上)?\s*(?:个)?\s*(?:周|星期|礼拜)\s*([一二三四五六日天1-7])/.exec(text);
    if (match) {
      const target = WEEKDAY_WORD[match[2]];
      const todayWeekday = weekdayOf(today);
      let key: string;
      if (match[1]) {
        const monday = addDaysToKey(today, -((todayWeekday + 6) % 7));
        const weeks = match[1] === "下下" ? 2 : match[1] === "下" ? 1 : match[1] === "上" ? -1 : 0;
        key = addDaysToKey(monday, weeks * 7 + ((target + 6) % 7));
      } else {
        // 「周五」 alone: the coming Friday (today, if it is Friday).
        key = addDaysToKey(today, (target - todayWeekday + 7) % 7);
      }
      push(key, match.index, match[0].length);
    }
  }
  // 下周末 / 这周末 / 周末: that week's Saturday (「周末」 alone: the coming one, today if it is the weekend).
  {
    const match = /(下下|下|这|本)?\s*(?:个)?\s*(?:周|星期|礼拜)末/.exec(text);
    if (match) {
      const todayWeekday = weekdayOf(today);
      const monday = addDaysToKey(today, -((todayWeekday + 6) % 7));
      const weeks = match[1] === "下下" ? 2 : match[1] === "下" ? 1 : 0;
      const saturday = addDaysToKey(monday, weeks * 7 + 5);
      push(!match[1] && todayWeekday === 0 ? today : saturday, match.index, match[0].length);
    }
  }
  // 下周 / 下下周 / next week, no weekday: the same weekday as the item (or today) in that week.
  {
    const match = /(下下|下)\s*(?:个)?\s*(?:周|星期|礼拜)(?!\s*[一二三四五六日天末1-7])|\bnext\s+week\b/.exec(text);
    if (match) {
      const todayWeekday = weekdayOf(today);
      const monday = addDaysToKey(today, -((todayWeekday + 6) % 7));
      const weeks = match[1] === "下下" ? 2 : 1;
      const weekday = (weekdayOf(splitKey(base) ? base : today) + 6) % 7;
      push(addDaysToKey(monday, weeks * 7 + weekday), match.index, match[0].length);
    }
  }
  // next friday / friday
  {
    const match = /\b(next\s+)?(sun|mon|tues?|wed(?:nes)?|thu(?:rs)?|fri|sat(?:ur)?)(?:day)?\b/i.exec(text);
    if (match) {
      const target = EN_WEEKDAY[match[2].slice(0, 3).toLowerCase()];
      const todayWeekday = weekdayOf(today);
      const monday = addDaysToKey(today, -((todayWeekday + 6) % 7));
      push(match[1] ? addDaysToKey(monday, 7 + ((target + 6) % 7)) : addDaysToKey(today, (target - todayWeekday + 7) % 7), match.index, match[0].length);
    }
  }
  // 下个月5号 / 月底
  {
    const next = new RegExp(`下个?月\\s*${NUM}\\s*[号日]`).exec(text);
    if (next) {
      const d = smartNumber(next[1]);
      const { y, m } = splitKey(today)!;
      const [ny, nm] = m === 12 ? [y + 1, 1] : [y, m + 1];
      if (d && validDay(ny, nm, d)) push(keyOf(ny, nm, d), next.index, next[0].length);
    }
    const end = /(?:这个?|本)?月底/.exec(text);
    if (end) {
      const { y, m } = splitKey(today)!;
      push(keyOf(y, m, new Date(Date.UTC(y, m, 0)).getUTCDate()), end.index, end[0].length);
    }
  }
  // 20-22号: a run of days with one 号 for both ends (not 「3-5日内」).
  {
    const match = new RegExp(`(?<![\\d月/.\\-])${NUM}\\s*(?:-|~|—|–|到|至)\\s*${NUM}\\s*[号日](?!\\s*(?:内|后|之后|以后|有效))`).exec(text);
    const first = match ? smartNumber(match[1]) : null;
    const last = match ? smartNumber(match[2]) : null;
    const key = first ? nextDayOfMonth(first, today, base) : null;
    if (match && key && last) {
      const { y, m } = splitKey(key)!;
      const [ey, em] = last > first! ? [y, m] : m === 12 ? [y + 1, 1] : [y, m + 1];
      if (validDay(ey, em, last)) push(key, match.index, match[0].length, keyOf(ey, em, last));
    }
  }
  // 20号 / 20日 (not 「3日内」「3日后」) and 1号到3号
  {
    const re = new RegExp(`(?<![\\d月/.\\-])${NUM}\\s*[号日](?!\\s*(?:内|后|之后|以后|有效))`, "g");
    for (let match = re.exec(text); match; match = re.exec(text)) {
      const d = smartNumber(match[1]);
      if (!d) continue;
      const key = nextDayOfMonth(d, today, base);
      if (!key) continue;
      const tail = rangeTail(text.slice(match.index + match[0].length), Number(key.slice(0, 4)), Number(key.slice(5, 7)));
      push(key, match.index, match[0].length + tail.length, tail.endKey);
      break;
    }
  }
  if (!hits.length) return null;
  return hits.sort((a, b) => a.index - b.index || b.length - a.length)[0];
}

// ---- shifts ----

const SHIFT = new RegExp(
  `(推迟|延后|推后|往后(?:挪|推|延|移)?|顺延|后移|延期|晚|\\+|提前|提早|往前(?:挪|提|移)?|前移|早|-)\\s*(?:${NUM}|(\\d+(?:\\.\\d+)?))?\\s*(个)?\\s*(半)?\\s*(?:个)?\\s*(分钟|分|minutes?|mins?|小时|钟头|hours?|hrs?|h|天|日|days?|d|周|星期|礼拜|weeks?|w)(?![a-z])`,
  "i"
);

function readShift(text: string): { minutes: number; days: number; words: string } | null {
  const match = SHIFT.exec(text);
  if (!match) return null;
  const amountText = match[2] ?? match[3];
  const half = !!match[5];
  if (!amountText && !half) return null;
  let amount = amountText ? (match[3] ? Number(match[3]) : smartNumber(amountText)) : 0;
  if (amount === null || !Number.isFinite(amount)) return null;
  if (half) amount += 0.5;
  if (amount <= 0 || amount > 366) return null;
  const sign = /^(提前|提早|往前|前移|早|-)/.test(match[1]) ? -1 : 1;
  const unit = match[6].toLowerCase();
  if (/^(分钟|分|minutes?|mins?)$/.test(unit)) return { minutes: sign * Math.round(amount), days: 0, words: match[0].trim() };
  if (/^(小时|钟头|hours?|hrs?|h)$/.test(unit)) return { minutes: sign * Math.round(amount * 60), days: 0, words: match[0].trim() };
  if (/^(周|星期|礼拜|weeks?|w)$/.test(unit)) return { minutes: 0, days: sign * Math.round(amount * 7), words: match[0].trim() };
  if (!Number.isInteger(amount)) return { minutes: sign * Math.round(amount * 24 * 60), days: 0, words: match[0].trim() };
  return { minutes: 0, days: sign * amount, words: match[0].trim() };
}

function applyShift(base: SmartFields, shift: { minutes: number; days: number; words: string }): SmartOutcome {
  if (!base.date) return { ok: false, error: "还没有日期，先选一天再说「推迟/提前」" };
  if (shift.days) {
    const value: SmartFields = { ...base, date: addDaysToKey(base.date, shift.days), endDate: base.endDate ? addDaysToKey(base.endDate, shift.days) : "" };
    return { ok: true, value: { ...value, via: "shift", summary: `${shift.words} → ${summarize(value)}` } };
  }
  const start = minutesOf(base.time);
  if (start === null) return { ok: false, error: "这个安排只有日期没有几点，按小时挪不了；可以说「推迟1天」或直接写新时间" };
  const moved = start + shift.minutes;
  const dayShift = Math.floor(moved / (24 * 60));
  const clock = ((moved % (24 * 60)) + 24 * 60) % (24 * 60);
  const end = minutesOf(base.endTime);
  let endTime = "";
  if (end !== null && end > start) {
    const endMoved = clock + (end - start);
    endTime = endMoved < 24 * 60 ? clockOf(endMoved) : "";
  }
  const value: SmartFields = { date: addDaysToKey(base.date, dayShift), time: clockOf(clock), endTime, endDate: "" };
  return { ok: true, value: { ...value, via: "shift", summary: `${shift.words} → ${summarize(value)}` } };
}

// ---- pasted mail ----

const MAIL_CUE = /面试|笔试|测评|考试|宣讲|时间|邀请|日期|截止|interview|assessment|schedule/i;

function fromMail(text: string, now: Date, localZone: string): SmartOutcome | null {
  const exam = /笔试|测评|考试|机试|在线测试|OA\b|assessment|online\s+test|AI\s*(?:视频)?面试/i.test(text);
  const found = extractMailTime({ body: text, mailDate: now, exam });
  if (!found) return null;
  const zone = found.timeZone && isValidTimeZone(found.timeZone) ? found.timeZone : "";
  const toLocal = (wall: string): { date: string; time: string } => {
    const [day, clock = ""] = wall.split("T");
    if (!clock || !zone || zone === localZone) return { date: day, time: clock };
    try {
      const at = confirmedWallTime(wall, zone);
      return { date: localKey(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
    } catch {
      return { date: day, time: clock };
    }
  };
  if (found.kind === "slot" && found.localStart) {
    const start = toLocal(found.localStart);
    const end = found.localEnd ? toLocal(found.localEnd) : null;
    const value: SmartFields = { date: start.date, time: start.time, endTime: end && end.date === start.date ? end.time : "", endDate: "" };
    return { ok: true, value: { ...value, via: "mail", summary: `邮件里写的：${summarize(value)}` } };
  }
  const last = found.deadline.slice(0, 10);
  if (!splitKey(last)) return null;
  const first = found.windowStart && splitKey(found.windowStart.slice(0, 10)) && found.windowStart.slice(0, 10) < last ? found.windowStart.slice(0, 10) : "";
  const value: SmartFields = first ? { date: first, time: "", endTime: "", endDate: last } : { date: last, time: "", endTime: "", endDate: "" };
  const clock = found.deadline.slice(11, 16);
  const label = found.kind === "booking" ? `最晚 ${smartDayText(last)}${clock ? ` ${clock}` : ""} 前预约` : `${summarize(value, true)}${clock && !first ? ` ${clock} 前` : ""}`;
  return { ok: true, value: { ...value, via: "mail", summary: `邮件里写的：${label}` } };
}

// ---- the whole sentence ----

/** 「下周同一时间」「周五这个时候」: keep the time (and 「一时」 there is no 1 o'clock). */
const SAME_TIME = /(?:同一|同样的?|一样的?|原来的?)\s*(?:个)?\s*(?:时间|时段|时候|钟点)|这个(?:时候|时间|点)|same\s+time/g;
/** Hours each part of the day covers, to tell whether the time being kept fits 「上午」. */
const PERIOD_HOURS: [RegExp, string, number, number][] = [
  [/凌晨/, "凌晨", 0, 6],
  [/早上|早晨|今早|明早/, "早上", 5, 10],
  [/上午/, "上午", 6, 12],
  [/中午/, "中午", 11, 14],
  [/下午/, "下午", 12, 18],
  [/傍晚/, "傍晚", 17, 20],
  [/晚上|今晚|明晚|夜里|夜间/, "晚上", 18, 24],
];
const PERIOD_EXAMPLE: Record<string, string> = { 凌晨: "5点", 早上: "8点", 上午: "10点", 中午: "12点", 下午: "3点", 傍晚: "6点", 晚上: "8点" };
const CLEAR_TIME = /全天|不定时|没有具体时间|没具体时间|去掉时间|不用时间|只要日期|只有日期|all\s*day/i;
const DEADLINE_WORD = /截止|为止|之前|以前|(?<![提往])前(?!天|面|往|一天)|\bdue\b|\bbefore\b|\bby\b|deadline/i;

/**
 * Reads `text` into schedule fields, or says why it can't. `base` is the
 * value being edited (empty strings for a new one); `now` is the moment
 * 「明天」 counts from; `localZone` is this machine's timezone, which a time
 * pasted from a mail in another zone is converted into.
 */
export function parseSmartTime(text: string, options: { now: Date; base?: Partial<SmartFields>; localZone?: string }): SmartOutcome | null {
  const typed = text.normalize("NFKC").replace(/[​-‍﻿]/g, "").trim();
  if (!typed) return null;
  // Blanked, not removed, so the words around keep their places.
  const raw = typed.length < 28 ? typed.replace(SAME_TIME, (words) => " ".repeat(words.length)) : typed;
  if (!raw.trim()) return null;
  const base: SmartFields = { date: "", time: "", endTime: "", endDate: "", ...options.base };
  const today = localKey(options.now);
  const localZone = options.localZone || Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  const lower = raw.toLowerCase();

  // A paragraph from a mail or an SMS: its labels (面试时间：…) say which date is the one.
  if ((raw.length >= 28 || /\n/.test(raw)) && MAIL_CUE.test(raw)) {
    const mail = fromMail(raw, options.now, localZone);
    if (mail) return mail;
  }

  const shift = readShift(lower);
  const day = findDay(lower, today, base.date);
  // 「推迟到周五」 names a day; 「推迟1天」 only moves it.
  if (shift && !day) return applyShift(base, shift);

  // The day's words out of the way, so 「12月12日」's 12 is not read as 12 o'clock.
  const rest = day ? `${lower.slice(0, day.index)}${" ".repeat(day.length)}${lower.slice(day.index + day.length)}` : lower;
  const clock = findClock(rest, day?.periodHint);
  const clear = CLEAR_TIME.test(lower);
  const deadline = !!day && DEADLINE_WORD.test(lower.replace(/提前|往前/g, ""));
  if (!day && !clock && !clear) {
    // 「上午」 alone: the same question as 「下周三上午」, when the time kept is not a morning one.
    const part = PERIOD_HOURS.find(([re]) => re.test(rest));
    const kept = minutesOf(base.time);
    if (part && base.date && (kept === null || kept < part[2] * 60 || kept >= part[3] * 60)) return { ok: false, error: `${part[1]}几点？比如「${part[1]}${PERIOD_EXAMPLE[part[1]]}」` };
    return null;
  }

  // The day: as said; else the one being edited; else today (tomorrow, when the time has already gone by today).
  let date = day?.key ?? base.date;
  if (!date) {
    const nowMinutes = options.now.getHours() * 60 + options.now.getMinutes();
    date = clock && clock.start <= nowMinutes ? addDaysToKey(today, 1) : today;
  }

  // A run of days (笔试/测评 open 12月1日–3日), or a cut-off: a date, no clock time.
  if (day?.endKey) {
    const value: SmartFields = { date, time: "", endTime: "", endDate: day.endKey };
    return { ok: true, value: { ...value, via: "command", summary: summarize(value) } };
  }
  if (deadline || clear) {
    const value: SmartFields = { date, time: "", endTime: "", endDate: "" };
    const at = clock && deadline ? ` ${clockOf(clock.start)} 前` : "";
    return { ok: true, value: { ...value, via: "command", summary: `${summarize(value, deadline)}${at}${at ? "（记为截止日）" : ""}` } };
  }

  let time = base.time;
  let endTime = base.endTime;
  // 「下周三上午」: which hour of the morning is not said. Keep the time if it is a morning one; otherwise ask.
  if (!clock) {
    const fromDay = day?.periodHint !== undefined && PERIOD_HOURS.find(([re]) => re.test(lower.slice(day.index, day.index + day.length)));
    const part = fromDay || PERIOD_HOURS.find(([re]) => re.test(rest));
    const kept = minutesOf(base.time);
    if (part && (kept === null || kept < part[2] * 60 || kept >= part[3] * 60)) {
      const said = day ? raw.slice(day.index, day.index + day.length).trim() : "";
      return { ok: false, error: `${part[1]}几点？比如「${said}${fromDay ? "" : part[1]}${PERIOD_EXAMPLE[part[1]]}」` };
    }
  }
  if (clock) {
    time = clockOf(clock.start);
    if (clock.end !== null) endTime = clockOf(clock.end);
    else {
      // A new start keeps the slot's length (14:00–14:30 moved to 16:00 → 16:00–16:30).
      const oldStart = minutesOf(base.time);
      const oldEnd = minutesOf(base.endTime);
      endTime = oldStart !== null && oldEnd !== null && oldEnd > oldStart && clock.start + (oldEnd - oldStart) < 24 * 60 ? clockOf(clock.start + (oldEnd - oldStart)) : "";
    }
  }
  // A window moved to a new first day keeps its length.
  let endDate = "";
  if (!time && base.endDate && base.date && day) endDate = addDaysToKey(date, dayIndex(base.endDate) - dayIndex(base.date));
  const value: SmartFields = { date, time, endTime: time ? endTime : "", endDate };
  return { ok: true, value: { ...value, via: "command", summary: summarize(value) } };
}

/** Quick moves for the buttons under the box: +1 day, −1 day, +1 hour, −1 hour, next week. */
export function shiftFields(base: SmartFields, by: { days?: number; minutes?: number }): SmartFields | null {
  const outcome = applyShift(base, { days: by.days ?? 0, minutes: by.minutes ?? 0, words: "" });
  return outcome.ok ? { date: outcome.value.date, time: outcome.value.time, endTime: outcome.value.endTime, endDate: outcome.value.endDate } : null;
}

/**
 * A time picked out of the original mail (「看原邮件」), as the fields of the
 * schedule being edited. A time written in another zone is turned into this
 * machine's; a deadline keeps only its day, the way a step stores one.
 */
export function candidateFields(
  candidate: { kind: "slot" | "deadline" | "window" | "day"; localStart: string; localEnd: string; timeZone: string },
  localZone: string = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
): SmartFields | null {
  const zone = candidate.timeZone && isValidTimeZone(candidate.timeZone) ? candidate.timeZone : "";
  const toLocal = (wall: string): { date: string; time: string } | null => {
    const [day, clock = ""] = wall.split("T");
    if (!splitKey(day)) return null;
    if (!clock || !zone || zone === localZone) return { date: day, time: clock.slice(0, 5) };
    try {
      const at = confirmedWallTime(wall.slice(0, 16), zone);
      return { date: localKey(at), time: `${pad(at.getHours())}:${pad(at.getMinutes())}` };
    } catch {
      return { date: day, time: clock.slice(0, 5) };
    }
  };
  if (candidate.kind === "slot") {
    const start = toLocal(candidate.localStart);
    if (!start) return null;
    const end = candidate.localEnd ? toLocal(candidate.localEnd) : null;
    if (!start.time) return { date: start.date, time: "", endTime: "", endDate: "" };
    return { date: start.date, time: start.time, endTime: end && end.date === start.date && end.time > start.time ? end.time : "", endDate: "" };
  }
  const first = candidate.localStart.slice(0, 10);
  if (!splitKey(first)) return null;
  if (candidate.kind === "window") {
    const last = candidate.localEnd.slice(0, 10);
    return { date: first, time: "", endTime: "", endDate: splitKey(last) && last > first ? last : "" };
  }
  return { date: first, time: "", endTime: "", endDate: "" };
}
