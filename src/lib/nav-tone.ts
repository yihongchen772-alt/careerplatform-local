/**
 * 罗盘 4.0: every module has its own icon colour (`Tone`) AND a full
 * Module Atmosphere (`ModuleAtmosphere`) that drives the page wallpaper glow,
 * Arc-style sidebar tint, PageHero aura, and surface mood when
 * `data-module-ambience="on"` (the default).
 */
export type Tone =
  | "blue"
  | "indigo"
  | "red"
  | "orange"
  | "amber"
  | "green"
  | "teal"
  | "cyan"
  | "purple"
  | "pink"
  | "slate"
  | "gray";

export type ModuleId =
  | "dashboard"
  | "browser"
  | "lists"
  | "applications"
  | "calendar"
  | "resumes"
  | "mock-interview"
  | "insights"
  | "tools"
  | "jobs"
  | "settings";

export type ModuleSurfaceMood =
  | "bento"
  | "cockpit"
  | "paper"
  | "pipeline"
  | "timeline"
  | "gallery"
  | "studio"
  | "editorial"
  | "launcher"
  | "radar"
  | "neutral";

export type ModuleAtmosphere = {
  id: ModuleId;
  label: string;
  subtitle: string;
  tone: Tone;
  accent: string;
  accentDark: string;
  glow1: string;
  glow2: string;
  surfaceMood: ModuleSurfaceMood;
};

export const MODULE_ATMOSPHERES: Record<ModuleId, ModuleAtmosphere> = {
  dashboard: {
    id: "dashboard",
    label: "总览",
    subtitle: "晨光仪表盘",
    tone: "blue",
    accent: "#2a66f5",
    accentDark: "#5c92ff",
    glow1: "#6aa4ff",
    glow2: "#fbbf24",
    surfaceMood: "bento",
  },
  browser: {
    id: "browser",
    label: "网申浏览器",
    subtitle: "沉浸驾驶舱",
    tone: "cyan",
    accent: "#0e8bd4",
    accentDark: "#38bdf8",
    glow1: "#38bdf8",
    glow2: "#06b6d4",
    surfaceMood: "cockpit",
  },
  lists: {
    id: "lists",
    label: "我的清单",
    subtitle: "清爽手账便签",
    tone: "amber",
    accent: "#d97706",
    accentDark: "#fbbf24",
    glow1: "#fcd34d",
    glow2: "#f59e0b",
    surfaceMood: "paper",
  },
  applications: {
    id: "applications",
    label: "投递记录",
    subtitle: "流态看板工作台",
    tone: "indigo",
    accent: "#554ce8",
    accentDark: "#818cf8",
    glow1: "#818cf8",
    glow2: "#38bdf8",
    surfaceMood: "pipeline",
  },
  calendar: {
    id: "calendar",
    label: "日程",
    subtitle: "时序时间轴",
    tone: "red",
    accent: "#e5484d",
    accentDark: "#fb7185",
    glow1: "#fda4af",
    glow2: "#fb923c",
    surfaceMood: "timeline",
  },
  resumes: {
    id: "resumes",
    label: "简历与资料",
    subtitle: "作品集画廊",
    tone: "teal",
    accent: "#0d9488",
    accentDark: "#2dd4bf",
    glow1: "#5eead4",
    glow2: "#34d399",
    surfaceMood: "gallery",
  },
  "mock-interview": {
    id: "mock-interview",
    label: "AI 模拟面试",
    subtitle: "声波演播室",
    tone: "purple",
    accent: "#7c3aed",
    accentDark: "#a78bfa",
    glow1: "#c084fc",
    glow2: "#818cf8",
    surfaceMood: "studio",
  },
  insights: {
    id: "insights",
    label: "转化率洞察",
    subtitle: "数据画报",
    tone: "pink",
    accent: "#db2777",
    accentDark: "#f472b6",
    glow1: "#f472b6",
    glow2: "#22d3ee",
    surfaceMood: "editorial",
  },
  jobs: {
    id: "jobs",
    label: "找岗雷达",
    subtitle: "秋招信息与岗位池",
    tone: "green",
    accent: "#16a34a",
    accentDark: "#4ade80",
    glow1: "#4ade80",
    glow2: "#f59e0b",
    surfaceMood: "radar",
  },
  tools: {
    id: "tools",
    label: "工具箱",
    subtitle: "扩展资源库",
    tone: "slate",
    accent: "#475569",
    accentDark: "#94a3b8",
    glow1: "#94a3b8",
    glow2: "#60a5fa",
    surfaceMood: "launcher",
  },
  settings: {
    id: "settings",
    label: "设置",
    subtitle: "偏好与主题",
    tone: "gray",
    accent: "#4b5563",
    accentDark: "#9ca3af",
    glow1: "#94a3b8",
    glow2: "#cbd5e1",
    surfaceMood: "neutral",
  },
};

const TONES: [prefix: string, tone: Tone][] = [
  ["/dashboard", "blue"],
  ["/calendar", "red"],
  ["/leads", "orange"],
  ["/pool", "green"],
  ["/browser", "cyan"],
  ["/applications", "indigo"],
  ["/resumes", "teal"],
  ["/mock-interview", "purple"],
  ["/insights", "pink"],
  ["/tools", "slate"],
  ["/resume-drill", "orange"],
  ["/interviews", "indigo"],
  ["/question-banks", "blue"],
  ["/companies", "cyan"],
  ["/lists", "amber"],
  ["/compare", "green"],
  ["/library", "amber"],
  ["/contacts", "teal"],
  ["/journey", "pink"],
  ["/personality", "purple"],
  ["/settings", "gray"],
];

const MODULES: [prefix: string, moduleId: ModuleId][] = [
  ["/dashboard", "dashboard"],
  ["/browser", "browser"],
  ["/lists", "lists"],
  ["/applications", "applications"],
  ["/calendar", "calendar"],
  ["/resumes", "resumes"],
  ["/library", "resumes"],
  ["/mock-interview", "mock-interview"],
  ["/resume-drill", "mock-interview"],
  ["/interviews", "mock-interview"],
  ["/question-banks", "mock-interview"],
  ["/insights", "insights"],
  ["/compare", "insights"],
  ["/leads", "jobs"],
  ["/pool", "jobs"],
  ["/companies", "jobs"],
  ["/tools", "tools"],
  ["/contacts", "tools"],
  ["/journey", "tools"],
  ["/personality", "tools"],
  ["/settings", "settings"],
];

/** The tone of the module a path belongs to (the longest matching prefix); blue when none does. */
export function toneForPath(pathname: string): Tone {
  let best: [string, Tone] | null = null;
  for (const entry of TONES) {
    const prefix = entry[0];
    const within = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (within && (!best || prefix.length > best[0].length)) best = entry;
  }
  return best ? best[1] : "blue";
}

/** The semantic module ID a path belongs to (drives `data-module` atmosphere tokens). */
export function moduleForPath(pathname: string): ModuleId {
  let best: [string, ModuleId] | null = null;
  for (const entry of MODULES) {
    const prefix = entry[0];
    const within = pathname === prefix || pathname.startsWith(`${prefix}/`);
    if (within && (!best || prefix.length > best[0].length)) best = entry;
  }
  return best ? best[1] : "dashboard";
}

/** Full atmosphere metadata for the current pathname. */
export function atmosphereForPath(pathname: string): ModuleAtmosphere {
  return MODULE_ATMOSPHERES[moduleForPath(pathname)];
}
