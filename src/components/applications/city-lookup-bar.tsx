"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Filter, Loader2, MapPin, RefreshCw, Sparkles, Undo2, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { lookupApplicationCities, undoApplicationCities, type CityFill } from "@/lib/actions/city-lookup";
import { cn } from "@/lib/utils";

type Run = { state: "running" | "done"; checked: number; total: number; filled: CityFill[] };

/**
 * Compact city-lookup trigger + dropdown menu (replaces the full-width banner):
 * auto-looks up pending cities on visit, shows live progress inline, and keeps
 * all lookup / verify / undo actions one click away without pushing down the board.
 */
export function CityLookupBar({
  missing,
  pending,
  guessed = 0,
  showList,
  onFilterGuessed,
  className,
}: {
  missing: number;
  pending: number;
  guessed?: number;
  showList: boolean;
  onFilterGuessed?: () => void;
  className?: string;
}) {
  const router = useRouter();
  const [run, setRun] = useState<Run | null>(null);
  const [hidden, setHidden] = useState(false);
  const alive = useRef(true);
  const started = useRef(false);

  async function lookup(since?: number) {
    if (run?.state === "running") return;
    setHidden(false);
    const total = since ? missing : pending;
    let current: Run = { state: "running", checked: 0, total, filled: [] };
    setRun(current);
    try {
      while (alive.current) {
        const result = await lookupApplicationCities({ since });
        if (!result.ok) {
          toast.error(result.message);
          break;
        }
        const { filled, tried, left } = result.data;
        current = {
          ...current,
          checked: current.checked + tried,
          total: Math.max(current.total, current.checked + tried + left),
          filled: [...current.filled, ...filled],
        };
        setRun(current);
        if (filled.length) router.refresh();
        if (!tried || !left) break;
      }
    } finally {
      if (alive.current) setRun({ ...current, state: "done" });
    }
  }

  useEffect(() => {
    alive.current = true;
    if (pending > 0 && !started.current) {
      started.current = true;
      void lookup();
    }
    return () => {
      alive.current = false;
    };
    // Once per visit, for what was pending when the page opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function undo(filled: CityFill[]) {
    const result = await undoApplicationCities(filled);
    if (!result.ok) return void toast.error(result.message);
    toast.success("已撤销，这些投递回到没有城市的状态");
    setRun(null);
    router.refresh();
  }

  if (run?.state === "running") {
    return (
      <span
        role="status"
        className={cn(
          "inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-primary/30 bg-primary/8 px-3 text-xs font-medium text-primary tabular-nums",
          className
        )}
      >
        <Loader2 className="size-3.5 shrink-0 animate-spin" />
        <span>
          补城市 {run.checked}/{run.total}
          {run.filled.length ? ` (+${run.filled.length})` : ""}
        </span>
      </span>
    );
  }

  const hasRunResult = Boolean(run && !hidden);
  const hasNotice = !hidden && (missing > 0 || (showList && guessed > 0) || guessed > 0);
  if (!hasRunResult && !hasNotice) return null;

  const badgeCount = missing + guessed;
  const by = (source: CityFill["source"]) =>
    run ? run.filled.filter((fill) => fill.source === source).length : 0;
  const unfound = run ? run.checked - run.filled.length : 0;
  const guessedCount = run ? by("公司所在地") || guessed : guessed;
  const runParts = run
    ? [
        ["岗位页面", by("岗位页面")],
        ["JD", by("JD")],
        ["联网搜索", by("联网搜索")],
        ["按公司推测", by("公司所在地")],
      ]
        .filter(([, count]) => count)
        .map(([label, count]) => `${label} ${count}`)
    : [];

  const summaryText = hasRunResult && run
    ? [
        run.filled.length
          ? `已自动补上 ${run.filled.length} 条投递的城市（${runParts.join(" · ")}）。`
          : "这次没有查到新的城市。",
        by("公司所在地") > 0 ? "推测的在列表里标了「推测」。" : "",
        unfound > 0 ? `还有 ${unfound} 条没查到，可在投递详情手填。` : "",
      ]
        .filter(Boolean)
        .join(" ")
    : [
        missing > 0 ? `有 ${missing} 条投递还没有城市` : "",
        guessed > 0 ? `${missing > 0 ? "" : "有 "}${guessed} 条城市按公司所在地推测` : "",
      ]
        .filter(Boolean)
        .join("，") + "。";

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            type="button"
            variant="outline"
            size="sm"
            title={summaryText}
            className={cn(
              "h-8 shrink-0 gap-1.5 rounded-full border-border/70 bg-card/75 px-2.5 text-xs font-medium text-muted-foreground hover:border-primary/35 hover:text-foreground",
              hasRunResult && run?.filled.length ? "border-primary/35 text-primary" : "",
              className
            )}
          >
            <span className="relative flex items-center">
              <MapPin className="size-3.5" />
              {badgeCount > 0 && (
                <span
                  aria-hidden="true"
                  className="absolute -right-0.5 -top-0.5 size-1.5 rounded-full bg-amber-500"
                />
              )}
            </span>
            <span className="hidden sm:inline">城市提示</span>
            {badgeCount > 0 && (
              <span className="rounded-full bg-muted px-1.5 py-px text-[11px] font-semibold tabular-nums text-foreground">
                {badgeCount}
              </span>
            )}
          </Button>
        }
      />
      <DropdownMenuContent align="end" className="w-72 p-1.5">
        <div className="px-2 py-1.5 text-xs leading-relaxed text-muted-foreground" role="status">
          <p className="font-medium text-foreground">工作城市补全</p>
          <p className="mt-0.5">{summaryText}</p>
        </div>
        <DropdownMenuSeparator />
        {hasRunResult && run ? (
          <>
            {run.filled.length > 0 && (
              <DropdownMenuItem onClick={() => void undo(run.filled)}>
                <Undo2 className="size-3.5 text-muted-foreground" />
                撤销本次自动补全
              </DropdownMenuItem>
            )}
            {unfound > 0 && (
              <DropdownMenuItem onClick={askXiaoou}>
                <Sparkles className="size-3.5 text-primary" />
                让小欧联网查未补全城市
              </DropdownMenuItem>
            )}
            {unfound === 0 && guessedCount > 0 && (
              <DropdownMenuItem onClick={askXiaoouVerifyGuessed}>
                <Sparkles className="size-3.5 text-primary" />
                让小欧核对推测城市
              </DropdownMenuItem>
            )}
            {unfound > 0 && (
              <DropdownMenuItem onClick={() => void lookup(Date.now())}>
                <RefreshCw className="size-3.5 text-muted-foreground" />
                再查一次
              </DropdownMenuItem>
            )}
          </>
        ) : (
          <>
            {missing > 0 && (
              <DropdownMenuItem onClick={() => void lookup(Date.now())}>
                <RefreshCw className="size-3.5 text-muted-foreground" />
                联网查缺失城市（{missing}）
              </DropdownMenuItem>
            )}
            {missing > 0 && (
              <DropdownMenuItem onClick={askXiaoou}>
                <Sparkles className="size-3.5 text-primary" />
                让小欧联网查
              </DropdownMenuItem>
            )}
            {guessed > 0 && onFilterGuessed && (
              <DropdownMenuItem onClick={onFilterGuessed}>
                <Filter className="size-3.5 text-muted-foreground" />
                筛选推测城市（{guessed}）
              </DropdownMenuItem>
            )}
            {guessed > 0 && (
              <DropdownMenuItem onClick={askXiaoouVerifyGuessed}>
                <Sparkles className="size-3.5 text-primary" />
                让小欧核对推测城市
              </DropdownMenuItem>
            )}
          </>
        )}
        {!showList && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={() => setHidden(true)} className="text-muted-foreground">
              <X className="size-3.5" />
              本次访问暂不提示
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** 小欧 digs further: more searches per 投递, read by it, saved by the user's click. */
function askXiaoou() {
  window.dispatchEvent(new CustomEvent("xiaoou:ask", { detail: { text: "帮我联网查一下还没写城市的投递，查到的给我按钮保存", send: true } }));
}

function askXiaoouVerifyGuessed() {
  window.dispatchEvent(new CustomEvent("xiaoou:ask", { detail: { text: "帮我联网核对一下城市是按公司推测的投递，查到确切工作地点的给我按钮保存", send: true } }));
}
