"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronsUpDown } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  PRIMARY_TRACK_FILTERS,
  RECRUITMENT_TYPE_META,
  TRACK_CHANGE_EVENT,
  TRACK_COOKIE_NAME,
  TRACK_FILTER_LABELS,
  TRACK_STORAGE_KEY,
  normalizeRecruitmentType,
  parseTrackFilter,
  type RecruitmentType,
  type TrackCounts,
  type TrackFilter,
} from "@/lib/recruitment-track";

function readCookieTrack(): TrackFilter | null {
  if (typeof document === "undefined") return null;
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${TRACK_COOKIE_NAME}=([^;]+)`));
  return match ? parseTrackFilter(decodeURIComponent(match[1])) : null;
}

export function readStoredTrack(): TrackFilter {
  const fromCookie = readCookieTrack();
  if (fromCookie) return fromCookie;
  try {
    return parseTrackFilter(localStorage.getItem(TRACK_STORAGE_KEY));
  } catch {
    return "all";
  }
}

export function persistTrackSelection(track: TrackFilter) {
  if (typeof document !== "undefined") {
    document.cookie = `${TRACK_COOKIE_NAME}=${encodeURIComponent(track)}; path=/; max-age=31536000; samesite=lax`;
  }
  try {
    localStorage.setItem(TRACK_STORAGE_KEY, track);
  } catch {
    // Private mode / disabled storage
  }
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent<TrackFilter>(TRACK_CHANGE_EVENT, { detail: track }));
  }
}

/**
 * Reactive active track hook synced across sidebar, pages, and XiaoOu widget.
 */
export function useActiveTrack(initial: TrackFilter = "all"): [TrackFilter, (next: TrackFilter) => void] {
  const [track, setTrack] = useState<TrackFilter>(initial);
  const [prevInitial, setPrevInitial] = useState<TrackFilter>(initial);

  if (prevInitial !== initial) {
    setPrevInitial(initial);
    setTrack(initial);
  }

  useEffect(() => {
    const sync = (event: Event) => {
      const detail = (event as CustomEvent<TrackFilter>).detail;
      if (detail) setTrack(parseTrackFilter(detail));
    };
    const onStorage = (event: StorageEvent) => {
      if (event.key === TRACK_STORAGE_KEY) setTrack(parseTrackFilter(event.newValue));
    };
    window.addEventListener(TRACK_CHANGE_EVENT, sync);
    window.addEventListener("storage", onStorage);
    return () => {
      window.removeEventListener(TRACK_CHANGE_EVENT, sync);
      window.removeEventListener("storage", onStorage);
    };
  }, []);

  function update(next: TrackFilter) {
    setTrack(next);
    persistTrackSelection(next);
  }

  return [track, update];
}

function visibleTracks(active: TrackFilter, counts?: Partial<TrackCounts>): TrackFilter[] {
  const list: TrackFilter[] = [...PRIMARY_TRACK_FILTERS];
  if (active === "spring" || (counts?.spring ?? 0) > 0) list.push("spring");
  if (active === "social" || (counts?.social ?? 0) > 0) list.push("social");
  return list;
}

function activePillClass(tab: TrackFilter): string {
  switch (tab) {
    case "autumn":
      return "bg-indigo-600 text-white shadow-[0_2px_8px_-2px_rgba(79,70,229,0.5)] dark:bg-indigo-500";
    case "intern":
      return "bg-teal-600 text-white shadow-[0_2px_8px_-2px_rgba(13,148,136,0.5)] dark:bg-teal-500";
    case "spring":
      return "bg-emerald-600 text-white shadow-xs dark:bg-emerald-500";
    case "social":
      return "bg-amber-600 text-white shadow-xs dark:bg-amber-500";
    default:
      return "bg-card text-foreground shadow-[0_2px_8px_-2px_rgba(0,0,0,0.12)] ring-1 ring-black/[0.05] dark:bg-white/15 dark:ring-white/[0.1]";
  }
}

/**
 * Prominent dual-track segmented switcher (`全部 / 秋招 / 实习`, plus 春招/社招 when present).
 * Can operate in controlled mode (`onChange`) or URL+cookie synced server-navigation mode (`syncUrl`).
 */
export function TrackSwitcher({
  value,
  onChange,
  counts,
  syncUrl = false,
  compact = false,
  className,
  ariaLabel = "切换招聘轨道",
}: {
  value: TrackFilter;
  onChange?: (next: TrackFilter) => void;
  counts?: Partial<TrackCounts>;
  /** Updates cookie + `?track=` URL param + router.refresh() for Server Component pages. */
  syncUrl?: boolean;
  compact?: boolean;
  className?: string;
  ariaLabel?: string;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const tabs = visibleTracks(value, counts);

  function select(next: TrackFilter) {
    persistTrackSelection(next);
    onChange?.(next);
    if (syncUrl) {
      const params = new URLSearchParams(searchParams.toString());
      if (next === "all") params.delete("track");
      else params.set("track", next);
      // Reset postings pagination when switching tracks.
      params.delete("page");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
      router.refresh();
    }
  }

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={cn(
        "inline-flex flex-wrap items-center gap-1 rounded-full bg-foreground/[0.055] p-1 shadow-[inset_0_1px_2px_rgba(0,0,0,0.04)] dark:bg-white/[0.06]",
        className
      )}
    >
      {tabs.map((tab) => {
        const selected = value === tab;
        const count = counts?.[tab];
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => select(tab)}
            className={cn(
              "inline-flex items-center gap-1.5 rounded-full font-medium transition-all duration-200 ease-(--ease-apple)",
              compact ? "h-7 px-2.5 text-xs" : "h-8 px-3.5 text-[13px]",
              selected ? activePillClass(tab) : "text-muted-foreground hover:text-foreground"
            )}
          >
            <span>{TRACK_FILTER_LABELS[tab]}</span>
            {typeof count === "number" && (
              <span
                className={cn(
                  "tabular-nums text-[11px]",
                  selected ? "opacity-85" : "text-muted-foreground/75"
                )}
              >
                {count}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

/**
 * Compact sidebar track switcher synced globally across every dashboard page.
 */
export function SidebarTrackSwitcher({
  initialTrack = "all",
  collapsed = false,
}: {
  initialTrack?: TrackFilter;
  collapsed?: boolean;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [track, setTrack] = useActiveTrack(initialTrack);

  function choose(next: TrackFilter) {
    setTrack(next);
    const params = new URLSearchParams(searchParams.toString());
    if (params.has("track")) {
      if (next === "all") params.delete("track");
      else params.set("track", next);
      params.delete("page");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
    router.refresh();
  }

  if (collapsed) {
    const cycle: TrackFilter[] = ["all", "autumn", "intern"];
    const next = cycle[(cycle.indexOf(track) + 1) % cycle.length];
    const short = track === "autumn" ? "秋" : track === "intern" ? "实" : track === "spring" ? "春" : track === "social" ? "社" : "全";
    return (
      <button
        type="button"
        onClick={() => choose(next)}
        title={`当前轨道：${TRACK_FILTER_LABELS[track]}（点击切换 全部 / 秋招 / 实习）`}
        aria-label={`当前轨道：${TRACK_FILTER_LABELS[track]}，点击切换`}
        className={cn(
          "mt-2 grid h-8 w-full place-items-center rounded-xl text-xs font-semibold transition-all",
          track === "autumn"
            ? "bg-indigo-600/15 text-indigo-700 ring-1 ring-indigo-500/30 dark:text-indigo-300"
            : track === "intern"
              ? "bg-teal-600/15 text-teal-700 ring-1 ring-teal-500/30 dark:text-teal-300"
              : "bg-foreground/[0.04] text-muted-foreground hover:bg-foreground/[0.07] hover:text-foreground"
        )}
      >
        {short}
      </button>
    );
  }

  return (
    <div
      role="tablist"
      aria-label="全局招聘轨道切换"
      className="mt-2 grid grid-cols-3 gap-0.5 rounded-xl bg-foreground/[0.045] p-0.5 dark:bg-white/[0.06]"
    >
      {PRIMARY_TRACK_FILTERS.map((tab) => {
        const selected = track === tab;
        return (
          <button
            key={tab}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => choose(tab)}
            className={cn(
              "h-7 rounded-[9px] text-[12px] font-medium transition-all duration-150",
              selected ? activePillClass(tab) : "text-muted-foreground hover:text-foreground"
            )}
          >
            {TRACK_FILTER_LABELS[tab]}
          </button>
        );
      })}
    </div>
  );
}

/**
 * v4.0 Compact inline track pill for the 1-row Workspace Header.
 * Clicking cycles 全部 → 秋招 → 实习 with zero extra vertical height.
 */
export function CompactTrackPill({
  initialTrack = "all",
}: {
  initialTrack?: TrackFilter;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [track, setTrack] = useActiveTrack(initialTrack);

  function cycleTrack() {
    const order: TrackFilter[] = ["all", "autumn", "intern"];
    const next = order[(order.indexOf(track) + 1) % order.length];
    setTrack(next);
    const params = new URLSearchParams(searchParams.toString());
    if (params.has("track")) {
      if (next === "all") params.delete("track");
      else params.set("track", next);
      params.delete("page");
      const qs = params.toString();
      router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false });
    }
    router.refresh();
  }

  const label = TRACK_FILTER_LABELS[track];
  const dotClass =
    track === "autumn"
      ? "bg-indigo-500 dark:bg-indigo-400"
      : track === "intern"
        ? "bg-teal-500 dark:bg-teal-400"
        : "bg-foreground/35";
  return (
    <button
      type="button"
      onClick={cycleTrack}
      title={`全局轨道筛选：${label}（全部 / 秋招 / 实习，点击切换）`}
      aria-label={`全局轨道筛选：${label}，点击切换 全部 / 秋招 / 实习`}
      className={cn(
        "group/track inline-flex h-6 shrink-0 items-center gap-1 rounded-full px-2 text-[10.5px] font-semibold transition-all duration-200 ease-(--ease-apple) focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40",
        track === "autumn"
          ? "bg-indigo-500/15 text-indigo-700 ring-1 ring-indigo-500/30 hover:bg-indigo-500/22 dark:text-indigo-300 dark:ring-indigo-400/30"
          : track === "intern"
            ? "bg-teal-500/15 text-teal-700 ring-1 ring-teal-500/30 hover:bg-teal-500/22 dark:text-teal-300 dark:ring-teal-400/30"
            : "bg-foreground/[0.055] text-foreground/75 ring-1 ring-foreground/[0.08] hover:bg-foreground/[0.1] hover:text-foreground hover:ring-foreground/[0.14]"
      )}
    >
      <span aria-hidden="true" className={cn("size-1.5 shrink-0 rounded-full", dotClass)} />
      <span>{label}</span>
      <ChevronsUpDown
        aria-hidden="true"
        className="size-2.5 shrink-0 opacity-55 transition-opacity group-hover/track:opacity-90"
      />
    </button>
  );
}

/**
 * Crisp color-coded recruitment track badge (`秋招` / `实习` / `春招` / `社招`).
 */
export function RecruitmentTypeBadge({
  type,
  className,
}: {
  type: RecruitmentType | string | null | undefined;
  className?: string;
}) {
  const resolved = normalizeRecruitmentType(type) ?? "秋招";
  const meta = RECRUITMENT_TYPE_META[resolved];
  return (
    <span
      className={cn(
        "inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[11px] font-medium leading-4",
        meta.badgeClass,
        className
      )}
    >
      <span className={cn("size-1.5 rounded-full", meta.dotClass)} />
      {meta.shortLabel}
    </span>
  );
}
