const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");
const { PrismaClient } = require("@prisma/client");

// v3.0 日历：周视图的排版、撞车提醒、找空闲时间、按分钟改期、一句话改时间的新说法、
// 单封「重新识别」和规则预览。公司、邮件、人名全是合成的，不含任何真实邮件内容。
// Times are built with the local clock, so the answers do not depend on the machine's zone (CI is UTC).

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
const pure = new Map();
const entries = load("src/lib/calendar-entries.ts", {}, pure);
const { parseSmartTime } = load("src/lib/smart-time.ts", {}, pure);
const { extractMailTime } = load("src/lib/mail-time-extract.ts", {}, pure);
const plain = (value) => JSON.parse(JSON.stringify(value));

async function freshDb(t, name) {
  const base = path.resolve(__dirname, "../.local-run/v300-tests");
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
  const mocks = {
    "@/lib/db": { db },
    "@/lib/session": { LOCAL_USER_ID: USER, requireUser: async () => ({ id: USER }) },
    "next/cache": { revalidatePath() {} },
    "@/lib/imap": { getUserScanAccounts: async () => imap.accounts, fetchEmailsByUid: (...args) => imap.fetch(...args), fetchRecentEmails: async () => imap.recent },
    "@/lib/ai-providers": { getUserAiConfig: async () => null, callTextAi: async () => { throw new Error("no AI in tests"); } },
    "@/lib/scan-health": { SCAN_ALERT_STREAK: 2 },
  };
  const cache = new Map();
  return { imap, get: (file) => load(file, mocks, cache) };
}

const utcDay = (key) => new Date(`${key}T00:00:00.000Z`);
const iso = (...parts) => new Date(...parts).toISOString();
let seq = 0;
const timed = (title, start, end, extra = {}) => ({ key: `e${++seq}`, kind: "event", id: `e${seq}`, look: "interview", title, detail: "", startsAt: start, endsAt: end, timed: true, done: false, href: null, item: null, mail: null, ...extra });

test("周视图：一周从周一开始", () => {
  assert.equal(entries.mondayOf("2026-12-10"), "2026-12-07");
  assert.equal(entries.mondayOf("2026-12-13"), "2026-12-07", "周日还算这一周");
  assert.equal(entries.mondayOf("2026-12-14"), "2026-12-14");
  assert.equal(entries.mondayOf("2027-01-01"), "2026-12-28", "跨年的那一周");
});

test("撞车：有时间的安排时间重叠才算；首尾相接、已完成、只有日期的都不算；没写结束按一小时", () => {
  const a = timed("示例科技 · 二面", iso(2026, 11, 11, 10), iso(2026, 11, 11, 11));
  const b = timed("示例通信 群面", iso(2026, 11, 11, 10, 30), iso(2026, 11, 11, 11, 30));
  const c = timed("示例传媒 宣讲会", iso(2026, 11, 11, 11, 30), iso(2026, 11, 11, 12));
  const done = timed("做完的", iso(2026, 11, 11, 10), iso(2026, 11, 11, 11), { done: true });
  const dateOnly = timed("截止", "2026-12-11T00:00:00.000Z", null, { timed: false });
  const open = timed("没写结束", iso(2026, 11, 12, 14), null);
  const later = timed("四十五分后", iso(2026, 11, 12, 14, 45), iso(2026, 11, 12, 15));
  const clashes = entries.findClashes([c, b, a, done, dateOnly, open, later]);
  assert.deepEqual(plain(clashes.get(a.key)), ["示例通信 群面"]);
  assert.deepEqual(plain(clashes.get(b.key)), ["示例科技 · 二面"]);
  assert.equal(clashes.has(c.key), false, "11:30 接着 11:30 结束的不算撞");
  assert.equal(clashes.has(done.key), false);
  assert.equal(clashes.has(dateOnly.key), false);
  assert.deepEqual(plain(clashes.get(open.key)), ["四十五分后"], "没写结束时间的按一小时算");
});

test("周视图排版：重叠的并排，各自几分之几；不重叠的占满一列", () => {
  const x = timed("X", iso(2026, 11, 14, 9), iso(2026, 11, 14, 12));
  const y = timed("Y", iso(2026, 11, 14, 9, 30), iso(2026, 11, 14, 10));
  const z = timed("Z", iso(2026, 11, 14, 10, 30), iso(2026, 11, 14, 11));
  const alone = timed("独自", iso(2026, 11, 14, 14), iso(2026, 11, 14, 14, 30));
  const short = timed("五分钟", iso(2026, 11, 14, 16), iso(2026, 11, 14, 16, 5));
  const blocks = Object.fromEntries(entries.layoutDay([alone, z, y, x, short]).map((block) => [block.entry.title, block]));
  assert.deepEqual([blocks.X.col, blocks.X.cols], [0, 2]);
  assert.deepEqual([blocks.Y.col, blocks.Y.cols], [1, 2]);
  assert.deepEqual([blocks.Z.col, blocks.Z.cols], [1, 2], "Y 结束后，Z 用回第二列");
  assert.deepEqual([blocks["独自"].col, blocks["独自"].cols], [0, 1]);
  assert.deepEqual([blocks.X.start, blocks.X.end], [9 * 60, 12 * 60]);
  assert.equal(blocks["五分钟"].end - blocks["五分钟"].start, 15, "太短的画成至少一刻钟，点得到");
});

test("找空闲时间：避开约好的（前后留空），跳过周末，今天从现在起，按一刻钟取整", () => {
  const booked = [
    timed("一面", iso(2026, 11, 10, 14), iso(2026, 11, 10, 15)),
    timed("群面", iso(2026, 11, 11, 10), iso(2026, 11, 11, 11, 30)),
    timed("做完的不挡", iso(2026, 11, 14, 9), iso(2026, 11, 14, 18), { done: true }),
  ];
  const slots = entries.freeSlots(booked, { from: "2026-12-10", days: 5, dayStart: 9 * 60, dayEnd: 18 * 60, minLength: 60, skipWeekends: true, gap: 30, nowMs: new Date(2026, 11, 10, 10, 7).getTime() });
  const text = plain(slots.map((slot) => `${slot.day} ${entries.clockText(slot.start)}-${entries.clockText(slot.end)}`));
  assert.deepEqual(text, [
    "2026-12-10 10:15-13:30",
    "2026-12-10 15:30-18:00",
    "2026-12-11 12:00-18:00",
    "2026-12-14 09:00-18:00",
  ], "12日、13日是周末；11日 9:00–9:30 不够一小时");
  const weekend = entries.freeSlots([], { from: "2026-12-12", days: 2, dayStart: 600, dayEnd: 660, minLength: 60, skipWeekends: false, gap: 0, nowMs: new Date(2026, 11, 10, 8).getTime() });
  assert.equal(weekend.length, 2, "不跳周末时周末也列");
  assert.deepEqual(plain(entries.freeSlots([], { from: "2026-12-09", days: 1, dayStart: 540, dayEnd: 1080, minLength: 30, skipWeekends: false, gap: 0, nowMs: new Date(2026, 11, 10, 8).getTime() })), [], "过去的日子不列");
  const reply = entries.freeSlotsText(slots.slice(0, 2));
  assert.match(reply, /^您好/);
  assert.match(reply, /12月10日（周四）10:15–13:30\n12月10日（周四）15:30–18:00/);
});

test("一句话改时间：下周 / 同一时间 / 周末 / 早半个小时 / 20-22号 / 只说上午", () => {
  const NOW = new Date(2026, 11, 10, 10, 0);
  const base = { date: "2026-12-12", time: "14:00", endTime: "14:30", endDate: "" };
  const say = (text, from = base) => {
    const outcome = parseSmartTime(text, { now: NOW, base: from, localZone: "Asia/Shanghai" });
    assert.ok(outcome, `没读出：${text}`);
    return outcome.ok ? `${outcome.value.date} ${outcome.value.time}-${outcome.value.endTime}${outcome.value.endDate ? ` ~${outcome.value.endDate}` : ""}` : `ERR ${outcome.error}`;
  };
  assert.equal(say("下周同一时间"), "2026-12-19 14:00-14:30", "「同一时间」的「一时」不是 1 点");
  assert.equal(say("改到下周"), "2026-12-19 14:00-14:30");
  assert.equal(say("下下周"), "2026-12-26 14:00-14:30");
  assert.equal(say("next week"), "2026-12-19 14:00-14:30");
  assert.equal(say("周五这个时候"), "2026-12-11 14:00-14:30");
  assert.equal(say("下周一"), "2026-12-14 14:00-14:30", "带星期几的照旧");
  assert.equal(say("下周末"), "2026-12-19 14:00-14:30");
  assert.equal(say("早半个小时"), "2026-12-12 13:30-14:00");
  assert.equal(say("晚一个半小时"), "2026-12-12 15:30-16:00");
  assert.equal(say("20-22号"), "2026-12-20 - ~2026-12-22");
  assert.equal(say("30-2号"), "2026-12-30 - ~2027-01-02", "跨月的");
  assert.equal(say("下周三上午"), "ERR 上午几点？比如「下周三上午10点」", "上午没说几点，不能留着下午两点");
  assert.equal(say("明晚"), "ERR 晚上几点？比如「明晚8点」");
  assert.equal(say("上午"), "ERR 上午几点？比如「上午10点」");
  assert.equal(say("下周三下午"), "2026-12-16 14:00-14:30", "下午两点本来就是下午，留着");
  assert.equal(say("下周三上午10点"), "2026-12-16 10:00-10:30");
  assert.equal(say("2-3点"), "2026-12-12 14:00-15:00", "几点到几点不是日子");
});

test("按分钟改期：有时间的挪到别的钟点（开始结束一起），只有日期的不收分钟；撤销原样挪回", async (t) => {
  const db = await freshDb(t, "minutes");
  const smart = modules(db).get("src/lib/actions/calendar-smart.ts");
  const company = await db.company.create({ data: { name: "示例科技" } });
  const app = await db.application.create({
    data: { userId: USER, companyId: company.id, title: "后端工程师", currentStage: "INTERVIEW_1", currentStageDate: new Date(2027, 2, 1), appliedDate: new Date(2027, 1, 20), stageHistory: { create: { stage: "INTERVIEW_1", enteredAt: new Date(2027, 2, 1), nextDeadline: new Date(2027, 2, 10, 14, 0), nextDeadlineEnd: new Date(2027, 2, 10, 15, 0), nextHasTime: true } } },
    include: { stageHistory: true },
  });
  const row = app.stageHistory[0];
  const moved = await smart.shiftCalendarEntry({ kind: "stage", id: row.id, days: 1, minutes: -90 });
  assert.equal(moved.ok, true, moved.message);
  let after = await db.stageHistory.findUnique({ where: { id: row.id } });
  assert.equal(after.nextDeadline.getTime(), new Date(2027, 2, 11, 12, 30).getTime());
  assert.equal(after.nextDeadlineEnd.getTime(), new Date(2027, 2, 11, 13, 30).getTime());
  assert.equal((await db.calendarEvent.findUnique({ where: { stageHistoryId: row.id } })).startsAt.getTime(), after.nextDeadline.getTime(), "日历上的那条跟着挪");
  assert.equal((await smart.shiftCalendarEntry({ kind: "stage", id: row.id, days: -1, minutes: 90 })).ok, true);
  after = await db.stageHistory.findUnique({ where: { id: row.id } });
  assert.equal(after.nextDeadline.getTime(), new Date(2027, 2, 10, 14, 0).getTime(), "撤销回到原来的时间");

  const event = await db.calendarEvent.create({
    data: { userId: USER, title: "示例传媒 面试", startsAt: new Date(2027, 2, 5, 10), endsAt: new Date(2027, 2, 5, 11), allDay: false, dateKey: "2027-03-05", timeZone: "Asia/Shanghai", reminders: { create: { offsetMinutes: 30, scheduledAt: new Date(2027, 2, 5, 9, 30) } } },
  });
  assert.equal((await smart.shiftCalendarEntry({ kind: "event", id: event.id, days: 0, minutes: 45 })).ok, true);
  const movedEvent = await db.calendarEvent.findUnique({ where: { id: event.id }, include: { reminders: true } });
  assert.equal(movedEvent.startsAt.getTime(), new Date(2027, 2, 5, 10, 45).getTime());
  assert.equal(movedEvent.endsAt.getTime(), new Date(2027, 2, 5, 11, 45).getTime());
  assert.equal(movedEvent.reminders[0].scheduledAt.getTime(), new Date(2027, 2, 5, 10, 15).getTime(), "提醒跟着新时间");

  // Only a day: minutes make no sense.
  const exam = await db.application.create({
    data: { userId: USER, companyId: company.id, title: "算法工程师", currentStage: "ASSESSMENT", currentStageDate: new Date(2027, 1, 25), appliedDate: new Date(2027, 1, 20), stageHistory: { create: { stage: "ASSESSMENT", enteredAt: new Date(2027, 1, 25), nextDeadline: utcDay("2027-03-01"), nextHasTime: false } } },
    include: { stageHistory: true },
  });
  assert.match((await smart.shiftCalendarEntry({ kind: "stage", id: exam.stageHistory[0].id, days: 0, minutes: 30 })).message, /没有具体时间/);
  const allDay = await db.calendarEvent.create({ data: { userId: USER, title: "示例测评", startsAt: new Date(2027, 2, 8), allDay: true, dateKey: "2027-03-08", timeZone: "Asia/Shanghai" } });
  assert.match((await smart.shiftCalendarEntry({ kind: "event", id: allDay.id, days: 1, minutes: 60 })).message, /没有具体时间/);
  const task = await db.personalTask.create({ data: { userId: USER, title: "交材料", dueDate: utcDay("2027-03-15") } });
  assert.match((await smart.shiftCalendarEntry({ kind: "task", id: task.id, days: 0, minutes: 60 })).message, /没有具体时间/);
  assert.equal((await db.personalTask.findUnique({ where: { id: task.id } })).dueDate.toISOString(), "2027-03-15T00:00:00.000Z", "没收的不动");
  assert.equal((await smart.shiftCalendarEntry({ kind: "event", id: event.id, days: 0, minutes: 5000 })).ok, false, "超出一天的分钟数不收");
});

test("邮件里「请于…参加一面」是面试时间；「请于…前完成」仍是截止", () => {
  const mailDate = new Date(2027, 2, 1, 9);
  const slot = extractMailTime({ subject: "示例科技 一面邀请", body: "您好，请于2027年3月8日 14:00-15:00 参加一面，线上进行。", mailDate });
  assert.deepEqual([slot.kind, slot.localStart, slot.localEnd], ["slot", "2027-03-08T14:00", "2027-03-08T15:00"]);
  const own = extractMailTime({ subject: "示例科技 面试通知", body: "请您准时于3月9日 10:30参加面试。", mailDate });
  assert.deepEqual([own.kind, own.localStart], ["slot", "2027-03-09T10:30"]);
  const cutoff = extractMailTime({ subject: "示例科技 测评", body: "请于2027年3月8日 18:00前完成测评。", mailDate, exam: true });
  assert.deepEqual([cutoff.kind, cutoff.deadline], ["deadline", "2027-03-08T18:00"]);
  const link = extractMailTime({ subject: "示例科技 测评", body: "本次测试邀请于2027年3月2日 09:00生效，七日内有效。", mailDate, exam: true });
  assert.deepEqual([link.kind, link.deadline], ["deadline", "2027-03-09T09:00"], "「邀请于…生效」不是一场考试的时间");
});

test("单封「重新识别」：不受 30 天和类型的限制，读到面试时间就写进日历；别的类型只填好等你确认", async (t) => {
  const db = await freshDb(t, "reread-one");
  const env = modules(db);
  const reread = env.get("src/lib/mail-reread.ts");
  const mails = {
    11: { uid: 11, subject: "示例科技 一面邀请", from: "hr@example.com", date: new Date(2027, 2, 1, 9), snippet: "您好，请于2027年3月8日 14:00-15:00 参加一面，线上进行。" },
    12: { uid: 12, subject: "示例传媒 宣讲会报名成功", from: "event@example.com", date: new Date(2027, 2, 1, 9), snippet: "宣讲会时间：2027年3月9日 19:00-20:30，地点：线上直播间。" },
  };
  const asked = [];
  env.imap.fetch = async (account, uids) => {
    asked.push(...uids);
    return uids.map((uid) => mails[uid]).filter(Boolean);
  };
  const interview = await db.personalTask.create({ data: { userId: USER, title: "面试邀请：示例科技", sourceMailKey: "acc1:11", note: "一面邀请\n\n邮件主题：示例科技 一面邀请\n来自：hr@example.com" } });
  const talk = await db.personalTask.create({ data: { userId: USER, title: "宣讲会：示例传媒", sourceMailKey: "acc1:12", note: "宣讲会报名成功\n\n邮件主题：示例传媒 宣讲会报名成功\n来自：event@example.com" } });
  const now = new Date(2027, 2, 2, 9);

  // The whole-mailbox pass only looks at the last 30 days (these were read 「long ago」 for that `now`).
  const wide = await reread.rereadMailTimes(USER, { now, days: 1 });
  assert.equal(wide.eligible, 0);

  const one = await reread.rereadMailTimes(USER, { now, taskIds: [interview.id] });
  assert.deepEqual({ eligible: one.eligible, checked: one.checked, filled: one.filled, scheduled: one.scheduled }, { eligible: 1, checked: 1, filled: 1, scheduled: 1 });
  assert.deepEqual(asked, [11], "只取这一封");
  const placed = await db.personalTask.findUnique({ where: { id: interview.id } });
  assert.ok(placed.mailAppliedAt || placed.mailEventId, "面试时间写进了日历");

  const other = await reread.rereadMailTimes(USER, { now, taskIds: [talk.id] });
  assert.equal(other.filled, 1);
  assert.equal(other.scheduled, 0, "宣讲会不自己进日历");
  const waiting = await db.personalTask.findUnique({ where: { id: talk.id } });
  assert.equal(waiting.mailOutcome, "manual");
  assert.equal(waiting.mailAppliedAt, null);

  const again = await reread.rereadMailTimes(USER, { now, taskIds: [interview.id] });
  assert.equal(again.eligible, 0, "已经有时间的不再读");
  env.imap.fetch = async () => [];
  const gone = await db.personalTask.create({ data: { userId: USER, title: "笔试通知：示例物流", sourceMailKey: "acc1:99", note: "笔试\n\n邮件主题：示例物流 笔试通知" } });
  const missing = await reread.rereadMailTimes(USER, { now, taskIds: [gone.id] });
  assert.deepEqual([missing.eligible, missing.checked], [1, 0], "邮箱里没有了：读不到，但说得清");
});

test("规则预览：数出最近 60 天会命中几封、举几个主题、几封已在日历上；太短的不数", async (t) => {
  const db = await freshDb(t, "rule-preview");
  const smart = modules(db).get("src/lib/actions/calendar-smart.ts");
  const mail = (title, subject, from, data = {}) => db.personalTask.create({ data: { userId: USER, title, sourceMailKey: `acc1:${++seq}`, note: `摘要\n\n邮件主题：${subject}\n来自：${from}`, ...data } });
  await mail("问卷：示例科技", "示例科技 面试满意度调查", "survey@example.com");
  await mail("问卷：示例传媒", "示例传媒 面试满意度调查", "survey@example.com", { mailAppliedAt: new Date() });
  await mail("面试邀请：示例物流", "示例物流 一面邀请", "hr@example.com");
  const old = await mail("问卷：很久以前", "很久以前 面试满意度调查", "survey@example.com");
  await db.personalTask.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 90 * 86_400_000) } });
  await db.personalTask.create({ data: { userId: USER, title: "自己记的 满意度调查" } });

  const bySubject = await smart.previewMailRule({ field: "subject", text: "满意度调查" });
  assert.equal(bySubject.ok, true, bySubject.message);
  assert.deepEqual({ count: bySubject.data.count, total: bySubject.data.total, onCalendar: bySubject.data.onCalendar }, { count: 2, total: 3, onCalendar: 1 });
  assert.deepEqual(plain(bySubject.data.samples).sort(), ["示例传媒 面试满意度调查", "示例科技 面试满意度调查"]);
  const bySender = await smart.previewMailRule({ field: "from", text: "HR@EXAMPLE.COM" });
  assert.equal(bySender.data.count, 1, "不分大小写");
  assert.equal((await smart.previewMailRule({ field: "subject", text: "满" })).data.count, 0, "一个字不数");
  assert.equal((await smart.previewMailRule({ field: "body", text: "满意度" })).data.count, 0, "不认识的字段不数");
});
