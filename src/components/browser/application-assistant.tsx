"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import { AlertCircle, ArrowUpRight, Brain, Briefcase, CheckCircle2, ClipboardCopy, Crosshair, FileText, FolderKanban, GraduationCap, ListChecks, Loader2, NotebookPen, Paperclip, Plus, ScanSearch, Settings2, Sparkles, SquareDashedMousePointer, Trash2, Undo2, Upload, UserPlus, Wand2, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { InlinePendingReview } from "@/components/browser/inline-pending-review";
import { saveQuickPersonalProfile } from "@/lib/actions/account";
import { addAttachment, pinLibraryAttachment } from "@/lib/actions/attachments";
import { acceptPendingApplicationChange } from "@/lib/actions/pending-application-change";
import { ATTACHMENT_ROLE_META, type AttachmentRole } from "@/lib/attachment-roles";
import { cn } from "@/lib/utils";
import type { AutopilotValidationReport } from "@/lib/autopilot-engine";
import type { ApplicationSnapshot, DesktopBridge, DesktopBridgeAutofillOptions, DesktopBridgeAutofillStatus, DesktopBridgeFillSource, DesktopBridgeTab, FillPlan } from "@/types/desktop-bridge";
import { copyText } from "@/lib/copy-text";

export type AssistantTab = "preview" | "result" | "cards" | "pending" | "settings";

type Job = { id: string; company: string; title: string; jd: string | null; url: string | null; submitted: number; rules: Record<string, unknown> | null };

// Native controls on purpose: their pop-ups are drawn by the OS above the
// web page, which App-drawn menus can't be while the page is showing.
/** Same look as <NativeSelect size="sm">, kept as a class for the dense side panel. */
export const panelSelect = "native-select h-8 w-full min-w-0 appearance-none rounded-lg border border-input bg-transparent pr-7 pl-2 text-xs outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60 dark:bg-input/30";
const panelText = "w-full rounded-lg border border-input bg-transparent p-2 text-xs leading-relaxed outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

// Same colours as the outlines fillFields draws on the page, so a dot here
// and a border there mean the same thing.
const FILL_SOURCES: { source: DesktopBridgeFillSource; label: string; dot: string }[] = [
  { source: "manual", label: "需要你手填", dot: "bg-red-500" },
  { source: "ai", label: "AI 生成（紫红框）", dot: "bg-fuchsia-500" },
  { source: "memory", label: "记忆库 / 你的回答（绿框）", dot: "bg-green-600" },
  { source: "profile", label: "网申资料（紫框）", dot: "bg-violet-500" },
  { source: "prefilled", label: "页面原有内容", dot: "bg-muted-foreground/40" },
  { source: "excluded", label: "未选择的模块", dot: "bg-muted-foreground/40" },
];

type Card = { group: string; label: string; value: string };
type CustomFieldItem = { id: string; label: string; value: string };

function copyChoices(profile: Record<string, unknown>) {
  const choices: Card[] = [];
  const labels: Record<string, string> = { name: "姓名", idType: "证件类型", idNumber: "身份证号", passportNumber: "护照号", phone: "手机", email: "邮箱", gender: "性别", birthDate: "出生日期", currentCity: "现居地", selfIntro: "自我评价", targetRole: "期望岗位", politics: "政治面貌", hometown: "籍贯", householdPlace: "户籍地", sourcePlace: "生源地", ethnicity: "民族", english: "英语水平", expectedSalary: "期望薪资", availableFrom: "最早到岗时间", internshipDuration: "可实习时长", wechat: "微信号", address: "通讯地址", emergencyName: "紧急联系人", emergencyPhone: "紧急联系人电话" };
  for (const [key, label] of Object.entries(labels)) if (typeof profile[key] === "string" && profile[key]) choices.push({ group: "基本信息", label, value: profile[key] as string });
  if (Array.isArray(profile.customFields)) {
    for (const row of profile.customFields as CustomFieldItem[]) {
      if (row?.label && row?.value) choices.push({ group: "自定义字段", label: row.label, value: row.value });
    }
  }
  const columns: Record<string, string> = { school: "学校", company: "公司", name: "名称", role: "职位 / 角色", start: "开始", end: "结束", major: "专业", degree: "学历", description: "描述", responsibilities: "职责与成果", link: "项目链接", teamSize: "参加人数", issuer: "颁发单位", level: "等级", date: "获奖时间", score: "分数", language: "语种" };
  for (const [key, label] of [["education", "教育"], ["experiences", "工作/实习"], ["projects", "项目"], ["awards", "获奖"]]) if (Array.isArray(profile[key])) (profile[key] as Record<string, string>[]).forEach((row, i) => {
    for (const [name, value] of Object.entries(row)) if (typeof value === "string" && value) choices.push({ group: `${label} ${i + 1}`, label: columns[name] || name, value });
  });
  return choices;
}

const TABS: { id: AssistantTab; label: string; icon: typeof ScanSearch }[] = [
  { id: "preview", label: "预览", icon: ScanSearch },
  { id: "result", label: "结果", icon: ListChecks },
  { id: "cards", label: "资料卡", icon: ClipboardCopy },
  { id: "pending", label: "待核对", icon: NotebookPen },
  { id: "settings", label: "设置", icon: Settings2 },
];

/**
 * The browser's side panel (Chrome's 侧边栏): previewing a fill field by
 * field, checking the last result and jumping to what still needs typing,
 * copying profile facts by hand, inline review of pending changes, and the
 * fill settings. It sits beside the page, so the page stays visible and
 * clickable while it is open.
 */
export function ApplicationAssistant({ bridge, status, busy, hasPage, currentUrl, resumeId, variantId, positionId, resumeVersions = [], activeTabInfo = null, onResumeChange, onRegion, tab, onTab, onClose, onPosition, onPreview, onApply, settings, onOpenProfile, pendingCount = 0, pendingRefreshToken = 0, onPendingCountChange, onOpenSettingsPending, validationReport = null, repairing = false, onRepairValidation, onLocateValidationIssue }: {
  bridge: DesktopBridge; status: DesktopBridgeAutofillStatus | null; busy: boolean; hasPage: boolean; currentUrl?: string; resumeId: string; variantId: string; positionId: string;
  resumeVersions?: { id: string; name: string; isDefault: boolean }[];
  activeTabInfo?: DesktopBridgeTab | null;
  onResumeChange?: (id: string) => void;
  onRegion: () => void;
  tab: AssistantTab; onTab: (tab: AssistantTab) => void; onClose: () => void;
  onPosition: (id: string) => void; onPreview: (extra?: DesktopBridgeAutofillOptions) => void; onApply: (options: DesktopBridgeAutofillOptions) => void;
  settings: React.ReactNode; onOpenProfile: () => void;
  pendingCount?: number; pendingRefreshToken?: number; onPendingCountChange?: (count: number) => void; onOpenSettingsPending?: () => void;
  validationReport?: AutopilotValidationReport | null;
  repairing?: boolean;
  onRepairValidation?: () => void;
  onLocateValidationIssue?: (issueId?: string) => void;
}) {
  const [jobs, setJobs] = useState<Job[]>([]);
  const [cards, setCards] = useState<Card[]>([]);
  const [rawProfile, setRawProfile] = useState<Record<string, unknown>>({});
  const [length, setLength] = useState(200);
  const edits = useRef<NonNullable<DesktopBridgeAutofillOptions["previewEdits"]>>([]);
  const rememberEdits = useCallback((rows: NonNullable<DesktopBridgeAutofillOptions["previewEdits"]>) => { edits.current = rows; }, []);
  const [drafts, setDrafts] = useState<{ id: string; name: string; url: string; contextKey: string; answered?: number }[]>([]);
  const loadProfileCards = useCallback((signal?: AbortSignal) => {
    return fetch(`/api/desktop-browser/profile?${new URLSearchParams({ resumeVersionId: resumeId, variantId })}`, { signal })
      .then((r) => r.json())
      .then((p) => {
        setRawProfile(p || {});
        setCards(copyChoices(p || {}));
      })
      .catch(() => {});
  }, [resumeId, variantId]);
  useEffect(() => {
    const controller = new AbortController();
    fetch("/api/desktop-browser/application-draft", { signal: controller.signal }).then((r) => r.json()).then(setDrafts).catch(() => {});
    fetch("/api/desktop-browser/application-context", { signal: controller.signal }).then((r) => { if (!r.ok) throw new Error("岗位列表加载失败"); return r.json(); }).then((b) => setJobs(b.positions)).catch((e) => { if (e.name !== "AbortError") toast.error(e.message); });
    return () => controller.abort();
  }, []);
  useEffect(() => {
    const controller = new AbortController();
    void loadProfileCards(controller.signal);
    return () => controller.abort();
  }, [loadProfileCards]);
  const job = jobs.find((j) => j.id === positionId);
  const manual = status?.details?.filter((d) => d.source === "manual") ?? [];

  return <aside className="flex w-[22rem] shrink-0 flex-col border-l bg-card text-sm" aria-label="填写助手">
    <div className="shrink-0 border-b">
      <div className="flex h-10 items-center gap-2 pr-1.5 pl-3">
        <span className="font-medium">填写助手</span>
        <button type="button" aria-label="关闭填写助手" title="关闭侧边栏" onClick={onClose} className="ml-auto grid size-7 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"><X className="size-4" /></button>
      </div>
      <div role="tablist" aria-label="填写助手页签" className="mx-3 mb-2.5 grid grid-cols-5 rounded-lg bg-muted p-0.5">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => onTab(id)} className={cn("flex h-7 items-center justify-center gap-0.5 rounded-md px-1 text-[11px] whitespace-nowrap transition-colors", tab === id ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
            <Icon className="size-3 shrink-0" />
            {label}
            {id === "result" && manual.length > 0 && <span className="rounded-full bg-red-500/15 px-1 text-[10px] leading-4 text-red-600">{manual.length}</span>}
            {id === "pending" && pendingCount > 0 && <span className="rounded-full bg-amber-500/15 px-1 text-[10px] leading-4 text-amber-700 dark:text-amber-400">{pendingCount}</span>}
          </button>
        ))}
      </div>
    </div>
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3">
      {tab === "preview" && <>
        <label className="block space-y-1 text-xs">
          <span className="font-medium">当前申请岗位</span>
          <select aria-label="当前申请岗位" disabled={busy} value={positionId} onChange={(e) => onPosition(e.target.value)} className={panelSelect}><option value="">未关联（通用填写）</option>{jobs.map((j) => <option key={j.id} value={j.id}>{j.company} · {j.title}</option>)}</select>
        </label>
        <p className="text-xs leading-relaxed text-muted-foreground">{job ? `正在申请 ${job.company} · ${job.title}${job.jd ? "，AI 会结合已保存的招聘要求作答" : "；在候选岗位里补充招聘要求后，AI 回答会更贴合"}` : "关联岗位后，AI 可以结合公司和招聘要求回答开放题。"}</p>
        {job?.rules && <p className="rounded-md bg-muted/60 p-2 text-xs leading-relaxed">报名规则：{String(job.rules.eligibility || "资格待核实")} · {job.rules.recruitmentMode === "rolling" ? "滚动招聘" : job.rules.recruitmentMode === "fixed" ? "明确截止" : "截止方式待核实"}{job.rules.maxPositions ? ` · 公告岗位上限 ${job.rules.maxPositions}，历史投递 ${job.submitted} 次（请核对批次）` : ""}{job.rules.verifiedAt ? ` · 上次核验 ${String(job.rules.verifiedAt).slice(0, 10)}` : " · 尚未核验"}</p>}
        <label className="flex items-center justify-between gap-2 text-xs">
          <span className="font-medium">开放题目标长度</span>
          <select value={length} onChange={(e) => setLength(Number(e.target.value))} className={cn(panelSelect, "w-24")}>{[100, 200, 300, 500].map((n) => <option key={n} value={n}>{n} 字</option>)}</select>
        </label>
        <div className="flex gap-2">
          <Button size="sm" disabled={busy || !hasPage} title={hasPage ? undefined : "先打开网申页面"} onClick={() => onPreview({ answerLength: length, previewEdits: status?.plan ? edits.current : [] })}><ScanSearch />扫描并预览</Button>
          <Button size="sm" variant="outline" disabled={busy || !hasPage} title={hasPage ? "在网页上框住一块（比如一条实习经历），只填这一块" : "先打开网申页面"} onClick={onRegion}><SquareDashedMousePointer />框选</Button>
          <Button size="sm" variant="outline" disabled={busy || !hasPage || !resumeId} title={!hasPage ? "先打开网申页面" : resumeId ? "重新生成还没填写的 AI 回答" : "先在设置里选择简历"} onClick={() => onPreview({ regenerate: true, answerLength: length, previewEdits: status?.plan ? edits.current : [] })}>重写未填回答</Button>
        </div>
        {status?.plan ? (
          <PlanEditor key={status.plan.id} plan={status.plan} busy={busy} bridge={bridge} onApply={onApply} onRows={rememberEdits} onQuestion={(id, rows) => onPreview({ regenerate: true, answerLength: length, questionIds: [id], previewEdits: rows })} />
        ) : (
          <p className="rounded-md border border-dashed p-3 text-xs leading-relaxed text-muted-foreground">「扫描并预览」先列出每个字段准备填的内容，网页不会改动；核对、修改、勾选后再「确认填写所选字段」。AI 草稿默认不勾选。</p>
        )}
        {drafts.length > 0 && <details className="rounded-md border p-2 text-xs">
          <summary className="cursor-pointer font-medium">已保存的填写草稿（未提交，{drafts.length}）</summary>
          <ul className="mt-2 space-y-1.5">{drafts.map((d) => <li key={d.id} className="flex items-center gap-2"><button type="button" className="min-w-0 flex-1 truncate text-left text-primary hover:underline" title={d.url} onClick={() => { if (d.contextKey.startsWith("job:v1:")) onPosition(d.contextKey.slice(7)); void bridge.navigate(d.url); }}>{d.name}{d.answered ? ` · 已填 ${d.answered} 项` : ""}</button><button type="button" className="shrink-0 text-muted-foreground hover:text-destructive" onClick={() => { if (window.confirm("删除这份填写草稿？")) fetch(`/api/desktop-browser/application-draft?id=${d.id}`, { method: "DELETE" }).then((r) => { if (r.ok) setDrafts((list) => list.filter((x) => x.id !== d.id)); }); }}>删除</button></li>)}</ul>
          <p className="mt-2 text-muted-foreground">打开原页面后「扫描并预览」，会恢复同一简历和资料方案下的草稿。</p>
        </details>}
      </>}

      {tab === "result" && (status?.details?.length ? (
        <FillResult
          status={status}
          bridge={bridge}
          currentUrl={currentUrl}
          positionId={positionId}
          onOpenProfile={onOpenProfile}
          validationReport={validationReport}
          repairing={repairing}
          onRepairValidation={onRepairValidation}
          onLocateValidationIssue={onLocateValidationIssue}
        />
      ) : (
        <div className="flex flex-col items-center gap-2 px-4 py-10 text-center text-xs text-muted-foreground">
          <FileText className="size-8 opacity-40" />
          填写完成后，这里会逐项列出每个字段的来源，以及还需要你手填的项目；点一下就能在网页上定位。
        </div>
      ))}

      {tab === "cards" && (
        <ProfileCards
          cards={cards}
          rawProfile={rawProfile}
          variantId={variantId}
          resumeId={resumeId}
          positionId={positionId}
          currentUrl={currentUrl}
          bridge={bridge}
          hasPage={hasPage}
          onReload={() => loadProfileCards()}
          onOpenProfile={onOpenProfile}
        />
      )}

      {tab === "pending" && <InlinePendingReview active={tab === "pending"} refreshToken={pendingRefreshToken} onCountChange={onPendingCountChange} onOpenFullPage={onOpenSettingsPending} />}

      {tab === "settings" && (
        <div className="space-y-5">
          <Link
            href="/settings?tab=autofill#memory-hub"
            className="flex items-center justify-between gap-2 rounded-xl border border-primary/25 bg-primary/[0.04] px-3 py-2 text-xs transition-colors hover:bg-primary/10"
          >
            <span className="flex items-center gap-1.5 font-medium text-foreground">
              <Brain className="size-3.5 text-primary" />
              打开记忆大脑与资料体检
            </span>
            <ArrowUpRight className="size-3.5 shrink-0 text-primary" />
          </Link>
          <PageGapAndAttachmentWorkbench
            bridge={bridge}
            hasPage={hasPage}
            busy={busy}
            resumeId={activeTabInfo?.resumeVersionId || resumeId}
            resumeVersions={resumeVersions}
            activeTabInfo={activeTabInfo}
            onResumeChange={onResumeChange}
            onOpenCards={() => onTab("cards")}
            repairing={repairing}
            onRepairValidation={onRepairValidation}
          />
          {settings}
        </div>
      )}
    </div>
  </aside>;
}

const QUICK_PERSONAL_SLOTS: { key: string; label: string; placeholder: string }[] = [
  { key: "idType", label: "证件类型", placeholder: "居民身份证 / 护照" },
  { key: "idNumber", label: "身份证号", placeholder: "保存后一键填写会自动填入" },
  { key: "passportNumber", label: "护照号", placeholder: "选填，保存后自动填入" },
  { key: "wechat", label: "微信号", placeholder: "微信号" },
  { key: "hometown", label: "籍贯", placeholder: "省 市" },
  { key: "currentCity", label: "现居城市", placeholder: "如 上海" },
  { key: "householdPlace", label: "户籍所在地", placeholder: "省 市 区" },
  { key: "sourcePlace", label: "生源地", placeholder: "高考所在省市" },
  { key: "politics", label: "政治面貌", placeholder: "群众 / 共青团员 / 中共党员" },
  { key: "address", label: "通讯地址", placeholder: "详细通讯地址" },
  { key: "emergencyName", label: "紧急联系人", placeholder: "联系人姓名" },
  { key: "emergencyPhone", label: "紧急联系人电话", placeholder: "联系人手机号" },
];

type QuickRecordCategory = "education" | "experience" | "project";

const QUICK_RECORD_TABS: { id: QuickRecordCategory; label: string; icon: typeof GraduationCap }[] = [
  { id: "education", label: "教育经历", icon: GraduationCap },
  { id: "experience", label: "实习/工作", icon: Briefcase },
  { id: "project", label: "项目经历", icon: FolderKanban },
];

const WORKBENCH_ROLES: AttachmentRole[] = ["photo", "transcript", "language", "portfolio", "enrollment", "certificate"];

type ResolvedAttachmentOption = {
  id: string;
  role: AttachmentRole;
  category: string;
  name: string;
  uploadName: string;
};

function PageGapAndAttachmentWorkbench({
  bridge,
  hasPage,
  busy,
  resumeId,
  resumeVersions,
  activeTabInfo,
  onResumeChange,
  onOpenCards,
  repairing = false,
  onRepairValidation,
}: {
  bridge: DesktopBridge;
  hasPage: boolean;
  busy: boolean;
  resumeId: string;
  resumeVersions: { id: string; name: string; isDefault: boolean }[];
  activeTabInfo: DesktopBridgeTab | null;
  onResumeChange?: (id: string) => void;
  onOpenCards: () => void;
  repairing?: boolean;
  onRepairValidation?: () => void;
}) {
  const [attachments, setAttachments] = useState<ResolvedAttachmentOption[]>([]);
  const [extraByRole, setExtraByRole] = useState<Partial<Record<AttachmentRole, ResolvedAttachmentOption[]>>>({});
  const [uploadingRole, setUploadingRole] = useState<AttachmentRole | null>(null);
  const [checkingGap, setCheckingGap] = useState(false);
  const [snapshot, setSnapshot] = useState<ApplicationSnapshot | null>(null);
  const fileInputsRef = useRef<Partial<Record<AttachmentRole, HTMLInputElement | null>>>({});

  const loadAttachments = useCallback((signal?: AbortSignal) => {
    return fetch("/api/desktop-browser/attachments", { cache: "no-store", signal })
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { attachments?: ResolvedAttachmentOption[] } | null) => {
        if (Array.isArray(data?.attachments)) setAttachments(data.attachments);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadAttachments(controller.signal);
    return () => controller.abort();
  }, [loadAttachments]);

  const overrides = activeTabInfo?.attachmentOverrides || {};

  async function setRoleOverride(role: AttachmentRole, value: string) {
    const nextVal = value === "__auto__" ? null : value;
    await bridge.setTabProfile?.({ attachmentOverrides: { [role]: nextVal } }, activeTabInfo?.id).catch(() => false);
    if (nextVal === "") toast.info(`本标签页已设为跳过上传「${ATTACHMENT_ROLE_META[role].category}」`);
    else if (nextVal) toast.success(`本标签页已切换「${ATTACHMENT_ROLE_META[role].category}」附件`);
    else toast.success(`已恢复默认「${ATTACHMENT_ROLE_META[role].category}」匹配`);
  }

  async function handleQuickUpload(role: AttachmentRole, file: File | undefined) {
    if (!file) return;
    setUploadingRole(role);
    try {
      const form = new FormData();
      form.append("file", file);
      const upRes = await fetch("/api/upload/library", { method: "POST", body: form });
      const upData = await upRes.json().catch(() => ({}));
      if (!upRes.ok || !upData?.url) throw new Error(upData?.error || "上传文件失败");
      const category = ATTACHMENT_ROLE_META[role].category;
      const created = await addAttachment({ category, url: upData.url, name: upData.name || file.name });
      await pinLibraryAttachment(role, created.id).catch(() => null);
      const item: ResolvedAttachmentOption = {
        id: created.id,
        role,
        category,
        name: created.name,
        uploadName: created.name,
      };
      setExtraByRole((prev) => ({
        ...prev,
        [role]: [item, ...(prev[role] || []).filter((x) => x.id !== item.id)],
      }));
      await bridge.setTabProfile?.({ attachmentOverrides: { [role]: created.id } }, activeTabInfo?.id).catch(() => false);
      await loadAttachments();
      toast.success(`已上传并绑定「${created.name}」到当前标签页`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "上传失败");
    } finally {
      setUploadingRole(null);
    }
  }

  async function runGapCheck() {
    if (!hasPage || checkingGap) return;
    setCheckingGap(true);
    try {
      const snap = await bridge.applicationSnapshot({ detailed: true });
      setSnapshot(snap);
      if (!snap) toast.info("当前页面暂不支持表单扫描");
    } catch {
      toast.error("扫描本页缺口失败");
    } finally {
      setCheckingGap(false);
    }
  }

  const requiredMissing = (snapshot?.formFields || []).filter((f) => f.required && !f.filled);
  const validationErrors = (snapshot?.formFields || []).filter((f) => !!f.validationError);
  const uploadSlots = snapshot?.uploadSlots || [];
  const gapIssueIds = [...new Set([...validationErrors.map((f) => f.id), ...requiredMissing.map((f) => f.id)].filter(Boolean))];

  async function handleGapRepairAndRecheck() {
    if (!hasPage || busy || repairing) return;
    if (bridge.autopilotRepair) {
      const res = await bridge.autopilotRepair({ tabId: activeTabInfo?.id }).catch(() => null);
      if (res) {
        if (!res.ok) toast.warning(res.message);
        else if (res.repaired > 0 && res.remaining === 0) toast.success(res.message);
        else toast.info(res.message);
      }
      await runGapCheck();
    } else {
      onRepairValidation?.();
    }
  }

  return (
    <section className="space-y-3 rounded-lg border bg-background/70 p-2.5 text-xs">
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-foreground">
          <Paperclip className="size-3.5 text-primary" />
          本页缺口自检 & 附件预览
        </span>
        <Button size="xs" variant="outline" disabled={!hasPage || busy || checkingGap} onClick={() => void runGapCheck()}>
          <ScanSearch className="size-3" />
          {checkingGap ? "检查中…" : "自检本页缺口"}
        </Button>
      </div>

      {resumeVersions.length > 0 && (
        <label className="block space-y-1">
          <span className="text-[11px] text-muted-foreground">当前标签页将上传的简历版本</span>
          <select
            aria-label="当前标签页简历版本"
            disabled={busy}
            value={resumeId || "none"}
            onChange={(e) => onResumeChange?.(e.target.value === "none" ? "" : e.target.value)}
            className={panelSelect}
          >
            {resumeVersions.map((r) => (
              <option key={r.id} value={r.id}>{r.name}{r.isDefault ? "（默认）" : ""}</option>
            ))}
            <option value="none">本页不自动传简历</option>
          </select>
        </label>
      )}

      <div className="space-y-1.5">
        <p className="text-[11px] text-muted-foreground">证明附件预览与单页覆盖（支持直接上传并绑定）</p>
        {WORKBENCH_ROLES.map((role) => {
          const meta = ATTACHMENT_ROLE_META[role];
          const defaultItem = attachments.find((a) => a.role === role) || null;
          const extras = extraByRole[role] || [];
          const options = [
            ...(defaultItem ? [defaultItem] : []),
            ...extras.filter((x) => x.id !== defaultItem?.id),
          ];
          const overrideVal = overrides[role];
          const selectVal = overrideVal === "" ? "" : overrideVal && options.some((o) => o.id === overrideVal) ? overrideVal : "__auto__";
          const effectiveItem = overrideVal === "" ? null : options.find((o) => o.id === overrideVal) || defaultItem;
          return (
            <div key={role} className="space-y-1 rounded-md border bg-card/60 p-1.5">
              <div className="flex items-center justify-between gap-1.5">
                <span className="font-medium text-foreground">{meta.category}</span>
                <span className={cn("truncate text-[10px]", effectiveItem ? "text-emerald-700 dark:text-emerald-400" : "text-muted-foreground")}>
                  {overrideVal === "" ? "本页跳过" : effectiveItem ? `将传：${effectiveItem.uploadName || effectiveItem.name}` : "未配置"}
                </span>
              </div>
              <div className="flex items-center gap-1">
                <select
                  aria-label={`${meta.category}附件选择`}
                  disabled={busy}
                  value={selectVal}
                  onChange={(e) => void setRoleOverride(role, e.target.value)}
                  className={cn(panelSelect, "h-7 text-[11px]")}
                >
                  <option value="__auto__">
                    {defaultItem ? `默认（${defaultItem.name}）` : "自动匹配（暂无默认文件）"}
                  </option>
                  {options.filter((o) => o.id !== defaultItem?.id).map((o) => (
                    <option key={o.id} value={o.id}>{o.name}</option>
                  ))}
                  <option value="">本页跳过不上传</option>
                </select>
                <input
                  ref={(el) => { fileInputsRef.current[role] = el; }}
                  type="file"
                  className="hidden"
                  accept={role === "photo" ? "image/*" : ".pdf,.jpg,.jpeg,.png,.doc,.docx,.zip"}
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void handleQuickUpload(role, file);
                  }}
                />
                <Button
                  size="xs"
                  variant="ghost"
                  className="h-7 shrink-0 px-1.5 text-[11px]"
                  disabled={uploadingRole === role}
                  onClick={() => fileInputsRef.current[role]?.click()}
                  title={`上传新的${meta.category}并绑定到当前标签页`}
                >
                  <Upload className="size-3" />
                  {uploadingRole === role ? "上传中" : "上传"}
                </Button>
              </div>
            </div>
          );
        })}
      </div>

      {snapshot && (
        <div className="space-y-2 border-t pt-2">
          <div className="flex items-center justify-between">
            <span className="font-medium text-foreground">本页表单自检结果</span>
            <button type="button" className="text-[11px] text-primary hover:underline" onClick={onOpenCards}>
              去快速补录资料 →
            </button>
          </div>
          {requiredMissing.length === 0 && validationErrors.length === 0 ? (
            <p className="flex items-center gap-1 text-[11px] text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="size-3.5" />
              未发现必填空缺或校验报错
            </p>
          ) : (
            <div className="space-y-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                {bridge.autopilotRepair && (
                  <Button size="xs" disabled={busy || repairing || checkingGap} onClick={() => void handleGapRepairAndRecheck()}>
                    {repairing ? <Loader2 className="size-3 animate-spin" /> : <Wand2 className="size-3" />}
                    {repairing ? "自愈中…" : "一键自愈并复检"}
                  </Button>
                )}
                {gapIssueIds.length > 0 && (
                  <Button
                    size="xs"
                    variant="outline"
                    disabled={busy}
                    onClick={() => {
                      if (bridge.locateUnfilled) void bridge.locateUnfilled(gapIssueIds, gapIssueIds[0]);
                      else void bridge.focusField(gapIssueIds[0]);
                    }}
                  >
                    <Crosshair className="size-3" />
                    高亮定位（{gapIssueIds.length}）
                  </Button>
                )}
              </div>
              {validationErrors.map((f) => (
                <button
                  key={`err-${f.id}`}
                  type="button"
                  onClick={() => void bridge.focusField(f.id)}
                  className="flex w-full items-start gap-1.5 rounded bg-destructive/10 px-1.5 py-1 text-left text-[11px] text-destructive hover:bg-destructive/15"
                >
                  <AlertCircle className="mt-0.5 size-3 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">{f.label}：{f.validationError}</span>
                </button>
              ))}
              {requiredMissing.slice(0, 8).map((f) => (
                <button
                  key={`req-${f.id}`}
                  type="button"
                  onClick={() => void bridge.focusField(f.id)}
                  className="flex w-full items-start gap-1.5 rounded bg-amber-500/10 px-1.5 py-1 text-left text-[11px] text-amber-800 hover:bg-amber-500/15 dark:text-amber-300"
                >
                  <Crosshair className="mt-0.5 size-3 shrink-0" />
                  <span className="min-w-0 flex-1 truncate">必填未填：{f.label}</span>
                </button>
              ))}
            </div>
          )}
          {uploadSlots.length > 0 && (
            <div className="space-y-1">
              <span className="text-[11px] text-muted-foreground">页面检测到的上传槽位（{uploadSlots.length}）</span>
              {uploadSlots.map((slot, i) => {
                const matchedRole = WORKBENCH_ROLES.find((r) => slot.fileKind === r || ATTACHMENT_ROLE_META[r].category === slot.fileKind);
                const readyAttach = matchedRole && overrides[matchedRole] !== "" && (overrides[matchedRole] || attachments.some((a) => a.role === matchedRole));
                return (
                  <div key={`${slot.label}-${i}`} className="flex items-center justify-between rounded border px-2 py-1 text-[11px]">
                    <span className="truncate">{slot.label}</span>
                    <span className={slot.uploaded || readyAttach ? "text-emerald-700 dark:text-emerald-400" : "text-amber-700 dark:text-amber-300"}>
                      {slot.uploaded ? "页内已上传" : readyAttach ? "已就绪（填写时自动上传）" : "缺文件，请上方上传"}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

/**
 * 资料点填: click into a box on the page, then a card here, and the value goes
 * in at the caret (⌘Z takes it back). Also supports inline editing/adding custom slots
 * AND inline quick-entry of education/experience/project records.
 */
function ProfileCards({
  cards,
  rawProfile,
  variantId,
  resumeId,
  positionId,
  currentUrl,
  bridge,
  hasPage,
  onReload,
  onOpenProfile,
}: {
  cards: Card[];
  rawProfile: Record<string, unknown>;
  variantId: string;
  resumeId: string;
  positionId: string;
  currentUrl?: string;
  bridge: DesktopBridge;
  hasPage: boolean;
  onReload: () => Promise<void>;
  onOpenProfile: () => void;
}) {
  const groups = [...new Set(cards.map((card) => card.group))];
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [extrasDraft, setExtrasDraft] = useState<Record<string, string>>({});
  const [customDraft, setCustomDraft] = useState<CustomFieldItem[]>([]);

  // Inline 快速补录经历/教育/项目 mini-drawer state
  const [recordOpen, setRecordOpen] = useState(false);
  const [recordCategory, setRecordCategory] = useState<QuickRecordCategory>("experience");
  const [recordSaving, setRecordSaving] = useState(false);
  const [recordDraft, setRecordDraft] = useState<Record<string, string>>({});

  function openRecordDrawer(cat?: QuickRecordCategory) {
    if (cat) setRecordCategory(cat);
    if (!recordOpen || cat) {
      setRecordDraft({});
      setRecordOpen(true);
      setEditing(false);
    } else {
      setRecordOpen(false);
    }
  }

  async function saveQuickRecord() {
    if (recordSaving) return;
    const content: Record<string, string> = {};
    for (const [k, v] of Object.entries(recordDraft)) {
      const trimmed = v.trim();
      if (trimmed) content[k] = trimmed;
    }
    const anchorKey = recordCategory === "education" ? "school" : recordCategory === "experience" ? "company" : "name";
    if (!content[anchorKey]) {
      toast.error(recordCategory === "education" ? "请填写学校名称" : recordCategory === "experience" ? "请填写单位/公司名称" : "请填写项目名称");
      return;
    }
    setRecordSaving(true);
    try {
      const captureKey = `quick:${recordCategory}:${Date.now().toString(36)}`;
      const sourceUrl = currentUrl && /^https?:/i.test(currentUrl) ? currentUrl : "http://localhost/browser";
      const stageRes = await fetch("/api/desktop-browser/save-corrections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          mode: "stage",
          resumeVersionId: resumeId || undefined,
          variantId: variantId && variantId !== "default" ? variantId : undefined,
          contextKey: positionId ? `job:v1:${positionId}` : null,
          sourceUrl,
          records: [{ category: recordCategory, content, captureKey }],
        }),
      });
      const stageData = await stageRes.json().catch(() => ({}));
      if (!stageRes.ok) throw new Error(stageData?.error || "保存失败");

      const pendingRes = await fetch("/api/desktop-browser/pending-changes", { cache: "no-store" });
      const pendingData = await pendingRes.json().catch(() => null) as {
        items?: { id: string; kind: string; revision: number; payload?: { captureKey?: string } }[];
      } | null;
      const matched = pendingData?.items?.find((item) => item.kind === "record" && item.payload?.captureKey === captureKey);
      if (matched) {
        const acc = await acceptPendingApplicationChange(matched.id, {
          revision: matched.revision,
          enableAutomatic: true,
          toResumeTemplate: true,
          content,
        });
        if (!acc.ok) throw new Error(acc.message);
      }
      await onReload();
      setRecordOpen(false);
      setRecordDraft({});
      toast.success("已快速补录并同步到网申资料，点卡片可直接填入，一键填写也会识别");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "补录失败");
    } finally {
      setRecordSaving(false);
    }
  }

  function openEditor() {
    if (editing) {
      setEditing(false);
      return;
    }
    setRecordOpen(false);
    const nextExtras: Record<string, string> = {};
    for (const slot of QUICK_PERSONAL_SLOTS) {
      const val = rawProfile[slot.key];
      nextExtras[slot.key] = typeof val === "string" ? val : "";
    }
    setExtrasDraft(nextExtras);
    const existingCustom = Array.isArray(rawProfile.customFields)
      ? (rawProfile.customFields as CustomFieldItem[]).map((c) => ({ ...c }))
      : [];
    setCustomDraft(
      existingCustom.length
        ? existingCustom
        : [{ id: `cf-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`, label: "", value: "" }]
    );
    setEditing(true);
  }

  async function saveQuick() {
    if (saving) return;
    setSaving(true);
    try {
      const cleanCustom = customDraft
        .map((c) => ({ ...c, label: c.label.trim(), value: c.value.trim() }))
        .filter((c) => c.label && c.value);
      const res = await saveQuickPersonalProfile({
        extras: extrasDraft,
        customFields: cleanCustom,
        variantId: variantId && variantId !== "default" ? variantId : null,
      });
      if (!res.ok) return void toast.error(res.message);
      await onReload();
      setEditing(false);
      toast.success("已保存到本机资料，点卡片可直接填入，一键填写也会识别使用");
    } finally {
      setSaving(false);
    }
  }

  async function use(card: Card) {
    const result = hasPage ? await bridge.insertProfileValue(card.value).catch(() => null) : null;
    if (result?.ok) {
      toast.success(`已填入「${card.label}」${result.label ? `到「${result.label}」` : ""}，⌘Z 可撤销`);
      return;
    }
    await copyText(card.value).then(() => toast.success(`${result?.reason || "没有选中网页上的输入框"}；已复制「${card.label}」，可以直接粘贴`)).catch(() => toast.error("复制失败"));
  }

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-1.5">
        <div className="flex flex-wrap items-center gap-1">
          <Button size="xs" variant={editing ? "default" : "outline"} onClick={openEditor}>
            <UserPlus className="size-3.5" />
            {editing ? "收起个人资料" : "补充个人资料"}
          </Button>
          <Button size="xs" variant={recordOpen ? "default" : "outline"} onClick={() => openRecordDrawer()}>
            <Plus className="size-3.5" />
            {recordOpen ? "收起补录" : "快速补录经历"}
          </Button>
        </div>
        <button type="button" className="text-[11px] text-primary hover:underline" onClick={onOpenProfile}>
          完整设置 →
        </button>
      </div>

      {recordOpen && (
        <div className="space-y-2.5 rounded-lg border bg-background/85 p-2.5 text-xs">
          <div className="flex items-center gap-1 rounded-md bg-muted p-0.5">
            {QUICK_RECORD_TABS.map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                onClick={() => { setRecordCategory(id); setRecordDraft({}); }}
                className={cn(
                  "flex h-6 flex-1 items-center justify-center gap-1 rounded text-[11px] transition-colors",
                  recordCategory === id ? "bg-card font-medium text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground"
                )}
              >
                <Icon className="size-3" />
                {label}
              </button>
            ))}
          </div>

          {recordCategory === "education" && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">学校全称 *</span>
                <input type="text" placeholder="如：复旦大学" value={recordDraft.school ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, school: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">学历</span>
                <input type="text" placeholder="本科 / 硕士" value={recordDraft.degree ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, degree: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">专业</span>
                <input type="text" placeholder="计算机科学与技术" value={recordDraft.major ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, major: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">开始时间</span>
                <input type="text" placeholder="2022-09" value={recordDraft.start ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, start: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">结束时间</span>
                <input type="text" placeholder="2026-06" value={recordDraft.end ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, end: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">GPA / 成绩</span>
                <input type="text" placeholder="如：3.85/4.0" value={recordDraft.gpa ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, gpa: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
            </div>
          )}

          {recordCategory === "experience" && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">单位 / 公司名称 *</span>
                <input type="text" placeholder="如：字节跳动" value={recordDraft.company ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, company: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">职位名称</span>
                <input type="text" placeholder="算法实习生" value={recordDraft.role ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, role: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">部门</span>
                <input type="text" placeholder="选填" value={recordDraft.department ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, department: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">开始时间</span>
                <input type="text" placeholder="2025-06" value={recordDraft.start ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, start: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">结束时间</span>
                <input type="text" placeholder="2025-09 / 至今" value={recordDraft.end ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, end: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">工作内容与成果</span>
                <textarea placeholder="简述负责模块与量化成果" value={recordDraft.description ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, description: e.target.value }))} className={cn(panelText, "min-h-14")} />
              </label>
            </div>
          )}

          {recordCategory === "project" && (
            <div className="grid grid-cols-2 gap-1.5">
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">项目名称 *</span>
                <input type="text" placeholder="如：多模态具身导航系统" value={recordDraft.name ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, name: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">担任角色</span>
                <input type="text" placeholder="核心开发者" value={recordDraft.role ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, role: e.target.value }))} className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring" />
              </label>
              <label className="block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">起止时间</span>
                <div className="flex gap-1">
                  <input type="text" placeholder="2024-09" value={recordDraft.start ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, start: e.target.value }))} className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring" />
                  <input type="text" placeholder="2025-03" value={recordDraft.end ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, end: e.target.value }))} className="h-7 min-w-0 flex-1 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring" />
                </div>
              </label>
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">项目描述</span>
                <textarea placeholder="项目背景与目标" value={recordDraft.description ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, description: e.target.value }))} className={cn(panelText, "min-h-12")} />
              </label>
              <label className="col-span-2 block space-y-0.5">
                <span className="text-[11px] text-muted-foreground">个人职责与成果</span>
                <textarea placeholder="本人承担工作与关键指标" value={recordDraft.responsibilities ?? ""} onChange={(e) => setRecordDraft((d) => ({ ...d, responsibilities: e.target.value }))} className={cn(panelText, "min-h-12")} />
              </label>
            </div>
          )}

          <div className="flex items-center justify-end gap-1.5 pt-1">
            <Button size="xs" variant="ghost" onClick={() => setRecordOpen(false)}>取消</Button>
            <Button size="xs" disabled={recordSaving} onClick={() => void saveQuickRecord()}>
              {recordSaving ? "保存中…" : "保存并同步"}
            </Button>
          </div>
        </div>
      )}

      {editing && (
        <div className="space-y-3 rounded-lg border bg-background/80 p-2.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-medium text-foreground">快速补充个人与证件信息</span>
          </div>
          <p className="text-[11px] leading-relaxed text-muted-foreground">
            保存后一键填写、预览以及后续网申都会自动填入；也可以在网页上手动填过一次，系统会自动记住。
          </p>
          <div className="grid grid-cols-2 gap-1.5">
            {QUICK_PERSONAL_SLOTS.map((slot) => (
              <label key={slot.key} className={cn("block space-y-0.5", (slot.key === "idNumber" || slot.key === "address") && "col-span-2")}>
                <span className="text-[11px] text-muted-foreground">{slot.label}</span>
                <input
                  type="text"
                  value={extrasDraft[slot.key] ?? ""}
                  placeholder={slot.placeholder}
                  onChange={(e) => setExtrasDraft((prev) => ({ ...prev, [slot.key]: e.target.value }))}
                  className="h-7 w-full rounded-md border border-input bg-transparent px-2 text-xs outline-none focus-visible:border-ring focus-visible:ring-2 focus-visible:ring-ring/40"
                />
              </label>
            ))}
          </div>

          <div className="space-y-1.5 border-t pt-2">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">自定义空栏（自己加任意字段）</span>
              <button
                type="button"
                disabled={customDraft.length >= 40}
                onClick={() => setCustomDraft((list) => [...list, { id: `cf-${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`, label: "", value: "" }])}
                className="inline-flex items-center gap-0.5 text-[11px] font-medium text-primary hover:underline disabled:opacity-50"
              >
                <Plus className="size-3" />添加空栏
              </button>
            </div>
            {customDraft.map((row, idx) => (
              <div key={row.id} className="grid grid-cols-[minmax(0,0.42fr)_minmax(0,0.58fr)_auto] items-center gap-1">
                <input
                  type="text"
                  placeholder="名称（如 学号）"
                  value={row.label}
                  onChange={(e) => setCustomDraft((list) => list.map((item, i) => (i === idx ? { ...item, label: e.target.value } : item)))}
                  className="h-7 min-w-0 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring"
                />
                <input
                  type="text"
                  placeholder="填写内容"
                  value={row.value}
                  onChange={(e) => setCustomDraft((list) => list.map((item, i) => (i === idx ? { ...item, value: e.target.value } : item)))}
                  className="h-7 min-w-0 rounded-md border border-input bg-transparent px-1.5 text-xs outline-none focus-visible:border-ring"
                />
                <button
                  type="button"
                  aria-label="删除空栏"
                  onClick={() => setCustomDraft((list) => list.filter((_, i) => i !== idx))}
                  className="grid size-7 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-destructive"
                >
                  <Trash2 className="size-3.5" />
                </button>
              </div>
            ))}
          </div>

          <div className="flex items-center justify-end gap-1.5 pt-1">
            <Button size="xs" variant="ghost" onClick={() => setEditing(false)}>取消</Button>
            <Button size="xs" disabled={saving} onClick={() => void saveQuick()}>
              {saving ? "保存中…" : "保存并应用"}
            </Button>
          </div>
        </div>
      )}

      {!cards.length ? (
        <p className="text-xs text-muted-foreground">
          还没有网申资料。点上方「补充个人资料 / 自定义空栏」直接添加，或<button type="button" className="text-primary hover:underline" onClick={onOpenProfile}>去账号设置填写</button>。
        </p>
      ) : (
        <>
          <p className="text-xs leading-relaxed text-muted-foreground">
            先在网页上点一下要填的输入框，再点下面的资料，就填进去了（⌘Z 可撤销）。没选中输入框时会复制，粘贴即可。
          </p>
          {groups.map((group, index) => (
            <details key={group} open={index === 0} className="group rounded-md border">
              <summary className="cursor-pointer px-2 py-1.5 text-xs font-medium select-none">{group}</summary>
              <div className="flex flex-wrap gap-1.5 border-t p-2">
                {cards
                  .filter((card) => card.group === group)
                  .map((card, i) => (
                    <button
                      key={i}
                      type="button"
                      title={card.value}
                      className="max-w-full rounded-md border bg-background px-2 py-1 text-left text-xs transition-colors hover:border-primary/50 hover:bg-primary/5"
                      onMouseDown={(event) => event.preventDefault()}
                      onClick={() => void use(card)}
                    >
                      <span className="text-muted-foreground">{card.label}：</span>
                      <span className="line-clamp-2 whitespace-pre-wrap">{card.value}</span>
                    </button>
                  ))}
              </div>
            </details>
          ))}
        </>
      )}
    </div>
  );
}

function FillResult({
  status,
  bridge,
  currentUrl,
  positionId,
  onOpenProfile,
  validationReport = null,
  repairing = false,
  onRepairValidation,
  onLocateValidationIssue,
}: {
  status: DesktopBridgeAutofillStatus;
  bridge: DesktopBridge;
  currentUrl?: string;
  positionId?: string;
  onOpenProfile: () => void;
  validationReport?: AutopilotValidationReport | null;
  repairing?: boolean;
  onRepairValidation?: () => void;
  onLocateValidationIssue?: (issueId?: string) => void;
}) {
  const details = status.details ?? [];
  const manual = details.filter((item) => item.source === "manual");
  const reviewItems = details.filter((item) => item.confidence === "medium");
  const exactItems = details.filter((item) => item.confidence === "high" || (!item.confidence && item.source !== "manual" && item.source !== "ai"));
  const preflight = status.summary?.preflight;
  const schemaSuggestions = (status.summary?.schemaSuggestions ?? []).filter((s) => s.fieldKey && s.suggestedProfileRef);
  const hasFocus = manual.length > 0 || reviewItems.length > 0;
  const [focusMode, setFocusMode] = useState(hasFocus);
  const [undoneIds, setUndoneIds] = useState<Set<string>>(() => new Set());
  const [savedMappings, setSavedMappings] = useState<Set<string>>(() => new Set());
  const [savingMappingKey, setSavingMappingKey] = useState<string | null>(null);
  const preflightIssues: string[] = [];
  if (preflight?.validationErrors) preflightIssues.push(`校验报错 ${preflight.validationErrors} 处`);
  if (preflight?.requiredMissing) preflightIssues.push(`必填空缺 ${preflight.requiredMissing} 项`);
  if (preflight?.conflicts) preflightIssues.push(`与档案冲突 ${preflight.conflicts} 处`);
  if (preflight?.shortened) preflightIssues.push(`截短 ${preflight.shortened} 项`);

  async function handleUndoField(item: NonNullable<DesktopBridgeAutofillStatus["details"]>[number]) {
    if (!item.id || !bridge.undoField) return;
    const res = await bridge.undoField(item.id).catch(() => null);
    if (res?.undone) {
      setUndoneIds((prev) => new Set(prev).add(item.id!));
      toast.success(`已撤回「${item.label}」`);
    } else {
      toast.info(`未能撤回「${item.label}」（可能已被网页重置或页面已切换）`);
    }
  }

  async function handleSaveSchemaMapping(s: NonNullable<NonNullable<DesktopBridgeAutofillStatus["summary"]>["schemaSuggestions"]>[number]) {
    if (!s.fieldKey || !s.suggestedProfileRef) return;
    const contextKey = positionId ? `job:v1:${positionId}` : currentUrl ? `page:v2:${currentUrl.split("#")[0]}` : "";
    if (!contextKey) return;
    setSavingMappingKey(s.fieldKey);
    try {
      const res = await fetch("/api/desktop-browser/field-mapping", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          contextKey,
          url: currentUrl || undefined,
          mappings: [{ fieldKey: s.fieldKey, ref: s.suggestedProfileRef }],
        }),
      });
      if (!res.ok) throw new Error("保存失败");
      setSavedMappings((prev) => new Set(prev).add(s.fieldKey!));
      toast.success(`已记住「${s.label}」→ 档案字段映射，下次同类网站将直接秒填`);
    } catch {
      toast.error("保存映射失败，请稍后重试");
    } finally {
      setSavingMappingKey(null);
    }
  }

  const renderRow = (item: NonNullable<DesktopBridgeAutofillStatus["details"]>[number], index: number) => {
    const canUndo =
      !!item.id &&
      !!bridge.undoField &&
      !undoneIds.has(item.id) &&
      item.source !== "manual" &&
      item.source !== "prefilled" &&
      item.source !== "excluded";
    const isUndone = !!item.id && undoneIds.has(item.id);
    return (
      <li key={`${item.label}-${index}`} className="flex items-start gap-1">
        <button type="button" disabled={!item.id} onClick={() => item.id && void bridge.focusField(item.id)} title={item.id ? "在网页上定位这个字段" : undefined} className="group flex min-w-0 flex-1 items-start gap-1.5 rounded-md px-1.5 py-1 text-left hover:bg-muted disabled:hover:bg-transparent">
          <span className={cn("min-w-0 flex-1", isUndone && "line-through opacity-55")}>
            <span className="text-foreground">{item.label}</span>
            <span className="text-muted-foreground"> · {isUndone ? "已撤回" : item.state}</span>
            {item.value && !isUndone ? <span className="block truncate text-[11px] text-muted-foreground/80">「{item.value}」</span> : null}
          </span>
          {item.id && <Crosshair className="mt-0.5 size-3 shrink-0 opacity-0 group-hover:opacity-60" />}
        </button>
        {canUndo && (
          <button
            type="button"
            onClick={() => void handleUndoField(item)}
            title={`撤回「${item.label}」并恢复原值`}
            className="mt-1 shrink-0 rounded px-1 py-0.5 text-[10px] text-muted-foreground hover:bg-muted hover:text-foreground"
          >
            <Undo2 className="inline size-3" />
          </button>
        )}
      </li>
    );
  };

  return <div className="space-y-3 text-xs">
    {(preflight || (validationReport && validationReport.total > 0)) && (
      <div className={cn("space-y-1.5 rounded-lg border px-2.5 py-2", (preflightIssues.length || (validationReport?.total ?? 0) > 0) ? "border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300" : "border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300")}>
        <p className="font-medium">
          {validationReport && validationReport.total > 0
            ? `提交前体检：发现 ${validationReport.total} 项校验问题（可自动修复 ${validationReport.repairableCount} · 需人工 ${validationReport.manualCount}）`
            : preflightIssues.length
              ? `提交前体检：发现 ${preflightIssues.join(" · ")}`
              : `✓ 提交前体检通过（无必填遗漏 · 无红字报错 · 附件已上传 ${preflight?.uploaded ?? 0} 个${status.summary?.healed ? ` · 已自愈 ${status.summary.healed} 项` : ""}）`}
        </p>
        {status.summary?.healed ? (
          <p className="text-[11px] opacity-90">已自动自愈修正 {status.summary.healed} 个校验报错字段。</p>
        ) : null}
        {((validationReport?.total ?? 0) > 0 || preflightIssues.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5">
            {onRepairValidation && (validationReport?.repairableCount ?? 0) > 0 && (
              <Button size="xs" disabled={repairing} onClick={onRepairValidation}>
                {repairing ? <Loader2 className="size-3 animate-spin" /> : <Wand2 className="size-3" />}
                {repairing ? "自愈中…" : `一键自愈修复 (${validationReport!.repairableCount})`}
              </Button>
            )}
            {onLocateValidationIssue && ((validationReport?.total ?? 0) > 0 || (preflight?.validationErrors ?? 0) > 0 || (preflight?.requiredMissing ?? 0) > 0) && (
              <Button size="xs" variant="outline" disabled={repairing} onClick={() => onLocateValidationIssue()}>
                <Crosshair className="size-3" />
                定位首个报错 / 未填项
              </Button>
            )}
          </div>
        )}
      </div>
    )}
    {schemaSuggestions.length > 0 && (
      <div className="space-y-1.5 rounded-lg border border-primary/25 bg-primary/5 p-2">
        <p className="flex items-center gap-1 font-medium text-primary">
          <Sparkles className="size-3.5" />
          AI 发现 {schemaSuggestions.length} 个可长期复用的字段映射
        </p>
        <ul className="space-y-1">
          {schemaSuggestions.slice(0, 5).map((s) => {
            const done = !!s.fieldKey && savedMappings.has(s.fieldKey);
            return (
              <li key={`${s.id}-${s.suggestedProfileRef}`} className="flex items-center justify-between gap-2 text-[11px]">
                <span className="min-w-0 flex-1 truncate">
                  <span className="font-medium text-foreground">{s.label}</span>
                  <span className="text-muted-foreground"> → {s.suggestedProfileRef}</span>
                </span>
                <Button
                  size="xs"
                  variant={done ? "ghost" : "outline"}
                  disabled={done || savingMappingKey === s.fieldKey}
                  onClick={() => void handleSaveSchemaMapping(s)}
                >
                  {done ? "已记住" : savingMappingKey === s.fieldKey ? "保存中…" : "记住映射"}
                </Button>
              </li>
            );
          })}
        </ul>
      </div>
    )}
    {status.summary && <div className="grid grid-cols-3 gap-1.5 text-center">
      <div className="rounded-md bg-violet-500/10 py-2"><p className="text-base font-semibold">{status.summary.filled}</p><p className="text-muted-foreground">已填</p></div>
      <div className="rounded-md bg-amber-500/10 py-2"><p className="text-base font-semibold">{reviewItems.length}</p><p className="text-muted-foreground">待核对</p></div>
      <div className={cn("rounded-md py-2", status.summary.manual ? "bg-red-500/10" : "bg-muted")}><p className="text-base font-semibold">{status.summary.manual}</p><p className="text-muted-foreground">待手填</p></div>
    </div>}
    <ul className="list-disc space-y-0.5 pl-4 leading-relaxed text-muted-foreground">
      {status.message.split("；").filter(Boolean).map((line, index) => <li key={index}>{line}</li>)}
    </ul>
    <div className="flex flex-wrap items-center gap-2">
      <Button size="xs" variant={focusMode ? "default" : "outline"} onClick={() => setFocusMode(!focusMode)}>
        {focusMode ? "显示全部字段" : `3 秒核对清单（${manual.length + reviewItems.length}）`}
      </Button>
      <Button size="xs" variant="ghost" onClick={onOpenProfile}>补充网申资料</Button>
    </div>
    {focusMode ? (
      <div className="space-y-3">
        {manual.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 font-medium"><span className="inline-block size-2 rounded-full bg-red-500" />需要你手填（{manual.length}）</p>
            <ul className="space-y-0.5">{manual.map(renderRow)}</ul>
          </div>
        )}
        {reviewItems.length > 0 && (
          <div className="space-y-1">
            <p className="flex items-center gap-1.5 font-medium"><span className="inline-block size-2 rounded-full bg-amber-500" />建议 3 秒核对（{reviewItems.length}）</p>
            <ul className="space-y-0.5">{reviewItems.map(renderRow)}</ul>
          </div>
        )}
        {exactItems.length > 0 && (
          <details className="rounded-md border px-2 py-1.5">
            <summary className="cursor-pointer font-medium text-muted-foreground select-none">
              已准确填入 / 保留（{exactItems.length} 项，点击展开）
            </summary>
            <ul className="mt-1.5 space-y-0.5 border-t pt-1.5">{exactItems.map(renderRow)}</ul>
          </details>
        )}
      </div>
    ) : (
      FILL_SOURCES.map(({ source, label, dot }) => {
        const rows = details.filter((item) => (item.source ?? "profile") === source);
        if (!rows.length) return null;
        return <div key={source} className="space-y-1">
          <p className="flex items-center gap-1.5 font-medium"><span className={`inline-block size-2 rounded-full ${dot}`} />{label}（{rows.length}）</p>
          <ul className="space-y-0.5">{rows.map(renderRow)}</ul>
        </div>;
      })
    )}
  </div>;
}

function PlanEditor({ plan, busy, bridge, onApply, onQuestion, onRows }: { plan: FillPlan; busy: boolean; bridge: DesktopBridge; onApply: (options: DesktopBridgeAutofillOptions) => void; onQuestion: (id: string, rows: NonNullable<DesktopBridgeAutofillOptions["previewEdits"]>) => void; onRows: (rows: NonNullable<DesktopBridgeAutofillOptions["previewEdits"]>) => void }) {
  const [rows, setRows] = useState(plan.proposals.map((p) => ({ ...p, remember: p.remember || false })));
  useEffect(() => { onRows(rows); }, [rows, onRows]);
  const [upload, setUpload] = useState(plan.uploadResume);
  const [uploadAttachments, setUploadAttachments] = useState(plan.uploadAttachments !== false);
  const [saveState, setSaveState] = useState("准备保存草稿…");
  useEffect(() => {
    const controller = new AbortController();
    const timer = setTimeout(() => { fetch("/api/desktop-browser/application-draft", { method: "POST", signal: controller.signal, headers: { "Content-Type": "application/json" }, body: JSON.stringify({ contextKey: plan.contextKey, url: plan.url, positionId: plan.positionId, resumeVersionId: plan.resumeVersionId, variantId: plan.variantId, fields: rows.filter((r) => r.eligible).slice(0, 250).map(({ label, fieldKey, section, value, ref, selected, remember, edited }) => ({ label: label.slice(0, 500), fieldKey: fieldKey.slice(0, 500), section: section ? section.slice(0, 200) : undefined, value: value.slice(0, 20000), ref: ref ? ref.slice(0, 500) : undefined, selected, remember, edited })) }) }).then((r) => { if (!r.ok) throw new Error(); setSaveState("填写草稿已保存在 App，尚未提交"); }).catch((e) => { if (e.name !== "AbortError") setSaveState("草稿保存失败，请保留当前内容并重试"); }); }, 700);
    return () => { clearTimeout(timer); controller.abort(); };
  }, [rows, plan]);
  const patch = (id: string, value: Partial<typeof rows[number]>) => setRows((items) => items.map((p) => p.id === id ? { ...p, ...value, edited: true } : p));
  const selectedCount = rows.filter((p) => p.selected && p.eligible).length;
  return <div className="space-y-2">
    <div className="flex items-baseline justify-between gap-2"><h3 className="text-xs font-medium">填写前预览</h3><span className="text-xs text-muted-foreground">{saveState}</span></div>
    <p className="text-xs text-muted-foreground">先整段选择经历，再核对字段。AI 草稿需要自行勾选。</p>
    {plan.blocks?.filter((block) => block.fieldIds.some((id) => rows.some((row) => row.id === id && row.eligible))).map((block) => <div key={block.id} className="space-y-1 rounded-md border border-primary/30 bg-primary/5 p-2 text-xs">
      <label className="block font-medium">{block.label}<select aria-label={`${block.label}整段来源`} disabled={busy || !block.choices.length} className={cn(panelSelect, "mt-1")} value={block.choices.find((choice) => {
        const sources = rows.filter((row) => block.fieldIds.includes(row.id) && row.eligible && row.ref);
        return sources.length > 0 && sources.every((row) => row.ref === choice.ref || row.ref.startsWith(choice.ref + ":"));
      })?.ref || ""} onChange={(event) => {
        const choice = block.choices.find((item) => item.ref === event.target.value); if (!choice) return;
        setRows((current) => current.map((row) => block.fieldIds.includes(row.id) && row.eligible ? { ...row, value: choice.values[row.id]?.value || "", ref: choice.values[row.id]?.ref || "", selected: !!choice.values[row.id]?.value, remember: true, edited: true } : row));
      }}><option value="">保持原建议 / 手动填写</option>{block.choices.map((choice) => <option key={choice.ref} value={choice.ref}>{choice.label}</option>)}</select></label>
      <p className="text-muted-foreground">{block.note}。选择后会记住本页整段对应关系。</p>
    </div>)}
    {rows.map((p) => <fieldset key={p.id} disabled={busy || !p.eligible} className={cn("space-y-1.5 rounded-md border p-2 text-xs disabled:opacity-60", p.selected && p.eligible && "border-primary/40 bg-primary/[0.03]")}>
      <div className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" aria-label={`填写${p.label}`} checked={p.selected} onChange={(e) => patch(p.id, { selected: e.target.checked })} />
        <span className="min-w-0 flex-1 font-medium">{p.section ? <span className="font-normal text-muted-foreground">{p.section} · </span> : null}{p.label}{p.required ? <span className="text-destructive"> *</span> : ""}</span>
        <button type="button" className="shrink-0 text-muted-foreground hover:text-foreground" title="在网页上定位这个字段" onClick={() => bridge.focusField(p.id)}><Crosshair className="size-3.5" /></button>
      </div>
      <p className="text-muted-foreground">{p.note}{p.maxLength ? ` · 上限 ${p.maxLength} 字` : ""}</p>
      {p.eligible && <><select aria-label={`${p.label}对应资料`} className={panelSelect} value={p.ref} onChange={(e) => { const c = plan.choices.find((x) => x.ref === e.target.value); patch(p.id, { ref: e.target.value, value: c?.value || p.value, selected: true }); }}><option value="">手动编辑 / 原建议</option>{plan.choices.map((c) => <option key={c.ref} value={c.ref}>{c.label}</option>)}</select>
      {p.options?.length ? (
        <select aria-label={`${p.label}页面选项`} className={panelSelect} value={p.options.includes(p.value) ? p.value : ""} onChange={(e) => patch(p.id, { value: e.target.value, ref: "", selected: !!e.target.value })}>
          <option value="">{p.value && !p.options.includes(p.value) ? `当前：${p.value}（下拉列表不含此项）` : "从页面选项里选…"}</option>
          {p.options.map((opt) => <option key={opt} value={opt}>{opt}</option>)}
        </select>
      ) : null}
      <textarea aria-label={`${p.label}建议值`} className={cn(panelText, "min-h-16")} value={p.value} onChange={(e) => patch(p.id, { value: e.target.value, ref: "" })} />
      {p.maxLength && p.value.length > p.maxLength && <p className="text-destructive">超过上限 {p.value.length - p.maxLength} 字</p>}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {p.ref && <label className="flex items-center gap-1"><input type="checkbox" checked={p.remember} onChange={(e) => patch(p.id, { remember: e.target.checked })} />记住该字段对应资料</label>}
        {p.source === "ai" && <button type="button" className="text-primary hover:underline" onClick={() => onQuestion(p.id, rows)}>只重写这道题</button>}
      </div></>}
    </fieldset>)}
    <div className="sticky bottom-0 -mx-3 space-y-2 border-t bg-card/95 px-3 pt-2 pb-1 backdrop-blur">
      {plan.uploadResume && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={upload} onChange={(e) => setUpload(e.target.checked)} />上传所选简历附件</label>}
      {plan.uploadAttachments !== undefined && <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={uploadAttachments} onChange={(e) => setUploadAttachments(e.target.checked)} />自动附带证件照/成绩单等证明附件</label>}
      <Button size="sm" className="w-full" disabled={busy || rows.some((p) => p.selected && p.maxLength && p.value.length > p.maxLength) || (!upload && !uploadAttachments && !rows.some((p) => p.selected && p.value))} onClick={() => onApply({ mode: "apply", planId: plan.id, approved: rows.filter((p) => p.selected && p.eligible).map(({ id, value, ref, remember }) => ({ id, value, ref, remember })), uploadResume: upload, uploadAttachments })}>确认填写所选字段（{selectedCount}）</Button>
    </div>
  </div>;
}
