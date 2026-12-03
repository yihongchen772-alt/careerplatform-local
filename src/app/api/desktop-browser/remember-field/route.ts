import { NextResponse } from "next/server";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { Prisma } from "@prisma/client";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { atsFamilyFor } from "@/lib/ats-family";
import { normalizeMemoryText } from "@/lib/application-memory";
import { parseApplicationProfile } from "@/lib/application-profile";
import { semanticMemoryLabel } from "@/lib/autofill-answer-scope";
import { LEARNABLE_FACTS, profileKeyForLabel } from "@/lib/profile-learning";

const PROFILE_REF_REGEX =
  /^(?:name|phone|email|gender|birthDate|currentCity|preferredCities|country|nationality|englishName|exchange|targetRole|recruitmentType|acceptConvert|selfIntro|politics|hometown|ethnicity|english|wechat|qq|expectedSalary|availableFrom|internshipDuration|address|researchDirection|researchTopic|rank|acceptAdjust|jobSource|courses|homepage|lab|hobbies|thesis|idType|idNumber|passportNumber|custom:[^:]{1,120}|partyDate|birthplace|householdPlace|householdType|sourcePlace|archivePlace|marital|health|height|weight|colorVision|onlyChild|religion|relativeInCompany|firstWorkDate|computerLevel|certificates|campusZone|failedCourses|advisor|emergencyName|emergencyRelation|emergencyPhone|employmentStatus|workYears|currentSalary|noticePeriod|leaveReason|managementScale|nonCompete|summary:(?:education|experience|project|award|campus|skill|language)(?::memory:[^:]+:[^:]+)?|row:(?:education|experience|project|award|campus|skill|language):(?:memory:[^:]+:[^:]+|[^:]+):(?:school|major|department|degree|gpa|start|end|company|role|name|description|responsibilities|link|teamSize|issuer|level|category|date|language|score|range|summary))$/;

const FORBIDDEN_LABEL_RE = /密码|验证码|口令|password|captcha|one.?time.?code|pin\b/i;

const bodySchema = z.object({
  label: z.string().trim().min(1).max(500),
  value: z.string().trim().min(1).max(10000),
  mappingKey: z.string().max(2000).optional(),
  fieldId: z.string().max(200).optional(),
  host: z.string().max(500).optional(),
  pageUrl: z.string().max(4000).optional(),
  contextKey: z.string().max(16384).optional(),
  crossSite: z.boolean().optional(),
  profileRef: z.string().max(3000).optional(),
  category: z.enum(["field", "short", "essay"]).optional(),
});

function extractHost(rawHost?: string, rawUrl?: string): string {
  const candidate = String(rawHost || "").trim();
  if (candidate) {
    try {
      return new URL(candidate.includes("://") ? candidate : `https://${candidate}`).hostname.toLowerCase();
    } catch {
      return candidate.toLowerCase().replace(/^host:/, "").split("/")[0] || "";
    }
  }
  if (rawUrl) {
    try {
      return new URL(rawUrl).hostname.toLowerCase();
    } catch {
      return "";
    }
  }
  return "";
}

export async function POST(request: Request) {
  const user = await requireUser();
  const parsed = bodySchema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? "请求格式不对" }, { status: 400 });
  }
  const input = parsed.data;
  if (FORBIDDEN_LABEL_RE.test(input.label)) {
    return NextResponse.json({ error: "敏感认证字段不会写入记忆库" }, { status: 400 });
  }

  const isCrossSite = input.crossSite !== false;
  const hostName = extractHost(input.host, input.pageUrl);
  if (!isCrossSite && !hostName && !input.contextKey) {
    return NextResponse.json({ error: "仅当前网站记住需要提供网页域名或上下文" }, { status: 400 });
  }

  const kind = input.category ?? "field";
  const semanticLabel = kind === "essay"
    ? input.label.replace(/^[*＊\s]+|[*＊：:\s]+$/g, "").trim().slice(0, 500) || input.label.slice(0, 500)
    : semanticMemoryLabel(input.label);
  const scopeKey = isCrossSite ? null : (hostName ? `host:${hostName}` : input.contextKey || null);
  const mappingContext = input.contextKey || (input.pageUrl ? `page:v2:${input.pageUrl}` : hostName ? `host:${hostName}` : null);

  const txResult = await db.$transaction(async (tx) => {
    const existingList = await tx.autofillAnswer.findMany({
      where: { userId: user.id, confirmed: true, kind, contextKey: scopeKey },
      orderBy: { updatedAt: "desc" },
    });
    const matched = existingList.find((item) => normalizeMemoryText(item.questionLabel) === normalizeMemoryText(semanticLabel));
    const memoryRow = matched
      ? await tx.autofillAnswer.update({
          where: { id: matched.id },
          data: { questionLabel: semanticLabel, answer: input.value, confirmed: true },
        })
      : await tx.autofillAnswer.create({
          data: {
            userId: user.id,
            questionLabel: semanticLabel,
            answer: input.value,
            kind,
            contextKey: scopeKey,
            confirmed: true,
          },
        });

    let mappingSaved = false;
    let profileUpdated = false;
    const validRef = input.profileRef && PROFILE_REF_REGEX.test(input.profileRef) ? input.profileRef : null;
    const userRow = await tx.user.findUniqueOrThrow({
      where: { id: user.id },
      select: { applicationProfile: true, autofillMappings: true, preferredCities: true },
    });
    let nextMappings = Array.isArray(userRow.autofillMappings)
      ? (userRow.autofillMappings as Array<{ contextKey: string; fieldKey: string; ref: string; atsFamily?: string }>)
      : [];

    if (input.mappingKey && validRef && mappingContext) {
      const family = atsFamilyFor(input.pageUrl || hostName || mappingContext);
      const nextItem = {
        contextKey: mappingContext,
        fieldKey: input.mappingKey,
        ref: validRef,
        ...(family ? { atsFamily: family } : {}),
      };
      nextMappings = [
        ...nextMappings.filter((m) => !(m.contextKey === mappingContext && m.fieldKey === input.mappingKey)),
        nextItem,
      ].slice(-1000);
      mappingSaved = true;
    }

    const profile = parseApplicationProfile(userRow.applicationProfile);
    let nextPreferredCities: string | undefined;
    const learnKey = (validRef && Object.hasOwn(LEARNABLE_FACTS, validRef) ? validRef : null) ||
      profileKeyForLabel(semanticLabel) ||
      profileKeyForLabel(input.label);

    if (validRef?.startsWith("custom:")) {
      const normCustom = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s：:*＊?？()（）【】[\]_\-]+/g, "");
      const targetId = validRef.slice("custom:".length);
      const idx = profile.customFields.findIndex((cf) => cf.id === targetId || normCustom(cf.label) === normCustom(semanticLabel));
      if (idx >= 0) {
        profile.customFields[idx] = { ...profile.customFields[idx], value: input.value.slice(0, 500) };
        profileUpdated = true;
      }
    } else if (learnKey && Object.hasOwn(LEARNABLE_FACTS, learnKey) && input.value.length <= 1000) {
      if (learnKey === "preferredCities") {
        if (!userRow.preferredCities?.trim() || validRef === "preferredCities") {
          nextPreferredCities = input.value;
          profileUpdated = true;
        }
      } else if (!profile.extras[learnKey]?.trim() || validRef === learnKey) {
        profile.extras = { ...profile.extras, [learnKey]: input.value };
        profileUpdated = true;
      }
    } else if (isCrossSite && kind === "field" && semanticLabel.length <= 40 && input.value.length <= 500 && profile.customFields.length > 0) {
      const normCustom = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s：:*＊?？()（）【】[\]_\-]+/g, "");
      const idx = profile.customFields.findIndex((cf) => normCustom(cf.label) === normCustom(semanticLabel));
      if (idx >= 0) {
        profile.customFields[idx] = { ...profile.customFields[idx], value: input.value };
        profileUpdated = true;
      }
    }

    if (mappingSaved || profileUpdated) {
      await tx.user.update({
        where: { id: user.id },
        data: {
          ...(mappingSaved ? { autofillMappings: nextMappings as Prisma.InputJsonValue } : {}),
          ...(profileUpdated ? { applicationProfile: profile as Prisma.InputJsonValue } : {}),
          ...(nextPreferredCities !== undefined ? { preferredCities: nextPreferredCities } : {}),
        },
      });
    }

    const pendingRows = await tx.pendingApplicationChange.findMany({
      where: { userId: user.id, status: "pending", kind: "answer" },
    });
    for (const row of pendingRows) {
      const payload = row.payload as { questionLabel?: string; fieldKey?: string };
      const matchField = input.mappingKey && payload.fieldKey && payload.fieldKey === input.mappingKey;
      const matchLabel = payload.questionLabel && (
        normalizeMemoryText(payload.questionLabel) === normalizeMemoryText(input.label) ||
        normalizeMemoryText(semanticMemoryLabel(payload.questionLabel)) === normalizeMemoryText(semanticLabel)
      );
      if (matchField || matchLabel) {
        await tx.pendingApplicationChange.update({
          where: { id: row.id },
          data: { status: "accepted", revision: { increment: 1 } },
        });
      }
    }

    return { memoryId: memoryRow.id, mappingSaved, profileUpdated };
  });

  revalidatePath("/settings");
  revalidatePath("/browser");
  return NextResponse.json({
    ok: true,
    memoryId: txResult.memoryId,
    scope: isCrossSite ? "crossSite" : (scopeKey || "host"),
    label: semanticLabel,
    value: input.value,
    mappingSaved: txResult.mappingSaved,
    profileUpdated: txResult.profileUpdated,
  });
}
