"use client";

import { createContext, useCallback, useContext, useEffect, useSyncExternalStore } from "react";
import {
  applyTheme,
  DEFAULT_PACK,
  DEFAULT_PALETTE,
  DEFAULT_STYLE,
  normalizeDensity,
  normalizeGlass,
  normalizeModuleAmbience,
  normalizePack,
  normalizePalette,
  normalizeSeedColor,
  normalizeStyle,
  THEME_DENSITY_KEY,
  THEME_GLASS_KEY,
  THEME_MODE_KEY,
  THEME_MODULE_AMBIENCE_KEY,
  THEME_PACK_KEY,
  THEME_PACKS,
  THEME_PALETTE_KEY,
  THEME_SEED_KEY,
  THEME_STYLE_KEY,
  type ThemeDensity,
  type ThemeGlass,
  type ThemeMode,
  type ThemePackId,
  type ThemePalette,
  type ThemeStyle,
} from "@/lib/theme";

type ThemeContextValue = {
  mode: ThemeMode;
  palette: ThemePalette;
  style: ThemeStyle;
  pack: ThemePackId;
  moduleAmbience: boolean;
  density: ThemeDensity;
  seedColor: string;
  glass: ThemeGlass;
  setMode: (mode: ThemeMode) => void;
  setPalette: (palette: ThemePalette) => void;
  setStyle: (style: ThemeStyle) => void;
  applyPack: (packId: Exclude<ThemePackId, "custom">) => void;
  setModuleAmbience: (enabled: boolean) => void;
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
      try {
        return (localStorage.getItem(key) as T | null) ?? fallback;
      } catch {
        return fallback;
      }
    },
    getServerSnapshot(): T {
      return fallback;
    },
    set(value: T) {
      try {
        localStorage.setItem(key, value);
      } catch {
        // Ignore storage errors
      }
      listeners.forEach((l) => l());
    },
  };
}

const modeStore = makeStore<ThemeMode>(THEME_MODE_KEY, "system");
const paletteStore = makeStore<ThemePalette>(THEME_PALETTE_KEY, DEFAULT_PALETTE);
const styleStore = makeStore<ThemeStyle>(THEME_STYLE_KEY, DEFAULT_STYLE);
const packStore = makeStore<ThemePackId>(THEME_PACK_KEY, DEFAULT_PACK);
const ambienceStore = makeStore<"on" | "off">(THEME_MODULE_AMBIENCE_KEY, "on");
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
  const rawPack = useSyncExternalStore(
    packStore.subscribe,
    packStore.getSnapshot,
    packStore.getServerSnapshot
  );
  const rawAmbience = useSyncExternalStore(
    ambienceStore.subscribe,
    ambienceStore.getSnapshot,
    ambienceStore.getServerSnapshot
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
  const pack = normalizePack(rawPack);
  const moduleAmbience = normalizeModuleAmbience(rawAmbience);
  const density = normalizeDensity(rawDensity);
  const seedColor = normalizeSeedColor(rawSeed);
  const glass = normalizeGlass(rawGlass);

  const setPalette = useCallback((next: ThemePalette) => {
    paletteStore.set(next);
    packStore.set("custom");
  }, []);

  const setStyle = useCallback((next: ThemeStyle) => {
    styleStore.set(next);
    packStore.set("custom");
  }, []);

  const applyPack = useCallback((packId: Exclude<ThemePackId, "custom">) => {
    const def = THEME_PACKS.find((p) => p.id === packId);
    if (!def) return;
    packStore.set(def.id);
    styleStore.set(def.style);
    paletteStore.set(def.palette);
    if (def.glass) glassStore.set(def.glass);
    if (def.preferredMode) modeStore.set(def.preferredMode);
  }, []);

  const setModuleAmbience = useCallback((enabled: boolean) => {
    ambienceStore.set(enabled ? "on" : "off");
  }, []);

  useEffect(() => {
    applyTheme(mode, palette, style, density, seedColor, glass, pack, moduleAmbience);
    if (mode !== "system") return;
    // "跟随系统" needs to react live if the OS theme flips while the tab is open.
    const mq = window.matchMedia("(prefers-color-scheme: dark)");
    const handler = () => applyTheme(mode, palette, style, density, seedColor, glass, pack, moduleAmbience);
    mq.addEventListener("change", handler);
    return () => mq.removeEventListener("change", handler);
  }, [mode, palette, style, density, seedColor, glass, pack, moduleAmbience]);

  return (
    <ThemeContext.Provider
      value={{
        mode,
        palette,
        style,
        pack,
        moduleAmbience,
        density,
        seedColor,
        glass,
        setMode: modeStore.set,
        setPalette,
        setStyle,
        applyPack,
        setModuleAmbience,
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
