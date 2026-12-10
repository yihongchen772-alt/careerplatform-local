import type { ReactNode } from "react";
import type { Block, Inline } from "@/lib/md-lite";
import { cn } from "@/lib/utils";

/** How a link of the document is drawn: the page decides (网申浏览器, 已投 badge). */
export type RenderLink = (node: Extract<Inline, { t: "link" }>, children: ReactNode, key: string) => ReactNode;

function inlines(nodes: Inline[], renderLink: RenderLink, prefix: string): ReactNode[] {
  return nodes.map((node, index) => {
    const key = `${prefix}.${index}`;
    switch (node.t) {
      case "text":
        return node.v;
      case "br":
        return <br key={key} />;
      case "code":
        return <code key={key} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">{node.v}</code>;
      case "strong":
        return <strong key={key} className="font-semibold text-foreground">{inlines(node.c, renderLink, key)}</strong>;
      case "em":
        return <em key={key}>{inlines(node.c, renderLink, key)}</em>;
      case "del":
        return <del key={key} className="text-muted-foreground">{inlines(node.c, renderLink, key)}</del>;
      case "link":
        return renderLink(node, inlines(node.c, renderLink, key), key);
    }
  });
}

const HEADING_CLASS = [
  "",
  "mt-2 text-xl font-semibold tracking-tight",
  "mt-6 border-b pb-1.5 text-lg font-semibold tracking-tight",
  "mt-5 text-base font-semibold",
  "mt-4 text-sm font-semibold",
  "mt-3 text-sm font-medium",
  "mt-3 text-xs font-medium uppercase text-muted-foreground",
];

function blocks(list: Block[], renderLink: RenderLink, prefix: string): ReactNode[] {
  return list.map((block, index) => {
    const key = `${prefix}-${index}`;
    switch (block.t) {
      case "heading": {
        const Tag = `h${Math.min(6, Math.max(1, block.level))}` as "h1";
        return <Tag key={key} id={block.id} className={cn("scroll-mt-24 text-foreground", HEADING_CLASS[block.level])}>{inlines(block.c, renderLink, key)}</Tag>;
      }
      case "para":
        return <p key={key} className="leading-relaxed">{inlines(block.c, renderLink, key)}</p>;
      case "hr":
        return <hr key={key} className="my-4 border-border" />;
      case "code":
        return <pre key={key} className="overflow-x-auto rounded-lg bg-muted px-3 py-2 font-mono text-xs leading-relaxed"><code>{block.v}</code></pre>;
      case "quote":
        return <blockquote key={key} className="space-y-1.5 border-l-2 border-primary/30 pl-3 text-muted-foreground">{blocks(block.children, renderLink, key)}</blockquote>;
      case "list": {
        const Tag = block.ordered ? "ol" : "ul";
        return (
          <Tag key={key} start={block.ordered && block.start !== 1 ? block.start : undefined} className={cn("space-y-1 pl-5", block.ordered ? "list-decimal" : "list-disc")}>
            {block.items.map((item, at) => (
              <li key={`${key}.${at}`} className="leading-relaxed marker:text-muted-foreground">
                {inlines(item.c, renderLink, `${key}.${at}`)}
                {item.children.length > 0 && <div className="mt-1 space-y-1.5">{blocks(item.children, renderLink, `${key}.${at}`)}</div>}
              </li>
            ))}
          </Tag>
        );
      }
      case "table":
        return (
          <div key={key} className="overflow-x-auto rounded-lg border">
            <table className="w-full border-collapse text-sm">
              <thead className="bg-muted/60">
                <tr>
                  {block.header.map((cell, at) => (
                    <th key={at} className="whitespace-nowrap border-b px-2.5 py-1.5 text-left font-medium" style={block.align[at] ? { textAlign: block.align[at]! } : undefined}>{inlines(cell, renderLink, `${key}.h${at}`)}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, r) => (
                  <tr key={r} className="border-b last:border-0 hover:bg-muted/30">
                    {row.map((cell, at) => (
                      <td key={at} className="px-2.5 py-1.5 align-top" style={block.align[at] ? { textAlign: block.align[at]! } : undefined}>{inlines(cell, renderLink, `${key}.${r}.${at}`)}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
    }
  });
}

/** A parsed Markdown document, drawn as plain React elements (no HTML from the file). */
export function MdView({ doc, renderLink, className }: { doc: Block[]; renderLink: RenderLink; className?: string }) {
  return <div className={cn("space-y-3 text-sm text-foreground/90", className)}>{blocks(doc, renderLink, "b")}</div>;
}
