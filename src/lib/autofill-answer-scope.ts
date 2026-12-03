/** Questions about a specific employer or role must stay scoped unless the
 * user explicitly changes their saved answer to "跨企业复用". */
export function companySpecificQuestion(label: string): boolean {
  return /公司|企业|岗位|职位|雇主|贵司|本司|加入我们|选择我们|为什么想来|为何想来|为何应聘|求职动机|why\s+(?:do\s+you\s+)?(?:want|apply|join|work|choose)|why\s+(?:us|our|this|here)|our company|this role|this position|interested in (?:us|our|this|the) (?:company|role|position|job)|what attracts you to/i.test(label);
}

/** A confirmed answer's sharing scope is an explicit user choice. Editing it
 * on another portal must create a new answer, not silently widen or rewrite it. */
export function canUpdateReferencedAnswer(
  existing: { confirmed: boolean; contextKey: string | null },
  desiredScope: string | null,
  currentContext: string | null,
): boolean {
  if (existing.confirmed) return existing.contextKey === desiredScope;
  return existing.contextKey === currentContext;
}

/** A different hand-written answer on a company page is a local variant,
 * even when the question wording itself is generic. */
export function shouldForkGlobalAnswer(
  existing: { contextKey: string | null; answer: string } | null,
  currentContext: string | null,
  nextAnswer: string,
): boolean {
  return !!(existing && existing.contextKey === null && currentContext && existing.answer !== nextAnswer);
}

/** Trims an AI essay cleanly to fit a page's maxLength when reasonable (>= 8 chars). */
export function fitAnswerToLimit(text: string, maxLength?: number): string {
  const clean = text.trim();
  if (!maxLength || clean.length <= maxLength) return clean;
  if (maxLength < 8) return "";
  const hard = Array.from(clean).slice(0, maxLength).join("");
  const sentence = Math.max(hard.lastIndexOf("。"), hard.lastIndexOf("！"), hard.lastIndexOf("？"), hard.lastIndexOf("\n"));
  if (sentence >= Math.floor(maxLength * 0.6)) return hard.slice(0, sentence + 1).trim();
  const clause = Math.max(hard.lastIndexOf("，"), hard.lastIndexOf("；"), hard.lastIndexOf(","), hard.lastIndexOf(";"), hard.lastIndexOf(" "));
  if (clause >= Math.floor(maxLength * 0.7)) return `${hard.slice(0, clause).trim()}。`.slice(0, maxLength);
  return hard.trim();
}

/** Matches an AI choice output against page dropdown options despite full-width/quote differences,
 * parenthetical annotations (e.g. "全职" -> "全职（校园招聘）"), clean substring containment, and CN/EN synonyms. */
const CHOICE_SYNONYM_GROUPS: string[][] = [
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
  ["中共党员", "中国共产党党员", "正式党员", "党员", "cpc member"],
  ["中共预备党员", "预备党员"],
  ["共青团员", "中国共青团团员", "团员", "youth league member"],
  ["群众", "普通群众", "无党派人士", "无党派", "citizen"],
  ["中国", "中国大陆", "中国内地", "中华人民共和国", "china", "mainland china", "prc", "china (mainland)"],
  ["随时到岗", "随时", "立即到岗", "1周内", "一周内", "immediately", "asap"],
  ["应届生", "应届毕业生", "应届", "普通应届生"],
  ["全日制", "统招全日制", "普通全日制", "full-time study"],
];

export function matchChoiceOption(raw: string, options?: string[]): string | null {
  if (!options?.length) return null;
  if (options.includes(raw)) return raw;
  const norm = (s: string) =>
    s.normalize("NFKC").replace(/^[「“"'(\[]|[」”"')\]。.]+$/g, "").trim().toLowerCase();
  const stripParens = (s: string) => s.replace(/[（(][^）)]*[）)]/g, "").trim();
  const hasNegationMismatch = (a: string, b: string) =>
    ["非", "不", "无", "未", "没"].some(
      (p) => (a.includes(`${p}${b}`) && !b.startsWith(p)) || (b.includes(`${p}${a}`) && !a.startsWith(p))
    ) || /\bno\b|\bnot\b|\bnon-/i.test(a) !== /\bno\b|\bnot\b|\bnon-/i.test(b);

  const tryMatch = (needleRaw: string): string | null => {
    const target = norm(needleRaw);
    if (!target) return null;
    const exact = options.find((opt) => norm(opt) === target);
    if (exact) return exact;

    const bareTarget = stripParens(target);
    if (bareTarget) {
      const bareExact = options.find((opt) => stripParens(norm(opt)) === bareTarget);
      if (bareExact) return bareExact;
    }

    if (target.length >= 2) {
      const contained = options.filter((opt) => {
        const o = norm(opt);
        if (!o || hasNegationMismatch(o, target)) return false;
        return o.includes(target) || (o.length >= 2 && target.includes(o));
      });
      if (contained.length === 1) return contained[0];
      if (contained.length > 1) {
        const prefix = contained.filter((opt) => norm(opt).startsWith(target));
        if (prefix.length === 1) return prefix[0];
      }
    }
    return null;
  };

  const direct = tryMatch(raw);
  if (direct) return direct;

  const target = norm(raw);
  for (const group of CHOICE_SYNONYM_GROUPS) {
    if (group.some((item) => item.toLowerCase() === target)) {
      for (const alt of group) {
        if (alt.toLowerCase() === target) continue;
        const hit = tryMatch(alt);
        if (hit) return hit;
      }
    }
  }
  return null;
}

const SEMANTIC_MEMORY_RULES: Array<[RegExp, string]> = [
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

export function semanticMemoryLabel(rawLabel: string): string {
  const raw = String(rawLabel || "").trim();
  const clean = raw
    .replace(/^[＊*\s]+|[＊*：:\s?？]+$/g, "")
    .replace(/^(?:请(?:输入|选择|填写))/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!clean) return raw.slice(0, 500);
  const deParen = clean.replace(/[（(][^）)]*[）)]/g, "").replace(/\s+/g, " ").trim();
  for (const [pattern, key] of SEMANTIC_MEMORY_RULES) {
    if (pattern.test(clean) || (deParen && pattern.test(deParen))) return key;
  }
  return raw.replace(/^[*＊\s]+|[*＊：:\s]+$/g, "").trim().slice(0, 500) || raw.slice(0, 500);
}
