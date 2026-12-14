"use client";
import { MonthlyReportsPage } from "../reports/MonthlyReportsPage";
import type { TabProps } from "./ProjectDetail";
import { ToolChecksTab } from "./ToolChecksTab";
import "../purchases/purchases.css";
import "../reports/reports.css";

export type MonthlySection = "site" | "tools";

/**
 * MONTHLY REPORT của dự án (Reports → Monthly Report): toàn bộ Báo cáo họp tháng của riêng dự án này — thông tin bìa, Báo cáo công trình,
 * Tool Check, Manpower, xe nâng, thiết bị pin, huấn luyện, tiến độ, kế hoạch và tab Báo cáo tháng (xác nhận, xuất PowerPoint).
 * Không còn trang Báo cáo hằng tháng riêng ngoài menu.
 */
export function MonthlyReportTab(props: TabProps & { section: MonthlySection }) {
  const { section, ...tabProps } = props;
  return (
    <MonthlyReportsPage actor={tabProps.actor} projectStore={tabProps.store} employees={tabProps.employees} setNotice={tabProps.setNotice}
      projectId={tabProps.data.project.id} toolsSlot={(onSaved) => <ToolChecksTab {...tabProps} onSaved={onSaved} />} {...(section === "tools" ? { initialTab: "tools" as const } : {})} />
  );
}
