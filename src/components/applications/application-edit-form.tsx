"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { updateApplication } from "@/lib/actions/applications";
import { toDateKey } from "@/lib/dates";
import { UNKNOWN_JOB_TITLE } from "@/lib/unknown-job";
import { RECRUITMENT_TYPES, normalizeRecruitmentType, type RecruitmentType } from "@/lib/recruitment-track";

type ResumeOption = { id: string; name: string };

export function ApplicationEditForm({
  applicationId,
  initial,
  inferredCity = "",
  resumeVersions,
}: {
  applicationId: string;
  initial: {
    companyName: string;
    title: string;
    appliedDate: Date;
    recruitmentType?: string | null;
    referrer: string | null;
    source: string | null;
    resumeVersionId: string | null;
    city?: string | null;
    citySource?: string | null;
  };
  /** What the 岗位 or title says, until a city is typed. */
  inferredCity?: string;
  resumeVersions: ResumeOption[];
}) {
  const router = useRouter();
  const [companyName, setCompanyName] = useState(initial.companyName);
  // A 投递 recorded from a mail that never named the job: an empty box to fill, not text to delete.
  const unknownTitle = initial.title === UNKNOWN_JOB_TITLE;
  const [title, setTitle] = useState(unknownTitle ? "" : initial.title);
  const [saved, setSaved] = useState({ companyName: initial.companyName, title: unknownTitle ? "" : initial.title });
  const [appliedDate, setAppliedDate] = useState(toDateKey(initial.appliedDate));
  const [recruitmentType, setRecruitmentType] = useState<RecruitmentType>(
    normalizeRecruitmentType(initial.recruitmentType) ?? "秋招"
  );
  const [referrer, setReferrer] = useState(initial.referrer ?? "");
  const [source, setSource] = useState(initial.source ?? "");
  const [resumeVersionId, setResumeVersionId] = useState(initial.resumeVersionId ?? "");
  const [city, setCity] = useState(initial.city ?? "");
  const [initialCity, setInitialCity] = useState(initial.city ?? "");
  const [citySource, setCitySource] = useState(initial.citySource ?? null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const trimmedCity = city.trim();
      const cityChanged = trimmedCity !== initialCity.trim();
      const nextCompany = companyName.trim();
      const nextTitle = title.trim();
      // Left empty: keep what is stored (the 「岗位待补充」 placeholder).
      const retitled = !!nextTitle && nextTitle !== saved.title;
      const renamed = nextCompany !== saved.companyName || retitled;
      await updateApplication(applicationId, {
        ...(nextCompany !== saved.companyName ? { companyName: nextCompany } : {}),
        ...(retitled ? { title: nextTitle } : {}),
        appliedDate: new Date(appliedDate),
        recruitmentType,
        referrer: referrer || undefined,
        source: source || undefined,
        resumeVersionId: resumeVersionId || null,
        ...(cityChanged ? { city: trimmedCity } : {}),
      });
      if (cityChanged) {
        setInitialCity(trimmedCity);
        setCitySource(null);
      }
      if (renamed) {
        setSaved({ companyName: nextCompany, title: nextTitle });
        router.refresh();
      }
      toast.success("已保存");
    } catch {
      toast.error("保存失败，请重试");
    } finally {
      setLoading(false);
    }
  }

  return (
    <Card id="application-info" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>投递信息</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={handleSubmit} className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="application-company" className="text-xs text-muted-foreground">公司</Label>
              <Input id="application-company" value={companyName} onChange={(e) => setCompanyName(e.target.value)} maxLength={100} required />
            </div>
            <div className="space-y-1">
              <Label htmlFor="application-title" className="text-xs text-muted-foreground">岗位</Label>
              <Input id="application-title" value={title} onChange={(e) => setTitle(e.target.value)} maxLength={200} required={!unknownTitle} placeholder={unknownTitle ? "邮件里没写岗位，在这里补上" : undefined} aria-invalid={unknownTitle && !title.trim() ? true : undefined} />
            </div>
          </div>
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">招聘轨道</Label>
            <Select
              value={recruitmentType}
              onValueChange={(value) => {
                if (value) setRecruitmentType(value as RecruitmentType);
              }}
            >
              <SelectTrigger className="w-full" aria-label="招聘轨道">
                <SelectValue>{(value: string) => value || "秋招"}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {RECRUITMENT_TYPES.map((rt) => (
                  <SelectItem key={rt} value={rt}>
                    {rt}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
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
              <Label className="text-xs text-muted-foreground">渠道</Label>
              <Input
                value={source}
                onChange={(e) => setSource(e.target.value)}
                placeholder="官网 / 内推 / 猎头..."
              />
            </div>
          </div>
          <div className="space-y-1">
            <div className="flex items-center justify-between">
              <Label className="text-xs text-muted-foreground">城市</Label>
              {citySource && city.trim() === initialCity.trim() && (
                <span className="text-xs text-muted-foreground">
                  {citySource === "公司所在地" ? "按公司所在地推测（修改后保存即确认）" : `自动识别自${citySource}`}
                </span>
              )}
            </div>
            <Input
              value={city}
              onChange={(e) => setCity(e.target.value)}
              placeholder={inferredCity ? `${inferredCity}（来自岗位信息，可改）` : "上海 / 北京、深圳…（用于按城市分组）"}
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">内推人</Label>
              <Input value={referrer} onChange={(e) => setReferrer(e.target.value)} />
            </div>
            {resumeVersions.length > 0 && (
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">简历版本</Label>
                <Select
                  value={resumeVersionId}
                  onValueChange={(value) => setResumeVersionId(value ?? "")}
                >
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder="未指定">
                      {(value: string) =>
                        resumeVersions.find((r) => r.id === value)?.name ?? "未指定"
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
          </div>
          <Button type="submit" size="sm" disabled={loading}>
            {loading ? "保存中..." : "保存"}
          </Button>
        </form>
      </CardContent>
    </Card>
  );
}
