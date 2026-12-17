import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageEyebrow } from "@/components/layout/page-eyebrow";

/**
 * v4.0 PageHero: adapts to the active `data-module` atmosphere with a subtle
 * top radial aura, crisp typographic hierarchy, and a 2.5D tinted icon tile.
 * Remains compatible with all 5 Theme Packs and legacy styles.
 */
export function PageHero({
  title,
  description,
  icon: Icon,
  actions,
  back,
  className,
  children,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  icon?: LucideIcon;
  actions?: React.ReactNode;
  back?: React.ReactNode;
  className?: string;
  children?: React.ReactNode;
}) {
  return (
    <header className={cn("page-hero group/hero", className)}>
      {/* Subtle v4.0 module atmosphere top aura (fades gracefully across themes) */}
      <div
        aria-hidden="true"
        className="page-hero-v4-aura pointer-events-none absolute -inset-x-4 -top-4 -bottom-2 rounded-3xl opacity-75"
      />
      {/* Legacy style decor (visible in soft/glass themes) */}
      <div aria-hidden="true" className="page-hero-decor pointer-events-none absolute inset-0">
        <span
          className="absolute -right-12 -top-16 size-48 rounded-full blur-2xl opacity-35 dark:opacity-45"
          style={{ backgroundColor: "var(--mod-accent, var(--primary))" }}
        />
        {!actions && (
          <span className="absolute right-[14%] top-4 size-8 rotate-12 rounded-xl bg-primary/10 ring-1 ring-white/40 backdrop-blur-md dark:bg-white/5 dark:ring-white/10" />
        )}
      </div>

      {back ? <div className="relative mb-2.5">{back}</div> : <PageEyebrow />}

      <div className="relative flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 items-center gap-3.5">
          {Icon && (
            <span className="page-hero-chip hidden size-11 shrink-0 items-center justify-center rounded-[14px] bg-primary/10 text-primary transition-transform duration-300 ease-(--ease-apple) group-hover/hero:scale-[1.03] sm:flex">
              <Icon className="size-5" strokeWidth={2} />
            </span>
          )}
          <div className="min-w-0">
            <h1 className="font-semibold tracking-tight text-foreground">{title}</h1>
            {description && (
              <p className="mt-1 max-w-3xl text-[13.5px] leading-relaxed text-muted-foreground">
                {description}
              </p>
            )}
          </div>
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {children && <div className="relative mt-3.5">{children}</div>}
    </header>
  );
}
