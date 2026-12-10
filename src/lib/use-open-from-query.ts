"use client";

import { useEffect, useEffectEvent } from "react";
import { useSearchParams } from "next/navigation";

/** What the sidebar's 「新建」 menu and ⌘K can open on arrival, as `?new=<value>`. */
export type NewThing = "application" | "schedule" | "task" | "position";

export function newThingHref(path: string, thing: NewThing): string {
  return `${path}${path.includes("?") ? "&" : "?"}new=${thing}`;
}

/**
 * Opens a dialog when its page is reached with `?new=<value>`, then drops the
 * parameter so a reload or 返回 doesn't open it again. Opt-in per dialog
 * instance (pass no value to skip): a page may hold the same dialog twice.
 */
export function useOpenFromQuery(value: NewThing | undefined, open: () => void) {
  const params = useSearchParams();
  const wanted = Boolean(value) && params.get("new") === value;
  const onOpen = useEffectEvent(open);
  useEffect(() => {
    if (!wanted) return;
    onOpen();
    const url = new URL(window.location.href);
    url.searchParams.delete("new");
    window.history.replaceState(window.history.state, "", `${url.pathname}${url.search}${url.hash}`);
  }, [wanted]);
}
