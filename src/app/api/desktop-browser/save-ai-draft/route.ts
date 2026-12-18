import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";

const bodySchema = z.object({
  url: z.string().max(2000),
  contextKey: z.string().max(16384).optional(),
  positionId: z.string().max(100).optional(),
  resumeVersionId: z.string().min(1).optional(),
  rememberGlobally: z.boolean().optional(),
  items: z
    .array(
      z.object({
        label: z.string().trim().min(1).max(500),
        value: z.string().trim().min(1).max(10000),
        section: z.string().trim().max(120).optional(),
        rememberGlobally: z.boolean().optional(),
      })
    )
    .min(1)
    .max(60),
});

const SENSITIVE_LABEL = /密码|验证码|身份证|银行卡|护照|户口|家庭住址|紧急联系人|password|captcha|passport|social security|bank account/i;

/**
 * One entry's own answer (this school's 论文, that internship's 描述) is not a fact about the
 * applicant: kept for the page, never for every future form. 「论文：无」 written for a summer
 * school once replaced the real thesis title in the shared memory.
 */
const ENTRY_SECTION = /教育|实习|工作经|项目|在校|校园|获奖|奖励|荣誉|论文|专利|证书|education|experience|project|award/i;

function normalizeLabelKey(label: string): string {
  return label.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").replace(/[?？*＊:：]+$/, "");
}

function fallbackContextKey(rawUrl: string): string | null {
  try {
    const u = new URL(rawUrl);
    if (!/^https?:$/i.test(u.protocol)) return null;
    for (const k of [...u.searchParams.keys()]) {
      if (/^(utm_.+|gclid|fbclid)$/i.test(k)) u.searchParams.delete(k);
    }
    u.searchParams.sort();
    return `page:v2:${u.href}`;
  } catch {
    return null;
  }
}

export async function POST(request: Request) {
  const user = await requireUser();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: "参数格式无效" }, { status: 400 });
  }
  const input = parsed.data;
  if (input.positionId) {
    const pos = await db.position.findFirst({ where: { id: input.positionId, userId: user.id }, select: { id: true } });
    if (!pos) return NextResponse.json({ error: "关联岗位不存在" }, { status: 404 });
  }
  if (input.resumeVersionId) {
    const rv = await db.resumeVersion.findFirst({ where: { id: input.resumeVersionId, userId: user.id }, select: { id: true } });
    if (!rv) return NextResponse.json({ error: "关联简历不存在" }, { status: 404 });
  }

  const contextKey = input.positionId
    ? `job:v1:${input.positionId}`
    : input.contextKey?.trim() || fallbackContextKey(input.url);
  const keepsGlobally = (item: (typeof input.items)[number]) =>
    !!(item.rememberGlobally ?? input.rememberGlobally) && !ENTRY_SECTION.test(item.section ?? "");
  const anyGlobal = input.items.some(keepsGlobally);
  if (!contextKey && !anyGlobal) {
    return NextResponse.json({ saved: 0, savedGlobal: 0 });
  }

  const existing = contextKey
    ? await db.autofillAnswer.findMany({
        where: { userId: user.id, contextKey },
        orderBy: { updatedAt: "desc" },
      })
    : [];
  const byKey = new Map<string, (typeof existing)[number]>();
  for (const row of existing) {
    const key = normalizeLabelKey(row.questionLabel);
    if (!byKey.has(key)) byKey.set(key, row);
  }

  const existingGlobal = anyGlobal
    ? await db.autofillAnswer.findMany({
        where: { userId: user.id, contextKey: null },
        orderBy: { updatedAt: "desc" },
      })
    : [];
  const byGlobalKey = new Map<string, (typeof existingGlobal)[number]>();
  for (const row of existingGlobal) {
    const key = normalizeLabelKey(row.questionLabel);
    if (!byGlobalKey.has(key)) byGlobalKey.set(key, row);
  }

  let saved = 0;
  let savedGlobal = 0;
  for (const item of input.items) {
    if (SENSITIVE_LABEL.test(item.label) || /\d{17}[\dXx]/.test(item.value)) continue;
    const questionLabel = item.section ? `${item.section} · ${item.label}`.slice(0, 500) : item.label;
    const key = normalizeLabelKey(questionLabel);
    const kind = item.value.length > 60 ? "essay" : "short";
    if (contextKey) {
      const hit = byKey.get(key) || byKey.get(normalizeLabelKey(item.label));
      if (hit) {
        await db.autofillAnswer.update({
          where: { id: hit.id },
          data: {
            answer: item.value,
            confirmed: true,
            kind,
            ...(input.resumeVersionId ? { resumeVersionId: input.resumeVersionId } : {}),
          },
        });
      } else {
        const created = await db.autofillAnswer.create({
          data: {
            userId: user.id,
            resumeVersionId: input.resumeVersionId ?? null,
            questionLabel,
            answer: item.value,
            kind,
            confirmed: true,
            contextKey,
          },
        });
        byKey.set(key, created);
      }
      saved++;
    }
    if (keepsGlobally(item)) {
      const globalLabel = item.label.slice(0, 500);
      const globalKey = normalizeLabelKey(globalLabel);
      const globalHit = byGlobalKey.get(globalKey);
      if (globalHit) {
        await db.autofillAnswer.update({
          where: { id: globalHit.id },
          data: {
            answer: item.value,
            confirmed: true,
            kind,
          },
        });
      } else {
        const createdGlobal = await db.autofillAnswer.create({
          data: {
            userId: user.id,
            resumeVersionId: null,
            questionLabel: globalLabel,
            answer: item.value,
            kind,
            confirmed: true,
            contextKey: null,
          },
        });
        byGlobalKey.set(globalKey, createdGlobal);
      }
      savedGlobal++;
    }
  }

  return NextResponse.json({ saved, savedGlobal });
}
