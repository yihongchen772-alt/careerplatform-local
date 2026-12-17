"use client";

import { useEffect, useRef, useState } from "react";
import {
  AudioLines,
  Award,
  CheckCircle2,
  Code2,
  Flag,
  Loader2,
  Mic,
  SendHorizontal,
  Sparkles,
  Square,
  Target,
  User,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Card, CardContent } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";
import {
  sendInterviewMessage,
  endInterviewSession,
  type InterviewMessageDTO,
} from "@/lib/actions/interview-session";
import type { InterviewFeedback } from "@/lib/validation";
import { startRecording, MicAccessDeniedError, type Recorder } from "@/lib/audio-recorder";

/**
 * Splits on ```fenced``` blocks so pasted/discussed code renders in a
 * monospace block instead of the same proportional-font paragraph as
 * everything else — plain whitespace-pre-wrap keeps indentation but not
 * alignment, which matters for actually reading code.
 */
function renderMessageContent(content: string) {
  const parts = content.split(/```[a-zA-Z]*\n?([\s\S]*?)```/g);
  // String.split with a capturing group alternates [text, code, text, code, ...text].
  return parts.map((part, i) =>
    i % 2 === 1 ? (
      <pre
        key={i}
        className="my-1.5 overflow-x-auto rounded-md bg-background/80 p-2 font-mono text-xs"
      >
        {part}
      </pre>
    ) : (
      part && (
        <p key={i} className="whitespace-pre-wrap">
          {part}
        </p>
      )
    )
  );
}

export function MockInterviewChat({
  sessionId,
  initialMessages,
  initialStatus,
  initialFeedback,
  includeCoding,
}: {
  sessionId: string;
  initialMessages: InterviewMessageDTO[];
  initialStatus: "ACTIVE" | "ENDED";
  initialFeedback: InterviewFeedback | null;
  includeCoding: boolean;
}) {
  const [messages, setMessages] = useState(initialMessages);
  const [status, setStatus] = useState(initialStatus);
  const [feedback, setFeedback] = useState(initialFeedback);
  const [input, setInput] = useState("");
  const [sending, setSending] = useState(false);
  const [ending, setEnding] = useState(false);
  const [recorder, setRecorder] = useState<Recorder | null>(null);
  const [seconds, setSeconds] = useState(0);
  const [transcribing, setTranscribing] = useState(false);
  // Held from the transcription until the answer is actually sent, so the
  // delivery observation stays attached to the answer it came from even if
  // the user edits the transcript first.
  const deliveryRef = useRef<string | null>(null);

  // Elapsed-time counter while recording. Interviews reward brevity, and
  // without a visible timer people ramble far longer than they realize.
  useEffect(() => {
    if (!recorder) return;
    const t = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(t);
  }, [recorder]);

  // Releasing the mic on unmount matters: navigating away mid-recording
  // otherwise leaves the OS recording indicator on until the app quits.
  useEffect(() => () => recorder?.cancel(), [recorder]);

  async function handleMic() {
    if (recorder) {
      const active = recorder;
      setRecorder(null);
      setTranscribing(true);
      try {
        const recording = await active.stop();
        const form = new FormData();
        form.append("audio", recording, recording.type === "audio/webm" ? "answer.webm" : "answer.wav");
        const res = await fetch("/api/interview/transcribe", { method: "POST", body: form });
        const json = await res.json();
        if (!res.ok) {
          toast.error(json.error ?? "转写失败，请重试");
          return;
        }
        // Into the box rather than straight out the door: transcription is
        // not perfect, and a wrong word in a recorded answer should be
        // fixable before the interviewer sees it.
        setInput((prev) => (prev ? `${prev}\n${json.transcript}` : json.transcript));
        deliveryRef.current = json.delivery ?? null;
        if (json.delivery) toast.info(json.delivery);
      } catch {
        toast.error("录音处理失败，请重试");
      } finally {
        setTranscribing(false);
      }
      return;
    }

    try {
      const started = await startRecording({ preferCompressed: true });
      setSeconds(0);
      setRecorder(started);
    } catch (err) {
      if (err instanceof MicAccessDeniedError) {
        toast.error("系统没给这个 App 麦克风权限，录了也是静音——去系统设置里开一下", {
          action: { label: "打开系统设置", onClick: () => window.desktopMic?.openSettings() },
        });
      } else {
        toast.error("打不开麦克风——检查一下系统里有没有给这个 App 麦克风权限");
      }
    }
  }

  async function handleSend() {
    if (!input.trim()) return;
    const content = input.trim();
    setMessages((prev) => [
      ...prev,
      { id: `local-${Date.now()}`, role: "USER", content },
    ]);
    setInput("");
    setSending(true);
    try {
      const res = await sendInterviewMessage(sessionId, content, deliveryRef.current);
      deliveryRef.current = null;
      if (res.ok) {
        setMessages((prev) => [...prev, ...res.data.messages]);
      } else {
        toast.error(res.message);
      }
    } finally {
      setSending(false);
    }
  }

  async function handleEnd() {
    setEnding(true);
    try {
      const res = await endInterviewSession(sessionId);
      if (res.ok) {
        setFeedback(res.data);
        setStatus("ENDED");
        toast.success("面试已结束，看看反馈吧");
      } else {
        toast.error(res.message);
      }
    } finally {
      setEnding(false);
    }
  }

  const userTurnCount = messages.filter((m) => m.role === "USER").length;
  const scoreValue = feedback?.overallScore ?? 0;
  const scoreTier =
    scoreValue >= 85
      ? { label: "表现亮眼", tone: "bg-emerald-500/15 text-emerald-700 border-emerald-500/25 dark:text-emerald-300" }
      : scoreValue >= 70
        ? { label: "稳健发挥", tone: "bg-violet-500/15 text-violet-700 border-violet-500/25 dark:text-violet-300" }
        : { label: "继续打磨", tone: "bg-amber-500/15 text-amber-700 border-amber-500/25 dark:text-amber-300" };

  return (
    <div className="space-y-5">
      {/* Studio Stage Ambient Status Bar */}
      <div className="surface-card relative overflow-hidden rounded-2xl border border-violet-500/20 px-4 py-3.5 sm:px-5">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[2px] bg-gradient-to-r from-violet-500/80 via-indigo-400/75 to-fuchsia-400/70"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-12 left-10 h-32 w-64 rounded-full opacity-45 blur-3xl animate-pulse"
          style={{
            background:
              "radial-gradient(circle, var(--mod-glow-1, #c084fc) 0%, var(--mod-glow-2, #818cf8) 60%, transparent 80%)",
            animationDuration: recorder ? "1.6s" : "5s",
          }}
        />
        <div className="relative flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {/* Breathing Studio Halo + Soundwave Bars */}
            <div
              className={cn(
                "relative grid size-10 shrink-0 place-items-center rounded-xl ring-1 transition-all duration-300",
                recorder
                  ? "bg-rose-500/15 text-rose-600 ring-rose-500/35 dark:text-rose-300"
                  : status === "ACTIVE"
                    ? "bg-violet-500/15 text-violet-600 ring-violet-500/30 dark:text-violet-300"
                    : "bg-emerald-500/15 text-emerald-600 ring-emerald-500/25 dark:text-emerald-300"
              )}
            >
              {status === "ACTIVE" && (
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute inset-0 rounded-xl opacity-45 animate-ping",
                    recorder ? "bg-rose-500/30" : "bg-violet-500/25"
                  )}
                  style={{ animationDuration: recorder ? "1.5s" : "3.2s" }}
                />
              )}
              <div className="relative flex items-end gap-[2.5px] h-4">
                <span
                  className={cn(
                    "w-[2.5px] rounded-full bg-current transition-all",
                    status === "ACTIVE" ? "h-2.5 animate-pulse" : "h-2"
                  )}
                  style={{ animationDelay: "0ms" }}
                />
                <span
                  className={cn(
                    "w-[2.5px] rounded-full bg-current transition-all",
                    status === "ACTIVE" ? "h-4 animate-pulse" : "h-3"
                  )}
                  style={{ animationDelay: "180ms" }}
                />
                <span
                  className={cn(
                    "w-[2.5px] rounded-full bg-current transition-all",
                    status === "ACTIVE" ? "h-3 animate-pulse" : "h-2"
                  )}
                  style={{ animationDelay: "360ms" }}
                />
                <span
                  className={cn(
                    "w-[2.5px] rounded-full bg-current transition-all",
                    status === "ACTIVE" ? "h-2 animate-pulse" : "h-1.5"
                  )}
                  style={{ animationDelay: "520ms" }}
                />
              </div>
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-sm font-semibold tracking-tight text-foreground">
                  {recorder
                    ? "正在收录口述回答…"
                    : sending
                      ? "面试官正在整理追问…"
                      : status === "ACTIVE"
                        ? "声波演播室 · 面试进行中"
                        : "本场演播室已收官"}
                </span>
                {recorder && (
                  <span className="inline-flex items-center gap-1 rounded-full bg-rose-500/15 px-2 py-0.5 text-[11px] font-semibold text-rose-600 tabular-nums dark:text-rose-300">
                    <span className="size-1.5 rounded-full bg-rose-500 animate-pulse" />
                    REC {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
                  </span>
                )}
              </div>
              <p className="text-xs text-muted-foreground">
                {status === "ACTIVE"
                  ? "像真实一面一样简洁作答，随时可以点击「结束面试」获取综合点评"
                  : "已完整保留本场对话记录与面试官复盘反馈"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <Badge
              variant="outline"
              className="rounded-full border-violet-500/20 bg-violet-500/[0.06] text-xs font-medium tabular-nums"
            >
              已答 {userTurnCount} 轮
            </Badge>
            {includeCoding && (
              <Badge
                variant="outline"
                className="gap-1 rounded-full border-indigo-500/20 bg-indigo-500/[0.06] text-xs font-medium text-indigo-700 dark:text-indigo-300"
              >
                <Code2 className="size-3" />
                含代码题
              </Badge>
            )}
          </div>
        </div>
      </div>

      {/* Dialogue Stream */}
      <Card className="surface-card rounded-2xl border-foreground/[0.07]">
        <CardContent className="space-y-4 px-4 py-5 sm:px-6">
          {messages.map((m) => {
            const isInterviewer = m.role === "ASSISTANT";
            return (
              <div
                key={m.id}
                className={cn(
                  "flex items-start gap-3",
                  !isInterviewer && "flex-row-reverse"
                )}
              >
                {/* Avatar Badge */}
                <span
                  className={cn(
                    "mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl ring-1",
                    isInterviewer
                      ? "bg-gradient-to-br from-violet-500/20 to-indigo-500/20 text-violet-600 ring-violet-500/25 dark:text-violet-300"
                      : "bg-gradient-to-br from-primary/18 to-sky-500/15 text-primary ring-primary/20"
                  )}
                >
                  {isInterviewer ? <AudioLines className="size-4" /> : <User className="size-4" />}
                </span>

                {/* Message Bubble */}
                <div
                  className={cn(
                    "min-w-0 max-w-[88%] rounded-2xl px-4 py-3 text-sm leading-relaxed sm:max-w-[82%]",
                    isInterviewer
                      ? "rounded-tl-md border border-violet-500/15 bg-card/85 text-foreground shadow-2xs"
                      : "rounded-tr-md border border-violet-500/20 bg-gradient-to-br from-violet-500/[0.11] via-indigo-500/[0.09] to-primary/[0.08] text-foreground"
                  )}
                >
                  <div
                    className={cn(
                      "mb-1.5 flex items-center gap-2 text-[11px] font-semibold tracking-wide",
                      isInterviewer
                        ? "text-violet-700 dark:text-violet-300"
                        : "justify-end text-primary/85"
                    )}
                  >
                    <span>{isInterviewer ? "AI 面试官" : "候选人（我）"}</span>
                  </div>
                  <div className="space-y-1.5">{renderMessageContent(m.content)}</div>
                  {m.deliveryNote && (
                    <div className="mt-2.5 flex items-start gap-1.5 rounded-xl border border-violet-500/15 bg-background/60 px-2.5 py-1.5 text-xs text-muted-foreground">
                      <Mic className="mt-0.5 size-3.5 shrink-0 text-violet-600 dark:text-violet-300" />
                      <span>{m.deliveryNote}</span>
                    </div>
                  )}
                </div>
              </div>
            );
          })}

          {sending && (
            <div className="flex items-start gap-3">
              <span className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-xl bg-gradient-to-br from-violet-500/20 to-indigo-500/20 text-violet-600 ring-1 ring-violet-500/25 dark:text-violet-300">
                <AudioLines className="size-4 animate-pulse" />
              </span>
              <div className="inline-flex items-center gap-2 rounded-2xl rounded-tl-md border border-violet-500/15 bg-card/80 px-4 py-3 text-xs text-muted-foreground">
                <Sparkles className="size-3.5 animate-pulse text-violet-500" />
                <span>面试官正在思考下一轮追问…</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* Studio Input Console (ACTIVE) OR Evaluation Report (ENDED) */}
      {status === "ACTIVE" ? (
        <div className="surface-card space-y-3 rounded-2xl border border-violet-500/15 p-4 sm:p-5">
          <Textarea
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder={
              includeCoding
                ? "打字回答，代码可以直接粘贴/写在这里（用 ``` 包起来会按代码块显示），或点下面的「说」直接开口答..."
                : "打字回答，或点下面的「说」直接开口答..."
            }
            rows={4}
            disabled={sending}
            className="resize-y rounded-xl"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <Button
                onClick={handleSend}
                disabled={sending || !input.trim()}
                className="gap-1.5 bg-gradient-to-r from-violet-600 to-indigo-600 text-white shadow-[0_6px_16px_-6px_rgba(124,58,237,0.6)] hover:from-violet-700 hover:to-indigo-700"
              >
                <SendHorizontal className="size-3.5" />
                {sending ? "发送中..." : "发送回答"}
              </Button>
              <Button
                type="button"
                variant={recorder ? "destructive" : "outline"}
                onClick={handleMic}
                disabled={sending || transcribing}
                className={cn(
                  !recorder && "border-violet-500/25 hover:border-violet-500/45 hover:bg-violet-500/[0.06]"
                )}
              >
                {transcribing ? (
                  <>
                    <Loader2 className="mr-1.5 size-4 animate-spin" />
                    转写中...
                  </>
                ) : recorder ? (
                  <>
                    <Square className="mr-1.5 size-4" />
                    停止（{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}）
                  </>
                ) : (
                  <>
                    <Mic className="mr-1.5 size-4 text-violet-600 dark:text-violet-300" />
                    说
                  </>
                )}
              </Button>
            </div>

            <Button
              variant="outline"
              onClick={handleEnd}
              disabled={ending || !!recorder}
              className="gap-1.5"
            >
              <Flag className="size-3.5" />
              {ending ? "生成复盘中..." : "结束面试"}
            </Button>
          </div>
          <p className="text-xs leading-relaxed text-muted-foreground">
            {recorder
              ? "正在录音，说完点「停止」。真实面试一道题一般 1-2 分钟。"
              : includeCoding
                ? "口头作答会连语速、流利度、口头禅一起评——这些打字看不出来。转写出来可以改完再发。遇到代码题直接把代码打字贴进来就行，不用口头念代码。需要 Gemini 的 Key。"
                : "口头作答会连语速、流利度、口头禅一起评——这些打字看不出来。转写出来可以改完再发。需要 Gemini 的 Key。"}
          </p>
        </div>
      ) : (
        feedback && (
          <Card className="surface-card relative overflow-hidden rounded-2xl border-violet-500/25">
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[3px] bg-gradient-to-r from-violet-500 via-indigo-400 to-emerald-400"
            />
            <div
              aria-hidden="true"
              className="pointer-events-none absolute -top-20 right-0 h-44 w-72 rounded-full opacity-35 blur-3xl"
              style={{
                background:
                  "radial-gradient(circle, var(--mod-glow-1, #c084fc), transparent 72%)",
              }}
            />
            <CardContent className="relative space-y-5 px-5 py-6 sm:px-6">
              {/* Hero Score + Summary */}
              <div className="flex flex-col gap-4 border-b border-foreground/[0.07] pb-5 sm:flex-row sm:items-center sm:justify-between">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-2">
                    <span className="grid size-7 place-items-center rounded-lg bg-violet-500/15 text-violet-600 dark:text-violet-300">
                      <Award className="size-4" />
                    </span>
                    <span className="text-sm font-semibold tracking-tight text-foreground">
                      演播室复盘报告
                    </span>
                    <Badge variant="outline" className={cn("rounded-full text-[11px]", scoreTier.tone)}>
                      {scoreTier.label}
                    </Badge>
                  </div>
                  <p className="max-w-2xl text-sm leading-relaxed text-muted-foreground">
                    {feedback.summary}
                  </p>
                </div>

                <div className="shrink-0 rounded-2xl border border-violet-500/20 bg-violet-500/[0.07] px-5 py-3 text-right">
                  <p className="text-[11px] font-medium text-muted-foreground">综合表现评分</p>
                  <div className="mt-0.5 flex items-baseline justify-end gap-1.5">
                    <span className="text-4xl font-bold tracking-tight text-foreground tabular-nums">
                      {feedback.overallScore}
                    </span>
                    <span className="text-sm font-medium text-muted-foreground">/ 100</span>
                  </div>
                  <div className="mt-2 h-1.5 w-28 overflow-hidden rounded-full bg-foreground/[0.08]">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-violet-500 via-indigo-500 to-emerald-500"
                      style={{ width: `${Math.min(100, Math.max(0, feedback.overallScore))}%` }}
                    />
                  </div>
                </div>
              </div>

              {/* Strengths & Improvements 2-Col */}
              <div className="grid gap-4 md:grid-cols-2">
                {feedback.strengths.length > 0 && (
                  <div className="rounded-xl border border-emerald-500/20 bg-emerald-500/[0.05] p-4">
                    <p className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold text-emerald-700 dark:text-emerald-300">
                      <CheckCircle2 className="size-4" />
                      表现好的地方
                    </p>
                    <ul className="space-y-2 text-sm leading-relaxed text-foreground/85">
                      {feedback.strengths.map((s, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-emerald-500" />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {feedback.improvements.length > 0 && (
                  <div className="rounded-xl border border-amber-500/20 bg-amber-500/[0.05] p-4">
                    <p className="mb-2.5 flex items-center gap-1.5 text-sm font-semibold text-amber-700 dark:text-amber-300">
                      <Target className="size-4" />
                      需要改进的方向
                    </p>
                    <ul className="space-y-2 text-sm leading-relaxed text-foreground/85">
                      {feedback.improvements.map((s, i) => (
                        <li key={i} className="flex items-start gap-2">
                          <span className="mt-2 size-1.5 shrink-0 rounded-full bg-amber-500" />
                          <span>{s}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        )
      )}
    </div>
  );
}
