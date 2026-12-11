import { FileText } from "lucide-react";
import { requireUser } from "@/lib/session";
import { PageHero } from "@/components/layout/page-hero";
import { MODULE_CLUSTERS, ModuleTabs } from "@/components/layout/module-tabs";
import { MdListsClient } from "@/components/lists/md-lists-client";
import { loadAppliedCompanies } from "@/lib/applied-companies";

export default async function ListsPage() {
  const user = await requireUser();
  const applied = await loadAppliedCompanies(user.id);

  return (
    <div className="space-y-6">
      <PageHero
        title="我的清单"
        icon={FileText}
        description="自己整理的投递清单（.md 文件）直接在这里打开：每次都读最新内容，网申链接点一下就进网申浏览器，投过的公司会标出来。"
      />
      <ModuleTabs items={MODULE_CLUSTERS.jobs} activeHref="/lists" />
      <MdListsClient applied={applied} />
    </div>
  );
}
