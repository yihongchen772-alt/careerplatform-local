"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type DragEvent } from "react";
import Link from "next/link";
import { FileText, FolderOpen, Globe, ListTree, RefreshCw, Upload, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { cn } from "@/lib/utils";
import { linkContexts, parseMarkdown, type Block, type Inline, type MdLink } from "@/lib/md-lite";
import { appliedFor, listDisplayName, type AppliedCompany } from "@/lib/md-list-match";
import { MdView, type RenderLink } from "@/components/lists/md-view";
import type { MdListAddResult, MdListFile } from "@/types/desktop-bridge";

// The bridge only exists in the desktop App; on the server it is "not there".
const noop = () => () => {};
function useDesktopBridge() {
  return useSyncExternalStore(noop, () => window.desktopBridge, () => undefined);
}

const LAST_KEY = "lists:last";

function when(ms: number | null) {
  if (!ms) return "";
  const date = new Date(ms);
  const time = `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
  return date.toDateString() === new Date().toDateString() ? `今天 ${time}` : `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

type Doc = { path: string; content: string; name: string; modifiedAt: number };

/**
 * 我的清单: Markdown 投递清单 opened from this computer, read fresh each time.
 * Every web link opens in 网申浏览器; links to companies already in 投递记录
 * say so, so the same company is not applied to twice by accident.
 */
export function MdListsClient({ applied }: { applied: AppliedCompany[] }) {
  const bridge = useDesktopBridge();
  const [files, setFiles] = useState<MdListFile[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [doc, setDoc] = useState<Doc | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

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
  async function onDrop(event: DragEvent) {
    event.preventDefault();
    setDragging(false);
    const paths = Array.from(event.dataTransfer.files).map((file) => bridge?.pathForFile?.(file) || "").filter(Boolean);
    if (!paths.length) return void toast.error("没读到文件位置，请用「打开 md 文件」选择");
    took(await bridge?.listsAdd?.(paths));
  }

  const parsed = useMemo<Block[] | null>(() => (doc ? parseMarkdown(doc.content) : null), [doc]);
  const contexts = useMemo<Map<Inline, MdLink>>(() => (parsed ? linkContexts(parsed) : new Map()), [parsed]);
  const matches = useMemo(() => new Map([...contexts].map(([node, link]) => [node, appliedFor(link, applied)])), [contexts, applied]);
  const toc = useMemo(() => (parsed ?? []).filter((block): block is Extract<Block, { t: "heading" }> => block.t === "heading" && block.level >= 2 && block.level <= 3), [parsed]);
  const appliedHere = useMemo(() => [...new Map([...matches.values()].filter((match): match is AppliedCompany => !!match).map((match) => [match.name, match])).values()], [matches]);
  const sites = useMemo(() => new Set([...contexts.values()].map((link) => link.href)).size, [contexts]);

  const renderLink: RenderLink = (node, children, key) => {
    if (!contexts.has(node)) return <span key={key} title={node.href}>{children}</span>;
    const match = matches.get(node);
    return (
      <span key={key} className="inline-flex max-w-full flex-wrap items-baseline gap-x-1.5">
        <Link
          href={`/browser?url=${encodeURIComponent(node.href)}`}
          title={`在网申浏览器打开：${node.href}`}
          className={cn("inline-flex items-baseline gap-0.5 break-all font-medium text-primary underline decoration-primary/30 underline-offset-2 hover:decoration-primary", match && "text-primary/75")}
        >
          {children}
          <Globe className="size-3 shrink-0 translate-y-0.5" aria-hidden />
        </Link>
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
              把整理好的投递清单（.md 文件）拖到这里，或点下面的按钮选择。打开过的文件记在左边，每次打开都读最新内容；里面的网申链接点一下就在网申浏览器里打开，投过的公司会标出来。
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
                  {appliedHere.length > 0 && (
                    <p className="text-xs leading-relaxed text-muted-foreground">
                      已投过：{appliedHere.slice(0, 12).map((company) => `${company.name}（${company.ended ? "已结束" : company.stageLabel}）`).join("、")}{appliedHere.length > 12 ? ` 等 ${appliedHere.length} 家` : ""}
                    </p>
                  )}
                  {toc.length >= 4 && (
                    <details className="rounded-lg border bg-muted/30 px-3 py-2 text-sm">
                      <summary className="flex cursor-pointer items-center gap-1.5 text-muted-foreground"><ListTree className="size-4" />目录（{toc.length}）</summary>
                      <ul className="mt-2 columns-1 gap-6 space-y-0.5 sm:columns-2">
                        {toc.map((heading) => (
                          <li key={heading.id} className={cn("break-inside-avoid", heading.level === 3 && "pl-3")}>
                            <button type="button" className="text-left text-primary hover:underline" onClick={() => document.getElementById(heading.id)?.scrollIntoView({ behavior: "smooth", block: "start" })}>{heading.text}</button>
                          </li>
                        ))}
                      </ul>
                    </details>
                  )}
                  <MdView doc={parsed} renderLink={renderLink} />
                </>
              )}
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
