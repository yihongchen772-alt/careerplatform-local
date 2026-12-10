/**
 * 从备份恢复 wipes the active 档案 and puts the backup in its place. These
 * helpers say whose data a backup holds and whether restoring it here looks
 * like a slip — a partner's backup restored while still on one's own 主档案
 * would wipe one's own records — and handle the passwords a backup carries,
 * which were sealed with the other computer's key and cannot be opened here.
 */

export type BackupPerson = { name: string | null; phone: string | null; email: string | null };

const PLACEHOLDER_NAMES = new Set(["我", "me@local"]);

/** Who a User row (from a backup or this database) says they are. */
export function personOf(row: unknown): BackupPerson {
  const user = row && typeof row === "object" ? (row as Record<string, unknown>) : {};
  const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
  const name = text(user.name);
  const phone = text(user.phone).replace(/\D/g, "").replace(/^86(?=1\d{10}$)/, "");
  const email = text(user.contactEmail).toLowerCase();
  return {
    name: name && !PLACEHOLDER_NAMES.has(name) ? name.slice(0, 40) : null,
    phone: phone.length >= 7 ? phone : null,
    email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : null,
  };
}

const plain = (value: string) => value.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

/**
 * true or false when the two can be told apart; null when they have not said
 * who they are. The same phone or email is the same person whatever the name
 * is written as; the same name is too, after a change of number.
 */
export function samePerson(a: BackupPerson, b: BackupPerson): boolean | null {
  if (a.phone && b.phone && a.phone === b.phone) return true;
  if (a.email && b.email && a.email === b.email) return true;
  if (a.name && b.name) return plain(a.name) === plain(b.name);
  if ((a.phone && b.phone) || (a.email && b.email)) return false;
  return null;
}

export function personLabel(person: BackupPerson): string | null {
  return person.name ?? (person.phone ? `手机尾号 ${person.phone.slice(-4)}` : person.email);
}

/** 「投递 12 条、候选岗位 3 个」: what the active 档案 holds now; empty when nothing. */
export function holdingsSummary(counts: { applications: number; positions: number; resumes: number; events: number }): string {
  return [
    counts.applications > 0 && `投递 ${counts.applications} 条`,
    counts.positions > 0 && `候选岗位 ${counts.positions} 个`,
    counts.resumes > 0 && `简历 ${counts.resumes} 份`,
    counts.events > 0 && `日历事项 ${counts.events} 条`,
  ].filter(Boolean).join("、");
}

export type RestoreGuard = {
  /** safe: the 档案 is empty; note: replacing like for like; danger: someone else's data over this one's. */
  level: "safe" | "note" | "danger";
  target: string;
  owner: string | null;
  message: string;
  /** Set when the restore waits for an explicit tick. */
  ackLabel: string | null;
};

export function restoreGuard(input: {
  backup: BackupPerson;
  current: BackupPerson;
  currentSummary: string;
  isMainProfile: boolean;
  profileName: string | null;
}): RestoreGuard {
  const owner = personLabel(input.backup);
  const mine = personLabel(input.current);
  const target = !input.profileName ? "当前档案" : input.isMainProfile ? `主档案「${input.profileName}」` : `档案「${input.profileName}」`;
  if (!input.currentSummary) {
    return { level: "safe", target, owner, ackLabel: null, message: `${target}现在是空的，恢复后就是${owner ? `「${owner}」` : "备份里"}的数据。` };
  }
  if (samePerson(input.backup, input.current) === false) {
    if (input.isMainProfile) {
      return {
        level: "danger",
        target,
        owner,
        ackLabel: `我确定要清空主档案，换成「${owner ?? "对方"}」的数据`,
        message: `这是「${owner ?? "另一个人"}」的备份，可你现在在自己的${target}里（${mine ? `「${mine}」，` : ""}${input.currentSummary}）。恢复会把这些全部清空、换成${owner ?? "对方"}的，无法撤销。要放进对方的档案，请先在侧边栏上方切换档案。`,
      };
    }
    return {
      level: "danger",
      target,
      owner,
      ackLabel: `我确定要用「${owner ?? "备份里"}」的数据覆盖这个档案`,
      message: `${target}里现在是「${mine ?? "另一个人"}」的数据（${input.currentSummary}），恢复会全部换成${owner ? `「${owner}」` : "备份里"}的，无法撤销。`,
    };
  }
  return { level: "note", target, owner, ackLabel: null, message: `恢复会用这个备份替换${target}里现有的数据（${input.currentSummary}），无法撤销。` };
}

export type UnreadableSecrets = {
  /** AI 服务 whose key was left out of the restore. */
  aiKeysDropped: string[];
  /** 收件箱扫描 accounts whose 授权码 must be typed again. */
  mailUnreadable: number;
  /** Other settings whose password must be typed again. */
  otherUnreadable: string[];
};

/**
 * The backup's passwords were sealed with the key of the computer that made
 * it. Keys this computer cannot open are left out (they would only fail when
 * used) and the 档案's AI choice falls back with them; mailbox and other
 * passwords stay, flagged, since their addresses and settings are still right.
 */
export function settleSealedSecrets(tables: Map<string, Record<string, unknown>[]>, canOpen: (sealed: string) => boolean): UnreadableSecrets {
  const sealedHere = (value: unknown) => typeof value !== "string" || !value || canOpen(value);
  const keys = tables.get("aiKey") ?? [];
  const aiKeysDropped = keys.filter((row) => !sealedHere(row.apiKeyEncrypted)).map((row) => String(row.provider ?? "")).filter(Boolean);
  if (aiKeysDropped.length) {
    tables.set("aiKey", keys.filter((row) => sealedHere(row.apiKeyEncrypted)));
    for (const user of tables.get("user") ?? []) {
      if (aiKeysDropped.includes(String(user.defaultAiProvider ?? ""))) user.defaultAiProvider = null;
      if (aiKeysDropped.includes(String(user.agentAiProvider ?? ""))) {
        user.agentAiProvider = null;
        user.agentAiModel = null;
      }
    }
  }
  const mailUnreadable = (tables.get("mailAccount") ?? []).filter((row) => !sealedHere(row.passwordEncrypted)).length;
  const otherUnreadable: string[] = [];
  for (const user of tables.get("user") ?? []) {
    if (!sealedHere(user.smtpPasswordEncrypted)) otherUnreadable.push("「邮件提醒」的发信密码");
    if (!sealedHere(user.webdavPasswordEncrypted)) otherUnreadable.push("「自动备份」的 WebDAV 密码");
  }
  return { aiKeysDropped, mailUnreadable, otherUnreadable };
}
