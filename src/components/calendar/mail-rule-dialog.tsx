"use client";

import { useEffect, useState, type ReactElement } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { NativeSelect } from "@/components/ui/native-select";
import { addMailRule, previewMailRule, type MailRulePreview } from "@/lib/actions/calendar-smart";
import { cn } from "@/lib/utils";
import { MAIL_RULE_ACTION_LABELS, MAIL_RULE_FIELD_LABELS, type MailRuleAction, type MailRuleField } from "@/lib/mail-rules";

/**
 * 「以后这类邮件…」: a rule the mail reader follows from now on — leave mail
 * from a sender or with a subject alone, or keep it off the calendar (it is
 * still listed as a 待办). Offered from one mail with its words filled in.
 */
export function MailRuleDialog({
  suggestion,
  trigger,
}: {
  suggestion?: { subject: string; from: string; sharedSender: boolean } | null;
  trigger: ReactElement;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const firstField: MailRuleField = suggestion && !suggestion.sharedSender && suggestion.from && !suggestion.subject ? "from" : "subject";
  const [field, setField] = useState<MailRuleField>(firstField);
  const [text, setText] = useState(firstField === "from" ? suggestion?.from ?? "" : suggestion?.subject ?? "");
  const [action, setAction] = useState<MailRuleAction>("ignore");
  const [saving, setSaving] = useState(false);
  // How many recent mails the rule would have caught, for the words as typed (a stale answer is not shown).
  const previewKey = `${field}\u0000${text.trim()}`;
  const [preview, setPreview] = useState<{ key: string; value: MailRulePreview } | null>(null);
  useEffect(() => {
    if (!open || text.trim().length < 2) return;
    let live = true;
    const timer = setTimeout(() => {
      void previewMailRule({ field, text: text.trim() }).then((result) => {
        if (live && result.ok) setPreview({ key: `${field}\u0000${text.trim()}`, value: result.data });
      });
    }, 350);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [open, field, text]);
  const hits = preview?.key === previewKey && text.trim().length >= 2 ? preview.value : null;
  const broad = !!hits && action === "ignore" && hits.total >= 6 && hits.count / hits.total > 0.5;

  function reset() {
    setField(firstField);
    setText(firstField === "from" ? suggestion?.from ?? "" : suggestion?.subject ?? "");
    setAction("ignore");
  }

  function pickField(next: MailRuleField) {
    setField(next);
    if (suggestion) setText(next === "from" ? suggestion.from : suggestion.subject);
  }

  async function save() {
    setSaving(true);
    try {
      const result = await addMailRule({ field, text, action });
      if (!result.ok) return void toast.error(result.message);
      toast.success(result.data.cleared ? `已加规则，顺手清掉了 ${result.data.cleared} 封还在等你处理的同类邮件` : "已加规则，以后的邮件按它来");
      setOpen(false);
      router.refresh();
    } finally {
      setSaving(false);
    }
  }

  const shared = field === "from" && !!suggestion?.sharedSender && text.trim() === suggestion.from.trim();
  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); if (next) reset(); }}>
      <DialogTrigger render={trigger} />
      <DialogContent className="sm:max-w-md [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>以后这类邮件怎么处理</DialogTitle>
          <DialogDescription>读邮件时先看你的规则。已经在日历上的不受影响（要撤销请用每条记录的「撤销」）。</DialogDescription>
        </DialogHeader>
        <div className="min-w-0 space-y-3">
          <div className="grid gap-2 sm:grid-cols-[8.5rem_minmax(0,1fr)]">
            <div className="space-y-1">
              <Label htmlFor="mail-rule-field" className="text-xs text-muted-foreground">哪类邮件</Label>
              <NativeSelect id="mail-rule-field" value={field} onChange={(event) => pickField(event.target.value as MailRuleField)}>
                {(Object.keys(MAIL_RULE_FIELD_LABELS) as MailRuleField[]).map((key) => <option key={key} value={key}>{MAIL_RULE_FIELD_LABELS[key]}</option>)}
              </NativeSelect>
            </div>
            <div className="space-y-1">
              <Label htmlFor="mail-rule-text" className="text-xs text-muted-foreground">{field === "from" ? "发件人里的字（地址或名字）" : "主题里的字"}</Label>
              <Input id="mail-rule-text" value={text} maxLength={80} placeholder={field === "from" ? "例如 newsletter@example.com" : "例如 满意度调查"} onChange={(event) => setText(event.target.value)} />
            </div>
          </div>
          {hits && (
            <p className={cn("rounded-lg px-2.5 py-1.5 text-xs [overflow-wrap:anywhere]", broad ? "border border-amber-500/30 bg-amber-500/[0.06] text-amber-800 dark:text-amber-200" : "bg-muted/60 text-muted-foreground")}>
              {hits.count === 0
                ? `最近 60 天读到的 ${hits.total} 封求职邮件里没有符合的，只对以后的邮件起作用。`
                : `最近 60 天有 ${hits.count} 封符合：${hits.samples.map((subject) => `《${subject}》`).join("")}${hits.count > hits.samples.length ? " 等" : ""}。`}
              {hits.onCalendar > 0 && ` 其中 ${hits.onCalendar} 封已在日历上，不受影响。`}
              {broad && " 这会挡掉一半以上的求职邮件，换几个更具体的字？"}
            </p>
          )}
          {shared && (
            <p className="flex items-start gap-1.5 rounded-lg border border-amber-500/30 bg-amber-500/[0.06] px-2.5 py-1.5 text-xs text-amber-800 dark:text-amber-200">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              这是招聘系统的公用发件地址，很多公司的面试通知都从这里发，按发件人忽略会误伤。建议改用主题。
            </p>
          )}
          <div className="space-y-1">
            <Label htmlFor="mail-rule-action" className="text-xs text-muted-foreground">怎么处理</Label>
            <NativeSelect id="mail-rule-action" value={action} onChange={(event) => setAction(event.target.value as MailRuleAction)}>
              {(Object.keys(MAIL_RULE_ACTION_LABELS) as MailRuleAction[]).map((key) => <option key={key} value={key}>{MAIL_RULE_ACTION_LABELS[key]}</option>)}
            </NativeSelect>
            <p className="text-xs text-muted-foreground">{action === "ignore" ? "这类邮件不再读、不再出现在待办和「邮件里的安排」。" : "照常记成待办，但不会自动写进日历，要不要加由你决定。"}</p>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>取消</Button>
          <Button disabled={saving || text.trim().length < 2} onClick={save}>{saving ? "保存中…" : "加这条规则"}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
