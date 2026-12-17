"use client";

import { Check, Sparkles, Wand2 } from "lucide-react";
import { THEME_PACKS, type ThemePackDefinition, type ThemePackId } from "@/lib/theme";
import { cn } from "@/lib/utils";

/** Realistic miniature UI thumbnail for each full-device theme pack. */
function ThemePackThumbnail({
  def,
  compact = false,
}: {
  def: ThemePackDefinition;
  compact?: boolean;
}) {
  const { preview } = def;
  const isGlass = def.id === "liquid-glass" || def.id === "compass-v4";
  const isMaterial = def.id === "material-expressive";
  const isObsidian = def.id === "linear-obsidian";

  return (
    <span
      className={cn(
        "relative block w-full overflow-hidden border",
        compact ? "h-14 rounded-lg p-1.5" : "h-24 rounded-xl p-2",
        preview.isDarkPreview ? "border-white/15" : "border-black/[0.08]"
      )}
      style={{ background: preview.wallpaper }}
    >
      {/* Ambient glow blobs for glass / obsidian packs */}
      {(isGlass || isObsidian) && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -top-4 -right-3 size-14 rounded-full opacity-55 blur-md"
            style={{ backgroundColor: preview.accent }}
          />
          <span
            aria-hidden="true"
            className="pointer-events-none absolute -bottom-4 -left-2 size-12 rounded-full opacity-45 blur-md"
            style={{ backgroundColor: preview.accent2 }}
          />
        </>
      )}

      <span className="relative flex h-full gap-1.5">
        {/* Mini sidebar */}
        <span
          className={cn(
            "flex flex-col gap-1 border p-1",
            compact ? "w-6 rounded-md" : "w-9 rounded-lg",
            isMaterial && "rounded-xl"
          )}
          style={{
            backgroundColor: preview.sidebar,
            borderColor: preview.cardBorder,
          }}
        >
          <span
            className="block h-1.5 w-full rounded-full"
            style={{ backgroundColor: preview.accent }}
          />
          <span
            className="block h-1 w-3/4 rounded-full opacity-35"
            style={{ backgroundColor: preview.text }}
          />
          <span
            className="block h-1 w-2/3 rounded-full opacity-25"
            style={{ backgroundColor: preview.text }}
          />
        </span>

        {/* Mini main canvas */}
        <span className="flex flex-1 flex-col gap-1">
          <span
            className={cn(
              "flex flex-1 flex-col justify-between border p-1.5",
              compact ? "rounded-md" : "rounded-lg",
              isMaterial && "rounded-xl"
            )}
            style={{
              backgroundColor: preview.card,
              borderColor: preview.cardBorder,
            }}
          >
            <span className="flex items-center justify-between gap-1">
              <span
                className="block h-1.5 w-10 rounded-full opacity-75"
                style={{ backgroundColor: preview.text }}
              />
              <span
                className="size-2 shrink-0 rounded-full"
                style={{ background: `linear-gradient(135deg, ${preview.accent}, ${preview.accent2})` }}
              />
            </span>
            {!compact && (
              <span className="flex gap-1">
                <span
                  className="h-3 flex-1 rounded-md opacity-20"
                  style={{ backgroundColor: preview.accent }}
                />
                <span
                  className="h-3 flex-1 rounded-md opacity-20"
                  style={{ backgroundColor: preview.accent2 }}
                />
              </span>
            )}
          </span>
          <span className="flex items-center justify-end gap-1">
            <span
              className="h-2 w-7 rounded-full"
              style={{ background: `linear-gradient(90deg, ${preview.accent}, ${preview.accent2})` }}
            />
          </span>
        </span>
      </span>
    </span>
  );
}

export function ThemePackGrid({
  activePack,
  onSelect,
  compact = false,
}: {
  activePack: ThemePackId;
  onSelect: (packId: Exclude<ThemePackId, "custom">) => void;
  compact?: boolean;
}) {
  return (
    <div
      className={cn(
        "grid",
        compact ? "grid-cols-2 gap-2" : "gap-3 sm:grid-cols-2 xl:grid-cols-3"
      )}
    >
      {THEME_PACKS.map((def) => {
        const active = activePack === def.id;
        return (
          <button
            key={def.id}
            type="button"
            onClick={() => onSelect(def.id)}
            aria-pressed={active}
            className={cn(
              "group relative flex flex-col overflow-hidden border text-left transition-all duration-200 ease-(--ease-apple)",
              compact ? "rounded-xl p-2" : "rounded-2xl p-3 hover:-translate-y-0.5 hover:shadow-md",
              active
                ? "border-primary/65 bg-primary/[0.06] ring-1 ring-primary/30"
                : "border-border/75 bg-card/65 hover:border-foreground/25 hover:bg-card"
            )}
          >
            <ThemePackThumbnail def={def} compact={compact} />

            <span className={cn("flex items-center justify-between gap-1", compact ? "mt-1.5" : "mt-2.5")}>
              <span
                className={cn(
                  "truncate font-semibold text-foreground",
                  compact ? "text-[11.5px] leading-tight" : "text-[13.5px] leading-snug"
                )}
              >
                {compact ? def.name.split(" · ")[0] : def.name}
              </span>
              {active ? (
                <span className="grid size-4 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Check className="size-2.5" strokeWidth={3} />
                </span>
              ) : (
                <span className="shrink-0 rounded-full bg-muted px-1.5 py-0.5 text-[9.5px] font-medium text-muted-foreground">
                  {def.badge}
                </span>
              )}
            </span>

            <span
              className={cn(
                "mt-0.5 line-clamp-1 text-muted-foreground",
                compact ? "text-[10px]" : "text-xs"
              )}
            >
              {def.tagline}
            </span>

            {!compact && (
              <span className="mt-1 line-clamp-2 text-[11.5px] leading-relaxed text-muted-foreground/85">
                {def.description}
              </span>
            )}
          </button>
        );
      })}
    </div>
  );
}

export function ModuleAmbienceToggle({
  enabled,
  onChange,
  compact = false,
}: {
  enabled: boolean;
  onChange: (next: boolean) => void;
  compact?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      onClick={() => onChange(!enabled)}
      className={cn(
        "flex w-full items-center justify-between gap-3 border text-left transition-all duration-200 ease-(--ease-apple)",
        compact ? "rounded-xl px-2.5 py-2" : "rounded-2xl px-4 py-3",
        enabled
          ? "border-primary/35 bg-primary/[0.06]"
          : "border-border/75 bg-card/60 hover:border-foreground/20"
      )}
    >
      <span className="flex min-w-0 items-center gap-2.5">
        <span
          className={cn(
            "grid shrink-0 place-items-center rounded-lg transition-colors",
            compact ? "size-7" : "size-8",
            enabled ? "bg-primary/15 text-primary" : "bg-muted text-muted-foreground"
          )}
        >
          {enabled ? <Sparkles className="size-3.5" /> : <Wand2 className="size-3.5" />}
        </span>
        <span className="min-w-0">
          <span className={cn("block font-semibold text-foreground", compact ? "text-xs" : "text-sm")}>
            模块专属氛围（随页变色）
          </span>
          <span className={cn("block text-muted-foreground", compact ? "text-[10.5px]" : "text-xs")}>
            {enabled
              ? "已开启 · 各模块拥有专属微光壁纸与侧栏空间色"
              : "已关闭 · 全站保持统一主色调"}
          </span>
        </span>
      </span>

      <span
        aria-hidden="true"
        className={cn(
          "relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors duration-200",
          enabled ? "bg-primary" : "bg-foreground/20"
        )}
      >
        <span
          className={cn(
            "size-4 rounded-full bg-white shadow-xs transition-transform duration-200 ease-(--ease-apple)",
            enabled ? "translate-x-4.5" : "translate-x-0.5"
          )}
        />
      </span>
    </button>
  );
}
