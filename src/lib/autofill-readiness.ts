import { z } from "zod";
import {
  EXTRA_FIELDS,
  PERSONAL_FIELDS,
  SOCIAL_FIELDS,
  awardSchema,
  campusSchema,
  certificationSchema,
  educationSchema,
  experienceSchema,
  familyMemberSchema,
  languageSchema,
  paperSchema,
  parseApplicationProfile,
  projectSchema,
  skillSchema,
  type ApplicationProfile,
  type AwardRow,
  type CertificationRow,
  type EducationRow,
  type ExperienceRow,
  type LanguageRow,
  type PaperRow,
  type ProjectRow,
  type SkillRow,
} from "./application-profile";
import { atsFamilyFor, SAFE_CROSS_TENANT_REF, type StoredFieldMapping } from "./ats-family";
import { semanticMemoryLabel } from "./autofill-answer-scope";

// ============================================================================
// Shared validation & display helpers (pure, zero Node built-ins)
// ============================================================================

const SCALAR_REF_KEYS = Array.from(
  new Set<string>([
    "name",
    "phone",
    "email",
    "gender",
    "birthDate",
    "currentCity",
    "preferredCities",
    "country",
    "nationality",
    "recruitmentType",
    "acceptConvert",
    ...EXTRA_FIELDS.map((f) => f.key),
    ...PERSONAL_FIELDS.map((f) => f.key),
    ...SOCIAL_FIELDS.map((f) => f.key),
  ])
);

const ROW_REF_CATEGORIES_LIST = [
  "education",
  "experience",
  "project",
  "award",
  "campus",
  "skill",
  "language",
  "paper",
  "certification",
  "family",
] as const;
const ROW_REF_CATEGORIES = `(?:${ROW_REF_CATEGORIES_LIST.join("|")})`;

const ROW_REF_FIELD_LIST = Array.from(
  new Set<string>([
    ...Object.keys(educationSchema.shape),
    ...Object.keys(experienceSchema.shape),
    ...Object.keys(projectSchema.shape),
    ...Object.keys(awardSchema.shape),
    ...Object.keys(campusSchema.shape),
    ...Object.keys(skillSchema.shape),
    ...Object.keys(languageSchema.shape),
    ...Object.keys(paperSchema.shape),
    ...Object.keys(certificationSchema.shape),
    ...Object.keys(familyMemberSchema.shape),
    "range",
    "summary",
  ])
);
const ROW_REF_FIELDS = `(?:${ROW_REF_FIELD_LIST.join("|")})`;

export const PROFILE_REF_REGEX = new RegExp(
  `^(?:${SCALAR_REF_KEYS.join("|")}|custom:[^:]{1,120}|summary:${ROW_REF_CATEGORIES}(?::memory:[^:]+:[^:]+)?|row:${ROW_REF_CATEGORIES}:(?:memory:[^:]+:[^:]+|[^:]+):${ROW_REF_FIELDS})$`
);

/** Canonical profile slots safe for portable packs / multi-profile mapping sync (excludes custom:* and memory:* IDs). */
export const PORTABLE_MAPPING_REF_REGEX = new RegExp(
  `^(?:${SCALAR_REF_KEYS.join("|")}|summary:${ROW_REF_CATEGORIES}|row:${ROW_REF_CATEGORIES}:\\d+:${ROW_REF_FIELDS})$`
);

export const FORBIDDEN_MEMORY_LABEL_RE =
  /密码|验证码|口令|动态码|password|passcode|captcha|one.?time.?code|\botp\b|\bpin\b/i;

export const ATS_FAMILY_LABELS: Record<string, string> = {
  moka: "Moka",
  beisen: "北森",
  feishu: "飞书招聘",
  dayee: "大易",
  alibaba: "阿里招聘",
  tencent: "腾讯招聘",
  huawei: "华为招聘",
  meituan: "美团招聘",
  nowcoder: "牛客",
  shixiseng: "实习僧",
  "51job": "前程无忧",
  zhaopin: "智联招聘",
  liepin: "猎聘",
  lagou: "拉勾",
  workday: "Workday",
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  successfactors: "SuccessFactors",
};

const SCALAR_REF_LABELS: Record<string, string> = {
  name: "姓名",
  phone: "手机号",
  email: "联系邮箱",
  gender: "性别",
  birthDate: "出生日期",
  preferredCities: "意向城市",
  nationality: "国籍",
  recruitmentType: "招聘类型",
  acceptConvert: "是否接受转正",
  ...Object.fromEntries(EXTRA_FIELDS.map((f) => [f.key, f.label])),
  ...Object.fromEntries(PERSONAL_FIELDS.map((f) => [f.key, f.label])),
  ...Object.fromEntries(SOCIAL_FIELDS.map((f) => [f.key, f.label])),
};

const ROW_CATEGORY_LABELS: Record<string, string> = {
  education: "教育经历",
  experience: "实习/工作",
  project: "项目经历",
  award: "荣誉奖项",
  campus: "校园经历",
  skill: "专业技能",
  language: "语言成绩",
  paper: "学术成果",
  certification: "技能证书",
  family: "家庭成员",
};

const ROW_FIELD_LABELS: Record<string, string> = {
  school: "学校",
  major: "专业",
  department: "院系/部门",
  degree: "学历",
  gpa: "GPA",
  gpaScale: "绩点制",
  rank: "排名",
  majorCategory: "专业类别",
  studyMode: "学习方式",
  duration: "学制",
  degreeType: "学位类型",
  degreeStatus: "学位状态",
  isDirectPhd: "是否直博",
  isExchange: "是否交换生",
  overseasDuration: "海外时长",
  campusZone: "所在校区",
  advisor: "导师姓名",
  schoolCity: "学校城市",
  schoolRole: "校内职务",
  courses: "主修课程",
  start: "开始时间",
  end: "结束时间",
  company: "公司",
  role: "岗位/角色",
  location: "工作地点",
  industry: "所属行业",
  supervisor: "汇报对象",
  salary: "薪资",
  leaveReason: "离职原因",
  referenceName: "证明人姓名",
  referenceContact: "证明人联系方式",
  assessment: "业绩/评价",
  name: "名称",
  title: "题目/名称",
  type: "类型",
  journal: "期刊/公开号",
  academicLevel: "期刊/会议级别",
  patentNo: "专利号",
  isFirstOrCorresponding: "是否一作/通讯",
  publishDate: "发表时间",
  authorOrder: "作者顺序",
  number: "证书编号",
  expiryDate: "有效期至",
  description: "描述",
  responsibilities: "职责",
  outcome: "项目成果",
  link: "链接",
  teamSize: "团队规模",
  issuer: "颁发机构",
  level: "级别",
  category: "分类",
  date: "日期",
  language: "语种",
  score: "分数",
  proficiency: "熟练程度",
  listeningSpeaking: "听说能力",
  readingWriting: "读写能力",
  certificateName: "证书名称",
  relation: "关系",
  birthDate: "出生年月",
  politics: "政治面貌",
  employer: "工作单位",
  position: "职务",
  phone: "联系电话",
  range: "起止时间",
  summary: "整段摘要",
};

export function profileRefLabel(ref: string): string {
  if (!ref) return "未绑定";
  if (SCALAR_REF_LABELS[ref]) return SCALAR_REF_LABELS[ref];
  if (ref.startsWith("custom:")) return `自定义字段 · ${ref.slice(7)}`;
  if (ref.startsWith("summary:")) {
    const parts = ref.split(":");
    const cat = ROW_CATEGORY_LABELS[parts[1]] ?? parts[1];
    return `${cat}整段摘要`;
  }
  if (ref.startsWith("row:")) {
    const parts = ref.split(":");
    const cat = ROW_CATEGORY_LABELS[parts[1]] ?? parts[1];
    const field = ROW_FIELD_LABELS[parts[parts.length - 1]] ?? parts[parts.length - 1];
    const idxPart = parts[2];
    const num = /^\d+$/.test(idxPart) ? ` ${Number(idxPart) + 1}` : "";
    return `${cat}${num} · ${field}`;
  }
  return ref;
}

export function extractHostFromContext(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = String(raw).trim();
  if (!trimmed || trimmed.startsWith("job:v1:")) return null;
  if (trimmed.startsWith("ats:v1:")) return null;
  if (trimmed.startsWith("host:")) {
    const host = trimmed.slice(5).trim().toLowerCase().split("/")[0];
    return host || null;
  }
  const cleaned = trimmed.replace(/^(?:page|tenant):v2:/, "");
  try {
    return new URL(cleaned.includes("://") ? cleaned : `https://${cleaned}`).hostname.toLowerCase() || null;
  } catch {
    const m = /([a-z0-9.-]+\.[a-z]{2,})/i.exec(cleaned);
    return m ? m[1].toLowerCase() : null;
  }
}

export type ParsedMemoryScope = {
  scopeType: "cross" | "site" | "job";
  scopeLabel: string;
  host: string | null;
};

export function parseMemoryScope(contextKey: string | null | undefined): ParsedMemoryScope {
  if (!contextKey || !String(contextKey).trim()) {
    return { scopeType: "cross", scopeLabel: "跨公司通用", host: null };
  }
  const key = String(contextKey).trim();
  if (key.startsWith("job:v1:")) {
    return { scopeType: "job", scopeLabel: "仅该岗位", host: null };
  }
  const host = extractHostFromContext(key);
  if (host) {
    // Page / portal keys stay bound to that exact page or company portal — say so instead of
    // implying the whole domain (the matcher never widens them to the host).
    if (key.startsWith("page:v2:")) return { scopeType: "site", scopeLabel: `仅该网页 · ${host}`, host };
    if (key.startsWith("tenant:v2:")) return { scopeType: "site", scopeLabel: `仅该公司门户 · ${host}`, host };
    return { scopeType: "site", scopeLabel: `仅 ${host}`, host };
  }
  return { scopeType: "site", scopeLabel: "仅单厂生效", host: null };
}

export function normalizeRuleText(text: string): string {
  return String(text || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s：:*＊?？()（）【】[\]_\-—，,。.]+/g, "");
}

// ============================================================================
// Readiness Audit Engine
// ============================================================================

export type ReadinessCategoryId =
  | "identity"
  | "academics"
  | "experience"
  | "hot_extras"
  | "attachments";

export type ReadinessStatus = "ready" | "partial" | "missing";
export type ReadinessPriority = "critical" | "high" | "nice";
export type QuickFillInputKind = "text" | "select" | "date" | "number" | "textarea";

export type QuickFillFieldTarget =
  | "user.name"
  | "user.phone"
  | "user.contactEmail"
  | "user.gender"
  | "user.birthDate"
  | "user.school"
  | "user.graduationYear"
  | "user.skills"
  | "user.preferredCities"
  | "education.school"
  | "education.major"
  | "education.degree"
  | "education.gpa"
  | "education.start"
  | "education.end"
  | "extras.currentCity"
  | "extras.hometown"
  | "extras.politics"
  | "extras.rank"
  | "extras.english"
  | "extras.emergencyName"
  | "extras.emergencyRelation"
  | "extras.emergencyPhone"
  | "extras.availableFrom"
  | "extras.internshipDuration"
  | "extras.recruitmentType"
  | "extras.employmentStatus"
  | "extras.selfIntro"
  | "language.name"
  | "language.score"
  | "family.relation"
  | "family.name"
  | "family.employer"
  | "family.position"
  | "family.phone"
  | "award.name"
  | "award.level"
  | "award.date";

export type QuickFillFieldDescriptor = {
  target: QuickFillFieldTarget;
  label: string;
  inputKind: QuickFillInputKind;
  placeholder: string;
  currentValue: string;
  options?: string[];
  required?: boolean;
};

export type ReadinessQuickFill =
  | {
      mode: "inline";
      fields: QuickFillFieldDescriptor[];
      submitLabel?: string;
    }
  | {
      mode: "link";
      href: string;
      ctaLabel: string;
    };

export type ReadinessAuditItem = {
  id: string;
  category: ReadinessCategoryId;
  title: string;
  status: ReadinessStatus;
  priority: ReadinessPriority;
  weight: number;
  earnedWeight: number;
  atsExamples: string;
  currentSummary: string;
  tip: string;
  quickFill: ReadinessQuickFill;
};

export type ReadinessCategorySummary = {
  id: ReadinessCategoryId;
  label: string;
  shortLabel: string;
  score: number;
  readyCount: number;
  partialCount: number;
  missingCount: number;
  totalCount: number;
};

export type MissingAttachmentBadge = {
  id: string;
  role: "resume" | "photo" | "transcript" | "language";
  label: string;
  href: string;
  priority: ReadinessPriority;
};

export type AutofillReadinessReport = {
  score: number;
  grade: "excellent" | "good" | "fair" | "needs_work";
  gradeLabel: string;
  estimatedHitRate: number;
  potentialHitRate: number;
  hitRateTip: string;
  highPriorityGapCount: number;
  readyCount: number;
  partialCount: number;
  missingCount: number;
  totalItems: number;
  categories: ReadinessCategorySummary[];
  items: ReadinessAuditItem[];
  missingAttachments: MissingAttachmentBadge[];
};

export type ReadinessProfileInput = {
  name?: string | null;
  phone?: string | null;
  contactEmail?: string | null;
  email?: string | null;
  gender?: string | null;
  birthDate?: string | null;
  school?: string | null;
  targetTrack?: string | null;
  graduationYear?: number | string | null;
  skills?: string | null;
  preferredCities?: string | null;
  expectedSalaryMin?: number | null;
  applicationProfile?: unknown;
  // Optional direct structured overrides (convenient for tests/callers)
  education?: EducationRow[];
  experiences?: ExperienceRow[];
  projects?: ProjectRow[];
  awards?: AwardRow[];
  campus?: ApplicationProfile["campus"];
  profileSkills?: SkillRow[];
  languages?: LanguageRow[];
  papers?: PaperRow[];
  certifications?: CertificationRow[];
  family?: ApplicationProfile["family"];
  extras?: Record<string, string | null | undefined>;
  customFields?: ApplicationProfile["customFields"];
  pinnedAttachments?: Record<string, string | undefined>;
};

export type ReadinessAttachmentInput = {
  id?: string;
  name?: string | null;
  url?: string | null;
  category?: string | null;
  role?: string | null;
  applicationId?: string | null;
};

export type ReadinessResumeInput = {
  id?: string;
  name?: string | null;
  fileUrl?: string | null;
  isDefault?: boolean;
};

export type ReadinessMemoryInput = {
  id?: string;
  questionLabel: string;
  answer: string;
  kind?: string;
  contextKey?: string | null;
  confirmed?: boolean;
};

export type ReadinessMappingInput = {
  contextKey?: string;
  fieldKey: string;
  ref?: string;
  profileRef?: string;
  atsFamily?: string | null;
};

const CATEGORY_META: Array<{ id: ReadinessCategoryId; label: string; shortLabel: string }> = [
  { id: "identity", label: "基础身份与联系", shortLabel: "身份联系" },
  { id: "academics", label: "学术与硬指标", shortLabel: "学术指标" },
  { id: "experience", label: "经历完整度", shortLabel: "经历深度" },
  { id: "hot_extras", label: "大厂高频补充项", shortLabel: "高频卡壳" },
  { id: "attachments", label: "网申上传附件", shortLabel: "上传附件" },
];

const QUANTIFIED_IMPACT_RE =
  /\d+(?:\.\d+)?\s*(?:%|％|倍|万|千|亿|w(?:\b|\+)|k(?:\b|\+)|ms|s\b|小时|天|人|次|篇|项|名|元|家|台|条|\+)/i;

function cleanText(val: unknown): string {
  return typeof val === "string" ? val.trim() : typeof val === "number" && Number.isFinite(val) ? String(val) : "";
}

function meaningfulName(raw: unknown): string {
  const s = cleanText(raw);
  if (!s || s === "我" || s === "me@local") return "";
  return s;
}

function meaningfulEmail(contactEmail: unknown, fallbackEmail?: unknown): string {
  const pick = (v: unknown) => {
    const s = cleanText(v);
    if (!s || s.toLowerCase() === "me@local" || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) return "";
    return s;
  };
  return pick(contactEmail) || pick(fallbackEmail);
}

function inferAttachmentRolePure(att: ReadinessAttachmentInput): string | null {
  if (att.role && typeof att.role === "string") return att.role;
  // Exclude application-specific attachments without a library category
  if (att.applicationId && !att.category) return null;
  const cat = cleanText(att.category);
  const name = cleanText(att.name).toLowerCase();
  if (cat === "笔试资料" || cat === "面试资料") return null;
  if (cat === "证件照") return "photo";
  if (cat === "成绩单") return "transcript";
  if (cat === "英语证书") return "language";
  if (cat === "作品集") return "portfolio";
  if (cat === "在读证明") return "enrollment";
  if (/证件照|一寸照|二寸照|免冠照|个人照片|photo|avatar|headshot|portrait/i.test(name)) return "photo";
  if (/四六级|四级|六级|cet-?[46]|雅思|ielts|托福|toefl|英语/i.test(name)) return "language";
  if (/成绩单|成绩证明|transcript/i.test(name)) return "transcript";
  if (/在读证明|学籍证明|学籍认证|enrollment/i.test(name)) return "enrollment";
  if (/作品集|portfolio/i.test(name)) return "portfolio";
  if (cat === "证书") return "certificate";
  return null;
}

function findCrossMemoryAnswer(memories: ReadinessMemoryInput[], labels: string[]): string {
  const wanted = new Set(labels.map((l) => normalizeRuleText(l)));
  for (const row of memories) {
    if (row.confirmed === false) continue;
    if (row.contextKey) continue;
    const ans = cleanText(row.answer);
    if (!ans) continue;
    const rawNorm = normalizeRuleText(row.questionLabel);
    const semNorm = normalizeRuleText(semanticMemoryLabel(row.questionLabel));
    if (wanted.has(rawNorm) || wanted.has(semNorm)) return ans;
  }
  return "";
}

function statusEarnedWeight(status: ReadinessStatus, weight: number): number {
  if (status === "ready") return weight;
  if (status === "partial") return weight * 0.5;
  return 0;
}

function parseSkillTokens(raw: string): string[] {
  return raw
    .split(/[,，、;；/\n|]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * Pure, deterministic Top-20+ domestic & global ATS autofill readiness audit.
 * Evaluates 22 high-frequency checkpoints across 5 categories (total weight = 100).
 */
export function evaluateAutofillReadiness(
  profileInput: ReadinessProfileInput | null | undefined,
  attachments: ReadinessAttachmentInput[] = [],
  resumes: ReadinessResumeInput[] = [],
  memories: ReadinessMemoryInput[] = [],
  mappings: ReadinessMappingInput[] = []
): AutofillReadinessReport {
  const input = profileInput ?? {};
  const parsedApp = parseApplicationProfile(input.applicationProfile);

  const education = input.education ?? parsedApp.education ?? [];
  const experiences = input.experiences ?? parsedApp.experiences ?? [];
  const projects = input.projects ?? parsedApp.projects ?? [];
  const awards = input.awards ?? parsedApp.awards ?? [];
  const profileSkills = input.profileSkills ?? parsedApp.skills ?? [];
  const languages = input.languages ?? parsedApp.languages ?? [];
  const papers = input.papers ?? parsedApp.papers ?? [];
  const certifications = input.certifications ?? parsedApp.certifications ?? [];
  const family = input.family ?? parsedApp.family ?? [];
  const extras: Record<string, string> = {
    ...parsedApp.extras,
    ...Object.fromEntries(
      Object.entries(input.extras ?? {})
        .filter(([, v]) => typeof v === "string")
        .map(([k, v]) => [k, String(v).trim()])
    ),
  };

  const name = meaningfulName(input.name);
  const phone = cleanText(input.phone);
  const contactEmail = meaningfulEmail(input.contactEmail, input.email);
  const gender = cleanText(input.gender);
  const birthDate = cleanText(input.birthDate);
  const gradYear = cleanText(input.graduationYear);
  const userSchool = cleanText(input.school);
  const userSkillsRaw = cleanText(input.skills);
  const preferredCities = cleanText(input.preferredCities) || findCrossMemoryAnswer(memories, ["期望城市", "意向城市"]);

  const primaryEdu = education[0];
  const primarySchool = cleanText(primaryEdu?.school) || userSchool;
  const primaryMajor = cleanText(primaryEdu?.major);
  const primaryDegree = cleanText(primaryEdu?.degree);
  const primaryGpa = cleanText(primaryEdu?.gpa);
  const primaryEduEndYear = cleanText(primaryEdu?.end).match(/\b(19|20)\d{2}\b/)?.[0] || "";
  const effectiveGradYear = gradYear || primaryEduEndYear;

  const currentCity = cleanText(extras.currentCity) || findCrossMemoryAnswer(memories, ["现居城市"]);
  const hometown = cleanText(extras.hometown) || cleanText(extras.householdPlace) || findCrossMemoryAnswer(memories, ["籍贯", "户口所在地"]);
  const politics = cleanText(extras.politics) || findCrossMemoryAnswer(memories, ["政治面貌"]);
  const rank = cleanText(extras.rank) || findCrossMemoryAnswer(memories, ["成绩排名"]);
  const flatEnglish = cleanText(extras.english) || findCrossMemoryAnswer(memories, ["英语水平"]);
  const emergencyName = cleanText(extras.emergencyName);
  const emergencyRelation = cleanText(extras.emergencyRelation);
  const emergencyPhone = cleanText(extras.emergencyPhone);
  const availableFrom = cleanText(extras.availableFrom) || cleanText(extras.noticePeriod) || findCrossMemoryAnswer(memories, ["最早到岗时间"]);
  const internshipDuration = cleanText(extras.internshipDuration) || findCrossMemoryAnswer(memories, ["实习时长"]);
  const recruitmentType =
    cleanText(extras.recruitmentType) ||
    findCrossMemoryAnswer(memories, ["招聘类型", "求职类型", "应聘类型"]);
  const employmentStatus = cleanText(extras.employmentStatus) || findCrossMemoryAnswer(memories, ["目前状态"]);
  const selfIntro = cleanText(extras.selfIntro) || findCrossMemoryAnswer(memories, ["自我评价", "个人优势"]);

  const items: ReadinessAuditItem[] = [];
  const pushItem = (
    item: Omit<ReadinessAuditItem, "earnedWeight">
  ) => {
    items.push({
      ...item,
      earnedWeight: statusEarnedWeight(item.status, item.weight),
    });
  };

  // ---------------- Category 1: 基础身份与联系 (5 items, weight 24) ----------------
  {
    const filled = [name, phone, contactEmail].filter(Boolean).length;
    const status: ReadinessStatus = filled === 3 ? "ready" : filled > 0 ? "partial" : "missing";
    const missingBits = [
      !name && "姓名",
      !phone && "手机号",
      !contactEmail && "联系邮箱",
    ].filter(Boolean);
    pushItem({
      id: "basic_contact",
      category: "identity",
      title: "姓名、手机号与联系邮箱",
      status,
      priority: "critical",
      weight: 8,
      atsExamples: "全平台网申必填（字节 / 腾讯 / 阿里 / 北森 / Moka / Workday）",
      currentSummary: filled === 3 ? `${name} · ${phone} · ${contactEmail}` : filled > 0 ? `缺少：${missingBits.join("、")}` : "尚未填写基础联系信息",
      tip: status === "ready" ? "三项核心联系方式已就绪" : `补全${missingBits.join("、")}，避免每家公司重复手输`,
      quickFill: {
        mode: "inline",
        fields: [
          { target: "user.name", label: "真实姓名", inputKind: "text", placeholder: "如 张明", currentValue: name, required: true },
          { target: "user.phone", label: "手机号", inputKind: "text", placeholder: "11 位手机号", currentValue: phone, required: true },
          { target: "user.contactEmail", label: "联系邮箱", inputKind: "text", placeholder: "如 name@example.com", currentValue: contactEmail, required: true },
        ],
      },
    });
  }

  {
    const filled = [gender, birthDate].filter(Boolean).length;
    const status: ReadinessStatus = filled === 2 ? "ready" : filled === 1 ? "partial" : "missing";
    pushItem({
      id: "gender_birthdate",
      category: "identity",
      title: "性别与出生日期",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "北森 / Moka / 央国企 / 银行 / 51job 高频必填",
      currentSummary: filled === 2 ? `${gender} · ${birthDate}` : filled === 1 ? `已填 ${gender || birthDate}，还缺一项` : "未填写",
      tip: status === "ready" ? "性别与出生日期已就绪" : "补齐性别与出生日期（YYYY-MM-DD），减少下拉框和日期选择器中断",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "user.gender", label: "性别", inputKind: "select", placeholder: "请选择", currentValue: gender, options: ["男", "女"] },
          { target: "user.birthDate", label: "出生日期", inputKind: "date", placeholder: "YYYY-MM-DD", currentValue: birthDate },
        ],
      },
    });
  }

  {
    const filled = [currentCity, hometown].filter(Boolean).length;
    const status: ReadinessStatus = filled === 2 ? "ready" : filled === 1 ? "partial" : "missing";
    pushItem({
      id: "city_hometown",
      category: "identity",
      title: "现居城市与籍贯",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "央国企 / 银行 / 北森 / 大厂基础信息页高频",
      currentSummary: filled === 2 ? `现居 ${currentCity} · 籍贯 ${hometown}` : filled === 1 ? `已填 ${currentCity || hometown}` : "未填写",
      tip: status === "ready" ? "现居地与籍贯已就绪" : "建议按「省 市」填写籍贯（如 江苏南京），省市级联下拉匹配更准",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "extras.currentCity", label: "现居城市", inputKind: "text", placeholder: "如 上海", currentValue: currentCity },
          { target: "extras.hometown", label: "籍贯", inputKind: "text", placeholder: "如 江苏 南京", currentValue: hometown },
        ],
      },
    });
  }

  {
    const status: ReadinessStatus = politics ? "ready" : "missing";
    pushItem({
      id: "politics",
      category: "identity",
      title: "政治面貌",
      status,
      priority: "critical",
      weight: 4,
      atsExamples: "央国企 / 银行 / 运营商 / 研究院 / 北森几乎必填",
      currentSummary: politics || "未填写",
      tip: status === "ready" ? `当前：${politics}` : "国企、银行与大量北森校招表单将政治面貌设为红色必填项",
      quickFill: {
        mode: "inline",
        fields: [
          {
            target: "extras.politics",
            label: "政治面貌",
            inputKind: "select",
            placeholder: "请选择政治面貌",
            currentValue: politics,
            options: ["中共党员", "中共预备党员", "共青团员", "群众", "民主党派"],
          },
        ],
      },
    });
  }

  {
    const filled = [primaryDegree, effectiveGradYear].filter(Boolean).length;
    const status: ReadinessStatus = filled === 2 ? "ready" : filled === 1 ? "partial" : "missing";
    pushItem({
      id: "degree_graduation",
      category: "identity",
      title: "最高学历与毕业年份",
      status,
      priority: "critical",
      weight: 4,
      atsExamples: "全平台校招届别筛选必填（字节 / 华为 / 腾讯 / Moka）",
      currentSummary: filled === 2 ? `${primaryDegree} · ${effectiveGradYear}届` : filled === 1 ? `已填 ${primaryDegree || `${effectiveGradYear}届`}` : "未填写",
      tip: status === "ready" ? "学历与毕业届别已就绪" : "校招系统常用最高学历与毕业年份判断应届身份，建议补全",
      quickFill: {
        mode: "inline",
        fields: [
          {
            target: "education.degree",
            label: "最高学历",
            inputKind: "select",
            placeholder: "请选择",
            currentValue: primaryDegree,
            options: ["本科", "硕士", "博士", "大专"],
          },
          { target: "user.graduationYear", label: "毕业年份", inputKind: "number", placeholder: "如 2026", currentValue: effectiveGradYear },
        ],
      },
    });
  }

  // ---------------- Category 2: 学术与硬指标 (4 items, weight 20) ----------------
  {
    const filled = [primarySchool, primaryMajor].filter(Boolean).length;
    const status: ReadinessStatus = filled === 2 ? "ready" : filled === 1 ? "partial" : "missing";
    pushItem({
      id: "school_major",
      category: "academics",
      title: "毕业院校与所学专业",
      status,
      priority: "critical",
      weight: 6,
      atsExamples: "全平台必填（国内校招 + 外企 Workday / Greenhouse）",
      currentSummary: filled === 2 ? `${primarySchool} · ${primaryMajor}` : filled === 1 ? `已填 ${primarySchool || primaryMajor}` : "未填写",
      tip: status === "ready" ? "院校与专业已就绪" : "填写规范全称（如「南京大学」「计算机科学与技术」），方便学校下拉自动联想",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "education.school", label: "毕业院校", inputKind: "text", placeholder: "如 东南大学", currentValue: primarySchool, required: true },
          { target: "education.major", label: "所学专业", inputKind: "text", placeholder: "如 计算机科学与技术", currentValue: primaryMajor, required: true },
        ],
      },
    });
  }

  {
    const filled = [primaryGpa, rank].filter(Boolean).length;
    const status: ReadinessStatus = filled === 2 ? "ready" : filled === 1 ? "partial" : "missing";
    pushItem({
      id: "gpa_rank",
      category: "academics",
      title: "GPA 与成绩排名",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "华为 / 腾讯 / 银行 / 央国企 / 研究院高频",
      currentSummary: filled === 2 ? `GPA ${primaryGpa} · 排名 ${rank}` : filled === 1 ? (primaryGpa ? `GPA ${primaryGpa}（缺排名）` : `排名 ${rank}（缺 GPA）`) : "未填写",
      tip: status === "ready" ? "GPA 与排名已就绪" : "大厂与国企网申常同时询问绩点（如 3.8/4.0）和专业排名（如 前 10%）",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "education.gpa", label: "GPA / 绩点", inputKind: "text", placeholder: "如 3.85/4.0", currentValue: primaryGpa },
          { target: "extras.rank", label: "成绩排名", inputKind: "text", placeholder: "如 前 10% 或 5/120", currentValue: rank },
        ],
      },
    });
  }

  {
    const structuredWithScore = languages.filter((l) => cleanText(l.name) && cleanText(l.score));
    const structuredNameOnly = languages.filter((l) => cleanText(l.name) && !cleanText(l.score));
    const status: ReadinessStatus =
      structuredWithScore.length > 0
        ? "ready"
        : structuredNameOnly.length > 0 || Boolean(flatEnglish)
          ? "partial"
          : "missing";
    const firstLang = structuredWithScore[0] ?? structuredNameOnly[0];
    pushItem({
      id: "english_score",
      category: "academics",
      title: "英语等级与具体分数（拆分友好）",
      status,
      priority: "critical",
      weight: 6,
      atsExamples: "北森 / 银行 / 央国企 / 华为 / 字节高频（常拆成等级 + 分数两栏）",
      currentSummary:
        structuredWithScore.length > 0
          ? structuredWithScore.map((l) => `${l.name} ${l.score}`).join(" / ")
          : firstLang
            ? `${firstLang.name}（缺少具体分数）`
            : flatEnglish
              ? `仅文本「${flatEnglish}」（未拆分为结构化等级+分数）`
              : "未填写英语等级与分数",
      tip:
        status === "ready"
          ? "已结构化拆分等级与分数，适配单框和双框表单"
          : "北森、银行和国企常将「外语等级（如 CET-6）」与「具体分数（如 580）」拆成两栏，结构化保存后命中率更高",
      quickFill: {
        mode: "inline",
        fields: [
          {
            target: "language.name",
            label: "考试 / 等级",
            inputKind: "select",
            placeholder: "如 CET-6",
            currentValue: cleanText(firstLang?.name),
            options: ["CET-6", "CET-4", "雅思", "托福", "TEM-8", "TEM-4", "GRE"],
          },
          { target: "language.score", label: "具体分数", inputKind: "text", placeholder: "如 580 或 7.0", currentValue: cleanText(firstLang?.score) },
        ],
      },
    });
  }

  {
    const structuredSkillCount = profileSkills.filter((s) => cleanText(s.name)).length;
    const structuredCertCount = certifications.filter((c) => cleanText(c.name)).length;
    const textSkillTokens = parseSkillTokens(userSkillsRaw);
    const totalSkillCount = Math.max(structuredSkillCount, textSkillTokens.length);
    const effectiveSkillAndCertCount = totalSkillCount + structuredCertCount;
    const status: ReadinessStatus = effectiveSkillAndCertCount >= 3 ? "ready" : effectiveSkillAndCertCount >= 1 ? "partial" : "missing";
    const displaySkills = structuredSkillCount > 0
      ? profileSkills.filter((s) => cleanText(s.name)).map((s) => s.name).slice(0, 5).join("、")
      : textSkillTokens.slice(0, 5).join("、");
    const certNote = structuredCertCount > 0 ? ` · 证书 ${structuredCertCount} 项` : "";
    const summaryText = totalSkillCount > 0
      ? `${displaySkills}${totalSkillCount > 5 ? ` 等 ${totalSkillCount} 项` : ""}${certNote}`
      : structuredCertCount > 0
        ? `已维护 ${structuredCertCount} 项资格/技能证书（${certifications.filter((c) => cleanText(c.name)).slice(0, 2).map((c) => c.name).join("、")}）`
        : "未填写技能标签";
    pushItem({
      id: "skills_tags",
      category: "academics",
      title: "专业技能标签与资格证书",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "Moka / 飞书招聘 / Workday / 北森技能与证书栏",
      currentSummary: summaryText,
      tip:
        status === "ready"
          ? `已维护 ${totalSkillCount} 项核心技能${structuredCertCount > 0 ? `、${structuredCertCount} 项结构化证书` : ""}`
          : "建议填写至少 3 个核心技能标签（或在网申资料补充结构化资格/技能证书），提升自动匹配率",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "user.skills", label: "核心技能（逗号分隔）", inputKind: "text", placeholder: "如 Python, SQL, PyTorch, React", currentValue: userSkillsRaw || displaySkills },
        ],
      },
    });
  }

  // ---------------- Category 3: 经历完整度 (3 items, weight 18) ----------------
  {
    const nonEmptyEdu = education.filter((e) => cleanText(e.school) || cleanText(e.major));
    const completeEdu = nonEmptyEdu.filter(
      (e) => cleanText(e.school) && cleanText(e.major) && cleanText(e.degree) && cleanText(e.start) && cleanText(e.end)
    );
    const status: ReadinessStatus =
      nonEmptyEdu.length === 0 ? "missing" : completeEdu.length === nonEmptyEdu.length ? "ready" : "partial";
    pushItem({
      id: "education_completeness",
      category: "experience",
      title: "教育经历完整度（起止时间 / 学位）",
      status,
      priority: "critical",
      weight: 6,
      atsExamples: "所有校招网申必填（严格校验入学与毕业年月）",
      currentSummary:
        nonEmptyEdu.length === 0
          ? "暂无结构化教育经历"
          : `${nonEmptyEdu.length} 段教育经历（完整 ${completeEdu.length}/${nonEmptyEdu.length}）`,
      tip:
        status === "ready"
          ? "教育经历的学校、专业、学历与起止时间均完整"
          : "补齐入学时间与毕业时间（如 2022-09 至 2026-06），避免日期必填校验失败",
      quickFill:
        status === "ready"
          ? { mode: "link", href: "#application-profile", ctaLabel: "维护教育经历" }
          : {
              mode: "inline",
              fields: [
                { target: "education.school", label: "学校", inputKind: "text", placeholder: "如 东南大学", currentValue: primarySchool },
                { target: "education.major", label: "专业", inputKind: "text", placeholder: "如 软件工程", currentValue: primaryMajor },
                { target: "education.start", label: "入学年月", inputKind: "text", placeholder: "如 2022-09", currentValue: cleanText(primaryEdu?.start) },
                { target: "education.end", label: "毕业年月", inputKind: "text", placeholder: "如 2026-06", currentValue: cleanText(primaryEdu?.end) },
              ],
            },
    });
  }

  {
    const expRows = experiences.filter((x) => cleanText(x.company) || cleanText(x.role) || cleanText(x.description));
    const projRows = projects.filter((p) => cleanText(p.name) || cleanText(p.description) || cleanText(p.responsibilities));
    const totalRows = expRows.length + projRows.length;
    const allTexts = [
      ...expRows.map((x) => ({ start: cleanText(x.start), end: cleanText(x.end), text: cleanText(x.description) })),
      ...projRows.map((p) => ({ start: cleanText(p.start), end: cleanText(p.end), text: `${cleanText(p.description)} ${cleanText(p.responsibilities)}`.trim() })),
    ];
    const hasDates = allTexts.some((r) => Boolean(r.start && r.end));
    const hasRichText = allTexts.some((r) => r.text.length >= 40);
    const hasQuantified = allTexts.some((r) => QUANTIFIED_IMPACT_RE.test(r.text));
    const status: ReadinessStatus =
      totalRows === 0 ? "missing" : hasDates && hasRichText && hasQuantified ? "ready" : "partial";
    const missingHints = [
      !hasDates && "起止时间",
      !hasRichText && "40字以上职责描述",
      !hasQuantified && "量化成果指标（如提升 20%）",
    ].filter(Boolean);
    pushItem({
      id: "work_project_depth",
      category: "experience",
      title: "实习 / 项目经历完整度与量化成果",
      status,
      priority: "critical",
      weight: 8,
      atsExamples: "字节 / 腾讯 / 阿里 / 外企 Workday / 飞书招聘核心考核区",
      currentSummary:
        totalRows === 0
          ? "暂无结构化实习或项目经历"
          : `实习 ${expRows.length} 段 · 项目 ${projRows.length} 段${missingHints.length ? `（缺${missingHints.join("、")}）` : "（含时间与量化成果）"}`,
      tip:
        status === "ready"
          ? "经历包含起止时间、详实职责描述与量化成果，自动填表与 AI 开放题质量均最优"
          : totalRows === 0
            ? "可在下方「网申资料」一键从简历自动提取实习与项目经历"
            : `建议补充${missingHints.join("、")}，避免大厂网申字数不足或缺少亮点`,
      quickFill: {
        mode: "link",
        href: "#application-profile",
        ctaLabel: totalRows === 0 ? "从简历提取 / 添加经历" : "完善经历明细",
      },
    });
  }

  {
    const nonEmptyAwards = awards.filter((a) => cleanText(a.name));
    const completeAwards = nonEmptyAwards.filter((a) => cleanText(a.level) || cleanText(a.date));
    const nonEmptyPapers = papers.filter((p) => cleanText(p.title));
    const completePapers = nonEmptyPapers.filter((p) => cleanText(p.journal) || cleanText(p.publishDate) || cleanText(p.type));
    const totalItemsCount = nonEmptyAwards.length + nonEmptyPapers.length;
    const status: ReadinessStatus =
      totalItemsCount === 0
        ? "missing"
        : completeAwards.length > 0 || completePapers.length > 0
          ? "ready"
          : "partial";
    const summaryParts: string[] = [];
    if (nonEmptyAwards.length > 0) summaryParts.push(`奖项 ${nonEmptyAwards.length} 项（如 ${nonEmptyAwards[0].name}）`);
    if (nonEmptyPapers.length > 0) summaryParts.push(`学术成果 ${nonEmptyPapers.length} 项（如 ${nonEmptyPapers[0].title}）`);
    pushItem({
      id: "awards_honors",
      category: "experience",
      title: "荣誉奖项 / 学术成果（论文与专利）",
      status,
      priority: "nice",
      weight: 4,
      atsExamples: "校招 / 央国企 / 华为 / 研究所 / 北森高频加分栏",
      currentSummary: summaryParts.length > 0 ? summaryParts.join(" · ") : "暂无荣誉奖项或学术成果",
      tip: status === "ready" ? "荣誉奖项或学术成果已结构化录入" : "录入 1-3 项代表性奖学金、竞赛奖项，或在网申资料补充学术论文/专利条目",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "award.name", label: "奖项名称", inputKind: "text", placeholder: "如 国家奖学金 / ACM 区域赛银牌", currentValue: cleanText(nonEmptyAwards[0]?.name) },
          { target: "award.level", label: "级别", inputKind: "select", placeholder: "请选择", currentValue: cleanText(nonEmptyAwards[0]?.level), options: ["国家级", "省级", "市级", "校级", "院级"] },
          { target: "award.date", label: "获奖年月", inputKind: "text", placeholder: "如 2024-10", currentValue: cleanText(nonEmptyAwards[0]?.date) },
        ],
        submitLabel: "添加奖项",
      },
    });
  }

  // ---------------- Category 4: 大厂高频补充项（最容易卡壳项） (6 items, weight 24) ----------------
  {
    const filled = [emergencyName, emergencyRelation, emergencyPhone].filter(Boolean).length;
    const status: ReadinessStatus = filled === 3 ? "ready" : filled > 0 ? "partial" : "missing";
    pushItem({
      id: "emergency_contact",
      category: "hot_extras",
      title: "紧急联系人（姓名 + 关系 + 电话）",
      status,
      priority: "critical",
      weight: 5,
      atsExamples: "央国企 / 银行 / 北森 / 大易 / 华为 / 美团最高频卡壳项",
      currentSummary:
        filled === 3
          ? `${emergencyName}（${emergencyRelation}）· ${emergencyPhone}`
          : filled > 0
            ? `已填 ${filled}/3 项`
            : "尚未填写（仅存本机，绝不发给 AI）",
      tip: status === "ready" ? "紧急联系人三项已就绪（本地加密/隔离存储）" : "很多大厂与国企要求完整填写紧急联系人姓名、关系和电话，提前补齐可一次通过",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "extras.emergencyName", label: "联系人姓名", inputKind: "text", placeholder: "如 张建国", currentValue: emergencyName },
          { target: "extras.emergencyRelation", label: "与本人关系", inputKind: "select", placeholder: "请选择", currentValue: emergencyRelation, options: ["父亲", "母亲", "配偶", "兄弟姐妹", "其他亲属"] },
          { target: "extras.emergencyPhone", label: "联系电话", inputKind: "text", placeholder: "11 位手机号", currentValue: emergencyPhone },
        ],
      },
    });
  }

  {
    const nonEmptyFamily = family.filter((m) => cleanText(m.name) || cleanText(m.relation));
    const completeFamily = nonEmptyFamily.filter(
      (m) => cleanText(m.relation) && cleanText(m.name) && (cleanText(m.employer) || cleanText(m.phone) || cleanText(m.position))
    );
    const status: ReadinessStatus =
      completeFamily.length > 0 ? "ready" : nonEmptyFamily.length > 0 ? "partial" : "missing";
    const firstFam = nonEmptyFamily[0];
    pushItem({
      id: "family_members",
      category: "hot_extras",
      title: "家庭成员信息",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "央国企 / 五大行 / 运营商 / 研究院几乎必填（最易卡壳）",
      currentSummary:
        completeFamily.length > 0
          ? `已录入 ${completeFamily.length} 位家庭成员`
          : nonEmptyFamily.length > 0
            ? "已填部分信息，建议补充工作单位或联系电话"
            : "尚未录入（投央国企/银行强烈建议填写）",
      tip: status === "ready" ? "家庭成员结构化记录已就绪" : "央国企与银行网申普遍强制填写至少 1 位直系亲属（称谓、姓名、单位、职务）",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "family.relation", label: "称谓/关系", inputKind: "select", placeholder: "请选择", currentValue: cleanText(firstFam?.relation), options: ["父亲", "母亲", "配偶", "兄弟", "姐妹"] },
          { target: "family.name", label: "姓名", inputKind: "text", placeholder: "成员姓名", currentValue: cleanText(firstFam?.name) },
          { target: "family.employer", label: "工作单位", inputKind: "text", placeholder: "单位名称 / 个体 / 退休", currentValue: cleanText(firstFam?.employer) },
          { target: "family.position", label: "职务", inputKind: "text", placeholder: "如 职员 / 工程师", currentValue: cleanText(firstFam?.position) },
          { target: "family.phone", label: "联系电话（选填）", inputKind: "text", placeholder: "手机号", currentValue: cleanText(firstFam?.phone) },
        ],
        submitLabel: "保存成员",
      },
    });
  }

  {
    const status: ReadinessStatus = preferredCities ? "ready" : "missing";
    pushItem({
      id: "preferred_cities",
      category: "hot_extras",
      title: "意向工作城市",
      status,
      priority: "critical",
      weight: 4,
      atsExamples: "全平台网申必填（字节 / 腾讯 / 阿里 / 美团 / 北森 / Moka）",
      currentSummary: preferredCities || "未填写",
      tip: status === "ready" ? `当前意向：${preferredCities}` : "填写 1-3 个优先工作城市（如 上海、杭州、深圳），多选框将按顺位自动勾选",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "user.preferredCities", label: "意向城市", inputKind: "text", placeholder: "如 北京、上海、深圳", currentValue: preferredCities },
        ],
      },
    });
  }

  {
    const hasAvail = Boolean(availableFrom);
    const hasDur = Boolean(internshipDuration || cleanText(extras.noticePeriod));
    const status: ReadinessStatus = hasAvail && hasDur ? "ready" : hasAvail || hasDur ? "partial" : "missing";
    pushItem({
      id: "availability_duration",
      category: "hot_extras",
      title: "期望到岗时间 / 可实习时长",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "字节 / 腾讯 / 小红书 / 美团 / 外企实习与校招高频",
      currentSummary:
        hasAvail && hasDur
          ? `${availableFrom} · ${internshipDuration || extras.noticePeriod}`
          : availableFrom || internshipDuration || "未填写",
      tip: status === "ready" ? "到岗与实习周期已就绪" : "实习与暑期转正表单几乎必问最早到岗时间与可持续实习时长",
      quickFill: {
        mode: "inline",
        fields: [
          { target: "extras.availableFrom", label: "最早到岗时间", inputKind: "text", placeholder: "如 2026-07 或 随时到岗", currentValue: availableFrom },
          { target: "extras.internshipDuration", label: "可实习时长 / 到岗周期", inputKind: "text", placeholder: "如 6个月，每周5天", currentValue: internshipDuration },
        ],
      },
    });
  }

  {
    const status: ReadinessStatus = recruitmentType ? "ready" : employmentStatus ? "partial" : "missing";
    pushItem({
      id: "recruitment_type_pref",
      category: "hot_extras",
      title: "招聘类型偏好（秋招 / 实习 / 春招 / 社招）",
      status,
      priority: "high",
      weight: 3,
      atsExamples: "Moka / 北森 / 飞书招聘 / 腾讯 / 字节类型筛选必选",
      currentSummary: recruitmentType ? `${recruitmentType}${employmentStatus ? ` · ${employmentStatus}` : ""}` : employmentStatus ? `仅填目前状态：${employmentStatus}` : "未设置",
      tip: status === "ready" ? `主攻通道：${recruitmentType}` : "明确主投招聘类型与当前在职/在校状态，自动匹配下拉选项更准确",
      quickFill: {
        mode: "inline",
        fields: [
          {
            target: "extras.recruitmentType",
            label: "招聘类型",
            inputKind: "select",
            placeholder: "请选择",
            currentValue: recruitmentType,
            options: ["秋招", "实习", "春招", "社招"],
          },
          {
            target: "extras.employmentStatus",
            label: "目前状态",
            inputKind: "select",
            placeholder: "请选择",
            currentValue: employmentStatus,
            options: ["应届毕业生", "在校生", "在职", "离职"],
          },
        ],
      },
    });
  }

  {
    const status: ReadinessStatus =
      selfIntro.length >= 40 ? "ready" : selfIntro.length > 0 ? "partial" : "missing";
    pushItem({
      id: "self_intro",
      category: "hot_extras",
      title: "个人亮点 / 自我评价",
      status,
      priority: "high",
      weight: 4,
      atsExamples: "北森 / Moka / 央国企 / 银行 / 大易高频长文本必填",
      currentSummary:
        selfIntro.length >= 40
          ? `已准备 ${selfIntro.length} 字个人亮点`
          : selfIntro.length > 0
            ? `仅 ${selfIntro.length} 字（建议 80-200 字）`
            : "未填写",
      tip: status === "ready" ? "自我评价字数充足，可直接复用到各大厂自我介绍框" : "准备一段 80-200 字结构化个人亮点（背景+核心能力+代表成果），避免每次现场憋字",
      quickFill: {
        mode: "inline",
        fields: [
          {
            target: "extras.selfIntro",
            label: "自我评价 / 个人亮点",
            inputKind: "textarea",
            placeholder: "3-5 句话：学历背景 + 核心技能 + 量化成果 + 求职优势",
            currentValue: selfIntro,
          },
        ],
      },
    });
  }

  // ---------------- Category 5: 网申上传附件 (4 items, weight 14) ----------------
  const missingAttachments: MissingAttachmentBadge[] = [];

  {
    const withFile = resumes.filter((r) => Boolean(cleanText(r.fileUrl)));
    const status: ReadinessStatus = withFile.length > 0 ? "ready" : resumes.length > 0 ? "partial" : "missing";
    if (status !== "ready") {
      missingAttachments.push({
        id: "attachment_resume",
        role: "resume",
        label: "主简历 PDF",
        href: "/resumes",
        priority: "critical",
      });
    }
    pushItem({
      id: "attachment_resume",
      category: "attachments",
      title: "主简历 PDF",
      status,
      priority: "critical",
      weight: 5,
      atsExamples: "全平台网申必备（自动解析 + 附件上传）",
      currentSummary:
        withFile.length > 0
          ? `已就绪 ${withFile.length} 份简历文件（默认：${cleanText(withFile[0].name) || "未命名简历"}）`
          : "尚未上传可用 PDF 简历",
      tip: status === "ready" ? "默认简历 PDF 已可一键自动上传" : "前往「简历管理」上传 PDF 版简历，开启全自动上传与解析",
      quickFill: { mode: "link", href: "/resumes", ctaLabel: "去上传简历" },
    });
  }

  const resolvedRoles = new Map<string, string>();
  for (const att of attachments) {
    const role = inferAttachmentRolePure(att);
    if (role && !resolvedRoles.has(role)) {
      resolvedRoles.set(role, cleanText(att.name) || role);
    }
  }

  const attachmentSpecs: Array<{
    id: string;
    role: "photo" | "transcript" | "language";
    title: string;
    priority: ReadinessPriority;
    weight: number;
    atsExamples: string;
    tip: string;
  }> = [
    {
      id: "attachment_photo",
      role: "photo",
      title: "证件照（photo）",
      priority: "critical",
      weight: 3,
      atsExamples: "央国企 / 银行 / 北森 / 华为 / 大易高频照片框",
      tip: "在「附件资料库」上传蓝/白底一寸证件照并归类为「证件照」，自动识别上传框",
    },
    {
      id: "attachment_transcript",
      role: "transcript",
      title: "成绩单（transcript）",
      priority: "high",
      weight: 3,
      atsExamples: "银行 / 央国企 / 华为 / 研究所 / 校招大厂高频",
      tip: "在「附件资料库」上传教务处成绩单 PDF 并归类为「成绩单」",
    },
    {
      id: "attachment_language",
      role: "language",
      title: "英语 / 语言证书（language）",
      priority: "nice",
      weight: 3,
      atsExamples: "银行 / 央国企 / 外企 / 航空公司高频（四六级/雅思/托福证明）",
      tip: "在「附件资料库」上传四六级/雅思/托福成绩单扫描件并归类为「英语证书」",
    },
  ];

  for (const spec of attachmentSpecs) {
    const fileName = resolvedRoles.get(spec.role);
    const status: ReadinessStatus = fileName ? "ready" : "missing";
    if (!fileName) {
      missingAttachments.push({
        id: spec.id,
        role: spec.role,
        label: spec.title.replace(/（[^）]+）/, ""),
        href: "/library",
        priority: spec.priority,
      });
    }
    pushItem({
      id: spec.id,
      category: "attachments",
      title: spec.title,
      status,
      priority: spec.priority,
      weight: spec.weight,
      atsExamples: spec.atsExamples,
      currentSummary: fileName ? `已绑定：${fileName}` : "未上传",
      tip: fileName ? `已就绪，网申遇到对应上传框将自动附带「${fileName}」` : spec.tip,
      quickFill: { mode: "link", href: "/library", ctaLabel: "前往资料库上传" },
    });
  }

  // ---------------- Aggregate Category & Global Score ----------------
  const totalWeight = items.reduce((sum, item) => sum + item.weight, 0);
  const earnedWeight = items.reduce((sum, item) => sum + item.earnedWeight, 0);
  const score = totalWeight > 0 ? Math.max(0, Math.min(100, Math.round((earnedWeight / totalWeight) * 100))) : 0;

  const categories: ReadinessCategorySummary[] = CATEGORY_META.map((cat) => {
    const catItems = items.filter((item) => item.category === cat.id);
    const catTotal = catItems.reduce((s, i) => s + i.weight, 0);
    const catEarned = catItems.reduce((s, i) => s + i.earnedWeight, 0);
    return {
      id: cat.id,
      label: cat.label,
      shortLabel: cat.shortLabel,
      score: catTotal > 0 ? Math.round((catEarned / catTotal) * 100) : 100,
      readyCount: catItems.filter((i) => i.status === "ready").length,
      partialCount: catItems.filter((i) => i.status === "partial").length,
      missingCount: catItems.filter((i) => i.status === "missing").length,
      totalCount: catItems.length,
    };
  });

  const readyCount = items.filter((i) => i.status === "ready").length;
  const partialCount = items.filter((i) => i.status === "partial").length;
  const missingCount = items.filter((i) => i.status === "missing").length;

  const priorityRank: Record<ReadinessPriority, number> = { critical: 0, high: 1, nice: 2 };
  const gaps = items
    .filter((i) => i.status !== "ready")
    .sort((a, b) => {
      if (priorityRank[a.priority] !== priorityRank[b.priority]) {
        return priorityRank[a.priority] - priorityRank[b.priority];
      }
      return (b.weight - b.earnedWeight) - (a.weight - a.earnedWeight);
    });

  const highImpactGaps = gaps.filter((i) => i.priority === "critical" || i.priority === "high");
  const confirmedCrossCount = memories.filter((m) => m.confirmed !== false && !m.contextKey).length;
  const mappingBonus = Math.min(3, Math.floor(mappings.length / 4)) + (confirmedCrossCount >= 3 ? 1 : 0);

  const hitRateFromScore = (s: number) => Math.min(98, Math.max(28, Math.round(30 + (s / 100) * 65 + mappingBonus)));
  const estimatedHitRate = hitRateFromScore(score);

  const topFixable = (highImpactGaps.length > 0 ? highImpactGaps : gaps).slice(0, 4);
  const potentialGainWeight = topFixable.reduce((sum, item) => sum + (item.weight - item.earnedWeight), 0);
  const potentialScore = totalWeight > 0 ? Math.min(100, Math.round(((earnedWeight + potentialGainWeight) / totalWeight) * 100)) : score;
  const potentialHitRate = Math.max(estimatedHitRate, hitRateFromScore(potentialScore));

  let hitRateTip: string;
  if (gaps.length === 0) {
    hitRateTip = `所有 ${items.length} 项网申高频字段与核心附件均已就绪，大厂自动填表一次命中率预计可达 ${estimatedHitRate}%`;
  } else if (highImpactGaps.length > 0) {
    const names = topFixable
      .slice(0, 3)
      .map((i) => i.title.replace(/（[^）]+）/g, ""))
      .join("、");
    // The 缺口 chip counts every gap; say how these few relate to it instead of a second total.
    const lead = gaps.length > topFixable.length ? `${gaps.length} 项缺口里先补齐` : "补齐这";
    hitRateTip = `${lead} ${topFixable.length} 项高频必填（${names}${topFixable.length > 3 ? "等" : ""}），大厂自动填表一次命中率预计可从 ${estimatedHitRate}% 提升至 ${potentialHitRate}%`;
  } else {
    hitRateTip = `核心高频必填已全部就绪（预计命中率 ${estimatedHitRate}%），补齐 ${gaps.length} 项加分项可进一步提升至 ${potentialHitRate}%`;
  }

  const grade: AutofillReadinessReport["grade"] =
    score >= 90 ? "excellent" : score >= 75 ? "good" : score >= 55 ? "fair" : "needs_work";
  const gradeLabel =
    grade === "excellent" ? "极佳 · 随时开投" : grade === "good" ? "良好 · 小幅补全" : grade === "fair" ? "待完善" : "缺口较多";

  return {
    score,
    grade,
    gradeLabel,
    estimatedHitRate,
    potentialHitRate,
    hitRateTip,
    highPriorityGapCount: highImpactGaps.length,
    readyCount,
    partialCount,
    missingCount,
    totalItems: items.length,
    categories,
    items,
    missingAttachments,
  };
}

// ============================================================================
// Portable Rules Pack Export & Import Engine (allow-list only)
// ============================================================================

/**
 * contextDigest marker on AutofillAnswer rows created by a rules-pack import.
 * Such rows stay unconfirmed until the user confirms them in the hub: the field
 * matcher only reads confirmed rows, and answer-questions only reuses an
 * unconfirmed row for the resume version it was generated for (imports have none).
 */
export const IMPORTED_MEMORY_DIGEST = "rules-pack-import:v1";

/**
 * The only remembered answers a rules pack may carry: willingness / logistics
 * questions whose answers say nothing about who the applicant is. Compared on
 * semanticMemoryLabel() output, so 「服从调剂」 counts as 是否接受调剂.
 * Everything else — name, contact, address, school, family, beliefs, city,
 * degree, research, hobbies, essays… — is withheld, whatever its value.
 */
export const PORTABLE_GENERIC_MEMORY_LABELS = [
  "是否接受调剂",
  "是否服从分配",
  "是否接受加班",
  "是否接受出差",
  "是否接受外派",
  "是否接受转正",
  "招聘信息来源",
  "最早到岗时间",
  "实习时长",
  "每周实习天数",
] as const;

const PORTABLE_GENERIC_MEMORY_KEYS = new Set<string>(
  PORTABLE_GENERIC_MEMORY_LABELS.map((label) => normalizeRuleText(label))
);

const PORTABLE_MEMORY_VALUE_MAX = 60;

/** An allow-listed answer is still withheld when its value names someone or carries contact / ID details. */
const PORTABLE_VALUE_BLOCKERS: RegExp[] = [
  /\d{7,}/, // phone / QQ / ID / card numbers
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i, // email
  /(?:https?:\/\/|www\.)\S+/i, // links
  /推荐人|内推人|介绍人|内推码|推荐码|邀请码|工号|学号|姓名|电话|手机|微信|邮箱|qq|身份证|地址/i,
];

/**
 * Whether a remembered answer may leave this profile in a shared rules pack:
 * a 基础字段 / 简答 on the allow-list above, short, and free of contact / ID details.
 */
export function isPortableGenericMemory(label: string, value: string, kind?: string | null): boolean {
  if (kind && kind !== "field" && kind !== "short") return false;
  const rawLabel = String(label || "").trim();
  const rawValue = String(value || "").trim();
  if (!rawLabel || !rawValue || rawValue.length > PORTABLE_MEMORY_VALUE_MAX) return false;
  if (FORBIDDEN_MEMORY_LABEL_RE.test(rawLabel)) return false;
  if (!PORTABLE_GENERIC_MEMORY_KEYS.has(normalizeRuleText(semanticMemoryLabel(rawLabel)))) return false;
  return !PORTABLE_VALUE_BLOCKERS.some((re) => re.test(rawValue));
}

/** Same caps as the field-mapping route, so whatever is exported re-imports. */
export const MAPPING_CONTEXT_KEY_MAX = 16384;
export const MAPPING_FIELD_KEY_MAX = 2000;
/** User.autofillMappings cap shared with the field-mapping route. */
export const MAX_STORED_MAPPINGS = 1000;

/** URL parameters that carry a login, session or identity rather than the form's address. */
const SHARE_SECRET_PARAM_RE =
  /[?&#/;](?:access_?token|refresh_?token|id_?token|token|ticket|session(?:_?id)?|sid|jsessionid|auth(?:_?code)?|authorization|code|state|sign(?:ature)?|password|passwd|pwd|phone|mobile|tel|e?mail|openid|unionid|uid|user_?id|candidate_?id|resume_?id|apply_?id|application_?id|api_?key|key)=/i;

/**
 * A mapping's contextKey as it may travel in a rules pack or to another local
 * profile. It is kept byte-for-byte: the browser looks mappings up by the exact
 * portalContext() string (`tenant:v2:<origin>?company=…`, `page:v2:<href with
 * query and #route>`), so a trimmed key would never fire again. Returns null
 * for job-bound or unrecognised keys and — when `forShare` — for keys whose
 * address carries a login / session / identity parameter.
 */
export function portableMappingContextKey(
  contextKey: unknown,
  options: { forShare?: boolean } = {}
): string | null {
  if (typeof contextKey !== "string" || !contextKey.trim() || contextKey.length > MAPPING_CONTEXT_KEY_MAX) {
    return null;
  }
  if (contextKey.startsWith("job:v1:")) return null;
  if (contextKey.startsWith("host:")) return /^host:[^\s/?#]+$/.test(contextKey) ? contextKey : null;
  if (contextKey.startsWith("ats:v1:")) return /^ats:v1:[a-z0-9_-]+$/i.test(contextKey) ? contextKey : null;
  const prefix = /^(?:page|tenant):v2:/.exec(contextKey)?.[0];
  if (!prefix) return null;
  try {
    const url = new URL(contextKey.slice(prefix.length));
    if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  } catch {
    return null;
  }
  if (options.forShare && SHARE_SECRET_PARAM_RE.test(contextKey)) return null;
  return contextKey;
}

export const portableMappingEntrySchema = z.object({
  // Not trimmed: keys are matched byte-for-byte.
  contextKey: z.string().min(1).max(MAPPING_CONTEXT_KEY_MAX),
  fieldKey: z.string().min(1).max(MAPPING_FIELD_KEY_MAX),
  ref: z.string().trim().min(1).max(300),
  atsFamily: z.string().trim().max(60).optional(),
});

export const portableMemoryEntrySchema = z.object({
  questionLabel: z.string().trim().min(1).max(200),
  answer: z.string().trim().min(1).max(160),
  kind: z.enum(["field", "short"]).default("field"),
});

/** The pack's envelope; entries are checked one by one so a single bad entry only skips itself. */
const portableRulesPackEnvelopeSchema = z.object({
  schema: z.literal("careerplatform.autofill-rules-pack"),
  version: z.literal(1),
  exportedAt: z.string().max(60),
  piiSafe: z.literal(true),
  mappings: z.array(z.unknown()).max(MAX_STORED_MAPPINGS).default([]),
  genericMemories: z.array(z.unknown()).max(200).default([]),
});

export const portableRulesPackSchema = portableRulesPackEnvelopeSchema.extend({
  mappings: z.array(portableMappingEntrySchema).max(MAX_STORED_MAPPINGS).default([]),
  genericMemories: z.array(portableMemoryEntrySchema).max(200).default([]),
});

export type PortableRulesPack = z.infer<typeof portableRulesPackSchema>;

export type PortableRulesPackSummary = {
  mappingCount: number;
  memoryCount: number;
  /** Remembered answers kept out of the pack: not an allow-listed generic question, site-bound, or carrying contact / ID details. */
  withheldMemoryCount: number;
  /** Same number as withheldMemoryCount, kept for older callers. */
  excludedPiiCount: number;
  excludedMappingCount: number;
};

export function buildPortableRulesPack(
  rawMappings: StoredFieldMapping[],
  rawMemories: Array<{
    id?: string;
    questionLabel: string;
    answer: string;
    kind?: string;
    contextKey?: string | null;
    confirmed?: boolean;
  }>,
  options: {
    includeGenericMemories?: boolean;
    selectedMemoryIds?: string[];
  } = {}
): { pack: PortableRulesPack; summary: PortableRulesPackSummary } {
  const seenMappings = new Set<string>();
  const newestFirst: PortableRulesPack["mappings"] = [];
  let excludedMappingCount = 0;

  // Newer corrections sit at the end of the stored list: walk back so they win on duplicate keys.
  const stored = rawMappings ?? [];
  for (let i = stored.length - 1; i >= 0; i--) {
    const item = stored[i];
    if (
      !item ||
      typeof item.fieldKey !== "string" ||
      typeof item.ref !== "string" ||
      !item.fieldKey ||
      item.fieldKey.length > MAPPING_FIELD_KEY_MAX ||
      !PORTABLE_MAPPING_REF_REGEX.test(item.ref)
    ) {
      excludedMappingCount++;
      continue;
    }
    const contextKey = portableMappingContextKey(item.contextKey, { forShare: true });
    if (!contextKey) {
      excludedMappingCount++;
      continue;
    }
    const dedupeKey = `${contextKey}::${item.fieldKey}`;
    if (seenMappings.has(dedupeKey)) continue;
    seenMappings.add(dedupeKey);
    const storedFamily = typeof item.atsFamily === "string" ? item.atsFamily.trim().slice(0, 60) : "";
    const family = storedFamily || atsFamilyFor(contextKey) || undefined;
    newestFirst.push({
      contextKey,
      fieldKey: item.fieldKey,
      ref: item.ref,
      ...(family ? { atsFamily: family } : {}),
    });
  }
  const exportedMappings = newestFirst.slice(0, MAX_STORED_MAPPINGS).reverse();

  const exportedMemories: PortableRulesPack["genericMemories"] = [];
  let withheldMemoryCount = 0;

  if (options.includeGenericMemories) {
    const selectedSet = options.selectedMemoryIds?.length ? new Set(options.selectedMemoryIds) : null;
    const seenMem = new Set<string>();
    for (const row of rawMemories ?? []) {
      // Not the user's memory yet (e.g. imported, awaiting confirmation).
      if (row.confirmed === false) continue;
      if (selectedSet && row.id && !selectedSet.has(row.id)) continue;
      if (row.contextKey || !isPortableGenericMemory(row.questionLabel, row.answer, row.kind)) {
        withheldMemoryCount++;
        continue;
      }
      const label = semanticMemoryLabel(row.questionLabel);
      const kind: "field" | "short" = row.kind === "short" ? "short" : "field";
      const key = `${kind}::${normalizeRuleText(label)}`;
      if (seenMem.has(key)) continue;
      seenMem.add(key);
      exportedMemories.push({
        questionLabel: label.slice(0, 200),
        answer: row.answer.trim().slice(0, 160),
        kind,
      });
    }
  }

  return {
    pack: {
      schema: "careerplatform.autofill-rules-pack",
      version: 1,
      exportedAt: new Date().toISOString(),
      piiSafe: true,
      mappings: exportedMappings,
      genericMemories: exportedMemories.slice(0, 200),
    },
    summary: {
      mappingCount: exportedMappings.length,
      memoryCount: Math.min(exportedMemories.length, 200),
      withheldMemoryCount,
      excludedPiiCount: withheldMemoryCount,
      excludedMappingCount,
    },
  };
}

export type RulesPackImportPlan =
  | {
      ok: true;
      /** Existing mappings untouched and in order, followed by the new ones (never trimmed). */
      nextMappings: StoredFieldMapping[];
      /** To be created unconfirmed (IMPORTED_MEMORY_DIGEST) — never auto-filled until the user confirms. */
      memoriesToCreate: Array<{ questionLabel: string; answer: string; kind: "field" | "short" }>;
      importedMappings: number;
      importedMemories: number;
      skipped: number;
      /** New mappings left out because the profile already holds MAX_STORED_MAPPINGS. */
      cappedMappings: number;
      conflicts: Array<{ type: "mapping" | "memory"; label: string; existing: string; incoming: string }>;
    }
  | {
      ok: false;
      error: string;
    };

export function planPortableRulesPackImport(
  existingMappings: StoredFieldMapping[],
  existingMemories: Array<{
    id: string;
    questionLabel: string;
    answer: string;
    kind: string;
    contextKey: string | null;
    confirmed: boolean;
  }>,
  rawPack: unknown,
  options: { overwrite?: boolean } = {}
): RulesPackImportPlan {
  const parsed = portableRulesPackEnvelopeSchema.safeParse(rawPack);
  if (!parsed.success) {
    return {
      ok: false,
      error: `规则包格式无效：${parsed.error.issues[0]?.message ?? "请确认导入的是从求职罗盘导出的规则包 JSON"}`,
    };
  }

  const overwrite = Boolean(options.overwrite);
  const nextMappings: StoredFieldMapping[] = [...existingMappings];
  const mappingIndex = new Map<string, number>();
  nextMappings.forEach((m, idx) => {
    mappingIndex.set(`${m.contextKey}::${m.fieldKey}`, idx);
  });
  // The cap only ever turns away incoming rules — the profile's own ones stay.
  let room = Math.max(0, MAX_STORED_MAPPINGS - existingMappings.length);

  let importedMappings = 0;
  let importedMemories = 0;
  let skipped = 0;
  let cappedMappings = 0;
  const conflicts: Array<{ type: "mapping" | "memory"; label: string; existing: string; incoming: string }> = [];

  for (const rawEntry of parsed.data.mappings) {
    const entry = portableMappingEntrySchema.safeParse(rawEntry);
    if (!entry.success || !PORTABLE_MAPPING_REF_REGEX.test(entry.data.ref)) {
      skipped++;
      continue;
    }
    const incoming = entry.data;
    const contextKey = portableMappingContextKey(incoming.contextKey);
    if (!contextKey) {
      skipped++;
      continue;
    }
    const key = `${contextKey}::${incoming.fieldKey}`;
    const existingIdx = mappingIndex.get(key);
    const family = incoming.atsFamily || atsFamilyFor(contextKey) || undefined;

    if (existingIdx === undefined) {
      if (room <= 0) {
        cappedMappings++;
        skipped++;
        continue;
      }
      room--;
      mappingIndex.set(key, nextMappings.length);
      nextMappings.push({
        contextKey,
        fieldKey: incoming.fieldKey,
        ref: incoming.ref,
        ...(family ? { atsFamily: family } : {}),
      });
      importedMappings++;
    } else if (nextMappings[existingIdx].ref === incoming.ref) {
      skipped++;
    } else if (overwrite) {
      nextMappings[existingIdx] = {
        ...nextMappings[existingIdx],
        ref: incoming.ref,
        ...(family ? { atsFamily: family } : {}),
      };
      importedMappings++;
    } else {
      skipped++;
      conflicts.push({
        type: "mapping",
        label: incoming.fieldKey,
        existing: nextMappings[existingIdx].ref,
        incoming: incoming.ref,
      });
    }
  }

  // Imported answers never replace one of the user's own: a clash is reported and skipped.
  const existingCrossMem = new Map<string, { answer: string }>();
  for (const row of existingMemories) {
    if (row.contextKey !== null) continue;
    const key = `${row.kind}::${normalizeRuleText(semanticMemoryLabel(row.questionLabel))}`;
    if (!existingCrossMem.has(key)) {
      existingCrossMem.set(key, row);
    }
  }

  const memoriesToCreate: Array<{ questionLabel: string; answer: string; kind: "field" | "short" }> = [];
  const seenIncomingMem = new Set<string>();

  for (const rawEntry of parsed.data.genericMemories) {
    const entry = portableMemoryEntrySchema.safeParse(rawEntry);
    if (!entry.success || !isPortableGenericMemory(entry.data.questionLabel, entry.data.answer, entry.data.kind)) {
      skipped++;
      continue;
    }
    const incoming = entry.data;
    const label = semanticMemoryLabel(incoming.questionLabel);
    const key = `${incoming.kind}::${normalizeRuleText(label)}`;
    if (seenIncomingMem.has(key)) {
      skipped++;
      continue;
    }
    seenIncomingMem.add(key);

    const match = existingCrossMem.get(key);
    if (!match) {
      memoriesToCreate.push({
        questionLabel: label,
        answer: incoming.answer.trim(),
        kind: incoming.kind,
      });
      importedMemories++;
    } else if (normalizeRuleText(match.answer) === normalizeRuleText(incoming.answer)) {
      skipped++;
    } else {
      skipped++;
      conflicts.push({
        type: "memory",
        label,
        existing: match.answer,
        incoming: incoming.answer,
      });
    }
  }

  return {
    ok: true,
    nextMappings,
    memoriesToCreate,
    importedMappings,
    importedMemories,
    skipped,
    cappedMappings,
    conflicts,
  };
}

// ============================================================================
// Memory Hub View Enrichment & Scope Toggle Helpers
// ============================================================================

export type MemoryHubMappingItem = {
  id: string;
  contextKey: string;
  host: string;
  fieldKey: string;
  profileRef: string;
  profileRefLabel: string;
  atsFamily: string | null;
  atsFamilyLabel: string | null;
  isCrossTenantEligible: boolean;
};

export function normalizeStoredMappings(raw: unknown): StoredFieldMapping[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(
    (m): m is StoredFieldMapping =>
      Boolean(m) &&
      typeof m === "object" &&
      !Array.isArray(m) &&
      typeof (m as StoredFieldMapping).contextKey === "string" &&
      typeof (m as StoredFieldMapping).fieldKey === "string" &&
      typeof (m as StoredFieldMapping).ref === "string"
  );
}

export function enrichStoredMappings(raw: unknown): MemoryHubMappingItem[] {
  const items = normalizeStoredMappings(raw);
  return items
    .map((item) => {
      const family = item.atsFamily || atsFamilyFor(item.contextKey);
      const host =
        extractHostFromContext(item.contextKey) ||
        (item.contextKey.startsWith("ats:v1:") ? `ATS:${item.contextKey.slice(7)}` : item.contextKey);
      return {
        id: `${item.contextKey}::${item.fieldKey}`,
        contextKey: item.contextKey,
        host,
        fieldKey: item.fieldKey,
        profileRef: item.ref,
        profileRefLabel: profileRefLabel(item.ref),
        atsFamily: family,
        atsFamilyLabel: family ? ATS_FAMILY_LABELS[family] ?? family : null,
        isCrossTenantEligible: SAFE_CROSS_TENANT_REF.test(item.ref),
      };
    })
    .reverse();
}

export type MemoryHubAnswerItem = {
  id: string;
  questionLabel: string;
  semanticKey: string;
  answer: string;
  kind: "field" | "short" | "essay";
  confirmed: boolean;
  /** Came in through a rules pack and waits for confirmation — never auto-filled before that. */
  imported: boolean;
  contextKey: string | null;
  scopeType: "cross" | "site" | "job";
  scopeLabel: string;
  /** Page / portal address behind a page- or portal-bound memory (tooltip). */
  scopeDetail: string | null;
  host: string | null;
  /** Would go into a shared rules pack (confirmed, cross-site, allow-listed generic question). */
  isShareable: boolean;
  createdAt: string;
  updatedAt: string;
};

export type MemoryHubStats = {
  totalMemories: number;
  confirmedCount: number;
  crossSiteCount: number;
  siteOnlyCount: number;
  pendingCount: number;
  pendingChangesCount: number;
  mappingCount: number;
  crossTenantMappingCount: number;
  readinessScore: number;
  estimatedHitRate: number;
  shareableMemoryCount: number;
};

export type MemoryHubPayload = {
  memories: MemoryHubAnswerItem[];
  mappings: MemoryHubMappingItem[];
  readiness: AutofillReadinessReport;
  stats: MemoryHubStats;
};

export type MemoryHubAnswerRow = {
  id: string;
  questionLabel: string;
  answer: string;
  kind: string;
  confirmed: boolean;
  contextKey: string | null;
  contextDigest?: string | null;
  createdAt: Date;
  updatedAt: Date;
};

/**
 * Prisma `where` for the rows the hub lists: the user's confirmed memories plus
 * imported ones awaiting confirmation. The unconfirmed AI draft cache written by
 * every AI fill stays out of it.
 */
export function memoryHubAnswerWhere(userId: string) {
  return {
    userId,
    OR: [{ confirmed: true }, { confirmed: false, contextDigest: IMPORTED_MEMORY_DIGEST }],
  };
}

/** The page / portal address behind a page- or portal-bound memory, for the scope tooltip. */
export function memoryScopeDetail(contextKey: string | null | undefined): string | null {
  if (!contextKey) return null;
  const key = String(contextKey).trim();
  const bound = /^(?:page|tenant):v2:(.+)$/.exec(key);
  if (bound) return bound[1];
  if (key.startsWith("job:v1:")) return null;
  if (key.startsWith("host:")) return key.slice(5);
  return key;
}

export function toMemoryHubAnswerItem(row: MemoryHubAnswerRow): MemoryHubAnswerItem {
  const scope = parseMemoryScope(row.contextKey);
  // Legacy choice kinds display as 简答; the hub only sends `kind` back when the user changes it.
  const kind: MemoryHubAnswerItem["kind"] =
    row.kind === "field" || row.kind === "essay" ? row.kind : "short";
  return {
    id: row.id,
    questionLabel: row.questionLabel,
    semanticKey: kind === "essay" ? row.questionLabel : semanticMemoryLabel(row.questionLabel),
    answer: row.answer,
    kind,
    confirmed: row.confirmed,
    imported: !row.confirmed && row.contextDigest === IMPORTED_MEMORY_DIGEST,
    contextKey: row.contextKey,
    scopeType: scope.scopeType,
    scopeLabel: scope.scopeLabel,
    scopeDetail: memoryScopeDetail(row.contextKey),
    host: scope.host,
    isShareable: row.confirmed && !row.contextKey && isPortableGenericMemory(row.questionLabel, row.answer, row.kind),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  };
}

export function buildMemoryHubPayload(input: {
  user: ReadinessProfileInput & { autofillMappings?: unknown };
  answers: MemoryHubAnswerRow[];
  attachments?: ReadinessAttachmentInput[];
  resumes?: ReadinessResumeInput[];
  pendingChangesCount?: number;
}): MemoryHubPayload {
  const rawMappings = normalizeStoredMappings(input.user.autofillMappings);
  const memories = input.answers.map(toMemoryHubAnswerItem);
  const mappings = enrichStoredMappings(rawMappings);
  const readiness = evaluateAutofillReadiness(
    input.user,
    input.attachments ?? [],
    input.resumes ?? [],
    input.answers,
    rawMappings
  );
  const confirmed = memories.filter((m) => m.confirmed);
  return {
    memories,
    mappings,
    readiness,
    stats: {
      totalMemories: memories.length,
      confirmedCount: confirmed.length,
      crossSiteCount: confirmed.filter((m) => m.contextKey === null).length,
      siteOnlyCount: confirmed.filter((m) => m.contextKey !== null).length,
      pendingCount: memories.length - confirmed.length,
      pendingChangesCount: input.pendingChangesCount ?? 0,
      mappingCount: mappings.length,
      crossTenantMappingCount: mappings.filter((m) => m.isCrossTenantEligible).length,
      readinessScore: readiness.score,
      estimatedHitRate: readiness.estimatedHitRate,
      shareableMemoryCount: memories.filter((m) => m.isShareable).length,
    },
  };
}

export function normalizeSiteHost(rawHost: string | null | undefined): string {
  const raw = String(rawHost ?? "").trim();
  if (!raw) return "";
  const stripped = raw.replace(/^host:/i, "").trim();
  try {
    const u = new URL(stripped.includes("://") ? stripped : `https://${stripped}`);
    return u.hostname.toLowerCase();
  } catch {
    const clean = stripped.toLowerCase().replace(/^\/+/, "").split(/[/?#]/)[0] ?? "";
    return /^[a-z0-9.-]+\.[a-z]{2,}$/i.test(clean) ? clean : "";
  }
}

/** A 简答 / 开放题 is reused only by its exact page / job key or cross-site (answer-questions), never by domain. */
export const SITE_SCOPE_FIELD_ONLY_ERROR =
  "简答 / 开放题不能按域名「仅单厂生效」：网申时只按原网页 / 岗位绑定或跨公司通用来复用，请保留原绑定或改为跨公司通用";

/**
 * Next contextKey for a scope change. A memory already bound to a page, portal
 * or job keeps that exact key unless the user names a different domain; only a
 * real move to a new domain becomes `host:<domain>`, and only for 基础字段
 * (the field matcher understands host keys, answer reuse does not).
 */
export function resolveScopeTransition(
  currentContextKey: string | null,
  desiredScope: "crossSite" | "site" | undefined,
  rawHost?: string | null,
  kind?: string | null
): { ok: true; nextContextKey: string | null } | { ok: false; error: string } {
  if (!desiredScope) return { ok: true, nextContextKey: currentContextKey };
  if (desiredScope === "crossSite") {
    return { ok: true, nextContextKey: null };
  }
  const current = currentContextKey && currentContextKey.trim() ? currentContextKey : null;
  const normalizedHost = normalizeSiteHost(rawHost);
  if (current && (!normalizedHost || normalizedHost === extractHostFromContext(current))) {
    return { ok: true, nextContextKey: current };
  }
  if (kind && kind !== "field") {
    return { ok: false, error: SITE_SCOPE_FIELD_ONLY_ERROR };
  }
  if (normalizedHost) {
    return { ok: true, nextContextKey: `host:${normalizedHost}` };
  }
  return { ok: false, error: "切换为仅单厂生效时，请填写适用网站域名（如 jobs.bytedance.com）" };
}
