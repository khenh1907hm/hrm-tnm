/**
 * Các mẫu Báo cáo họp tháng (PowerPoint). Dữ liệu nhập và file trong folder giống nhau cho mọi mẫu; mẫu chỉ quyết định
 * file có những phần nào và theo thứ tự nào. Mỗi dự án chọn một mẫu ở Settings (lưu ở monthly_report_profiles.doc.template).
 * Thêm mẫu: thêm một mục vào REPORT_TEMPLATES; phần có bố cục mới thì viết thêm khối trong monthlyDeck.ts.
 */
export type DeckBlock =
  | "cover" | "overview" | "orgChart" | "manpower" | "manpowerNext" | "equipmentIndex" | "equipmentPlan" | "equipmentTable"
  | "newTools" | "toolChecks" | "battery" | "training" | "inspections" | "progress" | "planNext" | "iwp";

export type QbbBlock =
  | "cover" | "agenda" | "info" | "orgChart" | "staffMonths" | "staffDays" | "plan" | "requirements" | "visit" | "newTools" | "oldTools"
  | "machines" | "training" | "thanks";

/** layout: bộ vẽ của mẫu — "mega" ở monthlyDeck.ts, "qbb" ở qbbDeck.ts. */
export type MegaTemplate = { id: string; name: string; description: string; layout: "mega"; blocks: readonly DeckBlock[] };
export type QbbTemplate = { id: string; name: string; description: string; layout: "qbb"; blocks: readonly QbbBlock[] };
export type ReportTemplate = MegaTemplate | QbbTemplate;

export const MEGA: MegaTemplate = {
  id: "mega",
  layout: "mega",
  name: "Report Mega",
  description: "Bìa, tổng quan, sơ đồ tổ chức, Manpower Chart, vật tư thiết bị (IV.1–7), công việc đã làm và kế hoạch, IWP.",
  blocks: [
    "cover", "overview", "orgChart", "manpower", "manpowerNext", "equipmentIndex", "equipmentPlan", "equipmentTable",
    "newTools", "toolChecks", "battery", "training", "inspections", "progress", "planNext", "iwp",
  ],
};

export const QBB: QbbTemplate = {
  id: "qbb",
  layout: "qbb",
  name: "Mẫu QBB",
  description: "Nền xanh, khổ 16:9: bìa có Main Image và Product, nhân sự theo tháng và theo ngày, bảng đáp ứng yêu cầu (%), ảnh BGĐ, thiết bị mới / cũ, bảng thiết bị pin, huấn luyện.",
  blocks: ["cover", "agenda", "info", "orgChart", "staffMonths", "staffDays", "plan", "requirements", "visit", "newTools", "oldTools", "machines", "training", "thanks"],
};

export const REPORT_TEMPLATES: readonly ReportTemplate[] = [MEGA, QBB];

/** Mẫu theo mã đã lưu; dự án chưa chọn (hoặc mã không còn) thì dùng Report Mega. */
export const reportTemplate = (id: unknown): ReportTemplate => REPORT_TEMPLATES.find((item) => item.id === id) ?? MEGA;
