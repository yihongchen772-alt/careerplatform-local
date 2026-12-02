import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { employerKeyOfUrl } from "@/lib/employer-key";

export const DEFAULT_DRAFT_NAME = "网申填写草稿";

export const applicationDraftSchema = z.object({
  contextKey: z.string().min(1).max(16384),
  url: z.string().url().max(16384).refine((value) => { const url = new URL(value); return /^https?:$/.test(url.protocol) && !url.username && !url.password; }),
  name: z.string().max(200).default(DEFAULT_DRAFT_NAME),
  fields: z.array(z.object({ label: z.string().max(500), fieldKey: z.string().max(2000).optional(), section: z.string().max(200).optional(), value: z.string().max(20000), ref: z.string().max(3000).optional(), selected: z.boolean().optional(), remember: z.boolean().optional(), edited: z.boolean().optional(), captured: z.boolean().optional() })).max(250),
  resumeVersionId: z.string().max(100).nullish(),
  variantId: z.string().max(100).nullish(),
  positionId: z.string().max(100).nullish(),
});
export type ApplicationDraftInput = z.infer<typeof applicationDraftSchema>;

export function applicationDraftKey(input: Omit<ApplicationDraftInput, "fields" | "name">) {
  return `${input.contextKey}|draft:v2:${createHash("sha256").update(JSON.stringify([input.url, input.resumeVersionId || "", input.variantId || ""])).digest("hex")}`;
}

// Boxes only an application form asks for. A search box, a login page's 手机号 or
// a company page's 邮箱订阅 never reaches three different ones.
const APPLICATION_LABEL = /姓名|性别|出生|手机|电话|邮箱|e-?mail|学校|院校|专业|学历|学位|毕业|入学|实习|工作经历|项目|获奖|证书|政治面貌|籍贯|民族|身份证|证件|英语|外语|自我评价|期望|意向|到岗|论文|成绩|排名|研究方向|紧急联系|户口|现居|居住地|通讯地址|\bname\b|phone|school|university|major|degree|gpa|graduat/i;

/**
 * How many different application questions a saved draft has answered, or 0
 * when it is not an application form at all. The 网申浏览器 saves a draft for
 * any page with boxes (search engines, login pages, a company's 订阅 box), so
 * only drafts answering three or more application questions are worth
 * offering as 「继续网申」.
 */
export function draftAnsweredCount(content: unknown): number {
  const fields = (content as { fields?: Array<{ label?: unknown; value?: unknown }> } | null)?.fields;
  if (!Array.isArray(fields)) return 0;
  const answered = new Set<string>();
  for (const field of fields) {
    const label = typeof field?.label === "string" ? field.label.replace(/\s+/g, "") : "";
    const value = typeof field?.value === "string" ? field.value.trim() : "";
    if (label && value && APPLICATION_LABEL.test(label)) answered.add(label.slice(0, 40));
  }
  return answered.size >= 3 ? answered.size : 0;
}

// A 投递 recorded a little before the draft's last save still means it was sent
// (the page keeps saving while the 「投递成功」 page settles).
export const DRAFT_SENT_GRACE_MS = 3 * 60_000;

/** Latest 投递 time per employer, from recorded applications' links. */
export function lastRecordedByEmployer(recorded: Array<{ applyUrl: string | null; createdAt: Date }>): Map<string, number> {
  const last = new Map<string, number>();
  for (const application of recorded) {
    const key = employerKeyOfUrl(application.applyUrl);
    if (key) last.set(key, Math.max(last.get(key) ?? 0, application.createdAt.getTime()));
  }
  return last;
}

/**
 * Whether a form was sent: its employer got a 投递 recorded after the form was
 * last touched. The recorded link is the job page or the 「已投递」 page, never
 * the form's own address, so the employer is compared, not the URL.
 */
export function draftWasSent(url: string, updatedAt: Date, lastByEmployer: Map<string, number>): boolean {
  const employer = employerKeyOfUrl(url);
  const sentAt = employer ? lastByEmployer.get(employer) : undefined;
  return sentAt !== undefined && sentAt >= updatedAt.getTime() - DRAFT_SENT_GRACE_MS;
}

export function safeDraftFields(fields: ApplicationDraftInput["fields"]) {
  return fields.filter((field) => !/密码|验证码|身份证|证件|银行卡|护照|password|captcha|passport|social security|bank account/i.test(field.label) && !/\d{17}[\dXx]/.test(field.value));
}

export async function storeApplicationDraft(tx: Prisma.TransactionClient, userId: string, input: ApplicationDraftInput) {
  const key = applicationDraftKey(input);
  const existing = await tx.applicationDraft.findUnique({ where: { userId_contextKey: { userId, contextKey: key } } });
  const previous = existing?.content as { fields?: ApplicationDraftInput["fields"]; capturedFields?: ApplicationDraftInput["fields"]; previewFields?: ApplicationDraftInput["fields"] } | undefined;
  const fieldKey = (field: ApplicationDraftInput["fields"][number]) => field.fieldKey || `${field.section}|${field.label}`;
  // Keep both layers. Scanning an untouched empty webpage must not erase
  // an edit still in the preview; actual typing takes priority on restore.
  const captured = new Map((previous?.capturedFields || previous?.fields?.filter((field) => field.captured) || []).map((field) => [fieldKey(field), field]));
  const preview = new Map((previous?.previewFields || previous?.fields?.filter((field) => !field.captured) || []).map((field) => [fieldKey(field), field]));
  for (const field of safeDraftFields(input.fields)) {
    // Reloading a blank form is not an intentional clear. Keep the last
    // filled value until the applicant types/clears or enters a new value.
    if (field.captured && !field.edited && !field.value.trim() && captured.get(fieldKey(field))?.value.trim()) continue;
    (field.captured ? captured : preview).set(fieldKey(field), field);
  }
  const fields = [...new Set([...captured.keys(), ...preview.keys()])].map((key) => {
    const actual = captured.get(key);
    return actual && (actual.edited || actual.value.trim() || !preview.has(key)) ? actual : preview.get(key)!;
  });
  const content = { ...input, fields: fields.slice(0, 250), capturedFields: [...captured.values()].slice(0, 250), previewFields: [...preview.values()].slice(0, 250) };
  const data = { url: input.url, name: input.name, content };
  await tx.applicationDraft.upsert({ where: { userId_contextKey: { userId, contextKey: key } }, create: { userId, contextKey: key, ...data }, update: data });
}
