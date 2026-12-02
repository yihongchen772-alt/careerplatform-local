// v2.3.1 whole-app check: drafts offered as 「继续网申」, referral codes per
// employer on shared recruiting hosts, LAN sync peers, old automatic backups.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const vm = require("node:vm");
const ts = require("typescript");

function loadTs(relFile, mocks = {}) {
  const abs = path.resolve(__dirname, "..", relFile);
  const mod = { exports: {} };
  const source = ts.transpileModule(fs.readFileSync(abs, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, esModuleInterop: true },
  }).outputText;
  const ctx = {
    module: mod,
    exports: mod.exports,
    require: (id) => {
      if (mocks[id]) return mocks[id];
      if (id.startsWith("@/")) return loadTs(`src/${id.slice(2)}.ts`, mocks);
      return require(id);
    },
    console, Date, Error, Buffer, URL, URLSearchParams, Intl, process, Set, Map, Array,
  };
  vm.runInNewContext(source, ctx);
  return mod.exports;
}

const field = (label, value, extra = {}) => ({ label, value, ...extra });

test("only drafts answering three application questions are offered to continue", () => {
  const { draftAnsweredCount, DEFAULT_DRAFT_NAME } = loadTs("src/lib/application-draft-store.ts");
  assert.equal(DEFAULT_DRAFT_NAME, "网申填写草稿");
  // A search engine's box, typed by hand.
  assert.equal(draftAnsweredCount({ fields: [field("sb_form_q", "示例搜索", { edited: true })] }), 0);
  // A login page: phone plus two language / country pickers.
  assert.equal(draftAnsweredCount({ fields: [field("选择国家下拉框", "中国"), field("请输入手机号码*", "13800138000"), field("选择语言下拉框", "简体中文")] }), 0);
  // An exam page repeating one label is still one question.
  assert.equal(draftAnsweredCount({ fields: [field("姓名", "林测试"), field("姓名", "示例大学"), field("姓名", "示例专业")] }), 0);
  // A company page's subscribe box.
  assert.equal(draftAnsweredCount({ fields: [field("请输入邮箱地址", "")] }), 0);
  // Empty answers don't count.
  assert.equal(draftAnsweredCount({ fields: [field("姓名", " "), field("手机号码", ""), field("邮箱", ""), field("学校", "")] }), 0);
  // A real application form.
  assert.equal(draftAnsweredCount({ fields: [field("姓名", "林测试"), field("手机号码", "13800138000"), field("邮箱", "lin@example.com"), field("毕业院校", "示例大学"), field("备注", "x")] }), 4);
  assert.equal(draftAnsweredCount(null), 0);
  assert.equal(draftAnsweredCount({ fields: "nope" }), 0);
});

test("a draft whose employer got a 投递 after it was last touched counts as sent", () => {
  const { draftWasSent, lastRecordedByEmployer, DRAFT_SENT_GRACE_MS } = loadTs("src/lib/application-draft-store.ts");
  const at = (text) => new Date(text);
  // The recorded link is the job page or the 「已投递」 page, not the form address.
  const recorded = lastRecordedByEmployer([
    { applyUrl: "https://acme.jobs.feishu.cn/experienced/position/123456789/detail", createdAt: at("2026-11-13T04:27:07Z") },
    { applyUrl: "https://acme.jobs.feishu.cn/experienced/resume/applied", createdAt: at("2026-11-13T04:26:26Z") },
    { applyUrl: "https://app.mokahr.com/campus-recruitment/alpha/1001?locale=zh", createdAt: at("2026-11-12T13:03:52Z") },
    { applyUrl: null, createdAt: at("2026-11-12T13:00:00Z") },
  ]);
  assert.equal(recorded.get("host:acme.jobs.feishu.cn"), at("2026-11-13T04:27:07Z").getTime());
  // The form, touched seconds before the 投递 was recorded: sent.
  assert.equal(draftWasSent("https://acme.jobs.feishu.cn/experienced/resume/123456789", at("2026-11-13T04:26:25Z"), recorded), true);
  // Still saving while the success page settled: sent.
  assert.equal(draftWasSent("https://acme.jobs.feishu.cn/experienced/resume/987", new Date(at("2026-11-13T04:27:07Z").getTime() + DRAFT_SENT_GRACE_MS - 1000), recorded), true);
  // Touched an hour after the last 投递 there: another form, not sent.
  assert.equal(draftWasSent("https://acme.jobs.feishu.cn/experienced/resume/555", at("2026-11-13T05:30:00Z"), recorded), false);
  // Same Moka tenant on another route: sent. Another Moka company: not.
  assert.equal(draftWasSent("https://app.mokahr.com/campus_apply/alpha/1001#/candidateHome", at("2026-11-12T13:00:00Z"), recorded), true);
  assert.equal(draftWasSent("https://app.mokahr.com/campus-recruitment/beta/2002", at("2026-11-12T13:00:00Z"), recorded), false);
  // An employer nobody applied to.
  assert.equal(draftWasSent("https://forms.example.com/f/1", at("2026-11-12T13:00:00Z"), recorded), false);
});

test("a referral code follows the employer, not the shared recruiting host", () => {
  const { matchReferralCodeForPage } = loadTs("src/lib/referral-vault.ts");
  const { employerKeyOfUrl } = loadTs("src/lib/employer-key.ts");
  // Every Moka company lives on app.mokahr.com: the path slug is the employer.
  assert.equal(employerKeyOfUrl("https://app.mokahr.com/campus-recruitment/alpha/1001#/job/x"), "moka:alpha");
  assert.equal(employerKeyOfUrl("https://app.mokahr.com/campus_apply/beta/2002#/candidateHome"), "moka:beta");
  assert.equal(employerKeyOfUrl("https://app.mokahr.com/m/apply/alpha/1001"), "moka:alpha");
  assert.equal(employerKeyOfUrl("https://app.mokahr.com/"), null);
  assert.equal(employerKeyOfUrl("https://alpha.zhiye.com/campus/jobs"), "host:alpha.zhiye.com");
  assert.equal(employerKeyOfUrl("https://zhiye.com/"), null);
  assert.equal(employerKeyOfUrl("https://wecruit.hotjob.cn/SU0123456789abcdef0123/pb/index.html"), "dayee:0123456789abcdef0123");
  assert.equal(employerKeyOfUrl("not a url"), null);
  // Job boards and form builders carry every company's jobs on one host.
  assert.equal(employerKeyOfUrl("https://www.nowcoder.com/discuss/123"), null);
  assert.equal(employerKeyOfUrl("https://xiaoyuan.zhaopin.com/job/CC1"), null);
  assert.equal(employerKeyOfUrl("https://alidocs.dingtalk.com/notable/share/form/x"), null);
  assert.equal(employerKeyOfUrl("https://acme.jobs.feishu.cn/campus"), "host:acme.jobs.feishu.cn");
  assert.equal(employerKeyOfUrl("javascript:alert(1)"), null);

  const codes = [
    { company: "阿尔法科技", code: "ALPHA01", url: "https://app.mokahr.com/campus-recruitment/alpha/1001" },
    { company: "伽马机器人", code: "GAMMA01", url: "https://gamma.jobs.feishu.cn/campus" },
  ];
  // Same host, another company: nothing (this used to hand over ALPHA01).
  assert.equal(matchReferralCodeForPage(codes, { url: "https://app.mokahr.com/campus-recruitment/beta/2002#/job/1" }), null);
  // The saved company's own form, on another route of the same tenant.
  assert.equal(matchReferralCodeForPage(codes, { url: "https://app.mokahr.com/campus_apply/alpha/1001#/candidateHome" })?.code, "ALPHA01");
  assert.equal(matchReferralCodeForPage(codes, { url: "https://gamma.jobs.feishu.cn/campus/position/77/detail" })?.code, "GAMMA01");
  assert.equal(matchReferralCodeForPage(codes, { url: "https://delta.jobs.feishu.cn/campus/position/77/detail" }), null);
  // A code saved from a 牛客 post is not every 牛客 form's code.
  const fromBoard = [{ company: "欧米伽", code: "OMEGA1", url: "https://www.nowcoder.com/discuss/123" }];
  assert.equal(matchReferralCodeForPage(fromBoard, { url: "https://www.nowcoder.com/apply/other-company/9" }), null);
  // A company name only in the query string is not that company's site.
  const byName = [{ company: "百度", code: "BD01" }];
  assert.equal(matchReferralCodeForPage(byName, { url: "https://app.mokahr.com/campus-recruitment/beta/2002?from=baidu.com" }), null);
  assert.equal(matchReferralCodeForPage(byName, { url: "https://talent.baidu.com/jobs/list" })?.code, "BD01");
  // The bound job's company still matches by name.
  assert.equal(matchReferralCodeForPage(byName, { url: "https://app.mokahr.com/campus-recruitment/x/1", companyName: "百度" })?.code, "BD01");
});

test("LAN sync answers only peers on the local network", () => {
  const { isPrivatePeerAddress } = require("../electron/lan-sync-crypto");
  for (const ok of ["192.168.1.20", "10.0.0.5", "172.20.3.4", "127.0.0.1", "::ffff:192.168.1.20", "::1", "fe80::1%en0", "fd12:3456::1", "169.254.10.1"]) {
    assert.equal(isPrivatePeerAddress(ok), true, ok);
  }
  for (const bad of ["8.8.8.8", "::ffff:8.8.8.8", "2408:8207::1", "100.64.1.2", "", null, undefined, "not-an-ip"]) {
    assert.equal(isPrivatePeerAddress(bad), false, String(bad));
  }
  const lanSync = fs.readFileSync(path.join(__dirname, "../electron/lan-sync.js"), "utf8");
  assert.match(lanSync, /isPrivatePeerAddress\(req\.socket\?\.remoteAddress\)/);
});

test("only the newest automatic backups are kept; other folders are never touched", async () => {
  const { pruneAutomaticBackups, listAutomaticBackups, KEEP_BACKUPS } = require("../electron/data-backup.cjs");
  assert.equal(KEEP_BACKUPS, 8);
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "cp-backups-"));
  try {
    const names = [];
    for (let day = 1; day <= 12; day += 1) {
      const name = `2026-11-${String(day).padStart(2, "0")}T10-00-00-000Z-${String(day).padStart(6, "a")}`;
      fs.mkdirSync(path.join(root, name));
      fs.writeFileSync(path.join(root, name, day % 2 ? "manifest.json" : "local.db"), "{}");
      names.push(name);
    }
    // Not ours: a hand-made folder, a matching name with nothing inside, a file.
    fs.mkdirSync(path.join(root, "公司合并前备份"));
    fs.writeFileSync(path.join(root, "公司合并前备份", "local.db"), "x");
    fs.mkdirSync(path.join(root, "2026-10-01T10-00-00-000Z-ffffff"));
    fs.writeFileSync(path.join(root, "2026-10-01T10-00-00-000Z-eeeeee"), "file");
    assert.equal(listAutomaticBackups(root).length, 12);

    const removedArgs = [];
    const removed = await pruneAutomaticBackups(root, async (dir) => {
      removedArgs.push(path.basename(dir));
      fs.rmSync(dir, { recursive: true, force: true });
    });
    assert.deepEqual(removedArgs, names.slice(0, 4));
    assert.equal(removed.length, 4);
    assert.deepEqual(listAutomaticBackups(root).map((dir) => path.basename(dir)), names.slice(4));
    assert.ok(fs.existsSync(path.join(root, "公司合并前备份", "local.db")));
    assert.ok(fs.existsSync(path.join(root, "2026-10-01T10-00-00-000Z-ffffff")));
    assert.ok(fs.existsSync(path.join(root, "2026-10-01T10-00-00-000Z-eeeeee")));

    // A failed move leaves the folder and keeps going; nothing to do is nothing done.
    const failing = await pruneAutomaticBackups(root, async () => { throw new Error("trash unavailable"); }, 6);
    assert.equal(failing.length, 0);
    assert.equal(listAutomaticBackups(root).length, 8);
    assert.deepEqual(await pruneAutomaticBackups(path.join(root, "missing"), async () => {}), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
  const main = fs.readFileSync(path.join(__dirname, "../electron/main.js"), "utf8");
  assert.match(main, /shell\.trashItem\(dir\)/);
  assert.match(main, /void pruneOldBackups\(userDataDir\)/);
});
