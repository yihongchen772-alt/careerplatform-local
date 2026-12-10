// v3.2.1: 从备份恢复 says which 档案 it wipes and whose data comes in; someone
// else's backup over one's own 主档案 waits for a tick; passwords sealed on
// another computer are dealt with. Every name, number and key here is made up.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const ts = require("typescript");

function loadTs(relPath) {
  const { outputText } = ts.transpileModule(fs.readFileSync(path.join(__dirname, "..", relPath), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 },
  });
  const mod = { exports: {} };
  new Function("module", "exports", "require", outputText)(mod, mod.exports, require);
  return mod.exports;
}
const read = (rel) => fs.readFileSync(path.join(__dirname, "..", rel), "utf8");
const guard = loadTs("src/lib/restore-guard.ts");

test("v3.2.1 restore: a backup's owner is read from the User row, placeholders aside", () => {
  assert.deepEqual(guard.personOf({ name: " 示例同学 ", phone: "+86 138-0000-0009", contactEmail: "Someone@Example.invalid" }), {
    name: "示例同学",
    phone: "13800000009",
    email: "someone@example.invalid",
  });
  assert.deepEqual(guard.personOf({ name: "我", email: "me@local", phone: "", contactEmail: "not-an-email" }), { name: null, phone: null, email: null });
  assert.deepEqual(guard.personOf(undefined), { name: null, phone: null, email: null });
  assert.equal(guard.personLabel({ name: null, phone: "13800000009", email: null }), "手机尾号 0009");
});

test("v3.2.1 restore: the same phone or name is the same person; nothing said is unknown", () => {
  const p = (name, phone, email = null) => ({ name, phone, email });
  assert.equal(guard.samePerson(p("示例同学", "13800000009"), p("Shili", "13800000009")), true, "same number, name written otherwise");
  assert.equal(guard.samePerson(p("示例同学", "13800000009"), p("示 例同学", "13800000001")), true, "same name after a change of number");
  assert.equal(guard.samePerson(p("示例同学", "13800000009"), p("另一位", "13800000001")), false);
  assert.equal(guard.samePerson(p(null, "13800000009"), p(null, "13800000001")), false);
  assert.equal(guard.samePerson(p("示例同学", null), p(null, "13800000001")), null);
  assert.equal(guard.holdingsSummary({ applications: 12, positions: 0, resumes: 2, events: 0 }), "投递 12 条、简历 2 份");
  assert.equal(guard.holdingsSummary({ applications: 0, positions: 0, resumes: 0, events: 0 }), "");
});

test("v3.2.1 restore: someone else's backup over one's own 主档案 is stopped until ticked", () => {
  const partner = { name: "示例同学", phone: "13800000009", email: null };
  const me = { name: "示例本人", phone: "13800000001", email: null };
  const onMain = guard.restoreGuard({ backup: partner, current: me, currentSummary: "投递 12 条", isMainProfile: true, profileName: "我的档案" });
  assert.equal(onMain.level, "danger");
  assert.equal(onMain.target, "主档案「我的档案」");
  assert.match(onMain.message, /「示例同学」的备份[\s\S]*自己的主档案「我的档案」[\s\S]*「示例本人」，投递 12 条[\s\S]*切换档案/);
  assert.match(onMain.ackLabel, /清空主档案，换成「示例同学」/);

  const intoPartners = guard.restoreGuard({ backup: partner, current: { name: null, phone: null, email: null }, currentSummary: "", isMainProfile: false, profileName: "女朋友" });
  assert.equal(intoPartners.level, "safe");
  assert.equal(intoPartners.ackLabel, null);
  assert.equal(intoPartners.target, "档案「女朋友」");
  assert.match(intoPartners.message, /现在是空的，恢复后就是「示例同学」的数据/);

  const again = guard.restoreGuard({ backup: partner, current: partner, currentSummary: "投递 3 条", isMainProfile: false, profileName: "女朋友" });
  assert.equal(again.level, "note");
  assert.equal(again.ackLabel, null);

  const wrongWay = guard.restoreGuard({ backup: me, current: partner, currentSummary: "投递 3 条", isMainProfile: false, profileName: "女朋友" });
  assert.equal(wrongWay.level, "danger", "one's own backup over the partner's 档案 is a slip too");
  assert.match(wrongWay.ackLabel, /用「示例本人」的数据覆盖/);

  const unknown = guard.restoreGuard({ backup: { name: null, phone: null, email: null }, current: me, currentSummary: "投递 12 条", isMainProfile: true, profileName: null });
  assert.equal(unknown.level, "note");
  assert.equal(unknown.target, "当前档案");
});

test("v3.2.1 restore: keys sealed on another computer are left out; other passwords are flagged", () => {
  const opens = (sealed) => sealed.startsWith("here:");
  const tables = new Map([
    ["user", [{ id: "local-user", defaultAiProvider: "kimi", agentAiProvider: "kimi", agentAiModel: "kimi-k2", smtpPasswordEncrypted: "there:1", webdavPasswordEncrypted: null }]],
    ["aiKey", [
      { id: "k1", provider: "kimi", apiKeyEncrypted: "there:abc" },
      { id: "k2", provider: "deepseek", apiKeyEncrypted: "here:def" },
    ]],
    ["mailAccount", [{ id: "m1", passwordEncrypted: "there:x" }, { id: "m2", passwordEncrypted: "here:y" }]],
  ]);
  const result = guard.settleSealedSecrets(tables, opens);
  assert.deepEqual(result, { aiKeysDropped: ["kimi"], mailUnreadable: 1, otherUnreadable: ["「邮件提醒」的发信密码"] });
  assert.deepEqual(tables.get("aiKey").map((row) => row.id), ["k2"]);
  const user = tables.get("user")[0];
  assert.equal(user.defaultAiProvider, null);
  assert.equal(user.agentAiProvider, null);
  assert.equal(user.agentAiModel, null);
  assert.equal(tables.get("mailAccount").length, 2, "mailbox settings stay; only the 授权码 is typed again");

  const sameComputer = new Map([["user", [{ id: "u", defaultAiProvider: "deepseek" }]], ["aiKey", [{ id: "k", provider: "deepseek", apiKeyEncrypted: "here:1" }]]]);
  assert.deepEqual(guard.settleSealedSecrets(sameComputer, opens), { aiKeysDropped: [], mailUnreadable: 0, otherUnreadable: [] });
  assert.equal(sameComputer.get("user")[0].defaultAiProvider, "deepseek");
});

test("v3.2.1 restore: both restore dialogs show the guard and wait for the tick; restore settles sealed keys", () => {
  for (const file of ["src/components/settings/backup-card.tsx", "src/components/settings/lan-sync-card.tsx"]) {
    const source = read(file);
    assert.match(source, /<RestoreGuardNotice guard=\{guard\}/, file);
    assert.match(source, /disabled=\{importing \|\| \(!!guard\?\.ackLabel && !acknowledged\)\}/, file);
    assert.match(source, /await settleRestoreSecrets\(res\.data, profile\)/, file);
    assert.match(source, /setAcknowledged\(false\);\s*setPending\(/, `${file}: a new backup starts unticked`);
  }
  const actions = read("src/lib/actions/backup.ts");
  assert.match(actions, /const sealed = settleSealedSecrets\(cleaned,/);
  assert.match(actions, /return \{ restored, skipped, filesMigrated, filesFailed, \.\.\.sealed \}/);
  assert.match(actions, /owner: personOf\(data\.user\?\.\[0\]\)/);
  // AI Key from the 主档案 replace the dropped ones only in a second 档案.
  assert.match(read("src/components/settings/restore-guard-notice.tsx"), /profile && !profile\.isDefault && window\.desktopProfiles\?\.syncAiKeys/);
});
