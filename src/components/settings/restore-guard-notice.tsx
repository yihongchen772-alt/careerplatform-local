"use client";

import { useEffect, useState } from "react";
import { AlertTriangle, Info } from "lucide-react";
import { toast } from "sonner";
import { Checkbox } from "@/components/ui/checkbox";
import { cn } from "@/lib/utils";
import type { RestoreGuard, UnreadableSecrets } from "@/lib/restore-guard";
import type { DesktopProfilesState } from "@/types/desktop-profiles";

export type ActiveProfile = { name: string; isDefault: boolean };

/** The 档案 a restore lands in, from the desktop App; null where there is only one. */
export function useActiveProfile(): ActiveProfile | null {
  const [profile, setProfile] = useState<ActiveProfile | null>(null);
  useEffect(() => {
    const bridge = window.desktopProfiles;
    if (!bridge) return;
    let alive = true;
    const take = (state: DesktopProfilesState) => {
      const active = state.profiles.find((item) => item.id === state.activeProfileId);
      if (alive && active) setProfile({ name: active.name, isDefault: active.isDefault });
    };
    void bridge.list().then(take).catch(() => {});
    const off = bridge.onChanged(take);
    return () => {
      alive = false;
      off();
    };
  }, []);
  return profile;
}

/** Where a restore lands and whose data comes in; someone else's over this 档案 waits for a tick. */
export function RestoreGuardNotice({ guard, acknowledged, onAcknowledgedChange }: { guard: RestoreGuard; acknowledged: boolean; onAcknowledgedChange: (value: boolean) => void }) {
  const danger = guard.level === "danger";
  return (
    <div
      className={cn(
        "space-y-2 rounded-lg border p-3 text-sm",
        danger ? "border-destructive/40 bg-destructive/8" : guard.level === "note" ? "border-amber-500/30 bg-amber-500/8" : "bg-muted/30",
      )}
    >
      <p className="flex flex-wrap items-baseline gap-x-1.5 text-foreground">
        <span className="text-muted-foreground">恢复到</span>
        <span className="font-semibold">{guard.target}</span>
        <span className="text-muted-foreground">· 备份里是</span>
        <span className="font-semibold">{guard.owner ? `「${guard.owner}」的数据` : "没写名字的数据"}</span>
      </p>
      <p className={cn("flex gap-1.5 leading-relaxed", danger ? "font-medium text-destructive" : "text-muted-foreground")}>
        {danger ? <AlertTriangle className="mt-0.5 size-4 shrink-0" /> : <Info className="mt-0.5 size-4 shrink-0" />}
        <span>{guard.message}</span>
      </p>
      {guard.ackLabel && (
        <label className="flex cursor-pointer items-start gap-2 text-destructive">
          <Checkbox checked={acknowledged} onCheckedChange={(checked) => onAcknowledgedChange(checked === true)} className="mt-0.5" />
          <span>{guard.ackLabel}</span>
        </label>
      )}
    </div>
  );
}

/**
 * After a restore: AI Key from another computer (which cannot be opened here)
 * is swapped for the 主档案's in a second 档案, and what still has to be
 * typed again is said once.
 */
export async function settleRestoreSecrets(result: Partial<UnreadableSecrets>, profile: ActiveProfile | null) {
  const notes: string[] = [];
  if (result.aiKeysDropped?.length) {
    let providers: string[] | null = null;
    if (profile && !profile.isDefault && window.desktopProfiles?.syncAiKeys) {
      const synced = await window.desktopProfiles.syncAiKeys().catch(() => null);
      if (synced?.ok && synced.synced > 0) providers = synced.providers ?? [];
    }
    notes.push(
      providers
        ? `备份里的 AI Key 是在另一台电脑上加密的，这台电脑解不开，已改用主档案的 AI Key${providers.length ? `（${providers.join(" / ")}）` : ""}。`
        : "备份里的 AI Key 是在另一台电脑上加密的，这台电脑解不开，已经去掉了。用 AI 前请到「设置 → AI」重新填一次 Key。",
    );
  }
  if (result.mailUnreadable) notes.push(`${result.mailUnreadable} 个邮箱的授权码也是在另一台电脑上加密的，要读邮件请到「设置 → 邮件与提醒 → 收件箱扫描」重新填一次。`);
  if (result.otherUnreadable?.length) notes.push(`${result.otherUnreadable.join("、")}也要重新填一次。`);
  for (const note of notes) toast.info(note, { duration: 12000 });
}
