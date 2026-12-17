"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, ArrowUpRight, ChevronDown, ChevronUp, FileCode2, FileText, FolderOpen, Globe, LayoutList, ListTree, Loader2, LocateFixed, RefreshCw, RotateCcw, Search, SkipForward, Stamp, Trash2, Undo2, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { linkContexts, parseMarkdown, type Block, type Inline, type MdLink } from "@/lib/md-lite";
import { appliedFor, listDisplayName, type AppliedCompany } from "@/lib/md-list-match";
import { extractListItems, type ParsedListItem } from "@/lib/md-list-parse";
import { PROGRESS_EVENT, lastOpened, markOpened, nextUnvisited, parseProgress, parseSkipped, readProgressRaw, readScroll, saveScroll, toggleSkipped, unmarkVisited } from "@/lib/md-list-progress";
import { getAppliedCompanies } from "@/lib/actions/md-lists";
import { MdView, type RenderLink } from "@/components/lists/md-view";
import type { AutopilotTabState } from "@/lib/autopilot-engine";
import type { DesktopBridge, DesktopBridgeTab, MdListAddResult, MdListFile } from "@/types/desktop-bridge";

// The bridge only exists in the desktop App; on the server it is "not there".
const noop = () => () => {};
function useDesktopBridge() {
  return useSyncExternalStore(noop, () => window.desktopBridge, () => undefined);
}

/** The file open last, on the 我的清单 page or in the 网申浏览器's 清单 panel alike. */
const LAST_KEY = "lists:last";

function when(ms: number | null) {
  if (!ms) return "";
  const date = new Date(ms);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return date.toDateString() === new Date().toDateString() ? `今天 ${time}` : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

type Doc = { path: string; content: string; name: string; modifiedAt: number };

/** The files opened before, the one being read, and how to change them. */
function useMdLists(bridge: DesktopBridge | undefined) {
  const [files, setFiles] = useState<MdListFile[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);

  const read = useCallback(async (path: string, quiet = false) => {
    if (!bridge?.listsRead) return;
    const result = await bridge.listsRead(path);
    if (result.ok) {
      setDoc((previous) => (previous && previous.path === path && previous.content === result.content ? previous : { path, content: result.content, name: result.name, modifiedAt: result.modifiedAt }));
      setError(null);
    } else if (!quiet) {
      setDoc(null);
      setError(result.message);
    }
  }, [bridge]);

  const open = useCallback((path: string) => {
    setSelected(path);
    try { localStorage.setItem(LAST_KEY, path); } catch { /* no storage */ }
    void read(path);
  }, [read]);

  useEffect(() => {
    if (!bridge?.listsRecent) return;
    let alive = true;
    void bridge.listsRecent().then((list) => {
      if (!alive) return;
      setFiles(list);
      let last: string | null = null;
      try { last = localStorage.getItem(LAST_KEY); } catch { /* no storage */ }
      const pick = list.find((file) => file.path === last && file.exists) ?? list.find((file) => file.exists);
      if (pick) open(pick.path);
    });
    return () => { alive = false; };
  }, [bridge, open]);

  // Edited in another app meanwhile: read again when the window comes back.
  useEffect(() => {
    if (!selected) return;
    const again = () => { if (document.visibilityState === "visible") void read(selected, true); };
    window.addEventListener("focus", again);
    document.addEventListener("visibilitychange", again);
    return () => {
      window.removeEventListener("focus", again);
      document.removeEventListener("visibilitychange", again);
    };
  }, [selected, read]);

  function took(result: MdListAddResult | undefined) {
    if (!result) return;
    setFiles(result.files);
    for (const skipped of result.skipped) toast.error(`${listDisplayName(skipped.name)}：${skipped.reason}`);
    if (result.added[0]) open(result.added[0]);
  }
  async function remove(path: string) {
    const list = await bridge?.listsRemove?.(path);
    if (!list) return;
    setFiles(list);
    if (path === selected) {
      setDoc(null);
      const next = list.find((file) => file.exists)?.path;
      if (next) open(next);
      else setSelected(null);
    }
  }
  return { files, selected, doc, error, open, read, took, remove };
}

function subscribeProgress(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(PROGRESS_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(PROGRESS_EVENT, onChange);
  };
}
// Opening a link from 我的清单 never auto-starts autopilot; users explicitly click 「一键填写」.
const PANEL_VIEW_KEY = "cp.lists.panelView";
function readPanelView(): "cards" | "raw" {
  try {
    return window.localStorage.getItem(PANEL_VIEW_KEY) === "raw" ? "raw" : "cards";
  } catch {
    return "cards";
  }
}

/** Which links of this file were opened, and when. */
function useOpened(path: string | null) {
  const raw = useSyncExternalStore(subscribeProgress, () => readProgressRaw(), () => "");
  return useMemo(() => (path ? parseProgress(raw)[path] : undefined), [raw, path]);
}

/** Which links of this file were manually marked skipped. */
function useSkipped(path: string | null) {
  const raw = useSyncExternalStore(subscribeProgress, () => readProgressRaw(), () => "");
  return useMemo(() => (path ? parseSkipped(raw)[path] : undefined), [raw, path]);
}

/** The parsed file, its links, structured card items, and which of them are companies already applied to. */
function useDocModel(doc: Doc | null, applied: AppliedCompany[]) {
  const parsed = useMemo<Block[] | null>(() => (doc ? parseMarkdown(doc.content) : null), [doc]);
  const contexts = useMemo<Map<Inline, MdLink>>(() => (parsed ? linkContexts(parsed) : new Map()), [parsed]);
  const matches = useMemo(() => new Map([...contexts].map(([node, link]) => [node, appliedFor(link, applied)])), [contexts, applied]);
  const items = useMemo<ParsedListItem[]>(() => (parsed ? extractListItems(parsed) : []), [parsed]);
  const itemMatches = useMemo(() => new Map(items.map((item) => [item.id, appliedFor(item.mdLink, applied)])), [items, applied]);
  const toc = useMemo(() => (parsed ?? []).filter((block): block is Extract<Block, { t: "heading" }> => block.t === "heading" && block.level >= 2 && block.level <= 3), [parsed]);
  const appliedHere = useMemo(() => [...new Map([...matches.values()].filter((match): match is AppliedCompany => !!match).map((match) => [match.name, match])).values()], [matches]);
  const ordered = useMemo(() => [...contexts].map(([node, link]) => ({ href: link.href, applied: !!matches.get(node) })), [contexts, matches]);
  const sites = useMemo(() => new Set(ordered.map((link) => link.href)).size, [ordered]);
  return { parsed, contexts, matches, items, itemMatches, toc, appliedHere, ordered, sites };
}

/** The same page, give or take a trailing slash or #part. */
function samePage(a: string | null | undefined, b: string | null | undefined) {
  const key = (value: string) => {
    try {
      const url = new URL(value);
      return `${url.host}${url.pathname.replace(/\/+$/, "")}${url.search}`.toLowerCase();
    } catch {
      return value.trim().replace(/\/+$/, "").toLowerCase();
    }
  };
  return !!a && !!b && key(a) === key(b);
}

function findLink(root: ParentNode | null, href: string) {
  return root?.querySelector<HTMLElement>(`[data-list-href="${CSS.escape(href)}"]`) ?? null;
}

/**
 * Each web link, with where the user stands with it: a company already in
 * 投递记录, opened from this list before, the one opened last (上次到这里),
 * or the page the 网申浏览器 is showing now (正在看).
 */
function linkRenderer({
  contexts, matches, opened, skipped, last, current, activeHref, anchor, paperStyle = false,
}: {
  contexts: Map<Inline, MdLink>;
  matches: Map<Inline, AppliedCompany | null>;
  opened: Record<string, number> | undefined;
  skipped?: Record<string, number> | undefined;
  last: string | null;
  current?: string | null;
  activeHref?: string | null;
  anchor: (href: string, children: ReactNode, className: string) => ReactNode;
  paperStyle?: boolean;
}): RenderLink {
  return function renderListLink(node, children, key) {
    if (!contexts.has(node)) return <span key={key} title={node.href}>{children}</span>;
    const match = matches.get(node);
    const openedAt = opened?.[node.href];
    const isSkipped = !!skipped?.[node.href];
    const isCurrent = (activeHref && samePage(activeHref, node.href)) || samePage(current, node.href);
    const isLast = !isCurrent && last === node.href;
    return (
      <span
        key={key}
        data-list-href={node.href}
        className={cn(
          "inline-flex max-w-full scroll-my-24 flex-wrap items-baseline gap-x-1.5 gap-y-0.5 rounded-md",
          isCurrent && "-mx-1 bg-primary/10 px-1 ring-1 ring-primary/40",
          isLast && "-mx-1 bg-amber-400/15 px-1 ring-1 ring-amber-500/45",
          isSkipped && !isCurrent && "opacity-60",
        )}
      >
        {anchor(
          node.href,
          paperStyle && !match && !isSkipped ? (
            <>
              <span>{children}</span>
              <span className="ml-1 inline-flex items-center gap-0.5 rounded-full border border-amber-500/35 bg-amber-500/10 px-1.5 py-px text-[10.5px] font-semibold text-amber-800 no-underline transition-all group-hover/link:bg-amber-500 group-hover/link:text-white dark:text-amber-300 dark:group-hover/link:text-amber-950">
                去网申
                <ArrowUpRight className="size-2.5 transition-transform group-hover/link:translate-x-0.5 group-hover/link:-translate-y-0.5" aria-hidden />
              </span>
            </>
          ) : (
            <>{children}<Globe className="size-3 shrink-0 translate-y-0.5" aria-hidden /></>
          ),
          cn(
            "group/link inline-flex items-baseline gap-0.5 break-all text-left font-medium underline underline-offset-2",
            isSkipped
              ? "line-through text-muted-foreground decoration-muted-foreground/40"
              : match
                ? "text-muted-foreground decoration-border hover:text-foreground"
                : openedAt
                  ? "text-violet-700 decoration-violet-500/35 hover:decoration-violet-500 dark:text-violet-300"
                  : paperStyle
                    ? "text-amber-900 decoration-amber-500/40 hover:decoration-amber-600 dark:text-amber-200"
                    : "text-primary decoration-primary/30 hover:decoration-primary",
          ),
        )}
        {isCurrent && <span className="whitespace-nowrap rounded-full bg-primary/15 px-1.5 py-px text-[11px] font-medium text-primary">正在看</span>}
        {isLast && <span className="whitespace-nowrap rounded-full bg-amber-500/20 px-1.5 py-px text-[11px] font-medium text-amber-800 dark:text-amber-200">上次到这里</span>}
        {isSkipped && !isCurrent && <span className="whitespace-nowrap rounded-full bg-muted px-1.5 py-px text-[11px] text-muted-foreground">已跳过</span>}
        {openedAt && !isLast && !isCurrent && !match && !isSkipped && (
          <span className="whitespace-nowrap rounded-full bg-violet-500/10 px-1.5 py-px text-[11px] text-violet-700 dark:text-violet-300" title="从这份清单打开过">打开过 · {when(openedAt)}</span>
        )}
        {match && (
          <span
            className={cn(
              "inline-flex items-center gap-1 whitespace-nowrap px-2 py-px text-[11px] font-semibold",
              paperStyle
                ? match.ended
                  ? "rounded-md border border-dashed border-muted-foreground/35 bg-muted/60 text-muted-foreground"
                  : "-rotate-[1deg] rounded-md border border-emerald-600/35 bg-emerald-500/10 text-emerald-700 shadow-[inset_0_0_0_1px_rgba(16,185,129,0.14)] dark:border-emerald-400/35 dark:text-emerald-300"
                : match.ended
                  ? "rounded-full bg-muted text-muted-foreground"
                  : "rounded-full bg-emerald-500/12 text-emerald-700 dark:text-emerald-300",
            )}
            title={`投递记录里有「${match.name}」${match.count} 个岗位，最远到过${match.stageLabel}${match.ended ? "，流程都已结束" : ""}`}
          >
            {paperStyle && !match.ended && <Stamp className="size-2.5 shrink-0" aria-hidden />}
            已投 {match.count} 个 · {match.ended ? "已结束" : match.stageLabel}
          </span>
        )}
      </span>
    );
  };
}

/** What the colours mean, and how far through the list the user is. */
function ListLegend({ ordered, opened }: { ordered: { href: string; applied: boolean }[]; opened: Record<string, number> | undefined }) {
  const unique = new Map(ordered.map((link) => [link.href, link.applied]));
  const appliedCount = [...unique.values()].filter(Boolean).length;
  const openedCount = [...unique].filter(([href, applied]) => !applied && opened?.[href]).length;
  const left = unique.size - appliedCount - openedCount;
  return (
    <p className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-emerald-500" />已投 {appliedCount}</span>
      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-violet-500" />打开过 {openedCount}</span>
      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-full bg-primary" />还没看 {left}</span>
      <span className="inline-flex items-center gap-1"><span className="size-2 rounded-sm bg-amber-400 ring-1 ring-amber-500/60" />上次到这里</span>
    </p>
  );
}

function TableOfContents({ toc, root }: { toc: Extract<Block, { t: "heading" }>[]; root: () => ParentNode | null }) {
  if (toc.length < 4) return null;
  return (
    <details className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
      <summary className="flex cursor-pointer items-center gap-1.5 text-muted-foreground"><ListTree className="size-4" />目录（{toc.length}）</summary>
      <ul className="mt-2 columns-1 gap-6 space-y-0.5 sm:columns-2">
        {toc.map((heading) => (
          <li key={heading.id} className={cn("break-inside-avoid", heading.level === 3 && "pl-3")}>
            <button type="button" className="text-left text-primary hover:underline" onClick={() => root()?.querySelector(`[id="${CSS.escape(heading.id)}"]`)?.scrollIntoView({ behavior: "smooth", block: "start" })}>{heading.text}</button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * 我的清单: Markdown 投递清单 opened from this computer, read fresh each time.
 * Every web link opens in 网申浏览器 with this list beside the page, so the
 * next one is a click away there; links to companies already in 投递记录 say
 * so, and coming back here lands where the user left off.
 */
export function MdListsClient({ applied }: { applied: AppliedCompany[] }) {
  const bridge = useDesktopBridge();
  const { files, selected, doc, error, open, read, took, remove } = useMdLists(bridge);
  const [dragging, setDragging] = useState(false);
  const { parsed, contexts, matches, toc, appliedHere, ordered, sites } = useDocModel(doc, applied);
  const opened = useOpened(doc?.path ?? null);
  const skipped = useSkipped(doc?.path ?? null);
  const last = lastOpened(opened);
  const next = nextUnvisited(ordered, opened, last, skipped);
  const docRef = useRef<HTMLDivElement>(null);

  // Back on this page: the same spot as when a link was clicked.
  const restoredRef = useRef<string | null>(null);
  const leavingRef = useRef(false);
  const lastRef = useRef(last);
  useEffect(() => { lastRef.current = last; }, [last]);
  useEffect(() => {
    const path = doc?.path;
    if (!path || !parsed || restoredRef.current === path) return;
    leavingRef.current = false;
    const frame = requestAnimationFrame(() => {
      restoredRef.current = path;
      const saved = readScroll("page", path);
      if (saved) window.scrollTo({ top: saved });
      else if (lastRef.current) findLink(docRef.current, lastRef.current)?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [doc?.path, parsed]);
  useEffect(() => {
    const path = doc?.path;
    if (!path) return;
    let frame = 0;
    const onScroll = () => {
      if (leavingRef.current || restoredRef.current !== path) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => saveScroll("page", path, window.scrollY));
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [doc?.path]);

  const browserHref = (href: string) => `/browser?url=${encodeURIComponent(href)}&lists=1`;
  function leaveFor(href: string) {
    if (!doc) return;
    leavingRef.current = true;
    saveScroll("page", doc.path, window.scrollY);
    markOpened(doc.path, href);
  }

  async function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const paths = Array.from(event.dataTransfer.files).map((file) => bridge?.pathForFile?.(file) || "").filter(Boolean);
    if (!paths.length) return void toast.error("没读到文件位置，请用「打开 md 文件」选择");
    took(await bridge?.listsAdd?.(paths));
  }

  const renderLink = linkRenderer({
    contexts, matches, opened, skipped, last, paperStyle: true,
    anchor: (href, children, className) => (
      <Link href={browserHref(href)} title={`在网申浏览器打开（旁边带着这份清单）：${href}`} onClick={() => leaveFor(href)} className={className}>{children}</Link>
    ),
  });

  if (!bridge) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">「我的清单」直接读你电脑上的 .md 文件，请在求职罗盘桌面 App 里打开这一页。</CardContent>
      </Card>
    );
  }
  if (!bridge.listsRecent) {
    return (
      <Card>
        <CardContent className="py-10 text-center text-sm text-muted-foreground">请把求职罗盘桌面 App 更新到最新版。</CardContent>
      </Card>
    );
  }

  const openButton = (
    <Button size="sm" className="w-full justify-center bg-amber-600 text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-amber-950 dark:hover:bg-amber-400" onClick={async () => took(await bridge.listsPick?.())}>
      <FolderOpen className="size-4" />打开 md 文件…
    </Button>
  );

  // Check-in progress percentage for the notebook progress bar
  const uniqueLinks = new Map(ordered.map((link) => [link.href, link.applied]));
  const appliedSiteCount = [...uniqueLinks.values()].filter(Boolean).length;
  const progressPct = sites > 0 ? Math.round((appliedSiteCount / sites) * 100) : 0;

  return (
    <div
      className={cn("relative", dragging && "after:pointer-events-none after:absolute after:inset-0 after:rounded-2xl after:border-2 after:border-dashed after:border-amber-500 after:bg-amber-500/5")}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
      onDrop={onDrop}
    >
      {files && files.length === 0 ? (
        <Card className="rounded-2xl border-amber-500/20 bg-[#fffdf8]/90 dark:bg-card/85">
          <CardContent className="flex flex-col items-center gap-3.5 py-16 text-center">
            <span className="flex size-12 items-center justify-center rounded-2xl bg-amber-500/12 text-amber-600 dark:text-amber-400">
              <Upload className="size-6" />
            </span>
            <p className="max-w-lg text-sm leading-relaxed text-muted-foreground">
              把整理好的投递清单（.md 文件）拖到这里，或点下面的按钮选择。打开过的文件记在左边，每次打开都读最新内容；里面的网申链接点一下就在网申浏览器里打开，清单会跟着显示在网申浏览器右边，填完直接点下一家。
            </p>
            <div className="w-44">{openButton}</div>
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-5 lg:grid-cols-[17rem_minmax(0,1fr)] lg:items-start">
          {/* Left Notebook File Drawer */}
          <aside className="rounded-2xl border border-amber-500/20 bg-[#fffbf2]/80 p-3.5 shadow-xs dark:border-amber-500/15 dark:bg-amber-950/15">
            <div className="space-y-2">
              {openButton}
              <p className="text-center text-[11.5px] text-muted-foreground">支持将 .md 文件直接拖入此页</p>
            </div>

            <div className="mt-4">
              <p className="mb-1.5 px-1.5 text-[11px] font-semibold uppercase tracking-wider text-amber-800/70 dark:text-amber-300/70">
                手账清单 ({files?.length ?? 0})
              </p>
              <ul className="space-y-1">
                {(files ?? []).map((file) => {
                  const isActive = selected === file.path;
                  return (
                    <li
                      key={file.path}
                      className={cn(
                        "group relative flex items-start gap-1 rounded-xl pr-1 transition-all",
                        isActive
                          ? "bg-white/95 shadow-xs ring-1 ring-amber-500/35 dark:bg-amber-500/15 dark:ring-amber-400/30"
                          : "hover:bg-amber-500/[0.06]"
                      )}
                    >
                      {isActive && (
                        <span aria-hidden className="absolute left-0 top-2.5 bottom-2.5 w-[3px] rounded-r-full bg-amber-500" />
                      )}
                      <button
                        type="button"
                        disabled={!file.exists}
                        onClick={() => open(file.path)}
                        className="flex min-w-0 flex-1 items-start gap-2.5 px-3 py-2.5 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60"
                      >
                        <FileText className={cn("mt-0.5 size-4 shrink-0", isActive ? "text-amber-600 dark:text-amber-400" : "text-muted-foreground")} />
                        <span className="min-w-0 flex-1">
                          <span className={cn("block truncate text-[13.5px]", isActive ? "font-semibold text-foreground" : "font-medium")} title={file.path}>
                            {listDisplayName(file.name)}
                          </span>
                          <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
                            {file.exists ? `${file.folder} · ${when(file.modifiedAt)}` : "文件找不到了"}
                          </span>
                        </span>
                      </button>
                      <button
                        type="button"
                        aria-label="从清单里移除（不删除文件）"
                        title="从清单里移除（不删除文件）"
                        onClick={() => remove(file.path)}
                        className="mt-2.5 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                      >
                        <X className="size-3.5" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            </div>

            <p className="mt-4 rounded-xl border border-amber-500/15 bg-amber-500/[0.06] px-3 py-2.5 text-[11.5px] leading-relaxed text-amber-900/80 dark:text-amber-200/80">
              在网申浏览器里也能看清单：工具栏点「清单」，填完一家直接点下一家，不用切回来。
            </p>
          </aside>

          {/* Right Paper & Note Reading Canvas */}
          <Card className="relative min-w-0 overflow-hidden rounded-2xl border-amber-500/20 bg-[#fffdf8]/95 shadow-sm dark:border-amber-500/15 dark:bg-card/90">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-1.5 bg-gradient-to-r from-amber-400/75 via-orange-300/60 to-emerald-400/60"
            />
            <CardContent className="space-y-4 pt-6 sm:px-7">
              {error ? (
                <p className="rounded-xl border border-dashed border-amber-500/30 px-4 py-8 text-center text-sm text-muted-foreground">{error}</p>
              ) : !doc || !parsed ? (
                <p className="py-10 text-center text-sm text-muted-foreground">{selected ? "正在读取手账清单…" : "在左边选一个清单开始打卡"}</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-start gap-3 border-b border-amber-500/15 pb-4">
                    <div className="min-w-0 flex-1">
                      <h2 className="truncate text-lg font-bold tracking-tight text-foreground" title={doc.path}>{listDisplayName(doc.name)}</h2>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {when(doc.modifiedAt)} 修改 · {sites ? `${sites} 个网申链接，点一下在网申浏览器打开` : "没有网页链接"}
                        {appliedHere.length > 0 && ` · 其中 ${appliedHere.length} 家已在投递记录里`}
                      </p>
                    </div>
                    <div className="flex items-center gap-1">
                      <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => read(doc.path)} title="重新读取文件"><RefreshCw className="size-3.5" />刷新</Button>
                      <Button size="sm" variant="ghost" className="h-8 text-xs" onClick={() => bridge.listsReveal?.(doc.path)}><FolderOpen className="size-3.5" />文件夹</Button>
                    </div>
                  </div>

                  {sites > 0 && (
                    <div className="space-y-2.5 rounded-xl border border-amber-500/20 bg-amber-50/55 p-3.5 dark:bg-amber-950/20">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2 text-xs font-semibold text-amber-900 dark:text-amber-200">
                          <span>打卡进度</span>
                          <span className="tabular-nums text-emerald-700 dark:text-emerald-300">{appliedSiteCount} / {sites}</span>
                          <span className="rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[11px] tabular-nums">{progressPct}%</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-1.5">
                          {last && (
                            <Button size="sm" variant="outline" className="h-7 rounded-full border-amber-500/30 bg-background/80 text-xs" onClick={() => findLink(docRef.current, last)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                              <LocateFixed className="size-3.5" />回到上次位置
                            </Button>
                          )}
                          {next && (
                            <Link href={browserHref(next)} onClick={() => leaveFor(next)} className={cn(buttonVariants({ size: "sm" }), "h-7 rounded-full bg-amber-600 text-xs text-white hover:bg-amber-700 dark:bg-amber-500 dark:text-amber-950")}>
                              下一个没投的<ArrowRight className="size-3.5" />
                            </Link>
                          )}
                        </div>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-amber-950/10 dark:bg-white/10">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-amber-500 to-emerald-500 transition-all duration-500"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                      <ListLegend ordered={ordered} opened={opened} />
                    </div>
                  )}

                  {appliedHere.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-emerald-500/15 bg-emerald-500/[0.04] px-3 py-2 text-xs text-muted-foreground">
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-700 dark:text-emerald-300">
                        <Stamp className="size-3" />已投过：
                      </span>
                      <span>
                        {appliedHere.slice(0, 12).map((company) => `${company.name}（${company.ended ? "已结束" : company.stageLabel}）`).join("、")}{appliedHere.length > 12 ? ` 等 ${appliedHere.length} 家` : ""}
                      </span>
                    </div>
                  )}
                  <TableOfContents toc={toc} root={() => docRef.current} />
                  <div ref={docRef} className="pt-1"><MdView doc={parsed} renderLink={renderLink} /></div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

type PanelFilter = "all" | "unvisited" | "applied" | "skipped";

type CardVisualStatus = {
  kind: "filling" | "ready" | "attention" | "current" | "applied" | "skipped" | "opened" | "unvisited";
  label: string;
  barClass: string;
  badgeClass: string;
  spinning?: boolean;
  hint?: string;
};

function resolveCardStatus({
  isCurrent,
  match,
  isSkipped,
  openedAt,
  ap,
}: {
  isCurrent: boolean;
  match: AppliedCompany | null | undefined;
  isSkipped: boolean;
  openedAt: number | undefined;
  ap: AutopilotTabState | undefined;
}): CardVisualStatus {
  if (ap && !ap.quietLook) {
    if (ap.running && (ap.phase === "inspecting" || ap.phase === "navigating" || ap.phase === "filling" || ap.phase === "healing" || ap.phase === "advancing")) {
      const step = ap.stepInfo && ap.stepInfo.total > 1 ? ` ${ap.stepInfo.current}/${ap.stepInfo.total}` : "";
      return {
        kind: "filling",
        label: `填表中${step}`,
        barClass: "bg-sky-500",
        badgeClass: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
        spinning: true,
        hint: ap.pauseReason || (ap.filledCount > 0 ? `已填 ${ap.filledCount} 项` : "自动填表中…"),
      };
    }
    if (ap.phase === "ready_to_submit" || ap.phase === "awaiting_confirm") {
      return {
        kind: "ready",
        label: "待提交",
        barClass: "bg-amber-500",
        badgeClass: "bg-amber-500/15 text-amber-800 dark:text-amber-200",
        hint: ap.filledCount > 0 ? `已填好 ${ap.filledCount} 项，等你核对提交` : "已填好，等你核对提交",
      };
    }
    if (ap.phase === "paused_login") {
      return {
        kind: "attention",
        label: "需登录",
        barClass: "bg-rose-500",
        badgeClass: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
        hint: ap.pauseReason || "需要先登录账号",
      };
    }
    if (ap.phase === "paused_otp_email" || ap.phase === "paused_otp_sms" || ap.phase === "paused_captcha") {
      return {
        kind: "attention",
        label: "需验证",
        barClass: "bg-rose-500",
        badgeClass: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
        hint: ap.pauseReason || "需要完成验证码校验",
      };
    }
    if (ap.phase === "paused_user_input") {
      return {
        kind: "attention",
        label: "需补填",
        barClass: "bg-orange-500",
        badgeClass: "bg-orange-500/15 text-orange-700 dark:text-orange-300",
        hint: ap.pauseReason || "有必填项需手动确认",
      };
    }
    if (ap.phase === "submitted") {
      return {
        kind: "applied",
        label: "已投",
        barClass: "bg-emerald-500",
        badgeClass: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
      };
    }
  }
  if (match) {
    return {
      kind: "applied",
      label: match.ended ? "已结束" : "已投",
      barClass: match.ended ? "bg-muted-foreground/40" : "bg-emerald-500",
      badgeClass: match.ended ? "bg-muted text-muted-foreground" : "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    };
  }
  if (isCurrent) {
    return {
      kind: "current",
      label: "正在看",
      barClass: "bg-primary",
      badgeClass: "bg-primary/15 text-primary",
    };
  }
  if (isSkipped) {
    return {
      kind: "skipped",
      label: "跳过",
      barClass: "bg-muted-foreground/35",
      badgeClass: "bg-muted text-muted-foreground",
    };
  }
  if (openedAt) {
    return {
      kind: "opened",
      label: "打开过",
      barClass: "bg-violet-500/75",
      badgeClass: "bg-violet-500/12 text-violet-700 dark:text-violet-300",
    };
  }
  return {
    kind: "unvisited",
    label: "",
    barClass: "bg-border",
    badgeClass: "",
  };
}

export type MdListsPanelProps = {
  currentUrl: string | null;
  onOpenUrl: (url: string) => void;
  onClose: () => void;
  /** Directly switch to an already-open tab when clicking a card whose page is open */
  onSwitchTab?: (tabId: number) => void;
  /** tabId -> original list href recorded when opened from lists */
  listTabMap?: Record<number, string>;
  /** Currently active tab id in embedded browser */
  activeTabId?: number | null;
  /** Live browser tabs for matching open pages even after redirect */
  tabs?: DesktopBridgeTab[];
  /** Live autopilot states keyed by tabId */
  autopilotStates?: Record<number, AutopilotTabState>;
  /** Incremented whenever an application is recorded (auto or manual) to refresh immediately */
  appliedVersion?: number;
  /** Optional unified top switcher bar (清单 / 助手 / 小欧) */
  headerTabs?: ReactNode;
};

/**
 * 我的清单 beside the page in 网申浏览器: compact card view by default
 * (zero horizontal scroll in 300–380px sidebars) with one-click switch to raw
 * Markdown, search & status filters, live autopilot progress, and tab reuse.
 * Clicking a link only opens the page — never auto-starts autopilot/filling.
 */
export function MdListsPanel({
  currentUrl,
  onOpenUrl,
  onClose,
  onSwitchTab,
  listTabMap,
  activeTabId = null,
  tabs = [],
  autopilotStates,
  appliedVersion = 0,
  headerTabs,
}: MdListsPanelProps) {
  const bridge = useDesktopBridge();
  const { files, selected, doc, error, open, read, took, remove } = useMdLists(bridge);
  const [applied, setApplied] = useState<AppliedCompany[]>([]);
  const { parsed, contexts, matches, items, itemMatches, toc, ordered, sites } = useDocModel(doc, applied);
  const opened = useOpened(doc?.path ?? null);
  const skipped = useSkipped(doc?.path ?? null);
  const last = lastOpened(opened);
  const next = nextUnvisited(ordered, opened, last, skipped);
  const scrollRef = useRef<HTMLDivElement>(null);

  const [viewMode, setViewMode] = useState<"cards" | "raw">(() => readPanelView());
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<PanelFilter>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [dragging, setDragging] = useState(false);

  const toggleExpandJd = (id: string) => {
    setExpandedIds((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const toggleViewMode = () => {
    setViewMode((prev) => {
      const nextMode = prev === "cards" ? "raw" : "cards";
      try { window.localStorage.setItem(PANEL_VIEW_KEY, nextMode); } catch { /* ignore */ }
      return nextMode;
    });
  };

  // 投递记录 changes as the user applies (投递成功后自动记录或手动标记):
  // refresh immediately when appliedVersion increments, or debounced on URL change.
  const prevAppliedVersionRef = useRef(appliedVersion);
  useEffect(() => {
    let alive = true;
    const immediate = appliedVersion !== prevAppliedVersionRef.current;
    prevAppliedVersionRef.current = appliedVersion;
    const delay = immediate ? 0 : 400;
    const timer = window.setTimeout(() => {
      void getAppliedCompanies().then((list) => { if (alive) setApplied(list); }).catch(() => {});
    }, delay);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [currentUrl, appliedVersion]);

  // Reset search/filter when switching to a different list file.
  const [seenDocPath, setSeenDocPath] = useState<string | null>(doc?.path ?? null);
  if ((doc?.path ?? null) !== seenDocPath) {
    setSeenDocPath(doc?.path ?? null);
    setQuery("");
    setFilter("all");
    setExpandedIds({});
  }

  const restoredRef = useRef<string | null>(null);
  const lastRef = useRef(last);
  useEffect(() => { lastRef.current = last; }, [last]);
  useEffect(() => {
    const path = doc?.path;
    if (!path || !parsed || restoredRef.current === path) return;
    const frame = requestAnimationFrame(() => {
      restoredRef.current = path;
      const box = scrollRef.current;
      const saved = readScroll("panel", path);
      if (box && saved) box.scrollTop = saved;
      else if (lastRef.current) findLink(box, lastRef.current)?.scrollIntoView({ block: "center" });
    });
    return () => cancelAnimationFrame(frame);
  }, [doc?.path, parsed]);
  useEffect(() => {
    const box = scrollRef.current;
    const path = doc?.path;
    if (!box || !path) return;
    let frame = 0;
    const onScroll = () => {
      if (restoredRef.current !== path) return;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => saveScroll("panel", path, box.scrollTop));
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      box.removeEventListener("scroll", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [doc?.path, parsed]);

  // Resolve active list href via tabId -> listHref map (survives redirects to /apply/form).
  const activeMappedHref = activeTabId != null ? (listTabMap?.[activeTabId] ?? null) : null;

  // Find an open browser tab corresponding to a list href.
  const findMatchedTab = useCallback((href: string): DesktopBridgeTab | undefined => {
    if (tabs.length === 0) return undefined;
    if (listTabMap) {
      for (const tab of tabs) {
        const mapped = listTabMap[tab.id];
        if (mapped && samePage(mapped, href)) return tab;
      }
    }
    return tabs.find((tab) => samePage(tab.url, href) || samePage(tab.initialUrl, href));
  }, [tabs, listTabMap]);

  function go(href: string) {
    if (doc) markOpened(doc.path, href);
    const existingTab = findMatchedTab(href);
    if (existingTab && onSwitchTab) {
      onSwitchTab(existingTab.id);
      return;
    }
    onOpenUrl(href);
  }

  async function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const paths = Array.from(event.dataTransfer.files).map((file) => bridge?.pathForFile?.(file) || "").filter(Boolean);
    if (!paths.length) return void toast.error("没读到文件位置，请点文件夹图标选择");
    took(await bridge?.listsAdd?.(paths));
  }

  const renderLink = linkRenderer({
    contexts, matches, opened, skipped, last, current: currentUrl, activeHref: activeMappedHref,
    anchor: (href, children, className) => (
      <button type="button" title={`在网申浏览器打开：${href}`} onClick={() => go(href)} className={className}>{children}</button>
    ),
  });

  const existing = (files ?? []).filter((file) => file.exists);
  const canUseCards = items.length > 0;
  const effectiveView: "cards" | "raw" = canUseCards ? viewMode : "raw";

  const counts = useMemo(() => {
    if (items.length > 0) {
      let appliedCount = 0;
      let skippedCount = 0;
      let unvisitedCount = 0;
      for (const item of items) {
        const matchedTab = findMatchedTab(item.href);
        const ap = matchedTab ? autopilotStates?.[matchedTab.id] : undefined;
        const isApplied = !!itemMatches.get(item.id) || ap?.phase === "submitted";
        const isSkip = !!skipped?.[item.href];
        const isOpen = !!opened?.[item.href];
        if (isApplied) appliedCount++;
        else if (isSkip) skippedCount++;
        else if (!isOpen) unvisitedCount++;
      }
      return { all: items.length, unvisited: unvisitedCount, applied: appliedCount, skipped: skippedCount };
    }
    const unique = new Map(ordered.map((link) => [link.href, link.applied]));
    let appliedCount = 0;
    let skippedCount = 0;
    let unvisitedCount = 0;
    for (const [href, isApplied] of unique) {
      if (isApplied) appliedCount++;
      else if (skipped?.[href]) skippedCount++;
      else if (!opened?.[href]) unvisitedCount++;
    }
    return { all: unique.size, unvisited: unvisitedCount, applied: appliedCount, skipped: skippedCount };
  }, [items, itemMatches, ordered, opened, skipped, findMatchedTab, autopilotStates]);

  const groupedItems = useMemo(() => {
    const q = query.trim().toLowerCase();
    const filtered = items.filter((item) => {
      const matchedTab = findMatchedTab(item.href);
      const ap = matchedTab ? autopilotStates?.[matchedTab.id] : undefined;
      const isApplied = !!itemMatches.get(item.id) || ap?.phase === "submitted";
      const isSkip = !!skipped?.[item.href];
      const isOpen = !!opened?.[item.href];

      if (filter === "applied" && !isApplied) return false;
      if (filter === "skipped" && !isSkip) return false;
      if (filter === "unvisited" && (isApplied || isSkip || isOpen)) return false;

      if (q) {
        const hay = `${item.title} ${item.subtitle} ${item.tags.join(" ")} ${item.group} ${item.note} ${item.jdSummary ?? ""} ${item.jdFull ?? ""} ${item.href}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const groups: { name: string; items: ParsedListItem[] }[] = [];
    for (const item of filtered) {
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.name === item.group) {
        lastGroup.items.push(item);
      } else {
        groups.push({ name: item.group, items: [item] });
      }
    }
    return { total: filtered.length, groups };
  }, [items, itemMatches, opened, skipped, filter, query, findMatchedTab, autopilotStates]);

  const filterPills: { id: PanelFilter; label: string; count: number }[] = [
    { id: "all", label: "全部", count: counts.all },
    { id: "unvisited", label: "未看", count: counts.unvisited },
    { id: "applied", label: "已投", count: counts.applied },
    { id: "skipped", label: "跳过", count: counts.skipped },
  ];

  return (
    <div
      className={cn(
        "relative flex min-h-0 flex-1 flex-col",
        dragging && "after:pointer-events-none after:absolute after:inset-1 after:z-20 after:rounded-xl after:border-2 after:border-dashed after:border-primary after:bg-primary/5",
      )}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
      onDrop={onDrop}
    >
      {headerTabs ? (
        headerTabs
      ) : (
        <div className="flex items-center gap-2 border-b px-3 py-2">
          <FileText className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
          <p className="flex-1 text-sm font-medium">我的清单</p>
          <button type="button" aria-label="关闭清单" title="关闭清单" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" /></button>
        </div>
      )}

      {/* Compact file selector + import / refresh / remove / view toggle */}
      <div className="flex items-center gap-1 border-b px-2.5 py-1.5">
        {existing.length > 0 ? (
          <select
            aria-label="选择清单"
            value={selected ?? ""}
            onChange={(event) => open(event.target.value)}
            className="h-7 min-w-0 flex-1 truncate rounded-md border bg-background px-1.5 text-xs"
          >
            {existing.map((file) => <option key={file.path} value={file.path}>{listDisplayName(file.name)}</option>)}
          </select>
        ) : (
          <span className="flex-1 truncate text-xs text-muted-foreground">拖入或选择 .md 清单</span>
        )}
        <button
          type="button"
          aria-label="打开 md 文件"
          title="导入 / 打开 .md 清单文件…"
          onClick={async () => took(await bridge?.listsPick?.())}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <FolderOpen className="size-3.5" />
        </button>
        {doc && (
          <button
            type="button"
            aria-label="刷新清单"
            title={`重新读取文件（${when(doc.modifiedAt)} 修改）`}
            onClick={() => read(doc.path)}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <RefreshCw className="size-3.5" />
          </button>
        )}
        {selected && (
          <button
            type="button"
            aria-label="移除当前清单"
            title="从清单列表中移除（不删除本地文件）"
            onClick={() => void remove(selected)}
            className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
          >
            <Trash2 className="size-3.5" />
          </button>
        )}
        {doc && canUseCards && (
          <button
            type="button"
            aria-label={effectiveView === "cards" ? "切换到原文视图" : "切换到卡片视图"}
            title={effectiveView === "cards" ? "切换到 Markdown 原文视图" : "切换到紧凑卡片视图"}
            onClick={toggleViewMode}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-1.5 text-[11px] font-medium text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            {effectiveView === "cards" ? <><FileCode2 className="size-3" />原文</> : <><LayoutList className="size-3" />卡片</>}
          </button>
        )}
      </div>

      {doc && parsed && sites > 0 && (
        <div className="space-y-1.5 border-b px-2.5 py-2">
          {effectiveView === "cards" && (
            <>
              <div className="relative">
                <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
                <input
                  type="text"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="搜公司、岗位、城市或 JD 关键词…"
                  aria-label="搜索清单条目"
                  className="h-7 w-full rounded-md border bg-background pr-6 pl-7 text-xs outline-none placeholder:text-muted-foreground/70 focus:border-primary/60"
                />
                {query && (
                  <button
                    type="button"
                    aria-label="清空搜索"
                    onClick={() => setQuery("")}
                    className="absolute top-1/2 right-1.5 grid size-4 -translate-y-1/2 place-items-center rounded text-muted-foreground hover:text-foreground"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </div>
              <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="按状态筛选">
                {filterPills.map((pill) => {
                  const active = filter === pill.id;
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setFilter(pill.id)}
                      className={cn(
                        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium transition-colors",
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/70 text-muted-foreground hover:bg-muted hover:text-foreground",
                      )}
                    >
                      <span>{pill.label}</span>
                      <span className={cn("tabular-nums", active ? "text-primary-foreground/85" : "text-muted-foreground/80")}>{pill.count}</span>
                    </button>
                  );
                })}
              </div>
            </>
          )}

          {/* Primary action row: next unvisited + last spot */}
          <div className="flex items-center gap-1.5">
            {next ? (
              <Button
                size="sm"
                className="h-7 flex-1 gap-1 px-2.5 text-xs"
                onClick={() => {
                  go(next);
                  requestAnimationFrame(() => findLink(scrollRef.current, next)?.scrollIntoView({ behavior: "smooth", block: "center" }));
                }}
              >
                下一个没投的<ArrowRight className="size-3.5" />
              </Button>
            ) : (
              <p className="flex-1 truncate text-xs text-muted-foreground">这份清单都看过了</p>
            )}
            {last && (
              <Button
                size="sm"
                variant="outline"
                className="h-7 shrink-0 px-2 text-xs"
                title="滚到上次打开的那一条"
                onClick={() => findLink(scrollRef.current, last)?.scrollIntoView({ behavior: "smooth", block: "center" })}
              >
                <LocateFixed className="size-3.5" />上次位置
              </Button>
            )}
          </div>
        </div>
      )}

      <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto px-2.5 py-2.5">
        {!bridge?.listsRecent ? (
          <p className="py-6 text-center text-sm text-muted-foreground">请把求职罗盘桌面 App 更新到最新版。</p>
        ) : files && files.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <Upload className="size-7 text-muted-foreground" />
            <p className="text-xs leading-relaxed text-muted-foreground">把整理好的投递清单（.md 文件）拖到这里，或点击下方按钮打开。里面的网申链接点一下就在左侧新开标签页，填完直接点下一家。</p>
            <Button size="sm" onClick={async () => took(await bridge.listsPick?.())}><FolderOpen className="size-4" />打开 md 文件…</Button>
          </div>
        ) : error ? (
          <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{error}</p>
        ) : !doc || !parsed ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{selected ? "正在读取…" : "选一个清单"}</p>
        ) : effectiveView === "cards" ? (
          groupedItems.total === 0 ? (
            <div className="flex flex-col items-center gap-2 py-8 text-center">
              <p className="text-xs text-muted-foreground">没有符合筛选条件的条目</p>
              {(query || filter !== "all") && (
                <Button size="sm" variant="outline" className="h-7 text-xs" onClick={() => { setQuery(""); setFilter("all"); }}>
                  清空筛选
                </Button>
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {groupedItems.groups.map((grp, gIdx) => (
                <section key={`${grp.name}-${gIdx}`} className="space-y-1.5">
                  {grp.name && (
                    <div className="flex items-center gap-1.5 px-0.5 pt-0.5">
                      <h3 className="min-w-0 flex-1 truncate text-[11px] font-semibold text-muted-foreground" title={grp.name}>
                        {grp.name}
                      </h3>
                      <span className="shrink-0 text-[10px] tabular-nums text-muted-foreground/70">{grp.items.length}</span>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    {grp.items.map((item) => {
                      const match = itemMatches.get(item.id);
                      const openedAt = opened?.[item.href];
                      const isSkipped = !!skipped?.[item.href];
                      const matchedTab = findMatchedTab(item.href);
                      const isCurrent = matchedTab ? matchedTab.id === activeTabId : samePage(currentUrl, item.href);
                      const ap = matchedTab ? autopilotStates?.[matchedTab.id] : undefined;
                      const visual = resolveCardStatus({ isCurrent, match, isSkipped, openedAt, ap });
                      const jdSummary = item.jdSummary || item.note;
                      const jdFull = item.jdFull || "";
                      const isExpanded = !!expandedIds[item.id];
                      const canExpandJd = Boolean(
                        jdFull && (jdFull.length > jdSummary.length + 12 || jdFull.includes("\n") || jdFull.length > 95),
                      );
                      const tooltip = [
                        item.title,
                        item.subtitle,
                        item.tags.join(" · "),
                        match ? `投递记录：${match.name}（${match.count} 个岗位 · ${match.ended ? "已结束" : match.stageLabel}）` : "",
                        openedAt ? `上次打开：${when(openedAt)}` : "",
                        matchedTab ? "点击切回已打开的标签页" : item.href,
                      ].filter(Boolean).join("\n");

                      return (
                        <div
                          key={item.id}
                          data-list-href={item.href}
                          title={tooltip}
                          className={cn(
                            "group relative flex min-w-0 scroll-my-20 overflow-hidden rounded-lg border transition-colors",
                            isCurrent
                              ? "border-primary/50 bg-primary/[0.06] ring-1 ring-primary/25"
                              : "border-border/70 bg-background hover:border-border hover:bg-muted/35",
                            isSkipped && !isCurrent && "opacity-60",
                          )}
                        >
                          <span className={cn("w-1 shrink-0", visual.barClass)} aria-hidden />
                          <div className="flex min-w-0 flex-1 flex-col">
                            <button
                              type="button"
                              onClick={() => go(item.href)}
                              className="flex min-w-0 w-full flex-col gap-1 px-2.5 py-2 text-left"
                            >
                              {/* Row 1: Bold Company Name + Status Badge */}
                              <div className="flex min-w-0 items-center gap-1.5">
                                <span
                                  className={cn(
                                    "min-w-0 flex-1 truncate text-[13px] font-semibold leading-snug text-foreground",
                                    isSkipped && "line-through text-muted-foreground",
                                  )}
                                >
                                  {item.title}
                                </span>
                                {visual.label && (
                                  <span
                                    className={cn(
                                      "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[10px] font-medium leading-tight",
                                      visual.badgeClass,
                                    )}
                                  >
                                    {visual.spinning && <Loader2 className="size-2.5 animate-spin" />}
                                    {visual.label}
                                  </span>
                                )}
                              </div>

                              {/* Row 2: Specific Role / Link Role */}
                              {item.subtitle && (
                                <p
                                  className={cn(
                                    "line-clamp-2 text-[12px] font-medium leading-snug",
                                    item.linkKind === "portal"
                                      ? "text-muted-foreground"
                                      : "text-foreground/85",
                                  )}
                                >
                                  {item.subtitle}
                                </p>
                              )}

                              {/* Row 3: Compact City / Salary / Rule Tags */}
                              {item.tags.length > 0 && (
                                <div className="flex flex-wrap items-center gap-1 pt-0.5">
                                  {item.tags.map((tag) => (
                                    <span
                                      key={tag}
                                      className="max-w-full truncate rounded bg-muted/75 px-1.5 py-px text-[10px] leading-tight text-muted-foreground"
                                    >
                                      {tag}
                                    </span>
                                  ))}
                                </div>
                              )}

                              {/* Row 4: Live Autopilot Status Hint */}
                              {visual.hint && (
                                <p className={cn(
                                  "truncate text-[11px] leading-snug",
                                  visual.kind === "attention" ? "text-rose-600 dark:text-rose-400" : visual.kind === "ready" ? "text-amber-700 dark:text-amber-300" : "text-sky-700 dark:text-sky-300",
                                )}>
                                  {visual.hint}
                                </p>
                              )}

                              {/* Row 5: Collapsed JD / Core Requirements Summary */}
                              {jdSummary && !isExpanded && (
                                <p className="line-clamp-3 text-[11px] leading-relaxed text-muted-foreground">
                                  {jdSummary}
                                </p>
                              )}
                            </button>

                            {/* Expanded Full JD Content (outside link button so reading/scrolling never navigates) */}
                            {isExpanded && jdFull && (
                              <div className="mx-2.5 mb-1.5 max-h-56 overflow-y-auto whitespace-pre-line rounded-md border border-border/60 bg-muted/45 px-2 py-1.5 text-[11px] leading-relaxed text-foreground/85">
                                {jdFull}
                              </div>
                            )}

                            {/* Expand / Collapse JD Toggle */}
                            {canExpandJd && (
                              <div className="px-2.5 pb-1.5">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    toggleExpandJd(item.id);
                                  }}
                                  className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10.5px] font-medium text-primary/85 hover:bg-primary/10 hover:text-primary"
                                >
                                  {isExpanded ? (
                                    <>收起 JD<ChevronUp className="size-3" /></>
                                  ) : (
                                    <>展开 JD<ChevronDown className="size-3" /></>
                                  )}
                                </button>
                              </div>
                            )}
                          </div>

                          <div className="pointer-events-none absolute top-1 right-1 flex items-center gap-0.5 rounded-md bg-background/95 px-0.5 py-0.5 opacity-0 shadow-xs ring-1 ring-border/70 backdrop-blur-xs transition-opacity group-focus-within:pointer-events-auto group-focus-within:opacity-100 group-hover:pointer-events-auto group-hover:opacity-100">
                            {openedAt && !match && !isSkipped && (
                              <button
                                type="button"
                                aria-label="重置为未看"
                                title="重置为未看"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  unmarkVisited(doc.path, item.href);
                                }}
                                className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                              >
                                <RotateCcw className="size-3" />
                              </button>
                            )}
                            <button
                              type="button"
                              aria-label={isSkipped ? "取消跳过" : "标为跳过"}
                              title={isSkipped ? "取消跳过" : "标为跳过"}
                              onClick={(e) => {
                                e.stopPropagation();
                                toggleSkipped(doc.path, item.href);
                              }}
                              className="grid size-6 place-items-center rounded text-muted-foreground hover:bg-muted hover:text-foreground"
                            >
                              {isSkipped ? <Undo2 className="size-3" /> : <SkipForward className="size-3" />}
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </section>
              ))}
            </div>
          )
        ) : (
          <div className="space-y-3">
            <ListLegend ordered={ordered} opened={opened} />
            <TableOfContents toc={toc} root={() => scrollRef.current} />
            <MdView doc={parsed} renderLink={renderLink} className="text-[13px]" />
          </div>
        )}
      </div>
    </div>
  );
}
