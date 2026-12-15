"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type DragEvent, type ReactNode } from "react";
import Link from "next/link";
import { ArrowRight, FileText, FolderOpen, Globe, ListTree, LocateFixed, RefreshCw, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button, buttonVariants } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import { linkContexts, parseMarkdown, type Block, type Inline, type MdLink } from "@/lib/md-lite";
import { appliedFor, listDisplayName, type AppliedCompany } from "@/lib/md-list-match";
import { PROGRESS_EVENT, lastOpened, markOpened, nextUnvisited, parseProgress, readProgressRaw, readScroll, saveScroll } from "@/lib/md-list-progress";
import { getAppliedCompanies } from "@/lib/actions/md-lists";
import { MdView, type RenderLink } from "@/components/lists/md-view";
import type { DesktopBridge, MdListAddResult, MdListFile } from "@/types/desktop-bridge";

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
// 打开后自动领航 in the side panel: on unless turned off, and remembered.
const LISTS_AUTOPILOT_KEY = "cp.lists.autopilot";
const LISTS_AUTOPILOT_EVENT = "cp-lists-autopilot";
function subscribeListsAutopilot(onChange: () => void) {
  window.addEventListener("storage", onChange);
  window.addEventListener(LISTS_AUTOPILOT_EVENT, onChange);
  return () => {
    window.removeEventListener("storage", onChange);
    window.removeEventListener(LISTS_AUTOPILOT_EVENT, onChange);
  };
}
function readListsAutopilot() {
  try {
    return window.localStorage.getItem(LISTS_AUTOPILOT_KEY) !== "0";
  } catch {
    return true;
  }
}
function useListsAutopilot(): [boolean, (on: boolean) => void] {
  const on = useSyncExternalStore(subscribeListsAutopilot, readListsAutopilot, () => true);
  const set = useCallback((next: boolean) => {
    try {
      window.localStorage.setItem(LISTS_AUTOPILOT_KEY, next ? "1" : "0");
    } catch {
      // Storage full or blocked: the choice holds for this window only.
    }
    window.dispatchEvent(new Event(LISTS_AUTOPILOT_EVENT));
  }, []);
  return [on, set];
}

/** Which links of this file were opened, and when. */
function useOpened(path: string | null) {
  const raw = useSyncExternalStore(subscribeProgress, () => readProgressRaw(), () => "");
  return useMemo(() => (path ? parseProgress(raw)[path] : undefined), [raw, path]);
}

/** The parsed file, its links, and which of them are companies already applied to. */
function useDocModel(doc: Doc | null, applied: AppliedCompany[]) {
  const parsed = useMemo<Block[] | null>(() => (doc ? parseMarkdown(doc.content) : null), [doc]);
  const contexts = useMemo<Map<Inline, MdLink>>(() => (parsed ? linkContexts(parsed) : new Map()), [parsed]);
  const matches = useMemo(() => new Map([...contexts].map(([node, link]) => [node, appliedFor(link, applied)])), [contexts, applied]);
  const toc = useMemo(() => (parsed ?? []).filter((block): block is Extract<Block, { t: "heading" }> => block.t === "heading" && block.level >= 2 && block.level <= 3), [parsed]);
  const appliedHere = useMemo(() => [...new Map([...matches.values()].filter((match): match is AppliedCompany => !!match).map((match) => [match.name, match])).values()], [matches]);
  const ordered = useMemo(() => [...contexts].map(([node, link]) => ({ href: link.href, applied: !!matches.get(node) })), [contexts, matches]);
  const sites = useMemo(() => new Set(ordered.map((link) => link.href)).size, [ordered]);
  return { parsed, contexts, matches, toc, appliedHere, ordered, sites };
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
  contexts, matches, opened, last, current, anchor,
}: {
  contexts: Map<Inline, MdLink>;
  matches: Map<Inline, AppliedCompany | null>;
  opened: Record<string, number> | undefined;
  last: string | null;
  current?: string | null;
  anchor: (href: string, children: ReactNode, className: string) => ReactNode;
}): RenderLink {
  return function renderListLink(node, children, key) {
    if (!contexts.has(node)) return <span key={key} title={node.href}>{children}</span>;
    const match = matches.get(node);
    const openedAt = opened?.[node.href];
    const isCurrent = samePage(current, node.href);
    const isLast = !isCurrent && last === node.href;
    return (
      <span
        key={key}
        data-list-href={node.href}
        className={cn(
          "inline-flex max-w-full scroll-my-24 flex-wrap items-baseline gap-x-1.5 rounded-md",
          isCurrent && "-mx-1 bg-primary/10 px-1 ring-1 ring-primary/40",
          isLast && "-mx-1 bg-amber-400/15 px-1 ring-1 ring-amber-500/45",
        )}
      >
        {anchor(
          node.href,
          <>{children}<Globe className="size-3 shrink-0 translate-y-0.5" aria-hidden /></>,
          cn(
            "inline-flex items-baseline gap-0.5 break-all text-left font-medium underline underline-offset-2",
            match ? "text-primary/70 decoration-primary/25" : openedAt ? "text-violet-700 decoration-violet-500/35 hover:decoration-violet-500 dark:text-violet-300" : "text-primary decoration-primary/30 hover:decoration-primary",
          ),
        )}
        {isCurrent && <span className="whitespace-nowrap rounded-full bg-primary/15 px-1.5 py-px text-[11px] font-medium text-primary">正在看</span>}
        {isLast && <span className="whitespace-nowrap rounded-full bg-amber-500/20 px-1.5 py-px text-[11px] font-medium text-amber-800 dark:text-amber-200">上次到这里</span>}
        {openedAt && !isLast && !isCurrent && !match && (
          <span className="whitespace-nowrap rounded-full bg-violet-500/10 px-1.5 py-px text-[11px] text-violet-700 dark:text-violet-300" title="从这份清单打开过">打开过 · {when(openedAt)}</span>
        )}
        {match && (
          <span
            className={cn("whitespace-nowrap rounded-full px-1.5 py-px text-[11px] font-medium", match.ended ? "bg-muted text-muted-foreground" : "bg-emerald-500/12 text-emerald-700 dark:text-emerald-300")}
            title={`投递记录里有「${match.name}」${match.count} 个岗位，最远到过${match.stageLabel}${match.ended ? "，流程都已结束" : ""}`}
          >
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
  const last = lastOpened(opened);
  const next = nextUnvisited(ordered, opened, last);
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
    contexts, matches, opened, last,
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
    <Button size="sm" onClick={async () => took(await bridge.listsPick?.())}>
      <FolderOpen className="size-4" />打开 md 文件…
    </Button>
  );

  return (
    <div
      className={cn("relative", dragging && "after:pointer-events-none after:absolute after:inset-0 after:rounded-2xl after:border-2 after:border-dashed after:border-primary after:bg-primary/5")}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setDragging(true); } }}
      onDragLeave={(event) => { if (event.currentTarget === event.target) setDragging(false); }}
      onDrop={onDrop}
    >
      {files && files.length === 0 ? (
        <Card>
          <CardContent className="flex flex-col items-center gap-3 py-14 text-center">
            <Upload className="size-8 text-muted-foreground" />
            <p className="max-w-lg text-sm text-muted-foreground">
              把整理好的投递清单（.md 文件）拖到这里，或点下面的按钮选择。打开过的文件记在左边，每次打开都读最新内容；里面的网申链接点一下就在网申浏览器里打开，清单会跟着显示在网申浏览器右边，填完直接点下一家。
            </p>
            {openButton}
          </CardContent>
        </Card>
      ) : (
        <div className="grid gap-4 lg:grid-cols-[16rem_minmax(0,1fr)]">
          <aside className="space-y-2">
            <div className="flex items-center gap-2">{openButton}</div>
            <p className="text-xs text-muted-foreground">也可以把 .md 文件直接拖进来</p>
            <ul className="space-y-1">
              {(files ?? []).map((file) => (
                <li key={file.path} className={cn("group flex items-start gap-1 rounded-lg pr-1 hover:bg-muted", selected === file.path && "bg-primary/8 ring-1 ring-primary/20")}>
                  <button type="button" disabled={!file.exists} onClick={() => open(file.path)} className="flex min-w-0 flex-1 items-start gap-2 px-2.5 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-60">
                    <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate font-medium" title={file.path}>{listDisplayName(file.name)}</span>
                      <span className="block truncate text-xs text-muted-foreground">{file.exists ? `${file.folder} · ${when(file.modifiedAt)}` : "文件找不到了"}</span>
                    </span>
                  </button>
                  <button type="button" aria-label="从清单里移除（不删除文件）" title="从清单里移除（不删除文件）" onClick={() => remove(file.path)} className="mt-2 grid size-6 shrink-0 place-items-center rounded text-muted-foreground opacity-0 hover:bg-background hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100">
                    <X className="size-3.5" />
                  </button>
                </li>
              ))}
            </ul>
            <p className="rounded-lg bg-muted/40 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground">
              在网申浏览器里也能看清单：工具栏点「清单」，填完一家直接点下一家，不用切回来。
            </p>
          </aside>

          <Card className="min-w-0">
            <CardContent className="space-y-4 pt-5">
              {error ? (
                <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{error}</p>
              ) : !doc || !parsed ? (
                <p className="py-6 text-center text-sm text-muted-foreground">{selected ? "正在读取…" : "在左边选一个清单"}</p>
              ) : (
                <>
                  <div className="flex flex-wrap items-center gap-2 border-b pb-3">
                    <div className="min-w-0 flex-1">
                      <p className="truncate font-medium" title={doc.path}>{listDisplayName(doc.name)}</p>
                      <p className="text-xs text-muted-foreground">
                        {when(doc.modifiedAt)} 修改 · {sites ? `${sites} 个网申链接，点一下在网申浏览器打开` : "没有网页链接"}
                        {appliedHere.length > 0 && ` · 其中 ${appliedHere.length} 家已在投递记录里`}
                      </p>
                    </div>
                    <Button size="sm" variant="ghost" onClick={() => read(doc.path)} title="重新读取文件"><RefreshCw className="size-4" />刷新</Button>
                    <Button size="sm" variant="ghost" onClick={() => bridge.listsReveal?.(doc.path)}><FolderOpen className="size-4" />在文件夹中显示</Button>
                  </div>
                  {sites > 0 && (
                    <div className="flex flex-wrap items-center gap-2">
                      <ListLegend ordered={ordered} opened={opened} />
                      <span className="flex-1" />
                      {last && (
                        <Button size="sm" variant="outline" onClick={() => findLink(docRef.current, last)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                          <LocateFixed className="size-4" />回到上次位置
                        </Button>
                      )}
                      {next && (
                        <Link href={browserHref(next)} onClick={() => leaveFor(next)} className={buttonVariants({ size: "sm" })}>
                          下一个没投的<ArrowRight className="size-4" />
                        </Link>
                      )}
                    </div>
                  )}
                  {appliedHere.length > 0 && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      已投过：{appliedHere.slice(0, 12).map((company) => `${company.name}（${company.ended ? "已结束" : company.stageLabel}）`).join("、")}{appliedHere.length > 12 ? ` 等 ${appliedHere.length} 家` : ""}
                    </p>
                  )}
                  <TableOfContents toc={toc} root={() => docRef.current} />
                  <div ref={docRef}><MdView doc={parsed} renderLink={renderLink} /></div>
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}

/**
 * 我的清单 beside the page in 网申浏览器: a link opens in a tab of its own
 * (or goes back to the tab already showing it), so one 网申 is filled after
 * another without leaving the browser.
 */
export function MdListsPanel({ currentUrl, onOpenUrl, onClose }: { currentUrl: string | null; onOpenUrl: (url: string, options?: { autopilot?: boolean }) => void; onClose: () => void }) {
  const bridge = useDesktopBridge();
  const [autopilot, setAutopilot] = useListsAutopilot();
  const { files, selected, doc, error, open, read, took } = useMdLists(bridge);
  const [applied, setApplied] = useState<AppliedCompany[]>([]);
  const { parsed, contexts, matches, toc, ordered, sites } = useDocModel(doc, applied);
  const opened = useOpened(doc?.path ?? null);
  const last = lastOpened(opened);
  const next = nextUnvisited(ordered, opened, last);
  const scrollRef = useRef<HTMLDivElement>(null);

  // 投递记录 changes as the user applies (投递成功后自动记录): read it again as pages change.
  useEffect(() => {
    let alive = true;
    const timer = window.setTimeout(() => {
      void getAppliedCompanies().then((list) => { if (alive) setApplied(list); }).catch(() => {});
    }, 400);
    return () => {
      alive = false;
      window.clearTimeout(timer);
    };
  }, [currentUrl]);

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

  function go(href: string) {
    if (doc) markOpened(doc.path, href);
    onOpenUrl(href, { autopilot: autopilot && !!bridge?.autopilotStart });
  }
  const renderLink = linkRenderer({
    contexts, matches, opened, last, current: currentUrl,
    anchor: (href, children, className) => (
      <button type="button" title={`在新标签页打开：${href}`} onClick={() => go(href)} className={className}>{children}</button>
    ),
  });
  const existing = (files ?? []).filter((file) => file.exists);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-2 border-b px-3 py-2">
        <FileText className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
        <p className="text-sm font-medium">我的清单</p>
        {existing.length > 0 && (
          <select
            aria-label="选择清单"
            value={selected ?? ""}
            onChange={(event) => open(event.target.value)}
            className="h-7 min-w-0 flex-1 truncate rounded-md border bg-background px-1.5 text-xs"
          >
            {existing.map((file) => <option key={file.path} value={file.path}>{listDisplayName(file.name)}</option>)}
          </select>
        )}
        {!existing.length && <span className="flex-1" />}
        <button type="button" aria-label="打开 md 文件" title="打开 md 文件…" onClick={async () => took(await bridge?.listsPick?.())} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><FolderOpen className="size-4" /></button>
        <button type="button" aria-label="关闭清单" title="关闭清单" onClick={onClose} className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" /></button>
      </div>
      {doc && parsed && sites > 0 && (
        <div className="space-y-2 border-b px-3 py-2">
          <ListLegend ordered={ordered} opened={opened} />
          <div className="flex gap-2">
            {next ? (
              <Button size="sm" className="flex-1" onClick={() => {
                go(next);
                requestAnimationFrame(() => findLink(scrollRef.current, next)?.scrollIntoView({ behavior: "smooth", block: "center" }));
              }}>
                下一个没投的<ArrowRight className="size-4" />
              </Button>
            ) : (
              <p className="flex-1 self-center text-xs text-muted-foreground">这份清单都看过了</p>
            )}
            {last && (
              <Button size="sm" variant="outline" title="滚到上次打开的那一条" onClick={() => findLink(scrollRef.current, last)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                <LocateFixed className="size-4" />上次位置
              </Button>
            )}
          </div>
          {bridge?.autopilotStart && (
            <label
              className="flex cursor-pointer items-center gap-2 text-xs text-muted-foreground"
              title="打开岗位页后，领航自动点「投递 / 申请」、填好网申表单，停在网站的提交按钮前（绝不替你提交）。只在飞书、北森、Moka、hotjob、Workday 等认得的网申系统上自动点；没见过的网站由你自己点投递，表单出来后领航接着填；遇到登录、验证码会停下等你。"
            >
              <Checkbox checked={autopilot} onCheckedChange={(checked) => setAutopilot(!!checked)} aria-label="打开岗位后自动领航" />
              打开岗位后自动领航：点投递、填到提交前停下
            </label>
          )}
        </div>
      )}
      <div ref={scrollRef} className="min-h-0 flex-1 space-y-3 overflow-y-auto px-3 py-3">
        {!bridge?.listsRecent ? (
          <p className="py-6 text-center text-sm text-muted-foreground">请把求职罗盘桌面 App 更新到最新版。</p>
        ) : files && files.length === 0 ? (
          <div className="flex flex-col items-center gap-3 py-8 text-center">
            <Upload className="size-7 text-muted-foreground" />
            <p className="text-sm text-muted-foreground">打开一份整理好的投递清单（.md 文件），里面的网申链接点一下就在这里新开标签页，填完直接点下一家。</p>
            <Button size="sm" onClick={async () => took(await bridge.listsPick?.())}><FolderOpen className="size-4" />打开 md 文件…</Button>
          </div>
        ) : error ? (
          <p className="rounded-lg border border-dashed px-3 py-6 text-center text-sm text-muted-foreground">{error}</p>
        ) : !doc || !parsed ? (
          <p className="py-6 text-center text-sm text-muted-foreground">{selected ? "正在读取…" : "选一个清单"}</p>
        ) : (
          <>
            <div className="flex items-center gap-1 text-xs text-muted-foreground">
              <span className="min-w-0 flex-1 truncate">{when(doc.modifiedAt)} 修改 · {sites} 个链接</span>
              <button type="button" onClick={() => read(doc.path)} className="inline-flex items-center gap-1 rounded px-1 hover:bg-muted hover:text-foreground"><RefreshCw className="size-3" />刷新</button>
            </div>
            <TableOfContents toc={toc} root={() => scrollRef.current} />
            <MdView doc={parsed} renderLink={renderLink} className="text-[13px]" />
          </>
        )}
      </div>
    </div>
  );
}
