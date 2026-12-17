import { BookOpen, Brain, Building2, Crosshair, FolderOpen, Library, NotebookPen, Scale, Users, type LucideIcon } from "lucide-react";

export type ToolGroup = "面试备考" | "企查与决策" | "材料与记录";

export type ToolLinkItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  description: string;
  group: ToolGroup;
  chipClass: string;
  tag: string;
};

/** On 工具箱 (/tools): grouped by job-hunt lifecycle stage, one click away. */
export const TOOL_LINKS: ToolLinkItem[] = [
  {
    href: "/resume-drill",
    label: "简历深挖",
    icon: Crosshair,
    description: "按简历逐条追问，提前准备面试官会挖的点",
    group: "面试备考",
    chipClass: "bg-orange-500/12 text-orange-600 dark:bg-orange-400/15 dark:text-orange-300",
    tag: "AI 追问",
  },
  {
    href: "/interviews",
    label: "面经库",
    icon: BookOpen,
    description: "自己的面试记录和复盘，按公司、轮次查",
    group: "面试备考",
    chipClass: "bg-indigo-500/12 text-indigo-600 dark:bg-indigo-400/15 dark:text-indigo-300",
    tag: "复盘沉淀",
  },
  {
    href: "/question-banks",
    label: "题库",
    icon: Library,
    description: "笔试、面试题，刷题和错题",
    group: "面试备考",
    chipClass: "bg-blue-500/12 text-blue-600 dark:bg-blue-400/15 dark:text-blue-300",
    tag: "高频刷题",
  },
  {
    href: "/companies",
    label: "企业名录",
    icon: Building2,
    description: "公司资料、官网入口和岗位雷达",
    group: "企查与决策",
    chipClass: "bg-cyan-500/12 text-cyan-600 dark:bg-cyan-400/15 dark:text-cyan-300",
    tag: "官网雷达",
  },
  {
    href: "/compare",
    label: "Offer 对比",
    icon: Scale,
    description: "多个 Offer 的薪资、城市、发展放在一起比",
    group: "企查与决策",
    chipClass: "bg-emerald-500/12 text-emerald-600 dark:bg-emerald-400/15 dark:text-emerald-300",
    tag: "综合决策",
  },
  {
    href: "/library",
    label: "资料库",
    icon: FolderOpen,
    description: "证书、成绩单、作品等网申常用文件",
    group: "材料与记录",
    chipClass: "bg-amber-500/12 text-amber-600 dark:bg-amber-400/15 dark:text-amber-300",
    tag: "网申附件",
  },
  {
    href: "/contacts",
    label: "联系人",
    icon: Users,
    description: "HR、内推人、学长学姐，和跟进提醒",
    group: "材料与记录",
    chipClass: "bg-teal-500/12 text-teal-600 dark:bg-teal-400/15 dark:text-teal-300",
    tag: "人脉跟进",
  },
  {
    href: "/journey",
    label: "心路历程",
    icon: NotebookPen,
    description: "随手记下求职路上的心情和收获",
    group: "材料与记录",
    chipClass: "bg-pink-500/12 text-pink-600 dark:bg-pink-400/15 dark:text-pink-300",
    tag: "求职日记",
  },
  {
    href: "/personality",
    label: "性格测试",
    icon: Brain,
    description: "性格测评练习和结果",
    group: "材料与记录",
    chipClass: "bg-violet-500/12 text-violet-600 dark:bg-violet-400/15 dark:text-violet-300",
    tag: "测评准备",
  },
];

export const PINNED_TOOLS_STORAGE_KEY = "jobcompass:pinned-tools";
export const PINNED_TOOLS_EVENT = "jobcompass:pinned-tools-change";

const VALID_TOOL_HREFS = new Set(TOOL_LINKS.map((item) => item.href));
const EMPTY_PINNED: readonly string[] = [];

let cachedRaw: string | null | undefined;
let cachedParsed: readonly string[] = EMPTY_PINNED;

function parsePinnedRaw(raw: string | null): readonly string[] {
  if (!raw) return EMPTY_PINNED;
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return EMPTY_PINNED;
    const seen = new Set<string>();
    const valid: string[] = [];
    for (const item of parsed) {
      if (typeof item === "string" && VALID_TOOL_HREFS.has(item) && !seen.has(item)) {
        seen.add(item);
        valid.push(item);
      }
    }
    return valid.length > 0 ? valid : EMPTY_PINNED;
  } catch {
    return EMPTY_PINNED;
  }
}

/** Referentially stable snapshot for React `useSyncExternalStore`. */
export function getPinnedToolsSnapshot(): readonly string[] {
  if (typeof window === "undefined") return EMPTY_PINNED;
  try {
    const raw = window.localStorage.getItem(PINNED_TOOLS_STORAGE_KEY);
    if (raw === cachedRaw) return cachedParsed;
    cachedRaw = raw;
    cachedParsed = parsePinnedRaw(raw);
    return cachedParsed;
  } catch {
    return EMPTY_PINNED;
  }
}

export function getPinnedToolsServerSnapshot(): readonly string[] {
  return EMPTY_PINNED;
}

export function writePinnedToolHrefs(hrefs: readonly string[]): readonly string[] {
  if (typeof window === "undefined") return EMPTY_PINNED;
  const seen = new Set<string>();
  const valid: string[] = [];
  for (const href of hrefs) {
    if (VALID_TOOL_HREFS.has(href) && !seen.has(href)) {
      seen.add(href);
      valid.push(href);
    }
  }
  const raw = JSON.stringify(valid);
  try {
    window.localStorage.setItem(PINNED_TOOLS_STORAGE_KEY, raw);
  } catch {
    // Ignore storage quota / privacy mode errors.
  }
  cachedRaw = raw;
  cachedParsed = valid.length > 0 ? valid : EMPTY_PINNED;
  window.dispatchEvent(new CustomEvent(PINNED_TOOLS_EVENT, { detail: cachedParsed }));
  return cachedParsed;
}

export function togglePinnedTool(href: string): { pinned: boolean; list: readonly string[] } {
  const current = getPinnedToolsSnapshot();
  const exists = current.includes(href);
  const next = exists ? current.filter((item) => item !== href) : [...current, href];
  const list = writePinnedToolHrefs(next);
  return { pinned: !exists, list };
}

export function subscribePinnedTools(callback: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => callback();
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === PINNED_TOOLS_STORAGE_KEY) {
      callback();
    }
  };
  window.addEventListener(PINNED_TOOLS_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(PINNED_TOOLS_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}


