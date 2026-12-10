"use client";
import { MailEventDialog } from "@/components/dashboard/mail-event-dialog";

import { useState } from "react";
import { toast } from "sonner";
import { ListChecks, Plus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Checkbox } from "@/components/ui/checkbox";
import { ConfirmDeleteButton } from "@/components/ui/confirm-delete-button";
import {
  PersonalTaskFormDialog,
  type PersonalTaskInitial,
} from "@/components/dashboard/personal-task-form-dialog";
import { toggleTaskDone, deletePersonalTask, cleanupDuplicateImportedTasks } from "@/lib/actions/personal-tasks";

type LinkOption = { id: string; label: string };

/** 「已逾期 2 天」 / 「今天」 / 「明天」 / 「3 天后」 for a date within a week; nothing further out. */
export function dueTag(dueDate: string, now: number): { text: string; late: boolean } | null {
  const due = new Date(dueDate);
  const today = new Date(now);
  const days = Math.round((new Date(due.getFullYear(), due.getMonth(), due.getDate()).getTime() - new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime()) / 86_400_000);
  if (days < 0) return { text: `已逾期 ${-days} 天`, late: true };
  if (days === 0) return { text: "今天", late: true };
  if (days === 1) return { text: "明天", late: true };
  if (days <= 7) return { text: `${days} 天后`, late: false };
  return null;
}

export type PersonalTaskRow = PersonalTaskInitial & { done: boolean; mailEventDraft?: unknown; mailEventId?: string | null; /** Made from a mail: can be put on the calendar even when the mail named no time. */ fromMail?: boolean };

export function PersonalTaskCard({
  tasks,
  positions,
  applications,
  duplicateMailTaskCount,
}: {
  tasks: PersonalTaskRow[];
  positions: LinkOption[];
  applications: LinkOption[];
  duplicateMailTaskCount: number;
}) {
  const [busy, setBusy] = useState<string | null>(null);
  const [now] = useState(() => Date.now());

  const pending = tasks
    .filter((t) => !t.done)
    .sort((a, b) => {
      if (!a.dueDate && !b.dueDate) return 0;
      if (!a.dueDate) return 1;
      if (!b.dueDate) return -1;
      return a.dueDate.localeCompare(b.dueDate);
    });
  const done = tasks.filter((t) => t.done);

  async function handleToggle(id: string, next: boolean) {
    setBusy(id);
    try {
      await toggleTaskDone(id, next);
    } catch {
      toast.error("操作失败，请重试");
    } finally {
      setBusy(null);
    }
  }

  async function handleDelete(id: string) {
    try {
      await deletePersonalTask(id);
      toast.success("已删除");
    } catch {
      toast.error("删除失败");
    }
  }

  return (
    <Card className="surface-card rounded-xl">
      <CardHeader className="flex flex-col items-start justify-between gap-2 space-y-0 sm:flex-row sm:items-center">
        <CardTitle className="flex items-center gap-2.5"><span className="section-chip flex size-8 items-center justify-center rounded-xl bg-primary/10 text-primary"><ListChecks className="size-4" /></span>我的待办</CardTitle>
        <div className="flex flex-wrap items-center gap-2">
          {duplicateMailTaskCount > 0 && <ConfirmDeleteButton
            trigger={<Button size="sm" variant="ghost">清理重复邮件（{duplicateMailTaskCount}）</Button>}
            title={`清理 ${duplicateMailTaskCount} 条重复邮件日程？`}
            description="只删除内容完全相同、未完成且没有日期或岗位关联的旧邮件导入项；其他日程不会删除。"
            onConfirm={async () => {
              try {
                const count = await cleanupDuplicateImportedTasks();
                toast.success(count > 0 ? `已清理 ${count} 条重复日程` : "没有可清理的重复日程");
              } catch {
                toast.error("清理失败，请重试");
              }
            }}
          />}
          <PersonalTaskFormDialog
            positions={positions}
            applications={applications}
            openOnQuery="task"
            trigger={
              <Button size="sm" variant="outline">
                <Plus />
                添加
              </Button>
            }
          />
        </div>
      </CardHeader>
      <CardContent className="space-y-2">
        {tasks.length === 0 ? (
          <div className="rounded-xl border border-border/50 bg-background/30 px-4 py-5">
            <p className="text-sm font-medium">记下自己要做的事</p>
            <p className="mt-1 text-xs leading-5 text-muted-foreground">例如联系内推人、准备二面，也可以关联到对应岗位。面试和笔试的时间请在「日历」里添加。</p>
          </div>
        ) : (
          <>
            {pending.map((t) => (
              <TaskRow
                key={t.id}
                task={t}
                positions={positions}
                applications={applications}
                busy={busy === t.id}
                now={now}
                onToggle={handleToggle}
                onDelete={handleDelete}
              />
            ))}
            {done.length > 0 && (
              <details className="pt-1">
                <summary className="cursor-pointer text-xs text-muted-foreground">
                  已完成（{done.length}）
                </summary>
                <div className="mt-2 space-y-2">
                  {done.map((t) => (
                    <TaskRow
                      key={t.id}
                      task={t}
                      positions={positions}
                      applications={applications}
                      busy={busy === t.id}
                      now={now}
                      onToggle={handleToggle}
                      onDelete={handleDelete}
                    />
                  ))}
                </div>
              </details>
            )}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function TaskRow({
  task,
  positions,
  applications,
  busy,
  now,
  onToggle,
  onDelete,
}: {
  task: PersonalTaskRow;
  positions: LinkOption[];
  applications: LinkOption[];
  busy: boolean;
  now: number;
  onToggle: (id: string, next: boolean) => void;
  onDelete: (id: string) => void;
}) {
  const linked =
    positions.find((p) => p.id === task.positionId) ??
    applications.find((a) => a.id === task.applicationId);
  const tag = !task.done && task.dueDate ? dueTag(task.dueDateEnd ?? task.dueDate, now) : null;

  return (
    <div className="flex items-start gap-2 rounded-md border p-2 text-sm">
      <Checkbox
        className="mt-0.5"
        checked={task.done}
        disabled={busy}
        onCheckedChange={(checked) => onToggle(task.id, checked === true)}
        aria-label={`标记 ${task.title} 完成`}
      />
      <div className="min-w-0 flex-1">
        <p className={task.done ? "truncate text-muted-foreground line-through" : "truncate font-medium"}>
          {tag && <span className={tag.late ? "mr-1.5 rounded-full bg-destructive/10 px-1.5 py-0.5 text-xs font-normal text-destructive" : "mr-1.5 rounded-full bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground"}>{tag.text}</span>}
          {task.title}
        </p>
        <p className="text-xs text-muted-foreground">
          {[
            task.dueDate &&
              (task.dueDateEnd
                ? `${new Date(task.dueDate).toLocaleDateString("zh-CN")} - ${new Date(task.dueDateEnd).toLocaleDateString("zh-CN")}`
                : new Date(task.dueDate).toLocaleDateString("zh-CN")),
            linked?.label,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
        {task.note && <TaskNote note={task.note} />}
        {task.mailEventDraft ? <MailEventDialog taskId={task.id} initial={task.mailEventDraft} eventId={task.mailEventId} />
          // 邮件没读出日程（进度更新、其他通知）：补个时间也能进日历和「接下来」。
          : task.fromMail && !task.done ? <MailEventDialog taskId={task.id} initial={{ title: task.title.replace(/^([^：]{1,12})：(.+)$/, "$2 $1") }} eventId={task.mailEventId} label="补时间，加到「接下来」" /> : null}
      </div>
      <div className="flex shrink-0 gap-1">
        <PersonalTaskFormDialog
          positions={positions}
          applications={applications}
          initial={task}
          trigger={
            <Button size="sm" variant="ghost">
              编辑
            </Button>
          }
        />
        <ConfirmDeleteButton
          trigger={
            <Button size="sm" variant="ghost">
              删除
            </Button>
          }
          title={`确定删除「${task.title}」吗？`}
          onConfirm={() => onDelete(task.id)}
        />
      </div>
    </div>
  );
}

// Tasks made from a mail carry the mail's subject / sender / inbox below the
// summary; on the card only the summary shows, the rest on hover.
const MAIL_META = /^(?:邮件主题|来自|收件箱|发件人|待办|口令)[：:]/;

function TaskNote({ note }: { note: string }) {
  const lines = note.split("\n").map((line) => line.trim());
  const meta = lines.filter((line) => MAIL_META.test(line));
  const text = lines.filter((line) => line && !MAIL_META.test(line)).join(" ");
  if (!text && !meta.length) return null;
  return (
    <p className="mt-1 text-xs [overflow-wrap:anywhere]" title={meta.length ? meta.join("\n") : undefined}>
      {text || meta.find((line) => line.startsWith("邮件主题"))?.replace(MAIL_META, "")}
      {meta.length > 0 && text && <span className="ml-1 text-muted-foreground">· 来自邮件</span>}
    </p>
  );
}
