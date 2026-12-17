"use client";

import { Suspense, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  CalendarPlus,
  ChevronRight,
  ClipboardList,
  Database,
  FileText,
  Globe,
  Laptop,
  LayoutDashboard,
  ListChecks,
  ListTodo,
  Menu,
  MessageSquare,
  Moon,
  Palette,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Send,
  Settings,
  Sparkles,
  Sun,
  TrendingUp,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { useThemeSettings } from "@/components/theme-provider";
import { type ThemeMode } from "@/lib/theme";
import {
  getPinnedToolsServerSnapshot,
  getPinnedToolsSnapshot,
  subscribePinnedTools,
  TOOL_LINKS,
} from "@/lib/nav-tools";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetTitle } from "@/components/ui/sheet";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { newThingHref, type NewThing } from "@/lib/use-open-from-query";
import { CommandPalette } from "@/components/layout/command-palette";
import { BrandMark } from "@/components/brand-mark";
import { moduleForPath, toneForPath, type Tone } from "@/lib/nav-tone";
import { ProfileSwitcher } from "@/components/dashboard/profile-switcher";
import { CompactTrackPill, SidebarTrackSwitcher } from "@/components/layout/track-switcher";
import { ModuleAmbienceToggle, ThemePackGrid } from "@/components/theme/theme-gallery";
import type { TrackFilter } from "@/lib/recruitment-track";

type NavLink = { href: string; label: string; icon: LucideIcon; chipClass: string };

type TodayItem = { key: string; when: string; who: string; relative: string; kind: string };
type Today = { count: number; labels: string[]; items: TodayItem[]; dateLabel: string };

/**
 * How many 面试 / 笔试 are today, for the badge beside 日程 and the persistent
 * single-line 今日焦点 bar. Polled: the sidebar stays mounted across pages.
 */
function useTodaySchedule(): Today {
  const [today, setToday] = useState<Today>({ count: 0, labels: [], items: [], dateLabel: "" });
  useEffect(() => {
    let alive = true;
    async function load() {
      try {
        const res = await fetch("/api/upcoming?days=1", { cache: "no-store" });
        if (!res.ok) return;
        const data = (await res.json()) as { today: number; items: (TodayItem & { label: string; source: string })[] };
        const booked = data.items.filter((item) => item.source !== "mail");
        const dateLabel = new Date().toLocaleDateString("zh-CN", { month: "numeric", day: "numeric", weekday: "short" });
        if (alive) {
          setToday({
            count: data.today,
            labels: booked.slice(0, 4).map((item) => `${item.label}（${item.relative}）`),
            items: booked.slice(0, 2),
            dateLabel,
          });
        }
      } catch {
        // Offline or starting up: keep what is shown.
      }
    }
    const first = setTimeout(load, 0);
    const timer = setInterval(load, 60_000);
    window.addEventListener("focus", load);
    return () => {
      alive = false;
      clearTimeout(first);
      clearInterval(timer);
      window.removeEventListener("focus", load);
    };
  }, []);
  return today;
}

// v4.0 Navigation architecture: 工作台 · 网申战线 (with 我的清单 promoted) · 备考与成长
const groups: { label: string | null; links: NavLink[] }[] = [
  {
    label: "工作台",
    links: [
      { href: "/dashboard", label: "总览", icon: LayoutDashboard, chipClass: "bg-blue-500/12 text-blue-600 dark:bg-blue-400/15 dark:text-blue-300" },
      { href: "/calendar", label: "日程", icon: CalendarDays, chipClass: "bg-rose-500/12 text-rose-600 dark:bg-rose-400/15 dark:text-rose-300" },
    ],
  },
  {
    label: "网申战线",
    links: [
      { href: "/leads", label: "秋招信息库", icon: Database, chipClass: "bg-orange-500/12 text-orange-600 dark:bg-orange-400/15 dark:text-orange-300" },
      { href: "/pool", label: "候选岗位池", icon: ListChecks, chipClass: "bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300" },
      { href: "/lists", label: "我的清单", icon: ClipboardList, chipClass: "bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300" },
      { href: "/browser", label: "网申浏览器", icon: Globe, chipClass: "bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300" },
      { href: "/applications", label: "投递记录", icon: Send, chipClass: "bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300" },
    ],
  },
  {
    label: "备考与成长",
    links: [
      { href: "/resumes", label: "简历与资料", icon: FileText, chipClass: "bg-teal-500/12 text-teal-600 dark:bg-teal-400/15 dark:text-teal-300" },
      { href: "/mock-interview", label: "AI 模拟面试", icon: MessageSquare, chipClass: "bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300" },
      { href: "/insights", label: "转化率洞察", icon: TrendingUp, chipClass: "bg-fuchsia-500/12 text-fuchsia-600 dark:bg-fuchsia-400/15 dark:text-fuchsia-300" },
    ],
  },
];

const toolsLink: NavLink = {
  href: "/tools",
  label: "工具箱",
  icon: Wrench,
  chipClass: "bg-slate-500/12 text-slate-600 dark:bg-slate-400/15 dark:text-slate-300",
};

const settingsLink: NavLink = {
  href: "/settings",
  label: "设置",
  icon: Settings,
  chipClass: "bg-zinc-500/12 text-zinc-600 dark:bg-zinc-400/15 dark:text-zinc-300",
};

const allLinks = [...groups.flatMap((g) => g.links), toolsLink, ...TOOL_LINKS, settingsLink];

export function currentPageLabel(pathname: string): string {
  const match = allLinks
    .filter((l) => pathname.startsWith(l.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return match?.label ?? "求职罗盘";
}

function NavItem({
  link,
  active,
  collapsed = false,
  onNavigate,
  badge,
}: {
  link: NavLink;
  active: boolean;
  collapsed?: boolean;
  onNavigate?: () => void;
  badge?: { text: string; title: string } | null;
}) {
  const Icon = link.icon;
  return (
    <Link
      href={link.href}
      onClick={onNavigate}
      title={badge?.title ? `${link.label} · ${badge.title}` : link.label}
      aria-label={collapsed ? link.label : undefined}
      aria-current={active ? "page" : undefined}
      className={cn(
        "group/nav relative flex h-8 items-center rounded-xl text-[13px] transition-all duration-200 ease-(--ease-apple)",
        collapsed ? "justify-center px-0" : "gap-2.5 px-2",
        active
          ? "nav-active font-semibold"
          : "text-muted-foreground hover:bg-foreground/[0.045] hover:text-foreground"
      )}
    >
      <span
        data-tone={toneForPath(link.href)}
        className={cn(
          "nav-item-chip cx-icon grid size-[22px] shrink-0 place-items-center rounded-[7px] transition-all duration-200 ease-(--ease-apple)",
          active
            ? "bg-primary text-primary-foreground shadow-[0_2px_8px_-2px_var(--mod-accent,var(--primary))]"
            : cn(link.chipClass, "group-hover/nav:scale-105")
        )}
      >
        <Icon className="size-3.5 shrink-0" strokeWidth={active ? 2.1 : 1.8} />
      </span>
      {!collapsed && <span className="truncate">{link.label}</span>}
      {collapsed && badge && (
        <span className="absolute top-1 right-1.5 size-2 rounded-full bg-amber-500 ring-2 ring-card" />
      )}
      {!collapsed && badge ? (
        <span className="ml-auto rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-700 tabular-nums dark:text-amber-300">
          {badge.text}
        </span>
      ) : !collapsed && active ? (
        <span
          className="nav-active-dot ml-auto size-1.5 rounded-full opacity-80"
          style={{ backgroundColor: "var(--mod-accent, var(--primary))" }}
        />
      ) : null}
    </Link>
  );
}

function NavContent({
  userLabel,
  initialTrack = "all",
  collapsed = false,
  onToggleCollapse,
  onSearchClick,
  onNavigate,
}: {
  userLabel: string;
  initialTrack?: TrackFilter;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  onSearchClick: () => void;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  const isActive = (href: string) => pathname === href || pathname.startsWith(`${href}/`);
  const pinnedToolHrefs = useSyncExternalStore(
    subscribePinnedTools,
    getPinnedToolsSnapshot,
    getPinnedToolsServerSnapshot
  );
  const pinnedToolSet = new Set(pinnedToolHrefs);
  const pinnedTools: NavLink[] = pinnedToolHrefs
    .map((href) => TOOL_LINKS.find((item) => item.href === href))
    .filter((item): item is NonNullable<typeof item> => Boolean(item))
    .map((item) => ({
      href: item.href,
      label: item.label,
      icon: item.icon,
      chipClass: item.chipClass,
    }));
  const today = useTodaySchedule();
  const todayBadge =
    today.count > 0
      ? { text: `今天 ${today.count}`, title: `今天的安排：\n${today.labels.join("\n")}` }
      : null;

  return (
    <div className={cn("flex h-full flex-col py-3", collapsed ? "px-1.5" : "px-2.5")}>
      {/* Layer 1: Compact 1-Row Workspace Header (Brand + Profile + Track + Collapse) */}
      {collapsed ? (
        <div className="flex flex-col items-center gap-1.5">
          <div className="flex flex-col items-center gap-1.5">
            <BrandMark className="size-7 shrink-0 rounded-[9px] shadow-xs" />
            {onToggleCollapse && (
              <button
                type="button"
                onClick={onToggleCollapse}
                aria-label="展开侧边栏"
                title="展开侧边栏"
                className="grid size-7 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
              >
                <PanelLeftOpen className="size-4" />
              </button>
            )}
          </div>
          <ProfileSwitcher userLabel={userLabel} collapsed />
          <Suspense fallback={null}>
            <SidebarTrackSwitcher initialTrack={initialTrack} collapsed />
          </Suspense>
        </div>
      ) : (
        <div className="flex h-9 items-center gap-1 px-1">
          <BrandMark className="size-6 shrink-0 rounded-[8px] shadow-xs" />
          <ProfileSwitcher userLabel={userLabel} compactHeader />
          <Suspense fallback={null}>
            <CompactTrackPill initialTrack={initialTrack} />
          </Suspense>
          {onToggleCollapse && (
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-label="收起侧边栏"
              title="收起侧边栏（为网申浏览器留出更多宽度）"
              className="grid size-6 shrink-0 place-items-center rounded-lg text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
            >
              <PanelLeftClose className="size-3.5" />
            </button>
          )}
        </div>
      )}

      {/* Layer 2: Command Bar (Frosted Search Capsule + Primary Quick Create) */}
      <div className={cn("mt-2 flex gap-1.5", collapsed && "flex-col")}>
        <button
          type="button"
          onClick={onSearchClick}
          title="搜索投递 / 岗位 / 页面，或输入 > 闪记 (⌘K)"
          aria-label={collapsed ? "搜索投递 / 岗位" : undefined}
          className={cn(
            "cx-search flex h-8 min-w-0 items-center rounded-xl border border-foreground/[0.07] bg-foreground/[0.035] text-[12.5px] text-muted-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.5)] transition-all duration-200 hover:border-primary/30 hover:bg-foreground/[0.06] hover:text-foreground dark:shadow-none",
            collapsed ? "w-full justify-center px-0" : "flex-1 gap-2 px-2.5"
          )}
        >
          <Search className="size-3.5 shrink-0 text-primary/80" />
          {!collapsed && (
            <>
              <span className="truncate">搜索或闪记</span>
              <kbd className="ml-auto hidden rounded-md border border-foreground/10 bg-card/80 px-1.5 py-0.5 font-sans text-[10px] font-medium text-muted-foreground/80 shadow-2xs md:inline">
                ⌘K
              </kbd>
            </>
          )}
        </button>
        <QuickCreateMenu collapsed={collapsed} onNavigate={onNavigate} />
      </div>

      {/* Main Navigation Groups */}
      <nav aria-label="主导航" className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto pr-0.5">
        {groups.map((group) => (
          <div key={group.label ?? "main"} className="space-y-0.5">
            {group.label && !collapsed && (
              <p className="px-2 pb-0.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground/55 uppercase">
                {group.label}
              </p>
            )}
            {group.links.map((link) => (
              <NavItem
                key={link.href}
                link={link}
                collapsed={collapsed}
                active={isActive(link.href)}
                onNavigate={onNavigate}
                badge={link.href === "/calendar" ? todayBadge : null}
              />
            ))}
          </div>
        ))}

        <div className="space-y-0.5 pt-0.5">
          {!collapsed && (
            <p className="px-2 pb-0.5 text-[10.5px] font-semibold tracking-wider text-muted-foreground/55 uppercase">
              扩展工具
            </p>
          )}
          <NavItem
            link={toolsLink}
            collapsed={collapsed}
            active={
              isActive(toolsLink.href) ||
              TOOL_LINKS.some((link) => !pinnedToolSet.has(link.href) && isActive(link.href))
            }
            onNavigate={onNavigate}
          />
          {pinnedTools.map((tool) => (
            <NavItem
              key={tool.href}
              link={tool}
              collapsed={collapsed}
              active={isActive(tool.href)}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      </nav>

      {/* Bottom Persistent Single-Line Today Focus Bar */}
      {!collapsed && <TodayFocusBar today={today} onNavigate={onNavigate} />}

      {/* Bottom Utility Toolbar: Settings + Theme Gallery + Dark/Light Toggle */}
      <div className="mt-2 border-t border-(--sidebar-edge) pt-2">
        <div className={cn("flex items-center", collapsed ? "flex-col gap-1" : "gap-1")}>
          <div className={collapsed ? "w-full" : "min-w-0 flex-1"}>
            <NavItem
              link={settingsLink}
              collapsed={collapsed}
              active={isActive(settingsLink.href)}
              onNavigate={onNavigate}
            />
          </div>
          <QuickThemeGallery />
          <ThemeToggle />
        </div>
      </div>
    </div>
  );
}

const CREATE_ITEMS: { thing: NewThing; path: string; label: string; hint: string; icon: LucideIcon; tone: Tone }[] = [
  { thing: "application", path: "/applications", label: "投递记录", hint: "记下刚投的一家", icon: Send, tone: "indigo" },
  { thing: "schedule", path: "/calendar", label: "日程", hint: "面试、笔试、截止日", icon: CalendarPlus, tone: "red" },
  { thing: "task", path: "/dashboard", label: "待办", hint: "要做的一件小事", icon: ListTodo, tone: "orange" },
  { thing: "position", path: "/pool", label: "候选岗位", hint: "贴个链接或 JD，先存着", icon: ListChecks, tone: "green" },
];

/** 「新建」: each item opens its page's own dialog (?new=…), from wherever you are. */
function QuickCreateMenu({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const router = useRouter();
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="新建"
        title="新建投递记录、日程、待办或候选岗位"
        className={cn(
          "cx-create btn-primary grid h-8 shrink-0 place-items-center rounded-xl text-primary-foreground transition-all duration-200 ease-(--ease-apple) outline-none hover:brightness-110 focus-visible:ring-3 focus-visible:ring-ring/40",
          collapsed ? "w-full" : "w-8"
        )}
      >
        <Plus className="size-4" strokeWidth={2.4} />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="right" align="start" sideOffset={10} className="w-64 p-1.5">
        <DropdownMenuGroup>
          <DropdownMenuLabel className="px-2 pt-1 pb-1.5 text-xs font-medium text-muted-foreground">新建</DropdownMenuLabel>
          {CREATE_ITEMS.map((item) => {
            const Icon = item.icon;
            return (
              <DropdownMenuItem
                key={item.thing}
                className="gap-2.5 px-2 py-1.5"
                onClick={() => {
                  onNavigate?.();
                  router.push(newThingHref(item.path, item.thing));
                }}
              >
                <span data-tone={item.tone} className="cx-icon grid size-7 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="size-3.5" />
                </span>
                <span className="min-w-0">
                  <span className="block text-[13px] font-medium leading-tight">{item.label}</span>
                  <span className="block truncate text-[11.5px] leading-tight text-muted-foreground">{item.hint}</span>
                </span>
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** v4.0 Persistent single-line Today Focus pill (never disappears on compact laptop screens). */
function TodayFocusBar({ today, onNavigate }: { today: Today; onNavigate?: () => void }) {
  const first = today.items[0];
  const extraCount = Math.max(0, today.count - 1);

  return (
    <Link
      href="/calendar"
      onClick={onNavigate}
      title={
        today.labels.length > 0
          ? `今日日程：\n${today.labels.join("\n")}`
          : "查看日程与面试倒计时"
      }
      className="group/today mt-2 flex h-8 items-center gap-2 rounded-xl border border-foreground/[0.07] bg-foreground/[0.03] px-2.5 text-[11.5px] transition-all duration-200 ease-(--ease-apple) hover:border-foreground/[0.12] hover:bg-foreground/[0.055]"
    >
      <span
        className={cn(
          "size-1.5 shrink-0 rounded-full",
          first ? "animate-pulse bg-amber-500" : "bg-emerald-500/80"
        )}
      />
      {first ? (
        <>
          <span className="shrink-0 font-medium tabular-nums text-muted-foreground">{first.when}</span>
          <span className="min-w-0 flex-1 truncate font-medium text-foreground/90">{first.who}</span>
          {extraCount > 0 && (
            <span className="shrink-0 rounded-full bg-amber-500/15 px-1.5 py-0.5 text-[10px] font-semibold leading-none text-amber-700 tabular-nums dark:text-amber-300">
              +{extraCount}
            </span>
          )}
        </>
      ) : (
        <span className="min-w-0 flex-1 truncate text-muted-foreground">
          {today.dateLabel ? `${today.dateLabel} · 无面试，适合冲网申` : "今日焦点 · 查看日程"}
        </span>
      )}
      <ChevronRight className="size-3 shrink-0 text-muted-foreground/60 transition-transform group-hover/today:translate-x-0.5" />
    </Link>
  );
}

/**
 * v4.0 Theme Gallery popover: 5 curated full-device Theme Packs with real
 * miniature UI previews + Module Ambience toggle + Light/Dark/Auto switch.
 */
function QuickThemeGallery() {
  const { mode, pack, moduleAmbience, setMode, applyPack, setModuleAmbience } = useThemeSettings();
  const modes: { id: ThemeMode; label: string; icon: typeof Sun }[] = [
    { id: "light", label: "浅色", icon: Sun },
    { id: "dark", label: "深色", icon: Moon },
    { id: "system", label: "自动", icon: Laptop },
  ];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        aria-label="打开主题画廊"
        title="主题画廊 · 5 套整机皮肤与模块氛围"
        className="grid size-8 shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground outline-none"
      >
        <Palette className="size-4" />
      </DropdownMenuTrigger>
      <DropdownMenuContent side="top" align="start" sideOffset={8} className="max-h-[84vh] w-[336px] overflow-y-auto p-3">
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground">
              <Sparkles className="size-3.5 text-primary" />
              主题画廊 · 整机皮肤
            </span>
            <Link
              href="/settings?tab=appearance"
              className="text-[11px] font-medium text-primary hover:underline"
            >
              进阶混搭 →
            </Link>
          </div>

          <div className="grid grid-cols-3 gap-1 rounded-xl bg-muted/70 p-1">
            {modes.map((m) => {
              const Icon = m.icon;
              const active = mode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setMode(m.id)}
                  className={cn(
                    "flex h-7 items-center justify-center gap-1 rounded-lg text-xs font-medium transition-all",
                    active ? "bg-card text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <Icon className="size-3.5" />
                  {m.label}
                </button>
              );
            })}
          </div>

          <ThemePackGrid activePack={pack} onSelect={applyPack} compact />

          <ModuleAmbienceToggle
            enabled={moduleAmbience}
            onChange={setModuleAmbience}
            compact
          />
        </div>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/** Light / dark in one click; 跟随系统 and the rest are in 设置 → 外观. */
function ThemeToggle() {
  const { mode, setMode } = useThemeSettings();
  const systemDark = useSyncExternalStore(
    (change) => {
      const query = window.matchMedia("(prefers-color-scheme: dark)");
      query.addEventListener("change", change);
      return () => query.removeEventListener("change", change);
    },
    () => window.matchMedia("(prefers-color-scheme: dark)").matches,
    () => false
  );
  const dark = mode === "dark" || (mode === "system" && systemDark);
  return (
    <button
      type="button"
      onClick={() => setMode(dark ? "light" : "dark")}
      aria-label={dark ? "切换到浅色模式" : "切换到深色模式"}
      title={dark ? "切换到浅色模式" : "切换到深色模式"}
      className="grid size-8 shrink-0 place-items-center rounded-xl text-muted-foreground transition-colors hover:bg-foreground/[0.06] hover:text-foreground"
    >
      {dark ? <Sun className="size-4" /> : <Moon className="size-4" />}
    </button>
  );
}

const SIDEBAR_STORAGE_KEY = "careerplatform.sidebar.collapsed";

function readSidebarCollapsed() {
  try {
    return window.localStorage.getItem(SIDEBAR_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function subscribeSidebar(onStoreChange: () => void) {
  const onCustom = () => onStoreChange();
  window.addEventListener("cp:sidebar-toggle", onCustom);
  window.addEventListener("storage", onCustom);
  return () => {
    window.removeEventListener("cp:sidebar-toggle", onCustom);
    window.removeEventListener("storage", onCustom);
  };
}

export function DashboardNav({ userLabel, initialTrack = "all" }: { userLabel: string; initialTrack?: TrackFilter }) {
  const pathname = usePathname();
  const moduleId = moduleForPath(pathname);
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const collapsed = useSyncExternalStore(subscribeSidebar, readSidebarCollapsed, () => false);

  function toggleCollapse() {
    try {
      window.localStorage.setItem(SIDEBAR_STORAGE_KEY, collapsed ? "0" : "1");
    } catch {
      // Ignore storage errors.
    }
    window.dispatchEvent(new Event("cp:sidebar-toggle"));
  }

  return (
    <>
      <CommandPalette open={searchOpen} onOpenChange={setSearchOpen} />

      {/* Desktop sidebar — Arc + macOS floating island (232px expanded, 64px Icon Rail collapsed). */}
      <aside
        data-module={moduleId}
        data-collapsed={collapsed ? "true" : "false"}
        className={cn(
          "app-sidebar cx-side hidden shrink-0 border-r border-(--sidebar-edge) bg-(--sidebar-surface) backdrop-blur-xl transition-[width] duration-200 ease-(--ease-apple) md:block print:hidden",
          collapsed ? "w-16" : "w-[232px]"
        )}
      >
        <div className="sticky top-0 h-screen overflow-y-auto">
          <NavContent
            userLabel={userLabel}
            initialTrack={initialTrack}
            collapsed={collapsed}
            onToggleCollapse={toggleCollapse}
            onSearchClick={() => setSearchOpen(true)}
          />
        </div>
      </aside>

      {/* Mobile top bar */}
      <header className="fixed inset-x-0 top-0 z-40 flex h-[calc(3.5rem+env(safe-area-inset-top))] items-center gap-2 border-b bg-card/80 px-3 pt-[env(safe-area-inset-top)] backdrop-blur-xl md:hidden print:hidden">
        <Button
          variant="ghost"
          size="icon"
          aria-label="打开菜单"
          onClick={() => setDrawerOpen(true)}
        >
          <Menu className="size-5" />
        </Button>
        <span className="font-semibold">{currentPageLabel(pathname)}</span>
        <Button
          variant="ghost"
          size="icon"
          aria-label="搜索"
          className="ml-auto"
          onClick={() => setSearchOpen(true)}
        >
          <Search className="size-5" />
        </Button>
      </header>

      {/* Mobile drawer */}
      <Sheet open={drawerOpen} onOpenChange={setDrawerOpen}>
        <SheetContent side="left" className="cx-side w-72 p-0">
          <SheetTitle className="sr-only">导航菜单</SheetTitle>
          <NavContent
            userLabel={userLabel}
            initialTrack={initialTrack}
            onSearchClick={() => {
              setDrawerOpen(false);
              setSearchOpen(true);
            }}
            onNavigate={() => setDrawerOpen(false)}
          />
        </SheetContent>
      </Sheet>
    </>
  );
}
