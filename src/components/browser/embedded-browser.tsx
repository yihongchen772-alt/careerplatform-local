"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { ArrowLeft, ArrowUpRight, Bot, ClipboardList, ClipboardCheck, Crosshair, Download, History, Pause, Play, RefreshCw, Smartphone, SquareDashedMousePointer, ArrowRight, Bookmark, Camera, Check, ChevronDown, ChevronUp, Copy, Eraser, ExternalLink, FileCode, ListChecks, Loader2, KeyRound, LogOut, MailCheck, Maximize2, Minus, MoreVertical, NotebookPen, PanelLeft, PanelRight, PanelRightClose, Plus, Radar, RotateCw, ScanSearch, Search, Send, Settings2, Sparkles, Trash2, TriangleAlert, Undo2, X, Bug, Wand2, Wrench } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { AiProgress } from "@/components/ui/ai-progress";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { setToasterPosition } from "@/components/ui/sonner";
import { cn } from "@/lib/utils";
import {
  boundsKey,
  computeBrowserViewBounds,
  computeMaxChromeDrawerHeight,
  pickBrowserToastSlot,
  toastSlotKey,
  toolbarWidthNeeded,
  type ToolbarContent,
  type ToolbarDensity,
} from "@/lib/browser-bounds";
import { parseJd } from "@/lib/actions/jd-parse";
import { startTailoringFromPage } from "@/lib/actions/resume-tailor";
import { guessResumeUsed } from "@/lib/actions/resume-used";
import { undoSubmittedApplication } from "@/lib/actions/submitted-application";
import { PositionFormDialog, type PositionFormInitial } from "@/components/pool/position-form-dialog";
import { PortalSyncDialog, type PortalCompany } from "@/components/browser/portal-sync-dialog";
import { MarkAppliedFromBrowserDialog, type PoolPosition } from "@/components/browser/mark-applied-from-browser";
import { recognizeApplication, type Recognition } from "@/components/browser/recognize-application";
import { looksLikeCandidateCenter, matchKnownSite, siteKey } from "@/lib/site-key";
import { analyzeEligibilityAndQuota, recommendSetupForPage, type EligibilityWarning, type SetupRecommendation } from "@/lib/browser-intelligence";
import { selectPrimaryInfobar, type BrowserBannerId } from "@/lib/browser-infobar-queue";
import { ScreenshotDialog, type ApplicationOption } from "@/components/browser/screenshot-dialog";
import { ApplicationAssistant, panelSelect, type AssistantTab } from "@/components/browser/application-assistant";
import { SiteBanner, type KnownSite } from "@/components/browser/site-banner";
import { TabStrip, useModKey } from "@/components/browser/tab-strip";
import { Omnibox, type QuickLinks } from "@/components/browser/omnibox";
import { Infobar } from "@/components/browser/infobar";
import { LoginOfferInfobar, PasswordKeyButton, PasswordManagerDialog, useSavedLogins } from "@/components/browser/passwords";
import { NewTabPage } from "@/components/browser/new-tab-page";
import { MdListsPanel } from "@/components/lists/md-lists-client";
import { PendingConfirmDialog, isConfirmCandidate } from "@/components/browser/pending-confirm-dialog";
import { AutopilotBar } from "@/components/browser/autopilot-bar";
import type { AutopilotMode, AutopilotTabState, AutopilotValidationReport } from "@/lib/autopilot-engine";
import { BATCH_APPLY_STORAGE_KEY } from "@/lib/batch-apply";
import { RECRUITMENT_TYPES, RECRUITMENT_TYPE_META, resolveRecruitmentType, type RecruitmentType } from "@/lib/recruitment-track";
import { AgentChat, type AgentCheckIssue, type AgentFillReport, type AgentPageContext, type PageDraft } from "@/components/assistant/agent-chat";
import type {
  DesktopBridgeAutofillModule,
  DesktopBridgeAutofillOptions,
  DesktopBridgeAutofillStatus,
  DesktopBridgeHistoryEntry,
  DesktopBridgePageProblem,
  DesktopBridgeSessionEntry,
  DesktopBridgeTab,
  DesktopBridgeTabsState,
} from "@/types/desktop-bridge";

export type { QuickLinks };
type ResumeOption = { id: string; name: string; isDefault: boolean; digest?: string | null };

export { sourceFromUrl } from "@/lib/source-from-url";
import { sourceFromUrl } from "@/lib/source-from-url";

// The bridge only exists in the Electron renderer. Reading window.* during
// render would make the server and client disagree on the first paint
// (hydration mismatch); useSyncExternalStore gives the server snapshot
// "not there" and the client its real answer, cleanly.
const noop = () => () => {};
function useDesktopBridge() {
  return useSyncExternalStore(
    noop,
    () => window.desktopBridge,
    () => undefined
  );
}

// Per-device conveniences kept in localStorage; every read tolerates a
// storage that is unavailable.
function readPreference(key: string, fallback: string) {
  try { return localStorage.getItem(key) ?? fallback; }
  catch { return fallback; }
}
const SCOPE_HOST_KEY = "careerplatform.browser.fillModules.host";
function hostOf(url: string | null | undefined) {
  try { return url ? new URL(url).hostname || null : null; } catch { return null; }
}

function writePreference(key: string, value: string) {
  try { localStorage.setItem(key, value); }
  catch { /* per-device preference only */ }
}
// What went wrong with a page, in words (Chromium net error codes).
function pageProblemText(problem: DesktopBridgePageProblem) {
  if (problem.kind === "crash") return "这个页面崩溃了（可能是网页太占内存），重新加载就好；没保存的内容需要重新填。";
  if (problem.kind === "hang") return "这个页面没有响应，可以稍等一下，或者重新加载。";
  const code = problem.code ?? 0;
  const reason = code === -105 || code === -137 ? "找不到这个网址，检查一下有没有输错"
    : code === -106 ? "网络断开了"
    : code === -7 || code === -118 ? "网站响应超时"
    : code === -100 || code === -101 || code === -102 || code === -109 ? "网站拒绝或断开了连接"
    : code <= -200 && code > -300 ? "网站的安全证书有问题（过期或不受信任），为了安全没有打开"
    : `网站没有正常响应（${problem.description || `错误 ${code}`}）`;
  return `打不开这个网页：${reason}。可以稍后重新加载，或换个入口（官网 / 学校就业网）打开。`;
}

function usePreference(key: string, fallback: string) {
  return useSyncExternalStore(noop, () => readPreference(key, fallback), () => fallback);
}

const FILL_MODULES: { id: DesktopBridgeAutofillModule; label: string }[] = [
  { id: "basic", label: "基本信息 / 求职意向" },
  { id: "education", label: "教育经历" },
  { id: "experience", label: "实习 / 工作经历" },
  { id: "project", label: "项目经历" },
  { id: "award", label: "获奖情况" },
  { id: "campus", label: "校园经历" },
  { id: "skill", label: "专业技能" },
  { id: "questions", label: "开放题 / 自我评价" },
  { id: "other", label: "其他字段" },
  { id: "resume", label: "简历附件" },
  { id: "attachment", label: "证明附件（证件照/成绩单等）" },
];
const ALL_FILL_MODULES = FILL_MODULES.map(({ id }) => id);

// A 网申 box asking something to write, not a fact: what 小欧 can draft.
const OPEN_QUESTION = /[?？]|请(?:简述|描述|介绍|谈谈|说明|列举|举例)|为什么|为何|如何|怎样|谈谈|简述|描述|介绍一下|你的|你在|经历中|why|how|describe|tell us|explain/i;
/** 「一键网申」 hands this to 小欧, which runs 自动领航 and fills what's left. */
const ONE_CLICK_ASK = "帮我把这份网申填完";
const AGENT_PAGE_QUESTIONS = ["帮我把这份网申填完", "检查这页漏填和报错并帮我修复", "帮我写这页的开放题", "这个岗位值得投吗？", "这家公司怎么样？", "同步本页投递进度"];
const AGENT_PAGE_SUGGESTIONS = [
  "帮我把这份网申填完：自己点下一步，停在提交前",
  "检查这页的必填空项和校验报错，按我的简历直接生成可填入草稿",
  "这个岗位和我的经历匹配吗？给个结论和理由",
  "按我的真实经历，写这页的开放题，严格按字数要求",
  "查一下这家公司最近的情况和校招面经",
];

function ToolbarIcon({ label, shortcut, className, ...props }: React.ComponentProps<"button"> & { label: string; shortcut?: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={shortcut ? `${label} (${shortcut})` : label}
      className={cn("grid size-8 shrink-0 place-items-center rounded-full text-foreground/75 transition-colors hover:bg-muted hover:text-foreground disabled:pointer-events-none disabled:opacity-35 [&_svg]:size-4", className)}
      {...props}
    />
  );
}

export function EmbeddedBrowser({
  initialUrl, initialPositionId, initialResumeVersionId, initialVariantId, initialListsOpen = false,
  knownSites,
  profileFacts,
  profileVariants,
  resumeVersions,
  tailoredResumes = [],
  portalCompanies,
  quickLinks,
  poolPositions,
  applications,
}: {
  initialUrl?: string; initialPositionId?: string; initialResumeVersionId?: string; initialVariantId?: string;
  /** Came from a 我的清单 link: show the list beside the page. */
  initialListsOpen?: boolean;
  knownSites: KnownSite[];
  profileFacts?: { graduationYear?: number | null; degree?: string | null };
  profileVariants: { id: string; name: string; resumeVersionId: string | null }[];
  resumeVersions: ResumeOption[];
  /** 定制 versions saved lately, by the site of the job they were made for. */
  tailoredResumes?: { resumeVersionId: string; name: string; label: string; site: string }[];
  portalCompanies: PortalCompany[];
  quickLinks: QuickLinks;
  poolPositions: (PoolPosition & { jdText?: string | null; applicationRules?: string | null; recruitmentType?: string | null })[];
  applications: (ApplicationOption & { title?: string; stage?: string })[];
}) {
  const router = useRouter();
  const rootRef = useRef<HTMLDivElement>(null);
  // Tabs, toolbar and the bars under it: the page must never come up over these.
  const chromeRef = useRef<HTMLDivElement>(null);
  const toolbarRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const addressRef = useRef<HTMLInputElement>(null);
  const findRef = useRef<HTMLInputElement>(null);
  const [tabsState, setTabsState] = useState<DesktopBridgeTabsState>({ tabs: [], activeId: null });
  const [status, setStatus] = useState<DesktopBridgeAutofillStatus | null>(null);
  const [autofilling, setAutofilling] = useState(false);
  const [autopilotStates, setAutopilotStates] = useState<Record<number, AutopilotTabState>>({});
  const autopilotStatesRef = useRef<Record<number, AutopilotTabState>>({});
  // tabId -> original list href (survives redirects to /apply/form so 清单 highlights accurately).
  const [listTabMap, setListTabMap] = useState<Record<number, string>>({});
  // Incremented when an application is recorded (auto or manual) so MdListsPanel refreshes immediately.
  const [appliedVersion, setAppliedVersion] = useState(0);
  const [validationReports, setValidationReports] = useState<Record<number, AutopilotValidationReport>>({});
  const [autopilotOpen, setAutopilotOpen] = useState(false);
  const [autopilotMode, setAutopilotMode] = useState<AutopilotMode>("copilot");
  const [validatingTab, setValidatingTab] = useState(false);
  const [repairingTab, setRepairingTab] = useState(false);
  const [locatingTab, setLocatingTab] = useState(false);
  const [locateCursor, setLocateCursor] = useState<{ tabId: number; index: number; total: number } | null>(null);
  const [maxDrawerHeight, setMaxDrawerHeight] = useState(120);
  const syncBoundsRef = useRef<() => void>(() => {});
  const [savingCorrections, setSavingCorrections] = useState(false);
  const [pendingChangeCount, setPendingChangeCount] = useState(0);
  const [pendingRefreshToken, setPendingRefreshToken] = useState(0);
  const [pageDraftStatus, setPageDraftStatus] = useState({ context: "", message: "" });
  const [jobBindings, setJobBindings] = useState<Record<number, string>>({});
  const [history, setHistory] = useState<DesktopBridgeHistoryEntry[]>([]);
  const activeIdRef = useRef<number | null>(null);
  const busyTabsRef = useRef(new Set<number>());
  const tabStatusRef = useRef(new Map<number, DesktopBridgeAutofillStatus>());
  const [browserHeight, setBrowserHeight] = useState(650);
  const autoSavingRef = useRef(false);
  const autoSaveErrorRef = useRef(false);
  // What this page wrote into 网申资料 so far: one notice, one 撤销 for all of it.
  const learnedRef = useRef<{ url: string; items: { id: string; label: string }[] }>({ url: "", items: [] });
  const [capturing, setCapturing] = useState(false);
  const [startingTailor, setStartingTailor] = useState(false);
  const [captureInitial, setCaptureInitial] = useState<PositionFormInitial | null>(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  // Bumped per capture so the dialog remounts with the new `initial` instead
  // of showing stale form state from the previous page's parse.
  const [captureKey, setCaptureKey] = useState(0);
  const [portalOpen, setPortalOpen] = useState(false);
  const [markOpen, setMarkOpen] = useState(false);
  const [pendingListOpen, setPendingListOpen] = useState(false);
  const [shotOpen, setShotOpen] = useState(false);
  const [shot, setShot] = useState<{ dataUrl: string; title: string; url?: string } | null>(null);
  // App-drawn menus and the address suggestions render in the DOM, which
  // the native page view is composited *above* — while any is open the
  // view steps aside and a still of the page stands in for it.
  const [moreOpen, setMoreOpen] = useState(false);
  const [fillMenuOpen, setFillMenuOpen] = useState(false);
  const [omniboxOpen, setOmniboxOpen] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [findText, setFindText] = useState("");
  const [findResult, setFindResult] = useState<{ active: number; total: number } | null>(null);
  // A page that couldn't load, crashed or hangs: said in an infobar, as Chrome's own error page would.
  const [pageProblem, setPageProblem] = useState<DesktopBridgePageProblem | null>(null);
  // 资料方案: "" = 跟随简历 (the variant bound to the chosen resume, else the
  // default profile), "default" = always the default, otherwise a variant id.
  const [variantChoice, setVariantChoice] = useState(
    initialVariantId && (initialVariantId === "default" || profileVariants.some((v) => v.id === initialVariantId))
      ? initialVariantId
      : ""
  );
  const scopePreference = useSyncExternalStore(noop, () => {
    try {
      const saved = localStorage.getItem("careerplatform.browser.fillModules.v5");
      if (saved !== null) return saved;
      const v4 = localStorage.getItem("careerplatform.browser.fillModules.v4");
      if (v4 !== null) return v4.split(",").includes("resume") ? `${v4},attachment` : v4;
      const legacy = (() => {
        const v3 = localStorage.getItem("careerplatform.browser.fillModules.v3");
        if (v3 !== null) return v3;
        // v2 had no 校园经历: whoever filled 实习/工作经历 gets it too (it used to be filled as one).
        const v2 = localStorage.getItem("careerplatform.browser.fillModules.v2");
        if (v2 !== null) return v2.split(",").includes("experience") ? `${v2},campus` : v2;
        const old = localStorage.getItem("careerplatform.browser.fillModules");
        return old === null || ALL_FILL_MODULES.filter((id) => id !== "award" && id !== "campus" && id !== "skill" && id !== "attachment").every((id) => old.split(",").includes(id)) ? ALL_FILL_MODULES.join(",") : old;
      })();
      // v3 had no 专业技能: those boxes were filled as 其他字段.
      const base = legacy.split(",").includes("other") ? `${legacy},skill` : legacy;
      return base.split(",").includes("resume") ? `${base},attachment` : base;
    }
    catch { return ALL_FILL_MODULES.join(","); }
  }, () => ALL_FILL_MODULES.join(","));
  const [scopeOverride, setScopeOverride] = useState<DesktopBridgeAutofillModule[] | null>(null);
  const fillModules = useMemo(() => scopeOverride ?? ALL_FILL_MODULES.filter((id) => scopePreference.split(",").includes(id)), [scopeOverride, scopePreference]);
  function setFillModules(modules: DesktopBridgeAutofillModule[]) {
    const ordered = ALL_FILL_MODULES.filter((id) => modules.includes(id));
    setScopeOverride(ordered);
    writePreference("careerplatform.browser.fillModules.v5", ordered.join(","));
    // A narrowed scope belongs to the site it was chosen on (see the effect below).
    writePreference(SCOPE_HOST_KEY, ordered.length === ALL_FILL_MODULES.length ? "" : hostOf(currentUrlRef.current) ?? "");
  }
  const [resumeVersionId, setResumeVersionId] = useState(
    (initialResumeVersionId && resumeVersions.some((r) => r.id === initialResumeVersionId) ? initialResumeVersionId : null) ??
      resumeVersions.find((r) => r.isDefault)?.id ??
      resumeVersions[0]?.id ??
      ""
  );
  // Multi-step wizard support: the main process reports "a form with N
  // empty fields just appeared" for the active tab; either show a one-line
  // prompt or, with 自动填每一页 on, just fill it.
  const [detected, setDetected] = useState<{ tabId: number; count: number; signature: string; typing?: boolean } | null>(null);
  const [savedBatchCount, setSavedBatchCount] = useState(0);
  const [lastSessionTabs, setLastSessionTabs] = useState<DesktopBridgeSessionEntry[]>([]);
  const [submitted, setSubmitted] = useState<{
    tabId: number;
    url: string;
    title: string;
    evidence: string;
  } | null>(null);
  // Company and job of the just-submitted 网申, worked out from this tab's
  // pages as soon as 投递成功 shows; handed to the 记为已投递 dialog.
  // `resume`: which 简历版本 went out (the file put on these pages, else 一键填写's, else one made for this job).
  const [submittedRecognition, setSubmittedRecognition] = useState<{ tabId: number; url: string; result: Recognition | null; resume?: { resumeVersionId: string | null; reason: string } | null; recruitmentType?: RecruitmentType } | null>(null);
  const [recordingSubmitted, setRecordingSubmitted] = useState(false);
  // What was just recorded, with 打开 / 撤销. `restore` puts the 投递成功 bar back after 撤销.
  const [recordedBar, setRecordedBar] = useState<{ tabId: number; id: string; createdPositionId: string | null; label: string; recruitmentType: RecruitmentType; auto: boolean; note: string; restore: { submitted: NonNullable<typeof submitted>; result: Recognition; resume: { resumeVersionId: string | null; reason: string } | null; recruitmentType: RecruitmentType } } | null>(null);
  // Tabs being recorded right now: a second announcement of the same 网申 waits it out (after that, main's justRecorded).
  const recordingTabs = useRef(new Set<number>());
  const [submittedDuplicate, setSubmittedDuplicate] = useState(false);
  // Pages a 投递 was recorded on: the 「你已投过」 reminder has nothing to add there.
  const [recordedPages, setRecordedPages] = useState<string[]>([]);
  const [markRecognition, setMarkRecognition] = useState<Recognition | null>(null);
  // The last fill's options, for 继续填写 after a 暂停.
  const lastFill = useRef<DesktopBridgeAutofillOptions>({});
  // Auto-fill on page load is disabled by default so opening a job page never fills/navigates without user action.
  const autoFill = false;
  const autoRecordPreference = usePreference("careerplatform.browser.autoRecordSubmitted", "1") !== "0";
  const [autoRecordOverride, setAutoRecordOverride] = useState<boolean | null>(null);
  const autoRecord = autoRecordOverride ?? autoRecordPreference;
  const rememberPreference = usePreference("careerplatform.browser.autoRememberAnswers", "1") !== "0";
  const [rememberOverride, setRememberOverride] = useState<boolean | null>(null);
  const autoRemember = rememberOverride ?? rememberPreference;
  const expandPreference = usePreference("careerplatform.browser.expandBlocks.v2", "1") !== "0";
  // 「我已阅读并同意…」 ticked for you: off until you turn it on yourself.
  const agreePreference = usePreference("careerplatform.browser.agreeTerms", "0") === "1";
  const [agreeOverride, setAgreeOverride] = useState<boolean | null>(null);
  const agreeTerms = agreeOverride ?? agreePreference;
  const [expandOverride, setExpandOverride] = useState<boolean | null>(null);
  const expandBlocks = expandOverride ?? expandPreference;
  const saveBlocksPreference = usePreference("careerplatform.browser.saveBlocks", "1") !== "0";
  const [saveBlocksOverride, setSaveBlocksOverride] = useState<boolean | null>(null);
  const saveBlocks = saveBlocksOverride ?? saveBlocksPreference;
  const fullWindowPreference = usePreference("careerplatform.browser.expanded", "0") === "1";
  const [fullWindowOverride, setFullWindowOverride] = useState<boolean | null>(null);
  const expanded = fullWindowOverride ?? fullWindowPreference;
  const heightPreference = usePreference("careerplatform.browser.autoHeight", "1") !== "0";
  const [heightOverride, setHeightOverride] = useState<boolean | null>(null);
  const autoHeight = heightOverride ?? heightPreference;
  const panelPreference = usePreference("careerplatform.browser.sidePanel", "0") === "1";
  const [panelOverride, setPanelOverride] = useState<boolean | null>(initialListsOpen ? false : null);
  const assistantOpen = panelOverride ?? panelPreference;
  // 我的清单 beside the page; a link from the 我的清单 page opens it too.
  const listsPreference = usePreference("careerplatform.browser.listsPanel", "0") === "1";
  const [listsOverride, setListsOverride] = useState<boolean | null>(initialListsOpen ? true : null);
  const listsOpen = (listsOverride ?? listsPreference) && !assistantOpen;
  useEffect(() => {
    if (!initialListsOpen) return;
    writePreference("careerplatform.browser.sidePanel", "0");
    writePreference("careerplatform.browser.listsPanel", "1");
  }, [initialListsOpen]);
  const [assistantTab, setAssistantTab] = useState<AssistantTab>("preview");
  const [agentOpen, setAgentOpenState] = useState(false);
  // Kept mounted (hidden) once opened, so closing it mid-answer loses nothing.
  const [agentMounted, setAgentMounted] = useState(false);
  const setAgentOpen = (next: boolean) => { if (next) setAgentMounted(true); setAgentOpenState(next); };
  const [agentAsk, setAgentAsk] = useState<string | null>(null);
  const [agentAskSend, setAgentAskSend] = useState(false);
  // Latest values for the long-lived IPC listener below, updated in an
  // effect (the lint rule forbids touching refs during render).
  const positionId = tabsState.activeId === null ? "" : jobBindings[tabsState.activeId] || "";
  const shortcutActionsRef = useRef({ toggleAssistant: () => {}, triggerAutofill: () => {}, nextReady: () => {}, closeTabGuarded: (_tabId?: number) => {} });
  const liveRef = useRef({ positionId, resumeVersionId, autoFill, autofilling, expandBlocks, variantChoice, fillModules });
  useEffect(() => {
    liveRef.current = { positionId, resumeVersionId, autoFill, autofilling, expandBlocks, variantChoice, fillModules };
  }, [positionId, resumeVersionId, autoFill, autofilling, expandBlocks, variantChoice, fillModules]);

  const bridge = useDesktopBridge();
  const [pageIntel, setPageIntel] = useState<{
    url: string;
    recommendation: SetupRecommendation | null;
    warnings: EligibilityWarning[];
  } | null>(null);
  const [dismissedIntel, setDismissedIntel] = useState<Set<string>>(() => new Set());
  const [showAllInfobars, setShowAllInfobars] = useState(false);
  const [otpPrompt, setOtpPrompt] = useState<{ tabId: number; emailLikely: boolean; otpKind?: "sms" | "email" | "unknown" } | null>(null);
  const [otpBusy, setOtpBusy] = useState(false);
  const [otpChoices, setOtpChoices] = useState<{ code: string; subject: string; from: string; matchedSite: boolean }[]>([]);

  // What 小欧 sees of the open page: full form schema, validation errors, upload state, live autopilot/pageState, JD & portal metadata.
  const agentPageContext = useCallback(async (): Promise<AgentPageContext | null> => {
    const activeTabId = activeIdRef.current ?? undefined;
    const [snapshot, inspected] = await Promise.all([
      bridge?.applicationSnapshot({ detailed: true }).catch(() => null),
      bridge?.autopilotInspect?.(activeTabId).catch(() => null) ?? Promise.resolve(null),
    ]);
    if (!snapshot?.url || !/^https?:/i.test(snapshot.url)) return null;
    const schemaQuestions = (snapshot.formFields || [])
      .filter((field) => field.label.length >= 6 && OPEN_QUESTION.test(field.label))
      .slice(0, 20)
      .map((field) => ({ label: field.label.slice(0, 500), value: (field.value || "").slice(0, 3000) }));
    const fallbackQuestions = snapshot.fields
      .filter((field) => field.label.length >= 6 && OPEN_QUESTION.test(field.label))
      .slice(0, 20)
      .map((field) => ({ label: field.label.slice(0, 500), value: (field.value || "").slice(0, 3000) }));
    const questions = schemaQuestions.length ? schemaQuestions : fallbackQuestions;
    const isPortalPage = looksLikeCandidateCenter(snapshot.url, snapshot.title || "", snapshot.text || "");
    const portalMatch = isPortalPage ? matchKnownSite(knownSites, snapshot.url, snapshot.title || "") : null;
    const portalAlreadySet = !!portalMatch && !!siteKey(snapshot.url) && portalMatch.portalKeys.includes(siteKey(snapshot.url)!);
    const preflight = status?.summary?.preflight;
    const eligibilityWarnings = pageIntel?.url === snapshot.url ? pageIntel.warnings.map((w) => w.message).filter(Boolean).slice(0, 8) : [];
    const activeAp = activeTabId != null ? autopilotStates[activeTabId] ?? null : null;
    const stepInfo = inspected?.stepInfo || activeAp?.stepInfo || null;
    const liveState = inspected?.state || activeAp?.lastPageState || null;
    const pageState = liveState
      ? {
          state: liveState,
          ...(activeAp?.phase ? { phase: activeAp.phase } : {}),
          ...(activeAp?.mode ? { mode: activeAp.mode } : {}),
          ...(stepInfo?.current && stepInfo?.total ? { stepCurrent: stepInfo.current, stepTotal: stepInfo.total } : {}),
          ...(inspected?.fieldStats ? {
            emptyRequired: inspected.fieldStats.emptyRequired,
            validationErrors: inspected.fieldStats.validationErrors,
            uncheckedAgreements: inspected.fieldStats.uncheckedAgreements,
            uploadMissing: inspected.fieldStats.uploadMissing,
          } : {}),
          ...(inspected?.otpKind || activeAp?.otpKind ? { otpKind: inspected?.otpKind || activeAp?.otpKind } : {}),
          ...(inspected?.captchaReason || activeAp?.captchaReason ? { captchaReason: inspected?.captchaReason || activeAp?.captchaReason } : {}),
          ...(activeAp?.pauseReason ? { pauseReason: activeAp.pauseReason } : {}),
        }
      : undefined;
    return {
      url: snapshot.url.slice(0, 2000),
      title: (snapshot.title || "").slice(0, 300),
      text: (snapshot.text || "").slice(0, 6000),
      questions,
      formFields: snapshot.formFields,
      uploadSlots: snapshot.uploadSlots,
      jdPage: snapshot.jdPage ? { url: snapshot.jdPage.url, title: snapshot.jdPage.title, text: snapshot.jdPage.text.slice(0, 6000) } : null,
      positionId: positionId || snapshot.positionId || undefined,
      contextKey: snapshot.contextKey,
      ...(preflight ? { preflight } : {}),
      ...(eligibilityWarnings.length ? { eligibilityWarnings } : {}),
      ...(pageState ? { pageState } : {}),
      ...(portalMatch ? { portalCompanyId: portalMatch.companyId, portalCompanyName: portalMatch.companyName, portalAlreadySet } : {}),
    };
  }, [bridge, knownSites, positionId, status, pageIntel, autopilotStates]);

  // 小欧's 「帮我填完」: 自动领航 on this tab (点投递、每页填写、点下一步, stops before 提交), awaited
  // until it stops; without 领航 the one-click fill of this page. Either way it reports what's left.
  const fillWaitersRef = useRef(new Map<number, (status: DesktopBridgeAutofillStatus) => void>());
  const autopilotWaitersRef = useRef(new Map<number, (state: AutopilotTabState) => void>());
  const fillPageForAgent = useCallback(async (options?: { resume?: boolean }): Promise<AgentFillReport | null> => {
    const tabId = activeIdRef.current;
    if (!bridge || tabId === null || !fillModules.length) return null;
    // A fill already running on this tab (自动填每一页 right after the page opened): wait for it, then go on.
    for (let waited = 0; busyTabsRef.current.has(tabId) && waited < 120_000; waited += 500) await new Promise((resolve) => setTimeout(resolve, 500));
    if (busyTabsRef.current.has(tabId) || activeIdRef.current !== tabId) return null;
    const leftEmpty = (status: DesktopBridgeAutofillStatus | null | undefined) => [...new Set((status?.details || [])
      // Everything still empty goes to 小欧 (身份证、家庭成员、内推码 included: it fills from 库 or says where to save it);
      // only what the user typed or the page already had stays out.
      .filter((d) => d.source === "manual" && !/保持不动|页面已有内容|选不到时才|没有可以空着/.test(d.state))
      .map((d) => d.label)
      .filter(Boolean))];
    const skippedModules = FILL_MODULES.filter(({ id }) => !fillModules.includes(id)).map(({ label }) => label);
    if (bridge.autopilotStart) {
      const stopped = new Promise<AutopilotTabState | null>((resolve) => {
        autopilotWaitersRef.current.set(tabId, resolve);
        setTimeout(() => { if (autopilotWaitersRef.current.get(tabId) === resolve) { autopilotWaitersRef.current.delete(tabId); resolve(null); } }, 10 * 60_000);
      });
      setAutopilotOpen(true);
      const currentAp = autopilotStatesRef.current[tabId];
      const canResume = !!options?.resume && !!bridge.autopilotResume && !!currentAp && !currentAp.running && /^(?:paused_|awaiting_confirm|error)/.test(currentAp.phase);
      const started = canResume
        ? await bridge.autopilotResume!(tabId).catch(() => null)
        : await bridge.autopilotStart({
            tabId,
            mode: "autorun",
            resumeVersionId: resumeVersionId || undefined,
            variantId: variantChoice && variantChoice !== "default" ? variantChoice : undefined,
            positionId: positionId || undefined,
            modules: fillModules,
            expandBlocks,
            saveBlocks: expandBlocks && saveBlocks,
            agreeTerms,
          }).catch(() => null);
      if (!started) { autopilotWaitersRef.current.delete(tabId); return null; }
      const ap = started.running ? await stopped : started;
      if (!ap) return null;
      autopilotWaitersRef.current.delete(tabId);
      return {
        message: ap.pauseReason || ap.logs?.[ap.logs.length - 1]?.message || "",
        missed: leftEmpty(tabStatusRef.current.get(tabId)),
        phase: ap.phase,
        pages: ap.stepCount,
        skippedModules,
      };
    }
    const done = new Promise<DesktopBridgeAutofillStatus | null>((resolve) => {
      fillWaitersRef.current.set(tabId, resolve);
      setTimeout(() => { if (fillWaitersRef.current.get(tabId) === resolve) { fillWaitersRef.current.delete(tabId); resolve(null); } }, 4 * 60_000);
    });
    shortcutActionsRef.current?.triggerAutofill();
    const result = await done;
    if (!result || result.phase === "preview") return null;
    return { message: result.message || "", missed: leftEmpty(result), skippedModules };
  }, [bridge, fillModules, resumeVersionId, variantChoice, positionId, expandBlocks, saveBlocks, agreeTerms]);

  const checkPageForAgent = useCallback(async (): Promise<AgentCheckIssue[] | null> => {
    const tabId = activeIdRef.current;
    if (!bridge?.autopilotValidate || tabId === null) return null;
    const report = await bridge.autopilotValidate(tabId).catch(() => null);
    if (!report) return null;
    setValidationReports((prev) => ({ ...prev, [tabId]: report }));
    // Boxes of a module left out of 填写范围 are the applicant's: listed for them, never fixed by 小欧.
    const excluded = new Set((tabStatusRef.current.get(tabId)?.details || []).filter((d) => d.source === "excluded" && d.id).map((d) => d.id));
    const seen = new Set<string>();
    const items: AgentCheckIssue[] = [];
    for (const item of report.items) {
      const key = `${item.id}:${item.label}:${item.message}`;
      if (seen.has(key)) continue;
      seen.add(key);
      items.push({
        id: item.id,
        label: item.label,
        message: item.message,
        kind: item.kind,
        repairable: !!item.repairable,
        outOfScope: excluded.has(item.id),
      });
    }
    return items;
  }, [bridge]);

  const persistApprovedDrafts = useCallback((items: { label: string; value: string; section?: string; rememberGlobally?: boolean }[], contextKey?: string) => {
    const url = currentUrlRef.current;
    if (!url || !items.length) return;
    void fetch("/api/desktop-browser/save-ai-draft", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        url,
        contextKey,
        positionId: liveRef.current.positionId || undefined,
        resumeVersionId: liveRef.current.resumeVersionId || undefined,
        items,
      }),
    }).catch(() => {});
  }, []);

  // 小欧's 「填进这一栏」: text already in that box is replaced only after asking (unless draft explicitly requests overwrite).
  const fillDraft = useCallback(async (draft: PageDraft) => {
    if (!bridge?.fillField) return false;
    try {
      let res = await bridge.fillField(draft.question, draft.answer, !!draft.overwrite, draft.section);
      if (res.needsConfirm) {
        if (!window.confirm("这一栏已经有内容了，用小欧写的替换掉吗？")) return false;
        res = await bridge.fillField(draft.question, draft.answer, true, draft.section);
      }
      if (!res.ok) { toast.error(res.reason || "没填进去，可以复制后自己粘贴"); return false; }
      persistApprovedDrafts([{ label: res.label || draft.question, value: draft.answer, section: res.section || draft.section, rememberGlobally: draft.rememberGlobally }], res.contextKey);
      toast.success(draft.rememberGlobally ? "已填入本页并记入全局记忆库（紫框标出）" : "已填进去（紫框标出），提交前再看一眼");
      return true;
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "没填进去");
      return false;
    }
  }, [bridge, persistApprovedDrafts]);

  const fillMultipleDrafts = useCallback(async (drafts: PageDraft[]): Promise<number[]> => {
    if (!drafts.length) return [];
    if (bridge?.fillFields) {
      // A fill still running on this tab renumbers the page's boxes: let it finish first.
      const tabId = activeIdRef.current;
      for (let waited = 0; tabId !== null && busyTabsRef.current.has(tabId) && waited < 30_000; waited += 300) await new Promise((resolve) => setTimeout(resolve, 300));
      try {
        // 填写范围 holds for 小欧 too: a module left unticked is never written into.
        const res = await bridge.fillFields(
          drafts.map((d) => ({
            label: d.question,
            value: d.answer,
            ...(d.section ? { section: d.section } : {}),
            ...(d.overwrite ? { overwrite: true } : {}),
          })),
          fillModules.length < ALL_FILL_MODULES.length ? { modules: fillModules } : undefined
        );
        const filledIndices: number[] = [];
        const savedItems: { label: string; value: string; section?: string; rememberGlobally?: boolean }[] = [];
        for (const item of res.filled) {
          const idx = drafts.findIndex((d, i) => !filledIndices.includes(i) && (d.question === item.label || d.answer === item.value));
          if (idx >= 0) filledIndices.push(idx);
          const matchedDraft = idx >= 0 ? drafts[idx] : undefined;
          savedItems.push({ ...item, rememberGlobally: matchedDraft?.rememberGlobally });
        }
        if (savedItems.length) persistApprovedDrafts(savedItems, res.contextKey);
        const rememberedCount = savedItems.filter((s) => s.rememberGlobally).length;
        if (filledIndices.length) {
          toast.success(rememberedCount ? `已填入 ${filledIndices.length} 栏并记住 ${rememberedCount} 条通用回答（紫框标出）` : `已填入 ${filledIndices.length} 栏（紫框标出）`);
        }
        if (res.skipped.length) toast.info(`${res.skipped.length} 栏跳过（已有内容或未找到），可点单条卡片单独处理`);
        return filledIndices;
      } catch (error) {
        toast.error(error instanceof Error ? error.message : "批量填写失败");
        return [];
      }
    }
    const indices: number[] = [];
    for (let i = 0; i < drafts.length; i++) {
      if (await fillDraft(drafts[i])) indices.push(i);
    }
    return indices;
  }, [bridge, fillDraft, persistApprovedDrafts, fillModules]);

  // 「接着问小欧」 from elsewhere opens 小欧 here, beside the page.
  useEffect(() => {
    const ask = (event: Event) => {
      const detail = (event as CustomEvent<string | { text?: unknown }>).detail;
      const text = typeof detail === "string" ? detail : detail?.text;
      openAgent(typeof text === "string" ? text : undefined);
    };
    window.addEventListener("xiaoou:ask", ask);
    return () => window.removeEventListener("xiaoou:ask", ask);
    // Registered once; openAgent only calls state setters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const mod = useModKey();
  const [passwordsOpen, setPasswordsOpen] = useState(false);
  const [keyMenuOpen, setKeyMenuOpen] = useState(false);
  const savedLogins = useSavedLogins(bridge);
  const activeLogin = tabsState.activeId === null ? null : savedLogins.states[tabsState.activeId] ?? null;
  const activeTab = tabsState.tabs.find((t) => t.id === tabsState.activeId) ?? null;
  const currentUrl = activeTab?.url && activeTab.url !== "about:blank" ? activeTab.url : null;
  // Back on the site of a job a 简历 was tailored for: offer that version for 一键填写,
  // so the tailored file is what gets uploaded (and then recorded with the 投递).
  const [skippedTailored, setSkippedTailored] = useState<string[]>([]);
  const activeTabId = tabsState.activeId;
  const activeTabLoading = !!activeTab?.loading;
  useEffect(() => {
    if (!bridge || !currentUrl || activeTabLoading) return;
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      try {
        const snapshot = await bridge.applicationSnapshot();
        if (cancelled || !snapshot?.url || snapshot.url !== currentUrl) return;
        const boundPos = positionId ? poolPositions.find((p) => p.id === positionId) : undefined;
        const siteMatch = matchKnownSite(knownSites, snapshot.url, snapshot.title || "");
        const recommendation = recommendSetupForPage({
          url: snapshot.url,
          pageText: snapshot.text,
          jdTitle: boundPos?.title || snapshot.jdPage?.title,
          jdText: boundPos?.jdText || snapshot.jdPage?.text,
          tailoredResumes,
          resumeVersions,
          profileVariants,
          currentResumeVersionId: resumeVersionId,
          currentVariantChoice: variantChoice,
        });
        const { warnings } = analyzeEligibilityAndQuota({
          profile: profileFacts || {},
          companyName: boundPos?.companyName || siteMatch?.companyName,
          applications: applications.map((a) => ({
            id: a.id,
            companyName: a.companyName,
            title: a.title || a.label,
            stage: a.stage || "进行中",
          })),
          position: boundPos,
          jdPage: snapshot.jdPage,
          pageText: snapshot.text,
        });
        if (!cancelled) setPageIntel({ url: snapshot.url, recommendation, warnings });
      } catch {
        // Non-critical pre-fill guidance; never block browsing.
      }
    }, 1200);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [bridge, activeTabId, currentUrl, activeTabLoading, positionId, poolPositions, knownSites, tailoredResumes, resumeVersions, profileVariants, resumeVersionId, variantChoice, profileFacts, applications]);

  const currentSite = currentUrl ? siteKey(currentUrl) : null;
  const tailoredHere = currentSite ? tailoredResumes.find((t) => t.site === currentSite && resumeVersions.some((r) => r.id === t.resumeVersionId)) : undefined;
  // 「只填所选模块」 used to stay on for every site afterwards: picking 获奖 once
  // on one portal left the next ones filling nothing (范围外 126 项). A narrowed
  // scope now lasts on its own site only; another site starts from 全部模块.
  const pageHost = hostOf(currentUrl);
  useEffect(() => {
    if (!pageHost || fillModules.length === ALL_FILL_MODULES.length) return;
    let chosenOn = "";
    try { chosenOn = localStorage.getItem(SCOPE_HOST_KEY) ?? ""; } catch { /* per-viewer preference */ }
    if (chosenOn === pageHost) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the page moves to another site
    setFillModules([...ALL_FILL_MODULES]);
    toast.info("换了网站，填写范围已恢复为全部模块");
    // Only when the site changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pageHost]);
  const draftContext = JSON.stringify([tabsState.activeId, currentUrl, positionId, resumeVersionId, variantChoice]);
  const pageDraftState = pageDraftStatus.context === draftContext ? pageDraftStatus.message : "网页填写草稿等待保存";
  // Overlays from elsewhere in the App (⌘K search, the 小欧 chat panel, any
  // dialog) would also end up hidden behind the page.
  const [appOverlay, setAppOverlay] = useState(false);
  const overlayOpen = captureOpen || portalOpen || markOpen || pendingListOpen || shotOpen || moreOpen || fillMenuOpen || omniboxOpen || keyMenuOpen || passwordsOpen || appOverlay;
  const linkedVariant = profileVariants.find((v) => v.resumeVersionId && v.resumeVersionId === resumeVersionId);
  // Every company whose site is known: applied-to ones, 企业名录 careers pages
  // and candidate-pool job pages — so an address alone can name the employer.
  const identitySites = useMemo(() => [
    ...knownSites.map((site) => ({ companyName: site.companyName, keys: site.keys })),
    ...quickLinks.companies.map((company) => ({ companyName: company.name, keys: [siteKey(company.url)].filter((key): key is string => !!key) })),
    ...poolPositions.map((position) => ({ companyName: position.companyName, keys: [siteKey(position.jdUrl)].filter((key): key is string => !!key) })),
  ].filter((site) => site.keys.length > 0), [knownSites, quickLinks.companies, poolPositions]);
  const variantLabel = variantChoice === "" ? `跟随简历（${linkedVariant ? linkedVariant.name : "默认资料"}）` : variantChoice === "default" ? "默认资料" : profileVariants.find((v) => v.id === variantChoice)?.name ?? "默认资料";
  const scopeLabel = fillModules.length === ALL_FILL_MODULES.length ? "全部模块" : fillModules.length === 0 ? "未选择" : fillModules.length === 1 ? FILL_MODULES.find(({ id }) => id === fillModules[0])?.label : `${fillModules.length} 个模块`;
  const resumeName = resumeVersionId ? resumeVersions.find((r) => r.id === resumeVersionId)?.name ?? "简历" : "不用简历";

  function setExpanded(next: boolean) {
    setFullWindowOverride(next);
    writePreference("careerplatform.browser.expanded", next ? "1" : "0");
  }
  function setAutoHeight(next: boolean) {
    setHeightOverride(next);
    writePreference("careerplatform.browser.autoHeight", next ? "1" : "0");
  }
  function setListsPanel(next: boolean) {
    setListsOverride(next);
    writePreference("careerplatform.browser.listsPanel", next ? "1" : "0");
  }
  // One side panel at a time, like Chrome's — switching to 助手 or 小欧 does NOT overwrite
  // the user's 清单 preference so batch applying stays seamless.
  function openLists() {
    setAgentOpen(false);
    setPanelOverride(false);
    writePreference("careerplatform.browser.sidePanel", "0");
    setListsPanel(true);
  }
  function openPanel(tab?: AssistantTab) {
    if (tab) setAssistantTab(tab);
    setAgentOpen(false);
    setPanelOverride(true);
    writePreference("careerplatform.browser.sidePanel", "1");
  }
  function closePanel() {
    setPanelOverride(false);
    writePreference("careerplatform.browser.sidePanel", "0");
  }
  function closeAllSidePanels() {
    setAgentOpen(false);
    setPanelOverride(false);
    writePreference("careerplatform.browser.sidePanel", "0");
    setListsOverride(false);
  }
  const unfilledCursorRef = useRef(0);
  // 小欧 in the side panel (like Gemini in Chrome): one panel at a time.
  function openAgent(text?: string, sendNow = false) {
    setPanelOverride(false);
    setAgentOpen(true);
    if (text) {
      setAgentAsk(text);
      setAgentAskSend(sendNow || text === ONE_CLICK_ASK);
    }
  }
  const activeAutopilotState = tabsState.activeId != null ? autopilotStates[tabsState.activeId] ?? null : null;
  const activeAutopilotProgress = (() => {
    const ap = activeAutopilotState;
    if (!ap || !ap.running) return null;
    const phaseLabels: Record<string, string> = {
      inspecting: "正在分析页面结构",
      navigating: "正在进入网申表单",
      filling: "正在智能填表",
      healing: "正在自愈校验问题",
      advancing: "正在前往下一步",
    };
    const stepPart = ap.stepInfo
      ? `步骤 ${ap.stepInfo.current}/${ap.stepInfo.total}`
      : ap.stepCount > 0
        ? `第 ${ap.stepCount + 1} 步`
        : "";
    const lastLog = ap.logs?.[ap.logs.length - 1]?.message;
    const phasePart = phaseLabels[ap.phase] || "领航运行中";
    return [stepPart, lastLog || phasePart].filter(Boolean).join(" · ");
  })();
  const activeValidationReport = tabsState.activeId != null
    ? (validationReports[tabsState.activeId] ?? activeAutopilotState?.validationReport ?? null)
    : null;
  const requestBoundsSync = useCallback(() => {
    requestAnimationFrame(() => syncBoundsRef.current());
  }, []);
  const unfilledTargetIds = useMemo(() => {
    const req = status?.summary?.unfilledRequiredIds || [];
    if (req.length) return req;
    return status?.summary?.unfilledIds || [];
  }, [status]);
  const handleLocateUnfilled = useCallback(async () => {
    if (!bridge || !unfilledTargetIds.length) return;
    const idx = unfilledCursorRef.current % unfilledTargetIds.length;
    unfilledCursorRef.current = idx + 1;
    const focusId = unfilledTargetIds[idx];
    if (bridge.locateUnfilled) {
      await bridge.locateUnfilled(unfilledTargetIds, focusId).catch(() => {});
    } else {
      await bridge.focusField(focusId).catch(() => {});
    }
  }, [bridge, unfilledTargetIds]);
  const handleValidatePage = useCallback(async (targetTabId?: number) => {
    if (!bridge?.autopilotValidate || validatingTab) return;
    const id = targetTabId ?? activeIdRef.current;
    if (id == null) return;
    setValidatingTab(true);
    try {
      const report = await bridge.autopilotValidate(id);
      if (report) {
        setValidationReports((prev) => ({ ...prev, [id]: report }));
        setLocateCursor((cur) => (cur?.tabId === id ? null : cur));
      }
    } catch {
      // Passive re-check failure shouldn't interrupt editing.
    } finally {
      setValidatingTab(false);
    }
  }, [bridge, validatingTab]);
  const handleRepairValidation = useCallback(async (targetTabId?: number) => {
    if (!bridge?.autopilotRepair || repairingTab) return;
    const id = targetTabId ?? activeIdRef.current;
    if (id == null) return;
    setRepairingTab(true);
    try {
      const res = await bridge.autopilotRepair({
        tabId: id,
        resumeVersionId: liveRef.current.resumeVersionId || undefined,
        variantId: liveRef.current.variantChoice && liveRef.current.variantChoice !== "default" ? liveRef.current.variantChoice : undefined,
        positionId: liveRef.current.positionId || undefined,
      });
      if (!res) return;
      if (res.report) {
        setValidationReports((prev) => ({ ...prev, [id]: res.report }));
      }
      if (res.state) {
        setAutopilotStates((prev) => ({ ...prev, [id]: res.state! }));
      }
      setLocateCursor((cur) => (cur?.tabId === id ? null : cur));
      if (!res.ok) {
        toast.warning(res.message);
      } else if (res.repaired > 0 && res.remaining === 0) {
        toast.success(res.message);
      } else {
        toast.info(res.message);
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "校验自愈修复失败");
    } finally {
      setRepairingTab(false);
    }
  }, [bridge, repairingTab]);
  const handleLocateIssue = useCallback(async (focusId?: string) => {
    const id = activeIdRef.current;
    if (!bridge || id == null) return;
    if (bridge.autopilotLocate && ((activeValidationReport?.total ?? 0) > 0 || !!focusId)) {
      setLocatingTab(true);
      try {
        const nextIndex = focusId
          ? undefined
          : locateCursor && locateCursor.tabId === id
            ? locateCursor.index + 1
            : 0;
        const res = await bridge.autopilotLocate({ tabId: id, index: nextIndex, focusId });
        if (res.total > 0) {
          setLocateCursor({ tabId: id, index: res.index, total: res.total });
          if (!res.focused) {
            toast.info(`未能自动聚焦「${res.targetLabel || "该字段"}」，可能已折叠或切页`);
          }
          return;
        }
      } catch {
        // Fallback to locateUnfilled below.
      } finally {
        setLocatingTab(false);
      }
    }
    await handleLocateUnfilled();
  }, [bridge, activeValidationReport, locateCursor, handleLocateUnfilled]);
  function handleAskXiaoouFillRemaining() {
    const manualItems = (status?.details || []).filter((d) => d.source === "manual" && !/身份证|敏感|他人信息|隐私|同意|协议|需本人/.test(d.state || ""));
    const labels = manualItems.slice(0, 12).map((d) => d.label).filter(Boolean);
    const prompt = labels.length
      ? `请帮我把当前网申页剩下的未填项补齐（尤其是：${labels.join("、")}）。请严格只根据我的真实简历与网申资料填写，不要编造不存在的信息；有可选项的请严格匹配页面选项，生成「填进这一栏」卡片让我一键填入本页。`
      : "请查看当前网申页剩余的未填项和校验报错，严格基于我的真实简历与网申资料生成「填进这一栏」卡片，帮我一键补齐剩余内容（没有依据的字段直接说明留给我手填，不要编造）。";
    openAgent(prompt);
  }
  function setAutoRecordSubmitted(next: boolean) {
    setAutoRecordOverride(next);
    writePreference("careerplatform.browser.autoRecordSubmitted", next ? "1" : "0");
  }
  function setAgreeTerms(next: boolean) {
    setAgreeOverride(next);
    writePreference("careerplatform.browser.agreeTerms", next ? "1" : "0");
  }
  function setExpandBlocks(next: boolean) {
    setExpandOverride(next);
    writePreference("careerplatform.browser.expandBlocks.v2", next ? "1" : "0");
  }
  function setSaveBlocks(next: boolean) {
    setSaveBlocksOverride(next);
    writePreference("careerplatform.browser.saveBlocks", next ? "1" : "0");
  }
  function setAutoRememberAnswers(next: boolean) {
    setRememberOverride(next);
    writePreference("careerplatform.browser.autoRememberAnswers", next ? "1" : "0");
  }

  const loadHistory = useCallback(() => {
    window.desktopBridge?.history().then(setHistory).catch(() => {});
  }, []);

  useEffect(() => {
    if (!bridge) return;
    const syncBindings = (tabs: DesktopBridgeTab[]) => {
      setJobBindings((prev) => {
        let next: Record<number, string> | null = null;
        for (const t of tabs) {
          const bound = t.positionId || t.batchMeta?.positionId;
          if (bound && prev[t.id] !== bound) {
            if (!next) next = { ...prev };
            next[t.id] = bound;
          }
        }
        return next ?? prev;
      });
    };
    const restoreTabStatus = (state: DesktopBridgeTabsState): DesktopBridgeAutofillStatus | null => {
      if (state.activeId === null) return null;
      const cached = tabStatusRef.current.get(state.activeId);
      if (cached) return cached;
      const active = state.tabs.find((t) => t.id === state.activeId);
      if (active?.lastStatus) {
        tabStatusRef.current.set(state.activeId, active.lastStatus);
        return active.lastStatus;
      }
      const fs = active?.fillState;
      if (fs && fs.status !== "idle" && fs.message) {
        return {
          tabId: active.id,
          phase: fs.status === "error" ? "error" : ["queued", "loading", "filling"].includes(fs.status) ? "scanning" : "done",
          message: fs.message,
          summary: fs.status === "ready" || fs.status === "recorded"
            ? { filled: fs.filled, manual: fs.manual, deliberate: fs.deliberate, preserved: 0, excluded: 0, uploaded: fs.uploaded, uploadedAttachments: fs.uploadedNames }
            : undefined,
        };
      }
      return null;
    };
    const offTabs = bridge.onTabs((state) => {
      syncBindings(state.tabs);
      // Prune closed tabs from listTabMap.
      const aliveIds = new Set(state.tabs.map((t) => t.id));
      setListTabMap((prev) => {
        const keys = Object.keys(prev);
        if (keys.every((k) => aliveIds.has(Number(k)))) return prev;
        const next: Record<number, string> = {};
        for (const k of keys) {
          const id = Number(k);
          if (aliveIds.has(id)) next[id] = prev[id];
        }
        return next;
      });
      if (state.activeId !== activeIdRef.current) {
        activeIdRef.current = state.activeId;
        setStatus(restoreTabStatus(state));
        setAutofilling(state.activeId !== null && busyTabsRef.current.has(state.activeId));
        setLocateCursor(null);
        if (state.activeId !== null && bridge.autopilotState) {
          const nextTabId = state.activeId;
          void bridge.autopilotState(nextTabId).then((ap) => {
            if (!ap) return;
            setAutopilotStates((prev) => ({ ...prev, [nextTabId]: ap }));
            if (ap.validationReport) {
              setValidationReports((prev) => ({ ...prev, [nextTabId]: ap.validationReport! }));
            }
          }).catch(() => {});
        }
      } else if (state.activeId !== null && !busyTabsRef.current.has(state.activeId)) {
        const cur = state.tabs.find((t) => t.id === state.activeId);
        if (cur?.lastStatus && (!tabStatusRef.current.has(state.activeId))) {
          tabStatusRef.current.set(state.activeId, cur.lastStatus);
          setStatus(cur.lastStatus);
        }
      }
      setTabsState(state);
    });
    const offStatus = bridge.onAutofillStatus((incoming) => {
      const tabId = incoming.tabId ?? activeIdRef.current;
      const previous = tabId === null ? null : tabStatusRef.current.get(tabId);
      const s = (incoming.phase === "scanning" || incoming.phase === "ai") && previous?.plan ? { ...incoming, plan: previous.plan } : incoming;
      if (tabId !== null && (s.phase === "done" || s.phase === "error" || s.phase === "preview")) {
        const waiter = fillWaitersRef.current.get(tabId);
        if (waiter) { fillWaitersRef.current.delete(tabId); waiter(s); }
      }
      if (tabId !== null) {
        tabStatusRef.current.set(tabId, s);
        if (s.phase === "done" || s.phase === "error" || s.phase === "preview") busyTabsRef.current.delete(tabId);
        else busyTabsRef.current.add(tabId);
      }
      if (tabId === activeIdRef.current) {
        setStatus(s);
        setAutofilling(s.phase !== "done" && s.phase !== "error" && s.phase !== "preview");
        if (s.phase === "preview") {
          setAssistantTab("preview");
          setPanelOverride(true);
        } else if (
          s.phase === "done" &&
          tabId !== null &&
          bridge.autopilotValidate &&
          ((s.summary?.preflight?.validationErrors ?? 0) > 0 || (s.summary?.preflight?.requiredMissing ?? 0) > 0)
        ) {
          // Quietly classify repairable vs manual issues without stealing focus or opening popups.
          void bridge.autopilotValidate(tabId).then((report) => {
            if (report) setValidationReports((prev) => ({ ...prev, [tabId]: report }));
          }).catch(() => {});
        } else if (
          s.phase === "done" &&
          tabId !== null &&
          (s.summary?.preflight?.validationErrors ?? 0) === 0 &&
          (s.summary?.preflight?.requiredMissing ?? 0) === 0
        ) {
          setValidationReports((prev) => {
            if (!prev[tabId]) return prev;
            const next = { ...prev };
            delete next[tabId];
            return next;
          });
        }
      }
    });
    const offShortcut = bridge.onShortcut(({ action, tabId }) => {
      if (action === "new-tab") void bridge.newTab();
      else if (action === "close-tab") shortcutActionsRef.current.closeTabGuarded(tabId);
      else if (action === "reopen-closed-tab") void bridge.tabReopenClosed?.();
      else if (action === "batch-next-ready") shortcutActionsRef.current.nextReady();
      else if (action === "focus-address") addressRef.current?.focus();
      else if (action === "autofill") shortcutActionsRef.current.triggerAutofill();
      else if (action === "toggle-assistant") shortcutActionsRef.current.toggleAssistant();
      else if (action === "find") {
        setFindOpen(true);
        setTimeout(() => findRef.current?.select(), 50);
      }
    });
    const offDownload = bridge.onDownload((d) => {
      if (d.state === "completed") {
        toast.success(`已下载 ${d.filename} 到「下载」文件夹`, {
          action: { label: "打开位置", onClick: () => bridge.showDownload(d.path) },
        });
      } else {
        toast.error(`下载 ${d.filename} 失败`);
      }
    });
    const offFind = bridge.onFindResult((r) => setFindResult({ active: r.active, total: r.total }));
    const offProblem = bridge.onPageProblem?.((problem) => setPageProblem((current) => problem.kind ? problem : current?.tabId === problem.tabId ? null : current));
    const offOtp = bridge.onOtpState?.(({ tabId, state }) => {
      setOtpPrompt((current) => (state?.visible ? { tabId, emailLikely: state.emailLikely, otpKind: state.otpKind } : current?.tabId === tabId ? null : current));
    });
    const offAutopilot = bridge.onAutopilotState?.((ap) => {
      autopilotStatesRef.current = { ...autopilotStatesRef.current, [ap.tabId]: ap };
      setAutopilotStates((prev) => ({ ...prev, [ap.tabId]: ap }));
      if (!ap.running) {
        const waiter = autopilotWaitersRef.current.get(ap.tabId);
        if (waiter) { autopilotWaitersRef.current.delete(ap.tabId); waiter(ap); }
      }
      if (ap.validationReport !== undefined) {
        setValidationReports((prev) => {
          if (!ap.validationReport) {
            if (!prev[ap.tabId]) return prev;
            const next = { ...prev };
            delete next[ap.tabId];
            return next;
          }
          return { ...prev, [ap.tabId]: ap.validationReport };
        });
      }
      if (ap.tabId === activeIdRef.current && ap.phase !== "idle" && ap.phase !== "stopped") {
        setAutopilotOpen(true);
      }
    });
    const offInspector = bridge.onInspectorAction?.((evt) => {
      if (evt.tabId !== activeIdRef.current) return;
      if (evt.action === "undo-field") {
        if (evt.undone) toast.success(`已撤回「${evt.label || "该字段"}」`);
        else toast.info(`未能撤回「${evt.label || "该字段"}」`);
        return;
      }
      if (evt.action === "ask-xiaoou") {
        const prompt = `网申页面上的「${evt.label || "这个字段"}」${evt.value ? `（当前内容：「${evt.value.slice(0, 120)}」）` : ""}应该怎么填更合适？请结合我的简历给出直接可填入的建议。`;
        openAgent(prompt);
        return;
      }
      if (evt.action === "remember-field") {
        const live = liveRef.current;
        const trimmedValue = typeof evt.value === "string" ? evt.value.trim() : "";
        if (trimmedValue) {
          const pageUrl = evt.pageUrl || currentUrlRef.current || "";
          const host = hostOf(pageUrl) || "";
          const crossSite = !!evt.crossSite;
          void fetch("/api/desktop-browser/remember-field", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              label: evt.label || "字段",
              value: trimmedValue,
              mappingKey: evt.mappingKey || "",
              fieldId: evt.fieldId || "",
              host,
              pageUrl,
              contextKey: live.positionId ? `job:v1:${live.positionId}` : undefined,
              crossSite,
            }),
          })
            .then(async (res) => {
              const body = await res.json().catch(() => ({}));
              if (!res.ok) throw new Error(body.error || "记住字段失败");
              const preview = trimmedValue.length > 24 ? `${trimmedValue.slice(0, 24)}…` : trimmedValue;
              toast.success(`已记住「${evt.label || "该字段"}」= ${preview}（${crossSite ? "跨站通用" : "当前网站"}）`);
              setPendingRefreshToken((n) => n + 1);
              void fetch("/api/desktop-browser/pending-changes", { cache: "no-store" })
                .then((r) => (r.ok ? r.json() : null))
                .then((d: { total?: number } | null) => {
                  if (typeof d?.total === "number") setPendingChangeCount(d.total);
                })
                .catch(() => {});
            })
            .catch((err) => {
              toast.error(err instanceof Error ? err.message : "记住字段失败");
            });
          return;
        }
        void bridge
          .saveCorrections(live.resumeVersionId || undefined, true, live.positionId || undefined, live.variantChoice || undefined, true, { flushImmediately: true })
          .then((res) => {
            if ((res?.saved || 0) > 0 || (res?.handTyped || 0) > 0 || (res?.pending || 0) > 0) {
              toast.success(`已记住「${evt.label || "该字段"}」的新内容，后续网申自动复用`);
              if (typeof res?.pendingTotal === "number") setPendingChangeCount(res.pendingTotal);
              setPendingRefreshToken((n) => n + 1);
            } else {
              toast.info(`请先在网页上修改「${evt.label || "该字段"}」后再点击「修正并记住」`);
            }
          })
          .catch(() => toast.error("保存字段修改失败"));
      }
    });
    const offForm = bridge.onFormDetected((payload) => {
      const live = liveRef.current;
      if (live.autofilling || payload.tabId !== activeIdRef.current) return;
      // Never auto-fill on page load: show a lightweight prompt and wait for user click.
      setDetected(payload);
    });
    const offSubmitted = bridge.onApplicationSubmitted((payload) => {
      if (recordingTabs.current.has(payload.tabId)) return;
      setSubmitted(payload);
      setSubmittedDuplicate(false);
      setSubmittedRecognition({ tabId: payload.tabId, url: payload.url, result: null });
    });
    bridge.getTabs().then(async (state) => {
      activeIdRef.current = state.activeId;
      syncBindings(state.tabs);
      setTabsState(state);
      const restored = restoreTabStatus(state);
      if (restored) setStatus(restored);
      if (state.activeId !== null && bridge.autopilotState) {
        const initialActiveId = state.activeId;
        void bridge.autopilotState(initialActiveId).then((ap) => {
          if (!ap) return;
          setAutopilotStates((prev) => ({ ...prev, [initialActiveId]: ap }));
          if (ap.validationReport) {
            setValidationReports((prev) => ({ ...prev, [initialActiveId]: ap.validationReport! }));
          }
        }).catch(() => {});
      }
      void bridge.getSavedBatchQueue?.().then((items) => {
        if (Array.isArray(items) && items.length > 0) setSavedBatchCount(items.length);
      }).catch(() => {});
      void bridge.getLastSession?.().then((items) => {
        if (Array.isArray(items) && items.length > 0) setLastSessionTabs(items);
      }).catch(() => {});
      if (initialUrl) {
        if (bridge.openUrl) {
          const opened = await bridge.openUrl(initialUrl, {
            positionId: initialPositionId || undefined,
            resumeVersionId: initialResumeVersionId || undefined,
            variantId: initialVariantId || undefined,
          });
          if (opened?.tabId) {
            if (initialListsOpen) {
              setListTabMap((prev) => ({ ...prev, [opened.tabId]: initialUrl }));
            }
            if (initialPositionId) {
              setJobBindings((bindings) => ({ ...bindings, [opened.tabId]: initialPositionId }));
            }
          }
          return;
        }
        const norm = (u: string | null | undefined) => (u || "").trim().replace(/\/$/, "");
        const target = norm(initialUrl);
        const existing = state.tabs.find((t) => norm(t.url) === target || norm(t.initialUrl) === target);
        if (existing) {
          if (existing.id !== state.activeId) await bridge.switchTab(existing.id);
          if (initialListsOpen) {
            setListTabMap((prev) => ({ ...prev, [existing.id]: initialUrl }));
          }
          if (initialPositionId) {
            setJobBindings((bindings) => ({ ...bindings, [existing.id]: initialPositionId }));
            void bridge.bindPosition?.(initialPositionId, existing.id);
          }
          return;
        }
        const active = state.tabs.find((t) => t.id === state.activeId);
        if (!active || !active.url || active.url === "about:blank") {
          await bridge.navigate(initialUrl);
          if (state.activeId !== null) {
            if (initialListsOpen) {
              setListTabMap((prev) => ({ ...prev, [state.activeId!]: initialUrl }));
            }
            if (initialPositionId) {
              setJobBindings((bindings) => ({ ...bindings, [state.activeId!]: initialPositionId }));
              void bridge.bindPosition?.(initialPositionId, state.activeId);
            }
          }
        } else {
          const newId = await bridge.newTab(initialUrl);
          if (newId) {
            if (initialListsOpen) {
              setListTabMap((prev) => ({ ...prev, [newId]: initialUrl }));
            }
            if (initialPositionId) {
              setJobBindings((bindings) => ({ ...bindings, [newId]: initialPositionId }));
              void bridge.bindPosition?.(initialPositionId, newId);
            }
          }
        }
        return;
      }
      if (state.activeId !== null && initialPositionId) {
        setJobBindings((bindings) => ({ ...bindings, [state.activeId!]: initialPositionId }));
        void bridge.bindPosition?.(initialPositionId, state.activeId);
      }
    }).catch(() => {});
    bridge.history().then(setHistory).catch(() => {});
    return () => {
      offTabs();
      offStatus();
      offShortcut();
      offDownload();
      offFind();
      offProblem?.();
      offForm();
      offSubmitted();
      offOtp?.();
      offAutopilot?.();
      offInspector?.();
    };
    // Only wire this up once per mount — re-running on every initialUrl
    // change would re-navigate away from wherever the user has since clicked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bridge]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch("/api/desktop-browser/pending-changes", { cache: "no-store", signal: controller.signal })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { total?: number } | null) => {
        if (typeof data?.total === "number") setPendingChangeCount(data.total);
      })
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const lastInitialUrlRef = useRef<string | undefined>(initialUrl);
  useEffect(() => {
    if (!bridge || tabsState.activeId == null) return;
    const tabId = tabsState.activeId;
    let cancelled = false;
    void Promise.resolve(bridge.otpState?.(tabId))
      .then((st) => {
        if (cancelled) return;
        setOtpChoices([]);
        setOtpPrompt(st?.visible ? { tabId, emailLikely: st.emailLikely, otpKind: st.otpKind } : null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [bridge, tabsState.activeId, currentUrl]);
  useEffect(() => {
    if (!bridge || !initialUrl || initialUrl === lastInitialUrlRef.current) return;
    lastInitialUrlRef.current = initialUrl;
    if (bridge.openUrl) {
      void bridge.openUrl(initialUrl, {
        positionId: initialPositionId || undefined,
        resumeVersionId: initialResumeVersionId || undefined,
        variantId: initialVariantId || undefined,
      }).then((opened) => {
        if (opened?.tabId) {
          if (initialListsOpen) {
            setListTabMap((prev) => ({ ...prev, [opened.tabId]: initialUrl }));
          }
          if (initialPositionId) {
            setJobBindings((bindings) => ({ ...bindings, [opened.tabId]: initialPositionId }));
          }
        }
      }).catch(() => {});
    }
  }, [bridge, initialUrl, initialPositionId, initialResumeVersionId, initialVariantId, initialListsOpen]);

  useEffect(() => {
    let frame = 0;
    const check = () => {
      frame = 0;
      // Select popups too: one left open under the page is invisible, and its
      // dismiss layer keeps the tabs and toolbar from taking a click.
      const open = Array.from(document.querySelectorAll('[role="dialog"], [role="alertdialog"], [role="menu"], [data-slot="select-content"]')).some((el) => {
        const rect = el.getBoundingClientRect();
        return rect.width > 0 && rect.height > 0 && getComputedStyle(el).visibility !== "hidden";
      });
      setAppOverlay(open);
    };
    const observer = new MutationObserver(() => { if (!frame) frame = requestAnimationFrame(check); });
    observer.observe(document.body, { childList: true, subtree: true });
    check();
    return () => {
      observer.disconnect();
      if (frame) cancelAnimationFrame(frame);
    };
  }, []);

  // Toasts can't go behind the page (it's drawn over the App) and mustn't sit on
  // the tabs and address bar either (they used to, top-center, for 8–12 s at a
  // time, and hovering one to reach the address bar kept it there). They go to
  // the App's sidebar beside the browser, else the side panel, else a slim
  // click-through line over the right end of the tab row.
  useEffect(() => {
    const root = rootRef.current;
    // Rendered only once the desktop bridge is there (not in the first, hydrating render).
    if (!bridge || !root) return;
    let lastKey = "";
    const sync = () => {
      const rect = (el: Element | null | undefined) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return r.width > 0 && r.height > 0 ? r : null;
      };
      const sidePanel = Array.from(root.querySelectorAll("[data-browser-side-panel]"))
        .map((el) => rect(el))
        .filter((r): r is DOMRect => !!r)
        .sort((a, b) => b.width - a.width)[0] ?? null;
      const slot = pickBrowserToastSlot({
        viewport: { width: window.innerWidth, height: window.innerHeight },
        root: rect(root),
        sidebar: rect(document.querySelector("aside.app-sidebar")),
        sidePanel,
        header: rect(chromeRef.current),
      });
      const key = toastSlotKey(slot);
      if (key === lastKey) return;
      lastKey = key;
      setToasterPosition(slot);
    };
    const observer = new ResizeObserver(sync);
    observer.observe(root);
    if (panelRef.current) observer.observe(panelRef.current);
    if (chromeRef.current) observer.observe(chromeRef.current);
    // The App sidebar collapsing/expanding and full-window mode move things without resizing the page box.
    const timer = window.setInterval(sync, 600);
    window.addEventListener("resize", sync);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("resize", sync);
      setToasterPosition(null);
    };
  }, [bridge]);

  useEffect(() => {
    if (!bridge || !submittedRecognition || submittedRecognition.result || submittedRecognition.tabId !== tabsState.activeId) return;
    const controller = new AbortController();
    const { tabId, url } = submittedRecognition;
    void bridge.applicationSnapshot()
      .then(async (snapshot) => {
        if (!snapshot) return null;
        const result = await recognizeApplication({ ...snapshot, positionId: snapshot.positionId || jobBindings[tabId] || undefined }, poolPositions, identitySites, controller.signal);
        const resume = await guessResumeUsed({
          uploads: snapshot.uploads,
          fillResumeId: snapshot.resumeVersionId ?? null,
          positionId: result.positionId ?? null,
          companyName: result.companyName,
          title: result.title,
          urls: [...(snapshot.history ?? []).map((entry) => entry.url), snapshot.url],
        }).catch(() => null);
        const poolPos = result.positionId ? poolPositions.find((p) => p.id === result.positionId) : undefined;
        const recruitmentType = resolveRecruitmentType({
          explicit: poolPos?.recruitmentType ?? undefined,
          title: poolPos?.title ?? result.title,
          jdText: poolPos?.jdText ?? snapshot.jdPage?.text,
          url: snapshot.jdPage?.url || snapshot.url,
          source: sourceFromUrl(snapshot.url),
          companyName: poolPos?.companyName ?? result.companyName,
        });
        return { result, resume, sentAt: snapshot.lastSendAt ?? null, recruitmentType };
      })
      .catch(() => null)
      .then((found) => {
        if (controller.signal.aborted) return;
        // Settled either way, so the bar stops saying "正在识别" when nothing came of it.
        const settled: Recognition = found?.result ?? { companyName: "", title: "", evidence: [], usedAi: false };
        const detectedTrack: RecruitmentType = found?.recruitmentType ?? resolveRecruitmentType({ title: settled.title, url, source: sourceFromUrl(url), companyName: settled.companyName });
        setSubmittedRecognition((current) => (current && current.tabId === tabId && current.url === url ? { ...current, result: settled, resume: found?.resume ?? null, recruitmentType: detectedTrack } : current));
        // Recorded on its own only when all is clear: a real send a moment ago, the
        // job known, the resume not in doubt. Otherwise the bar asks. 撤销 is one click.
        const resumeUnsure = !!found?.resume && !found.resume.resumeVersionId && !!found.resume.reason;
        if (autoRecord && found?.sentAt && Date.now() - found.sentAt < 5 * 60000 && settled.companyName && settled.title && !resumeUnsure) {
          void recordSubmittedRef.current?.(settled, found.resume, true, detectedTrack);
        }
      });
    return () => controller.abort();
  }, [bridge, submittedRecognition, tabsState.activeId, poolPositions, identitySites, jobBindings, autoRecord]);

  // A still of the page, taken whenever the pointer comes up to the browser
  // controls, so a menu opened next has a current picture to stand on.
  const [frozen, setFrozen] = useState<{ tabId: number; url: string; src: string } | null>(null);
  const frozenRef = useRef<{ tabId: number; url: string; at: number } | null>(null);
  const framingRef = useRef(false);
  const currentUrlRef = useRef(currentUrl);
  useEffect(() => { currentUrlRef.current = currentUrl; }, [currentUrl]);
  const captureFrame = useCallback(async () => {
    const tabId = activeIdRef.current;
    const url = currentUrlRef.current;
    if (!bridge || tabId === null || !url || framingRef.current) return;
    framingRef.current = true;
    try {
      const src = await bridge.previewFrame();
      if (src) {
        frozenRef.current = { tabId, url, at: Date.now() };
        setFrozen({ tabId, url, src });
      }
    } catch {
      // Without a still the placeholder text shows instead.
    } finally {
      framingRef.current = false;
    }
  }, [bridge]);
  const refreshFrame = useCallback(() => {
    const last = frozenRef.current;
    if (last && last.tabId === activeIdRef.current && last.url === currentUrlRef.current && Date.now() - last.at < 1200) return;
    void captureFrame();
  }, [captureFrame]);

  useEffect(() => {
    if (!bridge || !panelRef.current) return;
    const el = panelRef.current;
    if (overlayOpen) {
      // The page goes aside at once (the cleanup below already did, coming
      // from an open page) and the still taken as the pointer came up to the
      // controls stands in for it. A capture now would find the page gone.
      void bridge.setBounds(null);
      return;
    }
    let lastKey = "";
    const report = (force = false) => {
      const chromeRect = chromeRef.current?.getBoundingClientRect();
      if (chromeRect) {
        const nextDrawerCap = computeMaxChromeDrawerHeight(window.innerHeight, chromeRect.bottom - chromeRect.top);
        setMaxDrawerHeight((prev) => (Math.abs(prev - nextDrawerCap) >= 8 ? nextDrawerCap : prev));
      }
      const bounds = computeBrowserViewBounds(
        el.getBoundingClientRect(),
        chromeRect,
        { width: window.innerWidth, height: window.innerHeight }
      );
      const key = boundsKey(bounds);
      if (!force && key === lastKey) return;
      lastKey = key;
      void bridge.setBounds(bounds);
    };
    syncBoundsRef.current = () => report(false);
    const onLayout = () => report();
    report(true);
    // A bar showing up above the page (领航, 查找, an infobar) moves the page
    // box without resizing it in 自定义高度, and the native page used to stay
    // where it was — on top of that bar. Watch the controls' box too, and look
    // a few times a second for anything else that moves the page box.
    const observer = new ResizeObserver(onLayout);
    observer.observe(el);
    if (chromeRef.current) observer.observe(chromeRef.current);
    if (rootRef.current) observer.observe(rootRef.current);
    let ticks = 0;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      ticks += 1;
      // Now and then say it again even unchanged, in case the main process dropped it.
      report(ticks % 10 === 0);
    }, 400);
    window.addEventListener("resize", onLayout);
    window.addEventListener("scroll", onLayout, true);
    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      window.removeEventListener("resize", onLayout);
      window.removeEventListener("scroll", onLayout, true);
      void bridge.setBounds(null);
    };
  }, [bridge, overlayOpen]);

  useEffect(() => {
    if (!expanded) return;
    const main = panelRef.current?.closest("main") as HTMLElement | null;
    const previousZ = main?.style.zIndex ?? "";
    const previousOverflow = document.body.style.overflow;
    if (main) main.style.zIndex = "45";
    document.body.style.overflow = "hidden";
    return () => {
      if (main) main.style.zIndex = previousZ;
      document.body.style.overflow = previousOverflow;
    };
  }, [expanded]);

  const undoLearned = useCallback(async (items: { id: string; label: string }[]) => {
    learnedRef.current = { url: learnedRef.current.url, items: [] };
    try {
      const res = await fetch("/api/desktop-browser/undo-learned", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ids: items.map((item) => item.id) }) });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error || "撤销失败");
      toast.info(body.kept ? `已撤销 ${body.undone} 项；${body.kept} 项之后在网申资料里改过，保留了` : `已撤销，网申资料恢复原样`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "撤销失败");
    }
  }, []);

  const announceLearned = useCallback((items: { id: string; label: string }[], url: string) => {
    const earlier = learnedRef.current.url === url ? learnedRef.current.items : [];
    const all = [...earlier.filter((item) => !items.some((next) => next.id === item.id)), ...items];
    learnedRef.current = { url, items: all };
    const names = all.map((item) => item.label);
    toast.success(`已记进网申资料：${names.slice(0, 4).join("、")}${names.length > 4 ? ` 等 ${names.length} 项` : ""}`, {
      id: "profile-learned",
      description: "你在网页上手填的，网申资料里原本空着；下次网申会自动填。",
      duration: 12000,
      action: { label: "撤销", onClick: () => void undoLearned(all) },
    });
  }, [undoLearned]);

  useEffect(() => {
    if (!bridge || !currentUrl || autofilling || savingCorrections) return;
    const timer = window.setInterval(async () => {
      if (autoSavingRef.current) return;
      autoSavingRef.current = true;
      try {
        const { pending = 0, pendingTotal, draftSaved, learned } = await bridge.saveCorrections(resumeVersionId || undefined, true, positionId || undefined, variantChoice, autoRemember);
        if (pendingTotal !== undefined) setPendingChangeCount(pendingTotal);
        if (pending > 0) setPendingRefreshToken((t) => t + 1);
        if (learned?.length) announceLearned(learned, currentUrl);
        if (draftSaved) setPageDraftStatus({ context: draftContext, message: `${new Date().toLocaleTimeString("zh-CN")} 扫描的网页内容已保存到 App` });
        autoSaveErrorRef.current = false;
      } catch {
        setPageDraftStatus({ context: draftContext, message: "网页草稿保存失败，请保留当前页面并重试" });
        if (!autoSaveErrorRef.current) toast.error("自动检测手填变化失败；可在「⋮」菜单里点「核对本页变化」重试");
        autoSaveErrorRef.current = true;
      } finally {
        autoSavingRef.current = false;
      }
    }, 2500);
    return () => window.clearInterval(timer);
  }, [bridge, autoRemember, currentUrl, autofilling, savingCorrections, resumeVersionId, positionId, variantChoice, draftContext, announceLearned]);

  // Keyboard shortcuts while focus is in our own chrome (the guest page's
  // shortcuts are forwarded by the main process and arrive via onShortcut).
  useEffect(() => {
    if (!bridge) return;
    const handler = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey)) return;
      const key = e.key.toLowerCase();
      if (/^[1-9]$/.test(key) && !e.shiftKey && !e.altKey) {
        const idx = key === "9" ? tabsState.tabs.length - 1 : Number(key) - 1;
        const target = tabsState.tabs[idx];
        if (target) {
          e.preventDefault();
          void bridge.switchTab(target.id);
        }
        return;
      }
      if (e.shiftKey && key === "t") {
        e.preventDefault();
        void bridge.tabReopenClosed?.();
        return;
      }
      if (e.shiftKey && (e.key === "]" || e.key === "}" || e.code === "BracketRight")) {
        e.preventDefault();
        shortcutActionsRef.current.nextReady();
        return;
      }
      if (e.shiftKey && key === "f") {
        e.preventDefault();
        shortcutActionsRef.current.triggerAutofill();
        return;
      }
      if (e.shiftKey && key === "a") {
        e.preventDefault();
        shortcutActionsRef.current.toggleAssistant();
        return;
      }
      if (key === "t") {
        e.preventDefault();
        void bridge.newTab();
      } else if (key === "w" && activeTab) {
        e.preventDefault();
        shortcutActionsRef.current.closeTabGuarded(activeTab.id);
      } else if (key === "l") {
        // ⌘K stays the App's global search; ⌘L is the browser's address bar.
        e.preventDefault();
        addressRef.current?.focus();
      } else if (key === "f") {
        e.preventDefault();
        setFindOpen(true);
        setTimeout(() => findRef.current?.select(), 50);
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [bridge, activeTab, tabsState.tabs]);

  const runFind = useCallback(
    (text: string, forward = true, findNext = false) => {
      if (!bridge) return;
      if (!text.trim()) {
        setFindResult(null);
        void bridge.findStop();
        return;
      }
      void bridge.find({ text, forward, findNext });
    },
    [bridge]
  );

  function closeFind() {
    setFindOpen(false);
    setFindText("");
    setFindResult(null);
    void bridge?.findStop();
  }

  function openUrl(url: string, inNewTab: boolean) {
    if (!bridge) return;
    if (inNewTab || !activeTab) void bridge.newTab(url);
    else void bridge.navigate(url);
  }

  // 我的清单 → a job link: only opens/reuses the tab and records tabId -> listHref mapping.
  // Never auto-starts autopilot or autofill; the user explicitly clicks 「一键填写」 when ready.
  async function openFromLists(url: string) {
    if (!bridge) return;
    if (!bridge.openUrl) {
      void bridge.newTab(url);
      return;
    }
    const opened = await bridge.openUrl(url).catch(() => null);
    if (opened?.tabId) {
      setListTabMap((prev) => ({ ...prev, [opened.tabId]: url }));
    }
  }

  function selectResumeVersion(next: string) {
    setResumeVersionId(next);
    void bridge?.setTabProfile?.({ resumeVersionId: next || null });
  }

  function selectVariantChoice(next: string) {
    setVariantChoice(next);
    void bridge?.setTabProfile?.({ variantId: next || null });
  }

  function handleAutofill(extra: DesktopBridgeAutofillOptions = {}, targetId?: number) {
    if (!bridge) return;
    const targetTabId = targetId ?? activeIdRef.current;
    if (targetTabId !== null && busyTabsRef.current.has(targetTabId)) return;
    if (!fillModules.length) { toast.info("请先在「填写范围」里至少勾选一个模块"); return; }
    const boundTab = targetTabId !== null ? tabsState.tabs.find((t) => t.id === targetTabId) : null;
    const isActiveManual = targetId === undefined;
    const chosenResumeId = extra.resumeVersionId ?? (isActiveManual ? (resumeVersionId || undefined) : (boundTab?.resumeVersionId ?? (resumeVersionId || undefined)));
    const chosenVariantId = extra.variantId ?? (isActiveManual ? (variantChoice || undefined) : (boundTab?.variantId ?? (variantChoice || undefined)));
    if (extra.mode !== "preview") lastFill.current = extra;
    const resolvedAiMode = extra.aiMode ?? (extra.regenerate ? "fill" : "cache");
    if (targetTabId !== null) busyTabsRef.current.add(targetTabId);
    setDetected(null);
    setAutofilling(true);
    setStatus((old) => ({
      phase: "scanning",
      message: extra.forceRefill
        ? "正在清空上次自动填写并重填…"
        : resolvedAiMode === "fill"
          ? "正在用 AI 补填剩余非高敏空白字段…"
          : "正在本地填写（0 API，不调用 AI）…",
      plan: old?.plan,
    }));
    bridge.autofill(chosenResumeId, { expandBlocks, saveBlocks: expandBlocks && saveBlocks, agreeTerms, variantId: chosenVariantId, modules: fillModules, positionId: positionId || undefined, ...extra, aiMode: resolvedAiMode })
      .then((res) => {
        if (res === null && targetTabId !== null) {
          busyTabsRef.current.delete(targetTabId);
          if (targetTabId === activeIdRef.current) setAutofilling(false);
        }
      })
      .catch((err) => {
        if (targetTabId !== null) busyTabsRef.current.delete(targetTabId);
        if (targetTabId === activeIdRef.current) {
          setAutofilling(false);
          setStatus({ phase: "error", message: err instanceof Error ? err.message : "填写失败，请重试" });
        }
      });
  }

  const handleNextReadyTab = useCallback(async () => {
    if (!bridge) return;
    if (bridge.batchNextReady) {
      const res = await bridge.batchNextReady().catch(() => null);
      if (res?.switched) return;
    }
    const ready = tabsState.tabs.find((t) => t.fillState?.status === "ready" && t.id !== tabsState.activeId)
      || tabsState.tabs.find((t) => t.fillState?.status === "ready");
    if (ready) {
      await bridge.switchTab(ready.id);
    } else {
      toast.info("当前没有待核对提交的预填标签页");
    }
  }, [bridge, tabsState.tabs, tabsState.activeId]);

  const handleCloseTabGuarded = useCallback((targetTabId?: number) => {
    if (!bridge) return;
    const id = targetTabId ?? tabsState.activeId;
    if (id == null) return;
    const target = tabsState.tabs.find((t) => t.id === id);
    if (target?.pinned) {
      toast.info("已固定标签页不能通过快捷键关闭；右键标签页可取消固定或关闭");
      return;
    }
    void bridge.closeTab(id);
  }, [bridge, tabsState.tabs, tabsState.activeId]);

  useEffect(() => {
    shortcutActionsRef.current = {
      triggerAutofill: () => handleAutofill({ aiMode: "cache" }),
      toggleAssistant: () => (assistantOpen ? closePanel() : openPanel()),
      nextReady: () => void handleNextReadyTab(),
      closeTabGuarded: (id) => handleCloseTabGuarded(id),
    };
  });

  async function handleUndoAutofill() {
    if (!bridge) return;
    setFillMenuOpen(false);
    try {
      const res = await bridge.undoAutofill();
      if (activeIdRef.current !== null) tabStatusRef.current.delete(activeIdRef.current);
      setStatus(null);
      setAutofilling(false);
      toast.info(res?.cleared ? `已撤销 ${res.cleared} 个刚自动填写的字段（手填和页面自带内容保留）` : "没有可撤销的自动填写内容");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "撤销失败");
    }
  }

  async function handleExportApplications() {
    setMoreOpen(false);
    try {
      const res = await fetch("/api/applications/export", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ format: "xlsx" }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || "导出失败");
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `已投递企业与岗位-${new Date().toISOString().slice(0, 10)}.xlsx`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      toast.success("已导出已投企业与岗位统计表 (.xlsx)");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "导出失败");
    }
  }

  // 框选填写: drag a box over the page, then preview just the fields in it.
  async function handleRegionFill() {
    if (!bridge || autofilling) return;
    setFillMenuOpen(false);
    // The panel first: opening it narrows the page, which would move the fields under the box.
    openPanel("preview");
    await new Promise((resolve) => setTimeout(resolve, 300));
    const region = await bridge.pickRegion();
    if (region) handleAutofill({ mode: "preview", answerLength: 200, region, aiMode: "cache" });
  }

  function dismissStatus() {
    if (activeIdRef.current !== null) tabStatusRef.current.delete(activeIdRef.current);
    setStatus(null);
  }

  async function handleSaveCorrections() {
    if (!bridge || savingCorrections) return;
    setSavingCorrections(true);
    try {
      const { pending = 0, pendingTotal, draftSaved, unchanged, learned } = await bridge.saveCorrections(resumeVersionId || undefined, false, positionId || "", variantChoice);
      if (pendingTotal !== undefined) setPendingChangeCount(pendingTotal);
      if (pending > 0) setPendingRefreshToken((t) => t + 1);
      if (draftSaved) setPageDraftStatus({ context: draftContext, message: `${new Date().toLocaleTimeString("zh-CN")} 扫描的网页内容已保存到 App` });
      // What was written into 网申资料 gets its own notice (with 撤销).
      if (learned?.length && currentUrl) announceLearned(learned, currentUrl);
      if (pending > 0) toast.success(`发现 ${pending} 项可保存内容，已放入「待核对」`, { action: { label: "立即核对", onClick: () => openPanel("pending") } });
      else if (!learned?.length) toast.info(unchanged ? "这些变化已经在待核对列表中" : "没有发现完整的新内容；未修改的 AI 草稿不会进入待核对列表");
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "保存修改失败");
    } finally {
      setSavingCorrections(false);
    }
  }

  async function handleCapture() {
    if (!bridge || capturing) return;
    setCapturing(true);
    try {
      const page = await bridge.capturePage();
      if (!page.text || page.text.length < 20) {
        toast.error("这个页面上读不到岗位内容，等它加载完再试");
        return;
      }
      const res = await parseJd({ text: page.text, capture: true });
      const parsed = res.ok ? res.data : null;
      if (!res.ok) toast.warning(`AI 没能解析这页（${res.message}），先帮你把链接和正文带过去，手动填一下`);
      setCaptureInitial({
        companyName: parsed?.companyName ?? "",
        title: parsed?.title ?? page.title ?? "",
        track: parsed?.track ?? null,
        department: parsed?.department ?? null,
        location: parsed?.location ?? null,
        salaryMin: parsed?.salaryMin ?? null,
        salaryMax: parsed?.salaryMax ?? null,
        jdUrl: page.url,
        jdText: page.text,
        source: sourceFromUrl(page.url),
        deadline: parsed?.deadline || null,
        recruitmentType: parsed?.recruitmentType || null,
        scoreBreakdown: parsed
          ? {
              techFit: Math.round(parsed.techFit),
              salary: Math.round(parsed.salaryScore),
              location: Math.round(parsed.locationScore),
              growth: Math.round(parsed.growthScore),
            }
          : null,
      });
      setCaptureKey((k) => k + 1);
      setCaptureOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "读取页面失败");
    } finally {
      setCapturing(false);
    }
  }

  async function fillEmailOtp(chosenCode?: string) {
    if (!bridge?.fillOtp || otpBusy) return;
    const applyCode = async (code: string, meta?: { from?: string }) => {
      const filled = await bridge.fillOtp!(code, tabsState.activeId ?? undefined);
      if (filled.filled) {
        toast.success(`已填入验证码 ${code}${meta?.from ? `（来自 ${meta.from}）` : ""}`);
        setOtpPrompt(null);
      } else {
        await bridge.copyText?.(code);
        toast.info(`已复制验证码 ${code}，直接粘贴即可（${filled.message || "网页输入框未自动定位"}）`);
      }
    };
    if (chosenCode) {
      await applyCode(chosenCode);
      setOtpChoices([]);
      return;
    }
    setOtpBusy(true);
    try {
      const boundPos = positionId ? poolPositions.find((p) => p.id === positionId) : undefined;
      const hostSite = currentUrl ? siteKey(currentUrl) : null;
      const matchedSiteCompany = hostSite ? knownSites.find((s) => s.keys.includes(hostSite))?.companyName : undefined;
      const res = await fetch("/api/desktop-browser/email-otp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          url: currentUrl || undefined,
          companyName: boundPos?.companyName || matchedSiteCompany || undefined,
          title: activeTab?.title || undefined,
        }),
      });
      const data = await res.json().catch(() => null) as {
        available?: boolean;
        reason?: string;
        candidates?: { code: string; subject: string; from: string; matchedSite: boolean }[];
      } | null;
      if (!res.ok || !data) {
        toast.error("读取邮箱验证码失败，请稍后重试");
        return;
      }
      if (!data.available) {
        toast.info(data.reason || "请先在「设置 → 邮箱」绑定开启扫描的邮箱");
        return;
      }
      const list = data.candidates ?? [];
      if (!list.length) {
        toast.info("最近 15 分钟邮件里还没看到新验证码（刚点击发送的话稍等几秒再试）");
        return;
      }
      await applyCode(list[0].code, list[0]);
      setOtpChoices(list.length > 1 ? list : []);
    } catch {
      toast.error("读取邮箱验证码失败，请检查网络连接");
    } finally {
      setOtpBusy(false);
    }
  }

  // 按这个岗位定制简历: the open page's text is the JD; the 定制 page takes it from there.
  async function handleTailor() {
    if (!bridge || startingTailor) return;
    setStartingTailor(true);
    try {
      const page = await bridge.capturePage();
      if (!page.text || page.text.trim().length < 30) {
        toast.error("这个页面上读不到岗位内容：等它加载完再试，或到「简历版本 → 按 JD 定制」里粘贴 JD");
        return;
      }
      const res = await startTailoringFromPage({ url: page.url, title: page.title ?? "", text: page.text });
      if (!res.ok) return void toast.error(res.message);
      router.push(`/resumes/tailor?id=${encodeURIComponent(res.data.id)}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "读取页面失败");
    } finally {
      setStartingTailor(false);
    }
  }

  // The 简历 a just-submitted 网申 is recorded with: what went onto the page, else the one picked for 一键填写, else the default.
  function submittedResumeId(): string | undefined {
    return submittedRecognition?.resume?.resumeVersionId || resumeVersionId || resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || undefined;
  }

  function reviewSubmitted() {
    setMarkRecognition(submitted && submittedRecognition?.tabId === submitted.tabId ? submittedRecognition.result : null);
    setMarkOpen(true);
    setSubmitted(null);
    setSubmittedRecognition(null);
  }

  // 投递成功 → recorded: the recognised company and job, the 简历 that went out,
  // the form as it was sent and the JD page. By itself (`auto`) or in one click.
  async function recordSubmitted(result: Recognition, resume: { resumeVersionId: string | null; reason: string } | null, auto: boolean, explicitTrack?: RecruitmentType) {
    const announced = submitted;
    if (!bridge || !announced || !result.companyName || !result.title) return;
    setRecordingSubmitted(true);
    recordingTabs.current.add(announced.tabId);
    try {
      const snapshot = await bridge.applicationSnapshot();
      if (!snapshot) throw new Error("读不到当前页面");
      const pool = result.positionId ? poolPositions.find((p) => p.id === result.positionId) : undefined;
      const companyName = pool?.companyName ?? result.companyName;
      const title = pool?.title ?? result.title;
      const resumeId = resume?.resumeVersionId || resumeVersionId || resumeVersions.find((r) => r.isDefault)?.id || resumeVersions[0]?.id || undefined;
      const jd = snapshot.jdPage?.text ? { url: snapshot.jdPage.url, text: snapshot.jdPage.text } : undefined;
      const recruitmentType: RecruitmentType = explicitTrack ?? submittedRecognition?.recruitmentType ?? resolveRecruitmentType({
        explicit: pool?.recruitmentType ?? undefined,
        title,
        jdText: pool?.jdText ?? snapshot.jdPage?.text,
        url: snapshot.jdPage?.url || snapshot.url,
        source: sourceFromUrl(snapshot.url),
        companyName,
      });
      const res = await fetch("/api/desktop-browser/record-application", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          companyName,
          title,
          recruitmentType,
          appliedDate: new Date().toISOString(),
          source: sourceFromUrl(snapshot.url),
          positionId: pool?.id,
          resumeVersionId: resumeId,
          applyUrl: snapshot.url,
          snapshot: /^https?:/i.test(snapshot.url) ? { url: snapshot.url, fields: snapshot.fields, positionId: snapshot.positionId, resumeVersionId: snapshot.resumeVersionId, variantId: snapshot.variantId } : undefined,
          jd,
          auto,
          allowDuplicate: !auto && submittedDuplicate,
        }),
      });
      const body = await res.json();
      if (!res.ok) throw new Error(body.error || "记录失败");
      if (body.duplicate) {
        // Already on record: not for the App to add a second one on its own.
        setSubmittedDuplicate(true);
        return;
      }
      void bridge.applicationRecorded?.(false, announced.tabId);
      // That job is done in this tab; the next 网申 here is another one.
      setJobBindings((bindings) => { const next = { ...bindings }; delete next[announced.tabId]; return next; });
      setRecordedPages((list) => [...list, snapshot.url]);
      setAppliedVersion((v) => v + 1);
      const resumeName = resumeVersions.find((r) => r.id === resumeId)?.name;
      const kept = [body.jdSaved ? "JD" : "", snapshot.fields.length ? `${snapshot.fields.length} 项填写内容` : ""].filter(Boolean).join(" 和 ");
      const savedTrack: RecruitmentType = RECRUITMENT_TYPES.includes(body.recruitmentType) ? body.recruitmentType : recruitmentType;
      setRecordedBar({
        tabId: announced.tabId,
        id: body.id,
        createdPositionId: body.createdPositionId ?? null,
        label: `${companyName} · ${title}`,
        recruitmentType: savedTrack,
        auto,
        note: [resumeName ? `简历「${resumeName}」` : "", kept ? `${kept}一起存好了` : "", body.jdSaved ? "" : "没读到 JD，可在投递详情里粘贴"].filter(Boolean).join("，"),
        restore: { submitted: announced, result, resume, recruitmentType: savedTrack },
      });
      setSubmitted(null);
      setSubmittedRecognition(null);
      router.refresh();
    } catch (err) {
      // On its own it just stays a question in the bar; asked for, it says what went wrong.
      if (!auto) toast.error(err instanceof Error ? err.message : "记录失败", { action: { label: "核对后再记", onClick: reviewSubmitted } });
    } finally {
      recordingTabs.current.delete(announced.tabId);
      setRecordingSubmitted(false);
    }
  }
  const recordSubmittedRef = useRef(recordSubmitted);
  useEffect(() => { recordSubmittedRef.current = recordSubmitted; });

  // 撤销: the record goes, and the 投递成功 bar comes back to record it properly or dismiss.
  async function undoRecorded() {
    const bar = recordedBar;
    if (!bar) return;
    setRecordedBar(null);
    await undoSubmittedApplication(bar.id, bar.createdPositionId);
    void bridge?.applicationRecorded?.(true, bar.tabId);
    setRecordedPages((list) => list.filter((page) => page !== bar.restore.submitted.url));
    setSubmitted(bar.restore.submitted);
    setSubmittedDuplicate(false);
    setSubmittedRecognition({ tabId: bar.restore.submitted.tabId, url: bar.restore.submitted.url, result: bar.restore.result, resume: bar.restore.resume, recruitmentType: bar.restore.recruitmentType });
    toast.success("已撤销这条投递");
    router.refresh();
  }

  async function handleScreenshot() {
    if (!bridge) return;
    try {
      const result = await bridge.screenshot();
      setShot({ dataUrl: result.dataUrl, title: result.title, url: result.url });
      setShotOpen(true);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "截图失败");
    }
  }

  // What the toolbar has to hold decides how much of it can be words: status
  // pills, 领航 and then 一键填写 drop their labels before anything is pushed
  // past the right edge (小欧, 填写助手 and ⋮ used to be, at ordinary widths).
  const toolbarContent: ToolbarContent = {
    password: tabsState.activeId !== null && !!activeLogin,
    pending: pendingChangeCount > 0,
    confirm: tabsState.tabs.some(isConfirmCandidate),
    nextReady: tabsState.tabs.some((t) => isConfirmCandidate(t) && t.fillState?.status === "ready"),
    autopilot: !!bridge?.autopilotStart,
    busy: autofilling,
    fillLabelChars: fillModules.length === ALL_FILL_MODULES.length ? 4 : 6,
  };
  const toolbarNeedsFull = toolbarWidthNeeded("full", toolbarContent);
  const toolbarNeedsCompact = toolbarWidthNeeded("compact", toolbarContent);
  const [toolbarDensity, setToolbarDensity] = useState<ToolbarDensity>("full");
  useEffect(() => {
    const el = toolbarRef.current;
    if (!bridge || !el) return;
    const observer = new ResizeObserver(() => {
      const width = el.clientWidth;
      setToolbarDensity(width >= toolbarNeedsFull ? "full" : width >= toolbarNeedsCompact ? "compact" : "tight");
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [bridge, toolbarNeedsFull, toolbarNeedsCompact]);

  // Allow a single Escape press to cancel an active autopilot or autofill run immediately.
  useEffect(() => {
    if (!bridge || (!activeAutopilotState?.running && !autofilling)) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.defaultPrevented) return;
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName?.toLowerCase();
      if (tag === "input" || tag === "textarea" || tag === "select" || target?.isContentEditable) return;
      if (target?.closest?.('[role="dialog"], [role="alertdialog"]')) return;
      if (activeAutopilotState?.running && bridge.autopilotStop) {
        e.preventDefault();
        void bridge.autopilotStop(tabsState.activeId ?? undefined);
      } else if (autofilling && bridge.cancelAutofill) {
        e.preventDefault();
        void bridge.cancelAutofill(tabsState.activeId ?? undefined);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeAutopilotState?.running, autofilling, bridge, tabsState.activeId]);

  if (!bridge) {
    let queuedLinks: { url: string; company?: string; title?: string }[] = [];
    if (typeof window !== "undefined") {
      try {
        const raw = sessionStorage.getItem(BATCH_APPLY_STORAGE_KEY);
        if (raw) queuedLinks = JSON.parse(raw) || [];
      } catch {
        queuedLinks = [];
      }
    }
    return (
      <div className="flex min-h-[28rem] flex-col items-center justify-center gap-4 rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">
        <p>内嵌批量自动预填网申浏览器只在桌面版 App 里可用（网页版可用 Chrome 浏览器插件协助填写）。</p>
        {queuedLinks.length > 0 && (
          <div className="w-full max-w-lg space-y-2 rounded-xl border bg-card p-4 text-left">
            <div className="flex items-center justify-between">
              <span className="font-medium text-foreground">待投递链接队列（{queuedLinks.length}）</span>
              <Button size="xs" variant="ghost" onClick={() => { sessionStorage.removeItem(BATCH_APPLY_STORAGE_KEY); router.refresh(); }}>清空</Button>
            </div>
            <ul className="space-y-1.5 text-xs">
              {queuedLinks.map((item, idx) => (
                <li key={idx} className="flex items-center justify-between gap-2 rounded-lg border px-2.5 py-1.5">
                  <span className="truncate font-medium text-foreground">{item.company ? `${item.company} · ` : ""}{item.title || item.url}</span>
                  <a href={item.url} target="_blank" rel="noreferrer" className="shrink-0 text-primary hover:underline">新窗口打开 →</a>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    );
  }

  const zoomPercent = Math.round((activeTab?.zoomFactor ?? 1) * 100);
  const busy = autofilling;
  const fillLabel = fillModules.length === ALL_FILL_MODULES.length ? "一键填写" : "填写所选模块";
  // 小欧领航 is an explicit secondary option; default 一键填写 is local 0-API.
  const agentFills = !!bridge?.autopilotStart;
  const activeRunning = tabsState.activeId != null && !!autopilotStates[tabsState.activeId]?.running;
  const showFrozen = overlayOpen && !!frozen && frozen.tabId === tabsState.activeId && frozen.url === currentUrl;
  const confirmCandidates = tabsState.tabs.filter(isConfirmCandidate);
  const readyConfirmCount = confirmCandidates.filter((t) => t.fillState?.status === "ready").length;

  // Default 一键填写: local rules + semantic/confirmed memory cache (0 /api/agent turns, 0 LLM calls).
  function triggerUnifiedOneClickFill() {
    if (!currentUrl || !fillModules.length) return;
    handleAutofill({ aiMode: "cache" });
  }

  // Explicit opt-in 小欧领航 (multi-step autopilot + agent follow-up, never auto-submits).
  function triggerAgentAutopilot() {
    if (!currentUrl || !fillModules.length) return;
    if (agentFills) {
      if (activeRunning) {
        setAutopilotOpen((open) => !open);
      } else {
        openAgent(ONE_CLICK_ASK, true);
      }
      return;
    }
    handleAutofill({ aiMode: "fill" });
  }

  // Unified top tab switcher for the right side panel: 清单 / 助手 / 小欧.
  function renderSidePanelTabs(active: "lists" | "assistant" | "agent") {
    const items: { id: "lists" | "assistant" | "agent"; label: string; icon: React.ReactNode; badge?: number; onClick: () => void }[] = [
      { id: "lists", label: "清单", icon: <ClipboardList className="size-3.5" />, onClick: openLists },
      { id: "assistant", label: "助手", icon: <PanelRight className="size-3.5" />, badge: pendingChangeCount > 0 ? pendingChangeCount : undefined, onClick: () => openPanel() },
      { id: "agent", label: "小欧", icon: <Sparkles className="size-3.5" />, onClick: () => openAgent() },
    ];
    return (
      <div className="flex h-9 shrink-0 items-center gap-1 border-b bg-muted/25 px-2" role="tablist" aria-label="侧边栏切换">
        <div className="flex min-w-0 flex-1 items-center gap-0.5 rounded-lg bg-muted/60 p-0.5">
          {items.map((tab) => {
            const isActive = active === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={isActive}
                onClick={tab.onClick}
                className={cn(
                  "flex h-6 min-w-0 flex-1 items-center justify-center gap-1 rounded-md px-2 text-xs font-medium transition-colors",
                  isActive
                    ? "bg-background text-foreground shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                <span className={cn(isActive && tab.id === "lists" && "text-amber-600 dark:text-amber-400", isActive && tab.id === "agent" && "text-primary")}>{tab.icon}</span>
                <span className="truncate">{tab.label}</span>
                {tab.badge ? <span className="rounded-full bg-amber-500/20 px-1 text-[10px] leading-4 text-amber-800 dark:text-amber-200">{tab.badge}</span> : null}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          aria-label="关闭侧边栏"
          title="关闭侧边栏"
          onClick={closeAllSidePanels}
          className="grid size-7 shrink-0 place-items-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground"
        >
          <X className="size-3.5" />
        </button>
      </div>
    );
  }

  const settingsPanel = (
    <div className="space-y-5 text-xs">
      <section className="space-y-2">
        <h3 className="font-medium text-foreground">简历与资料</h3>
        {resumeVersions.length > 0 ? (
          <label className="block space-y-1">
            <span className="text-muted-foreground">使用简历（AI 答题依据、上传的附件）</span>
            <select aria-label="使用简历" disabled={busy} value={resumeVersionId || "none"} onChange={(e) => selectResumeVersion(e.target.value === "none" ? "" : e.target.value)} className={panelSelect}>
              {resumeVersions.map((r) => <option key={r.id} value={r.id}>{r.name}{r.isDefault ? "（默认）" : ""}</option>)}
              <option value="none">不用简历，只填资料</option>
            </select>
          </label>
        ) : (
          <p className="rounded-md bg-muted/60 p-2 leading-relaxed">还没有可上传的简历。<button type="button" className="text-primary hover:underline" onClick={() => router.push("/resumes")}>去添加简历</button>后，AI 才能回答开放题、自动上传简历附件。</p>
        )}
        {profileVariants.length > 0 && (
          <label className="block space-y-1">
            <span className="text-muted-foreground">资料方案（不同方向的实习/项目顺序和常问字段）</span>
            <select aria-label="资料方案" disabled={busy} value={variantChoice || "auto"} onChange={(e) => selectVariantChoice(e.target.value === "auto" ? "" : e.target.value)} className={panelSelect}>
              <option value="auto">跟随简历（{linkedVariant ? linkedVariant.name : "默认资料"}）</option>
              <option value="default">默认资料</option>
              {profileVariants.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>
          </label>
        )}
        <button type="button" className="text-primary hover:underline" onClick={() => router.push("/settings?tab=autofill")}>编辑网申资料 →</button>
      </section>
      <section className="space-y-2">
        <div className="flex items-baseline justify-between">
          <h3 className="font-medium text-foreground">填写范围</h3>
          <span className="space-x-2">
            <button type="button" className="text-primary hover:underline" onClick={() => setFillModules([...ALL_FILL_MODULES])}>全选</button>
            <button type="button" className="text-primary hover:underline" onClick={() => setFillModules([])}>清空</button>
          </span>
        </div>
        <p className="text-muted-foreground">只补所选模块的空白，已填内容保留；「每页自动填」也按这个范围。</p>
        <div className="grid grid-cols-2 gap-1.5">
          {FILL_MODULES.map(({ id, label }) => (
            <label key={id} className={cn("flex items-center gap-1.5 rounded-md border px-2 py-1.5 transition-colors", fillModules.includes(id) ? "border-primary/40 bg-primary/5" : "hover:bg-muted")}>
              <input type="checkbox" disabled={busy} checked={fillModules.includes(id)} onChange={(e) => setFillModules(e.target.checked ? [...fillModules, id] : fillModules.filter((item) => item !== id))} />
              <span className="truncate">{label}</span>
            </label>
          ))}
        </div>
      </section>
      <section className="space-y-2">
        <h3 className="font-medium text-foreground">自动化</h3>
        {[
          { checked: autoRecord, set: setAutoRecordSubmitted, title: "投递成功后自动记录", hint: "刚点了提交、页面显示投递成功，并且认得出公司和岗位，就直接记进投递记录（带上用的简历、填写内容和 JD），可以撤销。关掉后改为提示你点一下。" },
          { checked: agreeTerms, set: setAgreeTerms, title: "协议也帮我勾", hint: "「我已阅读并同意隐私政策 / 声明」这类勾选框也替你勾上（填写结果里会标出来，提交前请自己看一眼协议）。默认关闭。" },
          { checked: expandBlocks, set: setExpandBlocks, title: "自动补齐栏目", hint: "资料里的教育 / 实习 / 项目比页面栏目多时，自动点页面上的「添加」再接着填；只点文字明确的添加按钮，不会点提交。" },
          { checked: saveBlocks, set: setSaveBlocks, title: "逐段自动保存", hint: "项目 / 获奖这类要在弹窗里一条条加的经历：一段填好、必填项都齐了，就替你点这一段自己的「保存」再加下一段，不用每段点一次。只在你点「一键填写」时生效，只点保存 / 确定，不会点提交；有必填项空着就停下等你。需要先开着「自动补齐栏目」。" },
          { checked: autoRemember, set: setAutoRememberAnswers, title: "记住我手填的内容", hint: "网申资料里还空着的（研究方向、校园经历、技能…）直接记进去，可撤销；其他手填或修改的经历与回答先放进待核对。" },
        ].map((item) => (
          <label key={item.title} className="flex items-start gap-2 rounded-md p-1.5 hover:bg-muted">
            <input type="checkbox" className="mt-0.5" checked={item.checked} onChange={(e) => item.set(e.target.checked)} />
            <span><span className="font-medium text-foreground">{item.title}</span><span className="mt-0.5 block leading-relaxed text-muted-foreground">{item.hint}</span></span>
          </label>
        ))}
      </section>
      {!expanded && (
        <section className="space-y-2">
          <h3 className="font-medium text-foreground">网页高度</h3>
          <div className="flex gap-1.5">
            <Button size="xs" variant={autoHeight ? "secondary" : "ghost"} onClick={() => setAutoHeight(true)}>适应窗口</Button>
            <Button size="xs" variant={!autoHeight ? "secondary" : "ghost"} onClick={() => setAutoHeight(false)}>自定义高度</Button>
          </div>
          {!autoHeight && (
            <div className="flex items-center gap-2">
              <input aria-label="网页高度" type="range" min={420} max={1400} step={10} value={browserHeight} onChange={(event) => setBrowserHeight(Number(event.target.value))} className="h-5 flex-1 cursor-pointer accent-primary" aria-valuetext={`${browserHeight} 像素`} />
              <span className="w-14 text-right tabular-nums">{browserHeight} px</span>
              <Button size="xs" variant="ghost" onClick={() => setBrowserHeight(650)}>还原</Button>
            </div>
          )}
        </section>
      )}
      <section className="space-y-2">
        <h3 className="font-medium text-foreground">本页记录</h3>
        <p className="leading-relaxed text-muted-foreground">{currentUrl ? pageDraftState : "打开网申页面后，填写内容会自动保存为草稿。"}{autoRemember ? "" : " · 自动发现已关闭，草稿仍自动保存"}</p>
        <div className="flex flex-wrap gap-1.5">
          <Button size="xs" variant="outline" disabled={savingCorrections || busy || !currentUrl} onClick={handleSaveCorrections}><Check />{savingCorrections ? "检测中…" : "核对本页变化"}</Button>
          <Button size="xs" variant="ghost" onClick={() => openPanel("pending")}><NotebookPen />打开待核对变化{pendingChangeCount ? `（${pendingChangeCount}）` : ""}</Button>
        </div>
      </section>
    </div>
  );

  const activeBannerIds: BrowserBannerId[] = [];
  if (status && (status.phase === "scanning" || status.phase === "ai") && busy) activeBannerIds.push("autofillBusy");
  if (status?.phase === "error" && status.message.startsWith("已暂停")) activeBannerIds.push("autofillPaused");
  if (status && (status.phase === "done" || (status.phase === "error" && !status.message.startsWith("已暂停")))) activeBannerIds.push("autofillDone");
  if (pageProblem && pageProblem.tabId === tabsState.activeId) activeBannerIds.push("pageProblem");
  if (capturing) activeBannerIds.push("capturing");
  if (detected && !busy && detected.tabId === tabsState.activeId) activeBannerIds.push("detectedForm");
  if (recordedBar && recordedBar.tabId === tabsState.activeId) activeBannerIds.push("recordedBar");
  const showTailoredBanner = !!(tailoredHere && resumeVersionId !== tailoredHere.resumeVersionId && !skippedTailored.includes(tailoredHere.site) && !submitted && !recordedBar);
  if (showTailoredBanner) activeBannerIds.push("tailoredResume");
  if (!showTailoredBanner && pageIntel?.url === currentUrl && pageIntel.recommendation && !dismissedIntel.has(`rec:${currentUrl}`) && !submitted && !recordedBar) {
    activeBannerIds.push("setupRecommendation");
  }
  if (pageIntel?.url === currentUrl && pageIntel.warnings.length > 0 && !dismissedIntel.has(`warn:${currentUrl}`) && !submitted && !recordedBar) {
    activeBannerIds.push("eligibilityWarning");
  }
  if (submitted && submitted.tabId === tabsState.activeId) activeBannerIds.push("submitted");
  if (savedLogins.offer && savedLogins.offer.tabId === tabsState.activeId) activeBannerIds.push("loginOffer");
  if ((otpPrompt && otpPrompt.tabId === tabsState.activeId) || otpChoices.length > 0) activeBannerIds.push("otpPrompt");
  const { activeId: activeBannerId, queuedCount } = selectPrimaryInfobar(activeBannerIds);
  const showBanner = (id: BrowserBannerId) => showAllInfobars || activeBannerId === id;

  return (
    <div
      ref={rootRef}
      className={cn(
        "browser-chrome flex flex-col overflow-hidden bg-muted dark:bg-background",
        expanded ? "fixed inset-0 z-[45]" : "rounded-xl border shadow-[0_1px_3px_rgb(0_0_0/0.06),0_8px_24px_-12px_rgb(0_0_0/0.18)]",
        !expanded && autoHeight && "h-[calc(100dvh-1.75rem)] min-h-[26rem]"
      )}
    >
      <div ref={chromeRef} className="flex shrink-0 flex-col" onPointerEnter={refreshFrame}>
        <TabStrip
          tabs={tabsState.tabs}
          activeId={tabsState.activeId}
          expanded={expanded}
          onSwitch={(id) => void bridge.switchTab(id)}
          onClose={(id) => void bridge.closeTab(id)}
          onNew={() => void bridge.newTab().then(() => setTimeout(() => addressRef.current?.focus(), 80))}
          onToggleExpanded={() => setExpanded(!expanded)}
          onTabMenu={(id) => void bridge.showTabMenu?.(id)}
          onTogglePin={(id) => void bridge.tabPin?.(id)}
        />

        {/* toolbar */}
        <div ref={toolbarRef} data-density={toolbarDensity} className="browser-toolbar flex h-11 shrink-0 items-center gap-1 border-b bg-card px-2">
          <ToolbarIcon label="收起 / 展开主侧栏" className="hidden md:inline-flex" onClick={() => window.dispatchEvent(new Event("cp:sidebar-toggle"))}><PanelLeft /></ToolbarIcon>
          <ToolbarIcon label="后退" shortcut={`${mod}[`} disabled={!activeTab?.canGoBack} onClick={() => bridge.back()}><ArrowLeft /></ToolbarIcon>
          <ToolbarIcon label="前进" shortcut={`${mod}]`} disabled={!activeTab?.canGoForward} onClick={() => bridge.forward()}><ArrowRight /></ToolbarIcon>
          <ToolbarIcon label={activeTab?.loading ? "停止加载" : "重新加载"} shortcut={activeTab?.loading ? undefined : `${mod}R`} disabled={!currentUrl} onClick={() => (activeTab?.loading ? bridge.stop() : bridge.reload())}>
            {activeTab?.loading ? <X /> : <RotateCw />}
          </ToolbarIcon>
          <div className="mx-1 min-w-[7.5rem] flex-1">
            <Omnibox
              url={currentUrl}
              links={quickLinks}
              history={history}
              zoomPercent={zoomPercent}
              capturing={capturing}
              inputRef={addressRef}
              onNavigate={openUrl}
              onOpenChange={setOmniboxOpen}
              onZoomReset={() => bridge.zoomReset()}
              onBookmark={handleCapture}
              onFocusRequestHistory={loadHistory}
            />
          </div>
          {activeLogin && tabsState.activeId !== null && (
            <PasswordKeyButton bridge={bridge} tabId={tabsState.activeId} state={activeLogin} onManage={() => setPasswordsOpen(true)} onOpenChange={setKeyMenuOpen} />
          )}

          {(pendingChangeCount > 0 || confirmCandidates.length > 0) && (
            // Status pills give way first: when even icon + count can't fit, they're cut, not ⋮.
            <div className={cn("flex min-w-0 items-center gap-1", toolbarDensity === "tight" && "overflow-hidden")}>
              {pendingChangeCount > 0 && (
                <button
                  type="button"
                  onClick={() => (assistantOpen && assistantTab === "pending" ? closePanel() : openPanel("pending"))}
                  aria-label={`待核对 ${pendingChangeCount}`}
                  title="你在网页上手填或修改的内容，点击直接在侧边栏核对确认"
                  className={cn(
                    "flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors",
                    assistantOpen && assistantTab === "pending"
                      ? "bg-amber-500/25 text-amber-800 dark:text-amber-300"
                      : "bg-amber-500/12 text-amber-700 hover:bg-amber-500/20 dark:text-amber-400"
                  )}
                >
                  <NotebookPen className="size-3.5" />{toolbarDensity === "full" ? `待核对 ${pendingChangeCount}` : pendingChangeCount}
                </button>
              )}

              {confirmCandidates.length > 0 && (
                <button
                  type="button"
                  onClick={() => setPendingListOpen(true)}
                  aria-label={`待确认清单 ${readyConfirmCount > 0 ? `${readyConfirmCount}/${confirmCandidates.length}` : confirmCandidates.length}`}
                  title="查看所有打开岗位的自动填写进度与待核对提交清单"
                  className={cn(
                    "flex h-7 shrink-0 items-center gap-1 rounded-full px-2.5 text-xs font-medium transition-colors",
                    readyConfirmCount > 0
                      ? "bg-emerald-500/14 text-emerald-700 hover:bg-emerald-500/22 dark:text-emerald-300"
                      : "bg-muted text-foreground hover:bg-muted/80"
                  )}
                >
                  {tabsState.batchRunning ? <Loader2 className="size-3.5 animate-spin text-primary" /> : <ClipboardCheck className="size-3.5" />}
                  {toolbarDensity === "full" && "待确认清单 "}{readyConfirmCount > 0 ? `${readyConfirmCount}/${confirmCandidates.length}` : confirmCandidates.length}
                </button>
              )}

              {readyConfirmCount > 0 && (
                <button
                  type="button"
                  onClick={() => void handleNextReadyTab()}
                  aria-label={`下一个待核对（还有 ${readyConfirmCount} 个）`}
                  title={`跳到下一个待核对提交的岗位 (${mod}⇧])`}
                  className="flex h-7 shrink-0 items-center gap-1 rounded-full bg-emerald-600 px-2.5 text-xs font-medium text-white shadow-xs transition-colors hover:bg-emerald-700"
                >
                  <ArrowUpRight className="size-3.5" />
                  {toolbarDensity === "full" && "下一个待核对"}
                  <span className="rounded-full bg-white/20 px-1.5 text-[10px] leading-4">{readyConfirmCount}</span>
                </button>
              )}
            </div>
          )}

          {busy ? (
            <Button size="sm" variant="outline" className="shrink-0" onClick={() => void bridge.cancelAutofill(tabsState.activeId ?? undefined)} aria-label="填写中 · 暂停" title="暂停填写，已填入的内容保留；之后可以继续填写">
              <Loader2 className="animate-spin" />{toolbarDensity === "tight" ? "暂停" : "填写中 · 暂停"}
            </Button>
          ) : (
            <div className="flex shrink-0 items-center">
              <Button
                size="sm"
                className={cn("rounded-r-none", toolbarDensity === "tight" ? "px-2" : "pr-2.5")}
                disabled={!currentUrl || !fillModules.length}
                onClick={triggerUnifiedOneClickFill}
                aria-label={fillLabel}
                title={`${fillLabel}：本地规则 + 记忆缓存填写（0 API，不调用 AI，绝不自动提交）\n简历：${resumeName} · 范围：${scopeLabel}`}
              >
                <Sparkles />
                {toolbarDensity !== "tight" && fillLabel}
              </Button>
              <DropdownMenu open={fillMenuOpen} onOpenChange={setFillMenuOpen}>
                <DropdownMenuTrigger render={<Button size="sm" className="rounded-l-none border-l border-l-current/25 px-1.5" aria-label="填写选项" title="简历、填写范围和自动化选项" />}>
                  <ChevronDown />
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-64">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>使用简历</DropdownMenuLabel>
                    {resumeVersions.length > 0 ? (
                      <DropdownMenuRadioGroup value={resumeVersionId || "none"} onValueChange={(value) => selectResumeVersion(value === "none" ? "" : String(value))}>
                        {resumeVersions.map((r) => <DropdownMenuRadioItem key={r.id} value={r.id}>{r.name}{r.isDefault ? "（默认）" : ""}</DropdownMenuRadioItem>)}
                        <DropdownMenuRadioItem value="none">不用简历，只填资料</DropdownMenuRadioItem>
                      </DropdownMenuRadioGroup>
                    ) : (
                      <DropdownMenuItem onClick={() => router.push("/resumes")}><Plus />添加简历…</DropdownMenuItem>
                    )}
                    {resumeVersions.length > 0 && <DropdownMenuItem disabled={startingTailor || !currentUrl} onClick={() => void handleTailor()}><Wand2 />按本页 JD 定制一份…</DropdownMenuItem>}
                  </DropdownMenuGroup>
                  <DropdownMenuSeparator />
                  {profileVariants.length > 0 && (
                    <DropdownMenuSub>
                      <DropdownMenuSubTrigger><span className="truncate">资料方案：{variantLabel}</span></DropdownMenuSubTrigger>
                      <DropdownMenuSubContent className="w-56">
                        <DropdownMenuRadioGroup value={variantChoice || "auto"} onValueChange={(value) => selectVariantChoice(value === "auto" ? "" : String(value))}>
                          <DropdownMenuRadioItem value="auto">跟随简历</DropdownMenuRadioItem>
                          <DropdownMenuRadioItem value="default">默认资料</DropdownMenuRadioItem>
                          {profileVariants.map((v) => <DropdownMenuRadioItem key={v.id} value={v.id}>{v.name}</DropdownMenuRadioItem>)}
                        </DropdownMenuRadioGroup>
                      </DropdownMenuSubContent>
                    </DropdownMenuSub>
                  )}
                  <DropdownMenuSub>
                    <DropdownMenuSubTrigger><span className="truncate">填写范围：{scopeLabel}</span></DropdownMenuSubTrigger>
                    <DropdownMenuSubContent className="w-56">
                      <DropdownMenuItem closeOnClick={false} onClick={() => setFillModules([...ALL_FILL_MODULES])}>全选</DropdownMenuItem>
                      <DropdownMenuItem closeOnClick={false} onClick={() => setFillModules([])}>清空</DropdownMenuItem>
                      <DropdownMenuSeparator />
                      {FILL_MODULES.map(({ id, label }) => (
                        <DropdownMenuCheckboxItem key={id} closeOnClick={false} checked={fillModules.includes(id)} onCheckedChange={(checked) => setFillModules(checked ? [...fillModules, id] : fillModules.filter((item) => item !== id))}>
                          {label}
                        </DropdownMenuCheckboxItem>
                      ))}
                    </DropdownMenuSubContent>
                  </DropdownMenuSub>
                  <DropdownMenuSeparator />
                  <DropdownMenuCheckboxItem closeOnClick={false} checked={expandBlocks} onCheckedChange={(checked) => setExpandBlocks(!!checked)}>自动补齐栏目</DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem closeOnClick={false} disabled={!expandBlocks} checked={expandBlocks && saveBlocks} onCheckedChange={(checked) => setSaveBlocks(!!checked)}>逐段自动保存</DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem closeOnClick={false} checked={agreeTerms} onCheckedChange={(checked) => setAgreeTerms(!!checked)}>协议也帮我勾</DropdownMenuCheckboxItem>
                  <DropdownMenuCheckboxItem closeOnClick={false} checked={autoRecord} onCheckedChange={(checked) => setAutoRecordSubmitted(!!checked)}>投递成功后自动记录</DropdownMenuCheckboxItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => { setFillMenuOpen(false); handleAutofill({ aiMode: "fill" }); }}><Bot />AI 补填剩余项（调 AI API）</DropdownMenuItem>
                  {agentFills && <DropdownMenuItem disabled={!currentUrl} onClick={() => { setFillMenuOpen(false); triggerAgentAutopilot(); }}><Sparkles />{activeRunning ? "查看小欧领航进度…" : "小欧领航（自动翻页 + 补填）"}</DropdownMenuItem>}
                  <DropdownMenuSeparator />
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => void handleRegionFill()}><SquareDashedMousePointer />框选一块区域填写…</DropdownMenuItem>
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => { openPanel("preview"); handleAutofill({ mode: "preview", answerLength: 200, aiMode: "cache" }); }}><ScanSearch />逐字段预览后再填…</DropdownMenuItem>
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => { setFillMenuOpen(false); handleAutofill({ forceRefill: true, aiMode: "cache" }); }}><RefreshCw />重填本页（覆写上次自动填）</DropdownMenuItem>
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => void handleUndoAutofill()}><Undo2 />撤销刚自动填的内容</DropdownMenuItem>
                  <DropdownMenuItem onClick={() => openPanel("settings")}><Settings2 />全部填写设置…</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          )}

          <Button
            size="sm"
            variant={listsOpen && !agentOpen ? "secondary" : "outline"}
            className={cn("shrink-0 gap-1", toolbarDensity !== "full" && "px-2", listsOpen && !agentOpen && "text-amber-800 dark:text-amber-200")}
            onClick={() => (listsOpen && !agentOpen ? setListsPanel(false) : openLists())}
            aria-label={listsOpen && !agentOpen ? "关闭我的清单" : "我的清单"}
            title="我的清单：投递清单放在右边，填完一家直接点下一家"
          >
            <ClipboardList className="size-3.5" />
            {toolbarDensity === "full" && "清单"}
          </Button>


          <ToolbarIcon
            label={agentOpen ? "关闭小欧" : "问小欧（看着这个页面回答）"}
            onClick={() => (agentOpen ? setAgentOpen(false) : openAgent())}
            className={cn(agentOpen && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")}
          >
            <Sparkles />
          </ToolbarIcon>

          <ToolbarIcon
            label={assistantOpen ? "关闭填写助手" : "打开填写助手（侧边栏）"}
            onClick={() => (assistantOpen ? closePanel() : openPanel())}
            className={cn(assistantOpen && "bg-primary/10 text-primary hover:bg-primary/15 hover:text-primary")}
          >
            {assistantOpen ? <PanelRightClose /> : <PanelRight />}
          </ToolbarIcon>

          <DropdownMenu open={moreOpen} onOpenChange={setMoreOpen}>
            <DropdownMenuTrigger render={<ToolbarIcon label="更多" />}>
              <MoreVertical />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-64">
              <DropdownMenuItem onClick={() => void bridge.newTab().then(() => setTimeout(() => addressRef.current?.focus(), 80))}><Plus />新建标签页<DropdownMenuShortcut>{mod}T</DropdownMenuShortcut></DropdownMenuItem>
              {bridge.tabReopenClosed && (
                <DropdownMenuItem onClick={() => void bridge.tabReopenClosed?.()}><History />重新打开关闭的标签<DropdownMenuShortcut>{mod}⇧T</DropdownMenuShortcut></DropdownMenuItem>
              )}
              {lastSessionTabs.length > 0 && bridge.restoreSession && (
                <DropdownMenuItem onClick={() => { setLastSessionTabs([]); void bridge.restoreSession?.(); }}>
                  <History />恢复上次未关标签页 ({lastSessionTabs.length})
                </DropdownMenuItem>
              )}
              <DropdownMenuSeparator />
              <div className="flex items-center gap-1 px-1.5 py-1 text-sm">
                <span className="flex-1">缩放</span>
                <button type="button" aria-label="缩小网页" disabled={!currentUrl} onClick={() => bridge.zoomOut()} className="grid size-7 place-items-center rounded-md hover:bg-muted disabled:opacity-40"><Minus className="size-4" /></button>
                <button type="button" title="还原为 100%" disabled={!currentUrl} onClick={() => bridge.zoomReset()} className="h-7 w-12 rounded-md text-center text-xs tabular-nums hover:bg-muted disabled:opacity-40">{zoomPercent}%</button>
                <button type="button" aria-label="放大网页" disabled={!currentUrl} onClick={() => bridge.zoomIn()} className="grid size-7 place-items-center rounded-md hover:bg-muted disabled:opacity-40"><Plus className="size-4" /></button>
                <button type="button" aria-label="全屏浏览" title={expanded ? "退出全屏浏览" : "全屏浏览"} onClick={() => { setMoreOpen(false); setExpanded(!expanded); }} className="ml-1 grid size-7 place-items-center rounded-md border hover:bg-muted"><Maximize2 className="size-3.5" /></button>
              </div>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!currentUrl} onClick={() => { setFindOpen(true); setTimeout(() => findRef.current?.select(), 50); }}><Search />在页面中查找…<DropdownMenuShortcut>{mod}F</DropdownMenuShortcut></DropdownMenuItem>
              <DropdownMenuItem disabled={capturing || !currentUrl} onClick={handleCapture}><Bookmark />收藏为候选岗位</DropdownMenuItem>
              <DropdownMenuItem disabled={startingTailor || !currentUrl} onClick={() => void handleTailor()}><Wand2 />按这个岗位定制简历…</DropdownMenuItem>
              <DropdownMenuItem disabled={!currentUrl} onClick={() => { setMarkRecognition(null); setMarkOpen(true); }}><Send />记为已投递…</DropdownMenuItem>
              <DropdownMenuItem disabled={!currentUrl} onClick={handleScreenshot}><Camera />截图存到投递附件…</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuItem disabled={!currentUrl || otpBusy} onClick={() => void fillEmailOtp()}><MailCheck />读取邮箱验证码并填入</DropdownMenuItem>
              <DropdownMenuItem disabled={savingCorrections || busy || !currentUrl} onClick={handleSaveCorrections}><Check />{savingCorrections ? "检测中…" : "核对本页变化"}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => openPanel("pending")}><NotebookPen />打开待核对变化{pendingChangeCount ? `（${pendingChangeCount}）` : ""}</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setPortalOpen(true)}><Radar />设置进度同步…</DropdownMenuItem>
              <DropdownMenuItem onClick={() => setPasswordsOpen(true)}><KeyRound />密码管理…</DropdownMenuItem>
              <DropdownMenuSeparator />
              <DropdownMenuSub>
                <DropdownMenuSubTrigger><Wrench />导出与排查工具</DropdownMenuSubTrigger>
                <DropdownMenuSubContent className="w-60">
                  <DropdownMenuItem onClick={() => void handleExportApplications()}><Download />导出已投企业与岗位 (.xlsx)</DropdownMenuItem>
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => bridge.openExternal()}><ExternalLink />在系统浏览器中打开</DropdownMenuItem>
                  <DropdownMenuItem disabled={!currentUrl} onClick={() => { void bridge.copyUrl(); toast.success("链接已复制"); }}><Copy />复制链接</DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => bridge.clearMarks()}><Eraser />清除填写标记</DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!currentUrl}
                    onClick={async () => {
                      try {
                        const res = await bridge.captureSample();
                        toast.success(`已存下这页的表单结构（${res.fields} 个字段，不含你填的内容），文件夹已打开——把这个文件发给开发者就能复现问题`, { duration: 8000 });
                      } catch (error) {
                        toast.error(error instanceof Error ? error.message.replace(/^Error invoking remote method '[^']+': (Error: )?/, "") : "没存下来");
                      }
                    }}
                  ><Bug />这页没填好？存一份表单样本</DropdownMenuItem>
                  <DropdownMenuItem
                    disabled={!currentUrl}
                    onClick={async () => {
                      try {
                        const result = await bridge.exportFormStructure();
                        toast.success(`已导出表单结构（${result.fields} 个字段），文件在「下载」文件夹；已去掉填写内容和个人资料，可发给开发者排查`);
                      } catch (err) {
                        toast.error(err instanceof Error ? err.message : "导出失败");
                      }
                    }}
                  ><FileCode />导出表单结构（反馈填错用）</DropdownMenuItem>
                </DropdownMenuSubContent>
              </DropdownMenuSub>
              <DropdownMenuSeparator />
              <DropdownMenuItem onClick={async () => { await bridge.clearHistory(); setHistory([]); toast.success("最近访问已清空"); }}><Trash2 />清空最近访问</DropdownMenuItem>
              <DropdownMenuItem
                variant="destructive"
                onClick={async () => {
                  if (!window.confirm("会清掉网申浏览器里所有网站的登录状态和缓存（不影响 App 自己的数据），确定？")) return;
                  await bridge.clearSiteData();
                  toast.success("已退出所有网站登录");
                }}
              >
                <LogOut />退出所有网站登录
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>

        {findOpen && (
          <div className="flex h-9 shrink-0 items-center justify-end gap-1.5 border-b bg-card px-3">
            <Search className="size-3.5 text-muted-foreground" />
            <input
              ref={findRef}
              type="text"
              data-slot="find-input"
              value={findText}
              aria-label="在页面中查找"
              onChange={(e) => {
                setFindText(e.target.value);
                runFind(e.target.value);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  runFind(findText, !e.shiftKey, true);
                } else if (e.key === "Escape") {
                  closeFind();
                }
              }}
              placeholder="在页面中查找"
              className="h-7 w-56 rounded-md border bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
            />
            <span className="w-14 text-center text-xs text-muted-foreground tabular-nums">
              {findText ? (findResult ? `${findResult.active}/${findResult.total}` : "…") : ""}
            </span>
            <ToolbarIcon label="上一个" className="size-7" disabled={!findText} onClick={() => runFind(findText, false, true)}><ChevronUp /></ToolbarIcon>
            <ToolbarIcon label="下一个" className="size-7" disabled={!findText} onClick={() => runFind(findText, true, true)}><ChevronDown /></ToolbarIcon>
            <ToolbarIcon label="关闭查找" className="size-7" onClick={closeFind}><X /></ToolbarIcon>
          </div>
        )}

        {(() => {
          const activeAp = activeAutopilotState;
          const visible = autopilotOpen || (!activeAp?.quietLook && (!!activeAp?.running || (!!activeAp && activeAp.phase !== "idle" && activeAp.phase !== "stopped")));
          if (!visible || !bridge.autopilotStart) return null;
          return (
            <AutopilotBar
              state={activeAp}
              mode={activeAp?.running ? activeAp.mode : autopilotMode}
              onModeChange={setAutopilotMode}
              hasPage={!!currentUrl}
              disabled={busy}
              validationReport={activeValidationReport}
              repairing={repairingTab}
              validating={validatingTab}
              locating={locatingTab}
              locateCursor={locateCursor && locateCursor.tabId === tabsState.activeId ? { index: locateCursor.index, total: locateCursor.total } : null}
              maxDrawerHeight={maxDrawerHeight}
              onStart={() => {
                triggerAgentAutopilot();
              }}
              onConfirm={() => void bridge.autopilotConfirm?.(tabsState.activeId ?? undefined)}
              onResume={() => void bridge.autopilotResume?.(tabsState.activeId ?? undefined)}
              onStop={() => {
                void bridge.autopilotStop?.(tabsState.activeId ?? undefined);
                if (activeAp?.phase === "ready_to_submit") setAutopilotOpen(false);
              }}
              onValidate={bridge.autopilotValidate ? () => void handleValidatePage() : undefined}
              onRepair={bridge.autopilotRepair ? () => void handleRepairValidation() : undefined}
              onLocateIssue={(issueId) => void handleLocateIssue(issueId)}
              onAskAssistant={(item) => {
                openAgent(
                  `请帮我补齐或修复页面上的「${item.label}」栏目，当前页面提示：${item.message}。请调用 draft_page_answers 生成修正后的内容并设置 overwrite: true（如果资料里确实没有且非高敏必填项，请用 kind: "missing_input" 让我行内输入）。`,
                  true
                );
              }}
              onLayoutChange={requestBoundsSync}
              onClose={() => setAutopilotOpen(false)}
            />
          );
        })()}

        {showBanner("autofillBusy") && status && (status.phase === "scanning" || status.phase === "ai") && busy && (
          <Infobar
            tone="info"
            icon={<Loader2 className="animate-spin" />}
            actions={<Button size="xs" variant="outline" onClick={() => void bridge.cancelAutofill(tabsState.activeId ?? undefined)}>暂停</Button>}
          >
            {status.phase === "ai" ? (
              <AiProgress active className="space-y-1" expectedSeconds={30} stages={["基础资料已填，AI 正在生成回答…", "正在从简历中核对信息…", "AI 仍在生成，请稍候…"]} />
            ) : (
              <span className="text-muted-foreground">{status.message}</span>
            )}
          </Infobar>
        )}
        {savedBatchCount > 0 && !tabsState.batchRunning && (
          <Infobar
            tone="info"
            icon={<Play />}
            onClose={() => { setSavedBatchCount(0); void bridge?.clearSavedBatchQueue?.(); }}
            closeLabel="忽略上次队列"
            actions={<Button size="xs" onClick={() => { setSavedBatchCount(0); void bridge?.resumeBatchQueue?.(); }}><Play />断点续投（{savedBatchCount}）</Button>}
          >
            上次批量投递还有 {savedBatchCount} 个未完成岗位，点击可直接从断点继续打开并预填。
          </Infobar>
        )}
        {showBanner("autofillPaused") && status?.phase === "error" && status.message.startsWith("已暂停") && (
          <Infobar
            tone="info"
            icon={<Pause />}
            onClose={dismissStatus}
            closeLabel="收起"
            actions={<Button size="xs" disabled={busy} onClick={() => handleAutofill(lastFill.current)}><Play />继续填写</Button>}
          >
            已暂停，填好的内容都留着。可以先在网页上改一改、补一补，再点「继续填写」——已经有内容的框不会被覆盖。
          </Infobar>
        )}
        {showBanner("autofillDone") && status && (status.phase === "done" || (status.phase === "error" && !status.message.startsWith("已暂停"))) && (
          <Infobar
            tone={status.phase === "error" ? "danger" : status.summary?.manual ? "warning" : "success"}
            icon={status.phase === "error" ? <TriangleAlert /> : status.summary?.manual ? <ListChecks /> : <Check />}
            onClose={dismissStatus}
            closeLabel="收起填写结果"
            actions={status.details?.length || status.summary?.excluded || status.summary?.expandable?.length || unfilledTargetIds.length > 0 || (activeValidationReport?.total ?? 0) > 0 || (status.phase === "done" && (status.summary?.filled ?? 0) > 0) ? <>
              {!!status.summary?.expandable?.length && <Button size="xs" onClick={() => handleAutofill({ expandBlocks: true })} disabled={busy} title={`点页面上的「添加」补出${status.summary.expandable.join("、")}，再接着填（只这一次，不改「自动补齐栏目」设置）`}>补齐栏目再填</Button>}
              {bridge.autopilotRepair && (activeValidationReport?.repairableCount ?? 0) > 0 && (
                <Button size="xs" onClick={() => void handleRepairValidation()} disabled={busy || repairingTab} title="调用安全校验自愈修复可自动修正的格式/档案项，修复后自动复检">
                  {repairingTab ? <Loader2 className="animate-spin" /> : <Wand2 />}
                  {repairingTab ? "自愈中…" : `一键自愈 (${activeValidationReport!.repairableCount})`}
                </Button>
              )}
              {((activeValidationReport?.total ?? 0) > 0 || unfilledTargetIds.length > 0) && (
                <Button size="xs" variant="outline" onClick={() => void handleLocateIssue()} disabled={busy || locatingTab} title="高亮红框并平滑滚动聚焦到首个或下一处报错/未填项">
                  <Crosshair />
                  {(activeValidationReport?.total ?? 0) > 0
                    ? `定位报错/未填（${activeValidationReport!.total}）`
                    : `定位未填项（${unfilledTargetIds.length}）`}
                </Button>
              )}
              {status.phase === "done" && (status.summary?.unfilledForAi ?? Math.max(0, (status.summary?.manual ?? 0) - (status.summary?.deliberate ?? 0))) > 0 && (
                <Button size="xs" onClick={() => handleAutofill({ aiMode: "fill" })} disabled={busy} title="仅对剩余非高敏空白字段调用 AI API 补填（会消耗 API 额度）"><Sparkles />AI 补填剩余</Button>
              )}
              {status.phase === "done" && ((status.summary?.unfilledForAi ?? Math.max(0, (status.summary?.manual ?? 0) - (status.summary?.deliberate ?? 0))) > 0 || (status.summary?.preflight?.validationErrors ?? 0) > 0) && (
                <Button size="xs" variant="outline" onClick={handleAskXiaoouFillRemaining} disabled={busy} title="让小欧结合简历与页面剩余字段直接生成可一键填入的精准答案"><Bot />让小欧帮填剩余项</Button>
              )}
              {!!status.summary?.excluded && <Button size="xs" onClick={() => { setFillModules([...ALL_FILL_MODULES]); handleAutofill({ modules: [...ALL_FILL_MODULES] }); }} disabled={busy}>全部模块再填一次</Button>}
              {status.phase === "done" && (status.summary?.filled ?? 0) > 0 && <Button size="xs" variant="ghost" onClick={() => void handleUndoAutofill()} disabled={busy} title="撤回刚自动填写的字段，保留你手填的内容"><Undo2 />撤销刚填</Button>}
              {!!status.details?.length && <Button size="xs" variant="outline" onClick={() => openPanel("result")}>{status.summary?.manual ? "查看待手填" : "查看结果"}</Button>}
            </> : undefined}
          >
            <span title={status.message}>
              {status.summary
                ? (() => {
                    const s = status.summary;
                    const aiRemaining = s.unfilledForAi ?? Math.max(0, (s.manual ?? 0) - (s.deliberate ?? 0));
                    const body = `已填 ${s.filled}${s.totalFillable ? ` / ${s.totalFillable}` : ""} 项${s.aiMode === "cache" || s.aiMode === "off" || s.aiSkipped ? "（本地 0 API 模式）" : ""}${s.addedBlocks ? ` · 自动添段 +${s.addedBlocks}` : ""}${s.dynamicFilled ? ` · 动态补填 +${s.dynamicFilled}` : ""}${s.aiFilled ? ` · AI 兜底 +${s.aiFilled}` : ""}${s.healed ? ` · 校验自愈 +${s.healed}` : ""}${s.preserved ? ` · 保留原有 ${s.preserved} 项` : ""}${s.manual ? ` · 待手填 ${s.manual} 项${s.deliberate ? `（含 ${s.deliberate} 项身份证/他人信息，故意不填）` : ""}` : " · 全部填满！"}${s.excluded ? ` · 范围外 ${s.excluded} 项` : ""}${s.uploaded ? ` · 已上传 ${s.uploaded} 份文件${s.uploadedAttachments?.length ? `（含${s.uploadedAttachments.join("、")}）` : ""}` : ""}`;
                    const endPunct = body.endsWith("！") ? "" : "。";
                    const aiHint = s.aiMode !== "fill" && aiRemaining > 0 ? `还有 ${aiRemaining} 项可点「AI 补填剩余」。` : "";
                    return `${body}${endPunct}${aiHint}提交前请核对网页上的紫色框。`;
                  })()
                : status.message}
            </span>
            {/* The steps left to the applicant used to sit only in the hover title. */}
            {!!status.summary?.notes?.length && <span className="block text-muted-foreground">{status.summary.notes.join("；")}</span>}
          </Infobar>
        )}
        {showBanner("pageProblem") && pageProblem && pageProblem.tabId === tabsState.activeId && (
          <Infobar
            tone={pageProblem.kind === "hang" ? "warning" : "danger"}
            icon={<TriangleAlert />}
            onClose={() => setPageProblem(null)}
            actions={<Button size="xs" variant="outline" onClick={() => { setPageProblem(null); void bridge?.reload(); }}><RotateCw />重新加载</Button>}
          >
            {pageProblemText(pageProblem)}
          </Infobar>
        )}
        {showBanner("capturing") && capturing && (
          <Infobar tone="info" icon={<Loader2 className="animate-spin" />}>
            <AiProgress active className="space-y-1" expectedSeconds={15} stages={["正在读页面正文…", "AI 正在解析岗位…"]} />
          </Infobar>
        )}
        {showBanner("detectedForm") && detected && !busy && detected.tabId === tabsState.activeId && (
          <Infobar
            tone="info"
            icon={<Sparkles />}
            onClose={() => {
              void bridge.dismissForm({ tabId: detected.tabId, signature: detected.signature });
              setDetected(null);
            }}
            closeLabel="这页不用填"
            actions={<Button size="xs" onClick={triggerUnifiedOneClickFill}><Sparkles />一键填写</Button>}
          >
            {detected.typing ? <>你在手动填写，这页还有 {detected.count} 个空着的字段，可以一键填好（你已经填的不会动）。</> : <>这页有 {detected.count} 个可以自动填写的字段。</>}
          </Infobar>
        )}
        {showBanner("recordedBar") && recordedBar && recordedBar.tabId === tabsState.activeId && (
          <Infobar
            tone="success"
            icon={<Check />}
            onClose={() => setRecordedBar(null)}
            closeLabel="知道了"
            actions={<>
              {readyConfirmCount > 0 && (
                <Button size="xs" onClick={() => void handleNextReadyTab()}>
                  <ArrowUpRight />
                  下一个待核对 ({readyConfirmCount})
                </Button>
              )}
              <Button size="xs" variant="outline" onClick={() => router.push(`/applications/${encodeURIComponent(recordedBar.id)}`)}>打开这条投递</Button>
              <Button size="xs" variant="outline" onClick={() => void undoRecorded()}><Undo2 />撤销</Button>
            </>}
          >
            {recordedBar.auto ? "已自动记为投递" : "已记为投递"}：
            <span className={cn("mr-1 inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium align-middle", RECRUITMENT_TYPE_META[recordedBar.recruitmentType].badgeClass)}>
              {recordedBar.recruitmentType}
            </span>
            <strong className="font-medium">{recordedBar.label}</strong>{recordedBar.note ? <>。{recordedBar.note}。</> : "。"}
          </Infobar>
        )}
        {showBanner("tailoredResume") && tailoredHere && resumeVersionId !== tailoredHere.resumeVersionId && !skippedTailored.includes(tailoredHere.site) && !submitted && !recordedBar && (
          <Infobar
            icon={<Wand2 />}
            onClose={() => setSkippedTailored((list) => [...list, tailoredHere.site])}
            closeLabel="这次不用"
            actions={<Button size="xs" onClick={() => { selectResumeVersion(tailoredHere.resumeVersionId); toast.success(`一键填写改用「${tailoredHere.name}」`); }}>用定制的简历</Button>}
          >
            你为「{tailoredHere.label}」定制了简历「{tailoredHere.name}」。这个网站一键填写要用它吗？
          </Infobar>
        )}
        {showBanner("setupRecommendation") && !(tailoredHere && resumeVersionId !== tailoredHere.resumeVersionId && !skippedTailored.includes(tailoredHere.site)) &&
          pageIntel?.url === currentUrl &&
          pageIntel.recommendation &&
          !dismissedIntel.has(`rec:${currentUrl}`) &&
          !submitted &&
          !recordedBar && (
            <Infobar
              icon={<Wand2 />}
              onClose={() => setDismissedIntel((prev) => new Set(prev).add(`rec:${currentUrl}`))}
              closeLabel="保持当前设置"
              actions={
                <Button
                  size="xs"
                  onClick={() => {
                    const rec = pageIntel.recommendation!;
                    if (rec.resumeVersionId) selectResumeVersion(rec.resumeVersionId);
                    if (rec.variantId) selectVariantChoice(rec.variantId);
                    toast.success(
                      `已切换${rec.resumeName ? `简历「${rec.resumeName}」` : ""}${rec.resumeName && rec.variantName ? " · " : ""}${rec.variantName ? `方案「${rec.variantName}」` : ""}`
                    );
                  }}
                >
                  一键切换匹配配置
                </Button>
              }
            >
              {pageIntel.recommendation.reason}，建议改用
              {pageIntel.recommendation.resumeName ? `简历「${pageIntel.recommendation.resumeName}」` : ""}
              {pageIntel.recommendation.resumeName && pageIntel.recommendation.variantName ? "、" : ""}
              {pageIntel.recommendation.variantName ? `资料方案「${pageIntel.recommendation.variantName}」` : ""}。
            </Infobar>
          )}
        {showBanner("eligibilityWarning") && pageIntel?.url === currentUrl &&
          pageIntel.warnings.length > 0 &&
          !dismissedIntel.has(`warn:${currentUrl}`) &&
          !submitted &&
          !recordedBar && (
            <Infobar
              tone="warning"
              icon={<TriangleAlert />}
              onClose={() => setDismissedIntel((prev) => new Set(prev).add(`warn:${currentUrl}`))}
              closeLabel="知道了"
            >
              <span className="font-medium">投递前提醒：</span>
              {pageIntel.warnings.map((w) => w.message).join("；")}。
            </Infobar>
          )}
        {showBanner("submitted") && submitted && submitted.tabId === tabsState.activeId && (
          <Infobar
            tone="success"
            icon={<Check />}
            onClose={() => { setSubmitted(null); setSubmittedRecognition(null); }}
            closeLabel="不是投递成功"
            actions={(() => {
              const result = submittedRecognition?.tabId === submitted.tabId ? submittedRecognition.result : null;
              const currentTrack: RecruitmentType = submittedRecognition?.tabId === submitted.tabId && submittedRecognition.recruitmentType ? submittedRecognition.recruitmentType : "秋招";
              // A file was put on the page that matches no 简历版本: check it rather than record the default.
              const resumeUnsure = !!submittedRecognition?.resume && !submittedRecognition.resume.resumeVersionId && !!submittedRecognition.resume.reason;
              return result?.companyName && result.title && !resumeUnsure ? (
                <>
                  <select
                    aria-label="投递轨道"
                    disabled={recordingSubmitted}
                    value={currentTrack}
                    onChange={(e) => {
                      const nextTrack = e.target.value as RecruitmentType;
                      setSubmittedRecognition((cur) => (cur && cur.tabId === submitted.tabId ? { ...cur, recruitmentType: nextTrack } : cur));
                    }}
                    className="h-7 rounded-md border bg-background px-1.5 text-xs font-medium text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring/50"
                  >
                    {RECRUITMENT_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
                  </select>
                  <Button size="xs" variant="outline" disabled={recordingSubmitted} onClick={reviewSubmitted}>核对后再记…</Button>
                  <Button size="xs" disabled={recordingSubmitted} onClick={() => void recordSubmitted(result, submittedRecognition?.resume ?? null, false, currentTrack)}>{recordingSubmitted ? <Loader2 className="animate-spin" /> : <Send />}{submittedDuplicate ? "再记一条" : "记为已投递"}</Button>
                </>
              ) : (
                <Button size="xs" disabled={!result} onClick={reviewSubmitted}><Send />核对并建档…</Button>
              );
            })()}
          >
            {(() => {
              const result = submittedRecognition?.tabId === submitted.tabId ? submittedRecognition.result : null;
              const currentTrack: RecruitmentType = submittedRecognition?.tabId === submitted.tabId && submittedRecognition.recruitmentType ? submittedRecognition.recruitmentType : "秋招";
              const named = result && (result.companyName || result.title) ? [result.companyName, result.title].filter(Boolean).join(" · ") : "";
              const guess = submittedRecognition?.resume;
              const resumeUnsure = !!guess && !guess.resumeVersionId && !!guess.reason;
              const resumeName = result && !resumeUnsure ? resumeVersions.find((r) => r.id === submittedResumeId())?.name : undefined;
              const trackPill = (
                <span className={cn("mr-1 inline-flex items-center rounded px-1.5 py-0.5 text-[11px] font-medium align-middle", RECRUITMENT_TYPE_META[currentTrack].badgeClass)}>
                  {currentTrack}
                </span>
              );
              return named
                ? resumeUnsure
                  ? <>官网显示“{submitted.evidence}”，识别为 {trackPill}<strong className="font-medium">{named}</strong>。{guess!.reason.replace(/，请选一下$/, "")}，核对一下再记。</>
                  : submittedDuplicate
                    ? <>官网显示“{submitted.evidence}”，识别为 {trackPill}<strong className="font-medium">{named}</strong>。这个岗位之前已经记录过，确实又投了一次的话再记一条。</>
                    : <>官网显示“{submitted.evidence}”，识别为 {trackPill}<strong className="font-medium">{named}</strong>{resumeName ? <>，简历「{resumeName}」</> : null}。确实提交完成的话，一键记进投递记录。</>
                : <>官网显示“{submitted.evidence}”{result ? "" : "，正在识别公司和岗位…"}。确实提交完成的话，把它记进投递记录。</>;
            })()}
          </Infobar>
        )}
        {showBanner("loginOffer") && savedLogins.offer && savedLogins.offer.tabId === tabsState.activeId && (
          <LoginOfferInfobar bridge={bridge} offer={savedLogins.offer} onDone={savedLogins.clearOffer} />
        )}
        {showBanner("otpPrompt") && ((otpPrompt && otpPrompt.tabId === tabsState.activeId) || otpChoices.length > 0) && (
          otpPrompt?.otpKind === "sms" && otpChoices.length === 0 ? (
            <Infobar
              tone="info"
              icon={<Smartphone />}
              onClose={() => { setOtpPrompt(null); setOtpChoices([]); }}
              closeLabel="知道了"
            >
              检测到手机短信验证码输入框，请查看手机短信后直接在网页输入（不会触发邮箱验证码读取）。
            </Infobar>
          ) : (
            <Infobar
              icon={otpBusy ? <Loader2 className="animate-spin" /> : <MailCheck />}
              onClose={() => { setOtpPrompt(null); setOtpChoices([]); }}
              closeLabel="关闭"
              actions={
                <div className="flex flex-wrap items-center gap-1.5">
                  {otpChoices.length > 1 ? (
                    otpChoices.slice(0, 3).map((c) => (
                      <Button key={c.code} size="xs" variant="outline" onClick={() => void fillEmailOtp(c.code)}>
                        填 {c.code}（{c.from.split("@")[0]}）
                      </Button>
                    ))
                  ) : (
                    <Button size="xs" disabled={otpBusy} onClick={() => void fillEmailOtp()}>
                      {otpBusy ? "读取邮箱中…" : "读取邮箱并一键填入"}
                    </Button>
                  )}
                </div>
              }
            >
              {otpChoices.length > 1
                ? `发现多封近期验证码邮件，已优先填入「${otpChoices[0].code}」，也可点击右侧切换：`
                : `检测到当前页面需要填写${otpPrompt?.emailLikely ? "邮箱" : ""}验证码，可直接从绑定邮箱提取最新验证码并填入。`}
            </Infobar>
          )
        )}
        <SiteBanner
          bridge={bridge}
          url={currentUrl}
          title={activeTab?.title ?? ""}
          loading={!!activeTab?.loading}
          sites={knownSites}
          onPickPortalCompany={() => setPortalOpen(true)}
          hideApplied={!!submitted || (!!currentUrl && recordedPages.includes(currentUrl))}
        />
        {(queuedCount > 0 || (showAllInfobars && activeBannerIds.length > 1)) && (
          <div className="flex items-center justify-between gap-2 border-b bg-muted/55 px-3 py-1 text-[11px] text-muted-foreground">
            <span>
              {showAllInfobars
                ? `已展开全部 ${activeBannerIds.length} 条页面提示`
                : `另有 ${queuedCount} 条页面提示已折叠（按重要度只显示最关键 1 条，免挡网页）`}
            </span>
            <button
              type="button"
              onClick={() => setShowAllInfobars((prev) => !prev)}
              className="shrink-0 font-medium text-primary hover:underline"
            >
              {showAllInfobars ? "只看重要 1 条" : `展开其余 ${queuedCount} 条`}
            </button>
          </div>
        )}
      </div>

      <div className={cn("flex min-h-0 overflow-hidden", (expanded || autoHeight) && "flex-1")}>
        <div
          ref={panelRef}
          role="region"
          aria-label="网页内容"
          style={expanded || autoHeight ? undefined : { height: browserHeight }}
          className={cn("relative min-w-0 flex-1 overflow-hidden bg-card", !(expanded || autoHeight) && "min-h-[26rem]")}
        >
          {/* App-drawn, not a page view: it can stay under an open menu. */}
          {!currentUrl && (
            <>
              <NewTabPage
                links={quickLinks}
                history={history}
                onOpen={openUrl}
                onFocusAddress={() => addressRef.current?.focus()}
                onOpenLists={listsOpen && !agentOpen ? undefined : openLists}
              />
              {lastSessionTabs.length > 0 && bridge.restoreSession && (
                <div className="pointer-events-none absolute inset-x-0 top-3 z-20 flex justify-center px-4">
                  <div className="pointer-events-auto flex max-w-xl items-center gap-2.5 rounded-full border bg-card/95 py-1.5 pr-2 pl-3.5 text-xs shadow-md backdrop-blur">
                    <History className="size-3.5 shrink-0 text-primary" />
                    <span className="truncate text-foreground">
                      上次浏览还有 <strong>{lastSessionTabs.length}</strong> 个未关标签页
                    </span>
                    <Button
                      size="xs"
                      onClick={() => {
                        setLastSessionTabs([]);
                        void bridge.restoreSession?.();
                      }}
                    >
                      恢复上次未关标签页 ({lastSessionTabs.length})
                    </Button>
                    <button
                      type="button"
                      aria-label="忽略上次标签页"
                      onClick={() => {
                        setLastSessionTabs([]);
                        void bridge.dismissLastSession?.();
                      }}
                      className="grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground"
                    >
                      <X className="size-3" />
                    </button>
                  </div>
                </div>
              )}
            </>
          )}
          {showFrozen && (
            // The page's own pixels, a moment old, while App menus cover it.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={frozen.src} alt="" aria-hidden="true" className="absolute inset-0 size-full bg-card object-contain object-left-top" />
          )}
          {overlayOpen && currentUrl && !showFrozen && (
            <p className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">关掉菜单或弹窗后网页就会回来</p>
          )}
        </div>

        {agentMounted && (
          <div data-browser-side-panel="" className={cn("assistant-panel flex w-[min(400px,40vw)] min-w-[320px] shrink-0 flex-col border-l bg-card", !agentOpen && "hidden")} onPointerEnter={refreshFrame}>
            <AgentChat
              askText={agentAsk}
              askSend={agentAskSend || agentAsk === ONE_CLICK_ASK}
              onAskConsumed={() => { setAgentAsk(null); setAgentAskSend(false); }}
              pageContext={agentPageContext}
              captureBrowserScreenshot={bridge ? async () => {
                const res = await bridge.screenshot();
                return res?.dataUrl ? { dataUrl: res.dataUrl, title: res.title } : null;
              } : undefined}
              onFillField={fillDraft}
              onFillFields={fillMultipleDrafts}
              onFillPage={fillPageForAgent}
              onCheckPage={checkPageForAgent}
              onLocateIssue={(issueId) => void handleLocateIssue(issueId)}
              autopilotProgress={activeAutopilotProgress}
              quickQuestions={AGENT_PAGE_QUESTIONS}
              suggestions={AGENT_PAGE_SUGGESTIONS}
              intro={<p className="text-sm text-muted-foreground">我能看到你正在看的这个页面。说「帮我把这份网申填完」，我会自己点投递、每页填好、点下一步，空栏按你的简历补上，停在提交前等你核对；也可以帮你判断岗位值不值得投、写开放题，或同步本页投递进度。</p>}
              header={(
                <div className="shrink-0">
                  {renderSidePanelTabs("agent")}
                  <div className="assistant-head flex items-center gap-2 border-b px-3 py-1.5">
                    <Sparkles className="size-3.5 shrink-0 text-primary" />
                    <p className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{currentUrl ? `看着：${activeTab?.title || currentUrl}` : "打开一个网页后，小欧能看着它回答"}</p>
                  </div>
                </div>
              )}
            />
          </div>
        )}

        {listsOpen && !agentOpen && (
          <div data-browser-side-panel="" data-lists-panel="" className="assistant-panel flex w-[min(380px,38vw)] min-w-[300px] shrink-0 flex-col border-l bg-card" onPointerEnter={refreshFrame}>
            <MdListsPanel
              currentUrl={currentUrl}
              onOpenUrl={(url) => { void openFromLists(url); }}
              onClose={() => setListsPanel(false)}
              onSwitchTab={(tabId) => { void bridge.switchTab(tabId); }}
              listTabMap={listTabMap}
              activeTabId={tabsState.activeId}
              tabs={tabsState.tabs}
              autopilotStates={autopilotStates}
              appliedVersion={appliedVersion}
              headerTabs={renderSidePanelTabs("lists")}
            />
          </div>
        )}

        {assistantOpen && (
          <div data-browser-side-panel="" className="flex shrink-0 flex-col border-l bg-card" onPointerEnter={refreshFrame}>
            {renderSidePanelTabs("assistant")}
            <div className="flex min-h-0 flex-1">
              <ApplicationAssistant
              key={activeTab?.id ?? "none"}
              bridge={bridge}
              status={status}
              busy={busy}
              hasPage={!!currentUrl}
              currentUrl={currentUrl ?? undefined}
              resumeId={resumeVersionId}
              variantId={variantChoice}
              positionId={positionId}
              resumeVersions={resumeVersions}
              activeTabInfo={activeTab ?? null}
              onResumeChange={selectResumeVersion}
              tab={assistantTab}
              onTab={setAssistantTab}
              onClose={closePanel}
              onPosition={(id) => {
                if (activeTab) {
                  setJobBindings((bindings) => ({ ...bindings, [activeTab.id]: id }));
                  void bridge.bindPosition?.(id || null, activeTab.id);
                }
                setStatus(null);
              }}
              onPreview={(extra) => handleAutofill({ mode: "preview", ...extra })}
              onRegion={() => void handleRegionFill()}
              onApply={(options) => handleAutofill(options)}
              settings={settingsPanel}
              onOpenProfile={() => router.push("/settings?tab=autofill")}
              pendingCount={pendingChangeCount}
              pendingRefreshToken={pendingRefreshToken}
              onPendingCountChange={setPendingChangeCount}
              onOpenSettingsPending={() => router.push("/settings?tab=autofill#pending-application-changes")}
              validationReport={activeValidationReport}
              repairing={repairingTab}
              onRepairValidation={bridge.autopilotRepair ? () => void handleRepairValidation() : undefined}
              onLocateValidationIssue={(id) => void handleLocateIssue(id)}
              />
            </div>
          </div>
        )}
      </div>

      <PasswordManagerDialog bridge={bridge} open={passwordsOpen} onOpenChange={setPasswordsOpen} />

      <PendingConfirmDialog
        open={pendingListOpen}
        onOpenChange={setPendingListOpen}
        tabs={tabsState.tabs}
        activeId={tabsState.activeId}
        batchRunning={!!tabsState.batchRunning}
        bridge={bridge}
        resumeVersionId={resumeVersionId || undefined}
        fillOptions={{ expandBlocks, saveBlocks: expandBlocks && saveBlocks, variantId: variantChoice || undefined, modules: fillModules }}
        onRefillTab={async (tab) => {
          await bridge.switchTab(tab.id);
          activeIdRef.current = tab.id;
          setPendingListOpen(false);
          handleAutofill({
            forceRefill: true,
            resumeVersionId: tab.resumeVersionId || undefined,
            variantId: tab.variantId || undefined,
            positionId: tab.positionId || tab.batchMeta?.positionId || jobBindings[tab.id] || undefined,
          }, tab.id);
        }}
      />

      {portalOpen && (
        <PortalSyncDialog
          open={portalOpen}
          onOpenChange={setPortalOpen}
          currentUrl={currentUrl}
          currentTitle={activeTab?.title ?? null}
          companies={portalCompanies}
        />
      )}

      {markOpen && (
        <MarkAppliedFromBrowserDialog
          open={markOpen}
          onOpenChange={setMarkOpen}
          pageUrl={currentUrl ?? ""}
          positions={poolPositions}
          sites={identitySites}
          initialPositionId={positionId || undefined}
          initialRecognition={markRecognition}
          initialResumeId={resumeVersionId || undefined}
          resumeVersions={resumeVersions}
          onRecorded={() => {
            if (currentUrl) setRecordedPages((list) => [...list, currentUrl]);
            if (activeTab) setJobBindings((bindings) => { const next = { ...bindings }; delete next[activeTab.id]; return next; });
            setAppliedVersion((v) => v + 1);
          }}
        />
      )}

      {shotOpen && shot && (
        <ScreenshotDialog
          open={shotOpen}
          onOpenChange={setShotOpen}
          shot={shot}
          applications={applications}
        />
      )}

      {captureInitial && (
        <PositionFormDialog captureMode
          key={captureKey}
          mode="create"
          initial={captureInitial}
          open={captureOpen}
          onOpenChange={setCaptureOpen}
        />
      )}
    </div>
  );
}
