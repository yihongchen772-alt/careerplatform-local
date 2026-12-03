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

function makeLoader(mocks = {}, globals = {}) {
  const cache = {};
  function load(file) {
    if (cache[file]) return cache[file].exports;
    const mod = { exports: {} };
    cache[file] = mod;
    const source = ts.transpileModule(fs.readFileSync(path.join(root, file), "utf8"), {
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
      },
    }).outputText;
    vm.runInNewContext(
      source,
      {
        module: mod,
        exports: mod.exports,
        require: (id) =>
          mocks[id] ?? (id.startsWith("@/") ? load(`src/${id.slice(2)}.ts`) : require(id)),
        Buffer,
        URL,
        URLSearchParams,
        Date,
        Error,
        process,
        console,
        setTimeout,
        clearTimeout,
        ...globals,
      },
      { filename: file }
    );
    return mod.exports;
  }
  return load;
}

const load = makeLoader();
const trackLib = load("src/lib/recruitment-track.ts");
const mailMatchLib = load("src/lib/mail-application-match.ts");
const mailNewLib = load("src/lib/mail-new-application.ts");
const analyticsLib = load("src/lib/analytics.ts");
const postingsQueryLib = load("src/lib/campus-postings-query.ts");
const { ensureRecruitmentTrackSchema, classifyTrackRow } = require(path.join(
  root,
  "electron/recruitment-track-migrate.cjs"
));

test("classifier separates 秋招 vs 实习 accurately across Chinese, English, URL, JD, and edge cases", () => {
  const { detectRecruitmentType, resolveRecruitmentType, normalizeRecruitmentType } = trackLib;

  // Campus full-time (秋招)
  assert.equal(detectRecruitmentType({ title: "2026届秋招-后端开发工程师" }), "秋招");
  assert.equal(detectRecruitmentType({ title: "2027届校招提前批-具身智能算法" }), "秋招");
  assert.equal(detectRecruitmentType({ title: "应届生管培生（产品方向）" }), "秋招");
  assert.equal(detectRecruitmentType({ title: "New Grad Software Engineer 2026" }), "秋招");
  assert.equal(detectRecruitmentType({ title: "Graduate Trainee Program" }), "秋招");
  assert.equal(detectRecruitmentType({ kind: "秋招补录", title: "算法工程师" }), "秋招");
  assert.equal(detectRecruitmentType({ kind: "人才计划", title: "未来领袖" }), "秋招");
  assert.equal(normalizeRecruitmentType("校招"), "秋招");

  // Internship (实习) — including tricky hybrid campus+intern titles
  assert.equal(detectRecruitmentType({ title: "2027届校招暑期实习生-算法" }), "实习");
  assert.equal(detectRecruitmentType({ title: "秋招转正实习-前端开发" }), "实习");
  assert.equal(detectRecruitmentType({ title: "日常实习生（大模型应用）" }), "实习");
  assert.equal(detectRecruitmentType({ title: "寒假实习-数据分析" }), "实习");
  assert.equal(detectRecruitmentType({ title: "Software Engineer Intern" }), "实习");
  assert.equal(detectRecruitmentType({ title: "AI Research Internship (Summer 2026)" }), "实习");
  assert.equal(detectRecruitmentType({ title: "Robotics Co-op" }), "实习");
  assert.equal(detectRecruitmentType({ title: "后端开发", url: "https://www.shixiseng.com/intern/inn_123" }), "实习");
  assert.equal(detectRecruitmentType({ title: "产品经理", url: "https://jobs.example.com/intern/42" }), "实习");
  assert.equal(detectRecruitmentType({ title: "后端开发", source: "实习僧" }), "实习");
  assert.equal(detectRecruitmentType({ kind: "暑期实习", title: "研发岗位" }), "实习");

  // Spring (春招) & Social (社招)
  assert.equal(detectRecruitmentType({ title: "2026春招补录-嵌入式软件" }), "春招");
  assert.equal(detectRecruitmentType({ title: "春季校园招聘-测试工程师" }), "春招");
  assert.equal(detectRecruitmentType({ title: "春招实习-算法工程师" }), "实习");
  assert.equal(detectRecruitmentType({ title: "社招-高级后端工程师" }), "社招");
  assert.equal(detectRecruitmentType({ title: "Senior Engineer (Experienced Hire)" }), "社招");

  // Critical false-positive guards!
  assert.notEqual(detectRecruitmentType({ title: "International Business Manager" }), "实习");
  assert.notEqual(detectRecruitmentType({ title: "Internal Audit Specialist" }), "实习");
  assert.notEqual(detectRecruitmentType({ title: "Internet Product Manager" }), "实习");

  // Full-time JD mentioning "有实习经历优先" or "毕业前可提前实习" MUST NOT become 实习!
  const fullTimeJdWithInternNoise = `
    岗位职责：负责推荐系统核心架构研发。
    任职要求：
    1. 2026届海内外应届毕业生，计算机相关专业；
    2. 有大厂实习经历优先，具备相关实习经验者加分；
    3. 毕业前可提前实习三个月者优先考虑。
  `;
  assert.equal(
    detectRecruitmentType({ title: "推荐算法工程师", jdText: fullTimeJdWithInternNoise }),
    "秋招"
  );

  // Genuine JD internship declaration without "实习" in title
  const genuineInternJd = `
    招聘类型：日常实习
    每周出勤 4 天以上，连续实习 3 个月，日薪 300 元/天，表现优秀可转正。
  `;
  assert.equal(detectRecruitmentType({ title: "大模型研发岗", jdText: genuineInternJd }), "实习");

  // Explicit user override wins over title/URL signals
  assert.equal(
    detectRecruitmentType({ explicit: "实习", title: "2026届秋招算法工程师" }),
    "实习"
  );
  assert.equal(
    detectRecruitmentType({ explicit: "秋招", title: "暑期实习生转正岗位" }),
    "秋招"
  );

  // Ambiguous plain title: detect returns null, resolve falls back to 秋招
  assert.equal(detectRecruitmentType({ title: "后端开发工程师" }), null);
  assert.equal(resolveRecruitmentType({ title: "后端开发工程师" }), "秋招");
});

test("track filter helpers parse, match, count, and detect conflicts cleanly", () => {
  const { parseTrackFilter, matchesTrackFilter, countByTrack, filterByTrack, trackConflicts } = trackLib;

  assert.equal(parseTrackFilter("autumn"), "autumn");
  assert.equal(parseTrackFilter("校招"), "autumn");
  assert.equal(parseTrackFilter("秋招"), "autumn");
  assert.equal(parseTrackFilter("intern"), "intern");
  assert.equal(parseTrackFilter("实习"), "intern");
  assert.equal(parseTrackFilter("spring"), "spring");
  assert.equal(parseTrackFilter("social"), "social");
  assert.equal(parseTrackFilter("invalid"), "all");

  assert.equal(matchesTrackFilter("秋招", "autumn"), true);
  assert.equal(matchesTrackFilter("校招", "autumn"), true);
  assert.equal(matchesTrackFilter("实习", "autumn"), false);
  assert.equal(matchesTrackFilter("实习", "intern"), true);
  assert.equal(matchesTrackFilter("秋招", "all"), true);

  const items = [
    { id: "1", rt: "秋招" },
    { id: "2", rt: "秋招" },
    { id: "3", rt: "实习" },
    { id: "4", rt: "春招" },
  ];
  const counts = countByTrack(items, (x) => x.rt);
  assert.deepEqual({ ...counts }, { all: 4, autumn: 2, intern: 1, spring: 1, social: 0 });
  assert.deepEqual(
    [...filterByTrack(items, "intern", (x) => x.rt).map((x) => x.id)],
    ["3"]
  );

  assert.equal(trackConflicts("实习", "秋招"), true);
  assert.equal(trackConflicts("秋招", "实习"), true);
  assert.equal(trackConflicts("秋招", "校招"), false);
  assert.equal(trackConflicts(null, "秋招"), false);
  assert.equal(trackConflicts("实习", null), false);
});

test("mail matching disambiguates same-company 秋招 vs 实习 and blocks cross-track mismatches", () => {
  const { resolveMailApplication, matchMailApplication, correctMailApplication } = mailMatchLib;
  const { alreadyRecorded } = mailNewLib;

  const apps = [
    { id: "app-autumn", companyName: "字节跳动", title: "算法工程师", recruitmentType: "秋招" },
    { id: "app-intern", companyName: "字节跳动", title: "算法工程师（暑期实习）", recruitmentType: "实习" },
  ];

  // Unpicked match: internship email routes to app-intern, autumn email routes to app-autumn
  assert.equal(
    matchMailApplication(
      { subject: "字节跳动2026暑期实习一面邀请", company: "字节跳动", body: "邀请您参加算法工程师初试" },
      apps
    ),
    "app-intern"
  );
  assert.equal(
    matchMailApplication(
      { subject: "字节跳动2026届秋招一面邀请", company: "字节跳动", body: "邀请您参加算法工程师初试" },
      apps
    ),
    "app-autumn"
  );

  // Even when AI accidentally picks the wrong track at the same company, correctMailApplication fixes it!
  assert.equal(
    correctMailApplication(
      { subject: "字节跳动暑期实习笔试通知", summary: "暑期实习在线笔试", jobTitle: "算法工程师" },
      "app-autumn",
      apps
    ),
    "app-intern"
  );
  assert.equal(
    resolveMailApplication(
      { subject: "字节跳动2026届秋招笔试通知", company: "字节跳动", summary: "秋招笔试", jobTitle: "算法工程师" },
      "app-intern",
      apps,
      apps
    ),
    "app-autumn"
  );

  // Cross-track safety: user ONLY applied to 腾讯 秋招, receives a 腾讯 实习 email -> must NOT attach to 秋招!
  const onlyAutumn = [
    { id: "tx-autumn", companyName: "腾讯", title: "后台开发工程师", recruitmentType: "秋招" },
  ];
  assert.equal(
    resolveMailApplication(
      { subject: "腾讯2026暑期实习面试邀请", company: "腾讯", summary: "暑期实习一面" },
      "tx-autumn",
      onlyAutumn,
      onlyAutumn
    ),
    null
  );

  // Generic mail with no track clue still matches normally
  assert.equal(
    resolveMailApplication(
      { subject: "腾讯面试邀请", company: "腾讯", summary: "后台开发一面" },
      null,
      onlyAutumn,
      onlyAutumn
    ),
    "tx-autumn"
  );

  // alreadyRecorded separates 秋招 vs 实习 at the same company
  const known = [{ companyNames: ["字节跳动"], title: "后端开发工程师", recruitmentType: "秋招" }];
  assert.equal(alreadyRecorded("字节跳动", "后端开发工程师", known, "秋招"), true);
  assert.equal(alreadyRecorded("字节跳动", "后端开发实习生", known, "实习"), false);
  assert.equal(alreadyRecorded("字节跳动", "后端开发工程师", known, "实习"), false);
});

test("Prisma migration SQL and runtime ensureRecruitmentTrackSchema backfill existing DBs idempotently", async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobcompass-v240-mig-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

  // Case 1: Pre-v2.4 DB upgraded via Prisma migration SQL
  const dbFile1 = path.join(dir, "prisma-upgrade.db");
  const sql1 = new DatabaseSync(dbFile1);
  const migrations = fs
    .readdirSync(path.join(root, "prisma/migrations"))
    .filter((name) => /^\d/.test(name))
    .sort();
  for (const name of migrations.filter((m) => m < "20261203")) {
    sql1.exec(fs.readFileSync(path.join(root, "prisma/migrations", name, "migration.sql"), "utf8"));
  }
  sql1.exec(`
    INSERT INTO User(id, email) VALUES ('u1', 'test@local');
    INSERT INTO Company(id, name) VALUES ('c1', '星河科技');
    INSERT INTO Position(id, userId, companyId, title, recruitmentType) VALUES
      ('p-legacy-campus', 'u1', 'c1', '嵌入式工程师', '校招'),
      ('p-intern-null', 'u1', 'c1', '大模型算法暑期实习生', NULL),
      ('p-en-intern', 'u1', 'c1', 'Software Engineer Intern', NULL),
      ('p-intl', 'u1', 'c1', 'International Business Analyst', NULL),
      ('p-spring', 'u1', 'c1', '2026春招后端开发', NULL);
    INSERT INTO Application(id, userId, companyId, positionId, title, appliedDate, currentStageDate) VALUES
      ('a-from-pos', 'u1', 'c1', 'p-legacy-campus', '嵌入式工程师', '2026-09-01', '2026-09-01'),
      ('a-intern', 'u1', 'c1', NULL, '日常实习-产品经理', '2026-09-02', '2026-09-02'),
      ('a-plain', 'u1', 'c1', NULL, '后端开发工程师', '2026-09-03', '2026-09-03'),
      ('a-social', 'u1', 'c1', NULL, '社招-高级前端开发', '2026-09-04', '2026-09-04');
    INSERT INTO JobLead(id, userId, companyName, title, batch) VALUES
      ('l-intern', 'u1', '星河科技', '数据分析岗', '2026暑期实习汇总.xlsx'),
      ('l-autumn', 'u1', '星河科技', '机器人控制工程师', '2026秋招汇总.xlsx');
  `);

  for (const name of migrations.filter((m) => m >= "20261203")) {
    sql1.exec(fs.readFileSync(path.join(root, "prisma/migrations", name, "migration.sql"), "utf8"));
  }

  const posRows = Object.fromEntries(
    sql1.prepare('SELECT id, recruitmentType FROM "Position"').all().map((r) => [r.id, r.recruitmentType])
  );
  assert.equal(posRows["p-legacy-campus"], "校招");
  assert.equal(posRows["p-intern-null"], "实习");
  assert.equal(posRows["p-en-intern"], "实习");
  assert.equal(posRows["p-intl"], "秋招");
  assert.equal(posRows["p-spring"], "春招");

  const appRows = Object.fromEntries(
    sql1.prepare('SELECT id, recruitmentType FROM "Application"').all().map((r) => [r.id, r.recruitmentType])
  );
  assert.equal(appRows["a-from-pos"], "秋招");
  assert.equal(appRows["a-intern"], "实习");
  assert.equal(appRows["a-plain"], "秋招");
  assert.equal(appRows["a-social"], "社招");

  const leadRows = Object.fromEntries(
    sql1.prepare('SELECT id, recruitmentType FROM "JobLead"').all().map((r) => [r.id, r.recruitmentType])
  );
  assert.equal(leadRows["l-intern"], "实习");
  assert.equal(leadRows["l-autumn"], "秋招");
  assert.equal(sql1.prepare("PRAGMA integrity_check").get().integrity_check, "ok");
  sql1.close();

  // Case 2: Runtime ensureRecruitmentTrackSchema on a DB that skipped Prisma migration
  const dbFile2 = path.join(dir, "runtime-fallback.db");
  const sql2 = new DatabaseSync(dbFile2);
  for (const name of migrations.filter((m) => m < "20261203")) {
    sql2.exec(fs.readFileSync(path.join(root, "prisma/migrations", name, "migration.sql"), "utf8"));
  }
  sql2.exec(`
    INSERT INTO User(id, email) VALUES ('u2', 'p2@local');
    INSERT INTO Company(id, name) VALUES ('c2', '云图智能');
    INSERT INTO Application(id, userId, companyId, title, appliedDate, currentStageDate, applyUrl) VALUES
      ('a1', 'u2', 'c2', '后端研发', '2026-10-01', '2026-10-01', 'https://www.shixiseng.com/intern/999'),
      ('a2', 'u2', 'c2', '2027届算法工程师', '2026-10-02', '2026-10-02', 'https://app.mokahr.com/campus-recruitment/yt/1');
  `);
  sql2.close();

  const firstRun = ensureRecruitmentTrackSchema(dbFile2);
  assert.ok(firstRun.addedColumns.includes("Application.recruitmentType"));
  assert.ok(firstRun.addedColumns.includes("JobLead.recruitmentType"));
  assert.equal(firstRun.backfilled.application, 2);

  // User manually overrides a1 to 秋招 -> second run must be idempotent and NOT overwrite it!
  const checkDb = new DatabaseSync(dbFile2);
  assert.equal(checkDb.prepare('SELECT recruitmentType FROM "Application" WHERE id = ?').get("a1").recruitmentType, "实习");
  assert.equal(checkDb.prepare('SELECT recruitmentType FROM "Application" WHERE id = ?').get("a2").recruitmentType, "秋招");
  checkDb.prepare('UPDATE "Application" SET recruitmentType = ? WHERE id = ?').run("秋招", "a1");
  checkDb.close();

  const secondRun = ensureRecruitmentTrackSchema(dbFile2);
  assert.equal(secondRun.addedColumns.length, 0);
  assert.equal(secondRun.backfilled.application, 0);
  const verifyDb = new DatabaseSync(dbFile2);
  assert.equal(verifyDb.prepare('SELECT recruitmentType FROM "Application" WHERE id = ?').get("a1").recruitmentType, "秋招");
  verifyDb.close();

  // Also test classifyTrackRow parity on JD noise
  assert.equal(
    classifyTrackRow({ title: "Java开发", jdText: "要求有大厂实习经历优先，2026届应届生" }),
    "秋招"
  );
});

test("analytics, postings query, and XiaoOu workspace tools isolate 秋招 vs 实习 cleanly", async (t) => {
  // 1. Analytics byRecruitmentType
  const conversion = analyticsLib.computeConversion([
    { currentStage: "OFFER", stageHistory: [{ stage: "INTERVIEW_1" }, { stage: "OFFER" }], source: "官网", position: { track: "后端" }, recruitmentType: "秋招" },
    { currentStage: "APPLIED", stageHistory: [{ stage: "APPLIED" }], source: "官网", position: { track: "后端" }, recruitmentType: "秋招" },
    { currentStage: "INTERVIEW_1", stageHistory: [{ stage: "INTERVIEW_1" }], source: "实习僧", position: { track: "后端" }, recruitmentType: "实习" },
  ]);
  assert.equal(conversion.byRecruitmentType.length, 2);
  const autumnRow = conversion.byRecruitmentType.find((r) => r.key === "秋招");
  const internRow = conversion.byRecruitmentType.find((r) => r.key === "实习");
  assert.equal(autumnRow.total, 2);
  assert.equal(autumnRow.offers, 1);
  assert.equal(internRow.total, 1);
  assert.equal(internRow.interviewed, 1);

  // 2. CampusPosting query filters
  const fIntern = postingsQueryLib.readPostingFilters({ track: "intern" });
  assert.equal(fIntern.track, "intern");
  assert.match(postingsQueryLib.postingsHref(fIntern, { chip: "today" }), /track=intern/);
  const fDefault = postingsQueryLib.readPostingFilters({}, "autumn");
  assert.equal(fDefault.track, "autumn");
  assert.ok(postingsQueryLib.trackWhere("autumn"));
  assert.ok(postingsQueryLib.trackWhere("intern"));
  assert.equal(postingsQueryLib.trackWhere("all"), null);

  // 3. XiaoOu workspace tools + snapshot + backup backfill over real SQLite + Prisma
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "jobcompass-v240-agent-"));
  const dbFile = path.join(dir, "agent.db");
  const sql = new DatabaseSync(dbFile);
  for (const name of fs.readdirSync(path.join(root, "prisma/migrations")).filter((s) => /^\d/.test(s)).sort()) {
    sql.exec(fs.readFileSync(path.join(root, "prisma/migrations", name, "migration.sql"), "utf8"));
  }
  sql.close();
  const db = new PrismaClient({ datasources: { db: { url: `file:${dbFile}` } } });
  t.after(async () => {
    await db.$disconnect();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await db.user.create({ data: { id: "u1", email: "agent@local" } });
  await db.company.create({ data: { id: "c1", name: "字节跳动", industry: "互联网" } });
  const now = new Date();
  await db.application.create({
    data: {
      id: "app-a",
      userId: "u1",
      companyId: "c1",
      title: "2026届秋招后端开发",
      recruitmentType: "秋招",
      appliedDate: now,
      currentStage: "OFFER",
      currentStageDate: now,
      stageHistory: { create: [{ stage: "APPLIED", enteredAt: now }, { stage: "INTERVIEW_1", enteredAt: now }, { stage: "OFFER", enteredAt: now }] },
    },
  });
  await db.application.create({
    data: {
      id: "app-i",
      userId: "u1",
      companyId: "c1",
      title: "大模型暑期实习生",
      recruitmentType: "实习",
      appliedDate: now,
      currentStage: "APPLIED",
      currentStageDate: now,
      stageHistory: { create: [{ stage: "APPLIED", enteredAt: now }] },
    },
  });
  await db.application.create({
    data: {
      id: "app-null",
      userId: "u1",
      companyId: "c1",
      title: "日常实习-前端",
      recruitmentType: null,
      appliedDate: now,
      currentStage: "APPLIED",
      currentStageDate: now,
      stageHistory: { create: [{ stage: "APPLIED", enteredAt: now }] },
    },
  });

  const dbLoad = makeLoader({ "@/lib/db": { db } });
  const backfillLib = dbLoad("src/lib/recruitment-track-backfill.ts");
  const bf = await backfillLib.backfillRecruitmentTracks(db);
  assert.equal(bf.application, 1);
  assert.equal((await db.application.findUnique({ where: { id: "app-null" } })).recruitmentType, "实习");

  const wsTools = dbLoad("src/lib/agent/workspace-tools.ts");
  const onlyAutumn = await wsTools.filterApplicationsTool("u1", { recruitmentType: "秋招" });
  assert.match(onlyAutumn.content, /\[秋招\] 字节跳动/);
  assert.doesNotMatch(onlyAutumn.content, /大模型暑期实习生/);

  const onlyIntern = await wsTools.filterApplicationsTool("u1", { recruitmentType: "实习" });
  assert.match(onlyIntern.content, /共匹配 2 条/);
  assert.doesNotMatch(onlyIntern.content, /2026届秋招后端开发/);

  const funnelAll = await wsTools.getFunnelAnalyticsTool("u1", { groupBy: "all" });
  assert.match(funnelAll.content, /按招聘轨道对比（秋招 vs 实习/);
  assert.match(funnelAll.content, /\*\*秋招\*\*（共 1 投）/);
  assert.match(funnelAll.content, /\*\*实习\*\*（共 2 投）/);

  const funnelAutumn = await wsTools.getFunnelAnalyticsTool("u1", { recruitmentType: "秋招" });
  assert.match(funnelAutumn.content, /秋招轨道求职漏斗（精确统计，共 1 条投递）/);
  assert.match(funnelAutumn.content, /拿到 Offer：1/);

  const ctxLib = dbLoad("src/lib/assistant-context.ts");
  const snap = await ctxLib.buildSnapshot("u1", { activeTrack: "intern" });
  assert.match(snap, /当前工作台选中的招聘轨道：实习/);
  assert.match(snap, /秋招 1 条.*实习 2 条/);
  assert.match(snap, /\[投递ID:app-i\]\[实习\]/);
});
