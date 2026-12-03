/**
 * Shared recruitment track (招聘轨道) classifier & dual-track helpers for v2.4.0.
 * Cleanly separates 秋招 (Campus Full-Time) vs 实习 (Internship), while remaining
 * backward-compatible with 春招, 社招, and legacy 校招 records.
 *
 * Pure module (zero Next.js / DB imports) so Server Components, Client Components,
 * Server Actions, mail matching, and unit tests all share one source of truth.
 */

export const RECRUITMENT_TYPES = ["秋招", "实习", "春招", "社招"] as const;
export type RecruitmentType = (typeof RECRUITMENT_TYPES)[number];

/** Accepted by Zod inputs / legacy payloads; legacy 「校招」 normalizes to 「秋招」. */
export const LEGACY_RECRUITMENT_TYPES = ["秋招", "实习", "春招", "社招", "校招"] as const;
export type LegacyRecruitmentType = (typeof LEGACY_RECRUITMENT_TYPES)[number];

export const TRACK_FILTERS = ["all", "autumn", "intern", "spring", "social"] as const;
export type TrackFilter = (typeof TRACK_FILTERS)[number];

export const PRIMARY_TRACK_FILTERS = ["all", "autumn", "intern"] as const;

export const TRACK_COOKIE_NAME = "careerplatform_track";
export const TRACK_STORAGE_KEY = "careerplatform.recruitmentTrack";
export const TRACK_CHANGE_EVENT = "careerplatform:track-change";

export const TRACK_FILTER_LABELS: Record<TrackFilter, string> = {
  all: "全部",
  autumn: "秋招",
  intern: "实习",
  spring: "春招",
  social: "社招",
};

export const RECRUITMENT_TYPE_META: Record<
  RecruitmentType,
  {
    label: string;
    shortLabel: string;
    filter: Exclude<TrackFilter, "all">;
    badgeClass: string;
    dotClass: string;
    tabActiveClass: string;
  }
> = {
  秋招: {
    label: "秋招",
    shortLabel: "秋招",
    filter: "autumn",
    badgeClass:
      "bg-indigo-500/12 text-indigo-700 ring-1 ring-indigo-500/20 dark:bg-indigo-400/15 dark:text-indigo-300",
    dotClass: "bg-indigo-500",
    tabActiveClass: "bg-indigo-600 text-white shadow-xs dark:bg-indigo-500",
  },
  实习: {
    label: "实习",
    shortLabel: "实习",
    filter: "intern",
    badgeClass:
      "bg-teal-500/12 text-teal-700 ring-1 ring-teal-500/20 dark:bg-teal-400/15 dark:text-teal-300",
    dotClass: "bg-teal-500",
    tabActiveClass: "bg-teal-600 text-white shadow-xs dark:bg-teal-500",
  },
  春招: {
    label: "春招",
    shortLabel: "春招",
    filter: "spring",
    badgeClass:
      "bg-emerald-500/12 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-400/15 dark:text-emerald-300",
    dotClass: "bg-emerald-500",
    tabActiveClass: "bg-emerald-600 text-white shadow-xs dark:bg-emerald-500",
  },
  社招: {
    label: "社招",
    shortLabel: "社招",
    filter: "social",
    badgeClass:
      "bg-amber-500/12 text-amber-700 ring-1 ring-amber-500/20 dark:bg-amber-400/15 dark:text-amber-300",
    dotClass: "bg-amber-500",
    tabActiveClass: "bg-amber-600 text-white shadow-xs dark:bg-amber-500",
  },
};

export type RecruitmentTrackSignal = {
  /** Explicit user-selected or already stored recruitmentType. */
  explicit?: string | null;
  /** Job title (e.g. "2026届秋招-后端开发", "暑期实习-产品经理", "Software Engineer Intern"). */
  title?: string | null;
  /** Posting kind / batch label (e.g. "秋招提前批", "暑期实习", "校招"). */
  kind?: string | null;
  /** JD body or free-form note (filtered to avoid false positives like "有实习经历优先"). */
  jdText?: string | null;
  /** Apply URL / JD URL / career URL. */
  url?: string | null;
  /** Source / channel / import batch filename. */
  source?: string | null;
  /** Email subject when classifying mail-derived applications or matching emails. */
  emailSubject?: string | null;
  /** Email body or summary snippet. */
  emailBody?: string | null;
  /** Optional company name (e.g. "字节跳动校招", "某某实习"). */
  companyName?: string | null;
};

// Primary signals checked in titles, posting kinds, and email subjects.
// Internship is always checked BEFORE generic campus/届次 keywords so
// "2027届校招暑期实习生" and "秋招转正实习" classify as 实习, not 秋招.
const INTERN_PRIMARY_RE =
  /实习生?|暑期实习|寒假实习|日常实习|转正实习|留用实习|校招实习|秋招实习|春招实习|实习岗|见习生|暑期(?:生|项目|青训|训练营|岗)|寒假(?:生|项目|岗)|(?<![a-z0-9])(?:summer|winter|spring|fall|autumn|research|software|product|data|ai|ml|student|graduate)?[\s_-]*intern(?:ship|s)?(?![a-z0-9])|(?<![a-z0-9])co-?op(?![a-z0-9])/i;

const SPRING_PRIMARY_RE =
  /春招|春季(?:校招|校园招聘|补录|招聘|提前批)|(?<![a-z0-9])spring[\s_-]*(?:campus|grad(?:uate)?|recruit(?:ment|ing)?)(?![a-z0-9])/i;

const SOCIAL_PRIMARY_RE =
  /社招|社会招聘|(?<![a-z0-9])(?:experienced|lateral)[\s_-]*hire(?![a-z0-9])/i;

const AUTUMN_PRIMARY_RE =
  /秋招|秋季(?:校招|校园招聘|补录|招聘|提前批)|秋招提前批|秋招补录|提前批|正式批|校招|校园招聘|应届(?:生|毕业)?|管培生|管理培训生|人才计划|星光计划|青藤计划|未来领袖|天才少年|20\d{2}届|(?<![a-z0-9])(?:campus|new[\s_-]*grad(?:uate)?|graduate[\s_-]*(?:program|trainee|engineer|hire|role))(?![a-z0-9])/i;

// URL & source signals.
const INTERN_URL_RE =
  /shixiseng\.com|(?:^|[/?&#=_-])(?:intern|internship|interns|shixi)(?:$|[/?&#=_-])/i;
const SPRING_URL_RE = /(?:春招|(?:^|[/?&#=_-])spring[-_]?campus(?:$|[/?&#=_-]))/i;
const CAMPUS_URL_RE =
  /(?:campus[-_]?recruitment|school[-_]?recruitment|\/campus(?:\/|$|\?)|\/school(?:\/|$|\?)|xiaozhao|校招|秋招)/i;
const SOCIAL_URL_RE = /(?:\/social[-_]?recruitment\/|\/social(?:\/|$|\?)|社招)/i;

// Full-time JDs routinely say "有大厂实习经历优先" or "毕业前可提前实习" — strip those
// requirement clauses before looking for explicit internship declarations in JD/email bodies.
const SECONDARY_INTERN_NOISE_RE =
  /(?:有|具备|具有|拥有|含|熟悉|至少|优先|要求|需要|提供|出具|开具|可提前|提前|曾有|相关|大厂|名企|企业|一段以上|半年以上|两段以上|具备相关)?[^\n。；;，,]{0,14}实习(?:经历|经验|背景|证明|机会|表现)|(?:毕业前|入职前|正式入职前)(?:可|能|需|建议)?(?:提前)?实习|转正后|实习期(?:内|间)?考核|试用期/g;

const SECONDARY_INTERN_STRONG_RE =
  /(?:招聘|职位|岗位|工作)(?:类型|性质|类别|批次)\s*[:：]\s*(?:[^\n，,。；;]{0,8})?实习|(?:招聘|面向)(?:对象|人群)\s*[:：]\s*(?:[^\n，,。；;]{0,16})?实习生|暑期实习(?:生|计划|招聘|岗)?|日常实习(?:生|计划|招聘|岗)?|寒假实习(?:生|计划|招聘|岗)?|转正实习(?:生|计划|招聘|岗)?|留用实习|实习生招聘|实习岗位|(?:每周(?:出勤|到岗|实习)|实习时长|连续实习|至少实习)\s*(?:不低于|不少于|满|可)?\s*[2-6]\s*(?:天|个月|周)|(?:日薪|实习薪资|实习补贴|实习津贴)\s*[:：]?\s*\d{2,4}\s*(?:元)?\s*\/\s*天|(?<![a-z0-9])(?:summer|winter|student|research)?\s*internship\s*(?:program|position|role|opportunity|offer)(?![a-z0-9])|(?<![a-z0-9])intern\s+(?:position|role|offer|interview)(?![a-z0-9])/i;

const SECONDARY_SPRING_STRONG_RE =
  /(?:招聘|职位|岗位)(?:类型|批次)\s*[:：]\s*(?:[^\n，,。；;]{0,8})?春招|春季校园招聘|春季校招|春招补录|春季补录/;

const SECONDARY_AUTUMN_STRONG_RE =
  /(?:招聘|职位|岗位)(?:类型|批次)\s*[:：]\s*(?:[^\n，,。；;]{0,8})?(?:秋招|校招)|秋季校园招聘|秋季校招|秋招提前批|秋招补录|(?:面向\s*)?20\d{2}\s*届(?:海内外)?(?:高校)?(?:应届)?毕业生|应届毕业生招聘|全职校招|校招正式批/;

const SECONDARY_SOCIAL_STRONG_RE =
  /(?:招聘|职位|岗位)(?:类型|性质|批次)\s*[:：]\s*(?:[^\n，,。；;]{0,8})?社招|社会招聘岗位/;

/**
 * Normalizes a stored or user-provided recruitmentType string to one of the 4 canonical
 * values (`秋招` | `实习` | `春招` | `社招`), or null when blank/unrecognized.
 * Legacy 「校招」 maps cleanly into 「秋招」.
 */
export function normalizeRecruitmentType(raw: string | null | undefined): RecruitmentType | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const lower = trimmed.toLowerCase();

  // Internship checked first so "校招实习" / "暑期实习" / "秋招转正实习" -> 实习.
  if (
    trimmed === "实习" ||
    lower === "intern" ||
    lower === "internship" ||
    /实习|见习|intern/i.test(trimmed)
  ) {
    return "实习";
  }
  if (trimmed === "春招" || lower === "spring" || /春招|春季/.test(trimmed)) {
    return "春招";
  }
  if (
    trimmed === "社招" ||
    lower === "social" ||
    lower === "experienced" ||
    /社招|社会招聘/.test(trimmed)
  ) {
    return "社招";
  }
  if (
    trimmed === "秋招" ||
    trimmed === "校招" ||
    lower === "autumn" ||
    lower === "campus" ||
    lower === "fulltime" ||
    /秋招|校招|校园招聘|提前批|补录|人才计划|应届|管培/.test(trimmed)
  ) {
    return "秋招";
  }
  return null;
}

/**
 * Detects recruitment track purely from available signals.
 * Returns null when no reliable signal is present (useful for mail disambiguation and
 * avoiding false cross-track rejections on generic emails).
 */
export function detectRecruitmentType(signal: RecruitmentTrackSignal): RecruitmentType | null {
  const explicit = normalizeRecruitmentType(signal.explicit);
  if (explicit) return explicit;

  const fromKind = normalizeRecruitmentType(signal.kind);
  if (fromKind) return fromKind;

  // 1. Primary signals: job title + email subject (highest precision)
  const primary = [signal.title, signal.emailSubject].filter(Boolean).join(" ").trim();
  if (primary) {
    if (INTERN_PRIMARY_RE.test(primary)) return "实习";
    if (SPRING_PRIMARY_RE.test(primary)) return "春招";
    if (SOCIAL_PRIMARY_RE.test(primary) && !AUTUMN_PRIMARY_RE.test(primary)) return "社招";
    if (AUTUMN_PRIMARY_RE.test(primary)) return "秋招";
  }

  // 2. URL + source / batch filename + company label
  const url = (signal.url ?? "").trim();
  const sourceText = [signal.source, signal.companyName].filter(Boolean).join(" ").trim();
  if (url && INTERN_URL_RE.test(url)) return "实习";
  if (sourceText && /实习|shixiseng/i.test(sourceText)) return "实习";
  if ((url && SPRING_URL_RE.test(url)) || (sourceText && SPRING_PRIMARY_RE.test(sourceText))) {
    return "春招";
  }
  if (url && CAMPUS_URL_RE.test(url)) return "秋招";
  if (sourceText && /秋招|校招|校园招聘/.test(sourceText)) return "秋招";

  // 3. Secondary text (JD / note / email body) after stripping "有实习经历优先" noise
  const secondaryRaw = [signal.jdText, signal.emailBody].filter(Boolean).join("\n").trim();
  if (secondaryRaw) {
    const cleaned = secondaryRaw.replace(SECONDARY_INTERN_NOISE_RE, " ");
    if (SECONDARY_INTERN_STRONG_RE.test(cleaned)) return "实习";
    if (SECONDARY_SPRING_STRONG_RE.test(cleaned)) return "春招";
    if (SECONDARY_AUTUMN_STRONG_RE.test(cleaned)) return "秋招";
    if (SECONDARY_SOCIAL_STRONG_RE.test(cleaned)) return "社招";
  }

  // 4. Weak URL fallback: social-recruitment URL when no campus/intern clue existed anywhere
  if ((url && SOCIAL_URL_RE.test(url)) || (sourceText && SOCIAL_PRIMARY_RE.test(sourceText))) {
    return "社招";
  }

  return null;
}

/**
 * Classifies a record into a guaranteed canonical track, falling back to `fallback`
 * (default `"秋招"`, matching 求职罗盘's campus-first baseline).
 */
export function resolveRecruitmentType(
  signal: RecruitmentTrackSignal,
  fallback: RecruitmentType = "秋招"
): RecruitmentType {
  return detectRecruitmentType(signal) ?? fallback;
}

/**
 * Resolves the display/filter track of an already-loaded record, honoring explicit
 * `recruitmentType` first and falling back to lightweight title/URL inference.
 */
export function effectiveRecruitmentType(
  stored: string | null | undefined,
  fallbackSignal?: Omit<RecruitmentTrackSignal, "explicit">
): RecruitmentType {
  const normalized = normalizeRecruitmentType(stored);
  if (normalized) return normalized;
  if (fallbackSignal) return resolveRecruitmentType(fallbackSignal, "秋招");
  return "秋招";
}

export function parseTrackFilter(raw: string | null | undefined): TrackFilter {
  if (!raw) return "all";
  const value = raw.trim().toLowerCase();
  if (value === "all" || value === "全部") return "all";
  if (value === "autumn" || value === "campus" || value === "秋招" || value === "校招") return "autumn";
  if (value === "intern" || value === "internship" || value === "实习") return "intern";
  if (value === "spring" || value === "春招") return "spring";
  if (value === "social" || value === "社招") return "social";
  return "all";
}

export function trackFilterToRecruitmentType(filter: TrackFilter): RecruitmentType | null {
  switch (filter) {
    case "autumn":
      return "秋招";
    case "intern":
      return "实习";
    case "spring":
      return "春招";
    case "social":
      return "社招";
    default:
      return null;
  }
}

export function recruitmentTypeToTrackFilter(type: RecruitmentType): Exclude<TrackFilter, "all"> {
  return RECRUITMENT_TYPE_META[type].filter;
}

export function matchesTrackFilter(
  type: RecruitmentType | string | null | undefined,
  filter: TrackFilter
): boolean {
  if (filter === "all") return true;
  const resolved = normalizeRecruitmentType(type) ?? "秋招";
  return recruitmentTypeToTrackFilter(resolved) === filter;
}

export type TrackCounts = Record<TrackFilter, number>;

export function countByTrack<T>(
  items: readonly T[],
  getType: (item: T) => RecruitmentType
): TrackCounts {
  const counts: TrackCounts = { all: items.length, autumn: 0, intern: 0, spring: 0, social: 0 };
  for (const item of items) {
    const key = recruitmentTypeToTrackFilter(getType(item));
    counts[key] += 1;
  }
  return counts;
}

export function filterByTrack<T>(
  items: readonly T[],
  filter: TrackFilter,
  getType: (item: T) => RecruitmentType
): T[] {
  if (filter === "all") return [...items];
  return items.filter((item) => matchesTrackFilter(getType(item), filter));
}

/**
 * Whether an email's detected track clearly contradicts an application record's track.
 * - If the email carries no track signal (`null`), never conflicts.
 * - `实习` conflicts with any full-time track (`秋招` / `春招` / `社招`) and vice versa.
 * - `社招` conflicts with `秋招` / `春招` / `实习`.
 * - `秋招` and `春招` conflict with each other when both are explicitly distinct.
 */
export function trackConflicts(
  signalTrack: RecruitmentType | null | undefined,
  recordTrack: RecruitmentType | string | null | undefined
): boolean {
  if (!signalTrack) return false;
  const rec = normalizeRecruitmentType(recordTrack);
  if (!rec) return false;
  return signalTrack !== rec;
}

/**
 * Formats a concise human-readable dual-track summary line for prompts/headers.
 */
export function formatTrackSummary(counts: TrackCounts): string {
  const parts: string[] = [];
  if (counts.autumn > 0) parts.push(`秋招 ${counts.autumn}`);
  if (counts.intern > 0) parts.push(`实习 ${counts.intern}`);
  if (counts.spring > 0) parts.push(`春招 ${counts.spring}`);
  if (counts.social > 0) parts.push(`社招 ${counts.social}`);
  return parts.join(" · ") || "暂无";
}
