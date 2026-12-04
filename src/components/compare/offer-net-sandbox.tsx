"use client";

import { useMemo, useState, type ComponentProps } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Building2,
  Calculator,
  CalendarClock,
  ChevronDown,
  ChevronUp,
  Clock,
  Coins,
  GraduationCap,
  PiggyBank,
  Plus,
  RotateCcw,
  Sparkles,
  Trash2,
  Trophy,
  Wallet,
} from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import {
  CITY_NET_BENCHMARKS,
  CITY_REGION_LABELS,
  OTHER_CITY_LABEL,
  RENT_DEDUCTION_TIERS,
  RENT_TIER_LABELS,
  buildDefaultOfferInput,
  compareOffersNet,
  findCityBenchmark,
  formatRmbMonthly,
  formatSalaryK,
  formatWan,
  type CityRegionTier,
  type ContributionBaseMode,
  type DegreeLevel,
  type OfferCalcMode,
  type OfferNetInput,
  type OfferNetResult,
  type RentTier,
} from "@/lib/offer-net-calc";
import { OfferNegotiationButton } from "@/components/compare/offer-negotiation-drawer";
import type { PipelineLeverageItem } from "@/lib/offer-negotiation";
import type { RecruitmentType, TrackFilter } from "@/lib/recruitment-track";
import { cn } from "@/lib/utils";

export type OfferSandboxSeed = {
  id: string;
  companyName: string;
  title: string;
  city: string;
  recruitmentType?: RecruitmentType;
  salaryK: number | null;
  annualTotalW: number | null;
  commuteMinutes: number | null;
  decideBy: string | null;
};

const REGION_ORDER: CityRegionTier[] = ["tier1", "new_tier1", "tier2", "overseas"];

type NumberFieldProps = Omit<ComponentProps<"input">, "type" | "value" | "defaultValue" | "onChange"> & {
  value: number;
  /** Receives every parseable value while typing; an empty field commits nothing. */
  onValueChange: (value: number) => void;
  /** Committed only when the field is left empty or unparseable (on blur). */
  fallback?: number;
};

/**
 * Number input that can be cleared while typing: the raw text lives in local state, so an
 * emptied field no longer snaps back to a default mid-edit; the fallback applies on blur.
 */
function NumberField({ value, onValueChange, fallback = 0, onBlur, ...props }: NumberFieldProps) {
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <Input
      {...props}
      type="number"
      value={draft ?? (Number.isFinite(value) ? String(value) : "")}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (raw.trim() === "") return;
        const parsed = Number(raw);
        if (Number.isFinite(parsed)) onValueChange(parsed);
      }}
      onBlur={(e) => {
        const raw = e.target.value.trim();
        if (raw === "" || !Number.isFinite(Number(raw))) onValueChange(fallback);
        setDraft(null);
        onBlur?.(e);
      }}
    />
  );
}

/** Quoted back to HR by the scripts: exact base (18.5K, never rounded to 19K) and face-value package. */
function buildSalarySummary(input: OfferNetInput, result: OfferNetResult): string {
  if (result.mode === "intern" && result.internSummary) {
    return `月税前约 ¥${result.internSummary.monthlyGross.toLocaleString("zh-CN")}`;
  }
  return `${formatSalaryK(input.monthlyBase)}×${input.months} / 税前年包约 ${formatWan(result.grossAnnualFaceValue)}`;
}

/**
 * Pay used only to tell whether another offer really pays more (never quoted to HR):
 * the face-value package in 万 for full-time offers, the monthly gross in K for internships.
 */
function buildPayFacts(input: OfferNetInput, result: OfferNetResult) {
  const roundTo2 = (value: number) => Math.round(value * 100) / 100;
  if (result.mode === "intern" && result.internSummary) {
    const monthlyK = result.internSummary.monthlyGross > 0 ? roundTo2(result.internSummary.monthlyGross / 1000) : null;
    return { annualPackageWan: null, monthlyMinK: monthlyK, monthlyMaxK: monthlyK };
  }
  const annualWan = result.grossAnnualFaceValue > 0 ? roundTo2(result.grossAnnualFaceValue / 10000) : null;
  const monthlyK = input.monthlyBase > 0 ? roundTo2(input.monthlyBase / 1000) : null;
  return { annualPackageWan: annualWan, monthlyMinK: monthlyK, monthlyMaxK: monthlyK };
}

/** Non-zero entries hidden in the collapsed 进阶薪酬 section (so assumptions are never invisible). */
function countAdvancedEntries(input: OfferNetInput): number {
  return [
    input.extraAnnualBonus,
    input.signOnBonus,
    input.talentSubsidy,
    input.rsuAnnualGross,
    input.monthlyHousingAllowance,
    input.monthlyMealAllowance,
  ].filter((v) => typeof v === "number" && v > 0).length;
}

function buildInitialItems(
  seeds: OfferSandboxSeed[],
  degree: DegreeLevel,
  defaultTrack?: TrackFilter
): OfferNetInput[] {
  if (seeds.length > 0) {
    return seeds.map((s) =>
      buildDefaultOfferInput({
        id: s.id,
        companyName: s.companyName,
        title: s.title,
        city: s.city,
        degree,
        recruitmentType: s.recruitmentType,
        salaryK: s.salaryK,
        annualTotalW: s.annualTotalW,
        commuteMinutes: s.commuteMinutes,
        decideBy: s.decideBy,
      })
    );
  }
  if (defaultTrack === "intern") {
    return [
      buildDefaultOfferInput({
        id: "demo-intern-1",
        companyName: "大厂实习 A（示例）",
        title: "后端研发暑期实习",
        city: "北京",
        degree,
        recruitmentType: "实习",
        mode: "intern",
        salaryK: 8,
        commuteMinutes: 40,
      }),
      buildDefaultOfferInput({
        id: "demo-intern-2",
        companyName: "新一线实习 B（示例）",
        title: "算法暑期实习",
        city: "杭州",
        degree,
        recruitmentType: "实习",
        mode: "intern",
        salaryK: 6.5,
        commuteMinutes: 25,
      }),
    ];
  }
  return [
    buildDefaultOfferInput({
      id: "demo-1",
      companyName: "方案 A（示例）",
      title: "算法 / 研发工程师",
      city: "上海",
      degree,
      recruitmentType: "秋招",
      salaryK: 26,
      annualTotalW: 39,
      commuteMinutes: 45,
    }),
    buildDefaultOfferInput({
      id: "demo-2",
      companyName: "方案 B（示例）",
      title: "算法 / 研发工程师",
      city: "杭州",
      degree,
      recruitmentType: "秋招",
      salaryK: 24,
      annualTotalW: 36,
      commuteMinutes: 25,
    }),
  ];
}

export function OfferNetSandbox({
  seeds,
  pipelineItems = [],
  candidateName = null,
  hasAiConfig = false,
  defaultTrack = "all",
}: {
  seeds: OfferSandboxSeed[];
  pipelineItems?: PipelineLeverageItem[];
  candidateName?: string | null;
  hasAiConfig?: boolean;
  defaultTrack?: TrackFilter;
}) {
  const [degree, setDegree] = useState<DegreeLevel>("master");
  const [includeFund, setIncludeFund] = useState(true);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [nowMs] = useState(() => Date.now());
  const [items, setItems] = useState<OfferNetInput[]>(() =>
    buildInitialItems(seeds, "master", defaultTrack)
  );

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  }

  function applyDegreePreset(next: DegreeLevel) {
    setDegree(next);
    setItems((prev) =>
      prev.map((item) => {
        if (item.mode === "intern") return item;
        return {
          ...item,
          talentSubsidy: findCityBenchmark(item.city).firstYearSubsidy[next],
        };
      })
    );
  }

  function updateItem(id: string, patch: Partial<OfferNetInput>) {
    setItems((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const merged: OfferNetInput = { ...item, ...patch };

        // Switch city -> auto-fill benchmark rent, living cost, deduction, housing fund default & subsidy
        if (patch.city && patch.city !== item.city) {
          const preset = findCityBenchmark(patch.city);
          const tier = merged.rentTier && merged.rentTier !== "custom" ? merged.rentTier : "shared_comfort";
          merged.monthlyRent = preset.rentTiers[tier];
          merged.monthlyLivingCost =
            merged.mode === "intern"
              ? Math.round(preset.livingCostMonthly * 0.85)
              : preset.livingCostMonthly;
          merged.monthlySpecialDeduction = preset.rentDeductionMonthly;
          if (merged.mode !== "intern") {
            merged.housingFundRate = preset.housingFundRange.defaultRate;
            merged.talentSubsidy = preset.firstYearSubsidy[degree];
          }
        }

        // Switch rent tier -> auto-fill tier rent for current city
        if (patch.rentTier && patch.rentTier !== "custom" && patch.rentTier !== item.rentTier) {
          const preset = findCityBenchmark(merged.city);
          merged.monthlyRent = preset.rentTiers[patch.rentTier];
        }

        // Switch mode (fulltime <-> intern)
        if (patch.mode && patch.mode !== item.mode) {
          const preset = findCityBenchmark(merged.city);
          if (patch.mode === "intern") {
            merged.recruitmentType = "实习";
            merged.internPayType = merged.internPayType ?? "daily";
            merged.internDailyRate = merged.internDailyRate ?? 300;
            merged.internWorkDaysPerMonth = merged.internWorkDaysPerMonth ?? 21;
            merged.internDurationMonths = merged.internDurationMonths ?? 3;
            merged.internTaxType = merged.internTaxType ?? "labor_remuneration";
            // Only allowances the offer actually states; never invent 房补/餐补.
            merged.monthlyHousingAllowance = merged.monthlyHousingAllowance ?? 0;
            merged.monthlyMealAllowance = merged.monthlyMealAllowance ?? 0;
            merged.rentTier = "shared_budget";
            merged.monthlyRent = preset.rentTiers.shared_budget;
            merged.monthlyLivingCost = Math.round(preset.livingCostMonthly * 0.85);
            merged.talentSubsidy = 0;
          } else {
            merged.recruitmentType = "秋招";
            merged.monthlyBase = merged.monthlyBase > 8000 ? merged.monthlyBase : 22000;
            merged.months = merged.months >= 12 ? merged.months : 15;
            merged.housingFundRate = preset.housingFundRange.defaultRate;
            merged.rentTier = "shared_comfort";
            merged.monthlyRent = preset.rentTiers.shared_comfort;
            merged.monthlyLivingCost = preset.livingCostMonthly;
            merged.talentSubsidy = preset.firstYearSubsidy[degree];
          }
        }

        return merged;
      })
    );
  }

  function addSandboxOffer(mode: OfferCalcMode) {
    setItems((prev) => [
      ...prev,
      buildDefaultOfferInput({
        id: `sim-${mode}-${Date.now()}`,
        companyName:
          mode === "intern" ? `备选实习 ${prev.length + 1}` : `备选 Offer ${prev.length + 1}`,
        title: mode === "intern" ? "暑期实习岗位" : "目标校招岗位",
        city: mode === "intern" ? "北京" : "杭州",
        degree,
        recruitmentType: mode === "intern" ? "实习" : "秋招",
        mode,
        salaryK: mode === "intern" ? 7 : 22,
        annualTotalW: mode === "intern" ? null : 33,
      }),
    ]);
  }

  function resetToSeeds() {
    setItems(buildInitialItems(seeds, degree, defaultTrack));
  }

  const comparison = useMemo(
    () => compareOffersNet(items, { includeHousingFund: includeFund }),
    [items, includeFund]
  );

  const timelineOffers = useMemo(() => {
    return items
      .filter((i) => i.decideBy)
      .map((i) => {
        const ts = new Date(i.decideBy!).getTime();
        const daysLeft = Number.isNaN(ts) ? null : Math.ceil((ts - nowMs) / 86_400_000);
        return { ...i, ts, daysLeft };
      })
      .filter((i) => i.daysLeft !== null)
      .sort((a, b) => a.ts - b.ts);
  }, [items, nowMs]);

  const drawerOfferOptions = useMemo(
    () =>
      comparison.entries.map(({ input, result }) => ({
        applicationId: seeds.some((s) => s.id === input.id) ? input.id : undefined,
        companyName: input.companyName,
        title: input.title,
        city: input.city,
        recruitmentType: input.recruitmentType ?? (input.mode === "intern" ? "实习" : "秋招"),
        salarySummary: buildSalarySummary(input, result),
        ...buildPayFacts(input, result),
        decideBy: input.decideBy ?? null,
      })),
    [comparison.entries, seeds]
  );

  const showWinners = comparison.entries.length >= 2;

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3 pb-3">
        <div className="space-y-1">
          <CardTitle className="flex flex-wrap items-center gap-2 text-base">
            <Calculator className="size-4 text-primary" />
            Offer 真实到手 & 每月净留存测算工作台
            <Badge variant="secondary" className="text-[10px] font-normal">
              22 城基准 · 年终奖择优 · 支持实习口径
            </Badge>
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            精准模拟 7 级累进个税、年终奖单独 vs 并入自动择优、五险一金全额/最低基数、股票折价、房补抵扣与城市租房生活开销，一眼看清每月真能攒下多少钱。
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Accounting mode toggle */}
          <div
            role="group"
            aria-label="公积金口径切换"
            className="flex items-center rounded-lg border bg-muted/40 p-0.5 text-xs"
          >
            <button
              type="button"
              onClick={() => setIncludeFund(true)}
              className={cn(
                "rounded-md px-2.5 py-1 transition-colors",
                includeFund
                  ? "bg-card font-medium text-primary shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              含双边公积金
            </button>
            <button
              type="button"
              onClick={() => setIncludeFund(false)}
              title="只算税后现金：不含公积金和股票 RSU"
              className={cn(
                "rounded-md px-2.5 py-1 transition-colors",
                !includeFund
                  ? "bg-card font-medium text-primary shadow-2xs"
                  : "text-muted-foreground hover:text-foreground"
              )}
            >
              纯现金口径
            </button>
          </div>

          {/* Degree preset for city talent subsidy */}
          <div
            role="group"
            aria-label="学历补贴预设"
            className="flex items-center rounded-lg border bg-muted/40 p-0.5 text-xs"
          >
            {(
              [
                ["bachelor", "本科"],
                ["master", "硕士"],
                ["phd", "博士"],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => applyDegreePreset(key)}
                className={cn(
                  "rounded-md px-2 py-1 transition-colors",
                  degree === key
                    ? "bg-card font-medium text-primary shadow-2xs"
                    : "text-muted-foreground hover:text-foreground"
                )}
              >
                {label}
              </button>
            ))}
          </div>

          <Button size="sm" variant="outline" onClick={() => addSandboxOffer("fulltime")}>
            <Plus className="size-3.5" />
            加全职方案
          </Button>
          <Button size="sm" variant="outline" onClick={() => addSandboxOffer("intern")}>
            <GraduationCap className="size-3.5" />
            加实习试算
          </Button>
          {seeds.length > 0 && (
            <Button
              size="sm"
              variant="ghost"
              onClick={resetToSeeds}
              title="重新从已收到的 Offer 记录带入数据"
              className="text-xs text-muted-foreground"
            >
              <RotateCcw className="size-3.5" />
              重置为库里 Offer
            </Button>
          )}
        </div>
      </CardHeader>

      <CardContent className="space-y-4">
        {/* Multi-Offer Horizontal Winner Summary Strip */}
        {showWinners && comparison.highlights.length > 0 && (
          <div className="grid gap-2.5 rounded-xl border border-primary/20 bg-primary/[0.03] p-3 sm:grid-cols-2 lg:grid-cols-4">
            {comparison.highlights.map((h) => {
              const Icon =
                h.key === "gross"
                  ? Wallet
                  : h.key === "savings"
                    ? PiggyBank
                    : h.key === "hourly"
                      ? Clock
                      : Building2;
              return (
                <div
                  key={h.key}
                  className="flex items-start gap-2.5 rounded-lg border bg-card/85 px-3 py-2"
                >
                  <div className="mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="size-3.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-[11px] text-muted-foreground">{h.label}</p>
                    <p className="truncate text-xs font-semibold text-foreground">
                      {h.companyName}
                    </p>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="font-semibold text-primary tabular-nums">{h.metricText}</span>
                      {h.deltaText && (
                        <span className="text-emerald-600 dark:text-emerald-400">
                          {h.deltaText}
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {/* Per-Offer Sandbox Cards */}
        <div className="grid gap-4 xl:grid-cols-2">
          {comparison.entries.map(({ input, result }) => {
            const preset = findCityBenchmark(input.city);
            const isBestSavings =
              showWinners && comparison.winners.highestMonthlySavingsId === input.id;
            const isBestHourly = showWinners && comparison.winners.highestHourlyId === input.id;
            const isBestNetCash = showWinners && comparison.winners.highestNetCashId === input.id;
            const isBestFund =
              showWinners &&
              comparison.winners.highestHousingFundId === input.id &&
              result.bilateralHousingFundAnnual > 0;
            const isIntern = result.mode === "intern";
            const expanded = Boolean(expandedIds[input.id]);
            const advancedCount = countAdvancedEntries(input);
            const isPresetCity = CITY_NET_BENCHMARKS.some((c) => c.city === preset.city);
            const otherCityName = isPresetCity ? OTHER_CITY_LABEL : preset.city;
            const showRentDeduction = !isIntern && preset.taxSystem === "cn_mainland";
            const isRentDeductionTier = RENT_DEDUCTION_TIERS.some(
              (t) => t.value === input.monthlySpecialDeduction
            );

            // 纯现金口径 never includes stock (RSU) or housing fund.
            const displayAnnualTakeHome = includeFund
              ? result.netCashPlusFundAnnual
              : result.netCashWithoutRsuAnnual;
            const displayMonthlyTakeHome = includeFund
              ? result.netCashPlusFundMonthly
              : result.netCashWithoutRsuMonthly;
            const displayMonthlySavings = includeFund
              ? result.monthlyNetSavingsWithFund
              : result.monthlyNetSavingsCashOnly;
            const displayAnnualSavings = includeFund
              ? result.annualNetSavingsWithFund
              : result.annualNetSavingsCashOnly;
            const displayHourly = includeFund
              ? result.effectiveHourlyRateWithFund
              : result.effectiveHourlyRateCash;

            const currentOfferOption = {
              applicationId: seeds.some((s) => s.id === input.id) ? input.id : undefined,
              companyName: input.companyName,
              title: input.title,
              city: input.city,
              recruitmentType: input.recruitmentType ?? (isIntern ? ("实习" as const) : ("秋招" as const)),
              salarySummary: buildSalarySummary(input, result),
              ...buildPayFacts(input, result),
              decideBy: input.decideBy ?? null,
            };

            return (
              <div
                key={input.id}
                className={cn(
                  "flex flex-col gap-3 rounded-xl border p-4 transition-colors",
                  isBestSavings
                    ? "border-primary/45 bg-primary/[0.025] shadow-2xs"
                    : "bg-card/70"
                )}
              >
                {/* Card Header */}
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                    <Input
                      value={input.companyName}
                      onChange={(e) => updateItem(input.id, { companyName: e.target.value })}
                      className="h-8 max-w-[170px] text-sm font-semibold"
                      aria-label="公司名称"
                    />
                    <select
                      aria-label="选择城市"
                      value={isPresetCity ? preset.city : otherCityName}
                      onChange={(e) => updateItem(input.id, { city: e.target.value })}
                      className="h-8 rounded-md border border-input bg-background px-2 text-xs"
                    >
                      {REGION_ORDER.map((tier) => (
                        <optgroup key={tier} label={CITY_REGION_LABELS[tier]}>
                          {CITY_NET_BENCHMARKS.filter((c) => c.regionTier === tier).map((c) => (
                            <option key={c.city} value={c.city}>
                              {c.city}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                      <optgroup label={OTHER_CITY_LABEL}>
                        <option value={otherCityName}>
                          {otherCityName === OTHER_CITY_LABEL
                            ? "其他城市（通用参数）"
                            : `${otherCityName}（其他城市 · 通用参数）`}
                        </option>
                      </optgroup>
                    </select>
                    <div className="flex items-center rounded-md border bg-muted/40 p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => updateItem(input.id, { mode: "fulltime" })}
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          !isIntern
                            ? "bg-card font-medium text-foreground shadow-2xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        全职
                      </button>
                      <button
                        type="button"
                        onClick={() => updateItem(input.id, { mode: "intern" })}
                        className={cn(
                          "rounded px-2 py-0.5 transition-colors",
                          isIntern
                            ? "bg-teal-600 font-medium text-white shadow-2xs"
                            : "text-muted-foreground hover:text-foreground"
                        )}
                      >
                        实习
                      </button>
                    </div>
                  </div>

                  <div className="flex shrink-0 flex-wrap items-center gap-1">
                    {isBestSavings && (
                      <Badge className="gap-1 text-[10px]">
                        <Trophy className="size-2.5" />
                        真攒钱第一
                      </Badge>
                    )}
                    {isBestHourly && (
                      <Badge variant="secondary" className="gap-1 text-[10px]">
                        <Clock className="size-2.5" />
                        时薪第一
                      </Badge>
                    )}
                    {isBestNetCash && !isBestSavings && (
                      <Badge variant="outline" className="gap-1 text-[10px]">
                        <Coins className="size-2.5" />
                        {includeFund ? "税后到手第一" : "税后现金第一"}
                      </Badge>
                    )}
                    {isBestFund && (
                      <Badge variant="outline" className="gap-1 text-[10px] text-emerald-700 dark:text-emerald-300">
                        公积金最厚
                      </Badge>
                    )}
                    {items.length > 1 && (
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7 text-muted-foreground hover:text-destructive"
                        onClick={() => setItems((prev) => prev.filter((x) => x.id !== input.id))}
                        aria-label="删除方案"
                      >
                        <Trash2 className="size-3.5" />
                      </Button>
                    )}
                  </div>
                </div>

                {/* Primary Economic Controls */}
                {isIntern ? (
                  <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                    <label className="space-y-1">
                      <span className="text-muted-foreground">计薪方式</span>
                      <select
                        value={input.internPayType ?? "daily"}
                        onChange={(e) =>
                          updateItem(input.id, {
                            internPayType: e.target.value as "daily" | "monthly",
                          })
                        }
                        className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                      >
                        <option value="daily">按日薪 (元/天)</option>
                        <option value="monthly">按月薪 (元/月)</option>
                      </select>
                    </label>
                    {(input.internPayType ?? "daily") === "daily" ? (
                      <label className="space-y-1">
                        <span className="text-muted-foreground">日薪 (元/天)</span>
                        <NumberField
                          step={20}
                          value={input.internDailyRate ?? 300}
                          onValueChange={(v) => updateItem(input.id, { internDailyRate: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                    ) : (
                      <label className="space-y-1">
                        <span className="text-muted-foreground">实习月薪 (元)</span>
                        <NumberField
                          step={500}
                          value={input.internMonthlySalary ?? 6000}
                          onValueChange={(v) => updateItem(input.id, { internMonthlySalary: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                    )}
                    <label className="space-y-1">
                      <span className="text-muted-foreground">月出勤(天) / 月数</span>
                      <div className="flex gap-1">
                        <NumberField
                          min={4}
                          max={26}
                          fallback={21}
                          value={input.internWorkDaysPerMonth ?? 21}
                          onValueChange={(v) => updateItem(input.id, { internWorkDaysPerMonth: v })}
                          className="h-7 text-xs"
                          title="每月出勤天数"
                        />
                        <NumberField
                          min={1}
                          max={12}
                          fallback={3}
                          value={input.internDurationMonths ?? 3}
                          onValueChange={(v) => updateItem(input.id, { internDurationMonths: v })}
                          className="h-7 text-xs"
                          title="实习总月数"
                        />
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">扣税口径</span>
                      <select
                        value={input.internTaxType ?? "labor_remuneration"}
                        onChange={(e) =>
                          updateItem(input.id, {
                            internTaxType: e.target.value as "labor_remuneration" | "payroll_intern",
                          })
                        }
                        className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                      >
                        <option value="labor_remuneration">劳务报酬预扣</option>
                        <option value="payroll_intern">实习工资薪金（累计预扣）</option>
                      </select>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">公司房补 / 餐补 (元/月)</span>
                      <div className="flex gap-1">
                        <NumberField
                          step={200}
                          value={input.monthlyHousingAllowance ?? 0}
                          onValueChange={(v) => updateItem(input.id, { monthlyHousingAllowance: v })}
                          className="h-7 text-xs"
                          title="公司房补（元/月）"
                        />
                        <NumberField
                          step={100}
                          value={input.monthlyMealAllowance ?? 0}
                          onValueChange={(v) => updateItem(input.id, { monthlyMealAllowance: v })}
                          className="h-7 text-xs"
                          title="公司餐补 / 交通补（元/月）"
                        />
                      </div>
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">月房租 (元)</span>
                      <NumberField
                        step={200}
                        value={input.monthlyRent}
                        onValueChange={(v) => updateItem(input.id, { rentTier: "custom", monthlyRent: v })}
                        className="h-7 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">日常餐饮通勤开销 (元/月)</span>
                      <NumberField
                        step={100}
                        value={input.monthlyLivingCost}
                        onValueChange={(v) => updateItem(input.id, { monthlyLivingCost: v })}
                        className="h-7 text-xs"
                      />
                    </label>
                    <label className="space-y-1">
                      <span className="text-muted-foreground">周工时 / 通勤(分)</span>
                      <div className="flex gap-1">
                        <NumberField
                          min={16}
                          max={80}
                          fallback={40}
                          value={input.weeklyHours}
                          onValueChange={(v) => updateItem(input.id, { weeklyHours: v })}
                          className="h-7 text-xs"
                          title="每周工时"
                        />
                        <NumberField
                          min={0}
                          max={180}
                          value={input.commuteMinutes}
                          onValueChange={(v) => updateItem(input.id, { commuteMinutes: v })}
                          className="h-7 text-xs"
                          title="单程通勤分钟"
                        />
                      </div>
                    </label>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
                      <label className="space-y-1">
                        <span className="text-muted-foreground">基本月薪 (元)</span>
                        <NumberField
                          step={1000}
                          value={input.monthlyBase}
                          onValueChange={(v) => updateItem(input.id, { monthlyBase: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted-foreground">发薪月数</span>
                        <NumberField
                          step={0.5}
                          min={12}
                          max={30}
                          fallback={12}
                          value={input.months}
                          onValueChange={(v) => updateItem(input.id, { months: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted-foreground">公积金比例 (%)</span>
                        <NumberField
                          min={0}
                          max={12}
                          value={Math.round(input.housingFundRate * 100)}
                          onValueChange={(v) =>
                            updateItem(input.id, { housingFundRate: Math.min(12, Math.max(0, v)) / 100 })
                          }
                          className="h-7 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted-foreground">五险一金基数</span>
                        <select
                          value={input.socialBaseMode ?? "full_capped"}
                          onChange={(e) => {
                            const mode = e.target.value as ContributionBaseMode;
                            updateItem(input.id, { socialBaseMode: mode, fundBaseMode: mode });
                          }}
                          className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                        >
                          <option value="full_capped">全额（封顶）</option>
                          <option value="minimum">按当地最低</option>
                        </select>
                      </label>

                      <label className="space-y-1">
                        <span className="text-muted-foreground">月房租 (元)</span>
                        <NumberField
                          step={200}
                          value={input.monthlyRent}
                          onValueChange={(v) => updateItem(input.id, { rentTier: "custom", monthlyRent: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted-foreground">日常通勤餐饮(月)</span>
                        <NumberField
                          step={100}
                          value={input.monthlyLivingCost}
                          onValueChange={(v) => updateItem(input.id, { monthlyLivingCost: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted-foreground">周工时 (小时)</span>
                        <NumberField
                          min={35}
                          max={80}
                          fallback={40}
                          value={input.weeklyHours}
                          onValueChange={(v) => updateItem(input.id, { weeklyHours: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                      <label className="space-y-1">
                        <span className="text-muted-foreground">单程通勤 (分钟)</span>
                        <NumberField
                          min={0}
                          max={180}
                          value={input.commuteMinutes}
                          onValueChange={(v) => updateItem(input.id, { commuteMinutes: v })}
                          className="h-7 text-xs"
                        />
                      </label>
                    </div>

                    {/* Quick Rent Tier Pills + Collapsible Advanced Compensation */}
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                      <div className="flex flex-wrap items-center gap-1">
                        <span className="text-muted-foreground">房租档位：</span>
                        {(["shared_budget", "shared_comfort", "studio_one_br"] as const).map(
                          (tier) => (
                            <button
                              key={tier}
                              type="button"
                              onClick={() => updateItem(input.id, { rentTier: tier as RentTier })}
                              className={cn(
                                "rounded-full border px-2 py-0.5 transition-colors",
                                input.rentTier === tier
                                  ? "border-primary bg-primary/10 font-medium text-primary"
                                  : "border-border text-muted-foreground hover:text-foreground"
                              )}
                            >
                              {RENT_TIER_LABELS[tier]} ¥{preset.rentTiers[tier]}
                            </button>
                          )
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => toggleExpanded(input.id)}
                        className="inline-flex items-center gap-1 font-medium text-primary hover:underline"
                      >
                        {expanded ? (
                          <>
                            收起进阶薪酬 <ChevronUp className="size-3" />
                          </>
                        ) : (
                          <>
                            签字费 / 股票 RSU / 房补补贴
                            {advancedCount > 0 ? `（已计入 ${advancedCount} 项）` : ""}
                            <ChevronDown className="size-3" />
                          </>
                        )}
                      </button>
                    </div>

                    {expanded && (
                      <div className="grid grid-cols-2 gap-2 rounded-lg border bg-muted/25 p-2.5 text-xs sm:grid-cols-4">
                        <label className="space-y-1">
                          <span className="text-muted-foreground">额外年终奖 (元)</span>
                          <NumberField
                            step={5000}
                            value={input.extraAnnualBonus ?? 0}
                            onValueChange={(v) => updateItem(input.id, { extraAnnualBonus: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted-foreground">签字费 (元)</span>
                          <NumberField
                            step={5000}
                            value={input.signOnBonus}
                            onValueChange={(v) => updateItem(input.id, { signOnBonus: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted-foreground">签字费分摊</span>
                          <select
                            value={input.signOnAmortizeYears ?? 1}
                            onChange={(e) =>
                              updateItem(input.id, {
                                signOnAmortizeYears: Number(e.target.value) || 1,
                              })
                            }
                            className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                          >
                            <option value={1}>按首年全计</option>
                            <option value={2}>按 2 年分摊</option>
                            <option value={3}>按 3 年分摊</option>
                          </select>
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted-foreground">城市人才补贴(年)</span>
                          <NumberField
                            step={1000}
                            value={input.talentSubsidy}
                            onValueChange={(v) => updateItem(input.id, { talentSubsidy: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>

                        <label className="space-y-1">
                          <span className="text-muted-foreground">股票 RSU 年面值</span>
                          <NumberField
                            step={10000}
                            value={input.rsuAnnualGross ?? 0}
                            onValueChange={(v) => updateItem(input.id, { rsuAnnualGross: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>
                        <label className="space-y-1" title="按面值的多少计入总包：100 = 全额面值，70 = 按面值七成估算">
                          <span className="text-muted-foreground">股票按面值计入比例 (%)</span>
                          <NumberField
                            min={0}
                            max={100}
                            step={5}
                            fallback={70}
                            value={Math.round((input.rsuDiscountRate ?? 0.7) * 100)}
                            onValueChange={(v) =>
                              updateItem(input.id, {
                                rsuDiscountRate: Math.min(100, Math.max(0, v)) / 100,
                              })
                            }
                            className="h-7 bg-background text-xs"
                          />
                          <span className="block text-[10px] leading-tight text-muted-foreground">
                            100 = 按全额面值计入
                          </span>
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted-foreground">公司房补 (元/月)</span>
                          <NumberField
                            step={200}
                            value={input.monthlyHousingAllowance ?? 0}
                            onValueChange={(v) => updateItem(input.id, { monthlyHousingAllowance: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>
                        <label className="space-y-1">
                          <span className="text-muted-foreground">餐补交通 (元/月)</span>
                          <NumberField
                            step={100}
                            value={input.monthlyMealAllowance ?? 0}
                            onValueChange={(v) => updateItem(input.id, { monthlyMealAllowance: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>
                        <label className="space-y-1 sm:col-span-2">
                          <span className="text-muted-foreground">个税专项附加扣除合计 (元/月)</span>
                          <NumberField
                            step={100}
                            value={input.monthlySpecialDeduction}
                            onValueChange={(v) => updateItem(input.id, { monthlySpecialDeduction: v })}
                            className="h-7 bg-background text-xs"
                          />
                        </label>
                        <label className="space-y-1 sm:col-span-2">
                          <span className="text-muted-foreground">公积金基数独立设置</span>
                          <select
                            value={input.fundBaseMode ?? "full_capped"}
                            onChange={(e) =>
                              updateItem(input.id, {
                                fundBaseMode: e.target.value as ContributionBaseMode,
                              })
                            }
                            className="h-7 w-full rounded-md border border-input bg-background px-1.5 text-xs"
                          >
                            <option value="full_capped">
                              按全额（上限 ¥{preset.fundBaseMax.toLocaleString("zh-CN")}）
                            </option>
                            <option value="minimum">
                              按最低（下限 ¥{preset.fundBaseMin.toLocaleString("zh-CN")}）
                            </option>
                          </select>
                        </label>
                      </div>
                    )}
                  </div>
                )}

                {/* Waterfall Breakdown Panel: Gross -> Net Take-Home -> Living Cost -> True Monthly Savings */}
                <div className="rounded-xl border bg-muted/35 p-3">
                  <div className="grid grid-cols-2 gap-2.5 text-xs sm:grid-cols-4">
                    <div className="space-y-0.5">
                      <p className="text-[11px] text-muted-foreground">
                        {isIntern ? "实习月税前" : "年税前总包"}
                      </p>
                      <p className="font-semibold tabular-nums">
                        {isIntern && result.internSummary
                          ? formatRmbMonthly(result.internSummary.monthlyGross)
                          : formatWan(result.grossAnnual)}
                      </p>
                      {!isIntern && result.grossAnnualFaceValue > result.grossAnnual && (
                        <p className="text-[10px] text-muted-foreground">
                          面值 {formatWan(result.grossAnnualFaceValue)}
                        </p>
                      )}
                    </div>

                    <div className="space-y-0.5">
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <ArrowRight className="size-2.5 text-muted-foreground/70" />
                        {isIntern
                          ? "月税后到手"
                          : includeFund
                            ? result.rsuNetAnnual > 0
                              ? "税后到手(含公积金/股票)"
                              : "税后到手(含公积金)"
                            : "税后纯现金(不含股票)"}
                      </p>
                      <p className="font-semibold text-foreground tabular-nums">
                        {isIntern && result.internSummary
                          ? `${formatRmbMonthly(result.internSummary.monthlyNetCash)}/月`
                          : `${formatRmbMonthly(displayMonthlyTakeHome)}/月`}
                      </p>
                      <p className="text-[10px] text-muted-foreground tabular-nums">
                        {isIntern && result.internSummary
                          ? `月扣税 ¥${result.internSummary.monthlyTaxWithheld.toLocaleString("zh-CN")}`
                          : `年 ${formatWan(displayAnnualTakeHome)}`}
                      </p>
                    </div>

                    <div className="space-y-0.5">
                      <p className="flex items-center gap-1 text-[11px] text-muted-foreground">
                        <ArrowRight className="size-2.5 text-muted-foreground/70" />
                        月房租 + 生活
                      </p>
                      <p className="font-semibold text-rose-600 dark:text-rose-400 tabular-nums">
                        -{formatRmbMonthly(result.monthlyLivingAndRent)}/月
                      </p>
                      <p className="text-[10px] text-muted-foreground tabular-nums">
                        {(input.monthlyHousingAllowance ?? 0) > 0
                          ? `扣房补后自付租 ¥${result.effectiveRentMonthly}`
                          : `租 ¥${input.monthlyRent} + 活 ¥${input.monthlyLivingCost}`}
                      </p>
                    </div>

                    <div className="rounded-lg bg-primary/[0.08] px-2.5 py-1.5">
                      <p className="text-[11px] font-medium text-primary">
                        {isIntern ? "月真实净结余" : "每月真攒下"}
                      </p>
                      <p
                        className={cn(
                          "text-sm font-bold tabular-nums",
                          displayMonthlySavings >= 0
                            ? "text-primary"
                            : "text-destructive"
                        )}
                      >
                        {formatRmbMonthly(displayMonthlySavings)}/月
                      </p>
                      <p className="text-[10px] text-muted-foreground tabular-nums">
                        {isIntern && result.internSummary
                          ? `${result.internSummary.durationMonths}月净存 ${formatRmbMonthly(result.internSummary.totalPeriodNetSavings)}`
                          : `年净留存 ${formatWan(displayAnnualSavings)}`}
                      </p>
                    </div>
                  </div>

                  {/* Secondary metric strip */}
                  <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-border/60 pt-2 text-[11px] text-muted-foreground">
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                      {!isIntern && (
                        <span>
                          双边公积金：
                          <strong className="text-emerald-600 dark:text-emerald-400 tabular-nums">
                            +{formatRmbMonthly(result.bilateralHousingFundMonthly)}/月
                          </strong>
                          （年 {formatWan(result.bilateralHousingFundAnnual)}）
                        </span>
                      )}
                      <span>
                        真实时薪：
                        <strong className="text-foreground tabular-nums">
                          ¥{displayHourly}/时
                        </strong>
                      </span>
                      {!isIntern && (
                        <span>
                          个税：
                          <strong className="text-foreground tabular-nums">
                            {formatWan(result.totalTaxAnnual)}
                          </strong>
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Annual Bonus Optimal Tax Comparison or Intern Refund Banner */}
                  {!isIntern && result.taxSystem === "cn_mainland" && result.annualBonus > 0 && (
                    <div className="mt-2 rounded-lg bg-background/80 px-2.5 py-1.5 text-[11px]">
                      <div className="flex flex-wrap items-center justify-between gap-1.5">
                        <span className="font-medium text-foreground">
                          年终奖双计税择优：{result.taxComparison.strategyLabel}
                        </span>
                        <span className="text-muted-foreground tabular-nums">
                          单独 ¥{result.taxComparison.separateTax.toLocaleString("zh-CN")} vs 并入 ¥
                          {result.taxComparison.combinedTax.toLocaleString("zh-CN")}
                        </span>
                      </div>
                      {result.taxComparison.bonusCliffWarning && (
                        <p className="mt-1 flex items-start gap-1 text-amber-700 dark:text-amber-300">
                          <AlertTriangle className="mt-0.5 size-3 shrink-0" />
                          <span>{result.taxComparison.bonusCliffWarning}</span>
                        </p>
                      )}
                    </div>
                  )}

                  {isIntern && result.internSummary && result.internSummary.estimatedTaxRefundTotal > 0 && (
                    <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-emerald-500/10 px-2.5 py-1.5 text-[11px] text-emerald-700 dark:text-emerald-300">
                      <Sparkles className="size-3 shrink-0" />
                      <span>
                        {result.internSummary.taxType === "payroll_intern"
                          ? "工资薪金累计预扣税"
                          : "劳务报酬预扣税"}
                        次年 3–6 月个税 App 汇算清缴预计可退税{" "}
                        <strong>
                          ¥{result.internSummary.estimatedTaxRefundTotal.toLocaleString("zh-CN")}
                        </strong>
                        （退税后 {result.internSummary.durationMonths} 个月总净留存约{" "}
                        <strong>
                          {formatRmbMonthly(result.internSummary.totalPeriodNetSavingsWithRefund)}
                        </strong>
                        ）
                      </span>
                    </div>
                  )}
                </div>

                {/* City Benchmark Note + 个税租房扣除档位 */}
                <div className="space-y-1.5 text-[11px] text-muted-foreground">
                  <p className="flex items-start gap-1.5">
                    <Sparkles className="mt-0.5 size-3 shrink-0 text-primary/70" />
                    <span>
                      {preset.city}参考：{preset.subsidyNote}
                    </span>
                  </p>
                  {showRentDeduction && (
                    <label className="flex flex-wrap items-center gap-1.5">
                      <span>个税租房扣除 (元/月)：</span>
                      <select
                        aria-label="个税租房扣除档位"
                        title="按工作城市选择住房租金专项附加扣除标准；其它专项扣除可在进阶薪酬里填合计"
                        value={String(input.monthlySpecialDeduction)}
                        onChange={(e) =>
                          updateItem(input.id, { monthlySpecialDeduction: Number(e.target.value) || 0 })
                        }
                        className="h-6 rounded-md border border-input bg-background px-1.5 text-[11px] text-foreground"
                      >
                        {RENT_DEDUCTION_TIERS.map((t) => (
                          <option key={t.value} value={String(t.value)}>
                            {t.label}
                          </option>
                        ))}
                        {!isRentDeductionTier && (
                          <option value={String(input.monthlySpecialDeduction)}>
                            自定义 ¥{input.monthlySpecialDeduction}（专项扣除合计）
                          </option>
                        )}
                      </select>
                    </label>
                  )}
                </div>

                {/* Deadline + Tripartite Penalty + Quick Negotiation Script Button */}
                <div className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-2.5 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-muted-foreground">截止日：</span>
                    <Input
                      type="date"
                      value={input.decideBy ?? ""}
                      onChange={(e) => updateItem(input.id, { decideBy: e.target.value || null })}
                      className="h-7 w-32 text-xs"
                    />
                    {!isIntern && (
                      <>
                        <span className="text-muted-foreground">违约金：</span>
                        <NumberField
                          step={1000}
                          min={0}
                          value={input.penaltyRmb ?? 5000}
                          onValueChange={(v) => updateItem(input.id, { penaltyRmb: v })}
                          className="h-7 w-20 text-xs"
                          aria-label="违约金（元）"
                        />
                      </>
                    )}
                  </div>

                  <OfferNegotiationButton
                    label={isIntern ? "转正 / 沟通话术" : "谈薪 / 延期话术"}
                    size="xs"
                    variant="outline"
                    initialOffer={currentOfferOption}
                    offers={drawerOfferOptions}
                    pipelineItems={pipelineItems}
                    candidateName={candidateName}
                    hasAiConfig={hasAiConfig}
                  />
                </div>
              </div>
            );
          })}
        </div>

        {/* Tripartite / Offer Decision Timeline Sandbox */}
        {timelineOffers.length > 0 && (
          <div className="space-y-2 rounded-xl border bg-muted/25 p-3">
            <p className="flex items-center gap-1.5 text-xs font-semibold">
              <CalendarClock className="size-3.5 text-primary" />
              三方与 Offer 决策截止时间线沙盘
            </p>
            <div className="flex flex-wrap gap-2">
              {timelineOffers.map((item) => {
                const urgent = (item.daysLeft ?? 99) <= 5;
                return (
                  <div
                    key={item.id}
                    className="flex flex-wrap items-center gap-2 rounded-lg border bg-card px-3 py-1.5 text-xs"
                  >
                    <span className="font-semibold">{item.companyName}</span>
                    <span className="text-muted-foreground">{item.decideBy}</span>
                    <Badge
                      variant={
                        (item.daysLeft ?? 99) <= 3
                          ? "destructive"
                          : (item.daysLeft ?? 99) <= 7
                            ? "default"
                            : "secondary"
                      }
                    >
                      {(item.daysLeft ?? 0) < 0
                        ? `已过 ${Math.abs(item.daysLeft!)} 天`
                        : `剩 ${item.daysLeft} 天`}
                    </Badge>
                    {!!item.penaltyRmb && (
                      <span className="text-[11px] text-muted-foreground">
                        违约金 ¥{item.penaltyRmb}
                      </span>
                    )}
                    {urgent && (
                      <OfferNegotiationButton
                        label="写延期话术"
                        size="xs"
                        variant="ghost"
                        className="h-6 px-2 text-[11px] text-primary"
                        initialScenario="extend_deadline"
                        initialOffer={{
                          applicationId: seeds.some((s) => s.id === item.id) ? item.id : undefined,
                          companyName: item.companyName,
                          title: item.title,
                          city: item.city,
                          recruitmentType: item.recruitmentType,
                          decideBy: item.decideBy ?? null,
                          daysUntilDeadline: item.daysLeft,
                        }}
                        offers={drawerOfferOptions}
                        pipelineItems={pipelineItems}
                        candidateName={candidateName}
                        hasAiConfig={hasAiConfig}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
