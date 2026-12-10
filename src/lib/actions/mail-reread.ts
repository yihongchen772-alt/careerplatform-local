"use server";

import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { toActionResult, UserFacingError, type ActionResult } from "@/lib/action-result";
import { rereadMailTimes, type RereadResult } from "@/lib/mail-reread";
import { db } from "@/lib/db";

/** 「重新读一遍邮件」: look again for the times the first reading missed. */
export async function rereadMailSchedules(): Promise<ActionResult<RereadResult>> {
  return toActionResult(async () => {
    const user = await requireUser();
    if (!(await db.mailAccount.count({ where: { userId: user.id, enabled: true } }))) throw new UserFacingError("还没有连接邮箱，先去「设置 → 邮箱」添加");
    const result = await rereadMailTimes(user.id);
    revalidatePath("/", "layout");
    return result;
  });
}

/** 「重新识别」 on one mail of 识别记录: fetch it again and read it with the rule-based reader. */
export async function rereadOneMail(taskId: string): Promise<ActionResult<RereadResult>> {
  return toActionResult(async () => {
    const user = await requireUser();
    if (typeof taskId !== "string" || !taskId || taskId.length > 64) throw new UserFacingError("请刷新后重试");
    if (!(await db.mailAccount.count({ where: { userId: user.id, enabled: true } }))) throw new UserFacingError("还没有连接邮箱，先去「设置 → 邮箱」添加");
    const task = await db.personalTask.findFirst({ where: { id: taskId, userId: user.id, sourceMailKey: { not: null } }, select: { id: true } });
    if (!task) throw new UserFacingError("这封邮件的记录已经不在了，请刷新");
    const result = await rereadMailTimes(user.id, { taskIds: [task.id] });
    revalidatePath("/", "layout");
    return result;
  });
}
