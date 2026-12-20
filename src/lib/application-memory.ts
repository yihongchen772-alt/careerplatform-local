import { z } from "zod";
import { educationSchema, experienceSchema, projectSchema, awardSchema, campusSchema, skillSchema, languageSchema, paperSchema, certificationSchema, type ApplicationProfile } from "@/lib/application-profile";

export const MEMORY_CATEGORIES = { education: "教育经历", experience: "实习 / 工作", project: "项目经历", award: "获奖情况", campus: "校园经历", skill: "专业技能", language: "语言成绩", paper: "学术成果", certification: "技能证书" } as const;
export type MemoryCategory = keyof typeof MEMORY_CATEGORIES;
export const MEMORY_CATEGORY_IDS = Object.keys(MEMORY_CATEGORIES) as [MemoryCategory, ...MemoryCategory[]];
export type MemoryContent = Record<string, string>;
export const recordSchemas = { education: educationSchema, experience: experienceSchema, project: projectSchema, award: awardSchema, campus: campusSchema, skill: skillSchema, language: languageSchema, paper: paperSchema, certification: certificationSchema };

/** The 网申资料 list a category's rows live in, and how many it keeps. */
export const MEMORY_LISTS = {
  education: { list: "education", limit: 10 },
  experience: { list: "experiences", limit: 20 },
  project: { list: "projects", limit: 20 },
  award: { list: "awards", limit: 30 },
  campus: { list: "campus", limit: 20 },
  skill: { list: "skills", limit: 30 },
  language: { list: "languages", limit: 10 },
  paper: { list: "papers", limit: 30 },
  certification: { list: "certifications", limit: 30 },
} as const satisfies Record<MemoryCategory, { list: keyof ApplicationProfile; limit: number }>;

/** What names a row: the school, the employer, the title, or the entry's own name. */
export function memoryAnchor(category: MemoryCategory): "school" | "company" | "title" | "name" {
  return category === "education" ? "school" : category === "experience" ? "company" : category === "paper" ? "title" : "name";
}
const summarySchema = z.object({ text: z.string().trim().min(2).max(10000) });
export const memoryCaptureSchema = z.object({
  category: z.enum(MEMORY_CATEGORY_IDS),
  content: z.record(z.string().max(40), z.string().trim().max(10000)),
  captureKey: z.string().max(200).default(""),
}).superRefine((item, ctx) => {
  const parsed = item.content.text ? summarySchema.safeParse(item.content) : recordSchemas[item.category].safeParse(item.content);
  const anchor = memoryAnchor(item.category);
  if (!parsed.success || (!item.content.text && !item.content[anchor]?.trim())) ctx.addIssue({ code: "custom", message: "经历需要名称或整段原文，且每个字段须符合长度要求" });
});
export type MemoryCapture = z.infer<typeof memoryCaptureSchema>;
export type MemorySource = { url: string; captureKey: string };
export type MemoryAlternative = { content: MemoryContent; source: string };
export type MemoryView = { id: string; category: MemoryCategory; content: MemoryContent; sources: MemorySource[]; alternatives: MemoryAlternative[]; enabled: boolean; revision: number; updatedAt: string };

export function normalizeMemoryText(value: string): string {
  return value.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ");
}

// 「XX大学（985）化工学院」 saved in one box is the school 「XX大学」 and its college: the tag, or a
// space / 「·」 / 「-」 after the school, marks where the school ends (the autofill engine's
// splitSchoolName does the same). 「浙江大学城市学院」 with neither is one school.
const SCHOOL_TAG = /\s*[（(【[][^（()）【】[\]]{0,16}?(?:985|211|双一流|一流(?:大学|学科)?|qs\s*\d*|us\s*news|世界排名|排名|重点|一本|二本|c9)[^（()）【】[\]]{0,16}?[）)】\]]\s*/i;
const SCHOOL_THEN_PART = /^(.{2,}?(?:大学|学院|学校|分校))(?:\s+|\s*[·•\-—–/／|｜,，]\s*)(.+)$/;
const DEPARTMENT_NAME = /^.{1,24}?(?:学院|学部|系|研究生院|研究院|研究所|书院|school|department|faculty)$/i;

export function splitSchoolName(raw: string): { school: string; department: string } {
  let text = String(raw || "").replace(/\s+/g, " ").trim();
  if (!text) return { school: "", department: "" };
  let rest = "";
  if (SCHOOL_TAG.test(text)) {
    const pieces = text.split(new RegExp(SCHOOL_TAG.source, "gi")).map((piece) => piece.trim());
    const first = pieces.findIndex(Boolean);
    text = first >= 0 ? pieces[first] : "";
    rest = pieces.slice(first + 1).filter(Boolean).join(" ");
  } else {
    const parts = SCHOOL_THEN_PART.exec(text);
    if (parts && DEPARTMENT_NAME.test(parts[2].trim())) { text = parts[1].trim(); rest = parts[2].trim(); }
  }
  text = text.replace(/\s*(?:985|211|双一流)(?:\s*[/／、,，&]?\s*(?:985|211|双一流))*\s*(?:院校|高校|工程)?$/i, "").trim() || text;
  return { school: text, department: rest && DEPARTMENT_NAME.test(rest) ? rest : "" };
}

export function memoryValueKey(key: string, value: string): string {
  const text = normalizeMemoryText(value);
  // 「新加坡国立大学（NUS）」 and 「新加坡国立大学」 are one school; so are 「XX大学（985）化工学院」 and 「XX大学」.
  if (key === "school") { const bare = normalizeMemoryText(splitSchoolName(value).school); return bare.replace(/\s*[（(][^）)]*[）)]\s*/g, "").trim() || bare || text; }
  if (key === "company") return text.replace(/\s*[（(][^）)]*[）)]\s*/g, "").trim() || text;
  if (!["start", "end", "date", "publishDate"].includes(key)) return text;
  if (/^(?:至今|现在|目前|present|current|now)$/.test(text)) return "present";
  const match = /^(\d{4})(?:[年./-](\d{1,2})(?:月)?(?:[月./-](\d{1,2})(?:日)?)?)?$/.exec(text);
  if (!match) return text;
  return [match[1], match[2]?.padStart(2, "0"), match[3] && Number(match[3]) !== 1 ? match[3].padStart(2, "0") : ""].filter(Boolean).join("-");
}

function identityParts(category: MemoryCategory, content: MemoryContent) {
  const keys = category === "education" ? ["school", "degree", "start"]
    : category === "experience" ? ["company", "role", "start"]
    : category === "campus" ? ["name", "role", "start"]
    : category === "skill" || category === "language" ? ["name"]
    : category === "paper" ? ["title", "publishDate"]
    : category === "certification" ? ["name", "date"]
    : category === "project" ? ["name", "start"] : ["name", "date"];
  return keys.map((key) => memoryValueKey(key, content[key] || ""));
}

export function memoryIdentity(category: MemoryCategory, content: MemoryContent): string {
  if (content.text) return "summary";
  return JSON.stringify(identityParts(category, content));
}

/** Partial records can be completed later, but incompatible dates/roles
 * distinguish two internships at the same employer. Callers require one match. */
export function sameMemoryEntity(category: MemoryCategory, a: MemoryContent, b: MemoryContent): boolean {
  if (a.text || b.text) return !!a.text && !!b.text;
  const x = identityParts(category, a), y = identityParts(category, b);
  return !!x[0] && x[0] === y[0] && x.every((value, i) => !value || !y[i] || value === y[i]);
}

/** Resume extraction supplements manual facts without replacing whole
 * sections. Incomplete identities merge only when the match is unique. */
export function mergeFactRows<T extends MemoryContent>(category: MemoryCategory, current: T[], extracted: T[], limit: number): T[] {
  const rows = current.map((row) => ({ ...row }));
  for (const incoming of extracted) {
    if (!Object.values(incoming).some(Boolean)) continue;
    const matches = rows.map((row, i) => sameMemoryEntity(category, row, incoming) ? i : -1).filter((i) => i >= 0);
    if (matches.length === 1) {
      const index = matches[0];
      rows[index] = { ...incoming, ...Object.fromEntries(Object.entries(rows[index]).filter(([, value]) => value)) } as T;
    } else if (!matches.length) rows.push({ ...incoming });
  }
  return rows.slice(0, limit);
}

export function memorySourceUrl(raw: string): string {
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password) return "";
    return `${url.origin}${url.pathname}`.slice(0, 1000);
  } catch { return ""; }
}

export function memoryContent(category: MemoryCategory, raw: unknown): MemoryContent | null {
  const parsed = raw && typeof raw === "object" && "text" in raw ? summarySchema.safeParse(raw) : recordSchemas[category]?.safeParse(raw);
  if (!parsed?.success) return null;
  return Object.fromEntries(Object.entries(parsed.data).filter(([, value]) => typeof value === "string"));
}

export function toMemoryView(row: { id: string; category: string; content: unknown; sources: unknown; alternatives: unknown; enabled: boolean; revision: number; updatedAt: Date }): MemoryView | null {
  const category = row.category as MemoryCategory;
  if (!Object.hasOwn(MEMORY_CATEGORIES, category)) return null;
  const content = memoryContent(category, row.content);
  if (!content) return null;
  const sources = z.array(z.object({ url: z.string(), captureKey: z.string() })).safeParse(row.sources);
  const alternatives = z.array(z.object({ content: z.record(z.string(), z.string()), source: z.string() })).safeParse(row.alternatives);
  return { id: row.id, category, content, sources: sources.success ? sources.data : [], alternatives: alternatives.success ? alternatives.data : [], enabled: row.enabled, revision: row.revision, updatedAt: row.updatedAt.toISOString() };
}

/** Fill missing facts only. Contradictory versions are kept separately and
 * never silently replace the currently selected description. */
export function mergeMemoryContent(category: MemoryCategory, current: MemoryContent, incoming: MemoryContent, alternatives: MemoryAlternative[], source: string) {
  const content = { ...current };
  let conflict = false;
  for (const [key, value] of Object.entries(incoming)) {
    if (!value) continue;
    if (!content[key]) content[key] = value;
    else if (memoryValueKey(key, content[key]) !== memoryValueKey(key, value)) conflict = true;
  }
  const next = alternatives.filter((version) => memoryContent(category, version.content));
  const alreadyKnown = next.some((version) => Object.entries(incoming).every(([key, value]) => !value || memoryValueKey(key, version.content[key] || "") === memoryValueKey(key, value)));
  if (conflict && !alreadyKnown) next.push({ content: { ...content, ...Object.fromEntries(Object.entries(incoming).filter(([, value]) => value)) }, source });
  return { content, alternatives: next.slice(-5), conflict: conflict && !alreadyKnown };
}

/** Explicit direction variants retain their chosen internships/projects.
 * Default facts get the enabled library appended, without duplicate entities. */
export function profileWithMemories(profile: ApplicationProfile, memories: MemoryView[], hasVariant: boolean): ApplicationProfile {
  const result = { ...profile, education: [...profile.education], experiences: [...profile.experiences], projects: [...profile.projects], awards: [...profile.awards], campus: [...(profile.campus ?? [])], skills: [...(profile.skills ?? [])], languages: [...(profile.languages ?? [])], papers: [...(profile.papers ?? [])], certifications: [...(profile.certifications ?? [])] };
  for (const memory of memories) {
    if (!memory.enabled || memory.content.text || (hasVariant && ["experience", "project"].includes(memory.category))) continue;
    const { list, limit } = MEMORY_LISTS[memory.category];
    const rows = result[list] as MemoryContent[];
    const matches = rows.map((row, i) => sameMemoryEntity(memory.category, row, memory.content) ? i : -1).filter((i) => i >= 0);
    if (matches.length === 1) rows[matches[0]] = { ...memory.content, ...Object.fromEntries(Object.entries(rows[matches[0]]).filter(([, value]) => value)) };
    else if (!matches.length && rows.length < limit) rows.push({ ...memory.content });
  }
  return result;
}
