import Link from "next/link";
import { DesktopLinks } from "@/components/productivity/desktop-links";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { PageHero } from "@/components/layout/page-hero";
import { buttonVariants } from "@/components/ui/button";
import { CalendarDays, MailSearch } from "lucide-react";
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
      <AutoProgressBanner items={[]} schedules={autoSchedules} conflicts={mailConflicts} />
      <PendingMailPanel items={pending} />
      <CalendarBoard entries={entries} now={now} scheduleApps={scheduleApps} />
      <DesktopLinks />
    </div>
  );
}
