import type { Actor } from "../../modules/auth/permissions";
import { canOpenView } from "./routes";
import type { PageView } from "./shared";

/**
 * Thanh bên gọn (phương án A): mỗi mục là một "phần", có thể gồm nhiều màn hình hiện thành tab ở đầu trang.
 * Người xem chỉ thấy phần có ít nhất một màn hình họ mở được; bấm phần là mở màn hình đầu tiên họ được vào.
 */
export type NavSectionKey = "inbox" | "people" | "certs" | "projects" | "timesheet" | "monthly" | "purchases" | "docs" | "settings";
export type NavSection = { key: NavSectionKey; label: string; group: string; views: readonly PageView[] };
export const NAV_SECTIONS: readonly NavSection[] = [
  { key: "inbox", label: "Việc của tôi", group: "", views: ["approvals"] },
  // Mua hàng: mọi vai trò, ngay dưới Việc của tôi (tab Dự án / Văn phòng)
  { key: "purchases", label: "Mua hàng", group: "", views: ["projectPurchases", "purchases"] },
  { key: "people", label: "Nhân sự", group: "Nhân sự", views: ["employees", "signatures"] },
  { key: "certs", label: "Chứng chỉ hết hạn", group: "Nhân sự", views: ["alerts"] },
  { key: "projects", label: "Dự án", group: "Dự án", views: ["projects"] },
  { key: "timesheet", label: "Chấm công", group: "Dự án", views: ["timesheet"] },
  { key: "monthly", label: "Báo cáo hằng tháng", group: "Dự án", views: ["monthlyReports"] },
  { key: "docs", label: "Tài liệu", group: "Khác", views: ["reports", "skills", "tools"] },
  { key: "settings", label: "Cài đặt", group: "Khác", views: ["accounts", "approvalSettings", "certTypes", "settings", "laborRates", "audit", "bugReports"] },
];
/** Tên tab của từng màn hình trong phần nhiều màn hình. */
export const TAB_LABELS: Partial<Record<PageView, string>> = {
  employees: "Danh sách nhân sự", signatures: "Thư viện chữ ký",
  projectPurchases: "Mua cho dự án", purchases: "Mua cho văn phòng",
  reports: "FORM báo cáo (Excel)", skills: "Kho Skill AI", tools: "Công cụ",
  accounts: "Tài khoản & phân quyền", approvalSettings: "Quy trình duyệt", certTypes: "Loại chứng chỉ", settings: "Email nhắc hạn",
  laborRates: "Đơn giá & lịch làm việc", audit: "Nhật ký thay đổi", bugReports: "Báo lỗi",
};

/** Người có chức danh kỹ thuật, kế toán, kho… làm việc theo dự án: nhóm Dự án lên trước nhóm Nhân sự (Nhân sự, Sếp và người không chức danh giữ thứ tự cũ). */
const PROJECT_FIRST = new Set(["technical", "accounting", "intake", "warehouse", "sales", "commander"]);
/**
 * Người chỉ giữ chức danh Kho: menu gọn đúng việc kho (Việc của tôi, Mua hàng, Dự án). Bỏ Chấm công, Báo cáo hằng tháng, Tài liệu
 * vì không phải việc của Kho; giữ chức danh khác kèm theo thì thấy đủ như trước. Chỉ ẩn ở menu, quyền không đổi.
 */
const WAREHOUSE_HIDDEN = new Set<NavSectionKey>(["timesheet", "monthly", "docs"]);
export function sectionsFor(positions: readonly string[], role?: Actor["role"]): readonly NavSection[] {
  const warehouseOnly = role !== "admin" && positions.length > 0 && positions.every((key) => key === "warehouse");
  const base = warehouseOnly ? NAV_SECTIONS.filter((section) => !WAREHOUSE_HIDDEN.has(section.key)) : NAV_SECTIONS;
  const projectFirst = positions.some((key) => PROJECT_FIRST.has(key)) && !positions.includes("hr") && !positions.includes("leader");
  if (!projectFirst) return base;
  const rank = (section: NavSection) => (section.group === "" ? 0 : section.group === "Dự án" ? 1 : section.group === "Nhân sự" ? 2 : 3);
  return [...base].sort((a, b) => rank(a) - rank(b));
}

export const sectionOf = (view: PageView) => NAV_SECTIONS.find((section) => section.views.includes(view)) ?? null;
/** Màn hình trong phần mà người này mở được (theo thứ tự). */
export const openViews = (actor: Actor, section: NavSection) => section.views.filter((view) => canOpenView(actor, view));
