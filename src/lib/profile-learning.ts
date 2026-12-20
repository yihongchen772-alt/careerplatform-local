import { randomUUID } from "node:crypto";
import { EXTRA_FIELDS, PERSONAL_FIELDS, SOCIAL_FIELDS, type ApplicationProfile, type LearnedEntry } from "@/lib/application-profile";
import { MEMORY_CATEGORIES, MEMORY_LISTS, memoryAnchor, memoryContent, memoryValueKey, sameMemoryEntity, type MemoryCapture, type MemoryCategory, type MemoryContent } from "@/lib/application-memory";
import { isPlaceholderValue } from "@/lib/autofill-semantics";

// What the applicant types into a 网申 by hand is usually something 网申资料
// does not have yet (研究方向, 是否接受调剂, a 校园经历). Asking them to review
// each one in 待核对 meant it was typed again on the next site, so what fills
// a blank is written in straight away — with 撤销, and never over anything
// already there. Everything else still goes to 待核对.

/** Facts only taken from an answer that reads like one. */
const VALUE_GUARD: Record<string, RegExp> = {
  masterType: /学硕|专硕|学术|专业/,
  bloodType: /^(?:A|B|AB|O|RH|不详|未知)/i,
  postalCode: /^[A-Za-z0-9][A-Za-z0-9\s-]{2,11}$/,
  gaokaoScore: /\d/,
  gaokaoTotal: /\d/,
  gaokaoRank: /\d|前/,
};

const MULTILINE_FACT_KEYS = new Set(["selfIntro", "courses", "thesis", "exchange"]);
const ASCII_NFKC_KEYS = new Set([
  "postalCode",
  "gaokaoScore",
  "gaokaoTotal",
  "gaokaoRank",
  "qq",
  "wechat",
  "landline",
  "idNumber",
  "passportNumber",
  "certificateNo",
  "linkedin",
  "homepage",
]);

function normalizeLearnedValue(key: string, raw: string): string {
  let text = String(raw || "").replace(/\r\n?/g, "\n").trim();
  if (!text) return "";
  if (ASCII_NFKC_KEYS.has(key)) text = text.normalize("NFKC").trim();
  if (MULTILINE_FACT_KEYS.has(key)) {
    return text
      .split("\n")
      .map((line) => line.replace(/[ \t\u3000]+/g, " ").trim())
      .join("\n")
      .trim();
  }
  text = text.replace(/[\s\u3000]+/g, " ").trim();
  if (/^(?:是|否|有|无)[。.;；!！]$/.test(text)) text = text.slice(0, 1);
  return text;
}

function learnedValueKey(key: string, value: string): string {
  const norm = normalizeLearnedValue(key, value).normalize("NFKC").toLowerCase();
  if (key === "linkedin" || key === "homepage") return norm.replace(/\/+$/, "");
  return norm;
}

/** 网申资料 fields a hand-typed answer may fill while they are blank. */
export const LEARNABLE_FACTS: Record<string, string> = {
  ...Object.fromEntries([...EXTRA_FIELDS, ...SOCIAL_FIELDS, ...PERSONAL_FIELDS].map((field) => [field.key, field.label])),
  preferredCities: "期望城市",
};

/**
 * Picked per company (歌尔's 潍坊, one employer's job list): never written in
 * by itself, only when the applicant chooses to in 待核对.
 */
const PER_COMPANY = new Set(["preferredCities", "targetRole"]);

/** Further edits on the page that taught something keep it up to date for this long. */
export const LEARN_SESSION_MS = 3 * 3_600_000;
const KEEP_DAYS = 30;

// A 是 / 否 answer can be a fact (是否接受调剂) but never the name of a 经历.
const NOT_A_NAME = /^(?:是|否|有|无|暂无|yes|no|n\/?a|none|其他|其它)$/i;

const FIELD_LABELS: Record<string, string> = { school: "学校", major: "专业", department: "院系 / 部门", degree: "学历", gpa: "GPA", gpaScale: "绩点制", rank: "排名", majorCategory: "专业类别", studyMode: "学习方式", duration: "学制", degreeType: "学位类型", degreeStatus: "学位状态", isDirectPhd: "是否直博", isExchange: "是否交换生", overseasDuration: "海外时长", campusZone: "所在校区", advisor: "导师姓名", schoolCity: "学校城市", schoolRole: "校内职务", courses: "主修课程", start: "开始时间", end: "结束时间", company: "单位", role: "职务", location: "工作地点", industry: "所属行业", supervisor: "汇报对象", salary: "薪资", leaveReason: "离职原因", referenceName: "证明人姓名", referenceContact: "证明人联系方式", assessment: "业绩/评价", name: "名称", title: "题目/名称", type: "类型", journal: "期刊/公开号", academicLevel: "期刊/会议级别", patentNo: "专利号", isFirstOrCorresponding: "是否一作/通讯", publishDate: "发表时间", authorOrder: "作者顺序", summary: "简介", number: "证书编号", expiryDate: "有效期至", level: "级别", date: "时间", issuer: "颁发单位", description: "描述", responsibilities: "职责", outcome: "项目成果", link: "项目链接", teamSize: "参加人数", category: "类别", score: "分数", language: "语种", proficiency: "熟练程度", listeningSpeaking: "听说能力", readingWriting: "读写能力", certificateName: "证书名称" };

/** Label → 网申资料 field for answers captured before the browser sent one (old 待核对 rows). */
const LABEL_KEYS: Array<[RegExp, string, RegExp?]> = [
  [/证件签发国家|证件签发地区|签发国家|签发地区|issuing.?country|country.?of.?issue|id.?issue.?country/i, "idIssueCountry"],
  [/^(?:证件类型|证件种类)$|id.?type|document.?type/i, "idType"],
  [/护照(?:号|号码)|passport.?(?:no|number)/i, "passportNumber", /类型|有效期|签发/],
  [/(?:身份证|公民身份|证件)(?:号|号码|编号)?|\bid.?(?:number|card|no)\b/i, "idNumber", /类型|种类|有效期|正面|反面|照片|扫描|签发|机关|地址|住址|父|母|配偶|紧急|推荐/],
  [/^国籍$|国家\(国籍\)|nationality|citizenship/i, "nationality", /民族|签发/],
  [/邮编|邮政编码|postal.?code|zip.?code|\bzip\b/i, "postalCode"],
  [/固定电话|座机|住宅电话|家庭电话|landline|home.?phone|telephone/i, "landline", /父亲|母亲|紧急|联系人|推荐/],
  [/证书编号|资格证号|certificate.?(?:no|number)/i, "certificateNo", /英语|四级|六级|雅思|托福|身份证|护照/],
  [/违纪|处分|解雇|开除|辞退|disciplin/i, "disciplineRecord"],
  [/违法|犯罪|刑事|治安处罚|失信|限高|criminal|legal.?record/i, "legalRecord"],
  [/重大病史|既往病史|传染病|重大疾病|病史|medical.?history/i, "medicalHistory"],
  [/亲(?:属|友).*?(?:经营|从事|竞争|同行|本行业|相关行业)|(?:经营|从事).*?本行业/i, "relativeInIndustry"],
  [/(?:有无|是否).*?亲(?:属|友).*?(?:本公司|本单位|应聘单位|本行|集团|我司|在职|工作)|亲(?:属|友).*?(?:本公司|本单位|应聘单位|我司)/i, "relativeInCompany"],
  [/是否曾(?:经)?(?:申请|投递|应聘|就职|任职)|此前是否(?:申请|投递)|曾申请.*职位|applied.?before/i, "appliedBefore", /亲属|亲友|父母|配偶|朋友/],
  [/高考总分|高考满分|gaokao.?total/i, "gaokaoTotal"],
  [/高考(?:省)?(?:排名|位次)|省排名|gaokao.?rank/i, "gaokaoRank"],
  [/高考(?:成绩|分数|总成绩)|gaokao.?score/i, "gaokaoScore"],
  [/研究方向|研究领域|research (?:direction|interest|area)/i, "researchDirection"],
  [/成绩排名|专业排名|绩点排名|年级排名|班级排名|学习成绩排名/, "rank", /高考|省/],
  [/学硕|专硕|硕士类型|学术型硕士|专业型硕士/, "masterType"],
  [/主修课程|专业课程|核心课程|主要课程/, "courses"],
  [/是否接受转正|能否转正|转正意向|可否转正|愿意转正/i, "acceptConvert"],
  [/岗位调配|服从调配|接受岗位调剂|是否接受调岗|服从岗位调整|role.?transfer/i, "roleTransfer"],
  [/外派时长|可接受外派时间|最长外派/i, "expatriationDuration"],
  [/外派(?:意向)?地区|意向外派|外派国家/i, "expatriationRegions"],
  [/海外外派|接受外派|愿意外派|是否外派|expatriation|overseas.?assignment/i, "expatriationWilling"],
  [/是否落户|是否需要落户|是否需要(?:公司|单位)?解决(?:户口|落户)|户口解决|落户意向|落户需求/i, "needHukou", /所在地|性质|类型|地址/],
  [/工作地(?:点)?(?:变更|调剂)|调剂工作地|服从工作地|接受异地/, "acceptRelocate", /城市名|哪些城市|意向城市/],
  [/调剂|是否服从/, "acceptAdjust", /工作地|城市|地点|岗位调配|岗位调剂|调岗/],
  [/招聘信息来源|信息来源|获知渠道|获取渠道|了解渠道|得知渠道|从何处得知|何处得到|从哪里得到|得到招聘信息/, "jobSource"],
  [/(?:^|[^a-z])qq(?:号|号码)?(?:$|[^a-z])/i, "qq"],
  [/linkedin|领英/i, "linkedin"],
  [/个人主页|个人网站|作品链接|作品集|个人博客|github|portfolio|personal (?:website|homepage)/i, "homepage", /linkedin|领英/i],
  [/实验室|课题组/, "lab", /是否|安全/],
  [/兴趣爱好|个人爱好|爱好特长|^爱好|hobb/i, "hobbies"],
  [/毕业论文|学位论文|论文题目|thesis|dissertation/i, "thesis"],
  [/自我(?:评价|介绍|陈述)|个人(?:评价|优势|简介|陈述)|self.?(?:intro|introduction|evaluation)/i, "selfIntro"],
  [/政治面貌/, "politics"],
  [/(?:户籍|户口)(?:详细)?地址|household.?address|permanent.?address/i, "householdAddress"],
  [/户籍所在地|户口所在地|^户籍(?:地)?$/, "householdPlace", /地址|详细/],
  [/家庭(?:所在)?城市|父母(?:所在)?城市|home.?city|family.?city/i, "homeCity"],
  [/家庭(?:详细)?(?:住址|地址)|home.?address|family.?address/i, "homeAddress"],
  [/籍贯/, "hometown", /地址|详细/],
  [/入党时间|入团时间|入党日期|入团日期/, "partyDate"],
  [/出生地/, "birthplace"],
  [/户口性质|户口类型|户籍类型/, "householdType"],
  [/生源地/, "sourcePlace"],
  [/档案所在地|档案存放/, "archivePlace"],
  [/婚(?:姻及生育|姻|育)(?:状况|情况)?|^婚否$|marital/i, "marital"],
  [/健康状况|身体状况/, "health"],
  [/^身高/, "height"],
  [/^体重/, "weight"],
  [/色盲|色弱/, "colorVision"],
  [/^血型/, "bloodType"],
  [/独生子女/, "onlyChild"],
  [/宗教信仰/, "religion"],
  [/导师(?:姓名)?|研究生导师|硕士导师|博士导师|advisor/i, "advisor", /电话|手机|邮箱|单位|推荐|实习|汇报|研究组|课题组|实验室|方向|团队/],
  [/参加工作时间/, "firstWorkDate"],
  [/计算机(?:水平|等级|能力)/, "computerLevel"],
  [/职业资格|技能证书/, "certificates"],
  [/英语(?:水平|等级|能力)|外语水平|english.?(?:level|proficiency)/i, "english", /四级|六级|雅思|托福|分数|成绩/],
  [/所在校区|^校区$/, "campusZone"],
  [/挂科门数|挂科数/, "failedCourses"],
  [/民族/, "ethnicity"],
  [/微信/, "wechat"],
  [/英文名|英文姓名|englishname/i, "englishName", /拼音|姓氏/],
  [/交换生?经历|海外交换|交换学习|海外(?:学习)?经历/, "exchange", /是否接受|愿意|意向/],
  [/目前(?:税前)?(?:月|年)?薪|当前(?:税前)?(?:月|年)?薪|现(?:税前)?(?:月|年)?薪|上家薪资|原薪资|现薪资|currentsalary/i, "currentSalary", /期望|要求|目标|expected|desired/i],
  [/(?:期望|意向|目标|要求)(?:税前)?年薪|(?:期望薪资|薪资要求|薪资期望).*(?:万元\/年|万\/年|\/年|年薪)|(?:expected|desired|target)?.?annual.?salary|annual.?(?:expected|desired|target)?.?salary/i, "expectedSalaryAnnual", /目前|当前|现|原|上家|税后|current/i],
  [/(?:期望|意向|目标|要求)(?:税前)?月薪|(?:期望薪资|薪资要求|薪资期望).*(?:元\/月|k\/月|\/月|月薪)|(?:expected|desired|target)?.?monthly.?salary|monthly.?(?:expected|desired|target)?.?salary/i, "expectedSalaryMonthly", /目前|当前|现|原|上家|税后|current/i],
  [/期望薪资|薪资要求|薪资期望|期望待遇|expected.?salary|desired.?salary/i, "expectedSalary", /税后|年薪|月薪|\/年|\/月|目前|当前|current/i],
  [/到岗|可入职|最早入职/, "availableFrom"],
  [/实习时长|实习周期|可实习时间/, "internshipDuration"],
  [/通讯地址|联系地址|现住址|居住地址|邮寄地址/, "address", /家庭|户籍|户口|home|permanent/i],
  [/第二(?:意向|志愿)?(?:岗位|职位)|备选(?:岗位|职位)|second.?(?:choice|target|preferred)?.?(?:role|position|job)/i, "secondTargetRole"],
  [/第二(?:意向|志愿)?(?:工作地|工作城市|城市|地点)|备选(?:城市|工作地)|second.?(?:choice|target|preferred)?.?(?:city|location)/i, "secondTargetCity"],
  [/期望(?:从事)?行业|意向行业|目标行业|expected.?industry|preferred.?industry/i, "expectedIndustry"],
  [/期望(?:从事)?职业|意向职业|目标职业|expected.?occupation/i, "expectedOccupation"],
  [/意向城市|期望城市|期望工作地|意向工作地|期望工作城市|意向地点/, "preferredCities", /第二|备选/],
  [/^country(?:\/?(?:or)?region)?(?:ofresidence)?$|^所在国家|^居住国家|^国家(?:\/|或)?地区$/i, "country", /签发|issu/i],
  [/现居|所在城市|居住城市|^currentcity$|^city$/i, "currentCity", /家庭|父母|户籍|户口|学校|本科|硕士|期望|意向|第二/],
  [/期望岗位|期望职位|意向岗位|意向职位/, "targetRole", /第二|备选/],
  [/签证赞助|需要赞助|sponsorship|require.?sponsor/i, "requiresSponsorship"],
  [/工作许可|签证状态|工作签证|合法工作|work.?authorization|visa.?status/i, "workAuthorization", /赞助|sponsor/i],
  [/^职称$|专业技术职称|技术职称|professional.?title/i, "professionalTitle"],
  [/现(?:从事)?行业|目前(?:所属)?行业|当前行业|current.?industry/i, "currentIndustry", /期望|意向/],
  [/现(?:从事)?职业|目前职业|当前职业|current.?occupation/i, "currentOccupation", /期望|意向/],
  [/目前状态|在职状态|求职状态|当前状态|就业状态|employmentstatus/i, "employmentStatus", /婚姻|健康|政治|户口|户籍|投递/],
  [/工作年限|工作经验年限|工作年数/, "workYears"],
  [/离职周期|到岗周期|入职周期|离职交接|noticeperiod/i, "noticePeriod"],
  [/离职原因|跳槽原因|离开原因|变动原因/, "leaveReason"],
  [/管理规模|带团队人数|团队规模|下属人数|直接下属/, "managementScale", /项目|公司|企业/],
  [/竞业协议|竞业限制|有无竞业|是否签有竞业|non.?compete/i, "nonCompete"],
];

/**
 * 研究方向 typed short (「多传感器融合导航」) beside a saved paragraph is the
 * short version the one-line boxes want, not a replacement for the paragraph.
 */
export function shortVersionKey(key: string | undefined, answer: string, extras: Record<string, string>): string | undefined {
  if (key === "researchDirection" && answer.trim().length <= 30 && (extras.researchDirection || "").trim().length > 40) return "researchTopic";
  return key;
}

export function profileKeyForLabel(label: string): string | null {
  const text = label.replace(/[\s*＊:：]/g, "");
  for (const [pattern, key, not] of LABEL_KEYS) if (pattern.test(text) && !(not && not.test(text))) return key;
  return null;
}

export type LearnedNotice = { id: string; label: string };

type LearnInput = {
  answers: Array<{ questionLabel?: string; answer: string; profileKey?: string }>;
  records: MemoryCapture[];
  sourceUrl: string;
  /** A 资料方案 is in use: its own internships / projects are not touched. */
  variantActive: boolean;
  /** Extras as the page saw them (a 资料方案's own values over the default). */
  effectiveExtras: Record<string, string>;
  /** 经历记忆库 entries: a capture matching one of these is not new. */
  memories: Array<{ category: string; content: MemoryContent }>;
  now?: Date;
};

export type LearnResult = {
  profile: ApplicationProfile;
  /** Set when the applicant's 期望城市 (a User column) was learned or refined. */
  preferredCities?: string;
  learned: LearnedNotice[];
  consumedAnswers: Set<number>;
  consumedRecords: Set<number>;
  changed: boolean;
};

const rowState = (row: MemoryContent) => JSON.stringify(row);

function rowTitle(category: MemoryCategory, row: MemoryContent) {
  return `${MEMORY_CATEGORIES[category]}「${(row[memoryAnchor(category)] || "").slice(0, 30)}」`;
}

/** Keeps the 撤销 records short: recent ones, at most the schema's 80. */
export function pruneLearned(entries: LearnedEntry[], now = new Date()): LearnedEntry[] {
  const cutoff = now.getTime() - KEEP_DAYS * 86_400_000;
  return entries.filter((entry) => Date.parse(entry.at) >= cutoff).slice(-80);
}

/**
 * Writes what a hand-filled page adds to 网申资料: blank 常问字段 (and 期望城市),
 * blanks of a saved row that the page's 经历 matches, and new rows for a list
 * that is still empty — or that only holds rows this same page added. Later
 * captures from that page keep those rows in step. Returns which captures it
 * took, so they are not also put in 待核对.
 */
export function learnFromPage(base: ApplicationProfile, user: { preferredCities: string | null }, input: LearnInput): LearnResult {
  const now = input.now ?? new Date();
  const at = now.toISOString();
  const profile: ApplicationProfile = JSON.parse(JSON.stringify(base));
  const learned: LearnedNotice[] = [];
  const consumedAnswers = new Set<number>();
  const consumedRecords = new Set<number>();
  let preferredCities: string | undefined;
  let changed = false;
  const fresh = (entry: LearnedEntry) => now.getTime() - Date.parse(entry.at) < LEARN_SESSION_MS;
  const latest = (match: (entry: LearnedEntry) => boolean) => [...profile.learned].reverse().find(match);
  const notice = (entry: LearnedEntry) => { if (!learned.some((item) => item.id === entry.id)) learned.push({ id: entry.id, label: entry.label }); };
  // A row learned earlier and changed now: its other 撤销 records follow it.
  const retarget = (before: string, after: string) => { for (const item of profile.learned) if (!item.undone && item.state === before && item.kind !== "fact") item.state = after; };
  // Two boxes for one field on a page (研究方向 under 本科 and 硕士): the first one counts.
  const handled = new Set<string>();

  const normCustom = (s: string) => s.normalize("NFKC").toLowerCase().replace(/[\s：:*＊?？()（）【】[\]_\-]+/g, "");

  for (const [index, answer] of input.answers.entries()) {
    const key = shortVersionKey(answer.profileKey, answer.answer, input.effectiveExtras);
    const rawValue = answer.answer.trim();
    if (!rawValue || rawValue.length > 4000 || isPlaceholderValue(rawValue)) continue;
    // Also auto-fill any blank user-defined custom slot whose label matches the typed box.
    if (!key && answer.questionLabel && profile.customFields.length) {
      const want = normCustom(answer.questionLabel);
      const slot = want.length >= 2 ? profile.customFields.find((cf) => !cf.value.trim() && normCustom(cf.label) === want) : undefined;
      if (slot && !handled.has(`custom:${slot.id}`)) {
        handled.add(`custom:${slot.id}`);
        slot.value = normalizeLearnedValue(slot.id, rawValue).slice(0, 500);
        changed = true;
        const created: LearnedEntry = { id: randomUUID(), kind: "fact", ref: `custom:${slot.id}`, label: slot.label, state: slot.value, added: {}, source: input.sourceUrl, captureKey: "", at, undone: false, seen: true };
        profile.learned.push(created);
        notice(created);
        consumedAnswers.add(index);
        continue;
      }
    }
    if (!key || !Object.hasOwn(LEARNABLE_FACTS, key) || PER_COMPANY.has(key) || handled.has(key)) continue;
    const value = normalizeLearnedValue(key, rawValue);
    if (!value || isPlaceholderValue(value)) continue;
    // A 本科 block's 「学硕/专硕」 answered 「无」 says nothing about the 硕士 one.
    if (VALUE_GUARD[key] && !VALUE_GUARD[key].test(value)) continue;
    handled.add(key);
    const ref = key === "preferredCities" ? "user:preferredCities" : `extras:${key}`;
    const stored = key === "preferredCities" ? (preferredCities ?? user.preferredCities ?? "") : (profile.extras[key] || "");
    const shown = key === "preferredCities" ? stored : (input.effectiveExtras[key] || stored);
    const entry = latest((item) => item.ref === ref && item.source === input.sourceUrl);
    // Taken back on this very page: from here on it is reviewed as usual.
    if (entry?.undone && fresh(entry)) continue;
    const write = (next: string) => {
      if (key === "preferredCities") preferredCities = next;
      else profile.extras[key] = next;
      changed = true;
    };
    if (!shown.trim()) {
      write(value);
      const duplicateFresh = entry && !entry.undone && fresh(entry) && learnedValueKey(key, entry.state) === learnedValueKey(key, value);
      if (duplicateFresh) {
        entry.state = value;
        entry.at = at;
        notice(entry);
      } else {
        const created: LearnedEntry = { id: randomUUID(), kind: "fact", ref, label: LEARNABLE_FACTS[key], state: value, added: {}, source: input.sourceUrl, captureKey: "", at, undone: false, seen: true };
        profile.learned.push(created);
        notice(created);
      }
      consumedAnswers.add(index);
    } else if (learnedValueKey(key, shown) === learnedValueKey(key, value)) {
      // Normalized duplicate of what is already saved: consume silently without adding noise.
      consumedAnswers.add(index);
    } else if (entry && !entry.undone && fresh(entry) && entry.state === stored) {
      // Learned from this page a moment ago and edited again since.
      if (learnedValueKey(key, value) !== learnedValueKey(key, stored)) {
        write(value);
        entry.state = value;
        entry.at = at;
        notice(entry);
      }
      consumedAnswers.add(index);
    }
  }

  for (const [index, record] of input.records.entries()) {
    const category = record.category;
    const content = memoryContent(category, record.content);
    if (!content || content.text) continue;
    if (input.variantActive && (category === "experience" || category === "project")) continue;
    const name = (content[memoryAnchor(category)] || "").trim();
    if (name.length < 2 || isPlaceholderValue(name) || NOT_A_NAME.test(name)) continue;
    const { list, limit } = MEMORY_LISTS[category];
    const rows = profile[list] as MemoryContent[];
    const ref = `row:${category}`;
    const cleaned = Object.fromEntries(Object.entries(content).map(([key, value]) => [key, isPlaceholderValue(value) ? "" : value]));
    const filled = Object.fromEntries(Object.entries(cleaned).filter(([, value]) => value));

    // A row this page's own block added: keep it in step with the page.
    const own = record.captureKey ? latest((item) => item.kind === "add" && item.ref === ref && item.source === input.sourceUrl && item.captureKey === record.captureKey && fresh(item)) : undefined;
    if (own) {
      if (own.undone) continue;
      const position = rows.findIndex((row) => rowState(row) === own.state);
      // Edited in 网申资料 since: that edit wins; the page goes to 待核对.
      if (position < 0) continue;
      const next = { ...rows[position], ...filled };
      if (rowState(next) !== own.state) {
        rows[position] = next;
        retarget(own.state, rowState(next));
        own.label = rowTitle(category, next);
        own.at = at;
        changed = true;
        notice(own);
      }
      consumedRecords.add(index);
      continue;
    }

    const matches = rows.map((row, i) => (sameMemoryEntity(category, row, content) ? i : -1)).filter((i) => i >= 0);
    if (matches.length === 1) {
      // The same 经历 as a saved row: only its blanks are taken from the page.
      // Any differing non-blank field must NOT be consumed so pending-application-change
      // can surface the user's edit instead of swallowing it.
      const row = rows[matches[0]];
      const added = Object.fromEntries(Object.entries(filled).filter(([key]) => !row[key]));
      const hasConflict = Object.entries(filled).some(([key, value]) => !!row[key] && memoryValueKey(key, row[key]) !== memoryValueKey(key, value));
      if (Object.keys(added).length) {
        const next = { ...row, ...added };
        rows[matches[0]] = next;
        retarget(rowState(row), rowState(next));
        const created: LearnedEntry = { id: randomUUID(), kind: "fill", ref, label: `${rowTitle(category, next)}的${Object.keys(added).map((key) => FIELD_LABELS[key] || key).join("、")}`, state: rowState(next), added, source: input.sourceUrl, captureKey: record.captureKey || "", at, undone: false, seen: true };
        profile.learned.push(created);
        changed = true;
        notice(created);
      }
      if (!hasConflict) consumedRecords.add(index);
      continue;
    }
    if (matches.length > 1) continue;
    if (input.memories.some((memory) => memory.category === category && sameMemoryEntity(category, memory.content, content))) continue;
    // A new row only where the list is empty, or holds nothing but what this page added.
    const seededHere = rows.length > 0 && rows.every((row) => profile.learned.some((item) => item.kind === "add" && item.ref === ref && item.source === input.sourceUrl && !item.undone && item.state === rowState(row) && fresh(item)));
    if ((rows.length && !seededHere) || rows.length >= limit) continue;
    const row = cleaned;
    rows.push(row);
    const created: LearnedEntry = { id: randomUUID(), kind: "add", ref, label: rowTitle(category, row), state: rowState(row), added: {}, source: input.sourceUrl, captureKey: record.captureKey || "", at, undone: false, seen: true };
    profile.learned.push(created);
    changed = true;
    notice(created);
    consumedRecords.add(index);
  }

  if (changed) profile.learned = pruneLearned(profile.learned, now);
  return { profile, preferredCities, learned, consumedAnswers, consumedRecords, changed };
}

/**
 * 撤销 for what the browser learned. Only takes back what is still exactly
 * as written; anything edited since stays. Either way the entry is marked,
 * so the same page does not write it in again.
 */
export function undoLearned(base: ApplicationProfile, user: { preferredCities: string | null }, ids: string[]) {
  const profile: ApplicationProfile = JSON.parse(JSON.stringify(base));
  let preferredCities: string | null | undefined;
  let undone = 0;
  let kept = 0;
  for (const entry of profile.learned) {
    if (!ids.includes(entry.id) || entry.undone) continue;
    entry.undone = true;
    if (entry.kind === "fact") {
      if (entry.ref === "user:preferredCities") {
        if ((user.preferredCities || "") === entry.state) { preferredCities = null; undone++; } else kept++;
      } else if (entry.ref.startsWith("custom:")) {
        const customId = entry.ref.slice("custom:".length);
        const slot = profile.customFields?.find((cf) => cf.id === customId);
        if (slot && slot.value === entry.state) { slot.value = ""; undone++; } else kept++;
      } else if (entry.ref.startsWith("extras:")) {
        const key = entry.ref.slice("extras:".length);
        if (profile.extras[key] === entry.state) { delete profile.extras[key]; undone++; } else kept++;
      } else {
        kept++;
      }
      continue;
    }
    const category = entry.ref.slice("row:".length) as MemoryCategory;
    if (!Object.hasOwn(MEMORY_LISTS, category)) { kept++; continue; }
    const rows = profile[MEMORY_LISTS[category].list] as MemoryContent[];
    const index = rows.findIndex((row) => rowState(row) === entry.state);
    if (index < 0) { kept++; continue; }
    if (entry.kind === "add") rows.splice(index, 1);
    else rows[index] = { ...rows[index], ...Object.fromEntries(Object.keys(entry.added).map((key) => [key, ""])) };
    undone++;
  }
  return { profile, preferredCities, undone, kept };
}
