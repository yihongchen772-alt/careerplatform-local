import { Wrench } from "lucide-react";
import { PageHero } from "@/components/layout/page-hero";
import { ToolsGrid } from "@/components/tools/tools-grid";

/** 工具箱: App Store-style categorized 2.5D icon launcher with sidebar pinning. */
export default function ToolsPage() {
  return (
    <div className="space-y-6">
      <PageHero
        title="工具箱"
        icon={Wrench}
        description="按求职阶段整理的面经题库、企业雷达、Offer 对比与材料附件，支持将高频工具一键置顶到侧边栏"
      />
      <ToolsGrid />
    </div>
  );
}
