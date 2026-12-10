import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import type { ApplicationFilter } from "@/lib/application-filters";
import { cn } from "@/lib/utils";

export type TrackSummary = { key: string; label: string; href: string; dotClass: string; total: number; inProgress: number; offers: number };

/**
 * 总览's progress in one card: the five numbers 投递记录 filters by (each one
 * opens that list), and under them where every 投递 stands now, as one bar.
 * The counts are 投递记录's own (filterCounts), so both pages always agree.
 */
export function ProgressBand({
  counts,
  total,
  trackQuery,
  title,
  tracks,
  insightsHref,
  share,
}: {
  counts: Record<ApplicationFilter, number>;
  total: number;
  /** "" or "&track=…", appended to each 投递记录 link. */
  trackQuery: string;
  title: string;
  tracks: TrackSummary[];
  insightsHref: string;
  share?: React.ReactNode;
}) {
  const href = (filter: ApplicationFilter) => `/applications?f=${filter}${trackQuery}`;
  const metrics: { label: string; value: number; filter: ApplicationFilter; dot?: string; valueClass?: string }[] = [
    { label: "总投递", value: total, filter: "all" },
    { label: "进行中", value: counts.active, filter: "active", dot: "bg-amber-400" },
    { label: "面试中", value: counts.interview, filter: "interview", dot: "bg-primary" },
    { label: "Offer", value: counts.offer, filter: "offer", dot: "bg-emerald-500", valueClass: counts.offer > 0 ? "text-emerald-600 dark:text-emerald-400" : undefined },
    { label: "已结束", value: counts.closed, filter: "closed", dot: "bg-muted-foreground/40" },
  ];
  const known = counts.applied + counts.exam + counts.interview + counts.offer + counts.rejected;
  const segments: { label: string; count: number; filter: ApplicationFilter; className: string }[] = [
    { label: "等筛选", count: counts.applied, filter: "applied", className: "bg-slate-400 dark:bg-slate-500" },
    { label: "笔试测评", count: counts.exam, filter: "exam", className: "bg-sky-500" },
    { label: "面试中", count: counts.interview, filter: "interview", className: "bg-primary" },
    { label: "Offer", count: counts.offer, filter: "offer", className: "bg-emerald-500" },
    { label: "未通过", count: counts.rejected, filter: "rejected", className: "bg-rose-400/85" },
    { label: "撤回 / 取消", count: Math.max(0, total - known), filter: "closed", className: "bg-muted-foreground/30" },
  ];
  const shown = segments.filter((segment) => segment.count > 0);

  return (
    <section aria-label={title} className="surface-card overflow-hidden rounded-xl">
      <div className="flex flex-wrap">
        {metrics.map((metric) => (
          <Link
            key={metric.filter}
            href={href(metric.filter)}
            className="cx-metric group min-w-[8.5rem] flex-1 px-5 py-4 transition-colors hover:bg-muted/40"
          >
            <span className="flex items-center gap-1.5 text-[12.5px] text-muted-foreground">
              {metric.dot && <span aria-hidden="true" className={cn("size-1.5 rounded-full", metric.dot)} />}
              {metric.label}
              <ArrowUpRight className="ml-auto size-3.5 opacity-0 transition-all duration-200 group-hover:opacity-60" />
            </span>
            <span className={cn("mt-1.5 block text-[1.85rem] leading-none font-semibold tracking-tight tabular-nums", metric.valueClass)}>{metric.value}</span>
          </Link>
        ))}
      </div>

      <div className="border-t border-border/60 px-5 pt-3.5 pb-3">
        {total > 0 ? (
          <div className="cx-stagebar" role="img" aria-label={`现在的分布：${shown.map((segment) => `${segment.label} ${segment.count}`).join("，")}`}>
            {shown.map((segment) => (
              <span key={segment.label} className={segment.className} style={{ width: `${(segment.count / total) * 100}%` }} title={`${segment.label} ${segment.count}`} />
            ))}
          </div>
        ) : (
          <div className="cx-stagebar" aria-hidden="true" />
        )}
        <div className="mt-2.5 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-muted-foreground">
          {shown.map((segment) => (
            <Link key={segment.label} href={href(segment.filter)} className="inline-flex items-center gap-1.5 transition-colors hover:text-foreground">
              <span aria-hidden="true" className={cn("size-2 rounded-[3px]", segment.className)} />
              {segment.label}
              <span className="font-medium tabular-nums text-foreground/80">{segment.count}</span>
            </Link>
          ))}
          {total === 0 && <span>还没有投递记录，投出第一家后这里会画出每一家走到了哪一步。</span>}
          <span className="ml-auto flex flex-wrap items-center gap-2">
            {tracks.map((track) => (
              <Link
                key={track.key}
                href={track.href}
                title={`只看${track.label}`}
                className="inline-flex h-7 items-center gap-1.5 rounded-full border border-border/70 px-2.5 tabular-nums transition-colors hover:border-primary/40 hover:text-foreground"
              >
                <span aria-hidden="true" className={cn("size-1.5 rounded-full", track.dotClass)} />
                {track.label} {track.total} 投 · {track.inProgress} 进行中{track.offers > 0 ? ` · ${track.offers} Offer` : ""}
              </Link>
            ))}
            <Link href={insightsHref} className="inline-flex h-7 items-center gap-1 rounded-full border border-border/70 px-2.5 font-medium transition-colors hover:border-primary/40 hover:text-foreground">
              转化分析 <ArrowUpRight className="size-3.5" />
            </Link>
            {share}
          </span>
        </div>
      </div>
    </section>
  );
}
