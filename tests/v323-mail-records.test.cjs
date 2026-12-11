const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");

// v3.2.3: a 投递 can be renamed (公司 / 岗位), and a 测评 / 笔试 / 面试 / offer
// mail from a company with nothing on record records the 投递 itself — new
// mail as it is read, older mail with one click. Company names, subjects and
// jobs here are made up.

function load(file, mocks = {}) {
  const mod = { exports: {} };
  const compiled = ts.transpileModule(fs.readFileSync(path.resolve(__dirname, "..", file), "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true } }).outputText;
  vm.runInNewContext(compiled, { exports: mod.exports, module: mod, require: (id) => mocks[id] || (id.startsWith("@/") ? load(`src/${id.slice(2)}.ts`, mocks) : require(id)), console, Date, Error, Buffer, URL, process, setTimeout, clearTimeout, Response, Request, Headers });
  return mod.exports;
}
const noDb = { "@/lib/db": { db: {} } };
// Arrays made inside the vm context are another realm's: compare plain copies.
const plain = (value) => JSON.parse(JSON.stringify(value));
const read = (rel) => fs.readFileSync(path.resolve(__dirname, "..", rel), "utf8");

test("v3.2.3 mail: which mails put a new 投递 at a step", () => {
  const fresh = load("src/lib/mail-new-application.ts", noDb);
  assert.equal(fresh.newProgressStage("INTERVIEW_2", "面试邀请"), "INTERVIEW_2", "the step the AI read wins");
  assert.equal(fresh.newProgressStage("REJECTED", "结果通知"), null, "a 拒信 records nothing");
  assert.equal(fresh.newProgressStage("SCREENING", "进度更新"), null);
  assert.equal(fresh.newProgressStage(null, "面试邀请 【示例科技】诚邀您参加面试"), "INTERVIEW_1", "plain 面试 → 一面");
  assert.equal(fresh.newProgressStage(null, "笔试通知"), "OA");
  assert.equal(fresh.newProgressStage(null, "在线测评邀请"), "ASSESSMENT");
  assert.equal(fresh.newProgressStage(null, "终面通知"), "INTERVIEW_3");
  assert.equal(fresh.newProgressStage(null, "录用意向书"), "OFFER");
  assert.equal(fresh.newProgressStage(null, "宣讲会邀请 现场可获面试直通卡"), null, "宣讲会 is no step");
  assert.equal(fresh.newProgressStage("INTERVIEW_1", "面试体验问卷"), null, "a questionnaire is no step");
  assert.equal(fresh.newProgressStage(null, "职位推荐：快速面试通道"), null);
  assert.equal(fresh.newProgressStage(null, "秋招名企恳谈会，邀您现场面试"), null, "a career fair is no step");
  // Names only loosely alike still count as recorded when offering older mail.
  assert.equal(fresh.looselySameCompany("甲鲸云计算科技股份有限公司", ["甲鲸科技"]), true);
  assert.equal(fresh.looselySameCompany("乙润科技（Yirun）", ["经纬乙润"]), true);
  assert.equal(fresh.looselySameCompany("示例海洋石油集团有限公司", ["丙石油"]), false, "a shared industry word is no match");
  assert.equal(fresh.looselySameCompany("南方电网", ["北方电网"]), false);
  assert.equal(fresh.looselySameCompany("示例科技", ["别的公司"]), false);
  // Recorded under the company the directory resolved the name to.
  assert.equal(fresh.recordedUnderCompany("P&Q", "", [{ title: "管培生", recruitmentType: "秋招" }], null), true);
  assert.equal(fresh.recordedUnderCompany("P&Q", "", [{ title: "管培生", recruitmentType: "秋招" }], "实习"), false, "an 实习 mail is a different 投递");
  assert.equal(fresh.recordedUnderCompany("P&Q", "", [], null), false);
});

test("v3.2.3 mail: older mail from companies with nothing on record, one entry per company", () => {
  const missing = load("src/lib/mail-missing.ts", noDb);
  const known = [{ companyNames: ["已投科技有限公司", "已投"], title: "后端开发", recruitmentType: "秋招" }];
  const at = (day) => new Date(`2026-11-${String(day).padStart(2, "0")}T03:00:00Z`);
  const task = (id, title, subject, day, extra = {}) => ({ id, title, note: `一句话概括\n\n邮件主题：${subject}\n来自：hr@example.invalid`, createdAt: at(day), mailOutcome: null, positionId: null, ...extra });
  const rows = missing.findMailOnlyCompanies([
    task("t1", "笔试通知：甲乙科技", "甲乙科技 2027 校招笔试通知", 1),
    task("t2", "面试邀请：甲乙科技有限公司", "甲乙科技 二面邀请", 5),
    task("t3", "面试邀请：已投科技", "已投科技 一面邀请", 3),
    task("t4", "面试邀请：丙丁集团", "丙丁集团 面试邀请", 4, { mailOutcome: "dismissed" }),
    task("t5", "面试满意度问卷：戊己", "戊己 面试体验问卷", 4),
    task("t6", "拒信：庚辛", "很遗憾", 4),
    task("t7", "面试邀请：壬癸", "壬癸 AI 面试邀请", 6, { positionId: "pos-1" }),
    task("t8", "面试邀请", "某公司面试", 6),
    task("t10", "测评通知：已投云计算科技股份有限公司", "测评通知", 6),
  ], known);
  assert.deepEqual(plain(rows.map((row) => row.company)), ["壬癸", "甲乙科技"], "newest first; recorded (also under a looser name), dismissed, questionnaires, rejections and nameless left out");
  const both = rows[1];
  assert.deepEqual(plain(both.taskIds), ["t1", "t2"], "甲乙科技 and 甲乙科技有限公司 are one company");
  assert.equal(both.mails, 2);
  assert.equal(both.stage, "INTERVIEW_2", "the furthest step its mails name");
  assert.equal(both.firstAt, at(1).toISOString(), "dated by the first mail");
  assert.equal(both.subject, "甲乙科技 二面邀请", "shows the latest mail");
  assert.equal(rows[0].stage, "AI_INTERVIEW");
  assert.equal(rows[0].positionId, "pos-1", "a candidate-pool job it matched becomes the 投递");
  // A 实习 mail where only 秋招 is on record is a different 投递.
  const intern = missing.findMailOnlyCompanies([task("t9", "面试邀请：已投科技", "已投科技 暑期实习 面试邀请", 2)], known);
  assert.equal(intern.length, 1);
  assert.equal(intern[0].recruitmentType, "实习");
});

test("v3.2.3 isolated DB: a 面试 mail records the 投递 at 面试, undo removes it whole; rename moves the company", async (t) => {
  const base = path.resolve(__dirname, "../.local-run/v323-tests");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, "case-"));
  const file = path.join(root, "test.db");
  const sql = new DatabaseSync(file);
  for (const migration of fs.readdirSync(path.resolve(__dirname, "../prisma/migrations")).filter((entry) => /^\d/.test(entry)).sort()) {
    sql.exec(fs.readFileSync(path.resolve(__dirname, "../prisma/migrations", migration, "migration.sql"), "utf8"));
  }
  sql.close();
  const db = new PrismaClient({ datasources: { db: { url: `file:${file.replaceAll("\\", "/")}` } } });
  t.after(async () => {
    await db.$disconnect();
    if (path.dirname(fs.realpathSync(root)) !== fs.realpathSync(base)) throw new Error("unsafe cleanup");
    fs.rmSync(root, { recursive: true });
  });
  await db.user.create({ data: { id: "local-user", email: "fixture@local" } });
  await db.company.create({ data: { id: "acme", name: "示例科技" } });
  const mocks = {
    "@/lib/db": { db },
    "@/lib/session": { LOCAL_USER_ID: "local-user", requireUser: async () => ({ id: "local-user" }) },
    "next/cache": { revalidatePath() {} },
  };
  const fresh = load("src/lib/mail-new-application.ts", mocks);
  const appliedAt = new Date("2026-11-01T02:00:00Z");
  const stageAt = new Date("2026-11-05T02:00:00Z");
  const id = await db.$transaction((tx) => fresh.createApplicationFromMail(tx, { userId: "local-user", companyId: "acme", title: "", appliedAt, subject: "示例科技 二面邀请", stage: "INTERVIEW_2", stageLabel: "技术二面", stageAt }));
  const app = await db.application.findUnique({ where: { id }, include: { stageHistory: { orderBy: { enteredAt: "asc" } } } });
  assert.equal(app.title, "岗位待补充（邮件没写）");
  assert.equal(app.currentStage, "INTERVIEW_2");
  assert.equal(app.currentStageLabel, "技术二面");
  assert.deepEqual(app.stageHistory.map((row) => row.stage), ["APPLIED", "INTERVIEW_2"]);
  assert.equal(app.stageHistory[1].enteredAt.getTime(), stageAt.getTime());
  // The banner shows the 投递 once, not a second line for its step.
  const auto = load("src/lib/auto-progress.ts", mocks);
  const items = await auto.loadAutoProgressItems("local-user");
  assert.deepEqual(plain(items.map((item) => item.source)), ["email-new"]);
  const undo = load("src/lib/actions/auto-progress.ts", mocks);
  assert.equal((await undo.undoAutoStageUpdate(items[0].id)).ok, true, "steps written by mail go with it");
  assert.equal(await db.application.count(), 0);

  // A candidate-pool job the mail is about becomes the 投递, with its title and JD.
  const pos = await db.position.create({ data: { userId: "local-user", companyId: "acme", title: "数据分析师", jdText: "负责数据分析", status: "PLANNED" } });
  const fromPool = await db.$transaction((tx) => fresh.createApplicationFromMail(tx, { userId: "local-user", companyId: "acme", title: "", appliedAt, subject: "笔试通知", stage: "OA", positionId: pos.id }));
  const pooled = await db.application.findUnique({ where: { id: fromPool } });
  assert.equal(pooled.title, "数据分析师");
  assert.equal(pooled.positionId, pos.id);
  assert.equal(pooled.jdSnapshot, "负责数据分析");
  assert.equal((await db.position.findUnique({ where: { id: pos.id } })).status, "APPLIED");

  // Rename: 岗位 and 公司. A new company name files it under that company.
  const actions = load("src/lib/actions/applications.ts", {
    ...mocks,
    "@/lib/company-resolver": { resolveCompanyId: async (name) => (await db.company.upsert({ where: { name }, create: { name }, update: {} })).id },
  });
  await actions.updateApplication(fromPool, { companyName: "示例集团", title: "商业分析师", appliedDate: appliedAt });
  const renamed = await db.application.findUnique({ where: { id: fromPool }, include: { company: true } });
  assert.equal(renamed.company.name, "示例集团");
  assert.equal(renamed.title, "商业分析师");
  assert.equal(renamed.currentStage, "OA", "the record is otherwise untouched");
  // Leaving the names out changes neither.
  await actions.updateApplication(fromPool, { appliedDate: appliedAt, source: "官网" });
  const same = await db.application.findUnique({ where: { id: fromPool }, include: { company: true } });
  assert.equal(same.company.name, "示例集团");
  assert.equal(same.title, "商业分析师");
});

test("v3.2.3 wiring: scan records progress mail, banner on 投递记录 and 识别记录, rename fields in the form", () => {
  const scan = read("src/lib/actions/inbox-scan.ts");
  assert.match(scan, /newProgressStage\(stage,/);
  assert.match(scan, /alreadyRecorded\(freshCompany, "", known,/, "a progress mail records only when the company has nothing on record");
  assert.match(scan, /stage: matched \? stage : createdAppId \? progressStage : null/, "its time lands on the new 投递's step");
  assert.match(scan, /resolveCompanyId\(freshCompany, \{ aiUserId: userId \}\)[\s\S]{0,400}recordedUnderCompany\(/, "an alias the directory knows (DJI → 大疆) is not recorded twice");
  assert.match(read("src/lib/actions/mail-missing.ts"), /recordedUnderCompany\(row\.company/);
  for (const page of ["src/app/(dashboard)/applications/page.tsx", "src/app/(dashboard)/calendar/mail/page.tsx"]) {
    assert.match(read(page), /<MailOnlyBanner companies=\{mailOnly\} \/>/, page);
  }
  const form = read("src/components/applications/application-edit-form.tsx");
  assert.match(form, /id="application-company"/);
  assert.match(form, /id="application-title"/);
  assert.match(form, /id="application-info"/);
  assert.doesNotMatch(form, /mail-new-application/, "client form stays off server modules");
  assert.match(read("src/components/applications/auto-progress-banner.tsx"), /#application-info/);
  assert.doesNotMatch(read("src/lib/actions/mail-missing.ts"), /export async function loadMailOnlyCompanies/, "the loader is no callable action");
});
