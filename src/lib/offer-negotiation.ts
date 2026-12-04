/**
 * Pipeline-Aware Offer Negotiation, Deadline Extension, Intern Conversion &
 * Polite Decline Script Engine (pure deterministic TS + AI prompt builder).
 *
 * Strictly anonymizes competing pipeline offers/interviews so outgoing messages
 * to HR or mentors NEVER leak sensitive competing employer names.
 */

import type { RecruitmentType } from "@/lib/recruitment-track";
import { formatSalaryRangeK } from "@/lib/salary-format";

export { formatSalaryRangeK };

export type NegotiationScenario =
  | "extend_deadline"
  | "argue_salary"
  | "intern_conversion"
  | "polite_decline";

export type NegotiationChannel = "email" | "wechat";
export type NegotiationTone = "gentle" | "sincere" | "confident";

export type NegotiationScenarioMeta = {
  id: NegotiationScenario;
  label: string;
  shortLabel: string;
  description: string;
  defaultAskPlaceholder: string;
  quickAsks: string[];
};

export const NEGOTIATION_SCENARIOS: NegotiationScenarioMeta[] = [
  {
    id: "extend_deadline",
    label: "申请延期答复 / 应对逼签",
    shortLabel: "延期逼签",
    description: "HR 限时 2–3 天逼签，但你还有其他终面或意向待出结果，稳妥争取缓冲窗口。",
    defaultAskPlaceholder: "例如：希望将最终答复时间延期到下周五（12 月 12 日）",
    quickAsks: [
      "希望延期 5 个工作日给到最终确认",
      "希望延期到下周五前答复",
      "需和家人/导师沟通城市与三方事宜",
      "正在等最后一家终面结果，想慎重一次选定",
    ],
  },
  {
    id: "argue_salary",
    label: "礼貌 Argue 谈薪 / 涨包",
    shortLabel: "Argue 谈薪",
    description: "结合竞品筹码或个人匹配度，高情商争取 Base、签字费、房补或职级空间。",
    defaultAskPlaceholder: "例如：希望月薪 Base 上调 2K，或增加 3 万签字费 / 房补",
    quickAsks: [
      "希望月薪 Base 上调 2K–3K",
      "如果 Base 固定，希望争取 2–3 万签字费",
      "希望能增加房补或提高年终绩效基数",
      "希望能对标同档竞品总包，给到即秒签",
    ],
  },
  {
    id: "intern_conversion",
    label: "暑期实习转正沟通",
    shortLabel: "实习转正",
    description: "结合实习产出、团队 HC 与外部秋招进展，向 Mentor / HRBP 探口风、催答辩或谈转正定级。",
    defaultAskPlaceholder: "例如：想确认转正答辩时间节点、组内 HC 情况及转正定级预期",
    quickAsks: [
      "想确认组内今年转正 HC 和答辩时间安排",
      "外部秋招已有流程推进，但最想留在当前团队",
      "想提前了解转正后的薪资档位与定级标准",
      "希望能尽快明确转正意向，方便决定是否撤回外部流程",
    ],
  },
  {
    id: "polite_decline",
    label: "温和拒 Offer / 留好后路",
    shortLabel: "体面拒 Offer",
    description: "礼貌干脆地拒绝 Offer，不拉黑、不留口舌，保留未来合作与内推人脉。",
    defaultAskPlaceholder: "例如：综合考虑城市规划和个人细分方向，最终选择了其他机会",
    quickAsks: [
      "综合城市发展规划与家庭因素做了艰难取舍",
      "业务细分方向与个人长期技术路线更贴合",
      "已确定其他发展路径，第一时间告知避免耽误 HC",
      "非常认可面试官和团队氛围，期待未来有机会再合作",
    ],
  },
];

export const NEGOTIATION_CHANNELS: Array<{
  id: NegotiationChannel;
  label: string;
  hint: string;
}> = [
  { id: "email", label: "正式邮件（含标题）", hint: "适合发给 HR 邮箱 / 官方校招通道" },
  { id: "wechat", label: "微信 / 飞书消息", hint: "简短自然、不端着，适合直接沟通 HR 或 Mentor" },
];

export const NEGOTIATION_TONES: Array<{
  id: NegotiationTone;
  label: string;
  hint: string;
}> = [
  { id: "gentle", label: "温和稳健", hint: "低对抗、先表诚意，适合拿不准对方容忍度时" },
  { id: "sincere", label: "诚恳争取", hint: "有理有据、明确诉求，校招最通用" },
  { id: "confident", label: "有底气偏强硬", hint: "手握强筹码或明确底线时，清晰亮明条件与时间窗" },
];

export type NegotiationTargetOffer = {
  applicationId?: string;
  companyName: string;
  title: string;
  city?: string | null;
  recruitmentType?: RecruitmentType;
  salarySummary?: string | null;
  decideBy?: string | null;
  daysUntilDeadline?: number | null;
  /** Known annual package in 万 — only to tell whether another offer pays more; never quoted. */
  annualPackageWan?: number | null;
  /** Known monthly salary bounds in K — compared only when neither side has an annual package. */
  monthlyMinK?: number | null;
  monthlyMaxK?: number | null;
};

export type PipelineLeverageItem = {
  id?: string;
  companyName: string;
  title: string;
  stage: string;
  recruitmentType?: RecruitmentType;
  industry?: string | null;
  sector?: string | null;
  companySize?: string | null;
  salarySummary?: string | null;
  /** Known annual package in 万 (competing offers) — only for pay comparisons, never quoted. */
  annualPackageWan?: number | null;
  /** Known monthly salary bounds in K. */
  monthlyMinK?: number | null;
  monthlyMaxK?: number | null;
};

export type AnonymizedLeverageSummary = {
  hasCompetingOffer: boolean;
  competingOfferCount: number;
  /** Mid/late interview rounds (二面 / 三面 / HR 面) — "中后期面试". */
  finalRoundCount: number;
  /** Early processes (一面 / AI 面 / 笔试 / 测评). */
  activeInterviewCount: number;
  /**
   * Strongest non-offer process: "final" = 三面/HR 面, "interview" = 二面,
   * "early" = 一面/AI 面/笔试/测评 (never described as a final round), null = none.
   */
  processStage: "final" | "interview" | "early" | null;
  /**
   * Whether a competing offer is KNOWN to pay more than the target: true = at least one does,
   * false = every competing offer is known not to, null = not known. Only `true` may produce a
   * 「对方给得更多 / 总包更高」 sentence.
   */
  competingOfferPaysMore: boolean | null;
  safePhrases: string[];
  /**
   * Phrase about real competing offers only. It never compares pay itself; a script may add a
   * pay comparison after it only when `competingOfferPaysMore` is true.
   */
  offerPhrase: string | null;
  /** Phrase about other processes still moving (never implies an offer or a pay figure). */
  processPhrase: string | null;
  primaryPhrase: string | null;
  /** Internal labels shown ONLY to the user in the UI drawer (never placed in scripts). */
  internalContextLabels: string[];
  /** Competing employer names kept strictly for leak-prevention checks. */
  forbiddenCompanyNames: string[];
};

export type NegotiationStrategyTip = {
  title: string;
  detail: string;
  type: "do" | "warning" | "next_step";
};

export type NegotiationRequest = {
  scenario: NegotiationScenario;
  channel: NegotiationChannel;
  tone: NegotiationTone;
  targetOffer: NegotiationTargetOffer;
  pipelineItems?: PipelineLeverageItem[];
  /** Whether to mention anonymized competing pipeline leverage in the script (default true). */
  includeLeverage?: boolean;
  customAsk?: string;
  candidateName?: string | null;
  hrContactName?: string | null;
};

export type NegotiationScriptResult = {
  scenario: NegotiationScenario;
  channel: NegotiationChannel;
  tone: NegotiationTone;
  source: "ai" | "template";
  providerLabel?: string | null;
  subject: string | null;
  body: string;
  leverageSummary: AnonymizedLeverageSummary;
  strategyTips: NegotiationStrategyTip[];
  fallbackReason?: string | null;
};

export function recommendDefaultScenario(offer: NegotiationTargetOffer): NegotiationScenario {
  if (offer.recruitmentType === "实习") return "intern_conversion";
  if (
    typeof offer.daysUntilDeadline === "number" &&
    offer.daysUntilDeadline >= 0 &&
    offer.daysUntilDeadline <= 5
  ) {
    return "extend_deadline";
  }
  return "argue_salary";
}

/** Visible signature placeholder used whenever the user has not set a real name. */
export const CANDIDATE_NAME_PLACEHOLDER = "（你的名字）";

/** Same placeholder set the profiles route / autofill readiness treat as "no real name". */
const PLACEHOLDER_NAMES = new Set(["我", "me@local"]);

/**
 * First real name among the candidates; empty, whitespace and placeholder names
 * ("我", "me@local" — the local account default) count as no name.
 */
export function resolveCandidateName(
  ...candidates: Array<string | null | undefined>
): string | null {
  for (const raw of candidates) {
    const trimmed = (raw ?? "").trim();
    if (!trimmed || PLACEHOLDER_NAMES.has(trimmed.toLowerCase())) continue;
    return trimmed;
  }
  return null;
}

// Legal-form / generic suffixes stripped before comparing employers (checked after
// punctuation and whitespace are removed, so "Co., Ltd." arrives here as "coltd").
const COMPANY_SUFFIXES = [
  "股份有限公司",
  "有限责任公司",
  "有限公司",
  "集团股份",
  "集团公司",
  "集团",
  "控股",
  "股份",
  "公司",
  "科技",
  "技术",
  "网络",
  "信息",
  "软件",
  "中国",
  "coltd",
  "ltd",
  "limited",
  "incorporated",
  "inc",
  "corporation",
  "corp",
  "holdings",
  "holding",
  "group",
  "technologies",
  "technology",
  "llc",
  "china",
];

/**
 * Canonical employer key: NFKC + case-fold, drops parenthetical qualifiers such as
 * 「（深圳）」, punctuation/whitespace, and common legal suffixes (有限公司 / 集团 / 科技 …).
 * "腾讯科技（深圳）有限公司" → "腾讯"; "Tencent Technology Co., Ltd." → "tencent".
 */
export function normalizeCompanyName(value: string | null | undefined): string {
  let name = (value ?? "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/\([^)]*\)|【[^】]*】|\[[^\]]*\]/g, "")
    .replace(/[\s·・.,，。、\-_/&'"‘’“”]+/g, "");
  let changed = true;
  while (changed) {
    changed = false;
    for (const suffix of COMPANY_SUFFIXES) {
      if (name.length >= suffix.length + 2 && name.endsWith(suffix)) {
        name = name.slice(0, -suffix.length);
        changed = true;
        break;
      }
    }
  }
  return name;
}

/**
 * Whether two employer names refer to the same company (or the same group).
 * Equal after normalization, or one normalized name contains the other — deliberately
 * conservative: a sibling like 北京字节跳动科技有限公司 vs 字节跳动 must never be pitched to
 * HR as "另一家", and dropping a lookalike (京东 vs 京东方) only loses leverage, never invents it.
 */
export function isSameCompany(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeCompanyName(a);
  const nb = normalizeCompanyName(b);
  if (na.length < 2 || nb.length < 2) return false;
  if (na === nb) return true;
  const [shorter, longer] = na.length <= nb.length ? [na, nb] : [nb, na];
  // Very short Latin brands ("hp", "arm") hide inside unrelated words; require equality.
  if (/^[a-z0-9]+$/.test(shorter) && shorter.length < 4) return false;
  return longer.includes(shorter);
}

function positiveNumber(value: number | null | undefined): number | null {
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null;
}

type PayFacts = Pick<NegotiationTargetOffer, "annualPackageWan" | "monthlyMinK" | "monthlyMaxK">;

function monthlyBounds(item: PayFacts): [number, number] | null {
  const lo = positiveNumber(item.monthlyMinK);
  const hi = positiveNumber(item.monthlyMaxK);
  if (lo && hi) return [Math.min(lo, hi), Math.max(lo, hi)];
  const single = lo ?? hi;
  return single ? [single, single] : null;
}

/**
 * Whether a competing offer pays more than the target, from known numbers only.
 * - Annual packages when both are known; if only one side has one, totals can't be compared.
 * - Else monthly salary, where ranges must not overlap to count as higher.
 * "higher" needs a real gap (over 3%), so a rounding difference is never sold as leverage.
 */
function compareOfferPay(target: PayFacts, other: PayFacts): "higher" | "not_higher" | "unknown" {
  const targetAnnual = positiveNumber(target.annualPackageWan);
  const otherAnnual = positiveNumber(other.annualPackageWan);
  if (targetAnnual && otherAnnual) {
    if (otherAnnual > targetAnnual * 1.03) return "higher";
    return otherAnnual <= targetAnnual * 1.005 ? "not_higher" : "unknown";
  }
  if (targetAnnual || otherAnnual) return "unknown";
  const targetMonthly = monthlyBounds(target);
  const otherMonthly = monthlyBounds(other);
  if (!targetMonthly || !otherMonthly) return "unknown";
  if (otherMonthly[0] > targetMonthly[1] * 1.03) return "higher";
  if (otherMonthly[1] <= targetMonthly[0] * 1.005) return "not_higher";
  return "unknown";
}

/** The salary line quoted back to HR, e.g. "24K / 年包约 33 万". */
export function formatOfferSalarySummary(app: {
  salaryMin: number | null;
  salaryMax: number | null;
  offerAnnualTotal: number | null;
}): string | null {
  const parts: string[] = [];
  const range = formatSalaryRangeK(app.salaryMin, app.salaryMax);
  if (range) parts.push(range);
  if (positiveNumber(app.offerAnnualTotal)) parts.push(`年包约 ${app.offerAnnualTotal} 万`);
  return parts.length > 0 ? parts.join(" / ") : null;
}

/** Numbers that only decide whether one offer pays more than another (never quoted). */
export function offerPayFacts(app: {
  salaryMin: number | null;
  salaryMax: number | null;
  offerAnnualTotal: number | null;
}): Required<PayFacts> {
  return {
    annualPackageWan: positiveNumber(app.offerAnnualTotal),
    monthlyMinK: positiveNumber(app.salaryMin),
    monthlyMaxK: positiveNumber(app.salaryMax),
  };
}

function describeEmployerAnonymously(item: PipelineLeverageItem): string {
  const combined = `${item.industry ?? ""} ${item.sector ?? ""} ${item.companySize ?? ""}`;
  if (/互联网|AI|人工智能|软件|大厂|云|大模型|游戏|电商/i.test(combined)) {
    return "一线互联网核心业务线";
  }
  if (/芯片|半导体|硬件|机器人|自动驾驶|新能源|汽车|制造|通信/i.test(combined)) {
    return "头部硬科技研发团队";
  }
  if (/金融|量化|银行|证券|投行|基金|咨询/i.test(combined)) {
    return "头部金融机构核心部门";
  }
  if (/国企|央企|研究院|研究所|事业/i.test(combined)) {
    return "重点行业骨干单位";
  }
  if (/万人|千人|上市|大型/i.test(combined)) {
    return "同行业头部公司核心团队";
  }
  return "同赛道核心团队";
}

function stageLabelShort(stage: string): string {
  switch (stage) {
    case "OFFER":
      return "已拿 Offer";
    case "ACCEPTED":
      return "已确认意向";
    case "HR_INTERVIEW":
      return "HR 终面";
    case "INTERVIEW_3":
      return "三面终面";
    case "INTERVIEW_2":
      return "二面推进中";
    case "INTERVIEW_1":
      return "一面中";
    case "OA":
      return "笔试阶段";
    case "ASSESSMENT":
      return "测评阶段";
    case "AI_INTERVIEW":
      return "AI 面试阶段";
    default:
      return "流程推进中";
  }
}

/**
 * Summarizes the user's competing offers and active interviews into strictly anonymized,
 * leak-proof negotiation leverage phrases.
 */
export function summarizePipelineLeverage(
  targetOffer: NegotiationTargetOffer,
  pipelineItems: PipelineLeverageItem[] = [],
  options: { scenario?: NegotiationScenario } = {}
): AnonymizedLeverageSummary {
  const targetId = targetOffer.applicationId;
  const targetTrack = targetOffer.recruitmentType;

  const relevant = pipelineItems.filter((item) => {
    if (targetId && item.id && item.id === targetId) return false;
    if (!item.companyName?.trim()) return false;
    // Another role at the target's own company (any legal-suffix spelling) is never "另一家".
    if (isSameCompany(item.companyName, targetOffer.companyName)) return false;

    // Exclude terminated stages
    if (["REJECTED", "DECLINED", "WITHDRAWN", "CANCELLED", "APPLIED", "SCREENING"].includes(item.stage)) {
      return false;
    }

    // Track alignment:
    // - For intern_conversion, external 秋招/春招 full-time offers/interviews ARE strong leverage!
    // - For full-time offers, keep full-time pipeline (ignore pure internship items).
    // - For internship non-conversion offers, prioritize internship pipeline.
    if (options.scenario === "intern_conversion") {
      return true;
    }
    if (targetTrack === "实习") {
      return !item.recruitmentType || item.recruitmentType === "实习";
    }
    if (targetTrack) {
      return item.recruitmentType !== "实习";
    }
    return true;
  });

  const competingOffers = relevant.filter(
    (item) => item.stage === "OFFER" || item.stage === "ACCEPTED"
  );
  // A pay gap is only ever claimed when the recorded numbers show one (see compareOfferPay).
  const payVerdicts = competingOffers.map((item) => compareOfferPay(targetOffer, item));
  const competingOfferPaysMore = payVerdicts.includes("higher")
    ? true
    : payVerdicts.length > 0 && payVerdicts.every((verdict) => verdict === "not_higher")
      ? false
      : null;
  // Only 三面 / HR 面 are described as final rounds; 二面 is "in progress"; 一面 / AI 面 /
  // 笔试 / 测评 are just "other processes" — a written test is never called a final round.
  const lateRounds = relevant.filter(
    (item) => item.stage === "HR_INTERVIEW" || item.stage === "INTERVIEW_3"
  );
  const midRounds = relevant.filter((item) => item.stage === "INTERVIEW_2");
  const earlyInterviews = relevant.filter(
    (item) =>
      item.stage === "INTERVIEW_1" ||
      item.stage === "AI_INTERVIEW" ||
      item.stage === "OA" ||
      item.stage === "ASSESSMENT"
  );

  let offerPhrase: string | null = null;
  if (competingOffers.length === 1) {
    const desc = describeEmployerAnonymously(competingOffers[0]);
    offerPhrase = `目前手上已有另一家${desc}的正式意向`;
  } else if (competingOffers.length > 1) {
    offerPhrase = `目前手上已有 ${competingOffers.length} 家同行业核心团队的正式意向`;
  }

  let processPhrase: string | null = null;
  let processStage: AnonymizedLeverageSummary["processStage"] = null;
  if (lateRounds.length === 1) {
    processPhrase = `还有一家${describeEmployerAnonymously(lateRounds[0])}正在推进最终轮评估`;
    processStage = "final";
  } else if (lateRounds.length > 1) {
    processPhrase = `还有 ${lateRounds.length} 家同赛道核心团队处于终面收尾阶段`;
    processStage = "final";
  } else if (midRounds.length === 1) {
    processPhrase = `还有一家${describeEmployerAnonymously(midRounds[0])}的面试正在推进中`;
    processStage = "interview";
  } else if (midRounds.length > 1) {
    processPhrase = `还有 ${midRounds.length} 家同赛道团队的面试正在推进中`;
    processStage = "interview";
  } else if (earlyInterviews.length > 0) {
    processStage = "early";
    // With a real offer in hand, early-stage processes add nothing worth saying.
    if (!offerPhrase) processPhrase = "目前还有其他公司的招聘流程在同步推进";
  }

  const safePhrases = [offerPhrase, processPhrase].filter((p): p is string => Boolean(p));
  const primaryPhrase = safePhrases.length > 0 ? safePhrases.join("，同时") : null;

  const internalContextLabels = [...competingOffers, ...lateRounds, ...midRounds, ...earlyInterviews]
    .slice(0, 6)
    .map((item) => `${stageLabelShort(item.stage)}：${item.companyName} · ${item.title}`);

  // Never list a name that is part of the target's own name (or contains it): replacing it
  // would mangle the target company in the very message sent to that company's HR.
  const targetLower = targetOffer.companyName.trim().toLowerCase();
  const forbiddenCompanyNames = Array.from(
    new Set(
      relevant
        .map((item) => item.companyName.trim())
        .filter((name) => {
          if (name.length < 2) return false;
          const lower = name.toLowerCase();
          return !targetLower || !(targetLower.includes(lower) || lower.includes(targetLower));
        })
    )
  );

  return {
    hasCompetingOffer: competingOffers.length > 0,
    competingOfferCount: competingOffers.length,
    finalRoundCount: lateRounds.length + midRounds.length,
    activeInterviewCount: earlyInterviews.length,
    processStage,
    competingOfferPaysMore,
    safePhrases,
    offerPhrase,
    processPhrase,
    primaryPhrase,
    internalContextLabels,
    forbiddenCompanyNames,
  };
}

/**
 * Guarantees that no competing company name leaks into generated text
 * (especially useful as a post-check on LLM-generated scripts).
 *
 * `protectedNames` (the target company) are never rewritten: the text is scanned
 * left to right and the longest name starting at each position wins, so a competitor
 * "京东" can be scrubbed without turning the target "京东方" into "另一家同行业团队方".
 */
export function sanitizeCompetingCompanyNames(
  text: string,
  forbiddenCompanyNames: string[],
  protectedNames: Array<string | null | undefined> = []
): string {
  const toEntry = (raw: string | null | undefined, keep: boolean) => {
    const name = (raw ?? "").trim();
    return { name, lower: name.toLowerCase(), keep };
  };
  const forbidden = forbiddenCompanyNames.map((n) => toEntry(n, false)).filter((e) => e.name.length >= 2);
  if (forbidden.length === 0 || !text) return text;
  const entries = [...protectedNames.map((n) => toEntry(n, true)).filter((e) => e.name.length >= 2), ...forbidden]
    // Longest first; on equal length the protected name wins.
    .sort((a, b) => b.name.length - a.name.length || Number(b.keep) - Number(a.keep));

  let out = "";
  let i = 0;
  while (i < text.length) {
    const hit = entries.find(
      (entry) => text.slice(i, i + entry.name.length).toLowerCase() === entry.lower
    );
    if (!hit) {
      out += text[i];
      i += 1;
      continue;
    }
    out += hit.keep ? text.slice(i, i + hit.name.length) : "另一家同行业团队";
    i += hit.name.length;
  }
  return out;
}

function buildStrategyTips(
  request: NegotiationRequest,
  leverage: AnonymizedLeverageSummary
): NegotiationStrategyTip[] {
  const { scenario, targetOffer } = request;
  const urgentDdl =
    typeof targetOffer.daysUntilDeadline === "number" &&
    targetOffer.daysUntilDeadline >= 0 &&
    targetOffer.daysUntilDeadline <= 3;

  switch (scenario) {
    case "extend_deadline":
      return [
        {
          type: "do",
          title: "给出明确截止日，绝不说「再考虑几天」",
          detail:
            "HR 最怕无限期拖延。明确承诺「最晚 X 月 X 日给最终答复」，并且表达「一旦确定就会直接走签约流程」，通过率比模糊请求高得多。",
        },
        {
          type: "warning",
          title: urgentDdl
            ? "DDL 不足 3 天，切忌失联或卡点最后 1 小时才发"
            : "绝不透露竞品公司具体名字或薪资截图",
          detail: urgentDdl
            ? "建议今天下午就先同步 HR，哪怕只能多争取 2–3 天缓冲；同时立刻催促其他终面公司加急出结果。"
            : "只说「同行业核心团队终面收尾」即可，暴露具体公司名可能被 HR 反推你的优先级甚至直接收回 OC。",
        },
        {
          type: "next_step",
          title: "双向推进：发完立刻去催另一边的流程",
          detail:
            leverage.finalRoundCount > 0
              ? `你当前有 ${leverage.finalRoundCount} 个中后期面试在跑，发完延期消息后马上礼貌告知对方 HR「手上有其他 Offer 临近截止」，通常能触发加急审批。`
              : "如果对方只同意延 2 天，提前想好底线：是否先保底还是果断放弃，避免临时仓促决策。",
        },
      ];

    case "argue_salary":
      return [
        {
          type: "do",
          title: "核心信号：「给到位我就接」，降低 HR 审批阻力",
          detail:
            "HR 帮你向业务和薪酬委员会申请特批是有成本的。明确传递「这里是我的首选，如果薪资能对齐预期我会立刻签」，比单纯喊高价有效得多。",
        },
        {
          type: "warning",
          title: "Base 难动时，灵活切到签字费 / 房补 / 股票",
          detail:
            "校招统一档位里 Base 往往锁得最死，但一次性 Sign-on（签字费）、异地安家费或 RSU 往往有弹性审批池，不要只死磕月薪一个数字。",
        },
        // Says why the script does (or doesn't) mention a pay gap, and how to change that.
        !leverage.hasCompetingOffer
          ? {
              type: "next_step",
              title: "无竞品 Offer 时重点打「个人匹配度 + 城市生活成本」",
              detail:
                "目前没有外部 Offer 兜底时，切忌虚构不存在的竞品 Offer（部分大厂会要求脱敏 Proof），用专业背景与真实诉求争取更稳妥。",
            }
          : leverage.competingOfferPaysMore === true
            ? {
                type: "next_step",
                title: "用好手上竞品筹码，但保留口头沟通余地",
                detail:
                  "先发文字铺垫，如果 HR 回复「可以聊聊预期」，再约 5 分钟电话沟通具体目标数，避免邮件里把数字写死。",
              }
            : leverage.competingOfferPaysMore === false
              ? {
                  type: "next_step",
                  title: "另一个 Offer 没这边高：只说有其他意向，不比薪资",
                  detail:
                    "按你记录的薪资，另一个 Offer 并不比这边高，所以话术只提「手上还有其他正式意向」。HR 可能会要 Offer 截图核实，别说对方给得更多，重点讲岗位匹配度、城市生活成本和市场行情。",
                }
              : {
                  type: "next_step",
                  title: "没法确定对方是否给得更多，话术不提薪资差距",
                  detail:
                    "两个 Offer 的薪资没填全或差不多，所以话术只提「手上还有其他正式意向」。如果对方确实给得更多，在「投递记录」里给两个 Offer 都填上年包，话术就会提到差距。",
                },
      ];

    case "intern_conversion":
      return [
        {
          type: "do",
          title: "先对齐 Mentor，再由 Mentor 同步 +1 和 HRBP",
          detail:
            "转正最关键的投票权在直属 Mentor 和组长手里。沟通时先复盘你近期核心产出和待收尾项目，再自然带出对转正节奏与 HC 的关切。",
        },
        {
          type: "warning",
          title: "不要用「外面拿了更高包」来威胁团队",
          detail:
            "外部秋招进展只作为「时间紧迫、希望早点确定留下」的客观背景，核心态度一定要落在「这里是我最想留下的团队」。",
        },
        {
          type: "next_step",
          title: "同时留好秋招 B 计划，口头承诺不算数",
          detail:
            "在正式收到转正意向书/OC 邮件前，切忌提前撤回所有外部秋招流程；如果 HC 确实未批下来，立刻无缝切换全力冲外部秋招。",
        },
      ];

    case "polite_decline":
      return [
        {
          type: "do",
          title: "定了就尽早说，帮 HR 及时释放 HC",
          detail:
            "秋招/实习补录窗口很短，确认不去后 24 小时内礼貌告知，HR 反而会感激你的坦诚和职业度，远比拖到最后一刻毁约强。",
        },
        {
          type: "warning",
          title: "拒绝理由归因于「个人规划」，切忌吐槽薪资或团队",
          detail:
            "把原因温和落在「城市发展规划 / 细分技术路线」等个人因素上，不评价公司薪资低或加班多，避免给自己日后社招留不良备注。",
        },
        {
          type: "next_step",
          title: "单独跟直属面试官或内推人发一句感谢",
          detail:
            "除了正式回复 HR，如果面试过程体验很好，可以顺手给面试官/内推学长姐发一条简短感谢，这份人脉未来跳槽或合作很有用。",
        },
      ];
  }
}

function formatSalutation(
  channel: NegotiationChannel,
  hrContactName: string | null | undefined,
  scenario: NegotiationScenario
): string {
  const custom = (hrContactName ?? "").trim();
  if (custom) return channel === "email" ? `${custom}，您好：` : `${custom}您好，`;
  if (scenario === "intern_conversion") {
    return channel === "email" ? "老师，您好：" : "老师好，";
  }
  return channel === "email" ? "HR 老师，您好：" : "HR 老师您好，";
}

function formatDeadlinePhrase(offer: NegotiationTargetOffer): string {
  if (!offer.decideBy) return "";
  if (typeof offer.daysUntilDeadline === "number") {
    if (offer.daysUntilDeadline <= 0) return `（原定答复截止日 ${offer.decideBy}）`;
    return `（原定 ${offer.decideBy} 截止，仅剩 ${offer.daysUntilDeadline} 天）`;
  }
  return `（原定截止日 ${offer.decideBy}）`;
}

/**
 * High-EQ deterministic script generator covering all 4 scenarios × 2 channels × 3 tones.
 * Works instantly offline with zero external API keys.
 */
export function generateNegotiationScriptFallback(
  request: NegotiationRequest,
  fallbackReason: string | null = null
): NegotiationScriptResult {
  const leverage = summarizePipelineLeverage(request.targetOffer, request.pipelineItems ?? [], {
    scenario: request.scenario,
  });
  const useLeverage = request.includeLeverage !== false && Boolean(leverage.primaryPhrase);
  const { scenario, channel, tone, targetOffer } = request;

  const company = targetOffer.companyName.trim() || "目标公司";
  const role = targetOffer.title.trim() || "该岗位";
  // Placeholder names ("我", "me@local", blank) never reach a subject or sign-off; the
  // visible （你的名字） placeholder makes the user notice before sending.
  const signature = resolveCandidateName(request.candidateName) ?? CANDIDATE_NAME_PLACEHOLDER;
  const ask = (request.customAsk ?? "").trim();
  const salutation = formatSalutation(channel, request.hrContactName, scenario);
  const ddlNote = formatDeadlinePhrase(targetOffer);
  const isIntern = targetOffer.recruitmentType === "实习";
  const stageWord = isIntern ? "实习 Offer" : "校招 Offer";
  const leverageClause = useLeverage ? leverage.primaryPhrase! : null;
  const offerClause = useLeverage && leverage.hasCompetingOffer ? leverage.offerPhrase : null;
  const processClause = useLeverage && !leverage.hasCompetingOffer ? leverage.processPhrase : null;
  const hasOfferLeverage = Boolean(offerClause);
  // 「对方给得更多」 only when a competing offer is KNOWN to pay more than this one. A real offer
  // that pays the same or less (or whose pay is unknown) is mentioned without any pay comparison.
  const payGapClause = offerClause && leverage.competingOfferPaysMore === true ? offerClause : null;
  const neutralClause = payGapClause ? null : (offerClause ?? processClause);
  // "Results soon" is only true for an offer in hand or a real final round.
  const resultSoon = useLeverage && (leverage.hasCompetingOffer || leverage.processStage === "final");

  let subject: string | null = null;
  let body = "";

  // ---------------- 1. EXTEND DEADLINE ----------------
  if (scenario === "extend_deadline") {
    const askLine = ask || "希望能将最终确认答复的时间适当延后 3–5 个工作日";
    subject = channel === "email" ? `关于【${role}】Offer 答复时间沟通 — ${signature}` : null;

    if (channel === "wechat") {
      if (tone === "gentle") {
        body = [
          `${salutation}非常感谢这段时间帮忙推进【${company} · ${role}】的流程，收到${stageWord}真的很开心，我对团队和业务方向都非常认可。`,
          leverageClause
            ? `想跟您坦诚同步一下：因为${leverageClause}，而这对我来说是毕业后很重要的一步，我想慎重对比完后一次定下来，不希望草率答复之后反而给团队添麻烦。`
            : `因为这对我来说是毕业后很重要的一步，目前还需要一点时间和家人/导师做最终沟通确认，不想草率答复给团队添麻烦。`,
          `冒昧请问一下，原定答复节点${ddlNote}这边方不方便帮我向团队申请宽限一下？${askLine}。一旦确定我一定第一时间反馈您，非常感谢理解！`,
        ].join("\n\n");
      } else if (tone === "sincere") {
        body = [
          `${salutation}感谢发来【${company} · ${role}】的${stageWord}！面试下来我对咱们团队的业务和氛围印象特别好，目前这里也是我最优先考虑的选择之一。`,
          leverageClause
            ? `如实跟您同步一下进度：${leverageClause}，${resultSoon ? "预计很快会出最终结论" : "我也在等这些流程的进展"}。为了对双方负责、签下后就踏实入职不折腾，${askLine}。`
            : `为了对双方负责、一旦签下就踏实入职不反悔，我想把几个关键细节确认清楚再给您最终答复，${askLine}。`,
          `无论结果如何我都会在约定时间前明确回复您，不知道这个时间窗团队这边是否方便协调？辛苦您了！`,
        ].join("\n\n");
      } else {
        body = [
          `${salutation}感谢【${company} · ${role}】的${stageWord}，我非常看重这次机会。`,
          leverageClause
            ? `直接跟您同步真实情况：${leverageClause}，${hasOfferLeverage ? "目前还在等最终定薪对齐" : "目前还在等对方流程的结果"}。我希望把所有选项一次性评估完，确保签了之后就不再变动。`
            : `目前有几个关键的职业与城市考量还在最后敲定阶段，我希望一次性想清楚，确保确认后就不再变动。`,
          `原定截止时间${ddlNote}对我来说确实比较紧张，${askLine}。如果能给到这个窗口，我保证到期前给您一个干脆明确的答复，烦请帮忙评估一下是否可行，谢谢！`,
        ].join("\n\n");
      }
    } else {
      // Email
      const signOff = `\n\n此致\n敬礼\n${signature}`;
      if (tone === "gentle") {
        body = [
          salutation,
          `非常感谢您和面试官团队这段时间的认可，顺利收到【${company} · ${role}】的${stageWord}我感到非常开心。通过之前的几轮交流，我对团队的技术氛围和业务方向非常认同。`,
          leverageClause
            ? `想向您坦诚说明目前的实际情况：${leverageClause}。因为这是我职业生涯的第一份重要选择，我希望能够把已有的流程完整走完并和家人慎重商量，确保一旦确认加入就安心投入，不给团队后续推进带来困扰。`
            : `因为这是我毕业后的重要职业选择，目前还需要结合城市安排与家人/导师做最后确认，希望能够慎重做出决定，一旦确认加入就安心投入，不给团队带来任何后续变动。`,
          `因此冒昧询问，针对当前的确认截止时间${ddlNote}，${askLine}。我会在约定日期前第一时间向您反馈最终决定，绝不耽误团队的招聘节奏。`,
          `再次感谢您的理解与支持，期待您的回复！`,
        ].join("\n\n") + signOff;
      } else if (tone === "sincere") {
        body = [
          salutation,
          `感谢发来【${company} · ${role}】的${stageWord}，也非常感谢您在整个招聘流程中的高效跟进。综合面试体验与岗位匹配度，贵团队一直是我的重点首选之一。`,
          leverageClause
            ? `本着坦诚沟通的原则向您同步一下进展：${leverageClause}，${resultSoon ? "近期即将明确结果" : "相关流程仍在推进"}。我希望在本轮关键选择中做到审慎负责，避免仓促拍板。`
            : `本着对双方负责的态度，我目前还在就城市落脚、团队细节与个人规划做最后核对，希望慎重完成决策。`,
          `结合目前的截止时间${ddlNote}，${askLine}。我承诺会在延长期限结束前给到您明确、负责的答复，如提前确认也会立刻通知您。`,
          `不知团队这边是否方便协调？辛苦您帮忙确认，非常感谢！`,
        ].join("\n\n") + signOff;
      } else {
        body = [
          salutation,
          `您好，已收到【${company} · ${role}】的${stageWord}，感谢您与团队的认可。`,
          leverageClause
            ? `为避免后续产生不必要的变数，向您直接同步当前进度：${leverageClause}，${resultSoon ? "最终结论将在近期明确" : "相关流程仍在推进"}。我希望把现有机会一次性横向对齐后，再做出不可逆的签约决定。`
            : `由于当前涉及几项关键的个人与职业安排需要对齐，原定决策周期${ddlNote}相对紧张。`,
          `因此，${askLine}。如能协调到该时间节点，我将保证在期限内给出清晰、最终的确认结果；若团队侧存在硬性截止要求，也烦请提前告知，以便我及时调整安排。`,
          `感谢您的支持与高效沟通，盼复。`,
        ].join("\n\n") + signOff;
      }
    }
  }

  // ---------------- 2. ARGUE SALARY ----------------
  // Only a competing offer KNOWN to pay more (payGapClause) may carry a pay comparison. Any
  // other offer, interview, written test or assessment (neutralClause) is mentioned plainly.
  else if (scenario === "argue_salary") {
    const askLine = ask || "希望在总包结构（月薪 Base、签字费或房补等维度）上再争取一些空间";
    const salaryRef = targetOffer.salarySummary ? `（目前沟通方案为 ${targetOffer.salarySummary}）` : "";
    const cityCost = targetOffer.city ? `${targetOffer.city}的实际租房与生活成本` : "目标城市的实际生活成本";
    subject = channel === "email" ? `关于【${role}】Offer 薪资方案的沟通 — ${signature}` : null;

    if (channel === "wechat") {
      if (tone === "gentle") {
        body = [
          `${salutation}感谢今天同步【${company} · ${role}】的 Offer 方案${salaryRef}！从面试到现在我都很喜欢这个团队，业务方向和我之前的项目积累也特别契合。`,
          payGapClause
            ? `想很坦诚地跟您请教一下：${payGapClause}，整体总包略高一些。但我个人其实更偏向咱们这边的业务成长，所以想先问问您，${askLine}，不知咱们这边有没有一点调整空间？`
            : neutralClause
              ? `也想跟您坦诚同步一下：${neutralClause}。不过我个人其实更偏向咱们这边的业务成长，结合${cityCost}以及我在这个方向上的项目匹配度，想冒昧请教一下，${askLine}，不知咱们这边有没有一点调整空间？`
              : `考虑到${cityCost}以及我在这个方向上的项目匹配度，想冒昧请教一下，${askLine}，不知团队这边方不方便帮忙评估看看？`,
          `如果能再往上靠一点，我这边基本就可以直接定下来走流程了，麻烦您啦！`,
        ].join("\n\n");
      } else if (tone === "sincere") {
        body = [
          `${salutation}收到【${company} · ${role}】的薪资方案${salaryRef}，非常感谢您帮忙推进！团队和岗位本身我非常认可，也是我目前最想加入的选择。`,
          payGapClause
            ? `跟您交个底：${payGapClause}，在现金总包上有一定差距。我更看重咱们团队的技术深度和业务前景，但现实层面还是希望能尽量缩小这个落差。`
            : neutralClause
              ? `跟您交个底：${neutralClause}，但咱们团队的技术深度和业务前景是我最看重的。结合我过往在相关方向上的实战产出以及同城同档位行情，也希望能拿到一个更匹配预期的方案，好尽快定下来。`
              : `结合我过往在相关方向上的实战产出以及同城同档位行情，我对自己的上手速度和贡献很有信心，也希望能拿到一个更匹配预期的方案。`,
          `具体来说，${askLine}。如果这边能帮忙向业务和薪酬侧申请通过，我这边拿到新方案就可以直接确认接 Offer，不再看其他机会了。您看方不方便帮我试试？`,
        ].join("\n\n");
      } else {
        body = [
          `${salutation}感谢发来【${company} · ${role}】的薪资方案${salaryRef}。我对团队和岗位本身非常看好，也很希望能够顺利牵手。`,
          payGapClause
            ? `直说我的核心顾虑：${payGapClause}，对方给到的现金包比目前方案高出一截。虽然我更倾向咱们这边的业务机会，但现有落差确实让我比较难立刻下决心。`
            : neutralClause
              ? `直说我的情况：${neutralClause}，我希望在做最终选择前把各方条件对齐清楚。对照同城同职级市场水平以及我的背景匹配度，目前这个数字离我的底线预期还有一定差距。`
              : `对照同城同职级市场水平以及我的背景匹配度，目前这个数字离我的底线预期还有一定差距。`,
          `${askLine}。如果能够对齐这个预期，我可以立刻确认签字、结束其余流程；如果 Base 档位固定，也欢迎探讨签字费或补贴组合方案。期待您的反馈！`,
        ].join("\n\n");
      }
    } else {
      const signOff = `\n\n此致\n敬礼\n${signature}`;
      if (tone === "gentle") {
        body = [
          salutation,
          `非常感谢您和团队对我的认可，并及时同步了【${company} · ${role}】的 Offer 方案${salaryRef}。整个面试过程中，我对团队的专业度和业务方向都十分认同，内心非常希望能够加入一起共事。`,
          payGapClause
            ? `在做出最终决定前，想向您坦诚沟通一个实际顾虑：${payGapClause}，在整体薪酬上略高一些。但我个人依然把咱们团队放在很靠前的位置，因此想冒昧请教一下，${askLine}，不知是否还有可协商的余地？`
            : neutralClause
              ? `在做出最终决定前，也想向您坦诚同步一下：${neutralClause}。不过我个人依然把咱们团队放在很靠前的位置，结合我过往在该方向上的项目积累以及${targetOffer.city ? `${targetOffer.city}` : "工作城市"}的实际生活成本，想冒昧请教一下，${askLine}，不知是否还有可协商的余地？`
              : `结合我过往在该方向上的项目积累、快速上手能力，以及${targetOffer.city ? `${targetOffer.city}` : "工作城市"}的实际生活成本，想冒昧请教团队这边，${askLine}，不知是否还有机会帮忙申请一点空间？`,
          `若能在方案上再进一步贴近预期，我这边将非常愿意尽快确认并配合后续签约流程。感谢您花时间帮忙评估，期待您的回复！`,
        ].join("\n\n") + signOff;
      } else if (tone === "sincere") {
        body = [
          salutation,
          `感谢发来【${company} · ${role}】的 Offer 方案${salaryRef}。从技术方向、业务空间到面试沟通体验，咱们团队都是我本轮求职中最优先考虑的选择。`,
          payGapClause
            ? `坦诚向您同步我的对比情况：${payGapClause}，对方在现金总包层面存在一定优势。我非常看重加入咱们团队后的长期成长，但在同等投入下，也希望薪酬方案能够尽量缩小这份差距。`
            : neutralClause
              ? `坦诚向您同步我的进展：${neutralClause}。我非常看重加入咱们团队后的长期成长，也希望在做最终决定前，薪酬方案能更匹配我在相关领域的实战经历与即战力。`
              : `综合同城市同岗位的市场行情，以及我在相关领域的实战经历与即战力，我希望在起薪与整体总包上能拿到更匹配个人价值的方案。`,
          `我的具体期望是：${askLine}。如果能够得到团队和薪酬侧的支持，我将第一时间确认接受 Offer 并推进后续签约手续。`,
          `如方便，也随时可以电话沟通具体细节。辛苦您帮忙协调，非常感谢！`,
        ].join("\n\n") + signOff;
      } else {
        body = [
          salutation,
          `您好，已收到【${company} · ${role}】的 Offer 方案${salaryRef}，感谢您与面试官团队的认可。`,
          payGapClause
            ? `为提高沟通效率，直接向您说明我目前犹豫的核心点：${payGapClause}，对方在现金总包上明显更具竞争力。我对咱们业务本身兴趣很高，但目前方案的落差使我很难直接签约。`
            : neutralClause
              ? `为提高沟通效率，直接向您说明：${neutralClause}，我希望在签约前把各方条件一次性对齐。结合同城核心岗位的市场定薪水平与个人过往成果，当前方案距离我的预期底线仍有一定空间。`
              : `结合同城核心岗位的市场定薪水平与个人过往成果，当前方案距离我的预期底线仍有一定空间。`,
          `因此希望重新评估如下方案：${askLine}。若 Base 存在制度上限，也可以通过一次性签字费、住房补贴或长期激励的方式补齐。只要总包能够对齐预期，我可以立即确认签约并终止其他流程。`,
          `期待您的进一步评估与回复，随时可以电话对齐。`,
        ].join("\n\n") + signOff;
      }
    }
  }

  // ---------------- 3. INTERN CONVERSION ----------------
  else if (scenario === "intern_conversion") {
    const askLine = ask || "想了解下组内今年的转正 HC、答辩时间节点，以及我接下来还需要在哪些方面重点补强";
    subject = channel === "email" ? `关于【${role}】实习转正安排的沟通请教 — ${signature}` : null;

    if (channel === "wechat") {
      if (tone === "gentle") {
        body = [
          `${salutation}这段时间在【${company}】跟着大家做【${role}】相关项目收获特别大，也很喜欢咱们组的氛围，真心希望能有机会长期留下来继续干。`,
          `${askLine}。${leverageClause ? `因为秋招节奏也在推进，${leverageClause}，但我最优先还是想留在咱们组，` : "现在刚好也在规划接下来的秋招节奏，"}所以想提前跟您对齐下时间线，我也好全力把近期手头的项目收好尾。`,
          `您这周方便的时候，方不方便抽 10 分钟找您当面或线上聊聊？谢谢老师！`,
        ].join("\n\n");
      } else if (tone === "sincere") {
        body = [
          `${salutation}最近手头的几个核心需求基本都推进到收尾阶段了，这段实习下来我对【${company}】的业务和咱们组的技术沉淀都非常认同，转正留用一直是我的第一志愿。`,
          leverageClause
            ? `坦诚跟您同步个情况：目前外部秋招节奏比较快，${leverageClause}。我内心还是最想留下来继续做现在的方向，${hasOfferLeverage ? "但外部这边很快也要给答复了" : "但外部流程推进得也比较快"}。`
            : `因为目前正值秋招关键窗口期，我需要统筹后面的时间安排，但内心最优先考虑的还是留在咱们组继续深耕。`,
          `所以想提前跟您请教确认：${askLine}。如果能明确一下大概节奏，我也能更安心地专注推进组内产出。您看什么时候方便聊几分钟？`,
        ].join("\n\n");
      } else {
        body = [
          `${salutation}这段时间在组里负责的核心模块已陆续落地，我非常认可团队和业务，也把转正留在【${company}】当作首选。`,
          leverageClause
            ? `直白跟您同步一下外部进度：${leverageClause}，${resultSoon ? "对方近期会给到明确节点" : "外部流程也在持续推进"}。我希望能把留用机会优先放在咱们组，但也需要一个清晰的预期来做决策。`
            : `目前秋招窗口期推进很快，为了避免两头踏空，我需要尽早明确后续去向。`,
          `${askLine}。如果组内近期可以确认答辩与留用意向，我会全力配合并第一时间确定下来；您看这两天方便对齐一下具体时间表吗？`,
        ].join("\n\n");
      }
    } else {
      const signOff = `\n\n祝工作顺利！\n${signature}`;
      if (tone === "gentle") {
        body = [
          salutation,
          `这段时间在【${company}】参与【${role}】实习，在您的指导和团队伙伴的帮助下成长非常快，也越来越喜欢咱们组的做事风格和业务方向，内心非常期待有机会能够转正留下来长期发展。`,
          `${askLine}。${leverageClause ? `同时向您如实同步一下，近期外部秋招流程推进较快，${leverageClause}，不过留在当前团队依然是我最优先的想法。` : "目前也临近秋招关键节点，希望提前了解大致安排，以便更专注地做好组内项目收尾与答辩准备。"}`,
          `不知您本周是否方便抽空 10–15 分钟，我向您汇报一下近期项目产出，同时也向您请教转正相关的准备建议？`,
          `感谢您的悉心指导，期待您的回复！`,
        ].join("\n\n") + signOff;
      } else if (tone === "sincere") {
        body = [
          salutation,
          `向您同步一下近期的实习进展：目前我负责的几项重点任务均已按计划推进，在实战中对【${company}】的业务体系有了较深理解，转正留用一直是我的首选目标。`,
          leverageClause
            ? `本着坦诚沟通的原则，向您同步外部秋招情况：${leverageClause}，${hasOfferLeverage ? "后续很快需要我明确意向" : "外部流程也在持续推进"}。我本人非常希望能留在咱们团队继续跟进现有方向，但也需要结合团队的实际节奏来做审慎决策。`
            : `考虑到当前正处于秋招密集窗口期，为了更稳妥地安排个人毕业去向，我希望能尽早了解团队的转正安排。`,
          `具体希望与您对齐：${askLine}。如您方便，期待本周约一个简短的一对一沟通，也请您对我近期的表现多提改进建议。`,
        ].join("\n\n") + signOff;
      } else {
        body = [
          salutation,
          `感谢团队这段时间给予的实战机会。经过这段时间的深度参与，我对【${company} · ${role}】的业务价值高度认同，且个人在核心项目上已具备独立交付能力，非常希望能顺利转正留任。`,
          leverageClause
            ? `由于外部秋招进展较快，${leverageClause}，${hasOfferLeverage ? "对方很快会需要我给出答复" : resultSoon ? "对方很快会推进至最终确认阶段" : "外部流程也在持续推进"}。出于对团队的尊重与优先考虑，我希望在回应外部之前，先与咱们这边确认清楚转正可能性与时间节点。`
            : `随着秋招核心批次逐步收口，我需要在近期敲定最终职业去向。`,
          `因此希望尽快与您明确：${askLine}。若团队能给出明确的答辩时间表与留用预期，我将优先锁定咱们团队并全力推进后续交付。期待您本周方便时沟通确认。`,
        ].join("\n\n") + signOff;
      }
    }
  }

  // ---------------- 4. POLITE DECLINE ----------------
  else {
    const reasonLine =
      ask ||
      `经过和家人及导师反复权衡，综合考虑城市发展规划与个人细分方向，最终还是决定选择另一份更契合现阶段规划的机会`;
    subject = channel === "email" ? `关于【${role}】Offer 的最终答复与感谢 — ${signature}` : null;

    if (channel === "wechat") {
      if (tone === "gentle") {
        body = [
          `${salutation}实在很不好意思，思考了很久还是决定第一时间跟您坦诚说明：非常感谢这段时间您和面试官对我的认可，收到【${company} · ${role}】的${stageWord}我一直非常珍惜。`,
          `${reasonLine}，所以这次很遗憾要放弃咱们这边的机会了。决定下来后立刻通知您，也是希望尽量不耽误团队后续招人和 HC 安排。`,
          `整个面试过程体验特别好，非常感谢您的耐心跟进！期待以后在行业里还能有机会再交流合作，祝您工作顺利！`,
        ].join("\n\n");
      } else if (tone === "sincere") {
        body = [
          `${salutation}感谢这段时间帮我高效推进【${company} · ${role}】的面试和 Offer 流程。`,
          `这几天我做了非常认真的评估，${reasonLine}。为了避免耽误咱们团队的补录节奏，确认后第一时间向您正式告知，本次非常遗憾无法加入。`,
          `非常认可团队和面试官的专业度，再次感谢您的关照，希望未来还有机会再合作！`,
        ].join("\n\n");
      } else {
        body = [
          `${salutation}感谢发来【${company} · ${role}】的${stageWord}以及此前高效的流程跟进。`,
          `经过审慎对比，${reasonLine}，因此正式向您回复放弃本次 Offer。第一时间同步您，方便团队尽早释放 HC 推进其他候选人。`,
          `再次感谢您和团队的认可，祝业务蒸蒸日上，期待未来有机会再合作。`,
        ].join("\n\n");
      }
    } else {
      const signOff = `\n\n此致\n敬礼\n${signature}`;
      if (tone === "gentle") {
        body = [
          salutation,
          `非常感谢您和面试官团队这段时间对我的认可和耐心沟通。收到【${company} · ${role}】的${stageWord}后，我一直非常珍惜，也对团队的专业氛围留下了很深的印象。`,
          `${reasonLine}。这是一个非常艰难的取舍，最终决定放弃本次 Offer，实在很遗憾。确定下来后第一时间写信向您说明，希望尽量不影响团队的招聘安排与 HC 使用。`,
          `再次诚挚感谢您一路以来的专业跟进与支持，祝您工作顺利、团队发展越来越好，也期待未来在行业中还有机会再聚合作！`,
        ].join("\n\n") + signOff;
      } else if (tone === "sincere") {
        body = [
          salutation,
          `感谢发来【${company} · ${role}】的${stageWord}，也非常感谢您在整个招聘流程中的专业跟进。`,
          `经过慎重的综合权衡，${reasonLine}，因此非常遗憾地告知您，我决定放弃本次 Offer 机会。为免耽误团队后续的招聘进度，在做出最终决定后第一时间向您正式回复。`,
          `面试过程中我从各位面试官身上学到了很多，对【${company}】始终抱有很高的好感。祝愿团队早日找到合适人选，期待未来有机会再次合作。`,
        ].join("\n\n") + signOff;
      } else {
        body = [
          salutation,
          `您好，感谢您与面试官团队对我的认可及发来的【${company} · ${role}】${stageWord}。`,
          `经综合评估，${reasonLine}，现正式回复放弃本次 Offer。特此第一时间告知，以便贵司及时释放编制、推进其他候选人流程。`,
          `感谢整个沟通期间的高效配合，祝团队发展顺利，后会有期。`,
        ].join("\n\n") + signOff;
      }
    }
  }

  // Final leak-proof pass (defense in depth); the target's own name is never rewritten.
  const protectedNames = [targetOffer.companyName];
  const safeSubject = subject
    ? sanitizeCompetingCompanyNames(subject, leverage.forbiddenCompanyNames, protectedNames)
    : null;
  const safeBody = sanitizeCompetingCompanyNames(body, leverage.forbiddenCompanyNames, protectedNames);

  return {
    scenario,
    channel,
    tone,
    source: "template",
    providerLabel: null,
    subject: safeSubject,
    body: safeBody,
    leverageSummary: leverage,
    strategyTips: buildStrategyTips(request, leverage),
    fallbackReason,
  };
}

/**
 * Builds a concise, human-sounding prompt for the user's configured LLM.
 * Passes ONLY anonymized leverage descriptions so competing employer names can never leak.
 */
export function buildNegotiationAiPrompt(
  request: NegotiationRequest,
  leverage: AnonymizedLeverageSummary
): string {
  const scenarioMeta =
    NEGOTIATION_SCENARIOS.find((s) => s.id === request.scenario) ?? NEGOTIATION_SCENARIOS[0];
  const toneMeta = NEGOTIATION_TONES.find((t) => t.id === request.tone) ?? NEGOTIATION_TONES[1];
  const channelLabel = request.channel === "email" ? "正式邮件（需输出邮件标题 subject）" : "微信/飞书消息（简短自然，subject 填 null）";

  const useLeverage = request.includeLeverage !== false && Boolean(leverage.primaryPhrase);
  const leverageContext = useLeverage
    ? [
        `候选人当前可用于谈判的脱敏筹码（严禁编造或透露任何具体竞品公司名）：${leverage.primaryPhrase}`,
        leverage.hasCompetingOffer
          ? leverage.competingOfferPaysMore === true
            ? "已知竞品 Offer 的总包高于目标 Offer，但不要写任何具体数字或差额。"
            : leverage.competingOfferPaysMore === false
              ? "注意：竞品 Offer 的总包并不比目标 Offer 高。严禁声称对方给得更多 / 总包更高 / 有差距，只能说手上还有其他正式意向，再从岗位匹配度、城市生活成本、市场行情争取。"
              : "无法确定竞品 Offer 是否给得更多（薪资未知或差不多）：严禁声称对方给得更多 / 总包更高，也不要编造任何数字或差额；只能说手上还有其他正式意向。"
          : "注意：候选人目前没有任何其他 Offer，只有其他招聘流程仍在推进。严禁声称手上有其他 Offer，严禁做任何「对方给得更多 / 总包更高」之类的薪资对比，也不要把笔试、测评或早期面试说成终面。",
      ].join("\n")
    : "候选人本次不在话术中提及外部竞品公司，重点从个人匹配度、诚意、职业规划或生活成本切入。";
  const realName = resolveCandidateName(request.candidateName);
  const signatureLine =
    request.channel !== "email"
      ? "（微信/飞书消息不需要署名）"
      : realName
        ? `${realName}（邮件标题末尾写「 — ${realName}」，落款写这个名字）`
        : `${CANDIDATE_NAME_PLACEHOLDER}——这是占位符：邮件标题末尾写「 — ${CANDIDATE_NAME_PLACEHOLDER}」，落款也写「${CANDIDATE_NAME_PLACEHOLDER}」，必须原样保留这几个字，不要替换成任何姓名，也不要写成「我」。`;

  return `你是一位精通中国校招与互联网/科技企业 HR 沟通的资深求职教练。请帮这位候选人撰写一版高度自然、得体、完全去 AI 味、可以直接复制发送的中文沟通话术，并给出 3 条实用谈判策略提醒。

【目标场景】${scenarioMeta.label}（${scenarioMeta.description}）
【发送渠道】${channelLabel}
【期望语气】${toneMeta.label}（${toneMeta.hint}）
【目标 Offer 信息】
- 公司：${request.targetOffer.companyName}
- 岗位：${request.targetOffer.title}
- 招聘轨道：${request.targetOffer.recruitmentType ?? "秋招"}
- 城市：${request.targetOffer.city ?? "未填写"}
- 已知薪资方案：${request.targetOffer.salarySummary ?? "未填写"}
- 决策截止日：${request.targetOffer.decideBy ?? "未填写"}${typeof request.targetOffer.daysUntilDeadline === "number" ? `（距今约 ${request.targetOffer.daysUntilDeadline} 天）` : ""}
- 对方称呼：${request.hrContactName?.trim() || (request.scenario === "intern_conversion" ? "老师" : "HR 老师")}
- 候选人署名：${signatureLine}

【谈判筹码（已脱敏）】
${leverageContext}

【候选人自定义补充诉求】
${request.customAsk?.trim() || "无额外补充，请按该场景最佳实践自然表达核心诉求。"}

【写作硬性要求】
1. 严禁出现生硬的 AI 腔和套话（如「综上所述」「深感荣幸」「贵司给予我此次宝贵机会」「期待您的佳音」等）。像一个情商高、成熟稳重的优秀毕业生/实习生写的真话。
2. 严禁在正文或标题中暴露或猜测任何竞品公司名字！只能用脱敏表达（如「另一家同赛道核心团队」「同行业一线团队」）。
3. 字数控制：
   - 微信/飞书：90–180 字，分 2–3 个短段，自然直接，subject 必须为 null。
   - 正式邮件：180–340 字，礼貌清晰，带一句简洁专业的邮件标题（subject）。
4. strategyTips 必须恰好返回 3 条，分别覆盖一条建议动作（type: "do"）、一条避坑风险提示（type: "warning"）、一条下一步行动（type: "next_step"），贴合当前场景与 DDL/筹码情况，拒绝空话。`;
}
