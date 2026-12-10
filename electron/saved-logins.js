const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// 网申浏览器 saved passwords. Each 网申 site wants its own account, and a
// 秋招 season means dozens of them; like Chrome, the browser offers to keep
// them and fills them in next time.
//
// Kept out of the database on purpose: not in JSON backups, not reachable
// from the Next server. Encrypted at rest (AES-256-GCM) with a key derived
// from the same per-install .secret the App already uses for AI keys and
// mailbox passwords — the OS keychain was not used because an ad-hoc signed
// update would make macOS ask for it again after every update.

/**
 * Which account store a page belongs to. Usually the origin; on shared
 * recruiting hosts (Moka, hotjob…) one host serves many companies, each with
 * its own accounts, so the company's part of the address is included.
 */
function loginRealm(rawUrl) {
  let url;
  try {
    url = new URL(rawUrl);
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const segments = url.pathname.split("/").filter(Boolean);
  if (/(^|\.)mokahr\.com$/i.test(url.hostname)) {
    const at = segments.findIndex((segment) => /^(?:campus-recruitment|social-recruitment|recommendation-apply|campus_apply|apply)$/i.test(segment));
    if (at >= 0 && segments[at + 1]) return `${url.origin}/${segments[at + 1].toLowerCase()}`;
  }
  if (
    (/(^|\.)(hotjob\.cn|dayee\.com)$/i.test(url.hostname) || /\/(?:pb|wecruit)\//i.test(url.pathname)) &&
    segments[0] &&
    /^SU[0-9a-z]{6,}$/i.test(segments[0])
  ) {
    return `${url.origin}/${segments[0]}`;
  }
  const tenant = [...url.searchParams].filter(([key]) => /^(?:company|companyId|tenant|tenantId|orgId|orgid)$/i.test(key)).sort(([a], [b]) => a.localeCompare(b));
  if (tenant.length && /(?:mokahr|beisen|zhiye|hotjob|zhaopin|nowcoder|51job|liepin)\./i.test(url.hostname)) return `${url.origin}?${new URLSearchParams(tenant)}`;
  return url.origin;
}

// A tab's landing: the sites it reached right after opening. Redirects (a short
// link, then the ATS) land within seconds; anything later was somebody's choice.
const LANDING_WINDOW_MS = 15_000;
function noteLanding(landing, rawUrl, now = Date.now()) {
  const realm = loginRealm(rawUrl);
  if (!landing) return { at: now, sites: realm ? [realm] : [] };
  if (realm && now - landing.at < LANDING_WINDOW_MS && !landing.sites.includes(realm)) landing.sites.push(realm);
  return landing;
}

/**
 * Whether a JD taken from the opener still describes what this tab is doing:
 * a page in view (or the form last sent) must be on the opener's site or where
 * the tab landed. Elsewhere it is another company's, so no JD beats a wrong one.
 * A page whose realm can't be told (about:blank) says nothing either way.
 */
function inheritedJdFits(jdUrl, landing, pageUrls) {
  const allowed = new Set([loginRealm(jdUrl), ...(landing?.sites || [])].filter(Boolean));
  const seen = pageUrls.map(loginRealm).filter(Boolean);
  return !seen.length || seen.some((realm) => allowed.has(realm));
}

// Recruiting platforms that serve many companies, each on its own subdomain or
// path (starsea.zhiye.com, yunfan.zhiye.com …). Applicants sign up at each
// company with the same phone and usually the same password, so an account kept
// for one company is offered — never sent anywhere else — at another company on
// the same platform. Only these: an ordinary domain's subdomains may belong to
// different owners (xx.github.io), and nothing is shared across them.
const SHARED_PLATFORMS = ["zhiye.com", "beisen.com", "italent.cn", "mokahr.com", "hotjob.cn", "dayee.com", "feishu.cn", "zhaopin.com", "zhipin.com", "liepin.com", "51job.com", "lagou.com", "nowcoder.com", "shixiseng.com", "wintalent.cn"];

function originOf(realm) {
  try {
    return new URL(String(realm || "").replace(/\?.*$/, "")).origin;
  } catch {
    return null;
  }
}

/** 「zhiye.com」 for any company's 北森 site; null for a site on no shared platform. */
function loginPlatform(realm) {
  let host;
  try {
    host = new URL(String(realm || "").replace(/\?.*$/, "")).hostname.toLowerCase();
  } catch {
    return null;
  }
  return SHARED_PLATFORMS.find((platform) => host === platform || host.endsWith(`.${platform}`)) || null;
}

/** Another company's part of the same site, or of the same recruiting platform. */
function sameAccountSpace(a, b) {
  if (!a || !b || a === b) return false;
  const origin = originOf(a);
  if (origin && origin === originOf(b)) return true;
  const platform = loginPlatform(a);
  return !!platform && platform === loginPlatform(b);
}

/** What a typed login name is: a phone number, an email address, or some other account name. */
function loginIdKind(value) {
  const text = String(value || "").trim();
  if (!text || text.length > 80 || /\s/.test(text.replace(/^\+86\s+/, ""))) return null;
  if (/^(?:\+?86[-\s]?)?1[3-9]\d{9}$/.test(text.replace(/[-\s]/g, ""))) return "phone";
  if (/^[^\s@]+@[^\s@]+\.[a-z]{2,}$/i.test(text)) return "email";
  return text.length >= 3 ? "account" : null;
}

/** 「app.mokahr.com/bytedance」 — how a realm is shown to the applicant. */
function realmLabel(realm) {
  return String(realm || "").replace(/^https?:\/\//i, "");
}

function createLoginStore({ dir }) {
  const file = path.join(dir, "saved-logins.json");
  let key = null;
  function cipherKey() {
    if (key) return key;
    const secret = fs.readFileSync(path.join(dir, ".secret"), "utf8").trim();
    if (!secret) throw new Error("missing secret");
    key = crypto.scryptSync(secret, "careerplatform-saved-logins", 32);
    return key;
  }
  function seal(text) {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv("aes-256-gcm", cipherKey(), iv);
    const body = Buffer.concat([cipher.update(String(text), "utf8"), cipher.final()]);
    return `${iv.toString("hex")}:${cipher.getAuthTag().toString("hex")}:${body.toString("hex")}`;
  }
  function open(sealed) {
    const [iv, tag, body] = String(sealed || "").split(":");
    if (!iv || !tag || !body) return null;
    try {
      const decipher = crypto.createDecipheriv("aes-256-gcm", cipherKey(), Buffer.from(iv, "hex"));
      decipher.setAuthTag(Buffer.from(tag, "hex"));
      return Buffer.concat([decipher.update(Buffer.from(body, "hex")), decipher.final()]).toString("utf8");
    } catch {
      return null;
    }
  }
  function read() {
    try {
      const data = JSON.parse(fs.readFileSync(file, "utf8"));
      return {
        logins: Array.isArray(data.logins) ? data.logins.filter((login) => login && typeof login.id === "string" && typeof login.realm === "string") : [],
        never: Array.isArray(data.never) ? data.never.filter((value) => typeof value === "string") : [],
        ids: Array.isArray(data.ids) ? data.ids.filter((entry) => entry && typeof entry.id === "string" && typeof entry.realm === "string" && typeof entry.value === "string") : [],
        idsOff: data.idsOff === true,
      };
    } catch {
      return { logins: [], never: [], ids: [], idsOff: false };
    }
  }
  function write(data) {
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ version: 1, logins: data.logins, never: data.never, ids: data.ids || [], idsOff: data.idsOff === true }), { mode: 0o600 });
    fs.renameSync(tmp, file);
  }
  const shownId = (entry) => ({ id: entry.id, realm: entry.realm, site: realmLabel(entry.realm), value: entry.value, kind: entry.kind, lastUsedAt: entry.lastUsedAt || entry.createdAt || null });
  const MAX_IDS = 300;
  const visible = (login) => ({ id: login.id, realm: login.realm, site: realmLabel(login.realm), username: login.username, createdAt: login.createdAt, updatedAt: login.updatedAt, lastUsedAt: login.lastUsedAt || null });

  return {
    /** Accounts for exactly this site. */
    forRealm(realm) {
      return read().logins.filter((login) => login.realm === realm).map(visible);
    },
    /** Accounts kept for another company on the same host or the same recruiting platform. */
    nearby(realm) {
      return read().logins.filter((login) => sameAccountSpace(realm, login.realm)).sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0)).map(visible);
    },
    /** The same account and password already kept for another company on this platform. */
    keptNearby(realm, username, password) {
      return read().logins.some((login) => sameAccountSpace(realm, login.realm) && login.username === username && open(login.password) === password);
    },
    /**
     * The one account to fill at a company of a platform where none is kept yet:
     * every account kept on the platform is the same name and password. Two
     * different ones and the applicant picks from the key icon.
     */
    onlyNearby(realm) {
      const found = new Map();
      for (const login of read().logins) {
        if (!sameAccountSpace(realm, login.realm)) continue;
        const password = open(login.password);
        if (password === null) continue;
        const key = `${login.username}\u0000${password}`;
        const previous = found.get(key);
        if (!previous || (login.lastUsedAt || 0) > (previous.lastUsedAt || 0)) found.set(key, { ...visible(login), password });
      }
      return found.size === 1 ? [...found.values()][0] : null;
    },
    list() {
      return read().logins.map(visible).sort((a, b) => a.site.localeCompare(b.site) || a.username.localeCompare(b.username));
    },
    get(id) {
      const login = read().logins.find((entry) => entry.id === id);
      if (!login) return null;
      const password = open(login.password);
      return password === null ? null : { ...visible(login), password };
    },
    /** Is this exact account (with this password) already kept? */
    status(realm, username, password) {
      const login = read().logins.find((entry) => entry.realm === realm && entry.username === username);
      if (!login) return "new";
      return open(login.password) === password ? "same" : "changed";
    },
    save(realm, username, password) {
      const data = read();
      const now = Date.now();
      const existing = data.logins.find((entry) => entry.realm === realm && entry.username === username);
      if (existing) {
        existing.password = seal(password);
        existing.updatedAt = now;
        existing.lastUsedAt = now;
      } else {
        data.logins.push({ id: crypto.randomUUID(), realm, username, password: seal(password), createdAt: now, updatedAt: now, lastUsedAt: now });
      }
      write(data);
      return existing ? existing.id : data.logins[data.logins.length - 1].id;
    },
    touch(id) {
      const data = read();
      const login = data.logins.find((entry) => entry.id === id);
      if (!login) return;
      login.lastUsedAt = Date.now();
      write(data);
    },
    remove(id) {
      const data = read();
      const before = data.logins.length;
      data.logins = data.logins.filter((entry) => entry.id !== id);
      if (data.logins.length !== before) write(data);
      return data.logins.length !== before;
    },
    isNever(realm) {
      return read().never.includes(realm);
    },
    addNever(realm) {
      const data = read();
      if (!data.never.includes(realm)) data.never.push(realm);
      write(data);
    },
    neverList() {
      return read().never.map((realm) => ({ realm, site: realmLabel(realm) }));
    },
    // ---- 手机号 / 邮箱 typed to log in (or to get a 验证码), kept to fill next time ----
    idsEnabled() {
      return !read().idsOff;
    },
    setIdsEnabled(enabled) {
      const data = read();
      data.idsOff = !enabled;
      write(data);
    },
    rememberId(realm, rawValue) {
      const value = String(rawValue || "").trim().replace(/^\+86[-\s]?(?=1\d{10}$)/, "");
      const kind = loginIdKind(value);
      if (!realm || !kind) return null;
      const data = read();
      if (data.idsOff || data.never.includes(realm)) return null;
      const now = Date.now();
      const existing = data.ids.find((entry) => entry.realm === realm && entry.value === value);
      if (existing) existing.lastUsedAt = now;
      else data.ids.push({ id: crypto.randomUUID(), realm, value, kind, createdAt: now, lastUsedAt: now });
      data.ids = data.ids.sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0)).slice(0, MAX_IDS);
      write(data);
      return kind;
    },
    /**
     * What to put in a login box asking for `want` (phone / email / account = either):
     * the last one used at this very site, else at another company of the same platform.
     */
    idFor(realm, want) {
      const data = read();
      if (data.idsOff || data.never.includes(realm)) return null;
      const fits = (entry) => (want === "account" ? true : entry.kind === want);
      const recent = (list) => list.filter(fits).sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0))[0] || null;
      const here = recent(data.ids.filter((entry) => entry.realm === realm));
      if (here) return { ...shownId(here), from: "site" };
      const near = recent(data.ids.filter((entry) => sameAccountSpace(realm, entry.realm)));
      return near ? { ...shownId(near), from: "platform" } : null;
    },
    idList() {
      return read().ids.sort((a, b) => (b.lastUsedAt || 0) - (a.lastUsedAt || 0)).map(shownId);
    },
    removeId(id) {
      const data = read();
      const before = data.ids.length;
      data.ids = data.ids.filter((entry) => entry.id !== id);
      if (data.ids.length !== before) write(data);
      return data.ids.length !== before;
    },
    removeNever(realm) {
      const data = read();
      data.never = data.never.filter((value) => value !== realm);
      write(data);
    },
  };
}

module.exports = { createLoginStore, loginRealm, realmLabel, noteLanding, inheritedJdFits, loginPlatform, loginIdKind, sameAccountSpace };
