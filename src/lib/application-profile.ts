import { z } from "zod";

// Plain module (not "use server") — schema + helpers shared by the settings
// card, the account actions, and the desktop-browser profile route.

export const educationSchema = z.object({
  school: z.string().trim().max(80).default(""),
  major: z.string().trim().max(80).default(""),
  /** 院系 / 学院, asked separately from the major on many forms. */
  department: z.string().trim().max(80).default(""),
  /** 本科 / 硕士 / 博士 / 大专 … free text. */
  degree: z.string().trim().max(40).default(""),
  gpa: z.string().trim().max(40).default(""),
  /** 绩点满分制，如 4.0 / 5.0 / 100。 */
  gpaScale: z.string().trim().max(20).optional(),
  /** 成绩 / 专业排名，如 前 10% / 5/120。 */
  rank: z.string().trim().max(40).optional(),
  /** 学科门类 / 专业类别，如 工学 / 理学。 */
  majorCategory: z.string().trim().max(60).optional(),
  /** 学习方式，如 全日制 / 非全日制 / 在职。 */
  studyMode: z.string().trim().max(40).optional(),
  /** 学制，如 4年 / 3年 / 2年。 */
  duration: z.string().trim().max(20).optional(),
  /** 学位类型，如 学士 / 学术型硕士 / 专业型硕士。 */
  degreeType: z.string().trim().max(40).optional(),
  /** 学位/学籍状态，如 在读 / 已毕业 / 预计毕业。 */
  degreeStatus: z.string().trim().max(40).optional(),
  /** 是否直博 / 硕博连读。 */
  isDirectPhd: z.string().trim().max(10).optional(),
  /** 是否为交换生。 */
  isExchange: z.string().trim().max(10).optional(),
  /** 海外学习 / 交换时长。 */
  overseasDuration: z.string().trim().max(40).optional(),
  /** 所在校区。 */
  campusZone: z.string().trim().max(80).optional(),
  /** 导师姓名（仅存本机用于填表，不发给 AI）。 */
  advisor: z.string().trim().max(60).optional(),
  /** 学校所在城市。 */
  schoolCity: z.string().trim().max(60).optional(),
  /** 校内职务。 */
  schoolRole: z.string().trim().max(80).optional(),
  /** 主修课程。 */
  courses: z.string().trim().max(4000).optional(),
  /** yyyy-MM, whatever the user typed is kept; the filler normalises. */
  start: z.string().trim().max(20).default(""),
  end: z.string().trim().max(20).default(""),
});

export const experienceSchema = z.object({
  company: z.string().trim().max(80).default(""),
  role: z.string().trim().max(80).default(""),
  /** 所在部门, asked beside the employer on 国企 / 运营商 forms. */
  department: z.string().trim().max(80).default(""),
  /** 工作地点 / 城市。 */
  location: z.string().trim().max(80).optional(),
  /** 所属行业。 */
  industry: z.string().trim().max(80).optional(),
  /** 汇报对象 / 直属上级（仅存本机用于填表，不发给 AI）。 */
  supervisor: z.string().trim().max(60).optional(),
  /** 薪资（仅存本机用于填表，不发给 AI）。 */
  salary: z.string().trim().max(60).optional(),
  /** 离职原因。 */
  leaveReason: z.string().trim().max(200).optional(),
  /** 证明人姓名（仅存本机用于填表，不发给 AI）。 */
  referenceName: z.string().trim().max(60).optional(),
  /** 证明人联系方式（仅存本机用于填表，不发给 AI）。 */
  referenceContact: z.string().trim().max(80).optional(),
  /** 工作业绩 / 自我评价 / 考核。 */
  assessment: z.string().trim().max(2000).optional(),
  start: z.string().trim().max(20).default(""),
  end: z.string().trim().max(20).default(""),
  description: z.string().trim().max(5000).default(""),
});

export const projectSchema = z.object({
  name: z.string().trim().max(120).default(""),
  role: z.string().trim().max(80).default(""),
  start: z.string().trim().max(20).default(""),
  end: z.string().trim().max(20).default(""),
  description: z.string().trim().max(5000).default(""),
  responsibilities: z.string().trim().max(5000).default(""),
  /** 项目成果。 */
  outcome: z.string().trim().max(3000).optional(),
  link: z.string().trim().max(500).default(""),
  teamSize: z.string().trim().max(20).default(""),
});

export const awardSchema = z.object({
  name: z.string().trim().max(120).default(""),
  issuer: z.string().trim().max(120).default(""),
  level: z.string().trim().max(80).default(""),
  date: z.string().trim().max(20).default(""),
  description: z.string().trim().max(3000).default(""),
});

/** 校园经历 / 学生工作: a club, student union or class role (组织、职务、级别). */
export const campusSchema = z.object({
  name: z.string().trim().max(120).default(""),
  /** 所属部门。 */
  department: z.string().trim().max(80).optional(),
  role: z.string().trim().max(80).default(""),
  level: z.string().trim().max(40).default(""),
  start: z.string().trim().max(20).default(""),
  end: z.string().trim().max(20).default(""),
  description: z.string().trim().max(3000).default(""),
});

/** 专业技能 / 技能特长: one skill per row (技能名称、掌握程度、类别). */
export const skillSchema = z.object({
  name: z.string().trim().max(80).default(""),
  /** 了解 / 熟悉 / 熟练 / 精通 … matched to the nearest option on the page. */
  level: z.string().trim().max(40).default(""),
  category: z.string().trim().max(40).default(""),
  description: z.string().trim().max(1000).default(""),
});

/** 语言成绩: one exam per row (CET-6 580, 雅思 7.0) — forms ask for the score on its own. */
export const languageSchema = z.object({
  /** The exam or certificate: CET-6 / 雅思 / 托福 / 日语 N2 … */
  name: z.string().trim().max(60).default(""),
  /** 语种, 英语 when left blank. */
  language: z.string().trim().max(20).default(""),
  score: z.string().trim().max(20).default(""),
  date: z.string().trim().max(20).default(""),
  /** 熟练程度（如 熟练 / 精通 / 母语）。 */
  proficiency: z.string().trim().max(40).optional(),
  /** 听说能力 / 分数。 */
  listeningSpeaking: z.string().trim().max(40).optional(),
  /** 读写能力 / 分数。 */
  readingWriting: z.string().trim().max(40).optional(),
  /** 证书名称。 */
  certificateName: z.string().trim().max(80).optional(),
});

/** 家庭成员: 央国企 / 银行的表几乎都要，一位一条。 */
export const familyMemberSchema = z.object({
  relation: z.string().trim().max(20).default(""),
  name: z.string().trim().max(40).default(""),
  birthDate: z.string().trim().max(20).default(""),
  politics: z.string().trim().max(20).default(""),
  employer: z.string().trim().max(120).default(""),
  /** 所在部门。 */
  department: z.string().trim().max(80).optional(),
  position: z.string().trim().max(60).default(""),
  phone: z.string().trim().max(30).default(""),
});

/** 学术成果 / 论文 / 专著 / 专利: 一篇/一项一条，与旧单条毕业论文 extras.thesis 完全向后兼容。 */
export const paperSchema = z.object({
  title: z.string().trim().max(200).default(""),
  /** 论文 / 专利 / 专著 / 软著 … */
  type: z.string().trim().max(40).default(""),
  /** 期刊 / 会议 / 出版社 / 专利号或公开号 */
  journal: z.string().trim().max(160).default(""),
  /** 期刊 / 会议级别，如 SCI Q1 / CCF-A / 核心。 */
  academicLevel: z.string().trim().max(60).optional(),
  /** 专利号 / 公开号。 */
  patentNo: z.string().trim().max(80).optional(),
  /** 是否第一作者 / 通讯作者。 */
  isFirstOrCorresponding: z.string().trim().max(20).optional(),
  /** 发表 / 公开时间 yyyy-MM */
  publishDate: z.string().trim().max(20).default(""),
  /** 第一作者 / 共同第一作者 / 第二作者 / 通讯作者 … */
  authorOrder: z.string().trim().max(40).default(""),
  /** 简介 / 主要内容 / 个人贡献 */
  summary: z.string().trim().max(3000).default(""),
});

/** 资格 / 技能证书: 一本证书一条，与旧单行文本 extras.certificates 完全向后兼容。 */
export const certificationSchema = z.object({
  name: z.string().trim().max(120).default(""),
  /** 证书类别。 */
  category: z.string().trim().max(60).optional(),
  /** 颁发 / 发证机构 */
  issuer: z.string().trim().max(120).default(""),
  /** 获得 / 发证时间 yyyy-MM */
  date: z.string().trim().max(20).default(""),
  /** 有效期至 yyyy-MM */
  expiryDate: z.string().trim().max(20).optional(),
  /** 等级 / 成绩（如 二级 / 优秀 / 85） */
  score: z.string().trim().max(60).default(""),
  /** 证书编号（仅存本机用于填表，不发给 AI） */
  number: z.string().trim().max(80).default(""),
  /** 证书补充说明。 */
  description: z.string().trim().max(1000).optional(),
});

/**
 * 个人信息: what 央国企 / 银行 forms ask beyond the basics. `private` ones are
 * filled into forms only, and never reach the AI's description of the applicant.
 */
export const PERSONAL_FIELDS = [
  { key: "idType", label: "证件类型", hint: "居民身份证 / 护照", private: true },
  { key: "idNumber", label: "身份证号 / 证件号码", hint: "仅存本机用于填表，不发给 AI", private: true },
  { key: "passportNumber", label: "护照号", hint: "仅存本机用于填表，不发给 AI", private: true },
  { key: "partyDate", label: "入党 / 入团时间", hint: "2021-06" },
  { key: "birthplace", label: "出生地", hint: "江苏南京" },
  { key: "householdPlace", label: "户籍所在地", hint: "省 市 区" },
  { key: "householdType", label: "户口性质", hint: "城镇 / 农村" },
  { key: "sourcePlace", label: "生源地", hint: "高考所在省市" },
  { key: "archivePlace", label: "档案所在地", hint: "学校 / 人才中心" },
  { key: "marital", label: "婚姻状况", hint: "未婚", private: true },
  { key: "health", label: "健康状况", hint: "良好 / 健康", private: true },
  { key: "height", label: "身高（cm）", hint: "175", private: true },
  { key: "weight", label: "体重（kg）", hint: "65", private: true },
  { key: "colorVision", label: "色盲 / 色弱", hint: "无", private: true },
  { key: "bloodType", label: "血型", hint: "O 型", private: true },
  { key: "onlyChild", label: "是否独生子女", hint: "是 / 否", private: true },
  { key: "religion", label: "宗教信仰", hint: "无", private: true },
  { key: "relativeInCompany", label: "有无亲属在应聘单位", hint: "无", private: true },
  { key: "firstWorkDate", label: "参加工作时间", hint: "应届生可不填" },
  { key: "computerLevel", label: "计算机水平", hint: "国家二级 / 熟练使用 Office" },
  { key: "certificates", label: "职业资格 / 技能证书", hint: "无 / 软考中级" },
  { key: "campusZone", label: "所在校区", hint: "九龙湖校区" },
  { key: "failedCourses", label: "挂科门数", hint: "0" },
  { key: "advisor", label: "导师姓名", hint: "", private: true },
  { key: "emergencyName", label: "紧急联系人姓名", hint: "", private: true },
  { key: "emergencyRelation", label: "与紧急联系人关系", hint: "父亲 / 母亲", private: true },
  { key: "emergencyPhone", label: "紧急联系人电话", hint: "", private: true },
  { key: "nationality", label: "国籍", hint: "中国" },
  { key: "idIssueCountry", label: "证件签发国家/地区", hint: "中国" },
  { key: "postalCode", label: "邮编", hint: "210000" },
  { key: "landline", label: "固定电话", hint: "区号-号码（仅本机填表）", private: true },
  { key: "homeAddress", label: "家庭地址", hint: "省 市 区 街道（仅本机填表）", private: true },
  { key: "householdAddress", label: "户籍地址", hint: "身份证详细地址（仅本机填表）", private: true },
  { key: "homeCity", label: "家庭所在城市", hint: "省 市" },
  { key: "gaokaoScore", label: "高考成绩", hint: "650" },
  { key: "gaokaoTotal", label: "高考总分", hint: "750" },
  { key: "gaokaoRank", label: "高考省排名", hint: "5000 / 前 1%" },
  { key: "certificateNo", label: "证书编号", hint: "仅存本机用于填表，不发给 AI", private: true },
  { key: "disciplineRecord", label: "是否有违纪处分或解雇记录", hint: "否 / 无（仅本机填表）", private: true },
  { key: "legalRecord", label: "是否有违法犯罪记录", hint: "否 / 无（仅本机填表）", private: true },
  { key: "medicalHistory", label: "是否有重大病史", hint: "否 / 无（仅本机填表）", private: true },
  { key: "appliedBefore", label: "是否曾申请本公司职位", hint: "否" },
  { key: "relativeInIndustry", label: "亲友是否经营或从事本行业", hint: "否 / 无（仅本机填表）", private: true },
] as const;

export const SOCIAL_FIELDS = [
  { key: "employmentStatus", label: "目前状态", hint: "在职 / 离职 / 应届生 / 在校生" },
  { key: "workYears", label: "工作年限", hint: "如 3年 / 应届生 / 无经验" },
  { key: "currentSalary", label: "目前薪资", hint: "如 25k×14 / 面议（仅本地填表）", private: true },
  { key: "noticePeriod", label: "离职 / 到岗周期", hint: "如 1个月内 / 随时到岗 / 交接2周" },
  { key: "leaveReason", label: "离职原因", hint: "寻求更大发展空间 / 业务调整" },
  { key: "managementScale", label: "管理团队规模", hint: "如 无 / 带过3人小组" },
  { key: "nonCompete", label: "竞业协议", hint: "如 无竞业协议 / 已解除", private: true },
  { key: "professionalTitle", label: "职称", hint: "无 / 助理工程师 / 工程师" },
  { key: "currentIndustry", label: "现从事行业", hint: "如 互联网 / 半导体 / 智能制造" },
  { key: "currentOccupation", label: "现从事职业", hint: "如 软件工程师 / 产品经理" },
] as const;

export const EXTRA_FIELDS = [
  { key: "politics", label: "政治面貌", hint: "群众 / 共青团员 / 中共党员" },
  { key: "hometown", label: "籍贯", hint: "省 市" },
  { key: "ethnicity", label: "民族", hint: "汉族" },
  { key: "english", label: "英语水平", hint: "CET-6 580 / 雅思 7.0" },
  { key: "currentCity", label: "现居城市", hint: "" },
  // English portals ask for the country of residence; blank = worked out from 现居城市.
  { key: "country", label: "所在国家 / 地区", hint: "空着按现居城市判断，如 中国 / 新加坡" },
  { key: "targetRole", label: "期望岗位", hint: "数据分析 / 产品经理" },
  // Asked on most 国企 / 银行 forms; free text, filled as typed.
  { key: "expectedSalary", label: "期望薪资", hint: "面议 / 15k-20k" },
  { key: "availableFrom", label: "最早到岗时间", hint: "2026-07 / 随时" },
  { key: "internshipDuration", label: "可实习时长", hint: "6 个月，每周 5 天" },
  { key: "wechat", label: "微信号", hint: "" },
  // Seen typed by hand on 海尔 / 外企 forms after v1.22.
  { key: "englishName", label: "英文名", hint: "Eason / Yihong Chen" },
  { key: "exchange", label: "交换 / 海外经历", hint: "无 / 2023 春 某大学交换一学期" },
  { key: "address", label: "通讯地址", hint: "省 市 区 街道" },
  // Asked on most 校招 forms and missing before (seen filled by hand on 歌尔、中国移动、51job、Moka).
  { key: "researchDirection", label: "研究方向", hint: "强化学习控制 / 机器人运动控制" },
  // One-line 研究方向 boxes want the topic, not the paragraph: typed short by hand on 9 sites (v1.34).
  { key: "researchTopic", label: "研究方向（简短）", hint: "一句话方向名：多传感器融合导航；空着就从上面一栏取" },
  { key: "rank", label: "成绩排名", hint: "前 10% / 5/120" },
  // 北森 / iTalent ask it in the 硕士 block.
  { key: "masterType", label: "硕士类型（学硕 / 专硕）", hint: "学术型硕士 / 专业型硕士" },
  { key: "acceptAdjust", label: "是否接受调剂", hint: "是 / 否" },
  // 「是否接受工作地变更 / 可接受调剂工作地」: where, not which job.
  { key: "acceptRelocate", label: "是否接受调剂工作地", hint: "是 / 否" },
  // 国企 / 海康 / 浩鲸 forms ask where the opening was seen.
  { key: "jobSource", label: "招聘信息来源", hint: "学校就业网 / 公司官网 / 牛客" },
  { key: "courses", label: "主修课程", hint: "自动控制原理、机器人学、……", multiline: true },
  // Seen filled by hand on 腾讯、网易、歌尔、中国移动 after v1.20.
  { key: "qq", label: "QQ 号", hint: "" },
  { key: "homepage", label: "个人主页 / 作品链接", hint: "GitHub / 作品集 / 博客链接" },
  { key: "lab", label: "实验室 / 课题组", hint: "智能控制实验室" },
  { key: "hobbies", label: "兴趣爱好", hint: "篮球、摄影" },
  { key: "thesis", label: "毕业论文", hint: "题目，可加一两句简介", multiline: true },
  // Long text: most forms ask for it, and each direction wants its own version.
  { key: "selfIntro", label: "自我评价", hint: "3-5 句，突出与目标岗位相关的能力", multiline: true },
  // Wave 2: canonical intent, expatriation, split salary, and global portal fields.
  { key: "acceptConvert", label: "是否接受转正", hint: "是 / 否" },
  { key: "roleTransfer", label: "是否服从岗位调配", hint: "是 / 否" },
  { key: "needHukou", label: "是否落户", hint: "是 / 否" },
  { key: "expatriationWilling", label: "是否接受海外外派", hint: "是 / 否" },
  { key: "expatriationDuration", label: "可接受外派时长", hint: "如 1年 / 2年 / 不接受" },
  { key: "expatriationRegions", label: "外派意向地区", hint: "如 东南亚 / 欧洲 / 不限" },
  { key: "secondTargetRole", label: "第二意向岗位", hint: "备选投递岗位" },
  { key: "secondTargetCity", label: "第二意向工作地", hint: "备选城市" },
  { key: "expectedIndustry", label: "期望从事行业", hint: "如 人工智能 / 机器人 / 金融科技" },
  { key: "expectedOccupation", label: "期望从事职业", hint: "如 算法工程师 / 产品经理" },
  { key: "expectedSalaryMonthly", label: "期望税前月薪", hint: "如 20k / 15000-20000" },
  { key: "expectedSalaryAnnual", label: "期望税前年薪（万元）", hint: "如 30 / 25-35" },
  { key: "linkedin", label: "LinkedIn主页", hint: "https://www.linkedin.com/in/..." },
  { key: "workAuthorization", label: "工作许可/签证状态", hint: "如 中国公民无需签证 / OPT / H-1B" },
  { key: "requiresSponsorship", label: "是否需要签证赞助", hint: "否 / 是" },
] as const;

const extrasRecordSchema = z
  .record(z.string().max(80), z.string().trim().max(4000))
  .refine((rec) => {
    const keys = Object.keys(rec);
    if (keys.length > 150) return false;
    let total = 0;
    for (const k of keys) total += rec[k].length;
    return total <= 60_000;
  }, "扩展字段总长度超出限制")
  .default({});

/**
 * One fact the 网申浏览器 learned from a page the applicant filled by hand:
 * a blank 常问字段, a new 校园经历 row, or blanks of a saved row. `state` is
 * what was written (the value, or the row as JSON), so 撤销 only takes back
 * what is still exactly as learned.
 */
export const learnedEntrySchema = z.object({
  id: z.string().max(40),
  kind: z.enum(["fact", "add", "fill"]),
  ref: z.string().max(80),
  label: z.string().max(200),
  state: z.string().max(12000),
  added: z.record(z.string(), z.string().max(10000)).default({}),
  source: z.string().max(1000),
  captureKey: z.string().max(200).default(""),
  at: z.string().max(40),
  undone: z.boolean().default(false),
  /** False for what the 待核对 backlog wrote, until its notice is closed. */
  seen: z.boolean().default(true),
});
export type LearnedEntry = z.infer<typeof learnedEntrySchema>;

/**
 * 资料方案: a named alternative for a different direction (数据 vs 产品 …).
 * Education is the same person whatever the direction, so it stays shared;
 * which internships/projects to lead with and the extra fields (期望城市,
 * 英语 …) are what change, and each variant keeps its own full copy of them.
 */
export const profileVariantSchema = z.object({
  id: z.string().trim().min(1).max(40),
  name: z.string().trim().min(1, "方案名称必填").max(30),
  /** Picking this resume in the 网申浏览器 switches to this variant. */
  resumeVersionId: z.string().trim().max(40).nullish(),
  experiences: z.array(experienceSchema).max(20).default([]),
  projects: z.array(projectSchema).max(20).default([]),
  awards: z.array(awardSchema).max(30).optional(),
  campus: z.array(campusSchema).max(20).optional(),
  skills: z.array(skillSchema).max(30).optional(),
  languages: z.array(languageSchema).max(10).optional(),
  papers: z.array(paperSchema).max(30).optional(),
  certifications: z.array(certificationSchema).max(30).optional(),
  extras: extrasRecordSchema,
});

export const customFieldSchema = z.object({
  id: z.string().trim().min(1).max(40),
  label: z.string().trim().min(1).max(40),
  value: z.string().trim().max(500).default(""),
});
export type CustomField = z.infer<typeof customFieldSchema>;

const customFieldsArraySchema = z.preprocess(
  (val) =>
    Array.isArray(val)
      ? val.filter((item) => item && typeof item === "object" && String((item as { label?: unknown }).label ?? "").trim().length > 0)
      : val,
  z.array(customFieldSchema).max(40).default([])
);

export const applicationProfileSchema = z.object({
  education: z.array(educationSchema).max(10).default([]),
  experiences: z.array(experienceSchema).max(20).default([]),
  projects: z.array(projectSchema).max(20).default([]),
  awards: z.array(awardSchema).max(30).default([]),
  campus: z.array(campusSchema).max(20).default([]),
  skills: z.array(skillSchema).max(30).default([]),
  languages: z.array(languageSchema).max(10).default([]),
  papers: z.array(paperSchema).max(30).default([]),
  certifications: z.array(certificationSchema).max(30).default([]),
  family: z.array(familyMemberSchema).max(10).default([]),
  extras: extrasRecordSchema,
  /** User-defined personal slots (e.g. 银行卡号, 学号, 开户行), local-only and never sent to AI. */
  customFields: customFieldsArraySchema,
  variants: z.array(profileVariantSchema).max(100).default([]),
  /** What the 网申浏览器 wrote in by itself from hand-filled pages (for 撤销). */
  learned: z.array(learnedEntrySchema).max(80).default([]),
  /** Per-role pinned library attachment id (`photo`, `transcript`, `certificate`, ...). */
  pinnedAttachments: z.record(z.string(), z.string().trim().max(64)).optional(),
});

export type ApplicationProfile = z.infer<typeof applicationProfileSchema>;
export type ProfileVariant = z.infer<typeof profileVariantSchema>;

/**
 * The profile a 网申 is filled from: the default one, or with a variant's
 * experiences/projects/extras (and optional awards/campus/skills/languages) swapped in.
 * An unknown id falls back to the variant linked to `resumeVersionId`, then to the default.
 */
export function resolveProfileVariant(
  profile: ApplicationProfile,
  variantId?: string | null,
  resumeVersionId?: string | null
): { profile: ApplicationProfile; variant: ProfileVariant | null } {
  const variant =
    (variantId && profile.variants.find((v) => v.id === variantId)) ||
    (!variantId && resumeVersionId && profile.variants.find((v) => v.resumeVersionId === resumeVersionId)) ||
    null;
  if (!variant) return { profile, variant: null };
  return {
    profile: {
      ...profile,
      experiences: variant.experiences,
      projects: variant.projects,
      awards: variant.awards ?? profile.awards,
      campus: variant.campus ?? profile.campus,
      skills: variant.skills ?? profile.skills,
      languages: variant.languages ?? profile.languages,
      papers: variant.papers ?? profile.papers,
      certifications: variant.certifications ?? profile.certifications,
      extras: { ...profile.extras, ...variant.extras },
    },
    variant,
  };
}
export type EducationRow = z.infer<typeof educationSchema>;
export type ExperienceRow = z.infer<typeof experienceSchema>;
export type ProjectRow = z.infer<typeof projectSchema>;
export type AwardRow = z.infer<typeof awardSchema>;
export type CampusRow = z.infer<typeof campusSchema>;
export type SkillRow = z.infer<typeof skillSchema>;
export type LanguageRow = z.infer<typeof languageSchema>;
export type PaperRow = z.infer<typeof paperSchema>;
export type CertificationRow = z.infer<typeof certificationSchema>;

export const EMPTY_APPLICATION_PROFILE: ApplicationProfile = { education: [], experiences: [], projects: [], awards: [], campus: [], skills: [], languages: [], papers: [], certifications: [], family: [], extras: {}, customFields: [], variants: [], learned: [] };

export function parseApplicationProfile(raw: unknown): ApplicationProfile {
  const parsed = applicationProfileSchema.safeParse(raw);
  if (parsed.success) return parsed.data;
  // Salvage valid top-level sections individually so a single malformed field
  // (or an old 撤销 record) never wipes the user's entire profile on next save.
  if (raw && typeof raw === "object") {
    const obj = raw as Record<string, unknown>;
    const shape = applicationProfileSchema.shape;
    const salvaged: ApplicationProfile = {
      education: shape.education.safeParse(obj.education).data ?? [],
      experiences: shape.experiences.safeParse(obj.experiences).data ?? [],
      projects: shape.projects.safeParse(obj.projects).data ?? [],
      awards: shape.awards.safeParse(obj.awards).data ?? [],
      campus: shape.campus.safeParse(obj.campus).data ?? [],
      skills: shape.skills.safeParse(obj.skills).data ?? [],
      languages: shape.languages.safeParse(obj.languages).data ?? [],
      papers: shape.papers.safeParse(obj.papers).data ?? [],
      certifications: shape.certifications.safeParse(obj.certifications).data ?? [],
      family: shape.family.safeParse(obj.family).data ?? [],
      extras: shape.extras.safeParse(obj.extras).data ?? {},
      customFields: shape.customFields.safeParse(obj.customFields).data ?? [],
      variants: shape.variants.safeParse(obj.variants).data ?? [],
      learned: shape.learned.safeParse(obj.learned).data ?? [],
      pinnedAttachments: shape.pinnedAttachments.safeParse(obj.pinnedAttachments).data,
    };
    return salvaged;
  }
  return EMPTY_APPLICATION_PROFILE;
}

const EMPTY_PLACEHOLDER_RE = /^(?:无|暂无|没有|无证书|无论文|none|n\/?a)$/i;

/**
 * Structured academic achievements with backward-compatible fallback to the
 * legacy single-field `extras.thesis` (non-destructive; never mutates storage).
 */
export function resolvePaperRows(profile: Pick<ApplicationProfile, "papers" | "extras">): PaperRow[] {
  const saved = (profile.papers ?? []).filter((row) => row && Object.values(row).some(Boolean));
  if (saved.length > 0) return saved;
  const legacyThesis = (profile.extras?.thesis ?? "").trim();
  if (!legacyThesis || EMPTY_PLACEHOLDER_RE.test(legacyThesis)) return [];
  const lines = legacyThesis.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const firstLine = lines[0] ?? legacyThesis;
  const splitIdx = firstLine.search(/[。；;]/);
  const title = (splitIdx > 0 && splitIdx <= 120 ? firstLine.slice(0, splitIdx) : firstLine).slice(0, 200).trim();
  const rest = lines.length > 1 ? lines.slice(1).join(" ") : (splitIdx > 0 ? firstLine.slice(splitIdx + 1).trim() : "");
  return [
    {
      title,
      type: "论文",
      journal: "",
      academicLevel: "",
      patentNo: "",
      isFirstOrCorresponding: "",
      publishDate: "",
      authorOrder: "",
      summary: rest || (legacyThesis.length > title.length ? legacyThesis : ""),
    },
  ];
}

/**
 * Structured skill/qualification certificates with backward-compatible fallback
 * to the legacy single-line `extras.certificates` text.
 */
export function resolveCertificationRows(profile: Pick<ApplicationProfile, "certifications" | "extras">): CertificationRow[] {
  const saved = (profile.certifications ?? []).filter((row) => row && Object.values(row).some(Boolean));
  if (saved.length > 0) return saved;
  const legacyCerts = (profile.extras?.certificates ?? "").trim();
  if (!legacyCerts || EMPTY_PLACEHOLDER_RE.test(legacyCerts)) return [];
  return legacyCerts
    .split(/[\n；;、,，]+/)
    .map((part) => part.trim())
    .filter((part) => part.length > 0 && !EMPTY_PLACEHOLDER_RE.test(part))
    .slice(0, 30)
    .map((name) => ({ name: name.slice(0, 120), category: "", issuer: "", date: "", expiryDate: "", score: "", number: "", description: "" }));
}

/** Fallback text for a single 毕业论文 / 学术成果 box when `extras.thesis` is blank. */
export function thesisFromPapers(rows: PaperRow[]): string {
  const valid = (rows ?? []).filter((row) => row && (row.title || row.summary));
  if (!valid.length) return "";
  const first = valid[0];
  return [first.title, first.journal, first.publishDate, first.authorOrder].filter(Boolean).join(" / ") || first.summary;
}

/** Fallback text for a single 职业资格 / 技能证书 box when `extras.certificates` is blank. */
export function certificatesTextFromRows(rows: CertificationRow[]): string {
  return (rows ?? [])
    .filter((row) => row && row.name)
    .map((row) => [row.name, row.score && `（${row.score}）`].filter(Boolean).join(""))
    .join("、");
}

/** Resume extraction may add facts, but must not erase projects edited by hand. */
export function mergeProjectRows(current: ProjectRow[], extracted: ProjectRow[]): ProjectRow[] {
  const merged = current.map((project) => ({ ...project }));
  for (const project of extracted) {
    if (!Object.values(project).some(Boolean)) continue;
    const name = project.name.trim().toLowerCase();
    const index = name ? merged.findIndex((existing) => existing.name.trim().toLowerCase() === name) : -1;
    if (index === -1) {
      merged.push(project);
    } else {
      const saved = merged[index];
      merged[index] = {
        name: saved.name || project.name,
        role: saved.role || project.role,
        start: saved.start || project.start,
        end: saved.end || project.end,
        description: saved.description || project.description,
        responsibilities: saved.responsibilities || project.responsibilities,
        outcome: saved.outcome || project.outcome || "",
        link: saved.link || project.link,
        teamSize: saved.teamSize || project.teamSize,
      };
    }
  }
  return merged.slice(0, 20);
}

/** One readable block for the AI's "已知信息" — nested JSON would just become [object Object]. */
export function describeApplicationProfile(p: ApplicationProfile): string {
  const lines: string[] = [];
  p.education.forEach((e, i) => {
    const gpaText = e.gpa ? `GPA ${e.gpa}${e.gpaScale && !e.gpa.includes("/") ? `/${e.gpaScale}` : ""}` : "";
    const bits = [
      e.school,
      e.schoolCity,
      e.department,
      e.majorCategory,
      e.major,
      e.degree,
      e.degreeType,
      e.studyMode,
      e.duration,
      e.degreeStatus,
      gpaText,
      e.rank && `排名 ${e.rank}`,
      [e.start, e.end].filter(Boolean).join("~"),
    ].filter(Boolean);
    if (bits.length) lines.push(`教育经历${i + 1}：${bits.join(" / ")}${e.courses ? `；主修课程：${e.courses}` : ""}`);
  });
  p.experiences.forEach((x, i) => {
    const bits = [x.company, x.industry, x.department, x.location, x.role, [x.start, x.end].filter(Boolean).join("~")].filter(Boolean);
    if (bits.length) lines.push(`实习/工作经历${i + 1}：${bits.join(" / ")}${x.description ? `——${x.description}` : ""}${x.assessment ? `；业绩评价：${x.assessment}` : ""}`);
  });
  p.projects.forEach((project, i) => {
    const bits = [project.name, project.role, [project.start, project.end].filter(Boolean).join("~")].filter(Boolean);
    if (bits.length || project.description || project.responsibilities || project.outcome) {
      lines.push(`项目经历${i + 1}：${bits.join(" / ")}${project.description ? `；项目描述：${project.description}` : ""}${project.responsibilities ? `；个人职责与成果：${project.responsibilities}` : ""}${project.outcome ? `；项目成果：${project.outcome}` : ""}`);
    }
  });
  (p.awards || []).forEach((award, i) => {
    const bits = [award.name, award.level, award.issuer, award.date, award.description].filter(Boolean);
    if (bits.length) lines.push(`获奖情况${i + 1}：${bits.join(" / ")}`);
  });
  (p.campus || []).forEach((row, i) => {
    const bits = [row.name, row.department, row.role, row.level, [row.start, row.end].filter(Boolean).join("~")].filter(Boolean);
    if (bits.length) lines.push(`校园经历${i + 1}：${bits.join(" / ")}${row.description ? `——${row.description}` : ""}`);
  });
  const skills = (p.skills || []).filter((row) => row.name).map((row) => [row.name, row.level && `（${row.level}）`].filter(Boolean).join(""));
  if (skills.length) lines.push(`专业技能：${skills.join("、")}`);
  const languages = (p.languages || []).filter((row) => row.name).map(languageLine);
  if (languages.length) lines.push(`语言成绩：${languages.join("、")}`);
  (p.papers || []).forEach((row, i) => {
    const bits = [row.type, row.title, row.academicLevel, row.journal, row.patentNo, row.publishDate, row.authorOrder, row.isFirstOrCorresponding].filter(Boolean);
    if (bits.length || row.summary) lines.push(`学术成果${i + 1}：${bits.join(" / ")}${row.summary ? `——${row.summary}` : ""}`);
  });
  const certs = (p.certifications || []).filter((row) => row.name).map((row) => [row.name, row.category, row.score, row.issuer, row.date, row.expiryDate && `有效期至 ${row.expiryDate}`, row.description].filter(Boolean).join(" / "));
  if (certs.length) lines.push(`资格/技能证书：${certs.join("；")}`);
  for (const f of [...EXTRA_FIELDS, ...SOCIAL_FIELDS.filter((field) => !("private" in field)), ...PERSONAL_FIELDS.filter((field) => !("private" in field))]) {
    const v = p.extras[f.key];
    if (v) lines.push(`${f.label}：${v}`);
  }
  return lines.join("\n");
}

/** "CET-6 580（2023-06）" — one exam as forms and the AI read it. */
export function languageLine(row: LanguageRow): string {
  return [row.language && !/英语|english/i.test(row.language) && !row.name.includes(row.language) ? row.language : "", row.name, row.score, row.proficiency].filter(Boolean).join(" ") + (row.date ? `（${row.date}）` : "");
}

/** What the single 英语水平 box shows when it was left blank: the English exams. */
export function englishFromLanguages(rows: LanguageRow[]): string {
  return rows.filter((row) => row.name && (!row.language || /英语|english/i.test(row.language))).map((row) => [row.name, row.score].filter(Boolean).join(" ")).join("，");
}
