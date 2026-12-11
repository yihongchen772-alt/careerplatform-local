import type { ApplicationStage, Prisma } from "@prisma/client";
import { stageFromText } from "@/lib/interview-schedule";
import { resyncCurrentStage } from "@/lib/application-stage-history";
import { UNKNOWN_JOB_TITLE } from "@/lib/unknown-job";
import {
  detectRecruitmentType,
  normalizeRecruitmentType,
  resolveRecruitmentType,
  trackConflicts,
} from "@/lib/recruitment-track";

/**
 * 「投递成功 / 简历已收到」 mail for something not recorded yet: the 投递
 * is recorded by itself (投递 made on a phone, a 内推 link, a site outside the
 * 网申浏览器), with 撤销 in the 自动更新 banner. Its first step carries
 * autoSource "email-new"; undoing that step deletes the 投递 again.
 */
export const NEW_APPLICATION_SOURCE = "email-new";

function normal(text: string): string {
  return text
    .toLowerCase()
    .replace(/（[^）]*）|\([^)]*\)|【[^】]*】|\[[^\]]*\]/g, "")
    .replace(/有限公司|有限责任公司|股份|集团|公司|校园招聘|校招|秋招|春招|20\d\d届?|届|岗位|职位|实习生?|[\s\-—_·/|,，、.:：]/g, "");
}

/** Same company: the name or one of its aliases, after dropping 有限公司 and friends. */
export function sameCompanyName(a: string, names: string[]): boolean {
  const key = normal(a);
  if (!key) return false;
  return names.some((name) => {
    const other = normal(name);
    return !!other && (other === key || (Math.min(other.length, key.length) >= 2 && (other.includes(key) || key.includes(other))));
  });
}

/** Same job: one title contains the other once 校招/2027届/brackets are dropped. */
export function sameJobTitle(a: string, b: string): boolean {
  const x = normal(a);
  const y = normal(b);
  if (!x || !y) return false;
  return x === y || (Math.min(x.length, y.length) >= 2 && (x.includes(y) || y.includes(x)));
}

// Words many company names share: what is left once they go is the name itself (甲鲸, 乙润).
const GENERIC_NAME = /中国|科技|技术|信息|智能|网络|软件|数据|云计算|计算|电子|电气|通信|能源|发展|研究|总院|服务|控股|实业|国际|系统|工程|制造|设备|材料|新能源|自动化|半导体|机器人|研发|中心|石油|石化|银行|证券|保险|汽车|电力|电网|医药|生物|化工|钢铁|航空|航天|船舶|铁路|交通|建设|建筑|地产|物流|传媒|文化|教育|金融|投资|光电|微电子|集成电路|北京|上海|深圳|广州|杭州|南京|苏州|武汉|成都|西安|天津|重庆|有限|责任/g;

function nameCore(name: string): string {
  return normal(name).replace(GENERIC_NAME, "");
}

/**
 * Same company, looser: also when the distinctive part of the names shares
 * two characters (甲鲸云计算科技 / 甲鲸科技, 乙润科技 / 经纬乙润). Only for
 * deciding what to *offer* — recording still goes through the company
 * directory and its AI check.
 */
export function looselySameCompany(a: string, names: string[]): boolean {
  if (sameCompanyName(a, names)) return true;
  const core = nameCore(a);
  if (core.length < 2) return false;
  const pairs = new Set(Array.from({ length: core.length - 1 }, (_, i) => core.slice(i, i + 2)).filter((pair) => /^[\u4e00-\u9fff]{2}$/.test(pair)));
  if (!pairs.size) return false;
  return names.some((name) => {
    const other = nameCore(name);
    for (let i = 0; i < other.length - 1; i += 1) if (pairs.has(other.slice(i, i + 2))) return true;
    return false;
  });
}

export type KnownApplication = { companyNames: string[]; title: string; recruitmentType?: string | null };

/**
 * Is this 投递 already on record? With no job title in the mail, any 投递 to
 * that company (on a compatible track) counts — better to miss one than to create a duplicate.
 * Applying to the same company on a different track (e.g. 实习 vs 秋招) is NOT a duplicate.
 */
export function alreadyRecorded(
  company: string,
  title: string,
  known: KnownApplication[],
  incomingTrack?: string | null
): boolean {
  const incoming = normalizeRecruitmentType(incomingTrack) ?? detectRecruitmentType({ title });
  return known.some((entry) => {
    if (!sameCompanyName(company, entry.companyNames)) return false;
    const entryTrack = normalizeRecruitmentType(entry.recruitmentType) ?? detectRecruitmentType({ title: entry.title });
    if (incoming && entryTrack && trackConflicts(incoming, entryTrack)) return false;
    return !title.trim() || sameJobTitle(title, entry.title);
  });
}

export { UNKNOWN_JOB_TITLE } from "@/lib/unknown-job";

/**
 * The step a mail puts a 投递 at when nothing was on record: the round it
 * names (「二面」「在线测评」), a plain 面试 as 一面, an offer as OFFER.
 * null for anything that is no 测评 / 笔试 / 面试 / offer.
 */
export function mailProgressStage(text: string): ApplicationStage | null {
  const named = stageFromText(text);
  if (named) return named;
  if (/面试|interview/i.test(text)) return "INTERVIEW_1";
  if (/offer|录用意向|录用通知|拟录用|意向书/i.test(text)) return "OFFER";
  return null;
}

const PROGRESS_STAGES: ApplicationStage[] = ["ASSESSMENT", "OA", "AI_INTERVIEW", "INTERVIEW_1", "INTERVIEW_2", "INTERVIEW_3", "HR_INTERVIEW", "OFFER"];
/** Kinds of mail that name 面试 or 笔试 without being one. */
const NOT_PROGRESS = /宣讲|推广|广告|推荐|招聘会|双选会|恳谈会|峰会|论坛|沙龙|招聘活动|开放日|问卷|满意度|调研|讲座|直播|内推码|报名/;

/**
 * The step to record a new 投递 at from a mail: the step the AI read, or
 * failing that the round its type names; null for anything that is no
 * 测评 / 笔试 / 面试 / offer (拒信 and 简历筛选 record nothing).
 */
export function newProgressStage(aiStage: ApplicationStage | null, typeText: string): ApplicationStage | null {
  if (NOT_PROGRESS.test(typeText)) return null;
  if (aiStage) return PROGRESS_STAGES.includes(aiStage) ? aiStage : null;
  return mailProgressStage(typeText);
}

/**
 * Already on record under the company the directory resolved the name to
 * (an alias or AI match: DJI under 大疆): the 投递 records there, not again.
 */
export function recordedUnderCompany(
  company: string,
  title: string,
  applications: { title: string; recruitmentType: string | null }[],
  incomingTrack?: string | null
): boolean {
  return alreadyRecorded(company, title, applications.map((app) => ({ companyNames: [company], title: app.title, recruitmentType: app.recruitmentType })), incomingTrack);
}

export async function createApplicationFromMail(
  tx: Prisma.TransactionClient,
  input: {
    userId: string;
    companyId: string;
    title: string;
    appliedAt: Date;
    subject: string;
    body?: string;
    recruitmentType?: string | null;
    /** A 测评 / 笔试 / 面试 / offer mail: the 投递 starts at that step, not at 已投递. */
    stage?: ApplicationStage | null;
    stageLabel?: string | null;
    /** When that step was written about, if later than appliedAt. */
    stageAt?: Date | null;
    /** A candidate-pool job this mail is about: it becomes this 投递. */
    positionId?: string | null;
  }
): Promise<string> {
  const portals = await tx.applicationPortal.findMany({ where: { companyId: input.companyId }, select: { id: true }, take: 2 });
  const recruitmentType = resolveRecruitmentType({
    explicit: input.recruitmentType,
    title: input.title,
    emailSubject: input.subject,
    emailBody: input.body,
  });
  const progress = input.stage && input.stage !== "APPLIED" ? input.stage : null;
  const stageLabel = progress ? input.stageLabel?.trim().slice(0, 40) || null : null;
  const position = input.positionId
    ? await tx.position.findFirst({ where: { id: input.positionId, userId: input.userId }, select: { id: true, title: true, jdText: true, jdUrl: true } })
    : null;
  const application = await tx.application.create({
    data: {
      userId: input.userId,
      companyId: input.companyId,
      positionId: position?.id ?? null,
      jdSnapshot: position?.jdText?.trim() || null,
      jdSnapshotUrl: position?.jdText?.trim() ? position.jdUrl : null,
      portalId: portals.length === 1 ? portals[0].id : null,
      title: (input.title.trim() || position?.title.trim() || UNKNOWN_JOB_TITLE).slice(0, 200),
      recruitmentType,
      appliedDate: input.appliedAt,
      source: "邮件自动记录",
      currentStage: progress ?? "APPLIED",
      currentStageLabel: stageLabel,
      currentStageDate: input.appliedAt,
    },
    select: { id: true },
  });
  if (position) await tx.position.update({ where: { id: position.id }, data: { status: "APPLIED" } });
  const subject = input.subject.trim().slice(0, 120) || "（无主题）";
  await tx.stageHistory.create({
    data: {
      applicationId: application.id,
      stage: "APPLIED",
      enteredAt: input.appliedAt,
      note: progress ? `从邮件自动记录：「${subject}」（投递日期不详，按这封邮件的日期记）` : `从邮件自动记录：「${subject}」`,
      autoSource: NEW_APPLICATION_SOURCE,
      autoEvidence: `邮件「${subject}」`.slice(0, 300),
    },
  });
  if (progress) {
    // Part of the same record: the 自动更新 banner shows the 投递 once, and
    // undoing it removes this step with it.
    await tx.stageHistory.create({
      data: {
        applicationId: application.id,
        stage: progress,
        stageLabel,
        enteredAt: input.stageAt && input.stageAt > input.appliedAt ? input.stageAt : input.appliedAt,
        note: `邮件自动识别：「${subject}」`,
        autoSource: "email",
        autoEvidence: `邮件「${subject}」`.slice(0, 300),
        autoSeenAt: new Date(),
      },
    });
    await resyncCurrentStage(tx, application.id);
  }
  return application.id;
}
