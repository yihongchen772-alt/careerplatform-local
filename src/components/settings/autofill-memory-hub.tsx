"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  AlertCircle,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  Edit3,
  ExternalLink,
  Globe,
  Layers,
  Link2,
  Loader2,
  Paperclip,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { ConfirmDeleteButton } from "@/components/ui/confirm-delete-button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { tidyAutofillMemories } from "@/lib/actions/autofill-memory";
import { normalizeMemoryText } from "@/lib/application-memory";
import { hasUnsavedApplicationProfileEdits } from "@/components/settings/application-profile-card";
import type {
  AutofillReadinessReport,
  MemoryHubAnswerItem,
  MemoryHubPayload,
  MemoryHubStats,
  ReadinessAuditItem,
  ReadinessCategoryId,
} from "@/lib/autofill-readiness";
import type { DesktopProfileItem } from "@/types/desktop-profiles";
import type {
  DesktopProfileAutofillSyncEntry,
  DesktopProfilesAutofillSyncBridge,
} from "@/types/desktop-bridge";

// One definition, shared with the API route and the settings page loader.
export type { MemoryHubAnswerItem, MemoryHubPayload, MemoryHubStats } from "@/lib/autofill-readiness";

/** 简答 / 开放题 are reused only by their original page / job binding or cross-site, never by domain. */
const ANSWER_SCOPE_HINT = "简答 / 开放题只按网申时的原网页 / 岗位绑定或跨公司通用复用，不能按域名限定";

type HubFilterTab = "all" | "cross" | "site" | "pending" | "mappings";
type KindFilter = "all" | "field" | "answer";

const PROFILE_DOT_CLASS: Record<string, string> = {
  blue: "bg-blue-500",
  rose: "bg-rose-500",
  amber: "bg-amber-500",
  emerald: "bg-emerald-500",
  violet: "bg-violet-500",
  cyan: "bg-cyan-500",
};

const ATS_BADGE_TINT: Record<string, string> = {
  moka: "bg-violet-500/10 text-violet-700 dark:text-violet-300 border-violet-500/20",
  beisen: "bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/20",
  feishu: "bg-cyan-500/10 text-cyan-700 dark:text-cyan-300 border-cyan-500/20",
  workday: "bg-indigo-500/10 text-indigo-700 dark:text-indigo-300 border-indigo-500/20",
  huawei: "bg-rose-500/10 text-rose-700 dark:text-rose-300 border-rose-500/20",
  tencent: "bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/20",
  alibaba: "bg-orange-500/10 text-orange-700 dark:text-orange-300 border-orange-500/20",
  meituan: "bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/20",
};

function ScoreRing({ score, grade }: { score: number; grade: AutofillReadinessReport["grade"] }) {
  const radius = 40;
  const circumference = 2 * Math.PI * radius;
  const clamped = Math.max(0, Math.min(100, score));
  const offset = circumference - (clamped / 100) * circumference;

  const strokeColor =
    grade === "excellent"
      ? "stroke-emerald-500"
      : grade === "good"
        ? "stroke-primary"
        : grade === "fair"
          ? "stroke-amber-500"
          : "stroke-rose-500";

  return (
    <div className="relative flex size-24 shrink-0 items-center justify-center">
      <svg className="size-24 -rotate-90" viewBox="0 0 96 96" aria-hidden="true">
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          strokeWidth="8"
          className="stroke-muted/70"
        />
        <circle
          cx="48"
          cy="48"
          r={radius}
          fill="none"
          strokeWidth="8"
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={cn("transition-all duration-700 ease-out", strokeColor)}
        />
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-2xl font-bold tracking-tight tabular-nums leading-none">{clamped}</span>
        <span className="mt-0.5 text-[10px] font-medium text-muted-foreground">/ 100</span>
      </div>
    </div>
  );
}

function ReadinessItemCard({
  item,
  onSaved,
}: {
  item: ReadinessAuditItem;
  onSaved: (payload: {
    readiness: AutofillReadinessReport;
    stats: MemoryHubStats;
    memories?: MemoryHubAnswerItem[];
  }) => void;
}) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    item.quickFill.mode === "inline"
      ? Object.fromEntries(item.quickFill.fields.map((f) => [f.target, f.currentValue]))
      : {}
  );
  const [saving, setSaving] = useState(false);

  // Sync draft values when readiness refreshes from server
  const sig =
    item.quickFill.mode === "inline"
      ? item.quickFill.fields.map((f) => `${f.target}:${f.currentValue}`).join("|")
      : "";
  const [lastSig, setLastSig] = useState(sig);
  if (sig !== lastSig) {
    setLastSig(sig);
    if (item.quickFill.mode === "inline") {
      setValues(Object.fromEntries(item.quickFill.fields.map((f) => [f.target, f.currentValue])));
    }
  }

  const hasAnyValue = Object.values(values).some((v) => v.trim().length > 0);
  // Everything except the plain account columns lives in the 网申资料 (applicationProfile).
  const touchesApplicationProfile =
    item.quickFill.mode === "inline" &&
    item.quickFill.fields.some((f) => !f.target.startsWith("user.") || f.target === "user.skills");

  async function handleQuickSave(e: React.FormEvent) {
    e.preventDefault();
    if (saving || !hasAnyValue) return;
    if (touchesApplicationProfile && hasUnsavedApplicationProfileEdits()) {
      toast.error("「网申资料」里还有未保存的修改，请先保存或放弃修改，再用这里快补，以免互相覆盖");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch("/api/desktop-browser/memory-hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "quick-fill-profile",
          fields: values,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            changed?: boolean;
            readiness?: AutofillReadinessReport;
            stats?: MemoryHubStats;
            memories?: MemoryHubAnswerItem[];
          }
        | null;
      if (!res.ok || !json?.ok || !json.readiness || !json.stats) {
        toast.error(json?.error ?? "保存失败，请检查输入格式");
        return;
      }
      if (json.changed === false) {
        toast.info("内容与已保存的一致，没有需要更新的");
        return;
      }
      onSaved({ readiness: json.readiness, stats: json.stats, memories: json.memories });
      toast.success(`已补齐「${item.title}」，当前填表就绪分 ${json.readiness.score} 分`);
    } catch {
      toast.error("网络异常，保存失败");
    } finally {
      setSaving(false);
    }
  }

  const statusTone =
    item.status === "ready"
      ? "border-emerald-500/25 bg-emerald-500/[0.03]"
      : item.status === "partial"
        ? "border-amber-500/30 bg-amber-500/[0.04]"
        : "border-rose-500/25 bg-rose-500/[0.03]";

  return (
    <div className={cn("rounded-xl border p-3.5 transition-colors", statusTone)}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-1.5">
            {item.status === "ready" ? (
              <CheckCircle2 className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
            ) : item.status === "partial" ? (
              <AlertCircle className="size-4 shrink-0 text-amber-600 dark:text-amber-400" />
            ) : (
              <AlertCircle className="size-4 shrink-0 text-rose-600 dark:text-rose-400" />
            )}
            <span className="text-sm font-medium text-foreground">{item.title}</span>
            <Badge
              variant="outline"
              className={cn(
                "h-4.5 px-1.5 text-[10px]",
                item.priority === "critical"
                  ? "border-rose-500/30 bg-rose-500/10 text-rose-700 dark:text-rose-300"
                  : item.priority === "high"
                    ? "border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300"
                    : "border-border text-muted-foreground"
              )}
            >
              {item.priority === "critical" ? "高频必填" : item.priority === "high" ? "重要项" : "加分项"}
            </Badge>
            <Badge
              variant="secondary"
              className={cn(
                "h-4.5 px-1.5 text-[10px]",
                item.status === "ready"
                  ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                  : item.status === "partial"
                    ? "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                    : "bg-rose-500/15 text-rose-700 dark:text-rose-300"
              )}
            >
              {item.status === "ready" ? "已就绪" : item.status === "partial" ? "待完善" : "缺失"}
            </Badge>
          </div>
          <p className="mt-1 text-xs text-muted-foreground">{item.atsExamples}</p>
          <p className="mt-0.5 text-xs text-foreground/80">
            当前：{item.currentSummary}
            {item.status !== "ready" ? ` · ${item.tip}` : ""}
          </p>
        </div>

        {item.quickFill.mode === "link" && (
          <Link
            href={item.quickFill.href}
            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-lg border border-border/70 bg-background px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-muted"
          >
            {item.quickFill.ctaLabel}
            <ArrowRight className="size-3.5" />
          </Link>
        )}
      </div>

      {item.quickFill.mode === "inline" && item.status !== "ready" && (
        <form onSubmit={handleQuickSave} className="mt-3 space-y-2.5 border-t border-border/50 pt-3">
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {item.quickFill.fields.map((field) => {
              const val = values[field.target] ?? "";
              if (field.inputKind === "textarea") {
                return (
                  <div key={field.target} className="sm:col-span-2 lg:col-span-3">
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      {field.label}
                    </label>
                    <Textarea
                      rows={3}
                      value={val}
                      onChange={(e) => setValues((prev) => ({ ...prev, [field.target]: e.target.value }))}
                      placeholder={field.placeholder}
                      className="bg-background text-xs"
                    />
                  </div>
                );
              }
              if (field.inputKind === "select" && field.options?.length) {
                return (
                  <div key={field.target}>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                      {field.label}
                    </label>
                    <select
                      value={val}
                      onChange={(e) => setValues((prev) => ({ ...prev, [field.target]: e.target.value }))}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2.5 text-xs text-foreground outline-none focus:border-ring focus:ring-2 focus:ring-ring/30"
                    >
                      <option value="">{field.placeholder}</option>
                      {field.options.map((opt) => (
                        <option key={opt} value={opt}>
                          {opt}
                        </option>
                      ))}
                      {val && !field.options.includes(val) && <option value={val}>{val}</option>}
                    </select>
                  </div>
                );
              }
              return (
                <div key={field.target}>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                    {field.label}
                  </label>
                  <Input
                    type={field.inputKind === "date" ? "date" : field.inputKind === "number" ? "number" : "text"}
                    value={val}
                    onChange={(e) => setValues((prev) => ({ ...prev, [field.target]: e.target.value }))}
                    placeholder={field.placeholder}
                    className="h-8 bg-background text-xs"
                  />
                </div>
              );
            })}
          </div>
          <div className="flex items-center justify-end">
            <Button type="submit" size="sm" disabled={saving || !hasAnyValue} className="h-7 px-3 text-xs">
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
              {saving ? "保存中…" : item.quickFill.submitLabel ?? "保存并更新分数"}
            </Button>
          </div>
        </form>
      )}
    </div>
  );
}

export function AutofillMemoryHub({
  initialData,
  mode = "full",
  id,
}: {
  initialData?: MemoryHubPayload;
  mode?: "full" | "memory-only";
  id?: string;
}) {
  const router = useRouter();
  const [data, setData] = useState<MemoryHubPayload | null>(initialData ?? null);
  const [loading, setLoading] = useState(!initialData);
  const [refreshing, setRefreshing] = useState(false);

  // Readiness audit UI state
  const [activeCategory, setActiveCategory] = useState<ReadinessCategoryId | "gaps" | "all">("gaps");
  const [auditExpanded, setAuditExpanded] = useState(true);

  // Memory brain filter & search state
  const [activeTab, setActiveTab] = useState<HubFilterTab>("all");
  const [kindFilter, setKindFilter] = useState<KindFilter>("all");
  const [query, setQuery] = useState("");
  const [selectedMemoryIds, setSelectedMemoryIds] = useState<Set<string>>(new Set());
  const [selectedMappingIds, setSelectedMappingIds] = useState<Set<string>>(new Set());

  // Inline create memory bar
  const [creating, setCreating] = useState(false);
  const [newMem, setNewMem] = useState({
    label: "",
    value: "",
    kind: "field" as "field" | "short" | "essay",
    scope: "crossSite" as "crossSite" | "site",
    host: "",
  });
  const [createBusy, setCreateBusy] = useState(false);

  // Inline edit memory state
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState({
    label: "",
    value: "",
    kind: "field" as "field" | "short" | "essay",
    scope: "crossSite" as "crossSite" | "site",
    host: "",
    confirmed: true,
  });
  const [editBusy, setEditBusy] = useState(false);

  // Quick scope toggle to "site" prompt state
  const [scopePromptId, setScopePromptId] = useState<string | null>(null);
  const [scopeHostInput, setScopeHostInput] = useState("");
  const [lastKnownHostById, setLastKnownHostById] = useState<Record<string, string>>({});
  const [expandedLongIds, setExpandedLongIds] = useState<Set<string>>(new Set());

  // Multi-profile sync state (Electron desktop)
  const [otherProfiles, setOtherProfiles] = useState<DesktopProfileItem[]>([]);
  const [syncDialogOpen, setSyncDialogOpen] = useState(false);
  const [selectedTargetProfiles, setSelectedTargetProfiles] = useState<Set<string>>(new Set());
  const [syncBusy, setSyncBusy] = useState(false);
  const [syncResults, setSyncResults] = useState<DesktopProfileAutofillSyncEntry[] | null>(null);

  // Export/Import rules pack state
  const [exportDialogOpen, setExportDialogOpen] = useState(false);
  const [exportIncludeGeneric, setExportIncludeGeneric] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const [tidyBusy, setTidyBusy] = useState(false);

  const fetchHub = useCallback(async (silent = false) => {
    if (!silent) setRefreshing(true);
    try {
      const res = await fetch("/api/desktop-browser/memory-hub", { cache: "no-store" });
      if (!res.ok) throw new Error("加载失败");
      const json = (await res.json()) as MemoryHubPayload;
      setData(json);
    } catch {
      if (!silent) toast.error("刷新网申记忆大脑失败");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  // First load when the page didn't bring the data along: state is set only
  // once the answer is in, and not at all after the panel is gone.
  useEffect(() => {
    if (initialData) return;
    let cancelled = false;
    fetch("/api/desktop-browser/memory-hub", { cache: "no-store" })
      .then((res) => (res.ok ? (res.json() as Promise<MemoryHubPayload>) : null))
      .then((json) => {
        if (!cancelled && json) setData(json);
      })
      .catch(() => {})
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [initialData]);

  // Detect desktop multi-profile bridge cleanly
  useEffect(() => {
    const bridge = typeof window !== "undefined" ? window.desktopProfiles : undefined;
    if (!bridge?.list) return;
    bridge
      .list()
      .then((state) => {
        const others = (state?.profiles ?? []).filter((p) => p.id !== state.activeProfileId);
        setOtherProfiles(others);
        setSelectedTargetProfiles(new Set(others.filter((p) => p.initialized).map((p) => p.id)));
      })
      .catch(() => {});
  }, []);

  const filteredMemories = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    return data.memories.filter((row) => {
      if (activeTab === "cross" && !(row.confirmed && row.contextKey === null)) return false;
      if (activeTab === "site" && !(row.confirmed && row.contextKey !== null)) return false;
      if (activeTab === "pending" && row.confirmed) return false;
      if (kindFilter === "field" && row.kind !== "field") return false;
      if (kindFilter === "answer" && row.kind === "field") return false;
      if (q) {
        const hay = `${row.questionLabel} ${row.semanticKey} ${row.answer} ${row.scopeLabel} ${row.host ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [data, activeTab, kindFilter, query]);

  const filteredMappings = useMemo(() => {
    if (!data) return [];
    const q = query.trim().toLowerCase();
    if (!q) return data.mappings;
    return data.mappings.filter((m) =>
      `${m.host} ${m.fieldKey} ${m.profileRef} ${m.profileRefLabel} ${m.atsFamily ?? ""} ${m.atsFamilyLabel ?? ""}`
        .toLowerCase()
        .includes(q)
    );
  }, [data, query]);

  // Same rule as 整理重复记忆: confirmed rows with the same type, binding, question and answer.
  const duplicateCount = useMemo(() => {
    if (!data) return 0;
    const confirmed = data.memories.filter((m) => m.confirmed);
    const keys = new Set(
      confirmed.map((m) =>
        JSON.stringify([m.kind, m.contextKey, normalizeMemoryText(m.questionLabel), normalizeMemoryText(m.answer)])
      )
    );
    return confirmed.length - keys.size;
  }, [data]);

  const visibleReadinessItems = useMemo(() => {
    if (!data) return [];
    const items = data.readiness.items;
    if (activeCategory === "all") return items;
    if (activeCategory === "gaps") {
      const rank = { critical: 0, high: 1, nice: 2 } as const;
      return items
        .filter((i) => i.status !== "ready")
        .sort((a, b) => rank[a.priority] - rank[b.priority] || (b.weight - b.earnedWeight) - (a.weight - a.earnedWeight));
    }
    return items.filter((i) => i.category === activeCategory);
  }, [data, activeCategory]);

  async function handleCreateMemory(e: React.FormEvent) {
    e.preventDefault();
    if (createBusy || !newMem.label.trim() || !newMem.value.trim()) return;
    setCreateBusy(true);
    try {
      const res = await fetch("/api/desktop-browser/memory-hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "create-memory",
          label: newMem.label.trim(),
          value: newMem.value.trim(),
          kind: newMem.kind,
          scope: newMem.scope,
          host: newMem.scope === "site" ? newMem.host.trim() : undefined,
        }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string; updated?: boolean } | null;
      if (!res.ok || !json?.ok) {
        toast.error(json?.error ?? "保存失败");
        return;
      }
      toast.success(json.updated ? "已更新同范围下的同名记忆" : "已新增记忆规则");
      setNewMem({ label: "", value: "", kind: "field", scope: "crossSite", host: "" });
      setCreating(false);
      await fetchHub(true);
    } finally {
      setCreateBusy(false);
    }
  }

  function startEdit(row: MemoryHubAnswerItem) {
    setEditingId(row.id);
    setScopePromptId(null);
    setEditDraft({
      label: row.questionLabel,
      value: row.answer,
      kind: row.kind,
      scope: row.contextKey ? "site" : "crossSite",
      host: row.host ?? lastKnownHostById[row.id] ?? "",
      confirmed: row.confirmed,
    });
  }

  async function saveEdit(row: MemoryHubAnswerItem) {
    if (editBusy || !editDraft.label.trim() || !editDraft.value.trim()) return;
    // Send only what the user changed: an untouched binding (page / portal / job) stays exactly as it is.
    const label = editDraft.label.trim();
    const value = editDraft.value.trim();
    const originalScope = row.contextKey ? "site" : "crossSite";
    const host = editDraft.host.trim();
    const scopeChanged =
      editDraft.scope !== originalScope ||
      (editDraft.scope === "site" && editDraft.kind === "field" && host !== (row.host ?? ""));
    const body: Record<string, unknown> = { target: "memory", id: row.id };
    if (label !== row.questionLabel) body.label = label;
    if (value !== row.answer) body.value = value;
    if (editDraft.kind !== row.kind) body.kind = editDraft.kind;
    if (scopeChanged) {
      body.scope = editDraft.scope;
      if (editDraft.scope === "site") body.host = host;
    }
    if (editDraft.confirmed && !row.confirmed) body.confirmed = true;
    if (Object.keys(body).length === 2) {
      setEditingId(null);
      return;
    }
    setEditBusy(true);
    try {
      const res = await fetch("/api/desktop-browser/memory-hub", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) {
        toast.error(json?.error ?? "更新失败");
        return;
      }
      setEditingId(null);
      toast.success("记忆已更新");
      await fetchHub(true);
    } finally {
      setEditBusy(false);
    }
  }

  async function toggleScope(row: MemoryHubAnswerItem) {
    // Site-scoped -> promote immediately to cross-site
    if (row.contextKey) {
      if (row.host) {
        setLastKnownHostById((prev) => ({ ...prev, [row.id]: row.host! }));
      }
      const res = await fetch("/api/desktop-browser/memory-hub", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          target: "memory",
          id: row.id,
          scope: "crossSite",
        }),
      });
      const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
      if (!res.ok || !json?.ok) {
        toast.error(json?.error ?? "切换范围失败");
        return;
      }
      toast.success(`「${row.questionLabel}」已切换为跨公司通用`);
      await fetchHub(true);
      return;
    }

    // Cross-site -> prompt inline host input so user picks which site (基础字段 only)
    if (row.kind !== "field") {
      toast.info(ANSWER_SCOPE_HINT);
      return;
    }
    setScopePromptId(row.id);
    setScopeHostInput(lastKnownHostById[row.id] ?? "");
  }

  async function confirmRestrictScope(rowId: string) {
    const cleanHost = scopeHostInput.trim();
    if (!cleanHost) {
      toast.error("请输入适用网站域名（如 jobs.bytedance.com）");
      return;
    }
    const res = await fetch("/api/desktop-browser/memory-hub", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        target: "memory",
        id: rowId,
        scope: "site",
        host: cleanHost,
      }),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !json?.ok) {
      toast.error(json?.error ?? "切换失败，请检查域名格式");
      return;
    }
    setLastKnownHostById((prev) => ({ ...prev, [rowId]: cleanHost }));
    setScopePromptId(null);
    setScopeHostInput("");
    toast.success(`已限制仅在 ${cleanHost} 生效`);
    await fetchHub(true);
  }

  async function confirmPendingMemory(row: MemoryHubAnswerItem) {
    const res = await fetch("/api/desktop-browser/memory-hub", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ target: "memory", id: row.id, confirmed: true }),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; error?: string } | null;
    if (!res.ok || !json?.ok) {
      toast.error(json?.error ?? "确认失败");
      return;
    }
    toast.success(`已确认「${row.questionLabel}」，下次网申将自动复用`);
    await fetchHub(true);
  }

  async function deleteMemories(ids: string[]) {
    if (!ids.length) return;
    const res = await fetch("/api/desktop-browser/memory-hub", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ids }),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; deletedMemories?: number; error?: string } | null;
    if (!res.ok || !json?.ok) {
      toast.error(json?.error ?? "删除失败");
      return;
    }
    setSelectedMemoryIds(new Set());
    toast.success(`已删除 ${json.deletedMemories ?? ids.length} 条记忆`);
    await fetchHub(true);
  }

  async function deleteMappings(items: Array<{ contextKey: string; fieldKey: string }>) {
    if (!items.length) return;
    const res = await fetch("/api/desktop-browser/memory-hub", {
      method: "DELETE",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ mappings: items }),
    });
    const json = (await res.json().catch(() => null)) as { ok?: boolean; deletedMappings?: number; error?: string } | null;
    if (!res.ok || !json?.ok) {
      toast.error(json?.error ?? "删除映射失败");
      return;
    }
    setSelectedMappingIds(new Set());
    toast.success(`已删除 ${json.deletedMappings ?? items.length} 条字段映射规则`);
    await fetchHub(true);
  }

  async function handleTidyMemories() {
    if (tidyBusy) return;
    setTidyBusy(true);
    try {
      const res = await tidyAutofillMemories();
      if (!res.ok) {
        toast.error(res.message);
        return;
      }
      toast.success(res.data.length ? `已整理 ${res.data.length} 条完全重复的记忆` : "没有重复内容");
      setSelectedMemoryIds(new Set());
      await fetchHub(true);
    } catch {
      toast.error("整理失败，请稍后重试");
    } finally {
      setTidyBusy(false);
    }
  }

  async function handleExportPack() {
    setExportBusy(true);
    try {
      const res = await fetch("/api/desktop-browser/memory-hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "export-pack",
          includeGenericMemories: exportIncludeGeneric,
        }),
      });
      const json = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            pack?: unknown;
            summary?: {
              mappingCount: number;
              memoryCount: number;
              withheldMemoryCount: number;
              excludedMappingCount: number;
            };
          }
        | null;
      if (!res.ok || !json?.ok || !json.pack) {
        toast.error(json?.error ?? "导出规则包失败");
        return;
      }
      const blob = new Blob([JSON.stringify(json.pack, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const dateStr = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `careerplatform-autofill-rules-${dateStr}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);

      const s = json.summary;
      const notes = [
        exportIncludeGeneric && s?.withheldMemoryCount
          ? `${s.withheldMemoryCount} 条个人信息或单厂记忆未导出`
          : "",
        s?.excludedMappingCount ? `${s.excludedMappingCount} 条私有槽位、岗位绑定或带登录参数的映射未导出` : "",
      ].filter(Boolean);
      toast.success(
        `规则包已导出：${s?.mappingCount ?? 0} 条字段映射${s?.memoryCount ? ` + ${s.memoryCount} 条通用问答` : ""}${notes.length ? `（${notes.join("；")}）` : ""}`
      );
      setExportDialogOpen(false);
    } finally {
      setExportBusy(false);
    }
  }

  async function handleImportFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setImportBusy(true);
    try {
      const text = await file.text();
      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        toast.error("文件不是有效的 JSON 格式");
        return;
      }
      const res = await fetch("/api/desktop-browser/memory-hub", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "import-pack", pack: parsed, overwrite: false }),
      });
      const json = (await res.json().catch(() => null)) as
        | {
            ok?: boolean;
            error?: string;
            importedMappings?: number;
            importedMemories?: number;
            skipped?: number;
            cappedMappings?: number;
            conflicts?: unknown[];
          }
        | null;
      if (!res.ok || !json?.ok) {
        toast.error(json?.error ?? "导入规则包失败");
        return;
      }
      const importedMemories = json.importedMemories ?? 0;
      const notes = [
        json.skipped ? `跳过 ${json.skipped} 条重复、冲突或无效项` : "",
        json.cappedMappings ? `其中 ${json.cappedMappings} 条因映射规则已存满 1000 条未导入` : "",
      ].filter(Boolean);
      toast.success(
        `导入完成：新增 ${json.importedMappings ?? 0} 条字段映射、${importedMemories} 条通用问答${notes.length ? `（${notes.join("，")}）` : ""}${importedMemories ? "。导入的问答在「待确认」里，确认后才会自动填写" : ""}`
      );
      if (importedMemories > 0) setActiveTab("pending");
      await fetchHub(true);
    } finally {
      setImportBusy(false);
    }
  }

  async function handleSyncToProfiles() {
    const bridge =
      typeof window !== "undefined"
        ? (window.desktopProfiles as (NonNullable<Window["desktopProfiles"]> & DesktopProfilesAutofillSyncBridge) | undefined)
        : undefined;
    if (!bridge?.syncAutofillRules) {
      toast.error("当前环境不支持本地多档案直接同步，请使用导出/导入规则包");
      return;
    }
    const targetIds = [...selectedTargetProfiles];
    if (targetIds.length === 0) {
      toast.error("请至少勾选一个目标档案");
      return;
    }
    setSyncBusy(true);
    try {
      const res = await bridge.syncAutofillRules({
        targetProfileIds: targetIds,
        includeGenericMappings: true,
      });
      if (!res?.ok) {
        toast.error(res?.message ?? "同步失败");
        return;
      }
      const results = res.syncedProfiles ?? [];
      setSyncResults(results);
      if (results.some((r) => r.status === "failed")) {
        toast.warning(res.message ?? "部分档案未能同步，详见同步结果");
      } else {
        toast.success(res.message ?? "通用映射同步完成");
      }
    } catch {
      toast.error("同步过程发生异常");
    } finally {
      setSyncBusy(false);
    }
  }

  if (loading || !data) {
    return (
      <Card id={id ?? "memory-hub"} className="scroll-mt-6 md:col-span-2">
        {loading ? (
          <CardContent className="flex items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <Loader2 className="size-4 animate-spin" />
            正在加载网申记忆大脑与填表资料体检…
          </CardContent>
        ) : (
          <CardContent className="flex flex-col items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
            <span>网申记忆大脑加载失败，请检查网络或稍后重试</span>
            <Button type="button" size="sm" variant="outline" disabled={refreshing} onClick={() => fetchHub(false)}>
              <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
              重新加载
            </Button>
          </CardContent>
        )}
      </Card>
    );
  }

  const { readiness, stats } = data;
  const totalGaps = readiness.missingCount + readiness.partialCount;

  return (
    <div id={id ?? "memory-hub"} className="scroll-mt-6 space-y-6 md:col-span-2">
      {/* ==================== TOP HERO: 填表资料体检 ==================== */}
      {mode === "full" && (
        <Card id="readiness-audit" className="scroll-mt-6 overflow-hidden border-border/70">
          <CardHeader className="pb-4">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="flex items-center gap-4">
                <ScoreRing score={readiness.score} grade={readiness.grade} />
                <div className="min-w-0 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <CardTitle className="flex items-center gap-1.5 text-lg font-semibold">
                      <Sparkles className="size-4.5 text-primary" />
                      填表资料体检
                    </CardTitle>
                    <Badge
                      variant="secondary"
                      className={cn(
                        "text-xs",
                        readiness.grade === "excellent"
                          ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                          : readiness.grade === "good"
                            ? "bg-primary/15 text-primary"
                            : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
                      )}
                    >
                      {readiness.gradeLabel}
                    </Badge>
                    <Badge variant="outline" className="text-xs font-normal text-muted-foreground">
                      预计一次命中率 ~{readiness.estimatedHitRate}%
                    </Badge>
                  </div>
                  <p className="text-sm leading-relaxed text-foreground/90">{readiness.hitRateTip}</p>
                  <p className="text-xs text-muted-foreground">
                    共体检 {readiness.totalItems} 项大厂高频项：已就绪 {readiness.readyCount} 项 · 待完善{" "}
                    {readiness.partialCount} 项 · 缺失 {readiness.missingCount} 项
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-2">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => fetchHub(false)}
                  disabled={refreshing}
                  className="h-8 text-xs text-muted-foreground"
                >
                  <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
                  重新体检
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => setAuditExpanded((v) => !v)}
                  className="h-8 text-xs"
                >
                  {auditExpanded ? (
                    <>
                      收起快补区 <ChevronUp className="size-3.5" />
                    </>
                  ) : (
                    <>
                      展开缺口快补 ({totalGaps}) <ChevronDown className="size-3.5" />
                    </>
                  )}
                </Button>
              </div>
            </div>

            {/* Category breakdown chips */}
            <div className="mt-4 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  setActiveCategory("gaps");
                  setAuditExpanded(true);
                }}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium transition-colors",
                  activeCategory === "gaps"
                    ? "border-primary/40 bg-primary/10 text-primary"
                    : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                )}
              >
                优先补齐缺口
                <span className="rounded-full bg-background/80 px-1.5 text-[10px] tabular-nums">
                  {totalGaps}
                </span>
              </button>

              {readiness.categories.map((cat) => (
                <button
                  key={cat.id}
                  type="button"
                  onClick={() => {
                    setActiveCategory(cat.id);
                    setAuditExpanded(true);
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs transition-colors",
                    activeCategory === cat.id
                      ? "border-primary/40 bg-primary/10 font-medium text-primary"
                      : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span>{cat.shortLabel}</span>
                  <span
                    className={cn(
                      "text-[11px] font-medium tabular-nums",
                      cat.readyCount === cat.totalCount
                        ? "text-emerald-600 dark:text-emerald-400"
                        : "text-foreground/70"
                    )}
                  >
                    {cat.readyCount}/{cat.totalCount}
                  </span>
                </button>
              ))}

              <button
                type="button"
                onClick={() => {
                  setActiveCategory("all");
                  setAuditExpanded(true);
                }}
                className={cn(
                  "inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors",
                  activeCategory === "all"
                    ? "border-primary/40 bg-primary/10 font-medium text-primary"
                    : "border-border/60 bg-background/60 text-muted-foreground hover:text-foreground"
                )}
              >
                全部 {readiness.totalItems} 项
              </button>
            </div>

            {/* Missing attachment quick-action banner */}
            {readiness.missingAttachments.length > 0 && (
              <div className="mt-3 flex flex-wrap items-center gap-2 rounded-xl border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs">
                <Paperclip className="size-3.5 shrink-0 text-amber-600 dark:text-amber-400" />
                <span className="font-medium text-amber-800 dark:text-amber-300">缺失网申高频附件：</span>
                <div className="flex flex-wrap items-center gap-1.5">
                  {readiness.missingAttachments.map((att) => (
                    <Link
                      key={att.id}
                      href={att.href}
                      className="inline-flex items-center gap-1 rounded-full border border-amber-500/30 bg-background px-2.5 py-0.5 text-[11px] font-medium text-foreground transition-colors hover:border-amber-500 hover:bg-amber-500/10"
                    >
                      {att.label}
                      <ExternalLink className="size-2.5 text-muted-foreground" />
                    </Link>
                  ))}
                </div>
              </div>
            )}
          </CardHeader>

          {auditExpanded && (
            <CardContent className="space-y-2.5 border-t border-border/50 pt-4">
              {visibleReadinessItems.length === 0 ? (
                <div className="flex flex-col items-center justify-center gap-1.5 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.04] py-6 text-center">
                  <CheckCircle2 className="size-6 text-emerald-600 dark:text-emerald-400" />
                  <p className="text-sm font-medium text-foreground">
                    {activeCategory === "gaps" ? "太棒了！全部高频必填项均已就绪" : "当前分类下所有核查项均已就绪"}
                  </p>
                  <p className="text-xs text-muted-foreground">可直接前往网申浏览器开启一键高效投递</p>
                </div>
              ) : (
                <div className="grid gap-2.5">
                  {visibleReadinessItems.map((item) => (
                    <ReadinessItemCard
                      key={item.id}
                      item={item}
                      onSaved={({ readiness: nextReadiness, stats: nextStats, memories: nextMemories }) => {
                        setData((prev) =>
                          prev
                            ? {
                                ...prev,
                                readiness: nextReadiness,
                                stats: nextStats,
                                memories: nextMemories ?? prev.memories,
                              }
                            : prev
                        );
                        router.refresh();
                      }}
                    />
                  ))}
                </div>
              )}
            </CardContent>
          )}
        </Card>
      )}

      {/* ==================== MAIN PANEL: 网申记忆大脑 ==================== */}
      <Card id={mode === "memory-only" ? "answer-memory" : "memory-brain"} className="scroll-mt-6 border-border/70">
        <CardHeader className="space-y-4 pb-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <CardTitle className="flex items-center gap-2 text-lg font-semibold">
                  <Brain className="size-4.5 text-primary" />
                  网申记忆大脑
                </CardTitle>
                {mode === "memory-only" && (
                  <Link
                    href="/settings?tab=autofill#readiness-audit"
                    className="inline-flex items-center gap-1 rounded-full border border-primary/25 bg-primary/5 px-2.5 py-0.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10"
                  >
                    <Sparkles className="size-3" />
                    填表资料体检 {readiness.score} 分
                  </Link>
                )}
              </div>
              <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
                统一管理跨公司通用记忆、单厂专属回答与自动学习到的 ATS 栏位映射规则。基础字段可点适用范围标签在「跨公司通用」与「仅单厂生效」间切换；简答 / 开放题只按网申时的原网页绑定或跨公司通用复用。
              </p>
            </div>

            {/* Sync & Rules Pack Toolbar */}
            <div className="flex flex-wrap items-center gap-1.5">
              <Button
                type="button"
                size="sm"
                variant={creating ? "secondary" : "default"}
                onClick={() => setCreating((v) => !v)}
                className="h-8 text-xs"
              >
                <Plus className="size-3.5" />
                新增通用记忆
              </Button>

              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={tidyBusy || duplicateCount === 0}
                onClick={handleTidyMemories}
                title="合并同一适用范围内问题和回答完全相同的记忆；不同企业、不同回答分别保留"
                className="h-8 text-xs"
              >
                {tidyBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Layers className="size-3.5" />}
                整理重复记忆{duplicateCount ? `（${duplicateCount}）` : ""}
              </Button>

              {otherProfiles.length > 0 && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSyncResults(null);
                    setSyncDialogOpen(true);
                  }}
                  className="h-8 text-xs"
                >
                  <Users className="size-3.5" />
                  同步映射到其他档案
                </Button>
              )}

              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setExportDialogOpen(true)}
                className="h-8 text-xs"
              >
                <Download className="size-3.5" />
                导出规则包 JSON
              </Button>

              <input
                ref={importInputRef}
                type="file"
                accept=".json,application/json"
                className="hidden"
                onChange={handleImportFile}
              />
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={importBusy}
                onClick={() => importInputRef.current?.click()}
                className="h-8 text-xs"
              >
                {importBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Upload className="size-3.5" />}
                导入规则包
              </Button>
            </div>
          </div>

          {/* Inline Create Memory Form */}
          {creating && (
            <form
              onSubmit={handleCreateMemory}
              className="space-y-3 rounded-xl border border-primary/25 bg-primary/[0.03] p-3.5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-semibold text-foreground">新增网申记忆规则</span>
                <button
                  type="button"
                  onClick={() => setCreating(false)}
                  className="text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              </div>
              <div className="grid gap-2.5 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">字段或问题名称</label>
                  <Input
                    value={newMem.label}
                    onChange={(e) => setNewMem((p) => ({ ...p, label: e.target.value }))}
                    placeholder="如 是否接受调剂 / 招聘信息来源 / 为什么选择我们"
                    className="h-8 bg-background text-xs"
                    required
                  />
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">规则类型</label>
                    <select
                      value={newMem.kind}
                      onChange={(e) => {
                        const kind = e.target.value as "field" | "short" | "essay";
                        setNewMem((p) => ({ ...p, kind, scope: kind === "field" ? p.scope : "crossSite" }));
                      }}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus:border-ring"
                    >
                      <option value="field">基础字段</option>
                      <option value="short">简答题</option>
                      <option value="essay">开放长题</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] font-medium text-muted-foreground">适用范围</label>
                    <select
                      value={newMem.scope}
                      onChange={(e) => setNewMem((p) => ({ ...p, scope: e.target.value as "crossSite" | "site" }))}
                      disabled={newMem.kind !== "field"}
                      title={newMem.kind !== "field" ? ANSWER_SCOPE_HINT : undefined}
                      className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none focus:border-ring disabled:opacity-60"
                    >
                      <option value="crossSite">跨公司通用</option>
                      {newMem.kind === "field" && <option value="site">仅单厂生效</option>}
                    </select>
                  </div>
                </div>
              </div>
              {newMem.kind !== "field" && (
                <p className="text-[11px] text-muted-foreground">{ANSWER_SCOPE_HINT}；单厂专属的回答请在网申浏览器里作答时保存。</p>
              )}
              {newMem.scope === "site" && newMem.kind === "field" && (
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-muted-foreground">限定网站域名</label>
                  <Input
                    value={newMem.host}
                    onChange={(e) => setNewMem((p) => ({ ...p, host: e.target.value }))}
                    placeholder="如 jobs.bytedance.com 或 careers.tencent.com"
                    className="h-8 bg-background text-xs"
                    required
                  />
                </div>
              )}
              <div>
                <label className="mb-1 block text-[11px] font-medium text-muted-foreground">自动填充值 / 回答内容</label>
                {newMem.kind === "essay" ? (
                  <Textarea
                    rows={3}
                    value={newMem.value}
                    onChange={(e) => setNewMem((p) => ({ ...p, value: e.target.value }))}
                    placeholder="输入希望自动复用的回答内容"
                    className="bg-background text-xs"
                    required
                  />
                ) : (
                  <Input
                    value={newMem.value}
                    onChange={(e) => setNewMem((p) => ({ ...p, value: e.target.value }))}
                    placeholder="如 是 / 公司官网 / 随时到岗"
                    className="h-8 bg-background text-xs"
                    required
                  />
                )}
              </div>
              <div className="flex justify-end gap-2">
                <Button type="button" size="sm" variant="ghost" onClick={() => setCreating(false)} className="h-7 text-xs">
                  取消
                </Button>
                <Button
                  type="submit"
                  size="sm"
                  disabled={createBusy || !newMem.label.trim() || !newMem.value.trim()}
                  className="h-7 text-xs"
                >
                  {createBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                  保存规则
                </Button>
              </div>
            </form>
          )}

          {/* Filter Pills + Search Bar */}
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap gap-1 rounded-xl bg-muted/50 p-1" role="tablist" aria-label="记忆筛选">
              {(
                [
                  { id: "all", label: "全部", count: stats.totalMemories },
                  { id: "cross", label: "跨公司通用", count: stats.crossSiteCount },
                  { id: "site", label: "仅单厂生效", count: stats.siteOnlyCount },
                  { id: "pending", label: "待确认", count: stats.pendingCount },
                  { id: "mappings", label: "字段映射规则", count: stats.mappingCount },
                ] as const
              ).map((tabItem) => (
                <button
                  key={tabItem.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tabItem.id}
                  onClick={() => {
                    setActiveTab(tabItem.id);
                    setSelectedMemoryIds(new Set());
                    setSelectedMappingIds(new Set());
                  }}
                  className={cn(
                    "inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs transition-colors",
                    activeTab === tabItem.id
                      ? "bg-background font-medium text-foreground shadow-sm"
                      : "text-muted-foreground hover:text-foreground"
                  )}
                >
                  <span>{tabItem.label}</span>
                  <span
                    className={cn(
                      "rounded-full px-1.5 py-0.2 text-[10px] tabular-nums",
                      tabItem.id === "pending" && tabItem.count > 0
                        ? "bg-amber-500/20 text-amber-700 dark:text-amber-300"
                        : "bg-muted text-muted-foreground"
                    )}
                  >
                    {tabItem.count}
                  </span>
                </button>
              ))}
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={activeTab === "mappings" ? "搜站点 / ATS / 栏位 / 槽位" : "搜字段、问题、回答或域名"}
                className="h-8 pl-8 text-xs"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Secondary bar for memory kind filter & batch delete */}
          {activeTab !== "mappings" && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5">
                {(
                  [
                    ["all", "全部类型"],
                    ["field", "基础字段"],
                    ["answer", "简答 / 开放题"],
                  ] as const
                ).map(([k, label]) => (
                  <button
                    key={k}
                    type="button"
                    onClick={() => setKindFilter(k)}
                    className={cn(
                      "rounded-md px-2 py-1 text-[11px] transition-colors",
                      kindFilter === k
                        ? "bg-foreground/10 font-medium text-foreground"
                        : "text-muted-foreground hover:bg-muted/60 hover:text-foreground"
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {selectedMemoryIds.size > 0 && (
                <div className="flex items-center gap-2">
                  <span className="text-muted-foreground">已选 {selectedMemoryIds.size} 条</span>
                  <ConfirmDeleteButton
                    trigger={
                      <Button type="button" size="sm" variant="destructive" className="h-7 px-2.5 text-xs">
                        <Trash2 className="size-3.5" />
                        批量删除
                      </Button>
                    }
                    title={`删除选中的 ${selectedMemoryIds.size} 条记忆？`}
                    description="删除后，下次遇到同类字段或问题不会再自动复用这些记录。"
                    onConfirm={() => deleteMemories([...selectedMemoryIds])}
                  />
                </div>
              )}
            </div>
          )}

          {activeTab === "mappings" && selectedMappingIds.size > 0 && (
            <div className="flex items-center justify-end gap-2 text-xs">
              <span className="text-muted-foreground">已选 {selectedMappingIds.size} 条映射</span>
              <ConfirmDeleteButton
                trigger={
                  <Button type="button" size="sm" variant="destructive" className="h-7 px-2.5 text-xs">
                    <Trash2 className="size-3.5" />
                    批量删除映射
                  </Button>
                }
                title={`删除选中的 ${selectedMappingIds.size} 条字段映射规则？`}
                description="删除后，相应站点的特殊栏位会恢复默认自动识别。"
                onConfirm={() => {
                  const targets = filteredMappings
                    .filter((m) => selectedMappingIds.has(m.id))
                    .map((m) => ({ contextKey: m.contextKey, fieldKey: m.fieldKey }));
                  return deleteMappings(targets);
                }}
              />
            </div>
          )}
        </CardHeader>

        <CardContent className="pt-0">
          {/* ==================== VIEW A: FIELD MAPPING RULES ==================== */}
          {activeTab === "mappings" ? (
            filteredMappings.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-border/70 px-5 py-10 text-center">
                <Layers className="mx-auto size-7 text-muted-foreground/50" />
                <p className="mt-2 text-sm font-medium text-foreground">
                  {query ? "没有匹配的字段映射规则" : "还没有学习到站点字段映射规则"}
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  在内置网申浏览器中修正填错的栏位并勾选记住，或从同学分享的规则包导入后，都会沉淀在这里并支持同 ATS 家族自动复用。
                </p>
              </div>
            ) : (
              <div className="divide-y divide-border/60 rounded-xl border border-border/60">
                {filteredMappings.map((m) => {
                  const checked = selectedMappingIds.has(m.id);
                  return (
                    <div
                      key={m.id}
                      className="flex flex-wrap items-center justify-between gap-3 px-3.5 py-2.5 transition-colors hover:bg-muted/30"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedMappingIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(m.id);
                              else next.delete(m.id);
                              return next;
                            });
                          }}
                          className="mt-1 size-3.5 rounded border-input"
                          aria-label={`选择映射 ${m.fieldKey}`}
                        />
                        <div className="min-w-0 flex-1 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {m.atsFamilyLabel && (
                              <Badge
                                variant="outline"
                                className={cn(
                                  "h-5 px-1.5 text-[10px]",
                                  m.atsFamily && ATS_BADGE_TINT[m.atsFamily]
                                )}
                              >
                                {m.atsFamilyLabel}
                              </Badge>
                            )}
                            <span className="truncate text-xs font-medium text-foreground" title={m.host}>
                              {m.host}
                            </span>
                            {m.isCrossTenantEligible && (
                              <Badge
                                variant="secondary"
                                className="h-4.5 bg-emerald-500/10 px-1.5 text-[10px] text-emerald-700 dark:text-emerald-300"
                              >
                                同 ATS 可复用
                              </Badge>
                            )}
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-xs">
                            <code
                              className="max-w-[16rem] truncate rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground"
                              title={m.fieldKey}
                            >
                              {m.fieldKey}
                            </code>
                            <ArrowRight className="size-3 shrink-0 text-muted-foreground" />
                            <span className="font-medium text-foreground">{m.profileRefLabel}</span>
                            <code className="rounded bg-primary/10 px-1.5 py-0.5 text-[10px] text-primary">
                              {m.profileRef}
                            </code>
                          </div>
                        </div>
                      </div>

                      <ConfirmDeleteButton
                        trigger={
                          <Button
                            type="button"
                            size="icon-sm"
                            variant="ghost"
                            className="size-7 text-muted-foreground hover:text-destructive"
                            title="删除这条映射规则"
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        }
                        title="删除这条字段映射规则？"
                        description={`将移除 ${m.host} 上栏位「${m.fieldKey}」到「${m.profileRefLabel}」的绑定。`}
                        onConfirm={() => deleteMappings([{ contextKey: m.contextKey, fieldKey: m.fieldKey }])}
                      />
                    </div>
                  );
                })}
              </div>
            )
          ) : /* ==================== VIEW B: REMEMBERED ANSWERS LIST ==================== */
          filteredMemories.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-border/70 px-5 py-10 text-center">
              <Brain className="mx-auto size-7 text-muted-foreground/50" />
              <p className="mt-2 text-sm font-medium text-foreground">
                {query
                  ? "没有匹配的记忆条目"
                  : activeTab === "pending"
                    ? "没有待确认的记忆条目"
                    : "还没有沉淀网申记忆"}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                点击右上角「新增通用记忆」，或在内置网申浏览器里使用「记住这一栏」功能即可持续沉淀。
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredMemories.map((row) => {
                const isEditing = editingId === row.id;
                const isPromptingScope = scopePromptId === row.id;
                const isExpanded = expandedLongIds.has(row.id);
                const isLong = row.answer.length > 140;
                const checked = selectedMemoryIds.has(row.id);

                return (
                  <div
                    key={row.id}
                    className={cn(
                      "rounded-xl border p-3.5 transition-colors",
                      !row.confirmed
                        ? "border-amber-500/30 bg-amber-500/[0.03]"
                        : "border-border/60 bg-background/40 hover:bg-muted/25"
                    )}
                  >
                    {isEditing ? (
                      <div className="space-y-2.5">
                        <div className="grid gap-2 sm:grid-cols-2">
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                              字段 / 问题名称
                            </label>
                            <Input
                              value={editDraft.label}
                              onChange={(e) => setEditDraft((d) => ({ ...d, label: e.target.value }))}
                              className="h-8 text-xs"
                            />
                          </div>
                          <div className="grid grid-cols-2 gap-2">
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">类型</label>
                              <select
                                value={editDraft.kind}
                                onChange={(e) => {
                                  const kind = e.target.value as "field" | "short" | "essay";
                                  // An answer without a binding can only be cross-site.
                                  setEditDraft((d) => ({
                                    ...d,
                                    kind,
                                    scope: kind !== "field" && !row.contextKey ? "crossSite" : d.scope,
                                  }));
                                }}
                                className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none"
                              >
                                <option value="field">基础字段</option>
                                <option value="short">简答题</option>
                                <option value="essay">开放长题</option>
                              </select>
                            </div>
                            <div>
                              <label className="mb-1 block text-[11px] font-medium text-muted-foreground">适用范围</label>
                              <select
                                value={editDraft.scope}
                                onChange={(e) =>
                                  setEditDraft((d) => ({ ...d, scope: e.target.value as "crossSite" | "site" }))
                                }
                                disabled={editDraft.kind !== "field" && !row.contextKey}
                                title={editDraft.kind !== "field" ? ANSWER_SCOPE_HINT : undefined}
                                className="h-8 w-full rounded-lg border border-input bg-background px-2 text-xs outline-none disabled:opacity-60"
                              >
                                <option value="crossSite">跨公司通用</option>
                                {editDraft.kind === "field" ? (
                                  <option value="site">仅单厂生效</option>
                                ) : (
                                  row.contextKey && <option value="site">保持原绑定（{row.scopeLabel}）</option>
                                )}
                              </select>
                            </div>
                          </div>
                        </div>

                        {editDraft.scope === "site" && editDraft.kind === "field" && (
                          <div>
                            <label className="mb-1 block text-[11px] font-medium text-muted-foreground">
                              限定网站域名
                            </label>
                            <Input
                              value={editDraft.host}
                              onChange={(e) => setEditDraft((d) => ({ ...d, host: e.target.value }))}
                              placeholder="如 jobs.bytedance.com"
                              className="h-8 text-xs"
                            />
                            {row.scopeDetail && row.host && editDraft.host.trim() === row.host && (
                              <p className="mt-1 break-all text-[11px] text-muted-foreground">
                                保持原绑定：{row.scopeDetail}
                              </p>
                            )}
                          </div>
                        )}
                        {editDraft.kind !== "field" && (
                          <p className="text-[11px] text-muted-foreground">{ANSWER_SCOPE_HINT}</p>
                        )}

                        <div>
                          <label className="mb-1 block text-[11px] font-medium text-muted-foreground">记忆内容</label>
                          <Textarea
                            rows={editDraft.kind === "essay" ? 5 : 2}
                            value={editDraft.value}
                            onChange={(e) => setEditDraft((d) => ({ ...d, value: e.target.value }))}
                            className="text-xs"
                          />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                          {row.confirmed ? (
                            <span />
                          ) : (
                            <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
                              <input
                                type="checkbox"
                                checked={editDraft.confirmed}
                                onChange={(e) => setEditDraft((d) => ({ ...d, confirmed: e.target.checked }))}
                              />
                              确认启用（允许自动填充复用）
                            </label>
                          )}
                          <div className="flex items-center gap-1.5">
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              onClick={() => setEditingId(null)}
                              className="h-7 text-xs"
                            >
                              取消
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              disabled={editBusy || !editDraft.label.trim() || !editDraft.value.trim()}
                              onClick={() => saveEdit(row)}
                              className="h-7 text-xs"
                            >
                              {editBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Check className="size-3.5" />}
                              保存修改
                            </Button>
                          </div>
                        </div>
                      </div>
                    ) : (
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) => {
                            setSelectedMemoryIds((prev) => {
                              const next = new Set(prev);
                              if (e.target.checked) next.add(row.id);
                              else next.delete(row.id);
                              return next;
                            });
                          }}
                          className="mt-1 size-3.5 shrink-0 rounded border-input"
                          aria-label={`选择记忆 ${row.questionLabel}`}
                        />

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-medium text-foreground">{row.questionLabel}</span>
                            {row.semanticKey !== row.questionLabel && (
                              <Badge variant="outline" className="h-4.5 px-1.5 text-[10px] text-muted-foreground">
                                语义归类：{row.semanticKey}
                              </Badge>
                            )}
                            <Badge variant="secondary" className="h-4.5 px-1.5 text-[10px]">
                              {row.kind === "field" ? "基础字段" : row.kind === "short" ? "简答" : "开放题"}
                            </Badge>
                            {!row.confirmed && (
                              <Badge
                                className="h-4.5 bg-amber-500/15 px-1.5 text-[10px] text-amber-700 dark:text-amber-300"
                                title="从规则包导入，确认后才会在网申时自动填写"
                              >
                                {row.imported ? "导入待确认" : "待确认"}
                              </Badge>
                            )}

                            {/* 1-click scope toggle pill (answers cannot be narrowed to a domain) */}
                            <button
                              type="button"
                              onClick={() => toggleScope(row)}
                              disabled={row.contextKey === null && row.kind !== "field"}
                              title={
                                row.contextKey
                                  ? `${row.scopeDetail ? `绑定：${row.scopeDetail}\n` : ""}点击切换为「跨公司通用」`
                                  : row.kind === "field"
                                    ? "点击限制为「仅单厂生效」"
                                    : ANSWER_SCOPE_HINT
                              }
                              className={cn(
                                "inline-flex h-5 items-center gap-1 rounded-full border px-2 text-[10.5px] font-medium transition-colors disabled:cursor-default",
                                row.contextKey === null
                                  ? "border-emerald-500/30 bg-emerald-500/10 text-emerald-700 hover:bg-emerald-500/20 disabled:hover:bg-emerald-500/10 dark:text-emerald-300"
                                  : "border-sky-500/30 bg-sky-500/10 text-sky-700 hover:bg-sky-500/20 dark:text-sky-300"
                              )}
                            >
                              {row.contextKey === null ? (
                                <Globe className="size-2.5" />
                              ) : (
                                <Link2 className="size-2.5" />
                              )}
                              {row.scopeLabel}
                            </button>
                          </div>

                          <p className="whitespace-pre-wrap break-words text-xs leading-relaxed text-foreground/85">
                            {isLong && !isExpanded ? `${row.answer.slice(0, 140)}…` : row.answer}
                            {isLong && (
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedLongIds((prev) => {
                                    const next = new Set(prev);
                                    if (next.has(row.id)) next.delete(row.id);
                                    else next.add(row.id);
                                    return next;
                                  })
                                }
                                className="ml-1.5 text-primary hover:underline"
                              >
                                {isExpanded ? "收起" : "展开全文"}
                              </button>
                            )}
                          </p>

                          {/* Inline host input when switching cross-site -> site-only */}
                          {isPromptingScope && (
                            <div className="flex flex-wrap items-center gap-1.5 rounded-lg border border-sky-500/30 bg-sky-500/[0.06] p-2">
                              <span className="text-[11px] text-sky-800 dark:text-sky-300">限定适用域名：</span>
                              <Input
                                value={scopeHostInput}
                                onChange={(e) => setScopeHostInput(e.target.value)}
                                placeholder="如 jobs.bytedance.com"
                                className="h-7 w-48 bg-background text-xs"
                                onKeyDown={(e) => {
                                  if (e.key === "Enter") {
                                    e.preventDefault();
                                    void confirmRestrictScope(row.id);
                                  }
                                }}
                              />
                              <Button
                                type="button"
                                size="sm"
                                className="h-7 px-2.5 text-[11px]"
                                onClick={() => confirmRestrictScope(row.id)}
                              >
                                确认限定
                              </Button>
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-[11px]"
                                onClick={() => setScopePromptId(null)}
                              >
                                取消
                              </Button>
                            </div>
                          )}

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5 text-[11px] text-muted-foreground">
                            <span>更新于 {new Date(row.updatedAt).toLocaleDateString("zh-CN")}</span>
                            <div className="flex items-center gap-1">
                              {!row.confirmed && (
                                <Button
                                  type="button"
                                  size="sm"
                                  variant="secondary"
                                  onClick={() => confirmPendingMemory(row)}
                                  className="h-6 px-2 text-[11px]"
                                >
                                  <Check className="size-3" />
                                  确认启用
                                </Button>
                              )}
                              <Button
                                type="button"
                                size="sm"
                                variant="ghost"
                                onClick={() => startEdit(row)}
                                className="h-6 px-2 text-[11px] text-muted-foreground hover:text-foreground"
                              >
                                <Edit3 className="size-3" />
                                编辑
                              </Button>
                              <ConfirmDeleteButton
                                trigger={
                                  <Button
                                    type="button"
                                    size="sm"
                                    variant="ghost"
                                    className="h-6 px-2 text-[11px] text-muted-foreground hover:text-destructive"
                                  >
                                    <Trash2 className="size-3" />
                                    删除
                                  </Button>
                                }
                                title="删除这条网申记忆？"
                                description={`删除「${row.questionLabel}」后，下次遇到同类字段或问题不会再自动复用它。`}
                                onConfirm={() => deleteMemories([row.id])}
                              />
                            </div>
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* ==================== DIALOG: MULTI-PROFILE UNIVERSAL MAPPING SYNC ==================== */}
      <Dialog open={syncDialogOpen} onOpenChange={setSyncDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Users className="size-4 text-primary" />
              一键同步通用映射到其他档案
            </DialogTitle>
            <DialogDescription>
              将当前档案已学习的 {stats.mappingCount} 条网站栏位映射规则，非破坏性地合并到选中的本地求职人档案中。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              <span>
                <strong>严格隐私隔离：</strong>仅同步栏位映射规则（如某网站输入框对应「政治面貌」槽位），绝不泄露姓名、手机、邮箱、证件号、经历或问答等任何个人隐私资料。
              </span>
            </div>

            <div className="space-y-1.5">
              <p className="text-xs font-medium text-muted-foreground">选择接收映射规则的档案：</p>
              {otherProfiles.map((profile) => {
                const checked = selectedTargetProfiles.has(profile.id);
                return (
                  <label
                    key={profile.id}
                    className={cn(
                      "flex cursor-pointer items-center justify-between rounded-xl border px-3 py-2.5 text-xs transition-colors",
                      checked ? "border-primary/40 bg-primary/[0.04]" : "border-border/60 hover:bg-muted/40"
                    )}
                  >
                    <div className="flex items-center gap-2.5">
                      <input
                        type="checkbox"
                        checked={checked}
                        disabled={!profile.initialized}
                        onChange={(e) => {
                          setSelectedTargetProfiles((prev) => {
                            const next = new Set(prev);
                            if (e.target.checked) next.add(profile.id);
                            else next.delete(profile.id);
                            return next;
                          });
                        }}
                      />
                      <span className={cn("size-2.5 rounded-full", PROFILE_DOT_CLASS[profile.color] ?? "bg-primary")} />
                      <span className="font-medium text-foreground">{profile.displayName}</span>
                    </div>
                    <span className="text-[11px] text-muted-foreground">
                      {profile.initialized ? `${profile.applicationCount} 条投递` : "尚未初始化"}
                    </span>
                  </label>
                );
              })}
            </div>

            {syncResults && (
              <div className="space-y-1 rounded-xl border border-border/60 bg-muted/30 p-3 text-xs">
                <p className="font-medium text-foreground">同步结果：</p>
                {syncResults.map((r) => (
                  <div key={r.id} className="flex items-start justify-between gap-3 text-muted-foreground">
                    <span className="shrink-0">{r.name}</span>
                    <span className={cn("text-right", r.status === "failed" && "text-destructive")}>
                      {r.message ??
                        (r.initialized === false
                          ? "数据库尚未初始化"
                          : `新增 ${r.addedMappings} 条 · 跳过已有 ${r.skippedMappings} 条`)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setSyncDialogOpen(false)}>
              关闭
            </Button>
            <Button
              type="button"
              disabled={syncBusy || selectedTargetProfiles.size === 0 || stats.mappingCount === 0}
              onClick={handleSyncToProfiles}
            >
              {syncBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Users className="size-3.5" />}
              {syncBusy ? "同步中…" : "立即同步"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ==================== DIALOG: PII-SAFE PORTABLE RULES PACK EXPORT ==================== */}
      <Dialog open={exportDialogOpen} onOpenChange={setExportDialogOpen}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Download className="size-4 text-primary" />
              导出网申规则包 JSON
            </DialogTitle>
            <DialogDescription>
              可用于个人多设备备份，或分享给同学导入共同提升各大厂网申一次命中率。
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/25 bg-emerald-500/[0.06] p-3 text-xs text-emerald-800 dark:text-emerald-300">
              <ShieldCheck className="mt-0.5 size-4 shrink-0" />
              <span>
                规则包只含「网站栏位 → 资料槽位」的映射，问答只附带白名单里的通用问题。姓名、联系方式、证件、地址、家庭、经历和开放题回答<strong>都不会写入</strong>导出文件；带登录或身份参数的网址也会跳过。
              </span>
            </div>

            <div className="rounded-xl border border-border/60 p-3 text-xs">
              <p className="font-medium text-foreground">默认包含：</p>
              <p className="mt-1 text-muted-foreground">
                · 通用字段映射规则（当前共 {stats.mappingCount} 条，自动剔除自定义私有槽位、岗位绑定和带登录参数的网址）
              </p>
            </div>

            <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-border/60 p-3 text-xs hover:bg-muted/30">
              <input
                type="checkbox"
                className="mt-0.5"
                checked={exportIncludeGeneric}
                onChange={(e) => setExportIncludeGeneric(e.target.checked)}
              />
              <span>
                <span className="font-medium text-foreground">
                  同时附带通用问答（可导出 {stats.shareableMemoryCount} 条）
                </span>
                <span className="mt-0.5 block text-muted-foreground">
                  只导出已确认、跨公司通用的「是否接受调剂」「招聘信息来源」「最早到岗时间」等白名单问题；其余记忆一律不导出。导入方需在「待确认」里确认后才会自动填写。
                </span>
              </span>
            </label>
          </div>

          <DialogFooter>
            <Button type="button" variant="ghost" onClick={() => setExportDialogOpen(false)}>
              取消
            </Button>
            <Button type="button" disabled={exportBusy} onClick={handleExportPack}>
              {exportBusy ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
              {exportBusy ? "正在生成…" : "下载规则包 JSON"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
