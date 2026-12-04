const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");
const { DatabaseSync } = require("node:sqlite");

const {
  createProfile,
  syncAutofillRules,
} = require("../electron/profiles.cjs");

const ROOT = path.resolve(__dirname, "..");

/**
 * Loads a TypeScript module under `src/` with `@/*` path resolution and optional mocks,
 * matching the repository's zero-config `node --test` CJS pattern.
 */
function loadTsModule(relPath, extraMocks = {}) {
  const cache = new Map();

  function loadAbsolute(absPath) {
    if (cache.has(absPath)) return cache.get(absPath).exports;
    const source = fs.readFileSync(absPath, "utf8");
    const { outputText } = ts.transpileModule(source, {
      fileName: absPath,
      compilerOptions: {
        module: ts.ModuleKind.CommonJS,
        target: ts.ScriptTarget.ES2022,
        esModuleInterop: true,
        resolveJsonModule: true,
      },
    });
    const mod = new Module(absPath, module);
    mod.filename = absPath;
    mod.paths = Module._nodeModulePaths(path.dirname(absPath));
    cache.set(absPath, mod);

    const origRequire = mod.require.bind(mod);
    mod.require = (id) => {
      if (Object.prototype.hasOwnProperty.call(extraMocks, id)) {
        return extraMocks[id];
      }
      if (id.startsWith("@/") || id.startsWith("./") || id.startsWith("../")) {
        const base = id.startsWith("@/")
          ? path.join(ROOT, "src", id.slice(2))
          : path.resolve(path.dirname(absPath), id);
        for (const candidate of [base, `${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")]) {
          if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
            if (candidate.endsWith(".ts") || candidate.endsWith(".tsx")) {
              return loadAbsolute(candidate);
            }
            return origRequire(candidate);
          }
        }
      }
      return origRequire(id);
    };

    mod._compile(outputText, absPath);
    return mod.exports;
  }

  return loadAbsolute(path.join(ROOT, relPath));
}

function createTempRoot(t) {
  const base = path.resolve(__dirname, "../.local-run/v270-memory-hub-tests");
  fs.mkdirSync(base, { recursive: true });
  const root = fs.mkdtempSync(path.join(base, "case-"));
  t.after(() => {
    if (path.dirname(fs.realpathSync(root)) !== fs.realpathSync(base)) {
      throw new Error("Invalid cleanup target");
    }
    fs.rmSync(root, { recursive: true, force: true });
  });
  return root;
}

function initProfileDb(dir, { userName, phone, contactEmail, applicationProfile, autofillMappings }) {
  fs.mkdirSync(dir, { recursive: true });
  const db = new DatabaseSync(path.join(dir, "local.db"));
  db.exec(`
    CREATE TABLE "User" (
      "id" TEXT NOT NULL PRIMARY KEY,
      "email" TEXT NOT NULL UNIQUE,
      "name" TEXT,
      "phone" TEXT,
      "contactEmail" TEXT,
      "applicationProfile" TEXT,
      "autofillMappings" TEXT
    );
  `);
  db.prepare(
    'INSERT INTO "User" ("id", "email", "name", "phone", "contactEmail", "applicationProfile", "autofillMappings") VALUES (?, ?, ?, ?, ?, ?, ?)'
  ).run(
    "local-user",
    "me@local",
    userName,
    phone,
    contactEmail,
    applicationProfile ? JSON.stringify(applicationProfile) : null,
    autofillMappings ? JSON.stringify(autofillMappings) : null
  );
  db.close();
}

const readinessLib = loadTsModule("src/lib/autofill-readiness.ts");

// ============================================================================
// 1. Readiness Audit Engine Tests
// ============================================================================

test("evaluateAutofillReadiness detects missing high-frequency gaps (政治面貌/紧急联系人/英语分数/家庭成员/附件) and improves live after filling", () => {
  const sparseProfile = {
    name: "陈同学",
    phone: "13800138000",
    contactEmail: "chen@example.com",
    school: "东南大学",
    graduationYear: 2026,
    applicationProfile: {
      education: [{ school: "东南大学", major: "自动化", degree: "硕士", gpa: "3.8/4.0", start: "2023-09", end: "2026-06" }],
      experiences: [
        {
          company: "星河科技",
          role: "算法实习生",
          start: "2025-06",
          end: "2025-09",
          description: "参与模型训练和代码维护工作", // too short & no quantified metrics -> partial
        },
      ],
      extras: {
        english: "CET-6 580", // flat string only, not split structured language -> partial
      },
      family: [],
      languages: [],
    },
  };

  const before = readinessLib.evaluateAutofillReadiness(sparseProfile, [], [], [], []);
  assert.equal(before.categories.length, 5);
  assert.ok(before.score >= 25 && before.score < 70, `expected moderate-low score, got ${before.score}`);
  assert.ok(before.potentialHitRate > before.estimatedHitRate, "potential hit rate should exceed current hit rate");
  assert.match(before.hitRateTip, /命中率预计可从 \d+% 提升至 \d+%/);

  const byId = Object.fromEntries(before.items.map((item) => [item.id, item]));
  assert.equal(byId.politics.status, "missing");
  assert.equal(byId.emergency_contact.status, "missing");
  assert.equal(byId.family_members.status, "missing");
  assert.equal(byId.english_score.status, "partial", "flat english text should be partial until split into structured languages");
  assert.equal(byId.work_project_depth.status, "partial", "short description without metrics should be partial");
  assert.equal(byId.attachment_resume.status, "missing");
  assert.equal(byId.attachment_photo.status, "missing");
  assert.equal(byId.attachment_transcript.status, "missing");
  assert.equal(byId.attachment_language.status, "missing");
  assert.equal(before.missingAttachments.length, 4);

  // Fill the gaps and attach files -> score must jump dramatically
  const completeProfile = {
    ...sparseProfile,
    gender: "男",
    birthDate: "2001-05-12",
    skills: "Python, C++, PyTorch, ROS2",
    preferredCities: "上海、杭州、深圳",
    applicationProfile: {
      education: [{ school: "东南大学", major: "自动化", degree: "硕士", gpa: "3.8/4.0", start: "2023-09", end: "2026-06" }],
      experiences: [
        {
          company: "星河科技",
          role: "算法实习生",
          start: "2025-06",
          end: "2025-09",
          description:
            "负责多传感器融合定位模块算法研发与端侧部署优化，重构特征匹配管线后延迟降低 38%，覆盖 12 万+ 真实路测帧并推动项目上线量产。",
        },
      ],
      awards: [{ name: "国家奖学金", level: "国家级", date: "2024-10" }],
      languages: [{ name: "CET-6", language: "英语", score: "580", date: "2023-06" }],
      family: [{ relation: "父亲", name: "王示例", employer: "某国企", position: "工程师", phone: "13900001111" }],
      extras: {
        currentCity: "南京",
        hometown: "江苏 南京",
        politics: "中共党员",
        rank: "前 5%",
        english: "CET-6 580",
        emergencyName: "王示例",
        emergencyRelation: "父亲",
        emergencyPhone: "13900001111",
        availableFrom: "2026-07",
        internshipDuration: "6个月，每周5天",
        recruitmentType: "秋招",
        employmentStatus: "应届毕业生",
        selfIntro:
          "东南大学控制工程硕士，深耕具身智能与多传感器融合方向，具备扎实的 C++/Python 工程与论文复现能力，曾在头部科技企业独立负责核心模块落地并将性能提升 38%。",
      },
    },
  };

  const attachments = [
    { id: "a1", name: "一寸蓝底证件照.jpg", category: "证件照", url: "/api/files/photo.jpg" },
    { id: "a2", name: "研究生教务成绩单.pdf", category: "成绩单", url: "/api/files/transcript.pdf" },
    { id: "a3", name: "英语六级成绩单.pdf", category: "英语证书", url: "/api/files/cet6.pdf" },
  ];
  const resumes = [{ id: "r1", name: "算法校招主简历.pdf", fileUrl: "/api/files/resume.pdf", isDefault: true }];

  const after = readinessLib.evaluateAutofillReadiness(completeProfile, attachments, resumes, [], []);
  assert.equal(after.score, 100, `expected 100 after filling all gaps, got ${after.score}`);
  assert.equal(after.missingCount, 0);
  assert.equal(after.partialCount, 0);
  assert.equal(after.missingAttachments.length, 0);
  assert.ok(after.score > before.score + 40);
  assert.ok(after.estimatedHitRate > before.estimatedHitRate);
});

// ============================================================================
// 2. PII-Safe Portable Rules Pack Export & Import Deduplication Tests
// ============================================================================

test("buildPortableRulesPack exports only allow-listed generic answers and keeps mapping keys whole", () => {
  const mappings = [
    {
      contextKey: "page:v2:https://app.mokahr.com/apply/company-a/123?token=secret_abc&utm=1",
      fieldKey: "input[name='political_status']",
      ref: "politics",
      atsFamily: "moka",
    },
    {
      contextKey: "host:campus.beisen.com",
      fieldKey: "edu_0_major",
      ref: "row:education:0:major",
    },
    // Private custom slot -> MUST be excluded from portable pack
    {
      contextKey: "host:bank.com",
      fieldKey: "bank_card_input",
      ref: "custom:bank_card_no",
    },
    // Job-bound context -> MUST be excluded
    {
      contextKey: "job:v1:pos_12345",
      fieldKey: "special_note",
      ref: "selfIntro",
    },
    // Hash-routed Moka page with a job query -> exported byte-for-byte (the matcher compares keys exactly)
    {
      contextKey: "page:v2:https://app.mokahr.com/campus_apply/acme/1234?jobId=42#/apply",
      fieldKey: "moka_major",
      ref: "row:education:0:major",
      atsFamily: "moka",
    },
    // Company portal keyed by ?company= -> exported whole
    {
      contextKey: "tenant:v2:https://acme.zhiye.com?company=acme",
      fieldKey: "zhiye_pol",
      ref: "politics",
    },
  ];

  const memories = [
    // Safe generic non-PII cross-site rules
    { id: "m1", questionLabel: "是否接受调剂", answer: "是", kind: "field", contextKey: null, confirmed: true },
    { id: "m2", questionLabel: "招聘信息来源", answer: "公司官网", kind: "field", contextKey: null, confirmed: true },
    // PII rules that MUST NEVER be exported even when includeGenericMemories=true
    { id: "m3", questionLabel: "手机号", answer: "13812345678", kind: "field", contextKey: null, confirmed: true },
    { id: "m4", questionLabel: "联系邮箱", answer: "secret.user@gmail.com", kind: "field", contextKey: null, confirmed: true },
    { id: "m5", questionLabel: "身份证号", answer: "320102200105121234", kind: "field", contextKey: null, confirmed: true },
    { id: "m6", questionLabel: "紧急联系人姓名", answer: "张建国", kind: "field", contextKey: null, confirmed: true },
    { id: "m7", questionLabel: "任意备注字段", answer: "请联系 13987654321 或 foo@bar.com", kind: "field", contextKey: null, confirmed: true },
    { id: "m8", questionLabel: "登录密码", answer: "MySuperSecret!123", kind: "field", contextKey: null, confirmed: true },
    { id: "m9", questionLabel: "政治面貌", answer: "中共党员", kind: "field", contextKey: null, confirmed: true },
    { id: "m10", questionLabel: "是否接受加班", answer: "可以", kind: "field", contextKey: "host:only-one.com", confirmed: true }, // site-scoped
    { id: "m11", questionLabel: "是否接受出差", answer: "可以", kind: "field", contextKey: null, confirmed: false }, // unconfirmed
    // Personal facts a deny-list missed before: never exported now (allow-list only)
    { id: "m12", questionLabel: "地址", answer: "示例省示例市示例区示例路 1 号", kind: "field", contextKey: null, confirmed: true },
    { id: "m13", questionLabel: "宗教信仰", answer: "无", kind: "field", contextKey: null, confirmed: true },
    { id: "m14", questionLabel: "论文发表", answer: "示例期刊 2025 一作", kind: "short", contextKey: null, confirmed: true },
    { id: "m15", questionLabel: "Last Name", answer: "Sample", kind: "field", contextKey: null, confirmed: true },
    { id: "m16", questionLabel: "父母工作单位", answer: "示例研究院", kind: "field", contextKey: null, confirmed: true },
    { id: "m17", questionLabel: "现居城市", answer: "示例市", kind: "field", contextKey: null, confirmed: true },
    // Allow-listed question but the answer names a person and a number -> withheld
    { id: "m18", questionLabel: "招聘信息来源", answer: "内推，推荐人王某 13900001111", kind: "field", contextKey: null, confirmed: true },
    { id: "m19", questionLabel: "为什么选择我们", answer: "认可团队", kind: "essay", contextKey: null, confirmed: true },
  ];

  // Default export (includeGenericMemories = false): ZERO memories exported
  const defaultRes = readinessLib.buildPortableRulesPack(mappings, memories);
  assert.equal(defaultRes.pack.piiSafe, true);
  assert.equal(defaultRes.pack.genericMemories.length, 0);
  // token page + custom slot + job binding are left out; nothing is rewritten
  assert.equal(defaultRes.summary.excludedMappingCount, 3);
  assert.deepEqual(
    defaultRes.pack.mappings.map((m) => m.contextKey),
    [
      "host:campus.beisen.com",
      "page:v2:https://app.mokahr.com/campus_apply/acme/1234?jobId=42#/apply",
      "tenant:v2:https://acme.zhiye.com?company=acme",
    ],
    "exported keys must be byte-for-byte the stored keys (query and # route kept)"
  );
  assert.equal(JSON.stringify(defaultRes.pack).includes("secret_abc"), false, "keys with login tokens are withheld");

  // With includeGenericMemories = true: only safe generic non-PII memories pass
  const withGeneric = readinessLib.buildPortableRulesPack(mappings, memories, {
    includeGenericMemories: true,
    selectedMemoryIds: memories.map((m) => m.id), // even if caller tries to select PII IDs!
  });
  assert.equal(withGeneric.pack.genericMemories.length, 2);
  assert.deepEqual(
    withGeneric.pack.genericMemories.map((m) => m.questionLabel).sort(),
    ["招聘信息来源", "是否接受调剂"].sort()
  );
  // m3..m10, m12..m19 withheld (m11 is unconfirmed and simply not the user's memory)
  assert.equal(withGeneric.summary.withheldMemoryCount, 16);
  assert.equal(withGeneric.summary.excludedPiiCount, withGeneric.summary.withheldMemoryCount);

  const serialized = JSON.stringify(withGeneric.pack);
  for (const leak of ["13812345678", "13987654321", "secret.user@gmail.com", "foo@bar.com", "320102200105121234", "张建国", "MySuperSecret", "secret_abc", "bank_card_no", "示例路", "宗教", "示例期刊", "Sample", "示例研究院", "现居", "王某", "13900001111", "认可团队"]) {
    assert.equal(serialized.includes(leak), false, `exported pack must NEVER contain ${leak}`);
  }

  assert.equal(readinessLib.isPortableGenericMemory("服从调剂", "服从"), true);
  assert.equal(readinessLib.isPortableGenericMemory("最早到岗时间", "2026-07"), true);
  assert.equal(readinessLib.isPortableGenericMemory("家庭住址", "示例路 1 号"), false);
  assert.equal(readinessLib.isPortableGenericMemory("是否接受调剂", "是，联系 a@b.com"), false);
  assert.equal(readinessLib.isPortableGenericMemory("是否接受调剂", "是", "essay"), false);
});

test("planPortableRulesPackImport deduplicates cleanly, reports conflicts, and rejects injected PII", () => {
  const existingMappings = [
    { contextKey: "host:campus.beisen.com", fieldKey: "edu_0_major", ref: "row:education:0:major", atsFamily: "beisen" },
    { contextKey: "host:app.mokahr.com", fieldKey: "q_city", ref: "preferredCities", atsFamily: "moka" },
  ];
  const existingMemories = [
    { id: "e1", questionLabel: "是否接受调剂", answer: "是", kind: "field", contextKey: null, confirmed: true },
    { id: "e2", questionLabel: "招聘信息来源", answer: "牛客网", kind: "field", contextKey: null, confirmed: true },
  ];

  const incomingPack = {
    schema: "careerplatform.autofill-rules-pack",
    version: 1,
    exportedAt: "2026-12-03T10:00:00.000Z",
    piiSafe: true,
    mappings: [
      // Duplicate exact mapping -> skipped
      { contextKey: "host:campus.beisen.com", fieldKey: "edu_0_major", ref: "row:education:0:major" },
      // Conflicting ref on same key -> skipped + conflict when overwrite=false
      { contextKey: "host:app.mokahr.com", fieldKey: "q_city", ref: "currentCity" },
      // Brand new valid mapping -> imported
      { contextKey: "host:jobs.bytedance.com", fieldKey: "pol_select", ref: "politics" },
      // Disallowed custom mapping -> skipped
      { contextKey: "host:evil.com", fieldKey: "x", ref: "custom:secret" },
    ],
    genericMemories: [
      // Exact duplicate -> skipped
      { questionLabel: "是否接受调剂", answer: "是", kind: "field" },
      // Conflicting answer -> skipped + conflict when overwrite=false
      { questionLabel: "招聘信息来源", answer: "公司官网", kind: "field" },
      // New valid generic memory -> imported
      { questionLabel: "是否服从分配", answer: "是", kind: "field" },
      // Tampered pack attempting PII injection -> skipped!
      { questionLabel: "紧急电话", answer: "13800138000", kind: "field" },
    ],
  };

  const plan = readinessLib.planPortableRulesPackImport(existingMappings, existingMemories, incomingPack, {
    overwrite: false,
  });
  assert.equal(plan.ok, true);
  assert.equal(plan.importedMappings, 1);
  assert.equal(plan.importedMemories, 1);
  assert.equal(plan.skipped, 6);
  assert.equal(plan.conflicts.length, 2);
  assert.equal(plan.memoriesToCreate.length, 1);
  assert.equal(plan.memoriesToCreate[0].questionLabel, "是否服从分配");
  assert.equal(plan.nextMappings.length, 3);
  assert.equal(plan.nextMappings.find((m) => m.fieldKey === "q_city").ref, "preferredCities");

  // With overwrite=true, conflicting entries update cleanly while PII stays blocked
  const overwritePlan = readinessLib.planPortableRulesPackImport(existingMappings, existingMemories, incomingPack, {
    overwrite: true,
  });
  assert.equal(overwritePlan.ok, true);
  assert.equal(overwritePlan.importedMappings, 2);
  assert.equal(overwritePlan.nextMappings.find((m) => m.fieldKey === "q_city").ref, "currentCity");
  // An imported answer never replaces one of the user's own, even with overwrite
  assert.equal(overwritePlan.importedMemories, 1);
  assert.equal("memoriesToUpdate" in overwritePlan, false);
  assert.deepEqual(
    overwritePlan.conflicts.map((c) => c.type),
    ["memory"]
  );
});

test("planPortableRulesPackImport keeps mapping keys whole, dedupes, and lets the 1000 cap drop incoming rules only", () => {
  const pack = (mappings, genericMemories = []) => ({
    schema: "careerplatform.autofill-rules-pack",
    version: 1,
    exportedAt: "2026-12-03T10:00:00.000Z",
    piiSafe: true,
    mappings,
    genericMemories,
  });

  const whole = readinessLib.planPortableRulesPackImport([], [], pack([
    { contextKey: "tenant:v2:https://acme.zhiye.com?company=acme", fieldKey: "pol", ref: "politics" },
    { contextKey: "page:v2:https://app.mokahr.com/campus_apply/acme/1?jobId=9#/apply", fieldKey: "major", ref: "row:education:0:major" },
    { contextKey: "page:v2:https://app.mokahr.com/campus_apply/acme/1?jobId=9#/apply", fieldKey: "major", ref: "row:education:0:major" },
    { contextKey: "job:v1:pos_1", fieldKey: "x", ref: "selfIntro" },
    { contextKey: "host:evil.com/path", fieldKey: "y", ref: "politics" },
  ]));
  assert.equal(whole.ok, true);
  assert.deepEqual(whole.nextMappings.map((m) => m.contextKey), [
    "tenant:v2:https://acme.zhiye.com?company=acme",
    "page:v2:https://app.mokahr.com/campus_apply/acme/1?jobId=9#/apply",
  ]);
  assert.equal(whole.importedMappings, 2);
  assert.equal(whole.skipped, 3, "duplicate, job-bound and malformed keys are skipped");

  const existing = Array.from({ length: 999 }, (_, i) => ({
    contextKey: `host:site${i}.example.com`,
    fieldKey: `f${i}`,
    ref: "politics",
  }));
  const incoming = Array.from({ length: 5 }, (_, i) => ({
    contextKey: `host:new${i}.example.com`,
    fieldKey: `n${i}`,
    ref: "politics",
  }));
  const capped = readinessLib.planPortableRulesPackImport(existing, [], pack(incoming));
  assert.equal(capped.ok, true);
  assert.equal(capped.importedMappings, 1);
  assert.equal(capped.cappedMappings, 4);
  assert.equal(capped.skipped, 4);
  assert.equal(capped.nextMappings.length, 1000);
  assert.deepEqual(capped.nextMappings.slice(0, 999), existing, "every existing mapping stays, in order");

  // A legacy list already over the cap is never trimmed
  const over = Array.from({ length: 1005 }, (_, i) => ({ contextKey: `host:o${i}.example.com`, fieldKey: "f", ref: "politics" }));
  const overPlan = readinessLib.planPortableRulesPackImport(over, [], pack(incoming.slice(0, 1)));
  assert.equal(overPlan.nextMappings.length, 1005);
  assert.equal(overPlan.cappedMappings, 1);

  // Imported answers are allow-listed and become unconfirmed rows
  const memPlan = readinessLib.planPortableRulesPackImport([], [], pack([], [
    { questionLabel: "是否接受出差", answer: "可以", kind: "field" },
    { questionLabel: "家庭住址", answer: "示例路 1 号", kind: "field" },
    { questionLabel: "宗教信仰", answer: "无", kind: "field" },
  ]));
  assert.equal(memPlan.importedMemories, 1);
  assert.equal(memPlan.skipped, 2);
  assert.equal(readinessLib.IMPORTED_MEMORY_DIGEST, "rules-pack-import:v1");
});

// ============================================================================
// 3. Multi-Profile SQLite syncAutofillRules Tests
// ============================================================================

test("electron/profiles.cjs syncAutofillRules merges universal mappings non-destructively while keeping target PII 100% untouched", (t) => {
  const root = createTempRoot(t);

  // Source profile ("default"): has personal info + mix of universal/custom/job mappings
  initProfileDb(root, {
    userName: "张三（主档案）",
    phone: "13800001111",
    contactEmail: "zhangsan@main.com",
    applicationProfile: {
      extras: { politics: "中共党员", idNumber: "110101200001019999", emergencyName: "张父" },
    },
    autofillMappings: [
      {
        contextKey: "page:v2:https://app.mokahr.com/campus_apply/demo/1?jobId=7#/apply",
        fieldKey: "moka_politics",
        ref: "politics",
        atsFamily: "moka",
      },
      // Company portal keyed by ?company= -> synced whole
      {
        contextKey: "tenant:v2:https://acme.zhiye.com?company=acme",
        fieldKey: "zhiye_pol",
        ref: "politics",
      },
      // Page address carrying a session parameter -> stays in its own profile
      {
        contextKey: "page:v2:https://app.mokahr.com/apply/demo/2?session=xyz",
        fieldKey: "moka_session_field",
        ref: "politics",
      },
      {
        contextKey: "host:campus.beisen.com",
        fieldKey: "beisen_edu_school",
        ref: "row:education:0:school",
        atsFamily: "beisen",
      },
      // Already exists on target with target's own mapping -> must NOT overwrite
      {
        contextKey: "host:jobs.bytedance.com",
        fieldKey: "city_select",
        ref: "currentCity",
        atsFamily: "feishu",
      },
      // Private custom slot -> must NEVER sync
      {
        contextKey: "host:bank.cn",
        fieldKey: "card_no",
        ref: "custom:salary_card",
      },
      // Job-specific context -> must NEVER sync
      {
        contextKey: "job:v1:pos_999",
        fieldKey: "role_answer",
        ref: "selfIntro",
      },
    ],
  });

  // Target profile 1 (initialized): has its own distinct personal data and one existing mapping
  const partner = createProfile(root, { name: "对象档案", color: "rose" });
  const partnerAppProfile = {
    extras: { politics: "共青团员", idNumber: "310101200102028888", hometown: "上海" },
  };
  initProfileDb(partner.dataDir, {
    userName: "李四（对象）",
    phone: "13999992222",
    contactEmail: "lisi@partner.com",
    applicationProfile: partnerAppProfile,
    autofillMappings: [
      {
        contextKey: "host:jobs.bytedance.com",
        fieldKey: "city_select",
        ref: "preferredCities",
        atsFamily: "feishu",
      },
    ],
  });

  // Target profile 2 (uninitialized - no local.db yet)
  const freshProfile = createProfile(root, { name: "未初始化档案", color: "amber" });

  const res = syncAutofillRules(root, {
    sourceProfileId: "default",
    targetProfileIds: [partner.id, freshProfile.id, "default", "../bad-id"],
    includeGenericMappings: true,
  });

  assert.equal(res.ok, true);
  assert.equal(res.sourceProfileId, "default");
  assert.equal(res.totalSourceMappings, 4, "only 4 valid non-custom, non-job, token-free mappings should qualify");
  assert.equal(res.syncedProfiles.length, 2);

  const partnerOutcome = res.syncedProfiles.find((p) => p.id === partner.id);
  assert.equal(partnerOutcome.initialized, true);
  assert.equal(partnerOutcome.status, "synced");
  assert.equal(partnerOutcome.addedMappings, 3);
  assert.equal(partnerOutcome.skippedMappings, 1);

  const freshOutcome = res.syncedProfiles.find((p) => p.id === freshProfile.id);
  assert.equal(freshOutcome.initialized, false);
  assert.equal(freshOutcome.status, "uninitialized");
  assert.equal(freshOutcome.addedMappings, 0);

  // Verify target SQLite DB directly
  const verifyDb = new DatabaseSync(path.join(partner.dataDir, "local.db"), { readOnly: true });
  try {
    const row = verifyDb
      .prepare('SELECT "name", "phone", "contactEmail", "applicationProfile", "autofillMappings" FROM "User" WHERE "id" = ?')
      .get("local-user");

    // Target personal identity & profile JSON MUST be 100% untouched!
    assert.equal(row.name, "李四（对象）");
    assert.equal(row.phone, "13999992222");
    assert.equal(row.contactEmail, "lisi@partner.com");
    assert.deepEqual(JSON.parse(row.applicationProfile), partnerAppProfile);

    const mergedMappings = JSON.parse(row.autofillMappings);
    assert.equal(mergedMappings.length, 4);
    // Existing target mapping preserved non-destructively
    assert.equal(
      mergedMappings.find((m) => m.fieldKey === "city_select").ref,
      "preferredCities"
    );
    // Keys are copied byte-for-byte: query and # route kept, so the matcher still finds them
    const moka = mergedMappings.find((m) => m.fieldKey === "moka_politics");
    assert.equal(moka.contextKey, "page:v2:https://app.mokahr.com/campus_apply/demo/1?jobId=7#/apply");
    assert.equal(moka.ref, "politics");
    const zhiye = mergedMappings.find((m) => m.fieldKey === "zhiye_pol");
    assert.equal(zhiye.contextKey, "tenant:v2:https://acme.zhiye.com?company=acme");
    assert.equal(mergedMappings.some((m) => m.contextKey.includes("session=")), false);
    // Custom & job mappings were NOT synced
    assert.equal(mergedMappings.some((m) => m.ref.startsWith("custom:")), false);
    assert.equal(mergedMappings.some((m) => m.contextKey.startsWith("job:v1:")), false);
  } finally {
    verifyDb.close();
  }

  // Re-running sync is idempotent (0 added, 3 skipped)
  const second = syncAutofillRules(root, {
    sourceProfileId: "default",
    targetProfileIds: [partner.id],
    includeGenericMappings: true,
  });
  assert.equal(second.syncedProfiles[0].addedMappings, 0);
  assert.equal(second.syncedProfiles[0].skippedMappings, 4);
  assert.equal(second.syncedProfiles[0].status, "unchanged");
});

test("syncAutofillRules isolates each target: a corrupt profile fails in plain Chinese, others sync, the cap keeps existing rules", (t) => {
  const root = createTempRoot(t);
  initProfileDb(root, {
    userName: "示例主档案",
    phone: null,
    contactEmail: null,
    applicationProfile: null,
    autofillMappings: [
      { contextKey: "host:a.example.com", fieldKey: "a", ref: "politics" },
      { contextKey: "host:b.example.com", fieldKey: "b", ref: "politics" },
      { contextKey: "host:c.example.com", fieldKey: "c", ref: "politics" },
    ],
  });

  // Corrupt target: local.db is not a SQLite file
  const broken = createProfile(root, { name: "损坏档案", color: "amber" });
  fs.mkdirSync(broken.dataDir, { recursive: true });
  const garbage = "not a sqlite file ".repeat(64);
  fs.writeFileSync(path.join(broken.dataDir, "local.db"), garbage);

  // Full target: 999 own mappings, room for one more
  const full = createProfile(root, { name: "满额档案", color: "rose" });
  const own = Array.from({ length: 999 }, (_, i) => ({ contextKey: `host:own${i}.example.com`, fieldKey: `f${i}`, ref: "politics" }));
  initProfileDb(full.dataDir, { userName: "示例满额", phone: null, contactEmail: null, applicationProfile: null, autofillMappings: own });

  const res = syncAutofillRules(root, { sourceProfileId: "default", targetProfileIds: [broken.id, full.id] });
  assert.equal(res.ok, true);

  const brokenOutcome = res.syncedProfiles.find((p) => p.id === broken.id);
  assert.equal(brokenOutcome.status, "failed");
  assert.match(brokenOutcome.message, /损坏|无法识别/);
  assert.doesNotMatch(brokenOutcome.message, /SQLITE|database|file is/i, "no raw SQLite text reaches the user");
  assert.equal(fs.readFileSync(path.join(broken.dataDir, "local.db"), "utf8"), garbage, "the corrupt file is left untouched");

  const fullOutcome = res.syncedProfiles.find((p) => p.id === full.id);
  assert.equal(fullOutcome.status, "synced");
  assert.equal(fullOutcome.addedMappings, 1);
  assert.equal(fullOutcome.cappedMappings, 2);
  const verifyDb = new DatabaseSync(path.join(full.dataDir, "local.db"), { readOnly: true });
  try {
    const stored = JSON.parse(verifyDb.prepare('SELECT "autofillMappings" FROM "User"').get().autofillMappings);
    assert.equal(stored.length, 1000);
    assert.deepEqual(stored.slice(0, 999), own, "every existing mapping stays, in order");
  } finally {
    verifyDb.close();
  }
});

// ============================================================================
// 4. Scope Toggle Logic & Memory Hub API Route Validation Tests
// ============================================================================

test("resolveScopeTransition and parseMemoryScope handle cross-site <-> site scope toggling cleanly", () => {
  assert.deepEqual(readinessLib.parseMemoryScope(null), {
    scopeType: "cross",
    scopeLabel: "跨公司通用",
    host: null,
  });
  assert.deepEqual(readinessLib.parseMemoryScope("host:jobs.bytedance.com"), {
    scopeType: "site",
    scopeLabel: "仅 jobs.bytedance.com",
    host: "jobs.bytedance.com",
  });
  assert.deepEqual(readinessLib.parseMemoryScope("job:v1:abc"), {
    scopeType: "job",
    scopeLabel: "仅该岗位",
    host: null,
  });

  // Site -> Cross-site
  assert.deepEqual(readinessLib.resolveScopeTransition("host:jobs.bytedance.com", "crossSite"), {
    ok: true,
    nextContextKey: null,
  });

  // Cross-site -> Site with host URL
  assert.deepEqual(
    readinessLib.resolveScopeTransition(null, "site", "https://careers.tencent.com/apply/123"),
    {
      ok: true,
      nextContextKey: "host:careers.tencent.com",
    }
  );

  // Cross-site -> Site without host fails with clear error
  const bad = readinessLib.resolveScopeTransition(null, "site", "");
  assert.equal(bad.ok, false);
  assert.match(bad.error, /域名/);

  // Page / portal bindings say what they are bound to
  assert.equal(
    readinessLib.parseMemoryScope("page:v2:https://app.mokahr.com/x?jobId=1#/apply").scopeLabel,
    "仅该网页 · app.mokahr.com"
  );
  assert.equal(
    readinessLib.parseMemoryScope("tenant:v2:https://acme.zhiye.com?company=acme").scopeLabel,
    "仅该公司门户 · acme.zhiye.com"
  );

  // An untouched or same-domain scope keeps the exact page key (never rewritten to host:)
  const pageKey = "page:v2:https://app.mokahr.com/campus_apply/acme/1?jobId=9#/apply";
  for (const [scope, host, kind] of [["site", "app.mokahr.com", "short"], ["site", "", "field"], [undefined, undefined, "essay"]]) {
    assert.deepEqual(readinessLib.resolveScopeTransition(pageKey, scope, host, kind), { ok: true, nextContextKey: pageKey });
  }
  // A real move to another domain is for 基础字段 only
  assert.deepEqual(readinessLib.resolveScopeTransition(pageKey, "site", "jobs.example.com", "field"), {
    ok: true,
    nextContextKey: "host:jobs.example.com",
  });
  for (const [current, kind] of [[pageKey, "short"], [null, "essay"], [null, "short"]]) {
    const refused = readinessLib.resolveScopeTransition(current, "site", "jobs.example.com", kind);
    assert.equal(refused.ok, false);
    assert.match(refused.error, /简答/);
  }
});

function matchWhere(row, where) {
  for (const [key, cond] of Object.entries(where || {})) {
    if (key === "OR") {
      if (!cond.some((c) => matchWhere(row, c))) return false;
      continue;
    }
    if (cond && typeof cond === "object" && !(cond instanceof Date) && Array.isArray(cond.in)) {
      if (!cond.in.includes(row[key])) return false;
      continue;
    }
    if ((row[key] ?? null) !== cond) return false;
  }
  return true;
}

/** In-memory stand-in for the Prisma calls the memory-hub route makes. */
function makeMockDb(state) {
  let idSeq = 10;
  const counters = { userUpdates: 0 };
  const mockDb = {
    counters,
    user: {
      findUniqueOrThrow: async () => ({ ...state.user }),
      update: async ({ data }) => {
        counters.userUpdates += 1;
        state.user = { ...state.user, ...data };
        return state.user;
      },
    },
    autofillAnswer: {
      findMany: async ({ where } = {}) => state.answers.filter((row) => matchWhere(row, where)),
      findFirst: async ({ where } = {}) => state.answers.find((row) => matchWhere(row, where)) || null,
      create: async ({ data }) => {
        const created = { id: `ans-${++idSeq}`, createdAt: new Date(), updatedAt: new Date(), contextDigest: null, ...data };
        state.answers.push(created);
        return created;
      },
      update: async ({ where, data }) => {
        const idx = state.answers.findIndex((r) => r.id === where.id);
        state.answers[idx] = { ...state.answers[idx], ...data, updatedAt: new Date() };
        return state.answers[idx];
      },
      deleteMany: async ({ where }) => {
        const before = state.answers.length;
        state.answers = state.answers.filter((r) => !matchWhere(r, where));
        return { count: before - state.answers.length };
      },
    },
    attachment: { findMany: async () => [] },
    resumeVersion: { findMany: async () => [] },
    pendingApplicationChange: { count: async () => 0 },
    $transaction: async (fn) => fn(mockDb),
  };
  return mockDb;
}

function loadMemoryHubRoute(mockDb) {
  return loadTsModule("src/app/api/desktop-browser/memory-hub/route.ts", {
    "@/lib/db": { db: mockDb },
    "@/lib/session": { requireUser: async () => ({ id: "local-user" }) },
    "next/cache": { revalidatePath: () => {} },
    "next/server": {
      NextResponse: {
        json: (body, init = {}) => ({
          status: init.status ?? 200,
          ok: (init.status ?? 200) >= 200 && (init.status ?? 200) < 300,
          json: async () => body,
        }),
      },
    },
  });
}

function hubRequest(method, body) {
  return new Request("http://localhost/api/desktop-browser/memory-hub", {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

test("memory-hub API route handles GET filtering, PATCH scope toggle, POST create/quick-fill/export/import, and DELETE validation", async () => {
  const now = new Date("2026-12-03T10:00:00.000Z");
  const state = {
    user: {
      id: "local-user",
      name: "林同学",
      phone: "13800138000",
      contactEmail: "lin@example.com",
      gender: null,
      birthDate: null,
      school: "南京大学",
      targetTrack: "后端开发",
      graduationYear: 2026,
      skills: null,
      preferredCities: null,
      expectedSalaryMin: null,
      applicationProfile: {
        education: [{ school: "南京大学", major: "软件工程", department: "", degree: "本科", gpa: "", start: "2022-09", end: "2026-06" }],
        experiences: [],
        projects: [],
        awards: [],
        campus: [],
        skills: [],
        languages: [],
        family: [],
        extras: {},
        customFields: [],
        variants: [],
        learned: [],
        referralCodes: [{ id: "ref1", company: "字节", code: "ABC123", createdAt: now.toISOString() }],
      },
      autofillMappings: [
        { contextKey: "host:app.mokahr.com", fieldKey: "pol_field", ref: "politics", atsFamily: "moka" },
      ],
    },
    answers: [
      {
        id: "ans-1",
        userId: "local-user",
        questionLabel: "是否接受调剂",
        answer: "是",
        kind: "field",
        confirmed: true,
        contextKey: "host:jobs.bytedance.com",
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "ans-2",
        userId: "local-user",
        questionLabel: "手机号",
        answer: "13800138000",
        kind: "field",
        confirmed: true,
        contextKey: null,
        createdAt: now,
        updatedAt: now,
      },
      // AI draft cache row (unconfirmed, tied to a resume version) -> never listed in the hub
      {
        id: "ans-3",
        userId: "local-user",
        questionLabel: "为什么选择我们",
        answer: "认可技术氛围",
        kind: "essay",
        confirmed: false,
        contextKey: "host:careers.tencent.com",
        contextDigest: "sha256-draft",
        resumeVersionId: "resume-1",
        createdAt: now,
        updatedAt: now,
      },
      // Imported from a rules pack, waiting for confirmation -> listed as 待确认
      {
        id: "ans-4",
        userId: "local-user",
        questionLabel: "是否接受出差",
        answer: "可以",
        kind: "field",
        confirmed: false,
        contextKey: null,
        contextDigest: "rules-pack-import:v1",
        createdAt: now,
        updatedAt: now,
      },
    ],
  };

  const mockDb = makeMockDb(state);
  const route = loadMemoryHubRoute(mockDb);

  // 1. GET full payload & filtered scope=pending
  const getAll = await route.GET(new Request("http://localhost/api/desktop-browser/memory-hub"));
  assert.equal(getAll.status, 200);
  const allData = await getAll.json();
  assert.equal(allData.stats.totalMemories, 3);
  assert.equal(allData.stats.pendingCount, 1);
  assert.equal(allData.stats.mappingCount, 1);
  const initialScore = allData.readiness.score;

  const getPending = await route.GET(new Request("http://localhost/api/desktop-browser/memory-hub?scope=pending"));
  const pendingData = await getPending.json();
  assert.equal(pendingData.memories.length, 1);
  assert.equal(pendingData.memories[0].id, "ans-4");
  assert.equal(pendingData.memories[0].imported, true);
  assert.equal(allData.memories.some((m) => m.id === "ans-3"), false, "the AI draft cache is not the user's memory list");

  // 2. PATCH toggle scope site -> crossSite & reject password labels
  const toggleRes = await route.PATCH(
    new Request("http://localhost/api/desktop-browser/memory-hub", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "memory", id: "ans-1", scope: "crossSite" }),
    })
  );
  assert.equal(toggleRes.status, 200);
  const toggleJson = await toggleRes.json();
  assert.equal(toggleJson.memory.contextKey, null);
  assert.equal(toggleJson.memory.scopeLabel, "跨公司通用");

  const forbiddenRes = await route.PATCH(
    new Request("http://localhost/api/desktop-browser/memory-hub", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "memory", id: "ans-1", label: "登录密码" }),
    })
  );
  assert.equal(forbiddenRes.status, 400);

  // 3. POST quick-fill-profile updates readiness score live AND preserves referralCodes in applicationProfile
  const quickFillRes = await route.POST(
    new Request("http://localhost/api/desktop-browser/memory-hub", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "quick-fill-profile",
        fields: {
          "extras.politics": "共青团员",
          "extras.emergencyName": "林母",
          "extras.emergencyRelation": "母亲",
          "extras.emergencyPhone": "13911112222",
          "language.name": "CET-6",
          "language.score": "592",
          "user.preferredCities": "上海、杭州",
          "extras.recruitmentType": "秋招",
        },
      }),
    })
  );
  assert.equal(quickFillRes.status, 200);
  const quickFillJson = await quickFillRes.json();
  assert.ok(quickFillJson.readiness.score > initialScore, "score must jump after quick-fill");
  assert.equal(state.user.applicationProfile.referralCodes.length, 1, "must preserve referralCodes inside applicationProfile");
  assert.equal(state.user.applicationProfile.languages[0].score, "592");

  // 4. POST export-pack excludes PII (phone ans-2) and includes safe cross-site (ans-1)
  const expRes = await route.POST(
    new Request("http://localhost/api/desktop-browser/memory-hub", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "export-pack", includeGenericMemories: true }),
    })
  );
  assert.equal(expRes.status, 200);
  const expJson = await expRes.json();
  assert.equal(expJson.pack.mappings.length, 1);
  assert.equal(expJson.pack.genericMemories.some((m) => m.questionLabel === "是否接受调剂"), true);
  assert.equal(JSON.stringify(expJson.pack).includes("13800138000"), false);

  // 5. DELETE single memory & mapping
  const delRes = await route.DELETE(
    new Request("http://localhost/api/desktop-browser/memory-hub", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        ids: ["ans-3"],
        mappings: [{ contextKey: "host:app.mokahr.com", fieldKey: "pol_field" }],
      }),
    })
  );
  assert.equal(delRes.status, 200);
  const delJson = await delRes.json();
  assert.equal(delJson.deletedMemories, 1);
  assert.equal(delJson.deletedMappings, 1);
  assert.equal(state.user.autofillMappings.length, 0);
});

test("memory-hub route regressions: quick-fill merges without blanking, bindings survive edits, imports wait for confirmation", async () => {
  const now = new Date("2026-12-03T10:00:00.000Z");
  const pageKey = "page:v2:https://app.mokahr.com/campus_apply/acme/1?jobId=42#/apply";
  const state = {
    user: {
      id: "local-user",
      name: "示例同学",
      phone: null,
      contactEmail: null,
      gender: null,
      birthDate: null,
      school: "示例大学",
      targetTrack: null,
      graduationYear: 2026,
      skills: null,
      preferredCities: null,
      expectedSalaryMin: null,
      applicationProfile: {
        education: [],
        languages: [{ name: "日语 N2", language: "日语", score: "", date: "2024-07" }],
        family: [
          { relation: "父亲", name: "示例父", birthDate: "1970-05", politics: "中共党员", employer: "", position: "", phone: "" },
        ],
        extras: { politics: "共青团员" },
      },
      autofillMappings: [],
    },
    answers: [
      {
        id: "page-answer",
        userId: "local-user",
        questionLabel: "期望工作城市说明",
        answer: "优先上海",
        kind: "short",
        confirmed: true,
        contextKey: pageKey,
        contextDigest: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "page-field",
        userId: "local-user",
        questionLabel: "最早到岗时间",
        answer: "2026-07",
        kind: "field",
        confirmed: true,
        contextKey: pageKey,
        contextDigest: null,
        createdAt: now,
        updatedAt: now,
      },
      {
        id: "draft",
        userId: "local-user",
        questionLabel: "自我评价",
        answer: "草稿",
        kind: "essay",
        confirmed: false,
        contextKey: null,
        contextDigest: "sha256-draft",
        resumeVersionId: "resume-1",
        createdAt: now,
        updatedAt: now,
      },
    ],
  };
  const mockDb = makeMockDb(state);
  const route = loadMemoryHubRoute(mockDb);
  const quickFill = async (fields) => route.POST(hubRequest("POST", { action: "quick-fill-profile", fields }));

  // --- Fix 2: an unchanged save is a no-op and never blanks 出生日期 / 政治面貌 ---
  const unchanged = await quickFill({ "family.relation": "父亲", "family.name": "示例父", "family.employer": "", "extras.politics": "共青团员" });
  assert.equal(unchanged.status, 200);
  assert.equal((await unchanged.json()).changed, false);
  assert.equal(mockDb.counters.userUpdates, 0, "nothing is written when nothing changed");

  const employer = await quickFill({ "family.relation": "父亲", "family.name": "示例父", "family.employer": "示例研究院", "family.phone": "" });
  assert.equal((await employer.json()).changed, true);
  assert.equal(state.user.applicationProfile.family.length, 1);
  assert.deepEqual(state.user.applicationProfile.family[0], {
    relation: "父亲",
    name: "示例父",
    birthDate: "1970-05",
    politics: "中共党员",
    employer: "示例研究院",
    position: "",
    phone: "",
  });

  // A score for an existing 日语 row keeps its 语种 and 日期
  await quickFill({ "language.name": "日语 N2", "language.score": "150" });
  const ja = state.user.applicationProfile.languages.find((l) => l.name === "日语 N2");
  assert.deepEqual(ja, { name: "日语 N2", language: "日语", score: "150", date: "2024-07" });
  assert.equal(state.user.applicationProfile.languages.length, 1);

  // A score with no exam name is refused instead of guessing CET-6
  const noExam = await quickFill({ "language.score": "600" });
  assert.equal(noExam.status, 400);

  // Blank inputs never clear what is stored
  await quickFill({ "extras.politics": "", "extras.hometown": "示例市" });
  assert.equal(state.user.applicationProfile.extras.politics, "共青团员");
  assert.equal(state.user.applicationProfile.extras.hometown, "示例市");

  // --- Fix 5: the hub lists confirmed rows only, never the AI draft cache ---
  const listed = await (await route.GET(new Request("http://localhost/api/desktop-browser/memory-hub"))).json();
  assert.deepEqual(listed.memories.map((m) => m.id).sort(), ["page-answer", "page-field"]);
  assert.equal(listed.stats.pendingCount, 0);
  const draftEdit = await route.PATCH(hubRequest("PATCH", { target: "memory", id: "draft", value: "改" }));
  assert.equal(draftEdit.status, 404, "the draft cache cannot be edited through the hub");

  // --- Fix 3: editing text keeps the page binding; answers never move to a domain ---
  const textEdit = await route.PATCH(hubRequest("PATCH", { target: "memory", id: "page-answer", value: "优先上海或杭州" }));
  assert.equal(textEdit.status, 200);
  assert.equal(state.answers.find((r) => r.id === "page-answer").contextKey, pageKey);

  const sameHost = await route.PATCH(hubRequest("PATCH", { target: "memory", id: "page-field", scope: "site", host: "app.mokahr.com" }));
  assert.equal(sameHost.status, 200);
  assert.equal(state.answers.find((r) => r.id === "page-field").contextKey, pageKey, "same domain keeps the exact page key");

  const answerMove = await route.PATCH(hubRequest("PATCH", { target: "memory", id: "page-answer", scope: "site", host: "jobs.example.com" }));
  assert.equal(answerMove.status, 400);
  assert.equal(state.answers.find((r) => r.id === "page-answer").contextKey, pageKey);

  const fieldMove = await route.PATCH(hubRequest("PATCH", { target: "memory", id: "page-field", scope: "site", host: "jobs.example.com" }));
  assert.equal(fieldMove.status, 200);
  assert.equal(state.answers.find((r) => r.id === "page-field").contextKey, "host:jobs.example.com");

  const shortSite = await route.POST(
    hubRequest("POST", { action: "create-memory", label: "为什么投递", value: "喜欢", kind: "short", scope: "site", host: "jobs.example.com" })
  );
  assert.equal(shortSite.status, 400);

  // --- Fix 1: imported answers are allow-listed, unconfirmed and marked; confirming clears the marker ---
  const imported = await route.POST(
    hubRequest("POST", {
      action: "import-pack",
      pack: {
        schema: "careerplatform.autofill-rules-pack",
        version: 1,
        exportedAt: "2026-12-03T10:00:00.000Z",
        piiSafe: true,
        mappings: [{ contextKey: "tenant:v2:https://acme.zhiye.com?company=acme", fieldKey: "pol", ref: "politics" }],
        genericMemories: [
          { questionLabel: "是否接受出差", answer: "可以", kind: "field" },
          { questionLabel: "家庭住址", answer: "示例路 1 号", kind: "field" },
        ],
      },
    })
  );
  const importJson = await imported.json();
  assert.equal(importJson.importedMemories, 1);
  assert.equal(importJson.importedMappings, 1);
  assert.equal(importJson.cappedMappings, 0);
  assert.equal(state.user.autofillMappings[0].contextKey, "tenant:v2:https://acme.zhiye.com?company=acme");
  const importedRow = state.answers.find((r) => r.questionLabel === "是否接受出差");
  assert.equal(importedRow.confirmed, false);
  assert.equal(importedRow.contextDigest, "rules-pack-import:v1");
  assert.equal(importedRow.contextKey, null);
  assert.equal(state.answers.some((r) => r.answer.includes("示例路")), false);

  const pending = await (await route.GET(new Request("http://localhost/api/desktop-browser/memory-hub?scope=pending"))).json();
  assert.deepEqual(pending.memories.map((m) => [m.id, m.imported]), [[importedRow.id, true]]);

  // Pending imports are not exported; once confirmed they are, and only allow-listed ones
  const before = await (await route.POST(hubRequest("POST", { action: "export-pack", includeGenericMemories: true }))).json();
  assert.equal(before.pack.genericMemories.length, 0);
  await route.PATCH(hubRequest("PATCH", { target: "memory", id: importedRow.id, confirmed: true }));
  assert.equal(state.answers.find((r) => r.id === importedRow.id).contextDigest, null);
  const after = await (await route.POST(hubRequest("POST", { action: "export-pack", includeGenericMemories: true }))).json();
  assert.deepEqual(after.pack.genericMemories.map((m) => m.questionLabel), ["是否接受出差"]);
  assert.equal(after.summary.withheldMemoryCount >= 1, true, "site-bound memories are withheld and counted");
});

test("hub UI guards: quick-fill waits for unsaved 网申资料 edits, 整理重复记忆 is wired, answers get no domain scope", () => {
  const card = fs.readFileSync(path.join(ROOT, "src/components/settings/application-profile-card.tsx"), "utf8");
  const hub = fs.readFileSync(path.join(ROOT, "src/components/settings/autofill-memory-hub.tsx"), "utf8");

  assert.match(card, /export function hasUnsavedApplicationProfileEdits\(\)/);
  // Dirty state compares key-order-independent JSON, so a saved profile is not mistaken for an edited one
  assert.match(card, /const dirty = profileJson !== baseJson;/);
  assert.match(card, /放弃修改/);

  // The guard runs before the quick-fill request is sent
  assert.match(
    hub,
    /hasUnsavedApplicationProfileEdits\(\)\)\s*\{[\s\S]{0,200}?return;\s*\}\s*setSaving\(true\);[\s\S]{0,200}?fetch\("\/api\/desktop-browser\/memory-hub"/
  );
  assert.match(hub, /await tidyAutofillMemories\(\)/);
  assert.match(hub, /整理重复记忆/);
  // Edits send only what changed, so an untouched page / portal binding is never rewritten
  assert.match(hub, /if \(scopeChanged\) \{/);
  assert.doesNotMatch(hub, /isPiiSafe|piiSafeMemoryCount/);
});
