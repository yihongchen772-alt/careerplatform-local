"use client";

import { createContext, useContext, useEffect, useSyncExternalStore } from "react";
import {
  applyTheme,
  DEFAULT_PALETTE,
  DEFAULT_STYLE,
  normalizeDensity,
  normalizeGlass,
  normalizePalette,
  normalizeSeedColor,
  normalizeStyle,
  THEME_DENSITY_KEY,
  THEME_GLASS_KEY,
  THEME_MODE_KEY,
  THEME_PALETTE_KEY,
  THEME_SEED_KEY,
  THEME_STYLE_KEY,
  type ThemeDensity,
  type ThemeGlass,
  type ThemeMode,
  type ThemePalette,
  type ThemeStyle,
} from "@/lib/theme";

type ThemeContextValue = {
  mode: ThemeMode;
  palette: ThemePalette;
  style: ThemeStyle;
  density: ThemeDensity;
  seedColor: string;
  glass: ThemeGlass;
  setMode: (mode: ThemeMode) => void;
  setPalette: (palette: ThemePalette) => void;
  setStyle: (style: ThemeStyle) => void;
  setDensity: (density: ThemeDensity) => void;
  setSeedColor: (color: string) => void;
  setGlass: (glass: ThemeGlass) => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function makeStore<T extends string>(key: string, fallback: T) {
  const listeners = new Set<() => void>();
  return {
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    getSnapshot(): T {
      return (localStorage.getItem(key) as T | null) ?? fallback;
    },
    getServerSnapshot(): T {
      return fallback;
    },
    set(value: T) {
      localStorage.setItem(key, value);
      listeners.forEach((l) => l());
    },
  };
}

const modeStore = makeStore<ThemeMode>(THEME_MODE_KEY, "system");
const paletteStore = makeStore<ThemePalette>(THEME_PALETTE_KEY, DEFAULT_PALETTE);
const styleStore = makeStore<ThemeStyle>(THEME_STYLE_KEY, DEFAULT_STYLE);
const densityStore = makeStore<ThemeDensity>(THEME_DENSITY_KEY, "standard");
const seedStore = makeStore<string>(THEME_SEED_KEY, "#1a73e8");
const glassStore = makeStore<ThemeGlass>(THEME_GLASS_KEY, "soft");

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const mode = useSyncExternalStore(
    modeStore.subscribe,
    modeStore.getSnapshot,
    modeStore.getServerSnapshot
  );
  const rawPalette = useSyncExternalStore(
    paletteStore.subscribe,
    paletteStore.getSnapshot,
    paletteStore.getServerSnapshot
  );
  const rawStyle = useSyncExternalStore(
    styleStore.subscribe,
    styleStore.getSnapshot,
    styleStore.getServerSnapshot
  );
  const rawDensity = useSyncExternalStore(
    densityStore.subscribe,
    densityStore.getSnapshot,
    densityStore.getServerSnapshot
  );
  const rawSeed = useSyncExternalStore(
    seedStore.subscribe,
    seedStore.getSnapshot,
    seedStore.getServerSnapshot
  );

  const rawGlass = useSyncExternalStore(
    glassStore.subscribe,
    glassStore.getSnapshot,
    glassStore.getServerSnapshot
  );
  const palette = normalizePalette(rawPalette);
  const style = normalizeStyle(rawStyle);
  const density = normalizeDensity(rawDensity);
  const seedColor = normalizeSeedColor(rawSeed);
  const glass = normalizeGlass(rawGlass);

  useEffect(() => {
    applyTheme(mode, palette, style, density, seedColor, glass);
    if (mode !== "system") return;
    // "跟随系统" needs to react live if the OS theme flips while the tab is open.
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => applyTheme(mode, palette, style, density, seedColor, glass);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [mode, palette, style, density, seedColor, glass]);

  return (
    <ThemeContext.Provider
      value={{
        mode,
        palette,
        style,
        density,
        seedColor,
        glass,
        setMode: modeStore.set,
        setPalette: paletteStore.set,
        setStyle: styleStore.set,
        setDensity: densityStore.set,
        setSeedColor: seedStore.set,
        setGlass: glassStore.set,
      }}
    >
      {children}
    </ThemeContext.Provider>
  );
}

export function useThemeSettings(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error("useThemeSettings must be used inside ThemeProvider");
  return ctx;
}
