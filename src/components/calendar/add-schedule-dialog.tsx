"use client";

import { useMemo, useState, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { CalendarPlus, ClipboardPaste, Loader2 } from "lucide-react";
import type { ApplicationStage } from "@prisma/client";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { useOpenFromQuery, type NewThing } from "@/lib/use-open-from-query";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { EMPTY_SCHEDULE, ScheduleFields, scheduleFromDraft, type ScheduleDraft } from "@/components/schedule/schedule-fields";
import { defaultScheduleStage, scheduleStageChoices } from "@/lib/interview-schedule";
import { matchApplication } from "@/lib/application-search";
import { STAGE_LABELS } from "@/lib/stage-labels";
import { addCalendarItem, addStageSchedule } from "@/lib/actions/schedule";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { describeFields, SmartTimeBox } from "@/components/schedule/smart-time-box";
import { recognizePastedSchedule } from "@/lib/actions/calendar-smart";

export type ScheduleApplication = { id: string; companyName: string; aliases: string[]; title: string; currentStage: ApplicationStage };

/**
 * The one place to put an interview, a 笔试 or any other dated item on the
 * calendar: pick the 投递 it belongs to (its time then shows on that 投递
 * too), or leave it unlinked for something of your own.
 */
/** A start picked on the time grid, and an end an hour after it (same day). */
function timesFrom(time: string | undefined): { time: string; endTime: string } {
  if (!time || !/^\d{2}:\d{2}$/.test(time)) return { time: "", endTime: "" };
  const [h, m] = time.split(":").map(Number);
  const end = Math.min(h * 60 + m + 60, 23 * 60 + 59);
  return { time, endTime: `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}` };
}

export function AddScheduleDialog({
  applications,
  defaultDate,
  defaultTime,
  trigger,
  open: openProp,
  onOpenChange,
  openOnQuery,
}: {
  applications: ScheduleApplication[];
  defaultDate?: string;
  /** HH:MM picked on the week view's time grid; the end is an hour later. */
  defaultTime?: string;
  trigger?: ReactElement;
  /** Opens on arrival with ?new=schedule (the sidebar's 新建 menu). */
  openOnQuery?: NewThing;
  /** Opened from elsewhere (a day of 日历表): no trigger of its own. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const controlled = openProp !== undefined;
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlled ? openProp : ownOpen;
  const setOpen = (next: boolean) => {
    if (!controlled) setOwnOpen(next);
    onOpenChange?.(next);
  };
  useOpenFromQuery(openOnQuery, () => setOpen(true));
  const [query, setQuery] = useState("");
  const [applicationId, setApplicationId] = useState<string | null>(null);
  const [round, setRound] = useState<ApplicationStage>("INTERVIEW_1");
  const [title, setTitle] = useState("");
  const [draft, setDraft] = useState<ScheduleDraft>({ ...EMPTY_SCHEDULE, date: defaultDate ?? "", ...timesFrom(defaultTime) });
  const [saving, setSaving] = useState(false);
  // 「粘贴通知自动填」: an SMS / WeChat / mail notice read into the form.
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasted, setPasted] = useState("");
  const [reading, setReading] = useState(false);
  const [readNote, setReadNote] = useState<string | null>(null);

  const chosen = applications.find((app) => app.id === applicationId) ?? null;
  const matches = useMemo(() => {
    const term = query.trim();
    if (!term) return [];
    return applications.filter((app) => matchApplication({ companyName: app.companyName, aliases: app.aliases, title: app.title }, term)).slice(0, 6);
  }, [applications, query]);

  function pick(app: ScheduleApplication | null) {
    setApplicationId(app?.id ?? null);
    setQuery("");
    if (app) setRound(defaultScheduleStage(app.currentStage));
  }

  function reset() {
    setQuery("");
    setApplicationId(null);
    setTitle("");
    setDraft({ ...EMPTY_SCHEDULE, date: defaultDate ?? "", ...timesFrom(defaultTime) });
    setPasteOpen(false);
    setPasted("");
    setReadNote(null);
  }

  async function readPasted() {
    if (pasted.trim().length < 6) return void toast.error("把整条通知粘进来（至少要有日期或时间）");
    setReading(true);
    try {
      const result = await recognizePastedSchedule(pasted);
      if (!result.ok) return void toast.error(result.message);
      const found = result.data;
      setDraft((current) => ({ ...current, date: found.date, time: found.time, endTime: found.endTime, endDate: found.endDate, meetingInfo: found.meetingInfo || current.meetingInfo }));
      const app = found.applicationId ? applications.find((entry) => entry.id === found.applicationId) ?? null : null;
      if (app) pick(app);
      else if (!chosen) setTitle(found.title);
      // 「邀请你参加二面」: the round the notice names, when that 投递 can have it.
      const target = app ?? chosen;
      const round = target && found.stage && scheduleStageChoices(target.currentStage).includes(found.stage) ? found.stage : null;
      if (round) setRound(round);
      const said = describeFields({ date: found.date, time: found.time, endTime: found.endTime, endDate: found.endDate });
      const whose = target ? `${target.companyName} · ${target.title}${round ? ` · ${STAGE_LABELS[round]}` : ""}，` : "";
      setReadNote(`${found.via === "ai" ? "AI 读出" : "读出"}：${whose}${found.time || found.endDate ? said : `${said} 截止`}${found.evidence ? `（依据「${found.evidence.slice(0, 60)}」）` : ""}。核对一下再加入。`);
      setPasteOpen(false);
    } finally {
      setReading(false);
    }
  }

  async function save() {
    const parsed = scheduleFromDraft(draft);
    if ("error" in parsed) return void toast.error(parsed.error);
    const value = parsed.value;
    if (!value.nextDeadline) return void toast.error("请先选日期");
    if (!chosen && !title.trim()) return void toast.error("写一下这是什么事，例如「宝洁一面」");
    setSaving(true);
    try {
      if (chosen) {
        const result = await addStageSchedule(chosen.id, round, value);
        if (!result.ok) return void toast.error(result.message);
        toast.success(`已加到 ${chosen.companyName} 的「${STAGE_LABELS[round]}」，${value.nextHasTime ? "到点前会提醒你" : "截止日期已记上"}`);
      } else {
        const result = await addCalendarItem(title, value);
        if (!result.ok) return void toast.error(result.message);
        toast.success("已加入日历");
      }
      setOpen(false);
      reset();
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  const rounds = chosen ? scheduleStageChoices(chosen.currentStage) : [];
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) reset(); }}>
      {(!controlled || trigger) && <DialogTrigger render={trigger ?? <Button size="sm"><CalendarPlus />添加面试 / 笔试</Button>} />}
      <DialogContent className="sm:max-w-xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>添加到日历</DialogTitle>
          <DialogDescription>面试、笔试、测评截止都从这里加。选了投递，时间会同时出现在那条投递里。</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          {pasteOpen ? (
            <div className="space-y-2 rounded-xl border border-primary/20 bg-primary/[0.035] p-2.5">
              <Label htmlFor="add-schedule-paste" className="text-xs text-muted-foreground">把面试 / 笔试通知整条粘进来（短信、微信、邮件都行），自动填公司、时间和链接</Label>
              <Textarea id="add-schedule-paste" autoFocus value={pasted} maxLength={6000} rows={4} className="max-h-48 bg-background/80 text-sm" placeholder="例如：您好，邀请您参加某公司一面，时间 12月12日 14:00-15:00，腾讯会议 123 456 789…" onChange={(event) => setPasted(event.target.value)} />
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setPasteOpen(false)}>收起</Button>
                <Button type="button" size="sm" disabled={reading || pasted.trim().length < 6} onClick={() => void readPasted()}>
                  {reading ? <Loader2 className="animate-spin" /> : <ClipboardPaste />}
                  {reading ? "正在读…" : "识别并填好"}
                </Button>
              </div>
            </div>
          ) : (
            <button type="button" onClick={() => setPasteOpen(true)} className="flex w-full items-center gap-1.5 rounded-xl border border-dashed border-primary/35 px-3 py-2 text-left text-xs font-medium text-primary hover:bg-primary/[0.04]">
              <ClipboardPaste className="size-3.5" />
              有通知原文？粘贴进来自动填（短信 / 微信 / 邮件）
            </button>
          )}
          {readNote && <p className="rounded-lg bg-muted/50 px-2.5 py-1.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">{readNote}</p>}
          <div className="space-y-1.5">
            <Label className="text-xs text-muted-foreground">属于哪条投递（没有就不选）</Label>
            {chosen ? (
              <div className="flex min-w-0 items-center justify-between gap-2 rounded-xl border border-input px-3 py-2 text-sm">
                <span className="min-w-0 truncate font-medium">{chosen.companyName} · {chosen.title}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => pick(null)}>换一个</Button>
              </div>
            ) : (
              <>
                <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜公司或岗位，例如 宝洁" aria-label="搜索投递" />
                {matches.length > 0 && (
                  <ul className="overflow-hidden rounded-xl border border-border/70">
                    {matches.map((app) => (
                      <li key={app.id}>
                        <button type="button" className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm hover:bg-muted" onClick={() => pick(app)}>
                          <span className="min-w-0 truncate">{app.companyName} · {app.title}</span>
                          <span className="shrink-0 text-xs text-muted-foreground">{STAGE_LABELS[app.currentStage]}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                {query.trim() && matches.length === 0 && <p className="text-xs text-muted-foreground">没找到这条投递，可以不选，直接写标题。</p>}
              </>
            )}
          </div>
          {chosen ? (
            <div className="space-y-1.5">
              <Label htmlFor="add-schedule-round" className="text-xs text-muted-foreground">是哪一轮</Label>
              <NativeSelect id="add-schedule-round" value={round} onChange={(event) => setRound(event.target.value as ApplicationStage)}>
                {rounds.map((stage) => <option key={stage} value={stage}>{STAGE_LABELS[stage]}</option>)}
              </NativeSelect>
            </div>
          ) : (
            <div className="space-y-1.5">
              <Label htmlFor="add-schedule-title" className="text-xs text-muted-foreground">标题</Label>
              <Input id="add-schedule-title" value={title} maxLength={200} onChange={(event) => setTitle(event.target.value)} placeholder="例如：宝洁一面" />
            </div>
          )}
          <SmartTimeBox value={draft} onApply={(fields) => setDraft((current) => ({ ...current, ...fields }))} idPrefix="add-schedule" />
          <ScheduleFields value={draft} onChange={setDraft} idPrefix="add-schedule" />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
          <Button disabled={saving} onClick={save}>{saving ? "保存中…" : "加入日历"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
