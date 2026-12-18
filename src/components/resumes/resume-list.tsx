"use client";

import Link from "next/link";
import { toast } from "sonner";
import { ArrowUpRight, Award, ExternalLink, FileText, Sparkles, Wand2 } from "lucide-react";
import { Card, CardContent } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { ConfirmDeleteButton } from "@/components/ui/confirm-delete-button";
import { deleteResumeVersion, setDefaultResumeVersion } from "@/lib/actions/resumes";
import { ResumeCheckDialog } from "@/components/resumes/resume-check-dialog";
import { EditResumeDialog } from "@/components/resumes/edit-resume-dialog";
import type { ResumeCheck } from "@/lib/validation";

export type ResumeVersionRow = {
  id: string;
  name: string;
  fileUrl: string | null;
  targetTrack: string | null;
  isDefault: boolean;
  checkScore: number | null;
  checkResult: ResumeCheck | null;
  checkedAt: string | null;
  createdAt: string;
  /** 投递 sent with this version, and how many of them reached a 面试 round. */
  applied?: number;
  interviewed?: number;
  /** Made by 按 JD 定制: the working copy to keep editing it in. */
  tailoringId?: string | null;
};

/** Decorative A4 paper thumbnail for the Editorial Gallery aesthetic. */
function A4SheetThumb({ score, isDefault }: { score: number | null; isDefault: boolean }) {
  return (
    <div
      aria-hidden="true"
      className="relative hidden aspect-[210/297] w-24 shrink-0 flex-col justify-between overflow-hidden rounded-xl border border-emerald-500/25 bg-[#fffef9] p-3 shadow-sm sm:flex dark:border-emerald-400/20 dark:bg-zinc-900/90"
    >
      <div className="space-y-1.5">
        <div className="h-2 w-12 rounded-full bg-emerald-600/75 dark:bg-emerald-400/75" />
        <div className="h-1 w-16 rounded-full bg-foreground/15" />
        <div className="pt-1.5 space-y-1">
          <div className="h-1 w-full rounded-full bg-foreground/12" />
          <div className="h-1 w-14 rounded-full bg-foreground/12" />
          <div className="h-1 w-16 rounded-full bg-foreground/10" />
        </div>
        <div className="pt-1.5 space-y-1">
          <div className="h-1 w-10 rounded-full bg-emerald-500/40" />
          <div className="h-1 w-full rounded-full bg-foreground/10" />
          <div className="h-1 w-12 rounded-full bg-foreground/10" />
        </div>
      </div>
      <div className="flex items-center justify-between border-t border-border/50 pt-1.5">
        <span className="text-[9px] font-semibold tracking-wider text-emerald-700 dark:text-emerald-300">
          {isDefault ? "DEFAULT" : "A4"}
        </span>
        {score !== null && (
          <span className="rounded bg-emerald-500/15 px-1 text-[9px] font-bold tabular-nums text-emerald-700 dark:text-emerald-300">
            {score}
          </span>
        )}
      </div>
    </div>
  );
}

export function ResumeList({ resumes }: { resumes: ResumeVersionRow[] }) {
  async function handleDelete(id: string) {
    try {
      await deleteResumeVersion(id);
      toast.success("已删除");
    } catch {
      toast.error("删除失败");
    }
  }

  async function handleSetDefault(id: string) {
    try {
      await setDefaultResumeVersion(id);
      toast.success("已设为默认简历");
    } catch {
      toast.error("设置失败");
    }
  }

  if (resumes.length === 0) {
    return (
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-500/30 bg-[#fdfdf9]/70 py-14 text-center text-muted-foreground lg:col-span-2 dark:bg-card/60">
          <FileText className="size-8 text-emerald-600/50 dark:text-emerald-400/50" />
          <span className="text-sm font-medium text-foreground">还没有简历版本</span>
          <span className="text-xs text-muted-foreground">点击右上角添加你的第一份主推简历，开启作品集画廊</span>
        </div>
        <TailorSpotlightCard />
      </div>
    );
  }

  const featured = resumes.find((r) => r.isDefault) ?? resumes[0];
  const others = resumes.filter((r) => r.id !== featured.id);
  const featuredApplied = featured.applied ?? 0;
  const featuredInterviewed = featured.interviewed ?? 0;
  const featuredRate = featuredApplied > 0 ? Math.round((featuredInterviewed / featuredApplied) * 100) : null;

  return (
    <div className="space-y-6">
      {/* Row 1: Featured Default Resume Hero Card (8 cols) + JD Tailor Spotlight Card (4 cols) */}
      <div className="grid gap-4 xl:grid-cols-12">
        <Card className="relative overflow-hidden rounded-2xl border-emerald-500/25 bg-gradient-to-br from-emerald-500/[0.06] via-[#fffefb]/95 to-teal-500/[0.04] shadow-sm xl:col-span-8 dark:border-emerald-400/20 dark:from-emerald-500/[0.12] dark:via-card/90 dark:to-teal-500/[0.08]">
          <CardContent className="flex flex-col gap-5 pt-6 sm:flex-row sm:items-stretch">
            <A4SheetThumb score={featured.checkScore} isDefault={featured.isDefault} />

            <div className="flex min-w-0 flex-1 flex-col justify-between gap-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-2.5 py-0.5 text-[11px] font-semibold text-white shadow-xs">
                      <Award className="size-3" />
                      {featured.isDefault ? "默认主推简历" : "主推版本"}
                    </span>
                    {featured.tailoringId && (
                      <Badge variant="outline" className="border-emerald-500/35 text-emerald-700 dark:text-emerald-300">
                        <Wand2 />定制
                      </Badge>
                    )}
                    {featured.checkScore !== null && (
                      <Badge variant="secondary" className="tabular-nums">体检 {featured.checkScore} 分</Badge>
                    )}
                  </div>
                  <h2 className="truncate text-xl font-bold tracking-tight text-foreground">{featured.name}</h2>
                  {featured.targetTrack && (
                    <p className="text-sm text-muted-foreground">目标方向：{featured.targetTrack}</p>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  {!featured.isDefault && (
                    <Button size="sm" variant="outline" onClick={() => handleSetDefault(featured.id)}>
                      设为默认
                    </Button>
                  )}
                  <EditResumeDialog
                    resumeVersionId={featured.id}
                    initialName={featured.name}
                    initialTargetTrack={featured.targetTrack}
                    initialFileUrl={featured.fileUrl}
                    trigger={<Button size="sm" variant="outline">编辑</Button>}
                  />
                  <ConfirmDeleteButton
                    trigger={<Button size="sm" variant="ghost">删除</Button>}
                    title={`确定删除简历版本「${featured.name}」吗？`}
                    onConfirm={() => handleDelete(featured.id)}
                  />
                </div>
              </div>

              {/* Conversion metrics strip */}
              <div className="grid grid-cols-3 gap-2 rounded-xl border border-emerald-500/15 bg-background/70 px-3.5 py-2.5">
                <div>
                  <span className="block text-[11px] text-muted-foreground">关联投递</span>
                  <span className="text-lg font-bold tracking-tight tabular-nums text-foreground">{featuredApplied}</span>
                </div>
                <div className="border-l border-border/60 pl-3">
                  <span className="block text-[11px] text-muted-foreground">进入面试</span>
                  <span className="text-lg font-bold tracking-tight tabular-nums text-emerald-600 dark:text-emerald-400">{featuredInterviewed}</span>
                </div>
                <div className="border-l border-border/60 pl-3">
                  <span className="block text-[11px] text-muted-foreground">进面转化率</span>
                  <span className="text-lg font-bold tracking-tight tabular-nums text-foreground">
                    {featuredRate !== null ? `${featuredRate}%` : "—"}
                  </span>
                </div>
              </div>

              {/* Action bar */}
              <div className="flex flex-wrap items-center gap-2.5">
                <ResumeCheckDialog
                  resumeVersionId={featured.id}
                  resumeName={featured.name}
                  hasFile={!!featured.fileUrl}
                  initialResult={featured.checkResult}
                  checkedAt={featured.checkedAt}
                />
                {featured.fileUrl ? (
                  <a
                    href={featured.fileUrl}
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex h-8 items-center gap-1 rounded-full border border-emerald-500/30 bg-background/80 px-3 text-xs font-medium text-emerald-700 transition-colors hover:bg-emerald-500/10 dark:text-emerald-300"
                  >
                    查看原件 <ExternalLink className="size-3" />
                  </a>
                ) : (
                  <span className="text-xs text-muted-foreground">上传文件后才能体检</span>
                )}
                {featured.tailoringId ? (
                  <Link href={`/resumes/tailor?id=${encodeURIComponent(featured.tailoringId)}`} className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-primary hover:underline">
                    继续修改定制稿
                  </Link>
                ) : (
                  <Link
                    href={`/resumes/tailor?resumeVersionId=${encodeURIComponent(featured.id)}`}
                    className="inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-xs font-medium text-muted-foreground hover:text-foreground"
                  >
                    以此为底稿按 JD 定制
                  </Link>
                )}
              </div>
            </div>
          </CardContent>
        </Card>

        <div className="xl:col-span-4">
          <TailorSpotlightCard baseResumeId={featured.id} />
        </div>
      </div>

      {/* Row 2: Remaining Versions in an A4-feel Editorial Gallery Grid */}
      {others.length > 0 && (
        <section aria-label="其他简历版本" className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-semibold tracking-tight text-foreground">
              其他版本 <span className="ml-1 text-xs font-normal tabular-nums text-muted-foreground">({others.length})</span>
            </h3>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {others.map((r) => {
              const rate = r.applied ? Math.round(((r.interviewed ?? 0) / r.applied) * 100) : null;
              return (
                <Card
                  key={r.id}
                  className="group relative flex flex-col justify-between overflow-hidden rounded-2xl border-border/70 bg-[#fffefb]/85 transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-500/35 hover:shadow-md dark:bg-card/85"
                >
                  {/* A4 top gallery header hairline */}
                  <div aria-hidden="true" className="h-1 w-full bg-gradient-to-r from-emerald-500/50 via-teal-400/40 to-transparent" />
                  <CardContent className="flex flex-1 flex-col justify-between space-y-4 pt-5">
                    <div className="space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="truncate font-semibold tracking-tight text-foreground">{r.name}</p>
                            {r.tailoringId && <Badge variant="outline" className="h-5 text-[10.5px]"><Wand2 className="size-2.5" />定制</Badge>}
                            {r.checkScore !== null && <Badge variant="secondary" className="h-5 text-[10.5px] tabular-nums">体检 {r.checkScore}</Badge>}
                          </div>
                          {r.targetTrack && (
                            <p className="mt-1 truncate text-xs text-muted-foreground">目标方向：{r.targetTrack}</p>
                          )}
                        </div>
                        <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-500/10 text-emerald-700 dark:text-emerald-300">
                          <FileText className="size-4" />
                        </span>
                      </div>

                      <div className="flex items-center justify-between rounded-xl border border-border/55 bg-muted/30 px-3 py-2 text-xs tabular-nums text-muted-foreground">
                        <span>{r.applied ? `投了 ${r.applied} 次 · 进面 ${r.interviewed ?? 0} 次` : "还没用这版投过"}</span>
                        {rate !== null && <span className="font-semibold text-emerald-700 dark:text-emerald-300">{rate}%</span>}
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                        {r.fileUrl && (
                          <a href={r.fileUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 font-medium text-emerald-700 hover:underline dark:text-emerald-300">
                            查看文件 <ExternalLink className="size-3" />
                          </a>
                        )}
                        {r.tailoringId ? (
                          <Link href={`/resumes/tailor?id=${encodeURIComponent(r.tailoringId)}`} className="font-medium text-primary hover:underline">改一改</Link>
                        ) : (
                          <Link href={`/resumes/tailor?resumeVersionId=${encodeURIComponent(r.id)}`} className="text-muted-foreground hover:text-foreground hover:underline" title="以这份为底稿，按某个岗位的 JD 微调出一份新简历">按 JD 定制</Link>
                        )}
                      </div>
                    </div>

                    <div className="space-y-2.5 border-t border-border/50 pt-3">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Button size="sm" variant="outline" className="h-7 px-2.5 text-xs" onClick={() => handleSetDefault(r.id)}>
                          设为默认
                        </Button>
                        <EditResumeDialog
                          resumeVersionId={r.id}
                          initialName={r.name}
                          initialTargetTrack={r.targetTrack}
                          initialFileUrl={r.fileUrl}
                          trigger={<Button size="sm" variant="outline" className="h-7 px-2.5 text-xs">编辑</Button>}
                        />
                        <ConfirmDeleteButton
                          trigger={<Button size="sm" variant="ghost" className="h-7 px-2 text-xs">删除</Button>}
                          title={`确定删除简历版本「${r.name}」吗？`}
                          onConfirm={() => handleDelete(r.id)}
                        />
                      </div>
                      <div className="flex items-center gap-2">
                        <ResumeCheckDialog
                          resumeVersionId={r.id}
                          resumeName={r.name}
                          hasFile={!!r.fileUrl}
                          initialResult={r.checkResult}
                          checkedAt={r.checkedAt}
                        />
                        {!r.fileUrl && <span className="text-[11px] text-muted-foreground">上传文件后可体检</span>}
                      </div>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </section>
      )}
    </div>
  );
}

function TailorSpotlightCard({ baseResumeId }: { baseResumeId?: string }) {
  const href = baseResumeId
    ? `/resumes/tailor?resumeVersionId=${encodeURIComponent(baseResumeId)}`
    : "/resumes/tailor";
  return (
    <Link
      href={href}
      className="surface-card group relative flex h-full flex-col justify-between overflow-hidden rounded-2xl border border-emerald-500/20 bg-card/75 p-5 pl-6 shadow-xs backdrop-blur-md transition-all duration-200 hover:-translate-y-0.5 hover:border-emerald-500/35 hover:shadow-md dark:border-emerald-400/20 dark:bg-card/65 dark:hover:border-emerald-400/35"
    >
      {/* Subtle emerald hairline accent on the left edge */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute inset-y-4 left-0 w-[3px] rounded-r-full bg-gradient-to-b from-emerald-500/80 via-teal-500/65 to-emerald-400/30"
      />
      {/* Soft top-right ambient tint */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-12 -right-12 size-36 rounded-full bg-emerald-500/[0.09] blur-2xl transition-transform duration-500 group-hover:scale-125 dark:bg-emerald-400/[0.12]"
      />
      <div className="relative space-y-2.5">
        <span className="inline-flex size-9 items-center justify-center rounded-xl bg-emerald-500/10 text-emerald-700 ring-1 ring-emerald-500/20 dark:bg-emerald-400/12 dark:text-emerald-300 dark:ring-emerald-400/20">
          <Wand2 className="size-4.5" />
        </span>
        <div>
          <p className="inline-flex items-center gap-1 text-[11px] font-semibold tracking-wider text-emerald-700/85 uppercase dark:text-emerald-300/85">
            <Sparkles className="size-3" />AI 简历工坊
          </p>
          <h3 className="mt-1 text-base font-semibold tracking-tight text-foreground">按目标 JD 定制一份</h3>
          <p className="mt-1.5 text-xs leading-relaxed text-muted-foreground">
            粘贴心仪岗位的 JD，AI 自动对齐关键词、重排项目亮点，不编造经历，一键生成高匹配版本。
          </p>
        </div>
      </div>
      <div className="relative mt-5 inline-flex items-center gap-1.5 self-start rounded-full bg-emerald-600/12 px-3.5 py-1.5 text-xs font-semibold text-emerald-700 ring-1 ring-emerald-600/25 transition-all duration-200 group-hover:translate-x-0.5 group-hover:bg-emerald-600 group-hover:text-white dark:bg-emerald-400/14 dark:text-emerald-300 dark:ring-emerald-400/25 dark:group-hover:bg-emerald-500 dark:group-hover:text-zinc-950">
        开始定制
        <ArrowUpRight className="size-3.5" />
      </div>
    </Link>
  );
}
