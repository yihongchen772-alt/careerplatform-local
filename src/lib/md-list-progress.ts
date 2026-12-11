/**
 * Where the user got to in a 我的清单 file: which of its links were opened
 * and when, and how far down it was scrolled. Kept in this computer's
 * localStorage, shared by the 我的清单 page and the 网申浏览器's 清单 side
 * panel, so going back to either lands on the same place.
 */

const PROGRESS_KEY = "lists:progress:v1";
const SCROLL_PREFIX = "lists:scroll:v1:";
export const PROGRESS_EVENT = "lists:progress";
const MAX_FILES = 40;
const MAX_LINKS = 600;

type Store = Pick<Storage, "getItem" | "setItem">;
/** path → link → when it was last opened (ms). */
export type ListProgress = Record<string, Record<string, number>>;

function storage(): Store | null {
  try {
    return typeof window === "undefined" ? null : window.localStorage;
  } catch {
    return null;
  }
}

export function parseProgress(raw: string | null): ListProgress {
  if (!raw) return {};
  try {
    const value = JSON.parse(raw);
    return value && typeof value === "object" && !Array.isArray(value) ? (value as ListProgress) : {};
  } catch {
    return {};
  }
}

export function readProgressRaw(store: Store | null = storage()): string {
  try {
    return store?.getItem(PROGRESS_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Notes that a link of this file was opened; the oldest files and links make room. */
export function markOpened(path: string, href: string, now = Date.now(), store: Store | null = storage()) {
  if (!store || !path || !href) return;
  const all = parseProgress(readProgressRaw(store));
  const links = { ...(all[path] ?? {}), [href]: now };
  const trimmed = Object.fromEntries(Object.entries(links).sort((a, b) => b[1] - a[1]).slice(0, MAX_LINKS));
  const next: ListProgress = { [path]: trimmed };
  for (const [other, entries] of Object.entries(all)) {
    if (other !== path && Object.keys(next).length < MAX_FILES) next[other] = entries;
  }
  try {
    store.setItem(PROGRESS_KEY, JSON.stringify(next));
  } catch {
    return;
  }
  if (typeof window !== "undefined") window.dispatchEvent(new Event(PROGRESS_EVENT));
}

/** The link of this file opened most recently, if any. */
export function lastOpened(opened: Record<string, number> | undefined): string | null {
  let best: string | null = null;
  let at = -1;
  for (const [href, when] of Object.entries(opened ?? {})) {
    if (when > at) {
      best = href;
      at = when;
    }
  }
  return best;
}

/**
 * The next link to go to: the first one after `after` (in the file's order)
 * that was neither opened from the list nor is a company already in 投递记录;
 * from the top when `after` is not there. null when none is left.
 */
export function nextUnvisited(links: { href: string; applied: boolean }[], opened: Record<string, number> | undefined, after: string | null): string | null {
  const seen = new Set<string>();
  const order = links.filter((link) => (seen.has(link.href) ? false : (seen.add(link.href), true)));
  const start = after ? order.findIndex((link) => link.href === after) + 1 : 0;
  const fresh = (link: { href: string; applied: boolean }) => !link.applied && !opened?.[link.href];
  return order.slice(start).find(fresh)?.href ?? order.slice(0, start).find(fresh)?.href ?? null;
}

export function readScroll(where: "page" | "panel", path: string, store: Store | null = storage()): number | null {
  try {
    const value = Number(store?.getItem(SCROLL_PREFIX + where + ":" + path));
    return Number.isFinite(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

export function saveScroll(where: "page" | "panel", path: string, top: number, store: Store | null = storage()) {
  try {
    store?.setItem(SCROLL_PREFIX + where + ":" + path, String(Math.max(0, Math.round(top))));
  } catch {
    /* no storage */
  }
}
