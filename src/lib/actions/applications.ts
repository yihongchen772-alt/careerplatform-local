"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import {
  applicationCoreUpdateSchema,
  applicationSchema,
  offerUpdateSchema,
  stageUpdateSchema,
} from "@/lib/validation";
import { z } from "zod";
import { resolveCompanyId } from "@/lib/company-resolver";
import { toActionResult, UserFacingError, type ActionResult } from "@/lib/action-result";
import { resyncCurrentStage } from "@/lib/application-stage-history";
import { terminationFields } from "@/lib/termination";
import { cleanSchedule, sameSchedule, scheduleOf } from "@/lib/stage-schedule";
import { normalizeRecruitmentType, resolveRecruitmentType, RECRUITMENT_TYPES, type RecruitmentType } from "@/lib/recruitment-track";

export async function createApplication(
  input: z.infer<typeof applicationSchema>
) {
  const user = await requireUser();
  const data = applicationSchema.parse(input);

  const companyId = await resolveCompanyId(data.companyName, { aiUserId: user.id });

  await db.$transaction(async (tx) => {
    const portals = await tx.applicationPortal.findMany({ where: { companyId }, select: { id: true }, take: 2 });
    const linked = data.positionId ? await tx.position.findFirst({ where: { id: data.positionId, userId: user.id }, select: { jdText: true, jdUrl: true, recruitmentType: true } }) : null;
    const recruitmentType = resolveRecruitmentType({
      explicit: data.recruitmentType ?? linked?.recruitmentType,
      title: data.title,
      jdText: linked?.jdText,
      url: data.applyUrl ?? linked?.jdUrl,
      source: data.source,
      companyName: data.companyName,
    });
    const application = await tx.application.create({
      data: {
        jdSnapshot: linked?.jdText?.trim() || null,
        jdSnapshotUrl: linked?.jdText?.trim() ? linked.jdUrl : null,
        userId: user.id,
        positionId: data.positionId ?? undefined,
        companyId,
        portalId: portals.length === 1 ? portals[0].id : null,
        title: data.title,
        recruitmentType,
        appliedDate: data.appliedDate,
        referrer: data.referrer,
        source: data.source,
        resumeVersionId: data.resumeVersionId ?? undefined,
        applyUrl: data.applyUrl ?? null,
        currentStage: "APPLIED",
        currentStageDate: data.appliedDate,
      },
    });

    await tx.stageHistory.create({
      data: {
        applicationId: application.id,
        stage: "APPLIED",
        enteredAt: data.appliedDate,
      },
    });
    if (application.portalId) {
      // The page can be text-identical to the last check while this new
      // application has never been matched against it.
      await tx.applicationPortal.update({ where: { id: application.portalId }, data: { contentHash: null } });
    }
  });

  revalidatePath("/applications");
  revalidatePath("/dashboard");
}

export async function addStageUpdate(
  applicationId: string,
  input: z.infer<typeof stageUpdateSchema> & { enteredAt?: Date | string }
) {
  const user = await requireUser();
  const application = await db.application.findFirst({
    where: { id: applicationId, userId: user.id },
  });
  if (!application) throw new Error("未找到该投递记录");

  const data = stageUpdateSchema.parse(input);
  // Defaults to now, same as before this accepted an override — the board's
  // drag-to-a-column interaction is the one caller that actually sets this,
  // for backdating/correcting when a stage change really happened.
  const enteredAt = input.enteredAt ? new Date(input.enteredAt) : new Date();
  if (Number.isNaN(enteredAt.getTime())) throw new Error("时间格式不对");

  const schedule = cleanSchedule({
    nextDeadline: data.nextDeadline ?? null,
    nextDeadlineEnd: data.nextDeadlineEnd ?? null,
    nextHasTime: data.nextHasTime,
    meetingInfo: data.meetingInfo,
    remindMinutes: data.remindMinutes,
  });

  const stageHistoryId = await db.$transaction(async (tx) => {
    const created = await tx.stageHistory.create({
      data: {
        applicationId,
        stage: data.stage,
        ...terminationFields(data.stage, data.terminatedAtStage === undefined ? application.currentStage : data.terminatedAtStage, data.terminatedAtStageLabel === undefined ? (data.terminatedAtStage === undefined || data.terminatedAtStage === application.currentStage ? application.currentStageLabel : null) : data.terminatedAtStageLabel),
        stageLabel: data.stageLabel || null,
        note: data.note,
        interviewFormat: data.interviewFormat,
        interviewer: data.interviewer,
        ...schedule,
        enteredAt,
      },
    });

    await resyncCurrentStage(tx, applicationId);

    return created.id;
  });

  revalidatePath(`/applications/${applicationId}`);
  revalidatePath("/applications");
  revalidatePath("/dashboard");

  return { stageHistoryId };
}

export async function deleteApplication(id: string) {
  const user = await requireUser();

  const application = await db.application.findFirst({
    where: { id, userId: user.id },
    select: { id: true, positionId: true },
  });
  if (!application) return;

  await db.$transaction(async (tx) => {
    // Stage history and attachments cascade from the schema.
    await tx.application.delete({ where: { id: application.id } });

    // Without this the source position stays marked APPLIED with nothing behind
    // it, and the pool hides 标记已投 in that state — leaving it unrecoverable.
    if (application.positionId) {
      await tx.position.updateMany({
        where: { id: application.positionId, userId: user.id },
        data: { status: "EVALUATING" },
      });
    }
  });

  revalidatePath("/applications");
  revalidatePath("/pool");
  revalidatePath("/dashboard");
  revalidatePath("/insights");
  revalidatePath("/interviews");
}

export async function updateApplication(
  applicationId: string,
  input: z.infer<typeof applicationCoreUpdateSchema>
) {
  const user = await requireUser();
  const application = await db.application.findFirst({
    where: { id: applicationId, userId: user.id },
  });
  if (!application) throw new Error("未找到该投递记录");

  const data = applicationCoreUpdateSchema.parse(input);
  const nextCity = data.city !== undefined ? (data.city?.trim() || null) : undefined;
  const cityChanged = nextCity !== undefined && nextCity !== (application.city ?? null);
  const nextRecruitmentType =
    data.recruitmentType !== undefined
      ? normalizeRecruitmentType(data.recruitmentType)
      : undefined;

  // A new company name is the user saying it was filed under the wrong
  // company: never let an alias or AI match put it straight back there.
  let company: { companyId: string; portalId: string | null } | null = null;
  if (data.companyName) {
    const current = await db.company.findUnique({ where: { id: application.companyId }, select: { name: true } });
    if (current?.name !== data.companyName) {
      const companyId = await resolveCompanyId(data.companyName, { aiUserId: user.id, notCompany: { id: application.companyId } });
      if (companyId !== application.companyId) {
        const portals = await db.applicationPortal.findMany({ where: { companyId }, select: { id: true }, take: 2 });
        company = { companyId, portalId: portals.length === 1 ? portals[0].id : null };
      }
    }
  }

  await db.application.update({
    where: { id: applicationId },
    data: {
      ...(company ?? {}),
      ...(data.title && data.title !== application.title ? { title: data.title } : {}),
      appliedDate: data.appliedDate,
      ...(nextRecruitmentType !== undefined ? { recruitmentType: nextRecruitmentType } : {}),
      referrer: data.referrer || null,
      source: data.source || null,
      resumeVersionId: data.resumeVersionId || null,
      // Only clear citySource when the city value actually changed; editing
      // channel or referrer alone must not turn a guessed city into manual.
      ...(cityChanged ? { city: nextCity, citySource: null } : {}),
    },
  });

  revalidatePath(`/applications/${applicationId}`);
  revalidatePath("/applications");
  revalidatePath("/dashboard");
  revalidatePath("/insights");
}

export async function updateApplicationOffer(
  applicationId: string,
  input: z.infer<typeof offerUpdateSchema>
) {
  const user = await requireUser();
  const application = await db.application.findFirst({
    where: { id: applicationId, userId: user.id },
  });
  if (!application) throw new Error("未找到该投递记录");

  const data = offerUpdateSchema.parse(input);

  await db.application.update({
    where: { id: applicationId },
    data: {
      salaryMin: data.salaryMin ?? undefined,
      salaryMax: data.salaryMax ?? undefined,
      offerNote: data.offerNote,
      offerAnnualTotal: data.offerAnnualTotal ?? null,
      commuteMinutes: data.commuteMinutes ?? null,
      overtimeNote: data.overtimeNote || null,
      growthNote: data.growthNote || null,
    },
  });

  revalidatePath(`/applications/${applicationId}`);
  revalidatePath("/compare");
}

/**
 * Corrects one timeline entry. Misclicks are routine — the board's
 * one-click advance makes them more so — and without this the only fix was
 * to leave the wrong stage sitting in the record forever.
 */
export async function updateStageHistory(
  id: string,
  input: z.infer<typeof stageUpdateSchema> & { enteredAt?: Date | string }
): Promise<ActionResult<null>> {
  return toActionResult(async () => {
    const user = await requireUser();
    const existing = await db.stageHistory.findFirst({
      where: { id, application: { userId: user.id } },
    });
    if (!existing) throw new UserFacingError("未找到这条状态记录");

    const data = stageUpdateSchema.parse(input);
    const enteredAt = input.enteredAt ? new Date(input.enteredAt) : null;
    if (enteredAt && Number.isNaN(enteredAt.getTime())) {
      throw new UserFacingError("时间格式不对");
    }

    // Fields a caller leaves out keep what the row has.
    const schedule = cleanSchedule({
      nextDeadline: data.nextDeadline ?? null,
      nextDeadlineEnd: data.nextDeadlineEnd ?? null,
      nextHasTime: data.nextHasTime ?? existing.nextHasTime,
      meetingInfo: data.meetingInfo === undefined ? existing.meetingInfo : data.meetingInfo,
      remindMinutes: data.remindMinutes === undefined ? (existing.nextHasTime ? existing.remindMinutes : undefined) : data.remindMinutes,
    });
    // A time the user edits is theirs from then on, not the email's.
    const retimed = !sameSchedule({ ...schedule, scheduleSource: null }, scheduleOf(existing));

    await db.$transaction(async (tx) => {
      await tx.stageHistory.update({
        where: { id },
        data: {
          stage: data.stage,
          ...terminationFields(data.stage, data.terminatedAtStage === undefined ? existing.terminatedAtStage : data.terminatedAtStage, data.terminatedAtStageLabel === undefined ? (data.terminatedAtStage === undefined || data.terminatedAtStage === existing.terminatedAtStage ? existing.terminatedAtStageLabel : null) : data.terminatedAtStageLabel),
          stageLabel: data.stageLabel || null,
          note: data.note || null,
          interviewFormat: data.interviewFormat || null,
          interviewer: data.interviewer || null,
          ...schedule,
          ...(retimed ? { scheduleSource: null } : {}),
          ...(enteredAt ? { enteredAt } : {}),
        },
      });
      await resyncCurrentStage(tx, existing.applicationId);
    });

    revalidatePath(`/applications/${existing.applicationId}`);
    revalidatePath("/applications");
    revalidatePath("/dashboard");
    return null;
  });
}

export async function deleteStageHistory(id: string): Promise<ActionResult<null>> {
  return toActionResult(async () => {
    const user = await requireUser();
    const existing = await db.stageHistory.findFirst({
      where: { id, application: { userId: user.id } },
    });
    if (!existing) throw new UserFacingError("未找到这条状态记录");

    const remaining = await db.stageHistory.count({
      where: { applicationId: existing.applicationId },
    });
    if (remaining <= 1) {
      throw new UserFacingError(
        "这是最后一条状态记录，删了这条投递就没有任何阶段了——要删的话请直接删除整条投递"
      );
    }

    await db.$transaction(async (tx) => {
      await tx.stageHistory.delete({ where: { id } });
      await resyncCurrentStage(tx, existing.applicationId);
    });

    revalidatePath(`/applications/${existing.applicationId}`);
    revalidatePath("/applications");
    revalidatePath("/dashboard");
    return null;
  });
}

/**
 * 投递记录 sorted 自定义: the whole list in the order the user dragged it into.
 * Only the user's own rows are touched; the order is just their position.
 */
export async function reorderApplications(ids: string[]): Promise<ActionResult<null>> {
  return toActionResult(async () => {
    const user = await requireUser();
    const parsed = z.array(z.string().min(1).max(100)).max(5000).safeParse(ids);
    if (!parsed.success) throw new UserFacingError("排序数据不对，请刷新后重试");
    const order = [...new Set(parsed.data)];
    const owned = new Set((await db.application.findMany({ where: { userId: user.id, id: { in: order } }, select: { id: true } })).map((row) => row.id));
    const mine = order.filter((id) => owned.has(id));
    await db.$transaction(mine.map((id, index) => db.application.update({ where: { id }, data: { sortOrder: index } })));
    revalidatePath("/applications");
    return null;
  });
}

/**
 * Bulk-reassigns recruitment track (秋招 / 实习 / 春招 / 社招) for selected applications.
 */
export async function bulkUpdateRecruitmentType(
  ids: string[],
  recruitmentType: RecruitmentType
): Promise<ActionResult<{ updated: number }>> {
  return toActionResult(async () => {
    const user = await requireUser();
    const parsedIds = z.array(z.string().min(1).max(100)).min(1).max(1000).safeParse(ids);
    const parsedTrack = z.enum(RECRUITMENT_TYPES).safeParse(recruitmentType);
    if (!parsedIds.success || !parsedTrack.success) {
      throw new UserFacingError("参数不对，请刷新后重试");
    }
    const result = await db.application.updateMany({
      where: { userId: user.id, id: { in: [...new Set(parsedIds.data)] } },
      data: { recruitmentType: parsedTrack.data },
    });
    revalidatePath("/applications");
    revalidatePath("/dashboard");
    revalidatePath("/insights");
    return { updated: result.count };
  });
}
