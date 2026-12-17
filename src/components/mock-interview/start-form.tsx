"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { AudioLines, Code2, Play, Radio, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { startInterviewSession } from "@/lib/actions/interview-session";

type ResumeOption = { id: string; name: string };
type PositionOption = { id: string; label: string };

const NONE = "__none__";
// Encodes which table a picked option came from, since Position and
// Application are different rows sharing one flat dropdown — decoded again
// in handleStart() to build the right startInterviewSession() args.
const POS_PREFIX = "pos:";
const APP_PREFIX = "app:";

export function MockInterviewStartForm({
  resumeVersions,
  positions,
  applications,
  hasOwnKey,
  initialFocusMix,
  initialTarget,
  initialResumeVersionId,
  presetLabel,
}: {
  resumeVersions: ResumeOption[];
  positions: PositionOption[];
  applications: PositionOption[];
  hasOwnKey: boolean;
  /** Arrived via ?focusMix=... from the 面经库/Interview Intelligence card's
   * "按推荐配比开始模拟面试" link — carried straight through to
   * startInterviewSession, not otherwise interpreted here. */
  initialFocusMix?: string | null;
  /** `pos:<id>` / `app:<id>`, from a 投递's 「AI 模拟面试」 link. */
  initialTarget?: string | null;
  initialResumeVersionId?: string | null;
  presetLabel?: string | null;
}) {
  const router = useRouter();
  const [resumeVersionId, setResumeVersionId] = useState(
    initialResumeVersionId && resumeVersions.some((r) => r.id === initialResumeVersionId) ? initialResumeVersionId : resumeVersions[0]?.id ?? ""
  );
  const [target, setTarget] = useState(() => {
    if (initialTarget?.startsWith(POS_PREFIX) && positions.some((p) => p.id === initialTarget.slice(POS_PREFIX.length))) return initialTarget;
    if (initialTarget?.startsWith(APP_PREFIX) && applications.some((a) => a.id === initialTarget.slice(APP_PREFIX.length))) return initialTarget;
    return NONE;
  });
  const [targetRole, setTargetRole] = useState("");
  const [includeCoding, setIncludeCoding] = useState(false);
  const [focusMix] = useState(initialFocusMix ?? "");
  const [loading, setLoading] = useState(false);

  const selectedLabel =
    target === NONE
      ? "不选，问通用问题"
      : target.startsWith(POS_PREFIX)
        ? positions.find((p) => p.id === target.slice(POS_PREFIX.length))?.label
        : applications.find((a) => a.id === target.slice(APP_PREFIX.length))?.label;

  async function handleStart() {
    if (!resumeVersionId) {
      toast.error("先去简历版本页添加一份简历");
      return;
    }
    setLoading(true);
    try {
      const res = await startInterviewSession({
        resumeVersionId,
        positionId: target.startsWith(POS_PREFIX) ? target.slice(POS_PREFIX.length) : undefined,
        targetRole: target.startsWith(APP_PREFIX)
          ? applications.find((a) => a.id === target.slice(APP_PREFIX.length))?.label
          : target === NONE
            ? targetRole || undefined
            : undefined,
        includeCoding,
        focusMix: focusMix || undefined,
      });
      if (res.ok) {
        router.push(`/mock-interview/${res.data.sessionId}`);
      } else {
        toast.error(res.message);
      }
    } finally {
      setLoading(false);
    }
  }

  if (!hasOwnKey) {
    return (
      <Card className="surface-card relative overflow-hidden border-violet-500/20">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-1 bg-gradient-to-r from-violet-500/70 via-indigo-400/70 to-fuchsia-400/60"
        />
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="grid size-7 place-items-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-300">
              <Radio className="size-4" />
            </span>
            声波演播室 · 开始新的模拟面试
          </CardTitle>
        </CardHeader>
        <CardContent>
          <p className="text-sm leading-relaxed text-muted-foreground">
            这是多轮对话形式的模拟面试，每一轮都要调用一次 AI，比其他一次性生成的功能耗费多很多。
            请先去{" "}
            <a href="/settings?tab=ai" className="font-medium text-violet-600 underline underline-offset-4 dark:text-violet-300">
              账号设置
            </a>{" "}
            配置你自己的 AI API Key 才能用。
          </p>
        </CardContent>
      </Card>
    );
  }

  return (
    <Card className="surface-card relative overflow-hidden border-violet-500/20">
      {/* Studio Phantom-Violet Top Aurora Hairline & Ambient Glow */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-violet-500/80 via-indigo-400/80 to-fuchsia-400/70"
      />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-20 left-1/3 h-40 w-80 rounded-full opacity-35 blur-3xl animate-pulse"
        style={{
          background:
            "radial-gradient(circle, var(--mod-glow-1, #c084fc) 0%, var(--mod-glow-2, #818cf8) 60%, transparent 80%)",
          animationDuration: "6s",
        }}
      />

      <CardHeader className="relative flex flex-row flex-wrap items-center justify-between gap-2 pb-3">
        <div className="space-y-0.5">
          <CardTitle className="flex items-center gap-2 text-base">
            <span className="grid size-8 place-items-center rounded-xl bg-gradient-to-br from-violet-500/20 to-indigo-500/20 text-violet-600 ring-1 ring-violet-500/20 dark:text-violet-300">
              <AudioLines className="size-4" />
            </span>
            演播室控制台 · 开始新的模拟面试
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            支持文字作答与语音口述（附语速与流利度评估），随时可结束并生成复盘报告
          </p>
        </div>
        <span className="inline-flex items-center gap-1.5 rounded-full border border-violet-500/20 bg-violet-500/10 px-3 py-1 text-[11px] font-medium text-violet-700 dark:text-violet-300">
          <span className="size-1.5 rounded-full bg-violet-500 animate-pulse" />
          演播室就绪 · 约 10–15 分钟
        </span>
      </CardHeader>

      <CardContent className="relative space-y-5">
        {resumeVersions.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            还没有可用的简历——先去简历版本页添加一份简历。
          </p>
        ) : (
          <>
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">用哪份简历</Label>
                <Select
                  value={resumeVersionId}
                  onValueChange={(v) => v && setResumeVersionId(v)}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue>
                      {() =>
                        resumeVersions.find((r) => r.id === resumeVersionId)?.name
                      }
                    </SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    {resumeVersions.map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        {r.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">
                  面试哪个岗位（可选，不选就按简历求职方向问通用问题）
                </Label>
                <Select value={target} onValueChange={(v) => v && setTarget(v)}>
                  <SelectTrigger className="w-full">
                    <SelectValue>{() => selectedLabel}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={NONE}>不选，问通用问题</SelectItem>
                    {positions.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>候选池</SelectLabel>
                        {positions.map((p) => (
                          <SelectItem key={p.id} value={`${POS_PREFIX}${p.id}`}>
                            {p.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                    {applications.length > 0 && (
                      <SelectGroup>
                        <SelectLabel>投递记录</SelectLabel>
                        {applications.map((a) => (
                          <SelectItem key={a.id} value={`${APP_PREFIX}${a.id}`}>
                            {a.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    )}
                  </SelectContent>
                </Select>
              </div>
            </div>

            {target === NONE && (
              <div className="space-y-1.5">
                <Label className="text-xs font-medium text-muted-foreground">
                  目标方向（可选，比如&ldquo;后端开发&rdquo;）
                </Label>
                <Input
                  value={targetRole}
                  onChange={(e) => setTargetRole(e.target.value)}
                  placeholder="不填就用简历里的求职方向"
                />
              </div>
            )}

            {presetLabel && target !== NONE && (
              <div className="flex items-start gap-2 rounded-xl border border-violet-500/25 bg-violet-500/[0.07] px-3.5 py-2.5 text-xs text-foreground">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-violet-600 dark:text-violet-300" />
                <span>
                  已按投递选好岗位：<span className="font-semibold">{presetLabel}</span>，点「进入演播室开练」即可；面试官会结合这个岗位的要求提问。
                </span>
              </div>
            )}

            {focusMix && (
              <div className="flex items-start gap-2 rounded-xl border border-indigo-500/25 bg-indigo-500/[0.07] px-3.5 py-2.5 text-xs text-foreground">
                <Sparkles className="mt-0.5 size-3.5 shrink-0 text-indigo-600 dark:text-indigo-300" />
                <span>
                  <span className="font-semibold">{focusMix.startsWith("本场只围绕") ? "本场按简历深挖的追问来问：" : "已按面试情报的推荐配比出题："}</span>
                  {focusMix}
                </span>
              </div>
            )}

            <label className="flex cursor-pointer items-start gap-3 rounded-xl border border-foreground/[0.07] bg-foreground/[0.025] p-3.5 text-sm transition-colors hover:border-violet-500/25 hover:bg-violet-500/[0.04]">
              <Checkbox
                checked={includeCoding}
                onCheckedChange={(c) => setIncludeCoding(c === true)}
                className="mt-0.5"
              />
              <span className="min-w-0 flex-1">
                <span className="flex items-center gap-1.5 font-medium text-foreground">
                  <Code2 className="size-3.5 text-violet-600 dark:text-violet-300" />
                  包含代码题
                </span>
                <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                  面试官会穿插出算法/编程题，代码直接写在对话框里就行。AI 只做代码层面的讨论和
                  review（逻辑、边界条件、复杂度），不会真的跑代码判题——这块还是得靠 LeetCode/
                  牛客验证。
                </span>
              </span>
            </label>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button
                onClick={handleStart}
                disabled={loading}
                className="gap-2 bg-gradient-to-r from-violet-600 to-indigo-600 px-5 text-white shadow-[0_8px_20px_-8px_rgba(124,58,237,0.65)] hover:from-violet-700 hover:to-indigo-700"
              >
                <Play className="size-3.5 fill-current" />
                {loading ? "正在布置演播室..." : "开始面试"}
              </Button>
              <span className="text-xs text-muted-foreground">
                开始后可随时打字或点击「说」进行语音回答
              </span>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}
