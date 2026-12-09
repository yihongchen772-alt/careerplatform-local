"use client";

import { useMemo, useState } from "react";
import { Check, Sparkles, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { parseSmartTime, shiftFields, smartDayText, type SmartFields } from "@/lib/smart-time";
import { cn } from "@/lib/utils";

/**
 * 「一句话改时间」: type 「明天下午3点」「推迟1天」「下周三 10:00-11:00」, or
 * paste the company's rescheduling mail, and the fields below are filled in.
 * Nothing is saved here: the applicant sees the fields change and saves.
 */
export function SmartTimeBox({
  value,
  onApply,
  idPrefix,
  autoFocus = false,
  allowWindow = true,
  className,
}: {
  value: SmartFields;
  onApply: (next: SmartFields) => void;
  idPrefix: string;
  autoFocus?: boolean;
  /** A 跟进 day or a 投递截止 has no window: a run of days keeps its first day. */
  allowWindow?: boolean;
  className?: string;
}) {
  const [text, setText] = useState("");
  const [now] = useState(() => new Date());
  const [applied, setApplied] = useState<string | null>(null);
  const outcome = useMemo(() => (text.trim() ? parseSmartTime(text, { now, base: value }) : null), [text, now, value]);

  function apply(fields: SmartFields, summary: string) {
    onApply(allowWindow ? fields : { ...fields, endDate: "" });
    setApplied(summary);
    setText("");
  }

  function takeParsed() {
    if (!outcome?.ok) return;
    const { date, time, endTime, endDate } = outcome.value;
    apply({ date, time, endTime, endDate }, outcome.value.summary);
  }

  function nudge(by: { days?: number; minutes?: number }, label: string) {
    const next = shiftFields(value, by);
    if (next) apply(next, `${label} → ${describeFields(next)}`);
  }

  const timed = !!value.date && !!value.time;
  const nudges: { label: string; by: { days?: number; minutes?: number } }[] = [
    { label: "提前1天", by: { days: -1 } },
    { label: "推迟1天", by: { days: 1 } },
    { label: "推迟1周", by: { days: 7 } },
    ...(timed
      ? [
          { label: "提前半小时", by: { minutes: -30 } },
          { label: "推迟半小时", by: { minutes: 30 } },
          { label: "推迟1小时", by: { minutes: 60 } },
        ]
      : []),
  ];

  return (
    <div className={cn("space-y-2 rounded-xl border border-primary/20 bg-primary/[0.035] p-2.5", className)}>
      <div className="flex items-start gap-2">
        <Sparkles className="mt-2 size-4 shrink-0 text-primary" aria-hidden />
        <Textarea
          id={`${idPrefix}-smart`}
          rows={1}
          autoFocus={autoFocus}
          value={text}
          maxLength={6000}
          aria-label="一句话改时间"
          placeholder="一句话改时间：明天下午3点 / 推迟1天 / 下周三 10:00-11:00 / 25号前，或粘贴改期邮件"
          className="max-h-40 min-h-9 resize-none bg-background/80 py-1.5"
          onChange={(event) => {
            setText(event.target.value);
            setApplied(null);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
              event.preventDefault();
              takeParsed();
            }
          }}
        />
        <Button type="button" size="sm" className="mt-0.5 shrink-0" disabled={!outcome?.ok} onClick={takeParsed}>
          填进去
        </Button>
      </div>
      {text.trim() ? (
        <p aria-live="polite" className={cn("pl-6 text-xs", outcome?.ok ? "text-foreground" : "text-amber-700 dark:text-amber-300")}>
          {outcome?.ok ? (
            <>
              → <span className="font-semibold">{outcome.value.summary}</span>
              <span className="text-muted-foreground">（回车或点「填进去」）</span>
            </>
          ) : outcome ? (
            <span className="inline-flex items-center gap-1"><TriangleAlert className="size-3.5" />{outcome.error}</span>
          ) : (
            "没看懂。试试：明天下午3点、周五上午10点、推迟两天、12月20日 14:00-15:00、20号前"
          )}
        </p>
      ) : applied ? (
        <p aria-live="polite" className="inline-flex items-center gap-1 pl-6 text-xs text-emerald-700 dark:text-emerald-300">
          <Check className="size-3.5" />已填好：{applied}，看一眼下面没问题就保存
        </p>
      ) : null}
      {value.date && (
        <div className="flex flex-wrap gap-1.5 pl-6">
          {nudges.map((nudgeItem) => (
            <button
              key={nudgeItem.label}
              type="button"
              onClick={() => nudge(nudgeItem.by, nudgeItem.label)}
              className="rounded-full border border-border/70 bg-background/80 px-2 py-0.5 text-[11px] font-medium text-muted-foreground transition-colors hover:border-primary/40 hover:text-foreground"
            >
              {nudgeItem.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

/** 「12月13日（周六）14:00–15:00」「12月1日（周一） – 12月3日（周三）」. */
export function describeFields(fields: SmartFields): string {
  if (!fields.date) return "";
  if (fields.endDate && fields.endDate !== fields.date) return `${smartDayText(fields.date)} – ${smartDayText(fields.endDate)}`;
  return `${smartDayText(fields.date)}${fields.time ? ` ${fields.time}${fields.endTime ? `–${fields.endTime}` : ""}` : ""}`;
}
