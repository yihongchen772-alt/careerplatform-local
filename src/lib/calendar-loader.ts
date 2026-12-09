import { db } from "@/lib/db";
import { STAGE_LABELS } from "@/lib/stage-labels";
import { kindFromText, localDayKey, scheduleKindOf, stageRowItem } from "@/lib/interview-schedule";
import { eventItem, scheduleRowSelect } from "@/lib/schedule-loader";
import { loadMailSources } from "@/lib/mail-source";
import type { CalendarEntry } from "@/lib/calendar-entries";

/**
 * Everything 日历表 shows, as entries the board can draw, drag and open:
 * 投递 steps with a time or a deadline, calendar items, dated 待办, 岗位池
 * deadlines and 跟进 days. History goes back four months.
 */

const DAY = 86_400_000;
const isUtcMidnight = (date: Date) => date.getUTCHours() === 0 && date.getUTCMinutes() === 0 && date.getUTCSeconds() === 0 && date.getUTCMilliseconds() === 0;
const dayIso = (key: string) => `${key}T00:00:00.000Z`;

export async function loadCalendarEntries(userId: string, now: number): Promise<CalendarEntry[]> {
  const since = new Date(now - 120 * DAY);
  const [positions, stageRows, tasks, contacts, events, sources] = await Promise.all([
    db.position.findMany({
      where: { userId, status: { not: "APPLIED" }, deadline: { not: null, gte: since } },
      select: { id: true, title: true, deadline: true, company: { select: { name: true } } },
    }),
    db.stageHistory.findMany({
      where: { nextDeadline: { not: null, gte: since }, application: { userId } },
      select: { ...scheduleRowSelect, application: { select: { id: true, title: true, currentStage: true, currentStageDate: true, company: { select: { name: true } } } } },
    }),
    db.personalTask.findMany({
      // A mail's 待办 that is done was written to the calendar, set aside or
      // dealt with: its time is drawn from the step or item, not twice.
      where: { userId, dueDate: { not: null }, OR: [{ done: false }, { dueDate: { gte: since }, sourceMailKey: null }] },
      select: { id: true, title: true, done: true, dueDate: true, dueDateEnd: true, sourceMailKey: true },
    }),
    db.contact.findMany({
      where: { userId, nextFollowUpAt: { not: null, gte: since } },
      select: { id: true, name: true, companyName: true, nextFollowUpAt: true },
    }),
    // A 投递 step's calendar copy is drawn from the step itself.
    db.calendarEvent.findMany({
      where: { userId, stageHistoryId: null, OR: [{ completedAt: null }, { startsAt: { gte: since } }] },
      select: { id: true, title: true, description: true, startsAt: true, endsAt: true, allDay: true, dateKey: true, meetingInfo: true, source: true, completedAt: true, reminders: { select: { offsetMinutes: true } } },
    }),
    loadMailSources(userId, new Date(now - 365 * DAY)),
  ]);

  const entries: CalendarEntry[] = [];

  // Two rows of one 投递 with the same step and time would draw the same chip twice.
  const seenSteps = new Set<string>();
  for (const row of stageRows) {
    const app = row.application;
    const at = row.nextDeadline!;
    const title = `${app.company.name} · ${row.stageLabel?.trim() || STAGE_LABELS[row.stage]}`;
    const startsAt = row.nextHasTime ? at.toISOString() : dayIso(at.toISOString().slice(0, 10));
    const endsAt = row.nextDeadlineEnd ? (row.nextHasTime ? row.nextDeadlineEnd.toISOString() : dayIso(row.nextDeadlineEnd.toISOString().slice(0, 10))) : null;
    const twin = `${app.id}|${title}|${startsAt}|${endsAt ?? ""}`;
    if (seenSteps.has(twin)) continue;
    seenSteps.add(twin);
    entries.push({
      key: `stage:${row.id}`,
      kind: "stage",
      id: row.id,
      look: scheduleKindOf(row.stage),
      title,
      detail: app.title,
      startsAt,
      endsAt,
      timed: row.nextHasTime,
      done: !!row.completedAt,
      href: `/applications/${app.id}`,
      item: { ...stageRowItem({ id: app.id, title: app.title, companyName: app.company.name, currentStage: app.currentStage, currentStageDate: app.currentStageDate }, row)!, mailSource: sources.stage.get(row.id) ?? null },
      mail: sources.stage.get(row.id) ?? null,
    });
  }

  for (const event of events) {
    const item = { ...eventItem(event), mailSource: sources.event.get(event.id) ?? null };
    entries.push({
      key: `event:${event.id}`,
      kind: "event",
      id: event.id,
      look: item.kind,
      title: event.title,
      detail: event.source === "email" ? "邮件里读到的日程" : null,
      startsAt: item.startsAt,
      endsAt: item.endsAt,
      timed: !event.allDay,
      done: !!event.completedAt,
      href: `/calendar/events?id=${event.id}`,
      item,
      mail: sources.event.get(event.id) ?? null,
    });
  }

  for (const task of tasks) {
    const due = task.dueDate!;
    const timed = !isUtcMidnight(due);
    entries.push({
      key: `task:${task.id}`,
      kind: "task",
      id: task.id,
      look: kindFromText(task.title),
      title: `📌 ${task.title}`,
      detail: task.sourceMailKey ? "邮件里的待办" : "待办",
      startsAt: timed ? due.toISOString() : dayIso(due.toISOString().slice(0, 10)),
      endsAt: task.dueDateEnd ? (timed ? null : dayIso(task.dueDateEnd.toISOString().slice(0, 10))) : null,
      timed,
      done: task.done,
      href: "/dashboard",
      item: null,
      mail: null,
    });
  }

  for (const position of positions) {
    const due = position.deadline!;
    const timed = !isUtcMidnight(due);
    entries.push({
      key: `position:${position.id}`,
      kind: "position",
      id: position.id,
      look: "deadline",
      title: `${position.company.name} · ${position.title} 投递截止`,
      detail: "岗位池",
      startsAt: timed ? due.toISOString() : dayIso(due.toISOString().slice(0, 10)),
      endsAt: null,
      timed,
      done: false,
      href: "/pool",
      item: null,
      mail: null,
    });
  }

  for (const contact of contacts) {
    const due = contact.nextFollowUpAt!;
    const timed = !isUtcMidnight(due);
    entries.push({
      key: `contact:${contact.id}`,
      kind: "contact",
      id: contact.id,
      look: "event",
      title: `📇 跟进 ${contact.name}`,
      detail: contact.companyName ? `人脉 · ${contact.companyName}` : "人脉",
      startsAt: timed ? due.toISOString() : dayIso(due.toISOString().slice(0, 10)),
      endsAt: null,
      timed,
      done: false,
      href: "/contacts",
      item: null,
      mail: null,
    });
  }

  return entries;
}

/** Today in this machine's zone, for the board's first month. */
export function todayKey(now: number): string {
  return localDayKey(new Date(now));
}
