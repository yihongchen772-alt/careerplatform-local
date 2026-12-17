"use client";

import Link from "next/link";
import { useState } from "react";
import { AudioLines, Check, Clock, Pencil, X } from "lucide-react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { ConfirmDeleteButton } from "@/components/ui/confirm-delete-button";
import {
  deleteInterviewSession,
  renameInterviewSession,
} from "@/lib/actions/interview-session";
import { cn } from "@/lib/utils";

export type SessionRow = {
  id: string;
  label: string;
  resumeName: string;
  status: "ACTIVE" | "ENDED";
  createdAt: string;
};

export function MockInterviewSessionList({ sessions }: { sessions: SessionRow[] }) {
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold tracking-tight text-foreground">
          <Clock className="size-4 text-violet-600 dark:text-violet-300" />
          演播室历史场次
        </p>
        <span className="rounded-full bg-foreground/[0.055] px-2 py-0.5 text-[11px] font-medium text-muted-foreground tabular-nums">
          共 {sessions.length} 场
        </span>
      </div>
      <div className="space-y-2">
        {sessions.map((s) => (
          <SessionRowItem key={s.id} session={s} />
        ))}
      </div>
    </div>
  );
}

function SessionRowItem({ session }: { session: SessionRow }) {
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(session.label);
  const [busy, setBusy] = useState(false);

  async function handleRename() {
    setBusy(true);
    try {
      const res = await renameInterviewSession(session.id, name);
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success("已改名");
      setRenaming(false);
    } finally {
      setBusy(false);
    }
  }

  if (renaming) {
    return (
      <div className="flex items-center gap-2 rounded-md border p-2">
        <Input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) void handleRename();
            if (e.key === "Escape") setRenaming(false);
          }}
          className="h-8"
          autoFocus
        />
        <Button
          size="icon"
          className="size-8 shrink-0"
          aria-label="保存名称"
          disabled={busy}
          onClick={handleRename}
        >
          <Check className="size-4" />
        </Button>
        <Button
          size="icon"
          variant="ghost"
          className="size-8 shrink-0"
          aria-label="取消重命名"
          onClick={() => {
            setName(session.label);
            setRenaming(false);
          }}
        >
          <X className="size-4" />
        </Button>
      </div>
    );
  }

  return (
    <div className="group flex items-center justify-between gap-2 rounded-xl border border-foreground/[0.07] bg-card/55 px-3 py-2.5 text-sm transition-all duration-200 hover:border-violet-500/25 hover:bg-violet-500/[0.04]">
      <Link href={`/mock-interview/${session.id}`} className="flex min-w-0 flex-1 items-center gap-3">
        <span
          className={cn(
            "grid size-8 shrink-0 place-items-center rounded-lg",
            session.status === "ACTIVE"
              ? "bg-violet-500/15 text-violet-600 dark:text-violet-300"
              : "bg-foreground/[0.05] text-muted-foreground"
          )}
        >
          <AudioLines className={cn("size-4", session.status === "ACTIVE" && "animate-pulse")} />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium text-foreground group-hover:text-violet-700 dark:group-hover:text-violet-300">
            {session.label}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {session.resumeName} ·{" "}
            <span className="tabular-nums">
              {new Date(session.createdAt).toLocaleDateString("zh-CN", { month: "numeric", day: "numeric" })}
            </span>
          </span>
        </span>
      </Link>
      <div className="flex shrink-0 items-center gap-1.5">
        <Badge
          variant={session.status === "ENDED" ? "secondary" : "outline"}
          className={cn(
            "rounded-full text-[11px]",
            session.status === "ACTIVE" &&
              "border-violet-500/30 bg-violet-500/10 text-violet-700 dark:text-violet-300"
          )}
        >
          {session.status === "ENDED" ? "已复盘" : "进行中 · 继续"}
        </Badge>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
          onClick={() => setRenaming(true)}
        >
          <Pencil className="size-3.5" />
        </Button>
        <ConfirmDeleteButton
          trigger={
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 px-1.5 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100"
            >
              删除
            </Button>
          }
          title={`删除「${session.label}」这场模拟面试？`}
          onConfirm={async () => {
            const res = await deleteInterviewSession(session.id);
            if (!res.ok) toast.error(res.message);
            else toast.success("已删除");
          }}
        />
      </div>
    </div>
  );
}
