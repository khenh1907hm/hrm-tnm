import type { ApprovalDocType } from "../../../modules/purchases/approval";

/** Mọi mục mở được trong một dự án (?muc=…). */
export type ProjectTab = "maintenance" | "overview" | "contract" | "budget" | "explanatory" | "materials" | "podraft" | "purchases" | "payments" | "people" | "members" | "chat" | "daily" | "weekly" | "timesheets" | "checks" | "tools" | "monthly" | "reports" | "documents" | "settings";

export type ProjectGroupKey = "overview" | "reports" | "purchasing" | "people";
/** find: tên cũ, mã mẫu để ô tìm mục vẫn ra khi gõ tên quen dùng. */
export type ProjectNavItem = { tab: ProjectTab; label: string; find: string; covers?: readonly ProjectTab[] };
export type ProjectNavGroup = { key: ProjectGroupKey; label: string; items: readonly ProjectNavItem[] };

/** Thanh mục của dự án Thi công: 4 nhóm, mỗi nhóm vài mục con. Tài liệu, Chấm công không còn trên thanh (dữ liệu và đường dẫn cũ vẫn giữ; chấm và duyệt công ở mục Chấm công bên trái). */
export const PROJECT_GROUPS: readonly ProjectNavGroup[] = [
  { key: "overview", label: "Tổng quan", items: [
    { tab: "overview", label: "Tình hình", find: "Overview tổng quan vốn" },
    { tab: "contract", label: "Hợp đồng", find: "Confirmed Contract P-COST-01" },
    { tab: "budget", label: "Ngân sách", find: "Budget Sheet P-COST-03" },
    { tab: "explanatory", label: "Giải trình", find: "Explanatory Report P-COST-05 báo cáo giải thích" },
  ] },
  { key: "reports", label: "Báo cáo", items: [
    { tab: "daily", label: "Ngày", find: "Daily Report báo cáo ngày" },
    { tab: "weekly", label: "Tuần", find: "Weekly báo cáo tuần" },
    { tab: "monthly", label: "Tháng", find: "Monthly Report báo cáo tháng kiểm tra dụng cụ", covers: ["tools"] },
    { tab: "reports", label: "Giờ công", find: "Timesheet Report báo cáo công" },
  ] },
  { key: "purchasing", label: "Mua hàng", items: [
    { tab: "materials", label: "Mua hàng", find: "Purchasing Material Request PO Draft Purchase Order Request for Payment yêu cầu vật tư đặt hàng đề nghị thanh toán", covers: ["podraft", "purchases", "payments"] },
  ] },
  { key: "people", label: "Nhân sự", items: [
    { tab: "people", label: "Danh sách", find: "Members thành viên tìm người hồ sơ chứng chỉ" },
    { tab: "members", label: "Sơ đồ & thành viên", find: "Org Chart & Members sơ đồ tổ chức thêm người" },
    { tab: "checks", label: "Chấm công GPS", find: "GPS Check-in" },
  ] },
];

export const itemHas = (item: ProjectNavItem, tab: ProjectTab) => item.tab === tab || Boolean(item.covers?.includes(tab));
export const groupOfTab = (tab: ProjectTab) => PROJECT_GROUPS.find((group) => group.items.some((item) => itemHas(item, tab))) ?? null;
/** Chỉ giữ mục người này được mở; nhóm không còn mục nào thì ẩn. */
export const visibleGroups = (allowed: (tab: ProjectTab) => boolean): ProjectNavGroup[] =>
  PROJECT_GROUPS.map((group) => ({ ...group, items: group.items.filter((item) => allowed(item.tab)) })).filter((group) => group.items.length > 0);

/** Phiếu chờ ký thuộc nhóm nào (số cam cạnh tên nhóm). */
export const groupOfDoc = (docType: ApprovalDocType): ProjectGroupKey => (docType === "contract" || docType === "budget" || docType === "explanatory" ? "overview" : "purchasing");

/** Mục báo cáo không được xem thì mở mục báo cáo gần nhất xem được (đường dẫn cũ ?muc=bao-cao vẫn có chỗ về). */
export function resolveReportTab(tab: ProjectTab, can: { daily: boolean; workdays: boolean }): ProjectTab {
  if (tab === "reports" && !can.workdays) return can.daily ? "daily" : "monthly";
  if ((tab === "daily" || tab === "weekly") && !can.daily) return can.workdays ? "reports" : "monthly";
  return tab;
}

/** Mở thẳng một mục qua đường dẫn ?muc=ngan-sach (từ "Chờ tôi ký", thông báo). */
export const TAB_SLUGS: Record<ProjectTab, string> = {
  maintenance: "bao-tri", overview: "tong-quan", contract: "hop-dong", budget: "ngan-sach", explanatory: "bao-cao-giai-thich", materials: "yeu-cau-vat-tu", podraft: "don-nhap", purchases: "dat-hang", payments: "de-nghi-thanh-toan", people: "nhan-su", members: "so-do", chat: "trao-doi", daily: "bao-cao-ngay", weekly: "bao-cao-tuan",
  timesheets: "cham-cong", checks: "cham-cong-gps", tools: "kiem-tra-dung-cu", monthly: "bao-cao-thang", reports: "bao-cao", documents: "tai-lieu", settings: "cai-dat",
};
export const tabOfSlug = (slug: string | null): ProjectTab | null => (Object.keys(TAB_SLUGS) as ProjectTab[]).find((tab) => TAB_SLUGS[tab] === slug) ?? null;
