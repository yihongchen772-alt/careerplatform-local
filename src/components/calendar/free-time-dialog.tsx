"use client";

import { useMemo, useState } from "react";
import { toast } from "sonner";
import { CalendarPlus, Copy } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { clockText, dayTitle, freeSlots, freeSlotsText, localKey, type CalendarEntry, type FreeSlot } from "@/lib/calendar-entries";
import { cn } from "@/lib/utils";

const toMinutes = (value: string) => {
  const match = /^(\d{1,2}):(\d{2})$/.exec(value);
  return match ? Number(match[1]) * 60 + Number(match[2]) : NaN;
};

/**
 * 找空闲时间: HR asks「您哪些时间方便？」— the free stretches in the coming
 * days around what is already booked, ready to copy as a reply, or to put
 * straight onto the calendar.
 */
export function FreeTimeDialog({ open, onOpenChange, entries, now, onAdd }: { open: boolean; onOpenChange: (open: boolean) => void; entries: CalendarEntry[]; now: number; onAdd: (day: string, time: string) => void }) {
  const [days, setDays] = useState("7");
  const [from, setFrom] = useState("09:00");
  const [to, setTo] = useState("18:00");
  const [length, setLength] = useState("60");
  const [gap, setGap] = useState("30");
  const [skipWeekends, setSkipWeekends] = useState(true);
  const [unpicked, setUnpicked] = useState<Set<string>>(new Set());

  const dayStart = toMinutes(from);
  const dayEnd = toMinutes(to);
  const valid = Number.isFinite(dayStart) && Number.isFinite(dayEnd) && dayEnd > dayStart;
  const slots = useMemo(
    () =>
      valid
        ? freeSlots(entries, { from: localKey(new Date(now)), days: Number(days), dayStart, dayEnd, minLength: Number(length), skipWeekends, gap: Number(gap), nowMs: now })
        : [],
    [entries, now, days, dayStart, dayEnd, length, skipWeekends, gap, valid]
  );
  const slotKey = (slot: FreeSlot) => `${slot.day}-${slot.start}`;
  const picked = slots.filter((slot) => !unpicked.has(slotKey(slot)));
  const byDay = slots.reduce<{ day: string; slots: FreeSlot[] }[]>((groups, slot) => {
    const last = groups.at(-1);
    if (last?.day === slot.day) last.slots.push(slot);
    else groups.push({ day: slot.day, slots: [slot] });
    return groups;
  }, []);

  async function copy() {
    if (!picked.length) return void toast.error("先勾上要发给 HR 的时间");
    try {
      await navigator.clipboard.writeText(freeSlotsText(picked));
      toast.success(`已复制 ${picked.length} 段空闲时间，粘贴到回复里就行`);
    } catch {
      toast.error("复制失败，请重试");
    }
  }

  function toggle(slot: FreeSlot) {
    setUnpicked((previous) => {
      const next = new Set(previous);
      const key = slotKey(slot);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>找空闲时间</DialogTitle>
          <DialogDescription>避开日历里已经约好的面试和日程，列出接下来能约的时间。勾选后复制，直接回复 HR。</DialogDescription>
        </DialogHeader>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="space-y-1.5">
            <Label htmlFor="free-days">范围</Label>
            <NativeSelect id="free-days" value={days} onChange={(event) => setDays(event.target.value)}>
              <option value="3">接下来 3 天</option>
              <option value="7">接下来 7 天</option>
              <option value="14">接下来 14 天</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="free-length">至少空出</Label>
            <NativeSelect id="free-length" value={length} onChange={(event) => setLength(event.target.value)}>
              <option value="30">30 分钟</option>
              <option value="60">1 小时</option>
              <option value="90">1.5 小时</option>
              <option value="120">2 小时</option>
            </NativeSelect>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="free-from">每天从</Label>
            <Input id="free-from" type="time" step={900} value={from} onChange={(event) => setFrom(event.target.value)} />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="free-to">到</Label>
            <Input id="free-to" type="time" step={900} value={to} onChange={(event) => setTo(event.target.value)} />
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm">
          <label className="inline-flex cursor-pointer items-center gap-2">
            <input type="checkbox" className="size-4 accent-[var(--primary)]" checked={skipWeekends} onChange={(event) => setSkipWeekends(event.target.checked)} />
            跳过周末
          </label>
          <label className="inline-flex items-center gap-2">
            前后各留
            <NativeSelect aria-label="每个安排前后留出的时间" className="h-8 w-24" value={gap} onChange={(event) => setGap(event.target.value)}>
              <option value="0">不留</option>
              <option value="15">15 分钟</option>
              <option value="30">30 分钟</option>
              <option value="60">1 小时</option>
            </NativeSelect>
          </label>
        </div>

        <div className="max-h-[40vh] space-y-3 overflow-y-auto rounded-xl border border-border/60 p-3">
          {!valid ? (
            <p className="py-6 text-center text-sm text-muted-foreground">结束时间要晚于开始时间</p>
          ) : byDay.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">这段时间排满了，试试放宽范围或缩短时长</p>
          ) : (
            byDay.map((group) => (
              <div key={group.day}>
                <p className="mb-1.5 text-xs font-semibold text-muted-foreground">{dayTitle(group.day)}</p>
                <ul className="flex flex-wrap gap-1.5">
                  {group.slots.map((slot) => {
                    const on = !unpicked.has(slotKey(slot));
                    return (
                      <li key={slotKey(slot)} className={cn("inline-flex items-center overflow-hidden rounded-lg border text-sm transition-colors", on ? "border-primary/40 bg-primary/8" : "border-border/70 text-muted-foreground")}>
                        <button type="button" aria-pressed={on} onClick={() => toggle(slot)} className="px-2.5 py-1 tabular-nums" title={on ? "点一下不发这一段" : "点一下发这一段"}>
                          {clockText(slot.start)}–{clockText(slot.end)}
                        </button>
                        <button
                          type="button"
                          onClick={() => onAdd(slot.day, clockText(slot.start))}
                          className="border-l border-inherit px-1.5 py-1 text-muted-foreground hover:bg-muted hover:text-foreground"
                          aria-label={`在 ${dayTitle(slot.day)} ${clockText(slot.start)} 加日程`}
                          title="就约这个时间：加到日历"
                        >
                          <CalendarPlus className="size-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            ))
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <p className="self-center text-xs text-muted-foreground">{slots.length ? `已选 ${picked.length} / ${slots.length} 段` : ""}</p>
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => onOpenChange(false)}>关闭</Button>
            <Button onClick={() => void copy()} disabled={!picked.length}><Copy />复制回复文字</Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
