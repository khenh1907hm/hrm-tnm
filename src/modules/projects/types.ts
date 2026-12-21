/** Kiểu dữ liệu phân hệ quản lý dự án (docs/dac-ta-quan-ly-du-an.md). Tiền là VNĐ số nguyên; ngày dạng YYYY-MM-DD. */

export type BudgetCategory = "labor" | "subcontract" | "material" | "other";
export const BUDGET_CATEGORIES: readonly BudgetCategory[] = ["labor", "subcontract", "material", "other"];
export const BUDGET_CATEGORY_LABELS: Record<BudgetCategory, string> = {
  labor: "Nhân công",
  subcontract: "Thầu phụ / thời vụ",
  material: "Vật tư",
  other: "Chi phí khác",
};

export type ProjectStatus = "planning" | "active" | "paused" | "done" | "archived";
export const PROJECT_STATUS_LABELS: Record<ProjectStatus, string> = {
  planning: "Lập kế hoạch",
  active: "Đang thi công",
  paused: "Tạm dừng",
  done: "Hoàn thành",
  archived: "Lưu trữ",
};

/** Loại dự án: Thi công (đủ quy trình hợp đồng, ngân sách, mua hàng, chấm công) hoặc Bảo trì (chỉ báo cáo bảo trì M&E, không ngân sách). */
export type ProjectKind = "construction" | "maintenance";
export const PROJECT_KIND_LABELS: Record<ProjectKind, string> = { construction: "Thi công", maintenance: "Bảo trì" };

export type Project = {
  id: string;
  /** Không có = Thi công (dự án cũ). */
  kind?: ProjectKind;
  code: string;
  name: string;
  customerId: string | null;
  customerName: string;
  site: string;
  /** Địa chỉ công trình (bắt buộc khi tạo dự án): in làm nơi giao hàng khi đơn chọn "Giao tới: Dự án". */
  address: string;
  pmEmployeeId: string | null;
  plannedStart: string;
  plannedEnd: string;
  actualStart: string | null;
  actualEnd: string | null;
  /** Giờ chuẩn mỗi ngày (mặc định 8). */
  stdHours: number;
  /** Ngày nghỉ trong tuần: 0 = Chủ nhật … 6 = Thứ bảy. */
  weeklyOff: number[];
  status: ProjectStatus;
  note: string;
  /** Tọa độ công trường để tự chấm công GPS (null = chưa đặt, chưa tự chấm được). */
  siteLat: number | null;
  siteLng: number | null;
  /** Bán kính (mét) được phép chấm công quanh công trường. */
  siteRadiusM: number;
  /** Giờ làm "HH:MM" (giờ Việt Nam): sau giờ kết thúc là tăng ca. */
  workStart: string;
  workEnd: string;
  lunchStart: string;
  lunchEnd: string;
  /**
   * Số công (người × ngày) của dự án trước khi dùng hệ thống, nhập tay để công lũy kế chạy đúng thực tế;
   * tính đến hết ngày openingAsOf, báo cáo ngày sau mốc này cộng tiếp.
   */
  openingWorkdays?: number;
  /** Giờ công đã làm trước khi dùng hệ thống (cả dự án, gồm kỹ sư), tính đến hết ngày openingAsOf. */
  openingHours?: number;
  openingAsOf?: string | null;
  updatedAt: string;
};

/** Giá trị mặc định của phần giờ làm và vị trí công trường. */
/** Bán kính chấm công GPS quanh điểm ghim công trường: cố định 50 m cho mọi dự án. */
export const SITE_RADIUS_M = 50;
export const DEFAULT_SITE_SETTINGS = { siteLat: null, siteLng: null, siteRadiusM: SITE_RADIUS_M, workStart: "08:00", workEnd: "17:00", lunchStart: "12:00", lunchEnd: "13:00" } as const satisfies Pick<Project, "siteLat" | "siteLng" | "siteRadiusM" | "workStart" | "workEnd" | "lunchStart" | "lunchEnd">;

/** Vốn dự án (VNĐ); chỉ Admin, PM, CHT đọc được. */
export type ProjectFinance = { capital: number; note: string };

export type ProjectInput = Omit<Project, "id" | "updatedAt">;

/**
 * Quyền mua hàng của một người trong dự án (tab Settings): Xem quy trình mua, Đặt mua (lập YCVT / PO mới),
 * CC (theo dõi + nhận thông báo khi đơn chuyển bước). PM, Admin, Giám đốc luôn đủ quyền và là người cấp quyền.
 */
export type PurchaseAccess = { employeeId: string; displayName: string; employeeCode: string; canView: boolean; canBuy: boolean; cc: boolean };
export type MyProjectAccess = { canBuy: boolean; canManage: boolean };

export type ProjectBudget = { category: BudgetCategory; amount: number; warnPct: number; plannedHours: number | null };

export type MemberRole = "pm" | "commander" | "supervisor" | "engineer" | "leader" | "worker" | "member" | "storekeeper" | "safety";
export const MEMBER_ROLE_LABELS: Record<MemberRole, string> = {
  pm: "PM",
  commander: "Chỉ huy trưởng",
  supervisor: "Giám sát",
  engineer: "Kỹ sư",
  leader: "Tổ trưởng",
  worker: "Công nhân",
  member: "Thành viên",
  storekeeper: "Thủ kho công trình",
  safety: "An toàn dự án",
};
export const MEMBER_ROLES = Object.keys(MEMBER_ROLE_LABELS) as MemberRole[];
/**
 * Vai trò chọn khi thêm người vào dự án. An toàn dự án lập báo cáo ngày / tháng, biên bản kiểm tra (không thấy tiền). Kỹ sư (kỹ thuật) mặc định được Xem + Đặt mua; Chỉ huy trưởng, Công nhân chỉ Xem
 * (Công nhân chỉ thấy phần chấm công của mình). Máy chủ cấp quyền này khi lưu thành viên.
 */
export const ADD_MEMBER_ROLES: readonly MemberRole[] = ["engineer", "commander", "safety", "storekeeper", "worker"];

export type ProjectMember = {
  id: string;
  projectId: string;
  employeeId: string;
  displayName: string;
  employeeCode: string;
  role: MemberRole;
  /** Quản lý trực tiếp trong dự án (null = gốc cây). */
  parentId: string | null;
  team: string;
  /** Có giá trị nghĩa là người của thầu phụ → tiền tính vào khoản thầu phụ. */
  subcontractId: string | null;
  joinedOn: string;
  leftOn: string | null;
};

export type LaborRate = { id: string; employeeId: string; hourlyRate: number; effectiveFrom: string; effectiveTo: string | null; note: string };
/** Đơn giá riêng của một thành viên trong dự án (ưu tiên hơn đơn giá chung). */
export type MemberRate = { memberId: string; hourlyRate: number };

export type LaborSettings = {
  otWeekday: number;
  otWeeklyOff: number;
  otHoliday: number;
  nightBonus: number;
  maxHoursDay: number;
  maxOtMonth: number;
  maxOtYear: number;
  backfillDays: number;
};
/** Mặc định theo Điều 98 và Điều 107 Bộ luật Lao động 2019. */
export const DEFAULT_LABOR_SETTINGS: LaborSettings = { otWeekday: 1.5, otWeeklyOff: 2, otHoliday: 3, nightBonus: 0.3, maxHoursDay: 12, maxOtMonth: 40, maxOtYear: 200, backfillDays: 3 };

export type Holiday = { day: string; name: string };

export type Attendance = "present" | "leave" | "absent" | "holiday";
export const ATTENDANCE_LABELS: Record<Attendance, string> = { present: "Có mặt", leave: "Vắng có phép", absent: "Vắng không phép", holiday: "Nghỉ lễ" };
export type OtType = "weekday" | "weekly_off" | "holiday";
export const OT_TYPE_LABELS: Record<OtType, string> = { weekday: "Ngày thường", weekly_off: "Ngày nghỉ tuần", holiday: "Ngày lễ" };

export type TimesheetStatus = "draft" | "submitted" | "approved" | "rejected";
export const TIMESHEET_STATUS_LABELS: Record<TimesheetStatus, string> = { draft: "Nháp", submitted: "Chờ duyệt", approved: "Đã duyệt", rejected: "Bị từ chối" };

export type TimesheetLine = {
  id: string;
  employeeId: string;
  attendance: Attendance;
  regularHours: number;
  otHours: number;
  otType: OtType;
  nightHours: number;
  note: string;
};

export type Timesheet = {
  id: string;
  projectId: string;
  workDate: string;
  team: string;
  status: TimesheetStatus;
  submittedAt: string | null;
  approvedAt: string | null;
  rejectReason: string;
  lines: TimesheetLine[];
};

export type CostCategory = "labor" | "subcontract";
export type TimesheetCost = {
  lineId: string;
  projectId: string;
  workDate: string;
  employeeId: string;
  category: CostCategory;
  /** null = thiếu đơn giá (amount = 0). */
  rate: number | null;
  otMultiplier: number;
  nightBonus: number;
  amount: number;
};

export type SubcontractMode = "timesheet" | "lump_sum";
export type Subcontract = { id: string; projectId: string; partnerId: string | null; name: string; mode: SubcontractMode; contractNo: string; contractValue: number; signedOn: string | null; note: string };
export type PaymentStatus = "requested" | "approved" | "paid";
export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = { requested: "Đề nghị", approved: "Đã duyệt", paid: "Đã chi" };
export type SubcontractPayment = { id: string; subcontractId: string; payDate: string; amount: number; status: PaymentStatus; note: string };

export type ExpenseCategory = "material" | "other";
export type ProjectExpense = { id: string; projectId: string; spentOn: string; category: ExpenseCategory; description: string; supplier: string; amount: number; status: "draft" | "approved" };

/** Tháng đã khóa sổ, dạng YYYY-MM. */
export type PeriodLock = { projectId: string; month: string; lockedAt: string };
