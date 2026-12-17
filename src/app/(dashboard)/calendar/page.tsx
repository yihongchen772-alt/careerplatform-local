import Link from "next/link";
import { DesktopLinks } from "@/components/productivity/desktop-links";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { PageHero } from "@/components/layout/page-hero";
import { buttonVariants } from "@/components/ui/button";
import { ArrowUpRight, CalendarDays, Clock, MailSearch, Video } from "lucide-react";
import { AddScheduleDialog, type ScheduleApplication } from "@/components/calendar/add-schedule-dialog";
import { PendingMailPanel } from "@/components/calendar/pending-mail-panel";
import { CalendarBoard } from "@/components/calendar/calendar-board";
import { AutoProgressBanner } from "@/components/applications/auto-progress-banner";
import { loadPendingMail } from "@/lib/pending-mail-loader";
import { loadCalendarEntries } from "@/lib/calendar-loader";
import { loadAutoScheduleItems, loadMailScheduleConflicts } from "@/lib/auto-progress";
import { isTerminalStage } from "@/lib/interview-schedule";
import { currentTimeMs } from "@/lib/dates";

export default async function CalendarPage() {
  const user = await requireUser();

  const now = currentTimeMs();
  const [entries, allApplications, pending, autoSchedules, mailConflicts] = await Promise.all([
    loadCalendarEntries(user.id, now),
    // For the add dialog's 投递 picker and 「移到别的投递」: every open application.
    db.application.findMany({
      where: { userId: user.id },
      include: { company: { include: { aliases: { select: { alias: true } } } } },
    }),
    loadPendingMail(user.id, now),
    loadAutoScheduleItems(user.id),
    loadMailScheduleConflicts(user.id),
  ]);

  const scheduleApps: ScheduleApplication[] = allApplications
    .filter((a) => !isTerminalStage(a.currentStage))
    .map((a) => ({ id: a.id, companyName: a.company.name, aliases: a.company.aliases.map((x) => x.alias), title: a.title, currentStage: a.currentStage }));

  // Pick the nearest upcoming unfinished interview/exam/event for the top countdown banner.
  const upcomingEntries = entries
    .filter((entry) => !entry.done && new Date(entry.startsAt).getTime() >= now - 30 * 60_000)
    .sort((a, b) => new Date(a.startsAt).getTime() - new Date(b.startsAt).getTime());
  const nextEntry = upcomingEntries.find((e) => e.look === "interview" || e.look === "exam") ?? upcomingEntries[0] ?? null;
  const upcomingWeekCount = upcomingEntries.filter((e) => new Date(e.startsAt).getTime() <= now + 7 * 86_400_000).length;

  function formatCountdown(iso: string, timed: boolean): { label: string; urgent: boolean } {
    const diffMs = new Date(iso).getTime() - now;
    if (diffMs <= 0) return { label: "正在进行", urgent: true };
    const mins = Math.round(diffMs / 60_000);
    if (mins < 60) return { label: `${mins} 分钟后`, urgent: true };
    const hours = Math.floor(mins / 60);
    const remMins = mins % 60;
    if (hours < 24) return { label: remMins > 0 ? `${hours} 小时 ${remMins} 分后` : `${hours} 小时后`, urgent: hours <= 4 };
    const days = Math.ceil(diffMs / 86_400_000);
    return { label: timed ? `${days} 天后` : `${days} 天内截止`, urgent: days <= 1 };
  }

  const nextMeetingUrl = nextEntry?.item?.meetingInfo?.match(/https?:\/\/[^\s)）>]+/)?.[0] ?? null;
  const nextCountdown = nextEntry ? formatCountdown(nextEntry.startsAt, nextEntry.timed) : null;
  const nextKindLabel = nextEntry
    ? nextEntry.look === "interview"
      ? "下一场面试"
      : nextEntry.look === "exam"
        ? "下一场笔试 / 测评"
        : "近期日程节点"
    : null;

  return (
    <div className="space-y-6">
      <PageHero
        title="日历"
        icon={CalendarDays}
        description="面试、笔试、投递截止、自己的日程和跟进提醒都在这里。拖动就能改期，点开就能改；邮件里读到的时间会自动写进来，读错了点开「看原邮件」挑对的那个。"
        actions={
          <>
            <AddScheduleDialog applications={scheduleApps} openOnQuery="schedule" />
            <Link className={buttonVariants({ variant: "outline", size: "sm" })} href="/calendar/mail" title="每封邮件读到了什么、为什么没进日历，以及你的邮件规则">
              <MailSearch />
              邮件识别记录
            </Link>
            <a className={buttonVariants({ variant: "outline", size: "sm" })} href="/api/calendar-export" title="导出的是当前快照，之后改动需要重新导入">导出到系统 / 手机日历</a>
          </>
        }
      />

      {/* v4.0 Apple Calendar + Cron Countdown Banner (Coral / Sakura Glow) */}
      {nextEntry && nextCountdown && (
        <section
          aria-label="下一场日程倒计时"
          className="relative overflow-hidden rounded-2xl border border-rose-500/25 bg-gradient-to-r from-rose-500/[0.09] via-pink-500/[0.05] to-amber-400/[0.06] px-5 py-4 shadow-xs dark:border-rose-400/25 dark:from-rose-500/[0.15] dark:via-pink-500/[0.08] dark:to-transparent"
        >
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-3.5">
              <span className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-rose-500 to-pink-500 text-white shadow-sm shadow-rose-500/30">
                <Clock className="size-5" />
              </span>
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                    <span className="size-1.5 rounded-full bg-rose-500" />
                    {nextKindLabel}
                  </span>
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11.5px] font-bold tabular-nums ${
                      nextCountdown.urgent
                        ? "bg-rose-600 text-white shadow-xs"
                        : "bg-background/80 text-rose-700 ring-1 ring-rose-500/25 dark:text-rose-300"
                    }`}
                  >
                    {nextCountdown.label}
                  </span>
                  <span className="text-xs font-medium tabular-nums text-muted-foreground">
                    {new Date(nextEntry.startsAt).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      weekday: "short",
                      ...(nextEntry.timed ? { hour: "2-digit", minute: "2-digit" } : {}),
                    })}
                  </span>
                </div>
                <p className="mt-1 truncate text-base font-bold tracking-tight text-foreground">
                  {nextEntry.title}
                  {nextEntry.detail && <span className="ml-2 text-xs font-normal text-muted-foreground">· {nextEntry.detail}</span>}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {upcomingWeekCount > 1 && (
                <span className="rounded-full border border-rose-500/20 bg-background/70 px-3 py-1 text-xs font-medium tabular-nums text-muted-foreground">
                  未来 7 天共 {upcomingWeekCount} 场
                </span>
              )}
              {nextMeetingUrl && (
                <a
                  href={nextMeetingUrl}
                  target="_blank"
                  rel="noreferrer"
                  className={buttonVariants({ size: "sm", className: "rounded-full bg-rose-600 text-white hover:bg-rose-700" })}
                >
                  <Video className="size-3.5" />
                  进入会议
                </a>
              )}
              {nextEntry.href && (
                <Link
                  href={nextEntry.href}
                  className={buttonVariants({ variant: "outline", size: "sm", className: "rounded-full border-rose-500/30 bg-background/80" })}
                >
                  查看详情
                  <ArrowUpRight className="size-3.5" />
                </Link>
              )}
            </div>
          </div>
        </section>
      )}

      <AutoProgressBanner items={[]} schedules={autoSchedules} conflicts={mailConflicts} />
      <PendingMailPanel items={pending} />
      <CalendarBoard entries={entries} now={now} scheduleApps={scheduleApps} />
      <DesktopLinks />
    </div>
  );
}
