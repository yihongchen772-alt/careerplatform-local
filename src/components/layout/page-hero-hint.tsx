"use client";

import { useEffect, useId, useRef, useState } from "react";
import { Info } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Compact inline info button placed next to PageHero title.
 * Reveals the full page description on hover, focus, or click without
 * pushing page content down below the fold.
 */
export function PageHeroHint({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const [pinned, setPinned] = useState(false);
  const [hovered, setHovered] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const popoverId = useId();
  const open = pinned || hovered;

  useEffect(() => {
    if (!pinned) return;
    function onPointerDown(event: PointerEvent) {
      if (rootRef.current && !rootRef.current.contains(event.target as Node)) {
        setPinned(false);
      }
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setPinned(false);
    }
    document.addEventListener("pointerdown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [pinned]);

  return (
    <div
      ref={rootRef}
      className={cn("relative inline-flex shrink-0 items-center", className)}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <button
        type="button"
        aria-label="查看页面说明"
        aria-expanded={open}
        aria-controls={popoverId}
        onClick={() => setPinned((prev) => !prev)}
        onFocus={() => setHovered(true)}
        onBlur={(event) => {
          if (!rootRef.current?.contains(event.relatedTarget as Node | null)) {
            setHovered(false);
          }
        }}
        className={cn(
          "inline-flex size-5.5 items-center justify-center rounded-full text-muted-foreground/65 transition-all duration-150 outline-none hover:bg-foreground/[0.06] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/40",
          pinned && "bg-primary/10 text-primary"
        )}
      >
        <Info className="size-3.5" strokeWidth={2} />
      </button>

      <div
        id={popoverId}
        role="tooltip"
        className={cn(
          "absolute top-full left-0 z-40 mt-2 w-72 max-w-[min(22rem,calc(100vw-3rem))] origin-top-left rounded-xl border border-border/75 bg-popover/95 px-3.5 py-2.5 text-xs leading-relaxed text-popover-foreground shadow-lg shadow-black/8 backdrop-blur-xl transition-all duration-150 ease-(--ease-apple) dark:shadow-black/35",
          open
            ? "pointer-events-auto translate-y-0 scale-100 opacity-100"
            : "pointer-events-none -translate-y-1 scale-[0.98] opacity-0"
        )}
      >
        {children}
      </div>
    </div>
  );
}
