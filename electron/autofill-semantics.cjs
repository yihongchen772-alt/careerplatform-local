// Zero-dependency, pure ES2020 CommonJS semantic normalization & scoring helper.
// Shared between Next.js/TypeScript backend routes (via src/lib/autofill-semantics.ts),
// Electron main/preload (electron/autofill-core.js in Wave 2), and the Chrome extension
// bundle (scripts/build-extension.cjs inlines this file before autofill-core.js with
// no CommonJS module loader calls). Keep this file completely free of Node built-ins and imports.

"use strict";

/** Canonical CN/EN option synonym groups (single source of truth). */
const CHOICE_SYNONYM_GROUPS = [
  ["是", "有", "接受", "服从", "愿意", "同意", "可以", "yes", "true", "y"],
  ["否", "无", "没有", "不接受", "不服从", "不愿意", "不同意", "不可以", "no", "false", "n", "none"],
  ["男", "男性", "male", "m"],
  ["女", "女性", "female", "f"],
  ["全职", "正式", "正职", "校招", "校园招聘", "秋季校园招聘", "秋招", "应届校园招聘", "full-time", "full time", "campus", "campus recruitment", "graduate"],
  ["实习", "暑期实习", "日常实习", "实习生", "intern", "internship"],
  ["春招", "春季校园招聘", "春季补录"],
  ["社招", "社会招聘", "experienced", "social recruitment"],
  ["本科", "学士", "大学本科", "bachelor", "undergraduate"],
  ["硕士", "硕士研究生", "研究生", "硕士学位", "master", "postgraduate"],
  ["博士", "博士研究生", "博士学位", "phd", "doctor"],
  ["大专", "专科", "高职", "associate"],
  ["学硕", "学术型硕士", "学术硕士", "学术型", "学术学位"],
  ["专硕", "专业型硕士", "专业硕士", "专业型", "专业学位"],
  ["中共党员", "中国共产党党员", "正式党员", "党员", "cpc member"],
  ["中共预备党员", "预备党员"],
  ["共青团员", "中国共青团团员", "团员", "youth league member"],
  ["群众", "普通群众", "无党派人士", "无党派", "citizen"],
  ["中国", "中国大陆", "中国内地", "中华人民共和国", "china", "mainland china", "prc", "china (mainland)"],
  ["随时到岗", "随时", "立即到岗", "1周内", "一周内", "immediately", "asap"],
  ["应届生", "应届毕业生", "应届", "普通应届生"],
  ["全日制", "统招全日制", "普通全日制", "full-time study"],
  ["未婚", "单身", "single", "unmarried"],
  ["已婚", "married"],
  ["汉族", "汉", "han"],
];

/** Canonical semantic label rules (single source of truth for memory & ranking). */
const SEMANTIC_MEMORY_RULES = [
  [/^(?:姓名|真实姓名|full\s*name|name)$/i, "姓名"],
  [/^(?:英文名|英文姓名|english\s*name)$/i, "英文名"],
  [/^(?:性别|gender|sex)$/i, "性别"],
  [/^(?:出生日期|出生年月|生日|date\s*of\s*birth|birth\s*date|birthday)$/i, "出生日期"],
  [/^(?:年龄|周岁|age)$/i, "年龄"],
  [/^(?:民族|ethnicity|ethnic)$/i, "民族"],
  [/^(?:政治面貌|political\s*status|politics)$/i, "政治面貌"],
  [/^(?:入党时间|入团时间|入党日期|入团日期|入党[（(]团[）)]时间)$/i, "入党时间"],
  [/^(?:籍贯|家乡|老家|hometown)$/i, "籍贯"],
  [/^(?:出生地|出生地点|place\s*of\s*birth)$/i, "出生地"],
  [/^(?:是否落户|是否需要落户|是否需要(?:公司)?解决(?:户口|落户)|户口解决|落户意向|落户需求)$/i, "是否落户"],
  [/^(?:户口性质|户口类型|户籍类型|户籍性质)$/i, "户口性质"],
  [/^(?:户口所在地|户籍所在地|户籍地|户口|户籍|household\s*place)$/i, "户口所在地"],
  [/^(?:生源地|生源所在地)$/i, "生源地"],
  [/^(?:档案所在地|档案存放地?)$/i, "档案所在地"],
  [/^(?:婚姻状况|婚姻情况|婚否|marital\s*status)$/i, "婚姻状况"],
  [/^(?:健康状况|身体状况|health\s*status)$/i, "健康状况"],
  [/^(?:身高|身高[（(]cm[）)])$/i, "身高"],
  [/^(?:体重|体重[（(]kg[）)])$/i, "体重"],
  [/^(?:宗教信仰|religion)$/i, "宗教信仰"],
  [/^(?:是否独生子女|独生子女|only\s*child)$/i, "独生子女"],
  [/^(?:手机|手机号|手机号码|电话|电话号码|联系电话|联系方式|phone|mobile|mobile\s*phone|phone\s*number|tel)$/i, "手机"],
  [/^(?:邮箱|电子邮箱|邮箱地址|电子邮件|email|email\s*address|e-mail)$/i, "邮箱"],
  [/^(?:微信|微信号|wechat|weixin)$/i, "微信"],
  [/^(?:qq|qq号|qq号码)$/i, "QQ"],
  [/^(?:地址|详细地址|通讯地址|通信地址|联系地址|现住址|家庭住址|居住地址|邮寄地址|address|mailing\s*address|home\s*address)$/i, "地址"],
  [/^(?:邮编|邮政编码|zip\s*code|postal\s*code)$/i, "邮编"],
  [/^(?:学校|毕业院校|毕业学校|院校|院校名称|学校名称|school|university|school\s*name)$/i, "学校"],
  [/^(?:院系|所在院系|学院|所在学院|学院名称|department)$/i, "院系"],
  [/^(?:专业|所学专业|专业名称|major|field\s*of\s*study)$/i, "专业"],
  [/^(?:学历|最高学历|education\s*level|highest\s*education)$/i, "学历"],
  [/^(?:学位|最高学位|degree|highest\s*degree)$/i, "学位"],
  [/^(?:培养方式|学历类型|学历性质|教育类型)$/i, "培养方式"],
  [/^(?:学习形式|教育形式|就读方式|study\s*mode)$/i, "学习形式"],
  [/^(?:学制|具体学制)$/i, "学制"],
  [/^(?:gpa|绩点|平均绩点|平均成绩|学习成绩)$/i, "GPA"],
  [/^(?:成绩排名|专业排名|绩点排名|年级排名|班级排名|排名)$/i, "成绩排名"],
  [/^(?:英语水平|英语等级|外语水平|外语等级|四六级|四六级成绩|四六级分数|四六级等级|四六级水平|英语能力|语言水平|英语成绩|cet-?[46](?:成绩|分数)?|english\s*level|english\s*proficiency)$/i, "英语水平"],
  [/^(?:计算机水平|计算机等级|计算机能力)$/i, "计算机水平"],
  [/^(?:毕业届别|届别|应届年份|毕业年份|graduation\s*(?:year|cohort|class))$/i, "毕业届别"],
  [/^(?:研究方向|研究领域|research\s*(?:direction|interest|area|topic))$/i, "研究方向"],
  [/^(?:主修课程|专业课程|核心课程|主要课程|courses?)$/i, "主修课程"],
  [/^(?:导师|导师姓名|指导教师|指导老师|advisor|supervisor)$/i, "导师姓名"],
  [/^(?:论文发表(?:情况)?|发表论文|学术论文|论文情况|论文题目|毕业论文|publications?|thesis)$/i, "论文发表"],
  [/^(?:期望城市|意向城市|期望工作城市|意向工作城市|期望工作地|意向工作地|期望工作地点|意向工作地点|工作地点|工作城市|意向地点|期望地点|preferred\s*cit(?:y|ies)|work\s*location)$/i, "期望城市"],
  [/^(?:现居城市|现住城市|所在城市|居住城市|现所在地|current\s*city)$/i, "现居城市"],
  [/^(?:所在国家|居住国家|国家或地区|国家\/地区|country(?:\s*\/\s*region)?|country\s*of\s*residence)$/i, "所在国家"],
  [/^(?:期望岗位|期望职位|意向岗位|意向职位|求职意向|target\s*role)$/i, "期望岗位"],
  [/^(?:招聘类型|求职类型|应聘类型|投递类型|校招类型|recruitment\s*type)$/i, "招聘类型"],
  [/^(?:期望薪资|期望月薪|期望年薪|期望薪酬|期望待遇|薪资要求|薪资期望|expected\s*salary)$/i, "期望薪资"],
  [/^(?:目前薪资|当前薪资|现薪资|current\s*salary)$/i, "目前薪资"],
  [/^(?:最早到岗时间|到岗时间|到岗日期|可到岗时间|可入职时间|最早入职时间|available\s*from|availability\s*date)$/i, "最早到岗时间"],
  [/^(?:实习时长|可实习时长|实习周期|可实习时间|internship\s*duration)$/i, "实习时长"],
  [/^(?:每周实习天数|每周可实习天数|每周实习时间|每周出勤天数|出勤天数)$/i, "每周实习天数"],
  [/^(?:是否接受调剂|接受调剂|服从调剂|岗位调剂|方向调剂)$/i, "是否接受调剂"],
  [/^(?:是否服从(?:工作(?:地点)?|岗位)?分配|服从分配|工作地点调剂|是否接受地点调剂)$/i, "是否服从分配"],
  [/^(?:是否接受转正|能否转正|转正意向|可否转正)$/i, "是否接受转正"],
  [/^(?:是否接受加班|能否接受加班|接受加班)$/i, "是否接受加班"],
  [/^(?:是否接受出差|能否接受出差|接受出差)$/i, "是否接受出差"],
  [/^(?:是否接受外派|能否接受外派|接受外派)$/i, "是否接受外派"],
  [/^(?:招聘信息来源|信息来源|获知渠道|了解渠道|得知渠道|从何处得知|how\s*did\s*you\s*hear.*)$/i, "招聘信息来源"],
  [/^(?:最高)?(?:获奖级别|奖励级别|奖项级别|荣誉级别|award\s*level)$/i, "获奖级别"],
  [/^(?:个人主页|个人网站|作品集|作品链接|github|portfolio|homepage)$/i, "个人主页"],
  [/^(?:兴趣爱好|个人爱好|爱好特长|爱好|hobbies)$/i, "兴趣爱好"],
  [/^(?:个人优势|个人核心优势|核心优势|核心竞争力|自身优势|自我优势|strengths?)$/i, "个人优势"],
  [/^(?:为什么选择我们.*|为何选择我们.*|求职动机|为什么申请.*|为何应聘.*|why\s*(?:us|our\s*company|join\s*us|apply).*)$/i, "为什么选择我们"],
  [/^(?:职业规划|未来规划|个人规划|career\s*plan)$/i, "职业规划"],
  [/^(?:自我评价|个人评价|自我描述|自我介绍|个人介绍|个人简介|self\s*(?:introduction|evaluation))$/i, "自我评价"],
  [/^(?:工作年限|工作经验年限|work\s*years)$/i, "工作年限"],
  [/^(?:目前状态|在职状态|求职状态|当前状态|就业状态|employment\s*status)$/i, "目前状态"],
  [/^(?:离职原因|跳槽原因|离开原因|reason\s*for\s*leaving)$/i, "离职原因"],
  [/^(?:竞业协议|竞业限制|有无竞业|non-?compete)$/i, "竞业协议"],
];

// ============================================================================
// Placeholder detection
// ============================================================================

const PLACEHOLDER_EXACT_RE =
  /^(?:[-—–_./\\*·•\s]+|n\/?a|null|undefined|none|nil|tbd|暂无|暂未填写|暂未选择|未填写|未填|未选择|未选|未知|不限|全部|无数据|无选项|无匹配|无结果|待填写|待选择|待完善|待补充|待定|空|请选择|请填写|请输入|请选取|请搜索|请勾选|选择|选取|输入|填写|搜索|勾选|点选|select|choose|pick|search|enter|input|type|invalid\s*date|nan|0{4}[-/.]0{1,2}[-/.]0{1,2}(?:[t\s]0{1,2}:0{1,2}(?::0{1,2})?)?|1900[-/.]0?1[-/.]0?1|1970[-/.]0?1[-/.]0?1|yyyy[-/.]mm(?:[-/.]dd)?|mm[-/.]dd[-/.]yyyy|年\s*[-/]\s*月(?:\s*[-/]\s*日)?)$/i;

const PLACEHOLDER_PREFIX_RE =
  /^(?:(?:请|点击|點擊|先|麻煩|麻烦)\s*(?:先|您|点击|點擊)?\s*(?:选择|选取|選擇|选填|输入|輸入|填写|填寫|搜索|勾选|点选|上传|完善|补充|提供|指定)|(?:选择|选取|输入|填写|搜索|勾选|点选)\s*(?:一项|选项|内容|这里|此处|关键词|关键字|\.{2,}|…)|please\s+(?:select|choose|pick|enter|input|type|fill|search|specify|provide)\b|(?:select|choose|pick)\s*(?:an?\b|one\b|your\b|the\b|option\b|item\b|from\b|\.{2,}|…)|search(?:\s*\.{2,}|\s*…|\s+here$)|(?:enter|input|type)\s+(?:here\b|your\b|an?\b|text\b|\.{2,}|…))/i;

/** Returns true for Chinese/English empty sentinels and unpicked UI placeholders. */
function isPlaceholderValue(value) {
  if (value === null || value === undefined) return true;
  const raw = String(value).normalize("NFKC").trim();
  if (!raw) return true;
  const stripped = raw.replace(/^[「“"'(\[（【\s]+|[」”"')\]）】\s。！!？?]+$/g, "").trim();
  if (!stripped) return true;
  if (PLACEHOLDER_EXACT_RE.test(raw) || PLACEHOLDER_EXACT_RE.test(stripped)) return true;
  if (PLACEHOLDER_PREFIX_RE.test(raw) || PLACEHOLDER_PREFIX_RE.test(stripped)) return true;
  return false;
}

// ============================================================================
// Label metadata & normalization (units kept separate from normalized text)
// ============================================================================

const REQUIRED_MARKER_RE = /(?:^|\s)[*＊]+|[（([【]\s*(?:必填|必选|required|选填|可选|optional)\s*[）)\]】]/gi;
const LEADING_INDEX_RE = /^(?:(?:第\s*[\d一二三四五六七八九十百]+\s*[题项栏条.]\s*)|(?:q|question)\s*\d+\s*[:：.、)\s-]\s*|(?:[（(【\[]\s*(?:\d+|[一二三四五六七八九十]+)\s*[）)】\]][.、:：\s]*)|(?:\d{1,3}\s*[.、)）:：]\s*)|(?:[一二三四五六七八九十]{1,3}\s*[、.．]\s*))/i;
const HINT_CLAUSE_SRC = "(?:请(?:填写|输入|选择|勾选|简要(?:描述|说明)?|注明|补充)[^）)\\],，;；]{0,20}|如有(?:请注明)?|若无|无则填无|无请填无|最多\\s*\\d+\\s*字|不超过\\s*\\d+\\s*字|限\\s*\\d+\\s*字|选填|必填|必选|可选|optional|required|if any|please\\s+[^）)\\],;]{0,40})";
const TRAILING_HINT_PAREN_RE = new RegExp(`[（([【]\\s*${HINT_CLAUSE_SRC}(?:\\s*[，,;；/]\\s*${HINT_CLAUSE_SRC})*\\s*[）)\\]】]`, "gi");
const PURE_HINT_INNER_RE = new RegExp(`^${HINT_CLAUSE_SRC}(?:\\s*[，,;；/]\\s*${HINT_CLAUSE_SRC})*$`, "i");
const LEADING_PROMPT_RE = /^(?:请(?:您)?(?:先)?(?:填写|输入|选择|勾选|选取|简要(?:描述|说明)|说明|注明|补充)(?:您的|一下|以下)?|please\s+(?:enter|input|select|choose|pick|provide|specify|fill\s+in)\s+(?:your\s+|the\s+|a\s+|an\s+)?)/i;
const TRAILING_PROMPT_RE = /(?:[，,;；\s]*(?:请(?:填写|输入|选择|勾选)|(?:无则填无|如有请注明)))+$/i;

function parseUnitMetaFromText(text) {
  const s = String(text || "").normalize("NFKC").toLowerCase();
  let salaryPeriod = null;
  let currencyScale = null;
  let taxBasis = null;
  let unit = null;
  let unitGroup = null;

  if (/年薪|annual|yearly|per\s*year|\/\s*年|每年|年度|\b(?:k|w|万|万元|元)\s*\/\s*(?:年|yr|year)\b/.test(s)) {
    salaryPeriod = "year";
  } else if (/月薪|monthly|per\s*month|\/\s*月|每月|\b(?:k|w|万|万元|元)\s*\/\s*(?:月|mo|month)\b/.test(s)) {
    salaryPeriod = "month";
  } else if (/日薪|daily|per\s*day|\/\s*[天日]|(?:元|rmb|cny)\s*\/\s*[天日]/.test(s)) {
    salaryPeriod = "day";
  } else if (/时薪|hourly|per\s*hour|\/\s*小时|(?:元|rmb|cny)\s*\/\s*(?:时|小时|hr|hour)/.test(s)) {
    salaryPeriod = "hour";
  }

  if (/万元|(?<!\p{L})万(?!元)|(?<![a-z0-9])w(?![a-z0-9])|10k\b/u.test(s) && /薪|资|酬|待遇|年|月|收入|报酬|salary|pay|comp/i.test(s)) {
    currencyScale = "wan";
  } else if (/千元|(?<![a-z0-9])k(?![a-z0-9])/.test(s) && /薪|资|酬|待遇|年|月|收入|报酬|salary|pay|comp/i.test(s)) {
    currencyScale = "k";
  } else if (/美元|\busd\b|\$/.test(s)) {
    currencyScale = "usd";
  } else if (/(?:人民币|rmb|cny|(?<!万|千)元)/.test(s) && /薪|资|酬|待遇|年|月|收入|报酬|费用|salary|pay/i.test(s)) {
    currencyScale = "yuan";
  }

  if (/税前|pre[\s-]?tax|before\s*tax|gross/.test(s)) taxBasis = "pre_tax";
  else if (/税后|after[\s-]?tax|net\s*(?:pay|salary|income)/.test(s)) taxBasis = "after_tax";

  return { salaryPeriod, currencyScale, taxBasis, unit, unitGroup };
}

function parsePhysicalUnit(parenOrSlash) {
  const s = String(parenOrSlash || "").normalize("NFKC").toLowerCase().trim();
  if (!s) return { unit: null, unitGroup: null };
  if (/^(?:cm|厘米|公分)$/.test(s)) return { unit: "cm", unitGroup: "length" };
  if (/^(?:m|米)$/.test(s)) return { unit: "m", unitGroup: "length" };
  if (/^(?:mm|毫米)$/.test(s)) return { unit: "mm", unitGroup: "length" };
  if (/^(?:kg|千克|公斤)$/.test(s)) return { unit: "kg", unitGroup: "weight" };
  if (/^(?:g|克)$/.test(s)) return { unit: "g", unitGroup: "weight" };
  if (/^(?:斤|市斤)$/.test(s)) return { unit: "jin", unitGroup: "weight" };
  if (/^(?:%|％|百分比|percent)$/.test(s)) return { unit: "percent", unitGroup: "ratio" };
  if (/^(?:分钟|min|mins|minute|minutes)$/.test(s)) return { unit: "minute", unitGroup: "duration" };
  if (/^(?:小时|时|hr|hrs|hour|hours)$/.test(s)) return { unit: "hour", unitGroup: "duration" };
  if (/^(?:天|日|day|days)$/.test(s)) return { unit: "day", unitGroup: "duration" };
  if (/^(?:周|星期|week|weeks)$/.test(s)) return { unit: "week", unitGroup: "duration" };
  if (/^(?:个月|月|month|months)$/.test(s)) return { unit: "month", unitGroup: "duration" };
  if (/^(?:年|year|years|yr|yrs)$/.test(s)) return { unit: "year", unitGroup: "duration" };
  if (/^(?:万元\/年|万\/年|w\/年|w\/yr)$/.test(s)) return { unit: "wan_per_year", unitGroup: "salary" };
  if (/^(?:元\/年|rmb\/年)$/.test(s)) return { unit: "yuan_per_year", unitGroup: "salary" };
  if (/^(?:k\/年)$/.test(s)) return { unit: "k_per_year", unitGroup: "salary" };
  if (/^(?:万元\/月|万\/月|w\/月)$/.test(s)) return { unit: "wan_per_month", unitGroup: "salary" };
  if (/^(?:k\/月|千元\/月)$/.test(s)) return { unit: "k_per_month", unitGroup: "salary" };
  if (/^(?:元\/月|rmb\/月)$/.test(s)) return { unit: "yuan_per_month", unitGroup: "salary" };
  if (/^(?:元\/天|元\/日)$/.test(s)) return { unit: "yuan_per_day", unitGroup: "salary" };
  if (/^(?:元\/小时|元\/时)$/.test(s)) return { unit: "yuan_per_hour", unitGroup: "salary" };
  if (/^(?:万元|万|w)$/.test(s)) return { unit: "wan", unitGroup: "currency_scale" };
  if (/^(?:千元|k)$/.test(s)) return { unit: "k", unitGroup: "currency_scale" };
  if (/^(?:元|rmb|cny)$/.test(s)) return { unit: "yuan", unitGroup: "currency_scale" };
  if (/^(?:usd|美元|\$)$/.test(s)) return { unit: "usd", unitGroup: "currency_scale" };
  return { unit: null, unitGroup: null };
}

/**
 * Extracts unit/scale/tax metadata separately from the cleaned base label so
 * normalization never silently erases meaningful unit distinctions (e.g. 年薪 vs 月薪).
 */
function extractLabelMeta(rawLabel) {
  const raw = String(rawLabel || "").normalize("NFKC").trim();
  const parenMeta = [];
  let salaryPeriod = null;
  let currencyScale = null;
  let taxBasis = null;
  let unit = null;
  let unitGroup = null;

  const withoutParens = raw.replace(/[（(]([^）)]+)[）)]/g, (full, inner) => {
    const trimmed = String(inner || "").trim();
    if (!trimmed) return "";
    // Ignore pure required/optional/instruction parens
    if (PURE_HINT_INNER_RE.test(trimmed)) {
      return "";
    }
    const parsedUnit = parsePhysicalUnit(trimmed);
    const parsedSalary = parseUnitMetaFromText(trimmed);
    if (parsedUnit.unit || parsedSalary.salaryPeriod || parsedSalary.currencyScale || parsedSalary.taxBasis) {
      parenMeta.push(trimmed);
      if (!unit && parsedUnit.unit) {
        unit = parsedUnit.unit;
        unitGroup = parsedUnit.unitGroup;
      }
      if (!salaryPeriod && parsedSalary.salaryPeriod) salaryPeriod = parsedSalary.salaryPeriod;
      if (!currencyScale && parsedSalary.currencyScale) currencyScale = parsedSalary.currencyScale;
      if (!taxBasis && parsedSalary.taxBasis) taxBasis = parsedSalary.taxBasis;
      // Strip pure unit/tax parens from baseLabel so "期望薪资(万元/年)" -> baseLabel "期望薪资"
      return "";
    }
    return full;
  });

  const fullMeta = parseUnitMetaFromText(raw);
  if (!salaryPeriod) salaryPeriod = fullMeta.salaryPeriod;
  if (!currencyScale) currencyScale = fullMeta.currencyScale;
  if (!taxBasis) taxBasis = fullMeta.taxBasis;

  let baseLabel = withoutParens;
  // Also handle trailing unit marker after "单位：" or space-separated slash units like "期望薪资 / 万元/年"
  baseLabel = baseLabel.replace(/(?:[，,\s]*(?:单位|unit)\s*[:：]\s*([a-zA-Z%％厘米公斤千克斤元万千年月天周小时/]+))\s*$/i, (m, u) => {
    const pu = parsePhysicalUnit(u);
    if (pu.unit && !unit) {
      unit = pu.unit;
      unitGroup = pu.unitGroup;
    }
    parenMeta.push(u);
    return "";
  });

  baseLabel = normalizeLabel(baseLabel, { stripUnitParens: false });
  return {
    raw,
    baseLabel,
    parenMeta,
    salaryPeriod,
    currencyScale,
    taxBasis,
    unit,
    unitGroup,
  };
}

/**
 * Normalizes a form field/question label: strips numbering, required markers,
 * colons, punctuation, leading/trailing hints ("请填写/请输入/请选择"), and
 * optionally pure parenthetical unit annotations (use extractLabelMeta to retain them).
 */
function normalizeLabel(rawLabel, opts) {
  const stripUnitParens = opts && typeof opts.stripUnitParens === "boolean" ? opts.stripUnitParens : true;
  let s = String(rawLabel || "").normalize("NFKC").trim();
  if (!s) return "";
  s = s.replace(REQUIRED_MARKER_RE, " ");
  s = s.replace(LEADING_INDEX_RE, "");
  s = s.replace(TRAILING_HINT_PAREN_RE, " ");
  if (stripUnitParens) {
    s = s.replace(/[（(]([^）)]+)[）)]/g, (full, inner) => {
      const t = String(inner || "").trim();
      const pu = parsePhysicalUnit(t);
      const sm = parseUnitMetaFromText(t);
      if (pu.unit || sm.salaryPeriod || sm.currencyScale || sm.taxBasis) return " ";
      return full;
    });
  }
  s = s.replace(/^[*\s＊:：·•\-—–、，,.]+|[*\s＊:：·•\-—–、，,.？?!！]+$/g, "").trim();
  s = s.replace(LEADING_PROMPT_RE, "").trim();
  s = s.replace(TRAILING_PROMPT_RE, "").trim();
  s = s.replace(/^[*\s＊:：]+|[*\s＊:：？?!！]+$/g, "").trim();
  s = s.toLowerCase().replace(/\s+/g, " ");
  return s;
}

/** Punctuation- and whitespace-free compact key for typography-insensitive exact comparison. */
function compactLabel(rawLabel) {
  return String(rawLabel || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(REQUIRED_MARKER_RE, "")
    .replace(/[「“"'`（）()【】[\]{}：:*＊?？!！，,。.;；·•、_\-—–/\\|\s]+/g, "")
    .trim();
}

/** Returns true when two labels carry conflicting measurement, salary period, scale, or tax units. */
function hasUnitConflict(labelOrMetaA, labelOrMetaB) {
  const a = typeof labelOrMetaA === "string" ? extractLabelMeta(labelOrMetaA) : labelOrMetaA;
  const b = typeof labelOrMetaB === "string" ? extractLabelMeta(labelOrMetaB) : labelOrMetaB;
  if (!a || !b) return false;
  if (a.salaryPeriod && b.salaryPeriod && a.salaryPeriod !== b.salaryPeriod) return true;
  if (a.currencyScale && b.currencyScale && a.currencyScale !== b.currencyScale) return true;
  if (a.taxBasis && b.taxBasis && a.taxBasis !== b.taxBasis) return true;
  if (a.unit && b.unit && a.unitGroup && a.unitGroup === b.unitGroup && a.unit !== b.unit) return true;
  // Also catch one side specifying a salary period inside a salary question while the other specifies a conflicting raw suffix.
  if (a.unitGroup === "salary" && b.unitGroup === "salary" && a.unit !== b.unit) return true;
  return false;
}

// ============================================================================
// Negation & semantic conflict guards
// ============================================================================

const QUESTION_WRAPPER_RE = /(?:是否|有无|可否|能否|是不是|会不会|愿不愿意|接不接受|服不服从|有没有|do\s+you\s+|are\s+you\s+|have\s+you\s+|will\s+you\s+|would\s+you\s+|can\s+you\s+|is\s+it\s+)/gi;
const CN_NEG_PREFIXES = ["非", "不", "无", "未", "没"];
const EN_NEG_WORD_RE = /\b(?:no|not|non|never|none|without|neither|nor|disagree|unwilling|unavailable|decline|refuse|reject|cannot|can't|don't|do\s+not|doesn't|isn't|aren't|won't|wouldn't|didn't)\b/i;
const EN_NEG_PREFIX_RE = /\bnon-[a-z]/i;

const ANTONYM_PAIRS = [
  ["是", "否"],
  ["有", "无"],
  ["有", "没有"],
  ["accept", "reject"],
  ["accept", "decline"],
  ["accept", "refuse"],
  ["agree", "disagree"],
  ["willing", "unwilling"],
  ["yes", "no"],
  ["true", "false"],
  ["y", "n"],
  ["男", "女"],
  ["male", "female"],
  ["已婚", "未婚"],
  ["married", "unmarried"],
  ["married", "single"],
  ["应届", "往届"],
  ["应届", "非应届"],
  ["全日制", "非全日制"],
  ["full-time", "part-time"],
  ["full time", "part time"],
  ["full-time", "non-full-time"],
  ["国内", "国外"],
  ["国内", "海外"],
  ["城镇", "农村"],
  ["农业", "非农业"],
  ["学硕", "专硕"],
  ["学术型", "专业型"],
  ["税前", "税后"],
  ["线上", "线下"],
  ["全职", "兼职"],
  ["全职", "实习"],
  ["第一", "第二"],
  ["第二", "第三"],
  ["第一", "第三"],
  ["父亲", "母亲"],
];

function stripOptionQuotes(s) {
  return String(s || "")
    .normalize("NFKC")
    .replace(/^[「“"'(\[（【]+|[」”"')\]）】。.!！?？]+$/g, "")
    .trim()
    .toLowerCase();
}

function stripParens(s) {
  return String(s || "").replace(/[（(][^）)]*[）)]/g, "").trim();
}

function stripQuestionWrappers(s) {
  return String(s || "")
    .normalize("NFKC")
    .toLowerCase()
    .replace(QUESTION_WRAPPER_RE, "")
    .replace(/不限/g, "")
    .trim();
}

function hasCnNegation(s) {
  const cleaned = stripQuestionWrappers(s);
  return /(?:不(?!限|错|少)|非|无(?!障碍|线|锡|锡市)|未|没|否|拒绝|禁止|排除)/.test(cleaned);
}

function hasEnNegation(s) {
  const cleaned = stripQuestionWrappers(s);
  return EN_NEG_WORD_RE.test(cleaned) || EN_NEG_PREFIX_RE.test(cleaned);
}

function isSimpleNegativeOption(s) {
  const t = stripOptionQuotes(s);
  return /^(?:否|无|没有|不|不接受|不服从|不愿意|不同意|不可以|不会|不能|不是|未|未婚|no|false|n|none|never|not|decline|refuse|reject|disagree|unwilling|n\/a)$/.test(t);
}

function isSimplePositiveOption(s) {
  const t = stripOptionQuotes(s);
  return /^(?:是|有|接受|服从|愿意|同意|可以|会|能|yes|true|y|accept|agree|willing)$/.test(t);
}

/**
 * Returns true if two options, answers, or question labels conflict on negation polarity.
 * Examples: ("全日制", "非全日制"), ("接受", "不接受"), ("有", "无"), ("是", "否"),
 * ("是否接受调剂", "是否不接受调剂"), ("willing", "unwilling").
 */
function hasNegationMismatch(rawA, rawB) {
  const a = stripOptionQuotes(rawA);
  const b = stripOptionQuotes(rawB);
  if (!a || !b) return false;
  if (a === b) return false;

  const bareA = stripParens(a);
  const bareB = stripParens(b);

  if ((isSimplePositiveOption(bareA) && isSimpleNegativeOption(bareB)) || (isSimpleNegativeOption(bareA) && isSimplePositiveOption(bareB))) {
    return true;
  }

  for (const [x, y] of ANTONYM_PAIRS) {
    const aHasX = a === x || bareA === x;
    const bHasY = b === y || bareB === y;
    const aHasY = a === y || bareA === y;
    const bHasX = b === x || bareB === x;
    if ((aHasX && bHasY) || (aHasY && bHasX)) return true;
  }

  // Prefix negation containment ("全日制" vs "非全日制", "接受" vs "不接受", "党员" vs "非党员").
  for (const p of CN_NEG_PREFIXES) {
    if ((a.includes(`${p}${b}`) && !b.startsWith(p)) || (b.includes(`${p}${a}`) && !a.startsWith(p))) {
      return true;
    }
    if (bareA && bareB && ((bareA.includes(`${p}${bareB}`) && !bareB.startsWith(p)) || (bareB.includes(`${p}${bareA}`) && !bareA.startsWith(p)))) {
      return true;
    }
  }

  // Question-level negation polarity comparison (after removing 是否/有无/can you/do you).
  if (hasCnNegation(a) !== hasCnNegation(b)) return true;
  if (hasEnNegation(a) !== hasEnNegation(b)) return true;

  // Compound English prefix check (e.g. "full-time" vs "part-time", "paid" vs "unpaid").
  if (/\bfull[\s-]?time\b/.test(a) !== /\bfull[\s-]?time\b/.test(b) && (/\bpart[\s-]?time\b/.test(a) || /\bpart[\s-]?time\b/.test(b))) {
    return true;
  }
  const enStemNeg = (str, other) => {
    const m = other.match(/\b(?:un|dis|in|im)([a-z]{3,})\b/);
    return !!(m && str.includes(m[1]) && !str.includes(m[0]));
  };
  if (enStemNeg(a, b) || enStemNeg(b, a)) return true;

  return false;
}

// Phase / time / tense / subject buckets for conflict detection on fuzzy memory reuse.
const SEMANTIC_CONFLICT_DIMENSIONS = [
  {
    name: "time_phase",
    groups: [
      /入学|开学|开始|起始|入职|入党|入团|参加工作|首次工作|创[建办]|start|begin|enroll|commence|join\s*date/,
      /毕业|结束|截止|离职|终止|完成|离开|end\b|graduat|finish|leave\s*date|expir/,
      /出生|生日|birth/,
    ],
  },
  {
    name: "current_vs_expected",
    groups: [
      /当前|现居|现住|现在|目前|现有|原有|上家|上一份|现(?:税前|税后)?(?:月|年)?薪|current|present|existing|previous|current\s*city|living/,
      /期望|意向|目标|理想|未来|预计|拟|欲|expected|desired|preferred|target|ideal|aspired/,
    ],
  },
  {
    name: "location_type",
    groups: [
      /户口|户籍|household|hukou/,
      /籍贯|家乡|老家|hometown/,
      /生源地|生源/,
      /出生地|birthplace|place\s*of\s*birth/,
      /档案|archive/,
      /通讯地址|联系地址|现住址|居住地址|家庭住址|邮寄地址|mailing\s*address|home\s*address/,
      /工作地|工作城市|意向城市|期望城市|preferred\s*cit|work\s*location/,
      /现居城市|所在城市|居住城市|current\s*city/,
    ],
  },
  {
    name: "education_stage",
    groups: [
      /高中|中学|high\s*school/,
      /大专|专科|高职|associate/,
      /本科|学士|bachelor|undergrad/,
      /硕士|研究生|master|postgrad/,
      /博士|phd|doctor/,
    ],
  },
  {
    name: "third_party_subject",
    groups: [
      /父亲|爸爸|father/,
      /母亲|妈妈|mother/,
      /配偶|丈夫|妻子|spouse|husband|wife/,
      /紧急联系人|emergency/,
      /推荐人|referee|referrer/,
      /导师|指导教师|指导老师|advisor|supervisor|mentor/,
      /亲属|亲戚|relative/,
    ],
  },
  {
    name: "contact_kind",
    groups: [
      /手机|电话|tel|phone|mobile/,
      /邮箱|email|e-mail/,
      /微信|wechat|weixin/,
      /(?:^|[^a-z])qq(?:号|号码|$|[^a-z])/,
      /邮编|邮政编码|zip|postal/,
    ],
  },
  {
    name: "salary_vs_city_vs_role",
    groups: [
      /薪资|月薪|年薪|日薪|时薪|薪酬|待遇|工资|salary|compensation|pay\b/,
      /城市|地点|地区|住址|地址|city|location|address/,
      /岗位|职位|职务|角色|role|position|title/,
    ],
  },
];

function extractNumericTokens(text) {
  const s = String(text || "").normalize("NFKC").toLowerCase();
  const nums = [];
  const re = /(?:cet[-\s]?([46])|tem[-\s]?([48])|\b((?:19|20)\d{2})\b|(\d+(?:\.\d+)?)\s*(?:天|周|月|个月|年|小时|分钟|%|％|万|k|w|届)?)/g;
  let m;
  while ((m = re.exec(s)) !== null) {
    if (m[1]) nums.push(`cet${m[1]}`);
    else if (m[2]) nums.push(`tem${m[2]}`);
    else if (m[3]) nums.push(`yr${m[3]}`);
    else if (m[4]) nums.push(`n${m[4]}`);
  }
  return Array.from(new Set(nums)).sort();
}

function extractCompanyMention(text) {
  const s = String(text || "").normalize("NFKC").trim();
  const cn = s.match(/(?:为什么选择|为何选择|选择|加入|应聘|申请|了解|关于)([^\s？?，,。！!]{1,12}?)(?:公司|集团|科技|银行|企业)/);
  if (cn && !/^(?:我们|我司|贵司|本司|这家|该|这|哪|此)$/.test(cn[1])) return cn[1].toLowerCase();
  const en = s.match(/\b(?:why|join|choose|apply\s+to)\s+([a-z][a-z0-9&-]{1,20})(?:\s+(?:inc|corp|ltd|company))?/i);
  if (en && !/^(?:us|our|this|the|here|company|role|position|job)$/i.test(en[1])) return en[1].toLowerCase();
  return null;
}

/**
 * Checks whether two question labels have a semantic conflict that must block
 * fuzzy or canonical memory cross-matching.
 */
function hasQuestionSemanticConflict(labelA, labelB) {
  const rawA = String(labelA || "");
  const rawB = String(labelB || "");
  const metaA = extractLabelMeta(rawA);
  const metaB = extractLabelMeta(rawB);

  if (hasNegationMismatch(rawA, rawB)) {
    return { conflict: true, reason: "negation_mismatch" };
  }
  if (hasUnitConflict(metaA, metaB)) {
    return { conflict: true, reason: "unit_mismatch" };
  }

  const normA = rawA.normalize("NFKC").toLowerCase();
  const normB = rawB.normalize("NFKC").toLowerCase();

  // Different years, quantities, exam levels (e.g. 2026 vs 2027, 3天 vs 5天, CET-4 vs CET-6).
  const numsA = extractNumericTokens(normA);
  const numsB = extractNumericTokens(normB);
  if (numsA.length > 0 && numsB.length > 0 && numsA.join(",") !== numsB.join(",")) {
    return { conflict: true, reason: "numeric_mismatch" };
  }
  if ((numsA.some((t) => t.startsWith("yr") || t.startsWith("cet") || t.startsWith("tem")) || numsB.some((t) => t.startsWith("yr") || t.startsWith("cet") || t.startsWith("tem"))) && numsA.join(",") !== numsB.join(",")) {
    return { conflict: true, reason: "numeric_mismatch" };
  }

  // Different explicit company subjects ("为什么选择甲公司" vs "为什么选择乙公司").
  const compA = extractCompanyMention(rawA);
  const compB = extractCompanyMention(rawB);
  if ((compA || compB) && compA !== compB) {
    return { conflict: true, reason: "entity_mismatch" };
  }

  for (const dim of SEMANTIC_CONFLICT_DIMENSIONS) {
    const hitsA = [];
    const hitsB = [];
    dim.groups.forEach((re, idx) => {
      if (re.test(normA)) hitsA.push(idx);
      if (re.test(normB)) hitsB.push(idx);
    });
    if (hitsA.length === 0 && hitsB.length === 0) continue;
    // Third-party subject mismatch: one mentions a third party and the other doesn't (or mentions a different one).
    if (dim.name === "third_party_subject") {
      if (hitsA.join(",") !== hitsB.join(",")) {
        return { conflict: true, reason: dim.name };
      }
      continue;
    }
    // For other dimensions, conflict if both specify values and their sets do not overlap.
    if (hitsA.length > 0 && hitsB.length > 0) {
      const overlap = hitsA.some((idx) => hitsB.includes(idx));
      if (!overlap) return { conflict: true, reason: dim.name };
    }
  }

  return { conflict: false, reason: null };
}

// ============================================================================
// Tokenization & similarity (Dice / Jaccard / Token overlap)
// ============================================================================

const EN_STOPWORDS = new Set(["the", "a", "an", "of", "to", "for", "in", "on", "at", "and", "or", "is", "are", "your", "you", "my", "please", "with", "by"]);

/** Tokenizes CN/EN text into normalized alphanumeric words and CJK bigrams/chars. */
function tokenize(text) {
  const norm = normalizeLabel(text);
  if (!norm) return [];
  const tokens = [];
  const parts = norm.match(/[a-z0-9+#.-]+|[\u4e00-\u9fff]+/g) || [];
  for (const part of parts) {
    if (/^[a-z0-9]/.test(part)) {
      const clean = part.replace(/^[.-]+|[.-]+$/g, "");
      if (clean && !EN_STOPWORDS.has(clean)) tokens.push(clean);
    } else {
      // CJK run: emit bigrams for >=2 chars, unigrams for single char
      if (part.length === 1) {
        tokens.push(part);
      } else {
        for (let i = 0; i < part.length - 1; i++) {
          tokens.push(part.slice(i, i + 2));
        }
      }
    }
  }
  return Array.from(new Set(tokens));
}

function charBigrams(text) {
  const s = compactLabel(text);
  if (!s) return new Set();
  if (s.length === 1) return new Set([s]);
  const out = new Set();
  for (let i = 0; i < s.length - 1; i++) {
    out.add(s.slice(i, i + 2));
  }
  return out;
}

/** Character-bigram Dice coefficient in [0, 1]. */
function charBigramDice(a, b) {
  const setA = charBigrams(a);
  const setB = charBigrams(b);
  if (!setA.size || !setB.size) return 0;
  let hits = 0;
  for (const bg of setA) if (setB.has(bg)) hits++;
  return (2 * hits) / (setA.size + setB.size);
}

/** Character-bigram Jaccard index in [0, 1]. */
function charBigramJaccard(a, b) {
  const setA = charBigrams(a);
  const setB = charBigrams(b);
  if (!setA.size || !setB.size) return 0;
  let hits = 0;
  for (const bg of setA) if (setB.has(bg)) hits++;
  return hits / (setA.size + setB.size - hits);
}

/** Token overlap Jaccard score in [0, 1]. */
function tokenOverlapScore(a, b) {
  const tokA = new Set(tokenize(a));
  const tokB = new Set(tokenize(b));
  if (!tokA.size || !tokB.size) return 0;
  let hits = 0;
  for (const t of tokA) if (tokB.has(t)) hits++;
  return hits / (tokA.size + tokB.size - hits);
}

/** Blended CN/EN label similarity in [0, 1] using Dice, Jaccard, and token overlap. */
function textSimilarity(a, b) {
  const normA = normalizeLabel(a);
  const normB = normalizeLabel(b);
  if (!normA || !normB) return 0;
  if (compactLabel(normA) === compactLabel(normB)) return 1;
  const dice = charBigramDice(normA, normB);
  const jaccard = charBigramJaccard(normA, normB);
  const tok = tokenOverlapScore(normA, normB);
  return Number((dice * 0.45 + tok * 0.4 + jaccard * 0.15).toFixed(4));
}

// ============================================================================
// Canonical semantic label matching
// ============================================================================

function matchCanonicalRule(text) {
  if (!text) return null;
  for (const [pattern, canonical] of SEMANTIC_MEMORY_RULES) {
    if (pattern.test(text)) return canonical;
  }
  return null;
}

/**
 * Maps a raw question label to its canonical semantic name when recognized.
 * Strips numbering, required markers, colons, leading/trailing hints, and
 * falls back to the trimmed label when no canonical rule matches.
 */
function canonicalSemanticLabel(rawLabel) {
  const raw = String(rawLabel || "").trim();
  if (!raw) return "";
  const directClean = raw
    .replace(/^[＊*\s]+|[＊*：:\s?？]+$/g, "")
    .replace(/^(?:请(?:输入|选择|填写))/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const normalized = normalizeLabel(raw, { stripUnitParens: false });
  const deParen = directClean.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();
  const deParenNorm = normalizeLabel(raw, { stripUnitParens: true }).replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();

  for (const candidate of [directClean, deParen, normalized, deParenNorm]) {
    const hit = matchCanonicalRule(candidate);
    if (hit) return hit;
  }
  return raw.replace(/^[*＊\s]+|[*＊：:\s]+$/g, "").trim().slice(0, 500) || raw.slice(0, 500);
}

/** Returns canonical label only when an explicit rule matched, else null. */
function matchedCanonicalKey(rawLabel) {
  const raw = String(rawLabel || "").trim();
  if (!raw) return null;
  const directClean = raw
    .replace(/^[＊*\s]+|[＊*：:\s?？]+$/g, "")
    .replace(/^(?:请(?:输入|选择|填写))/g, "")
    .replace(/\s+/g, " ")
    .trim();
  const normalized = normalizeLabel(raw, { stripUnitParens: false });
  const deParen = directClean.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();
  const deParenNorm = normalizeLabel(raw, { stripUnitParens: true }).replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();

  for (const candidate of [directClean, deParen, normalized, deParenNorm]) {
    const hit = matchCanonicalRule(candidate);
    if (hit) return hit;
  }
  return null;
}

// ============================================================================
// Scored option matching (exact > admin-normalized > synonym > containment > fuzzy)
// ============================================================================

function stripAdminSuffix(s) {
  const t = stripParens(stripOptionQuotes(s)).replace(/\s+/g, "");
  if (t.length <= 1) return t;
  return t
    .replace(/(?:特别行政区|自治区|省|市|区|县|州|盟)$/g, "")
    .replace(/(?:族|型|学位|研究生)$/g, "") || t;
}

function synonymGroupMatches(needle, opt) {
  const n = stripOptionQuotes(needle);
  const o = stripOptionQuotes(opt);
  const bareN = stripParens(n);
  const bareO = stripParens(o);
  const adminN = stripAdminSuffix(n);
  const adminO = stripAdminSuffix(o);

  for (const group of CHOICE_SYNONYM_GROUPS) {
    const lower = group.map((g) => g.toLowerCase());
    const nIdx = lower.findIndex((g) => g === n || (bareN && g === bareN));
    if (nIdx < 0) continue;
    const oExact = lower.some((g) => g === o);
    if (oExact) return { score: 0.88, reason: "synonym" };
    const oBare = bareO && lower.some((g) => g === bareO);
    if (oBare) return { score: 0.86, reason: "synonym" };
    const oAdmin = adminO && lower.some((g) => stripAdminSuffix(g) === adminO && adminO.length >= 1 && !hasNegationMismatch(g, o));
    if (oAdmin) return { score: 0.85, reason: "synonym" };
    // Safe containment of a synonym alternative inside option text (e.g. Full-time -> 全职（校招） already caught above; Full-time -> 校招-全职岗位)
    for (const alt of lower) {
      if (alt.length >= 2 && (o.includes(alt) || (o.length >= 2 && alt.includes(o))) && !hasNegationMismatch(alt, o) && !hasNegationMismatch(n, o)) {
        return { score: 0.8, reason: "synonym_containment" };
      }
    }
    if (adminN && o.includes(adminN)) continue;
  }
  return null;
}

/**
 * Scores a single option string against `raw`. Returns { option, score, reason }.
 * Score tiers:
 *   1.00 exact
 *   0.98 normalized_exact
 *   0.94 admin_normalized (parens / 省市族型 suffixes stripped)
 *   0.88 / 0.86 / 0.85 synonym
 *   0.84 prefix containment / 0.76 containment
 *   < 0.74 fuzzy (bigram/token similarity)
 *   0.00 negation_conflict / numeric_conflict / no_match
 */
function scoreOptionMatch(raw, option) {
  const rawStr = String(raw ?? "");
  const optStr = String(option ?? "");
  if (!rawStr.trim() || !optStr.trim()) {
    return { option: optStr, score: 0, reason: "empty" };
  }
  if (optStr === rawStr) {
    return { option: optStr, score: 1.0, reason: "exact" };
  }
  const nRaw = stripOptionQuotes(rawStr);
  const nOpt = stripOptionQuotes(optStr);
  if (!nRaw || !nOpt) return { option: optStr, score: 0, reason: "empty" };
  if (nRaw === nOpt) {
    return { option: optStr, score: 0.98, reason: "normalized_exact" };
  }
  if (hasNegationMismatch(rawStr, optStr)) {
    return { option: optStr, score: 0, reason: "negation_conflict" };
  }
  // Guard distinct numeric/exam labels ("CET-4" vs "CET-6", "2026届" vs "2027届").
  const rawNums = extractNumericTokens(rawStr);
  const optNums = extractNumericTokens(optStr);
  if (rawNums.length > 0 && optNums.length > 0 && rawNums.join(",") !== optNums.join(",")) {
    return { option: optStr, score: 0, reason: "numeric_conflict" };
  }

  const bareRaw = stripParens(nRaw);
  const bareOpt = stripParens(nOpt);
  if (bareRaw && bareOpt && bareRaw === bareOpt) {
    return { option: optStr, score: 0.95, reason: "admin_normalized" };
  }
  const adminRaw = stripAdminSuffix(nRaw);
  const adminOpt = stripAdminSuffix(nOpt);
  if (adminRaw && adminOpt && adminRaw === adminOpt) {
    return { option: optStr, score: 0.94, reason: "admin_normalized" };
  }

  const syn = synonymGroupMatches(rawStr, optStr);
  if (syn) {
    return { option: optStr, score: syn.score, reason: syn.reason };
  }

  if (nRaw.length >= 2) {
    if (nOpt.startsWith(nRaw) || (bareOpt && bareOpt.startsWith(nRaw))) {
      return { option: optStr, score: 0.84, reason: "containment_prefix" };
    }
    if (nOpt.includes(nRaw) || (nOpt.length >= 2 && nRaw.includes(nOpt))) {
      return { option: optStr, score: 0.76, reason: "containment" };
    }
  }

  if (nRaw.length >= 2 && nOpt.length >= 2) {
    const sim = textSimilarity(nRaw, nOpt);
    if (sim >= 0.55) {
      return { option: optStr, score: Number((sim * 0.73).toFixed(4)), reason: "fuzzy" };
    }
  }

  return { option: optStr, score: 0, reason: "no_match" };
}

/**
 * Picks the best option from `options` using scored tiers and ambiguity tie detection.
 * Returns { option, score, reason, ambiguous, candidates? }.
 */
function pickBestOption(raw, options, opts) {
  if (!Array.isArray(options) || options.length === 0) {
    return { option: null, score: 0, reason: "no_options", ambiguous: false };
  }
  const minScore = opts && typeof opts.minScore === "number" ? opts.minScore : 0.55;
  const ambiguityMargin = opts && typeof opts.ambiguityMargin === "number" ? opts.ambiguityMargin : 0.06;

  const scored = [];
  const seen = new Set();
  for (const opt of options) {
    const s = String(opt ?? "");
    if (!s || seen.has(s)) continue;
    seen.add(s);
    const entry = scoreOptionMatch(raw, s);
    if (entry.score > 0) scored.push(entry);
  }
  scored.sort((a, b) => b.score - a.score);

  if (!scored.length) {
    return { option: null, score: 0, reason: "no_match", ambiguous: false };
  }
  const best = scored[0];
  if (best.score < minScore) {
    return { option: null, score: best.score, reason: "below_threshold", ambiguous: false };
  }
  const second = scored[1];
  if (second && best.score < 0.98 && best.score - second.score < ambiguityMargin) {
    return {
      option: null,
      score: best.score,
      reason: "ambiguous",
      ambiguous: true,
      candidates: scored.slice(0, 3),
    };
  }
  return {
    option: best.option,
    score: best.score,
    reason: best.reason,
    ambiguous: false,
  };
}

// ============================================================================
// Memory matching with safety guards (exact > semantic canonical > high fuzzy)
// ============================================================================

function parseSectionedLabel(rawLabel) {
  const s = String(rawLabel || "");
  const sepIdx = s.indexOf(" · ");
  if (sepIdx > 0) {
    return {
      hasSectionPrefix: true,
      section: s.slice(0, sepIdx).trim(),
      label: s.slice(sepIdx + 3).trim(),
    };
  }
  return { hasSectionPrefix: false, section: "", label: s.trim() };
}

/**
 * Scores whether a cached/remembered entry matches a live question safely.
 * Returns { score, reason, rejected }.
 */
function scoreMemoryMatch(question, candidate) {
  const qLabel = String(question?.label || "");
  const qSection = String(question?.section || "").trim();
  const qKind = String(question?.kind || "field");
  const cRaw = String(candidate?.questionLabel || "");
  const confirmed = !!candidate?.confirmed;

  if (!qLabel.trim() || !cRaw.trim()) {
    return { score: 0, reason: "empty", rejected: true };
  }

  const qPlainKey = qLabel.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").replace(/[?？]+$/, "");
  const qSectionedKey = qSection ? `${qSection} · ${qLabel}`.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").replace(/[?？]+$/, "") : qPlainKey;
  const cFullKey = cRaw.normalize("NFKC").trim().toLowerCase().replace(/\s+/g, " ").replace(/[?？]+$/, "");
  const parsedCand = parseSectionedLabel(cRaw);

  // 1. Strict exact matches (preserves legacy exact behavior verbatim).
  if (cFullKey === qSectionedKey) {
    return { score: qSection ? 1.0 : 0.96, reason: qSection ? "exact_sectioned" : "exact", rejected: false };
  }
  if (!parsedCand.hasSectionPrefix && cFullKey === qPlainKey) {
    return { score: 0.95, reason: "exact", rejected: false };
  }

  // 2. Section conflict guard: a memory scoped to a different section must never cross-match.
  if (parsedCand.hasSectionPrefix) {
    if (!qSection) return { score: 0, reason: "section_missing", rejected: true };
    if (compactLabel(parsedCand.section) !== compactLabel(qSection)) {
      return { score: 0, reason: "section_mismatch", rejected: true };
    }
  }

  const candLabel = parsedCand.hasSectionPrefix ? parsedCand.label : cRaw;

  // 3. Semantic conflict guard: block negation, unit, time-phase, current-vs-expected,
  //    degree stage, third-party subject, numeric/year, and entity conflicts.
  const conflict = hasQuestionSemanticConflict(candLabel, qLabel);
  if (conflict.conflict) {
    return { score: 0, reason: conflict.reason || "semantic_conflict", rejected: true };
  }

  // 4. Typography/hint-normalized exact match ("1. 请填写您的手机号*" === "手机号").
  const normQ = normalizeLabel(qLabel);
  const normC = normalizeLabel(candLabel);
  if (normQ && normC && compactLabel(normQ) === compactLabel(normC)) {
    return { score: 0.92, reason: "normalized_exact", rejected: false };
  }

  // 5. Canonical semantic rule match ("期望工作城市" === "意向城市", but NOT "期望年薪" vs "期望月薪" — already blocked above).
  const canonQ = matchedCanonicalKey(qLabel);
  const canonC = matchedCanonicalKey(candLabel);
  if (canonQ && canonC && canonQ === canonC) {
    return { score: 0.88, reason: "semantic_canonical", rejected: false };
  }

  // 6. High-threshold fuzzy similarity (disabled for essays to prevent boilerplate collisions).
  if (qKind === "essay" || candidate?.kind === "essay") {
    return { score: 0, reason: "essay_no_fuzzy", rejected: true };
  }
  if (compactLabel(normQ).length < 3 || compactLabel(normC).length < 3) {
    return { score: 0, reason: "too_short_for_fuzzy", rejected: true };
  }
  const sim = textSimilarity(normQ, normC);
  const tokOverlap = tokenOverlapScore(normQ, normC);
  const threshold = confirmed ? 0.78 : 0.86;
  if (sim >= threshold && tokOverlap >= 0.5) {
    return { score: Number((0.7 + (sim - threshold) * 0.6).toFixed(4)), reason: "fuzzy", rejected: false };
  }

  return { score: 0, reason: "no_match", rejected: false };
}

// ============================================================================
// Profile choice relevance ranking (removes blind .slice(0, 60) drops)
// ============================================================================

const SECTION_CATEGORY_HINTS = [
  { re: /教育|学历|学校|专业|gpa|绩点|院校|education/i, prefix: "row:education:" },
  { re: /实习|工作|履历|雇主|company|experience|work/i, prefix: "row:experience:" },
  { re: /项目|project/i, prefix: "row:project:" },
  { re: /获奖|荣誉|奖项|奖学金|award|honor/i, prefix: "row:award:" },
  { re: /校园|社团|学生工作|活动|campus/i, prefix: "row:campus:" },
  { re: /技能|skill/i, prefix: "row:skill:" },
  { re: /语言|外语|英语|cet|雅思|托福|ielts|toefl|language/i, prefix: "row:language:" },
  { re: /论文|学术|专利|专著|软著|刊物|paper|publication|thesis/i, prefix: "row:paper:" },
  { re: /证书|资格|certif|license/i, prefix: "row:certification:" },
];

/**
 * Relevance-ranks candidate profileChoice entries against the current batch of
 * questions so custom fields and later list rows beyond index 60 are never dropped.
 */
function rankProfileChoices(choices, questions, limit) {
  if (!Array.isArray(choices) || choices.length === 0) return [];
  const cap = typeof limit === "number" && limit > 0 ? limit : 60;
  if (choices.length <= cap) return choices.slice();

  const qList = Array.isArray(questions) ? questions : [];
  const qMeta = qList.map((q) => {
    const label = String(q?.label || "");
    const section = String(q?.section || "");
    const placeholder = String(q?.placeholder || "");
    const siblings = Array.isArray(q?.siblingLabels) ? q.siblingLabels.join(" ") : "";
    const contextText = `${section} ${label} ${placeholder} ${siblings}`;
    return {
      label,
      norm: normalizeLabel(label),
      compact: compactLabel(label),
      canon: matchedCanonicalKey(label),
      sectionPrefixes: SECTION_CATEGORY_HINTS.filter((h) => h.re.test(contextText)).map((h) => h.prefix),
    };
  });

  const scored = choices.map((choice, idx) => {
    const ref = String(choice?.ref || "");
    const label = String(choice?.label || "");
    const cNorm = normalizeLabel(label);
    const cCompact = compactLabel(label);
    const cCanon = matchedCanonicalKey(label);
    const isCustom = ref.startsWith("custom:");
    let bestScore = 0;

    for (const q of qMeta) {
      let s = 0;
      if (hasQuestionSemanticConflict(label, q.label).conflict) {
        continue;
      }
      if (cCanon && q.canon && cCanon === q.canon) {
        s += 10;
      } else if (cCompact && q.compact && cCompact === q.compact) {
        s += 9;
      } else if (cCompact.length >= 2 && q.compact.length >= 2 && (cCompact.includes(q.compact) || q.compact.includes(cCompact))) {
        s += 6;
      }
      const sim = cNorm && q.norm ? textSimilarity(cNorm, q.norm) : 0;
      if (sim > 0.25) s += sim * 5;
      if (q.sectionPrefixes.some((p) => ref.startsWith(p))) {
        s += 4;
      }
      if (isCustom && s > 0) {
        s += 0.5;
      }
      if (s > bestScore) bestScore = s;
    }

    return { choice, score: bestScore, idx };
  });

  scored.sort((a, b) => (b.score !== a.score ? b.score - a.score : a.idx - b.idx));
  return scored.slice(0, cap).map((entry) => entry.choice);
}

// ============================================================================
// Calibrated confidence & reason helper
// ============================================================================

const CONF_RANK = { low: 1, medium: 2, high: 3 };
const RANK_TO_CONF = { 1: "low", 2: "medium", 3: "high" };

function clampConfidenceLevel(raw, fallback) {
  const s = String(raw || "").trim().toLowerCase();
  if (s === "high" || s === "medium" || s === "low") return s;
  return fallback;
}

function minConfidence(a, b) {
  const ra = CONF_RANK[a] || 2;
  const rb = CONF_RANK[b] || 2;
  return RANK_TO_CONF[Math.min(ra, rb)];
}

/**
 * Calibrates per-field confidence ("high" | "medium" | "low") and returns a brief
 * human-readable reason based on memory/LLM origin, option match quality, and validation checks.
 */
function calibrateAnswerConfidence(params) {
  const p = params || {};
  const kind = p.kind || "short";
  const llmConf = clampConfidenceLevel(p.llmConfidence, kind === "short" ? "medium" : "medium");
  const llmReason = typeof p.llmReason === "string" ? p.llmReason.trim().slice(0, 80) : "";

  if (p.isFallback) {
    return {
      confidence: "low",
      reason: llmReason || "兜底匹配，建议提交前核对",
    };
  }

  // Reused memory / draft path
  if (p.reused) {
    const memReason = p.memoryReason || "exact";
    let base = p.remembered
      ? memReason === "fuzzy"
        ? "medium"
        : "high"
      : memReason === "fuzzy"
        ? "low"
        : "medium";
    const parts = [
      p.remembered
        ? memReason === "exact_sectioned" || memReason === "exact"
          ? "已确认记忆精确匹配"
          : memReason === "normalized_exact"
            ? "已确认记忆归一化匹配"
            : memReason === "semantic_canonical"
              ? "已确认语义记忆匹配"
              : "已确认记忆模糊匹配"
        : "复用缓存草稿",
    ];
    if (p.optionMatch) {
      const om = p.optionMatch.reason || "";
      if (om === "exact" || om === "normalized_exact") {
        parts.push("选项精确匹配");
      } else if (om === "admin_normalized" || om === "synonym") {
        base = minConfidence(base, "medium");
        parts.push("选项同义/归一化匹配");
      } else if (om === "fuzzy" || om === "ambiguous") {
        base = "low";
        parts.push("选项模糊匹配，建议核对");
      } else if (om.startsWith("containment") || om === "synonym_containment") {
        base = minConfidence(base, "medium");
        parts.push("选项包含匹配");
      }
    }
    return { confidence: base, reason: parts.join(" · ") };
  }

  // LLM-generated path
  let conf = llmConf;
  const parts = [];

  if (kind === "choice" || kind === "multi-choice") {
    const omReason = p.optionMatch?.reason || "";
    if (p.optionMatch?.ambiguous) {
      conf = "low";
      parts.push("选项存在相近候选");
    } else if (omReason === "exact" || omReason === "normalized_exact") {
      conf = clampConfidenceLevel(p.llmConfidence, "high");
      parts.push("选项精确匹配");
    } else if (omReason === "admin_normalized" || omReason === "synonym") {
      conf = minConfidence(clampConfidenceLevel(p.llmConfidence, "medium"), "medium");
      parts.push("选项归一化/同义推断");
    } else if (omReason.startsWith("containment") || omReason === "synonym_containment") {
      conf = minConfidence(clampConfidenceLevel(p.llmConfidence, "medium"), "medium");
      parts.push("选项包含推断");
    } else if (omReason === "fuzzy") {
      conf = "low";
      parts.push("选项模糊匹配");
    } else {
      conf = minConfidence(conf, "medium");
      parts.push("模型推断选项");
    }
  } else if (kind === "essay") {
    conf = minConfidence(clampConfidenceLevel(p.llmConfidence, "medium"), "medium");
    if (p.wasTrimmed) {
      conf = "low";
      parts.push("开放题已按字数上限裁切");
    } else {
      parts.push("基于简历生成的开放题");
    }
  } else {
    // short field
    if (p.suggestedProfileRef) {
      conf = clampConfidenceLevel(p.llmConfidence, "high");
      parts.push("关联档案字段");
    } else {
      conf = clampConfidenceLevel(p.llmConfidence, "medium");
      parts.push("模型提取/推断");
    }
  }

  if (p.validationError) {
    conf = minConfidence(conf, "medium");
    parts.push("按校验报错修正");
  }

  if (llmReason) {
    parts.push(llmReason);
  }

  return {
    confidence: conf,
    reason: parts.join(" · ").slice(0, 120),
  };
}

module.exports = {
  CHOICE_SYNONYM_GROUPS,
  SEMANTIC_MEMORY_RULES,
  isPlaceholderValue,
  extractLabelMeta,
  normalizeLabel,
  compactLabel,
  hasUnitConflict,
  hasNegationMismatch,
  hasQuestionSemanticConflict,
  tokenize,
  charBigramDice,
  charBigramJaccard,
  tokenOverlapScore,
  textSimilarity,
  canonicalSemanticLabel,
  matchedCanonicalKey,
  scoreOptionMatch,
  pickBestOption,
  scoreMemoryMatch,
  rankProfileChoices,
  calibrateAnswerConfidence,
};
