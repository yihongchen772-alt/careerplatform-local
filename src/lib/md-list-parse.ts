/**
 * Structured extractor for 我的清单 Markdown files.
 *
 * Turns Markdown tables (company / role / city / link / note columns),
 * hierarchical company + job sections (h3/h4 company headings, h5 job headings,
 * numbered job lists with nested bullets, blockquote JDs), flat bullet lists,
 * and linked paragraphs into compact card items grouped by section headings,
 * so narrow side panels (300–380px) never need horizontal scrolling.
 * Falls back to raw Markdown view when no structured items are found.
 */

import { plainText, type Block, type Inline, type MdLink } from "@/lib/md-lite";

export type ParsedListItem = {
  /** Stable key within the document */
  id: string;
  /** Group title from nearest section/category heading */
  group: string;
  /** Heading slug id */
  groupId: string;
  /** Primary title (company name) */
  title: string;
  /** Secondary info (specific job title, or link role like 官方校招主页 / 上海链接) */
  subtitle: string;
  /** Short tags (city, salary, batch, track, rule, etc.) */
  tags: string[];
  /** Optional short remark / note */
  note: string;
  /** Concise JD / core requirements summary (2–3 lines displayable) */
  jdSummary?: string;
  /** Full JD / responsibilities / requirements / match details for expand view */
  jdFull?: string;
  /** Semantic role of this link */
  linkKind?: "job" | "portal" | "extra";
  /** Target URL */
  href: string;
  /** Original link display text */
  linkText: string;
  /** Context object compatible with appliedFor() */
  mdLink: MdLink;
  /** Where this item came from */
  source: "table" | "list" | "para";
};

const COMPANY_COL = /^(?:企业|公司|单位|雇主|机构|品牌|招聘单位|用人单位)(?:名称|名)?$|^(?:company|employer)(?:name)?$/i;
const ROLE_COL = /^(?:岗位|职位|方向|招聘岗位|目标岗位|角色|职能|岗)(?:名称|名)?$|^(?:role|position|job|title)$/i;
const LINK_COL = /^(?:链接|网址|网申|入口|投递|官网|申请|地址|投递链接|网申链接|官网链接|报名链接|投递入口|link|url|apply)$/i;
const TAG_COL = /^(?:地点|城市|base|工作地点|区域|类型|批次|届别|截止|截止时间|时间|薪资|学历|行业|赛道|状态|优先级|推荐|标签|内推|性质|location|city|type|deadline|track)$/i;
const NOTE_COL = /^(?:备注|说明|简介|要求|亮点|理由|笔记|详情|介绍|核心命中点|jd|note|notes|remark|desc|description)$/i;
/** 「深圳真实在招岗位」「王牌在招岗位（深圳）」这类带修饰的表头；数量列不算 */
const LOOSE_ROLE_COL = /(?:岗位|职位)(?:名称)?(?:[（(][^）)]*[）)])?$/;
const LOOSE_LINK_COL = /(?:链接|网申入口|投递入口)$/;
const LOOSE_NOTE_COL = /(?:亮点|命中点|理由)$/;
const INDEX_COL = /^(?:#|序号|编号|顺位|投递|no\.?|index|id)$/i;

const GENERIC_LINK_TEXT = /^(?:链接|网址|网申|网申链接|网申入口|网申地址|投递|投递链接|投递入口|官网投递|立即投递|点此投递|点击投递|点击申请|点击进入网申通道|申请|申请链接|申请入口|报名入口|报名链接|官网|官网链接|官网直达|官网直达链接|官方校招主页直达|官方校招主页|官方网申直达|官方岗位列表|招聘官网|入口|总入口|查看|详情|直达|单岗直达|岗位直达|智联投递|apply|link|url|website|here|go)$/i;
const EMPTY_CELL = /^[-—–/\\·•无暂无N\/A\[\]\s]+$/i;

const PORTAL_LABEL_RE = /^(?:校招入口与规则|校招总入口|校招入口|校招官网|核验状态与入口|招聘入口|招聘官网|校园招聘入口|社招入口|投递入口|总入口|官方校招主页直达|官方校招主页|校招主页|官方网申直达|官方网申|网申入口|网申主页|网申通道|官网主页|官网入口|官网)$/;
const DIRECT_LINK_LABEL_RE = /^(?:官网直达链接|官网直达|直达链接|投递链接|网申链接|报名链接|申请链接|职位链接|岗位链接|链接|直链|url|link)$/i;
const EXTRA_LINK_LABEL_RE = /^(?:多城\/补充直链|多城直链|补充直链|补充链接|其他城市链接|其他直链|其他链接|分支链接|多地链接)$/;
const ROLE_LABEL_RE = /^(?:岗位名称|职位名称|岗位方向|招聘岗位|目标岗位|岗位|职位|方向)$/;
const LOCATION_LABEL_RE = /^(?:工作地点|实测工作城市|工作城市|地点|城市|base|location)$/i;
const SALARY_LABEL_RE = /^(?:参考薪酬档位|参考薪酬|参考薪资|薪资待遇|薪资标注|薪资|薪酬)$/;
const INTRO_LABEL_RE = /^(?:公司简介|企业简介|简介|公司背景)$/;
const JD_LABEL_RE = /^(?:真实\s*JD(?:\s*(?:原文|核心))?(?:\s*(?:要点|摘录))?|实测\s*JD\s*核心原文要点|官网\s*JD\s*实测核心原文摘录|JD\s*核心要点|JD\s*原文|岗位职责与任职要求|岗位职责|职位描述|工作内容|任职要求|岗位要求|职位要求|核心要求|JD)(?:（[^）]*）|\([^)]*\))?$/i;
const MATCH_LABEL_RE = /^(?:简历命中点|核心命中点|匹配点|亮点|适配理由|适配拆解|适配点|匹配理由|推荐理由)$/;
const WARNING_LABEL_RE = /^(?:面试短板提醒|短板提醒|投前提醒|注意事项|风险提示|提醒)$/;
const META_FIELD_LABEL_RE = /^(?:核验状态|独立去重确认|Job\s*ID|发布日期|截止日|截止时间|学历|编号|子项|说明|备注)$/i;

const JOB_HEADING_RE = /^(?:岗位|职位|Job|Position)\s*(?:[\d.]+|[一二三四五六七八九十]+)?\s*[：:.\-—–\s]+(.+)$/i;
const CATEGORY_HEADING_RE = /^(?:第[一二三四五六七八九十\d]+部分|模块[一二三四五六七八九十\d]+|Part\s*\d+|Section\s*\d+|\d+[A-Za-z][.、\s]|Top\s*\d+)/i;

type FieldKind =
  | "portal"
  | "directLink"
  | "extraLink"
  | "role"
  | "location"
  | "salary"
  | "intro"
  | "jd"
  | "match"
  | "warning"
  | "meta"
  | null;

type CompanyCtx = {
  name: string;
  salary: string;
  city: string;
  intro: string;
  rules: string;
  matchPoint: string;
  warning: string;
  level: number;
};

type JobCtx = {
  role: string;
  tags: string[];
  city: string;
  level: number;
};

function isWebUrl(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

const HTML_ENTITY_MAP: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  "#39": "'",
  "#x27": "'",
};

function decodeHtmlEntities(raw: string): string {
  return raw.replace(/&([a-z]+|#\d+|#x[\da-f]+);/gi, (full, entity: string) => {
    const key = entity.toLowerCase();
    if (key in HTML_ENTITY_MAP) return HTML_ENTITY_MAP[key];
    if (key.startsWith("#x")) {
      const code = Number.parseInt(key.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : full;
    }
    if (key.startsWith("#")) {
      const code = Number.parseInt(key.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code < 0x110000 ? String.fromCodePoint(code) : full;
    }
    return full;
  });
}

function stripHtmlAndArtifacts(raw: string, keepNewlines = false): string {
  let text = String(raw ?? "")
    .replace(/[\u200B-\u200D\uFEFF]/g, "")
    .replace(/<br\s*\/?>/gi, keepNewlines ? "\n" : " ")
    .replace(/<\/?(?:p|div|li|tr|h[1-6])\b[^>]*>/gi, keepNewlines ? "\n" : " ")
    .replace(/<\/?[a-z][a-z0-9-]*(?:\s+[^<>]*)?\/?>/gi, "");
  text = decodeHtmlEntities(text);
  // Strip stray leftover markdown emphasis / backticks that leak from uneven source text
  text = text.replace(/\*{2,}|__|`/g, "");
  if (keepNewlines) {
    return text
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:>\s*)+/, "").replace(/[ \t\f\v]+/g, " ").trim())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  return text.replace(/\s+/g, " ").trim();
}

function cleanText(raw: string): string {
  return stripHtmlAndArtifacts(raw, false);
}

function trimEdgePunctuation(raw: string): string {
  let s = cleanText(raw)
    .replace(/^[\s|｜·•—–:：,;；]+|[\s|｜·•—–:：,;；]+$/g, "")
    .trim();
  const opens = (s.match(/[（(]/g) || []).length;
  const closes = (s.match(/[）)]/g) || []).length;
  if (closes > opens) s = s.replace(/[）)]\s*$/, "").trim();
  if (opens > closes) s = s.replace(/^\s*[（(]/, "").trim();
  return s;
}

/**
 * Unified post-parse adapter so every card item (table / list / paragraph)
 * displays cleanly and consistently regardless of messy source formatting.
 */
export function normalizeListItem(item: ParsedListItem): ParsedListItem {
  const href = String(item.href ?? "").trim();
  const linkText = cleanText(item.linkText ?? "");
  const meaningfulLinkText = linkText && !isUrlLike(linkText) && !GENERIC_LINK_TEXT.test(linkText) ? linkText : "";

  let title = trimEdgePunctuation(item.title ?? "");
  let subtitle = trimEdgePunctuation(item.subtitle ?? "");
  const group = trimEdgePunctuation(item.group ?? "");

  if (!title || EMPTY_CELL.test(title) || isUrlLike(title)) {
    title = subtitle || meaningfulLinkText || hostFallback(href) || "未命名岗位";
    if (title === subtitle) subtitle = "";
  }
  if (subtitle && (EMPTY_CELL.test(subtitle) || subtitle === title || isUrlLike(subtitle))) {
    subtitle = "";
  }

  // Deduplicate tags and promote overly long values to note/jdSummary so pills never break layout.
  const tags: string[] = [];
  const promotedNotes: string[] = [];
  const seenTag = new Set<string>();
  const normKey = (v: string) => v.replace(/\s+/g, "").toLowerCase();
  const titleKey = normKey(title);
  const subKey = normKey(subtitle);

  for (const rawTag of Array.isArray(item.tags) ? item.tags : []) {
    const tag = trimEdgePunctuation(rawTag);
    if (!tag || EMPTY_CELL.test(tag) || isUrlLike(tag)) continue;
    const key = normKey(tag);
    if (key === titleKey || (subKey && key === subKey) || seenTag.has(key)) continue;
    seenTag.add(key);
    if (tag.length > 24 || tags.length >= 5) {
      promotedNotes.push(tag);
    } else {
      tags.push(tag);
    }
  }

  const rawJdFull = stripHtmlAndArtifacts(item.jdFull ?? "", true);
  const rawNote = cleanText(item.note ?? "");
  const rawJdSummary = cleanText(item.jdSummary ?? "");

  let jdFull = rawJdFull;
  if (promotedNotes.length > 0) {
    const extra = promotedNotes.join(" · ");
    jdFull = jdFull ? (jdFull.includes(extra) ? jdFull : `${extra}\n${jdFull}`) : extra;
  }

  let jdSummary = rawJdSummary || rawNote;
  if (!jdSummary && jdFull) {
    jdSummary = jdFull.replace(/\s+/g, " ").trim();
  } else if (promotedNotes.length > 0 && !rawJdSummary && !rawNote) {
    jdSummary = promotedNotes.join(" · ");
  }
  if (jdSummary.length > 150) {
    jdSummary = `${jdSummary.slice(0, 148).trimEnd()}…`;
  }
  if (jdSummary && !jdFull && jdSummary.length > 95) {
    jdFull = jdSummary;
  }

  const note = rawNote ? (rawNote.length > 150 ? `${rawNote.slice(0, 148).trimEnd()}…` : rawNote) : jdSummary;

  return {
    ...item,
    group,
    title,
    subtitle,
    tags,
    note,
    ...(jdSummary ? { jdSummary } : { jdSummary: undefined }),
    ...(jdFull ? { jdFull } : { jdFull: undefined }),
    href,
    linkText: linkText || href,
    mdLink: {
      ...item.mdLink,
      href,
      text: linkText || item.mdLink.text,
      ...(item.mdLink.company ? { company: trimEdgePunctuation(item.mdLink.company) } : {}),
    },
  };
}

function stripLeadingIcons(raw: string): string {
  return raw
    .replace(/^[\s✅⚠️🔥⭐🎯📌🔗🟡🟢🔴⚡💡✨•·\-—–【】\[\]]+/u, "")
    .replace(/[【】\[\]：:]+$/g, "")
    .trim();
}

function isUrlLike(text: string): boolean {
  return /^https?:\/\//i.test(text.trim()) || /^[a-z0-9.-]+\.[a-z]{2,}\/\S*$/i.test(text.trim());
}

function hostFallback(href: string): string {
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return href;
  }
}

function classifyFieldLabel(raw: string): FieldKind {
  const label = stripLeadingIcons(cleanText(raw));
  if (!label) return null;
  if (PORTAL_LABEL_RE.test(label)) return "portal";
  if (DIRECT_LINK_LABEL_RE.test(label)) return "directLink";
  if (EXTRA_LINK_LABEL_RE.test(label)) return "extraLink";
  if (ROLE_LABEL_RE.test(label)) return "role";
  if (LOCATION_LABEL_RE.test(label)) return "location";
  if (SALARY_LABEL_RE.test(label)) return "salary";
  if (INTRO_LABEL_RE.test(label)) return "intro";
  if (JD_LABEL_RE.test(label)) return "jd";
  if (MATCH_LABEL_RE.test(label)) return "match";
  if (WARNING_LABEL_RE.test(label)) return "warning";
  if (META_FIELD_LABEL_RE.test(label)) return "meta";
  return null;
}

type FoundLink = { href: string; text: string };

function collectInlineLinks(nodes: Inline[], out: FoundLink[] = []): FoundLink[] {
  for (const node of nodes) {
    if (node.t === "link") {
      if (isWebUrl(node.href)) {
        out.push({ href: node.href, text: cleanText(plainText(node.c)) });
      }
    } else if (node.t === "strong" || node.t === "em" || node.t === "del") {
      collectInlineLinks(node.c, out);
    }
  }
  return out;
}

function firstStrongText(nodes: Inline[]): string {
  for (const node of nodes) {
    if (node.t === "strong") {
      const text = cleanText(plainText(node.c));
      if (text && !isUrlLike(text)) return text;
    }
  }
  return "";
}

/** Strip web URLs and generic link labels from text to isolate company / role / tags. */
function stripLinksFromInline(nodes: Inline[]): string {
  const parts: string[] = [];
  for (const node of nodes) {
    if (node.t === "link") {
      if (isWebUrl(node.href)) {
        const t = cleanText(plainText(node.c));
        if (t && !isUrlLike(t) && !GENERIC_LINK_TEXT.test(t)) {
          parts.push(t);
        }
      } else {
        parts.push(plainText(node.c));
      }
    } else if (node.t === "text" || node.t === "code") {
      parts.push(node.v);
    } else if (node.t === "br") {
      parts.push(" ");
    } else {
      parts.push(stripLinksFromInline(node.c));
    }
  }
  return cleanText(parts.join(""));
}

/** Remove all web links (including link text) from inline nodes to read surrounding prose. */
function stripAllWebLinks(nodes: Inline[]): string {
  const parts: string[] = [];
  for (const node of nodes) {
    if (node.t === "link") {
      if (!isWebUrl(node.href)) parts.push(plainText(node.c));
    } else if (node.t === "text" || node.t === "code") {
      parts.push(node.v);
    } else if (node.t === "br") {
      parts.push(" ");
    } else {
      parts.push(stripAllWebLinks(node.c));
    }
  }
  return cleanText(parts.join(""));
}

function splitSegments(text: string): string[] {
  return text
    .split(/\s*[|｜]\s*|\s+[—–-]\s+|\s*[：]\s*/)
    .map((s) => s.replace(/^[\s\[\]()（）【】·•,，;；]+|[\s\[\]()（）【】·•,，;；]+$/g, "").trim())
    .filter((s) => s.length > 0 && !EMPTY_CELL.test(s) && !isUrlLike(s));
}

function pushUniqueTag(tags: string[], value: string, title: string, subtitle: string) {
  const v = cleanText(value);
  if (!v || EMPTY_CELL.test(v) || isUrlLike(v)) return;
  if (v === title || v === subtitle) return;
  if (tags.includes(v)) return;
  if (tags.length >= 4) return;
  tags.push(v);
}

/** Extract field label + value from a bullet line like "**工作地点**：江苏·苏州市" or "官网：https://...". */
function parseLabeledBullet(nodes: Inline[]): { label: string; kind: FieldKind; value: string } {
  const full = stripAllWebLinks(nodes);
  const strong = firstStrongText(nodes);
  if (strong) {
    const kind = classifyFieldLabel(strong);
    if (kind) {
      const idx = full.indexOf(strong);
      const after = idx >= 0 ? full.slice(idx + strong.length) : full;
      const value = after.replace(/^[\s：:·•｜|]+/, "").replace(/[·•｜|\s]+$/, "").trim();
      return { label: strong, kind, value };
    }
  }
  const colonMatch = /^([^：:]{1,22})[：:]\s*(.*)$/.exec(full);
  if (colonMatch) {
    const label = colonMatch[1].trim();
    const kind = classifyFieldLabel(label);
    if (kind) {
      return { label, kind, value: colonMatch[2].replace(/[·•｜|\s]+$/, "").trim() };
    }
  }
  return { label: "", kind: null, value: full };
}

function extractSalaryTag(text: string): string {
  const m = /(\d+(?:\.\d+)?\s*[–—\-~]\s*\d+(?:\.\d+)?\s*[Ww万]\+?)/.exec(text);
  if (m) return m[1].replace(/\s+/g, "").replace(/w/g, "W");
  return "";
}

function extractLimitRuleTag(text: string): string {
  const m = /(限投\s*\d+\s*[次岗个志愿]+)/.exec(text);
  return m ? m[1].replace(/\s+/g, "") : "";
}

function cleanCityValue(raw: string): string {
  const firstPart = raw.split(/\s+[·•]\s+|\s*[｜|]\s*/)[0] || raw;
  return firstPart
    .replace(/（[^）]*(?:另有|官网|总部|Locations|老家)[^）]*）/g, "")
    .replace(/\([^)]*Locations[^)]*\)/gi, "")
    .replace(/[（(]\s*[)）]/g, "")
    .trim();
}

function extractCityFromLine(raw: string): string {
  const m = /(?:实测工作城市|工作地点|工作城市|城市|地点)\s*[：:]\s*([^\n]+?)(?:\s+[·•]\s+|\s*[｜|]\s*|$)/.exec(raw);
  if (!m) return "";
  return cleanCityValue(m[1]);
}

function isJobHeading(text: string): boolean {
  return JOB_HEADING_RE.test(cleanText(text));
}

function isCategoryHeading(text: string, level: number): boolean {
  const t = stripLeadingIcons(cleanText(text));
  if (level <= 2) return true;
  if (CATEGORY_HEADING_RE.test(t)) return true;
  if (/[（(]\s*\d+\s*家/.test(text)) return true;
  return false;
}

function isNumberedCompanyHeading(text: string): boolean {
  const t = cleanText(text);
  if (CATEGORY_HEADING_RE.test(stripLeadingIcons(t))) return false;
  if (JOB_HEADING_RE.test(t)) return false;
  return /^\d+[.、)\s]+\S/.test(t);
}

function parseCompanyHeading(text: string): { name: string; salary: string; city: string } {
  const raw = cleanText(text);
  const salary = extractSalaryTag(raw);
  let body = raw.replace(/^\s*(?:\d+|[一二三四五六七八九十]+)[.、)\s]+/, "").trim();

  // 「某某集团（市属国企 · 深圳）— 98% (S+) · WLB ★★★★☆」：破折号后面是评分，先去掉再看括号
  body = body.replace(/([）)])\s*[—–]+\s*(?:最高|评分|适配度|\d).*$/, "$1").trim();

  // Extract city hint from trailing parenthetical and strip verbose parenthetical BEFORE splitting on ｜
  let city = "";
  const parenMatch = /[（(]([^（）()]+)[）)]\s*$/.exec(body);
  if (parenMatch) {
    const inside = parenMatch[1];
    const before = body.slice(0, parenMatch.index).trim();
    const cityHit = /(?:北京|上海|深圳|杭州|苏州|南京|天津|广州|无锡|宁波|成都|武汉|西安|合肥)(?:[\/、·](?:北京|上海|深圳|杭州|苏州|南京|天津|广州|无锡|宁波|海淀|亦庄|顺义|张江|福田|南山|滨江))*/.exec(inside);
    if (cityHit) city = cityHit[0];
    const isDescriptive =
      inside.length > 8 ||
      /[·｜|W万薪独角兽龙头民企外企国企央企国资实验室研究院首选推荐评分]/.test(inside);
    if (before.length >= 2 && isDescriptive) {
      body = before;
    }
  }

  // Split off trailing separator annotations: "—— 🔥 S级首选...", "｜ 评分：4.5 分"
  body = body.split(/\s*[—–]{2,}\s*|\s+[—–]\s+|\s*[｜|]\s*/)[0].trim();

  // Handle a remaining verbose parenthetical after separator split (if any)
  const parenAfter = /[（(]([^（）()]+)[）)]\s*$/.exec(body);
  if (parenAfter) {
    const inside = parenAfter[1];
    const before = body.slice(0, parenAfter.index).trim();
    if (before.length >= 2 && (inside.length > 8 || /[·｜|W万薪独角兽龙头民企外企国企央企国资实验室研究院首选推荐评分]/.test(inside))) {
      body = before;
    }
  }

  return { name: cleanText(body) || raw, salary, city };
}

function parseJobHeading(text: string): { role: string; tags: string[] } {
  const raw = cleanText(text);
  const m = JOB_HEADING_RE.exec(raw);
  let role = cleanText(m ? m[1] : raw);
  const tags: string[] = [];

  // Pull trailing strategy/evaluation badge like （中偏冲 · 极度对口） or （冲刺 · RL+IsaacLab）
  const trailing = /[（(]([^（）()]+)[）)]\s*$/.exec(role);
  if (trailing) {
    const inside = cleanText(trailing[1]);
    const isEvalTag =
      /^(?:冲刺|中偏冲|中偏稳|中|稳|稳岗|🔥|⭐)/.test(inside) ||
      /(?:极度对口|高回报|门槛偏高|核心|对口|三城同招)/.test(inside);
    if (isEvalTag && role.slice(0, trailing.index).trim().length >= 3) {
      role = role.slice(0, trailing.index).trim();
      const firstBadge = inside.split(/\s*[·•]\s*/)[0]?.replace(/^[🔥⭐\s]+/u, "").trim();
      if (firstBadge && firstBadge.length <= 16) tags.push(firstBadge);
    }
  }
  return { role, tags };
}

function extractBlocksPlainLines(blocks: Block[]): string[] {
  const lines: string[] = [];
  for (const b of blocks) {
    if (b.t === "para") {
      const t = cleanText(plainText(b.c));
      if (t) lines.push(t);
    } else if (b.t === "quote") {
      lines.push(...extractBlocksPlainLines(b.children));
    } else if (b.t === "list") {
      for (const it of b.items) {
        const t = cleanText(plainText(it.c));
        if (t) lines.push(t);
        if (it.children.length > 0) lines.push(...extractBlocksPlainLines(it.children));
      }
    }
  }
  return lines;
}

function buildJdPair(parts: string[]): { jdSummary: string; jdFull: string } {
  const cleaned = parts.map((p) => p.trim()).filter(Boolean);
  if (cleaned.length === 0) return { jdSummary: "", jdFull: "" };
  const jdFull = cleaned.join("\n");
  const flat = cleaned
    .join(" ")
    .replace(/\s+/g, " ")
    .replace(/^(?:【[^】]+】|(?:岗位)?职责(?:与任职要求)?|工作内容|职位描述|任职要求|岗位要求)[：:\s]*/g, "")
    .trim();
  const jdSummary = flat.length > 150 ? `${flat.slice(0, 148).trimEnd()}…` : flat;
  return { jdSummary, jdFull };
}

/** Extract role & city from a parent list item like "1. **`算法工程师（强化学习）`**｜Job ID：`xxx`｜城市：**北京**". */
function parseParentJobItem(nodes: Inline[]): { role: string; city: string; extraTags: string[] } {
  const full = stripAllWebLinks(nodes);
  const strong = firstStrongText(nodes);
  const city = extractCityFromLine(full);
  const extraTags: string[] = [];

  const deadlineMatch = /截止日?\s*[：:]\s*([0-9\-./]+)/.exec(full);
  if (deadlineMatch) extraTags.push(`截止 ${deadlineMatch[1]}`);

  let role = "";
  if (strong && !classifyFieldLabel(strong)) {
    role = strong;
  } else {
    const firstSeg = full.split(/\s*[｜|]\s*/)[0] || "";
    const cleaned = cleanText(firstSeg);
    if (cleaned && !classifyFieldLabel(cleaned)) role = cleaned;
  }
  return { role: cleanText(role), city, extraTags };
}

const ROLE_WORD_RE = /(?:岗|岗位|工程师|专员|经理|助理|顾问|管培生?|培训生|实习生|分析师|研究员|主管|代表|Analyst|Associate|Consultant|Engineer|Manager|Trainee|Intern)(?:\s*[（(【[].*)?$/i;

/**
 * 公司标题下面的「- **`岗位名`**（98% S+ · 深圳 · 本科）：[单岗直达](…)」：
 * 加粗的是岗位，公司在上面的标题里。认不出是岗位时返回 null，按「加粗的是公司」处理。
 */
function parseCompanyRoleBullet(
  nodes: Inline[],
  children: Block[],
  company: string,
): { role: string; tags: string[]; note: string } | null {
  // 岗位名是加粗的，或者开头直接就是 `代码格式`
  const first = nodes.find((n) => n.t !== "text" || n.v.trim());
  const roleNode = first?.t === "code" ? first : nodes.find((n) => n.t === "strong" && cleanText(plainText(n.c)));
  if (!roleNode || (roleNode.t !== "strong" && roleNode.t !== "code")) return null;
  const role = cleanText(plainText([roleNode]));
  if (!role || role === company || isUrlLike(role) || classifyFieldLabel(role)) return null;
  const isCode = roleNode.t === "code" || roleNode.c.some((n) => n.t === "code");
  const hasJdChild = children.some(
    (b) => b.t === "list" && b.items.some((it) => parseLabeledBullet(it.c).kind === "jd"),
  );
  if (!isCode && !hasJdChild && !ROLE_WORD_RE.test(role)) return null;

  const tags: string[] = [];
  const notes: string[] = [];
  const rest = stripLinksFromInline(nodes.slice(nodes.indexOf(roleNode) + 1));
  for (const raw of rest.split(/\s+[·•]\s+|\s*[|｜]\s*|\s+[—–-]\s+|[：:](?=\s|$)/)) {
    let seg = raw.replace(/^[\s（(：:，,；;⏰]+/u, "").replace(/[\s：:，,；;]+$/, "").replace(/^适配度\s*/, "");
    // 外层括号被拆开后会剩半个右括号；成对的括号保留
    const opens = (seg.match(/[（(]/g) || []).length;
    const closes = (seg.match(/[）)]/g) || []).length;
    if (closes > opens) seg = seg.replace(/[）)]\s*$/, "").trim();
    if (!seg || EMPTY_CELL.test(seg)) continue;
    if (seg.length <= 24) pushUniqueTag(tags, seg, company, role);
    else notes.push(seg);
  }
  return { role, tags, note: notes.join(" · ") };
}

type SiblingMeta = {
  role: string;
  city: string;
  salary: string;
  intro: string;
  rules: string;
  jdParts: string[];
  matchPoint: string;
  warning: string;
};

function scanListSiblingMeta(items: { c: Inline[]; children: Block[] }[]): SiblingMeta {
  const meta: SiblingMeta = {
    role: "",
    city: "",
    salary: "",
    intro: "",
    rules: "",
    jdParts: [],
    matchPoint: "",
    warning: "",
  };

  for (const it of items) {
    const parsed = parseLabeledBullet(it.c);
    const full = stripAllWebLinks(it.c);

    if (!meta.city) {
      const cityHit = extractCityFromLine(full);
      if (cityHit) meta.city = cityHit;
    }

    if (parsed.kind === "role" && parsed.value && !meta.role) {
      meta.role = parsed.value;
    } else if (parsed.kind === "location" && parsed.value && !meta.city) {
      meta.city = cleanCityValue(parsed.value);
    } else if (parsed.kind === "salary" && parsed.value) {
      meta.salary = extractSalaryTag(parsed.value) || parsed.value;
    } else if (parsed.kind === "intro" && parsed.value) {
      meta.intro = parsed.value;
    } else if (parsed.kind === "portal" && parsed.value) {
      meta.rules = parsed.value;
    } else if (parsed.kind === "jd") {
      const childLines = it.children.length > 0 ? extractBlocksPlainLines(it.children) : [];
      if (parsed.value) meta.jdParts.push(parsed.value);
      if (childLines.length > 0) meta.jdParts.push(...childLines);
    } else if (parsed.kind === "match" && parsed.value) {
      meta.matchPoint = parsed.value;
    } else if (parsed.kind === "warning" && parsed.value) {
      meta.warning = parsed.value;
    }
  }
  return meta;
}

/** Look ahead after a job metadata list for following blockquote JD sections. */
function collectFollowingJdBlocks(blocks: Block[], startIndex: number): string[] {
  const collected: string[] = [];
  for (let j = startIndex; j < blocks.length; j++) {
    const b = blocks[j];
    if (b.t === "heading" || b.t === "hr" || b.t === "table") break;
    if (b.t === "list") {
      // Stop if another list contains web links (belongs to another item)
      const hasLink = b.items.some((it) => collectInlineLinks(it.c).length > 0);
      if (hasLink) break;
      collected.push(...extractBlocksPlainLines([b]));
      continue;
    }
    if (b.t === "quote") {
      collected.push(...extractBlocksPlainLines(b.children));
      continue;
    }
    if (b.t === "para") {
      if (collectInlineLinks(b.c).length > 0) break;
      const t = cleanText(plainText(b.c));
      if (t) collected.push(t);
    }
  }
  return collected;
}

/**
 * Extract structured job/company items from a parsed Markdown document.
 * Preserves reading order, section grouping, company/role hierarchy, and JD content.
 */
export function extractListItems(blocks: Block[]): ParsedListItem[] {
  const items: ParsedListItem[] = [];
  const headings: string[] = [];
  const headingIds: string[] = [];
  let seq = 0;

  let companyCtx: CompanyCtx | null = null;
  let jobCtx: JobCtx | null = null;
  let categoryGroup = "";
  let categoryGroupId = "";

  const currentHeadingContext = () => headings.filter(Boolean).slice(-2).join(" · ");

  const currentGroup = (): { group: string; groupId: string } => {
    if (categoryGroup) return { group: categoryGroup, groupId: categoryGroupId };
    const h2 = headings[1] || "";
    const h3 = headings[2] || "";
    if (h2 && h3) return { group: `${h2} · ${h3}`, groupId: headingIds[2] || headingIds[1] || "" };
    if (h3) return { group: h3, groupId: headingIds[2] || "" };
    if (h2) return { group: h2, groupId: headingIds[1] || "" };
    return { group: "", groupId: "" };
  };

  const latestHeadingTitle = (): string => {
    for (let i = headings.length - 1; i >= 0; i--) {
      if (headings[i]) return headings[i];
    }
    return "";
  };

  const recomputeCategoryGroup = () => {
    const h2 = headings[1] || "";
    const h3 = headings[2] || "";
    if (h3 && isCategoryHeading(h3, 3)) {
      categoryGroup = h2 ? `${h2} · ${h3}` : h3;
      categoryGroupId = headingIds[2] || headingIds[1] || "";
    } else if (h3 && !isNumberedCompanyHeading(h3) && (!companyCtx || companyCtx.level !== 3)) {
      categoryGroup = h2 ? `${h2} · ${h3}` : h3;
      categoryGroupId = headingIds[2] || headingIds[1] || "";
    } else if (h2) {
      categoryGroup = h2;
      categoryGroupId = headingIds[1] || "";
    } else {
      categoryGroup = "";
      categoryGroupId = "";
    }
  };

  const walk = (list: Block[], parentJob?: { role: string; city: string; extraTags: string[] }) => {
    for (let idx = 0; idx < list.length; idx++) {
      const block = list[idx];

      if (block.t === "heading") {
        headings[block.level - 1] = block.text;
        headings.length = block.level;
        headingIds[block.level - 1] = block.id;
        headingIds.length = block.level;

        if (block.level <= 2) {
          companyCtx = null;
          jobCtx = null;
        } else if (isJobHeading(block.text) || (block.level >= 5 && companyCtx)) {
          const parsedJob = parseJobHeading(block.text);
          jobCtx = {
            role: parsedJob.role,
            tags: parsedJob.tags,
            city: "",
            level: block.level,
          };
        } else if (block.level === 3 && isCategoryHeading(block.text, 3)) {
          companyCtx = null;
          jobCtx = null;
        } else if (block.level === 4 || (block.level === 3 && isNumberedCompanyHeading(block.text))) {
          const parsedCo = parseCompanyHeading(block.text);
          companyCtx = {
            name: parsedCo.name,
            salary: parsedCo.salary,
            city: parsedCo.city,
            intro: "",
            rules: "",
            matchPoint: "",
            warning: "",
            level: block.level,
          };
          jobCtx = null;
        } else {
          // Non-numbered h3 like "### 后端开发"
          if (companyCtx && block.level <= companyCtx.level) companyCtx = null;
          if (jobCtx && block.level <= jobCtx.level) jobCtx = null;
        }
        recomputeCategoryGroup();
        continue;
      }

      if (block.t === "hr") {
        // Horizontal rules separate sections/companies
        if (jobCtx) jobCtx = null;
        continue;
      }

      if (block.t === "quote") {
        // Only walk quotes that actually contain web links
        const quoteHasLink = block.children.some((child) => {
          if (child.t === "para") return collectInlineLinks(child.c).length > 0;
          if (child.t === "list") return child.items.some((it) => collectInlineLinks(it.c).length > 0);
          return false;
        });
        if (quoteHasLink) walk(block.children, parentJob);
        continue;
      }

      if (block.t === "table") {
        const headers = block.header.map((cell) => cleanText(plainText(cell)));
        const normHeaders = headers.map((h) => h.replace(/\s+/g, ""));
        const findCol = (exact: RegExp, loose: RegExp) => {
          const hit = normHeaders.findIndex((h) => exact.test(h));
          return hit >= 0 ? hit : normHeaders.findIndex((h) => loose.test(h));
        };
        const companyCol = normHeaders.findIndex((h) => COMPANY_COL.test(h));
        const roleCol = findCol(ROLE_COL, LOOSE_ROLE_COL);
        const linkCol = findCol(LINK_COL, LOOSE_LINK_COL);
        const noteCol = findCol(NOTE_COL, LOOSE_NOTE_COL);
        const { group, groupId } = currentGroup();
        const headingCtx = currentHeadingContext();

        for (const row of block.rows) {
          const local = row.map(plainText).join(" | ");
          const companyRaw = companyCol >= 0 ? cleanText(plainText(row[companyCol] ?? [])) : "";

          const rowLinks: FoundLink[] = [];
          const seenHref = new Set<string>();
          const addLinks = (cell: Inline[] | undefined) => {
            if (!cell) return;
            for (const lk of collectInlineLinks(cell)) {
              if (!seenHref.has(lk.href)) {
                seenHref.add(lk.href);
                rowLinks.push(lk);
              }
            }
          };
          if (linkCol >= 0) addLinks(row[linkCol]);
          for (let c = 0; c < row.length; c++) {
            if (c !== linkCol) addLinks(row[c]);
          }
          if (rowLinks.length === 0) continue;

          // Determine primary title: table company col > enclosing company heading > first non-index/non-link col
          let title = companyRaw;
          let titleCol = companyCol;
          if (!title && companyCtx) {
            title = companyCtx.name;
          }
          if (!title) {
            for (let c = 0; c < row.length; c++) {
              if (c === linkCol || INDEX_COL.test(normHeaders[c] || "")) continue;
              const txt = stripLinksFromInline(row[c] ?? []);
              if (txt && !EMPTY_CELL.test(txt) && !classifyFieldLabel(txt)) {
                title = txt;
                titleCol = c;
                break;
              }
            }
          }

          const roleRaw = roleCol >= 0 && roleCol !== titleCol ? stripLinksFromInline(row[roleCol] ?? []) : "";
          let baseSubtitle = roleRaw && !EMPTY_CELL.test(roleRaw) ? roleRaw : "";

          const baseTags: string[] = [];
          let note = noteCol >= 0 && noteCol !== titleCol && noteCol !== roleCol ? cleanText(plainText(row[noteCol] ?? [])) : "";
          if (EMPTY_CELL.test(note)) note = "";

          for (let c = 0; c < row.length; c++) {
            if (c === titleCol || c === roleCol || c === linkCol || c === noteCol) continue;
            if (INDEX_COL.test(normHeaders[c] || "")) continue;
            const txt = stripLinksFromInline(row[c] ?? []);
            if (!txt || EMPTY_CELL.test(txt)) continue;
            if (TAG_COL.test(normHeaders[c] || "") || txt.length <= 18) {
              pushUniqueTag(baseTags, txt, title, baseSubtitle);
            } else if (!baseSubtitle && txt.length <= 36) {
              baseSubtitle = txt;
            } else if (!note) {
              note = txt;
            }
          }

          for (const lk of rowLinks) {
            const meaningfulLinkText = lk.text && !isUrlLike(lk.text) && !GENERIC_LINK_TEXT.test(lk.text) ? lk.text : "";
            const itemTitle = title || meaningfulLinkText || hostFallback(lk.href);
            let itemSubtitle = baseSubtitle;
            const itemTags = [...baseTags];
            if (rowLinks.length > 1 && meaningfulLinkText && meaningfulLinkText !== itemTitle) {
              if (!itemSubtitle) itemSubtitle = meaningfulLinkText;
              else if (itemSubtitle !== meaningfulLinkText) pushUniqueTag(itemTags, meaningfulLinkText, itemTitle, itemSubtitle);
            } else if (!itemSubtitle && meaningfulLinkText && meaningfulLinkText !== itemTitle) {
              itemSubtitle = meaningfulLinkText;
            }

            const effectiveCompany = companyRaw || companyCtx?.name;
            items.push({
              id: `item-${seq++}`,
              group,
              groupId,
              title: itemTitle,
              subtitle: itemSubtitle,
              tags: itemTags,
              note,
              ...(note ? { jdSummary: note, jdFull: note } : {}),
              linkKind: "job",
              href: lk.href,
              linkText: lk.text || lk.href,
              mdLink: {
                href: lk.href,
                text: lk.text,
                heading: headingCtx,
                local,
                inTable: true,
                ...(effectiveCompany ? { company: effectiveCompany } : {}),
              },
              source: "table",
            });
          }
        }
        continue;
      }

      if (block.t === "list") {
        const { group, groupId } = currentGroup();
        const headingCtx = currentHeadingContext();
        const siblingMeta = scanListSiblingMeta(block.items);

        // Update company-level context when we're at company level (not inside a specific job heading/item)
        if (companyCtx && !jobCtx && !parentJob) {
          if (siblingMeta.salary && !companyCtx.salary) companyCtx.salary = siblingMeta.salary;
          if (siblingMeta.intro) companyCtx.intro = siblingMeta.intro;
          if (siblingMeta.rules) companyCtx.rules = siblingMeta.rules;
          if (siblingMeta.matchPoint) companyCtx.matchPoint = siblingMeta.matchPoint;
          if (siblingMeta.warning) companyCtx.warning = siblingMeta.warning;
          if (siblingMeta.city && !companyCtx.city) companyCtx.city = siblingMeta.city;
        }

        // Look ahead for following JD blockquotes (Pattern A: job heading -> metadata bullets -> quote JD)
        const followingJdLines = (jobCtx || (companyCtx && siblingMeta.role))
          ? collectFollowingJdBlocks(list, idx + 1)
          : [];

        for (const item of block.items) {
          const itemLinks = collectInlineLinks(item.c);
          let ownJob: { role: string; city: string; extraTags: string[] } | null = null;
          const seenHref = new Set<string>();
          const uniqueLinks = itemLinks.filter((lk) => (seenHref.has(lk.href) ? false : (seenHref.add(lk.href), true)));

          if (uniqueLinks.length > 0) {
            const local = plainText(item.c);
            const labeled = parseLabeledBullet(item.c);
            const strong = firstStrongText(item.c);
            const strongKind = strong ? classifyFieldLabel(strong) : null;
            const fieldKind = labeled.kind || strongKind;
            const roleBullet = !fieldKind && companyCtx
              ? parseCompanyRoleBullet(item.c, item.children, companyCtx.name)
              : null;

            // Case 1: Structured field-labeled bullet inside a company/job section (or any labeled link bullet)
            if (fieldKind && (companyCtx || jobCtx || parentJob || latestHeadingTitle())) {
              const companyName = companyCtx?.name || parseCompanyHeading(latestHeadingTitle()).name;
              const tags: string[] = [];
              let baseRole = "";
              let linkKind: "job" | "portal" | "extra" = "job";
              const jdSections: string[] = [];

              if (fieldKind === "portal") {
                linkKind = "portal";
                baseRole = siblingMeta.role || "官方校招主页";
                const limitTag = extractLimitRuleTag(labeled.value || companyCtx?.rules || "");
                if (limitTag) pushUniqueTag(tags, limitTag, companyName, baseRole);
                const city = siblingMeta.city || companyCtx?.city || "";
                if (city) pushUniqueTag(tags, city, companyName, baseRole);
                const salary = siblingMeta.salary || companyCtx?.salary || "";
                if (salary) pushUniqueTag(tags, salary, companyName, baseRole);

                if (labeled.value) jdSections.push(`【校招入口与规则】${labeled.value}`);
                if (companyCtx?.intro) jdSections.push(`【公司简介】${companyCtx.intro}`);
                if (companyCtx?.matchPoint) jdSections.push(`✅ 简历命中点：${companyCtx.matchPoint}`);
                if (companyCtx?.warning) jdSections.push(`⚠️ 面试短板提醒：${companyCtx.warning}`);
              } else if (fieldKind === "extraLink") {
                linkKind = "extra";
                // Extract role hint from prose like "注：运动控制算法工程师（校招）另有 上海链接 与 杭州链接"
                const prose = stripAllWebLinks(item.c);
                const roleHintMatch = /(?:注[：:]\s*)?([^，,。；;：:]{2,34}?)(?:另有|还有|补充|其他城市)/.exec(
                  prose.replace(/^[^：:]+[：:]\s*/, ""),
                );
                baseRole = roleHintMatch ? cleanText(roleHintMatch[1]) : (jobCtx?.role || "多城/补充直链");
                const salary = companyCtx?.salary || "";
                if (salary) pushUniqueTag(tags, salary, companyName, baseRole);
                if (companyCtx?.intro) jdSections.push(`【公司简介】${companyCtx.intro}`);
                if (companyCtx?.rules) jdSections.push(`【投递规则】${companyCtx.rules}`);
                if (companyCtx?.matchPoint) jdSections.push(`✅ 简历命中点：${companyCtx.matchPoint}`);
              } else {
                // directLink / meta / generic field label -> Job Detail link!
                linkKind = "job";
                baseRole = parentJob?.role || jobCtx?.role || siblingMeta.role || "";
                const city = parentJob?.city || siblingMeta.city || jobCtx?.city || companyCtx?.city || "";
                if (city) pushUniqueTag(tags, city, companyName, baseRole);
                const salary = siblingMeta.salary || companyCtx?.salary || "";
                if (salary) pushUniqueTag(tags, salary, companyName, baseRole);
                if (jobCtx?.tags) {
                  for (const t of jobCtx.tags) pushUniqueTag(tags, t, companyName, baseRole);
                }
                if (parentJob?.extraTags) {
                  for (const t of parentJob.extraTags) pushUniqueTag(tags, t, companyName, baseRole);
                }

                // Collect JD from siblingMeta + following blockquotes + match/warning
                if (siblingMeta.jdParts.length > 0) {
                  jdSections.push(...siblingMeta.jdParts);
                }
                if (followingJdLines.length > 0) {
                  jdSections.push(...followingJdLines);
                }
                const matchText = siblingMeta.matchPoint || companyCtx?.matchPoint || "";
                const warnText = siblingMeta.warning || companyCtx?.warning || "";
                if (matchText) jdSections.push(`✅ 简历命中点：${matchText}`);
                if (warnText) jdSections.push(`⚠️ 面试短板提醒：${warnText}`);
                if (jdSections.length === 0 && labeled.value) {
                  jdSections.push(labeled.value);
                }
              }

              const { jdSummary, jdFull } = buildJdPair(jdSections);

              for (const lk of uniqueLinks) {
                const meaningfulLinkText = lk.text && !isUrlLike(lk.text) && !GENERIC_LINK_TEXT.test(lk.text) ? lk.text : "";
                let itemSubtitle = baseRole;
                const itemTags = [...tags];

                if (linkKind === "extra" && meaningfulLinkText) {
                  itemSubtitle = itemSubtitle && itemSubtitle !== meaningfulLinkText
                    ? `${itemSubtitle} · ${meaningfulLinkText}`
                    : meaningfulLinkText;
                } else if (linkKind === "portal") {
                  if (!itemSubtitle) itemSubtitle = meaningfulLinkText || "官方校招主页";
                } else if (uniqueLinks.length > 1 && meaningfulLinkText && meaningfulLinkText !== itemSubtitle) {
                  itemSubtitle = itemSubtitle ? `${itemSubtitle} · ${meaningfulLinkText}` : meaningfulLinkText;
                } else if (!itemSubtitle) {
                  itemSubtitle = meaningfulLinkText || "官方直达岗位";
                }

                items.push({
                  id: `item-${seq++}`,
                  group,
                  groupId,
                  title: companyName || meaningfulLinkText || hostFallback(lk.href),
                  subtitle: itemSubtitle,
                  tags: itemTags,
                  note: jdSummary,
                  ...(jdSummary ? { jdSummary } : {}),
                  ...(jdFull ? { jdFull } : {}),
                  linkKind,
                  href: lk.href,
                  linkText: lk.text || lk.href,
                  mdLink: {
                    href: lk.href,
                    text: lk.text,
                    heading: headingCtx,
                    local,
                    inTable: false,
                    ...(companyName ? { company: companyName } : {}),
                  },
                  source: "list",
                });
              }
            } else if (roleBullet && companyCtx) {
              // Case 1b: 公司标题 + 加粗岗位 + 链接，JD 在下一层列表里
              const companyName = companyCtx.name;
              const childMeta: SiblingMeta[] = item.children.flatMap((b) => (b.t === "list" ? [scanListSiblingMeta(b.items)] : []));
              const jdSections = childMeta
                .flatMap((m) => m.jdParts)
                .map((t) => t.replace(/\s*[；;]\s*(?=(?:任职|岗位)?要求[：:])/g, "\n"));
              if (roleBullet.note) jdSections.push(roleBullet.note);
              for (const m of childMeta) if (m.matchPoint) jdSections.push(`✅ 简历命中点：${m.matchPoint}`);
              const { jdSummary, jdFull } = buildJdPair(jdSections);

              for (const lk of uniqueLinks) {
                const linkLabel = uniqueLinks.length > 1 && lk.text && !isUrlLike(lk.text) && !GENERIC_LINK_TEXT.test(lk.text) ? lk.text : "";
                items.push({
                  id: `item-${seq++}`,
                  group,
                  groupId,
                  title: companyName,
                  subtitle: linkLabel ? `${roleBullet.role} · ${linkLabel}` : roleBullet.role,
                  tags: roleBullet.tags.filter((t) => t !== linkLabel),
                  note: jdSummary,
                  ...(jdSummary ? { jdSummary, jdFull } : {}),
                  linkKind: "job",
                  href: lk.href,
                  linkText: lk.text || lk.href,
                  mdLink: { href: lk.href, text: lk.text, heading: headingCtx, local, inTable: false, company: companyName },
                  source: "list",
                });
              }
              // 下一层的 JD、适配理由只属于这个岗位，别混进公司信息
              ownJob = { role: roleBullet.role, city: "", extraTags: [] };
            } else {
              // Case 2: Standard flat bullet item (e.g. "- **星海创新** - 算法工程师 | 上海 | [网申入口](...)")
              const stripped = stripLinksFromInline(item.c);
              const segments = splitSegments(stripped);

              const rawTitle = strong || segments[0] || "";
              let title = classifyFieldLabel(rawTitle) ? (companyCtx?.name || "") : rawTitle;
              const rest = segments.filter((seg, sIdx) => !(sIdx === 0 && seg === title) && seg !== title && !classifyFieldLabel(seg));
              let subtitle = "";
              const tags: string[] = [];
              let note = "";

              for (const seg of rest) {
                if (!subtitle && seg.length <= 32) {
                  subtitle = seg;
                } else if (seg.length <= 16) {
                  pushUniqueTag(tags, seg, title, subtitle);
                } else if (!note) {
                  note = seg;
                }
              }

              if (!title && companyCtx) title = companyCtx.name;

              for (const lk of uniqueLinks) {
                const meaningfulLinkText = lk.text && !isUrlLike(lk.text) && !GENERIC_LINK_TEXT.test(lk.text) ? lk.text : "";
                const itemTitle = title || meaningfulLinkText || latestHeadingTitle() || hostFallback(lk.href);
                let itemSubtitle = subtitle;
                if (uniqueLinks.length > 1 && meaningfulLinkText && meaningfulLinkText !== itemTitle) {
                  itemSubtitle = itemSubtitle ? `${itemSubtitle} · ${meaningfulLinkText}` : meaningfulLinkText;
                } else if (!itemSubtitle && meaningfulLinkText && meaningfulLinkText !== itemTitle) {
                  itemSubtitle = meaningfulLinkText;
                }
                items.push({
                  id: `item-${seq++}`,
                  group,
                  groupId,
                  title: itemTitle,
                  subtitle: itemSubtitle,
                  tags: [...tags],
                  note,
                  ...(note ? { jdSummary: note, jdFull: note } : {}),
                  linkKind: "job",
                  href: lk.href,
                  linkText: lk.text || lk.href,
                  mdLink: {
                    href: lk.href,
                    text: lk.text,
                    heading: headingCtx,
                    local,
                    inTable: false,
                    ...(companyCtx?.name ? { company: companyCtx.name } : {}),
                  },
                  source: "list",
                });
              }
            }
          }

          if (item.children.length > 0) {
            // If this parent item had no direct link (e.g. Pattern B: "1. **`算法工程师（强化学习）`**｜城市：**北京**"),
            // pass its parsed role & city down to the child blocks!
            const childParentJob = ownJob ?? (uniqueLinks.length === 0 ? parseParentJobItem(item.c) : parentJob);
            walk(item.children, childParentJob?.role ? childParentJob : parentJob);
          }
        }
        continue;
      }

      if (block.t === "para") {
        const paraLinks = collectInlineLinks(block.c);
        if (paraLinks.length === 0) continue;
        const { group, groupId } = currentGroup();
        const headingCtx = currentHeadingContext();
        const local = plainText(block.c);
        const strong = firstStrongText(block.c);
        const stripped = stripLinksFromInline(block.c);
        const segments = splitSegments(stripped);
        const seenHref = new Set<string>();

        for (const lk of paraLinks) {
          if (seenHref.has(lk.href)) continue;
          seenHref.add(lk.href);
          const meaningfulLinkText = lk.text && !isUrlLike(lk.text) && !GENERIC_LINK_TEXT.test(lk.text) ? lk.text : "";
          const headingFallback = companyCtx?.name || latestHeadingTitle();
          const strongValid = strong && !classifyFieldLabel(strong) ? strong : "";
          const seg0Valid = segments[0] && segments[0].length <= 40 && !classifyFieldLabel(segments[0]) ? segments[0] : "";
          const title = strongValid || companyCtx?.name || seg0Valid || meaningfulLinkText || headingFallback || hostFallback(lk.href);
          const subtitle =
            jobCtx?.role ||
            segments.find((seg) => seg !== title && !classifyFieldLabel(seg) && seg.length <= 36) ||
            (meaningfulLinkText && meaningfulLinkText !== title ? meaningfulLinkText : "");
          const note = segments.find((seg) => seg !== title && seg !== subtitle && seg.length > 16) || "";
          items.push({
            id: `item-${seq++}`,
            group,
            groupId,
            title,
            subtitle,
            tags: [],
            note,
            ...(note ? { jdSummary: note, jdFull: note } : {}),
            linkKind: "job",
            href: lk.href,
            linkText: lk.text || lk.href,
            mdLink: {
              href: lk.href,
              text: lk.text,
              heading: headingCtx,
              local,
              inTable: false,
              ...(companyCtx?.name ? { company: companyCtx.name } : {}),
            },
            source: "para",
          });
        }
      }
    }
  };

  walk(blocks);
  return items.map(normalizeListItem);
}
