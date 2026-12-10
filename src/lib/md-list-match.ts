/**
 * 我的清单 ↔ 投递记录: which links of a Markdown list lead to a company already
 * applied to. A hint only («已投 2 个 · 一面»), read off the link's site
 * (starsea.zhiye.com, a Moka tenant…) or the company name in its section / row.
 */

export type AppliedCompany = {
  name: string;
  /** Names to look for in a list: 「Starsea 星海创新」 → Starsea, 星海创新, 星海 … */
  keys: string[];
  /** Sites its 投递 went through, as siteKey() gives them. */
  sites: string[];
  count: number;
  stageLabel: string;
  ended: boolean;
};

// One host, many companies: only a company's own part of it says whose it is.
const TENANT_HOSTS = /(?:^|\.)(?:mokahr\.com|hotjob\.cn|dayee\.com|51job\.com|zhaopin\.com)$/i;
// Sites that are nobody's career page.
const GENERIC_HOSTS = /(?:^|\.)(?:weixin\.qq\.com|docs\.qq\.com|qq\.com|zhihu\.com|bilibili\.com|github\.com|gitee\.com|baidu\.com|google\.com|linkedin\.com|nowcoder\.com|shixiseng\.com|zhipin\.com|liepin\.com|lagou\.com|yingjiesheng\.com|iguopin\.com|douyin\.com|weibo\.com|xiaohongshu\.com|feishu\.cn|larksuite\.com)$/i;

/** 「starsea.zhiye.com」, 「app.mokahr.com/yunfan」; null for a link that names no one company. */
export function siteKey(raw: string | null | undefined): string | null {
  let url: URL;
  try {
    url = new URL(String(raw || ""));
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  // 飞书招聘 gives each company its own subdomain; 小红书's own 招聘 site is the company's.
  if (/\.jobs\.feishu\.cn$/.test(host) || /^job\.xiaohongshu\.com$/.test(host)) return host;
  if (GENERIC_HOSTS.test(host)) return null;
  if (TENANT_HOSTS.test(host)) {
    const segments = url.pathname.split("/").filter(Boolean);
    const su = segments.find((segment) => /^SU[0-9a-z]{6,}$/i.test(segment));
    const at = segments.findIndex((segment) => /^(?:campus-recruitment|social-recruitment|recommendation-apply|campus_apply|apply)$/i.test(segment));
    const tenant = su || (at >= 0 ? segments[at + 1] : undefined) || (/51job\.com$/.test(host) ? segments[0] : undefined) || url.searchParams.get("company") || url.searchParams.get("companyId");
    return tenant ? `${host}/${tenant.toLowerCase()}` : null;
  }
  return host;
}

/** 「%E5%BE%90…清单.md」 as saved by some sites: shown the way it reads. */
export function listDisplayName(name: string): string {
  const bare = name.replace(/\.(?:md|markdown|mdown|mkd|txt)$/i, "");
  if (!/%[0-9a-f]{2}/i.test(bare)) return bare;
  try {
    return decodeURIComponent(bare);
  } catch {
    return bare;
  }
}

const LEGAL_SUFFIX = /(?:股份有限公司|有限责任公司|有限公司|集团股份|集团公司|股份公司|集团|股份|公司)$/;
const TRADE_SUFFIX = /(?:科技|技术|智能|信息|网络|软件|电子|控股|实业|创新|机器人|智造|制造)$/;
const GENERIC_WORDS = /^(?:中国|北京|上海|深圳|广州|杭州|南京|苏州|武汉|成都|西安|科技|技术|智能|集团|公司|股份|有限|创新|机器人|研究院|中心|总部|分公司|校招|招聘)$/;

const norm = (value: string) => value.normalize("NFKC").replace(/\s+/g, "").toLowerCase();

/** What to look for of a company's name in someone else's list. */
export function companyKeys(name: string): string[] {
  const keys = new Set<string>();
  const bare = name.normalize("NFKC").replace(/[（(][^（()）]*[）)]/g, " ");
  const add = (value: string, min: number) => {
    const key = norm(value);
    if (key.length >= min && !GENERIC_WORDS.test(key)) keys.add(key);
  };
  add(bare, 2);
  // 「Starsea 星海创新」「Brightloop亮环科技」: each script's part names it too.
  for (const token of bare.match(/[A-Za-z][A-Za-z0-9&.+-]*|[㐀-鿿]+/g) || []) {
    if (/^[A-Za-z]/.test(token)) { add(token, 4); continue; }
    let core = token;
    for (let i = 0; i < 3 && LEGAL_SUFFIX.test(core); i++) core = core.replace(LEGAL_SUFFIX, "");
    add(core, 2);
    const trade = core.replace(TRADE_SUFFIX, "");
    if (trade !== core) add(trade, 3);
  }
  return [...keys].sort((a, b) => b.length - a.length);
}

/** The companies a link of a list may be, by its site first, then by the names around it. */
export function appliedFor(link: { href: string; heading: string; local: string; inTable?: boolean; company?: string }, applied: AppliedCompany[]): AppliedCompany | null {
  const site = siteKey(link.href);
  if (site) {
    const bySite = applied.find((company) => company.sites.includes(site));
    if (bySite) return bySite;
  }
  // A table row or list item names its company; a report says it in the section heading.
  // A table's section heading is a category (「A. 已有岗位线索」), never one row's company;
  // its 企业 column, when it has one, says whose row it is (a 说明 of 「千度搜索」 does not).
  for (const context of link.company ? [link.company] : link.inTable ? [link.local] : [link.local, link.heading]) {
    const text = norm(context || "");
    if (!text) continue;
    let best: { company: AppliedCompany; length: number } | null = null;
    for (const company of applied) {
      const key = company.keys.find((candidate) => text.includes(candidate));
      if (key && (!best || key.length > best.length)) best = { company, length: key.length };
    }
    if (best) return best.company;
  }
  return null;
}
