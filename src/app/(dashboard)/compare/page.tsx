import { Suspense } from "react";
import Link from "next/link";
import { Scale } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { readActiveTrack } from "@/lib/recruitment-track-server";
import {
  countByTrack,
  effectiveRecruitmentType,
  matchesTrackFilter,
  TRACK_FILTER_LABELS,
} from "@/lib/recruitment-track";
import { RecruitmentTypeBadge, TrackSwitcher } from "@/components/layout/track-switcher";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { STAGE_BADGE_VARIANT, STAGE_LABELS } from "@/lib/stage-labels";
import { OfferCompareTable, type OfferRow } from "@/components/compare/offer-compare-table";
import { OfferAnalysisDialog } from "@/components/compare/offer-analysis-dialog";
import { OfferNetSandbox, type OfferSandboxSeed } from "@/components/compare/offer-net-sandbox";
import {
  OfferNegotiationButton,
  type NegotiationOfferOption,
} from "@/components/compare/offer-negotiation-drawer";
import { PageHero } from "@/components/layout/page-hero";
import { AskXiaoOuButton } from "@/components/assistant/ask-xiaoou-button";
import { MODULE_CLUSTERS, ModuleTabs } from "@/components/layout/module-tabs";
import { resolveCandidateName, type PipelineLeverageItem } from "@/lib/offer-negotiation";

function formatSalarySummary(app: {
  salaryMin: number | null;
  salaryMax: number | null;
  offerAnnualTotal: number | null;
}): string | null {
  const parts: string[] = [];
  if (app.salaryMin || app.salaryMax) {
    parts.push(`${app.salaryMin ?? "?"}-${app.salaryMax ?? "?"}K`);
  }
  if (app.offerAnnualTotal) {
    parts.push(`年包约 ${app.offerAnnualTotal} 万`);
  }
  return parts.length > 0 ? parts.join(" / ") : null;
}

export default async function ComparePage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string | string[] }>;
}) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const activeTrack = await readActiveTrack(params.track);

  const [allOfferAppsRaw, activePipelineRaw, aiKeyCount] = await Promise.all([
    db.application.findMany({
      where: { userId: user.id, currentStage: { in: ["OFFER", "ACCEPTED"] } },
      include: {
        company: true,
        position: true,
        stageHistory: { orderBy: { enteredAt: "desc" } },
      },
      orderBy: { currentStageDate: "desc" },
    }),
    db.application.findMany({
      where: {
        userId: user.id,
        currentStage: {
          in: [
            "OFFER",
            "ACCEPTED",
            "HR_INTERVIEW",
            "INTERVIEW_3",
            "INTERVIEW_2",
            "INTERVIEW_1",
            "AI_INTERVIEW",
            "OA",
            "ASSESSMENT",
          ],
        },
      },
      include: {
        company: { select: { name: true, industry: true, sector: true, size: true } },
        position: { select: { recruitmentType: true, jdUrl: true, jdText: true } },
      },
      orderBy: { currentStageDate: "desc" },
      take: 40,
    }),
    db.aiKey.count({ where: { userId: user.id } }),
  ]);

  const hasAiConfig = aiKeyCount > 0;
  // The local account name defaults to the placeholder "我"; scripts must never be signed with it.
  const candidateName = resolveCandidateName(user.name);

  const allOfferApps = allOfferAppsRaw.map((app) => ({
    ...app,
    effectiveTrack: effectiveRecruitmentType(app.recruitmentType ?? app.position?.recruitmentType, {
      title: app.title,
      jdText: app.jdSnapshot ?? app.position?.jdText,
      url: app.applyUrl ?? app.jdSnapshotUrl ?? app.position?.jdUrl,
      source: app.source,
      companyName: app.company.name,
    }),
  }));

  const trackCounts = countByTrack(allOfferApps, (app) => app.effectiveTrack);
  const applications =
    activeTrack === "all"
      ? allOfferApps
      : allOfferApps.filter((app) => matchesTrackFilter(app.effectiveTrack, activeTrack));

  const pipelineItems: PipelineLeverageItem[] = activePipelineRaw.map((app) => ({
    id: app.id,
    companyName: app.company.name,
    title: app.title,
    stage: app.currentStage,
    recruitmentType: effectiveRecruitmentType(app.recruitmentType ?? app.position?.recruitmentType, {
      title: app.title,
      jdText: app.jdSnapshot ?? app.position?.jdText,
      url: app.applyUrl ?? app.jdSnapshotUrl ?? app.position?.jdUrl,
      source: app.source,
      companyName: app.company.name,
    }),
    industry: app.company.industry,
    sector: app.company.sector,
    companySize: app.company.size,
    salarySummary: formatSalarySummary(app),
  }));

  const maxSalary = Math.max(
    0,
    ...applications.map((a) => a.salaryMax ?? a.salaryMin ?? 0)
  );

  const sandboxSeeds: OfferSandboxSeed[] = applications.map((app) => {
    const offerStage = app.stageHistory.find(
      (h) => h.stage === "OFFER" || h.stage === "ACCEPTED"
    );
    return {
      id: app.id,
      companyName: app.company.name,
      title: app.title,
      city: app.city ?? app.position?.location ?? "杭州",
      recruitmentType: app.effectiveTrack,
      salaryK: app.salaryMax ?? app.salaryMin ?? null,
      annualTotalW: app.offerAnnualTotal ?? null,
      commuteMinutes: app.commuteMinutes ?? null,
      decideBy: offerStage?.nextDeadline
        ? offerStage.nextDeadline.toISOString().slice(0, 10)
        : null,
    };
  });

  const drawerOfferOptions: NegotiationOfferOption[] = applications.map((app) => {
    const offerStage = app.stageHistory.find(
      (h) => h.stage === "OFFER" || h.stage === "ACCEPTED"
    );
    return {
      applicationId: app.id,
      companyName: app.company.name,
      title: app.title,
      city: app.city ?? app.position?.location ?? null,
      recruitmentType: app.effectiveTrack,
      salarySummary: formatSalarySummary(app),
      decideBy: offerStage?.nextDeadline
        ? offerStage.nextDeadline.toISOString().slice(0, 10)
        : null,
    };
  });

  const trackLabel = activeTrack === "all" ? "" : TRACK_FILTER_LABELS[activeTrack];

  return (
    <div className="space-y-6">
      <PageHero
        title="Offer 对比与真实到手测算"
        icon={Scale}
        description="横向对比所有 Offer 的真实税后到手、每月净留存与时薪，一键联动你的在面筹码生成谈薪 / 延期逼签 / 转正话术"
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <OfferNegotiationButton
              label="谈薪 / 延期话术助手"
              variant="default"
              size="sm"
              initialOffer={drawerOfferOptions[0] ?? null}
              offers={drawerOfferOptions}
              pipelineItems={pipelineItems}
              candidateName={candidateName}
              hasAiConfig={hasAiConfig}
            />
            {applications.length > 0 && (
              <AskXiaoOuButton
                label="小欧量化对比 & 谈薪"
                mode="offer_coach"
                prompt="请拉取我手上全部 Offer，用 Markdown 表格量化对比总包、折算时薪、通勤、加班强度和成长性，给出最终排序建议，并提供一版可直接发给 HR 的谈薪话术。"
              />
            )}
          </div>
        }
      />

      <div className="flex flex-wrap items-center justify-between gap-3">
        <ModuleTabs items={MODULE_CLUSTERS.applications} activeHref="/compare" />
        <Suspense fallback={null}>
          <TrackSwitcher value={activeTrack} counts={trackCounts} syncUrl compact />
        </Suspense>
      </div>

      {applications.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-12 text-center text-muted-foreground">
          <Scale className="size-8 text-muted-foreground/50" />
          <span className="text-sm">
            {trackLabel
              ? `「${trackLabel}」轨道暂时还没有拿到 offer 的投递记录，可在下方测算工作台先做模拟对比或切换「全部」查看`
              : "还没有拿到 offer 的投递记录，等你收到第一个 offer 就会出现在这里；你也可以先用下方测算工作台试算真实到手与净结余"}
          </span>
        </div>
      ) : (
        <>
          {/* Table on desktop, cards on phones — the same data twice rather
              than a table that scrolls sideways on a 390px screen. */}
          <div className="hidden sm:block">
            <OfferCompareTable
              offers={applications.map((app): OfferRow => {
                const offerStage = app.stageHistory.find(
                  (h) => h.stage === "OFFER" || h.stage === "ACCEPTED"
                );
                return {
                  id: app.id,
                  companyName: app.company.name,
                  title: app.title,
                  stage: app.currentStage,
                  recruitmentType: app.effectiveTrack,
                  location: app.city ?? app.position?.location ?? null,
                  salaryMin: app.salaryMin,
                  salaryMax: app.salaryMax,
                  offerAnnualTotal: app.offerAnnualTotal,
                  commuteMinutes: app.commuteMinutes,
                  overtimeNote: app.overtimeNote,
                  growthNote: app.growthNote,
                  offerNote: app.offerNote,
                  offerDate: offerStage?.enteredAt.toLocaleDateString("zh-CN") ?? null,
                  decideBy: offerStage?.nextDeadline?.toLocaleDateString("zh-CN") ?? null,
                  decideByIso: offerStage?.nextDeadline
                    ? offerStage.nextDeadline.toISOString().slice(0, 10)
                    : null,
                };
              })}
              pipelineItems={pipelineItems}
              candidateName={candidateName}
              hasAiConfig={hasAiConfig}
            />
          </div>

          <div className="grid gap-4 sm:hidden">
            {applications.map((app) => {
              const offerStage = app.stageHistory.find(
                (h) => h.stage === "OFFER" || h.stage === "ACCEPTED"
              );
              const salaryTop = app.salaryMax ?? app.salaryMin ?? 0;
              const isTopSalary = salaryTop > 0 && salaryTop === maxSalary;
              const offerOption: NegotiationOfferOption = {
                applicationId: app.id,
                companyName: app.company.name,
                title: app.title,
                city: app.city ?? app.position?.location ?? null,
                recruitmentType: app.effectiveTrack,
                salarySummary: formatSalarySummary(app),
                decideBy: offerStage?.nextDeadline
                  ? offerStage.nextDeadline.toISOString().slice(0, 10)
                  : null,
              };

              return (
                <Card key={app.id}>
                  <CardHeader>
                    <div className="flex items-start justify-between gap-2">
                      <CardTitle className="text-base">
                        {app.company.name}
                      </CardTitle>
                      <div className="flex flex-wrap items-center gap-1">
                        <Badge variant={STAGE_BADGE_VARIANT[app.currentStage]}>
                          {STAGE_LABELS[app.currentStage]}
                        </Badge>
                        <RecruitmentTypeBadge type={app.effectiveTrack} />
                      </div>
                    </div>
                    <p className="text-sm text-muted-foreground">{app.title}</p>
                  </CardHeader>
                  <CardContent className="space-y-2 text-sm">
                    <div className="flex items-center gap-2">
                      <span className="text-muted-foreground">薪资</span>
                      <span className="font-medium">
                        {app.salaryMin || app.salaryMax
                          ? `${app.salaryMin ?? "?"}-${app.salaryMax ?? "?"}K`
                          : "未填写"}
                      </span>
                      {isTopSalary && <Badge>最高</Badge>}
                    </div>
                    {(app.city ?? app.position?.location) && (
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">地点</span>
                        <span>{app.city ?? app.position?.location}</span>
                      </div>
                    )}
                    {offerStage && (
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">拿到日期</span>
                        <span>{offerStage.enteredAt.toLocaleDateString("zh-CN")}</span>
                      </div>
                    )}
                    {offerStage?.nextDeadline && (
                      <div className="flex items-center gap-2">
                        <span className="text-muted-foreground">决策截止</span>
                        <span className="text-destructive">
                          {offerStage.nextDeadline.toLocaleDateString("zh-CN")}
                        </span>
                      </div>
                    )}
                    {app.offerNote && (
                      <p className="text-muted-foreground">{app.offerNote}</p>
                    )}
                    <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                      <Link
                        href={`/applications/${app.id}`}
                        className="text-primary underline underline-offset-4"
                      >
                        查看详情
                      </Link>
                      <div className="flex flex-wrap items-center gap-1.5">
                        <OfferNegotiationButton
                          label={app.effectiveTrack === "实习" ? "转正话术" : "谈薪/延期"}
                          size="xs"
                          variant="outline"
                          initialOffer={offerOption}
                          offers={drawerOfferOptions}
                          pipelineItems={pipelineItems}
                          candidateName={candidateName}
                          hasAiConfig={hasAiConfig}
                        />
                        <OfferAnalysisDialog
                          applicationId={app.id}
                          offerLabel={`${app.company.name} · ${app.title}`}
                          negotiationOffer={offerOption}
                          pipelineItems={pipelineItems}
                          candidateName={candidateName}
                          hasAiConfig={hasAiConfig}
                        />
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}

      <OfferNetSandbox
        key={`${activeTrack}-${sandboxSeeds.map((s) => s.id).join(",")}`}
        seeds={sandboxSeeds}
        pipelineItems={pipelineItems}
        candidateName={candidateName}
        hasAiConfig={hasAiConfig}
        defaultTrack={activeTrack}
      />
    </div>
  );
}
