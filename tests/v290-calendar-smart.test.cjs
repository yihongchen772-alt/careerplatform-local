const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

// v2.9.0 日历 × 邮件识别：一句话改时间、识别规则补强。所有文本都是按常见写法合成的，不含真实邮件内容。
const cache = {};
function loadTs(relative) {
  if (cache[relative]) return cache[relative];
  const source = fs.readFileSync(path.join(__dirname, "..", relative), "utf8");
  const compiled = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;
  const mod = { exports: {} };
  const localRequire = (name) => (name.startsWith("@/") ? loadTs(`src/${name.slice(2)}.ts`) : require(name));
  vm.runInNewContext(compiled, { module: mod, exports: mod.exports, require: localRequire, Intl, Date, Math }, { filename: relative });
  return (cache[relative] = mod.exports);
}
const { parseSmartTime, shiftFields, smartNumber } = loadTs("src/lib/smart-time.ts");
const { completeMailDraft, extractMailTime, findTimeCandidates, MAIL_RESCHEDULE } = loadTs("src/lib/mail-time-extract.ts");
const { joinMeetingInfo, mailTime } = loadTs("src/lib/mail-time.ts");

// 2026-12-10 is a Thursday; local time, so the answers do not depend on the machine's zone.
const NOW = new Date(2026, 11, 10, 10, 0);
const zone = "Asia/Shanghai";
const say = (text, base = {}, now = NOW) => {
  const outcome = parseSmartTime(text, { now, base, localZone: zone });
  assert.ok(outcome, `没读出：${text}`);
  assert.equal(outcome.ok, true, `${text} → ${outcome.ok ? "" : outcome.error}`);
  const { date, time, endTime, endDate } = outcome.value;
  return { date, time, endTime, endDate, summary: outcome.value.summary, via: outcome.value.via };
};
const slot = { date: "2026-12-12", time: "14:00", endTime: "14:30", endDate: "" };

test("中文数字", () => {
  assert.equal(smartNumber("七"), 7);
  assert.equal(smartNumber("十二"), 12);
  assert.equal(smartNumber("二十四"), 24);
  assert.equal(smartNumber("三十一"), 31);
  assert.equal(smartNumber("两"), 2);
  assert.equal(smartNumber("十"), 10);
  assert.equal(smartNumber("abc"), null);
});

test("一句话改时间：相对的日子和几点", () => {
  assert.deepEqual(pick(say("明天下午3点")), { date: "2026-12-11", time: "15:00", endTime: "" });
  assert.deepEqual(pick(say("下周三 10:00-11:00")), { date: "2026-12-16", time: "10:00", endTime: "11:00" });
  assert.deepEqual(pick(say("今晚8点")), { date: "2026-12-10", time: "20:00", endTime: "" });
  assert.deepEqual(pick(say("3天后上午10点")), { date: "2026-12-13", time: "10:00", endTime: "" });
  assert.deepEqual(pick(say("下下周一 9:30")), { date: "2026-12-21", time: "09:30", endTime: "" });
  assert.deepEqual(pick(say("tomorrow 3pm")), { date: "2026-12-11", time: "15:00", endTime: "" });
  assert.deepEqual(pick(say("next friday 10am")), { date: "2026-12-18", time: "10:00", endTime: "" });
  // 「month」 is not Monday.
  assert.equal(parseSmartTime("this month", { now: NOW, localZone: zone }), null);
});

test("一句话改时间：写明的日期", () => {
  assert.deepEqual(pick(say("十二月十二号下午三点半")), { date: "2026-12-12", time: "15:30", endTime: "" });
  assert.deepEqual(pick(say("12/20 14:00")), { date: "2026-12-20", time: "14:00", endTime: "" });
  assert.deepEqual(pick(say("2026-12-18 09:00")), { date: "2026-12-18", time: "09:00", endTime: "" });
  // 1月5日 this year is long past: next year's.
  assert.deepEqual(pick(say("1月5日 9点")), { date: "2027-01-05", time: "09:00", endTime: "" });
  assert.equal(say("12月20日", { date: "2026-12-12", time: "", endTime: "", endDate: "" }).date, "2026-12-20");
});

test("一句话改时间：没说几点的保留原来的时间，换了开始时间的保留时长", () => {
  // 周五 counted from today (Thursday 12-10).
  assert.deepEqual(pick(say("改到周五", slot)), { date: "2026-12-11", time: "14:00", endTime: "14:30" });
  assert.deepEqual(pick(say("下午4点", slot)), { date: "2026-12-12", time: "16:00", endTime: "16:30" });
  assert.deepEqual(pick(say("下午2点到3点", slot)), { date: "2026-12-12", time: "14:00", endTime: "15:00" });
  assert.deepEqual(pick(say("下午2-3点", slot)), { date: "2026-12-12", time: "14:00", endTime: "15:00" });
  assert.deepEqual(pick(say("上午11点到1点", slot)), { date: "2026-12-12", time: "11:00", endTime: "13:00" });
});

test("一句话改时间：没写上午下午的 1~7 点按下午算，过了点的放到明天", () => {
  assert.deepEqual(pick(say("3点")), { date: "2026-12-10", time: "15:00", endTime: "" });
  assert.deepEqual(pick(say("早上9点")), { date: "2026-12-11", time: "09:00", endTime: "" });
  assert.deepEqual(pick(say("8点")), { date: "2026-12-11", time: "08:00", endTime: "" });
});

test("一句话改时间：推迟 / 提前", () => {
  assert.deepEqual(pick(say("推迟1天", slot)), { date: "2026-12-13", time: "14:00", endTime: "14:30" });
  assert.deepEqual(pick(say("提前半小时", slot)), { date: "2026-12-12", time: "13:30", endTime: "14:00" });
  assert.deepEqual(pick(say("往后挪两天", slot)), { date: "2026-12-14", time: "14:00", endTime: "14:30" });
  assert.deepEqual(pick(say("推迟一个半小时", slot)), { date: "2026-12-12", time: "15:30", endTime: "16:00" });
  assert.deepEqual(pick(say("+1周", slot)), { date: "2026-12-19", time: "14:00", endTime: "14:30" });
  assert.deepEqual(pick(say("推迟2小时", { date: "2026-12-12", time: "23:00", endTime: "", endDate: "" })), { date: "2026-12-13", time: "01:00", endTime: "" });
  // A window moves as a whole.
  assert.deepEqual(say("推迟1天", { date: "2026-12-12", time: "", endTime: "", endDate: "2026-12-14" }).endDate, "2026-12-15");
  assert.equal(say("推迟1天", slot).via, "shift");
  // 「推迟到周五」 names the day itself.
  assert.deepEqual(pick(say("推迟到周五下午3点", slot)), { date: "2026-12-11", time: "15:00", endTime: "15:30" });
});

test("一句话改时间：推迟/提前说不通的时候说明原因", () => {
  const noBase = parseSmartTime("推迟1天", { now: NOW, localZone: zone });
  assert.equal(noBase.ok, false);
  assert.match(noBase.error, /先选一天/);
  const dayOnly = parseSmartTime("推迟1小时", { now: NOW, base: { date: "2026-12-12", time: "", endTime: "", endDate: "" }, localZone: zone });
  assert.equal(dayOnly.ok, false);
  assert.match(dayOnly.error, /只有日期/);
  assert.equal(parseSmartTime("随便吧", { now: NOW, localZone: zone }), null);
});

test("一句话改时间：截止日、全天和几天的窗口", () => {
  const due = say("25号前");
  assert.deepEqual(pick(due), { date: "2026-12-25", time: "", endTime: "" });
  assert.match(due.summary, /截止/);
  const dueAt = say("12月25日18:00之前");
  assert.equal(dueAt.time, "");
  assert.match(dueAt.summary, /18:00/);
  assert.equal(say("全天", slot).time, "");
  const window = say("12月21日-23日");
  assert.deepEqual([window.date, window.endDate, window.time], ["2026-12-21", "2026-12-23", ""]);
  const shared = say("11月17-18日");
  assert.deepEqual([shared.date, shared.endDate], ["2026-11-17", "2026-11-18"]);
  // 提前 is not a cut-off.
  assert.equal(say("提前到周五", slot).time, "14:00");
});

test("一句话改时间：几号按最近的那一天算", () => {
  assert.equal(say("20号").date, "2026-12-20");
  assert.equal(say("5号", { date: "2026-12-28", time: "14:00", endTime: "", endDate: "" }).date, "2027-01-05");
  assert.equal(say("20号", { date: "2027-01-05", time: "14:00", endTime: "", endDate: "" }).date, "2027-01-20");
  // 「3日内」 is a span, not the 3rd.
  assert.equal(parseSmartTime("3日内", { now: NOW, localZone: zone }), null);
});

test("一句话改时间：粘贴改期邮件 / 短信，按标签找时间", () => {
  const moved = say("您好，因面试官行程变动，您的面试时间已调整为2026年12月18日（周五）14:30-15:00，请准时参加。邮件发送于2026年12月10日。");
  assert.deepEqual(pick(moved), { date: "2026-12-18", time: "14:30", endTime: "15:00" });
  assert.equal(moved.via, "mail");
  const exam = say("【某公司】笔试通知：请于12月20日23:59前完成在线笔试，请使用电脑作答，祝顺利！");
  assert.deepEqual(pick(exam), { date: "2026-12-20", time: "", endTime: "" });
  assert.equal(exam.via, "mail");
});

test("快捷改期按钮", () => {
  assert.deepEqual(plain(shiftFields(slot, { days: 1 })), { date: "2026-12-13", time: "14:00", endTime: "14:30", endDate: "" });
  assert.deepEqual(plain(shiftFields(slot, { minutes: -60 })), { date: "2026-12-12", time: "13:00", endTime: "13:30", endDate: "" });
  assert.equal(shiftFields({ date: "", time: "", endTime: "", endDate: "" }, { days: 1 }), null);
});

const plain = (value) => JSON.parse(JSON.stringify(value));
function pick(value) {
  return { date: value.date, time: value.time, endTime: value.endTime };
}

// ---- 邮件识别规则 ----

const read = (type, body, sent, ai = null, subject = type) => completeMailDraft({ ai, subject, body, mailDate: new Date(sent), type, company: "某公司" });

test("面试邮件里「X前扫码加群」是待办，不是面试时间；面试的那几天单独认出来", () => {
  const evidence = "预计面试时间为11月17日-18日，请您于2026年11月11日（周三）17:00前扫附件二维码加入公司面试沟通群";
  const draft = read("面试邀请", `同学你好，某公司2026年秋招进入面试阶段。${evidence}，具体安排在群内通知。`, "2026-11-11T09:00:00Z", { title: "某公司 面试", localStart: "", localEnd: "", timeZone: "", location: "", meetingUrl: "", evidence, deadline: "2026-11-11T17:00", windowStart: "" });
  assert.ok(draft);
  assert.equal(draft.windowStart, "2026-11-17");
  assert.equal(draft.deadline, "2026-11-18");
  assert.equal(draft.actionDeadline, "2026-11-11T17:00");
  assert.match(draft.actionRequired, /二维码/);
  assert.doesNotMatch(draft.actionRequired, /2026/);
  const time = mailTime(draft, "Asia/Shanghai");
  assert.equal(time.hasTime, false);
  assert.equal(time.startsAt.toISOString().slice(0, 10), "2026-11-17");
});

test("只有「X前回复确认」而没写面试日子的面试邮件：不进日历，留成带截止的待办", () => {
  const evidence = "请于2026年12月12日18:00前回复邮件确认是否参加面试";
  const draft = read("面试邀请", `${evidence}，面试时间将另行通知。`, "2026-12-10T02:00:00Z", { title: "某公司 面试", localStart: "", localEnd: "", timeZone: "", location: "", meetingUrl: "", evidence, deadline: "2026-12-12T18:00", windowStart: "" });
  assert.equal(draft.deadline, "");
  assert.equal(draft.actionDeadline, "2026-12-12T18:00");
  assert.equal(mailTime(draft), null);
});

test("笔试邮件的截止不动（那就是笔试的截止）", () => {
  const evidence = "请于2026年12月12日18:00前提交笔试答卷";
  const draft = read("笔试通知", evidence, "2026-12-10T02:00:00Z", { title: "某公司 笔试", localStart: "", localEnd: "", timeZone: "", location: "", meetingUrl: "", evidence, deadline: "2026-12-12T18:00", windowStart: "" });
  assert.equal(draft.deadline, "2026-12-12T18:00");
});

test("「面试日期：… 面试时间：…」分两行写的模板", () => {
  const draft = read("面试邀请", "面试岗位：软件测试工程师 面试日期：2026-11-06 面试时间：14:40 - 15:10 面试方式：视频面试", "2026-11-03T08:00:00Z");
  assert.equal(draft.localStart, "2026-11-06T14:40");
  assert.equal(draft.localEnd, "2026-11-06T15:10");
  // A date that is not under a 日期 label is not taken for that clock.
  assert.equal(read("面试邀请", "您已通过2026年11月3日的笔试，面试时间：14:40", "2026-11-03T08:00:00Z"), null);
});

test("日/月/年 写法：19/11/2026", () => {
  const draft = read("测评通知", "本次在线测评的有效期截止到19/11/2026，请尽快完成。", "2026-10-19T07:00:00Z");
  assert.equal(draft.deadline, "2026-11-19");
  // Ambiguous: the reading not before the mail day.
  const ahead = extractMailTime({ body: "考试时间：05/11/2026 19:00", mailDate: new Date("2026-10-20T00:00:00Z"), exam: true });
  assert.equal(ahead.localStart, "2026-11-05T19:00");
});

test("「收到邮件3个工作日内」跳过周末", () => {
  // Friday 2026-11-13 → Mon, Tue, Wed → 11-18. Noon UTC is Friday in every zone from UTC−11 to UTC+11.
  const draft = read("测评通知", "完成时间：收到邮件3个工作日内完成；时区：(GMT+08:00) 中国标准时间", "2026-11-13T12:00:00Z");
  assert.equal(draft.deadline, "2026-11-18");
});

test("跨几天的「测评时间」是窗口，不是一场三天的考试", () => {
  const draft = read("测评通知", "测评时间：2026年12月1日 9:00 至 2026年12月3日 18:00，期间任意时间登录作答。", "2026-11-28T02:00:00Z");
  assert.equal(draft.localStart, "");
  assert.equal(draft.windowStart, "2026-12-01");
  assert.equal(draft.deadline, "2026-12-03T18:00");
});

test("AI 面试按 「N 个自然日内完成」 读出截止", () => {
  const draft = read("AI面试邀请", "完成时限：请您自收到本邮件之日起，7个自然日内完成面试（逾期链接将失效）", "2026-11-06T07:49:00Z");
  assert.ok(draft?.deadline.startsWith("2026-11-13"));
});

test("原邮件里的每个时间都列出来，标出哪个是截止", () => {
  const { text, candidates } = findTimeCandidates("邮件发送于2026-12-01。面试时间：2026年12月12日 14:00-15:00；请于12月10日18:00前确认参加。笔试窗口：12月20日-22日。", new Date("2026-12-01T02:00:00Z"));
  const kinds = candidates.map((candidate) => [candidate.kind, candidate.localStart, candidate.localEnd]);
  assert.deepEqual(plain(kinds), [
    ["day", "2026-12-01", ""],
    ["slot", "2026-12-12T14:00", "2026-12-12T15:00"],
    ["deadline", "2026-12-10T18:00", ""],
    ["window", "2026-12-20", "2026-12-22"],
  ]);
  const second = candidates[1];
  assert.match(text.slice(second.index, second.index + second.length), /14:00-15:00/);
  assert.match(second.label, /面试时间/);
});

test("会议信息里同一个链接只出现一次", () => {
  const url = "https://teams.example.com/meet/123";
  assert.equal(joinMeetingInfo(`${url} 无会议室`, url, ""), `${url} 无会议室`);
  assert.equal(joinMeetingInfo("线上", url, "1234"), `线上 ${url} 口令：1234`);
  assert.equal(joinMeetingInfo("", "", ""), null);
});

test("改期邮件的说法", () => {
  for (const text of ["您的面试时间调整为12月18日14:30", "面试改期至下周三", "笔试时间变更通知", "Your interview has been rescheduled", "面试安排有调整"]) assert.match(text, MAIL_RESCHEDULE, text);
  for (const text of ["请按时参加面试", "面试邀请：12月18日 14:30", "如需调整请联系HR"]) assert.doesNotMatch(text, MAIL_RESCHEDULE, text);
});

// ---- 日历表：月份、周里的条目怎么摆、拖动后落在哪 ----
const entries = loadTs("src/lib/calendar-entries.ts");
const { candidateFields } = loadTs("src/lib/smart-time.ts");
const { mailLogVerdict, MAIL_LOG_GROUP } = loadTs("src/lib/mail-log-status.ts");

const entry = (key, over) => ({ key, kind: "stage", id: key, look: "interview", title: key, detail: null, endsAt: null, timed: false, done: false, href: null, item: null, mail: null, ...over });
const day = (key) => `${key}T00:00:00.000Z`;

test("月历：每个月从周一排起，周数按需要", () => {
  // 2026-12-01 is a Tuesday, 12-31 a Thursday.
  assert.deepEqual(plain(entries.monthWeeks("2026-12")), ["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21", "2026-12-28"]);
  // 2027-02-01 is a Monday and February has 28 days: four whole weeks.
  assert.deepEqual(plain(entries.monthWeeks("2027-02")), ["2027-02-01", "2027-02-08", "2027-02-15", "2027-02-22"]);
  assert.equal(entries.plusMonths("2026-12", 1), "2027-01");
  assert.equal(entries.plusMonths("2027-01", -1), "2026-12");
  assert.equal(entries.weekdayIndex("2026-12-13"), 6, "Sunday is the last column");
  assert.equal(entries.daysBetween("2026-12-30", "2027-01-02"), 3);
  assert.equal(entries.dayTitle("2026-12-12"), "12月12日 周六");
});

test("月历：跨天的窗口画成横条，排在不同的行；其余按天列，截止在前", () => {
  const list = [
    entry("window", { look: "exam", startsAt: day("2026-12-09"), endsAt: day("2026-12-15") }),
    entry("short", { look: "exam", startsAt: day("2026-12-14"), endsAt: day("2026-12-16") }),
    entry("later", { startsAt: day("2026-12-17"), endsAt: day("2026-12-18") }),
    entry("talk", { timed: true, startsAt: new Date(2026, 11, 15, 14, 0).toISOString(), endsAt: new Date(2026, 11, 15, 15, 0).toISOString() }),
    entry("due", { look: "deadline", startsAt: day("2026-12-15") }),
    entry("done", { done: true, startsAt: day("2026-12-15") }),
  ];
  const week = entries.layoutWeek("2026-12-14", list);
  const bars = week.spans.map((span) => [span.entry.key, span.from, span.to, span.lane, span.before, span.after]);
  assert.deepEqual(plain(bars), [
    ["window", 0, 1, 0, true, false],
    ["short", 0, 2, 1, false, false],
    ["later", 3, 4, 0, false, false],
  ]);
  assert.equal(week.lanes, 2);
  assert.deepEqual(plain(week.days[1].map((item) => item.key)), ["due", "talk", "done"]);
  assert.deepEqual(plain(entries.entriesOn("2026-12-15", list).map((item) => item.key)), ["window", "short", "due", "talk", "done"]);
});

test("拖动：有时间的保留几点，窗口保留长度", () => {
  const talk = entry("talk", { timed: true, startsAt: new Date(2026, 11, 15, 14, 0).toISOString(), endsAt: new Date(2026, 11, 15, 15, 30).toISOString() });
  const moved = entries.shiftEntry(talk, 3);
  assert.equal(new Date(moved.startsAt).getDate(), 18);
  assert.equal(new Date(moved.startsAt).getHours(), 14);
  assert.equal(new Date(moved.endsAt).getMinutes(), 30);
  const window = entries.shiftEntry(entry("w", { startsAt: day("2026-12-30"), endsAt: day("2027-01-02") }), 2);
  assert.deepEqual(plain(entries.entryDays(window)), { start: "2027-01-01", end: "2027-01-04" });
  assert.equal(entries.entryWhen(window), "1月1日–1月4日");
});

test("原邮件里点的时间：别的时区换成本机时间，截止只留那天", () => {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone;
  assert.deepEqual(plain(candidateFields({ kind: "slot", localStart: "2027-03-12T14:00", localEnd: "2027-03-12T15:00", timeZone: "" }, local)), { date: "2027-03-12", time: "14:00", endTime: "15:00", endDate: "" });
  assert.deepEqual(plain(candidateFields({ kind: "deadline", localStart: "2027-03-10T18:00", localEnd: "", timeZone: "" }, local)), { date: "2027-03-10", time: "", endTime: "", endDate: "" });
  assert.deepEqual(plain(candidateFields({ kind: "window", localStart: "2027-03-20", localEnd: "2027-03-22", timeZone: "" }, local)), { date: "2027-03-20", time: "", endTime: "", endDate: "2027-03-22" });
  // 10:00 in New York (UTC−5 in March before the switch) is 15:00 UTC, shown in this machine's zone.
  const at = new Date(Date.UTC(2027, 2, 5, 15, 0));
  const pad = (value) => String(value).padStart(2, "0");
  const expected = { date: `${at.getFullYear()}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`, time: `${pad(at.getHours())}:${pad(at.getMinutes())}`, endTime: "", endDate: "" };
  assert.deepEqual(plain(candidateFields({ kind: "slot", localStart: "2027-03-05T10:00", localEnd: "", timeZone: "America/New_York" }, "Asia/Shanghai")), expected);
  assert.equal(candidateFields({ kind: "day", localStart: "2027-13-40", localEnd: "", timeZone: "" }), null);
});

test("邮件识别记录：每种结果说清楚进没进日历、能不能撤销", () => {
  const base = { done: true, mailEventId: null, mailAppliedAt: null, mailUndoneAt: null, mailOutcome: null };
  const soon = { hasTime: true, over: false };
  const check = (task, time, rule, status, extra = {}) => {
    const verdict = mailLogVerdict({ ...base, ...task }, time, rule);
    assert.equal(verdict.status, status, JSON.stringify(task));
    for (const [key, value] of Object.entries(extra)) assert.equal(verdict[key], value, `${status}.${key}`);
    return verdict;
  };
  check({ mailAppliedAt: "x", mailOutcome: "stage" }, soon, null, "auto", { onCalendar: true, canUndo: true });
  check({ mailAppliedAt: "x", mailOutcome: "moved" }, soon, null, "moved", { canUndo: true });
  check({ mailAppliedAt: "x", mailOutcome: "user" }, soon, null, "confirmed", { canUndo: true });
  check({ mailAppliedAt: "x", mailUndoneAt: "y", mailOutcome: "stage" }, soon, null, "undone", { onCalendar: false, canAdd: true });
  check({ mailEventId: "e" }, soon, null, "confirmed", { onCalendar: true, canUndo: false });
  const ruled = check({ mailOutcome: "rule", done: false }, soon, { id: "r", field: "subject", text: "满意度调查", action: "no-calendar", createdAt: "" }, "rule", { canAdd: true });
  assert.match(ruled.why, /主题包含「满意度调查」/);
  check({ mailOutcome: "conflict", done: false }, soon, null, "conflict", { canAdd: true });
  check({ mailOutcome: "decided" }, soon, null, "decided");
  check({ mailOutcome: "afterthought" }, soon, null, "afterthought", { canAdd: false });
  check({ mailOutcome: "no-time", done: false }, null, null, "no-time", { canAdd: true });
  check({ done: false }, null, null, "todo", { canAdd: false });
  check({ done: false, mailOutcome: "manual" }, soon, null, "pending", { canAdd: true });
  check({ done: false }, { hasTime: true, over: true }, null, "past");
  assert.equal(MAIL_LOG_GROUP.pending, "todo");
  assert.equal(MAIL_LOG_GROUP.moved, "in");
  assert.equal(MAIL_LOG_GROUP.rule, "out");
});
