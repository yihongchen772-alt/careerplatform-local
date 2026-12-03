const fs = require("node:fs");
const { DatabaseSync } = require("node:sqlite");

const INTERN_TITLE_RE =
  /实习|见习|暑期(?:项目|青训|训练营|生|岗)|(?<![a-z0-9])(?:summer|winter|spring|fall|autumn|research|software|product|data|ai|ml|student|graduate)?[\s_-]*intern(?:ship|s)?(?![a-z0-9])|(?<![a-z0-9])co-?op(?![a-z0-9])/i;
const INTERN_URL_RE = /shixiseng\.com|(?:^|[/?&#=_-])(?:intern|internship|interns|shixi)(?:$|[/?&#=_-])/i;
const SPRING_RE = /春招|春季(?:校招|校园招聘|补录|招聘|提前批)|(?<![a-z0-9])spring[\s_-]*(?:campus|grad|recruit)/i;
const SOCIAL_RE = /社招|社会招聘|(?<![a-z0-9])(?:experienced|lateral)[\s_-]*hire(?![a-z0-9])/i;
const CAMPUS_RE =
  /秋招|秋季(?:校招|校园招聘|补录|招聘|提前批)|提前批|正式批|校招|校园招聘|应届|管培生|管理培训生|人才计划|20\d{2}届|(?<![a-z0-9])(?:campus|new[\s_-]*grad)/i;
const JD_INTERN_NOISE_RE =
  /(?:有|具备|具有|拥有|含|熟悉|至少|优先|要求|需要|提供|出具|开具|可提前|提前|曾有|相关|大厂|名企|企业|一段以上|半年以上)?[^\n。；;，,]{0,12}实习(?:经历|经验|背景|证明|期|机会)|(?:毕业前|入职前)(?:可|能)?(?:提前)?实习/g;
const JD_INTERN_STRONG_RE =
  /(?:招聘|职位|岗位|工作)(?:类型|性质|类别)\s*[:：]\s*(?:[^\n]{0,8})?实习|(?:招聘|面向)(?:对象|人群)\s*[:：]\s*(?:[^\n]{0,16})?实习生|暑期实习|日常实习|寒假实习|转正实习|留用实习|实习生招聘|实习岗位|(?:每周(?:出勤|到岗|实习)|实习时长|连续实习|至少实习)\s*(?:不低于|不少于|满)?\s*[2-6]\s*(?:天|个月|周)|(?:日薪|实习薪资|实习补贴)\s*[:：]?\s*\d{2,4}\s*(?:元)?\s*\/\s*天|(?<![a-z0-9])(?:summer|winter|student)?\s*internship\s*(?:program|position|role|opportunity)(?![a-z0-9])/i;

function normalizeStoredTrack(raw) {
  if (!raw || typeof raw !== "string") return null;
  const v = raw.trim();
  if (!v) return null;
  if (v === "校招") return "秋招";
  if (v === "秋招" || v === "实习" || v === "春招" || v === "社招") return v;
  if (/实习|intern/i.test(v)) return "实习";
  if (/春招|春季/.test(v)) return "春招";
  if (/社招|社会招聘/.test(v)) return "社招";
  if (/秋招|校招|校园招聘|提前批|补录|人才计划|应届/.test(v)) return "秋招";
  return null;
}

function classifyTrackRow({ explicit, title, url, source, batch, jdText }) {
  const known = normalizeStoredTrack(explicit);
  if (known) return known;
  const primary = `${title || ""}`.trim();
  if (INTERN_TITLE_RE.test(primary)) return "实习";
  if (SPRING_RE.test(primary)) return "春招";
  if (SOCIAL_RE.test(primary) && !CAMPUS_RE.test(primary)) return "社招";
  if (CAMPUS_RE.test(primary)) return "秋招";

  const metaUrl = `${url || ""}`;
  const metaSrc = `${source || ""} ${batch || ""}`;
  if (INTERN_URL_RE.test(metaUrl) || /实习/.test(metaSrc)) return "实习";
  if (SPRING_RE.test(metaUrl) || /春招/.test(metaSrc)) return "春招";
  if (/campus[-_]?recruitment|school[-_]?recruitment|\/campus(?:\/|$|\?)|xiaozhao/i.test(metaUrl) || /秋招|校招/.test(metaSrc)) {
    return "秋招";
  }
  if (/\/social[-_]?recruitment\/|\/social\//i.test(metaUrl) || /社招/.test(metaSrc)) {
    return "社招";
  }

  if (jdText) {
    const cleaned = String(jdText).replace(JD_INTERN_NOISE_RE, " ");
    if (JD_INTERN_STRONG_RE.test(cleaned)) return "实习";
    if (/(?:招聘|职位)(?:类型|批次)\s*[:：]\s*春招|春季校园招聘|春招补录/.test(cleaned)) return "春招";
    if (/(?:招聘|职位)(?:类型|性质)\s*[:：]\s*社招/.test(cleaned)) return "社招";
  }
  return "秋招";
}

function columnSet(db, table) {
  return new Set(db.prepare(`PRAGMA table_info("${table}")`).all().map((c) => c.name));
}

function tableExists(db, table) {
  const row = db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = ?").get(table);
  return Boolean(row);
}

/**
 * Runtime SQLite schema + idempotent backfill safety net for v2.4.0 dual-track management.
 * Safe to invoke on every startup and every multi-profile switch; preserves all existing data
 * and never overwrites user-confirmed recruitmentType values.
 */
function ensureRecruitmentTrackSchema(dbFile) {
  if (!dbFile || !fs.existsSync(dbFile)) {
    return { addedColumns: [], backfilled: { position: 0, application: 0, jobLead: 0 } };
  }
  const db = new DatabaseSync(dbFile, { timeout: 5000 });
  const addedColumns = [];
  const backfilled = { position: 0, application: 0, jobLead: 0 };
  try {
    db.exec("PRAGMA busy_timeout = 5000");

    if (tableExists(db, "Position")) {
      const cols = columnSet(db, "Position");
      if (!cols.has("recruitmentType")) {
        db.exec('ALTER TABLE "Position" ADD COLUMN "recruitmentType" TEXT');
        addedColumns.push("Position.recruitmentType");
      }
      db.exec('CREATE INDEX IF NOT EXISTS "Position_userId_recruitmentType_idx" ON "Position"("userId", "recruitmentType")');
    }

    if (tableExists(db, "Application")) {
      const cols = columnSet(db, "Application");
      if (!cols.has("recruitmentType")) {
        db.exec('ALTER TABLE "Application" ADD COLUMN "recruitmentType" TEXT');
        addedColumns.push("Application.recruitmentType");
      }
      db.exec('CREATE INDEX IF NOT EXISTS "Application_userId_recruitmentType_idx" ON "Application"("userId", "recruitmentType")');
    }

    if (tableExists(db, "JobLead")) {
      const cols = columnSet(db, "JobLead");
      if (!cols.has("recruitmentType")) {
        db.exec('ALTER TABLE "JobLead" ADD COLUMN "recruitmentType" TEXT');
        addedColumns.push("JobLead.recruitmentType");
      }
      db.exec('CREATE INDEX IF NOT EXISTS "JobLead_userId_recruitmentType_idx" ON "JobLead"("userId", "recruitmentType")');
    }

    db.exec("BEGIN");
    try {
      if (tableExists(db, "Position")) {
        const rows = db.prepare('SELECT id, title, jdUrl, source, jdText FROM "Position" WHERE "recruitmentType" IS NULL OR TRIM("recruitmentType") = \'\'').all();
        const upd = db.prepare('UPDATE "Position" SET "recruitmentType" = ? WHERE id = ?');
        for (const r of rows) {
          const track = classifyTrackRow({ title: r.title, url: r.jdUrl, source: r.source, jdText: r.jdText });
          upd.run(track, r.id);
          backfilled.position++;
        }
      }

      if (tableExists(db, "Application")) {
        const appCols = columnSet(db, "Application");
        const hasJdSnap = appCols.has("jdSnapshot");
        const hasJdSnapUrl = appCols.has("jdSnapshotUrl");
        const hasPos = tableExists(db, "Position");
        const selectSql = hasPos
          ? `SELECT a.id, a.title, a.applyUrl, a.source, ${hasJdSnap ? "a.jdSnapshot" : "NULL AS jdSnapshot"}, ${hasJdSnapUrl ? "a.jdSnapshotUrl" : "NULL AS jdSnapshotUrl"}, p.recruitmentType AS posTrack, p.jdText AS posJd, p.jdUrl AS posUrl FROM "Application" a LEFT JOIN "Position" p ON p.id = a.positionId WHERE a."recruitmentType" IS NULL OR TRIM(a."recruitmentType") = ''`
          : `SELECT id, title, applyUrl, source, ${hasJdSnap ? "jdSnapshot" : "NULL AS jdSnapshot"}, ${hasJdSnapUrl ? "jdSnapshotUrl" : "NULL AS jdSnapshotUrl"}, NULL AS posTrack, NULL AS posJd, NULL AS posUrl FROM "Application" WHERE "recruitmentType" IS NULL OR TRIM("recruitmentType") = ''`;
        const rows = db.prepare(selectSql).all();
        const upd = db.prepare('UPDATE "Application" SET "recruitmentType" = ? WHERE id = ?');
        for (const r of rows) {
          const track = classifyTrackRow({
            explicit: r.posTrack,
            title: r.title,
            url: r.applyUrl || r.jdSnapshotUrl || r.posUrl,
            source: r.source,
            jdText: r.jdSnapshot || r.posJd,
          });
          upd.run(track, r.id);
          backfilled.application++;
        }
      }

      if (tableExists(db, "JobLead")) {
        const rows = db.prepare('SELECT id, title, jdUrl, source, batch, note FROM "JobLead" WHERE "recruitmentType" IS NULL OR TRIM("recruitmentType") = \'\'').all();
        const upd = db.prepare('UPDATE "JobLead" SET "recruitmentType" = ? WHERE id = ?');
        for (const r of rows) {
          const track = classifyTrackRow({ title: r.title, url: r.jdUrl, source: r.source, batch: r.batch, jdText: r.note });
          upd.run(track, r.id);
          backfilled.jobLead++;
        }
      }
      db.exec("COMMIT");
    } catch (err) {
      db.exec("ROLLBACK");
      throw err;
    }

    return { addedColumns, backfilled };
  } finally {
    db.close();
  }
}

module.exports = {
  ensureRecruitmentTrackSchema,
  classifyTrackRow,
  normalizeStoredTrack,
};
