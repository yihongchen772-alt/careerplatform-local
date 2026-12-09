"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { ExternalLink } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SmartTimeBox } from "@/components/schedule/smart-time-box";
import { setEntryDate } from "@/lib/actions/calendar-smart";
import { entryDays, type CalendarEntry } from "@/lib/calendar-entries";
import type { SmartFields } from "@/lib/smart-time";

const OPEN_LABEL: Record<string, string> = { task: "打开待办", position: "打开岗位池", contact: "打开人脉" };
const pad = (value: number) => String(value).padStart(2, "0");

/**
 * 点开改日期 for a 待办, a 岗位's 投递截止 or a 跟进 day: the same 「一句话改时间」
 * box as everywhere else, and the day (with an optional clock time).
 */
export function QuickDateDialog({ entry, onClose }: { entry: CalendarEntry | null; onClose: () => void }) {
  return (
    <Dialog open={!!entry} onOpenChange={(open) => { if (!open) onClose(); }}>
      {entry && <QuickBody key={entry.key} entry={entry} onClose={onClose} />}
    </Dialog>
  );
}

function initialFields(entry: CalendarEntry): SmartFields {
  const { start, end } = entryDays(entry);
  if (entry.timed) {
    const at = new Date(entry.startsAt);
    return { date: start, time: `${pad(at.getHours())}:${pad(at.getMinutes())}`, endTime: "", endDate: "" };
  }
  return { date: start, time: "", endTime: "", endDate: end > start ? end : "" };
}

function QuickBody({ entry, onClose }: { entry: CalendarEntry; onClose: () => void }) {
  const router = useRouter();
  const [fields, setFields] = useState<SmartFields>(() => initialFields(entry));
  const [saving, setSaving] = useState(false);
  const isTask = entry.kind === "task";
  const what = entry.kind === "position" ? "投递截止日" : entry.kind === "contact" ? "跟进日期" : "日期";

  async function save() {
    if (!fields.date) return void toast.error("请先选日期");
    if (fields.endDate && fields.endDate < fields.date) return void toast.error("结束日期不能早于开始日期");
    setSaving(true);
    try {
      const result = await setEntryDate({
        kind: entry.kind as "task" | "position" | "contact",
        id: entry.id,
        date: fields.date,
        time: fields.time,
        endDate: isTask && !fields.time ? fields.endDate : "",
      });
      if (!result.ok) return void toast.error(result.message);
      toast.success(`已改好${what}`);
      onClose();
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  return (
    <DialogContent className="sm:max-w-lg [&>*]:min-w-0">
      <DialogHeader>
        <DialogTitle>改{what}</DialogTitle>
        <DialogDescription className="truncate">{entry.title}{entry.detail ? ` · ${entry.detail}` : ""}</DialogDescription>
      </DialogHeader>
      <div className="min-w-0 space-y-3">
        <SmartTimeBox value={fields} onApply={(next) => setFields({ ...next, endTime: "" })} idPrefix="quick-date" autoFocus allowWindow={isTask} />
        <div className="grid gap-2 sm:grid-cols-3">
          <div className="space-y-1">
            <Label htmlFor="quick-date-day" className="text-xs text-muted-foreground">日期</Label>
            <Input id="quick-date-day" type="date" value={fields.date} onChange={(event) => setFields({ ...fields, date: event.target.value, ...(event.target.value ? {} : { time: "", endDate: "" }) })} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="quick-date-time" className="text-xs text-muted-foreground">几点（可不填）</Label>
            <Input id="quick-date-time" type="time" value={fields.time} disabled={!fields.date} onChange={(event) => setFields({ ...fields, time: event.target.value, ...(event.target.value ? { endDate: "" } : {}) })} />
          </div>
          {isTask && !fields.time && (
            <div className="space-y-1">
              <Label htmlFor="quick-date-end" className="text-xs text-muted-foreground">到哪天为止（可不填）</Label>
              <Input id="quick-date-end" type="date" min={fields.date || undefined} disabled={!fields.date} value={fields.endDate} onChange={(event) => setFields({ ...fields, endDate: event.target.value })} />
            </div>
          )}
        </div>
      </div>
      <DialogFooter className="sm:justify-between">
        {entry.href ? (
          <Link href={entry.href} className={buttonVariants({ variant: "ghost", size: "sm" })}>
            <ExternalLink />
            {OPEN_LABEL[entry.kind] ?? "打开"}
          </Link>
        ) : <span />}
        <span className="flex gap-2">
          <Button variant="outline" onClick={onClose}>取消</Button>
          <Button disabled={saving} onClick={save}>{saving ? "保存中…" : "保存"}</Button>
        </span>
      </DialogFooter>
    </DialogContent>
  );
}
