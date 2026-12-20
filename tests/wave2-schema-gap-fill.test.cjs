const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const Module = require("node:module");
const ts = require("typescript");

const ROOT = path.resolve(__dirname, "..");

function loadTsModule(relPath, extraMocks = {}) {
  const cache = new Map();
  function resolveFile(base) {
    for (const candidate of [base, `${base}.ts`, `${base}.tsx`, `${base}.cjs`, path.join(base, "index.ts")]) {
      if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) return candidate;
    }
    throw new Error(`Cannot resolve ${base}`);
  }
  function loadAbsolute(absPath) {
    if (absPath.endsWith(".cjs") || absPath.endsWith(".js")) return require(absPath);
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
      if (Object.prototype.hasOwnProperty.call(extraMocks, id)) return extraMocks[id];
      if (id.startsWith("@/")) return loadAbsolute(resolveFile(path.join(ROOT, "src", id.slice(2))));
      if (id.startsWith("./") || id.startsWith("../")) {
        return loadAbsolute(resolveFile(path.resolve(path.dirname(absPath), id)));
      }
      return origRequire(id);
    };
    mod._compile(outputText, absPath);
    return mod.exports;
  }
  return loadAbsolute(path.join(ROOT, relPath));
}

// ============================================================================
// 1. Schema round-trip, 4000-char cap, backwards compatibility, AI privacy
// ============================================================================

test("Wave 2: all new scalar & repeatable sub-fields survive parseApplicationProfile without truncation", () => {
  const appProfile = loadTsModule("src/lib/application-profile.ts");
  const longSelfIntro = "我热爱系统工程与算法研发。".repeat(180); // > 2100 chars
  assert.ok(longSelfIntro.length > 1000 && longSelfIntro.length < 4000);
  const longCourses = "数据结构、操作系统、编译原理、计算机网络、分布式系统、".repeat(60); // > 1500 chars
  assert.ok(longCourses.length > 1000 && longCourses.length < 4000);

  const raw = {
    education: [
      {
        school: "示例理工大学",
        major: "计算机科学与技术",
        department: "计算机学院",
        degree: "硕士",
        gpa: "3.9",
        gpaScale: "4.0",
        rank: "前 5%",
        majorCategory: "工学",
        studyMode: "全日制",
        duration: "3年",
        degreeType: "学术型硕士",
        degreeStatus: "在读",
        isDirectPhd: "否",
        isExchange: "是",
        overseasDuration: "1学期",
        campusZone: "北校区",
        advisor: "绝密导师李教授",
        schoolCity: "北京",
        schoolRole: "研究生助教",
        courses: longCourses,
        start: "2024-09",
        end: "2027-06",
      },
    ],
    experiences: [
      {
        company: "示例科技",
        role: "算法实习生",
        department: "基础架构部",
        location: "上海",
        industry: "互联网",
        supervisor: "绝密汇报对象王总",
        salary: "绝密实习薪资8888元/月",
        leaveReason: "实习期满",
        referenceName: "绝密证明人赵某",
        referenceContact: "绝密证明人电话13900001111",
        assessment: "绩效优秀，提前达成核心指标",
        start: "2025-06",
        end: "2025-09",
        description: "负责分布式调度优化",
      },
    ],
    projects: [
      {
        name: "智能排程系统",
        role: "核心研发",
        start: "2025-01",
        end: "2025-05",
        description: "构建大规模任务调度引擎",
        responsibilities: "设计核心启发式算法",
        outcome: "吞吐提升 42%，落地 3 条产线",
        link: "https://example.invalid/sched",
        teamSize: "5",
      },
    ],
    campus: [
      {
        name: "校研究生会",
        department: "学术科技部",
        role: "部长",
        level: "校级",
        start: "2024-09",
        end: "2025-06",
        description: "统筹学术论坛",
      },
    ],
    certifications: [
      {
        name: "软件设计师",
        category: "职业资格",
        issuer: "工信部教育与考试中心",
        date: "2024-05",
        expiryDate: "长期",
        score: "合格",
        number: "CERT-SECRET-8888",
        description: "中级职称资格",
      },
    ],
    papers: [
      {
        title: "Adaptive Scheduling at Scale",
        type: "论文",
        journal: "IEEE TPDS",
        academicLevel: "CCF-A",
        patentNo: "CN202500001A",
        isFirstOrCorresponding: "是",
        publishDate: "2025-10",
        authorOrder: "第一作者",
        summary: "提出自适应调度算法",
      },
    ],
    languages: [
      {
        name: "CET-6",
        language: "英语",
        score: "612",
        date: "2023-12",
        proficiency: "熟练",
        listeningSpeaking: "良好",
        readingWriting: "精通",
        certificateName: "全国大学英语六级证书",
      },
    ],
    family: [
      {
        relation: "父亲",
        name: "绝密家人林某",
        birthDate: "1972-01",
        politics: "群众",
        employer: "示例制造厂",
        department: "绝密家人部门",
        position: "工程师",
        phone: "13800009999",
      },
    ],
    extras: {
      // New PERSONAL_FIELDS
      nationality: "中国",
      idIssueCountry: "中国",
      postalCode: "100084",
      landline: "010-88886666",
      homeAddress: "绝密家庭地址88号",
      householdAddress: "绝密户籍地址99号",
      homeCity: "江苏南京",
      gaokaoScore: "668",
      gaokaoTotal: "750",
      gaokaoRank: "1200",
      certificateNo: "PRIV-CERT-777",
      disciplineRecord: "绝密违纪字段无",
      legalRecord: "绝密违法字段无",
      medicalHistory: "绝密病史字段无",
      appliedBefore: "否",
      relativeInIndustry: "绝密亲友行业字段无",
      // New SOCIAL_FIELDS
      professionalTitle: "助理工程师",
      currentIndustry: "人工智能",
      currentOccupation: "算法工程师",
      // New EXTRA_FIELDS
      acceptConvert: "是",
      roleTransfer: "是",
      needHukou: "是",
      expatriationWilling: "否",
      expatriationDuration: "1年",
      expatriationRegions: "新加坡",
      secondTargetRole: "后端研发",
      secondTargetCity: "杭州",
      expectedIndustry: "机器人",
      expectedOccupation: "系统工程师",
      expectedSalaryMonthly: "25k",
      expectedSalaryAnnual: "35",
      linkedin: "https://www.linkedin.com/in/example-user",
      workAuthorization: "中国公民无需签证",
      requiresSponsorship: "否",
      selfIntro: longSelfIntro,
      courses: longCourses,
    },
  };

  const parsed = appProfile.parseApplicationProfile(raw);
  assert.equal(parsed.extras.selfIntro, longSelfIntro);
  assert.equal(parsed.extras.courses, longCourses);
  assert.equal(parsed.education[0].gpaScale, "4.0");
  assert.equal(parsed.education[0].advisor, "绝密导师李教授");
  assert.equal(parsed.education[0].courses, longCourses);
  assert.equal(parsed.experiences[0].supervisor, "绝密汇报对象王总");
  assert.equal(parsed.experiences[0].assessment, "绩效优秀，提前达成核心指标");
  assert.equal(parsed.projects[0].outcome, "吞吐提升 42%，落地 3 条产线");
  assert.equal(parsed.campus[0].department, "学术科技部");
  assert.equal(parsed.certifications[0].expiryDate, "长期");
  assert.equal(parsed.papers[0].academicLevel, "CCF-A");
  assert.equal(parsed.papers[0].patentNo, "CN202500001A");
  assert.equal(parsed.papers[0].isFirstOrCorresponding, "是");
  assert.equal(parsed.languages[0].proficiency, "熟练");
  assert.equal(parsed.languages[0].listeningSpeaking, "良好");
  assert.equal(parsed.languages[0].readingWriting, "精通");
  assert.equal(parsed.languages[0].certificateName, "全国大学英语六级证书");
  assert.equal(parsed.family[0].department, "绝密家人部门");
  assert.equal(parsed.extras.relativeInIndustry, "绝密亲友行业字段无");
  assert.equal(parsed.extras.linkedin, "https://www.linkedin.com/in/example-user");
  assert.equal(parsed.extras.expectedSalaryAnnual, "35");
  assert.equal(parsed.extras.expectedSalaryMonthly, "25k");

  // Backwards compatibility: minimal legacy rows default new fields to ""
  const legacyParsed = appProfile.parseApplicationProfile({
    education: [{ school: "旧学校", major: "数学", degree: "本科", start: "2020-09", end: "2024-06" }],
    experiences: [{ company: "旧公司", role: "开发", start: "2023-06", end: "2023-09", description: "做开发" }],
    projects: [{ name: "旧项目", role: "成员", start: "2023-01", end: "2023-03", description: "d", responsibilities: "r" }],
    campus: [{ name: "旧社团", role: "干事", level: "院级", start: "2021-09", end: "2022-06", description: "" }],
    family: [{ relation: "母亲", name: "某母", birthDate: "", politics: "", employer: "", position: "", phone: "" }],
  });
  assert.equal(legacyParsed.education[0].gpaScale, undefined);
  assert.equal(legacyParsed.experiences[0].location, undefined);
  assert.equal(legacyParsed.projects[0].outcome, undefined);
  assert.equal(legacyParsed.campus[0].department, undefined);
  assert.equal(legacyParsed.family[0].department, undefined);

  // Cap check: >4000 char single value fails extras validation (salvaged to {})
  const tooLong = appProfile.applicationProfileSchema.safeParse({ extras: { selfIntro: "a".repeat(4001) } });
  assert.equal(tooLong.success, false);

  // Privacy: private fields MUST NEVER enter describeApplicationProfile AI digest
  const digest = appProfile.describeApplicationProfile(parsed);
  for (const secret of [
    "010-88886666",
    "绝密家庭地址88号",
    "绝密户籍地址99号",
    "PRIV-CERT-777",
    "绝密违纪字段无",
    "绝密违法字段无",
    "绝密病史字段无",
    "绝密亲友行业字段无",
    "绝密导师李教授",
    "绝密汇报对象王总",
    "绝密实习薪资8888元/月",
    "绝密证明人赵某",
    "绝密证明人电话13900001111",
    "CERT-SECRET-8888",
    "绝密家人林某",
    "绝密家人部门",
  ]) {
    assert.equal(digest.includes(secret), false, `AI digest leaked private value: ${secret}`);
  }
  // Safe non-private fields SHOULD appear in AI digest
  for (const safe of [
    "国籍：中国",
    "职称：助理工程师",
    "LinkedIn主页：https://www.linkedin.com/in/example-user",
    "吞吐提升 42%，落地 3 条产线",
    "CCF-A",
    "学术科技部",
    "熟练",
  ]) {
    assert.ok(digest.includes(safe), `AI digest missing safe value: ${safe}`);
  }
});

// ============================================================================
// 2. Dynamic PROFILE_REF_REGEX & PORTABLE_MAPPING_REF_REGEX
// ============================================================================

test("Wave 2: dynamic PROFILE_REF_REGEX and PORTABLE_MAPPING_REF_REGEX accept all new scalar & row sub-fields", () => {
  const readiness = loadTsModule("src/lib/autofill-readiness.ts");
  const appProfile = loadTsModule("src/lib/application-profile.ts");
  const { PROFILE_REF_REGEX, PORTABLE_MAPPING_REF_REGEX, profileRefLabel } = readiness;

  for (const f of [...appProfile.EXTRA_FIELDS, ...appProfile.PERSONAL_FIELDS, ...appProfile.SOCIAL_FIELDS]) {
    assert.ok(PROFILE_REF_REGEX.test(f.key), `PROFILE_REF_REGEX rejected scalar: ${f.key}`);
    assert.ok(PORTABLE_MAPPING_REF_REGEX.test(f.key), `PORTABLE_MAPPING_REF_REGEX rejected scalar: ${f.key}`);
  }

  const schemaPairs = [
    ["education", appProfile.educationSchema],
    ["experience", appProfile.experienceSchema],
    ["project", appProfile.projectSchema],
    ["award", appProfile.awardSchema],
    ["campus", appProfile.campusSchema],
    ["skill", appProfile.skillSchema],
    ["language", appProfile.languageSchema],
    ["paper", appProfile.paperSchema],
    ["certification", appProfile.certificationSchema],
    ["family", appProfile.familyMemberSchema],
  ];
  for (const [category, schema] of schemaPairs) {
    assert.ok(PROFILE_REF_REGEX.test(`summary:${category}`), `Missing summary:${category}`);
    assert.ok(PORTABLE_MAPPING_REF_REGEX.test(`summary:${category}`), `Missing portable summary:${category}`);
    for (const field of Object.keys(schema.shape)) {
      const ref = `row:${category}:0:${field}`;
      assert.ok(PROFILE_REF_REGEX.test(ref), `PROFILE_REF_REGEX rejected ${ref}`);
      assert.ok(PORTABLE_MAPPING_REF_REGEX.test(ref), `PORTABLE_MAPPING_REF_REGEX rejected ${ref}`);
      assert.ok(PROFILE_REF_REGEX.test(`row:${category}:memory:m1:r1:${field}`), `Missing memory ref for ${ref}`);
      assert.equal(PORTABLE_MAPPING_REF_REGEX.test(`row:${category}:memory:m1:r1:${field}`), false, `Portable must reject memory ref for ${ref}`);
      const label = profileRefLabel(ref);
      assert.ok(!label.includes(field), `Missing Chinese label for ${ref} (got: ${label})`);
    }
  }

  for (const invalid of ["", "bogusKey", "row:education:0:nonExistent", "row:unknown:0:name", "summary:unknown", "custom:a:b"]) {
    assert.equal(PROFILE_REF_REGEX.test(invalid), false, `Should reject invalid ref: ${invalid}`);
    assert.equal(PORTABLE_MAPPING_REF_REGEX.test(invalid), false, `Portable should reject invalid ref: ${invalid}`);
  }
});

// ============================================================================
// 3. SAFE_CROSS_TENANT_REF policy
// ============================================================================

test("Wave 2: SAFE_CROSS_TENANT_REF allows safe non-private scalar refs and blocks private/compliance/family refs", () => {
  const { SAFE_CROSS_TENANT_REF } = loadTsModule("src/lib/ats-family.ts");

  const allowed = [
    "acceptRelocate",
    "acceptConvert",
    "roleTransfer",
    "masterType",
    "bloodType",
    "nationality",
    "idIssueCountry",
    "postalCode",
    "homeCity",
    "gaokaoScore",
    "gaokaoTotal",
    "gaokaoRank",
    "appliedBefore",
    "professionalTitle",
    "currentIndustry",
    "currentOccupation",
    "expatriationWilling",
    "expatriationDuration",
    "expatriationRegions",
    "secondTargetRole",
    "secondTargetCity",
    "expectedIndustry",
    "expectedOccupation",
    "expectedSalaryMonthly",
    "expectedSalaryAnnual",
    "linkedin",
    "workAuthorization",
    "requiresSponsorship",
    "needHukou",
  ];
  for (const ref of allowed) {
    assert.ok(SAFE_CROSS_TENANT_REF.test(ref), `Expected SAFE_CROSS_TENANT_REF to allow: ${ref}`);
  }

  const blocked = [
    "landline",
    "homeAddress",
    "householdAddress",
    "certificateNo",
    "disciplineRecord",
    "legalRecord",
    "medicalHistory",
    "relativeInIndustry",
    "relativeInCompany",
    "idType",
    "idNumber",
    "passportNumber",
    "currentSalary",
    "nonCompete",
    "phone",
    "email",
    "wechat",
    "qq",
    "address",
    "emergencyName",
    "emergencyRelation",
    "emergencyPhone",
    "family:0:name",
    "row:family:0:name",
    "row:family:0:department",
    "summary:family",
    "custom:bank_card",
  ];
  for (const ref of blocked) {
    assert.equal(SAFE_CROSS_TENANT_REF.test(ref), false, `Expected SAFE_CROSS_TENANT_REF to block: ${ref}`);
  }
});

// ============================================================================
// 4. profile-learning.ts: disambiguation, normalization, dedupe, undoLearned
// ============================================================================

test("Wave 2: profileKeyForLabel accurately distinguishes colliding CN/EN labels", () => {
  const { profileKeyForLabel } = loadTsModule("src/lib/profile-learning.ts");
  const cases = [
    ["期望年薪", "expectedSalaryAnnual"],
    ["期望税前年薪（万元）", "expectedSalaryAnnual"],
    ["期望薪资（万元/年）", "expectedSalaryAnnual"],
    ["Expected annual salary", "expectedSalaryAnnual"],
    ["期望月薪", "expectedSalaryMonthly"],
    ["期望税前月薪", "expectedSalaryMonthly"],
    ["期望薪资（元/月）", "expectedSalaryMonthly"],
    ["Expected monthly salary", "expectedSalaryMonthly"],
    ["期望薪资", "expectedSalary"],
    ["期望税后月薪", null],
    ["高考总分", "gaokaoTotal"],
    ["高考成绩", "gaokaoScore"],
    ["高考省排名", "gaokaoRank"],
    ["专业排名", "rank"],
    ["家庭所在城市", "homeCity"],
    ["当前城市", null], // note: currentCity uses 现居 / 所在城市 / 居住城市 / city
    ["现居城市", "currentCity"],
    ["家庭地址", "homeAddress"],
    ["户籍地址", "householdAddress"],
    ["户籍所在地", "householdPlace"],
    ["通讯地址", "address"],
    ["证件签发国家/地区", "idIssueCountry"],
    ["国籍", "nationality"],
    ["所在国家/地区", "country"],
    ["第二意向岗位", "secondTargetRole"],
    ["第二意向工作地", "secondTargetCity"],
    ["期望岗位", "targetRole"],
    ["意向城市", "preferredCities"],
    ["LinkedIn主页", "linkedin"],
    ["个人主页", "homepage"],
    ["邮编", "postalCode"],
    ["职称", "professionalTitle"],
    ["婚育状况", "marital"],
    ["是否落户", "needHukou"],
    ["是否接受转正", "acceptConvert"],
    ["是否服从岗位调配", "roleTransfer"],
    ["是否接受海外外派", "expatriationWilling"],
    ["可接受外派时长", "expatriationDuration"],
    ["外派意向地区", "expatriationRegions"],
    ["工作许可/签证状态", "workAuthorization"],
    ["是否需要签证赞助", "requiresSponsorship"],
    ["导师姓名", "advisor"],
    ["导师研究组", null],
    ["英语水平", "english"],
    ["自我评价", "selfIntro"],
    ["固定电话", "landline"],
    ["证书编号", "certificateNo"],
    ["是否有违纪处分或解雇记录", "disciplineRecord"],
    ["是否有违法犯罪记录", "legalRecord"],
    ["是否有重大病史", "medicalHistory"],
    ["是否曾申请本公司职位", "appliedBefore"],
    ["亲友是否经营或从事本行业", "relativeInIndustry"],
    ["有无亲属在应聘单位", "relativeInCompany"],
    ["现从事行业", "currentIndustry"],
    ["现从事职业", "currentOccupation"],
    ["期望从事行业", "expectedIndustry"],
    ["期望从事职业", "expectedOccupation"],
  ];
  for (const [label, expected] of cases) {
    assert.equal(profileKeyForLabel(label), expected, `Label "${label}" mapped to ${profileKeyForLabel(label)}, expected ${expected}`);
  }
});

test("Wave 2: learnFromPage normalizes, deduplicates, learns >1000-char selfIntro, and undoLearned reverts cleanly", () => {
  const learning = loadTsModule("src/lib/profile-learning.ts");
  const appProfile = loadTsModule("src/lib/application-profile.ts");
  const base = appProfile.parseApplicationProfile({
    extras: { postalCode: "210000" },
    customFields: [{ id: "cf-1", label: "意向部门", value: "" }],
  });
  const longIntro = "具备扎实的后端与算法工程能力。".repeat(100); // 1500 chars

  const res = learning.learnFromPage(
    base,
    { preferredCities: null },
    {
      answers: [
        // Normalized duplicate of existing postalCode ("２１００００" === "210000") -> consumed silently, no learned record
        { questionLabel: "邮编", profileKey: learning.profileKeyForLabel("邮编"), answer: "  ２１００００  " },
        // Learned via canonical profileKeyForLabel -> learnFromPage flow (same as profile-backlog)
        { questionLabel: "证件签发国家/地区", profileKey: learning.profileKeyForLabel("证件签发国家/地区"), answer: "  中国  " },
        { questionLabel: "LinkedIn主页", profileKey: learning.profileKeyForLabel("LinkedIn主页"), answer: "https://www.linkedin.com/in/alice-demo" },
        { questionLabel: "国籍", profileKey: learning.profileKeyForLabel("国籍"), answer: "中国" },
        { questionLabel: "职称", profileKey: learning.profileKeyForLabel("职称"), answer: "助理工程师" },
        { questionLabel: "是否有违纪处分或解雇记录", profileKey: learning.profileKeyForLabel("是否有违纪处分或解雇记录"), answer: "否。" },
        { questionLabel: "自我评价", profileKey: learning.profileKeyForLabel("自我评价"), answer: longIntro },
        { questionLabel: "期望年薪", profileKey: learning.profileKeyForLabel("期望年薪"), answer: "32" },
        { questionLabel: "期望月薪", profileKey: learning.profileKeyForLabel("期望月薪"), answer: "22k" },
        { questionLabel: "高考总分", profileKey: learning.profileKeyForLabel("高考总分"), answer: "７５０" },
        { questionLabel: "高考成绩", profileKey: learning.profileKeyForLabel("高考成绩"), answer: "６６０" },
        { questionLabel: "意向部门", answer: "基础架构" },
      ],
      records: [],
      sourceUrl: "https://example.invalid/campus",
      variantActive: false,
      effectiveExtras: { postalCode: "210000" },
      memories: [],
      now: new Date("2026-12-20T12:00:00Z"),
    }
  );

  assert.equal(res.profile.extras.postalCode, "210000");
  assert.equal(res.consumedAnswers.has(0), true);
  assert.equal(res.learned.some((x) => x.label === "邮编"), false);

  assert.equal(res.profile.extras.idIssueCountry, "中国");
  assert.equal(res.profile.extras.linkedin, "https://www.linkedin.com/in/alice-demo");
  assert.equal(res.profile.extras.nationality, "中国");
  assert.equal(res.profile.extras.professionalTitle, "助理工程师");
  assert.equal(res.profile.extras.disciplineRecord, "否");
  assert.equal(res.profile.extras.selfIntro, longIntro);
  assert.equal(res.profile.extras.expectedSalaryAnnual, "32");
  assert.equal(res.profile.extras.expectedSalaryMonthly, "22k");
  assert.equal(res.profile.extras.gaokaoTotal, "750");
  assert.equal(res.profile.extras.gaokaoScore, "660");
  assert.equal(res.profile.customFields[0].value, "基础架构");

  // Re-running with the exact same values must NOT create duplicate learned entries
  const res2 = learning.learnFromPage(
    res.profile,
    { preferredCities: null },
    {
      answers: [
        { questionLabel: "LinkedIn主页", profileKey: learning.profileKeyForLabel("LinkedIn主页"), answer: "https://www.linkedin.com/in/alice-demo/" },
        { questionLabel: "高考成绩", profileKey: learning.profileKeyForLabel("高考成绩"), answer: "660" },
      ],
      records: [],
      sourceUrl: "https://example.invalid/campus",
      variantActive: false,
      effectiveExtras: res.profile.extras,
      memories: [],
      now: new Date("2026-12-20T12:05:00Z"),
    }
  );
  assert.equal(res2.learned.length, 0);
  assert.equal(res2.changed, false);

  // Modify one learned field manually; undoLearned must revert untouched extras/custom and keep manual edit
  res.profile.extras.professionalTitle = "工程师";
  const ids = res.learned.map((item) => item.id);
  const undone = learning.undoLearned(res.profile, { preferredCities: null }, ids);
  assert.equal(undone.kept, 1);
  assert.equal(undone.undone, ids.length - 1);
  assert.equal(undone.profile.extras.professionalTitle, "工程师");
  assert.equal(undone.profile.extras.idIssueCountry, undefined);
  assert.equal(undone.profile.extras.linkedin, undefined);
  assert.equal(undone.profile.extras.selfIntro, undefined);
  assert.equal(undone.profile.extras.gaokaoTotal, undefined);
  assert.equal(undone.profile.extras.gaokaoScore, undefined);
  assert.equal(undone.profile.extras.postalCode, "210000");
  assert.equal(undone.profile.customFields[0].value, "");
});

// ============================================================================
// 5. /api/desktop-browser/profile route exposes new fields & filters AI digest
// ============================================================================

test("Wave 2: profile GET route exposes all new fields and keeps private fields out of AI extra digest", async () => {
  const longIntro = "AI 领域系统工程师。".repeat(120);
  const fakeUser = {
    id: "u1",
    name: "张明",
    phone: "13800001111",
    contactEmail: "zm@example.invalid",
    gender: "男",
    birthDate: "2001-01-01",
    school: "示例大学",
    targetTrack: "校招",
    graduationYear: 2027,
    preferredCities: "上海",
    autofillMappings: [],
    applicationProfile: {
      education: [{ school: "示例大学", major: "计算机", degree: "硕士", gpaScale: "4.0", advisor: "绝密导师" }],
      experiences: [{ company: "示例科技", role: "实习", supervisor: "绝密上级", salary: "绝密薪资" }],
      projects: [{ name: "P1", outcome: "提升30%" }],
      campus: [{ name: "学生会", department: "宣传部" }],
      languages: [{ name: "CET-6", score: "600", proficiency: "熟练" }],
      papers: [{ title: "Paper 1", academicLevel: "CCF-A" }],
      certifications: [{ name: "软考", number: "SECRET-CERT", expiryDate: "2029-01" }],
      family: [{ relation: "父亲", name: "绝密父亲", department: "绝密单位部门" }],
      extras: {
        nationality: "中国",
        idIssueCountry: "中国",
        postalCode: "200000",
        landline: "021-12345678",
        homeAddress: "绝密家庭地址",
        householdAddress: "绝密户籍地址",
        homeCity: "南京",
        gaokaoScore: "655",
        gaokaoTotal: "750",
        gaokaoRank: "2100",
        certificateNo: "PRIV-NO-1",
        disciplineRecord: "绝密违纪",
        legalRecord: "绝密违法",
        medicalHistory: "绝密病史",
        appliedBefore: "否",
        relativeInIndustry: "绝密亲友行业",
        professionalTitle: "助理工程师",
        currentIndustry: "互联网",
        currentOccupation: "研发工程师",
        acceptConvert: "是",
        roleTransfer: "是",
        expatriationWilling: "否",
        expatriationDuration: "1年",
        expatriationRegions: "欧洲",
        secondTargetRole: "测试开发",
        secondTargetCity: "杭州",
        expectedIndustry: "AI",
        expectedOccupation: "算法",
        expectedSalaryMonthly: "25k",
        expectedSalaryAnnual: "35",
        linkedin: "https://www.linkedin.com/in/zm",
        workAuthorization: "中国公民",
        requiresSponsorship: "否",
        selfIntro: longIntro,
      },
    },
  };

  const route = loadTsModule("src/app/api/desktop-browser/profile/route.ts", {
    "next/server": {
      NextResponse: {
        json: (body, init) =>
          new Response(JSON.stringify(body), { status: init?.status || 200, headers: { "Content-Type": "application/json" } }),
      },
    },
    "@/lib/session": { requireUser: async () => fakeUser },
    "@/lib/db": {
      db: {
        autofillAnswer: { findMany: async () => [] },
        applicationMemory: { findMany: async () => [] },
        position: { findFirst: async () => null },
      },
    },
  });

  const res = await route.GET(new Request("http://localhost/api/desktop-browser/profile?url=https://jobs.mokahr.com/apply"));
  assert.equal(res.status, 200);
  const body = await res.json();

  assert.equal(body.nationality, "中国");
  assert.equal(body.idIssueCountry, "中国");
  assert.equal(body.postalCode, "200000");
  assert.equal(body.landline, "021-12345678");
  assert.equal(body.homeCity, "南京");
  assert.equal(body.professionalTitle, "助理工程师");
  assert.equal(body.acceptConvert, "是");
  assert.equal(body.linkedin, "https://www.linkedin.com/in/zm");
  assert.equal(body.expectedSalaryMonthly, "25k");
  assert.equal(body.expectedSalaryAnnual, "35");
  assert.equal(body.selfIntro, longIntro);
  assert.equal(body.education[0].gpaScale, "4.0");
  assert.equal(body.projects[0].outcome, "提升30%");
  assert.equal(body.campus[0].department, "宣传部");
  assert.equal(body.family[0].department, "绝密单位部门");

  for (const secret of [
    "021-12345678",
    "绝密家庭地址",
    "绝密户籍地址",
    "PRIV-NO-1",
    "绝密违纪",
    "绝密违法",
    "绝密病史",
    "绝密亲友行业",
    "绝密导师",
    "绝密上级",
    "绝密薪资",
    "SECRET-CERT",
    "绝密父亲",
    "绝密单位部门",
  ]) {
    assert.equal(body.extra.includes(secret), false, `profile.extra leaked private value: ${secret}`);
  }
});
