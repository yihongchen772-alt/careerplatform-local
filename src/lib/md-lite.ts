/**
 * A small Markdown reader for 我的清单: headings, paragraphs, lists, GFM
 * tables, quotes, code and links — what 岗位清单 / 企业精选 reports use. It
 * yields a tree that React renders as elements, so nothing in a file is ever
 * inserted as HTML (raw tags in the text show as text).
 */

export type Inline =
  | { t: "text"; v: string }
  | { t: "strong"; c: Inline[] }
  | { t: "em"; c: Inline[] }
  | { t: "del"; c: Inline[] }
  | { t: "code"; v: string }
  | { t: "link"; href: string; c: Inline[] }
  | { t: "br" };

export type ListItem = { c: Inline[]; children: Block[] };

export type Block =
  | { t: "heading"; level: number; c: Inline[]; text: string; id: string }
  | { t: "para"; c: Inline[] }
  | { t: "list"; ordered: boolean; start: number; items: ListItem[] }
  | { t: "table"; header: Inline[][]; align: ("left" | "center" | "right" | null)[]; rows: Inline[][][] }
  | { t: "quote"; children: Block[] }
  | { t: "code"; lang: string; v: string }
  | { t: "hr" };

const LIST_ITEM = /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/;
const HEADING = /^\s{0,3}(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s{0,3}(`{3,}|~{3,})\s*([\w+-]*)/;
const HR = /^\s{0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^\s{0,3}>/;
const TABLE_RULE = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/;

const indentOf = (line: string) => line.length - line.trimStart().length;

function isTableStart(lines: string[], i: number) {
  return lines[i].includes("|") && i + 1 < lines.length && lines[i + 1].includes("-") && TABLE_RULE.test(lines[i + 1]);
}

function isBlockStart(lines: string[], i: number) {
  const line = lines[i];
  return HEADING.test(line) || FENCE.test(line) || HR.test(line) || QUOTE.test(line) || LIST_ITEM.test(line) || isTableStart(lines, i);
}

function splitRow(line: string): string[] {
  let row = line.trim();
  if (row.startsWith("|")) row = row.slice(1);
  if (row.endsWith("|") && !row.endsWith("\\|")) row = row.slice(0, -1);
  const cells: string[] = [];
  let cell = "";
  let code = false;
  for (let i = 0; i < row.length; i++) {
    const ch = row[i];
    if (ch === "\\" && row[i + 1] === "|") { cell += "|"; i++; continue; }
    if (ch === "`") code = !code;
    if (ch === "|" && !code) { cells.push(cell.trim()); cell = ""; continue; }
    cell += ch;
  }
  cells.push(cell.trim());
  return cells;
}

function dedent(lines: string[]) {
  const widths = lines.filter((line) => line.trim()).map(indentOf);
  const cut = widths.length ? Math.min(...widths) : 0;
  return lines.map((line) => line.slice(Math.min(cut, indentOf(line))));
}

function slug(text: string, used: Map<string, number>) {
  const base = text.normalize("NFKC").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "section";
  const seen = used.get(base) || 0;
  used.set(base, seen + 1);
  return seen ? `${base}-${seen}` : base;
}

/** The words of an inline run, without its marks. */
export function plainText(nodes: Inline[]): string {
  return nodes.map((node) => (node.t === "text" || node.t === "code" ? node.v : node.t === "br" ? " " : plainText(node.c))).join("");
}

function findClose(src: string, from: number, mark: string) {
  for (let at = src.indexOf(mark, from); at >= 0; at = src.indexOf(mark, at + 1)) {
    if (/\s/.test(src[at - 1] || " ")) continue;
    if (mark.length === 1 && src[at + 1] === mark) { at++; continue; }
    if (mark === "_" && /[\p{L}\p{N}]/u.test(src[at + 1] || "")) continue;
    return at;
  }
  return -1;
}

// A bare address ends before whitespace, Chinese text or full-width punctuation.
const BARE_URL = /^https?:\/\/[^\s<>"'　-〿㐀-䶿一-鿿＀-￯|]+/i;

export function parseInline(src: string): Inline[] {
  const out: Inline[] = [];
  let text = "";
  const flush = () => {
    if (text) out.push({ t: "text", v: text });
    text = "";
  };
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const rest = src.slice(i);
    if (ch === "\\" && /[\\`*_{}[\]()#+\-.!|~<>]/.test(src[i + 1] || "")) { text += src[i + 1]; i += 2; continue; }
    if (ch === "\\" && src[i + 1] === "\n") { flush(); out.push({ t: "br" }); i += 2; continue; }
    if (ch === "`") {
      const m = /^(`+)([\s\S]*?[^`])\1(?!`)/.exec(rest);
      if (m) { flush(); out.push({ t: "code", v: m[2].trim() }); i += m[0].length; continue; }
    }
    if (ch === "[" || (ch === "!" && src[i + 1] === "[")) {
      const m = /^!?\[((?:[^[\]\\]|\\.|\[[^[\]]*\])*)\]\(\s*<?([^\s)>]+)>?(?:\s+["'][^"']*["'])?\s*\)/.exec(rest);
      if (m) { flush(); out.push({ t: "link", href: m[2], c: parseInline(m[1] || m[2]) }); i += m[0].length; continue; }
    }
    if (ch === "<") {
      const m = /^<(https?:\/\/[^\s>]+)>/i.exec(rest);
      if (m) { flush(); out.push({ t: "link", href: m[1], c: [{ t: "text", v: m[1] }] }); i += m[0].length; continue; }
    }
    if ((ch === "h" || ch === "H") && !/[\w/.-]$/.test(text)) {
      const m = BARE_URL.exec(rest);
      if (m) {
        const url = m[0].replace(/[.,;:!?)\]*_]+$/, "");
        flush();
        out.push({ t: "link", href: url, c: [{ t: "text", v: url }] });
        i += url.length;
        continue;
      }
    }
    if ((ch === "*" || ch === "_") && src[i + 1] === ch && !/\s/.test(src[i + 2] || " ")) {
      const close = findClose(src, i + 2, ch + ch);
      if (close > i + 2) { flush(); out.push({ t: "strong", c: parseInline(src.slice(i + 2, close)) }); i = close + 2; continue; }
    }
    if (ch === "~" && src[i + 1] === "~" && !/\s/.test(src[i + 2] || " ")) {
      const close = src.indexOf("~~", i + 2);
      if (close > i + 2) { flush(); out.push({ t: "del", c: parseInline(src.slice(i + 2, close)) }); i = close + 2; continue; }
    }
    if ((ch === "*" || (ch === "_" && !/[\p{L}\p{N}]/u.test(src[i - 1] || ""))) && !/\s/.test(src[i + 1] || " ") && src[i + 1] !== ch) {
      const close = findClose(src, i + 1, ch);
      if (close > i + 1) { flush(); out.push({ t: "em", c: parseInline(src.slice(i + 1, close)) }); i = close + 1; continue; }
    }
    // One line of a list or report per line: a single line break is kept.
    if (ch === "\n") { flush(); out.push({ t: "br" }); i++; continue; }
    text += ch;
    i++;
  }
  flush();
  return out;
}

function parseList(lines: string[], start: number, ids: Map<string, number>): [Block, number] {
  const first = LIST_ITEM.exec(lines[start])!;
  const base = first[1].length;
  const ordered = /\d/.test(first[2]);
  const items: ListItem[] = [];
  let current: { head: string[]; rest: string[] } | null = null;
  const flush = () => {
    if (current) items.push({ c: parseInline(current.head.join("\n")), children: current.rest.some((line) => line.trim()) ? parseBlocks(dedent(current.rest), ids) : [] });
    current = null;
  };
  let i = start;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) {
      let next = i + 1;
      while (next < lines.length && !lines[next].trim()) next++;
      if (next >= lines.length) break;
      const m = LIST_ITEM.exec(lines[next]);
      const sameList = !!m && m[1].length >= base && m[1].length <= base + 1 && /\d/.test(m[2]) === ordered;
      if (!sameList && indentOf(lines[next]) <= base) break;
      if (current) current.rest.push("");
      i++;
      continue;
    }
    const m = LIST_ITEM.exec(line);
    const indent = indentOf(line);
    if (m && m[1].length >= base && m[1].length <= base + 1) {
      if (/\d/.test(m[2]) !== ordered) break;
      flush();
      current = { head: [m[3]], rest: [] };
      i++;
      continue;
    }
    if (!current || indent < base) break;
    if (indent > base) { current.rest.push(line); i++; continue; }
    if (isBlockStart(lines, i)) break;
    if (current.rest.length) current.rest.push(line);
    else current.head.push(line.trim());
    i++;
  }
  flush();
  return [{ t: "list", ordered, start: ordered ? Number.parseInt(first[2], 10) || 1 : 1, items }, i];
}

function parseBlocks(lines: string[], ids: Map<string, number>): Block[] {
  const out: Block[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i];
    if (!line.trim()) { i++; continue; }
    const fence = FENCE.exec(line);
    if (fence) {
      const body: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith(fence[1])) body.push(lines[i++]);
      i++;
      out.push({ t: "code", lang: fence[2] || "", v: body.join("\n") });
      continue;
    }
    const heading = HEADING.exec(line);
    if (heading) {
      const c = parseInline(heading[2]);
      const text = plainText(c).trim();
      out.push({ t: "heading", level: heading[1].length, c, text, id: slug(text, ids) });
      i++;
      continue;
    }
    if (HR.test(line)) { out.push({ t: "hr" }); i++; continue; }
    if (isTableStart(lines, i)) {
      const header = splitRow(line);
      const align = splitRow(lines[i + 1]).map((rule) => (rule.startsWith(":") && rule.endsWith(":") ? "center" : rule.endsWith(":") ? "right" : rule.startsWith(":") ? "left" : null));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        const cells = splitRow(lines[i]);
        rows.push(header.map((_, at) => parseInline(cells[at] ?? "")));
        i++;
      }
      out.push({ t: "table", header: header.map((cell) => parseInline(cell)), align, rows });
      continue;
    }
    if (QUOTE.test(line)) {
      const body: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i])) body.push(lines[i++].replace(/^\s{0,3}>\s?/, ""));
      out.push({ t: "quote", children: parseBlocks(body, ids) });
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const [list, next] = parseList(lines, i, ids);
      out.push(list);
      i = next;
      continue;
    }
    const body = [line.trim()];
    i++;
    while (i < lines.length && lines[i].trim() && !isBlockStart(lines, i)) body.push(lines[i++].trim());
    out.push({ t: "para", c: parseInline(body.join("\n")) });
  }
  return out;
}

export function parseMarkdown(source: string): Block[] {
  return parseBlocks(String(source || "").replace(/\r\n?/g, "\n").replace(/^﻿/, "").split("\n"), new Map());
}

/** A link and the words around it: the section it is under, and its own table row or list item. */
/** company: a table row's 企业 / 公司 cell, when the table has one. */
export type MdLink = { href: string; text: string; heading: string; local: string; inTable: boolean; company?: string };

const COMPANY_COLUMN = /^(?:企业|公司|单位|雇主|机构|品牌|招聘单位|用人单位)(?:名称|名)?$|^(?:company|employer)(?:name)?$/i;

/** Every web link of a document, in reading order, with what says whose it is. */
export function collectLinks(blocks: Block[]): MdLink[] {
  return [...linkContexts(blocks).values()];
}

/** Each link node of the tree with its context, for the renderer to look up. */
export function linkContexts(blocks: Block[]): Map<Inline, MdLink> {
  const found = new Map<Inline, MdLink>();
  const headings: string[] = [];
  const fromInline = (nodes: Inline[], local: string, inTable = false, company?: string) => {
    for (const node of nodes) {
      if (node.t === "link") {
        if (/^https?:\/\//i.test(node.href)) found.set(node, { href: node.href, text: plainText(node.c), heading: headings.filter(Boolean).slice(-2).join(" · "), local, inTable, ...(company ? { company } : {}) });
      } else if (node.t === "strong" || node.t === "em" || node.t === "del") fromInline(node.c, local, inTable, company);
    }
  };
  const walk = (list: Block[]) => {
    for (const block of list) {
      if (block.t === "heading") {
        headings[block.level - 1] = block.text;
        headings.length = block.level;
      } else if (block.t === "para") fromInline(block.c, plainText(block.c));
      else if (block.t === "list") for (const item of block.items) { fromInline(item.c, plainText(item.c)); walk(item.children); }
      else if (block.t === "table") {
        const column = block.header.findIndex((cell) => COMPANY_COLUMN.test(plainText(cell).replace(/\s+/g, "")));
        for (const row of block.rows) {
          const local = row.map(plainText).join(" | ");
          const company = column >= 0 ? plainText(row[column] ?? []).trim() : "";
          for (const cell of row) fromInline(cell, local, true, company || undefined);
        }
      }
      else if (block.t === "quote") walk(block.children);
    }
  };
  walk(blocks);
  return found;
}
