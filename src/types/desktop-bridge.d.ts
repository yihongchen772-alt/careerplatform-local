import type {
  AutopilotLocateResult,
  AutopilotMode,
  AutopilotRepairResult,
  AutopilotTabState,
  AutopilotValidationReport,
  PageStateSnapshot,
} from "@/lib/autopilot-engine";

export type DesktopBridgeTabFillState = {
  /** needs_user: 领航 stopped on purpose for the applicant (an unknown site's 投递, a 验证码, a 协议勾选). */
  status: "idle" | "queued" | "loading" | "filling" | "ready" | "needs_login" | "needs_user" | "recorded" | "error" | "skipped";
  filled: number;
  manual: number;
  deliberate?: number;
  uploaded: number;
  uploadedNames?: string[];
  message?: string;
  updatedAt: number;
};

export type DesktopBridgeTabBatchMeta = {
  positionId?: string;
  company?: string;
  title?: string;
  sourceLabel?: string;
};

export type DesktopBridgeBatchJob = {
  url: string;
  positionId?: string;
  company?: string;
  title?: string;
  sourceLabel?: string;
};

export type DesktopBridgeTab = {
  id: number;
  url: string;
  initialUrl?: string | null;
  title: string;
  loading: boolean;
  canGoBack: boolean;
  canGoForward: boolean;
  zoomFactor: number;
  pinned?: boolean;
  muted?: boolean;
  /** The site's icon as a data URL, once the page reports one. */
  favicon?: string | null;
  fillState?: DesktopBridgeTabFillState | null;
  batchMeta?: DesktopBridgeTabBatchMeta | null;
  positionId?: string | null;
  resumeVersionId?: string | null;
  variantId?: string | null;
  attachmentOverrides?: Record<string, string>;
  lastStatus?: DesktopBridgeAutofillStatus | null;
};

export type DesktopBridgeSessionEntry = {
  url: string;
  title: string;
  pinned?: boolean;
  positionId?: string;
  resumeVersionId?: string;
  variantId?: string;
  active?: boolean;
};

export type DesktopBridgeTabsState = { tabs: DesktopBridgeTab[]; activeId: number | null; batchRunning?: boolean };

/** Where an autofilled value came from — matches the outline colour on the page. */
export type DesktopBridgeFillSource = "profile" | "memory" | "ai" | "manual" | "prefilled" | "excluded";

export type DesktopBridgeAutofillModule = "basic" | "education" | "experience" | "project" | "award" | "campus" | "skill" | "questions" | "other" | "resume" | "attachment";

export type FillProposal = { id: string; fieldKey: string; label: string; section?: string; value: string; selected: boolean; eligible: boolean; source: string; ref: string; required?: boolean; maxLength?: number | null; options?: string[]; note: string; edited?: boolean; remember?: boolean };
export type FillRecordBlock = { id: string; label: string; note: string; fieldIds: string[]; choices: { ref: string; label: string; values: Record<string, { value: string; ref: string }> }[] };
export type FillPlan = { id: string; url: string; proposals: FillProposal[]; choices: { ref: string; label: string; value: string }[]; blocks?: FillRecordBlock[]; uploadResume: boolean; uploadAttachments?: boolean; contextKey: string; positionId?: string; resumeVersionId?: string; variantId?: string };
export type ApplicationSnapshotField = {
  id: string;
  label: string;
  section?: string;
  tag: string;
  type: string;
  required?: boolean;
  filled: boolean;
  value?: string;
  options?: string[];
  maxLength?: number;
  validationError?: string;
};

export type ApplicationSnapshot = {
  fields: { label: string; value: string }[]; url: string; positionId?: string; resumeVersionId?: string; variantId?: string; contextKey?: string;
  /** The current page's title, visible text (capped) and og:site_name, and this tab's earlier pages. */
  title?: string; text?: string; siteName?: string; history?: { url: string; title: string }[];
  /** Resume files that went onto this tab's pages, newest first: by 一键填写 (with its version) or picked/dropped by hand (name, size). */
  uploads?: { by: "autofill" | "page"; at: number; resumeVersionId?: string; name?: string; size?: number; url?: string }[];
  /** The last job description page this tab showed. */
  jdPage?: { url: string; title: string; text: string; headings?: string[]; at: number } | null;
  /** When the applicant last pressed a real send button (提交 / 投递…) in this tab. */
  lastSendAt?: number | null;
  /** Detailed interactive schema & validation state (only populated when requested with `{ detailed: true }`). */
  formFields?: ApplicationSnapshotField[];
  uploadSlots?: { label: string; fileKind: string; uploaded: boolean }[];
};
export type DesktopBridgeRegion = { x: number; y: number; width: number; height: number };
export type DesktopBridgeAutofillOptions = {
  mode?: "preview" | "apply";
  positionId?: string;
  regenerate?: boolean;
  questionIds?: string[];
  previewEdits?: { id: string; value: string; selected: boolean; ref?: string; remember?: boolean; edited?: boolean }[];
  answerLength?: number;
  planId?: string;
  approved?: { id: string; value: string; ref?: string; remember?: boolean; edited?: boolean }[];
  uploadResume?: boolean;
  uploadAttachments?: boolean;
  /** Re-fill fields previously populated by autofill while keeping manual user edits and site defaults untouched. */
  forceRefill?: boolean;
  allowBackground?: boolean;
  /** Only fill these modules; omitted = all, empty = none. */
  modules?: DesktopBridgeAutofillModule[];
  /** 框选填写: only the fields inside this box (page viewport pixels). */
  region?: DesktopBridgeRegion;
  /** Press the page's 添加 button when the profile has more 教育/实习/项目 rows than blocks shown. */
  expandBlocks?: boolean;
  /** Tick 「我已阅读并同意…」 boxes too (the applicant's own setting, off by default). */
  agreeTerms?: boolean;
  /** After an added entry is filled cleanly, press its own 保存 and go on to the next one. Never a 提交. */
  saveBlocks?: boolean;
  /** 简历版本 id; omitted = the active tab's bound resume or the UI dropdown choice. */
  resumeVersionId?: string;
  /** AI mode for filling: "off" (local rules only), "cache" (default: local rules + memory/cache, 0 LLM calls), "fill" (allow LLM API for remaining non-private blanks). */
  aiMode?: "off" | "cache" | "fill";
  /** 网申资料方案 id; omitted = the default profile. */
  variantId?: string;
};

export type DesktopBridgeAutofillStatus = {
  tabId?: number;
  phase: "scanning" | "ai" | "done" | "error" | "preview";
  message: string;
  plan?: FillPlan;
  summary?: {
    filled: number;
    totalFillable?: number;
    manual: number; /** Of `manual`: 身份证 / 家庭成员 etc. left on purpose. */ deliberate?: number; preserved: number; excluded: number; uploaded: number;
    dynamicFilled?: number;
    aiFilled?: number;
    aiMode?: "off" | "cache" | "fill";
    aiCalls?: number;
    aiSkippedCount?: number;
    unfilledForAi?: number;
    aiSkipped?: boolean;
    aiCallsMade?: number;
    addedBlocks?: number;
    unfilledRequiredIds?: string[];
    unfilledIds?: string[];
    healed?: number;
    uploadedAttachments?: string[];
    /** What needs a next step from the applicant (保存 an opened section, a cut-short text, a value the page had differently). */
    notes?: string[];
    /** Modules the page shows short of rows, with an 「添加」 waiting, while 自动补齐栏目 is off. */
    expandable?: string[];
    /** Compact pre-submit risk check metrics. */
    preflight?: {
      requiredMissing: number;
      validationErrors: number;
      conflicts: number;
      shortened: number;
      reviewCount: number;
      uploaded: number;
    };
    /** AI-discovered reusable fieldKey → profile ref mapping suggestions. */
    schemaSuggestions?: {
      id: string;
      fieldKey?: string;
      label: string;
      suggestedProfileRef: string;
      confidence?: "high" | "medium" | "low";
      reason?: string;
    }[];
  };
  details?: { id?: string; mappingKey?: string; label: string; state: string; source?: DesktopBridgeFillSource; confidence?: "high" | "medium" | "low"; value?: string }[];
};

export type DesktopBridgeInspectorAction = {
  tabId: number;
  action: "undo-field" | "remember-field" | "ask-xiaoou";
  fieldId: string;
  mappingKey?: string;
  label: string;
  value?: string;
  crossSite?: boolean;
  isChoice?: boolean;
  pageUrl?: string;
  source?: string;
  confidence?: string;
  undone?: boolean;
};

export type DesktopBridgeAutopilotRepairOptions = {
  tabId?: number;
  resumeVersionId?: string;
  variantId?: string;
  positionId?: string;
};

export type DesktopBridgeAutopilotLocateOptions = {
  tabId?: number;
  index?: number;
  focusId?: string;
  refresh?: boolean;
};

export type DesktopBridgeAutopilotStartOptions = {
  tabId?: number;
  mode?: AutopilotMode;
  maxSteps?: number;
  resumeVersionId?: string;
  variantId?: string;
  positionId?: string;
  modules?: DesktopBridgeAutofillModule[];
  expandBlocks?: boolean;
  /** Tick 「我已阅读并同意…」 boxes too (the applicant's own setting, off by default). */
  agreeTerms?: boolean;
  saveBlocks?: boolean;
  uploadResume?: boolean;
  uploadAttachments?: boolean;
  /** Keep filling when the user switches to another tab. */
  background?: boolean;
  /** Started by 我的清单 / 批量连投, not 开始 on this page: 投递 only on known 网申 systems, and a
   *  page with nothing to apply on is left alone, with no bar. */
  autoStarted?: boolean;
};

export type DesktopBridgeSavedBatchItem = DesktopBridgeBatchJob & {
  resumeVersionId?: string;
  variantId?: string;
  status?: string;
  updatedAt?: number;
};

export type DesktopBridgeCapturedPage = { url: string; title: string; text: string };

export type DesktopBridgePageProblem = { tabId: number; kind: "load" | "crash" | "hang" | null; code?: number; description?: string; url?: string };

export type DesktopBridgeHistoryEntry = { url: string; title: string; at: number };

export type DesktopBridgeShortcut = {
  action: "new-tab" | "close-tab" | "reopen-closed-tab" | "batch-next-ready" | "focus-address" | "find" | "autofill" | "toggle-assistant";
  tabId: number;
};

export type DesktopBridgeDownload = { state: "completed" | "cancelled" | "interrupted"; filename: string; path: string };

export type DesktopBridgeRect = { x: number; y: number; width: number; height: number };

/** A kept 网申 account, without its password. */
export type SavedLoginAccount = { id: string; username: string };
export type SavedLogin = { id: string; realm: string; site: string; username: string; createdAt: number; updatedAt: number; lastUsedAt: number | null };
/** What the key icon knows about the tab's login form. */
/** filledFrom: the other company of the same recruiting platform whose kept account was filled in. */
export type LoginState = { site: string; realm: string; accounts: SavedLoginAccount[]; nearby: (SavedLoginAccount & { site: string })[]; filled: string | null; filledFrom?: string | null };
/** 我的清单: a Markdown file the applicant opened in 求职罗盘. */
export type MdListFile = { path: string; name: string; folder: string; addedAt: number | null; openedAt: number | null; exists: boolean; modifiedAt: number | null; size: number };
export type MdListAddResult = { added: string[]; skipped: { name: string; reason: string }[]; files: MdListFile[] };
/** A 手机号 / 邮箱 / 账号 typed to log in at a site. */
export type SavedLoginId = { id: string; realm: string; site: string; value: string; kind: "phone" | "email" | "account"; lastUsedAt: number | null };
export type LoginOffer = { tabId: number; site: string; username: string; update: boolean };

export type DesktopBridge = {
  navigate(url: string): Promise<void>;
  openUrl?(url: string, options?: { positionId?: string; resumeVersionId?: string; variantId?: string }): Promise<{ tabId: number; reused: boolean }>;
  listsRecent?(): Promise<MdListFile[]>;
  listsPick?(): Promise<MdListAddResult>;
  listsAdd?(paths: string[]): Promise<MdListAddResult>;
  listsRead?(path: string): Promise<{ ok: true; content: string; name: string; modifiedAt: number } | { ok: false; message: string }>;
  listsRemove?(path: string): Promise<MdListFile[]>;
  listsReveal?(path: string): Promise<void>;
  pathForFile?(file: File): string;
  back(): Promise<void>;
  forward(): Promise<void>;
  reload(): Promise<void>;
  stop(): Promise<void>;
  setBounds(rect: DesktopBridgeRect | null): Promise<void>;
  focusField(id: string): Promise<void>;
  locateUnfilled?(ids: string[], focusId?: string): Promise<{ highlighted: number; focused: boolean }>;
  /** 资料卡: into the box last clicked into on the page. */
  insertProfileValue(value: string): Promise<{ ok: boolean; label?: string; reason?: string }>;
  /** 框选填写: the box dragged over the page, or null when cancelled. */
  pickRegion(): Promise<DesktopBridgeRegion | null>;
  applicationSnapshot(options?: { detailed?: boolean }): Promise<ApplicationSnapshot | null>;
  autofill(resumeVersionId?: string, options?: DesktopBridgeAutofillOptions): Promise<unknown>;
  undoAutofill(): Promise<{ cleared: number }>;
  undoField?(fieldId: string, tabId?: number): Promise<{ undone: boolean; id: string; label?: string }>;
  cancelAutofill(tabId?: number): Promise<void>;
  saveCorrections(resumeVersionId?: string, onlyUserEdited?: boolean, positionId?: string, variantId?: string, discover?: boolean, options?: { flushImmediately?: boolean }): Promise<{ saved: number; handTyped?: number; pending?: number; pendingTotal?: number; draftSaved?: boolean; unchanged?: number; learned?: { id: string; label: string }[] }>;
  rememberField?(payload: { tabId?: number; label: string; value: string; mappingKey?: string; fieldId?: string; host?: string; pageUrl?: string; crossSite?: boolean }): Promise<{ ok?: boolean; id?: string }>;
  /** 「这页没填好」: saves the page's form structure (no filled-in values) as a file and shows it in Finder. */
  captureSample(note?: string): Promise<{ file: string; fields: number }>;
  /** 填写统计.json: per site, how much 一键填写 filled and how much was typed by hand afterwards. */
  fillStats(): Promise<{ stats: Record<string, { fills: number; filled: number; manual: number; deliberate?: number; typed: number; samples: number; lastAt?: string; /** Runs that ended in an error, and the last message. */ errors?: number; lastError?: string }>; samples: number }>;
  openSamples(): Promise<void>;
  /** Writes text to the system clipboard (navigator.clipboard fails while the page view has focus). */
  copyText(text: string): Promise<void>;
  /** 小欧's 「填进这一栏」: writes an answer into the box with this question label. */
  fillField(label: string, value: string, overwrite?: boolean, section?: string): Promise<{ ok: boolean; needsConfirm?: boolean; reason?: string; label?: string; section?: string; contextKey?: string }>;
  fillFields?(items: { label: string; value: string; section?: string; overwrite?: boolean }[], options?: { modules?: DesktopBridgeAutofillModule[] }): Promise<{ filled: { label: string; value: string; section?: string }[]; skipped: { label: string; reason: string; needsConfirm?: boolean }[]; contextKey?: string }>;
  clearMarks(): Promise<void>;
  capturePage(): Promise<DesktopBridgeCapturedPage>;
  exportFormStructure(): Promise<{ path: string; fields: number; frames: number }>;
  chooseDirectory(): Promise<string | null>;
  exportDocument(payload: { format: "pdf" | "doc" | "png"; html: string; fileName: string }): Promise<{ path: string }>;
  openExtensionFolder(): Promise<{ path: string }>;
  screenshot(): Promise<{ dataUrl: string; url: string; title: string }>;
  /** A still of the visible page, shown while App menus cover it; null when unavailable. */
  previewFrame(): Promise<string | null>;
  zoomIn(): Promise<void>;
  zoomOut(): Promise<void>;
  zoomReset(): Promise<void>;
  newTab(url?: string): Promise<number>;
  switchTab(id: number): Promise<void>;
  closeTab(id: number): Promise<void>;
  getTabs(): Promise<DesktopBridgeTabsState>;
  tabPin?(tabId: number, pinned?: boolean): Promise<{ ok: boolean; pinned: boolean }>;
  tabReopenClosed?(): Promise<{ reopened: boolean; tabId?: number; url?: string }>;
  tabDuplicate?(tabId?: number): Promise<{ tabId: number | null }>;
  tabCloseOthers?(tabId?: number): Promise<{ closed: number }>;
  tabCloseRight?(tabId?: number): Promise<{ closed: number }>;
  tabMute?(tabId?: number, muted?: boolean): Promise<{ ok: boolean; muted: boolean }>;
  toggleDevtools?(tabId?: number): Promise<{ opened: boolean }>;
  showTabMenu?(tabId: number): Promise<void>;
  getLastSession?(): Promise<DesktopBridgeSessionEntry[]>;
  restoreSession?(): Promise<{ restored: number; tabIds: number[] }>;
  dismissLastSession?(): Promise<void>;
  bindPosition?(positionId: string | null, tabId?: number): Promise<void>;
  setTabProfile?(profile: { resumeVersionId?: string | null; variantId?: string | null; attachmentOverrides?: Record<string, string | null> }, tabId?: number): Promise<boolean>;
  openBatch?(jobs: DesktopBridgeBatchJob[], options?: { autoFill?: boolean; resumeVersionId?: string; variantId?: string; modules?: DesktopBridgeAutofillModule[]; expandBlocks?: boolean; saveBlocks?: boolean }): Promise<{ opened: number; tabIds: number[] }>;
  fillAllPending?(resumeVersionId?: string, options?: DesktopBridgeAutofillOptions): Promise<{ started: number }>;
  stopBatch?(): Promise<void>;
  batchReorder?(tabId: number, direction: "up" | "down" | "top" | number[]): Promise<{ ok: boolean }>;
  batchSkip?(tabId?: number): Promise<{ ok: boolean }>;
  batchRetry?(tabId?: number, resumeVersionId?: string, options?: DesktopBridgeAutofillOptions): Promise<unknown>;
  batchNextReady?(): Promise<{ switched: boolean; tabId: number | null; remainingReady: number }>;
  getSavedBatchQueue?(): Promise<DesktopBridgeSavedBatchItem[]>;
  resumeBatchQueue?(): Promise<{ opened: number; tabIds: number[] }>;
  clearSavedBatchQueue?(): Promise<void>;
  clearRecordedTabs?(): Promise<{ closed: number }>;
  openExternal(): Promise<void>;
  copyUrl(): Promise<void>;
  history(): Promise<DesktopBridgeHistoryEntry[]>;
  clearHistory(): Promise<void>;
  showDownload(file: string): Promise<void>;
  clearSiteData(): Promise<void>;
  dismissForm(payload: { tabId: number; signature: string }): Promise<void>;
  onFormDetected(callback: (payload: { tabId: number; count: number; signature: string; typing?: boolean }) => void): () => void;
  onApplicationSubmitted(callback: (payload: { tabId: number; url: string; title: string; evidence: string }) => void): () => void;
  /** After 记为已投递: the active tab's remembered form and JD belong to that record now; `undone` (撤销) brings them back. */
  applicationRecorded?(undone?: boolean, tabId?: number): Promise<void>;
  find(options: { text: string; forward?: boolean; findNext?: boolean }): Promise<void>;
  findStop(): Promise<void>;
  onTabs(callback: (state: DesktopBridgeTabsState) => void): () => void;
  onAutofillStatus(callback: (status: DesktopBridgeAutofillStatus) => void): () => void;
  onShortcut(callback: (payload: DesktopBridgeShortcut) => void): () => void;
  onDownload(callback: (payload: DesktopBridgeDownload) => void): () => void;
  onFindResult(callback: (payload: { tabId: number; active: number; total: number }) => void): () => void;
  /** A page that failed to load, crashed or hangs; kind null when it is fine again. */
  onPageProblem?(callback: (payload: DesktopBridgePageProblem) => void): () => void;
  // Saved passwords (missing before v1.14).
  loginState?(tabId: number): Promise<LoginState | null>;
  loginSave?(tabId: number): Promise<{ ok: boolean; site?: string; message?: string }>;
  loginDismiss?(tabId: number): Promise<void>;
  loginNever?(tabId: number): Promise<{ ok: boolean }>;
  loginFill?(tabId: number, loginId: string): Promise<{ ok: boolean; username?: string; message?: string }>;
  logins?(): Promise<{ logins: SavedLogin[]; never: { realm: string; site: string }[] }>;
  loginReveal?(id: string): Promise<{ ok: boolean; password?: string; message?: string }>;
  loginCopy?(id: string): Promise<{ ok: boolean; message?: string }>;
  loginDelete?(id: string): Promise<{ ok: boolean }>;
  loginNeverRemove?(realm: string): Promise<void>;
  loginIds?(): Promise<{ enabled: boolean; ids: SavedLoginId[] }>;
  loginIdDelete?(id: string): Promise<{ ok: boolean }>;
  loginIdsEnabled?(enabled: boolean): Promise<{ enabled: boolean }>;
  onLoginOffer?(callback: (payload: LoginOffer) => void): () => void;
  onLoginState?(callback: (payload: { tabId: number; state: LoginState | null }) => void): () => void;
  otpState?(tabId?: number): Promise<{ visible: boolean; emailLikely: boolean; otpKind?: "sms" | "email" | "unknown" } | null>;
  fillOtp?(code: string, tabId?: number): Promise<{ filled: boolean; segmented?: boolean; message?: string }>;
  onOtpState?(callback: (payload: { tabId: number; state: { visible: boolean; emailLikely: boolean; otpKind?: "sms" | "email" | "unknown" } | null }) => void): () => void;
  autopilotInspect?(tabId?: number): Promise<PageStateSnapshot | null>;
  autopilotValidate?(tabId?: number): Promise<AutopilotValidationReport>;
  autopilotRepair?(options?: DesktopBridgeAutopilotRepairOptions): Promise<AutopilotRepairResult | null>;
  autopilotLocate?(options?: DesktopBridgeAutopilotLocateOptions): Promise<AutopilotLocateResult>;
  autopilotState?(tabId?: number): Promise<AutopilotTabState | null>;
  autopilotStart?(options?: DesktopBridgeAutopilotStartOptions): Promise<AutopilotTabState | null>;
  autopilotConfirm?(tabId?: number): Promise<AutopilotTabState | null>;
  autopilotResume?(tabId?: number): Promise<AutopilotTabState | null>;
  autopilotStop?(tabId?: number): Promise<{ ok: boolean }>;
  onAutopilotState?(callback: (state: AutopilotTabState) => void): () => void;
  onInspectorAction?(callback: (action: DesktopBridgeInspectorAction) => void): () => void;
};

export type DesktopProfileAutofillSyncPayload = {
  targetProfileIds: string[];
  includeGenericMappings?: boolean;
};

export type DesktopProfileAutofillSyncEntry = {
  id: string;
  name: string;
  addedMappings: number;
  skippedMappings: number;
  /** New rules left out because the target already holds 1000 mappings. */
  cappedMappings?: number;
  initialized?: boolean;
  /** Each target is synced in its own transaction; a failed one changed nothing. */
  status?: "synced" | "unchanged" | "uninitialized" | "failed";
  /** Plain-Chinese outcome for this target. */
  message?: string;
};

export type DesktopProfileAutofillSyncResult = {
  ok: boolean;
  sourceProfileId?: string;
  totalSourceMappings?: number;
  syncedProfiles: DesktopProfileAutofillSyncEntry[];
  message?: string;
};

export type DesktopProfilesAutofillSyncBridge = {
  syncAutofillRules?: (payload: DesktopProfileAutofillSyncPayload) => Promise<DesktopProfileAutofillSyncResult>;
};

declare global {
  interface Window {
    desktopBridge?: DesktopBridge;
    desktopTheme?: {
      sync: (payload: { mode: "light" | "dark" | "system"; isDark: boolean; backgroundColor?: string }) => Promise<boolean>;
    };
  }
}

export {};
