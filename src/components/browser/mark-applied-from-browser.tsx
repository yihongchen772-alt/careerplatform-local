"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { ApplicationSnapshot } from "@/types/desktop-bridge";
import type { IdentitySite } from "@/lib/application-identity";
import { citiesInTitle, cityFromJobText, cityFromSubmission, pageShowsTitle } from "@/lib/application-city";
import { cityForSubmittedJob } from "@/lib/actions/city-lookup";
import { sourceFromUrl } from "@/lib/source-from-url";
import { recognizeApplication, type Recognition } from "@/components/browser/recognize-application";
import { guessResumeUsed } from "@/lib/actions/resume-used";
import { undoSubmittedApplication } from "@/lib/actions/submitted-application";
import { RECRUITMENT_TYPES, resolveRecruitmentType, type RecruitmentType } from "@/lib/recruitment-track";

export type PoolPosition = { id: string; label: string; companyName: string; source: string | null; title: string; jdUrl: string | null };
type ResumeOption = { id: string; name: string; isDefault: boolean };

const NEW = "__new__";

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/**
 * The step after submitting a 网申: turn the candidate-pool entry into an
 * application, or create one from scratch, without leaving the browser.
 * The company and job are recognised from the pages this tab went through
 * (the job page, the form's 应聘岗位, the success page) so the usual case is
 * one click; anything typed by the applicant is never overwritten.
 */
export function MarkAppliedFromBrowserDialog({
  open,
  onOpenChange,
  pageUrl,
  positions,
  sites,
  resumeVersions,
  initialPositionId, initialResumeId, initialRecognition, onRecorded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  pageUrl: string;
  positions: PoolPosition[];
  sites: IdentitySite[];
  resumeVersions: ResumeOption[];
  initialPositionId?: string; initialResumeId?: string;
  /** Already worked out when 投递成功 was detected. */
  initialRecognition?: Recognition | null;
  onRecorded?: () => void;
}) {
  const router = useRouter();
  // What the pages were recognised as wins over the job linked in the tab: that link can be
  // left over from the 网申 before this one (recognizeApplication keeps it when nothing contradicts it).
  const [positionId, setPositionId] = useState(initialRecognition ? initialRecognition.positionId || NEW : initialPositionId || NEW);
  // Kept behind a matched pool job too, so 「新建一条」 starts from the recognised names.
  const [companyName, setCompanyName] = useState(initialRecognition?.companyName || "");
  const [title, setTitle] = useState(initialRecognition?.title || "");
  const [recognition, setRecognition] = useState<Recognition | null>(initialPositionId ? null : initialRecognition ?? null);
  const [recognizing, setRecognizing] = useState(!initialRecognition);
  const touched = useRef({ position: false, company: false, title: false, city: false, resume: false, track: false });
  // Where the job is, read from the form (应聘城市) or the page (工作地点); editable.
  const [city, setCity] = useState("");
  const [appliedDate, setAppliedDate] = useState(todayKey);
  const [source, setSource] = useState(sourceFromUrl(pageUrl));
  const [manualTrack, setManualTrack] = useState<RecruitmentType | null>(null);
  const [resumeVersionId, setResumeVersionId] = useState(
    initialResumeId || resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || ""
  );
  // Why that 简历 is picked: what was uploaded on these pages, or what 一键填写 used.
  const [resumeReason, setResumeReason] = useState("");
  const [resumePicked, setResumePicked] = useState(false);
  const [changingResume, setChangingResume] = useState(false);
  const [archive, setArchive] = useState(true);
  const [loading, setLoading] = useState(false);

  // Once the job is known: the form's 应聘城市, the page's 工作地点, the title,
  // then the job pages this tab went through. A city typed meanwhile wins.
  const selectedPosition = positions.find((p) => p.id === positionId);
  const jobCompany = selectedPosition?.companyName || companyName.trim();
  const jobTitle = selectedPosition?.title || title.trim();
  const recruitmentType: RecruitmentType =
    manualTrack ??
    resolveRecruitmentType({
      title: jobTitle,
      url: pageUrl || selectedPosition?.jdUrl,
      source,
      companyName: jobCompany,
    });
  const autoCity = useRef("");
  const [findingCity, setFindingCity] = useState(false);
  useEffect(() => {
    if (!open || recognizing) return;
    let cancelled = false;
    const show = (cities: string[]) => {
      if (cancelled || touched.current.city || !cities.length) return false;
      autoCity.current = cities.join("、");
      setCity(autoCity.current);
      return true;
    };
    void (async () => {
      try {
        // Typing a company or title by hand: look once they pause.
        await new Promise((resolve) => setTimeout(resolve, 600));
        if (cancelled) return;
        const snapshot = await window.desktopBridge?.applicationSnapshot();
        if (!snapshot || cancelled) return;
        // The 简历 that went out: the file put on these pages, else 一键填写's, else one made for this job.
        if (!touched.current.resume) {
          const guess = await guessResumeUsed({
            uploads: snapshot.uploads,
            fillResumeId: snapshot.resumeVersionId ?? null,
            positionId: selectedPosition?.id ?? null,
            companyName: jobCompany,
            title: jobTitle,
            urls: [...(snapshot.history ?? []).map((entry) => entry.url), snapshot.url],
          });
          if (cancelled || touched.current.resume) return;
          if (guess.resumeVersionId && resumeVersions.some((r) => r.id === guess.resumeVersionId)) setResumeVersionId(guess.resumeVersionId);
          setResumeReason(guess.reason);
        }
        if (touched.current.city) return;
        const onJobPage = !!jobTitle && !!snapshot.text && pageShowsTitle(snapshot.text, jobTitle);
        if (show(cityFromSubmission(snapshot.fields || [], snapshot.text))) return;
        if (onJobPage && show(cityFromJobText(snapshot.text))) return;
        if (show(citiesInTitle(jobTitle))) return;
        // A different job picked since: its own city or none, not the last one's.
        if (autoCity.current) { autoCity.current = ""; setCity(""); }
        if (!jobCompany || !jobTitle) return;
        setFindingCity(true);
        const result = await cityForSubmittedJob({ company: jobCompany, title: jobTitle, urls: [...(snapshot.history ?? []).map((entry) => entry.url), snapshot.url], pageText: onJobPage ? snapshot.text : undefined });
        if (result.ok) show(result.data.cities);
      } catch {
        // No city read: left blank, and the list works it out from the 岗位.
      } finally {
        if (!cancelled) setFindingCity(false);
      }
    })();
    return () => { cancelled = true; setFindingCity(false); };
    // selectedPosition and resumeVersions follow jobCompany/jobTitle and the page's props.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recognizing, jobCompany, jobTitle]);

  useEffect(() => {
    if (!open || initialRecognition) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const snapshot = await window.desktopBridge?.applicationSnapshot();
        if (!snapshot || controller.signal.aborted) return;
        const found = await recognizeApplication({ ...snapshot, positionId: snapshot.positionId || initialPositionId }, positions, sites, controller.signal);
        if (controller.signal.aborted) return;
        setRecognition(found);
        // Late results never undo what the applicant has already chosen or typed.
        if (!touched.current.position) setPositionId(found.positionId && positions.some((p) => p.id === found.positionId) ? found.positionId : NEW);
        if (!touched.current.company && found.companyName) setCompanyName(found.companyName);
        if (!touched.current.title && found.title) setTitle(found.title);
      } catch {
        // Unrecognised: the fields stay for the applicant to fill.
      } finally {
        if (!controller.signal.aborted) setRecognizing(false);
      }
    })();
    return () => controller.abort();
  }, [open, initialPositionId, initialRecognition, positions, sites]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    try {
      const selected = positions.find((p) => p.id === positionId);
      if (!selected && (!companyName.trim() || !title.trim())) { toast.error("公司和岗位必填"); return; }
      const captured: ApplicationSnapshot | null = await window.desktopBridge?.applicationSnapshot() || null;
      // The material package keeps only the form; page text and history were for recognition.
      const snapshot = archive && captured ? { url: captured.url, fields: captured.fields, positionId: captured.positionId, resumeVersionId: captured.resumeVersionId, variantId: captured.variantId } : null;
      const jd = captured?.jdPage?.text ? { url: captured.jdPage.url, text: captured.jdPage.text } : undefined;
      const res = await fetch("/api/desktop-browser/record-application", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ companyName: selected?.companyName || companyName.trim(), title: selected ? selected.title : title.trim(), recruitmentType, appliedDate: new Date(appliedDate).toISOString(), source, positionId: selected?.id, resumeVersionId: resumeVersionId || undefined, applyUrl: pageUrl, city: city.trim() || undefined, snapshot: snapshot || undefined, jd }) });
      const body = await res.json(); if (!res.ok) throw new Error(body.error);
      void window.desktopBridge?.applicationRecorded?.();
      onRecorded?.();
      const resumeName = resumeVersions.find((r) => r.id === resumeVersionId)?.name;
      toast.success(`已记为投递：${selected?.companyName || companyName.trim()} · ${selected ? selected.title : title.trim()}`, {
        description: [resumeName ? `简历「${resumeName}」` : "", body.jdSaved ? "JD 已一起保存" : "没读到 JD，可在投递详情里粘贴"].filter(Boolean).join(" · ") || undefined,
        action: { label: "撤销", onClick: () => void undoSubmittedApplication(body.id, body.createdPositionId).then(() => { void window.desktopBridge?.applicationRecorded?.(true); toast.success("已撤销这条投递"); router.refresh(); }) },
      });
      onOpenChange(false);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "操作失败，请重试");
    } finally {
      setLoading(false);
    }
  }

  const recognizedSomething = !!recognition && (!!recognition.positionId || !!recognition.companyName || !!recognition.title);

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>记为已投递</DialogTitle>
          <DialogDescription>网申提交完了，顺手把它记进投递记录。</DialogDescription>
        </DialogHeader>
        {!initialPositionId && (
          <p className="flex items-start gap-1.5 rounded-md bg-muted/60 px-2.5 py-2 text-xs leading-relaxed text-muted-foreground" role="status">
            {recognizing ? (
              <><Loader2 className="mt-0.5 size-3.5 shrink-0 animate-spin" />正在从刚才的页面识别公司和岗位…</>
            ) : recognizedSomething ? (
              <><Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" /><span>已自动识别{recognition!.evidence.length ? `（依据：${recognition!.evidence.join("、")}）` : ""}，请核对后保存。</span></>
            ) : (
              <>没能从页面识别出公司和岗位，请选择候选池岗位或手动填写。</>
            )}
          </p>
        )}
        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1">
            <Label className="text-xs text-muted-foreground">投的是候选池里的哪个岗位</Label>
            <Select value={positionId} onValueChange={(v) => { if (!v) return; touched.current.position = true; setPositionId(v); }}>
              <SelectTrigger className="w-full">
                <SelectValue>
                  {(value: string) => (value === NEW ? "不在候选池里，新建一条" : (positions.find((p) => p.id === value)?.label ?? "选岗位"))}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {positions.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.label}
                  </SelectItem>
                ))}
                <SelectItem value={NEW}>不在候选池里，新建一条</SelectItem>
              </SelectContent>
            </Select>
          </div>
          {positionId === NEW && (
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">公司 *</Label>
                <Input value={companyName} onChange={(e) => { touched.current.company = true; setCompanyName(e.target.value); }} placeholder={recognizing ? "识别中…" : "招聘的公司"} />
              </div>
              <div className="space-y-1">
                <Label className="text-xs text-muted-foreground">岗位 *</Label>
                <Input value={title} onChange={(e) => { touched.current.title = true; setTitle(e.target.value); }} placeholder={recognizing ? "识别中…" : "投递的岗位"} />
              </div>
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">招聘轨道</Label>
              <Select value={recruitmentType} onValueChange={(v) => { if (v) { touched.current.track = true; setManualTrack(v as RecruitmentType); } }}>
                <SelectTrigger className="w-full" aria-label="招聘轨道">
                  <SelectValue>{(value: string) => value || "秋招"}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {RECRUITMENT_TYPES.map((rt) => (
                    <SelectItem key={rt} value={rt}>{rt}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">工作城市</Label>
              <Input value={city} onChange={(e) => { touched.current.city = true; setCity(e.target.value); }} placeholder={recognizing || findingCity ? "识别城市…" : "留空则自动识别"} maxLength={40} />
            </div>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">投递日期</Label>
              <Input type="date" value={appliedDate} onChange={(e) => setAppliedDate(e.target.value)} required />
            </div>
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">渠道</Label>
              <Input value={source} onChange={(e) => setSource(e.target.value)} />
            </div>
          </div>
          {resumeVersions.length > 0 && (
            <div className="space-y-1">
              <Label className="text-xs text-muted-foreground">用的简历</Label>
              {/* Known from the upload: said in a line, changed only on request — not a choice to make every time. */}
              {resumeReason && !resumePicked && !changingResume ? (
                <p className="flex flex-wrap items-center gap-x-2 text-sm">
                  <span className="font-medium">{resumeVersions.find((r) => r.id === resumeVersionId)?.name ?? "未选"}</span>
                  <span className="text-xs text-muted-foreground">{resumeReason}</span>
                  <button type="button" className="text-xs text-primary underline underline-offset-4" onClick={() => setChangingResume(true)}>换一个</button>
                </p>
              ) : (
                <>
                  <Select value={resumeVersionId} onValueChange={(v) => { touched.current.resume = true; setResumePicked(true); setResumeVersionId(v ?? ""); setResumeReason(""); }}>
                    <SelectTrigger className="w-full">
                      <SelectValue>{(value: string) => resumeVersions.find((r) => r.id === value)?.name ?? "选简历"}</SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      {resumeVersions.map((r) => (
                        <SelectItem key={r.id} value={r.id}>
                          {r.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    {resumeReason || (resumePicked ? "" : "没看到这次上传了哪份简历，先按默认填的，不对就换一个")}
                  </p>
                </>
              )}
            </div>
          )}
          <label className="flex gap-2 text-xs"><input type="checkbox" checked={archive} onChange={(e) => setArchive(e.target.checked)} />确认已经提交，保存本次简历、资料和当前可读取的填写内容</label>
          <DialogFooter>
            <Button type="submit" disabled={loading || (recognizing && positionId === NEW && !companyName && !title)}>
              {loading ? "保存中..." : "记为已投递"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
