import { NextResponse } from "next/server";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { MEMORY_CATEGORY_IDS, memoryCaptureSchema, memorySourceUrl, normalizeMemoryText } from "@/lib/application-memory";
import { ACCOUNT_PAGE, isNoiseAnswer, stageApplicationChanges, loadVisiblePending, type PendingAnswer } from "@/lib/pending-application-change";
import { applicationDraftSchema, storeApplicationDraft } from "@/lib/application-draft-store";
import { companySpecificQuestion, semanticMemoryLabel } from "@/lib/autofill-answer-scope";

const bodySchema = z.object({
  // Older browser clients omit mode. They must also stage, never silently
  // confirm content. Only explicit immediateConfirm (from real user edits) or
  // the review action can promote an answer to confirmed memory.
  mode: z.literal("stage").default("stage"),
  immediateConfirm: z.boolean().default(false),
  resumeVersionId: z.string().min(1).nullish(),
  variantId: z.string().max(100).nullish(),
  contextKey: z.string().max(16384).nullable(),
  sourceUrl: z.string().max(16384),
  draft: applicationDraftSchema.optional(),
  withdrawals: z.array(z.discriminatedUnion("kind", [z.object({ kind: z.literal("answer"), fieldKey: z.string().min(1).max(2000) }), z.object({ kind: z.literal("record"), category: z.enum(MEMORY_CATEGORY_IDS), captureKey: z.string().min(1).max(200) })])).max(250).default([]),
  records: z.array(memoryCaptureSchema).max(80).default([]),
  answers: z.array(z.object({
    questionLabel: z.string().trim().min(2).max(500), answer: z.string().trim().min(1).max(10000),
    answerId: z.string().optional(), fieldKey: z.string().max(2000).optional(),
    kind: z.enum(["essay", "short", "field", "choice"]).default("essay").transform((k) => (k === "choice" ? "field" : k)),
    // Which 网申资料 field the page's own label maps to (研究方向 → researchDirection).
    profileKey: z.string().max(40).optional(),
    userEdited: z.boolean().optional(),
    crossSite: z.boolean().optional(),
  })).max(250).default([]),
}).refine((body) => body.draft || body.answers.length + body.records.length + body.withdrawals.length > 0, "没有可保存的内容");

export async function POST(request: Request) {
  const user = await requireUser();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "请求格式不对" }, { status: 400 });
  const input = parsed.data;
  const sourceUrl = memorySourceUrl(input.sourceUrl);
  if (!sourceUrl) return NextResponse.json({ error: "需要有效的来源网页" }, { status: 400 });
  if (input.resumeVersionId && !await db.resumeVersion.findFirst({ where: { id: input.resumeVersionId, userId: user.id } })) return NextResponse.json({ error: "选的简历不存在" }, { status: 400 });
  const jobId = input.contextKey?.startsWith("job:v1:") ? input.contextKey.slice(7) : null;
  if (jobId && !await db.position.findFirst({ where: { id: jobId, userId: user.id } })) return NextResponse.json({ error: "关联岗位不存在" }, { status: 400 });
  if (input.draft && (input.draft.contextKey !== input.contextKey || input.draft.url !== input.sourceUrl || (input.draft.resumeVersionId || "") !== (input.resumeVersionId || "") || (input.draft.variantId || "") !== (input.variantId || ""))) return NextResponse.json({ error: "草稿的岗位、页面或资料方案不一致" }, { status: 400 });
  const result = await db.$transaction(async (tx) => {
    if (input.draft) await storeApplicationDraft(tx, user.id, input.draft);
    const stageResult = await stageApplicationChanges(tx, user.id, { ...input, sourceUrl });
    let autoConfirmed = 0;
    let promotedPending = 0;
    if (input.immediateConfirm && !ACCOUNT_PAGE.test(sourceUrl)) {
      const candidates = input.answers.filter((a) => a.userEdited !== false && !isNoiseAnswer(a, sourceUrl));
      if (candidates.length > 0) {
        const pendingRows = await tx.pendingApplicationChange.findMany({
          where: { userId: user.id, contextKey: input.contextKey, sourceUrl, status: "pending", kind: "answer" },
        });
        for (const a of candidates) {
          const isCompanySpecific = companySpecificQuestion(a.questionLabel);
          const scope = a.crossSite === false || (a.crossSite !== true && isCompanySpecific) ? input.contextKey : null;
          const label = a.kind === "essay" ? a.questionLabel.trim() : semanticMemoryLabel(a.questionLabel);
          const existing = (await tx.autofillAnswer.findMany({
            where: { userId: user.id, confirmed: true, kind: a.kind, contextKey: scope },
            orderBy: { updatedAt: "desc" },
          })).find((item) => normalizeMemoryText(item.questionLabel) === normalizeMemoryText(label));
          if (!existing) {
            await tx.autofillAnswer.create({
              data: {
                userId: user.id,
                resumeVersionId: input.resumeVersionId || null,
                questionLabel: label,
                answer: a.answer,
                kind: a.kind,
                contextKey: scope,
                confirmed: true,
              },
            });
            autoConfirmed++;
          } else if (existing.answer !== a.answer) {
            await tx.autofillAnswer.update({
              where: { id: existing.id },
              data: { answer: a.answer, questionLabel: label },
            });
            autoConfirmed++;
          }
          for (const pRow of pendingRows) {
            const payload = pRow.payload as PendingAnswer;
            const matchByKey = a.fieldKey && payload.fieldKey && a.fieldKey === payload.fieldKey;
            const matchByLabel = normalizeMemoryText(payload.questionLabel) === normalizeMemoryText(a.questionLabel);
            if (pRow.status === "pending" && (matchByKey || matchByLabel)) {
              await tx.pendingApplicationChange.update({
                where: { id: pRow.id },
                data: { status: "accepted", revision: { increment: 1 } },
              });
              pRow.status = "accepted";
              promotedPending++;
            }
          }
        }
      }
    }
    const pendingTotal = (await loadVisiblePending(tx, user.id)).length;
    const pending = Math.max(0, stageResult.staged - promotedPending);
    return { ...stageResult, pending, autoConfirmed, pendingTotal };
  });
  const saved = result.autoConfirmed + result.learned.length;
  if (result.pending || result.learned.length || result.autoConfirmed) revalidatePath("/settings");
  return NextResponse.json({
    ok: true,
    saved,
    pending: result.pending,
    autoConfirmed: result.autoConfirmed,
    pendingTotal: result.pendingTotal,
    draftSaved: !!input.draft,
    processed: result.processed,
    unchanged: Math.max(0, result.processed - result.pending - saved),
    learned: result.learned,
  });
}
