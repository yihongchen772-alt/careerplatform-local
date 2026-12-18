import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { PageHeroHint } from "@/components/layout/page-hero-hint";

/**
 * v4.0.2 Compact single-row PageHero: keeps vertical footprint tight (~48-56px)
 * so primary workspace content (calendar, tables, boards) sits above the fold.
 * Long page descriptions are tucked into a subtle inline ⓘ popover next to the title.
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
    <header className={cn("page-hero group/hero relative", className)}>
      {/* Clipped decorative aura & legacy style decor (keeps outer header overflow-visible for ⓘ popover) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden rounded-[inherit]"
      >
        <div className="page-hero-v4-aura absolute -inset-x-4 -top-4 -bottom-2 rounded-3xl opacity-70" />
        <div className="page-hero-decor absolute inset-0">
          <span
            className="absolute -right-12 -top-16 size-44 rounded-full blur-2xl opacity-30 dark:opacity-40"
            style={{ backgroundColor: "var(--mod-accent, var(--primary))" }}
          />
          {!actions && (
            <span className="absolute right-[14%] top-3 size-7 rotate-12 rounded-xl bg-primary/10 ring-1 ring-white/40 backdrop-blur-md dark:bg-white/5 dark:ring-white/10" />
          )}
        </div>
      </div>

      {back && <div className="relative mb-1.5">{back}</div>}

      <div className="relative flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {Icon && (
            <span className="page-hero-chip hidden size-8 shrink-0 items-center justify-center rounded-[10px] bg-primary/10 text-primary transition-transform duration-300 ease-(--ease-apple) group-hover/hero:scale-[1.03] sm:flex">
              <Icon className="size-4" strokeWidth={2} />
            </span>
          )}
          <div className="flex min-w-0 items-center gap-1.5">
            <h1 className="truncate text-[19px] font-semibold leading-tight tracking-tight text-foreground sm:text-[21px]">
              {title}
            </h1>
            {description && <PageHeroHint>{description}</PageHeroHint>}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </div>

      {children && <div className="relative mt-2.5">{children}</div>}
    </header>
  );
}
