"use client";

import { useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowUpRight, Compass, FolderKanban, GraduationCap, Pin, PinOff, Sparkles } from "lucide-react";
import { toast } from "sonner";
import {
  getPinnedToolsServerSnapshot,
  getPinnedToolsSnapshot,
  subscribePinnedTools,
  togglePinnedTool,
  TOOL_LINKS,
  type ToolGroup,
} from "@/lib/nav-tools";
import { toneForPath } from "@/lib/nav-tone";
import { cn } from "@/lib/utils";

const GROUPS: { id: ToolGroup; hint: string; icon: typeof GraduationCap; accentClass: string }[] = [
  {
    id: "面试备考",
    hint: "针对项目追问、面经复盘与刷题巩固",
    icon: GraduationCap,
    accentClass: "bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300",
  },
  {
    id: "企查与决策",
    hint: "直达官网招聘雷达与 Offer 综合对比",
    icon: Compass,
    accentClass: "bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300",
  },
  {
    id: "材料与记录",
    hint: "常用附件证明、联系人跟进与心态记录",
    icon: FolderKanban,
    accentClass: "bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
  },
];

export function ToolsGrid() {
  const pinnedHrefs = useSyncExternalStore(
    subscribePinnedTools,
    getPinnedToolsSnapshot,
    getPinnedToolsServerSnapshot
  );
  const pinnedSet = new Set(pinnedHrefs);
  const pinnedTools = pinnedHrefs
    .map((href) => TOOL_LINKS.find((item) => item.href === href))
    .filter((item): item is NonNullable<typeof item> => Boolean(item));

  function handleTogglePin(href: string, label: string) {
    const { pinned } = togglePinnedTool(href);
    if (pinned) {
      toast.success(`已将「${label}」置顶到左侧导航栏`);
    } else {
      toast.info(`已从侧边栏取消置顶「${label}」`);
    }
  }

  return (
    <div className="space-y-8">
      {/* Pinned Dock Summary Bar */}
      <div className="surface-card relative overflow-hidden rounded-2xl border border-foreground/[0.06] px-5 py-4">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 right-8 h-32 w-56 rounded-full opacity-55 blur-3xl"
          style={{ background: "radial-gradient(circle, var(--mod-glow-2, #60a5fa), transparent 70%)" }}
        />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <span className="grid size-9 shrink-0 place-items-center rounded-xl bg-primary/10 text-primary">
              <Pin className="size-4" />
            </span>
            <div>
              <p className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
                侧边栏快捷置顶
                <span className="rounded-full bg-foreground/[0.06] px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                  {pinnedTools.length} / {TOOL_LINKS.length}
                </span>
              </p>
              <p className="text-xs text-muted-foreground">
                点击任意工具卡片右上角的图钉，即可把高频子工具固定到左侧「扩展工具」导航区，随时一键直达
              </p>
            </div>
          </div>

          {pinnedTools.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5">
              {pinnedTools.map((tool) => {
                const Icon = tool.icon;
                return (
                  <span
                    key={tool.href}
                    className="inline-flex items-center gap-1.5 rounded-full border border-primary/20 bg-primary/[0.07] py-1 pr-1.5 pl-2.5 text-xs font-medium text-foreground transition-colors hover:border-primary/35"
                  >
                    <Link href={tool.href} className="inline-flex items-center gap-1.5 hover:text-primary">
                      <Icon className="size-3.5 text-primary" />
                      <span>{tool.label}</span>
                    </Link>
                    <button
                      type="button"
                      onClick={() => handleTogglePin(tool.href, tool.label)}
                      title={`取消置顶「${tool.label}」`}
                      aria-label={`取消置顶「${tool.label}」`}
                      className="grid size-4 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-foreground/10 hover:text-foreground"
                    >
                      <PinOff className="size-2.5" />
                    </button>
                  </span>
                );
              })}
            </div>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-foreground/[0.04] px-3 py-1 text-xs text-muted-foreground">
              <Sparkles className="size-3.5 text-primary/70" />
              暂未置顶常用工具
            </span>
          )}
        </div>
      </div>

      {/* Categorized App Store 2.5D Icon Matrix */}
      {GROUPS.map((group) => {
        const items = TOOL_LINKS.filter((item) => item.group === group.id);
        const GroupIcon = group.icon;
        return (
          <section key={group.id} className="space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2 px-0.5">
              <div className="flex items-center gap-2.5">
                <span className={cn("grid size-7 place-items-center rounded-lg", group.accentClass)}>
                  <GroupIcon className="size-3.5" />
                </span>
                <h2 className="text-[15px] font-semibold tracking-tight text-foreground">{group.id}</h2>
                <span className="rounded-full bg-foreground/[0.055] px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
                  {items.length}
                </span>
              </div>
              <span className="text-xs text-muted-foreground">{group.hint}</span>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
              {items.map((tool) => {
                const Icon = tool.icon;
                const isPinned = pinnedSet.has(tool.href);
                return (
                  <div
                    key={tool.href}
                    className={cn(
                      "surface-card group relative overflow-hidden rounded-2xl border transition-all duration-300 ease-(--ease-apple) hover:-translate-y-1 hover:shadow-lg",
                      isPinned
                        ? "border-primary/30 ring-1 ring-primary/15"
                        : "border-foreground/[0.06] hover:border-primary/25"
                    )}
                  >
                    {/* Subtle App Store corner sheen */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute -top-10 -right-10 size-28 rounded-full opacity-0 blur-2xl transition-opacity duration-300 group-hover:opacity-45"
                      style={{ background: "radial-gradient(circle, var(--mod-glow-2, var(--primary)), transparent 70%)" }}
                    />

                    {/* Pin to Sidebar button (sibling to Link for valid accessible HTML) */}
                    <button
                      type="button"
                      onClick={() => handleTogglePin(tool.href, tool.label)}
                      aria-pressed={isPinned}
                      aria-label={isPinned ? `取消置顶「${tool.label}」` : `置顶「${tool.label}」到侧边栏`}
                      title={isPinned ? "已置顶到侧边栏（点击取消）" : "置顶到侧边栏"}
                      className={cn(
                        "absolute top-3.5 right-3.5 z-10 inline-flex items-center justify-center rounded-full transition-all duration-200 ease-(--ease-apple) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
                        isPinned
                          ? "size-6.5 bg-primary/10 text-primary/80 ring-1 ring-primary/18 hover:bg-primary/18 hover:text-primary"
                          : "h-6.5 gap-1 bg-foreground/[0.055] px-2 text-[11px] font-medium text-muted-foreground opacity-0 backdrop-blur-xs hover:bg-foreground/[0.1] hover:text-foreground group-hover:opacity-100 focus-visible:opacity-100"
                      )}
                    >
                      <Pin className={cn("size-3 transition-transform duration-200", isPinned && "rotate-45 fill-current")} />
                      {!isPinned && <span>置顶</span>}
                    </button>

                    <Link
                      href={tool.href}
                      className="flex h-full items-start gap-4 p-5 pr-12"
                    >
                      <span
                        data-tone={toneForPath(tool.href)}
                        className={cn(
                          "cx-icon grid size-12 shrink-0 place-items-center rounded-[15px] shadow-sm transition-transform duration-300 ease-(--ease-apple) group-hover:scale-105 group-hover:-rotate-2",
                          tool.chipClass
                        )}
                      >
                        <Icon className="size-5.5" strokeWidth={1.9} />
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5">
                          <span className="truncate text-[15px] font-semibold tracking-tight text-foreground transition-colors group-hover:text-primary">
                            {tool.label}
                          </span>
                          <ArrowUpRight className="size-3.5 shrink-0 text-muted-foreground/45 transition-all duration-200 group-hover:translate-x-0.5 group-hover:-translate-y-0.5 group-hover:text-primary" />
                        </span>
                        <span className="mt-1 block text-xs leading-relaxed text-muted-foreground">
                          {tool.description}
                        </span>
                        <span className="mt-2.5 inline-flex items-center rounded-md bg-foreground/[0.045] px-2 py-0.5 text-[10.5px] font-medium text-muted-foreground/90">
                          {tool.tag}
                        </span>
                      </span>
                    </Link>
                  </div>
                );
              })}
            </div>
          </section>
        );
      })}
    </div>
  );
}
