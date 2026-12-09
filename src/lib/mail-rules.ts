import { z } from "zod";

/**
 * 我的邮件规则: what the applicant tells the mail reader when it keeps getting
 * one kind of mail wrong. A rule matches the sender's address or the subject
 * (a plain 「包含」, no regex to get wrong) and says either
 *   - ignore: never read it (no 待办, no 进度, no 日历 — and no AI call), or
 *   - no-calendar: keep the 待办, but do not put its time on the calendar by
 *     itself; it waits in 「邮件里的安排」 for one click.
 * Stored on the user (User.mailRules), so a backup or LAN sync carries it.
 */

export type MailRuleField = "from" | "subject";
export type MailRuleAction = "ignore" | "no-calendar";
export type MailRule = { id: string; field: MailRuleField; text: string; action: MailRuleAction; createdAt: string };

export const MAIL_RULE_LIMIT = 100;

export const mailRuleInput = z.object({
  field: z.enum(["from", "subject"]),
  text: z.string().trim().min(2, "至少写两个字，免得误伤别的邮件").max(80, "规则太长了，挑几个关键字就行"),
  action: z.enum(["ignore", "no-calendar"]),
});

const storedRule = mailRuleInput.extend({ id: z.string().min(1).max(40), createdAt: z.string().max(40) });

export function parseMailRules(value: unknown): MailRule[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    const parsed = storedRule.safeParse(entry);
    return parsed.success ? [parsed.data] : [];
  }).slice(0, MAIL_RULE_LIMIT);
}

const fold = (text: string) => text.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();

/** The first rule a mail matches, by its sender's address or its subject. */
export function mailRuleFor(rules: MailRule[], mail: { from?: string | null; subject?: string | null }): MailRule | null {
  if (!rules.length) return null;
  const from = fold(mail.from ?? "");
  const subject = fold(mail.subject ?? "");
  return rules.find((rule) => {
    const needle = fold(rule.text);
    return needle.length >= 2 && (rule.field === "from" ? from : subject).includes(needle);
  }) ?? null;
}

/** The subject and sender a mail-made 待办 keeps in its note (邮件主题：/来自：). */
export function mailHeadersOf(note: string | null | undefined): { subject: string; from: string } {
  const lines = (note ?? "").split("\n").map((line) => line.trim());
  return {
    subject: lines.find((line) => line.startsWith("邮件主题："))?.slice(5).trim() ?? "",
    from: lines.find((line) => line.startsWith("来自："))?.slice(3).trim() ?? "",
  };
}

/**
 * What to offer when the applicant says 「以后这类邮件…」 on one mail: its
 * subject without the company and the 【】 brackets around it (「面试满意度调查」),
 * and its sender — but not a shared recruiting system's address, which every
 * company on that system sends from.
 */
export function suggestMailRule(mail: { subject: string; from: string; company?: string | null }): { subject: string; from: string; sharedSender: boolean } {
  let subject = mail.subject.normalize("NFKC").replace(/[【\[][^】\]]{0,30}[】\]]/g, " ");
  if (mail.company) subject = subject.split(mail.company).join(" ");
  subject = subject.replace(/来自|的|诚邀您?|邀请您?|您|你/g, " ").replace(/[：:|｜\-—_]+/g, " ").replace(/\s+/g, " ").trim();
  const words = subject.split(" ").filter((word) => word.length >= 2).sort((a, b) => b.length - a.length);
  const sharedSender = /(?:^|[@.])(?:mokahr|hotjob|ibeisen|italent|joinus|feishu|zhiye|51job|dayee|nowcoder|liepin|zhaopin|wintalent|mail\.hire|beisen)\b/i.test(mail.from) || /^(?:no-?reply|noreply|donotreply|notice|notification|system)/i.test(mail.from);
  return { subject: (words[0] ?? subject).slice(0, 40), from: mail.from.slice(0, 80), sharedSender };
}

export const MAIL_RULE_ACTION_LABELS: Record<MailRuleAction, string> = {
  ignore: "忽略，不读",
  "no-calendar": "只记待办，不自动进日历",
};
export const MAIL_RULE_FIELD_LABELS: Record<MailRuleField, string> = { from: "发件人包含", subject: "主题包含" };
