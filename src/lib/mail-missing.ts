import type { ApplicationStage } from "@prisma/client";
import { companyOf } from "@/lib/mail-company";
import { detectRecruitmentType, normalizeRecruitmentType, trackConflicts, type RecruitmentType } from "@/lib/recruitment-track";
import {
  alreadyRecorded,
  looselySameCompany,
  newProgressStage,
  sameCompanyName,
  type KnownApplication,
} from "@/lib/mail-new-application";

/**
 * Mail read before a 测评 / 笔试 / 面试 / offer mail recorded its own 投递:
 * companies that wrote about a step while nothing for them is on record.
 * Grouped by company, one 投递 each.
 */
export type MailOnlyCompany = {
  company: string;
  taskIds: string[];
  mails: number;
  /** The furthest step any of its mails names. */
  stage: ApplicationStage;
  stageLabel: string | null;
  firstAt: string;
  lastAt: string;
  subject: string;
  summary: string;
  jobTitle: string;
  recruitmentType: RecruitmentType | null;
  positionId: string | null;
};

export type MailTaskRow = {
  id: string;
  title: string;
  note: string | null;
  createdAt: Date;
  mailOutcome: string | null;
  positionId: string | null;
};

const ORDER: ApplicationStage[] = ["ASSESSMENT", "OA", "AI_INTERVIEW", "INTERVIEW_1", "INTERVIEW_2", "INTERVIEW_3", "HR_INTERVIEW", "OFFER"];

/** 「邮件主题：…」 and the summary line out of a mail 待办's note. */
export function mailTaskParts(note: string | null): { summary: string; subject: string } {
  const text = note ?? "";
  const subject = /^邮件主题：(.*)$/m.exec(text)?.[1]?.trim() ?? "";
  const summary = text.split("\n")[0]?.trim() ?? "";
  return { summary, subject };
}

export function findMailOnlyCompanies(tasks: MailTaskRow[], known: KnownApplication[]): MailOnlyCompany[] {
  const groups: MailOnlyCompany[] = [];
  const sorted = [...tasks].sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  for (const task of sorted) {
    // Read as a questionnaire / thank-you, or set aside by the user.
    if (task.mailOutcome === "afterthought" || task.mailOutcome === "dismissed") continue;
    const company = companyOf(task.title) ?? "";
    if (!company) continue;
    const type = task.title.slice(0, task.title.indexOf("："));
    const { summary, subject } = mailTaskParts(task.note);
    const stage = newProgressStage(null, `${type} ${subject}`);
    if (!stage) continue;
    const track = detectRecruitmentType({ emailSubject: subject, emailBody: summary });
    if (alreadyRecorded(company, "", known, track)) continue;
    // Recorded under a name only loosely like this one (甲鲸科技 for 甲鲸云计算科技股份有限公司).
    if (known.some((entry) => looselySameCompany(company, entry.companyNames) && !trackConflicts(track, normalizeRecruitmentType(entry.recruitmentType) ?? detectRecruitmentType({ title: entry.title })))) continue;
    const at = task.createdAt.toISOString();
    const group = groups.find((entry) => sameCompanyName(company, [entry.company]) && (!track || !entry.recruitmentType || track === entry.recruitmentType));
    if (!group) {
      groups.push({
        company,
        taskIds: [task.id],
        mails: 1,
        stage,
        stageLabel: null,
        firstAt: at,
        lastAt: at,
        subject: subject || task.title,
        summary,
        jobTitle: "",
        recruitmentType: track,
        positionId: task.positionId,
      });
      continue;
    }
    group.taskIds.push(task.id);
    group.mails += 1;
    group.lastAt = at;
    if (ORDER.indexOf(stage) > ORDER.indexOf(group.stage)) group.stage = stage;
    group.summary = summary || group.summary;
    group.subject = subject || group.subject;
    group.recruitmentType ??= track;
    group.positionId ??= task.positionId;
  }
  return groups.sort((a, b) => b.lastAt.localeCompare(a.lastAt));
}
