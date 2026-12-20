import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { atsFamilyFor } from "@/lib/ats-family";
import { PROFILE_REF_REGEX } from "@/lib/autofill-readiness";
import { requireUser } from "@/lib/session";

const schema = z.object({
  contextKey: z.string().min(1).max(16384),
  url: z.string().max(2000).optional(),
  mappings: z.array(z.object({ fieldKey: z.string().min(1).max(2000), ref: z.string().max(3000) })).max(500),
});
export async function POST(request: Request) {
  const user = await requireUser();
  const input = schema.safeParse(await request.json().catch(() => null));
  if (!input.success) return NextResponse.json({ error: "字段对应关系无效" }, { status: 400 });
  const validMappings = input.data.mappings.filter((m) => PROFILE_REF_REGEX.test(m.ref));
  if (input.data.mappings.length > 0 && validMappings.length === 0) {
    return NextResponse.json({ error: "字段对应关系无效" }, { status: 400 });
  }
  const family = atsFamilyFor(input.data.url || input.data.contextKey);
  await db.$transaction(async (tx) => {
    const saved = await tx.user.findUniqueOrThrow({ where: { id: user.id }, select: { autofillMappings: true } });
    const existing = Array.isArray(saved.autofillMappings) ? saved.autofillMappings as { contextKey: string; fieldKey: string; ref: string; atsFamily?: string }[] : [];
    const mappings = validMappings.map((m) => ({ ...m, contextKey: input.data.contextKey, ...(family ? { atsFamily: family } : {}) }));
    await tx.user.update({ where: { id: user.id }, data: { autofillMappings: [...existing.filter((m) => !mappings.some((n) => n.contextKey === m.contextKey && n.fieldKey === m.fieldKey)), ...mappings].slice(-1000) } });
  });
  return NextResponse.json({ ok: true, saved: validMappings.length });
}
