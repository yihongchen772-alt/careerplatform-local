"use server";

import { requireUser } from "@/lib/session";
import { loadAppliedCompanies } from "@/lib/applied-companies";
import type { AppliedCompany } from "@/lib/md-list-match";

/** For the 网申浏览器's 清单 side panel: companies in 投递记录, re-read as the user goes. */
export async function getAppliedCompanies(): Promise<AppliedCompany[]> {
  const user = await requireUser();
  return loadAppliedCompanies(user.id);
}
