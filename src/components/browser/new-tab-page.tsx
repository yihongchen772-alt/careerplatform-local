"use client";

import { useEffect, useState } from "react";
import { Building2, ClipboardList, Clock, Compass, FileEdit, ListChecks, NotebookPen, Radar, Search, Sparkles } from "lucide-react";
import { displayUrl, type QuickLinks } from "@/components/browser/omnibox";
import { cn } from "@/lib/utils";
import type { DesktopBridgeHistoryEntry } from "@/types/desktop-bridge";

type DraftEntry = { id: string; name: string; url: string; updatedAt?: string; answered?: number };

/** `settled` turns true once the first answer (or failure) is in, so the page knows its final layout. */
function useSavedDrafts(): { items: DraftEntry[]; settled: boolean } {
  const [drafts, setDrafts] = useState<DraftEntry[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    // Forms answered in the last three weeks and not sent yet; older ones stay in 填写助手.
    fetch("/api/desktop-browser/application-draft?days=21")
      .then((res) => (res.ok ? res.json() : null))
      .then((rows: DraftEntry[] | null) => {
        if (!cancelled) setDrafts(Array.isArray(rows) ? rows.slice(0, 3) : []);
      })
      .catch(() => {
        if (!cancelled) setDrafts([]);
      });
    return () => {
      cancelled = true;
    };
  }, []);
  return { items: drafts ?? [], settled: drafts !== null };
}

/**
 * A page that rewrites its own address right after loading (Bing adds
 * tracking parameters) was recorded twice: one row per title + page.
 */
function dedupeHistory(entries: DesktopBridgeHistoryEntry[]): DesktopBridgeHistoryEntry[] {
  const seen = new Set<string>();
  return entries.filter((entry) => {
    let page = entry.url;
    try {
      const url = new URL(entry.url);
      page = `${url.origin}${url.pathname}`;
    } catch {
      // Keep the raw address as the key.
    }
    const key = `${entry.title || ""}\n${page}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

type ExamLink = { key: string; label: string; relative: string; meetingUrl: string };

/**
 * 笔试 / 测评 still to do whose link opens in a web page — the ones this
 * browser is for. Video meetings open their own apps, so they stay on 接下来.
 */
function useExamLinks(): { items: ExamLink[]; settled: boolean } {
  const [links, setLinks] = useState<ExamLink[] | null>(null);
  useEffect(() => {
    let cancelled = false;
    const refresh = () => {
      fetch("/api/upcoming?days=14")
        .then((response) => (response.ok ? response.json() : null))
        .then((data: { items?: { key: string; kind: string; label: string; relative: string; meetingUrl: string | null }[] } | null) => {
          if (cancelled) return;
          if (!data?.items) {
            // A failed refresh keeps what is shown; a failed first load shows nothing.
            setLinks((previous) => previous ?? []);
            return;
          }
          setLinks(data.items.filter((item) => item.kind === "exam" && item.meetingUrl).slice(0, 4).map((item) => ({ key: item.key, label: item.label, relative: item.relative, meetingUrl: item.meetingUrl! })));
        })
        .catch(() => {
          if (!cancelled) setLinks((previous) => previous ?? []);
        });
    };
    refresh();
    const onVisible = () => {
      if (document.visibilityState === "visible") refresh();
    };
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
  return { items: links ?? [], settled: links !== null };
}

/** Longest wait for the cards above the shortcut tiles before the tiles are shown anyway. */
const CARDS_WAIT_MS = 700;

type Tile = { key: string; title: string; url: string; kind: string; icon: typeof Radar };

function initial(title: string) {
  const text = title.replace(/^(?:https?:\/\/)?(?:www\.)?/i, "").trim();
  return (text.match(/[\p{L}\p{N}]/u)?.[0] ?? "·").toUpperCase();
}

/**
 * What a blank tab shows, like a browser's new-tab page: the address box and
 * shortcut tiles for the places a job seeker keeps going back to — each
 * company's 进度页, saved JD links, 企业官网 — plus recent visits.
 */
export function NewTabPage({
  links,
  history,
  onOpen,
  onFocusAddress,
  onOpenLists,
}: {
  links: QuickLinks;
  history: DesktopBridgeHistoryEntry[];
  onOpen: (url: string, inNewTab: boolean) => void;
  onFocusAddress: () => void;
  /** Shows 我的清单 beside the page; absent while it is already showing. */
  onOpenLists?: () => void;
}) {
  const [tileKind, setTileKind] = useState<"全部" | "进度页" | "候选岗位" | "企业官网">("全部");
  const allTiles: Tile[] = [
    ...links.portals.map((p) => ({ key: `p:${p.id}`, title: p.name, url: p.url, kind: "进度页", icon: Radar })),
    ...links.positions.map((p) => ({ key: `j:${p.id}`, title: p.label, url: p.url, kind: "候选岗位", icon: ListChecks })),
    ...links.companies.map((c) => ({ key: `c:${c.id}`, title: c.name, url: c.url, kind: "企业官网", icon: Building2 })),
  ];
  const tiles = (tileKind === "全部" ? allTiles.slice(0, 10) : allTiles.filter((t) => t.kind === tileKind).slice(0, 15));
  const recent = dedupeHistory(history).slice(0, 5);
  const { items: exams, settled: examsSettled } = useExamLinks();
  const { items: drafts, settled: draftsSettled } = useSavedDrafts();
  // The 笔试 / 草稿 cards load after the page appears and sit above the tiles. Showing the tiles
  // before they land would push a tile out from under the cursor mid-click, so the tiles and
  // recent visits keep their space hidden until the cards are in (or CARDS_WAIT_MS passes).
  const [waitedEnough, setWaitedEnough] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setWaitedEnough(true), CARDS_WAIT_MS);
    return () => window.clearTimeout(timer);
  }, []);
  const layoutReady = (examsSettled && draftsSettled) || waitedEnough;
  const hiddenUntilReady = cn("transition-opacity duration-150", !layoutReady && "pointer-events-none opacity-0");

  return (
    <div className="absolute inset-0 overflow-y-auto bg-card">
      <div className="mx-auto flex max-w-3xl flex-col items-center px-6 pt-[8vh] pb-12">
        <div className="mb-6 flex items-center gap-2.5 text-[22px] font-semibold tracking-tight">
          <span className="grid size-9 place-items-center rounded-full bg-primary/10 text-primary"><Compass className="size-5" /></span>
          网申浏览器
        </div>
        <button
          type="button"
          onClick={onFocusAddress}
          className="flex h-11 w-full max-w-xl items-center gap-3 rounded-full border bg-muted/50 px-5 text-left text-sm text-muted-foreground shadow-sm transition-colors hover:bg-muted"
        >
          <Search className="size-4" />
          输入网址，或搜索企业官网 / 岗位（⌘L 聚焦地址栏）
        </button>
        {onOpenLists && (
          <button
            type="button"
            onClick={onOpenLists}
            className="mt-3 inline-flex items-center gap-1.5 rounded-full border border-amber-500/30 bg-amber-500/[0.07] px-3.5 py-1.5 text-xs font-medium text-amber-800 transition-colors hover:bg-amber-500/15 dark:text-amber-200"
          >
            <ClipboardList className="size-3.5" />按我的清单投：清单放在右边，一家接一家点
          </button>
        )}
        {exams.length > 0 && (
          <div className="mt-6 w-full max-w-xl rounded-2xl border border-amber-500/25 bg-amber-500/[0.06] p-3">
            <p className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-medium text-amber-800 dark:text-amber-300"><NotebookPen className="size-3.5" />待完成的笔试 / 测评</p>
            <ul className="space-y-1">
              {exams.map((exam) => (
                <li key={exam.key}>
                  <button type="button" title={exam.meetingUrl} onClick={(event) => onOpen(exam.meetingUrl, event.metaKey || event.ctrlKey)} className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-amber-500/10">
                    <span className="min-w-0 flex-1 truncate">{exam.label}</span>
                    <span className="shrink-0 text-xs text-muted-foreground">{exam.relative}</span>
                    <span className="shrink-0 text-xs font-medium text-primary">打开</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {drafts.length > 0 && (
          <div className="surface-subcard mt-4 w-full max-w-xl p-3">
            <p className="mb-1.5 flex items-center gap-1.5 px-1 text-xs font-medium text-foreground/85"><FileEdit className="size-3.5 text-primary" />未提交的填写草稿（继续网申）</p>
            <ul className="space-y-1">
              {drafts.map((draft) => (
                <li key={draft.id}>
                  <button type="button" title={draft.url} onClick={(event) => onOpen(draft.url, event.metaKey || event.ctrlKey)} className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-foreground/[0.045]">
                    <span className="min-w-0 flex-1 truncate font-medium">{draft.name}</span>
                    <span className="max-w-[14rem] truncate text-xs text-muted-foreground">{draft.answered ? `已填 ${draft.answered} 项 · ` : ""}{displayUrl(draft.url)}</span>
                    <span className="shrink-0 text-xs font-medium text-primary">续填</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {allTiles.length > 0 && (
          <div aria-hidden={!layoutReady || undefined} className={cn("mt-7 flex w-full max-w-2xl flex-col items-center", hiddenUntilReady)}>
            <div className="mb-3 flex flex-wrap items-center justify-center gap-1 rounded-full bg-muted/65 p-1">
              {(["全部", "进度页", "候选岗位", "企业官网"] as const).map((k) => {
                const count = k === "全部" ? allTiles.length : allTiles.filter((t) => t.kind === k).length;
                if (k !== "全部" && count === 0) return null;
                return (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setTileKind(k)}
                    className={cn(
                      "rounded-full px-3 py-1 text-xs font-medium transition-colors",
                      tileKind === k ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                    )}
                  >
                    {k}{k !== "全部" ? ` (${count})` : ""}
                  </button>
                );
              })}
            </div>
            <div className="flex w-full flex-wrap justify-center gap-x-2 gap-y-3">
              {tiles.map((tile) => (
                <button
                  key={tile.key}
                  type="button"
                  title={`${tile.title}\n${tile.url}`}
                  onClick={(event) => onOpen(tile.url, event.metaKey || event.ctrlKey)}
                  onAuxClick={(event) => { if (event.button === 1) onOpen(tile.url, true); }}
                  className="group flex w-[7.5rem] min-w-0 flex-col items-center gap-2 rounded-xl px-2 py-3 transition-colors hover:bg-muted"
                >
                  <span className="relative grid size-12 place-items-center rounded-full bg-muted text-base font-semibold text-foreground/80 group-hover:bg-background">
                    {initial(tile.title)}
                    <tile.icon className="absolute -right-0.5 -bottom-0.5 size-4 rounded-full bg-card p-0.5 text-primary" />
                  </span>
                  <span className="w-full truncate text-center text-xs">{tile.title}</span>
                  <span className="-mt-1.5 text-[10.5px] text-muted-foreground">{tile.kind}</span>
                </button>
              ))}
            </div>
          </div>
        )}
        {recent.length > 0 && (
          <div aria-hidden={!layoutReady || undefined} className={cn("mt-8 w-full max-w-xl", hiddenUntilReady)}>
            <p className="mb-1.5 flex items-center gap-1.5 px-2 text-xs font-medium text-muted-foreground"><Clock className="size-3.5" />最近访问</p>
            <ul>
              {recent.map((entry) => (
                <li key={entry.url}>
                  <button type="button" onClick={(event) => onOpen(entry.url, event.metaKey || event.ctrlKey)} className="flex w-full min-w-0 items-center gap-3 rounded-lg px-2 py-1.5 text-left text-[13px] hover:bg-muted">
                    <span className="min-w-0 truncate">{entry.title || displayUrl(entry.url)}</span>
                    <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{displayUrl(entry.url)}</span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        )}
        <p className="mt-9 flex max-w-xl items-start gap-2 text-center text-xs leading-relaxed text-muted-foreground">
          <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" />
          打开网申页后点右上角「一键填写」或按 ⌘⇧F 自动填表；⌘1~9 快速切标签、⌘⇧A 开关填写助手。
        </p>
      </div>
    </div>
  );
}
