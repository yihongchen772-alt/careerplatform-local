import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { Card, CardContent } from "@/components/ui/card";
import { MockInterviewStartForm } from "@/components/mock-interview/start-form";
import { MockInterviewSessionList } from "@/components/mock-interview/session-list";
import { PageHero } from "@/components/layout/page-hero";
import { MODULE_CLUSTERS, ModuleTabs } from "@/components/layout/module-tabs";
import Link from "next/link";
import { ArrowRight, AudioLines, CalendarClock, MessageSquare, Sparkles } from "lucide-react";
import { loadUpcomingSchedule } from "@/lib/schedule-loader";
import { relativeText } from "@/lib/interview-schedule";
import { currentTimeMs } from "@/lib/dates";

export default async function MockInterviewPage({
  searchParams,
}: {
  searchParams: Promise<{ focusMix?: string; application?: string }>;
}) {
  const user = await requireUser();
  const { focusMix, application: fromApplication } = await searchParams;
  // From a 投递's 「AI 模拟面试」: that job and its resume, already chosen.
  const preset = fromApplication
    ? await db.application.findFirst({ where: { id: fromApplication, userId: user.id }, select: { id: true, positionId: true, resumeVersionId: true, title: true, company: { select: { name: true } } } })
    : null;

  const [resumeVersions, positions, standaloneApplications, sessions, dbUser] = await Promise.all([
    db.resumeVersion.findMany({
      where: { userId: user.id },
      select: { id: true, name: true },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
    }),
    db.position.findMany({
      where: { userId: user.id },
      include: { company: true },
      orderBy: { createdAt: "desc" },
    }),
    // Applications added directly (not via the candidate pool) have no
    // Position row of their own, so without this they'd never be pickable
    // here at all. Applications that DO have a positionId are already
    // covered by the positions list above — no need to list them twice.
    db.application.findMany({
      where: { userId: user.id, positionId: null },
      include: { company: true },
      orderBy: { createdAt: "desc" },
    }),
    db.interviewSession.findMany({
      where: { userId: user.id },
      include: { resumeVersion: true, position: { include: { company: true } } },
      orderBy: { createdAt: "desc" },
    }),
    db.user.findUnique({ where: { id: user.id }, select: { defaultAiProvider: true } }),
  ]);
  // Interviews in the next two weeks, each one click from a mock round for that very job.
  const now = currentTimeMs();
  const coming = (await loadUpcomingSchedule(user.id, new Date(now), 14))
    .filter((item) => item.kind === "interview" && item.applicationId)
    .filter((item, index, list) => list.findIndex((other) => other.applicationId === item.applicationId) === index)
    .slice(0, 4);

  return (
    <div className="space-y-6">
      <PageHero title="AI 模拟面试" icon={MessageSquare} description="选一份简历，AI 一问你一答，打字回答，大概 10-15 分钟一场" />
      <ModuleTabs items={MODULE_CLUSTERS.prep} activeHref="/mock-interview" />

      {coming.length > 0 && !preset && (
        <Card className="surface-card relative overflow-hidden border-violet-500/20">
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-16 -right-12 h-44 w-72 rounded-full opacity-55 blur-3xl animate-pulse"
            style={{
              background:
                "radial-gradient(circle, var(--mod-glow-1, #c084fc) 0%, var(--mod-glow-2, #818cf8) 55%, transparent 75%)",
              animationDuration: "5s",
            }}
          />
          <CardContent className="relative space-y-3.5 pt-5 pb-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
                <span className="grid size-7 place-items-center rounded-lg bg-violet-500/15 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300">
                  <CalendarClock className="size-4" />
                </span>
                接下来的面试，先在演播室热身一场
              </p>
              <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/20 bg-violet-500/10 px-2.5 py-0.5 text-[11px] font-medium text-violet-700 dark:text-violet-300">
                <AudioLines className="size-3 animate-pulse" />
                即将面试 · 一键模拟
              </span>
            </div>
            <div className="grid gap-2.5 sm:grid-cols-2">
              {coming.map((item) => (
                <Link
                  key={item.applicationId}
                  href={`/mock-interview?application=${item.applicationId}`}
                  className="group flex items-center justify-between gap-3 rounded-xl border border-violet-500/15 bg-card/75 px-3.5 py-3 text-sm transition-all duration-200 ease-(--ease-apple) hover:-translate-y-0.5 hover:border-violet-500/40 hover:bg-violet-500/[0.06] hover:shadow-sm"
                >
                  <span className="min-w-0">
                    <span className="block truncate font-semibold text-foreground group-hover:text-violet-700 dark:group-hover:text-violet-300">
                      {[item.companyName, item.title].filter(Boolean).join(" · ")}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground tabular-nums">
                      {relativeText(item, now)}
                    </span>
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-violet-500/12 px-2.5 py-1 text-xs font-medium text-violet-700 transition-colors group-hover:bg-violet-600 group-hover:text-white dark:bg-violet-400/15 dark:text-violet-300 dark:group-hover:bg-violet-500 dark:group-hover:text-white">
                    <Sparkles className="size-3" />
                    一键开练
                    <ArrowRight className="size-3 transition-transform group-hover:translate-x-0.5" />
                  </span>
                </Link>
              ))}
            </div>
          </CardContent>
        </Card>
      )}

      {/* key: the shortcuts above change only the query, and the form reads its choices once when it mounts. */}
      <MockInterviewStartForm
        key={fromApplication ?? focusMix ?? "new"}
        resumeVersions={resumeVersions}
        positions={positions.map((p) => ({
          id: p.id,
          label: `${p.company.name} · ${p.title}`,
        }))}
        applications={standaloneApplications.map((a) => ({
          id: a.id,
          label: `${a.company.name} · ${a.title}`,
        }))}
        hasOwnKey={!!dbUser?.defaultAiProvider}
        initialFocusMix={focusMix ?? null}
        initialTarget={preset ? (preset.positionId ? `pos:${preset.positionId}` : `app:${preset.id}`) : null}
        initialResumeVersionId={preset?.resumeVersionId ?? null}
        presetLabel={preset ? `${preset.company.name} · ${preset.title}` : null}
      />

      {sessions.length > 0 && (
        <Card className="surface-card rounded-2xl">
          <CardContent className="pt-5 pb-5">
            <MockInterviewSessionList
              sessions={sessions.map((s) => ({
                id: s.id,
                label: s.position
                  ? `${s.position.company.name} · ${s.position.title}`
                  : s.targetRole || "通用面试",
                resumeName: s.resumeVersion.name,
                status: s.status,
                createdAt: s.createdAt.toISOString(),
              }))}
            />
          </CardContent>
        </Card>
      )}
    </div>
  );
}
