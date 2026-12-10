import { FileText } from "lucide-react";
import type { ApplicationStage } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { PageHero } from "@/components/layout/page-hero";
import { MODULE_CLUSTERS, ModuleTabs } from "@/components/layout/module-tabs";
import { MdListsClient } from "@/components/lists/md-lists-client";
import { STAGE_LABELS } from "@/lib/stage-labels";
import { companyKeys, siteKey, type AppliedCompany } from "@/lib/md-list-match";

// How far a company's 投递 got: the furthest step any of them reached.
const PROGRESS: ApplicationStage[] = ["APPLIED", "SCREENING", "ASSESSMENT", "OA", "AI_INTERVIEW", "INTERVIEW_1", "INTERVIEW_2", "INTERVIEW_3", "HR_INTERVIEW", "OFFER", "ACCEPTED"];
const ENDED = new Set<ApplicationStage>(["REJECTED", "WITHDRAWN", "CANCELLED", "DECLINED"]);

export default async function ListsPage() {
  const user = await requireUser();
  const applications = await db.application.findMany({
    where: { userId: user.id },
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
  const applied: AppliedCompany[] = [...byCompany.values()].map((entry) => ({
    name: entry.name,
    keys: companyKeys(entry.name),
    sites: [...entry.sites],
    count: entry.count,
    stageLabel: STAGE_LABELS[PROGRESS[Math.max(0, entry.furthest)]],
    ended: entry.open === 0,
  }));

  return (
    <div className="space-y-6">
      <PageHero
        title="我的清单"
        icon={FileText}
        description="自己整理的投递清单（.md 文件）直接在这里打开：每次都读最新内容，网申链接点一下就进网申浏览器，投过的公司会标出来。"
      />
      <ModuleTabs items={MODULE_CLUSTERS.jobs} activeHref="/lists" />
      <MdListsClient applied={applied} />
    </div>
  );
}
