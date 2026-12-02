// Path words of Moka addresses that come before the company's own slug:
// /campus-recruitment/<company>/<id>, /campus_apply/<company>/<id>, /m/apply/...
const MOKA_ROUTE_WORD = /^(?:m|campus[-_]recruitment|campus[-_]apply|social[-_]recruitment|social[-_]apply|intern[-_]?(?:recruitment|apply)|recommendation[-_]apply|apply|campus|social|jobs?)$/i;

/**
 * Which employer an address belongs to: its host, or on a shared recruiting
 * host the company inside it (Moka's path slug, 大易's SU code, the
 * subdomain of 北森 / 飞书). Null when the address names no single employer.
 * Every Moka company is app.mokahr.com, so the host alone would mix them up.
 */
export function employerKeyOfUrl(raw: string | null | undefined): string | null {
  let url: URL;
  try {
    url = new URL(String(raw ?? ""));
  } catch {
    return null;
  }
  if (!/^https?:$/.test(url.protocol)) return null;
  const host = url.hostname.toLowerCase().replace(/^www\./, "");
  if (!host) return null;
  const segments = url.pathname.split("/").filter(Boolean);
  const su = /^SU([0-9a-f]{16,40})$/i.exec(segments.find((segment) => /^SU[0-9a-f]{16,40}$/i.test(segment)) ?? "");
  if (su) return `dayee:${su[1].toLowerCase()}`;
  if (/(?:^|\.)mokahr\.com$/.test(host)) {
    const slug = segments.find((segment) => !MOKA_ROUTE_WORD.test(segment) && !/^\d+$/.test(segment));
    return slug ? `moka:${slug.toLowerCase()}` : null;
  }
  // Shared hosts whose companies live in a subdomain; the bare host is nobody's.
  if (/^(?:zhiye\.com|jobs\.feishu\.cn|feishu\.cn|hotjob\.cn|dayee\.com|italent\.cn|beisen\.com)$/.test(host)) return null;
  // Job boards, posts and form builders carry every company's jobs on one host.
  if (/(?:^|\.)(?:zhaopin\.com|zhipin\.com|liepin\.com|51job\.com|lagou\.com|nowcoder\.com|shixiseng\.com|yingjiesheng\.com|mp\.weixin\.qq\.com|xiaohongshu\.com|dingtalk\.com|wjx\.cn|wjx\.top|jinshuju\.net)$/.test(host)) return null;
  return `host:${host}`;
}
