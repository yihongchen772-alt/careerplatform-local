"use client";

import { useEffect, useState, type ReactNode } from "react";
import { ChevronDown, Loader2, Mail, MousePointerClick, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { loadMailOriginal, type MailOriginal } from "@/lib/actions/calendar-smart";
import { candidateFields, smartDayText, type SmartFields } from "@/lib/smart-time";
import type { TimeCandidate } from "@/lib/mail-time-extract";
import { cn } from "@/lib/utils";

export type MailSourceInfo = { taskId: string; subject: string; from: string; receivedAt: string; evidence: string | null };

/** 「12月12日（周五）14:00–15:00」 for a candidate, in this machine's zone. */
function candidateText(fields: SmartFields | null, candidate: TimeCandidate): string {
  if (!fields) return candidate.localStart;
  if (fields.endDate) return `${smartDayText(fields.date)} – ${smartDayText(fields.endDate)}`;
  const day = smartDayText(fields.date);
  if (candidate.kind === "deadline") return `${day} 前`;
  return fields.time ? `${day} ${fields.time}${fields.endTime ? `–${fields.endTime}` : ""}` : day;
}

/**
 * 「来自邮件《…》· 看原邮件」: where a time came from, and the mail itself
 * fetched again with every time it names marked — one click on the right
 * one puts it in the fields.
 */
type PanelState = { status: "idle" | "loading" | "error"; message?: string } | { status: "ready"; mail: MailOriginal };

async function fetchOriginal(taskId: string): Promise<PanelState> {
  const result = await loadMailOriginal(taskId).catch(() => null);
  if (!result?.ok) return { status: "error", message: result?.message ?? "没读出来，请稍后再试" };
  return { status: "ready", mail: result.data };
}

export function MailSourcePanel({
  source,
  onPick,
  compact = false,
  autoLoad = false,
}: {
  source: MailSourceInfo;
  /** Without it the times are only marked (a list to look at, not a form to fill). */
  onPick?: (fields: SmartFields, label: string) => void;
  /** Only the button (the dialog already says where the time came from). */
  compact?: boolean;
  /** Open the mail at once (it was asked for by a button outside). */
  autoLoad?: boolean;
}) {
  const [state, setState] = useState<PanelState>(() => (autoLoad ? { status: "loading" } : { status: "idle" }));
  const [picked, setPicked] = useState<number | null>(null);
  const received = new Date(source.receivedAt);

  useEffect(() => {
    if (!autoLoad) return;
    let alive = true;
    void fetchOriginal(source.taskId).then((next) => { if (alive) setState(next); });
    return () => { alive = false; };
  }, [autoLoad, source.taskId]);

  async function load() {
    if (state.status === "ready") return void setState({ status: "idle" });
    setState({ status: "loading" });
    setState(await fetchOriginal(source.taskId));
  }

  function pick(candidate: TimeCandidate, index: number) {
    const fields = candidateFields(candidate);
    if (!fields || !onPick) return;
    setPicked(index);
    onPick(fields, candidateText(fields, candidate));
  }

  return (
    <div className="space-y-2 rounded-xl border border-border/60 bg-muted/25 p-2.5 text-xs">
      <div className="flex items-start gap-2">
        <Mail className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        {compact ? (
          <p className="min-w-0 flex-1 text-muted-foreground">{onPick ? "时间读错了？打开原邮件，点一下正确的那个就填进去。" : "打开邮件原文，核对读到的时间。"}</p>
        ) : (
        <div className="min-w-0 flex-1 space-y-0.5">
          <p className="[overflow-wrap:anywhere]">
            <span className="text-muted-foreground">来自邮件 </span>
            <span className="font-medium">《{source.subject || "（无主题）"}》</span>
            <span className="text-muted-foreground">
              {source.from ? ` · ${source.from}` : ""} · {received.getMonth() + 1}月{received.getDate()}日读到
            </span>
          </p>
          {source.evidence && <p className="line-clamp-2 text-muted-foreground [overflow-wrap:anywhere]">按这句读的：「{source.evidence}」</p>}
        </div>
        )}
        <Button type="button" size="xs" variant="outline" className="shrink-0" onClick={() => void load()} disabled={state.status === "loading"}>
          {state.status === "loading" ? <Loader2 className="animate-spin" /> : <ChevronDown className={cn("transition-transform", state.status === "ready" && "rotate-180")} />}
          {state.status === "ready" ? "收起原邮件" : "看原邮件"}
        </Button>
      </div>
      {state.status === "error" && (
        <p className="flex items-center gap-1 text-amber-700 dark:text-amber-300"><TriangleAlert className="size-3.5" />{state.message}</p>
      )}
      {state.status === "ready" && <Original mail={state.mail} picked={picked} onPick={onPick ? pick : null} />}
    </div>
  );
}

function Original({ mail, picked, onPick }: { mail: MailOriginal; picked: number | null; onPick: ((candidate: TimeCandidate, index: number) => void) | null }) {
  const choices = mail.candidates.map((candidate, index) => ({ candidate, index, fields: candidateFields(candidate) })).filter((choice) => choice.fields);
  // The text with each time it names as a button, in order (overlaps are left as text).
  const pieces: ReactNode[] = [];
  let at = 0;
  for (const { candidate, index, fields } of choices) {
    if (candidate.index < at) continue;
    if (candidate.index > at) pieces.push(mail.text.slice(at, candidate.index));
    const words = mail.text.slice(candidate.index, candidate.index + candidate.length);
    if (!onPick) {
      pieces.push(<mark key={`c-${index}`} className="rounded bg-amber-400/25 px-0.5 font-medium text-inherit">{words}</mark>);
      at = candidate.index + candidate.length;
      continue;
    }
    pieces.push(
      <button
        key={`c-${index}`}
        type="button"
        onClick={() => onPick(candidate, index)}
        title={`用这个：${candidateText(fields, candidate)}`}
        className={cn(
          "rounded px-0.5 font-medium underline decoration-dotted underline-offset-2 transition-colors",
          picked === index ? "bg-emerald-500/20 text-emerald-800 dark:text-emerald-200" : "bg-amber-400/25 hover:bg-amber-400/45"
        )}
      >
        {words}
      </button>
    );
    at = candidate.index + candidate.length;
  }
  if (at < mail.text.length) pieces.push(mail.text.slice(at));

  return (
    <div className="space-y-2">
      {!mail.available && mail.reason && <p className="flex items-start gap-1 text-amber-700 dark:text-amber-300"><TriangleAlert className="mt-0.5 size-3.5 shrink-0" />{mail.reason}</p>}
      {choices.length > 0 && !onPick ? (
        <p className="text-muted-foreground">邮件里提到的时间已用黄色标出：{choices.map(({ candidate, fields }) => candidateText(fields, candidate)).join("、")}</p>
      ) : choices.length > 0 && onPick ? (
        <div className="space-y-1">
          <p className="flex items-center gap-1 text-muted-foreground"><MousePointerClick className="size-3.5" />邮件里提到这些时间，点对的那个就填进去：</p>
          <div className="flex flex-wrap gap-1.5">
            {choices.map(({ candidate, index, fields }) => (
              <button
                key={index}
                type="button"
                onClick={() => onPick(candidate, index)}
                className={cn(
                  "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                  picked === index ? "border-emerald-500/50 bg-emerald-500/15 text-emerald-800 dark:text-emerald-200" : "border-border/70 bg-background hover:border-primary/40"
                )}
              >
                {candidate.label ? <span className="text-muted-foreground">{candidate.label.replace(/[：:\s]+$/, "")} · </span> : null}
                {candidateText(fields, candidate)}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <p className="text-muted-foreground">邮件里没找到能用的日期，可以直接在上面一句话改，或手动填。</p>
      )}
      {mail.text && (
        <div className="max-h-56 overflow-y-auto whitespace-pre-wrap rounded-lg border border-border/50 bg-background/70 p-2 leading-5 [overflow-wrap:anywhere]">
          {mail.available ? null : <p className="mb-1 text-muted-foreground">（当时记下的摘要）</p>}
          {pieces}
        </div>
      )}
    </div>
  );
}
