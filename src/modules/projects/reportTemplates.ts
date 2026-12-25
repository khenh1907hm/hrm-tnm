/**
 * Các mẫu Báo cáo họp tháng (PowerPoint). Dữ liệu nhập và file trong folder giống nhau cho mọi mẫu; mẫu chỉ quyết định
 * file có những phần nào và theo thứ tự nào. Mỗi dự án chọn một mẫu ở Settings (lưu ở monthly_report_profiles.doc.template).
 * Thêm mẫu: thêm một mục vào REPORT_TEMPLATES; phần có bố cục mới thì viết thêm khối trong monthlyDeck.ts.
 */
export type DeckBlock =
  | "cover" | "overview" | "orgChart" | "manpower" | "manpowerNext" | "equipmentIndex" | "equipmentPlan" | "equipmentTable"
  | "newTools" | "toolChecks" | "battery" | "training" | "inspections" | "progress" | "planNext" | "iwp";

export type ReportTemplate = { id: string; name: string; description: string; blocks: readonly DeckBlock[] };

const MEGA: ReportTemplate = {
  id: "mega",
  name: "Report Mega",
  description: "Bìa, tổng quan, sơ đồ tổ chức, Manpower Chart, vật tư thiết bị (IV.1–7), công việc đã làm và kế hoạch, IWP.",
  blocks: [
    "cover", "overview", "orgChart", "manpower", "manpowerNext", "equipmentIndex", "equipmentPlan", "equipmentTable",
    "newTools", "toolChecks", "battery", "training", "inspections", "progress", "planNext", "iwp",
  ],
};

export const REPORT_TEMPLATES: readonly ReportTemplate[] = [MEGA];

/** Mẫu theo mã đã lưu; dự án chưa chọn (hoặc mã không còn) thì dùng Report Mega. */
export const reportTemplate = (id: unknown): ReportTemplate => REPORT_TEMPLATES.find((item) => item.id === id) ?? MEGA;
