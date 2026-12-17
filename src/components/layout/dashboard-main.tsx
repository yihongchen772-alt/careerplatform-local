"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { moduleForPath, toneForPath } from "@/lib/nav-tone";

/**
 * Wraps the main content column:
 * - Mounts `data-module` & `data-tone` on `<main>` AND mirrors `data-module`
 *   onto `<html>` so body wallpaper and Arc-style sidebar tint smoothly echo
 *   the active module (respecting `data-module-ambience="off"`).
 * - Switches `/browser` into an edge-to-edge cockpit without wasted padding.
 */
export function DashboardMain({ className, children }: { className: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const isBrowser = pathname === "/browser" || pathname.startsWith("/browser/");
  const moduleId = moduleForPath(pathname);
  const tone = toneForPath(pathname);

  useEffect(() => {
    const root = document.documentElement;
    root.setAttribute("data-module", moduleId);
    return () => {
      root.removeAttribute("data-module");
    };
  }, [moduleId]);

  return (
    <main
      data-module={moduleId}
      data-tone={tone}
      className={cn(
        className,
        isBrowser && "px-2 pb-2 pt-[calc(3.5rem+env(safe-area-inset-top)+0.25rem)] md:px-4 md:pb-3 md:pt-3"
      )}
    >
      {children}
    </main>
  );
}
