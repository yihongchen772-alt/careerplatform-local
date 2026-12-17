import { Suspense } from "react";
import Link from "next/link";
import { Award, Layers, Send, Sparkles, TrendingUp, Users } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { readActiveTrack } from "@/lib/recruitment-track-server";
import {
  countByTrack,
  effectiveRecruitmentType,
  matchesTrackFilter,
  TRACK_FILTER_LABELS,
} from "@/lib/recruitment-track";
import { TrackSwitcher } from "@/components/layout/track-switcher";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { SkillGapCard } from "@/components/insights/skill-gap-card";
import { FunnelCard } from "@/components/insights/funnel-card";
import { ResumeComparisonCard } from "@/components/insights/resume-comparison-card";
import { CareerReportStudio } from "@/components/insights/career-report-studio";
import { buildActivityHeatmap, buildSankeyData } from "@/lib/insights-visuals";
import {
  bestGroupLine,
  computeConversion,
  computeResumeComparison,
  formatPercent,
  SMALL_SAMPLE_THRESHOLD,
  type ConversionRow,
} from "@/lib/analytics";
import { computeFunnel, computeOutcomes } from "@/lib/funnel";
import type { SkillGapAnalysis } from "@/lib/actions/skill-gap";
import { PageHero } from "@/components/layout/page-hero";
import { MODULE_CLUSTERS, ModuleTabs } from "@/components/layout/module-tabs";
import { applicationCities, cityGroup, NO_CITY } from "@/lib/application-city";
import { industryLabel, NO_INDUSTRY } from "@/lib/company-industry";

export default async function InsightsPage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string | string[] }>;
}) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const activeTrack = await readActiveTrack(params.track);

  const [allApplicationsRaw, resumeVersions, skillGaps, resumeComparisonSummary] = await Promise.all([
    db.application.findMany({
      where: { userId: user.id },
      include: {
        resumeVersion: { select: { name: true } },
        position: { select: { track: true, location: true, recruitmentType: true, jdText: true, jdUrl: true } },
        company: { select: { name: true, industry: true, sector: true } },
        stageHistory: { select: { stage: true } },
      },
    }),
    db.resumeVersion.findMany({
      where: { userId: user.id },
      select: { id: true, name: true, isDefault: true },
    }),
    db.skillGapAnalysis.findMany({
      where: { userId: user.id },
      select: { resumeVersionId: true, result: true },
    }),
    db.resumeComparisonSummary.findUnique({
      where: { userId: user.id },
      select: { narrative: true },
    }),
  ]);
  const allApplications = allApplicationsRaw.map((app) => ({
    ...app,
    effectiveTrack: effectiveRecruitmentType(app.recruitmentType ?? app.position?.recruitmentType, {
      title: app.title,
      jdText: app.jdSnapshot ?? app.position?.jdText,
      url: app.applyUrl ?? app.jdSnapshotUrl ?? app.position?.jdUrl,
      source: app.source,
      companyName: app.company.name,
    }),
  }));
  const trackCounts = countByTrack(allApplications, (app) => app.effectiveTrack);
  const applications =
    activeTrack === "all"
      ? allApplications
      : allApplications.filter((app) => matchesTrackFilter(app.effectiveTrack, activeTrack));
  const trackLabel = activeTrack === "all" ? "" : TRACK_FILTER_LABELS[activeTrack];

  const defaultResumeVersionId = resumeVersions.find((r) => r.isDefault)?.id ?? null;
  const skillGapResults = Object.fromEntries(
    skillGaps.map((s) => [s.resumeVersionId, s.result as SkillGapAnalysis])
  );

  const { bySource, byTrack, byIndustry, byCity, byRecruitmentType } = computeConversion(
    applications.map((app) => {
      const industry = industryLabel(app.company);
      const city = cityGroup(applicationCities({ city: app.city, location: app.position?.location, title: app.title, companyName: app.company.name }));
      return {
        ...app,
        industry: industry === NO_INDUSTRY ? null : industry,
        city: city === NO_CITY ? null : city,
        recruitmentType: app.effectiveTrack,
      };
    })
  );
  const noIndustry = applications.filter((app) => industryLabel(app.company) === NO_INDUSTRY).length;
  const resumeComparison = computeResumeComparison(applications);
  const { levels, total } = computeFunnel(applications);
  const outcomes = computeOutcomes(applications);
  const sankey = buildSankeyData(
    applications.map((a) => ({
      currentStage: a.currentStage,
      appliedDate: a.appliedDate,
      stageHistory: a.stageHistory,
      companyName: a.company.name,
    }))
  );
  const heatmap = buildActivityHeatmap(applications);
  const topCompanies = [...new Set(
    applications
      .filter((a) => ["OFFER", "ACCEPTED", "INTERVIEW_2", "INTERVIEW_3", "HR_INTERVIEW", "INTERVIEW_1"].includes(a.currentStage))
      .map((a) => a.company.name)
  )].slice(0, 8);
  // The funnel only needs applications to exist at all — unlike the two
  // grouped cards below, it doesn't depend on source/track being filled in,
  // so it must not be hidden by the same "no grouped data yet" check (an
  // account with plenty of ungrouped applications would otherwise never
  // see it).
  const hasApplications = applications.length > 0;
  const hasGrouped = bySource.length > 0 || byTrack.length > 0 || byIndustry.length > 0 || byCity.length > 0;
  const interviewRate = sankey.total > 0 ? sankey.interview1Count / sankey.total : 0;
  const deepInterviewRate = sankey.interview1Count > 0 ? sankey.interview2Count / sankey.interview1Count : 0;
  const offerRate = sankey.total > 0 ? sankey.offerCount / sankey.total : 0;
  const activeRatio = Math.min(1, heatmap.activeDays / 126);

  return (
    <div className="space-y-6">
      <PageHero title="投递转化率" icon={TrendingUp} description="分轨查看秋招与实习的漏斗、简历表现、行业/城市转化率，决定精力往哪放" />
      <ModuleTabs items={MODULE_CLUSTERS.applications} activeHref="/insights" />

      {allApplications.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <Suspense fallback={null}>
            <TrackSwitcher value={activeTrack} counts={trackCounts} syncUrl ariaLabel="转化分析招聘轨道切换" />
          </Suspense>
          {trackLabel && (
            <p className="text-xs text-muted-foreground">
              当前仅统计「<span className="font-medium text-foreground">{trackLabel}</span>」轨道（桑基图、漏斗与简历转化已独立隔离）
            </p>
          )}
        </div>
      )}

      {!hasApplications ? (
        <div className="flex flex-col items-center gap-2 rounded-lg border border-dashed py-16 text-center text-muted-foreground">
          <TrendingUp className="size-8 text-muted-foreground/50" />
          <span className="text-sm">
            {allApplications.length > 0 && trackLabel
              ? `「${trackLabel}」轨道暂时还没有投递记录（全部共 ${allApplications.length} 条）`
              : "还没有足够的数据。加几条投递记录，这里就会有分析"}
          </span>
          {allApplications.length > 0 && trackLabel && (
            <Link href="/insights?track=all" className="mt-1 text-xs font-medium text-primary hover:underline">
              切回全部轨道查看
            </Link>
          )}
        </div>
      ) : (
        <>
          {/* Data Editorial Hero KPI Bento Strip (Rose Pink / Neon Cyan) */}
          <section aria-label="核心转化指标" className="grid gap-3.5 sm:grid-cols-2 xl:grid-cols-4">
            {/* KPI 1: Total Applications */}
            <div className="surface-card relative overflow-hidden rounded-2xl border border-foreground/[0.06] p-5 transition-all duration-300 ease-(--ease-apple) hover:-translate-y-0.5 hover:border-pink-500/25">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-35 blur-2xl"
                style={{ background: "radial-gradient(circle, #f472b6, transparent 70%)" }}
              />
              <div className="relative flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  累计投递
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-pink-500/12 text-pink-600 dark:bg-pink-400/15 dark:text-pink-300">
                  <Send className="size-3.5" />
                </span>
              </div>
              <div className="relative mt-3 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                  {sankey.total}
                </span>
                <span className="text-xs font-medium text-muted-foreground">个岗位</span>
              </div>
              <div className="relative mt-3.5 space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-pink-500 via-fuchsia-500 to-cyan-400"
                    style={{ width: `${Math.max(12, Math.round(activeRatio * 100))}%` }}
                  />
                </div>
                <p className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>近 18 周活跃 {heatmap.activeDays} 天</span>
                  <span>连投 {heatmap.longestStreak} 天</span>
                </p>
              </div>
            </div>

            {/* KPI 2: Interview Conversion */}
            <div className="surface-card relative overflow-hidden rounded-2xl border border-foreground/[0.06] p-5 transition-all duration-300 ease-(--ease-apple) hover:-translate-y-0.5 hover:border-cyan-500/25">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-35 blur-2xl"
                style={{ background: "radial-gradient(circle, #22d3ee, transparent 70%)" }}
              />
              <div className="relative flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  进面转化率
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300">
                  <Users className="size-3.5" />
                </span>
              </div>
              <div className="relative mt-3 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                  {formatPercent(interviewRate)}
                </span>
                <span className="rounded-full bg-cyan-500/12 px-2 py-0.5 text-[11px] font-semibold text-cyan-700 tabular-nums dark:text-cyan-300">
                  {sankey.interview1Count} 场
                </span>
              </div>
              <div className="relative mt-3.5 space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-cyan-400 to-sky-500"
                    style={{ width: `${Math.max(sankey.interview1Count > 0 ? 6 : 0, Math.round(interviewRate * 100))}%` }}
                  />
                </div>
                <p className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>笔试/测评 {sankey.examCount} 场</span>
                  <span>占总投递 {formatPercent(interviewRate)}</span>
                </p>
              </div>
            </div>

            {/* KPI 3: Deep Interview Progression */}
            <div className="surface-card relative overflow-hidden rounded-2xl border border-foreground/[0.06] p-5 transition-all duration-300 ease-(--ease-apple) hover:-translate-y-0.5 hover:border-fuchsia-500/25">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-35 blur-2xl"
                style={{ background: "radial-gradient(circle, #e879f9, transparent 70%)" }}
              />
              <div className="relative flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  二面 / 终面推进
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-fuchsia-500/12 text-fuchsia-600 dark:bg-fuchsia-400/15 dark:text-fuchsia-300">
                  <Layers className="size-3.5" />
                </span>
              </div>
              <div className="relative mt-3 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                  {formatPercent(deepInterviewRate)}
                </span>
                <span className="rounded-full bg-fuchsia-500/12 px-2 py-0.5 text-[11px] font-semibold text-fuchsia-700 tabular-nums dark:text-fuchsia-300">
                  {sankey.interview2Count} 场
                </span>
              </div>
              <div className="relative mt-3.5 space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-fuchsia-500 to-violet-500"
                    style={{ width: `${Math.max(sankey.interview2Count > 0 ? 6 : 0, Math.round(deepInterviewRate * 100))}%` }}
                  />
                </div>
                <p className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>一面 → 二/终面</span>
                  <span>核心推进率</span>
                </p>
              </div>
            </div>

            {/* KPI 4: Offers */}
            <div className="surface-card relative overflow-hidden rounded-2xl border border-foreground/[0.06] p-5 transition-all duration-300 ease-(--ease-apple) hover:-translate-y-0.5 hover:border-emerald-500/25">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-35 blur-2xl"
                style={{ background: "radial-gradient(circle, #34d399, transparent 70%)" }}
              />
              <div className="relative flex items-center justify-between gap-2">
                <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">
                  收获 Offer
                </span>
                <span className="grid size-7 place-items-center rounded-lg bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300">
                  <Award className="size-3.5" />
                </span>
              </div>
              <div className="relative mt-3 flex items-baseline gap-2">
                <span className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                  {sankey.offerCount}
                </span>
                <span className="rounded-full bg-emerald-500/12 px-2 py-0.5 text-[11px] font-semibold text-emerald-700 tabular-nums dark:text-emerald-300">
                  转化 {formatPercent(offerRate)}
                </span>
              </div>
              <div className="relative mt-3.5 space-y-1.5">
                <div className="h-1.5 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400"
                    style={{ width: `${Math.max(sankey.offerCount > 0 ? 8 : 0, Math.round(offerRate * 100))}%` }}
                  />
                </div>
                <p className="flex items-center justify-between text-[11px] text-muted-foreground tabular-nums">
                  <span>已接受 {outcomes.accepted} · 待定 {outcomes.offers}</span>
                  <span className="inline-flex items-center gap-0.5 text-emerald-600 dark:text-emerald-400">
                    <Sparkles className="size-3" />
                    战果
                  </span>
                </p>
              </div>
            </div>
          </section>

          <CareerReportStudio
            sankey={sankey}
            heatmap={heatmap}
            topCompanies={topCompanies}
            userLabel={user.name ?? ""}
            trackLabel={trackLabel}
          />
          <FunnelCard levels={levels} total={total} outcomes={outcomes} />
          {activeTrack === "all" && byRecruitmentType.length >= 2 && (
            <ConversionCard
              title="按招聘轨道对比（秋招 vs 实习）"
              rows={byRecruitmentType}
              emptyHint="暂无分轨对比数据"
            />
          )}
          <ResumeComparisonCard
            rows={resumeComparison}
            initialNarrative={resumeComparisonSummary?.narrative ?? null}
          />
          {hasGrouped ? (
            <div className="grid gap-4 lg:grid-cols-2">
              <ConversionCard title="按行业" rows={byIndustry} emptyHint="公司还没有行业；在「投递记录」里点「让 AI 补全」就会有" note={noIndustry > 0 ? `${noIndustry} 条投递的公司还没有行业，没算进来` : undefined} />
              <ConversionCard title="按城市" rows={byCity} emptyHint="投递记录里还没有能认出的城市" />
              <ConversionCard title="按渠道" rows={bySource} emptyHint="投递记录里还没填渠道" />
              <ConversionCard title="按岗位方向" rows={byTrack} emptyHint="从候选池标记已投的记录才带方向" />
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              投递记录里填了渠道、行业、城市，这里还会有更细的对比
            </p>
          )}
        </>
      )}

      {/* Depends on Position.jdText, not Application data — kept outside the
          hasApplications gate above so it works before you've applied to
          anything, purely off what's sitting in the candidate pool. */}
      <SkillGapCard
        resumeVersions={resumeVersions}
        defaultResumeVersionId={defaultResumeVersionId}
        initialResults={skillGapResults}
      />
    </div>
  );
}

function ConversionCard({
  title,
  rows,
  emptyHint,
  note,
}: {
  title: string;
  rows: ConversionRow[];
  emptyHint: string;
  note?: string;
}) {
  const best = bestGroupLine(rows);
  // Dozens of one-投递 groups say nothing and bury the ones that do: they fold away.
  const shown = rows.length > 8 ? rows.filter((r, index) => !r.smallSample || index < 6) : rows;
  const folded = rows.filter((r) => !shown.includes(r));
  const rowOf = (r: ConversionRow) => (
    <div
      key={r.key}
      className="space-y-2.5 rounded-xl border border-foreground/[0.06] bg-foreground/[0.02] p-3.5 transition-colors hover:border-pink-500/20 hover:bg-pink-500/[0.025]"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="font-semibold tracking-tight text-foreground">{r.key}</span>
          {r.smallSample && (
            <Badge variant="outline" className="rounded-full text-[11px]">
              样本少
            </Badge>
          )}
        </div>
        <span className="rounded-full bg-foreground/[0.055] px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
          投递 {r.total}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-2.5 text-xs">
        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-muted-foreground">笔试/测评</span>
            <span className="font-semibold text-foreground tabular-nums">
              {formatPercent(r.assessedRate)}
              <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">({r.assessed})</span>
            </span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-indigo-400 to-cyan-400"
              style={{ width: `${Math.max(r.assessed > 0 ? 6 : 0, Math.round(r.assessedRate * 100))}%` }}
            />
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-muted-foreground">面试</span>
            <span className="font-semibold text-foreground tabular-nums">
              {formatPercent(r.interviewedRate)}
              <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">({r.interviewed})</span>
            </span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-pink-500 to-fuchsia-400"
              style={{ width: `${Math.max(r.interviewed > 0 ? 6 : 0, Math.round(r.interviewedRate * 100))}%` }}
            />
          </div>
        </div>
        <div className="space-y-1">
          <div className="flex items-baseline justify-between gap-1">
            <span className="text-muted-foreground">Offer</span>
            <span className="font-semibold text-foreground tabular-nums">
              {formatPercent(r.offerRate)}
              <span className="ml-0.5 text-[10px] font-normal text-muted-foreground">({r.offers})</span>
            </span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-foreground/[0.07]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400"
              style={{ width: `${Math.max(r.offers > 0 ? 8 : 0, Math.round(r.offerRate * 100))}%` }}
            />
          </div>
        </div>
      </div>
    </div>
  );
  return (
    <Card className="surface-card rounded-2xl">
      <CardHeader className="pb-3">
        <CardTitle className="text-base tracking-tight">{title}</CardTitle>
        {best && (
          <p className="inline-flex items-center gap-1.5 text-xs text-pink-700 dark:text-pink-300">
            <Sparkles className="size-3 shrink-0" />
            {best}
          </p>
        )}
      </CardHeader>
      <CardContent className="space-y-2.5">
        {rows.length === 0 && (
          <p className="text-sm text-muted-foreground">{emptyHint}</p>
        )}
        {shown.map(rowOf)}
        {folded.length > 0 && (
          <details className="pt-1 text-sm">
            <summary className="cursor-pointer text-xs font-medium text-muted-foreground hover:text-foreground">
              其余 {folded.length} 组（样本太少）
            </summary>
            <div className="mt-2.5 space-y-2.5">{folded.map(rowOf)}</div>
          </details>
        )}
        {note && <p className="text-xs text-muted-foreground">{note}</p>}
        {rows.some((r) => r.smallSample) && (
          <p className="text-xs text-muted-foreground">
            标了&ldquo;样本少&rdquo;的是投递不足 {SMALL_SAMPLE_THRESHOLD} 条的分组，
            比例波动大，别急着据此下结论
          </p>
        )}
      </CardContent>
    </Card>
  );
}
