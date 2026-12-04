const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");

const root = path.resolve(__dirname, "..");

function createTsLoader(mocks = {}) {
  const cache = new Map();
  function load(relFile) {
    if (cache.has(relFile)) return cache.get(relFile);
    const fullPath = path.join(root, relFile);
    const mod = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    vm.runInNewContext(source, {
      module: mod,
      exports: mod.exports,
      require: (id) => {
        if (mocks[id]) return mocks[id];
        if (id.startsWith("@/")) return load(`src/${id.slice(2)}.ts`);
        return require(id);
      },
      console,
      Date,
      Error,
      Math,
      Number,
      RegExp,
      URL,
      URLSearchParams,
      Buffer,
      process,
    });
    cache.set(relFile, mod.exports);
    return mod.exports;
  }
  return load;
}

async function createRouteFixture(t, extraMocks = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cp-v270-"));
  const file = path.join(dir, "test.db");
  const sql = new DatabaseSync(file);
  for (const migration of fs
    .readdirSync(path.join(root, "prisma/migrations"))
    .filter((name) => /^\d/.test(name))
    .sort()) {
    sql.exec(
      fs.readFileSync(path.join(root, "prisma/migrations", migration, "migration.sql"), "utf8")
    );
  }
  sql.close();

  const db = new PrismaClient({ datasources: { db: { url: `file:${file}` } } });
  await db.user.create({
    data: { id: "u-v270", email: "v270@example.invalid", name: "林清" },
  });

  const mocks = {
    "@/lib/db": { db },
    "@/lib/session": {
      requireUser: () => db.user.findUniqueOrThrow({ where: { id: "u-v270" } }),
    },
    "next/server": {
      NextResponse: {
        json: (data, options) => ({ data, status: options?.status || 200 }),
      },
    },
    ...extraMocks,
  };

  const load = createTsLoader(mocks);
  t.after(async () => {
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  return { db, load };
}

test("v2.7.0: progressive IIT brackets & annual bonus optimal tax strategy (including tax-cliff beats separate)", () => {
  const load = createTsLoader();
  const calc = load("src/lib/offer-net-calc.ts");

  // 7-bracket comprehensive tax exact checks
  assert.equal(calc.calcAnnualComprehensiveTax(0), 0);
  assert.equal(calc.calcAnnualComprehensiveTax(-5000), 0);
  assert.equal(calc.calcAnnualComprehensiveTax(36000), 1080); // 3%
  assert.equal(calc.calcAnnualComprehensiveTax(144000), 11880); // 10% - 2520
  assert.equal(calc.calcAnnualComprehensiveTax(300000), 43080); // 20% - 16920
  assert.equal(calc.calcAnnualComprehensiveTax(420000), 73080); // 25% - 31920

  // Standalone annual bonus tax checks (famous 36000 -> 36001 cliff!)
  assert.equal(calc.calcStandaloneBonusTax(36000), 1080);
  assert.equal(calc.calcStandaloneBonusTax(36001), 3390); // +¥2,310 tax jump for +¥1 bonus!
  assert.ok(calc.detectBonusCliffZone(37000), "Should flag 36k–38.57k annual bonus cliff zone");
  assert.ok(calc.detectBonusCliffZone(150000), "Should flag 144k–160.5k annual bonus cliff zone");
  assert.equal(calc.detectBonusCliffZone(36000), null);

  // Tax-cliff case: combined taxation strictly beats separate taxation!
  const cliffComparison = calc.compareBonusTaxStrategies({
    annualRegularIncome: 100000,
    annualBonus: 37000,
    annualDeductions: 80000, // regular taxable = 20,000 (3%), combined taxable = 57,000
  });
  // Separate = 20000*0.03 (600) + 37000*0.1 - 210 (3490) = 4090
  // Combined = 57000*0.1 - 2520 = 3180
  assert.equal(cliffComparison.separateTax, 4090);
  assert.equal(cliffComparison.combinedTax, 3180);
  assert.equal(cliffComparison.optimalMethod, "combined");
  assert.equal(cliffComparison.appliedTax, 3180);
  assert.equal(cliffComparison.taxSaved, 910);
  assert.ok(cliffComparison.bonusCliffWarning);

  // High regular salary case: separate taxation strictly beats combined taxation!
  const highSalaryComp = calc.compareBonusTaxStrategies({
    annualRegularIncome: 360000,
    annualBonus: 72000,
    annualDeductions: 110000,
  });
  assert.equal(highSalaryComp.optimalMethod, "separate");
  assert.ok(highSalaryComp.separateTax < highSalaryComp.combinedTax);
  assert.ok(highSalaryComp.taxSaved > 5000);
});

test("v2.7.0: 20+ city benchmarks, housing subsidy offset, RSU discount, base mode, bilateral fund & intern mode", () => {
  const load = createTsLoader();
  const calc = load("src/lib/offer-net-calc.ts");

  assert.ok(calc.CITY_NET_BENCHMARKS.length >= 22, "Should include 22+ city presets");

  const bj = calc.findCityBenchmark("北京市海淀区");
  const sh = calc.findCityBenchmark("上海");
  const sz = calc.findCityBenchmark("深圳南山区");
  const hz = calc.findCityBenchmark("杭州市余杭区");
  const sz2 = calc.findCityBenchmark("苏州工业园区");
  const hk = calc.findCityBenchmark("Hong Kong");
  const sg = calc.findCityBenchmark("新加坡");
  const unknown = calc.findCityBenchmark("大理");

  assert.equal(bj.city, "北京");
  assert.equal(bj.rentDeductionMonthly, 1500);
  assert.equal(sh.city, "上海");
  assert.equal(sz.city, "深圳");
  assert.equal(hz.city, "杭州");
  assert.equal(hz.firstYearSubsidy.master, 40000);
  assert.equal(sz2.city, "苏州");
  assert.equal(sz2.rentDeductionMonthly, 1100);
  assert.equal(hk.taxSystem, "hk_ref");
  assert.equal(sg.taxSystem, "sg_ref");
  // Unlisted cities fall back to the common 1500 tier (user can switch 1500/1100/800 in the card).
  assert.equal(unknown.city, "大理");
  assert.equal(unknown.rentDeductionMonthly, 1500);

  // Full-time offer with housing subsidy, RSU discount, sign-on amortization, and full vs min base
  const fullBaseOffer = calc.calculateOfferNet({
    id: "hz-1",
    companyName: "杭研核心",
    title: "算法工程师",
    city: "杭州",
    monthlyBase: 28000,
    months: 15,
    signOnBonus: 30000,
    signOnAmortizeYears: 1,
    rsuAnnualGross: 60000,
    rsuDiscountRate: 0.5, // 50% discount -> 30,000 effective
    monthlyHousingAllowance: 1500,
    monthlyMealAllowance: 500,
    socialBaseMode: "full_capped",
    fundBaseMode: "full_capped",
    housingFundRate: 0.12,
    monthlySpecialDeduction: 1500,
    monthlyRent: 3000,
    monthlyLivingCost: 1900,
    talentSubsidy: 40000,
    weeklyHours: 50,
    commuteMinutes: 30,
  });

  assert.equal(fullBaseOffer.rsuEffectiveAnnual, 30000);
  assert.equal(fullBaseOffer.grossAnnualFaceValue - fullBaseOffer.grossAnnual, 30000);
  assert.equal(fullBaseOffer.effectiveRentMonthly, 1500); // 3000 rent - 1500 housing allowance
  assert.equal(fullBaseOffer.bilateralHousingFundAnnual, fullBaseOffer.personalHousingFundAnnual * 2);
  assert.ok(fullBaseOffer.netCashPlusFundAnnual > fullBaseOffer.netCashAnnual);
  assert.ok(fullBaseOffer.monthlyNetSavingsWithFund > fullBaseOffer.monthlyNetSavingsCashOnly);
  assert.ok(fullBaseOffer.effectiveHourlyRateWithFund > fullBaseOffer.effectiveHourlyRateCash);

  // Minimum base mode yields lower bilateral housing fund & higher direct monthly cash
  const minBaseOffer = calc.calculateOfferNet({
    id: "hz-min",
    companyName: "杭研最低基数",
    title: "算法工程师",
    city: "杭州",
    monthlyBase: 28000,
    months: 15,
    signOnBonus: 0,
    socialBaseMode: "minimum",
    fundBaseMode: "minimum",
    housingFundRate: 0.12,
    monthlySpecialDeduction: 1500,
    monthlyRent: 3000,
    monthlyLivingCost: 1900,
    talentSubsidy: 40000,
    weeklyHours: 50,
    commuteMinutes: 30,
  });
  assert.equal(minBaseOffer.socialBaseUsed, hz.socialBaseMin);
  assert.equal(minBaseOffer.fundBaseUsed, hz.fundBaseMin);
  assert.ok(minBaseOffer.bilateralHousingFundAnnual < fullBaseOffer.bilateralHousingFundAnnual);

  // Internship mode: daily rate + housing allowance + labor remuneration withholding + next-year refund
  const internOffer = calc.calculateOfferNet({
    id: "intern-bj",
    companyName: "一线大厂",
    title: "后端暑期实习生",
    city: "北京",
    recruitmentType: "实习",
    mode: "intern",
    monthlyBase: 0,
    months: 12,
    signOnBonus: 0,
    housingFundRate: 0,
    monthlySpecialDeduction: 0,
    monthlyHousingAllowance: 1500,
    monthlyMealAllowance: 500,
    monthlyRent: 2600,
    monthlyLivingCost: 1800,
    talentSubsidy: 0,
    weeklyHours: 45,
    commuteMinutes: 35,
    internPayType: "daily",
    internDailyRate: 300,
    internWorkDaysPerMonth: 21,
    internDurationMonths: 3,
    internTaxType: "labor_remuneration",
  });
  assert.equal(internOffer.mode, "intern");
  assert.ok(internOffer.internSummary);
  assert.equal(internOffer.internSummary.monthlyBasePay, 6300);
  assert.equal(internOffer.internSummary.monthlyGross, 8300); // 6300 + 1500 + 500
  assert.ok(internOffer.internSummary.monthlyTaxWithheld > 0);
  // 3 months total < 60,000 standard annual deduction -> full withholding refundable next spring!
  assert.equal(
    internOffer.internSummary.estimatedTaxRefundTotal,
    internOffer.internSummary.monthlyTaxWithheld * 3
  );
  assert.equal(internOffer.effectiveRentMonthly, 1100); // 2600 - 1500 housing allowance
  assert.ok(internOffer.internSummary.totalPeriodNetSavingsWithRefund > internOffer.internSummary.totalPeriodNetSavings);
});

test("v2.7.0: multi-Offer comparison winner detection (highest gross vs net savings vs hourly rate vs housing fund)", () => {
  const load = createTsLoader();
  const calc = load("src/lib/offer-net-calc.ts");

  const offers = [
    // A: Beijing high gross, 60h grind, high rent, 5% housing fund
    {
      id: "offer-bj-grind",
      companyName: "北京高包卷厂",
      title: "后端开发",
      city: "北京",
      monthlyBase: 32000,
      months: 16,
      signOnBonus: 30000,
      housingFundRate: 0.05,
      monthlySpecialDeduction: 1500,
      monthlyRent: 5400,
      monthlyLivingCost: 2600,
      talentSubsidy: 0,
      weeklyHours: 64,
      commuteMinutes: 60,
    },
    // B: Hangzhou strong total + 12% fund + 40k subsidy + moderate rent -> Highest Monthly Savings & Housing Fund!
    {
      id: "offer-hz-saver",
      companyName: "杭州高攒钱厂",
      title: "后端开发",
      city: "杭州",
      monthlyBase: 28000,
      months: 15,
      signOnBonus: 20000,
      housingFundRate: 0.12,
      monthlySpecialDeduction: 1500,
      monthlyRent: 2200,
      monthlyLivingCost: 1700,
      talentSubsidy: 40000,
      weeklyHours: 48,
      commuteMinutes: 25,
    },
    // C: Chengdu WLB 38h + 10 min commute + good pay -> Highest Effective Hourly Rate!
    {
      id: "offer-cd-wlb",
      companyName: "成都外企 WLB",
      title: "后端开发",
      city: "成都",
      monthlyBase: 25000,
      months: 15,
      signOnBonus: 0,
      housingFundRate: 0.12,
      monthlySpecialDeduction: 1500,
      monthlyRent: 1600,
      monthlyLivingCost: 1400,
      talentSubsidy: 12000,
      weeklyHours: 38,
      commuteMinutes: 10,
    },
  ];

  const cmp = calc.compareOffersNet(offers, { includeHousingFund: true });
  assert.equal(cmp.winners.highestGrossId, "offer-bj-grind");
  assert.equal(cmp.winners.highestMonthlySavingsId, "offer-hz-saver");
  assert.equal(cmp.winners.highestHousingFundId, "offer-hz-saver");
  assert.equal(cmp.winners.highestHourlyId, "offer-cd-wlb");
  assert.equal(cmp.highlights.length, 4);
  assert.ok(cmp.highlights.every((h) => h.deltaText && h.deltaText.length > 0));
});

test("v2.7.0: negotiation scripts cover all 4 scenarios × 2 channels × 3 tones with strict pipeline anonymization", () => {
  const load = createTsLoader();
  const neg = load("src/lib/offer-negotiation.ts");

  const competingCompanies = ["腾讯科技", "字节跳动", "美团点评", "华为海思"];
  const pipelineItems = [
    {
      id: "app-target",
      companyName: "拼多多",
      title: "服务端研发工程师",
      stage: "OFFER",
      recruitmentType: "秋招",
    },
    {
      id: "app-1",
      companyName: "腾讯科技",
      title: "后台开发",
      stage: "OFFER",
      recruitmentType: "秋招",
      industry: "互联网",
    },
    {
      id: "app-2",
      companyName: "字节跳动",
      title: "后端开发",
      stage: "HR_INTERVIEW",
      recruitmentType: "秋招",
      industry: "互联网",
    },
    {
      id: "app-3",
      companyName: "美团点评",
      title: "算法工程师",
      stage: "INTERVIEW_3",
      recruitmentType: "秋招",
      industry: "互联网",
    },
    {
      id: "app-4",
      companyName: "华为海思",
      title: "芯片研发",
      stage: "INTERVIEW_1",
      recruitmentType: "秋招",
      industry: "半导体",
    },
  ];

  // Default scenario recommendations
  assert.equal(
    neg.recommendDefaultScenario({
      companyName: "字节跳动",
      title: "算法实习生",
      recruitmentType: "实习",
    }),
    "intern_conversion"
  );
  assert.equal(
    neg.recommendDefaultScenario({
      companyName: "拼多多",
      title: "研发工程师",
      recruitmentType: "秋招",
      daysUntilDeadline: 2,
    }),
    "extend_deadline"
  );
  assert.equal(
    neg.recommendDefaultScenario({
      companyName: "拼多多",
      title: "研发工程师",
      recruitmentType: "秋招",
      daysUntilDeadline: 14,
    }),
    "argue_salary"
  );

  const scenarios = ["extend_deadline", "argue_salary", "intern_conversion", "polite_decline"];
  const channels = ["email", "wechat"];
  const tones = ["gentle", "sincere", "confident"];

  for (const scenario of scenarios) {
    for (const channel of channels) {
      const bodiesByTone = new Set();
      for (const tone of tones) {
        const res = neg.generateNegotiationScriptFallback({
          scenario,
          channel,
          tone,
          targetOffer: {
            applicationId: "app-target",
            companyName: "拼多多",
            title: "服务端研发工程师",
            city: "上海",
            recruitmentType: scenario === "intern_conversion" ? "实习" : "秋招",
            salarySummary: "28K×16 / 年包约45万",
            decideBy: "2026-12-06",
            daysUntilDeadline: 3,
          },
          pipelineItems,
          includeLeverage: true,
          customAsk: "希望延期到下周五前给到最终答复",
          candidateName: "林清",
        });

        assert.equal(res.source, "template");
        assert.equal(res.strategyTips.length, 3);
        assert.ok(res.body.includes("拼多多"));
        assert.ok(res.body.includes("希望延期到下周五前给到最终答复"));
        if (channel === "email") {
          assert.ok(res.subject && res.subject.length > 5, `${scenario}/${tone} email needs subject`);
        } else {
          assert.equal(res.subject, null, `${scenario}/${tone} wechat subject must be null`);
        }

        // Strict privacy assertion: NO competing company name may ever leak into scripts or safePhrases!
        const combinedOutbound = `${res.subject ?? ""}\n${res.body}\n${res.leverageSummary.safePhrases.join(" ")}`;
        for (const secretName of competingCompanies) {
          assert.equal(
            combinedOutbound.includes(secretName),
            false,
            `Leaked competing company "${secretName}" in ${scenario}/${channel}/${tone}`
          );
        }

        // Leverage summary should detect competing offer + final rounds
        assert.equal(res.leverageSummary.hasCompetingOffer, true);
        assert.equal(res.leverageSummary.competingOfferCount, 1);
        assert.equal(res.leverageSummary.finalRoundCount, 2);
        assert.ok(res.leverageSummary.internalContextLabels.some((l) => l.includes("腾讯科技")));

        bodiesByTone.add(res.body);
      }
      assert.equal(
        bodiesByTone.size,
        3,
        `All 3 tones must produce distinct scripts for ${scenario}/${channel}`
      );
    }
  }

  // Leak-prevention sanitizer test (even if an LLM tried to leak a competing company)
  const sanitized = neg.sanitizeCompetingCompanyNames(
    "目前我手上还有腾讯科技和字节跳动的终面结果在等。",
    ["腾讯科技", "字节跳动"]
  );
  assert.equal(sanitized.includes("腾讯科技"), false);
  assert.equal(sanitized.includes("字节跳动"), false);
  assert.ok(sanitized.includes("另一家同行业团队"));
});

test("v2.7.0: POST /api/compare/negotiation-script works offline without AI key, uses live DB pipeline, and sanitizes AI output", async (t) => {
  // 1) No AI key -> deterministic fallback with live DB pipeline anonymization
  const fixture1 = await createRouteFixture(t);
  const { db, load } = fixture1;

  const coTarget = await db.company.create({ data: { name: "阿里淘天", industry: "互联网" } });
  const coComp = await db.company.create({ data: { name: "腾讯微信", industry: "互联网" } });
  const coFinal = await db.company.create({ data: { name: "字节抖音", industry: "互联网" } });

  const targetApp = await db.application.create({
    data: {
      userId: "u-v270",
      companyId: coTarget.id,
      title: "Java 后端开发",
      recruitmentType: "秋招",
      appliedDate: new Date("2026-10-01"),
      currentStage: "OFFER",
      salaryMin: 26,
      salaryMax: 28,
      offerAnnualTotal: 42,
    },
  });
  await db.application.create({
    data: {
      userId: "u-v270",
      companyId: coComp.id,
      title: "后台研发",
      recruitmentType: "秋招",
      appliedDate: new Date("2026-10-02"),
      currentStage: "OFFER",
    },
  });
  await db.application.create({
    data: {
      userId: "u-v270",
      companyId: coFinal.id,
      title: "服务端开发",
      recruitmentType: "秋招",
      appliedDate: new Date("2026-10-03"),
      currentStage: "HR_INTERVIEW",
    },
  });

  const route = load("src/app/api/compare/negotiation-script/route.ts");

  const offlineResp = await route.POST(
    new Request("http://localhost/api/compare/negotiation-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario: "extend_deadline",
        channel: "email",
        tone: "sincere",
        targetOffer: {
          applicationId: targetApp.id,
          companyName: "阿里淘天",
          title: "Java 后端开发",
          recruitmentType: "秋招",
          decideBy: "2026-12-08",
          daysUntilDeadline: 3,
        },
        customAsk: "希望延期到 12 月 12 日前给到最终答复",
      }),
    })
  );

  assert.equal(offlineResp.status, 200);
  assert.equal(offlineResp.data.ok, true);
  assert.equal(offlineResp.data.result.source, "template");
  assert.ok(offlineResp.data.result.fallbackReason);
  assert.equal(offlineResp.data.result.leverageSummary.competingOfferCount, 1);
  assert.equal(offlineResp.data.result.leverageSummary.finalRoundCount, 1);
  assert.ok(offlineResp.data.result.subject.includes("Java 后端开发"));
  assert.ok(offlineResp.data.result.body.includes("林清"));
  assert.equal(offlineResp.data.result.body.includes("腾讯微信"), false);
  assert.equal(offlineResp.data.result.body.includes("字节抖音"), false);

  // 2) Validation error returns 400 cleanly
  const badResp = await route.POST(
    new Request("http://localhost/api/compare/negotiation-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ scenario: "unknown_scenario" }),
    })
  );
  assert.equal(badResp.status, 400);
  assert.equal(badResp.data.ok, false);

  // 3) Configured AI provider returns AI result AND route sanitizes any accidental company leak
  const fixture2 = await createRouteFixture(t, {
    "@/lib/ai-providers": {
      getUserAiConfig: async () => ({
        provider: "deepseek",
        apiKey: "fake-key",
        model: "deepseek-chat",
      }),
      getUserAiKey: async () => null,
      callTextAi: async () => ({
        subject: "关于 Java 后端开发 Offer 薪资沟通",
        body: "HR 老师您好，非常感谢阿里淘天的认可。目前手上还有腾讯微信和字节抖音的流程，希望能把 Base 往上沟通 2K，给到位我可以立刻确认签约。",
        strategyTips: [
          { title: "给出明确接 Offer 信号", detail: "表达给到位即签约，降低审批顾虑。", type: "do" },
          { title: "别提腾讯微信名字", detail: "保持脱敏沟通更安全。", type: "warning" },
          { title: "准备备选签字费方案", detail: "若 Base 封顶，可转向签字费。", type: "next_step" },
        ],
      }),
    },
  });
  const routeWithAi = fixture2.load("src/app/api/compare/negotiation-script/route.ts");
  const aiResp = await routeWithAi.POST(
    new Request("http://localhost/api/compare/negotiation-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario: "argue_salary",
        channel: "email",
        tone: "confident",
        targetOffer: {
          companyName: "阿里淘天",
          title: "Java 后端开发",
          recruitmentType: "秋招",
        },
        pipelineItems: [
          { companyName: "腾讯微信", title: "后台", stage: "OFFER", recruitmentType: "秋招" },
          { companyName: "字节抖音", title: "服务端", stage: "HR_INTERVIEW", recruitmentType: "秋招" },
        ],
      }),
    })
  );
  assert.equal(aiResp.status, 200);
  assert.equal(aiResp.data.ok, true);
  assert.equal(aiResp.data.result.source, "ai");
  assert.match(aiResp.data.result.providerLabel, /DeepSeek/);
  assert.equal(aiResp.data.result.body.includes("腾讯微信"), false, "AI body leak must be sanitized");
  assert.equal(aiResp.data.result.body.includes("字节抖音"), false, "AI body leak must be sanitized");
  assert.equal(aiResp.data.result.strategyTips.length, 3);

  // 4) AI error gracefully degrades to template without 500
  const fixture3 = await createRouteFixture(t, {
    "@/lib/ai-providers": {
      getUserAiConfig: async () => ({
        provider: "deepseek",
        apiKey: "fake-key",
        model: "deepseek-chat",
      }),
      getUserAiKey: async () => null,
      callTextAi: async () => {
        throw new Error("网络超时");
      },
    },
  });
  const routeAiErr = fixture3.load("src/app/api/compare/negotiation-script/route.ts");
  const errFallbackResp = await routeAiErr.POST(
    new Request("http://localhost/api/compare/negotiation-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario: "polite_decline",
        channel: "wechat",
        tone: "gentle",
        targetOffer: {
          companyName: "示例科技",
          title: "前端工程师",
          recruitmentType: "秋招",
        },
        pipelineItems: [],
      }),
    })
  );
  assert.equal(errFallbackResp.status, 200);
  assert.equal(errFallbackResp.data.ok, true);
  assert.equal(errFallbackResp.data.result.source, "template");
  assert.match(errFallbackResp.data.result.fallbackReason, /网络超时/);
});

// ---------------------------------------------------------------------------
// Regression tests for the #6 review fixes (honesty, signature, same-company, tax math, UI).
// ---------------------------------------------------------------------------

const NEG_TARGET = {
  applicationId: "app-target",
  companyName: "拼多多",
  title: "服务端研发工程师",
  city: "上海",
  recruitmentType: "秋招",
  salarySummary: "18.5K×16 / 税前年包约 29.6万",
  decideBy: "2026-12-06",
  daysUntilDeadline: 3,
};
const PAY_CLAIM_RE = /总包略高|整体薪酬上略高|现金总包|高出一截|对方给到|对方在|落差/;
const FINAL_ROUND_RE = /终面|最终轮|最后的面试|最后一轮/;
const ALL_SCENARIOS = ["extend_deadline", "argue_salary", "intern_conversion", "polite_decline"];
const ALL_CHANNELS = ["email", "wechat"];
const ALL_TONES = ["gentle", "sincere", "confident"];

function generateAll(neg, pipelineItems, extra = {}) {
  const out = [];
  for (const scenario of ALL_SCENARIOS) {
    for (const channel of ALL_CHANNELS) {
      for (const tone of ALL_TONES) {
        const res = neg.generateNegotiationScriptFallback({
          scenario,
          channel,
          tone,
          targetOffer: {
            ...NEG_TARGET,
            recruitmentType: scenario === "intern_conversion" ? "实习" : "秋招",
          },
          pipelineItems,
          includeLeverage: true,
          candidateName: "林清",
          ...extra,
        });
        out.push({ scenario, channel, tone, res, text: `${res.subject ?? ""}\n${res.body}` });
      }
    }
  }
  return out;
}

test("v2.7.0 fix: pay claims only with a real competing Offer; OA / 测评 never described as final rounds", () => {
  const load = createTsLoader();
  const neg = load("src/lib/offer-negotiation.ts");

  const earlyOnly = [
    { companyName: "示例甲科技", title: "后端", stage: "OA", recruitmentType: "秋招", industry: "互联网" },
    { companyName: "示例乙网络", title: "后端", stage: "ASSESSMENT", recruitmentType: "秋招", industry: "互联网" },
  ];
  for (const { scenario, channel, tone, res, text } of generateAll(neg, earlyOnly)) {
    const where = `${scenario}/${channel}/${tone}`;
    assert.equal(res.leverageSummary.hasCompetingOffer, false, where);
    assert.equal(res.leverageSummary.finalRoundCount, 0, where);
    assert.equal(res.leverageSummary.processStage, "early", where);
    assert.equal(PAY_CLAIM_RE.test(text), false, `pay claim without an offer in ${where}`);
    assert.equal(FINAL_ROUND_RE.test(text), false, `OA/测评 described as a final round in ${where}`);
    assert.equal(/其他\s*Offer|另一个\s*Offer|手上.{0,4}Offer/.test(res.body), false, `invented offer in ${where}`);
  }

  const interviewsOnly = [
    { companyName: "示例丙科技", title: "后端", stage: "INTERVIEW_2", recruitmentType: "秋招", industry: "互联网" },
    { companyName: "示例丁集团", title: "后端", stage: "HR_INTERVIEW", recruitmentType: "秋招", industry: "互联网" },
  ];
  for (const { scenario, channel, tone, res, text } of generateAll(neg, interviewsOnly)) {
    const where = `${scenario}/${channel}/${tone}`;
    assert.equal(res.leverageSummary.hasCompetingOffer, false, where);
    assert.equal(PAY_CLAIM_RE.test(text), false, `pay claim from interviews only in ${where}`);
  }

  // A real competing OFFER that is known to pay more may carry the (anonymized, figure-free)
  // pay claim (v2.7.1: an offer whose pay is unknown or lower never does).
  const withOffer = [
    { companyName: "示例戊科技", title: "后端", stage: "OFFER", recruitmentType: "秋招", industry: "互联网", annualPackageWan: 36 },
  ];
  const confidentWechat = generateAll(neg, withOffer, {
    targetOffer: { ...NEG_TARGET, annualPackageWan: 29.6 },
  }).find((r) => r.scenario === "argue_salary" && r.channel === "wechat" && r.tone === "confident");
  assert.equal(confidentWechat.res.leverageSummary.hasCompetingOffer, true);
  assert.ok(confidentWechat.res.body.includes("高出一截"));
  assert.equal(confidentWechat.res.body.includes("示例戊科技"), false);

  // The AI prompt forbids inventing offers when only processes are moving.
  const earlyRes = generateAll(neg, earlyOnly)[0].res;
  const prompt = neg.buildNegotiationAiPrompt(
    {
      scenario: "argue_salary",
      channel: "email",
      tone: "sincere",
      targetOffer: NEG_TARGET,
      pipelineItems: earlyOnly,
      includeLeverage: true,
    },
    earlyRes.leverageSummary
  );
  assert.ok(prompt.includes("严禁声称手上有其他 Offer"));
});

test("v2.7.0 fix: placeholder candidate names (我 / me@local / blank) never sign an email", () => {
  const load = createTsLoader();
  const neg = load("src/lib/offer-negotiation.ts");

  assert.equal(neg.CANDIDATE_NAME_PLACEHOLDER, "（你的名字）");
  assert.equal(neg.resolveCandidateName("我"), null);
  assert.equal(neg.resolveCandidateName("me@local"), null);
  assert.equal(neg.resolveCandidateName("  ", "", null, undefined), null);
  assert.equal(neg.resolveCandidateName("我", "  林清 "), "林清");

  for (const candidateName of ["我", "me@local", "  ", "", null]) {
    for (const { scenario, channel, tone, res } of generateAll(neg, [], { candidateName })) {
      const where = `${JSON.stringify(candidateName)} ${scenario}/${channel}/${tone}`;
      if (channel === "email") {
        assert.ok(res.subject.endsWith("— （你的名字）"), `subject signature in ${where}`);
        assert.ok(res.body.trimEnd().endsWith("（你的名字）"), `body sign-off in ${where}`);
      }
      assert.equal(/—\s*我\s*$/.test(res.subject ?? ""), false, where);
      assert.equal(/\r?\n[ \t]*我[ \t]*$/.test(res.body), false, where);
      assert.equal(res.body.includes("me@local"), false, where);
    }
  }

  const named = generateAll(neg, [], { candidateName: "林清" }).filter((r) => r.channel === "email");
  for (const { res } of named) {
    assert.ok(res.subject.endsWith("— 林清"));
    assert.ok(res.body.trimEnd().endsWith("林清"));
    assert.equal(res.body.includes("（你的名字）"), false);
  }

  const prompt = neg.buildNegotiationAiPrompt(
    {
      scenario: "extend_deadline",
      channel: "email",
      tone: "sincere",
      targetOffer: NEG_TARGET,
      pipelineItems: [],
      candidateName: "我",
    },
    generateAll(neg, [])[0].res.leverageSummary
  );
  assert.ok(prompt.includes("（你的名字）"));
  assert.ok(prompt.includes("必须原样保留"));
});

test("v2.7.0 fix: same employer in another role is never pitched as 另一家; target name survives anonymization", () => {
  const load = createTsLoader();
  const neg = load("src/lib/offer-negotiation.ts");

  assert.equal(neg.normalizeCompanyName("腾讯科技（深圳）有限公司"), "腾讯");
  assert.equal(neg.normalizeCompanyName("Tencent Technology Co., Ltd."), "tencent");
  assert.equal(neg.isSameCompany("腾讯", "腾讯科技（深圳）有限公司"), true);
  assert.equal(neg.isSameCompany("北京字节跳动科技有限公司", "字节跳动"), true);
  assert.equal(neg.isSameCompany("拼多多", "字节跳动"), false);
  assert.equal(neg.isSameCompany("HP", "HPE China"), false);

  const tencent = neg.generateNegotiationScriptFallback({
    scenario: "argue_salary",
    channel: "email",
    tone: "confident",
    targetOffer: { ...NEG_TARGET, companyName: "腾讯", title: "后台开发" },
    pipelineItems: [
      { companyName: "腾讯科技（深圳）有限公司", title: "游戏客户端", stage: "OFFER", recruitmentType: "秋招", industry: "互联网" },
    ],
    includeLeverage: true,
    candidateName: "林清",
  });
  assert.equal(tencent.leverageSummary.competingOfferCount, 0);
  assert.equal(tencent.leverageSummary.hasCompetingOffer, false);
  assert.equal(tencent.body.includes("另一家"), false);

  const boe = neg.generateNegotiationScriptFallback({
    scenario: "extend_deadline",
    channel: "email",
    tone: "sincere",
    targetOffer: { ...NEG_TARGET, companyName: "京东方", title: "显示器件工程师" },
    pipelineItems: [
      { companyName: "京东", title: "后端", stage: "OFFER", recruitmentType: "秋招", industry: "互联网" },
    ],
    includeLeverage: true,
    candidateName: "林清",
  });
  assert.ok(boe.body.includes("【京东方 · 显示器件工程师】"));
  assert.equal(boe.body.includes("另一家同行业团队方"), false);

  assert.equal(
    neg.sanitizeCompetingCompanyNames("感谢京东方的认可，京东也在面", ["京东"], ["京东方"]),
    "感谢京东方的认可，另一家同行业团队也在面"
  );
});

test("v2.7.0 fix: intern 工资薪金 uses cumulative withholding (累计预扣法) with the right refund", () => {
  const load = createTsLoader();
  const calc = load("src/lib/offer-net-calc.ts");
  const base = {
    id: "intern-payroll",
    companyName: "示例实习",
    title: "实习生",
    city: "上海",
    recruitmentType: "实习",
    mode: "intern",
    monthlyBase: 0,
    months: 12,
    signOnBonus: 0,
    housingFundRate: 0,
    monthlySpecialDeduction: 0,
    monthlyHousingAllowance: 0,
    monthlyMealAllowance: 0,
    monthlyRent: 0,
    monthlyLivingCost: 0,
    talentSubsidy: 0,
    weeklyHours: 40,
    commuteMinutes: 0,
    internPayType: "monthly",
    internTaxType: "payroll_intern",
  };

  // 15K × 3: cumulative taxable 30,000 → 3% = 900 withheld (300/月); 45K < 60K → all refunded.
  const short = calc.calculateOfferNet({ ...base, internMonthlySalary: 15000, internDurationMonths: 3 }).internSummary;
  assert.equal(short.taxType, "payroll_intern");
  assert.equal(short.monthlyTaxWithheld, 300);
  assert.equal(short.totalPeriodTaxWithheld, 900);
  assert.equal(short.estimatedTaxRefundTotal, 900);
  assert.equal(short.monthlyNetCash, 14700);

  // 12K × 6: cumulative taxable 42,000 → 42,000×10% − 2,520 = 1,680 withheld;
  // annual settlement (72,000 − 60,000)×3% = 360 → refund 1,320.
  const long = calc.calculateOfferNet({ ...base, internMonthlySalary: 12000, internDurationMonths: 6 }).internSummary;
  assert.equal(long.totalPeriodTaxWithheld, 1680);
  assert.equal(long.estimatedTaxRefundTotal, 1320);

  const labor = calc.calculateOfferNet({
    ...base,
    internTaxType: "labor_remuneration",
    internMonthlySalary: 15000,
    internDurationMonths: 3,
  }).internSummary;
  assert.equal(labor.taxType, "labor_remuneration");
  assert.equal(labor.totalPeriodTaxWithheld, labor.monthlyTaxWithheld * 3);
});

test("v2.7.0 fix: intern allowances default to 0, 纯现金 never includes RSU, city fallback tiers, exact K labels", () => {
  const load = createTsLoader();
  const calc = load("src/lib/offer-net-calc.ts");

  const intern = calc.buildDefaultOfferInput({
    id: "seed-intern",
    companyName: "示例实习",
    title: "实习生",
    city: "北京",
    recruitmentType: "实习",
    mode: "intern",
  });
  assert.equal(intern.monthlyHousingAllowance, 0);
  assert.equal(intern.monthlyMealAllowance, 0);
  const internResult = calc.calculateOfferNet(intern).internSummary;
  assert.equal(internResult.monthlyGross, internResult.monthlyBasePay);

  const fulltime = {
    id: "ft",
    companyName: "示例全职",
    title: "工程师",
    city: "杭州",
    monthlyBase: 25000,
    months: 15,
    signOnBonus: 0,
    housingFundRate: 0.12,
    monthlySpecialDeduction: 1500,
    monthlyRent: 3000,
    monthlyLivingCost: 2000,
    talentSubsidy: 0,
    weeklyHours: 50,
    commuteMinutes: 30,
  };
  for (const city of ["杭州", "香港"]) {
    const noRsu = calc.calculateOfferNet({ ...fulltime, city });
    const withRsu = calc.calculateOfferNet({ ...fulltime, city, rsuAnnualGross: 100000, rsuDiscountRate: 1 });
    assert.equal(withRsu.netCashWithoutRsuAnnual, noRsu.netCashWithoutRsuAnnual, city);
    assert.equal(withRsu.netCashWithoutRsuMonthly, noRsu.netCashWithoutRsuMonthly, city);
    assert.equal(withRsu.monthlyNetSavingsCashOnly, noRsu.monthlyNetSavingsCashOnly, city);
    assert.equal(withRsu.effectiveHourlyRateCash, noRsu.effectiveHourlyRateCash, city);
    assert.ok(withRsu.netCashAnnual > noRsu.netCashAnnual, city);
    assert.ok(withRsu.monthlyNetSavingsWithFund > noRsu.monthlyNetSavingsWithFund, city);
  }

  const zhengzhou = calc.findCityBenchmark("郑州");
  assert.equal(zhengzhou.city, "郑州");
  assert.equal(zhengzhou.rentDeductionMonthly, 1500);
  assert.equal(calc.OTHER_CITY_LABEL, "其他城市");
  assert.equal(calc.RENT_DEDUCTION_TIERS.map((t) => t.value).join(","), "1500,1100,800,0");

  assert.equal(calc.formatSalaryK(18500), "18.5K");
  assert.equal(calc.formatSalaryK(22000), "22K");
});

test("v2.7.0 fix: route signs with （你的名字） for placeholder account names, including AI output", async (t) => {
  const { db, load } = await createRouteFixture(t);
  await db.user.update({ where: { id: "u-v270" }, data: { name: "我" } });
  const route = load("src/app/api/compare/negotiation-script/route.ts");
  const resp = await route.POST(
    new Request("http://localhost/api/compare/negotiation-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario: "extend_deadline",
        channel: "email",
        tone: "sincere",
        targetOffer: { companyName: "示例科技", title: "前端工程师", recruitmentType: "秋招" },
        pipelineItems: [],
        candidateName: "我",
      }),
    })
  );
  assert.equal(resp.status, 200);
  assert.ok(resp.data.result.subject.endsWith("— （你的名字）"));
  assert.ok(resp.data.result.body.trimEnd().endsWith("（你的名字）"));

  const aiFixture = await createRouteFixture(t, {
    "@/lib/ai-providers": {
      getUserAiConfig: async () => ({ provider: "deepseek", apiKey: "fake-key", model: "deepseek-chat" }),
      getUserAiKey: async () => null,
      callTextAi: async () => ({
        subject: "关于前端工程师 Offer 答复时间沟通 — 我",
        body: "HR 老师您好，感谢示例科技的认可，想和您沟通一下答复时间。\r\n\r\n我",
        strategyTips: [
          { title: "先表达意向", detail: "说明重视这个机会。", type: "do" },
          { title: "别给假期限", detail: "如实说明节点。", type: "warning" },
          { title: "确认新日期", detail: "请 HR 回复确认。", type: "next_step" },
        ],
      }),
    },
  });
  await aiFixture.db.user.update({ where: { id: "u-v270" }, data: { name: "me@local" } });
  const aiRoute = aiFixture.load("src/app/api/compare/negotiation-script/route.ts");
  const aiResp = await aiRoute.POST(
    new Request("http://localhost/api/compare/negotiation-script", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scenario: "extend_deadline",
        channel: "email",
        tone: "sincere",
        targetOffer: { companyName: "示例科技", title: "前端工程师", recruitmentType: "秋招" },
        pipelineItems: [],
      }),
    })
  );
  assert.equal(aiResp.data.result.source, "ai");
  assert.equal(aiResp.data.result.subject, "关于前端工程师 Offer 答复时间沟通 — （你的名字）");
  assert.ok(aiResp.data.result.body.endsWith("（你的名字）"));
  assert.equal(/\r?\n[ \t]*我[ \t]*$/.test(aiResp.data.result.body), false);
  assert.ok(aiResp.data.result.body.includes("示例科技"), "target company must survive sanitization");
});

test("v2.7.0 fix: sandbox + drawer UI guards (labels, clearable number inputs, stale AI replies)", () => {
  const sandbox = fs.readFileSync(path.join(root, "src/components/compare/offer-net-sandbox.tsx"), "utf8");
  assert.ok(sandbox.includes("股票按面值计入比例"));
  assert.equal(sandbox.includes("股票折价率"), false);
  assert.ok(sandbox.includes("100 = 按全额面值计入"));
  assert.ok(sandbox.includes("房补 / 餐补"));
  assert.ok(sandbox.includes("工资薪金累计预扣税"));
  assert.ok(sandbox.includes("result.netCashWithoutRsuAnnual"));
  assert.ok(sandbox.includes("RENT_DEDUCTION_TIERS.map"));
  assert.ok(sandbox.includes("OTHER_CITY_LABEL"));
  assert.ok(sandbox.includes("buildSalarySummary(input, result)"));
  // Every numeric field goes through NumberField (draft state, default applied on blur).
  assert.equal((sandbox.match(/type="number"/g) || []).length, 1);
  assert.ok((sandbox.match(/<NumberField\b/g) || []).length >= 20);

  const drawer = fs.readFileSync(path.join(root, "src/components/compare/offer-negotiation-drawer.tsx"), "utf8");
  assert.ok(drawer.includes("aiRequestIdRef"));
  assert.ok(drawer.includes("new AbortController()"));
  assert.ok(drawer.includes("invalidatePendingAi"));
});
