export type ThemeMode = "light" | "dark" | "system";
export type ThemePalette =
  | "compass"
  | "indigo"
  | "tech"
  | "aurora"
  | "champagne"
  | "titanium"
  | "mono"
  | "google"
  | "pixel-lavender"
  | "pixel-sage"
  | "pixel-coral"
  | "rose"
  | "amber"
  | "custom";

/** How surfaces look, independent of color: 罗盘 (the default since v3.0; glass since v3.1), Apple (iOS/Liquid Glass/macOS), Google (Material You/Workspace), or Minimalist Studio. */
export type ThemeStyle = "compass" | "soft" | "glass" | "classic" | "material" | "pixel" | "minimal";

/** v4.0 Theme Store 2.0 full-device skin packs ("手机主题包"). */
export type ThemePackId =
  | "compass-v4"
  | "editorial-paper"
  | "linear-obsidian"
  | "liquid-glass"
  | "material-expressive"
  | "custom";

export type ThemeDensity = "compact" | "standard" | "comfortable";

/** 罗盘 3.1/4.0's 玻璃质感: 柔和 (more opaque, easier to read; the default) or 通透 (see-through, a brighter wallpaper). Only 罗盘 uses it. */
export type ThemeGlass = "soft" | "clear";

export type ThemeEcosystem = "compass" | "apple" | "google" | "studio";

export const THEME_MODE_KEY = "careerplatform:theme-mode";
export const THEME_PALETTE_KEY = "careerplatform:theme-palette";
export const THEME_STYLE_KEY = "careerplatform:theme-style";
export const THEME_PACK_KEY = "careerplatform:theme-pack";
export const THEME_MODULE_AMBIENCE_KEY = "careerplatform:theme-module-ambience";
export const THEME_DENSITY_KEY = "careerplatform:theme-density";
export const THEME_SEED_KEY = "careerplatform:theme-seed";
export const THEME_GLASS_KEY = "careerplatform:theme-glass";
/** Set once v3.0 has moved this browser onto 罗盘 3.0; after that the user's own pick stands. */
export const THEME_V3_KEY = "careerplatform:theme-v3";
export const DEFAULT_STYLE: ThemeStyle = "compass";
export const DEFAULT_PALETTE: ThemePalette = "compass";
export const DEFAULT_PACK: ThemePackId = "compass-v4";

export type ThemePackDefinition = {
  id: Exclude<ThemePackId, "custom">;
  name: string;
  englishName: string;
  badge: string;
  tagline: string;
  description: string;
  style: ThemeStyle;
  palette: ThemePalette;
  glass?: ThemeGlass;
  /** If set, picking this pack also switches light/dark mode to its signature mood. */
  preferredMode?: ThemeMode;
  preview: {
    wallpaper: string;
    sidebar: string;
    card: string;
    cardBorder: string;
    accent: string;
    accent2: string;
    text: string;
    muted: string;
    isDarkPreview?: boolean;
  };
};

export const THEME_PACKS: ThemePackDefinition[] = [
  {
    id: "compass-v4",
    name: "罗盘 4.0 · 晨雾玻璃",
    englishName: "Morning Mist",
    badge: "4.0 默认",
    tagline: "柔光玻璃 · 2.5D 图标 · 随页变色",
    description: "澎湃 OS 4 与 iOS 26 分层柔光玻璃，每个模块拥有专属微光壁纸与 2.5D 彩色图标。",
    style: "compass",
    palette: "compass",
    glass: "soft",
    preview: {
      wallpaper: "linear-gradient(135deg, #e5efff 0%, #edf5f8 52%, #efeafd 100%)",
      sidebar: "rgba(255,255,255,0.72)",
      card: "rgba(255,255,255,0.82)",
      cardBorder: "rgba(16,24,40,0.08)",
      accent: "#2a66f5",
      accent2: "#56d4c8",
      text: "#101828",
      muted: "#667085",
    },
  },
  {
    id: "editorial-paper",
    name: "纸感手账 · Editorial Paper",
    englishName: "Editorial Paper",
    badge: "护眼",
    tagline: "宣纸暖白 · 实体描边 · 莫兰迪色",
    description: "温润护眼宣纸底色配 1px 精致实体描边与低饱和莫兰迪模块色，长时间看简历不累眼。",
    style: "minimal",
    palette: "champagne",
    preferredMode: "light",
    preview: {
      wallpaper: "linear-gradient(135deg, #f7f3eb 0%, #f4efe6 100%)",
      sidebar: "#f1ebe0",
      card: "#fffdf9",
      cardBorder: "rgba(68,54,39,0.13)",
      accent: "#9c6334",
      accent2: "#c99668",
      text: "#2c2218",
      muted: "#7c6b5a",
    },
  },
  {
    id: "linear-obsidian",
    name: "极客暗夜 · Linear Obsidian",
    englishName: "Linear Obsidian",
    badge: "暗夜",
    tagline: "曜石深黑 · 1px 发光微边 · 霓虹微光",
    description: "深邃曜石黑底与 1px 极细高光微边框，克制的霓虹模块微光，高对比极客生产力质感。",
    style: "minimal",
    palette: "indigo",
    preferredMode: "dark",
    preview: {
      wallpaper: "linear-gradient(135deg, #0b0c10 0%, #10121a 60%, #141224 100%)",
      sidebar: "#0e1017",
      card: "#14161f",
      cardBorder: "rgba(255,255,255,0.11)",
      accent: "#818cf8",
      accent2: "#38bdf8",
      text: "#f1f5f9",
      muted: "#8b94a8",
      isDarkPreview: true,
    },
  },
  {
    id: "liquid-glass",
    name: "液态极光 · Liquid Glass",
    englishName: "Liquid Glass",
    badge: "惊艳",
    tagline: "高通透折光玻璃 · 流光动态壁纸",
    description: "iOS 26 级高通透折射镜面玻璃与流光极光景深，悬浮岛层层通透，视觉冲击力拉满。",
    style: "glass",
    palette: "tech",
    glass: "clear",
    preview: {
      wallpaper: "linear-gradient(135deg, #0c1932 0%, #103252 50%, #1e1c4a 100%)",
      sidebar: "rgba(255,255,255,0.16)",
      card: "rgba(255,255,255,0.20)",
      cardBorder: "rgba(255,255,255,0.34)",
      accent: "#38bdf8",
      accent2: "#a78bfa",
      text: "#f8fafc",
      muted: "#cbd5e1",
      isDarkPreview: true,
    },
  },
  {
    id: "material-expressive",
    name: "清新物语 · Material Expressive",
    englishName: "Material Expressive",
    badge: "M3",
    tagline: "大胶囊圆角 · 纯色阶分层 · 零阴影",
    description: "Android 16 Material 3 Expressive 表现力风格，高亲和力莫兰迪色块分层与圆润药丸交互。",
    style: "material",
    palette: "pixel-lavender",
    preview: {
      wallpaper: "linear-gradient(135deg, #f5effa 0%, #efe6f8 100%)",
      sidebar: "#ebe1f5",
      card: "#fbf8fe",
      cardBorder: "rgba(103,80,164,0.12)",
      accent: "#6750a4",
      accent2: "#9a82db",
      text: "#1d192b",
      muted: "#625b71",
    },
  },
];

export const GLASS_MODES: { id: ThemeGlass; label: string; description: string }[] = [
  { id: "soft", label: "柔和", description: "玻璃更不透明，字更清楚" },
  { id: "clear", label: "通透", description: "玻璃更透，底色更鲜艳" },
];

export const DENSITIES: { id: ThemeDensity; label: string; description: string }[] = [
  { id: "compact", label: "紧凑高效", description: "更小留白，同屏多看 20% 表格与岗位" },
  { id: "standard", label: "标准舒适", description: "默认黄金比例，兼顾密度与呼吸感" },
  { id: "comfortable", label: "宽松大字", description: "更舒展的字号与间距，久看不累眼" },
];

export const CUSTOM_SEED_SWATCHES: { color: string; label: string }[] = [
  { color: "#1a73e8", label: "晴空蓝" },
  { color: "#7c3aed", label: "电光紫" },
  { color: "#0ea5e9", label: "冰川青" },
  { color: "#10b981", label: "森林绿" },
  { color: "#f97316", label: "落日橘" },
  { color: "#ec4899", label: "洋红粉" },
  { color: "#e11d48", label: "绯红" },
  { color: "#ca8a04", label: "琥珀黄" },
];

export const STYLES: {
  id: ThemeStyle;
  label: string;
  ecosystem: ThemeEcosystem;
  badge: string;
  description: string;
}[] = [
  {
    id: "compass",
    label: "罗盘 4.0",
    ecosystem: "compass",
    badge: "4.0 默认",
    description: "柔光玻璃、彩色立体图标与大圆角，参考澎湃OS 4 与 iOS 26",
  },
  {
    id: "soft",
    label: "iOS 柔光岛",
    ecosystem: "apple",
    badge: "Apple",
    description: "Apple Bento 悬浮岛、大圆角白卡与柔光高光",
  },
  {
    id: "glass",
    label: "iOS 26 液态玻璃",
    ecosystem: "apple",
    badge: "Apple",
    description: "Liquid Glass 折射镜面玻璃与多层极光景深",
  },
  {
    id: "classic",
    label: "macOS 炫彩",
    ecosystem: "apple",
    badge: "Apple",
    description: "原生桌面侧栏、流光渐变横幅与立体按钮",
  },
  {
    id: "material",
    label: "Android Material You",
    ecosystem: "google",
    badge: "Android · M3",
    description: "Google M3 色调分层、28dp 亲和大圆角与药丸导航",
  },
  {
    id: "pixel",
    label: "Google 晴空桌面",
    ecosystem: "google",
    badge: "Google",
    description: "Gmail / Drive 半药丸侧栏、清透白卡与高可读排版",
  },
  {
    id: "minimal",
    label: "纯粹极简",
    ecosystem: "studio",
    badge: "Studio",
    description: "编辑室留白、1px 锐利线条与零光晕专注阅读",
  },
];

export const PALETTES: {
  id: ThemePalette;
  label: string;
  ecosystem: "compass" | "apple" | "google";
  description: string;
  swatch: string;
  swatch2: string;
  surface: string;
  darkSurface: string;
}[] = [
  {
    id: "compass",
    label: "罗盘蓝",
    ecosystem: "compass",
    description: "取自新罗盘图标的蓝与青 · 默认",
    swatch: "#2a66f5",
    swatch2: "#6fdccf",
    surface: "#edf1f8",
    darkSurface: "#0a0d14",
  },
  // Apple 生态色系
  {
    id: "indigo",
    label: "星云紫蓝",
    ecosystem: "apple",
    description: "iPhone Pro 靛紫",
    swatch: "#5147e5",
    swatch2: "#9366f5",
    surface: "#f2f2fc",
    darkSurface: "#141625",
  },
  {
    id: "tech",
    label: "天峰冰蓝",
    ecosystem: "apple",
    description: "Apple 官网蓝 · 清冽科技",
    swatch: "#0071e3",
    swatch2: "#00a8e8",
    surface: "#edf5ff",
    darkSurface: "#0e1a2c",
  },
  {
    id: "aurora",
    label: "翡翠极光",
    ecosystem: "apple",
    description: "冰川薄荷 · 灵动青绿",
    swatch: "#0b8a82",
    swatch2: "#06b6d4",
    surface: "#e9f6f3",
    darkSurface: "#0c2022",
  },
  {
    id: "champagne",
    label: "沙漠钛金",
    ecosystem: "apple",
    description: "iPhone Pro 暖金 · 温润质感",
    swatch: "#a36635",
    swatch2: "#d89f6c",
    surface: "#f8f2ea",
    darkSurface: "#1e1712",
  },
  {
    id: "titanium",
    label: "原色钛金属",
    ecosystem: "apple",
    description: "冷冽银灰蓝 · 精密工业",
    swatch: "#445d7a",
    swatch2: "#748da6",
    surface: "#ecf0f5",
    darkSurface: "#151c25",
  },
  {
    id: "mono",
    label: "曜石黑白",
    ecosystem: "apple",
    description: "Apple Studio 纯粹高对比",
    swatch: "#1d1d1f",
    swatch2: "#6e6e73",
    surface: "#f5f5f7",
    darkSurface: "#0e0e11",
  },

  // Google / Android Material You 色系
  {
    id: "google",
    label: "Google 晴空蓝",
    ecosystem: "google",
    description: "Chrome / Android 标志蓝",
    swatch: "#1a73e8",
    swatch2: "#4285f4",
    surface: "#eef4fc",
    darkSurface: "#11161f",
  },
  {
    id: "pixel-lavender",
    label: "M3 薰衣草紫",
    ecosystem: "google",
    description: "Material You 官方丁香紫",
    swatch: "#6750a4",
    swatch2: "#9a82db",
    surface: "#f5effa",
    darkSurface: "#16131d",
  },
  {
    id: "pixel-sage",
    label: "Pixel 鼠尾草绿",
    ecosystem: "google",
    description: "Android 15 护眼灰绿",
    swatch: "#386a4b",
    swatch2: "#6ea884",
    surface: "#eef5ef",
    darkSurface: "#101712",
  },
  {
    id: "pixel-coral",
    label: "Pixel 珊瑚陶橘",
    ecosystem: "google",
    description: "Material You 暖阳赤陶",
    swatch: "#c44d34",
    swatch2: "#e88464",
    surface: "#fcf1ec",
    darkSurface: "#1c1310",
  },
  {
    id: "rose",
    label: "樱花粉雾",
    ecosystem: "google",
    description: "Pixel 玫瑰石英 · 温柔清透",
    swatch: "#cf3f70",
    swatch2: "#f07aa1",
    surface: "#fdf0f5",
    darkSurface: "#1c1116",
  },
  {
    id: "amber",
    label: "暖阳琥珀金",
    ecosystem: "google",
    description: "Material You 蜂蜜晨光",
    swatch: "#b4690e",
    swatch2: "#e09c38",
    surface: "#fbf5e8",
    darkSurface: "#1b160d",
  },
];

export const THEME_PRESETS: {
  id: string;
  label: string;
  tag: string;
  style: ThemeStyle;
  palette: ThemePalette;
  swatch: string;
  swatch2: string;
}[] = [
  {
    id: "compass-4",
    label: "罗盘 4.0 · 晨雾玻璃",
    tag: "默认",
    style: "compass",
    palette: "compass",
    swatch: "#2a66f5",
    swatch2: "#6fdccf",
  },
  {
    id: "ios-bento",
    label: "iPhone 柔光",
    tag: "Apple",
    style: "soft",
    palette: "tech",
    swatch: "#0071e3",
    swatch2: "#00a8e8",
  },
  {
    id: "ios-liquid",
    label: "iOS 26 液态玻璃",
    tag: "Apple",
    style: "glass",
    palette: "indigo",
    swatch: "#5147e5",
    swatch2: "#9366f5",
  },
  {
    id: "android-m3",
    label: "Android Material You",
    tag: "Android",
    style: "material",
    palette: "pixel-lavender",
    swatch: "#6750a4",
    swatch2: "#9a82db",
  },
  {
    id: "pixel-sage-m3",
    label: "Pixel 护眼鼠尾草",
    tag: "Android",
    style: "material",
    palette: "pixel-sage",
    swatch: "#386a4b",
    swatch2: "#6ea884",
  },
  {
    id: "google-workspace",
    label: "Google 晴空桌面",
    tag: "Google",
    style: "pixel",
    palette: "google",
    swatch: "#1a73e8",
    swatch2: "#4285f4",
  },
  {
    id: "studio-mono",
    label: "Studio 极简黑白",
    tag: "Studio",
    style: "minimal",
    palette: "mono",
    swatch: "#1d1d1f",
    swatch2: "#6e6e73",
  },
];

const VALID_STYLES = new Set<string>(STYLES.map((s) => s.id));
const VALID_PALETTES = new Set<string>([...PALETTES.map((p) => p.id), "custom"]);
const VALID_DENSITIES = new Set<string>(DENSITIES.map((d) => d.id));
const VALID_PACKS = new Set<string>([...THEME_PACKS.map((p) => p.id), "custom"]);

export function normalizeStyle(value: string | null | undefined): ThemeStyle {
  return value && VALID_STYLES.has(value) ? (value as ThemeStyle) : DEFAULT_STYLE;
}

export function normalizePalette(value: string | null | undefined): ThemePalette {
  return value && VALID_PALETTES.has(value) ? (value as ThemePalette) : DEFAULT_PALETTE;
}

export function normalizePack(value: string | null | undefined): ThemePackId {
  return value && VALID_PACKS.has(value) ? (value as ThemePackId) : DEFAULT_PACK;
}

export function normalizeModuleAmbience(value: string | null | undefined): boolean {
  return value !== "off";
}

export function normalizeDensity(value: string | null | undefined): ThemeDensity {
  return value && VALID_DENSITIES.has(value) ? (value as ThemeDensity) : "standard";
}

export function normalizeGlass(value: string | null | undefined): ThemeGlass {
  return value === "clear" ? "clear" : "soft";
}

export function normalizeSeedColor(value: string | null | undefined): string {
  return typeof value === "string" && /^#[0-9a-fA-F]{6}$/.test(value.trim()) ? value.trim() : "#1a73e8";
}

export function resolveIsDark(mode: ThemeMode): boolean {
  if (mode === "dark") return true;
  if (mode === "light") return false;
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-color-scheme: dark)").matches
  );
}

export function paletteBackgroundColor(palette: ThemePalette, isDark: boolean, pack?: ThemePackId): string {
  if (pack === "editorial-paper") return isDark ? "#161412" : "#f7f3eb";
  if (pack === "linear-obsidian") return isDark ? "#0b0c10" : "#f5f6fa";
  const entry = PALETTES.find((p) => p.id === palette);
  if (entry) return isDark ? entry.darkSurface : entry.surface;
  return isDark ? "#121318" : "#f5f6fa";
}

/** Applies mode+palette+style+density+seed+glass+pack+moduleAmbience to <html> and syncs Electron native chrome.
 * Shared by the blocking no-flash script (in layout.tsx) and the client provider. */
export function applyTheme(
  mode: ThemeMode,
  palette: ThemePalette,
  style: ThemeStyle,
  density: ThemeDensity = "standard",
  seedColor = "#1a73e8",
  glass: ThemeGlass = "soft",
  pack: ThemePackId = DEFAULT_PACK,
  moduleAmbience = true
) {
  const root = document.documentElement;
  const isDark = resolveIsDark(mode);
  const safePalette = normalizePalette(palette);
  const safeStyle = normalizeStyle(style);
  const safeDensity = normalizeDensity(density);
  const safeSeed = normalizeSeedColor(seedColor);
  const safePack = normalizePack(pack);

  root.classList.toggle("dark", isDark);
  root.setAttribute("data-palette", safePalette);
  root.setAttribute("data-style", safeStyle);
  root.setAttribute("data-density", safeDensity);
  root.setAttribute("data-glass", normalizeGlass(glass));
  root.setAttribute("data-pack", safePack);
  root.setAttribute("data-module-ambience", moduleAmbience ? "on" : "off");
  if (safePalette === "custom") {
    root.style.setProperty("--seed-color", safeSeed);
  } else {
    root.style.removeProperty("--seed-color");
  }

  const bg = paletteBackgroundColor(safePalette, isDark, safePack);
  const meta = document.querySelector('meta[name="theme-color"]');
  if (meta) meta.setAttribute("content", bg);

  if (typeof window !== "undefined") {
    void window.desktopTheme?.sync({ mode, isDark, backgroundColor: bg }).catch(() => {});
  }
}
