import { NextResponse } from "next/server";
import { z } from "zod";
import { db } from "@/lib/db";
import { requireUser } from "@/lib/session";
import { callTextAi, getUserAiConfig, getUserAiKey, type AiProviderId } from "@/lib/ai-providers";
import { AI_PROVIDER_OPTIONS } from "@/lib/ai-provider-labels";
import { effectiveRecruitmentType } from "@/lib/recruitment-track";
import {
  CANDIDATE_NAME_PLACEHOLDER,
  buildNegotiationAiPrompt,
  formatOfferSalarySummary,
  generateNegotiationScriptFallback,
  offerPayFacts,
  resolveCandidateName,
  sanitizeCompetingCompanyNames,
  summarizePipelineLeverage,
  type NegotiationRequest,
  type NegotiationScriptResult,
  type PipelineLeverageItem,
} from "@/lib/offer-negotiation";

// Pay numbers only decide whether a competing offer really pays more; they are never quoted.
// An odd value (0, negative, absurdly large) counts as unknown instead of failing the request.
const payFactsShape = {
  annualPackageWan: z.number().positive().max(100000).nullish().catch(null),
  monthlyMinK: z.number().positive().max(10000).nullish().catch(null),
  monthlyMaxK: z.number().positive().max(10000).nullish().catch(null),
};

const targetOfferSchema = z.object({
  applicationId: z.string().optional(),
  companyName: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  city: z.string().trim().max(60).nullish(),
  recruitmentType: z.enum(["秋招", "实习", "春招", "社招"]).optional(),
  salarySummary: z.string().trim().max(120).nullish(),
  decideBy: z.string().trim().max(40).nullish(),
  daysUntilDeadline: z.number().int().min(-365).max(365).nullish(),
  ...payFactsShape,
});

const pipelineItemSchema = z.object({
  id: z.string().optional(),
  companyName: z.string().trim().min(1).max(120),
  title: z.string().trim().min(1).max(120),
  stage: z.string().trim().min(1).max(40),
  recruitmentType: z.enum(["秋招", "实习", "春招", "社招"]).optional(),
  industry: z.string().trim().max(80).nullish(),
  sector: z.string().trim().max(80).nullish(),
  companySize: z.string().trim().max(80).nullish(),
  salarySummary: z.string().trim().max(120).nullish(),
  ...payFactsShape,
});

const requestSchema = z.object({
  scenario: z.enum(["extend_deadline", "argue_salary", "intern_conversion", "polite_decline"]),
  channel: z.enum(["email", "wechat"]),
  tone: z.enum(["gentle", "sincere", "confident"]),
  targetOffer: targetOfferSchema,
  pipelineItems: z.array(pipelineItemSchema).max(50).optional(),
  includeLeverage: z.boolean().optional().default(true),
  customAsk: z.string().trim().max(400).optional(),
  candidateName: z.string().trim().max(60).nullish(),
  hrContactName: z.string().trim().max(60).nullish(),
  useAi: z.boolean().optional().default(true),
});

const aiOutputSchema = z.object({
  subject: z.string().nullish(),
  body: z.string().min(20),
  strategyTips: z
    .array(
      z.object({
        title: z.string().min(2).max(80),
        detail: z.string().min(5).max(320),
        type: z.enum(["do", "warning", "next_step"]),
      })
    )
    .min(1)
    .max(5),
});

async function resolveUserAiConfig(userId: string) {
  const preferred = await getUserAiConfig(userId);
  if (preferred) return preferred;
  const anyKey = await db.aiKey.findFirst({
    where: { userId },
    orderBy: { updatedAt: "desc" },
    select: { provider: true },
  });
  if (!anyKey) return null;
  return getUserAiKey(userId, anyKey.provider as AiProviderId);
}

export async function POST(request: Request) {
  try {
    const user = await requireUser();
    const rawBody = await request.json().catch(() => null);
    const parsed = requestSchema.safeParse(rawBody);
    if (!parsed.success) {
      return NextResponse.json(
        { ok: false, message: "请求参数格式有误，请检查公司名、岗位与场景设置" },
        { status: 400 }
      );
    }

    const input = parsed.data;

    // Load live pipeline from DB when client did not pass an explicit filtered list
    let pipelineItems: PipelineLeverageItem[] = input.pipelineItems ?? [];
    if (input.pipelineItems === undefined) {
      const apps = await db.application.findMany({
        where: {
          userId: user.id,
          currentStage: {
            in: [
              "OFFER",
              "ACCEPTED",
              "HR_INTERVIEW",
              "INTERVIEW_3",
              "INTERVIEW_2",
              "INTERVIEW_1",
              "AI_INTERVIEW",
              "OA",
              "ASSESSMENT",
            ],
          },
        },
        include: {
          company: { select: { name: true, industry: true, sector: true, size: true } },
          position: { select: { recruitmentType: true, jdUrl: true } },
        },
        orderBy: { currentStageDate: "desc" },
        take: 40,
      });

      pipelineItems = apps.map((app) => ({
        id: app.id,
        companyName: app.company.name,
        title: app.title,
        stage: app.currentStage,
        recruitmentType: effectiveRecruitmentType(
          app.recruitmentType ?? app.position?.recruitmentType,
          {
            title: app.title,
            url: app.applyUrl ?? app.position?.jdUrl,
            source: app.source,
            companyName: app.company.name,
          }
        ),
        industry: app.company.industry,
        sector: app.company.sector,
        companySize: app.company.size,
        salarySummary: formatOfferSalarySummary(app),
        ...offerPayFacts(app),
      }));
    }

    const normalizedRequest: NegotiationRequest = {
      scenario: input.scenario,
      channel: input.channel,
      tone: input.tone,
      targetOffer: input.targetOffer,
      pipelineItems,
      includeLeverage: input.includeLeverage,
      customAsk: input.customAsk,
      // "我" / "me@local" / blank are the local account defaults, not a name to sign with.
      candidateName: resolveCandidateName(input.candidateName, user.name),
      hrContactName: input.hrContactName ?? null,
    };
    const signature = normalizedRequest.candidateName ?? CANDIDATE_NAME_PLACEHOLDER;
    const protectedNames = [input.targetOffer.companyName];

    if (!input.useAi) {
      const fallback = generateNegotiationScriptFallback(normalizedRequest, null);
      return NextResponse.json({ ok: true, result: fallback });
    }

    const aiConfig = await resolveUserAiConfig(user.id);
    if (!aiConfig) {
      const fallback = generateNegotiationScriptFallback(
        normalizedRequest,
        "尚未配置 AI Key，已自动使用本地高情商模板引擎即时生成（可在设置中配置模型开启 AI 深度润色）"
      );
      return NextResponse.json({ ok: true, result: fallback });
    }

    const leverage = summarizePipelineLeverage(normalizedRequest.targetOffer, pipelineItems, {
      scenario: normalizedRequest.scenario,
    });
    const prompt = buildNegotiationAiPrompt(normalizedRequest, leverage);

    try {
      const rawAi = await callTextAi({
        config: aiConfig,
        prompt,
        thinkingBudget: 512,
        timeoutMs: 35000,
        schema: {
          type: "OBJECT",
          properties: {
            subject: { type: "STRING", nullable: true },
            body: { type: "STRING" },
            strategyTips: {
              type: "ARRAY",
              items: {
                type: "OBJECT",
                properties: {
                  title: { type: "STRING" },
                  detail: { type: "STRING" },
                  type: { type: "STRING", enum: ["do", "warning", "next_step"] },
                },
                required: ["title", "detail", "type"],
              },
            },
          },
          required: ["subject", "body", "strategyTips"],
        },
      });

      const checked = aiOutputSchema.safeParse(rawAi);
      if (!checked.success) {
        const fallback = generateNegotiationScriptFallback(
          normalizedRequest,
          "AI 返回格式异常，已自动降级为本地高质量话术模板"
        );
        return NextResponse.json({ ok: true, result: fallback });
      }

      const providerMeta = AI_PROVIDER_OPTIONS.find((p) => p.id === aiConfig.provider);
      const providerLabel = providerMeta
        ? `${providerMeta.label} (${aiConfig.model})`
        : `${aiConfig.provider} (${aiConfig.model})`;

      // Emails always carry the same signature as the template (real name or the visible
      // （你的名字） placeholder) — never a bare "我" — even if the model ignored the prompt.
      let aiSubject = (checked.data.subject ?? "").trim() || `关于【${input.targetOffer.title}】Offer 的沟通`;
      let aiBody = checked.data.body.trim();
      if (input.channel === "email") {
        if (!aiSubject.includes(signature)) aiSubject = `${aiSubject.replace(/\s*[—-]+\s*我\s*$/, "")} — ${signature}`;
        aiBody = aiBody.replace(/(\r?\n)[ \t]*我[ \t]*$/, `$1${signature}`);
        if (!aiBody.includes(signature)) aiBody = `${aiBody}\n\n${signature}`;
      }

      const safeSubject =
        input.channel === "email"
          ? sanitizeCompetingCompanyNames(aiSubject, leverage.forbiddenCompanyNames, protectedNames)
          : null;
      const safeBody = sanitizeCompetingCompanyNames(aiBody, leverage.forbiddenCompanyNames, protectedNames);
      const safeTips = checked.data.strategyTips.slice(0, 3).map((tip) => ({
        ...tip,
        title: sanitizeCompetingCompanyNames(tip.title.trim(), leverage.forbiddenCompanyNames, protectedNames),
        detail: sanitizeCompetingCompanyNames(tip.detail.trim(), leverage.forbiddenCompanyNames, protectedNames),
      }));

      // Ensure always 3 strategy tips (pad from deterministic tips if AI returned fewer)
      const fallbackTemplate = generateNegotiationScriptFallback(normalizedRequest, null);
      while (safeTips.length < 3) {
        const pad = fallbackTemplate.strategyTips[safeTips.length];
        if (!pad) break;
        safeTips.push(pad);
      }

      const aiResult: NegotiationScriptResult = {
        scenario: input.scenario,
        channel: input.channel,
        tone: input.tone,
        source: "ai",
        providerLabel,
        subject: safeSubject,
        body: safeBody,
        leverageSummary: leverage,
        strategyTips: safeTips,
        fallbackReason: null,
      };

      return NextResponse.json({ ok: true, result: aiResult });
    } catch (aiError) {
      const reason =
        aiError instanceof Error && aiError.message
          ? `AI 润色暂时不可用（${aiError.message}），已自动切换为本地高情商模板`
          : "AI 润色暂时不可用，已自动切换为本地高情商模板";
      const fallback = generateNegotiationScriptFallback(normalizedRequest, reason);
      return NextResponse.json({ ok: true, result: fallback });
    }
  } catch (error) {
    console.error("[api/compare/negotiation-script]", error);
    return NextResponse.json(
      { ok: false, message: "生成话术失败，请稍后重试" },
      { status: 500 }
    );
  }
}
