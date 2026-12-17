"use client";

import { useState } from "react";
import { toast } from "sonner";
import { FlaskConical } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  formatPercent,
  SMALL_SAMPLE_THRESHOLD,
  type ResumeComparisonRow,
} from "@/lib/analytics";
import { generateResumeComparisonNarrative } from "@/lib/actions/resume-comparison";

export function ResumeComparisonCard({
  rows,
  initialNarrative,
}: {
  rows: ResumeComparisonRow[];
  initialNarrative: string | null;
}) {
  const [narrative, setNarrative] = useState(initialNarrative);
  const [loading, setLoading] = useState(false);

  async function generate() {
    setLoading(true);
    try {
      const res = await generateResumeComparisonNarrative();
      if (res.ok) setNarrative(res.data);
      else toast.error(res.message);
    } finally {
      setLoading(false);
    }
  }

  if (rows.length === 0) return null;

  return (
    <Card className="surface-card rounded-2xl">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base tracking-tight">
          <span className="grid size-7 place-items-center rounded-lg bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300">
            <FlaskConical className="size-4" />
          </span>
          简历版本 A/B 对比
        </CardTitle>
        <p className="text-xs text-muted-foreground">
          按简历版本拆出投递/笔试/面试/Offer 各阶段的转化，看哪个版本实际更能打
        </p>
      </CardHeader>
      <CardContent className="space-y-3.5">
        <div className="overflow-x-auto rounded-xl border border-foreground/[0.07]">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-foreground/[0.07] bg-foreground/[0.03] text-left text-xs text-muted-foreground">
                <th className="px-3.5 py-2.5 font-medium">简历版本</th>
                <th className="px-3 py-2.5 font-medium">投递</th>
                <th className="px-3 py-2.5 font-medium">笔试</th>
                <th className="px-3 py-2.5 font-medium">面试</th>
                <th className="px-3 py-2.5 font-medium">Offer</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} className="border-b border-foreground/[0.06] last:border-b-0 hover:bg-foreground/[0.02]">
                  <td className="px-3.5 py-2.5 align-middle font-semibold text-foreground">
                    {r.name}
                    {r.smallSample && (
                      <Badge variant="outline" className="ml-1.5 rounded-full text-[10.5px]">
                        样本少
                      </Badge>
                    )}
                  </td>
                  <td className="px-3 py-2.5 align-middle font-semibold tabular-nums">{r.total}</td>
                  <td className="px-3 py-2.5 align-middle tabular-nums">
                    <span className="font-medium">{r.assessment}</span>
                    <span className="ml-1 text-xs text-muted-foreground">
                      ({formatPercent(r.assessmentRate)})
                    </span>
                  </td>
                  <td className="px-3 py-2.5 align-middle tabular-nums">
                    <div className="flex items-center gap-2">
                      <span>
                        <span className="font-semibold text-foreground">{r.interview}</span>
                        <span className="ml-1 text-xs text-pink-700 dark:text-pink-300">
                          ({formatPercent(r.interviewRate)})
                        </span>
                      </span>
                    </div>
                  </td>
                  <td className="px-3 py-2.5 align-middle tabular-nums">
                    <span className="font-semibold text-emerald-700 dark:text-emerald-300">{r.offers}</span>
                    <span className="ml-1 text-xs text-muted-foreground">
                      ({formatPercent(r.offerRate)})
                    </span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        {rows.some((r) => r.smallSample) && (
          <p className="text-xs text-muted-foreground">
            标&ldquo;样本少&rdquo;的是投递不足 {SMALL_SAMPLE_THRESHOLD} 条的版本，比例波动大。
          </p>
        )}

        {rows.length >= 2 &&
          (!narrative ? (
            <Button size="sm" variant="outline" disabled={loading} onClick={generate}>
              {loading ? "分析中..." : "AI 分析对比"}
            </Button>
          ) : (
            <div className="relative space-y-2 overflow-hidden rounded-xl border border-pink-500/20 bg-gradient-to-r from-pink-500/[0.06] via-card/60 to-cyan-500/[0.05] py-3 pr-3.5 pl-4">
              <span
                aria-hidden="true"
                className="absolute inset-y-0 left-0 w-1 bg-gradient-to-b from-pink-500 to-cyan-400"
              />
              <p className="text-sm leading-relaxed text-foreground/90">{narrative}</p>
              <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-muted-foreground hover:text-foreground" disabled={loading} onClick={generate}>
                {loading ? "重新分析中..." : "重新分析"}
              </Button>
            </div>
          ))}
      </CardContent>
    </Card>
  );
}
