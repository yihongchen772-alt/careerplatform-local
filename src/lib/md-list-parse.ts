/**
 * Structured extractor for 我的清单 Markdown files.
 *
 * Turns Markdown tables (company / role / city / link / note columns),
 * bullet/numbered lists, and linked paragraphs into compact card items
 * grouped by h2/h3 headings, so narrow side panels (300–380px) never need
 * horizontal scrolling. Falls back to raw Markdown view when no structured
 * items are found.
 */

import { plainText, type Block, type Inline, type MdLink } from "@/lib/md-lite";

export type ParsedListItem = {
  /** Stable key within the document */
  id: string;
  /** Group title from nearest h2/h3 heading */
  group: string;
  /** Heading slug id */
  groupId: string;
  /** Primary title (usually company name) */
  title: string;
  /** Secondary info (usually role / job title) */
  subtitle: string;
  /** Short tags (city, batch, track, deadline, etc.) */
  tags: string[];
  /** Optional remark / note */
  note: string;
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
const NOTE_COL = /^(?:备注|说明|简介|要求|亮点|理由|笔记|详情|介绍|note|notes|remark|desc|description)$/i;
const INDEX_COL = /^(?:#|序号|编号|no\.?|index|id)$/i;

const GENERIC_LINK_TEXT = /^(?:链接|网址|网申|网申链接|网申入口|网申地址|投递|投递链接|投递入口|官网投递|立即投递|点此投递|点击投递|点击申请|申请|申请链接|申请入口|报名入口|报名链接|官网|官网链接|招聘官网|入口|查看|详情|直达|apply|link|url|website|here|go)$/i;
const EMPTY_CELL = /^[-—–/\\·•无暂无N\/A]+$/i;

function isWebUrl(href: string): boolean {
  return /^https?:\/\//i.test(href);
}

function cleanText(raw: string): string {
  return raw.replace(/\s+/g, " ").trim();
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

function splitSegments(text: string): string[] {
  // Split on common Markdown list delimiters: |, ｜, —, –, " - ", " : ", "："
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

/**
 * Extract structured job/company items from a parsed Markdown document.
 * Preserves reading order and h2/h3 grouping.
 */
export function extractListItems(blocks: Block[]): ParsedListItem[] {
  const items: ParsedListItem[] = [];
  const headings: string[] = [];
  const headingIds: string[] = [];
  let seq = 0;

  const currentHeadingContext = () => headings.filter(Boolean).slice(-2).join(" · ");

  const currentGroup = (): { group: string; groupId: string } => {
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

  const walk = (list: Block[]) => {
    for (const block of list) {
      if (block.t === "heading") {
        headings[block.level - 1] = block.text;
        headings.length = block.level;
        headingIds[block.level - 1] = block.id;
        headingIds.length = block.level;
        continue;
      }

      if (block.t === "quote") {
        walk(block.children);
        continue;
      }

      if (block.t === "table") {
        const headers = block.header.map((cell) => cleanText(plainText(cell)));
        const normHeaders = headers.map((h) => h.replace(/\s+/g, ""));
        const companyCol = normHeaders.findIndex((h) => COMPANY_COL.test(h));
        const roleCol = normHeaders.findIndex((h) => ROLE_COL.test(h));
        const linkCol = normHeaders.findIndex((h) => LINK_COL.test(h));
        const noteCol = normHeaders.findIndex((h) => NOTE_COL.test(h));
        const { group, groupId } = currentGroup();
        const headingCtx = currentHeadingContext();

        for (const row of block.rows) {
          const local = row.map(plainText).join(" | ");
          const companyRaw = companyCol >= 0 ? cleanText(plainText(row[companyCol] ?? [])) : "";

          // Collect unique links in this row (prefer linkCol first, then all cells)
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

          // Determine primary title
          let title = companyRaw;
          let titleCol = companyCol;
          if (!title) {
            for (let c = 0; c < row.length; c++) {
              if (c === linkCol || INDEX_COL.test(normHeaders[c] || "")) continue;
              const txt = stripLinksFromInline(row[c] ?? []);
              if (txt && !EMPTY_CELL.test(txt)) {
                title = txt;
                titleCol = c;
                break;
              }
            }
          }

          // Determine subtitle (role)
          const roleRaw = roleCol >= 0 && roleCol !== titleCol ? stripLinksFromInline(row[roleCol] ?? []) : "";
          let baseSubtitle = roleRaw && !EMPTY_CELL.test(roleRaw) ? roleRaw : "";

          // Collect tags and note from remaining columns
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

            items.push({
              id: `item-${seq++}`,
              group,
              groupId,
              title: itemTitle,
              subtitle: itemSubtitle,
              tags: itemTags,
              note,
              href: lk.href,
              linkText: lk.text || lk.href,
              mdLink: {
                href: lk.href,
                text: lk.text,
                heading: headingCtx,
                local,
                inTable: true,
                ...(companyRaw ? { company: companyRaw } : {}),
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

        for (const item of block.items) {
          const itemLinks = collectInlineLinks(item.c);
          const seenHref = new Set<string>();
          const uniqueLinks = itemLinks.filter((lk) => (seenHref.has(lk.href) ? false : (seenHref.add(lk.href), true)));

          if (uniqueLinks.length > 0) {
            const local = plainText(item.c);
            const strong = firstStrongText(item.c);
            const stripped = stripLinksFromInline(item.c);
            const segments = splitSegments(stripped);

            let title = strong || segments[0] || "";
            const rest = segments.filter((seg, idx) => !(idx === 0 && seg === title) && seg !== title);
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
                href: lk.href,
                linkText: lk.text || lk.href,
                mdLink: {
                  href: lk.href,
                  text: lk.text,
                  heading: headingCtx,
                  local,
                  inTable: false,
                },
                source: "list",
              });
            }
          }

          if (item.children.length > 0) {
            walk(item.children);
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
          const headingFallback = latestHeadingTitle();
          const title = strong || (segments[0] && segments[0].length <= 40 ? segments[0] : "") || meaningfulLinkText || headingFallback || hostFallback(lk.href);
          const subtitle = segments.find((seg) => seg !== title && seg.length <= 36) || (meaningfulLinkText && meaningfulLinkText !== title ? meaningfulLinkText : "");
          const note = segments.find((seg) => seg !== title && seg !== subtitle && seg.length > 16) || "";
          items.push({
            id: `item-${seq++}`,
            group,
            groupId,
            title,
            subtitle,
            tags: [],
            note,
            href: lk.href,
            linkText: lk.text || lk.href,
            mdLink: {
              href: lk.href,
              text: lk.text,
              heading: headingCtx,
              local,
              inTable: false,
            },
            source: "para",
          });
        }
      }
    }
  };

  walk(blocks);
  return items;
}
