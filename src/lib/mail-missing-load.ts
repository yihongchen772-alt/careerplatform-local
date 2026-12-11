import { db } from "@/lib/db";
import { currentTimeMs } from "@/lib/dates";
import { findMailOnlyCompanies, type MailOnlyCompany } from "@/lib/mail-missing";

const DAY = 86_400_000;

export async function loadMailOnlyCompanies(userId: string): Promise<MailOnlyCompany[]> {
  const since = new Date(currentTimeMs() - 90 * DAY);
  const [tasks, applications] = await Promise.all([
    db.personalTask.findMany({
      where: { userId, sourceMailKey: { not: null }, applicationId: null, mailUndoneAt: null, createdAt: { gte: since } },
      select: { id: true, title: true, note: true, createdAt: true, mailOutcome: true, positionId: true },
      orderBy: { createdAt: "asc" },
      take: 400,
    }),
    db.application.findMany({
      where: { userId },
      select: { title: true, recruitmentType: true, company: { select: { name: true, aliases: { select: { alias: true } } } } },
    }),
  ]);
  return findMailOnlyCompanies(
    tasks,
    applications.map((app) => ({ title: app.title, recruitmentType: app.recruitmentType, companyNames: [app.company.name, ...app.company.aliases.map((entry) => entry.alias)] }))
  );
}
