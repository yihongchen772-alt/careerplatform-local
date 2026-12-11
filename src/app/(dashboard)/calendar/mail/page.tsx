import { MailSearch } from "lucide-react";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { PageHero } from "@/components/layout/page-hero";
import { BackLink } from "@/components/ui/back-link";
import { MailLogView } from "@/components/calendar/mail-log-view";
import { MailOnlyBanner } from "@/components/applications/mail-only-banner";
import { loadMailOnlyCompanies } from "@/lib/mail-missing-load";
import { loadMailLog } from "@/lib/mail-log";
import { isTerminalStage } from "@/lib/interview-schedule";
import { currentTimeMs } from "@/lib/dates";

export default async function MailLogPage() {
  const user = await requireUser();
  const now = currentTimeMs();
  const [{ rows, rules }, applications, mailOnly] = await Promise.all([
    loadMailLog(user.id, now),
    db.application.findMany({
      where: { userId: user.id },
      select: { id: true, title: true, currentStage: true, company: { select: { name: true, aliases: { select: { alias: true } } } } },
    }),
    loadMailOnlyCompanies(user.id),
  ]);
  const moveTargets = applications
    .filter((app) => !isTerminalStage(app.currentStage))
    .map((app) => ({ id: app.id, companyName: app.company.name, title: app.title, aliases: app.company.aliases.map((entry) => entry.alias) }));

  return (
    <div className="space-y-6">
      <BackLink href="/calendar" label="日历" />
      <PageHero
        title="邮件识别记录"
        icon={MailSearch}
        description="最近 60 天读到的求职邮件：每封读到了什么时间、有没有进日历、为什么。读错了在这里改时间或撤销，漏了的点「加入日历」，不想再看到的设一条规则。"
      />
      <MailOnlyBanner companies={mailOnly} />
      <MailLogView rows={rows} rules={rules} applications={moveTargets} />
    </div>
  );
}
