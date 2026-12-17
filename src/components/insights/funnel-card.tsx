import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { STAGE_LABELS } from "@/lib/stage-labels";
import { SMALL_SAMPLE_THRESHOLD } from "@/lib/analytics";
import type { FunnelLevel, FunnelOutcomes } from "@/lib/funnel";

/**
 * Shared by both /dashboard (a quick daily glance) and /insights (the full
 * conversion-analysis page) — there is exactly one funnel widget in this
 * app, not two independently-maintained ones. A second implementation
 * briefly existed only in /insights and drifted out of sync with this one
 * (it was missing the OA stage entirely) before being deleted in favor of
 * this shared component.
 */
export function FunnelCard({
  levels,
  total,
  outcomes,
}: {
  levels: FunnelLevel[];
  total: number;
  outcomes?: FunnelOutcomes;
}) {
  return (
    <Card className="surface-card rounded-2xl">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle className="text-base tracking-tight">阶段覆盖漏斗</CardTitle>
          {total > 0 && (
            <span className="rounded-full bg-foreground/[0.055] px-2.5 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
              基数 {total} 条投递
            </span>
          )}
        </div>
        <p className="text-xs text-muted-foreground">
          每一行是有多少条投递走到过这一关（只算实际记录过的，跳过的环节不虚算）。
        </p>
      </CardHeader>
      <CardContent className="space-y-3">
        {total === 0 ? (
          <p className="text-sm text-muted-foreground">还没有投递记录</p>
        ) : (
          <>
            <div className="space-y-2.5">
              {levels.map((level) => {
                const pctText = `${Math.round(level.shareOfTotal * 100)}%`;
                return (
                  <div key={level.stage} className="flex items-center gap-3 text-sm">
                    <span className="w-18 shrink-0 truncate text-xs font-medium text-foreground/80 sm:w-22 sm:text-[13px]">
                      {STAGE_LABELS[level.stage]}
                    </span>
                    <div className="h-2.5 flex-1 overflow-hidden rounded-full bg-foreground/[0.07]">
                      <div
                        className="h-full rounded-full transition-all duration-500"
                        style={{
                          width: `${Math.max(level.shareOfTotal * 100, level.count > 0 ? 3 : 0)}%`,
                          background:
                            "linear-gradient(90deg, var(--mod-accent, var(--primary)) 0%, var(--mod-glow-2, #22d3ee) 100%)",
                        }}
                      />
                    </div>
                    <span className="min-w-18 shrink-0 whitespace-nowrap text-right text-xs font-semibold text-foreground tabular-nums">
                      {level.count}
                      <span className="ml-1 font-normal text-muted-foreground">({pctText})</span>
                    </span>
                    {level.smallSample && (
                      <Badge variant="outline" className="shrink-0 rounded-full px-1.5 text-[10px]">
                        少
                      </Badge>
                    )}
                  </div>
                );
              })}
            </div>
            {outcomes && (
              <div className="flex flex-wrap items-center gap-2 border-t border-foreground/[0.07] pt-3.5 text-xs">
                {/* Where 投递 stand now — the bars above count what they ever reached. */}
                <span className="font-medium text-muted-foreground">当前停在：</span>
                <span className="rounded-full bg-emerald-500/12 px-2.5 py-0.5 font-medium text-emerald-700 tabular-nums dark:text-emerald-300">
                  Offer 待决定 {outcomes.offers}
                </span>
                <span className="rounded-full bg-cyan-500/12 px-2.5 py-0.5 font-medium text-cyan-700 tabular-nums dark:text-cyan-300">
                  已接受 {outcomes.accepted}
                </span>
                <span className="rounded-full bg-rose-500/10 px-2.5 py-0.5 font-medium text-rose-700 tabular-nums dark:text-rose-300">
                  企业未通过 {outcomes.rejected}
                </span>
                <span className="rounded-full bg-foreground/[0.055] px-2.5 py-0.5 font-medium text-muted-foreground tabular-nums">
                  本人放弃 {outcomes.declined}
                </span>
              </div>
            )}
            {levels.some((l) => l.smallSample) && (
              <p className="text-xs text-muted-foreground">
                标&ldquo;少&rdquo;的是这一关不足 {SMALL_SAMPLE_THRESHOLD} 条的，比例波动大。
              </p>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}
