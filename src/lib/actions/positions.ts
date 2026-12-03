"use server";

import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { positionSchema } from "@/lib/validation";
import { computeInterestScore } from "@/lib/scoring";
import { resolveCompanyId } from "@/lib/company-resolver";
import { resolveRecruitmentType, type LegacyRecruitmentType } from "@/lib/recruitment-track";
import { z } from "zod";

export async function createPosition(input: z.infer<typeof positionSchema>, captureKey?: string, opts: { rejectedCompanyName?: string } = {}) {
  const user = await requireUser();
  const data = positionSchema.parse(input);

  if (captureKey) {
    z.string().uuid().parse(captureKey);
    const saved = await db.position.findUnique({ where: { captureKey } });
    if (saved?.userId === user.id) return saved.id;
  }
  // A name AI read off the JD that the user then typed over is not the company.
  const rejected = opts.rejectedCompanyName?.trim();
  const companyId = await resolveCompanyId(data.companyName, {
    aiUserId: user.id,
    notCompany: rejected && rejected !== data.companyName.trim() ? { name: rejected } : undefined,
  });

  const createData = {
      userId: user.id,
      captureKey,
      companyId,
      title: data.title,
      recruitmentType:
        data.recruitmentType ??
        resolveRecruitmentType({
          title: data.title,
          jdText: data.jdText,
          url: data.jdUrl,
          source: data.source,
          companyName: data.companyName,
        }),
      track: data.track,
      department: data.department,
      location: data.location,
      salaryMin: data.salaryMin ?? undefined,
      salaryMax: data.salaryMax ?? undefined,
      jdText: data.jdText,
      jdUrl: data.jdUrl,
      source: data.source,
      deadline: data.deadline ?? undefined,
      status: data.status ?? "EVALUATING" as const,
      scoreBreakdown: data.scoreBreakdown ?? undefined,
      interestScore: computeInterestScore(data.scoreBreakdown),
  };
  const created = captureKey
    ? await db.position.upsert({ where: { captureKey }, create: createData, update: {} })
    : await db.position.create({ data: createData });

  revalidatePath("/pool");
  revalidatePath("/dashboard");
  return created.id;
}

/** The company a saved position ended up under — the form tells the user when it differs from what they typed. */
export async function positionCompanyName(id: string): Promise<string | null> {
  const user = await requireUser();
  const position = await db.position.findFirst({ where: { id, userId: user.id }, select: { company: { select: { name: true } } } });
  return position?.company.name ?? null;
}

export async function updatePosition(
  id: string,
  input: Partial<z.infer<typeof positionSchema>>
) {
  const user = await requireUser();
  const existing = await db.position.findFirst({ where: { id, userId: user.id } });
  if (!existing) throw new Error("未找到该岗位");

  const data = positionSchema.partial().parse(input);

  let companyId = existing.companyId;
  if (data.companyName) {
    // Changing the name is the user saying it was filed under the wrong
    // company: never let an alias or AI match put it straight back there.
    const current = await db.company.findUnique({ where: { id: existing.companyId }, select: { name: true } });
    const renamed = current?.name !== data.companyName.trim();
    companyId = await resolveCompanyId(data.companyName, { aiUserId: user.id, notCompany: renamed ? { id: existing.companyId } : undefined });
  }

  const mergedBreakdown = data.scoreBreakdown
    ? { ...(existing.scoreBreakdown as object), ...data.scoreBreakdown }
    : undefined;

  await db.position.update({
    where: { id },
    data: {
      companyId,
      title: data.title,
      recruitmentType: data.recruitmentType,
      track: data.track,
      department: data.department,
      location: data.location,
      salaryMin: data.salaryMin ?? undefined,
      salaryMax: data.salaryMax ?? undefined,
      jdText: data.jdText,
      jdUrl: data.jdUrl,
      source: data.source,
      deadline: data.deadline ?? undefined,
      status: data.status,
      scoreBreakdown: mergedBreakdown,
      interestScore: mergedBreakdown
        ? computeInterestScore(mergedBreakdown)
        : undefined,
    },
  });

  revalidatePath("/pool");
  revalidatePath("/dashboard");
}

export async function deletePosition(id: string) {
  const user = await requireUser();
  await db.position.deleteMany({ where: { id, userId: user.id } });
  revalidatePath("/pool");
}

export async function markPositionApplied(
  id: string,
  input: { appliedDate: Date; referrer?: string; resumeVersionId?: string; applyUrl?: string | null; recruitmentType?: LegacyRecruitmentType | null }
) {
  const user = await requireUser();
  const position = await db.position.findFirst({
    where: { id, userId: user.id },
    include: { company: true },
  });
  if (!position) throw new Error("未找到该岗位");
  const applyUrl = input.applyUrl && /^https?:\/\//i.test(input.applyUrl) ? input.applyUrl.slice(0, 2000) : null;
  const recruitmentType = resolveRecruitmentType({
    explicit: input.recruitmentType ?? position.recruitmentType,
    title: position.title,
    jdText: position.jdText,
    url: applyUrl ?? position.jdUrl,
    source: position.source,
    companyName: position.company.name,
  });

  await db.$transaction(async (tx) => {
    // Same rule as createApplication: a company with exactly one 进度页 gets
    // the new application linked to it, or 进度同步 would never match it.
    const portals = await tx.applicationPortal.findMany({ where: { companyId: position.companyId }, select: { id: true }, take: 2 });
    const application = await tx.application.create({
      data: {
        userId: user.id,
        positionId: position.id,
        jdSnapshot: position.jdText?.trim() || null,
        jdSnapshotUrl: position.jdText?.trim() ? position.jdUrl : null,
        companyId: position.companyId,
        portalId: portals.length === 1 ? portals[0].id : null,
        applyUrl,
        title: position.title,
        recruitmentType,
        appliedDate: input.appliedDate,
        referrer: input.referrer,
        source: position.source,
        resumeVersionId: input.resumeVersionId,
        currentStage: "APPLIED",
        salaryMin: position.salaryMin,
        salaryMax: position.salaryMax,
      },
    });

    await tx.stageHistory.create({
      data: {
        applicationId: application.id,
        stage: "APPLIED",
      },
    });
    if (application.portalId) {
      await tx.applicationPortal.update({ where: { id: application.portalId }, data: { contentHash: null } });
    }

    await tx.position.update({
      where: { id: position.id },
      data: { status: "APPLIED" },
    });
  });

  revalidatePath("/pool");
  revalidatePath("/applications");
  revalidatePath("/dashboard");
}

export async function markPositionsApplied(
  ids: string[],
  input: { appliedDate: Date; referrer?: string; source?: string; resumeVersionId?: string; recruitmentType?: LegacyRecruitmentType | null }
) {
  const user = await requireUser();
  const positions = await db.position.findMany({
    where: { id: { in: ids }, userId: user.id },
  });

  await db.$transaction(async (tx) => {
    for (const position of positions) {
      const recruitmentType = resolveRecruitmentType({
        explicit: input.recruitmentType ?? position.recruitmentType,
        title: position.title,
        jdText: position.jdText,
        url: position.jdUrl,
        source: input.source ?? position.source,
      });
      const application = await tx.application.create({
        data: {
          userId: user.id,
          positionId: position.id,
          jdSnapshot: position.jdText?.trim() || null,
          jdSnapshotUrl: position.jdText?.trim() ? position.jdUrl : null,
          companyId: position.companyId,
          title: position.title,
          recruitmentType,
          appliedDate: input.appliedDate,
          referrer: input.referrer,
          // Explicit input wins — the position's own 渠道 (set back when it
          // was added to the pool, if at all) is only a fallback for a
          // single-position mark-applied, handled by the dialog prefilling
          // `defaultSource` rather than here, so a batch mark-applied over
          // several positions with different sources never silently
          // overwrites what the user actually typed with one of theirs.
          source: input.source,
          resumeVersionId: input.resumeVersionId,
          currentStage: "APPLIED",
          salaryMin: position.salaryMin,
          salaryMax: position.salaryMax,
        },
      });

      await tx.stageHistory.create({
        data: {
          applicationId: application.id,
          stage: "APPLIED",
        },
      });

      await tx.position.update({
        where: { id: position.id },
        data: { status: "APPLIED" },
      });
    }
  });

  revalidatePath("/pool");
  revalidatePath("/applications");
  revalidatePath("/dashboard");
}
