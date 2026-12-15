/**
 * 「这周投了几家」「上个月面了几场」: counted by the program over a date range,
 * so 小欧 never estimates them by reading a long list. Pure functions; the
 * database read lives in workspace-tools.
 */

export type ActivityPeriod =
  | "today"
  | "yesterday"
  | "this_week"
  | "last_week"
  | "this_month"
  | "last_month"
  | "last_7_days"
  | "last_30_days"
  | "next_7_days";

export const ACTIVITY_PERIODS: ActivityPeriod[] = ["today", "yesterday", "this_week", "last_week", "this_month", "last_month", "last_7_days", "last_30_days", "next_7_days"];

const PERIOD_LABELS: Record<ActivityPeriod, string> = {
  today: "今天",
  yesterday: "昨天",
  this_week: "本周",
  last_week: "上周",
  this_month: "本月",
  last_month: "上个月",
  last_7_days: "最近 7 天",
  last_30_days: "最近 30 天",
  next_7_days: "接下来 7 天",
};

/** Days as YYYY-MM-DD; `to` is the first day after the range. */
export type ActivityRange = { from: string; to: string; label: string };

export type ActivityStageRow = {
  id: string;
  stage: string;
  stageLabel?: string | null;
  enteredAt: Date;
  nextDeadline?: Date | null;
  nextHasTime?: boolean | null;
};

export type ActivityApplication = {
  id: string;
  company: string;
  title: string;
  track?: string | null;
  appliedDate: Date;
  stages: ActivityStageRow[];
};

export type ActivityKind = "applied" | "exam" | "interview" | "offer" | "ended";

export type ActivityEvent = {
  kind: ActivityKind;
  applicationId: string;
  company: string;
  title: string;
  day: string;
  /** HH:mm when the record has a clock time. */
  time: string | null;
  label: string;
  /** Not happened yet (an interview later this week). */
  upcoming: boolean;
  /** The round has no time of its own; dated by when it was recorded. */
  datedByRecord: boolean;
};

const KIND_LABELS: Record<ActivityKind, string> = { applied: "投递", exam: "笔试/测评", interview: "面试", offer: "Offer", ended: "结束" };
const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const MAX_SPAN_DAYS = 400;
const MAX_LINES = 80;

const pad = (n: number) => String(n).padStart(2, "0");
const localDay = (date: Date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
function addDays(day: string, days: number): string {
  const [y, m, d] = day.split("-").map(Number);
  return localDay(new Date(y, m - 1, d + days));
}
function weekdayOf(day: string): string {
  const [y, m, d] = day.split("-").map(Number);
  return WEEKDAYS[new Date(y, m - 1, d).getDay()];
}

/**
 * A date-only value is stored as UTC midnight of its day: read it as that day
 * wherever the computer is. A real timestamp is read in local time.
 */
export function activityDay(date: Date, hasTime = false): string {
  const utcMidnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
  return !hasTime && utcMidnight ? date.toISOString().slice(0, 10) : localDay(date);
}

/** 2026-12-01, 2026/12/1, 2026年12月1日, 12-01 (this year); 2026-12 means the whole month. */
function parseDay(raw: string, now: Date, end = false): string | null {
  const text = raw.trim();
  if (!text) return null;
  const full = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(text);
  if (full) {
    const [y, m, d] = [Number(full[1]), Number(full[2]), Number(full[3])];
    const date = new Date(y, m - 1, d);
    return date.getMonth() === m - 1 && date.getDate() === d ? localDay(date) : null;
  }
  const month = /^(\d{4})\s*[-/.年]\s*(\d{1,2})\s*月?$/.exec(text);
  if (month) {
    const [y, m] = [Number(month[1]), Number(month[2])];
    if (m < 1 || m > 12) return null;
    return end ? localDay(new Date(y, m, 0)) : localDay(new Date(y, m - 1, 1));
  }
  const short = /^(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(text);
  if (short) return parseDay(`${now.getFullYear()}-${short[1]}-${short[2]}`, now, end);
  return null;
}

/** The range a call asks for: a named period, or from / to (both days included). */
export function parseActivityRange(args: { period?: string; from?: string; to?: string }, now = new Date()): ActivityRange | { error: string } {
  const today = localDay(now);
  const period = String(args.period || "").trim() as ActivityPeriod;
  const fromRaw = String(args.from || "").trim();
  const toRaw = String(args.to || "").trim();
  if (fromRaw || toRaw) {
    const from = parseDay(fromRaw || toRaw, now);
    const last = parseDay(toRaw || fromRaw, now, true);
    if (!from || !last) return { error: "日期看不懂：from / to 请用 YYYY-MM-DD（如 2026-12-01）" };
    if (last < from) return { error: "结束日期早于开始日期" };
    const to = addDays(last, 1);
    const [fy, fm, fd] = from.split("-").map(Number);
    const [ty, tm, td] = to.split("-").map(Number);
    const span = Math.round((new Date(ty, tm - 1, td).getTime() - new Date(fy, fm - 1, fd).getTime()) / 86_400_000);
    if (span > MAX_SPAN_DAYS) return { error: `一次最多统计 ${MAX_SPAN_DAYS} 天，请缩小范围` };
    return { from, to, label: from === last ? from : `${from} ~ ${last}` };
  }
  const weekStart = addDays(today, -((now.getDay() + 6) % 7));
  const [y, m] = [now.getFullYear(), now.getMonth()];
  const ranges: Record<ActivityPeriod, [string, string]> = {
    today: [today, addDays(today, 1)],
    yesterday: [addDays(today, -1), today],
    this_week: [weekStart, addDays(weekStart, 7)],
    last_week: [addDays(weekStart, -7), weekStart],
    this_month: [localDay(new Date(y, m, 1)), localDay(new Date(y, m + 1, 1))],
    last_month: [localDay(new Date(y, m - 1, 1)), localDay(new Date(y, m, 1))],
    last_7_days: [addDays(today, -6), addDays(today, 1)],
    last_30_days: [addDays(today, -29), addDays(today, 1)],
    next_7_days: [today, addDays(today, 7)],
  };
  const chosen: ActivityPeriod = ACTIVITY_PERIODS.includes(period) ? period : "last_7_days";
  const [from, to] = ranges[chosen];
  return { from, to, label: `${PERIOD_LABELS[chosen]}（${from} ~ ${addDays(to, -1)}）` };
}

function stageKind(stage: string): ActivityKind | null {
  if (stage === "ASSESSMENT" || stage === "OA" || stage === "AI_INTERVIEW") return "exam";
  if (stage.startsWith("INTERVIEW") || stage === "HR_INTERVIEW") return "interview";
  if (stage === "OFFER" || stage === "ACCEPTED") return "offer";
  if (stage === "REJECTED" || stage === "WITHDRAWN" || stage === "CANCELLED" || stage === "DECLINED") return "ended";
  return null;
}

const STAGE_WORDS: Record<string, string> = {
  ASSESSMENT: "测评", OA: "笔试", AI_INTERVIEW: "AI 面试", INTERVIEW_1: "一面", INTERVIEW_2: "二面", INTERVIEW_3: "三面", HR_INTERVIEW: "HR 面",
  OFFER: "Offer", ACCEPTED: "接受 Offer", REJECTED: "被拒", WITHDRAWN: "主动撤回", CANCELLED: "岗位取消", DECLINED: "拒了 Offer",
};

/** Everything that happened (or is scheduled) in the range, oldest first. */
export function collectActivity(apps: ActivityApplication[], range: ActivityRange, now = new Date()): ActivityEvent[] {
  const events: ActivityEvent[] = [];
  const today = localDay(now);
  const inRange = (day: string) => day >= range.from && day < range.to;
  for (const app of apps) {
    const base = { applicationId: app.id, company: app.company, title: app.title };
    const appliedDay = activityDay(app.appliedDate);
    if (inRange(appliedDay)) events.push({ ...base, kind: "applied", day: appliedDay, time: null, label: "投递", upcoming: appliedDay > today, datedByRecord: false });
    for (const row of app.stages) {
      const kind = stageKind(row.stage);
      if (!kind) continue;
      // A round happens when it was scheduled; one recorded without a time is dated by when it was recorded.
      const scheduled = (kind === "exam" || kind === "interview") && row.nextDeadline ? row.nextDeadline : null;
      const at = scheduled || row.enteredAt;
      const hasTime = !!scheduled && !!row.nextHasTime;
      const day = activityDay(at, hasTime);
      if (!inRange(day)) continue;
      const custom = String(row.stageLabel || "").trim();
      const word = STAGE_WORDS[row.stage] || row.stage;
      events.push({
        ...base,
        kind,
        day,
        time: hasTime ? `${pad(at.getHours())}:${pad(at.getMinutes())}` : null,
        label: custom && custom !== word ? `${word}（${custom}）` : word,
        upcoming: hasTime ? at.getTime() > now.getTime() : day > today,
        datedByRecord: (kind === "exam" || kind === "interview") && !scheduled,
      });
    }
  }
  const order = { applied: 0, exam: 1, interview: 2, offer: 3, ended: 4 };
  return events.sort((a, b) => a.day.localeCompare(b.day) || (a.time || "").localeCompare(b.time || "") || order[a.kind] - order[b.kind] || a.company.localeCompare(b.company, "zh-CN"));
}

export type ActivityTotals = Record<ActivityKind, number> & { examUpcoming: number; interviewUpcoming: number };

/** Rounds count as rounds (面了几场); 投递 / Offer / 结束 count each 投递 once. */
export function activityTotals(events: ActivityEvent[]): ActivityTotals {
  const once = (kind: ActivityKind) => new Set(events.filter((e) => e.kind === kind).map((e) => e.applicationId)).size;
  return {
    applied: once("applied"),
    exam: events.filter((e) => e.kind === "exam").length,
    interview: events.filter((e) => e.kind === "interview").length,
    offer: once("offer"),
    ended: once("ended"),
    examUpcoming: events.filter((e) => e.kind === "exam" && e.upcoming).length,
    interviewUpcoming: events.filter((e) => e.kind === "interview" && e.upcoming).length,
  };
}

function line(event: ActivityEvent, withDay: boolean): string {
  const when = withDay ? `${event.day.slice(5)} ${weekdayOf(event.day)}${event.time ? ` ${event.time}` : ""}` : event.time || "";
  const flags = [event.upcoming ? "还没到" : "", event.datedByRecord ? "没记时间，按记录日期" : ""].filter(Boolean).join("，");
  return `- ${when ? `${when} ` : ""}${event.label}：${event.company} · ${event.title} [投递ID:${event.applicationId}]${flags ? `（${flags}）` : ""}`;
}

export function formatActivity(events: ActivityEvent[], range: ActivityRange, options: { groupBy?: string; trackLabel?: string } = {}): { content: string; summary: string } {
  const totals = activityTotals(events);
  const part = (kind: "exam" | "interview") => {
    const all = totals[kind];
    const ahead = kind === "exam" ? totals.examUpcoming : totals.interviewUpcoming;
    return `${KIND_LABELS[kind]} ${all} 场${!ahead ? "" : ahead === all ? "（都还没到）" : `（已做 ${all - ahead}，还没到 ${ahead}）`}`;
  };
  const endedWords = [...new Set(events.filter((e) => e.kind === "ended").map((e) => e.label.replace(/（.*$/, "")))];
  const headline = `投递 ${totals.applied} 家 · ${part("exam")} · ${part("interview")} · Offer ${totals.offer} 家 · 结束 ${totals.ended} 家${endedWords.length ? `（${endedWords.join("、")}）` : ""}`;
  const head = [
    `时间范围：${range.label}${options.trackLabel ? `；招聘轨道：${options.trackLabel}` : ""}`,
    `合计：${headline}`,
    "（数字由程序按记录精确统计，直接用，不要自己再数。面试和笔试按记录里的安排时间算，没记时间的按进入这一轮的日期算；投递、Offer、结束按家数，笔试和面试按场数。）",
  ];
  if (!events.length) return { content: `${head.join("\n")}\n\n这段时间没有任何投递、笔面试或结果记录。`, summary: `${range.label}：没有记录` };
  const groupBy = options.groupBy === "company" || options.groupBy === "kind" ? options.groupBy : "day";
  const body: string[] = [];
  let shown = 0;
  const push = (text: string) => { if (shown < MAX_LINES) body.push(text); shown++; };
  if (groupBy === "day") {
    let current = "";
    for (const event of events) {
      if (event.day !== current) { current = event.day; push(`\n${event.day} ${weekdayOf(event.day)}`); }
      push(line(event, false));
    }
  } else if (groupBy === "company") {
    const byCompany = new Map<string, ActivityEvent[]>();
    for (const event of events) byCompany.set(event.company, [...(byCompany.get(event.company) || []), event]);
    for (const [company, list] of [...byCompany].sort((a, b) => b[1].length - a[1].length)) {
      push(`\n${company}（${list.length} 条）`);
      for (const event of list) push(line(event, true));
    }
  } else {
    for (const kind of ["applied", "exam", "interview", "offer", "ended"] as ActivityKind[]) {
      const list = events.filter((e) => e.kind === kind);
      if (!list.length) continue;
      push(`\n${KIND_LABELS[kind]}（${list.length}）`);
      for (const event of list) push(line(event, true));
    }
  }
  const cut = shown > MAX_LINES ? `\n…还有 ${shown - MAX_LINES} 行没列出（合计数字已含全部），要看可缩小时间范围再查。` : "";
  return { content: `${head.join("\n")}\n${body.join("\n")}${cut}`, summary: `${range.label}：${headline}` };
}
