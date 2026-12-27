/**
 * Dữ liệu riêng của Mẫu QBB (báo cáo họp tháng nền xanh). Phần khai một lần nằm ở MonthlyProfile.qbb, phần theo tháng ở MonthlyReport.qbb;
 * các phần còn lại (phạm vi công việc, kế hoạch, đo thiết bị, thiết bị pin, huấn luyện) dùng chung với Report Mega.
 */
import { holidayOn, holidaySpans, monthDays, type ManpowerChart } from "./manpowerChart";

/** plan: số người kế hoạch của mọi tháng; months: tháng nào khác thì ghi riêng. actual: thực tế từng tháng. */
export type StaffRole = { id: string; name: string; plan: number | null; months: Record<string, number>; actual: Record<string, number> };
export type QbbProfile = {
  mainImage: string | null;
  productImage: string | null;
  /** Tên nhà thầu chính viết đủ (mục 5: "Báo cáo đáp ứng các yêu cầu của …"). */
  contractor: string;
  /** Để trống thì lấy theo thông tin dự án (qbbInfo). */
  customerName: string; projectName: string; location: string; schedule: string;
  /** Tỷ lệ máy dùng pin phải đạt (%). */
  batteryTarget: number;
  /** from, to: các tháng hiện trên bảng Nhân sự của công trình; trống = theo ngày dự án. */
  staff: { from: string; to: string; roles: StaffRole[] };
};
/** Riêng từng ngày của tháng kế hoạch. actualCount: thực tế mỗi ngày làm việc. */
export type StaffDays = { plan: Record<string, number>; actualCount: number | null; actual: Record<string, number> };
/** joined: dòng phụ của yêu cầu ngay trên (vd Hiện hữu / Khu vực mới), dùng chung tên và thời điểm. */
export type Requirement = { id: string; name: string; timing: string; sub: string; joined: boolean; target: number | null; actual: number | null; next: number | null; remark: string };
export const MAX_VISIT_PHOTOS = 9;
export type ToolGroup = "old" | "new";
export type QbbMonth = {
  meeting: { date: string; from: string; to: string };
  staffDays: Record<string, StaffDays>;
  requirements: Requirement[];
  /** Ảnh Ban Giám đốc đi kiểm tra công trường, xếp lưới trên một trang (tối đa MAX_VISIT_PHOTOS). */
  visitPhotos: string[];
  /** Người lập đổi nhóm cũ / mới của thiết bị (theo toolKey); không có thì web tự chia. */
  toolGroup: Record<string, ToolGroup>;
};
export type QbbProject = { name: string; customerName: string; address: string; plannedStart: string; plannedEnd: string };

const ROLES = ["Chỉ huy trưởng", "Giám sát an toàn", "Trưởng nhóm", "Công nhân"];
const END = "Đến khi kết thúc dự án";
const REQUIREMENTS: readonly [name: string, timing: string, sub?: string, target?: number, joined?: boolean][] = [
  ["Nhà thầu tự lập IWP", "Khi phát sinh (TVE sẽ gửi plan đính kèm)"],
  ["Tủ điện theo tiêu chuẩn TVE", "Đầu dự án"],
  ["Kiểm tra thiết bị điện tại xưởng nhà thầu phụ", "Trước khi mang tới công trường"],
  ["Nhà thầu tự đo kiểm thiết bị điện hàng tháng", "Hàng tháng"],
  ["Họp giám đốc nhà thầu", "Hàng tháng"],
  ["Giám đốc nhà thầu kiểm tra công trình", "Hàng tháng"],
  ["Nhà thầu tự huấn luyện an toàn", "Hàng tháng"],
  ["Sử dụng thiết bị pin (theo list thiết bị pin của phòng AZ)", END, "Hiện hữu"],
  ["", "", "Khu vực mới", 81, true],
  ["Công nhân lắp đặt giàn giáo", END],
  ["Phích cắm công nghiệp, box chia", END],
  ["Yêu cầu về nhân viên an toàn nhà thầu", END],
  ["Hồ sơ công nhân mới", "Trước khi công nhân xuống dự án"],
  ["Kiểm tra huyết áp cho công nhân làm trên boomlift ngoài nhà", "Hàng ngày, trước khi làm việc"],
];

// Mã cố định: phần khai dự án chưa lưu vẫn khớp với số người từng ngày đã lưu trong tháng
export const emptyQbbProfile = (): QbbProfile => ({
  mainImage: null, productImage: null, contractor: "Taikisha", customerName: "", projectName: "", location: "", schedule: "", batteryTarget: 80,
  staff: { from: "", to: "", roles: ROLES.map((name, index) => ({ id: `role${index + 1}`, name, plan: null, months: {}, actual: {} })) },
});
export const emptyQbbMonth = (newId: () => string): QbbMonth => ({
  meeting: { date: "", from: "", to: "" }, staffDays: {}, visitPhotos: [], toolGroup: {},
  requirements: REQUIREMENTS.map(([name, timing, sub = "", target = 100, joined = false]) => ({ id: newId(), name, timing, sub, joined, target, actual: null, next: null, remark: "" })),
});
export const emptyStaffDays = (): StaffDays => ({ plan: {}, actualCount: null, actual: {} });

type Raw = Record<string, unknown>;
const obj = (value: unknown): Raw => (value && typeof value === "object" && !Array.isArray(value) ? value as Raw : {});
const list = (value: unknown): Raw[] => (Array.isArray(value) ? value.filter((item) => item && typeof item === "object") as Raw[] : []);
const text = (value: unknown, max: number) => (typeof value === "string" ? value.slice(0, max) : "");
const path = (value: unknown) => (typeof value === "string" && value ? value : null);
const count = (value: unknown): number | null => { const n = typeof value === "number" ? Math.floor(value) : NaN; return Number.isFinite(n) && n >= 0 ? Math.min(n, 9999) : null; };
const percent = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value)) * 100) / 100 : null);
const counts = (value: unknown, valid: (key: string) => boolean) => Object.fromEntries(Object.entries(obj(value)).flatMap(([key, raw]) => { const n = count(raw); return valid(key) && n !== null ? [[key, n]] : []; }));
const isMonth = (value: string) => /^\d{4}-(0[1-9]|1[0-2])$/.test(value);
const isDay = (value: string) => /^([1-9]|[12]\d|3[01])$/.test(value);

export function parseQbbProfile(value: unknown): QbbProfile {
  const raw = obj(value), base = emptyQbbProfile(), staff = obj(raw.staff);
  const month = (item: unknown) => (typeof item === "string" && isMonth(item) ? item : "");
  return {
    mainImage: path(raw.mainImage), productImage: path(raw.productImage), contractor: text(raw.contractor, 80) || base.contractor,
    customerName: text(raw.customerName, 200), projectName: text(raw.projectName, 200), location: text(raw.location, 300), schedule: text(raw.schedule, 100),
    batteryTarget: percent(raw.batteryTarget) ?? base.batteryTarget,
    staff: {
      from: month(staff.from), to: month(staff.to),
      roles: Array.isArray(staff.roles) ? list(staff.roles).slice(0, 12).map((row, index) => ({ id: text(row.id, 60) || `role-${index}`, name: text(row.name, 80), plan: count(row.plan), months: counts(row.months, isMonth), actual: counts(row.actual, isMonth) })) : base.staff.roles,
    },
  };
}
export function parseQbbMonth(value: unknown, newId: () => string): QbbMonth {
  const raw = obj(value), meeting = obj(raw.meeting);
  return {
    meeting: { date: text(meeting.date, 10), from: text(meeting.from, 5), to: text(meeting.to, 5) },
    staffDays: Object.fromEntries(Object.entries(obj(raw.staffDays)).map(([id, item]) => { const row = obj(item); return [id, { plan: counts(row.plan, isDay), actualCount: count(row.actualCount), actual: counts(row.actual, isDay) }]; })),
    requirements: Array.isArray(raw.requirements) ? list(raw.requirements).slice(0, 60).map((row, index) => ({ id: text(row.id, 60) || newId(), name: text(row.name, 300), timing: text(row.timing, 200), sub: text(row.sub, 80), joined: index > 0 && row.joined === true, target: percent(row.target), actual: percent(row.actual), next: percent(row.next), remark: text(row.remark, 300) })) : emptyQbbMonth(newId).requirements,
    // Báo cáo lưu trước đây chỉ có một ảnh (visitPhoto)
    visitPhotos: (Array.isArray(raw.visitPhotos) ? raw.visitPhotos : [raw.visitPhoto]).flatMap((item) => path(item) ?? []).slice(0, MAX_VISIT_PHOTOS),
    toolGroup: Object.fromEntries(Object.entries(obj(raw.toolGroup)).filter((entry): entry is [string, ToolGroup] => entry[1] === "old" || entry[1] === "new")),
  };
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "2026-07-15" → "15.Jul.2026". */
export const dateText = (iso: string, mark = ".") => (/^\d{4}-\d{2}-\d{2}/.test(iso) ? `${iso.slice(8, 10)}${mark}${MONTHS[Number(iso.slice(5, 7)) - 1]}${mark}${iso.slice(0, 4)}` : "");
/** "2026-11" → "Nov-26" (tiêu đề tháng trong bảng thiết bị pin). */
export const shortMonth = (month: string) => `${MONTHS[Number(month.slice(5, 7)) - 1]}-${month.slice(2, 4)}`;
/** "08:30" → "8h30". */
export const timeText = (value: string) => { const found = /^(\d{1,2}):(\d{2})$/.exec(value); return found ? `${Number(found[1])}h${found[2]}` : ""; };

/** Thông tin dự án in ra file: chữ người lập gõ, để trống thì lấy từ dự án. */
export function qbbInfo(profile: QbbProfile, project: QbbProject) {
  const start = dateText(project.plannedStart), end = dateText(project.plannedEnd);
  return {
    customerName: profile.customerName.trim() || project.customerName, projectName: profile.projectName.trim() || project.name,
    location: profile.location.trim() || project.address, schedule: profile.schedule.trim() || (start || end ? `${start || "…"} ~ ${end || "…"}` : ""),
  };
}

/** Các tháng trên bảng Nhân sự của công trình (tối đa 36); luôn có ít nhất tháng `fallback`. */
export function staffMonths(staff: QbbProfile["staff"], project: Pick<QbbProject, "plannedStart" | "plannedEnd">, fallback: string): string[] {
  const pick = (own: string, date: string) => own || (isMonth(date.slice(0, 7)) ? date.slice(0, 7) : fallback);
  const from = pick(staff.from, project.plannedStart), to = pick(staff.to, project.plannedEnd);
  const out: string[] = [];
  let [year, month] = from.split("-").map(Number) as [number, number];
  while (out.length < 36) {
    const value = `${year}-${String(month).padStart(2, "0")}`;
    if (value > to && out.length) break;
    out.push(value);
    month += 1; if (month > 12) { month = 1; year += 1; }
  }
  return out;
}
export const planInMonth = (role: StaffRole, month: string): number | null => role.months[month] ?? role.plan;
/** Các ngày không làm của tháng: Chủ nhật và ngày nghỉ khai ở Manpower Chart tháng đó. */
export function daysOff(month: string, chart: ManpowerChart | null | undefined): Set<number> {
  const spans = chart?.month === month ? holidaySpans(chart) : [];
  return new Set(monthDays(month).filter((day) => day.sunday || holidayOn(spans, day.day)).map((day) => day.day));
}
/** Các ngày trên bảng Nhân sự của tháng không tự điền số: ngày nghỉ, hoặc cả tháng khi tháng nằm ngoài thời gian công trình. */
export function blankDays(staff: QbbProfile["staff"], project: Pick<QbbProject, "plannedStart" | "plannedEnd">, month: string, chart: ManpowerChart | null | undefined): Set<number> {
  return staffMonths(staff, project, month).includes(month) ? daysOff(month, chart) : new Set(monthDays(month).map((day) => day.day));
}
export const planOnDay = (role: StaffRole, days: StaffDays | undefined, month: string, day: number, off: ReadonlySet<number>): number | null => days?.plan[String(day)] ?? (off.has(day) ? null : planInMonth(role, month));
export const actualOnDay = (days: StaffDays | undefined, day: number, off: ReadonlySet<number>): number | null => days?.actual[String(day)] ?? (off.has(day) ? null : days?.actualCount ?? null);
/** Tổng các ô đã có số; không ô nào có số thì null (để trống). */
export const sumOf = (values: readonly (number | null)[]): number | null => values.reduce((sum, value) => (value === null ? sum : (sum ?? 0) + value), null);

export const toolKey = (serial: string) => serial.trim().toLowerCase();
/** Gộp dòng chính với các dòng phụ của nó. */
export function requirementGroups(rows: readonly Requirement[]): Requirement[][] {
  const out: Requirement[][] = [];
  for (const row of rows) if (row.joined && out.length) out.at(-1)!.push(row); else out.push([row]);
  return out;
}

type Machine = { electric: number; battery: number; percent: number | null };
/** Tỷ lệ pin một dòng: số người lập gõ, chưa gõ thì tính từ số máy. */
export const machinePercent = (row: Machine): number | null => row.percent ?? (row.electric + row.battery ? Math.round(row.battery / (row.electric + row.battery) * 10000) / 100 : null);
/** Tỷ lệ chung = số máy pin / tổng số máy; không nhập số máy thì trung bình các tỷ lệ đã gõ. */
export function machineRatio(rows: readonly Machine[]): number | null {
  const total = rows.reduce((sum, row) => sum + row.electric + row.battery, 0);
  if (total) return Math.round(rows.reduce((sum, row) => sum + row.battery, 0) / total * 10000) / 100;
  const typed = rows.flatMap((row) => row.percent ?? []);
  return typed.length ? Math.round(typed.reduce((sum, value) => sum + value, 0) / typed.length * 100) / 100 : null;
}
