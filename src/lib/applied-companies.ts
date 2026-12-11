import type { ApplicationStage } from "@prisma/client";
import { db } from "@/lib/db";
import { STAGE_LABELS } from "@/lib/stage-labels";
import { companyKeys, siteKey, type AppliedCompany } from "@/lib/md-list-match";

// How far a company's 投递 got: the furthest step any of them reached.
const PROGRESS: ApplicationStage[] = ["APPLIED", "SCREENING", "ASSESSMENT", "OA", "AI_INTERVIEW", "INTERVIEW_1", "INTERVIEW_2", "INTERVIEW_3", "HR_INTERVIEW", "OFFER", "ACCEPTED"];
const ENDED = new Set<ApplicationStage>(["REJECTED", "WITHDRAWN", "CANCELLED", "DECLINED"]);

/** Companies in 投递记录, for marking the links of a 我的清单 file that were already applied to. */
export async function loadAppliedCompanies(userId: string): Promise<AppliedCompany[]> {
  const applications = await db.application.findMany({
    where: { userId },
    select: {
      currentStage: true,
      jdSnapshotUrl: true,
      company: { select: { name: true, careerUrl: true } },
      position: { select: { jdUrl: true } },
      portal: { select: { url: true } },
      stageHistory: { select: { stage: true } },
    },
  });

  const byCompany = new Map<string, { name: string; sites: Set<string>; count: number; furthest: number; open: number }>();
  for (const application of applications) {
    const name = application.company.name;
    const entry = byCompany.get(name) ?? { name, sites: new Set<string>(), count: 0, furthest: 0, open: 0 };
    entry.count++;
    if (!ENDED.has(application.currentStage)) entry.open++;
    for (const stage of [application.currentStage, ...application.stageHistory.map((item) => item.stage)]) {
      entry.furthest = Math.max(entry.furthest, PROGRESS.indexOf(stage));
    }
    for (const url of [application.jdSnapshotUrl, application.position?.jdUrl, application.company.careerUrl, application.portal?.url]) {
      const key = siteKey(url);
      if (key) entry.sites.add(key);
    }
    byCompany.set(name, entry);
  }
  return [...byCompany.values()].map((entry) => ({
    name: entry.name,
    keys: companyKeys(entry.name),
    sites: [...entry.sites],
    count: entry.count,
    stageLabel: STAGE_LABELS[PROGRESS[Math.max(0, entry.furthest)]],
    ended: entry.open === 0,
  }));
}
