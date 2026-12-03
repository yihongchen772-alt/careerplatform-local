import type { PrismaClient } from "@prisma/client";
import { resolveRecruitmentType } from "@/lib/recruitment-track";

/**
 * Idempotent backfill over Application, Position, and JobLead rows whose
 * `recruitmentType` is null/empty (e.g. right after restoring a pre-v2.4 JSON backup).
 * Never overwrites rows that already carry a recruitmentType.
 */
export async function backfillRecruitmentTracks(
  prisma: Pick<PrismaClient, "position" | "application" | "jobLead">
): Promise<{ position: number; application: number; jobLead: number }> {
  let position = 0;
  let application = 0;
  let jobLead = 0;

  const missingPositions = await prisma.position.findMany({
    where: { OR: [{ recruitmentType: null }, { recruitmentType: "" }] },
    select: { id: true, title: true, jdText: true, jdUrl: true, source: true },
  });
  for (const row of missingPositions) {
    const track = resolveRecruitmentType({
      title: row.title,
      jdText: row.jdText,
      url: row.jdUrl,
      source: row.source,
    });
    await prisma.position.update({ where: { id: row.id }, data: { recruitmentType: track } });
    position++;
  }

  const missingApps = await prisma.application.findMany({
    where: { OR: [{ recruitmentType: null }, { recruitmentType: "" }] },
    select: {
      id: true,
      title: true,
      applyUrl: true,
      source: true,
      jdSnapshot: true,
      jdSnapshotUrl: true,
      position: { select: { recruitmentType: true, jdText: true, jdUrl: true } },
    },
  });
  for (const row of missingApps) {
    const track = resolveRecruitmentType({
      explicit: row.position?.recruitmentType,
      title: row.title,
      jdText: row.jdSnapshot ?? row.position?.jdText,
      url: row.applyUrl ?? row.jdSnapshotUrl ?? row.position?.jdUrl,
      source: row.source,
    });
    await prisma.application.update({ where: { id: row.id }, data: { recruitmentType: track } });
    application++;
  }

  const missingLeads = await prisma.jobLead.findMany({
    where: { OR: [{ recruitmentType: null }, { recruitmentType: "" }] },
    select: { id: true, title: true, note: true, jdUrl: true, source: true, batch: true },
  });
  for (const row of missingLeads) {
    const track = resolveRecruitmentType({
      title: row.title,
      jdText: row.note,
      url: row.jdUrl,
      source: [row.source, row.batch].filter(Boolean).join(" "),
    });
    await prisma.jobLead.update({ where: { id: row.id }, data: { recruitmentType: track } });
    jobLead++;
  }

  return { position, application, jobLead };
}
