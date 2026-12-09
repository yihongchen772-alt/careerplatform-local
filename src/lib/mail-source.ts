import { db } from "@/lib/db";
import { mailHeadersOf } from "@/lib/mail-rules";
import type { MailSource } from "@/lib/calendar-entries";

/**
 * Which mail put a time where: a 投递 step's time or a calendar item, back to
 * the mail it was read from, for 「来自邮件《…》· 看原邮件」 in the edit
 * dialog. Mail whose writing was undone no longer stands behind anything.
 */
export async function loadMailSources(userId: string, since: Date): Promise<{ stage: Map<string, MailSource>; event: Map<string, MailSource> }> {
  const tasks = await db.personalTask.findMany({
    where: { userId, sourceMailKey: { not: null }, createdAt: { gte: since }, mailUndoneAt: null },
    select: { id: true, note: true, createdAt: true, mailEventId: true, mailUndo: true, mailEventDraft: true },
    // Oldest first: a later mail about the same item (a reminder, a 改期) wins.
    orderBy: { createdAt: "asc" },
  });
  const stage = new Map<string, MailSource>();
  const event = new Map<string, MailSource>();
  for (const task of tasks) {
    const headers = mailHeadersOf(task.note);
    const draft = task.mailEventDraft && typeof task.mailEventDraft === "object" ? (task.mailEventDraft as Record<string, unknown>) : null;
    const evidence = typeof draft?.evidence === "string" && draft.evidence.trim() ? draft.evidence.trim().slice(0, 300) : null;
    const source: MailSource = { taskId: task.id, subject: headers.subject, from: headers.from, receivedAt: task.createdAt.toISOString(), evidence };
    if (task.mailEventId) event.set(task.mailEventId, source);
    const undo = task.mailUndo && typeof task.mailUndo === "object" ? (task.mailUndo as Record<string, unknown>) : null;
    if (undo?.kind === "stage" && typeof undo.stageHistoryId === "string") stage.set(undo.stageHistoryId, source);
    if ((undo?.kind === "event" || undo?.kind === "move") && typeof undo.eventId === "string") event.set(undo.eventId, source);
  }
  return { stage, event };
}
