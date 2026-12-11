"use client";

import { useState, useSyncExternalStore } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { MailPlus } from "lucide-react";
import { Button } from "@/components/ui/button";
import { STAGE_LABELS } from "@/lib/stage-labels";
import { recordMailOnlyCompanies } from "@/lib/actions/mail-missing";
import type { MailOnlyCompany } from "@/lib/mail-missing";

const SEEN = "careerplatform.applications.mailOnlySeen";
const subscribe = () => () => {};
function readSeen() {
  try { return localStorage.getItem(SEEN); } catch { return null; }
}

/**
 * Companies that wrote about a 测评 / 笔试 / 面试 / offer while no 投递 for
 * them is on record: one click records them (each with 撤销 in 自动更新).
 */
export function MailOnlyBanner({ companies }: { companies: MailOnlyCompany[] }) {
  const router = useRouter();
  const [busy, setBusy] = useState<string | null>(null);
  const [done, setDone] = useState<string[]>([]);
  const [open, setOpen] = useState(false);
  const [closed, setClosed] = useState(false);
  const left = companies.filter((row) => !done.includes(row.company));
  const key = left.map((row) => row.company).join("|");
  // Hidden while the server renders: it can't read this machine's 「不用」.
  const seen = useSyncExternalStore(subscribe, readSeen, () => key);
  if (closed || !left.length || seen === key) return null;

  async function record(rows: MailOnlyCompany[]) {
    setBusy(rows.length === 1 ? rows[0].company : "all");
    try {
      const result = await recordMailOnlyCompanies(rows.map((row) => row.company));
      if (!result.ok) return void toast.error(result.message);
      setDone((previous) => [...previous, ...rows.map((row) => row.company)]);
      const { recorded, alreadyThere } = result.data;
      if (recorded) toast.success(`记上了 ${recorded} 条投递，岗位名可以在投递详情里补上；记错了在「自动更新」里撤销`);
      if (alreadyThere.length) {
        toast.message(`${alreadyThere.map((item) => `${item.company} 已经记在「${item.recordedAs}」下`).join("；")}，没有重复记`, { duration: 8000 });
      }
      router.refresh();
    } finally {
      setBusy(null);
    }
  }
  function later() {
    try { localStorage.setItem(SEEN, key); } catch {}
    setClosed(true);
  }
  const shown = open ? left : left.slice(0, 4);
  return (
    <section aria-label="邮件里有、还没记的投递" className="surface-card space-y-2.5 rounded-xl px-4 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <MailPlus className="size-4 shrink-0 text-primary" />
        <p className="min-w-0 flex-1">
          有 <span className="font-medium">{left.length}</span> 家公司发过测评 / 笔试 / 面试邮件，但投递记录里还没有它们
        </p>
        <Button size="sm" disabled={busy !== null} onClick={() => record(left)}>{busy === "all" ? "记录中…" : "全部记上"}</Button>
        <Button size="sm" variant="ghost" disabled={busy !== null} onClick={later}>不用</Button>
      </div>
      <ul className="grid gap-1.5 sm:grid-cols-2">
        {shown.map((row) => (
          <li key={row.company} className="flex items-center gap-2 rounded-lg border border-border/55 bg-background/45 px-2.5 py-1.5">
            <div className="min-w-0 flex-1">
              <p className="truncate font-medium">{row.company} <span className="font-normal text-muted-foreground">· {STAGE_LABELS[row.stage]}</span></p>
              <p className="truncate text-xs text-muted-foreground" title={row.subject}>{row.mails > 1 ? `${row.mails} 封邮件，最近：` : ""}{row.subject}</p>
            </div>
            <Button size="sm" variant="outline" disabled={busy !== null} onClick={() => record([row])}>{busy === row.company ? "记录中…" : "记上"}</Button>
          </li>
        ))}
      </ul>
      {left.length > 4 && (
        <button type="button" className="text-xs text-muted-foreground hover:text-primary" onClick={() => setOpen((value) => !value)}>
          {open ? "收起" : `还有 ${left.length - 4} 家，展开`}
        </button>
      )}
    </section>
  );
}
