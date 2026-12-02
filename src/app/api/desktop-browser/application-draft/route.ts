import { NextResponse } from "next/server";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { applicationDraftKey, applicationDraftSchema, DEFAULT_DRAFT_NAME, DRAFT_SENT_GRACE_MS, draftAnsweredCount, draftWasSent, lastRecordedByEmployer, storeApplicationDraft } from "@/lib/application-draft-store";

export async function GET(request: Request) {
  const user = await requireUser();
  const params = new URL(request.url).searchParams;
  const contextKey = params.get("contextKey");
  if (contextKey) {
    const input = { contextKey, url: params.get("url") || "", resumeVersionId: params.get("resumeVersionId"), variantId: params.get("variantId") };
    const key = input.url ? applicationDraftKey(input) : contextKey;
    let row = await db.applicationDraft.findUnique({ where: { userId_contextKey: { userId: user.id, contextKey: key } } });
    // Read old v1 drafts only if every material context field matches.
    if (!row && input.url) {
      const legacy = await db.applicationDraft.findUnique({ where: { userId_contextKey: { userId: user.id, contextKey } } });
      const content = legacy?.content as { url?: string; resumeVersionId?: string; variantId?: string } | undefined;
      if (content?.url === input.url && (content?.resumeVersionId || "") === (input.resumeVersionId || "") && (content?.variantId || "") === (input.variantId || "")) row = legacy;
    }
    return NextResponse.json(row);
  }
  // 「继续网申」 lists only real application forms not yet sent: a draft is saved
  // for any page with boxes (search engines, login pages, a company's 订阅 box).
  const days = Math.min(365, Math.max(0, Number(params.get("days")) || 0));
  const rows = await db.applicationDraft.findMany({
    where: { userId: user.id, ...(days ? { updatedAt: { gte: new Date(Date.now() - days * 86_400_000) } } : {}) },
    orderBy: { updatedAt: "desc" },
    take: 300,
  });
  const useful = rows
    .map((row) => ({ row, answered: draftAnsweredCount(row.content), context: (row.content as { contextKey?: string }).contextKey || row.contextKey }))
    .filter((item) => item.answered > 0);
  const positionIdOf = (context: string) => (context.startsWith("job:v1:") ? context.slice(7).split("|")[0] : null);
  const positionIds = [...new Set(useful.map((item) => positionIdOf(item.context)).filter((id): id is string => !!id))];
  const oldest = useful.reduce((min, item) => Math.min(min, item.row.updatedAt.getTime()), Date.now());
  const [recorded, positions] = await Promise.all([
    // 投递 recorded since the oldest draft: a form whose employer got one after it was last touched was sent.
    useful.length ? db.application.findMany({ where: { userId: user.id, applyUrl: { not: null }, createdAt: { gte: new Date(oldest - DRAFT_SENT_GRACE_MS) } }, select: { applyUrl: true, createdAt: true } }) : [],
    positionIds.length ? db.position.findMany({ where: { userId: user.id, id: { in: positionIds } }, select: { id: true, title: true, status: true, company: { select: { name: true } } } }) : [],
  ]);
  const lastByEmployer = lastRecordedByEmployer(recorded);
  const positionById = new Map(positions.map((position) => [position.id, position]));
  const hostOf = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url; } };
  return NextResponse.json(useful.flatMap(({ row, answered, context }) => {
    const position = positionIdOf(context) ? positionById.get(positionIdOf(context)!) : undefined;
    if (position?.status === "APPLIED" || draftWasSent(row.url, row.updatedAt, lastByEmployer)) return [];
    const name = position ? `${position.company.name} · ${position.title}` : row.name && row.name !== DEFAULT_DRAFT_NAME ? row.name : `${hostOf(row.url)} 的网申表`;
    return [{ id: row.id, name, url: row.url, updatedAt: row.updatedAt, contextKey: context, answered }];
  }).slice(0, 50));
}
export async function POST(request: Request) {
  const user = await requireUser();
  const result = applicationDraftSchema.safeParse(await request.json().catch(() => null));
  if (!result.success) return NextResponse.json({ error: "草稿格式无效" }, { status: 400 });
  const input = result.data;
  if (input.positionId && !await db.position.findFirst({ where: { id: input.positionId, userId: user.id } })) return NextResponse.json({ error: "岗位不存在" }, { status: 400 });
  if (input.resumeVersionId && !await db.resumeVersion.findFirst({ where: { id: input.resumeVersionId, userId: user.id } })) return NextResponse.json({ error: "简历不存在" }, { status: 400 });
  await db.$transaction((tx) => storeApplicationDraft(tx, user.id, input));
  return NextResponse.json({ ok: true });
}
export async function DELETE(request: Request) {
  const user = await requireUser();
  const id = new URL(request.url).searchParams.get("id");
  if (id) await db.applicationDraft.deleteMany({ where: { id, userId: user.id } });
  return NextResponse.json({ ok: true });
}
