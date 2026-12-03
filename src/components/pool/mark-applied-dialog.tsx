"use client";

import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { markPositionsApplied } from "@/lib/actions/positions";
import {
  LAST_REFERRER_KEY,
  LAST_SOURCE_KEY,
  rememberValue,
  recallValue,
} from "@/lib/remembered-values";
import { todayKey } from "@/lib/dates";
import { RECRUITMENT_TYPES, normalizeRecruitmentType, type RecruitmentType } from "@/lib/recruitment-track";

type ResumeOption = { id: string; name: string };

export function MarkAppliedDialog({
  positionIds,
  positionLabels,
  /** Falls back to this position's own 渠道 (set when it was added to the
   * pool) when there's exactly one position and it already has one — a
   * batch mark-applied over several positions has no single source to
   * prefill, so it's left blank and the user fills in what actually
   * applies to the batch. */
  defaultSource,
  defaultRecruitmentType,
  resumeVersions,
  defaultResumeVersionId,
  open,
  onOpenChange,
}: {
  positionIds: string[];
  positionLabels: string[];
  defaultSource?: string | null;
  defaultRecruitmentType?: string | null;
  resumeVersions: ResumeOption[];
  defaultResumeVersionId?: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [loading, setLoading] = useState(false);
  // Safe to read the clock and localStorage in the initializer: the parent only
  // mounts this dialog once the user opens it, so it never renders on the server.
  const [appliedDate, setAppliedDate] = useState(todayKey);
  const [referrer, setReferrer] = useState(() => recallValue(LAST_REFERRER_KEY));
  const [source, setSource] = useState(() => defaultSource || recallValue(LAST_SOURCE_KEY));
  const [recruitmentType, setRecruitmentType] = useState<string>(
    () => normalizeRecruitmentType(defaultRecruitmentType) ?? ""
  );
  const [resumeVersionId, setResumeVersionId] = useState<string>(
    defaultResumeVersionId ?? ""
  );

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      await markPositionsApplied(positionIds, {
        appliedDate: new Date(appliedDate),
        referrer: referrer || undefined,
        source: source || undefined,
        resumeVersionId: resumeVersionId || undefined,
        recruitmentType: (recruitmentType || undefined) as RecruitmentType | undefined,
      });
      rememberValue(LAST_REFERRER_KEY, referrer);
      rememberValue(LAST_SOURCE_KEY, source);
      toast.success(
        positionIds.length > 1
          ? `已标记 ${positionIds.length} 项为投递，投递记录已生成`
          : "已标记为投递，投递记录已生成"
      );
      onOpenChange(false);
    } catch {
      toast.error("操作失败，请重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>
            {positionIds.length > 1
              ? `批量标记为已投递（${positionIds.length} 项）`
              : "标记为已投递"}
          </DialogTitle>
        </DialogHeader>
        <div className="max-h-24 space-y-1 overflow-y-auto text-sm text-muted-foreground">
          {positionLabels.map((label, i) => (
            <p key={i}>{label}</p>
          ))}
        </div>
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">投递日期</Label>
              <Input
                type="date"
                value={appliedDate}
                onChange={(e) => setAppliedDate(e.target.value)}
                required
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">招聘轨道</Label>
              <Select
                value={recruitmentType || "__auto__"}
                onValueChange={(value) => setRecruitmentType(!value || value === "__auto__" ? "" : value)}
              >
                <SelectTrigger className="w-full" aria-label="招聘轨道">
                  <SelectValue>{(value: string) => (value === "__auto__" ? "沿用岗位轨道" : value)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__auto__">沿用岗位轨道</SelectItem>
                  {RECRUITMENT_TYPES.map((rt) => (
                    <SelectItem key={rt} value={rt}>{rt}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">渠道（可选）</Label>
              <Input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="官网 / 内推 / 猎头..."
              />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">内推人（可选）</Label>
              <Input value={referrer} onChange={(e) => setReferrer(e.target.value)} />
            </div>
          </div>
          {resumeVersions.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">使用的简历版本</Label>
              <Select
                value={resumeVersionId}
                onValueChange={(value) => setResumeVersionId(value ?? "")}
              >
                <SelectTrigger className="w-full">
                  <SelectValue placeholder="选择简历版本（可选）">
                    {(value: string) =>
                      resumeVersions.find((r) => r.id === value)?.name ??
                      "选择简历版本（可选）"
                    }
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {resumeVersions.map((r) => (
                    <SelectItem key={r.id} value={r.id}>
                      {r.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          <DialogFooter>
            <Button type="submit" disabled={loading}>
              {loading ? "保存中..." : "确认投递"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
