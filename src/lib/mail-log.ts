import { db } from "@/lib/db";
import { mailTime, mailTimeOver } from "@/lib/mail-time";
import { mailHeadersOf, mailRuleFor, parseMailRules, suggestMailRule, type MailRule } from "@/lib/mail-rules";
import { mailLogVerdict, type MailLogVerdict } from "@/lib/mail-log-status";
import { stageRowItem, type ScheduleItem } from "@/lib/interview-schedule";
import { eventItem, scheduleRowSelect } from "@/lib/schedule-loader";

/**
 * 「邮件识别记录」: the job-search mail read lately, newest first, each with
 * what it did about the calendar and why — and what was written, so it can be
 * changed or undone from here.
 */

export type MailLogRow = MailLogVerdict & {
  taskId: string;
  receivedAt: string;
  /** 「笔试通知」 */
  type: string;
  company: string | null;
  /** The AI's one-line reading of the mail. */
  summary: string;
  subject: string;
  from: string;
  /** For 「加入日历…」: the reading, to check and correct. */
  draft: unknown;
  time: { startsAt: string; endsAt: string | null; hasTime: boolean } | null;
  evidence: string | null;
  /** What the mail wrote, when it is still there: 改时间 opens it. */
  item: ScheduleItem | null;
  /** 「以后这类邮件…」: the words to offer. */
  suggestion: { subject: string; from: string; sharedSender: boolean };
};

const MAIL_TITLE = /^([^：]+)：(.+)$/;

export async function loadMailLog(userId: string, now: number, days = 60): Promise<{ rows: MailLogRow[]; rules: MailRule[] }> {
  const [tasks, user] = await Promise.all([
    db.personalTask.findMany({
      where: { userId, sourceMailKey: { not: null }, createdAt: { gte: new Date(now - days * 86_400_000) } },
      select: { id: true, title: true, note: true, createdAt: true, done: true, mailEventDraft: true, mailEventId: true, mailAppliedAt: true, mailUndoneAt: true, mailUndo: true, mailOutcome: true, application: { select: { company: { select: { name: true } } } } },
      orderBy: { createdAt: "desc" },
      take: 500,
    }),
    db.user.findUnique({ where: { id: userId }, select: { mailRules: true } }),
  ]);
  const rules = parseMailRules(user?.mailRules);

  // What the mail wrote: a 投递's step, or a calendar item.
  const stageIds = new Set<string>();
  const eventIds = new Set<string>();
  const written = new Map<string, { stage?: string; event?: string }>();
  for (const task of tasks) {
    if (task.mailUndoneAt) continue;
    const undo = task.mailUndo && typeof task.mailUndo === "object" ? (task.mailUndo as Record<string, unknown>) : null;
    const stage = undo?.kind === "stage" && typeof undo.stageHistoryId === "string" ? undo.stageHistoryId : undefined;
    const event = task.mailEventId ?? ((undo?.kind === "event" || undo?.kind === "move") && typeof undo.eventId === "string" ? undo.eventId : undefined);
    if (stage) stageIds.add(stage);
    if (event) eventIds.add(event);
    if (stage || event) written.set(task.id, { stage, event });
  }
  const [stageRows, events] = await Promise.all([
    stageIds.size
      ? db.stageHistory.findMany({
          where: { id: { in: [...stageIds] }, application: { userId } },
          select: { ...scheduleRowSelect, application: { select: { id: true, title: true, currentStage: true, currentStageDate: true, company: { select: { name: true } } } } },
        })
      : [],
    eventIds.size
      ? db.calendarEvent.findMany({
          where: { id: { in: [...eventIds] }, userId },
          select: { id: true, title: true, description: true, startsAt: true, endsAt: true, allDay: true, dateKey: true, meetingInfo: true, source: true, stageHistoryId: true, reminders: { select: { offsetMinutes: true } } },
        })
      : [],
  ]);
  const stageItems = new Map<string, ScheduleItem>();
  for (const row of stageRows) {
    const app = row.application;
    const item = stageRowItem({ id: app.id, title: app.title, companyName: app.company.name, currentStage: app.currentStage, currentStageDate: app.currentStageDate }, row);
    if (item) stageItems.set(row.id, item);
  }
  // A calendar copy of a 投递 step is changed on the step.
  const eventItems = new Map<string, ScheduleItem>();
  for (const event of events) if (!event.stageHistoryId) eventItems.set(event.id, eventItem(event));

  const rows = tasks.map((task): MailLogRow => {
    const headers = mailHeadersOf(task.note);
    const time = mailTime(task.mailEventDraft);
    const parts = MAIL_TITLE.exec(task.title);
    const company = task.application?.company.name ?? (parts?.[2]?.trim() || null);
    const verdict = mailLogVerdict(task, time ? { hasTime: time.hasTime, over: mailTimeOver(time) <= now } : null, task.mailOutcome === "rule" ? mailRuleFor(rules, headers) : null);
    const wrote = written.get(task.id);
    const item = wrote?.stage ? stageItems.get(wrote.stage) : wrote?.event ? eventItems.get(wrote.event) : undefined;
    const receivedAt = task.createdAt.toISOString();
    const evidence = time?.evidence?.trim() || null;
    return {
      ...verdict,
      taskId: task.id,
      receivedAt,
      type: parts?.[1]?.trim() || task.title,
      company,
      summary: (task.note ?? "").split("\n")[0]?.trim() ?? "",
      subject: headers.subject,
      from: headers.from,
      draft: task.mailEventDraft ?? null,
      time: time ? { startsAt: time.startsAt.toISOString(), endsAt: time.endsAt?.toISOString() ?? null, hasTime: time.hasTime } : null,
      evidence,
      item: item && verdict.onCalendar ? { ...item, mailSource: { taskId: task.id, subject: headers.subject, from: headers.from, receivedAt, evidence } } : null,
      suggestion: suggestMailRule({ subject: headers.subject, from: headers.from, company }),
    };
  });
  return { rows, rules };
}
