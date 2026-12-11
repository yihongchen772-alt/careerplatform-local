"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ApplicationStage } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { toActionResult, UserFacingError, type ActionResult } from "@/lib/action-result";
import { resolveCompanyId } from "@/lib/company-resolver";
import { loadMailOnlyCompanies } from "@/lib/mail-missing-load";
import { createApplicationFromMail, recordedUnderCompany } from "@/lib/mail-new-application";

/**
 * Records one 投递 per company picked, at the step its latest mail names,
 * dated by its first mail, with every one of its mails linked. Each shows in
 * the 自动更新 banner with 撤销.
 */
export async function recordMailOnlyCompanies(companies: string[]): Promise<ActionResult<{ recorded: number; alreadyThere: { company: string; recordedAs: string }[] }>> {
  return toActionResult(async () => {
    const user = await requireUser();
    const picked = z.array(z.string().trim().min(1).max(100)).min(1).max(100).safeParse(companies);
    if (!picked.success) throw new UserFacingError("请刷新后重试");
    const wanted = new Set(picked.data);
    const found = (await loadMailOnlyCompanies(user.id)).filter((row) => wanted.has(row.company));
    if (!found.length) throw new UserFacingError("这些公司已经有投递记录了，请刷新");
    let recorded = 0;
    const alreadyThere: { company: string; recordedAs: string }[] = [];
    for (const row of found) {
      // The directory (aliases, then AI) can tell DJI is 大疆; the alias it
      // learns keeps the company off this list from now on.
      const companyId = await resolveCompanyId(row.company, { aiUserId: user.id });
      const there = await db.application.findMany({ where: { userId: user.id, companyId }, select: { title: true, recruitmentType: true, company: { select: { name: true } } } });
      if (recordedUnderCompany(row.company, "", there, row.recruitmentType)) {
        alreadyThere.push({ company: row.company, recordedAs: there[0].company.name });
        continue;
      }
      await db.$transaction(async (tx) => {
        const applicationId = await createApplicationFromMail(tx, {
          userId: user.id,
          companyId,
          title: row.jobTitle,
          appliedAt: new Date(row.firstAt),
          subject: row.subject,
          body: row.summary,
          recruitmentType: row.recruitmentType,
          stage: row.stage as ApplicationStage,
          stageLabel: row.stageLabel,
          stageAt: new Date(row.lastAt),
          positionId: row.positionId,
        });
        await tx.personalTask.updateMany({ where: { id: { in: row.taskIds }, userId: user.id, applicationId: null }, data: { applicationId } });
      });
      recorded += 1;
    }
    revalidatePath("/applications");
    revalidatePath("/dashboard");
    revalidatePath("/calendar");
    revalidatePath("/calendar/mail");
    return { recorded, alreadyThere };
  });
}
