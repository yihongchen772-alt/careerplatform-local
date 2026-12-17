"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { TOOL_LINKS } from "@/lib/nav-tools";

const SECTIONS: { label: string; prefixes: string[] }[] = [
  { label: "工作台", prefixes: ["/dashboard", "/calendar"] },
  { label: "网申战线", prefixes: ["/leads", "/pool", "/lists", "/browser", "/applications"] },
  { label: "备考与成长", prefixes: ["/resumes", "/mock-interview", "/insights"] },
  { label: "设置", prefixes: ["/settings"] },
];

function sectionOf(pathname: string): { label: string; href?: string } | null {
  const within = (prefix: string) => pathname === prefix || pathname.startsWith(`${prefix}/`);
  const section = SECTIONS.find((entry) => entry.prefixes.some(within));
  if (section) return { label: section.label };
  if (within("/tools") || TOOL_LINKS.some((link) => within(link.href))) return { label: "工具箱", href: "/tools" };
  return null;
}

/** The small section name above a page's title, matching the sidebar's groups. */
export function PageEyebrow() {
  // No router (a page drawn outside the app, as in a test): no section line.
  const section = sectionOf(usePathname() ?? "");
  if (!section) return null;
  const className =
    "page-eyebrow mb-1.5 inline-flex items-center gap-1.5 text-[11.5px] font-medium tracking-wide text-muted-foreground/85";
  const dot = (
    <span
      aria-hidden="true"
      className="size-1.5 rounded-full"
      style={{ backgroundColor: "var(--mod-accent, var(--primary))" }}
    />
  );
  return section.href ? (
    <Link href={section.href} className={`${className} hover:text-foreground`}>
      {dot}
      {section.label}
    </Link>
  ) : (
    <p className={className}>
      {dot}
      {section.label}
    </p>
  );
}
