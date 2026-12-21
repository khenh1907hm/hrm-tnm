import type { OrgChart } from "./orgChart";
import type { DailyReport, DailyReportInput, DailyReportSaved } from "./dailyReport";
import type { SiteIssue, SiteIssueInput, SiteItem, SiteItemInput, SiteReturnInput } from "./siteStore";
import type {
  Holiday, LaborRate, LaborSettings, MemberRate, MyProjectAccess, PeriodLock, Project, PurchaseAccess, ProjectBudget, ProjectExpense, ProjectFinance, ProjectInput, ProjectMember,
  Subcontract, SubcontractPayment, Timesheet, TimesheetCost,
} from "./types";
import type { AttendanceCheck, AttendanceContext, GpsFix } from "./attendance";
import type { MonthRecord } from "./attendanceMonth";
import type { AttendanceRequest, RequestInput } from "./attendanceRequests";
import type { OtherHours } from "./timesheetRules";

/**
 * Nguồn dữ liệu phân hệ dự án. Hai bản: bộ nhớ (chế độ demo, lưu localStorage) và Supabase (RLS + hàm duyệt ở máy chủ).
 * Hàm đọc dữ liệu tiền trả null khi người xem không có quyền xem tiền.
 * Lỗi nghiệp vụ ném Error có message bắt đầu bằng mã (vd "TS_DAY_OVER_24:Nguyễn Văn A"), xem errorCode().
 */
export interface ProjectStore {
  readonly mode: "demo" | "live";
  /** Mã nhân sự gắn với tài khoản đang đăng nhập (null nếu chưa liên kết). */
  myEmployeeId(): Promise<string | null>;

  listProjects(): Promise<Project[]>;
  saveProject(input: ProjectInput & { id?: string }): Promise<Project>;
  /** Xóa hẳn dự án (chỉ Admin; dự án đã có chấm công hoặc đơn đặt hàng thì không xóa được: PROJECT_HAS_DATA). */
  deleteProject(id: string): Promise<void>;
  getBudgets(projectId: string): Promise<ProjectBudget[] | null>;
  saveBudgets(projectId: string, budgets: readonly ProjectBudget[], reason: string): Promise<void>;

  listMembers(projectId: string): Promise<ProjectMember[]>;
  /** Quyền mua hàng theo dự án (Xem / Đặt mua / CC). */
  listPurchaseAccess(projectId: string): Promise<PurchaseAccess[]>;
  /** Ghi quyền của một người; bỏ hết ba quyền thì xóa dòng. Chỉ PM, Admin, Giám đốc. */
  setPurchaseAccess(projectId: string, access: PurchaseAccess): Promise<void>;
  myProjectAccess(projectId: string): Promise<MyProjectAccess>;
  /** Các dự án người đăng nhập được CC. */
  myCcProjects(): Promise<string[]>;
  /** Mọi dự án có người này (để biết tài khoản đang đăng nhập làm tổ trưởng ở đâu). */
  listMembershipsOf(employeeId: string): Promise<ProjectMember[]>;
  /** Mọi lần tham gia dự án của nhiều nhân sự một lượt (cột Dự án ở danh sách nhân sự). */
  listMembershipsFor(employeeIds: readonly string[]): Promise<ProjectMember[]>;
  saveMember(member: Omit<ProjectMember, "id"> & { id?: string }): Promise<ProjectMember>;
  removeMember(id: string): Promise<void>;
  listMemberRates(projectId: string): Promise<MemberRate[] | null>;
  setMemberRate(memberId: string, hourlyRate: number | null): Promise<void>;

  listRates(): Promise<LaborRate[] | null>;
  /** Ghi các dòng đơn giá đã đổi (thêm mới, hoặc đóng khoảng cũ). */
  upsertRates(rates: readonly LaborRate[]): Promise<void>;
  deleteRate(id: string): Promise<void>;
  getSettings(): Promise<LaborSettings>;
  saveSettings(settings: LaborSettings): Promise<void>;
  listHolidays(): Promise<Holiday[]>;
  saveHoliday(holiday: Holiday): Promise<void>;
  deleteHoliday(day: string): Promise<void>;

  listTimesheets(projectId: string, from: string, to: string): Promise<Timesheet[]>;
  /** Lưu phiếu nháp (tạo mới hoặc thay toàn bộ dòng công). */
  saveTimesheet(sheet: Timesheet): Promise<Timesheet>;
  deleteTimesheet(id: string): Promise<void>;
  submitTimesheet(id: string): Promise<void>;
  approveTimesheet(id: string): Promise<void>;
  rejectTimesheet(id: string, reason: string): Promise<void>;
  reopenTimesheet(id: string, reason: string): Promise<void>;
  /** Giờ công ở các phiếu khác đã gửi hoặc đã duyệt của những người này trong khoảng ngày, phạm vi người xem đọc được. */
  otherHours(employeeIds: readonly string[], from: string, to: string, excludeTimesheetId: string): Promise<OtherHours[]>;
  listCosts(projectId: string, from: string, to: string): Promise<TimesheetCost[] | null>;
  recalcCosts(projectId: string, from: string, to: string): Promise<number>;

  listSubcontracts(projectId: string): Promise<Subcontract[]>;
  saveSubcontract(item: Omit<Subcontract, "id"> & { id?: string }): Promise<Subcontract>;
  deleteSubcontract(id: string): Promise<void>;
  listPayments(projectId: string): Promise<SubcontractPayment[] | null>;
  savePayment(item: Omit<SubcontractPayment, "id"> & { id?: string }): Promise<void>;
  deletePayment(id: string): Promise<void>;
  listExpenses(projectId: string): Promise<ProjectExpense[] | null>;
  saveExpense(item: Omit<ProjectExpense, "id"> & { id?: string }): Promise<void>;
  deleteExpense(id: string): Promise<void>;

  /** Vốn dự án; null khi người xem không được xem tiền hoặc chưa nhập. */
  getFinance(projectId: string): Promise<ProjectFinance | null>;
  saveFinance(projectId: string, finance: ProjectFinance): Promise<void>;

  /** Sơ đồ tổ chức nhà thầu phụ (BH-02-F02); null khi chưa lập. */
  getOrgChart(projectId: string): Promise<OrgChart | null>;
  saveOrgChart(projectId: string, chart: OrgChart): Promise<void>;
  /** Mẫu chung của công ty (tiêu đề + khối Văn phòng) để sơ đồ mới của mọi dự án dùng lại. */
  getOrgTemplate(): Promise<OrgChart | null>;
  saveOrgTemplate(template: OrgChart): Promise<void>;
  /** Báo cáo ngày (BC ngày): chỉ dữ liệu, mới nhất trước. */
  /** Không có range: 60 báo cáo gần nhất. Có range: mọi báo cáo trong khoảng ngày (báo cáo tuần / tháng). */
  listDailyReports(projectId: string, range?: { from: string; to: string }): Promise<DailyReport[]>;
  /** Lưu (ghi đè theo ngày), trả về lũy kế công / giờ TC để điền mẫu. */
  saveDailyReport(projectId: string, input: DailyReportInput): Promise<DailyReportSaved>;
  markDailyReportSent(id: string, error: string): Promise<void>;
  /** Kho công trình: danh mục chung (gồm món đã ẩn), mới nhất theo tên. */
  listSiteItems(): Promise<SiteItem[]>;
  /** Thêm (id rỗng) hoặc sửa một món; trả id. */
  saveSiteItem(input: SiteItemInput): Promise<string>;
  /** Nhập danh mục dán từ Excel; trùng tên + ĐVT thì cập nhật. Trả số dòng đã ghi. */
  importSiteItems(items: readonly SiteItemInput[]): Promise<number>;
  /** Phiếu cấp phát của dự án trong khoảng ngày (gồm phiếu đã hủy). */
  listSiteIssues(projectId: string, range: { from: string; to: string }): Promise<SiteIssue[]>;
  /** Lập phiếu cấp đã ký; trả id và số phiếu. */
  createSiteIssue(projectId: string, input: SiteIssueInput): Promise<{ id: string; no: string }>;
  /** Thu hồi / chốt số dư một dòng (pending = mở lại). */
  returnSiteLine(lineId: string, input: SiteReturnInput): Promise<void>;
  cancelSiteIssue(issueId: string, reason: string): Promise<void>;
  /** Quyền của người đang đăng nhập: làm kho ở dự án này, sửa danh mục chung, tải báo cáo ngày cuối ngày. */
  siteStoreAccess(projectId: string): Promise<{ canStore: boolean; canEditItems: boolean; canExport: boolean }>;
  /** Nhân sự đang làm để chọn vào sơ đồ (mã, tên, chức vụ, số điện thoại) cho người không xem được hồ sơ nhân sự. */
  orgChartPeople(query: string, employeeId?: string): Promise<{ id: string; code: string; name: string; position: string; phone: string; email: string }[]>;

  /** Dự án đang thi công mà người đăng nhập là thành viên (để tự chấm công). */
  myAttendance(): Promise<AttendanceContext[]>;
  /** Tự chấm Vào / Ra: tải ảnh lên rồi gọi máy chủ kiểm tra vị trí (ngoài bán kính ném CHECKIN_OUT_OF_RANGE:<mét>). */
  checkIn(projectId: string, position: GpsFix, photo: Blob): Promise<void>;
  checkOut(projectId: string, position: GpsFix, photo: Blob): Promise<void>;
  /** Lượt chấm công GPS của dự án trong khoảng ngày (phạm vi người xem đọc được). */
  listChecks(projectId: string, from: string, to: string): Promise<AttendanceCheck[]>;
  /** Đường dẫn xem ảnh chấm công (link có hạn); null nếu không xem được. */
  photoUrl(path: string): Promise<string | null>;
  /** Lịch chấm công tháng YYYY-MM của chính người đăng nhập (hàm my_attendance_month). */
  myMonth(month: string): Promise<MonthRecord[]>;
  /** Phiếu giải trình người xem đọc được (của mình; PM, CHT: của dự án; sếp: tất cả); lọc theo dự án nếu có. */
  listRequests(projectId?: string): Promise<AttendanceRequest[]>;
  /** Link xem ảnh đính kèm của phiếu giải trình (có hạn khoảng 1 giờ), cùng thứ tự với paths; null nếu không xem được. */
  requestAttachmentUrls(paths: string[]): Promise<(string | null)[]>;
  submitRequest(input: RequestInput): Promise<void>;
  cancelRequest(id: string): Promise<void>;
  reviewRequest(id: string, approve: boolean, note: string): Promise<void>;
  /** Chỉ bản demo: xem thử như một nhân viên (để thử tự chấm công). */
  actAs?(employeeId: string | null): void;

  listLocks(projectId: string): Promise<PeriodLock[]>;
  lockMonth(projectId: string, month: string): Promise<void>;
  unlockMonth(projectId: string, month: string, reason: string): Promise<void>;
}

/** Tách mã lỗi và phần chi tiết từ lỗi do store ném ra ("TS_DAY_OVER_24:Nguyễn Văn A"). */
export function errorCode(error: unknown): { code: string; detail: string } {
  const message = error instanceof Error ? error.message : String(error);
  const match = /\b([A-Z][A-Z0-9_]{2,})(?::(.*))?$/.exec(message.trim());
  return match ? { code: match[1]!, detail: (match[2] ?? "").trim() } : { code: "PROJECT_SAVE_FAILED", detail: message };
}
