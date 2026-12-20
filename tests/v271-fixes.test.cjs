const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const React = require("react");
const { renderToStaticMarkup } = require("react-dom/server");

const root = path.resolve(__dirname, "..");

/** Loads TypeScript / TSX under src/ with `@/` and relative imports, plus optional mocks. */
function createTsLoader(mocks = {}) {
  const cache = new Map();
  function resolveFile(base) {
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.cjs`, path.join(base, "index.ts")]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`Cannot resolve ${base}`);
  }
  function load(fullPath) {
    if (cache.has(fullPath)) return cache.get(fullPath);
    const mod = { exports: {} };
    const source = ts.transpileModule(fs.readFileSync(fullPath, "utf8"), {
      fileName: fullPath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        jsx: ts.JsxEmit.ReactJSX,
      },
    }).outputText;
    vm.runInNewContext(source, {
      module: mod,
      exports: mod.exports,
      require: (id) => {
        if (Object.prototype.hasOwnProperty.call(mocks, id)) return mocks[id];
        if (id.startsWith("@/")) return load(resolveFile(path.join(root, "src", id.slice(2))));
        if (id.startsWith("./") || id.startsWith("../")) {
          const resolved = resolveFile(path.resolve(path.dirname(fullPath), id));
          return resolved.endsWith(".cjs") ? require(resolved) : load(resolved);
        }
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
      setTimeout,
      clearTimeout,
    });
    cache.set(fullPath, mod.exports);
    return mod.exports;
  }
  return (rel) => load(path.join(root, rel));
}

// Every sentence that tells HR the other side pays more (the v2.7.0 templates' wording).
const PAY_CLAIM_RE = /总包略高|整体薪酬上略高|现金总包|高出一截|对方给到|对方在|落差|给得更多|总包更高/;
const CHANNELS = ["wechat", "email"];
const TONES = ["gentle", "sincere", "confident"];

const TARGET = {
  applicationId: "app-target",
  companyName: "示例甲科技",
  title: "机器人软件工程师",
  city: "杭州",
  recruitmentType: "秋招",
  salarySummary: "24K / 年包约 33 万",
  annualPackageWan: 33,
  monthlyMinK: 24,
  monthlyMaxK: null,
};

function competingOffer(pay) {
  return { id: "app-other", companyName: "示例乙装备", title: "软件工程师", stage: "OFFER", recruitmentType: "秋招", industry: "半导体", ...pay };
}

function salaryScripts(neg, targetOffer, pipelineItems) {
  const out = [];
  for (const channel of CHANNELS) {
    for (const tone of TONES) {
      const res = neg.generateNegotiationScriptFallback({
        scenario: "argue_salary",
        channel,
        tone,
        targetOffer,
        pipelineItems,
        includeLeverage: true,
        candidateName: "王示例",
      });
      out.push({ where: `${channel}/${tone}`, res, text: `${res.subject ?? ""}\n${res.body}` });
    }
  }
  return out;
}

test("v2.7.1: salary text never prints a ? for a missing bound", () => {
  const load = createTsLoader();
  const { formatSalaryRangeK } = load("src/lib/salary-format.ts");
  assert.equal(formatSalaryRangeK(24, null), "24K");
  assert.equal(formatSalaryRangeK(null, 30), "30K");
  assert.equal(formatSalaryRangeK(24, 30), "24-30K");
  assert.equal(formatSalaryRangeK(30, 24), "24-30K");
  assert.equal(formatSalaryRangeK(24, 24), "24K");
  assert.equal(formatSalaryRangeK(24, null, "posting"), "24K 起");
  assert.equal(formatSalaryRangeK(null, 30, "posting"), "最高 30K");
  assert.equal(formatSalaryRangeK(18.5, 25, "posting"), "18.5-25K");
  assert.equal(formatSalaryRangeK(null, null), null);
  assert.equal(formatSalaryRangeK(0, undefined, "posting"), null);
  const { salaryKindForStage } = load("src/lib/salary-format.ts");
  assert.equal(formatSalaryRangeK(24, null, salaryKindForStage("OFFER")), "24K");
  assert.equal(formatSalaryRangeK(24, null, salaryKindForStage("ACCEPTED")), "24K");
  assert.equal(formatSalaryRangeK(24, null, salaryKindForStage("INTERVIEW_1")), "24K 起");

  const neg = load("src/lib/offer-negotiation.ts");
  assert.equal(neg.formatOfferSalarySummary({ salaryMin: 24, salaryMax: null, offerAnnualTotal: 33 }), "24K / 年包约 33 万");
  assert.equal(neg.formatOfferSalarySummary({ salaryMin: null, salaryMax: 30, offerAnnualTotal: null }), "30K");
  assert.equal(neg.formatOfferSalarySummary({ salaryMin: null, salaryMax: null, offerAnnualTotal: null }), null);

  // The script quotes the target's salary back to HR: never "24-?K".
  const [first] = salaryScripts(neg, { ...TARGET, salarySummary: neg.formatOfferSalarySummary({ salaryMin: 24, salaryMax: null, offerAnnualTotal: 33 }) }, []);
  assert.ok(first.res.body.includes("24K / 年包约 33 万"));
  assert.equal(first.res.body.includes("?"), false);

  // No source file builds a salary string with a "?" placeholder any more.
  const offenders = [];
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(ts|tsx)$/.test(entry.name) && /salary(Min|Max)\s*\?\?\s*"\?"/.test(fs.readFileSync(full, "utf8"))) {
        offenders.push(path.relative(root, full));
      }
    }
  };
  walk(path.join(root, "src"));
  assert.deepEqual(offenders, []);
});

test("v2.7.1: 谈薪 scripts say the other offer pays more only when the numbers show it", () => {
  const load = createTsLoader();
  const neg = load("src/lib/offer-negotiation.ts");

  const verdict = (target, pay) => neg.summarizePipelineLeverage(target, [competingOffer(pay)], { scenario: "argue_salary" }).competingOfferPaysMore;
  // Annual packages, when both are known.
  assert.equal(verdict(TARGET, { annualPackageWan: 30 }), false, "a lower offer");
  assert.equal(verdict(TARGET, { annualPackageWan: 33 }), false, "the same offer");
  assert.equal(verdict(TARGET, { annualPackageWan: 33.5 }), null, "within 3% is not a gap");
  assert.equal(verdict(TARGET, { annualPackageWan: 36 }), true, "a clearly higher offer");
  // Unknown pay, or a package on one side only, decides nothing.
  assert.equal(verdict(TARGET, {}), null);
  assert.equal(verdict(TARGET, { monthlyMinK: 30 }), null, "a monthly figure can't beat a known package");
  // Monthly salary when neither side has a package: ranges must not overlap.
  const monthlyTarget = { ...TARGET, annualPackageWan: null, monthlyMinK: 20, monthlyMaxK: 24 };
  assert.equal(verdict(monthlyTarget, { monthlyMinK: 26 }), true);
  assert.equal(verdict(monthlyTarget, { monthlyMinK: 23, monthlyMaxK: 25 }), null);
  assert.equal(verdict(monthlyTarget, { monthlyMinK: 18 }), false);
  // With several offers, one known-higher offer is enough; a lower plus an unknown one is not.
  const two = (a, b) =>
    neg.summarizePipelineLeverage(TARGET, [competingOffer(a), { ...competingOffer(b), id: "app-third", companyName: "示例丙电子" }], {
      scenario: "argue_salary",
    }).competingOfferPaysMore;
  assert.equal(two({ annualPackageWan: 30 }, { annualPackageWan: 36 }), true);
  assert.equal(two({ annualPackageWan: 30 }, {}), null);

  // The reported case: the target pays more than the other offer.
  for (const { where, res, text } of salaryScripts(neg, TARGET, [competingOffer({ annualPackageWan: 30, monthlyMinK: 22 })])) {
    assert.ok(res.strategyTips.some((t) => /没这边高/.test(t.title)), `the tip explains why in ${where}`);
    assert.equal(res.leverageSummary.hasCompetingOffer, true, where);
    assert.equal(res.leverageSummary.competingOfferPaysMore, false, where);
    assert.equal(PAY_CLAIM_RE.test(text), false, `claims the lower offer pays more in ${where}: ${text}`);
    assert.ok(text.includes("正式意向"), `the other offer is still mentioned plainly in ${where}`);
    assert.equal(text.includes("示例乙装备"), false, where);
  }
  for (const { where, text } of salaryScripts(neg, TARGET, [competingOffer({})])) {
    assert.equal(PAY_CLAIM_RE.test(text), false, `pay claim for an offer of unknown pay in ${where}`);
  }
  for (const { where, res, text } of salaryScripts(neg, TARGET, [competingOffer({ annualPackageWan: 36 })])) {
    assert.equal(res.leverageSummary.competingOfferPaysMore, true, where);
    assert.ok(PAY_CLAIM_RE.test(text), `a known higher offer keeps its pay sentence in ${where}`);
    assert.equal(/36|万元|差额/.test(res.body.replace(TARGET.salarySummary, "")), false, `no figure for the other offer in ${where}`);
  }

  // The AI prompt gets the same rule.
  const promptFor = (pay) => {
    const request = { scenario: "argue_salary", channel: "email", tone: "sincere", targetOffer: TARGET, pipelineItems: [competingOffer(pay)], includeLeverage: true };
    return neg.buildNegotiationAiPrompt(request, neg.summarizePipelineLeverage(TARGET, request.pipelineItems, { scenario: "argue_salary" }));
  };
  assert.ok(promptFor({ annualPackageWan: 30 }).includes("并不比目标 Offer 高"));
  assert.ok(promptFor({}).includes("无法确定竞品 Offer 是否给得更多"));
  assert.ok(promptFor({ annualPackageWan: 36 }).includes("已知竞品 Offer 的总包高于目标 Offer"));
});

test("v2.7.1: the 谈薪 route keeps the pay numbers and fills them for its own pipeline", async () => {
  const dbApps = [
    {
      id: "app-other",
      title: "软件工程师",
      currentStage: "OFFER",
      recruitmentType: "秋招",
      applyUrl: null,
      source: null,
      salaryMin: 22,
      salaryMax: null,
      offerAnnualTotal: 30,
      company: { name: "示例乙装备", industry: "半导体", sector: null, size: null },
      position: null,
    },
  ];
  const load = createTsLoader({
    "@/lib/db": {
      db: {
        application: { findMany: async () => dbApps },
        aiKey: { findFirst: async () => null },
      },
    },
    "@/lib/session": { requireUser: async () => ({ id: "u-v271", name: "王示例" }) },
    "next/server": { NextResponse: { json: (data, options) => ({ data, status: options?.status || 200 }) } },
    "@/lib/ai-providers": {
      callTextAi: async () => {
        throw new Error("AI must not be called without a key");
      },
      getUserAiConfig: async () => null,
      getUserAiKey: async () => null,
    },
    "@/lib/ai-provider-labels": { AI_PROVIDER_OPTIONS: [] },
  });
  const route = load("src/app/api/compare/negotiation-script/route.ts");
  const post = (body) => route.POST({ json: async () => body });
  const base = { scenario: "argue_salary", channel: "wechat", tone: "confident", targetOffer: { ...TARGET, applicationId: undefined } };

  const lower = await post({ ...base, pipelineItems: [competingOffer({ annualPackageWan: 30 })], useAi: false });
  assert.equal(lower.status, 200);
  assert.equal(lower.data.result.leverageSummary.competingOfferPaysMore, false);
  assert.equal(PAY_CLAIM_RE.test(lower.data.result.body), false);

  const higher = await post({ ...base, pipelineItems: [competingOffer({ annualPackageWan: 36 })], useAi: false });
  assert.equal(higher.data.result.leverageSummary.competingOfferPaysMore, true);
  assert.ok(PAY_CLAIM_RE.test(higher.data.result.body));

  // No pipeline sent: the route reads 投递记录 itself, with each offer's recorded pay.
  const fromDb = await post({ ...base, useAi: true });
  assert.equal(fromDb.status, 200);
  assert.equal(fromDb.data.result.leverageSummary.hasCompetingOffer, true);
  assert.equal(fromDb.data.result.leverageSummary.competingOfferPaysMore, false);
  assert.equal(PAY_CLAIM_RE.test(fromDb.data.result.body), false);

  // An odd number is treated as unknown pay, not a broken request.
  const odd = await post({
    ...base,
    targetOffer: { ...TARGET, applicationId: undefined, annualPackageWan: -1, monthlyMinK: null },
    pipelineItems: [competingOffer({ annualPackageWan: 36 })],
    useAi: false,
  });
  assert.equal(odd.status, 200);
  assert.equal(odd.data.result.leverageSummary.competingOfferPaysMore, null);
  assert.equal(PAY_CLAIM_RE.test(odd.data.result.body), false);
  const tip = odd.data.result.strategyTips.find((t) => t.type === "next_step");
  assert.match(tip.title, /话术不提薪资差距/);
  assert.match(tip.detail, /都填上年包/);
});

test("v2.7.1: 换简历建议 only on a page with an identified job, with a reason that reads right", () => {
  const load = createTsLoader();
  const { recommendSetupForPage } = load("src/lib/browser-intelligence.ts");
  const base = {
    tailoredResumes: [],
    resumeVersions: [
      { id: "rv_web", name: "前端开发简历", isDefault: true, digest: "React TypeScript 前端 工程化" },
      { id: "rv_ai", name: "算法简历", isDefault: false, digest: "PyTorch 大模型 深度学习 算法" },
    ],
    profileVariants: [],
    currentResumeVersionId: "rv_web",
    currentVariantChoice: "auto",
  };

  // A portal homepage lists every kind of job; it is not a JD to match a 简历 against.
  const homepage = recommendSetupForPage({
    ...base,
    url: "https://campus.example.com/",
    pageText: "校园招聘首页 热招岗位：大模型算法工程师 深度学习 PyTorch 多模态 推荐算法 搜索算法",
  });
  assert.equal(homepage, null);

  const job = recommendSetupForPage({
    ...base,
    url: "https://campus.example.com/job/42",
    pageText: "导航 首页 社会招聘 校园招聘",
    jdTitle: "大模型算法工程师",
    jdText: "负责大模型训练与推理优化，熟悉 PyTorch 与深度学习算法。",
  });
  assert.ok(job);
  assert.equal(job.resumeVersionId, "rv_ai");
  assert.equal(job.reason, "这个岗位看重「大模型 / 算法」，另一份简历写得更对口");
  assert.equal(/当前岗位更偏向/.test(job.reason), false);
});

test("v2.7.1: new tab keeps the shortcut tiles hidden until the cards above them land", () => {
  const load = createTsLoader({ "@/components/browser/omnibox": { displayUrl: (url) => url } });
  const { NewTabPage } = load("src/components/browser/new-tab-page.tsx");
  const html = renderToStaticMarkup(
    React.createElement(NewTabPage, {
      links: { portals: [{ id: "p1", name: "示例进度页", url: "https://portal.example.com/" }], positions: [], companies: [] },
      history: [{ url: "https://example.com/a", title: "示例页面" }],
      onOpen: () => {},
      onFocusAddress: () => {},
    })
  );
  // First paint: the address box shows at once; tiles and 最近访问 keep their place, hidden and unclickable.
  assert.ok(html.includes("输入网址"));
  const openingTag = (marker) => {
    const at = html.indexOf(marker);
    assert.ok(at > 0, `missing ${marker}`);
    return html.slice(html.lastIndexOf("<div", at), html.indexOf(">", at) + 1);
  };
  for (const tag of [openingTag("max-w-2xl"), openingTag("mt-8 w-full max-w-xl")]) {
    assert.match(tag, /aria-hidden="true"/, tag);
    assert.match(tag, /pointer-events-none/, tag);
    assert.match(tag, /opacity-0/, tag);
  }
  assert.equal(openingTag("max-w-2xl").includes("示例进度页"), false);
  assert.ok(html.indexOf("示例进度页") > html.indexOf("max-w-2xl"));

  // The wait is bounded, and a failed load still settles (it never hides the tiles for good).
  const src = fs.readFileSync(path.join(root, "src/components/browser/new-tab-page.tsx"), "utf8");
  assert.match(src, /const CARDS_WAIT_MS = 700;/);
  assert.match(src, /\.catch\(\(\) => \{\s*if \(!cancelled\) setDrafts\(\[\]\);/);
  assert.match(src, /setLinks\(\(previous\) => previous \?\? \[\]\)/);
});

test("v2.7.1: page hero's glass tile is drawn only when no buttons sit there", () => {
  const load = createTsLoader();
  const { PageHero } = load("src/components/layout/page-hero.tsx");
  const withActions = renderToStaticMarkup(
    React.createElement(PageHero, { title: "Offer 对比", actions: React.createElement("button", null, "生成话术") })
  );
  const plain = renderToStaticMarkup(React.createElement(PageHero, { title: "Offer 对比" }));
  assert.equal(withActions.includes("right-[14%]"), false);
  assert.ok(plain.includes("right-[14%]"));
});

test("v2.7.1: 资料体检 tip and the 缺口 chip count the same gaps", () => {
  const load = createTsLoader();
  const readiness = load("src/lib/autofill-readiness.ts");
  const report = readiness.evaluateAutofillReadiness(
    {
      name: "王示例",
      phone: "13800000000",
      contactEmail: "wang@example.invalid",
      school: "示例大学",
      graduationYear: 2026,
      applicationProfile: { education: [], experiences: [], extras: {}, family: [], languages: [] },
    },
    [],
    [],
    [],
    []
  );
  const chipCount = report.missingCount + report.partialCount;
  assert.ok(chipCount > 4, `expected several gaps, got ${chipCount}`);
  assert.match(report.hitRateTip, new RegExp(`^${chipCount} 项缺口里先补齐 \\d 项高频必填`));
});
