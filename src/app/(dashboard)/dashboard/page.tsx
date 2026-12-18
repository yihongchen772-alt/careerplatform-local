import Link from "next/link";
import { ArrowUpRight, CalendarDays, Compass, Globe, ListTodo, Mail, Mic, NotebookPen } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { readActiveTrack } from "@/lib/recruitment-track-server";
import {
  effectiveRecruitmentType,
  matchesTrackFilter,
  TRACK_FILTER_LABELS,
} from "@/lib/recruitment-track";
import { buildTodos } from "@/lib/todos";
import { TodoCard } from "@/components/dashboard/todo-card";
import { InferredProfileBanner } from "@/components/dashboard/inferred-profile-banner";
import { loadInferredNotice } from "@/lib/agent/infer-profile";
import { LearnedBacklogBanner } from "@/components/settings/learned-backlog-banner";
import { learnFromBacklog, loadBacklogNotices } from "@/lib/profile-backlog";
import { computeShareStats } from "@/lib/share-card";
import { isCalendarMailTask } from "@/lib/pending-mail";
import { mailTime, mailTimeOver } from "@/lib/mail-time";
import { loadPendingMail } from "@/lib/pending-mail-loader";
import { loadJourneyEvents } from "@/lib/journey-loader";
import { nudgeEvent } from "@/lib/journey";
import { ShareCardDialog } from "@/components/dashboard/share-card-dialog";
import { PersonalTaskCard } from "@/components/dashboard/personal-task-card";
import { DailyDigestCard } from "@/components/dashboard/daily-digest-card";
import { getTodayDigest } from "@/lib/actions/daily-digest";
import { WeeklyReviewCard } from "@/components/dashboard/weekly-review-card";
import { getWeeklyReview } from "@/lib/actions/weekly-review";
import { OnboardingCard } from "@/components/dashboard/onboarding-card";
import { FirstRunCard } from "@/components/dashboard/first-run-card";
import { duplicateImportedTaskIds } from "@/lib/inbox-identity";
import { AutoProgressBanner } from "@/components/applications/auto-progress-banner";
import { ScanHealthBanner } from "@/components/applications/scan-health-banner";
import { getScanHealth } from "@/lib/scan-health";
import { loadAutoProgressItems, loadAutoScheduleItems, loadMailScheduleConflicts } from "@/lib/auto-progress";
import { UpcomingSchedule } from "@/components/schedule/upcoming-schedule";
import { JustFinishedStrip } from "@/components/schedule/just-finished";
import { AgentBriefCard } from "@/components/dashboard/agent-brief-card";
import { loadBriefState } from "@/lib/agent/brief";
import { loadJustFinished, loadUpcomingSchedule } from "@/lib/schedule-loader";
import { isTerminalStage } from "@/lib/interview-schedule";
import { currentTimeMs } from "@/lib/dates";
import { dashboardBrief } from "@/lib/dashboard-brief";
import { filterCounts } from "@/lib/application-filters";
import { ProgressBand, type TrackSummary } from "@/components/dashboard/progress-band";

function greeting(now: Date) {
  const hour = now.getHours();
  return hour < 6 ? "夜深了" : hour < 11 ? "早上好" : hour < 13 ? "中午好" : hour < 18 ? "下午好" : "晚上好";
}

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ track?: string | string[] }>;
}) {
  const [user, params] = await Promise.all([requireUser(), searchParams]);
  const activeTrack = await readActiveTrack(params.track);
  const now = currentTimeMs();
  // Skip write transaction on cold dashboard visits when no pending captures exist.
  const pendingCaptureCount = await db.pendingApplicationChange.count({ where: { userId: user.id, status: "PENDING" } });
  const backlogPromise = (pendingCaptureCount > 0
    ? db.$transaction((tx) => learnFromBacklog(tx, user.id)).catch((error) => { console.error("[backlog]", error); return []; })
    : Promise.resolve([])
  ).then(() => loadBacklogNotices(user.id));

  const [
    scanHealth,
    backlog,
    autoUpdates,
    autoSchedules,
    mailConflicts,
    upcoming,
    justFinished,
    briefs,
    inferred,
    applications,
    allPositions,
    stageHistories,
    personalTasks,
    contacts,
    calendarEvents,
    pendingMailRows,
    recentEntries,
    journeyEvents,
    dbUser,
    resumeCount,
    leadCount,
    sheetCount,
    filledCount,
  ] = await Promise.all([
    getScanHealth(user.id),
    backlogPromise,
    loadAutoProgressItems(user.id),
    loadAutoScheduleItems(user.id),
    loadMailScheduleConflicts(user.id),
    loadUpcomingSchedule(user.id, new Date(now)),
    loadJustFinished(user.id, new Date(now)),
    loadBriefState(user.id, new Date(now)),
    loadInferredNotice(user.id),
    db.application.findMany({
      where: { userId: user.id },
      include: {
        company: { include: { aliases: { select: { alias: true } } } },
        position: { select: { recruitmentType: true, jdText: true, jdUrl: true } },
        stageHistory: { select: { stage: true } },
      },
      orderBy: { appliedDate: "desc" },
    }),
    db.position.findMany({
      where: { userId: user.id },
      include: { company: true },
    }),
    db.stageHistory.findMany({
      where: { application: { userId: user.id }, nextDeadline: { not: null } },
      include: { application: { include: { company: true } } },
    }),
    db.personalTask.findMany({
      where: { userId: user.id },
      orderBy: { createdAt: "desc" },
    }),
    db.contact.findMany({
      where: { userId: user.id, nextFollowUpAt: { not: null } },
      select: { id: true, name: true, companyName: true, nextFollowUpAt: true },
    }),
    db.calendarEvent.findMany({ where: { userId: user.id, completedAt: null } }),
    loadPendingMail(user.id, now),
    db.journeyEntry.findMany({ where: { userId: user.id, createdAt: { gte: new Date(now - 8 * 86_400_000) } }, select: { about: true, createdAt: true } }),
    loadJourneyEvents(user.id, now),
    db.user.findUnique({ where: { id: user.id }, select: { name: true, phone: true, contactEmail: true, defaultAiProvider: true, agentWeeklyReview: true, agentDailyBrief: true } }),
    db.resumeVersion.count({ where: { userId: user.id } }),
    db.jobLead.count({ where: { userId: user.id } }),
    db.postingSource.count({ where: { userId: user.id } }),
    // A form the 网申浏览器 filled leaves a draft or a learned answer behind.
    Promise.all([db.applicationDraft.count({ where: { userId: user.id } }), db.applicationMemory.count({ where: { userId: user.id } })]).then(([drafts, memories]) => drafts + memories),
  ]);

  const allApplications = applications.map((a) => ({
    ...a,
    effectiveTrack: effectiveRecruitmentType(a.recruitmentType ?? a.position?.recruitmentType, {
      title: a.title,
      jdText: a.jdSnapshot ?? a.position?.jdText,
      url: a.applyUrl ?? a.jdSnapshotUrl ?? a.position?.jdUrl,
      source: a.source,
      companyName: a.company.name,
    }),
  }));
  const scopedApplications =
    activeTrack === "all"
      ? allApplications
      : allApplications.filter((a) => matchesTrackFilter(a.effectiveTrack, activeTrack));
  const scopedAppIds = new Set(scopedApplications.map((a) => a.id));

  const scopedAllPositions =
    activeTrack === "all"
      ? allPositions
      : allPositions.filter((p) =>
          matchesTrackFilter(
            effectiveRecruitmentType(p.recruitmentType, {
              title: p.title,
              jdText: p.jdText,
              url: p.jdUrl,
              source: p.source,
              companyName: p.company.name,
            }),
            activeTrack
          )
        );
  const positions = scopedAllPositions.filter((p) => p.status !== "APPLIED");
  const scopedStageHistories =
    activeTrack === "all"
      ? stageHistories
      : stageHistories.filter((h) => scopedAppIds.has(h.application.id));
  const scopedUpcoming =
    activeTrack === "all"
      ? upcoming
      : upcoming.filter((item) => !item.applicationId || scopedAppIds.has(item.applicationId));
  const scopedJustFinished =
    activeTrack === "all"
      ? justFinished
      : justFinished.filter((item) => scopedAppIds.has(item.applicationId));
  const scopedAutoUpdates =
    activeTrack === "all"
      ? autoUpdates
      : autoUpdates.filter((item) => scopedAppIds.has(item.applicationId));
  const scopedAutoSchedules =
    activeTrack === "all"
      ? autoSchedules
      : autoSchedules.filter((item) => !item.applicationId || scopedAppIds.has(item.applicationId));
  const scopedMailConflicts =
    activeTrack === "all"
      ? mailConflicts
      : mailConflicts.filter((item) => !item.applicationId || scopedAppIds.has(item.applicationId));

  const allTotal = allApplications.length;
  const total = scopedApplications.length;

  // Dual-track summary strip shown on 「全部」 when user has both 秋招 and 实习 records.
  const autumnApps = allApplications.filter((a) => a.effectiveTrack === "秋招");
  const internApps = allApplications.filter((a) => a.effectiveTrack === "实习");
  const autumnOffers = autumnApps.filter((a) => ["OFFER", "ACCEPTED", "DECLINED"].includes(a.currentStage)).length;
  const autumnInProgress = autumnApps.filter((a) => !["REJECTED", "ACCEPTED", "DECLINED", "WITHDRAWN", "CANCELLED"].includes(a.currentStage)).length;
  const internOffers = internApps.filter((a) => ["OFFER", "ACCEPTED", "DECLINED"].includes(a.currentStage)).length;
  const internInProgress = internApps.filter((a) => !["REJECTED", "ACCEPTED", "DECLINED", "WITHDRAWN", "CANCELLED"].includes(a.currentStage)).length;
  const trackQuerySuffix = activeTrack === "all" ? "" : `&track=${activeTrack}`;
  const trackQueryOnly = activeTrack === "all" ? "" : `?track=${activeTrack}`;
  const trackPrefix = activeTrack === "all" ? "" : `${TRACK_FILTER_LABELS[activeTrack]} · `;

  const shareStats = computeShareStats(scopedApplications.map((a) => ({ currentStage: a.currentStage, stageHistory: a.stageHistory, companyName: a.company.name, industry: a.company.industry })));
  const todos = buildTodos(scopedApplications, positions, scopedStageHistories, personalTasks, contacts, calendarEvents);
  // 待办 is what the app watches for you; the tasks you wrote are in 我的待办,
  // and mail times waiting for the calendar are in 日历 — each in one place.
  // What 接下来 already lists right above isn't listed again.
  const listedAbove = new Set(scopedUpcoming.flatMap((item) => (item.source === "event" ? [`event-${item.sourceId}`] : item.source === "stage" ? [`next-${item.sourceId}`] : [])));
  const watchTodos = todos.filter((todo) => !todo.id.startsWith("task-") && !listedAbove.has(todo.id));
  // Mail with a time shows in 接下来 with its own 写入 button; only those with no
  // time need the calendar, so only those are pointed at.
  const mailNeedingTime = pendingMailRows.filter((row) => !row.time);
  // A mail whose time has passed has nothing left to do — taken back (撤销) or never
  // acted on: once older than the pending window it would otherwise sit here for good.
  const ownTasks = personalTasks.filter((task) => {
    if (isCalendarMailTask(task, now)) return false;
    const time = task.sourceMailKey && !task.done ? mailTime(task.mailEventDraft) : null;
    return !(time && mailTimeOver(time) <= now);
  });
  // A task may still name a calendar item that has since gone: no 「导出 ICS」 for that.
  const linkedEvents = ownTasks.flatMap((task) => (task.mailEventId ? [task.mailEventId] : []));
  const liveEvents = new Set(linkedEvents.length ? (await db.calendarEvent.findMany({ where: { id: { in: linkedEvents } }, select: { id: true } })).map((event) => event.id) : []);
  // A result in the last two days with nothing written about it: one gentle line, not a card.
  const journeyNudge = nudgeEvent(journeyEvents, recentEntries.map((entry) => ({ about: entry.about, createdAt: entry.createdAt.toISOString() })), now);
  // One line under the greeting: today's / the next sitting, open 测评, what is pressing.
  const heroSummary = dashboardBrief(scopedUpcoming, todos, now);
  const agentBriefOn = Boolean(dbUser?.agentDailyBrief && dbUser.defaultAiProvider);
  const agentReviewOn = Boolean(dbUser?.agentWeeklyReview && dbUser.defaultAiProvider);
  const [dailyDigest, weeklyReview] = agentBriefOn
    ? [null, null]
    : await Promise.all([getTodayDigest(), getWeeklyReview()]);
  // 上手四步, in the order they pay off: your details, an AI, where the jobs are, the first 一键填写.
  const onboardingSteps = [
    {
      key: "profile",
      title: "上传简历，填好网申资料",
      hint: "姓名、手机、邮箱、学校和一份简历——一键填写、岗位匹配、简历深挖都从这里出发",
      href: resumeCount > 0 ? "/settings?tab=autofill" : "/resumes",
      done: resumeCount > 0 && !!(dbUser?.name && dbUser.phone && dbUser.contactEmail),
    },
    {
      key: "ai",
      title: "配置一个 AI Key",
      hint: "DeepSeek / Kimi / Qwen / 智谱 / Gemini 都行，Gemini 有免费额度",
      href: "/settings?tab=ai",
      done: !!dbUser?.defaultAiProvider,
    },
    {
      key: "sheet",
      title: "订阅一份校招信息表",
      hint: "贴一个在线校招表（飞书多维表格）的链接，每天自动同步，按届次、快截止筛",
      href: "/leads?view=postings",
      done: sheetCount > 0 || leadCount > 0,
    },
    {
      key: "fill",
      title: "在网申浏览器里一键填写一次",
      hint: "打开任意公司的网申页，点右上角「一键填写」，看看能填多少",
      href: "/browser",
      done: filledCount > 0 || applications.some((app) => app.applyUrl),
    },
  ];

  // Prefixed because a position and the application it turned into share the
  // same company/title — without this the picker shows two identical rows.
  const positionOptions = allPositions.map((p) => ({
    id: p.id,
    label: `候选：${p.company.name} · ${p.title}`,
  }));
  const applicationOptions = applications.map((a) => ({
    id: a.id,
    label: `投递：${a.company.name} · ${a.title}`,
  }));

  // 投递记录's own counts (Offer takes in accepted and declined ones, 已结束 every closed one), so both pages agree.
  const counts = filterCounts(scopedApplications.map((a) => ({ currentStage: a.currentStage, currentStageDate: a.currentStageDate })), now);
  const trackSummaries: TrackSummary[] =
    activeTrack === "all" && autumnApps.length > 0 && internApps.length > 0
      ? [
          { key: "autumn", label: "秋招", href: "/dashboard?track=autumn", dotClass: "bg-indigo-500", total: autumnApps.length, inProgress: autumnInProgress, offers: autumnOffers },
          { key: "intern", label: "实习", href: "/dashboard?track=intern", dotClass: "bg-teal-500", total: internApps.length, inProgress: internInProgress, offers: internOffers },
        ]
      : [];
  // When the left column's schedule area is sparse (e.g. "7 天内没有安排"),
  // move 投递提醒 into the left 8-col stack to balance against the right 4-col stack.
  const placeTodoInLeftCol = scopedUpcoming.length <= 2 && scopedJustFinished.length === 0;
  return (
    <div className="mx-auto max-w-[110rem] space-y-6">
      {/* The opening: today's date, a greeting and today in one line of chips. */}
      <header className="hero-card">
        <div aria-hidden="true" className="hero-decor pointer-events-none absolute inset-0">
          <span className="absolute -right-10 -top-16 size-56 rounded-full bg-[var(--primary)]/12 blur-2xl" />
          <span className="absolute right-[18%] top-6 size-10 rotate-12 rounded-2xl bg-[var(--primary)]/10 ring-1 ring-[var(--primary)]/15" />
          <span className="absolute right-[8%] bottom-6 size-16 -rotate-6 rounded-[1.4rem] bg-gradient-to-br from-[var(--primary)]/16 to-transparent ring-1 ring-[var(--primary)]/12" />
        </div>
        <div className="relative flex flex-wrap items-end justify-between gap-4">
          <div className="min-w-0">
            <p className="hero-sub inline-flex items-center gap-1.5 text-[12.5px] font-medium text-muted-foreground">
              <span aria-hidden="true" className="size-1.5 rounded-full bg-amber-400" />
              {new Date(now).toLocaleDateString("zh-CN", { month: "long", day: "numeric", weekday: "long" })}
            </p>
            <h1 className="mt-1 font-semibold">{greeting(new Date(now))}{dbUser?.name && dbUser.name !== "我" ? `，${dbUser.name}` : ""}</h1>
            <ul aria-label="今天的概况" className="mt-3 flex max-w-4xl flex-wrap gap-2">
              {heroSummary.map((part) => (
                <li key={part} className="min-w-0 max-w-full">
                  <Link href={/邮件里/.test(part) ? "/calendar" : /件事/.test(part) ? "#today-work" : "#upcoming"} title={part} className="hero-pill block max-w-full truncate rounded-full px-3 py-1 text-xs font-medium transition-colors hover:text-primary">
                    {part}
                  </Link>
                </li>
              ))}
            </ul>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <Link href={`/applications${trackQueryOnly}`} className="hero-action inline-flex items-center gap-1 rounded-full px-3.5 py-1.5 text-sm text-muted-foreground transition-colors hover:text-foreground">
              投递记录 <ArrowUpRight className="size-3.5" />
            </Link>
          </div>
        </div>
      </header>

      {allTotal === 0 && (
        <>
          <FirstRunCard />
          <OnboardingCard steps={onboardingSteps} defaultOpen />
        </>
      )}

      {allTotal > 0 && total === 0 && activeTrack !== "all" && (
        <section className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-5 py-4 text-sm">
          <p className="text-muted-foreground">
            当前「<span className="font-medium text-foreground">{TRACK_FILTER_LABELS[activeTrack]}</span>」轨道还没有投递记录（全部共 {allTotal} 条）。
          </p>
          <div className="flex items-center gap-2">
            <Link href="/dashboard?track=all" className="inline-flex h-8 items-center rounded-full border border-border/70 px-3 text-xs font-medium hover:bg-muted">
              切回全部
            </Link>
            <Link href={`/applications${trackQueryOnly}`} className="inline-flex h-8 items-center rounded-full bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90">
              去投递记录新增
            </Link>
          </div>
        </section>
      )}

      <InferredProfileBanner due={inferred.due} initial={inferred.record} />
      <LearnedBacklogBanner notices={backlog} showLink />
      {scanHealth.failing && <ScanHealthBanner error={scanHealth.error} since={scanHealth.since?.toISOString() ?? null} lastOkAt={scanHealth.lastOkAt?.toISOString() ?? null} />}
      <AutoProgressBanner items={scopedAutoUpdates} schedules={scopedAutoSchedules} conflicts={scopedMailConflicts} />

      {/* v4.0 Asymmetric Bento Cockpit — Row 1: 2fr Core Control + 1fr AI Brief & Quick Launch */}
      <div className="grid gap-5 xl:grid-cols-12 xl:items-start">
        <div className="min-w-0 space-y-5 xl:col-span-8">
          {total > 0 && (
            <ProgressBand
              counts={counts}
              total={total}
              trackQuery={trackQuerySuffix}
              title={`${trackPrefix}求职进展`}
              tracks={trackSummaries}
              insightsHref={`/insights${trackQueryOnly}`}
              share={<ShareCardDialog stats={shareStats} />}
            />
          )}

          <JustFinishedStrip items={scopedJustFinished} now={now} />

          {/* Today's interviews, one click from their meeting links — what to act on first. */}
          {scopedApplications.length > 0 && (
            <div id="upcoming" className="scroll-mt-4">
              <UpcomingSchedule
                items={scopedUpcoming}
                now={now}
                applications={scopedApplications.filter((a) => !isTerminalStage(a.currentStage)).map((a) => ({ id: a.id, companyName: a.company.name, title: a.title, currentStage: a.currentStage, aliases: a.company.aliases.map((entry) => entry.alias) }))}
              />
            </div>
          )}

          {mailNeedingTime.length > 0 && (
            <Link href="/calendar" className="flex items-center gap-2.5 rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] px-4 py-3 text-sm transition-colors hover:bg-amber-500/[0.11]">
              <Mail className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
              <span className="min-w-0 flex-1 font-medium">邮件里有 {mailNeedingTime.length} 条面试 / 笔试没读到时间，点这里补上</span>
              <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
            </Link>
          )}

          {placeTodoInLeftCol && (
            <div id="today-work" className="scroll-mt-4">
              <TodoCard todos={watchTodos} />
            </div>
          )}
        </div>

        {/* Right 1fr: 小欧 AI Brief / Daily Digest + Quick-Launch Bento Micro-Widget */}
        <aside className="min-w-0 space-y-5 xl:col-span-4">
          <AgentBriefCard {...briefs} />
          {!agentBriefOn && <DailyDigestCard initial={dailyDigest} />}

          <section aria-label="快捷直达" className="surface-card rounded-2xl border border-[var(--mod-card-rim,var(--border))] p-4">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-1.5 text-[13px] font-semibold tracking-tight text-foreground">
                <Compass className="size-3.5 text-primary" />
                快捷直达
              </h2>
              <span className="text-[11px] text-muted-foreground">常用高频入口</span>
            </div>
            <div className="grid grid-cols-2 gap-2.5">
              <Link
                href="/browser"
                className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-background/50 p-2.5 transition-all hover:border-sky-500/40 hover:bg-sky-500/[0.06]"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-sky-500/12 text-sky-600 dark:text-sky-400">
                  <Globe className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">网申浏览器</p>
                  <p className="truncate text-[11px] text-muted-foreground">一键填表</p>
                </div>
              </Link>
              <Link
                href="/lists"
                className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-background/50 p-2.5 transition-all hover:border-amber-500/40 hover:bg-amber-500/[0.06]"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-amber-500/12 text-amber-600 dark:text-amber-400">
                  <ListTodo className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">我的清单</p>
                  <p className="truncate text-[11px] text-muted-foreground">网申打卡</p>
                </div>
              </Link>
              <Link
                href="/calendar"
                className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-background/50 p-2.5 transition-all hover:border-rose-500/40 hover:bg-rose-500/[0.06]"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-rose-500/12 text-rose-600 dark:text-rose-400">
                  <CalendarDays className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">面试日程</p>
                  <p className="truncate text-[11px] text-muted-foreground">时间轴</p>
                </div>
              </Link>
              <Link
                href="/mock-interview"
                className="group flex items-center gap-2.5 rounded-xl border border-border/60 bg-background/50 p-2.5 transition-all hover:border-violet-500/40 hover:bg-violet-500/[0.06]"
              >
                <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-violet-500/12 text-violet-600 dark:text-violet-400">
                  <Mic className="size-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-semibold text-foreground">模拟面试</p>
                  <p className="truncate text-[11px] text-muted-foreground">AI 演练</p>
                </div>
              </Link>
            </div>
          </section>
        </aside>
      </div>

      {journeyNudge && (
        <Link href={`/journey?about=${encodeURIComponent(journeyNudge.about)}`} className="flex items-center gap-2.5 rounded-2xl border border-border/60 bg-card/60 px-4 py-3 text-sm transition-colors hover:bg-muted/60">
          <NotebookPen className="size-4 shrink-0 text-primary" />
          <span className="min-w-0 flex-1">{journeyNudge.about.split(" · ")[0]} 有结果了，要不要写两句心情？</span>
          <ArrowUpRight className="size-4 shrink-0 text-muted-foreground" />
        </Link>
      )}

      {/* v4.0 Bento Row 2: 2~3 compact micro-widget columns */}
      <div
        id={placeTodoInLeftCol ? undefined : "today-work"}
        className={`grid scroll-mt-4 gap-5 lg:items-start ${
          placeTodoInLeftCol
            ? !agentReviewOn
              ? "lg:grid-cols-2"
              : "grid-cols-1"
            : !agentReviewOn
              ? "lg:grid-cols-2 xl:grid-cols-3"
              : "lg:grid-cols-2"
        }`}
      >
        {!placeTodoInLeftCol && (
          <div className="min-w-0">
            <TodoCard todos={watchTodos} />
          </div>
        )}
        <div className="min-w-0">
          <PersonalTaskCard
            duplicateMailTaskCount={duplicateImportedTaskIds(ownTasks).length}
            tasks={ownTasks.map((t) => ({
              id: t.id,
              title: t.title,
              note: t.note,
              dueDate: t.dueDate?.toISOString() ?? null,
              dueDateEnd: t.dueDateEnd?.toISOString() ?? null,
              positionId: t.positionId,
              applicationId: t.applicationId,
              done: t.done,
              mailEventDraft: t.mailEventDraft, mailEventId: t.mailEventId && liveEvents.has(t.mailEventId) ? t.mailEventId : null,
              fromMail: !!t.sourceMailKey,
            }))}
            positions={positionOptions}
            applications={applicationOptions}
          />
        </div>
        {!agentReviewOn && (
          <div className={placeTodoInLeftCol ? "min-w-0" : "min-w-0 lg:col-span-2 xl:col-span-1"}>
            <WeeklyReviewCard initial={weeklyReview} />
          </div>
        )}
      </div>

      {allTotal > 0 && <OnboardingCard steps={onboardingSteps} />}
    </div>
  );
}
