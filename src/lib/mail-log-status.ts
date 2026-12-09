import type { MailRule } from "@/lib/mail-rules";

/**
 * 「邮件识别记录」: what reading one mail did about the calendar, and why, in
 * the applicant's words. Worked out from what the reader recorded on the
 * mail's 待办 (mailOutcome, mailAppliedAt, mailUndoneAt…).
 */

export type MailLogStatus =
  | "auto"
  | "moved"
  | "confirmed"
  | "undone"
  | "pending"
  | "no-time"
  | "dismissed"
  | "rule"
  | "conflict"
  | "decided"
  | "same"
  | "past"
  | "optional"
  | "afterthought"
  | "todo";

export type MailLogVerdict = {
  status: MailLogStatus;
  /** 「已自动写进日历」. */
  label: string;
  /** Why, in a sentence. */
  why: string;
  /** Its time is on the calendar because of this mail. */
  onCalendar: boolean;
  /** Written by the reader itself: 撤销 puts things back. */
  canUndo: boolean;
  /** Not on the calendar: it can still be added (after a look). */
  canAdd: boolean;
};

/** Which list a status belongs to: 进了日历 / 没进日历 / 等你处理. */
export const MAIL_LOG_GROUP: Record<MailLogStatus, "in" | "out" | "todo"> = {
  auto: "in",
  moved: "in",
  confirmed: "in",
  undone: "out",
  pending: "todo",
  "no-time": "todo",
  dismissed: "out",
  rule: "out",
  conflict: "todo",
  decided: "out",
  same: "out",
  past: "out",
  optional: "out",
  afterthought: "out",
  todo: "out",
};

export function mailLogVerdict(
  task: { done: boolean; mailEventId: string | null; mailAppliedAt: Date | string | null; mailUndoneAt: Date | string | null; mailOutcome: string | null },
  time: { hasTime: boolean; over: boolean } | null,
  rule: MailRule | null
): MailLogVerdict {
  const verdict = (status: MailLogStatus, label: string, why: string, extra: Partial<MailLogVerdict> = {}): MailLogVerdict => ({ status, label, why, onCalendar: false, canUndo: false, canAdd: false, ...extra });
  const outcome = task.mailOutcome;
  if (task.mailUndoneAt) return verdict("undone", "已撤销", "你撤销了这次自动写入，日历和投递已恢复原样。要用还可以重新加。", { canAdd: !!time });
  if (task.mailAppliedAt) {
    if (outcome === "user") return verdict("confirmed", "你确认后加入", "你点了「加入日历」，已写进日历。", { onCalendar: true, canUndo: true });
    if (outcome === "moved") return verdict("moved", "改期，已跟着改", "公司改了时间：已把原来那条安排改到新时间，不会多出一条。", { onCalendar: true, canUndo: true });
    if (outcome === "stage") return verdict("auto", "已自动写进投递", "认出了是哪条投递，时间记在它的进度上，日历和「接下来」也有。", { onCalendar: true, canUndo: true });
    return verdict("auto", "已自动加进日历", "时间和公司都读得很确定，自动加进了日历。", { onCalendar: true, canUndo: true });
  }
  if (task.mailEventId) return verdict("confirmed", "你核对后加入", "你核对过时间后加进了日历。", { onCalendar: true });
  switch (outcome) {
    case "dismissed":
      return verdict("dismissed", "你忽略了", "你在「邮件里的安排」点了忽略。", { canAdd: true });
    case "rule":
      return verdict("rule", "按你的规则没进日历", rule ? `命中你的规则：${rule.field === "from" ? "发件人" : "主题"}包含「${rule.text}」。` : "命中了你的一条邮件规则（规则可能已经删了）。", { canAdd: true });
    case "conflict":
      return verdict("conflict", "和你填的时间不一样", "这条投递上已经有你自己填的时间，没有覆盖。邮件的时间对的话，点「加入日历」。", { canAdd: true });
    case "decided":
      return verdict("decided", "你之前处理过", "这个时间你之前撤销、删除或改过，就没再加回来。", { canAdd: true });
    case "booked":
      return verdict("same", "已经约好", "你已经约好了时间，这封预约提醒不用再加。");
    case "same":
      return verdict("same", "日历上已有", "日历上已经有这个时间了（比如同一场面试的提醒邮件）。");
    case "past":
      return verdict("past", "时间已过", "读到的时间已经过去了，没有再加。", { canAdd: true });
    case "optional":
      return verdict("optional", "可选活动", "宣讲会、开放日这类可去可不去的活动，等你决定要不要加。", { canAdd: true });
    case "afterthought":
      return verdict("afterthought", "不是新安排", "面试后的感谢信或问卷，不是新的安排。");
  }
  if (!time) {
    if (outcome === "no-time") return verdict("no-time", "没写具体时间", "邮件里没有具体的日期和时间（可能要你自己去预约，或者会另行通知）。约好后点「加入日历」填上。", { canAdd: true });
    return verdict("todo", "只记成待办", "不是面试、笔试这类有时间的安排，记在了待办里。");
  }
  if (time.over) return verdict("past", "时间已过", "读到的时间已经过去了。", { canAdd: true });
  if (task.done) return verdict("todo", "待办已完成", "你已经把这条邮件待办标为完成。", { canAdd: true });
  if (outcome === "manual") return verdict("pending", "等你确认", "有些地方不确定（比如对不上是哪条投递），等你核对后再进日历。", { canAdd: true });
  return verdict("pending", "等你确认", "读到了时间，还没写进日历。", { canAdd: true });
}
