"use client";

import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import {
  AlertTriangle,
  ArrowRightCircle,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Mail,
  MessageSquare,
  MessageSquareQuote,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Wand2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from "@/components/ui/sheet";
import { RecruitmentTypeBadge } from "@/components/layout/track-switcher";
import { copyText } from "@/lib/copy-text";
import { cn } from "@/lib/utils";
import {
  CANDIDATE_NAME_PLACEHOLDER,
  NEGOTIATION_CHANNELS,
  NEGOTIATION_SCENARIOS,
  NEGOTIATION_TONES,
  generateNegotiationScriptFallback,
  recommendDefaultScenario,
  resolveCandidateName,
  type NegotiationChannel,
  type NegotiationScenario,
  type NegotiationScriptResult,
  type NegotiationTone,
  type NegotiationTargetOffer,
  type PipelineLeverageItem,
} from "@/lib/offer-negotiation";
import type { RecruitmentType } from "@/lib/recruitment-track";

export type NegotiationOfferOption = NegotiationTargetOffer;

function computeDaysUntil(decideBy: string | null | undefined, nowMs: number): number | null {
  if (!decideBy) return null;
  const ts = new Date(decideBy).getTime();
  if (Number.isNaN(ts)) return null;
  return Math.ceil((ts - nowMs) / 86_400_000);
}

const DEFAULT_CUSTOM_OFFER: NegotiationTargetOffer = {
  companyName: "目标公司",
  title: "校招核心岗位",
  city: "杭州",
  recruitmentType: "秋招",
  salarySummary: null,
  decideBy: null,
  daysUntilDeadline: null,
};

export function OfferNegotiationDrawer({
  open,
  onOpenChange,
  initialOffer,
  offers = [],
  pipelineItems = [],
  candidateName = null,
  hasAiConfig = false,
  initialScenario,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  initialOffer?: NegotiationOfferOption | null;
  offers?: NegotiationOfferOption[];
  pipelineItems?: PipelineLeverageItem[];
  candidateName?: string | null;
  hasAiConfig?: boolean;
  initialScenario?: NegotiationScenario;
}) {
  const [nowMs] = useState(() => Date.now());

  const resolvedInitialOffer = useMemo<NegotiationTargetOffer>(() => {
    const base = initialOffer ?? offers[0] ?? DEFAULT_CUSTOM_OFFER;
    return {
      ...base,
      daysUntilDeadline:
        base.daysUntilDeadline !== undefined
          ? base.daysUntilDeadline
          : computeDaysUntil(base.decideBy, nowMs),
    };
  }, [initialOffer, offers, nowMs]);

  const [selectedOfferKey, setSelectedOfferKey] = useState<string>(
    resolvedInitialOffer.applicationId ?? `${resolvedInitialOffer.companyName}::${resolvedInitialOffer.title}`
  );
  const [companyName, setCompanyName] = useState(resolvedInitialOffer.companyName);
  const [title, setTitle] = useState(resolvedInitialOffer.title);
  const [city, setCity] = useState(resolvedInitialOffer.city ?? "");
  const [recruitmentType, setRecruitmentType] = useState<RecruitmentType>(
    resolvedInitialOffer.recruitmentType ?? "秋招"
  );
  const [salarySummary, setSalarySummary] = useState(resolvedInitialOffer.salarySummary ?? "");
  const [decideBy, setDecideBy] = useState(resolvedInitialOffer.decideBy ?? "");
  const [hrContactName, setHrContactName] = useState("");
  const [customAsk, setCustomAsk] = useState("");
  const [includeLeverage, setIncludeLeverage] = useState(true);

  const [scenario, setScenario] = useState<NegotiationScenario>(
    initialScenario ?? recommendDefaultScenario(resolvedInitialOffer)
  );
  const [channel, setChannel] = useState<NegotiationChannel>("wechat");
  const [tone, setTone] = useState<NegotiationTone>("sincere");

  // AI override & manual edits
  const [aiResult, setAiResult] = useState<NegotiationScriptResult | null>(null);
  const [editedSubject, setEditedSubject] = useState<string | null>(null);
  const [editedBody, setEditedBody] = useState<string | null>(null);
  const [aiLoading, setAiLoading] = useState(false);
  const [copiedKey, setCopiedKey] = useState<"full" | "body" | "subject" | null>(null);
  // Every AI request gets an id; any edit bumps it, so a reply for older inputs is dropped.
  const aiRequestIdRef = useRef(0);
  const aiAbortRef = useRef<AbortController | null>(null);

  const targetOffer = useMemo<NegotiationTargetOffer>(() => {
    const selected =
      offers.find((o) => (o.applicationId ?? `${o.companyName}::${o.title}`) === selectedOfferKey) ??
      resolvedInitialOffer;
    // The recorded pay only describes the offer it came from: once the company is retyped,
    // nothing is known about whether another offer pays more.
    const sameCompany = selected.companyName.trim() === companyName.trim();
    return {
      applicationId:
        offers.find((o) => (o.applicationId ?? `${o.companyName}::${o.title}`) === selectedOfferKey)
          ?.applicationId ?? resolvedInitialOffer.applicationId,
      companyName: companyName.trim() || "目标公司",
      title: title.trim() || "目标岗位",
      city: city.trim() || null,
      recruitmentType,
      salarySummary: salarySummary.trim() || null,
      decideBy: decideBy.trim() || null,
      daysUntilDeadline: computeDaysUntil(decideBy.trim() || null, nowMs),
      annualPackageWan: sameCompany ? (selected.annualPackageWan ?? null) : null,
      monthlyMinK: sameCompany ? (selected.monthlyMinK ?? null) : null,
      monthlyMaxK: sameCompany ? (selected.monthlyMaxK ?? null) : null,
    };
  }, [
    offers,
    selectedOfferKey,
    resolvedInitialOffer,
    companyName,
    title,
    city,
    recruitmentType,
    salarySummary,
    decideBy,
    nowMs,
  ]);

  // Instant zero-latency deterministic preview
  const liveTemplateResult = useMemo(
    () =>
      generateNegotiationScriptFallback({
        scenario,
        channel,
        tone,
        targetOffer,
        pipelineItems,
        includeLeverage,
        customAsk: customAsk.trim() || undefined,
        candidateName,
        hrContactName: hrContactName.trim() || null,
      }),
    [
      scenario,
      channel,
      tone,
      targetOffer,
      pipelineItems,
      includeLeverage,
      customAsk,
      candidateName,
      hrContactName,
    ]
  );

  const activeResult = aiResult ?? liveTemplateResult;
  const displayedSubject = editedSubject ?? activeResult.subject ?? "";
  const displayedBody = editedBody ?? activeResult.body;
  const scenarioMeta =
    NEGOTIATION_SCENARIOS.find((s) => s.id === scenario) ?? NEGOTIATION_SCENARIOS[0];

  /** Cancels an in-flight AI request so its (now stale) reply can never land. */
  function invalidatePendingAi() {
    aiRequestIdRef.current += 1;
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
    setAiLoading(false);
  }

  function clearOverrides() {
    invalidatePendingAi();
    setAiResult(null);
    setEditedSubject(null);
    setEditedBody(null);
  }

  function handleSelectOffer(key: string) {
    setSelectedOfferKey(key);
    const matched = offers.find((o) => (o.applicationId ?? `${o.companyName}::${o.title}`) === key);
    if (!matched) return;
    setCompanyName(matched.companyName);
    setTitle(matched.title);
    setCity(matched.city ?? "");
    setRecruitmentType(matched.recruitmentType ?? "秋招");
    setSalarySummary(matched.salarySummary ?? "");
    setDecideBy(matched.decideBy ?? "");
    const nextScenario = recommendDefaultScenario({
      ...matched,
      daysUntilDeadline: computeDaysUntil(matched.decideBy, nowMs),
    });
    setScenario(nextScenario);
    clearOverrides();
  }

  async function handleGenerateAi() {
    aiAbortRef.current?.abort();
    const controller = new AbortController();
    aiAbortRef.current = controller;
    aiRequestIdRef.current += 1;
    const requestId = aiRequestIdRef.current;
    const isStale = () => requestId !== aiRequestIdRef.current;
    setAiLoading(true);
    try {
      const response = await fetch("/api/compare/negotiation-script", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: controller.signal,
        body: JSON.stringify({
          scenario,
          channel,
          tone,
          targetOffer,
          pipelineItems,
          includeLeverage,
          customAsk: customAsk.trim() || undefined,
          candidateName,
          hrContactName: hrContactName.trim() || null,
          useAi: true,
        }),
      });
      const payload = (await response.json().catch(() => null)) as
        | { ok: true; result: NegotiationScriptResult }
        | { ok: false; message?: string }
        | null;

      // Inputs changed (or a newer request started) while this one was in flight.
      if (isStale()) return;

      if (!response.ok || !payload || !payload.ok) {
        toast.error((payload && !payload.ok && payload.message) || "生成失败，已保留本地模板");
        return;
      }

      setAiResult(payload.result);
      setEditedSubject(null);
      setEditedBody(null);

      if (payload.result.source === "ai") {
        toast.success(`已由 ${payload.result.providerLabel ?? "AI"} 深度定制话术`);
      } else if (payload.result.fallbackReason) {
        toast.info(payload.result.fallbackReason);
      }
    } catch {
      if (isStale() || controller.signal.aborted) return;
      toast.info("网络不可用，已使用本地高情商模板引擎即时生成");
    } finally {
      if (!isStale()) {
        aiAbortRef.current = null;
        setAiLoading(false);
      }
    }
  }

  async function handleCopy(mode: "full" | "body" | "subject") {
    const text =
      mode === "subject"
        ? displayedSubject
        : mode === "body"
          ? displayedBody
          : channel === "email" && displayedSubject
            ? `主题：${displayedSubject}\n\n${displayedBody}`
            : displayedBody;
    try {
      await copyText(text);
      setCopiedKey(mode);
      toast.success(
        mode === "subject"
          ? "已复制邮件主题"
          : mode === "full" && channel === "email"
            ? "已复制邮件主题 + 正文"
            : "已复制话术正文"
      );
      window.setTimeout(() => setCopiedKey(null), 1800);
    } catch {
      toast.error("复制失败，请手动全选复制");
    }
  }

  const leverage = activeResult.leverageSummary;
  const hasAnyLeverage =
    leverage.competingOfferCount > 0 ||
    leverage.finalRoundCount > 0 ||
    leverage.activeInterviewCount > 0;

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        className="flex h-full w-full flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
      >
        <SheetHeader className="border-b bg-muted/30 px-5 py-4 pr-12">
          <div className="flex flex-wrap items-center gap-2">
            <SheetTitle className="flex items-center gap-2 text-base font-semibold">
              <MessageSquareQuote className="size-4 text-primary" />
              谈薪 / 延期逼签 / 转正话术助手
            </SheetTitle>
            <RecruitmentTypeBadge type={recruitmentType} />
            {typeof targetOffer.daysUntilDeadline === "number" && (
              <Badge
                variant={
                  targetOffer.daysUntilDeadline <= 3
                    ? "destructive"
                    : targetOffer.daysUntilDeadline <= 7
                      ? "default"
                      : "secondary"
                }
                className="gap-1 text-[11px]"
              >
                <Clock className="size-3" />
                {targetOffer.daysUntilDeadline < 0
                  ? `已过 DDL ${Math.abs(targetOffer.daysUntilDeadline)} 天`
                  : `距 DDL 剩 ${targetOffer.daysUntilDeadline} 天`}
              </Badge>
            )}
          </div>
          <SheetDescription className="text-xs">
            自动联动你的真实面试/Offer 管线筹码（对外严格脱敏不泄密），支持邮件/微信双通道与 AI 深度去 AI 味润色。
          </SheetDescription>
        </SheetHeader>

        <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
          {/* 1. Target Offer Bar */}
          <section className="space-y-2.5 rounded-xl border bg-card/70 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-foreground">1. 目标 Offer 上下文</span>
              {offers.length > 1 && (
                <select
                  aria-label="切换目标 Offer"
                  value={selectedOfferKey}
                  onChange={(e) => handleSelectOffer(e.target.value)}
                  className="h-7 rounded-md border border-input bg-background px-2 text-xs"
                >
                  {offers.map((o) => {
                    const key = o.applicationId ?? `${o.companyName}::${o.title}`;
                    return (
                      <option key={key} value={key}>
                        {o.companyName} · {o.title}
                      </option>
                    );
                  })}
                </select>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-muted-foreground">目标公司</span>
                <Input
                  value={companyName}
                  onChange={(e) => {
                    setCompanyName(e.target.value);
                    clearOverrides();
                  }}
                  className="h-8 text-xs"
                  placeholder="例如：字节跳动"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">岗位名称</span>
                <Input
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    clearOverrides();
                  }}
                  className="h-8 text-xs"
                  placeholder="例如：后端开发工程师"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">轨道</span>
                <select
                  aria-label="招聘轨道"
                  value={recruitmentType}
                  onChange={(e) => {
                    const next = e.target.value as RecruitmentType;
                    setRecruitmentType(next);
                    if (next === "实习") setScenario("intern_conversion");
                    clearOverrides();
                  }}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-xs"
                >
                  <option value="秋招">秋招</option>
                  <option value="实习">实习</option>
                  <option value="春招">春招</option>
                  <option value="社招">社招</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">薪资方案（选填）</span>
                <Input
                  value={salarySummary}
                  onChange={(e) => {
                    setSalarySummary(e.target.value);
                    clearOverrides();
                  }}
                  className="h-8 text-xs"
                  placeholder="如：26K×15 / 39万"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">答复 DDL（选填）</span>
                <Input
                  type="date"
                  value={decideBy}
                  onChange={(e) => {
                    setDecideBy(e.target.value);
                    clearOverrides();
                  }}
                  className="h-8 text-xs"
                />
              </label>
              <label className="space-y-1">
                <span className="text-muted-foreground">对方称呼（选填）</span>
                <Input
                  value={hrContactName}
                  onChange={(e) => {
                    setHrContactName(e.target.value);
                    clearOverrides();
                  }}
                  className="h-8 text-xs"
                  placeholder={scenario === "intern_conversion" ? "如：张老师 / Mentor" : "如：李老师 / HR"}
                />
              </label>
            </div>
          </section>

          {/* 2. Pipeline-Aware Leverage Card */}
          <section className="space-y-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 text-xs font-semibold text-emerald-700 dark:text-emerald-300">
                <ShieldCheck className="size-3.5" />
                管线筹码自动联动（已脱敏保护隐私）
              </span>
              {hasAnyLeverage && (
                <label className="flex cursor-pointer items-center gap-1.5 text-xs text-muted-foreground">
                  <input
                    type="checkbox"
                    checked={includeLeverage}
                    onChange={(e) => {
                      setIncludeLeverage(e.target.checked);
                      clearOverrides();
                    }}
                    className="size-3.5 rounded accent-primary"
                  />
                  <span>话术中委婉提及筹码</span>
                </label>
              )}
            </div>

            {hasAnyLeverage ? (
              <div className="space-y-1.5">
                <div className="flex flex-wrap gap-1.5">
                  {leverage.internalContextLabels.map((label, idx) => (
                    <Badge key={idx} variant="secondary" className="text-[11px] font-normal">
                      {label}
                    </Badge>
                  ))}
                </div>
                <p className="text-[11px] text-muted-foreground">
                  对外脱敏表达：
                  <span className="font-medium text-foreground">
                    「{leverage.primaryPhrase}」
                  </span>
                  （绝不透露具体竞品公司名）
                </p>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                当前同轨道暂无其他在面终面或竞品 Offer，话术已自动切换为「个人匹配度 + 城市生活成本 / 慎重决策」稳健切入策略，绝不虚构不存在的竞品。
              </p>
            )}
          </section>

          {/* 3. Scenario Selector */}
          <section className="space-y-2">
            <span className="text-xs font-semibold text-foreground">2. 选择沟通场景</span>
            <div className="grid grid-cols-2 gap-2">
              {NEGOTIATION_SCENARIOS.map((item) => {
                const active = scenario === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setScenario(item.id);
                      clearOverrides();
                    }}
                    className={cn(
                      "rounded-xl border p-2.5 text-left transition-all",
                      active
                        ? "border-primary bg-primary/[0.06] ring-1 ring-primary/30"
                        : "border-border bg-card/60 hover:border-foreground/25"
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-foreground">{item.label}</span>
                      {item.id === "intern_conversion" && recruitmentType === "实习" && (
                        <Badge variant="secondary" className="text-[10px]">
                          推荐
                        </Badge>
                      )}
                    </div>
                    <p className="mt-1 line-clamp-2 text-[11px] text-muted-foreground">
                      {item.description}
                    </p>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4. Channel + Tone + Custom Ask */}
          <section className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-foreground">3. 发送渠道</span>
                <div className="grid grid-cols-2 gap-1.5">
                  {NEGOTIATION_CHANNELS.map((c) => {
                    const active = channel === c.id;
                    return (
                      <button
                        key={c.id}
                        type="button"
                        onClick={() => {
                          setChannel(c.id);
                          clearOverrides();
                        }}
                        className={cn(
                          "flex items-center justify-center gap-1.5 rounded-lg border px-2.5 py-2 text-xs font-medium transition-colors",
                          active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "bg-card text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {c.id === "email" ? (
                          <Mail className="size-3.5" />
                        ) : (
                          <MessageSquare className="size-3.5" />
                        )}
                        {c.id === "email" ? "正式邮件" : "微信 / 飞书"}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-1.5">
                <span className="text-xs font-semibold text-foreground">4. 语气强弱</span>
                <div className="grid grid-cols-3 gap-1.5">
                  {NEGOTIATION_TONES.map((t) => {
                    const active = tone === t.id;
                    return (
                      <button
                        key={t.id}
                        type="button"
                        title={t.hint}
                        onClick={() => {
                          setTone(t.id);
                          clearOverrides();
                        }}
                        className={cn(
                          "rounded-lg border px-2 py-2 text-xs font-medium transition-colors",
                          active
                            ? "border-primary bg-primary/12 text-primary ring-1 ring-primary/30"
                            : "bg-card text-muted-foreground hover:text-foreground"
                        )}
                      >
                        {t.label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs font-semibold text-foreground">5. 自定义补充诉求（可选）</span>
              <Input
                value={customAsk}
                onChange={(e) => {
                  setCustomAsk(e.target.value);
                  clearOverrides();
                }}
                placeholder={scenarioMeta.defaultAskPlaceholder}
                className="h-8 text-xs"
              />
              <div className="flex flex-wrap gap-1.5">
                {scenarioMeta.quickAsks.map((chip) => (
                  <button
                    key={chip}
                    type="button"
                    onClick={() => {
                      setCustomAsk(chip);
                      clearOverrides();
                    }}
                    className={cn(
                      "rounded-full border px-2.5 py-0.5 text-[11px] transition-colors",
                      customAsk === chip
                        ? "border-primary bg-primary/10 text-primary"
                        : "border-border bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground"
                    )}
                  >
                    + {chip}
                  </button>
                ))}
              </div>
            </div>
          </section>

          {/* 5. Output Preview + Actions */}
          <section className="space-y-2.5 rounded-xl border bg-muted/20 p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-xs font-semibold text-foreground">可直接发送的话术</span>
                <Badge
                  variant={activeResult.source === "ai" ? "default" : "secondary"}
                  className="gap-1 text-[10px]"
                >
                  <Sparkles className="size-2.5" />
                  {activeResult.source === "ai"
                    ? `AI 定制 · ${activeResult.providerLabel ?? "模型"}`
                    : "高情商模板 · 零延迟"}
                </Badge>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={handleGenerateAi}
                  disabled={aiLoading}
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  {aiLoading ? (
                    <RefreshCw className="size-3 animate-spin" />
                  ) : (
                    <Wand2 className="size-3 text-primary" />
                  )}
                  {aiLoading
                    ? "AI 润色中..."
                    : hasAiConfig
                      ? activeResult.source === "ai"
                        ? "AI 重新润色"
                        : "AI 深度定制"
                      : "尝试 AI 润色"}
                </Button>
                <Button
                  type="button"
                  size="sm"
                  onClick={() => handleCopy("full")}
                  className="h-7 gap-1 px-2.5 text-xs"
                >
                  {copiedKey === "full" ? (
                    <Check className="size-3" />
                  ) : (
                    <Copy className="size-3" />
                  )}
                  {channel === "email" ? "复制主题 + 正文" : "一键复制"}
                </Button>
              </div>
            </div>

            {activeResult.fallbackReason && (
              <p className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                {activeResult.fallbackReason}
              </p>
            )}

            {channel === "email" && !resolveCandidateName(candidateName) && (
              <p className="rounded-lg bg-amber-500/10 px-2.5 py-1.5 text-[11px] text-amber-800 dark:text-amber-300">
                还没有填写真实姓名，标题和落款已用「{CANDIDATE_NAME_PLACEHOLDER}」占位，发送前请替换（可在设置的个人资料里填写姓名）。
              </p>
            )}

            {channel === "email" && (
              <div className="space-y-1">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-muted-foreground">邮件标题</span>
                  <button
                    type="button"
                    onClick={() => handleCopy("subject")}
                    className="text-[11px] text-primary hover:underline"
                  >
                    {copiedKey === "subject" ? "已复制标题" : "仅复制标题"}
                  </button>
                </div>
                <Input
                  value={displayedSubject}
                  onChange={(e) => {
                    // A manual edit is the newest input: a pending AI reply must not overwrite it.
                    if (aiLoading) invalidatePendingAi();
                    setEditedSubject(e.target.value);
                  }}
                  className="h-8 bg-background text-xs font-medium"
                />
              </div>
            )}

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-medium text-muted-foreground">
                  话术正文（支持直接微调后再复制）
                </span>
                {channel === "email" && (
                  <button
                    type="button"
                    onClick={() => handleCopy("body")}
                    className="text-[11px] text-primary hover:underline"
                  >
                    {copiedKey === "body" ? "已复制正文" : "仅复制正文"}
                  </button>
                )}
              </div>
              <Textarea
                value={displayedBody}
                onChange={(e) => {
                  if (aiLoading) invalidatePendingAi();
                  setEditedBody(e.target.value);
                }}
                rows={channel === "email" ? 10 : 7}
                className="bg-background text-xs leading-relaxed"
              />
            </div>
          </section>

          {/* 6. Strategy Checklist */}
          <section className="space-y-2">
            <span className="text-xs font-semibold text-foreground">
              3 条谈判策略与风险提醒
            </span>
            <div className="space-y-2">
              {activeResult.strategyTips.map((tip, idx) => {
                const Icon =
                  tip.type === "warning"
                    ? AlertTriangle
                    : tip.type === "next_step"
                      ? ArrowRightCircle
                      : CheckCircle2;
                const style =
                  tip.type === "warning"
                    ? "border-amber-500/25 bg-amber-500/[0.05] text-amber-800 dark:text-amber-300"
                    : tip.type === "next_step"
                      ? "border-indigo-500/25 bg-indigo-500/[0.05] text-indigo-800 dark:text-indigo-300"
                      : "border-emerald-500/25 bg-emerald-500/[0.05] text-emerald-800 dark:text-emerald-300";
                const tag =
                  tip.type === "warning"
                    ? "避坑提醒"
                    : tip.type === "next_step"
                      ? "下一步动作"
                      : "谈判要点";
                return (
                  <div key={idx} className={cn("rounded-xl border p-3 text-xs", style)}>
                    <div className="flex items-center gap-1.5 font-semibold">
                      <Icon className="size-3.5 shrink-0" />
                      <span>
                        [{tag}] {tip.title}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-foreground/80">
                      {tip.detail}
                    </p>
                  </div>
                );
              })}
            </div>
          </section>
        </div>
      </SheetContent>
    </Sheet>
  );
}

/**
 * Drop-in trigger button + drawer so Server Components (compare page, offer rows,
 * mobile cards) and sandbox cards can launch the negotiation helper in one click.
 */
export function OfferNegotiationButton({
  label = "谈薪 / 延期话术",
  variant = "outline",
  size = "sm",
  className,
  initialOffer,
  offers = [],
  pipelineItems = [],
  candidateName = null,
  hasAiConfig = false,
  initialScenario,
}: {
  label?: string;
  variant?: "default" | "outline" | "secondary" | "ghost";
  size?: "default" | "sm" | "xs";
  className?: string;
  initialOffer?: NegotiationOfferOption | null;
  offers?: NegotiationOfferOption[];
  pipelineItems?: PipelineLeverageItem[];
  candidateName?: string | null;
  hasAiConfig?: boolean;
  initialScenario?: NegotiationScenario;
}) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button
        type="button"
        variant={variant}
        size={size}
        className={className}
        onClick={() => setOpen(true)}
      >
        <MessageSquareQuote className="size-3.5" />
        {label}
      </Button>
      {open && (
        <OfferNegotiationDrawer
          open={open}
          onOpenChange={setOpen}
          initialOffer={initialOffer}
          offers={offers}
          pipelineItems={pipelineItems}
          candidateName={candidateName}
          hasAiConfig={hasAiConfig}
          initialScenario={initialScenario}
        />
      )}
    </>
  );
}
