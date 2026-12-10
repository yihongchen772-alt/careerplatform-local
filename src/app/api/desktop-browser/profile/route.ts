import { NextResponse } from "next/server";
import { requireUser } from "@/lib/session";
import { atsFamilyFor, mergeMappingsWithAtsFallback } from "@/lib/ats-family";
import { PERSONAL_FIELDS, SOCIAL_FIELDS, certificatesTextFromRows, describeApplicationProfile, englishFromLanguages, parseApplicationProfile, resolveCertificationRows, resolvePaperRows, resolveProfileVariant, thesisFromPapers } from "@/lib/application-profile";
import { db } from "@/lib/db";
import { MEMORY_CATEGORIES, profileWithMemories, toMemoryView, type MemoryCategory, type MemoryView } from "@/lib/application-memory";
import { matchReferralCodeForPage, readReferralVault } from "@/lib/referral-vault";
import { detectRecruitmentType, normalizeRecruitmentType } from "@/lib/recruitment-track";

// Consumed by electron/browser-view.js's autofill handler (plain HTTP —
// the Electron main process isn't part of the Next app, see
// electron/main.js's startNextServer for why localhost:PORT is reachable
// from there). Deliberately just the facts the keyword-matcher and AI prompt
// use — no resume file info, that's resolved server-side by the
// answer-questions route instead of round-tripping through the main process.
export async function GET(request: Request) {
  const user = await requireUser();
  const params = new URL(request.url).searchParams;
  const contextKey = params.get("contextKey") || null;
  const pageUrl = params.get("url") || null;
  if (contextKey && contextKey.length > 16384) return NextResponse.json({ error: "页面地址过长" }, { status: 400 });
  let pageHost = "";
  if (pageUrl) {
    try {
      pageHost = new URL(pageUrl).hostname.toLowerCase();
    } catch {
      pageHost = "";
    }
  }
  const memoryScopeFilters: Array<{ contextKey: string | null }> = [{ contextKey: null }];
  if (contextKey) memoryScopeFilters.push({ contextKey });
  if (pageHost) {
    memoryScopeFilters.push({ contextKey: pageHost });
    memoryScopeFilters.push({ contextKey: `host:${pageHost}` });
  }
  const fieldMemories = await db.autofillAnswer.findMany({
    where: { userId: user.id, kind: "field", confirmed: true, OR: memoryScopeFilters },
    select: { questionLabel: true, answer: true, contextKey: true },
    orderBy: { updatedAt: "desc" },
  });
  // 资料方案: explicit choice from the browser, else the one linked to the
  // selected resume, else the default profile.
  const { profile: base, variant } = resolveProfileVariant(
    parseApplicationProfile(user.applicationProfile),
    params.get("variantId"),
    params.get("resumeVersionId")
  );
  const memories = (await db.applicationMemory.findMany({ where: { userId: user.id }, orderBy: { createdAt: "asc" } }))
    .map(toMemoryView).filter((row): row is MemoryView => row !== null);
  const structured = profileWithMemories(base, memories, !!variant);
  const summaries = Object.fromEntries(memories.filter((row) => row.enabled && row.content.text && !(variant && ["experience", "project"].includes(row.category))).map((row) => [row.category, row.content.text]));
  // The job this tab is filling for (岗位工作台 / 候选池), for 「投递岗位」「应聘职位」 boxes.
  const positionId = contextKey?.startsWith("job:v1:") ? contextKey.slice(7) : null;
  const boundPosition = positionId
    ? await db.position.findFirst({ where: { id: positionId, userId: user.id }, select: { title: true, recruitmentType: true, company: { select: { name: true } } } })
    : null;
  const appliedJob = boundPosition?.title ?? null;
  const recruitmentType =
    normalizeRecruitmentType((boundPosition as { recruitmentType?: string | null } | null)?.recruitmentType) ??
    normalizeRecruitmentType(params.get("recruitmentType")) ??
    detectRecruitmentType({ title: appliedJob, url: pageUrl }) ??
    null;
  const matchedReferral = matchReferralCodeForPage(readReferralVault(user.applicationProfile), {
    url: pageUrl,
    companyName: boundPosition?.company?.name,
    title: appliedJob,
  });
  const baseCustomFields = structured.customFields ?? [];
  const referralCustomFields = matchedReferral
    ? [
        { label: "内推码", value: matchedReferral.code },
        { label: "推荐码", value: matchedReferral.code },
        { label: "邀请码", value: matchedReferral.code },
        ...(matchedReferral.referrer ? [{ label: "内推人", value: matchedReferral.referrer }] : []),
      ]
    : [];
  const mergedCustomFields = [
    ...baseCustomFields,
    ...referralCustomFields.filter((rf) => !baseCustomFields.some((bf) => bf.label.trim() === rf.label)),
  ];
  const edu = structured.education[0];
  const exp = structured.experiences[0];
  return NextResponse.json({
    fieldMemories,
    mappings: contextKey ? mergeMappingsWithAtsFallback(user.autofillMappings, contextKey, pageUrl) : [],
    atsFamily: atsFamilyFor(pageUrl || contextKey),
    variantName: variant?.name ?? null,
    name: user.name,
    phone: user.phone,
    // `user.email` is the local single-user account's internal identifier
    // (defaults to a placeholder like "me@local") — never a real address,
    // so it must never be handed to the autofill matcher. contactEmail is
    // the one the user actually typed in for this purpose.
    email: user.contactEmail,
    gender: user.gender,
    birthDate: user.birthDate,
    school: user.school,
    targetTrack: user.targetTrack,
    graduationYear: user.graduationYear,
    preferredCities: user.preferredCities,
    // Structured 网申资料 (settings → 网申资料): the keyword matcher in
    // electron/browser-view.js reads the flat fields and the row lists; the AI gets the
    // readable digest as a known fact.
    major: edu?.major || null,
    degree: edu?.degree || null,
    gpa: edu?.gpa || null,
    educationStart: edu?.start || null,
    educationEnd: edu?.end || null,
    latestCompany: exp?.company || null,
    latestRole: exp?.role || null,
    // Every row, in the user's order: forms with 本科 + 硕士 blocks fill each
    // block from its own row (electron/browser-view.js resolveRepeatField).
    education: structured.education,
    experiences: structured.experiences,
    projects: structured.projects,
    awards: structured.awards,
    campus: structured.campus ?? [],
    skills: structured.skills ?? [],
    languages: structured.languages ?? [],
    papers: resolvePaperRows(structured),
    certifications: resolveCertificationRows(structured),
    // In a direction variant the library remains available in the preview
    // selector, while automatic filling follows the variant's own order.
    library: memories,
    summaries,
    politics: structured.extras.politics || null,
    hometown: structured.extras.hometown || null,
    ethnicity: structured.extras.ethnicity || null,
    english: structured.extras.english || englishFromLanguages(structured.languages ?? []) || null,
    currentCity: structured.extras.currentCity || null,
    country: structured.extras.country || null,
    englishName: structured.extras.englishName || null,
    exchange: structured.extras.exchange || null,
    targetRole: structured.extras.targetRole || null,
    selfIntro: structured.extras.selfIntro || null,
    expectedSalary: structured.extras.expectedSalary || null,
    availableFrom: structured.extras.availableFrom || null,
    internshipDuration: structured.extras.internshipDuration || null,
    wechat: structured.extras.wechat || null,
    address: structured.extras.address || null,
    researchDirection: structured.extras.researchDirection || null,
    researchTopic: structured.extras.researchTopic || null,
    appliedJob,
    recruitmentType,
    jobSource: structured.extras.jobSource || null,
    rank: structured.extras.rank || null,
    masterType: structured.extras.masterType || null,
    acceptAdjust: structured.extras.acceptAdjust || null,
    acceptRelocate: structured.extras.acceptRelocate || null,
    courses: structured.extras.courses || null,
    qq: structured.extras.qq || null,
    homepage: structured.extras.homepage || null,
    lab: structured.extras.lab || null,
    hobbies: structured.extras.hobbies || null,
    thesis: structured.extras.thesis || thesisFromPapers(structured.papers ?? []) || null,
    ...Object.fromEntries(SOCIAL_FIELDS.map((field) => [field.key, structured.extras[field.key] || null])),
    ...Object.fromEntries(PERSONAL_FIELDS.map((field) => [field.key, structured.extras[field.key] || null])),
    certificates: structured.extras.certificates || certificatesTextFromRows(structured.certifications ?? []) || null,
    customFields: mergedCustomFields,
    referralCode: matchedReferral?.code ?? null,
    referralCompany: matchedReferral?.company ?? null,
    family: structured.family ?? [],
    department: edu?.department || null,
    extra: [describeApplicationProfile(structured), ...Object.entries(summaries).map(([category, text]) => `${MEMORY_CATEGORIES[category as MemoryCategory] ?? "经历"}整段原文：${text}`)].filter(Boolean).join("\n") || null,
  });
}
