import type { ApplicationStage, Prisma } from "@prisma/client";
import { mailTime, mailTimeOver } from "@/lib/mail-time";
import { isTerminalStage, kindFromText, nextInterviewRound, stageFromText, targetStageFor } from "@/lib/interview-schedule";
import { EXAM_OR_INTERVIEW, MAIL_RESCHEDULE, RECRUIT_EVENT, mailIsAfterthought } from "@/lib/mail-time-extract";
import { fold, mentions } from "@/lib/mail-application-match";
import { companyOf, sameMailCompany } from "@/lib/mail-company";
import { rowForSchedule } from "@/lib/schedule-target";
import {
  DEFAULT_REMIND_MINUTES,
  dayKeyIn,
  loadSchedule,
  sameSchedule,
  scheduleOf,
  storeSchedule,
  syncApplicationEvents,
  type StageSchedule,
  type StoredSchedule,
} from "@/lib/stage-schedule";

/**
 * Interview and 笔试 times recognised in mail go straight onto the calendar:
 * onto the matched 投递's current step when there is one, otherwise as a
 * calendar item of their own. Each write is recorded on the mail's task so
 * the 自动更新 banner can show it and 撤销 can put things back.
 */

/** A calendar item's own time, as it was before a 改期 mail moved it. */
export type StoredEventTime = { startsAt: string; endsAt: string | null; allDay: boolean; dateKey: string; meetingInfo: string | null };

export type MailUndo =
  | { kind: "stage"; stageHistoryId: string; written: StoredSchedule; previous: StoredSchedule }
  | { kind: "event"; eventId: string }
  /** A 改期 mail moved a calendar item (not a 投递's step) to its new time. */
  | { kind: "move"; eventId: string; written: StoredEventTime; previous: StoredEventTime };

export type MailApplyResult =
  /** moved: the step had another time, and the mail says the time changed (改期). */
  | { status: "stage"; applicationId: string; stageHistoryId: string; moved?: boolean }
  | { status: "event"; eventId: string }
  /** A 改期 mail moved a calendar item that an earlier mail made. */
  | { status: "moved"; eventId: string }
  /**
   * Already there (a reminder or a second copy of the same invitation);
   * decided: the applicant settled this slot before (撤销/删除/改了时间);
   * booked: a slot is booked, so a 「预约截止」 reminder is not needed.
   */
  | { status: "same"; why?: "decided" | "booked" }
  /** The 投递 has a time the user typed; left for them to choose. */
  | { status: "conflict"; existing: Date }
  /** optional: a 宣讲会, which waits to be picked; it is not an appointment the applicant has. */
  | { status: "skipped"; reason: "handled" | "no-time" | "past" | "missing" | "optional" };

const taskSelect = {
  id: true,
  userId: true,
  title: true,
  note: true,
  mailEventDraft: true,
  mailEventId: true,
  mailAppliedAt: true,
  mailUndoneAt: true,
  applicationId: true,
  createdAt: true,
  application: {
    select: {
      id: true,
      userId: true,
      currentStage: true,
      currentStageDate: true,
      stageHistory: { select: { id: true, stage: true, enteredAt: true, nextDeadline: true, nextDeadlineEnd: true, nextHasTime: true, meetingInfo: true, remindMinutes: true, scheduleSource: true, completedAt: true } },
    },
  },
} satisfies Prisma.PersonalTaskSelect;

/**
 * Other mails about the same slot (a notice, a reminder, a change of room)
 * that were imported before and still wait: they are answered by this one.
 */
async function settleSiblings(tx: Prisma.TransactionClient, input: { userId: string; taskId: string; taskTitle: string; before: Date; startsAt: Date; eventId: string | null; applicationId: string | null; titles: string[] }) {
  const waiting = await tx.personalTask.findMany({
    where: { userId: input.userId, id: { not: input.taskId }, done: false, mailEventId: null, mailAppliedAt: null, mailUndoneAt: null },
    select: { id: true, title: true, applicationId: true, mailEventDraft: true, sourceMailKey: true, createdAt: true },
  });
  for (const sibling of waiting) {
    const time = mailTime(sibling.mailEventDraft);
    if (!time) {
      // An earlier 「时间另行通知」 from the same company about the same kind of thing: this is that notice.
      const sameSender = input.applicationId && sibling.applicationId ? sibling.applicationId === input.applicationId : sameMailCompany(sibling.title, input.taskTitle);
      if (sibling.sourceMailKey && sameSender && sibling.createdAt <= input.before && EXAM_OR_INTERVIEW.test(sibling.title) && /面试|interview/i.test(sibling.title) === /面试|interview/i.test(input.taskTitle)) {
        await tx.personalTask.update({ where: { id: sibling.id }, data: { mailEventId: input.eventId, done: true } });
      }
      continue;
    }
    if (time.startsAt.getTime() !== input.startsAt.getTime()) continue;
    const same = input.applicationId
      ? sibling.applicationId === input.applicationId
      : !sibling.applicationId && (input.titles.includes(sibling.title) || (!!time.title && input.titles.includes(time.title)));
    if (same) await tx.personalTask.update({ where: { id: sibling.id }, data: { mailEventId: input.eventId, done: true } });
  }
}

/**
 * Items made before same-company mails were merged: two mails' wordings of one
 * 测评, side by side on one day. One stays, with whichever link there is.
 */
export async function mergeDuplicateMailEvents(tx: Prisma.TransactionClient, userId: string): Promise<number> {
  const events = await tx.calendarEvent.findMany({
    where: { userId, stageHistoryId: null, source: "email", allDay: true },
    select: { id: true, dateKey: true, meetingInfo: true, completedAt: true, createdAt: true },
    orderBy: { createdAt: "asc" },
  });
  if (events.length < 2) return 0;
  const mails = await tx.personalTask.findMany({ where: { userId, mailEventId: { in: events.map((event) => event.id) } }, select: { id: true, title: true, mailEventId: true, mailUndo: true } });
  const mailsByEvent = new Map<string, typeof mails>();
  for (const mail of mails) {
    if (!mail.mailEventId) continue;
    const list = mailsByEvent.get(mail.mailEventId) ?? [];
    list.push(mail);
    mailsByEvent.set(mail.mailEventId, list);
  }
  const byBucket = new Map<string, typeof events>();
  for (const event of events) {
    const bucketKey = `${event.dateKey}|${event.completedAt ? 1 : 0}`;
    const list = byBucket.get(bucketKey) ?? [];
    list.push(event);
    byBucket.set(bucketKey, list);
  }
  const gone = new Set<string>();
  for (const bucket of byBucket.values()) {
    if (bucket.length < 2) continue;
    for (let i = 0; i < bucket.length; i++) {
      const keep = bucket[i];
      if (gone.has(keep.id)) continue;
      for (let j = i + 1; j < bucket.length; j++) {
        const other = bucket[j];
        if (gone.has(other.id)) continue;
        const keepTitles = (mailsByEvent.get(keep.id) ?? []).map((m) => m.title);
        const otherTitles = (mailsByEvent.get(other.id) ?? []).map((m) => m.title);
        const same = keepTitles.some((a) => otherTitles.some((b) => sameMailCompany(a, b) && kindFromText(a) === kindFromText(b)));
        if (!same) continue;
        if (/https?:/.test(other.meetingInfo ?? "") && !/https?:/.test(keep.meetingInfo ?? "")) {
          await tx.calendarEvent.update({ where: { id: keep.id }, data: { meetingInfo: other.meetingInfo } });
          keep.meetingInfo = other.meetingInfo;
        }
        const otherMails = mailsByEvent.get(other.id) ?? [];
        for (const mail of otherMails) {
          const undoHere = parseUndo(mail.mailUndo)?.kind === "event";
          await tx.personalTask.update({ where: { id: mail.id }, data: { mailEventId: keep.id, ...(undoHere ? { mailUndo: { kind: "event", eventId: keep.id } } : {}) } });
          mail.mailEventId = keep.id;
        }
        if (otherMails.length) {
          mailsByEvent.set(keep.id, [...(mailsByEvent.get(keep.id) ?? []), ...otherMails]);
          mailsByEvent.delete(other.id);
        }
        await tx.calendarEvent.delete({ where: { id: other.id } });
        gone.add(other.id);
      }
    }
  }
  return gone.size;
}

async function rememberMailTitles(tx: Prisma.TransactionClient, companyId: string, titles: string[]) {
  if (!titles.length) return;
  const company = await tx.company.findUnique({ where: { id: companyId }, select: { name: true, aliases: { select: { alias: true } } } });
  if (!company) return;
  for (const title of titles) {
    const name = companyOf(title)?.replace(/[（(][^）)]*[）)]/g, "").trim();
    if (!name || name.length < 2 || name.length > 40) continue;
    if ([company.name, ...company.aliases.map((entry) => entry.alias)].some((known) => mentions(fold(name), known) || fold(known) === fold(name))) continue;
    if ((await tx.companyAlias.findUnique({ where: { alias: name } })) || (await tx.company.findFirst({ where: { name } }))) continue;
    await tx.companyAlias.create({ data: { companyId, alias: name } });
  }
}

/**
 * The applicant said a mail's sender is this company (linked or moved it): the
 * name it signs with is remembered, so the next mail from it finds the 投递.
 */
export async function learnMailCompany(tx: Prisma.TransactionClient, userId: string, mailEventId: string, companyId: string) {
  const mails = await tx.personalTask.findMany({ where: { userId, mailEventId, sourceMailKey: { not: null } }, select: { title: true } });
  await rememberMailTitles(tx, companyId, mails.map((m) => m.title));
}

/** Learn company alias directly from a linked PersonalTask before it even becomes a CalendarEvent. */
export async function learnMailCompanyFromTask(tx: Prisma.TransactionClient, userId: string, taskId: string, companyId: string) {
  const mail = await tx.personalTask.findFirst({ where: { id: taskId, userId, sourceMailKey: { not: null } }, select: { title: true } });
  if (mail) await rememberMailTitles(tx, companyId, [mail.title]);
}

/**
 * The applicant already settled this very slot, on an earlier mail about it:
 * took it back, ignored it, deleted it, or moved it to another time. A
 * reminder repeating the old time is not news, and must not bring it back.
 */
async function decidedBefore(tx: Prisma.TransactionClient, task: { id: string; userId: string; title: string; applicationId: string | null }, time: NonNullable<ReturnType<typeof mailTime>>): Promise<{ eventId: string | null } | null> {
  const cutoff = new Date(Date.now() - 90 * 86_400_000);
  const earlier = await tx.personalTask.findMany({
    where: { userId: task.userId, id: { not: task.id }, sourceMailKey: { not: null }, createdAt: { gte: cutoff } },
    select: { title: true, applicationId: true, mailEventDraft: true, mailEventId: true, mailUndoneAt: true, done: true },
  });
  const lastDay = (value: NonNullable<ReturnType<typeof mailTime>>) => (value.endsAt ?? value.startsAt).toISOString().slice(0, 10);
  const matching: Array<{ other: (typeof earlier)[number]; sameApp: boolean; bothLinked: boolean }> = [];
  for (const other of earlier) {
    if (mailIsAfterthought("", other.title)) continue;
    // A clock time is one appointment even if the mail was matched to another 投递 of that company
    // (the applicant moved it). A deadline may be shared by two 投递, each its own 测评.
    const sameApp = !!task.applicationId && task.applicationId === other.applicationId;
    const bothLinked = !!task.applicationId && !!other.applicationId;
    if (!sameApp && (!sameMailCompany(task.title, other.title) || (bothLinked && !time.hasTime))) continue;
    const said = mailTime(other.mailEventDraft);
    if (!said || said.hasTime !== time.hasTime || (time.hasTime ? said.startsAt.getTime() !== time.startsAt.getTime() : lastDay(said) !== lastDay(time))) continue;
    if (other.mailUndoneAt) return { eventId: null };
    if (!other.mailEventId) {
      if (other.done) return { eventId: null };
      continue;
    }
    matching.push({ other, sameApp, bothLinked });
  }
  if (!matching.length) return null;
  const eventIds = [...new Set(matching.map((m) => m.other.mailEventId!).filter(Boolean))];
  const eventRows = await tx.calendarEvent.findMany({
    where: { id: { in: eventIds } },
    select: { id: true, startsAt: true, dateKey: true, stageHistoryId: true },
  });
  const eventsById = new Map(eventRows.map((e) => [e.id, e]));
  for (const { other, sameApp, bothLinked } of matching) {
    const event = eventsById.get(other.mailEventId!);
    if (!event) return { eventId: null };
    const moved = time.hasTime ? event.startsAt.getTime() !== time.startsAt.getTime() : !event.stageHistoryId && event.dateKey !== lastDay(time);
    if (moved) return { eventId: other.mailEventId };
    // Already on someone else's step: this reminder belongs with it, wherever the AI placed it.
    if (!sameApp && bothLinked) return { eventId: other.mailEventId };
  }
  return null;
}

/** A slot is booked: that company's 「预约面试时间」 reminders have done their job. */
async function clearBookingReminders(tx: Prisma.TransactionClient, userId: string, title: string) {
  const company = companyOf(title);
  if (!company) return;
  const stale = await tx.calendarEvent.findMany({ where: { userId, stageHistoryId: null, source: "email", allDay: true, title: { startsWith: "预约面试时间" } }, select: { id: true, title: true } });
  const ids = stale.filter((event) => event.title.includes(company)).map((event) => event.id);
  if (!ids.length) return;
  await tx.calendarEvent.deleteMany({ where: { id: { in: ids }, userId } });
  await tx.personalTask.updateMany({ where: { userId, mailEventId: { in: ids } }, data: { mailEventId: null } });
}

/**
 * A 改期 mail about something an earlier mail put on the calendar as an item
 * of its own (no 投递 to hang it on): that item moves to the new time instead
 * of a second one appearing next to it. The newest such item of the same
 * company and kind, not finished, not long past. Recorded for 撤销.
 */
async function moveEarlierMailEvent(
  tx: Prisma.TransactionClient,
  input: { userId: string; task: { id: string; title: string }; time: NonNullable<ReturnType<typeof mailTime>>; now: Date; dayKey: string; eventStart: Date }
): Promise<MailApplyResult | null> {
  const { task, time, now } = input;
  const kind = kindFromText(task.title);
  const candidates = await tx.calendarEvent.findMany({
    where: { userId: input.userId, stageHistoryId: null, source: "email", completedAt: null, startsAt: { gte: new Date(now.getTime() - 86_400_000) } },
    select: { id: true, title: true, startsAt: true, endsAt: true, allDay: true, dateKey: true, meetingInfo: true, timeZone: true, reminders: { select: { offsetMinutes: true } } },
    orderBy: { createdAt: "desc" },
    take: 60,
  });
  for (const event of candidates) {
    if (event.startsAt.getTime() === input.eventStart.getTime()) continue;
    const feeders = await tx.personalTask.findMany({ where: { userId: input.userId, mailEventId: event.id, id: { not: task.id } }, select: { title: true } });
    if (!feeders.some((feeder) => sameMailCompany(feeder.title, task.title) && kindFromText(feeder.title) === kind)) continue;
    const previous: StoredEventTime = { startsAt: event.startsAt.toISOString(), endsAt: event.endsAt?.toISOString() ?? null, allDay: event.allDay, dateKey: event.dateKey, meetingInfo: event.meetingInfo };
    const written: StoredEventTime = {
      startsAt: input.eventStart.toISOString(),
      endsAt: time.hasTime ? time.endsAt?.toISOString() ?? null : null,
      allDay: !time.hasTime,
      dateKey: input.dayKey,
      meetingInfo: time.meetingInfo ?? event.meetingInfo,
    };
    await tx.calendarEvent.update({
      where: { id: event.id },
      data: { startsAt: input.eventStart, endsAt: written.endsAt ? new Date(written.endsAt) : null, allDay: written.allDay, dateKey: written.dateKey, timeZone: time.timeZone, meetingInfo: written.meetingInfo, revision: { increment: 1 } },
    });
    await retimeReminder(tx, event.id, time.hasTime ? input.eventStart : null, event.reminders[0]?.offsetMinutes ?? DEFAULT_REMIND_MINUTES, now);
    const undo: MailUndo = { kind: "move", eventId: event.id, written, previous };
    await tx.personalTask.update({
      where: { id: task.id },
      data: { mailAppliedAt: now, mailUndo: undo, mailAppliedSeenAt: null, mailUndoneAt: null, mailEventId: event.id, done: true },
    });
    return { status: "moved", eventId: event.id };
  }
  return null;
}

/** A calendar item's reminder after its time changed: at the new time (not yet delivered), or none for a day-only item. */
async function retimeReminder(tx: Prisma.TransactionClient, eventId: string, startsAt: Date | null, offsetMinutes: number, now: Date) {
  if (!startsAt || startsAt.getTime() <= now.getTime()) {
    await tx.eventReminder.deleteMany({ where: { eventId } });
    return;
  }
  const scheduledAt = new Date(Math.max(startsAt.getTime() - offsetMinutes * 60_000, now.getTime()));
  await tx.eventReminder.upsert({
    where: { eventId },
    create: { eventId, offsetMinutes, scheduledAt },
    update: { offsetMinutes, scheduledAt, deliveredAt: null, claimUntil: null, claimToken: null },
  });
}

/**
 * Puts one mail's time on the calendar.
 *
 * - `stage`: the email's own reading of the step. A time for a different
 *   round than the 投递 is at (a late reminder about 一面 while it is at 二面)
 *   is not written onto the current step; it becomes its own calendar item.
 * - `force`: the user asked for it (「写入日程」) — a time they typed is
 *   replaced, and a past time is accepted.
 */
export async function applyMailSchedule(
  tx: Prisma.TransactionClient,
  input: { taskId: string; userId: string; stage?: ApplicationStage | null; force?: boolean; now?: Date }
): Promise<MailApplyResult> {
  const result = await placeMailSchedule(tx, input);
  const outcome = mailOutcomeOf(result, !!input.force);
  if (outcome) await tx.personalTask.updateMany({ where: { id: input.taskId, userId: input.userId }, data: { mailOutcome: outcome } });
  return result;
}

/** What 「邮件识别记录」 says this mail did. null: leave what it said before (an already-handled mail). */
export function mailOutcomeOf(result: MailApplyResult, force: boolean): string | null {
  if (force && (result.status === "stage" || result.status === "event" || result.status === "same")) return "user";
  switch (result.status) {
    case "stage":
      return result.moved ? "moved" : "stage";
    case "event":
      return "event";
    case "moved":
      return "moved";
    case "same":
      return result.why ?? "same";
    case "conflict":
      return "conflict";
    case "skipped":
      return result.reason === "handled" || result.reason === "missing" ? null : result.reason;
  }
}

async function placeMailSchedule(
  tx: Prisma.TransactionClient,
  input: { taskId: string; userId: string; stage?: ApplicationStage | null; force?: boolean; now?: Date }
): Promise<MailApplyResult> {
  const now = input.now ?? new Date();
  const task = await tx.personalTask.findFirst({ where: { id: input.taskId, userId: input.userId }, select: taskSelect });
  if (!task) return { status: "skipped", reason: "missing" };
  if (task.mailEventId || task.mailAppliedAt || (task.mailUndoneAt && !input.force)) return { status: "skipped", reason: "handled" };
  const time = mailTime(task.mailEventDraft);
  if (!time) return { status: "skipped", reason: "no-time" };
  if (!input.force && mailTimeOver(time) <= now.getTime()) return { status: "skipped", reason: "past" };
  const recruit = RECRUIT_EVENT.test(`${task.title} ${time.title}`);
  if (recruit && !input.force) return { status: "skipped", reason: "optional" };
  if (!input.force) {
    const decided = await decidedBefore(tx, task, time);
    if (decided) {
      await tx.personalTask.update({ where: { id: task.id }, data: { mailEventId: decided.eventId, done: true } });
      return { status: "same", why: "decided" };
    }
  }
  // 「面试时间调整为…」「改期至…」: this time replaces the one the earlier mail gave.
  const subjectLine = task.note?.match(/邮件主题：(.+)/)?.[1] ?? "";
  const reschedule = MAIL_RESCHEDULE.test(`${task.title} ${subjectLine} ${(task.note ?? "").split("\n")[0]} ${time.title} ${time.evidence}`);

  const app = task.application && task.application.userId === input.userId ? task.application : null;
  // 「预约截止」 only matters until a slot is booked: once the 投递 (or that
  // company, on the calendar) has a time ahead, it is a reminder of nothing.
  if (time.booking && !input.force) {
    const company = companyOf(task.title);
    const booked = (app?.stageHistory.some((row) => row.nextHasTime && row.nextDeadline && row.nextDeadline.getTime() > now.getTime()) ?? false)
      || (!!company && (await tx.calendarEvent.count({ where: { userId: input.userId, allDay: false, startsAt: { gt: now }, title: { contains: company } } })) > 0);
    if (booked) {
      await tx.personalTask.update({ where: { id: task.id }, data: { done: true } });
      return { status: "same", why: "booked" };
    }
  }
  // The round the mail is about: as recognised, else as its words say. A
  // recognised round other than the current one means the stage update
  // above declined it (older mail, a move back): then it stays off the steps.
  let row: NonNullable<typeof app>["stageHistory"][number] | undefined;
  // The last day to pick a slot is a reminder of its own, not the interview's time.
  // A 宣讲会 is no step of a 投递, whatever the mail's company has been applied to.
  if (app && !isTerminalStage(app.currentStage) && !time.booking && !recruit) {
    const subject = task.note?.match(/邮件主题：(.+)/)?.[1]?.trim().slice(0, 120) || task.title;
    const target = input.stage ?? targetStageFor(app.currentStage, `${time.title} ${task.title} ${time.evidence}`);
    if (target && (target === app.currentStage || !input.stage)) {
      const placed = await rowForSchedule(tx, app.id, target, { kind: "forward", auto: input.force ? undefined : { evidence: `邮件「${subject}」`, note: `邮件自动识别：「${subject}」` } });
      if (placed) {
        row = (await tx.stageHistory.findUnique({ where: { id: placed.rowId }, select: taskSelect.application.select.stageHistory.select })) ?? undefined;
      }
    }
  }
  // A round already behind (marked done, or its time is over, whoever wrote
  // it) is finished: a later invitation is the next round, not a change to it.
  // Written over it, the new time would sit on a done step that 接下来 skips,
  // and the round just had would lose its own time.
  if (row && app && !input.force) {
    const had = scheduleOf(row);
    const over = had.nextHasTime && had.nextDeadline && had.nextDeadline.getTime() < now.getTime() && had.nextDeadline.getTime() !== time.startsAt.getTime();
    if ((row.completedAt || over) && time.startsAt.getTime() > now.getTime()) {
      const text = `${time.title} ${task.title} ${time.evidence}`;
      // An invitation that names no round, after an interview round: the next one.
      const next = !input.stage && !stageFromText(text) && kindFromText(text) === "interview" ? nextInterviewRound(row.stage) : null;
      const subject = task.note?.match(/邮件主题：(.+)/)?.[1]?.trim().slice(0, 120) || task.title;
      const placed = next && row.stage === app.currentStage
        ? await rowForSchedule(tx, app.id, next, { kind: "forward", auto: { evidence: `邮件「${subject}」`, note: `邮件自动识别：「${subject}」` } })
        : null;
      row = placed ? (await tx.stageHistory.findUnique({ where: { id: placed.rowId }, select: taskSelect.application.select.stageHistory.select })) ?? undefined : undefined;
    }
  }
  if (app && row) {
    const current = scheduleOf(row);
    if (current.nextHasTime === time.hasTime && current.nextDeadline?.getTime() === time.startsAt.getTime() && (current.nextDeadlineEnd?.getTime() ?? null) === (time.endsAt?.getTime() ?? null)) {
      // The same slot again: fill in a link the first mail lacked, nothing else.
      if (!current.meetingInfo && time.meetingInfo) {
        await tx.stageHistory.update({ where: { id: row.id }, data: { meetingInfo: time.meetingInfo } });
        await syncApplicationEvents(tx, app.id, now);
      }
      const copy = await tx.calendarEvent.findUnique({ where: { stageHistoryId: row.id }, select: { id: true } });
      await tx.personalTask.update({ where: { id: task.id }, data: { mailEventId: copy?.id ?? null, done: true } });
      return { status: "same" };
    }
    // A time the user typed is theirs. A typed day without a time gives way
    // to a mail's exact time (the same 一面, now with its hour), but not to
    // a mail's deadline. A mail that says the time changed (改期) is newer
    // than what was typed from the first invitation: it moves it, with 撤销.
    if (current.nextDeadline && current.scheduleSource !== "email" && !input.force && (current.nextHasTime || !time.hasTime) && !(reschedule && time.startsAt.getTime() > now.getTime())) {
      return { status: "conflict", existing: current.nextDeadline };
    }
    const moved = !!current.nextDeadline && current.nextDeadline.getTime() !== time.startsAt.getTime() && (reschedule || current.scheduleSource === "email");
    const written: StageSchedule = {
      nextDeadline: time.startsAt,
      nextDeadlineEnd: time.endsAt,
      nextHasTime: time.hasTime,
      meetingInfo: time.meetingInfo ?? current.meetingInfo,
      remindMinutes: !time.hasTime ? null : current.nextHasTime ? current.remindMinutes : DEFAULT_REMIND_MINUTES,
      scheduleSource: "email",
    };
    await tx.stageHistory.update({ where: { id: row.id }, data: written });
    await syncApplicationEvents(tx, app.id, now);
    if (time.hasTime) await clearBookingReminders(tx, input.userId, task.title);
    const copy = await tx.calendarEvent.findUnique({ where: { stageHistoryId: row.id }, select: { id: true } });
    await settleSiblings(tx, { userId: input.userId, taskId: task.id, taskTitle: task.title, before: task.createdAt, startsAt: time.startsAt, eventId: copy?.id ?? null, applicationId: app.id, titles: [] });
    const undo: MailUndo = { kind: "stage", stageHistoryId: row.id, written: storeSchedule(written), previous: storeSchedule(current) };
    await tx.personalTask.update({
      where: { id: task.id },
      // Written at the user's own request: nothing to point out afterwards.
      data: { mailAppliedAt: now, mailUndo: undo, mailAppliedSeenAt: input.force ? now : null, mailUndoneAt: null, mailEventId: copy?.id ?? null, done: true, applicationId: app.id },
    });
    return { status: "stage", applicationId: app.id, stageHistoryId: row.id, moved };
  }

  // Several mails about one slot (a notice, a reminder, a change of room)
  // make one calendar item, not three.
  const title = (time.title || task.title).slice(0, 200);
  // A deadline (no clock time) is an all-day item on its last day.
  const dayKey = time.hasTime ? dayKeyIn(time.startsAt, time.timeZone) : (time.endsAt ?? time.startsAt).toISOString().slice(0, 10);
  const eventStart = time.hasTime ? time.startsAt : new Date(`${dayKey}T00:00:00`);
  const sameSlot = await tx.calendarEvent.findMany({
    where: { userId: input.userId, stageHistoryId: null, startsAt: eventStart },
    select: { id: true, title: true, meetingInfo: true },
  });
  for (const event of sameSlot) {
    const feeders = await tx.personalTask.findMany({ where: { userId: input.userId, mailEventId: event.id }, select: { title: true } });
    // The AI names one 测评 differently in each mail: same company, same kind, same slot is one item.
    const sibling = feeders.some((feeder) => feeder.title === task.title || (sameMailCompany(feeder.title, task.title) && kindFromText(feeder.title) === kindFromText(task.title)));
    if (event.title === title || event.title === `${title}（截止）` || sibling) {
      // A link the first mail lacked comes along (「截止 24:00」 alone is not one).
      if (time.meetingInfo && (!event.meetingInfo || (!/https?:/.test(event.meetingInfo) && /https?:/.test(time.meetingInfo)))) await tx.calendarEvent.update({ where: { id: event.id }, data: { meetingInfo: time.meetingInfo } });
      await tx.personalTask.update({ where: { id: task.id }, data: { mailEventId: event.id, done: true } });
      return { status: "same" };
    }
  }
  // 改期: the item an earlier mail from this company made for the same kind of thing moves to the new time.
  if (reschedule && !input.force) {
    const moved = await moveEarlierMailEvent(tx, { userId: input.userId, task, time, now, dayKey, eventStart });
    if (moved) return moved;
  }
  const remindAt = new Date(Math.max(time.startsAt.getTime() - DEFAULT_REMIND_MINUTES * 60_000, now.getTime()));
  const event = await tx.calendarEvent.create({
    data: {
      userId: input.userId,
      title: time.hasTime ? title : `${title}（截止）`.slice(0, 200),
      description: [time.meetingInfo, time.evidence, task.note].filter(Boolean).join("\n").slice(0, 20000),
      startsAt: eventStart,
      endsAt: time.hasTime ? time.endsAt : null,
      allDay: !time.hasTime,
      dateKey: dayKey,
      timeZone: time.timeZone,
      meetingInfo: time.meetingInfo,
      source: "email",
      ...(time.hasTime && time.startsAt.getTime() > now.getTime() ? { reminders: { create: { offsetMinutes: DEFAULT_REMIND_MINUTES, scheduledAt: remindAt } } } : {}),
    },
  });
  await settleSiblings(tx, { userId: input.userId, taskId: task.id, taskTitle: task.title, before: task.createdAt, startsAt: time.startsAt, eventId: event.id, applicationId: null, titles: [task.title, title] });
  if (time.hasTime && !time.booking) await clearBookingReminders(tx, input.userId, task.title);
  const undo: MailUndo = { kind: "event", eventId: event.id };
  await tx.personalTask.update({
    where: { id: task.id },
    data: { mailAppliedAt: now, mailUndo: undo, mailAppliedSeenAt: input.force ? now : null, mailUndoneAt: null, mailEventId: event.id, done: true },
  });
  return { status: "event", eventId: event.id };
}

function parseUndo(value: unknown): MailUndo | null {
  if (!value || typeof value !== "object") return null;
  const undo = value as Record<string, unknown>;
  if (undo.kind === "event" && typeof undo.eventId === "string") return { kind: "event", eventId: undo.eventId };
  if (undo.kind === "move" && typeof undo.eventId === "string" && undo.written && undo.previous) {
    return { kind: "move", eventId: undo.eventId, written: undo.written as StoredEventTime, previous: undo.previous as StoredEventTime };
  }
  if (undo.kind === "stage" && typeof undo.stageHistoryId === "string" && undo.written && undo.previous) {
    return { kind: "stage", stageHistoryId: undo.stageHistoryId, written: undo.written as StoredSchedule, previous: undo.previous as StoredSchedule };
  }
  return null;
}

/**
 * Takes one automatic write back. The step goes back to what it had —
 * unless the user has changed it since, in which case their version stays.
 * The mail goes back to the 待办 list, and is not applied again by itself.
 */
export async function undoMailScheduleWrite(tx: Prisma.TransactionClient, taskId: string, userId: string, now = new Date()): Promise<{ kept: boolean } | null> {
  const task = await tx.personalTask.findFirst({ where: { id: taskId, userId }, select: { id: true, mailAppliedAt: true, mailUndoneAt: true, mailUndo: true } });
  if (!task?.mailAppliedAt || task.mailUndoneAt) return null;
  const undo = parseUndo(task.mailUndo);
  let kept = false;
  if (undo?.kind === "stage") {
    const row = await tx.stageHistory.findFirst({
      where: { id: undo.stageHistoryId, application: { userId } },
      select: { id: true, applicationId: true, nextDeadline: true, nextDeadlineEnd: true, nextHasTime: true, meetingInfo: true, remindMinutes: true, scheduleSource: true, calendarEvent: { select: { id: true } } },
    });
    if (row) {
      if (sameSchedule(scheduleOf(row), loadSchedule(undo.written)) && row.scheduleSource === "email") {
        await tx.stageHistory.update({ where: { id: row.id }, data: loadSchedule(undo.previous) });
        await syncApplicationEvents(tx, row.applicationId, now);
        // Copies of the same mail no longer point at a time that is gone.
        if (row.calendarEvent) await tx.personalTask.updateMany({ where: { userId, mailEventId: row.calendarEvent.id }, data: { mailEventId: null } });
      } else {
        kept = true;
      }
    }
  } else if (undo?.kind === "event") {
    await tx.calendarEvent.deleteMany({ where: { id: undo.eventId, userId, stageHistoryId: null } });
    await tx.personalTask.updateMany({ where: { userId, mailEventId: undo.eventId }, data: { mailEventId: null } });
  } else if (undo?.kind === "move") {
    // Back to the time the earlier mail gave — unless the user has moved it since.
    const event = await tx.calendarEvent.findFirst({ where: { id: undo.eventId, userId, stageHistoryId: null }, select: { id: true, startsAt: true, reminders: { select: { offsetMinutes: true } } } });
    if (event && event.startsAt.toISOString() === undo.written.startsAt) {
      const previousStart = new Date(undo.previous.startsAt);
      await tx.calendarEvent.update({
        where: { id: event.id },
        data: { startsAt: previousStart, endsAt: undo.previous.endsAt ? new Date(undo.previous.endsAt) : null, allDay: undo.previous.allDay, dateKey: undo.previous.dateKey, meetingInfo: undo.previous.meetingInfo, revision: { increment: 1 } },
      });
      await retimeReminder(tx, event.id, undo.previous.allDay ? null : previousStart, event.reminders[0]?.offsetMinutes ?? DEFAULT_REMIND_MINUTES, now);
    } else if (event) {
      kept = true;
    }
  }
  await tx.personalTask.update({ where: { id: task.id }, data: { mailUndoneAt: now, mailEventId: null, done: false } });
  return { kept };
}
