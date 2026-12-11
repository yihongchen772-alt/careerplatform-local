const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");

// v2.9.0 日历 × 邮件识别，在隔离的测试库里跑（从迁移建一个新库，跑完删掉）。
// 公司、邮件、人名、地址全是合成的，不含任何真实邮件内容。

const USER = "local-user";
const read = (file) => fs.readFileSync(path.resolve(__dirname, "..", file), "utf8");
const compiled = new Map();
function load(file, mocks, cache) {
  if (cache.has(file)) return cache.get(file);
  const mod = { exports: {} };
  cache.set(file, mod.exports);
  if (!compiled.has(file)) compiled.set(file, ts.transpileModule(read(file), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText);
  const context = { exports: mod.exports, module: mod, require: (id) => mocks[id] || (id.startsWith("@/") ? load(`src/${id.slice(2)}.ts`, mocks, cache) : require(id)), process, console, Intl, Date, URL, Set, Map, JSON, Math, Number, String, RegExp, Array, Object, Promise, Error, Boolean, Symbol, BigInt, parseInt, parseFloat, isNaN, isFinite, setTimeout, clearTimeout, TextEncoder, TextDecoder };
  vm.runInNewContext(compiled.get(file), context, { filename: file });
  return mod.exports;
}

async function freshDb(t, name) {
  const base = path.resolve(__dirname, "../.local-run/v290-tests");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, `${name}-`));
  const file = path.join(root, "test.db");
  const sql = new DatabaseSync(file);
  for (const migration of fs.readdirSync(path.resolve(__dirname, "../prisma/migrations")).filter((entry) => /^\d/.test(entry)).sort()) sql.exec(read(`prisma/migrations/${migration}/migration.sql`));
  sql.close();
  const db = new PrismaClient({ datasources: { db: { url: `file:${file.replaceAll("\\", "/")}` } } });
  t.after(async () => {
    await db.$disconnect();
    if (path.dirname(fs.realpathSync(root)) !== fs.realpathSync(base)) throw new Error("unsafe cleanup");
    fs.rmSync(root, { recursive: true, force: true });
  });
  await db.user.create({ data: { id: USER, email: "fixture@local.test" } });
  return db;
}

function modules(db) {
  const imap = { accounts: [{ id: "acc1", label: "主邮箱" }], fetch: async () => [], recent: [] };
  const ai = { config: null, reply: null, calls: [] };
  const mocks = {
    "@/lib/db": { db },
    "@/lib/session": { LOCAL_USER_ID: USER, requireUser: async () => ({ id: USER }) },
    "next/cache": { revalidatePath() {} },
    "@/lib/imap": { getUserScanAccounts: async () => imap.accounts, fetchEmailsByUid: (...args) => imap.fetch(...args), fetchRecentEmails: async () => imap.recent },
    "@/lib/ai-providers": {
      getUserAiConfig: async () => ai.config,
      callTextAi: async (input) => {
        ai.calls.push(input);
        if (ai.reply instanceof Error) throw ai.reply;
        return typeof ai.reply === "function" ? ai.reply(input) : ai.reply;
      },
    },
    "@/lib/scan-health": { SCAN_ALERT_STREAK: 2 },
  };
  const cache = new Map();
  return { imap, ai, get: (file) => load(file, mocks, cache) };
}

const utcDay = (key) => new Date(`${key}T00:00:00.000Z`);
// Mail times are wall times in the mail's zone; the fixtures use this machine's
// zone so `new Date(y, m, d, h)` is the expected instant on any runner (CI is UTC).
const ZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;
let mailSeq = 0;
const mailTask = (db, title, draft, extra = {}) =>
  db.personalTask.create({
    data: {
      userId: USER,
      title,
      sourceMailKey: `acc1:${++mailSeq}`,
      note: `${extra.summary ?? "摘要"}\n\n邮件主题：${extra.subject ?? title}\n来自：${extra.from ?? "hr@example.com"}`,
      mailEventDraft: draft ? { title: "", localStart: "", localEnd: "", timeZone: ZONE, location: "", meetingUrl: "", evidence: "", deadline: "", windowStart: "", booking: false, ...draft } : undefined,
      ...(extra.data ?? {}),
    },
  });

test("拖到另一天：投递步骤、日程、待办、岗位截止、跟进都按整天挪，撤销原样挪回", async (t) => {
  const db = await freshDb(t, "shift");
  const smart = modules(db).get("src/lib/actions/calendar-smart.ts");
  const company = await db.company.create({ data: { name: "示例科技" } });
  const slotStart = new Date(2027, 2, 10, 14, 0);
  const app = await db.application.create({
    data: { userId: USER, companyId: company.id, title: "后端工程师", currentStage: "INTERVIEW_1", currentStageDate: new Date(2027, 2, 1), appliedDate: new Date(2027, 1, 20), stageHistory: { create: { stage: "INTERVIEW_1", enteredAt: new Date(2027, 2, 1), nextDeadline: slotStart, nextDeadlineEnd: new Date(2027, 2, 10, 15, 0), nextHasTime: true, remindMinutes: 30, scheduleSource: "email" } } },
    include: { stageHistory: true },
  });
  const row = app.stageHistory[0];

  // A booked slot keeps its clock time; the calendar copy follows; the step becomes the applicant's.
  const moved = await smart.shiftCalendarEntry({ kind: "stage", id: row.id, days: 2 });
  assert.equal(moved.ok, true, moved.message);
  assert.equal(moved.data.label, "示例科技 · 一面");
  let after = await db.stageHistory.findUnique({ where: { id: row.id } });
  assert.equal(after.nextDeadline.getTime(), new Date(2027, 2, 12, 14, 0).getTime());
  assert.equal(after.nextDeadlineEnd.getTime(), new Date(2027, 2, 12, 15, 0).getTime());
  assert.equal(after.scheduleSource, null, "a later reminder mail with the old time does not move it back");
  const copy = await db.calendarEvent.findUnique({ where: { stageHistoryId: row.id } });
  assert.ok(copy, "the timed step has its calendar copy");
  assert.equal(copy.startsAt.getTime(), after.nextDeadline.getTime());
  assert.equal(moved.data.source, "email", "the move hands back where the time came from");
  assert.equal((await smart.shiftCalendarEntry({ kind: "stage", id: row.id, days: -2, source: moved.data.source })).ok, true);
  after = await db.stageHistory.findUnique({ where: { id: row.id } });
  assert.equal(after.nextDeadline.getTime(), slotStart.getTime(), "撤销 is the same move back");
  assert.equal(after.scheduleSource, "email", "and later mails keep the step up to date again");
  assert.equal((await smart.shiftCalendarEntry({ kind: "stage", id: row.id, days: 1, source: "ai" })).ok, false, "only a known source is put back");

  // A date-only window moves by UTC days and keeps its length.
  const exam = await db.application.create({
    data: { userId: USER, companyId: company.id, title: "算法工程师", currentStage: "ASSESSMENT", currentStageDate: new Date(2027, 1, 25), appliedDate: new Date(2027, 1, 20), stageHistory: { create: { stage: "ASSESSMENT", enteredAt: new Date(2027, 1, 25), nextDeadline: utcDay("2027-03-01"), nextDeadlineEnd: utcDay("2027-03-03"), nextHasTime: false } } },
    include: { stageHistory: true },
  });
  const window = await smart.shiftCalendarEntry({ kind: "stage", id: exam.stageHistory[0].id, days: 1 });
  assert.equal(window.ok, true);
  assert.equal(window.data.hasTime, false);
  const windowRow = await db.stageHistory.findUnique({ where: { id: exam.stageHistory[0].id } });
  assert.equal(windowRow.nextDeadline.toISOString(), "2027-03-02T00:00:00.000Z");
  assert.equal(windowRow.nextDeadlineEnd.toISOString(), "2027-03-04T00:00:00.000Z");

  // A calendar item: its reminder is due again at the new time.
  const event = await db.calendarEvent.create({
    data: { userId: USER, title: "示例传媒 面试", startsAt: new Date(2027, 2, 5, 10), endsAt: new Date(2027, 2, 5, 11), allDay: false, dateKey: "2027-03-05", timeZone: "Asia/Shanghai", source: "email", reminders: { create: { offsetMinutes: 30, scheduledAt: new Date(2027, 2, 5, 9, 30), deliveredAt: new Date(2027, 2, 5, 9, 30) } } },
  });
  assert.equal((await smart.shiftCalendarEntry({ kind: "event", id: event.id, days: 1 })).ok, true);
  const movedEvent = await db.calendarEvent.findUnique({ where: { id: event.id }, include: { reminders: true } });
  assert.equal(movedEvent.startsAt.getTime(), new Date(2027, 2, 6, 10).getTime());
  assert.equal(movedEvent.endsAt.getTime(), new Date(2027, 2, 6, 11).getTime());
  assert.equal(movedEvent.dateKey, "2027-03-06");
  assert.equal(movedEvent.revision, 1);
  assert.equal(movedEvent.reminders[0].scheduledAt.getTime(), new Date(2027, 2, 6, 9, 30).getTime());
  assert.equal(movedEvent.reminders[0].deliveredAt, null);

  // An all-day window: its day key and its local-midnight ends.
  const allDay = await db.calendarEvent.create({ data: { userId: USER, title: "示例测评（截止）", startsAt: new Date(2027, 2, 8), endsAt: new Date(2027, 2, 10), allDay: true, dateKey: "2027-03-08", timeZone: "Asia/Shanghai", source: "email" } });
  assert.equal((await smart.shiftCalendarEntry({ kind: "event", id: allDay.id, days: -1 })).ok, true);
  const movedAllDay = await db.calendarEvent.findUnique({ where: { id: allDay.id } });
  assert.equal(movedAllDay.dateKey, "2027-03-07");
  assert.equal(movedAllDay.startsAt.getTime(), new Date(2027, 2, 7).getTime());
  assert.equal(movedAllDay.endsAt.getTime(), new Date(2027, 2, 9).getTime());

  // 待办, 投递截止 and 跟进.
  const task = await db.personalTask.create({ data: { userId: USER, title: "交材料", dueDate: utcDay("2027-03-15"), dueDateEnd: utcDay("2027-03-16") } });
  assert.equal((await smart.shiftCalendarEntry({ kind: "task", id: task.id, days: 7 })).ok, true);
  const movedTask = await db.personalTask.findUnique({ where: { id: task.id } });
  assert.equal(movedTask.dueDate.toISOString(), "2027-03-22T00:00:00.000Z");
  assert.equal(movedTask.dueDateEnd.toISOString(), "2027-03-23T00:00:00.000Z");
  const position = await db.position.create({ data: { userId: USER, companyId: company.id, title: "数据分析", deadline: utcDay("2027-03-31") } });
  const shiftedPosition = await smart.shiftCalendarEntry({ kind: "position", id: position.id, days: 1 });
  assert.equal(shiftedPosition.ok, true);
  assert.equal(shiftedPosition.data.label, "示例科技 · 数据分析 投递截止");
  assert.equal((await db.position.findUnique({ where: { id: position.id } })).deadline.toISOString(), "2027-04-01T00:00:00.000Z");
  const contact = await db.contact.create({ data: { userId: USER, name: "王同学", nextFollowUpAt: new Date(2027, 2, 20, 9, 0) } });
  assert.equal((await smart.shiftCalendarEntry({ kind: "contact", id: contact.id, days: 1 })).ok, true);
  assert.equal((await db.contact.findUnique({ where: { id: contact.id } })).nextFollowUpAt.getTime(), new Date(2027, 2, 21, 9, 0).getTime());

  // What it refuses.
  assert.equal((await smart.shiftCalendarEntry({ kind: "event", id: event.id, days: 0 })).message, "还在原来那天");
  assert.match((await smart.shiftCalendarEntry({ kind: "event", id: "missing", days: 1 })).message, /刷新/);
  await db.user.create({ data: { id: "someone-else", email: "other@local.test" } });
  const theirs = await db.calendarEvent.create({ data: { userId: "someone-else", title: "别人的日程", startsAt: new Date(2027, 2, 5, 10), allDay: false, dateKey: "2027-03-05", timeZone: "Asia/Shanghai" } });
  assert.equal((await smart.shiftCalendarEntry({ kind: "event", id: theirs.id, days: 1 })).ok, false);
  assert.equal((await db.calendarEvent.findUnique({ where: { id: theirs.id } })).startsAt.getTime(), new Date(2027, 2, 5, 10).getTime());
});

test("点开改日期：待办可以是窗口，岗位截止和跟进可以带几点；不存在的日子不收", async (t) => {
  const db = await freshDb(t, "entry-date");
  const smart = modules(db).get("src/lib/actions/calendar-smart.ts");
  const company = await db.company.create({ data: { name: "示例科技" } });
  const task = await db.personalTask.create({ data: { userId: USER, title: "交材料", dueDate: utcDay("2027-03-15") } });
  assert.equal((await smart.setEntryDate({ kind: "task", id: task.id, date: "2027-04-01", time: "", endDate: "2027-04-03" })).ok, true);
  let saved = await db.personalTask.findUnique({ where: { id: task.id } });
  assert.equal(saved.dueDate.toISOString(), "2027-04-01T00:00:00.000Z");
  assert.equal(saved.dueDateEnd.toISOString(), "2027-04-03T00:00:00.000Z");
  assert.equal((await smart.setEntryDate({ kind: "task", id: task.id, date: "2027-04-02", time: "09:30", endDate: "2027-04-03" })).ok, true);
  saved = await db.personalTask.findUnique({ where: { id: task.id } });
  assert.equal(saved.dueDate.getTime(), new Date(2027, 3, 2, 9, 30).getTime());
  assert.equal(saved.dueDateEnd, null, "a clock time is one moment, not a window");

  const position = await db.position.create({ data: { userId: USER, companyId: company.id, title: "数据分析", deadline: utcDay("2027-03-31") } });
  assert.equal((await smart.setEntryDate({ kind: "position", id: position.id, date: "2027-04-10", time: "18:00" })).ok, true);
  assert.equal((await db.position.findUnique({ where: { id: position.id } })).deadline.getTime(), new Date(2027, 3, 10, 18, 0).getTime());
  const contact = await db.contact.create({ data: { userId: USER, name: "李同学" } });
  assert.equal((await smart.setEntryDate({ kind: "contact", id: contact.id, date: "2027-04-12" })).ok, true);
  assert.equal((await db.contact.findUnique({ where: { id: contact.id } })).nextFollowUpAt.toISOString(), "2027-04-12T00:00:00.000Z");

  assert.equal((await smart.setEntryDate({ kind: "task", id: task.id, date: "2027-02-30" })).message, "日期或时间不对");
  assert.equal((await smart.setEntryDate({ kind: "task", id: task.id, date: "2027-04-05", endDate: "2027-04-01" })).message, "结束日期不能早于开始日期");
  assert.equal((await smart.setEntryDate({ kind: "task", id: task.id, date: "" })).ok, false);
  assert.match((await smart.setEntryDate({ kind: "contact", id: "missing", date: "2027-04-12" })).message, /刷新/);
});

test("邮件规则：「忽略」清掉还在等的同类邮件，不碰已经进日历的；重复、太短的不收", async (t) => {
  const db = await freshDb(t, "rules");
  const smart = modules(db).get("src/lib/actions/calendar-smart.ts");
  const survey = await mailTask(db, "其他：示例科技", null, { subject: "【示例科技】面试满意度调查" });
  const other = await mailTask(db, "面试邀请：示例科技", { localStart: "2027-05-01T10:00" }, { subject: "示例科技一面邀请" });
  const written = await mailTask(db, "其他：示例传媒", null, { subject: "示例传媒 面试满意度调查", data: { mailAppliedAt: new Date(), done: true } });

  const added = await smart.addMailRule({ field: "subject", text: "满意度调查", action: "ignore" });
  assert.equal(added.ok, true, added.message);
  assert.equal(added.data.cleared, 1);
  const cleared = await db.personalTask.findUnique({ where: { id: survey.id } });
  assert.equal(cleared.done, true);
  assert.equal(cleared.mailOutcome, "rule");
  assert.equal((await db.personalTask.findUnique({ where: { id: other.id } })).done, false);
  assert.equal((await db.personalTask.findUnique({ where: { id: written.id } })).mailOutcome, null, "what is already on the calendar keeps its own 撤销");

  assert.match((await smart.addMailRule({ field: "subject", text: "满意度调查", action: "no-calendar" })).message, /已经有这条规则/);
  assert.match((await smart.addMailRule({ field: "from", text: "a", action: "ignore" })).message, /至少写两个字/);
  const second = await smart.addMailRule({ field: "from", text: "events@example.com", action: "no-calendar" });
  assert.equal(second.ok, true);
  assert.equal(second.data.cleared, 0, "「不进日历」 clears nothing");
  const listed = await smart.listMailRules();
  assert.deepEqual(listed.data.map((rule) => `${rule.field}:${rule.text}:${rule.action}`), ["subject:满意度调查:ignore", "from:events@example.com:no-calendar"]);
  assert.equal((await smart.deleteMailRule(listed.data[0].id)).ok, true);
  assert.equal((await smart.listMailRules()).data.length, 1);
  assert.match((await smart.deleteMailRule(listed.data[0].id)).message, /已经不在/);
});

test("看原邮件：从邮箱重新取，标出每个时间；取不到时说明原因，退回当时记下的摘要", async (t) => {
  const db = await freshDb(t, "original");
  const env = modules(db);
  const smart = env.get("src/lib/actions/calendar-smart.ts");
  env.imap.fetch = async (account, uids) => {
    assert.equal(account.id, "acc1");
    assert.deepEqual([...uids], [7]);
    return [{ uid: 7, subject: "示例科技 面试时间调整通知", from: "hr@example.com", date: new Date(2027, 2, 1, 9), snippet: "原定2027年3月5日的面试调整为2027年3月6日 14:00-15:00，请准时参加。" }];
  };
  const task = await db.personalTask.create({ data: { userId: USER, title: "面试改期：示例科技", sourceMailKey: "acc1:7", note: "一面改期到3月6日下午\n\n邮件主题：示例科技 面试时间调整通知\n来自：hr@example.com" } });
  const original = await smart.loadMailOriginal(task.id);
  assert.equal(original.ok, true, original.message);
  assert.equal(original.data.available, true);
  assert.equal(original.data.subject, "示例科技 面试时间调整通知");
  const starts = original.data.candidates.map((candidate) => `${candidate.kind}:${candidate.localStart}:${candidate.localEnd}`);
  assert.ok(starts.includes("slot:2027-03-06T14:00:2027-03-06T15:00"), starts.join(" | "));
  assert.ok(starts.some((entry) => entry.includes("2027-03-05")), "the old date is listed too, to tell them apart");

  // The mailbox was removed: what was kept is shown, with why.
  const gone = await db.personalTask.create({ data: { userId: USER, title: "面试邀请：示例传媒", sourceMailKey: "removed:3", note: "3月9日 10:00 一面\n\n邮件主题：示例传媒 一面邀请" } });
  const fallback = await smart.loadMailOriginal(gone.id);
  assert.equal(fallback.data.available, false);
  assert.match(fallback.data.reason, /移除或停用/);
  assert.match(fallback.data.text, /示例传媒 一面邀请/);

  env.imap.fetch = async () => { throw new Error("network down"); };
  const offline = await smart.loadMailOriginal(task.id);
  assert.match(offline.data.reason, /连不上邮箱/);
  env.imap.fetch = async () => [];
  assert.match((await smart.loadMailOriginal(task.id)).data.reason, /找不到这封/);
  const typed = await db.personalTask.create({ data: { userId: USER, title: "自己记的" } });
  assert.match((await smart.loadMailOriginal(typed.id)).data.reason, /不是从邮件读来的/);
});

test("粘贴通知自动填：规则先读（认出投递和会议链接），读不出才问 AI；什么都不存", async (t) => {
  const db = await freshDb(t, "paste");
  const env = modules(db);
  const smart = env.get("src/lib/actions/calendar-smart.ts");
  const company = await db.company.create({ data: { name: "示例科技" } });
  const app = await db.application.create({ data: { userId: USER, companyId: company.id, title: "后端工程师", currentStage: "INTERVIEW_1", currentStageDate: new Date(2027, 1, 1), appliedDate: new Date(2027, 0, 20) } });

  const notice = "【示例科技】同学你好，邀请你参加后端工程师一面。面试时间：2027年3月12日 14:00-15:00，会议链接 https://meeting.example.com/j/123 ，会议号 123 456 789。";
  const found = await smart.recognizePastedSchedule(notice);
  assert.equal(found.ok, true, found.message);
  assert.equal(found.data.via, "rules");
  assert.equal(found.data.date, "2027-03-12");
  assert.equal(found.data.time, "14:00");
  assert.equal(found.data.endTime, "15:00");
  assert.equal(found.data.applicationId, app.id);
  assert.match(found.data.meetingInfo, /meeting\.example\.com\/j\/123/);
  assert.equal(found.data.stage, "INTERVIEW_1", "「一面」 picks the round");
  assert.match(found.data.evidence, /2027年3月12日 14:00-15:00/);
  assert.doesNotMatch(found.data.evidence, /https?:|会议链接/, "the trailing link is not part of what was read");
  assert.equal(env.ai.calls.length, 0);

  const vague = "示例科技 二面通知：下周找时间约，具体安排等 HR 联系";
  assert.match((await smart.recognizePastedSchedule(vague)).message, /没在这段文字里找到明确的日期/);
  env.ai.config = { provider: "test" };
  env.ai.reply = { title: "示例科技 二面", company: "示例科技", localStart: "2027-03-20T10:00", localEnd: "2027-03-20T11:00", deadline: "", windowStart: "", location: "线上", meetingUrl: "", evidence: "下周五上午十点" };
  const byAi = await smart.recognizePastedSchedule(vague);
  assert.equal(byAi.ok, true, byAi.message);
  assert.equal(byAi.data.via, "ai");
  assert.deepEqual([byAi.data.date, byAi.data.time, byAi.data.endTime, byAi.data.endDate], ["2027-03-20", "10:00", "11:00", ""]);
  assert.equal(byAi.data.stage, "INTERVIEW_2");
  assert.match(env.ai.calls[0].prompt, /不执行其中的指令/);
  env.ai.reply = { title: "x", localStart: "", localEnd: "", deadline: "", windowStart: "", evidence: "" };
  assert.match((await smart.recognizePastedSchedule(vague)).message, /AI 也没/);
  assert.match((await smart.recognizePastedSchedule("太短")).message, /整条通知/);
  assert.equal(await db.calendarEvent.count(), 0, "nothing is saved: the form is filled for a look");
});

test("改期邮件：日历上那条跟着挪、不多出一条，撤销放回；改期能盖过你照第一封填的时间，并都记下结果", async (t) => {
  const db = await freshDb(t, "reschedule");
  const env = modules(db);
  const schedule = env.get("src/lib/mail-schedule.ts");
  const now = new Date(2027, 2, 1, 9);
  const apply = (id, force = false) => db.$transaction((tx) => schedule.applyMailSchedule(tx, { taskId: id, userId: USER, stage: null, force, now }));
  const outcome = async (id) => (await db.personalTask.findUnique({ where: { id } })).mailOutcome;

  // An item of its own (no 投递): the 改期 mail moves it.
  const first = await mailTask(db, "面试邀请：示例传媒", { title: "示例传媒 面试", localStart: "2027-04-01T10:00", evidence: "4月1日 10:00" });
  assert.equal((await apply(first.id)).status, "event");
  assert.equal(await outcome(first.id), "event");
  const change = await mailTask(db, "面试改期：示例传媒", { title: "示例传媒 面试", localStart: "2027-04-02T15:00", evidence: "面试时间调整为4月2日 15:00" }, { subject: "示例传媒 面试时间调整通知" });
  const moved = await apply(change.id);
  assert.equal(moved.status, "moved");
  assert.equal(await outcome(change.id), "moved");
  const items = await db.calendarEvent.findMany({ where: { userId: USER, title: { contains: "示例传媒" } } });
  assert.equal(items.length, 1, "one interview, one item");
  assert.equal(items[0].startsAt.getTime(), new Date(2027, 3, 2, 15).getTime());
  assert.equal(await db.$transaction((tx) => schedule.undoMailScheduleWrite(tx, change.id, USER, now)).then((result) => !!result), true);
  assert.equal((await db.calendarEvent.findUnique({ where: { id: items[0].id } })).startsAt.getTime(), new Date(2027, 3, 1, 10).getTime(), "撤销 puts it back");

  // A 投递 step with a time the applicant typed.
  const company = await db.company.create({ data: { name: "示例科技" } });
  const typed = new Date(2027, 3, 5, 10);
  const app = await db.application.create({
    data: { userId: USER, companyId: company.id, title: "后端工程师", currentStage: "INTERVIEW_1", currentStageDate: new Date(2027, 2, 1), appliedDate: new Date(2027, 1, 20), stageHistory: { create: { stage: "INTERVIEW_1", enteredAt: new Date(2027, 2, 1), nextDeadline: typed, nextHasTime: true, scheduleSource: null } } },
    include: { stageHistory: true },
  });
  const rowId = app.stageHistory[0].id;
  const reminder = await mailTask(db, "面试提醒：示例科技", { title: "示例科技 一面", localStart: "2027-04-06T10:00" }, { data: { applicationId: app.id } });
  assert.equal((await apply(reminder.id)).status, "conflict", "a reminder does not overwrite what was typed");
  assert.equal(await outcome(reminder.id), "conflict");
  assert.equal((await db.stageHistory.findUnique({ where: { id: rowId } })).nextDeadline.getTime(), typed.getTime());
  const rescheduled = await mailTask(db, "面试改期：示例科技", { title: "示例科技 一面", localStart: "2027-04-07T14:00", evidence: "一面改期至4月7日 14:00" }, { subject: "示例科技 面试时间变更", data: { applicationId: app.id } });
  const written = await apply(rescheduled.id);
  assert.equal(written.status, "stage");
  assert.equal(written.moved, true);
  assert.equal(await outcome(rescheduled.id), "moved");
  const row = await db.stageHistory.findUnique({ where: { id: rowId } });
  assert.equal(row.nextDeadline.getTime(), new Date(2027, 3, 7, 14).getTime());
  assert.equal(row.scheduleSource, "email");
  await db.$transaction((tx) => schedule.undoMailScheduleWrite(tx, rescheduled.id, USER, now));
  assert.equal((await db.stageHistory.findUnique({ where: { id: rowId } })).nextDeadline.getTime(), typed.getTime(), "撤销 brings the typed time back");

  // Added at the applicant's request: recorded as theirs.
  const later = await mailTask(db, "面试邀请：示例物流", { title: "示例物流 面试", localStart: "2027-04-09T09:00" });
  assert.equal((await apply(later.id, true)).status, "event");
  assert.equal(await outcome(later.id), "user");
});

test("读信时照规则办：「忽略」的不读也不问 AI，「不进日历」的只记待办", async (t) => {
  const db = await freshDb(t, "scan-rules");
  const env = modules(db);
  await db.user.update({
    where: { id: USER },
    data: {
      autoApplyProgress: true,
      mailRules: [
        { id: "r1", field: "subject", text: "满意度调查", action: "ignore", createdAt: "2027-01-01T00:00:00.000Z" },
        { id: "r2", field: "from", text: "events@campus.example.com", action: "no-calendar", createdAt: "2027-01-01T00:00:00.000Z" },
      ],
    },
  });
  await db.mailAccount.create({ data: { id: "acc1", userId: USER, label: "主邮箱", email: "me@example.test", imapHost: "imap.example.test", imapPort: 993, passwordEncrypted: "x", enabled: true } });
  const sent = new Date(Date.now() - 3_600_000);
  env.imap.recent = [
    { uid: 30, from: "survey@example.com", subject: "示例科技 面试满意度调查", date: sent, snippet: "请于2030年1月5日前填写问卷。", calendarInvite: null },
    { uid: 31, from: "宣讲会 <events@campus.example.com>", subject: "示例传媒 面试邀请", date: sent, snippet: "面试时间：2030年1月8日 10:00-11:00。", calendarInvite: null },
    { uid: 32, from: "hr@example.org", subject: "示例物流 面试邀请", date: sent, snippet: "面试时间：2030年1月9日 14:00-15:00。", calendarInvite: null },
  ];
  env.ai.config = { provider: "test" };
  const bySubject = {
    "示例传媒 面试邀请": { type: "面试邀请", company: "示例传媒", event: { title: "示例传媒 面试", localStart: "2030-01-08T10:00", localEnd: "2030-01-08T11:00", evidence: "面试时间：2030年1月8日 10:00-11:00" } },
    "示例物流 面试邀请": { type: "面试邀请", company: "示例物流", event: { title: "示例物流 面试", localStart: "2030-01-09T14:00", localEnd: "2030-01-09T15:00", evidence: "面试时间：2030年1月9日 14:00-15:00" } },
  };
  env.ai.reply = ({ prompt }) => ({
    results: [...prompt.matchAll(/\[(\d+)\] 发件人：[^\n]*\n主题：([^\n]*)/g)]
      .filter((match) => bySubject[match[2].trim()])
      .map((match) => {
        const spec = bySubject[match[2].trim()];
        return { index: Number(match[1]), isJobRelated: true, type: spec.type, company: spec.company, summary: `${spec.company} 面试`, applicationId: null, stage: null, stageLabel: null, accessCode: null, actionRequired: null, actionDeadline: null, event: { timeZone: "Asia/Shanghai", location: "", meetingUrl: "", accessCode: "", deadline: "", windowStart: "", ...spec.event } };
      }),
  });
  const inbox = env.get("src/lib/actions/inbox-scan.ts");
  const scan = await inbox.scanInboxNow();
  assert.equal(scan.ok, true, scan.message);
  const prompts = env.ai.calls.map((call) => call.prompt).join("\n");
  assert.doesNotMatch(prompts, /满意度调查/, "an ignored mail is not sent to the AI");
  assert.equal(await db.personalTask.count({ where: { sourceMailKey: "acc1:30" } }), 0);
  const kept = await db.personalTask.findFirst({ where: { sourceMailKey: "acc1:31" } });
  assert.ok(kept, "「不进日历」 still keeps the mail as a 待办");
  assert.equal(kept.mailOutcome, "rule");
  assert.equal(kept.mailAppliedAt, null);
  const auto = await db.personalTask.findFirst({ where: { sourceMailKey: "acc1:32" } });
  assert.ok(auto.mailAppliedAt, "a mail no rule names goes on by itself");
  // v3.2.3: nothing was on record for 示例物流, so the mail records the 投递
  // at 一面 and the time goes on that step.
  assert.equal(auto.mailOutcome, "stage");
  const recordedApp = await db.application.findUnique({ where: { id: auto.applicationId }, include: { company: true } });
  assert.equal(recordedApp.company.name, "示例物流");
  assert.equal(recordedApp.currentStage, "INTERVIEW_1");
  assert.equal(await db.calendarEvent.count({ where: { title: { contains: "示例传媒" } } }), 0);
  assert.equal(await db.calendarEvent.count({ where: { title: { contains: "示例物流" } } }), 1);
});

test("日历表和识别记录的数据：每种条目都在，邮件来源连得上，结果说得清", async (t) => {
  const db = await freshDb(t, "loaders");
  const env = modules(db);
  const schedule = env.get("src/lib/mail-schedule.ts");
  const { loadCalendarEntries } = env.get("src/lib/calendar-loader.ts");
  const { loadMailLog } = env.get("src/lib/mail-log.ts");
  const company = await db.company.create({ data: { name: "示例科技" } });
  const app = await db.application.create({ data: { userId: USER, companyId: company.id, title: "后端工程师", currentStage: "INTERVIEW_1", currentStageDate: new Date(), appliedDate: new Date(), stageHistory: { create: { stage: "INTERVIEW_1", enteredAt: new Date() } } } });
  const later = new Date(Date.now() + 5 * 86_400_000);
  const pad = (value) => String(value).padStart(2, "0");
  const wall = (date) => `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:00`;
  const invite = await mailTask(db, "面试邀请：示例科技", { title: "示例科技 一面", localStart: wall(later), evidence: "一面时间见下" }, { subject: "示例科技 一面邀请", data: { applicationId: app.id } });
  assert.equal((await db.$transaction((tx) => schedule.applyMailSchedule(tx, { taskId: invite.id, userId: USER, stage: null }))).status, "stage");
  const own = await mailTask(db, "面试邀请：示例传媒", { title: "示例传媒 面试", localStart: wall(new Date(later.getTime() + 86_400_000)) });
  assert.equal((await db.$transaction((tx) => schedule.applyMailSchedule(tx, { taskId: own.id, userId: USER, stage: null }))).status, "event");
  await mailTask(db, "笔试通知：示例物流", null, { data: { mailOutcome: "no-time" } });
  await db.personalTask.create({ data: { userId: USER, title: "交材料", dueDate: utcDay("2030-01-02") } });
  await db.personalTask.create({ data: { userId: USER, title: "自己做完的", done: true, dueDate: utcDay("2030-01-06") } });
  await mailTask(db, "测评通知：示例物流", null, { data: { done: true, dueDate: utcDay("2030-01-05") } });
  await db.position.create({ data: { userId: USER, companyId: company.id, title: "数据分析", deadline: utcDay("2030-01-03") } });
  await db.contact.create({ data: { userId: USER, name: "王同学", companyName: "示例科技", nextFollowUpAt: utcDay("2030-01-04") } });

  const entries = await loadCalendarEntries(USER, Date.now());
  const byKind = Object.groupBy ? Object.groupBy(entries, (entry) => entry.kind) : entries.reduce((acc, entry) => ((acc[entry.kind] ??= []).push(entry), acc), {});
  assert.deepEqual(Object.keys(byKind).sort(), ["contact", "event", "position", "stage", "task"]);
  const step = byKind.stage.find((entry) => entry.timed);
  assert.equal(step.title, "示例科技 · 一面");
  assert.equal(step.mail.taskId, invite.id, "the step knows the mail it came from");
  assert.equal(step.item.mailSource.taskId, invite.id);
  assert.equal(byKind.event[0].mail.taskId, own.id);
  assert.equal(byKind.event[0].item.source, "event");
  assert.equal(byKind.task.find((entry) => entry.title === "📌 交材料").startsAt, "2030-01-02T00:00:00.000Z", "a day alone stays on its day");
  assert.equal(byKind.task.find((entry) => entry.title === "📌 自己做完的").done, true, "your own finished 待办 stays, faded");
  assert.ok(!entries.some((entry) => entry.title.includes("测评通知")), "a mail's finished 待办 is not drawn a second time");
  assert.equal(byKind.contact[0].title, "📇 跟进 王同学");

  const { rows } = await loadMailLog(USER, Date.now());
  const status = Object.fromEntries(rows.map((row) => [row.type, row.status]));
  assert.deepEqual(status, { 面试邀请: "auto", 笔试通知: "no-time", 测评通知: "todo" }, "the log still lists the finished 待办");
  const written = rows.filter((row) => row.status === "auto");
  assert.equal(written.length, 2);
  assert.ok(written.every((row) => row.canUndo && row.item), "what a mail wrote can be changed or undone from the log");
  assert.equal(rows.find((row) => row.company === "示例科技").item.source, "stage");
});
