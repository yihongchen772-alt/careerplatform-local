import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { atsFamilyFor } from "@/lib/ats-family";
import { semanticMemoryLabel } from "@/lib/autofill-answer-scope";
import {
  EXTRA_FIELDS,
  PERSONAL_FIELDS,
  SOCIAL_FIELDS,
  parseApplicationProfile,
} from "@/lib/application-profile";
import {
  FORBIDDEN_MEMORY_LABEL_RE,
  IMPORTED_MEMORY_DIGEST,
  PROFILE_REF_REGEX,
  SITE_SCOPE_FIELD_ONLY_ERROR,
  buildMemoryHubPayload,
  buildPortableRulesPack,
  enrichStoredMappings,
  memoryHubAnswerWhere,
  normalizeRuleText,
  normalizeStoredMappings,
  planPortableRulesPackImport,
  resolveScopeTransition,
  toMemoryHubAnswerItem,
} from "@/lib/autofill-readiness";

const ALLOWED_EXTRAS_KEYS = new Set<string>([
  ...EXTRA_FIELDS.map((f) => f.key),
  ...PERSONAL_FIELDS.map((f) => f.key),
  ...SOCIAL_FIELDS.map((f) => f.key),
  "recruitmentType",
]);

const MEMORY_ROW_SELECT = {
  id: true,
  questionLabel: true,
  answer: true,
  kind: true,
  confirmed: true,
  contextKey: true,
  contextDigest: true,
  createdAt: true,
  updatedAt: true,
} as const;

async function loadMemoryHubSnapshot(userId: string) {
  const [user, answers, attachments, resumes, pendingChangesCount] = await Promise.all([
    db.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        name: true,
        phone: true,
        contactEmail: true,
        gender: true,
        birthDate: true,
        school: true,
        targetTrack: true,
        graduationYear: true,
        skills: true,
        preferredCities: true,
        expectedSalaryMin: true,
        applicationProfile: true,
        autofillMappings: true,
      },
    }),
    // Confirmed memories plus imported ones awaiting confirmation — never the AI draft cache.
    db.autofillAnswer.findMany({
      where: memoryHubAnswerWhere(userId),
      orderBy: [{ updatedAt: "desc" }, { createdAt: "desc" }],
      select: MEMORY_ROW_SELECT,
    }),
    db.attachment.findMany({
      where: { userId, applicationId: null },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, url: true, category: true, applicationId: true },
    }),
    db.resumeVersion.findMany({
      where: { userId },
      orderBy: [{ isDefault: "desc" }, { createdAt: "desc" }],
      select: { id: true, name: true, fileUrl: true, isDefault: true },
    }),
    db.pendingApplicationChange.count({
      where: { userId, status: "pending" },
    }),
  ]);

  const payload = buildMemoryHubPayload({ user, answers, attachments, resumes, pendingChangesCount });
  return {
    ...payload,
    rawMappings: normalizeStoredMappings(user.autofillMappings),
    rawAnswers: answers,
  };
}

export async function GET(request: Request) {
  const user = await requireUser();
  const params = new URL(request.url).searchParams;
  const q = (params.get("q") || "").trim().toLowerCase();
  const scope = (params.get("scope") || "all").trim().toLowerCase();
  const category = (params.get("category") || "all").trim().toLowerCase();

  const snapshot = await loadMemoryHubSnapshot(user.id);

  let memories = snapshot.memories;
  if (scope === "cross") {
    memories = memories.filter((m) => m.confirmed && m.contextKey === null);
  } else if (scope === "site") {
    memories = memories.filter((m) => m.confirmed && m.contextKey !== null);
  } else if (scope === "pending") {
    memories = memories.filter((m) => !m.confirmed);
  }

  if (category === "field") {
    memories = memories.filter((m) => m.kind === "field");
  } else if (category === "short") {
    memories = memories.filter((m) => m.kind === "short");
  } else if (category === "essay") {
    memories = memories.filter((m) => m.kind === "essay");
  } else if (category === "answer") {
    memories = memories.filter((m) => m.kind !== "field");
  }

  let mappings = snapshot.mappings;
  if (q) {
    memories = memories.filter((m) =>
      `${m.questionLabel} ${m.semanticKey} ${m.answer} ${m.scopeLabel} ${m.host ?? ""}`
        .toLowerCase()
        .includes(q)
    );
    mappings = mappings.filter((m) =>
      `${m.host} ${m.fieldKey} ${m.profileRef} ${m.profileRefLabel} ${m.atsFamily ?? ""} ${m.atsFamilyLabel ?? ""}`
        .toLowerCase()
        .includes(q)
    );
  }

  return NextResponse.json({
    memories,
    mappings,
    readiness: snapshot.readiness,
    stats: snapshot.stats,
  });
}

const patchMemorySchema = z.object({
  target: z.literal("memory").optional(),
  id: z.string().trim().min(1).max(80),
  label: z.string().trim().min(1).max(500).optional(),
  value: z.string().trim().min(1).max(10000).optional(),
  confirmed: z.boolean().optional(),
  kind: z.enum(["field", "short", "essay"]).optional(),
  scope: z.enum(["crossSite", "site"]).optional(),
  host: z.string().trim().max(500).optional(),
});

const patchMappingSchema = z.object({
  target: z.literal("mapping"),
  contextKey: z.string().trim().min(1).max(16384),
  fieldKey: z.string().trim().min(1).max(2000),
  profileRef: z.string().trim().min(1).max(3000),
  atsFamily: z.string().trim().max(60).nullable().optional(),
});

export async function PATCH(request: Request) {
  const user = await requireUser();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式不对" }, { status: 400 });
  }

  if ((body as { target?: unknown }).target === "mapping") {
    const parsed = patchMappingSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "映射参数无效" }, { status: 400 });
    }
    if (!PROFILE_REF_REGEX.test(parsed.data.profileRef)) {
      return NextResponse.json({ error: "档案槽位标识无效" }, { status: 400 });
    }

    const updatedItem = await db.$transaction(async (tx) => {
      const userRow = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { autofillMappings: true },
      });
      const existing = normalizeStoredMappings(userRow.autofillMappings);
      const idx = existing.findIndex(
        (m) => m.contextKey === parsed.data.contextKey && m.fieldKey === parsed.data.fieldKey
      );
      if (idx === -1) return null;
      const resolvedFamily =
        parsed.data.atsFamily === null
          ? undefined
          : parsed.data.atsFamily || existing[idx].atsFamily || atsFamilyFor(existing[idx].contextKey) || undefined;
      const nextEntry = {
        contextKey: existing[idx].contextKey,
        fieldKey: existing[idx].fieldKey,
        ref: parsed.data.profileRef,
        ...(resolvedFamily ? { atsFamily: resolvedFamily } : {}),
      };
      const nextList = [...existing];
      nextList[idx] = nextEntry;
      await tx.user.update({
        where: { id: user.id },
        data: { autofillMappings: nextList as Prisma.InputJsonValue },
      });
      return enrichStoredMappings([nextEntry])[0];
    });

    if (!updatedItem) {
      return NextResponse.json({ error: "未找到对应的字段映射规则" }, { status: 404 });
    }

    revalidatePath("/settings");
    revalidatePath("/browser");
    return NextResponse.json({ ok: true, mapping: updatedItem });
  }

  const parsed = patchMemorySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数格式不对" }, { status: 400 });
  }
  const input = parsed.data;
  if (input.label && FORBIDDEN_MEMORY_LABEL_RE.test(input.label)) {
    return NextResponse.json({ error: "密码、验证码等敏感认证字段不允许存入记忆库" }, { status: 400 });
  }

  // Only rows the hub lists can be edited here (never the AI draft cache).
  const existing = await db.autofillAnswer.findFirst({
    where: { id: input.id, ...memoryHubAnswerWhere(user.id) },
  });
  if (!existing) {
    return NextResponse.json({ error: "这条记忆不存在或已被删除" }, { status: 404 });
  }
  if (input.confirmed === false && existing.confirmed) {
    return NextResponse.json({ error: "已确认的记忆不能改回待确认；不再需要的话请直接删除" }, { status: 400 });
  }

  const nextKind = input.kind ?? existing.kind;
  // Keeps a page / portal / job binding unless the user really moves it to another domain.
  const scopeResult = resolveScopeTransition(existing.contextKey, input.scope, input.host, nextKind);
  if (!scopeResult.ok) {
    return NextResponse.json({ error: scopeResult.error }, { status: 400 });
  }
  if (
    nextKind !== "field" &&
    scopeResult.nextContextKey?.startsWith("host:") &&
    (nextKind !== existing.kind || scopeResult.nextContextKey !== existing.contextKey)
  ) {
    return NextResponse.json({ error: SITE_SCOPE_FIELD_ONLY_ERROR }, { status: 400 });
  }

  const nextLabel = input.label
    ? nextKind === "essay"
      ? input.label
      : semanticMemoryLabel(input.label)
    : existing.questionLabel;
  const nextConfirmed = input.confirmed ?? existing.confirmed;

  const updated = await db.autofillAnswer.update({
    where: { id: existing.id },
    data: {
      questionLabel: nextLabel,
      answer: input.value ?? existing.answer,
      kind: nextKind,
      confirmed: nextConfirmed,
      contextKey: scopeResult.nextContextKey,
      // A confirmed import becomes an ordinary memory.
      ...(nextConfirmed && existing.contextDigest === IMPORTED_MEMORY_DIGEST ? { contextDigest: null } : {}),
    },
    select: MEMORY_ROW_SELECT,
  });

  revalidatePath("/settings");
  revalidatePath("/browser");
  return NextResponse.json({ ok: true, memory: toMemoryHubAnswerItem(updated) });
}

const deleteSchema = z.object({
  id: z.string().trim().min(1).max(80).optional(),
  ids: z.array(z.string().trim().min(1).max(80)).max(200).optional(),
  mapping: z
    .object({
      contextKey: z.string().min(1).max(16384),
      fieldKey: z.string().min(1).max(2000),
    })
    .optional(),
  mappings: z
    .array(
      z.object({
        contextKey: z.string().min(1).max(16384),
        fieldKey: z.string().min(1).max(2000),
      })
    )
    .max(200)
    .optional(),
});

export async function DELETE(request: Request) {
  const user = await requireUser();
  const urlId = new URL(request.url).searchParams.get("id");
  const body = await request.json().catch(() => null);
  const parsed = deleteSchema.safeParse(body ?? (urlId ? { id: urlId } : {}));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "删除参数无效" }, { status: 400 });
  }

  const memoryIds = [
    ...(parsed.data.id ? [parsed.data.id] : []),
    ...(parsed.data.ids ?? []),
  ];
  const mappingTargets = [
    ...(parsed.data.mapping ? [parsed.data.mapping] : []),
    ...(parsed.data.mappings ?? []),
  ];

  if (memoryIds.length === 0 && mappingTargets.length === 0) {
    return NextResponse.json({ error: "请提供要删除的记忆 ID 或映射键" }, { status: 400 });
  }

  const result = await db.$transaction(async (tx) => {
    let deletedMemories = 0;
    let deletedMappings = 0;

    if (memoryIds.length > 0) {
      const del = await tx.autofillAnswer.deleteMany({
        where: { userId: user.id, id: { in: memoryIds } },
      });
      deletedMemories = del.count;
    }

    if (mappingTargets.length > 0) {
      const userRow = await tx.user.findUniqueOrThrow({
        where: { id: user.id },
        select: { autofillMappings: true },
      });
      const existing = normalizeStoredMappings(userRow.autofillMappings);
      const removeKeys = new Set(mappingTargets.map((m) => `${m.contextKey}::${m.fieldKey}`));
      const next = existing.filter((m) => !removeKeys.has(`${m.contextKey}::${m.fieldKey}`));
      deletedMappings = existing.length - next.length;
      if (deletedMappings > 0) {
        await tx.user.update({
          where: { id: user.id },
          data: { autofillMappings: next as Prisma.InputJsonValue },
        });
      }
    }

    return { deletedMemories, deletedMappings };
  });

  revalidatePath("/settings");
  revalidatePath("/browser");
  return NextResponse.json({ ok: true, ...result });
}

const createMemorySchema = z.object({
  action: z.literal("create-memory"),
  label: z.string().trim().min(1, "请填写字段或问题名称").max(500),
  value: z.string().trim().min(1, "请填写记忆内容").max(10000),
  kind: z.enum(["field", "short", "essay"]).default("field"),
  scope: z.enum(["crossSite", "site"]).default("crossSite"),
  host: z.string().trim().max(500).optional(),
});

const quickFillSchema = z.object({
  action: z.literal("quick-fill-profile"),
  fields: z.record(z.string().max(60), z.string().trim().max(2000)).default({}),
  customField: z
    .object({
      label: z.string().trim().min(1).max(40),
      value: z.string().trim().max(500),
    })
    .optional(),
});

const exportPackSchema = z.object({
  action: z.literal("export-pack"),
  includeGenericMemories: z.boolean().default(false),
  selectedMemoryIds: z.array(z.string().trim().min(1).max(80)).max(200).optional(),
});

const importPackSchema = z.object({
  action: z.literal("import-pack"),
  pack: z.unknown(),
  overwrite: z.boolean().default(false),
});

/** A quick-fill the server turns down instead of silently dropping or blanking saved data. */
class QuickFillError extends Error {}

function clip(value: string | undefined, max: number): string {
  return (value ?? "").trim().slice(0, max);
}

/** 语种 for a new language row, from the exam name (blank lets the filler fall back to 英语). */
function inferExamLanguage(examName: string): string {
  const named = /(日语|韩语|法语|德语|西班牙语|俄语|意大利语|葡萄牙语|阿拉伯语)/.exec(examName);
  if (named) return named[1];
  if (/cet|雅思|托福|tem|英语|ielts|toefl|gre|gmat|pte|bec/i.test(examName)) return "英语";
  return "";
}

export async function POST(request: Request) {
  const user = await requireUser();
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== "object") {
    return NextResponse.json({ error: "请求体格式不对" }, { status: 400 });
  }

  const action = (body as { action?: unknown }).action;

  // 1. Create a new memory rule directly in the hub
  if (action === "create-memory") {
    const parsed = createMemorySchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "参数无效" }, { status: 400 });
    }
    const input = parsed.data;
    if (FORBIDDEN_MEMORY_LABEL_RE.test(input.label)) {
      return NextResponse.json({ error: "密码、验证码等敏感认证字段不允许存入记忆库" }, { status: 400 });
    }
    // 简答 / 开放题 cannot be bound to a domain: answer reuse never matches host keys.
    const scopeRes = resolveScopeTransition(null, input.scope, input.host, input.kind);
    if (!scopeRes.ok) {
      return NextResponse.json({ error: scopeRes.error }, { status: 400 });
    }

    const finalLabel = input.kind === "essay" ? input.label : semanticMemoryLabel(input.label);
    const { row, updated } = await db.$transaction(async (tx) => {
      // Merge into a listed memory only — the AI draft cache is not the user's memory.
      const existingList = await tx.autofillAnswer.findMany({
        where: { ...memoryHubAnswerWhere(user.id), kind: input.kind, contextKey: scopeRes.nextContextKey },
        orderBy: { updatedAt: "desc" },
      });
      const matched = existingList.find(
        (item) => normalizeRuleText(item.questionLabel) === normalizeRuleText(finalLabel)
      );
      if (matched) {
        const up = await tx.autofillAnswer.update({
          where: { id: matched.id },
          data: {
            questionLabel: finalLabel,
            answer: input.value,
            confirmed: true,
            ...(matched.contextDigest === IMPORTED_MEMORY_DIGEST ? { contextDigest: null } : {}),
          },
          select: MEMORY_ROW_SELECT,
        });
        return { row: up, updated: true };
      }
      const created = await tx.autofillAnswer.create({
        data: {
          userId: user.id,
          questionLabel: finalLabel,
          answer: input.value,
          kind: input.kind,
          contextKey: scopeRes.nextContextKey,
          // Typed in by the user, so it is confirmed (an unconfirmed row would drop out of the hub).
          confirmed: true,
        },
        select: MEMORY_ROW_SELECT,
      });
      return { row: created, updated: false };
    });

    revalidatePath("/settings");
    revalidatePath("/browser");
    return NextResponse.json({ ok: true, memory: toMemoryHubAnswerItem(row), updated });
  }

  // 2. Inline one-click quick-fill from Readiness Audit card
  if (action === "quick-fill-profile") {
    const parsed = quickFillSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "资料参数无效" }, { status: 400 });
    }
    // Only filled-in inputs are applied: a blank input never clears anything already saved.
    const fields: Record<string, string> = {};
    for (const [key, value] of Object.entries(parsed.data.fields)) {
      const trimmed = value.trim();
      if (trimmed) fields[key] = trimmed;
    }
    const customField =
      parsed.data.customField && parsed.data.customField.value.trim() ? parsed.data.customField : null;
    if (Object.keys(fields).length === 0 && !customField) {
      return NextResponse.json({ error: "请先填写至少一项内容再保存" }, { status: 400 });
    }

    if (fields["user.contactEmail"] && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(fields["user.contactEmail"])) {
      return NextResponse.json({ error: "请输入有效的联系邮箱格式" }, { status: 400 });
    }
    let parsedGradYear: number | undefined;
    if (fields["user.graduationYear"]) {
      const yr = Number(fields["user.graduationYear"]);
      if (!Number.isInteger(yr) || yr < 1990 || yr > 2040) {
        return NextResponse.json({ error: "毕业年份请输入 1990–2040 之间的整数" }, { status: 400 });
      }
      parsedGradYear = yr;
    }
    if (fields["language.score"] && !fields["language.name"]) {
      return NextResponse.json({ error: "请先选择考试 / 等级（如 CET-6），再填写分数" }, { status: 400 });
    }
    if ((fields["award.level"] || fields["award.date"]) && !fields["award.name"]) {
      return NextResponse.json({ error: "请先填写奖项名称，再填写级别或日期" }, { status: 400 });
    }

    let changed = false;
    try {
      changed = await db.$transaction(async (tx) => {
        const current = await tx.user.findUniqueOrThrow({
          where: { id: user.id },
          select: {
            name: true,
            phone: true,
            contactEmail: true,
            gender: true,
            birthDate: true,
            school: true,
            graduationYear: true,
            skills: true,
            preferredCities: true,
            applicationProfile: true,
          },
        });

        const rawAppObj =
          current.applicationProfile &&
          typeof current.applicationProfile === "object" &&
          !Array.isArray(current.applicationProfile)
            ? (current.applicationProfile as Record<string, unknown>)
            : {};
        const profile = parseApplicationProfile(current.applicationProfile);
        const profileBefore = JSON.stringify(profile);
        const userPatch: Prisma.UserUpdateInput = {};

        const userText: Array<["name" | "phone" | "contactEmail" | "gender" | "birthDate" | "school" | "preferredCities" | "skills", number]> = [
          ["name", 60],
          ["phone", 30],
          ["contactEmail", 120],
          ["gender", 20],
          ["birthDate", 20],
          ["school", 80],
          ["preferredCities", 200],
          ["skills", 500],
        ];
        for (const [key, max] of userText) {
          const next = clip(fields[`user.${key}`], max);
          if (next && next !== (current[key] ?? "")) userPatch[key] = next;
        }
        if (parsedGradYear !== undefined && parsedGradYear !== current.graduationYear) {
          userPatch.graduationYear = parsedGradYear;
        }
        if (fields["user.skills"] && profile.skills.length === 0) {
          // Structure the typed skills once; the level stays blank rather than guessed.
          profile.skills = fields["user.skills"]
            .split(/[,，、;；/\n|]+/)
            .map((s) => s.trim())
            .filter(Boolean)
            .slice(0, 20)
            .map((name) => ({ name: name.slice(0, 80), level: "", category: "", description: "" }));
        }

        // Education[0]: merge the filled-in inputs only.
        const eduLimits = { school: 80, major: 80, degree: 40, gpa: 40, start: 20, end: 20 } as const;
        const eduUpdates: Partial<Record<keyof typeof eduLimits, string>> = {};
        for (const key of Object.keys(eduLimits) as Array<keyof typeof eduLimits>) {
          const val = clip(fields[`education.${key}`], eduLimits[key]);
          if (val) eduUpdates[key] = val;
        }
        if (Object.keys(eduUpdates).length > 0) {
          const baseEdu = profile.education[0] ?? {
            school: current.school ?? "",
            major: "",
            department: "",
            degree: "",
            gpa: "",
            start: "",
            end: "",
          };
          profile.education = [{ ...baseEdu, ...eduUpdates }, ...profile.education.slice(1)];
          if (eduUpdates.school && !userPatch.school && !current.school) {
            userPatch.school = eduUpdates.school;
          }
        }

        let recruitmentTypeValue = "";
        for (const [key, val] of Object.entries(fields)) {
          if (!key.startsWith("extras.")) continue;
          const extraKey = key.slice("extras.".length);
          if (!ALLOWED_EXTRAS_KEYS.has(extraKey)) continue;
          const next = val.slice(0, 1000);
          if ((profile.extras[extraKey] ?? "") === next) continue;
          profile.extras = { ...profile.extras, [extraKey]: next };
          if (extraKey === "recruitmentType") recruitmentTypeValue = next.slice(0, 60);
        }

        // Language exam: add or update one row; 语种 and 日期 already saved are kept.
        const langName = clip(fields["language.name"], 60);
        if (langName) {
          const langScore = clip(fields["language.score"], 20);
          const idx = profile.languages.findIndex(
            (row) => row.name.trim().toLowerCase() === langName.toLowerCase()
          );
          if (idx >= 0) {
            const row = profile.languages[idx];
            profile.languages[idx] = {
              ...row,
              score: langScore || row.score,
              language: row.language || inferExamLanguage(langName),
            };
          } else {
            if (profile.languages.length >= 10) {
              throw new QuickFillError("语言成绩最多保存 10 条，请先在「网申资料」里删掉不用的再添加");
            }
            profile.languages = [
              { name: langName, language: inferExamLanguage(langName), score: langScore, date: "" },
              ...profile.languages,
            ];
          }
          if (!profile.extras.english && /cet|雅思|托福|tem|英语|ielts|toefl/i.test(langName)) {
            profile.extras = {
              ...profile.extras,
              english: [langName, langScore].filter(Boolean).join(" "),
            };
          }
        }

        // Family member: merge filled-in inputs into the matching member; 出生日期 / 政治面貌 are never touched.
        const famRel = clip(fields["family.relation"], 20);
        const famName = clip(fields["family.name"], 40);
        const famEmployer = clip(fields["family.employer"], 120);
        const famPosition = clip(fields["family.position"], 60);
        const famPhone = clip(fields["family.phone"], 30);
        if (famRel || famName || famEmployer || famPosition || famPhone) {
          if (!famRel && !famName) {
            throw new QuickFillError("请先填写家庭成员的称谓或姓名");
          }
          let idx = famName ? profile.family.findIndex((m) => m.name.trim() === famName) : -1;
          if (idx === -1 && famRel) {
            idx = profile.family.findIndex(
              (m) => m.relation.trim() === famRel && (!famName || !m.name.trim())
            );
          }
          if (idx >= 0) {
            const member = profile.family[idx];
            profile.family[idx] = {
              ...member,
              relation: famRel || member.relation,
              name: famName || member.name,
              employer: famEmployer || member.employer,
              position: famPosition || member.position,
              phone: famPhone || member.phone,
            };
          } else {
            if (!famRel) {
              throw new QuickFillError("新增家庭成员时请先选择称谓 / 关系");
            }
            if (profile.family.length >= 10) {
              throw new QuickFillError("家庭成员最多保存 10 位，请先在「网申资料」里整理后再添加");
            }
            profile.family = [
              ...profile.family,
              {
                relation: famRel,
                name: famName,
                birthDate: "",
                politics: "",
                employer: famEmployer,
                position: famPosition,
                phone: famPhone,
              },
            ];
          }
        }

        // Award: update by name, or add one in front.
        const awardName = clip(fields["award.name"], 120);
        if (awardName) {
          const awardLevel = clip(fields["award.level"], 80);
          const awardDate = clip(fields["award.date"], 20);
          const idx = profile.awards.findIndex((a) => a.name.trim().toLowerCase() === awardName.toLowerCase());
          if (idx >= 0) {
            profile.awards[idx] = {
              ...profile.awards[idx],
              level: awardLevel || profile.awards[idx].level,
              date: awardDate || profile.awards[idx].date,
            };
          } else {
            if (profile.awards.length >= 30) {
              throw new QuickFillError("奖项最多保存 30 条，请先在「网申资料」里整理后再添加");
            }
            profile.awards = [
              { name: awardName, issuer: "", level: awardLevel, date: awardDate, description: "" },
              ...profile.awards,
            ];
          }
        }

        if (customField) {
          const idx = profile.customFields.findIndex(
            (cf) => normalizeRuleText(cf.label) === normalizeRuleText(customField.label)
          );
          if (idx >= 0) {
            profile.customFields[idx] = { ...profile.customFields[idx], value: customField.value };
          } else {
            if (profile.customFields.length >= 40) {
              throw new QuickFillError("自定义字段最多 40 个，请先在「网申资料」里整理后再添加");
            }
            profile.customFields = [
              ...profile.customFields,
              { id: `cf_${Date.now().toString(36)}`, label: customField.label, value: customField.value },
            ];
          }
        }

        const profileChanged = JSON.stringify(profile) !== profileBefore;
        if (profileChanged) {
          // Keep any other keys stored inside applicationProfile.
          userPatch.applicationProfile = { ...rawAppObj, ...profile } as Prisma.InputJsonValue;
        }
        const userChanged = Object.keys(userPatch).length > 0;
        if (userChanged) {
          await tx.user.update({ where: { id: user.id }, data: userPatch });
        }

        // Mirror a changed 招聘类型 into the cross-site field memory so forms match it at once.
        let memoryChanged = false;
        if (recruitmentTypeValue) {
          const existingRec = await tx.autofillAnswer.findFirst({
            where: { ...memoryHubAnswerWhere(user.id), kind: "field", contextKey: null, questionLabel: "招聘类型" },
          });
          if (existingRec) {
            if (existingRec.answer !== recruitmentTypeValue || !existingRec.confirmed) {
              await tx.autofillAnswer.update({
                where: { id: existingRec.id },
                data: { answer: recruitmentTypeValue, confirmed: true, contextDigest: null },
              });
              memoryChanged = true;
            }
          } else {
            await tx.autofillAnswer.create({
              data: {
                userId: user.id,
                questionLabel: "招聘类型",
                answer: recruitmentTypeValue,
                kind: "field",
                contextKey: null,
                confirmed: true,
              },
            });
            memoryChanged = true;
          }
        }
        return userChanged || memoryChanged;
      });
    } catch (err) {
      if (err instanceof QuickFillError) {
        return NextResponse.json({ error: err.message }, { status: 400 });
      }
      throw err;
    }

    const refreshed = await loadMemoryHubSnapshot(user.id);
    if (changed) {
      revalidatePath("/settings");
      revalidatePath("/browser");
    }
    return NextResponse.json({
      ok: true,
      changed,
      readiness: refreshed.readiness,
      stats: refreshed.stats,
      memories: refreshed.memories,
    });
  }

  // 3. Export a shareable rules pack: field mappings plus allow-listed generic answers only
  if (action === "export-pack") {
    const parsed = exportPackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "导出参数无效" }, { status: 400 });
    }
    const snapshot = await loadMemoryHubSnapshot(user.id);
    const { pack, summary } = buildPortableRulesPack(snapshot.rawMappings, snapshot.rawAnswers, {
      includeGenericMemories: parsed.data.includeGenericMemories,
      selectedMemoryIds: parsed.data.selectedMemoryIds,
    });
    return NextResponse.json({ ok: true, pack, summary });
  }

  // 4. Import & merge rules pack with deduplication
  if (action === "import-pack") {
    const parsed = importPackSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json({ error: "导入参数无效" }, { status: 400 });
    }

    const outcome = await db.$transaction(async (tx) => {
      const [userRow, existingMemories] = await Promise.all([
        tx.user.findUniqueOrThrow({
          where: { id: user.id },
          select: { autofillMappings: true },
        }),
        tx.autofillAnswer.findMany({
          where: memoryHubAnswerWhere(user.id),
          select: {
            id: true,
            questionLabel: true,
            answer: true,
            kind: true,
            contextKey: true,
            confirmed: true,
          },
        }),
      ]);

      const plan = planPortableRulesPackImport(
        normalizeStoredMappings(userRow.autofillMappings),
        existingMemories,
        parsed.data.pack,
        { overwrite: parsed.data.overwrite }
      );
      if (!plan.ok) return plan;

      if (plan.importedMappings > 0) {
        await tx.user.update({
          where: { id: user.id },
          data: { autofillMappings: plan.nextMappings as Prisma.InputJsonValue },
        });
      }

      // Imported answers wait in 待确认 and are never auto-filled until the user confirms them.
      for (const item of plan.memoriesToCreate) {
        await tx.autofillAnswer.create({
          data: {
            userId: user.id,
            questionLabel: item.questionLabel,
            answer: item.answer,
            kind: item.kind,
            contextKey: null,
            confirmed: false,
            contextDigest: IMPORTED_MEMORY_DIGEST,
          },
        });
      }

      return {
        ok: true as const,
        importedMappings: plan.importedMappings,
        importedMemories: plan.importedMemories,
        skipped: plan.skipped,
        cappedMappings: plan.cappedMappings,
        conflicts: plan.conflicts,
      };
    });

    if (!outcome.ok) {
      return NextResponse.json({ error: outcome.error }, { status: 400 });
    }

    revalidatePath("/settings");
    revalidatePath("/browser");
    return NextResponse.json(outcome);
  }

  return NextResponse.json({ error: "未知的操作类型" }, { status: 400 });
}
