/**
 * China 2026 Offer True Net Take-Home, Living Cost, Bilateral Housing Fund,
 * Annual Bonus Optimal Taxation & Multi-Offer Comparison Engine.
 *
 * Pure deterministic TypeScript (zero DB / Next.js imports) so Server Components,
 * Client Components, API routes, and node:test unit tests share one source of truth.
 */

import type { RecruitmentType } from "@/lib/recruitment-track";

export type DegreeLevel = "bachelor" | "master" | "phd";
export type RentTier = "shared_budget" | "shared_comfort" | "studio_one_br" | "custom";
export type ContributionBaseMode = "full_capped" | "minimum";
export type BonusTaxPreference = "auto" | "separate" | "combined";
export type OfferCalcMode = "fulltime" | "intern";
export type InternPayType = "daily" | "monthly";
export type InternTaxType = "labor_remuneration" | "payroll_intern";
export type CityRegionTier = "tier1" | "new_tier1" | "tier2" | "overseas";

export type CitySocialRates = {
  /** Personal pension insurance rate (typically 8%). */
  pension: number;
  /** Personal medical insurance rate (typically 2%). */
  medical: number;
  /** Optional flat monthly medical surcharge (e.g. Beijing ¥3, Nanjing ¥10). */
  medicalFixed?: number;
  /** Personal unemployment insurance rate (0.2%–0.5%). */
  unemployment: number;
};

export type CityNetBenchmark = {
  city: string;
  aliases?: string[];
  regionTier: CityRegionTier;
  taxSystem: "cn_mainland" | "hk_ref" | "sg_ref";
  /** Monthly social insurance base lower/upper bounds (RMB). */
  socialBaseMin: number;
  socialBaseMax: number;
  /** Monthly housing fund base lower/upper bounds (RMB). */
  fundBaseMin: number;
  fundBaseMax: number;
  socialRates: CitySocialRates;
  housingFundRange: {
    min: number;
    max: number;
    defaultRate: number;
  };
  /** China IIT monthly rent special additional deduction (1500 / 1100 / 800 RMB; 0 overseas). */
  rentDeductionMonthly: number;
  /** Typical monthly rent tiers for fresh grads / interns (RMB). */
  rentTiers: {
    shared_budget: number;
    shared_comfort: number;
    studio_one_br: number;
  };
  /** Typical monthly living cost excluding rent (commute, meals, utilities, RMB). */
  livingCostMonthly: number;
  /** Year-1 fresh-grad talent / housing subsidy reference by degree (RMB). */
  firstYearSubsidy: Record<DegreeLevel, number>;
  subsidyNote: string;
};

export const RENT_TIER_LABELS: Record<Exclude<RentTier, "custom">, string> = {
  shared_budget: "经济合租",
  shared_comfort: "舒适合租",
  studio_one_br: "整租一居",
};

export const CITY_REGION_LABELS: Record<CityRegionTier, string> = {
  tier1: "一线核心",
  new_tier1: "新一线热门",
  tier2: "潜力校招城",
  overseas: "港澳/海外参考（折人民币）",
};

export const CITY_NET_BENCHMARKS: CityNetBenchmark[] = [
  {
    city: "北京",
    aliases: ["北京市", "Beijing"],
    regionTier: "tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 6821,
    socialBaseMax: 35283,
    fundBaseMin: 2420,
    fundBaseMax: 35283,
    socialRates: { pension: 0.08, medical: 0.02, medicalFixed: 3, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 2600, shared_comfort: 3800, studio_one_br: 5400 },
    livingCostMonthly: 2400,
    firstYearSubsidy: { bachelor: 0, master: 0, phd: 0 },
    subsidyNote: "个税租房扣除 1500/月；重点关注进京户口指标与保障性租赁住房",
  },
  {
    city: "上海",
    aliases: ["上海市", "Shanghai"],
    regionTier: "tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 7384,
    socialBaseMax: 36921,
    fundBaseMin: 2690,
    fundBaseMax: 36921,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.07 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 2500, shared_comfort: 3600, studio_one_br: 5200 },
    livingCostMonthly: 2400,
    firstYearSubsidy: { bachelor: 0, master: 0, phd: 0 },
    subsidyNote: "法定公积金默认 7%（部分大厂含 5% 补充至 12%）；重点看直接落户与人才公寓",
  },
  {
    city: "深圳",
    aliases: ["深圳市", "Shenzhen"],
    regionTier: "tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4492,
    socialBaseMax: 36000,
    fundBaseMin: 2360,
    fundBaseMax: 38730,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.002 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 2000, shared_comfort: 3000, studio_one_br: 4400 },
    livingCostMonthly: 2200,
    firstYearSubsidy: { bachelor: 0, master: 10000, phd: 35000 },
    subsidyNote: "大厂常见 5%–12% 公积金（可自由调节）；各区对博士/紧缺硕有安居与保租房支持",
  },
  {
    city: "广州",
    aliases: ["广州市", "Guangzhou"],
    regionTier: "tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 5510,
    socialBaseMax: 31000,
    fundBaseMin: 2300,
    fundBaseMax: 39579,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.002 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1500, shared_comfort: 2400, studio_one_br: 3500 },
    livingCostMonthly: 1900,
    firstYearSubsidy: { bachelor: 5000, master: 15000, phd: 40000 },
    subsidyNote: "一线城市中房租与生活成本最友好，黄埔/南沙等区有新引进人才生活补贴",
  },
  {
    city: "杭州",
    aliases: ["杭州市", "Hangzhou"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4812,
    socialBaseMax: 25000,
    fundBaseMin: 2490,
    fundBaseMax: 38390,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1600, shared_comfort: 2500, studio_one_br: 3600 },
    livingCostMonthly: 1900,
    firstYearSubsidy: { bachelor: 20000, master: 40000, phd: 110000 },
    subsidyNote: "应届生生活补贴（本1万/硕3万/博10万）+ 每年 1 万租房补贴，公积金封顶高",
  },
  {
    city: "成都",
    aliases: ["成都市", "Chengdu"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4511,
    socialBaseMax: 23000,
    fundBaseMin: 2100,
    fundBaseMax: 29353,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.004 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1100, shared_comfort: 1800, studio_one_br: 2700 },
    livingCostMonthly: 1600,
    firstYearSubsidy: { bachelor: 6000, master: 12000, phd: 24000 },
    subsidyNote: "高新/天府新区人才公寓与安家补贴，整体净结余性价比高",
  },
  {
    city: "南京",
    aliases: ["南京市", "Nanjing"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4879,
    socialBaseMax: 24396,
    fundBaseMin: 2490,
    fundBaseMax: 38700,
    socialRates: { pension: 0.08, medical: 0.02, medicalFixed: 10, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1300, shared_comfort: 2100, studio_one_br: 3200 },
    livingCostMonthly: 1750,
    firstYearSubsidy: { bachelor: 7200, master: 9600, phd: 24000 },
    subsidyNote: "高校毕业生住房租赁补贴（本600/硕800/博2000/月）+ 较高公积金封顶基数",
  },
  {
    city: "苏州",
    aliases: ["苏州市", "Suzhou"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4879,
    socialBaseMax: 24396,
    fundBaseMin: 2490,
    fundBaseMax: 34700,
    socialRates: { pension: 0.08, medical: 0.02, medicalFixed: 5, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1100,
    rentTiers: { shared_budget: 1300, shared_comfort: 2000, studio_one_br: 3000 },
    livingCostMonthly: 1700,
    firstYearSubsidy: { bachelor: 9600, master: 18000, phd: 36000 },
    subsidyNote: "姑苏青年人才租房补贴 + 工业园区公积金政策友好（个税租房扣除 1100/月）",
  },
  {
    city: "武汉",
    aliases: ["武汉市", "Wuhan"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4494,
    socialBaseMax: 22470,
    fundBaseMin: 2210,
    fundBaseMax: 32600,
    socialRates: { pension: 0.08, medical: 0.02, medicalFixed: 7, unemployment: 0.003 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1000, shared_comfort: 1700, studio_one_br: 2600 },
    livingCostMonthly: 1550,
    firstYearSubsidy: { bachelor: 6000, master: 12000, phd: 24000 },
    subsidyNote: "光谷/东湖高新青年人才公寓与租房补贴，房租压力较低",
  },
  {
    city: "西安",
    aliases: ["西安市", "Xi'an", "Xian"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4460,
    socialBaseMax: 22300,
    fundBaseMin: 2160,
    fundBaseMax: 28900,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.003 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1000, shared_comfort: 1600, studio_one_br: 2400 },
    livingCostMonthly: 1500,
    firstYearSubsidy: { bachelor: 3600, master: 7200, phd: 18000 },
    subsidyNote: "高新区与高校毕业生安居补贴，军工/芯片/研发岗位集中",
  },
  {
    city: "重庆",
    aliases: ["重庆市", "Chongqing"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 4359,
    socialBaseMax: 21793,
    fundBaseMin: 2100,
    fundBaseMax: 28400,
    socialRates: { pension: 0.08, medical: 0.02, medicalFixed: 5, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 950, shared_comfort: 1500, studio_one_br: 2300 },
    livingCostMonthly: 1500,
    firstYearSubsidy: { bachelor: 3000, master: 8000, phd: 20000 },
    subsidyNote: "直辖市个税租房扣除 1500/月，实际租房与餐饮成本极低",
  },
  {
    city: "天津",
    aliases: ["天津市", "Tianjin"],
    regionTier: "new_tier1",
    taxSystem: "cn_mainland",
    socialBaseMin: 5013,
    socialBaseMax: 25065,
    fundBaseMin: 2320,
    fundBaseMax: 27525,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.11 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1200, shared_comfort: 1900, studio_one_br: 2800 },
    livingCostMonthly: 1650,
    firstYearSubsidy: { bachelor: 12000, master: 24000, phd: 36000 },
    subsidyNote: "海河英才计划提供租房与生活补贴，落户政策友好",
  },
  {
    city: "厦门",
    aliases: ["厦门市", "Xiamen"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4212,
    socialBaseMax: 22158,
    fundBaseMin: 2030,
    fundBaseMax: 32600,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1300, shared_comfort: 2100, studio_one_br: 3200 },
    livingCostMonthly: 1750,
    firstYearSubsidy: { bachelor: 10000, master: 30000, phd: 50000 },
    subsidyNote: "计划单列市个税租房扣除 1500/月，新引进人才一次性生活补贴力度大",
  },
  {
    city: "合肥",
    aliases: ["合肥市", "Hefei"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4227,
    socialBaseMax: 21133,
    fundBaseMin: 2060,
    fundBaseMax: 29500,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1000, shared_comfort: 1600, studio_one_br: 2400 },
    livingCostMonthly: 1500,
    firstYearSubsidy: { bachelor: 15000, master: 20000, phd: 36000 },
    subsidyNote: "省会个税租房扣除 1500/月，新落户高校毕业生租房补贴力度领先",
  },
  {
    city: "长沙",
    aliases: ["长沙市", "Changsha"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4027,
    socialBaseMax: 20133,
    fundBaseMin: 1930,
    fundBaseMax: 29800,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.003 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 950, shared_comfort: 1500, studio_one_br: 2300 },
    livingCostMonthly: 1450,
    firstYearSubsidy: { bachelor: 6000, master: 10000, phd: 20000 },
    subsidyNote: "低房租 + 省会租房抵扣 1500/月 + 青年人才租房生活补贴，攒钱效率突出",
  },
  {
    city: "青岛",
    aliases: ["青岛市", "Qingdao"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4416,
    socialBaseMax: 22078,
    fundBaseMin: 2200,
    fundBaseMax: 31500,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.003 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1100, shared_comfort: 1800, studio_one_br: 2700 },
    livingCostMonthly: 1600,
    firstYearSubsidy: { bachelor: 6000, master: 9600, phd: 14400 },
    subsidyNote: "计划单列市个税租房扣除 1500/月，高校毕业生住房补贴可领 3 年",
  },
  {
    city: "宁波",
    aliases: ["宁波市", "Ningbo"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4812,
    socialBaseMax: 24060,
    fundBaseMin: 2490,
    fundBaseMax: 37200,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1200, shared_comfort: 1900, studio_one_br: 2800 },
    livingCostMonthly: 1650,
    firstYearSubsidy: { bachelor: 10000, master: 20000, phd: 40000 },
    subsidyNote: "计划单列市个税租房扣除 1500/月，青年人才租房/安家补贴政策扎实",
  },
  {
    city: "无锡",
    aliases: ["无锡市", "Wuxi"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4879,
    socialBaseMax: 24396,
    fundBaseMin: 2490,
    fundBaseMax: 33600,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1100,
    rentTiers: { shared_budget: 1100, shared_comfort: 1700, studio_one_br: 2600 },
    livingCostMonthly: 1600,
    firstYearSubsidy: { bachelor: 10000, master: 15000, phd: 30000 },
    subsidyNote: "太湖人才计划租房补贴友好（本1万/硕1.5万/博3万/年）",
  },
  {
    city: "珠海",
    aliases: ["珠海市", "Zhuhai"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4492,
    socialBaseMax: 27500,
    fundBaseMin: 1900,
    fundBaseMax: 31500,
    socialRates: { pension: 0.08, medical: 0.015, unemployment: 0.002 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.1 },
    rentDeductionMonthly: 1100,
    rentTiers: { shared_budget: 1200, shared_comfort: 1900, studio_one_br: 2900 },
    livingCostMonthly: 1650,
    firstYearSubsidy: { bachelor: 13000, master: 19000, phd: 30000 },
    subsidyNote: "珠海英才计划青年人才住房补贴高，毗邻港澳生活舒适",
  },
  {
    city: "济南",
    aliases: ["济南市", "Jinan"],
    regionTier: "tier2",
    taxSystem: "cn_mainland",
    socialBaseMin: 4416,
    socialBaseMax: 22078,
    fundBaseMin: 2200,
    fundBaseMax: 30200,
    socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.003 },
    housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.12 },
    rentDeductionMonthly: 1500,
    rentTiers: { shared_budget: 1000, shared_comfort: 1600, studio_one_br: 2400 },
    livingCostMonthly: 1500,
    firstYearSubsidy: { bachelor: 6000, master: 12000, phd: 18000 },
    subsidyNote: "省会租房扣除 1500/月 + 青年人才生活与租房补贴",
  },
  {
    city: "香港（参考）",
    aliases: ["香港", "HK", "Hong Kong"],
    regionTier: "overseas",
    taxSystem: "hk_ref",
    socialBaseMin: 0,
    socialBaseMax: 28000,
    fundBaseMin: 0,
    fundBaseMax: 28000,
    socialRates: { pension: 0, medical: 0, unemployment: 0 },
    housingFundRange: { min: 0.05, max: 0.05, defaultRate: 0.05 },
    rentDeductionMonthly: 0,
    rentTiers: { shared_budget: 5500, shared_comfort: 8000, studio_one_br: 13000 },
    livingCostMonthly: 4500,
    firstYearSubsidy: { bachelor: 0, master: 0, phd: 0 },
    subsidyNote: "按人民币等值估算：薪俸税参考累进税率（封顶15%）+ MPF 强积金 5%（双边各封顶约 ¥1,400/月）",
  },
  {
    city: "新加坡（参考）",
    aliases: ["新加坡", "SG", "Singapore"],
    regionTier: "overseas",
    taxSystem: "sg_ref",
    socialBaseMin: 0,
    socialBaseMax: 0,
    fundBaseMin: 0,
    fundBaseMax: 0,
    socialRates: { pension: 0, medical: 0, unemployment: 0 },
    housingFundRange: { min: 0, max: 0, defaultRate: 0 },
    rentDeductionMonthly: 0,
    rentTiers: { shared_budget: 5200, shared_comfort: 7500, studio_one_br: 12000 },
    livingCostMonthly: 4200,
    firstYearSubsidy: { bachelor: 0, master: 0, phd: 0 },
    subsidyNote: "按人民币等值估算：EP 外籍应届生免缴 CPF，个税按新加坡居民低累进税率参考估算",
  },
];

/** Label of the generic "not in the preset list" city option. */
export const OTHER_CITY_LABEL = "其他城市";

/**
 * China IIT monthly rent special additional deduction tiers (个税住房租金专项附加扣除).
 * 1500: 直辖市 / 省会（首府）/ 计划单列市 / 国务院确定的其他城市;
 * 1100: 市辖区户籍人口超过 100 万的其他城市; 800: 其余城市.
 */
export const RENT_DEDUCTION_TIERS: Array<{ value: number; label: string }> = [
  { value: 1500, label: "1500（直辖市/省会/计划单列市）" },
  { value: 1100, label: "1100（户籍人口超 100 万的城市）" },
  { value: 800, label: "800（其他城市）" },
  { value: 0, label: "0（不租房 / 不申报）" },
];

const FALLBACK_CITY_BENCHMARK: CityNetBenchmark = {
  city: OTHER_CITY_LABEL,
  regionTier: "tier2",
  taxSystem: "cn_mainland",
  socialBaseMin: 4000,
  socialBaseMax: 21000,
  fundBaseMin: 2000,
  fundBaseMax: 26000,
  socialRates: { pension: 0.08, medical: 0.02, unemployment: 0.005 },
  housingFundRange: { min: 0.05, max: 0.12, defaultRate: 0.08 },
  // Unknown city: default to the 1500 tier (省会 / 计划单列市 are the common unlisted
  // campus cities, e.g. 郑州 / 福州 / 大连); the card lets the user switch to 1100 / 800.
  rentDeductionMonthly: 1500,
  rentTiers: { shared_budget: 900, shared_comfort: 1400, studio_one_br: 2100 },
  livingCostMonthly: 1400,
  firstYearSubsidy: { bachelor: 0, master: 0, phd: 0 },
  subsidyNote:
    "未收录城市按通用参数估算：个税租房扣除默认 1500/月（直辖市/省会/计划单列市标准，户籍人口超 100 万城市为 1100、其他城市 800，可在下方切换），社保公积金基数与房租为通用估值",
};

export function findCityBenchmark(cityText?: string | null): CityNetBenchmark {
  const raw = (cityText ?? "").trim();
  if (!raw) return CITY_NET_BENCHMARKS.find((c) => c.city === "杭州") ?? FALLBACK_CITY_BENCHMARK;
  const lower = raw.toLowerCase();
  const exact = CITY_NET_BENCHMARKS.find(
    (entry) =>
      entry.city === raw ||
      entry.aliases?.some((alias) => alias.toLowerCase() === lower)
  );
  if (exact) return exact;
  const matched = CITY_NET_BENCHMARKS.find(
    (entry) =>
      raw.includes(entry.city) ||
      (raw.length >= 2 && entry.city.startsWith(raw)) ||
      entry.aliases?.some((alias) => lower.includes(alias.toLowerCase()))
  );
  if (matched) return matched;
  return {
    ...FALLBACK_CITY_BENCHMARK,
    city: raw,
  };
}

/** Standard China 7-bracket annual comprehensive individual income tax. */
export function calcAnnualComprehensiveTax(taxableIncome: number): number {
  if (!Number.isFinite(taxableIncome) || taxableIncome <= 0) return 0;
  const brackets: Array<[number, number, number]> = [
    [36000, 0.03, 0],
    [144000, 0.1, 2520],
    [300000, 0.2, 16920],
    [420000, 0.25, 31920],
    [660000, 0.3, 52920],
    [960000, 0.35, 85920],
    [Infinity, 0.45, 181920],
  ];
  for (const [limit, rate, quick] of brackets) {
    if (taxableIncome <= limit) return Math.max(0, Math.round(taxableIncome * rate - quick));
  }
  return 0;
}

/** China standalone annual bonus tax (全年一次性奖金单独计税: bonus / 12 picks monthly bracket). */
export function calcStandaloneBonusTax(bonus: number): number {
  if (!Number.isFinite(bonus) || bonus <= 0) return 0;
  const monthly = bonus / 12;
  const brackets: Array<[number, number, number]> = [
    [3000, 0.03, 0],
    [12000, 0.1, 210],
    [25000, 0.2, 1410],
    [35000, 0.25, 2660],
    [55000, 0.3, 4410],
    [80000, 0.35, 7160],
    [Infinity, 0.45, 15160],
  ];
  for (const [limit, rate, quick] of brackets) {
    if (monthly <= limit) return Math.max(0, Math.round(bonus * rate - quick));
  }
  return 0;
}

/** Simplified Hong Kong Salaries Tax reference (RMB equivalent, 1 HKD ≈ 0.92 RMB). */
function calcHongKongRefTax(annualIncomeRmb: number, mpfPersonalAnnualRmb: number): number {
  const netIncome = Math.max(0, annualIncomeRmb - mpfPersonalAnnualRmb);
  const basicAllowance = 122000; // HK$132,000 ≈ ¥122,000
  const chargeable = Math.max(0, netIncome - basicAllowance);
  let progressive = 0;
  const bands: Array<[number, number]> = [
    [46000, 0.02],
    [46000, 0.06],
    [46000, 0.1],
    [46000, 0.14],
    [Infinity, 0.17],
  ];
  let remain = chargeable;
  for (const [width, rate] of bands) {
    if (remain <= 0) break;
    const slice = Math.min(remain, width);
    progressive += slice * rate;
    remain -= slice;
  }
  const standardTax = netIncome * 0.15;
  return Math.max(0, Math.round(Math.min(progressive, standardTax)));
}

/** Simplified Singapore Resident Income Tax reference (RMB equivalent, 1 SGD ≈ 5.4 RMB). */
function calcSingaporeRefTax(annualIncomeRmb: number): number {
  if (annualIncomeRmb <= 108000) return 0; // S$20,000
  const bands: Array<[number, number]> = [
    [54000, 0.02], // S$20k–30k
    [54000, 0.035], // S$30k–40k
    [216000, 0.07], // S$40k–80k
    [216000, 0.115], // S$80k–120k
    [216000, 0.15], // S$120k–160k
    [216000, 0.18], // S$160k–200k
    [Infinity, 0.19],
  ];
  let remain = annualIncomeRmb - 108000;
  let tax = 0;
  for (const [width, rate] of bands) {
    if (remain <= 0) break;
    const slice = Math.min(remain, width);
    tax += slice * rate;
    remain -= slice;
  }
  return Math.max(0, Math.round(tax));
}

/** Famous China annual bonus tax-cliff "earn ¥1 more, take home thousands less" blind zones. */
const BONUS_CLIFF_ZONES: Array<{ min: number; max: number; label: string }> = [
  { min: 36000, max: 38566.67, label: "3.6万–3.86万" },
  { min: 144000, max: 160500, label: "14.4万–16.05万" },
  { min: 300000, max: 318333.33, label: "30万–31.83万" },
  { min: 420000, max: 447500, label: "42万–44.75万" },
  { min: 660000, max: 706538.46, label: "66万–70.65万" },
  { min: 960000, max: 1120000, label: "96万–112万" },
];

export function detectBonusCliffZone(bonus: number): string | null {
  if (bonus <= 0) return null;
  for (const zone of BONUS_CLIFF_ZONES) {
    if (bonus > zone.min && bonus <= zone.max) {
      return `年终奖 ¥${Math.round(bonus).toLocaleString("zh-CN")} 落在 ${zone.label} 单独计税跳档盲区（多发 1 元反而少拿），请优先核对「并入综合所得」或与 HR 沟通调整发薪结构`;
    }
  }
  return null;
}

export type BonusTaxComparison = {
  separateTax: number;
  combinedTax: number;
  optimalMethod: "separate" | "combined";
  appliedMethod: "separate" | "combined";
  appliedTax: number;
  taxSaved: number;
  strategyLabel: string;
  bonusCliffWarning: string | null;
};

/**
 * Compares China annual bonus standalone taxation vs merging into comprehensive income
 * and automatically identifies the strictly cheaper option + tax-cliff risk.
 */
export function compareBonusTaxStrategies({
  annualRegularIncome,
  annualBonus,
  annualDeductions,
  preference = "auto",
}: {
  annualRegularIncome: number;
  annualBonus: number;
  annualDeductions: number;
  preference?: BonusTaxPreference;
}): BonusTaxComparison {
  const safeRegular = Math.max(0, annualRegularIncome);
  const safeBonus = Math.max(0, annualBonus);
  const safeDeductions = Math.max(0, annualDeductions);

  const separateTax =
    calcAnnualComprehensiveTax(safeRegular - safeDeductions) + calcStandaloneBonusTax(safeBonus);
  const combinedTax = calcAnnualComprehensiveTax(safeRegular + safeBonus - safeDeductions);

  const optimalMethod: "separate" | "combined" =
    safeBonus <= 0 ? "combined" : separateTax <= combinedTax ? "separate" : "combined";

  const appliedMethod: "separate" | "combined" =
    safeBonus <= 0
      ? "combined"
      : preference === "auto"
        ? optimalMethod
        : preference;

  const appliedTax = appliedMethod === "separate" ? separateTax : combinedTax;
  const taxSaved = safeBonus > 0 ? Math.abs(separateTax - combinedTax) : 0;
  const bonusCliffWarning = detectBonusCliffZone(safeBonus);

  let strategyLabel: string;
  if (safeBonus <= 0) {
    strategyLabel = "无年终奖（按综合所得计税）";
  } else if (appliedMethod === "separate") {
    strategyLabel =
      taxSaved > 0
        ? `年终奖单独计税更省（省 ¥${taxSaved.toLocaleString("zh-CN")}）`
        : "年终奖单独计税";
  } else {
    strategyLabel =
      taxSaved > 0
        ? `并入综合所得更省（省 ¥${taxSaved.toLocaleString("zh-CN")}）`
        : "并入综合所得计税";
  }

  return {
    separateTax,
    combinedTax,
    optimalMethod,
    appliedMethod,
    appliedTax,
    taxSaved,
    strategyLabel,
    bonusCliffWarning,
  };
}

/** Monthly China labor remuneration (劳务报酬) withholding tax — standard for most interns. */
export function calcLaborRemunerationMonthlyTax(monthlyGross: number): number {
  if (!Number.isFinite(monthlyGross) || monthlyGross <= 800) return 0;
  if (monthlyGross <= 4000) {
    return Math.round((monthlyGross - 800) * 0.2);
  }
  const taxable = monthlyGross * 0.8;
  if (taxable <= 20000) return Math.round(taxable * 0.2);
  if (taxable <= 50000) return Math.round(taxable * 0.3 - 2000);
  return Math.round(taxable * 0.4 - 7000);
}

export type OfferNetInput = {
  id: string;
  companyName: string;
  title: string;
  city: string;
  recruitmentType?: RecruitmentType;
  mode?: OfferCalcMode;
  /** Full-time monthly base salary (RMB). */
  monthlyBase: number;
  /** Total guaranteed + target salary months (e.g. 15 = 12 base + 3 months bonus). */
  months: number;
  /** Extra cash annual bonus on top of (months - 12) * monthlyBase (RMB). */
  extraAnnualBonus?: number;
  /** One-time sign-on bonus (RMB). */
  signOnBonus: number;
  /** Amortize sign-on over 1 (first-year view) / 2 / 3 years. */
  signOnAmortizeYears?: number;
  /** Annual vesting RSU / equity face value (RMB). */
  rsuAnnualGross?: number;
  /** Liquidity / valuation discount factor (0–1, e.g. 0.7 for 70%). */
  rsuDiscountRate?: number;
  /** Monthly company housing allowance (RMB, offsets rent pressure). */
  monthlyHousingAllowance?: number;
  /** Monthly meal / commute / cash allowance (RMB). */
  monthlyMealAllowance?: number;
  /** Social insurance base strategy: full capped vs city minimum. */
  socialBaseMode?: ContributionBaseMode;
  /** Housing fund base strategy: full capped vs city minimum. */
  fundBaseMode?: ContributionBaseMode;
  /** Housing fund personal rate (0.05–0.12, or 0 if none). */
  housingFundRate: number;
  /** Company matching housing fund rate (defaults to housingFundRate). */
  companyHousingFundRate?: number;
  /** Monthly special tax deduction (defaults to city rent deduction 1500/1100/800). */
  monthlySpecialDeduction: number;
  /** Annual bonus tax method preference (default auto optimal). */
  bonusTaxPreference?: BonusTaxPreference;
  /** Rent tier preset or custom. */
  rentTier?: RentTier;
  /** Monthly rent cost (RMB). */
  monthlyRent: number;
  /** Monthly daily living cost excluding rent (commute, food, utilities, RMB). */
  monthlyLivingCost: number;
  /** First-year local fresh-grad talent subsidy (RMB). */
  talentSubsidy: number;
  /** Weekly work hours (e.g. 40 / 48 / 55 / 60). */
  weeklyHours: number;
  /** One-way commute minutes. */
  commuteMinutes: number;
  /** Optional decision deadline (YYYY-MM-DD). */
  decideBy?: string | null;
  /** Optional tripartite default penalty (RMB). */
  penaltyRmb?: number;

  // --- Internship mode fields ---
  internPayType?: InternPayType;
  /** Intern daily salary (RMB/day, e.g. 300). */
  internDailyRate?: number;
  /** Intern work days per month (e.g. 21.75 or 21). */
  internWorkDaysPerMonth?: number;
  /** Intern monthly salary if paid monthly (RMB). */
  internMonthlySalary?: number;
  /** Internship duration in months (e.g. 3 for summer intern). */
  internDurationMonths?: number;
  /** Intern tax withholding type. */
  internTaxType?: InternTaxType;
};

export type InternNetSummary = {
  /** Withholding regime actually applied (drives refund banner wording). */
  taxType: InternTaxType;
  monthlyBasePay: number;
  monthlyAllowances: number;
  monthlyGross: number;
  /** Average monthly withholding over the internship (cumulative method for 工资薪金). */
  monthlyTaxWithheld: number;
  /** Total tax withheld over the whole internship. */
  totalPeriodTaxWithheld: number;
  estimatedTaxRefundTotal: number;
  monthlyNetCash: number;
  monthlyNetSavings: number;
  durationMonths: number;
  workDaysPerMonth: number;
  totalPeriodGross: number;
  totalPeriodNetCash: number;
  totalPeriodNetSavings: number;
  totalPeriodNetSavingsWithRefund: number;
  effectiveHourlyRate: number;
};

export type OfferNetResult = {
  mode: OfferCalcMode;
  city: string;
  taxSystem: CityNetBenchmark["taxSystem"];
  /** Total annual gross package (cash + discounted RSU). */
  grossAnnual: number;
  /** Face-value total annual package (cash + undiscounted RSU). */
  grossAnnualFaceValue: number;
  /** Cash-only annual gross (base + bonus + amortized sign-on + cash allowances). */
  cashGrossAnnual: number;
  baseAnnual: number;
  annualBonus: number;
  signOnEffectiveAnnual: number;
  annualCashAllowances: number;
  rsuEffectiveAnnual: number;
  rsuNetAnnual: number;
  /** Effective monthly social & fund contribution bases used. */
  socialBaseUsed: number;
  fundBaseUsed: number;
  personalSocialAnnual: number;
  personalHousingFundAnnual: number;
  companyHousingFundAnnual: number;
  bilateralHousingFundAnnual: number;
  bilateralHousingFundMonthly: number;
  personalSocialAndFundAnnual: number;
  incomeTaxAnnual: number;
  rsuTaxAnnual: number;
  totalTaxAnnual: number;
  taxComparison: BonusTaxComparison;
  /** Annual after-tax take-home incl. post-tax (discounted) RSU, excl. housing fund. */
  netCashAnnual: number;
  /** Annual after-tax PURE cash take-home (excl. RSU & housing fund) — the 纯现金 figure. */
  netCashWithoutRsuAnnual: number;
  /** Annual after-tax take-home INCLUDING post-tax RSU and bilateral housing fund. */
  netCashPlusFundAnnual: number;
  netCashMonthly: number;
  /** Monthly average of netCashWithoutRsuAnnual (pure cash, bonus spread over 12 months). */
  netCashWithoutRsuMonthly: number;
  netCashPlusFundMonthly: number;
  annualRent: number;
  /** Out-of-pocket monthly rent after deducting company housing allowance. */
  effectiveRentMonthly: number;
  annualLivingCost: number;
  annualTotalCost: number;
  monthlyLivingAndRent: number;
  talentSubsidyAnnual: number;
  /** Annual true net savings on a pure-cash basis (cash excl. RSU + talent subsidy - rent - living). */
  annualNetSavingsCashOnly: number;
  monthlyNetSavingsCashOnly: number;
  /** Annual true net savings incl. post-tax RSU and bilateral housing fund. */
  annualNetSavingsWithFund: number;
  monthlyNetSavingsWithFund: number;
  annualWorkHours: number;
  annualCommuteHours: number;
  annualWorkAndCommuteHours: number;
  /** Effective hourly rate based on after-tax pure cash (excl. RSU) / total work+commute hours. */
  effectiveHourlyRateCash: number;
  /** Effective hourly rate based on after-tax cash + RSU + bilateral fund / total hours. */
  effectiveHourlyRateWithFund: number;
  /** Effective hourly rate based on true net savings + fund / total hours. */
  effectiveHourlyRateSavings: number;
  internSummary?: InternNetSummary;
};

function clamp(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

function calcInternOfferNet(input: OfferNetInput, preset: CityNetBenchmark): OfferNetResult {
  const payType: InternPayType = input.internPayType ?? "daily";
  const workDaysPerMonth = clamp(input.internWorkDaysPerMonth ?? 21, 4, 26);
  const durationMonths = clamp(input.internDurationMonths ?? 3, 1, 12);
  const taxType: InternTaxType = input.internTaxType ?? "labor_remuneration";

  const monthlyBasePay =
    payType === "daily"
      ? Math.round(Math.max(0, input.internDailyRate ?? 300) * workDaysPerMonth)
      : Math.round(Math.max(0, input.internMonthlySalary ?? input.monthlyBase ?? 6000));

  const housingAllowance = Math.max(0, input.monthlyHousingAllowance ?? 0);
  const mealAllowance = Math.max(0, input.monthlyMealAllowance ?? 0);
  const monthlyAllowances = housingAllowance + mealAllowance;
  const monthlyGross = monthlyBasePay + monthlyAllowances;

  let monthlyTaxWithheld = 0;
  let totalPeriodTaxWithheld = 0;
  let estimatedTaxRefundTotal = 0;
  const totalPeriodGross = monthlyGross * durationMonths;

  if (preset.taxSystem === "cn_mainland") {
    if (taxType === "labor_remuneration") {
      // 劳务报酬: every payment is withheld on its own (20%/30%/40% 预扣率), a flat monthly amount.
      monthlyTaxWithheld = calcLaborRemunerationMonthlyTax(monthlyGross);
      totalPeriodTaxWithheld = Math.round(monthlyTaxWithheld * durationMonths);
      const periodTaxableLabor = totalPeriodGross * 0.8;
      const annualActualTax = calcAnnualComprehensiveTax(periodTaxableLabor - 60000);
      estimatedTaxRefundTotal = Math.max(0, totalPeriodTaxWithheld - annualActualTax);
    } else {
      // 工资薪金: 累计预扣法. Month k withholds tax(k × taxable) − already withheld, so the
      // total withheld after N months is exactly the cumulative-table tax on N months.
      const monthlyTaxable = Math.max(0, monthlyGross - 5000);
      totalPeriodTaxWithheld = calcAnnualComprehensiveTax(monthlyTaxable * durationMonths);
      monthlyTaxWithheld = Math.round(totalPeriodTaxWithheld / durationMonths);
      const annualActualTax = calcAnnualComprehensiveTax(totalPeriodGross - 60000);
      estimatedTaxRefundTotal = Math.max(0, totalPeriodTaxWithheld - annualActualTax);
    }
  }

  const monthlyNetCash = Math.max(0, monthlyGross - monthlyTaxWithheld);
  const monthlyRent = Math.max(0, input.monthlyRent);
  const monthlyLivingCost = Math.max(0, input.monthlyLivingCost);
  const monthlyLivingAndRent = monthlyRent + monthlyLivingCost;
  const effectiveRentMonthly = Math.max(0, monthlyRent - housingAllowance);
  const monthlyNetSavings = monthlyNetCash - monthlyLivingAndRent;

  const totalPeriodNetCash = Math.max(0, totalPeriodGross - totalPeriodTaxWithheld);
  const totalPeriodNetSavings = totalPeriodNetCash - monthlyLivingAndRent * durationMonths;
  const totalPeriodNetSavingsWithRefund = totalPeriodNetSavings + estimatedTaxRefundTotal;

  const weeklyHours = clamp(input.weeklyHours || 40, 16, 80);
  const weeklyCommuteHours = (Math.max(0, input.commuteMinutes) * 2 * Math.min(5, Math.ceil(workDaysPerMonth / 4.33))) / 60;
  const monthlyTotalHours = Math.max(1, Math.round((weeklyHours + weeklyCommuteHours) * 4.33));
  const effectiveHourlyRate = Math.round(monthlyNetCash / monthlyTotalHours);

  // Populate annualized equivalents for clean comparison table compatibility
  const grossAnnual = monthlyGross * 12;
  const incomeTaxAnnual = monthlyTaxWithheld * 12;
  const netCashAnnual = monthlyNetCash * 12;
  const annualRent = monthlyRent * 12;
  const annualLivingCost = monthlyLivingCost * 12;
  const annualTotalCost = annualRent + annualLivingCost;
  const annualNetSavingsCashOnly = netCashAnnual - annualTotalCost;
  const annualWorkHours = Math.round(weeklyHours * 50);
  const annualCommuteHours = Math.round(weeklyCommuteHours * 50);
  const annualWorkAndCommuteHours = Math.max(1, annualWorkHours + annualCommuteHours);

  const taxTypeLabel = taxType === "labor_remuneration" ? "劳务报酬预扣" : "工资薪金累计预扣";
  const strategyLabel =
    preset.taxSystem !== "cn_mainland"
      ? "海外实习参考（按免预扣估算）"
      : estimatedTaxRefundTotal > 0
        ? `${taxTypeLabel}（次年汇算预计可退 ¥${estimatedTaxRefundTotal.toLocaleString("zh-CN")}）`
        : taxTypeLabel;

  return {
    mode: "intern",
    city: preset.city,
    taxSystem: preset.taxSystem,
    grossAnnual,
    grossAnnualFaceValue: grossAnnual,
    cashGrossAnnual: grossAnnual,
    baseAnnual: monthlyBasePay * 12,
    annualBonus: 0,
    signOnEffectiveAnnual: 0,
    annualCashAllowances: monthlyAllowances * 12,
    rsuEffectiveAnnual: 0,
    rsuNetAnnual: 0,
    socialBaseUsed: 0,
    fundBaseUsed: 0,
    personalSocialAnnual: 0,
    personalHousingFundAnnual: 0,
    companyHousingFundAnnual: 0,
    bilateralHousingFundAnnual: 0,
    bilateralHousingFundMonthly: 0,
    personalSocialAndFundAnnual: 0,
    incomeTaxAnnual,
    rsuTaxAnnual: 0,
    totalTaxAnnual: incomeTaxAnnual,
    taxComparison: {
      separateTax: incomeTaxAnnual,
      combinedTax: incomeTaxAnnual,
      optimalMethod: "combined",
      appliedMethod: "combined",
      appliedTax: incomeTaxAnnual,
      taxSaved: 0,
      strategyLabel,
      bonusCliffWarning: null,
    },
    netCashAnnual,
    netCashWithoutRsuAnnual: netCashAnnual,
    netCashPlusFundAnnual: netCashAnnual,
    netCashMonthly: monthlyNetCash,
    netCashWithoutRsuMonthly: monthlyNetCash,
    netCashPlusFundMonthly: monthlyNetCash,
    annualRent,
    effectiveRentMonthly,
    annualLivingCost,
    annualTotalCost,
    monthlyLivingAndRent,
    talentSubsidyAnnual: 0,
    annualNetSavingsCashOnly,
    monthlyNetSavingsCashOnly: monthlyNetSavings,
    annualNetSavingsWithFund: annualNetSavingsCashOnly,
    monthlyNetSavingsWithFund: monthlyNetSavings,
    annualWorkHours,
    annualCommuteHours,
    annualWorkAndCommuteHours,
    effectiveHourlyRateCash: effectiveHourlyRate,
    effectiveHourlyRateWithFund: effectiveHourlyRate,
    effectiveHourlyRateSavings: Math.round(monthlyNetSavings / monthlyTotalHours),
    internSummary: {
      taxType,
      monthlyBasePay,
      monthlyAllowances,
      monthlyGross,
      monthlyTaxWithheld,
      totalPeriodTaxWithheld,
      estimatedTaxRefundTotal,
      monthlyNetCash,
      monthlyNetSavings,
      durationMonths,
      workDaysPerMonth,
      totalPeriodGross,
      totalPeriodNetCash,
      totalPeriodNetSavings,
      totalPeriodNetSavingsWithRefund,
      effectiveHourlyRate,
    },
  };
}

/**
 * Computes full offer economics: gross package, social insurance & bilateral housing fund,
 * China IIT (with automatic optimal annual-bonus comparison), RSU discount, living costs,
 * monthly/annual true net savings, and work+commute hourly value.
 */
export function calculateOfferNet(input: OfferNetInput): OfferNetResult {
  const preset = findCityBenchmark(input.city);
  const mode: OfferCalcMode =
    input.mode ?? (input.recruitmentType === "实习" ? "intern" : "fulltime");

  if (mode === "intern") {
    return calcInternOfferNet(input, preset);
  }

  const monthlyBase = Math.max(0, input.monthlyBase);
  const months = clamp(input.months, 12, 36);
  const extraBonus = Math.max(0, input.extraAnnualBonus ?? 0);
  const baseAnnual = Math.round(monthlyBase * 12);
  const annualBonus = Math.round(monthlyBase * Math.max(0, months - 12)) + Math.round(extraBonus);

  const amortizeYears = clamp(input.signOnAmortizeYears ?? 1, 1, 5);
  const signOnEffectiveAnnual = Math.round(Math.max(0, input.signOnBonus) / amortizeYears);

  const housingAllowance = Math.max(0, input.monthlyHousingAllowance ?? 0);
  const mealAllowance = Math.max(0, input.monthlyMealAllowance ?? 0);
  const annualCashAllowances = Math.round((housingAllowance + mealAllowance) * 12);

  const rsuFace = Math.max(0, input.rsuAnnualGross ?? 0);
  const rsuDiscount = clamp(input.rsuDiscountRate ?? 0.7, 0, 1);
  const rsuEffectiveAnnual = Math.round(rsuFace * rsuDiscount);

  const cashGrossAnnual = baseAnnual + annualBonus + signOnEffectiveAnnual + annualCashAllowances;
  const grossAnnual = cashGrossAnnual + rsuEffectiveAnnual;
  const grossAnnualFaceValue = cashGrossAnnual + Math.round(rsuFace);

  // Social insurance & housing fund bases
  const socialBaseMode: ContributionBaseMode = input.socialBaseMode ?? "full_capped";
  const fundBaseMode: ContributionBaseMode = input.fundBaseMode ?? "full_capped";

  let socialBaseUsed = 0;
  let fundBaseUsed = 0;
  let personalSocialAnnual = 0;
  let personalHousingFundAnnual = 0;
  let companyHousingFundAnnual = 0;

  if (preset.taxSystem === "cn_mainland") {
    socialBaseUsed =
      monthlyBase <= 0
        ? 0
        : socialBaseMode === "minimum"
          ? preset.socialBaseMin
          : clamp(monthlyBase, preset.socialBaseMin, preset.socialBaseMax);
    fundBaseUsed =
      monthlyBase <= 0
        ? 0
        : fundBaseMode === "minimum"
          ? preset.fundBaseMin
          : clamp(monthlyBase, preset.fundBaseMin, preset.fundBaseMax);

    const socialMonthly =
      socialBaseUsed *
        (preset.socialRates.pension +
          preset.socialRates.medical +
          preset.socialRates.unemployment) +
      (socialBaseUsed > 0 ? (preset.socialRates.medicalFixed ?? 0) : 0);

    const personalFundRate = clamp(input.housingFundRate, 0, 0.12);
    const companyFundRate = clamp(input.companyHousingFundRate ?? personalFundRate, 0, 0.12);

    personalSocialAnnual = Math.round(socialMonthly * 12);
    personalHousingFundAnnual = Math.round(fundBaseUsed * personalFundRate * 12);
    companyHousingFundAnnual = Math.round(fundBaseUsed * companyFundRate * 12);
  } else if (preset.taxSystem === "hk_ref") {
    // HK MPF: 5% capped at HK$1,500 ≈ ¥1,400/mo each side
    fundBaseUsed = Math.min(monthlyBase, preset.fundBaseMax);
    const mpfMonthly = Math.min(1400, fundBaseUsed * 0.05);
    personalHousingFundAnnual = Math.round(mpfMonthly * 12);
    companyHousingFundAnnual = Math.round(mpfMonthly * 12);
  }

  const bilateralHousingFundAnnual = personalHousingFundAnnual + companyHousingFundAnnual;
  const bilateralHousingFundMonthly = Math.round(bilateralHousingFundAnnual / 12);
  const personalSocialAndFundAnnual = personalSocialAnnual + personalHousingFundAnnual;

  // Taxation
  const annualRegularCash = baseAnnual + annualCashAllowances + signOnEffectiveAnnual;
  let taxComparison: BonusTaxComparison;
  let rsuTaxAnnual = 0;
  /** Overseas reference only: tax as if there were no RSU, for the pure-cash (纯现金) figure. */
  let cashOnlyOverseasTax = 0;

  if (preset.taxSystem === "cn_mainland") {
    const annualDeductions =
      60000 + personalSocialAndFundAnnual + Math.max(0, input.monthlySpecialDeduction) * 12;

    taxComparison = compareBonusTaxStrategies({
      annualRegularIncome: annualRegularCash,
      annualBonus,
      annualDeductions,
      preference: input.bonusTaxPreference ?? "auto",
    });

    // Equity incentive standalone comprehensive rate table (listed equity tax preference reference)
    rsuTaxAnnual = rsuEffectiveAnnual > 0 ? calcAnnualComprehensiveTax(rsuEffectiveAnnual) : 0;
  } else if (preset.taxSystem === "hk_ref") {
    const totalHkTax = calcHongKongRefTax(grossAnnual, personalHousingFundAnnual);
    cashOnlyOverseasTax = calcHongKongRefTax(cashGrossAnnual, personalHousingFundAnnual);
    taxComparison = {
      separateTax: totalHkTax,
      combinedTax: totalHkTax,
      optimalMethod: "combined",
      appliedMethod: "combined",
      appliedTax: totalHkTax,
      taxSaved: 0,
      strategyLabel: "香港薪俸税参考（封顶 15%）",
      bonusCliffWarning: null,
    };
  } else {
    const totalSgTax = calcSingaporeRefTax(grossAnnual);
    cashOnlyOverseasTax = calcSingaporeRefTax(cashGrossAnnual);
    taxComparison = {
      separateTax: totalSgTax,
      combinedTax: totalSgTax,
      optimalMethod: "combined",
      appliedMethod: "combined",
      appliedTax: totalSgTax,
      taxSaved: 0,
      strategyLabel: "新加坡居民个税参考",
      bonusCliffWarning: null,
    };
  }

  const incomeTaxAnnual = taxComparison.appliedTax;
  const totalTaxAnnual = incomeTaxAnnual + rsuTaxAnnual;
  const rsuNetAnnual = Math.max(0, rsuEffectiveAnnual - rsuTaxAnnual);

  // Pure cash (纯现金) never includes stock: cash gross minus personal contributions and the
  // tax attributable to cash (cn: RSU is taxed separately; overseas: tax recomputed without RSU).
  const netCashWithoutRsuAnnual = Math.max(
    0,
    cashGrossAnnual -
      personalSocialAndFundAnnual -
      (preset.taxSystem === "cn_mainland" ? incomeTaxAnnual : cashOnlyOverseasTax)
  );
  const netCashAnnual =
    preset.taxSystem === "cn_mainland"
      ? netCashWithoutRsuAnnual + rsuNetAnnual
      : Math.max(0, grossAnnual - personalSocialAndFundAnnual - totalTaxAnnual);

  const netCashPlusFundAnnual = netCashAnnual + bilateralHousingFundAnnual;
  const netCashMonthly = Math.round(netCashAnnual / 12);
  const netCashWithoutRsuMonthly = Math.round(netCashWithoutRsuAnnual / 12);
  const netCashPlusFundMonthly = Math.round(netCashPlusFundAnnual / 12);

  // Living cost & true savings
  const monthlyRent = Math.max(0, input.monthlyRent);
  const monthlyLivingCost = Math.max(0, input.monthlyLivingCost);
  const annualRent = Math.round(monthlyRent * 12);
  const annualLivingCost = Math.round(monthlyLivingCost * 12);
  const annualTotalCost = annualRent + annualLivingCost;
  const monthlyLivingAndRent = monthlyRent + monthlyLivingCost;
  const effectiveRentMonthly = Math.max(0, monthlyRent - housingAllowance);
  const talentSubsidyAnnual = Math.max(0, Math.round(input.talentSubsidy));

  // 纯现金口径 excludes RSU and housing fund; the full view adds post-tax RSU + bilateral fund.
  const annualNetSavingsCashOnly = netCashWithoutRsuAnnual + talentSubsidyAnnual - annualTotalCost;
  const monthlyNetSavingsCashOnly = Math.round(annualNetSavingsCashOnly / 12);
  const annualNetSavingsWithFund =
    netCashAnnual + talentSubsidyAnnual - annualTotalCost + bilateralHousingFundAnnual;
  const monthlyNetSavingsWithFund = Math.round(annualNetSavingsWithFund / 12);

  // Hourly value (50 working weeks)
  const weeklyHours = clamp(input.weeklyHours, 30, 85);
  const weeklyCommuteHours = (Math.max(0, input.commuteMinutes) * 2 * 5) / 60;
  const annualWorkHours = Math.round(weeklyHours * 50);
  const annualCommuteHours = Math.round(weeklyCommuteHours * 50);
  const annualWorkAndCommuteHours = Math.max(1, annualWorkHours + annualCommuteHours);

  const effectiveHourlyRateCash = Math.round(netCashWithoutRsuAnnual / annualWorkAndCommuteHours);
  const effectiveHourlyRateWithFund = Math.round(netCashPlusFundAnnual / annualWorkAndCommuteHours);
  const effectiveHourlyRateSavings = Math.round(
    annualNetSavingsWithFund / annualWorkAndCommuteHours
  );

  return {
    mode: "fulltime",
    city: preset.city,
    taxSystem: preset.taxSystem,
    grossAnnual,
    grossAnnualFaceValue,
    cashGrossAnnual,
    baseAnnual,
    annualBonus,
    signOnEffectiveAnnual,
    annualCashAllowances,
    rsuEffectiveAnnual,
    rsuNetAnnual,
    socialBaseUsed,
    fundBaseUsed,
    personalSocialAnnual,
    personalHousingFundAnnual,
    companyHousingFundAnnual,
    bilateralHousingFundAnnual,
    bilateralHousingFundMonthly,
    personalSocialAndFundAnnual,
    incomeTaxAnnual,
    rsuTaxAnnual,
    totalTaxAnnual,
    taxComparison,
    netCashAnnual,
    netCashWithoutRsuAnnual,
    netCashPlusFundAnnual,
    netCashMonthly,
    netCashWithoutRsuMonthly,
    netCashPlusFundMonthly,
    annualRent,
    effectiveRentMonthly,
    annualLivingCost,
    annualTotalCost,
    monthlyLivingAndRent,
    talentSubsidyAnnual,
    annualNetSavingsCashOnly,
    monthlyNetSavingsCashOnly,
    annualNetSavingsWithFund,
    monthlyNetSavingsWithFund,
    annualWorkHours,
    annualCommuteHours,
    annualWorkAndCommuteHours,
    effectiveHourlyRateCash,
    effectiveHourlyRateWithFund,
    effectiveHourlyRateSavings,
  };
}

export type OfferComparisonHighlight = {
  key: "gross" | "netCash" | "savings" | "hourly" | "fund";
  label: string;
  winnerId: string;
  companyName: string;
  metricText: string;
  deltaText?: string;
};

export type MultiOfferComparison = {
  entries: Array<{ input: OfferNetInput; result: OfferNetResult }>;
  winners: {
    highestGrossId: string | null;
    highestNetCashId: string | null;
    highestMonthlySavingsId: string | null;
    highestHourlyId: string | null;
    highestHousingFundId: string | null;
  };
  highlights: OfferComparisonHighlight[];
};

function pickTopTwo<T>(
  entries: T[],
  score: (entry: T) => number
): { first: T | null; second: T | null; firstScore: number; secondScore: number } {
  if (entries.length === 0) {
    return { first: null, second: null, firstScore: 0, secondScore: 0 };
  }
  const sorted = [...entries].sort((a, b) => score(b) - score(a));
  return {
    first: sorted[0] ?? null,
    second: sorted[1] ?? null,
    firstScore: sorted[0] ? score(sorted[0]) : 0,
    secondScore: sorted[1] ? score(sorted[1]) : 0,
  };
}

export function formatWan(rmb: number): string {
  return `${(rmb / 10000).toFixed(2)} 万`;
}

export function formatRmbMonthly(rmb: number): string {
  const sign = rmb < 0 ? "-" : "";
  return `${sign}¥${Math.abs(Math.round(rmb)).toLocaleString("zh-CN")}`;
}

/**
 * Monthly salary in K without rounding to whole thousands (18500 → "18.5K", 22000 → "22K"),
 * so a script quoting the current offer back to HR never misstates it.
 */
export function formatSalaryK(monthlyRmb: number): string {
  if (!Number.isFinite(monthlyRmb) || monthlyRmb <= 0) return "—";
  const k = Math.round(monthlyRmb / 10) / 100;
  return `${Number(k.toFixed(2))}K`;
}

/**
 * Compares multiple offers side-by-side and detects the clear winner on each key dimension:
 * highest gross package, highest after-tax cash, highest monthly true net savings,
 * highest effective hourly rate, and thickest bilateral housing fund.
 */
export function compareOffersNet(
  inputs: OfferNetInput[],
  options: { includeHousingFund?: boolean } = {}
): MultiOfferComparison {
  const includeFund = options.includeHousingFund ?? true;
  const entries = inputs.map((input) => ({ input, result: calculateOfferNet(input) }));

  if (entries.length === 0) {
    return {
      entries,
      winners: {
        highestGrossId: null,
        highestNetCashId: null,
        highestMonthlySavingsId: null,
        highestHourlyId: null,
        highestHousingFundId: null,
      },
      highlights: [],
    };
  }

  const grossTop = pickTopTwo(entries, (e) => e.result.grossAnnual);
  const netCashTop = pickTopTwo(entries, (e) =>
    includeFund ? e.result.netCashPlusFundAnnual : e.result.netCashWithoutRsuAnnual
  );
  const savingsTop = pickTopTwo(entries, (e) =>
    includeFund ? e.result.monthlyNetSavingsWithFund : e.result.monthlyNetSavingsCashOnly
  );
  const hourlyTop = pickTopTwo(entries, (e) =>
    includeFund ? e.result.effectiveHourlyRateWithFund : e.result.effectiveHourlyRateCash
  );
  const fundTop = pickTopTwo(entries, (e) => e.result.bilateralHousingFundAnnual);

  const highestGrossId = grossTop.first && grossTop.firstScore > 0 ? grossTop.first.input.id : null;
  const highestNetCashId =
    netCashTop.first && netCashTop.firstScore > 0 ? netCashTop.first.input.id : null;
  const highestMonthlySavingsId = savingsTop.first ? savingsTop.first.input.id : null;
  const highestHourlyId =
    hourlyTop.first && hourlyTop.firstScore > 0 ? hourlyTop.first.input.id : null;
  const highestHousingFundId =
    fundTop.first && fundTop.firstScore > 0 ? fundTop.first.input.id : null;

  const highlights: OfferComparisonHighlight[] = [];
  if (grossTop.first && highestGrossId) {
    const gap = grossTop.second ? grossTop.firstScore - grossTop.secondScore : 0;
    highlights.push({
      key: "gross",
      label: "总包最高",
      winnerId: highestGrossId,
      companyName: grossTop.first.input.companyName,
      metricText: `${formatWan(grossTop.firstScore)}/年`,
      deltaText: gap > 0 ? `领先 +${formatWan(gap)}` : undefined,
    });
  }
  if (savingsTop.first && highestMonthlySavingsId) {
    const gap = savingsTop.second ? savingsTop.firstScore - savingsTop.secondScore : 0;
    highlights.push({
      key: "savings",
      label: includeFund ? "每月真攒钱最多（含公积金）" : "每月真攒钱最多（纯现金）",
      winnerId: highestMonthlySavingsId,
      companyName: savingsTop.first.input.companyName,
      metricText: `${formatRmbMonthly(savingsTop.firstScore)}/月`,
      deltaText: gap > 0 ? `多攒 +${formatRmbMonthly(gap)}/月` : undefined,
    });
  }
  if (hourlyTop.first && highestHourlyId) {
    const gap = hourlyTop.second ? hourlyTop.firstScore - hourlyTop.secondScore : 0;
    highlights.push({
      key: "hourly",
      label: "真实时薪最高",
      winnerId: highestHourlyId,
      companyName: hourlyTop.first.input.companyName,
      metricText: `¥${hourlyTop.firstScore}/时`,
      deltaText: gap > 0 ? `高出 +¥${gap}/时` : undefined,
    });
  }
  if (fundTop.first && highestHousingFundId) {
    const gap = fundTop.second ? fundTop.firstScore - fundTop.secondScore : 0;
    highlights.push({
      key: "fund",
      label: "双边公积金最厚",
      winnerId: highestHousingFundId,
      companyName: fundTop.first.input.companyName,
      metricText: `${formatRmbMonthly(fundTop.first.result.bilateralHousingFundMonthly)}/月`,
      deltaText: gap > 0 ? `年多 +${formatWan(gap)}` : undefined,
    });
  }

  return {
    entries,
    winners: {
      highestGrossId,
      highestNetCashId,
      highestMonthlySavingsId,
      highestHourlyId,
      highestHousingFundId,
    },
    highlights,
  };
}

/** Creates a well-calibrated OfferNetInput from city + degree + optional seed values. */
export function buildDefaultOfferInput(params: {
  id: string;
  companyName: string;
  title: string;
  city?: string | null;
  degree?: DegreeLevel;
  recruitmentType?: RecruitmentType;
  salaryK?: number | null;
  annualTotalW?: number | null;
  commuteMinutes?: number | null;
  decideBy?: string | null;
  mode?: OfferCalcMode;
}): OfferNetInput {
  const preset = findCityBenchmark(params.city || "杭州");
  const degree = params.degree ?? "master";
  const isIntern = params.mode === "intern" || params.recruitmentType === "实习";

  if (isIntern) {
    // Infer intern daily rate if salaryK is small or monthly if larger
    const monthlyGuess =
      params.salaryK && params.salaryK > 0
        ? params.salaryK * 1000
        : params.annualTotalW && params.annualTotalW > 0
          ? Math.round((params.annualTotalW * 10000) / 12)
          : 6300;
    const dailyGuess = clamp(Math.round(monthlyGuess / 21), 150, 800);
    return {
      id: params.id,
      companyName: params.companyName,
      title: params.title,
      city: preset.city,
      recruitmentType: params.recruitmentType ?? "实习",
      mode: "intern",
      monthlyBase: monthlyGuess,
      months: 12,
      extraAnnualBonus: 0,
      signOnBonus: 0,
      signOnAmortizeYears: 1,
      rsuAnnualGross: 0,
      rsuDiscountRate: 0.7,
      // Never assume allowances the offer may not have: both stay 0 until the user enters them.
      monthlyHousingAllowance: 0,
      monthlyMealAllowance: 0,
      socialBaseMode: "full_capped",
      fundBaseMode: "full_capped",
      housingFundRate: 0,
      monthlySpecialDeduction: preset.rentDeductionMonthly,
      bonusTaxPreference: "auto",
      rentTier: "shared_budget",
      monthlyRent: preset.rentTiers.shared_budget,
      monthlyLivingCost: Math.round(preset.livingCostMonthly * 0.85),
      talentSubsidy: 0,
      weeklyHours: 42,
      commuteMinutes: params.commuteMinutes ?? 30,
      decideBy: params.decideBy ?? null,
      penaltyRmb: 0,
      internPayType: "daily",
      internDailyRate: dailyGuess,
      internWorkDaysPerMonth: 21,
      internMonthlySalary: monthlyGuess,
      internDurationMonths: 3,
      internTaxType: "labor_remuneration",
    };
  }

  const monthlyBase =
    params.salaryK && params.salaryK > 0
      ? Math.round(params.salaryK * 1000)
      : params.annualTotalW && params.annualTotalW > 0
        ? Math.round((params.annualTotalW * 10000) / 15)
        : 22000;
  const months =
    params.annualTotalW && params.annualTotalW > 0 && monthlyBase > 0
      ? clamp(Math.round(((params.annualTotalW * 10000) / monthlyBase) * 2) / 2, 12, 24)
      : 15;

  return {
    id: params.id,
    companyName: params.companyName,
    title: params.title,
    city: preset.city,
    recruitmentType: params.recruitmentType ?? "秋招",
    mode: "fulltime",
    monthlyBase,
    months,
    extraAnnualBonus: 0,
    signOnBonus: 0,
    signOnAmortizeYears: 1,
    rsuAnnualGross: 0,
    rsuDiscountRate: 0.7,
    monthlyHousingAllowance: 0,
    monthlyMealAllowance: 0,
    socialBaseMode: "full_capped",
    fundBaseMode: "full_capped",
    housingFundRate: preset.housingFundRange.defaultRate,
    monthlySpecialDeduction: preset.rentDeductionMonthly,
    bonusTaxPreference: "auto",
    rentTier: "shared_comfort",
    monthlyRent: preset.rentTiers.shared_comfort,
    monthlyLivingCost: preset.livingCostMonthly,
    talentSubsidy: preset.firstYearSubsidy[degree],
    weeklyHours: 48,
    commuteMinutes: params.commuteMinutes ?? 35,
    decideBy: params.decideBy ?? null,
    penaltyRmb: 5000,
  };
}
