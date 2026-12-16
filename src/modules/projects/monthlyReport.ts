/**
 * Báo cáo họp tháng (mẫu "Báo cáo họp tháng Thiên Nhật Minh (T..)" gửi nhà thầu chính, xuất PowerPoint).
 * Tháng báo cáo M: kế hoạch nhân sự, xe nâng / giàn giáo, thiết bị mới, IWP, kế hoạch thi công là của tháng M;
 * tiến độ, đo thiết bị điện, Ban Giám đốc kiểm tra, huấn luyện là việc đã làm trong tháng M-1.
 */
import { addMonths } from "../../lib/dates";
import { countOn, monthDays, type ManpowerChart } from "./manpowerChart";
import type { ToolCheck } from "./toolCheck";

/** Phần khai một lần của dự án. */
export type MonthlyProfile = {
  coverTitle: string;
  coverSubtitle: string;
  /** Tên viết tắt nhà thầu chính dùng trong câu chữ (vd TVE). */
  clientShort: string;
  scope: string[];
  /** Ảnh mặt bằng tổng quan (đường dẫn trong kho monthly-report-photos). */
  sitePlan: string | null;
};

export type EquipmentKind = "scissorlift" | "mobile" | "scaffold" | "other";
export type EquipmentRow = { id: string; kind: EquipmentKind; label: string; count: number; days: Record<string, number>; remark: string };
/** percent: tỷ lệ pin người lập tự gõ; null = tính từ số máy. */
export type BatteryRow = { id: string; name: string; electric: number; battery: number; percent: number | null };
export type Training = { id: string; date: string; topic: string; attendees: number; photos: string[] };
export type ProgressItem = { id: string; area: string; text: string; photos: string[] };
export type PlanItem = { id: string; area: string; workers: number; text: string; photos: string[] };
export type MonthlyNotes = {
  /** IV.1 kết quả thực hiện / dự kiến nhập thêm xe nâng, giàn giáo. */
  equipment: string;
  /** IV.3 thiết bị mới nhập; trống thì in câu mẫu theo dữ liệu Báo cáo thiết bị. */
  newEquipment: string;
  /** IV.4 hành động tiếp theo. */
  measureNext: string;
  /** IV.7 hành động tiếp theo. */
  inspectionNext: string;
};
export type MonthlyReport = {
  month: string;
  equipment: EquipmentRow[];
  battery: BatteryRow[];
  /** Tỷ lệ pin chung người lập tự gõ; null = tính từ bảng. */
  batteryPercent: number | null;
  trainings: Training[];
  progress: ProgressItem[];
  plan: PlanItem[];
  iwp: { needed: boolean; note: string };
  notes: MonthlyNotes;
  /** Người lập xác nhận báo cáo đã đủ, sẵn sàng xuất; sửa bất kỳ mục nào thì bỏ xác nhận. */
  confirmed: { by: string; at: string } | null;
};

export const BATTERY_TARGET = 81;
export const MAX_PHOTOS = 4;
export const EQUIPMENT_LABEL: Record<EquipmentKind, string> = { scissorlift: "Xe nâng người (Scissorlift)", mobile: "Giàn giáo nâng", scaffold: "Giàn giáo", other: "Thiết bị khác" };
const DEFAULT_BATTERY = ["Máy khoan thép đến phi 8", "Máy mài cầm tay đến phi 100", "Máy cưa sọc", "Máy khoan bê tông đến phi 16", "Máy cắt kim loại cầm tay đến phi 125", "Máy bắn vít (Impact screw driver)", "Máy xiết bu lông tới M30"];

export const monthNo = (month: string) => Number(month.slice(5, 7));
export const previousMonth = (month: string) => addMonths(`${month}-01`, -1).slice(0, 7);
export const nextMonth = (month: string) => addMonths(`${month}-01`, 1).slice(0, 7);

/** "2026-10-05" → "10/2026" (như mẫu báo cáo). */
export const monthYear = (iso: string | null | undefined) => (iso && /^\d{4}-\d{2}/.test(iso) ? `${Number(iso.slice(5, 7))}/${iso.slice(0, 4)}` : "");
/**
 * Thời gian công trình lấy từ dữ liệu dự án (không nhập tay): bắt đầu = ngày bắt đầu thực tế (chưa có thì ngày dự kiến),
 * kết thúc = ngày kết thúc thực tế (chưa có thì ngày dự kiến kết thúc).
 */
export function projectPeriod(project: { plannedStart: string; plannedEnd: string; actualStart: string | null; actualEnd: string | null }) {
  return { start: monthYear(project.actualStart || project.plannedStart), end: monthYear(project.actualEnd || project.plannedEnd) };
}

export function emptyProfile(project: { name: string; customerName: string }): MonthlyProfile {
  return { coverTitle: "SAFETY COMMITTEE", coverSubtitle: `${project.name.toUpperCase()} PROJECT`, clientShort: "TVE", scope: [], sitePlan: null };
}

export function emptyReport(month: string, newId: () => string): MonthlyReport {
  return {
    month,
    equipment: (["scissorlift", "mobile", "scaffold"] as const).map((kind) => ({ id: newId(), kind, label: EQUIPMENT_LABEL[kind], count: 0, days: {}, remark: "" })),
    battery: DEFAULT_BATTERY.map((name) => ({ id: newId(), name, electric: 0, battery: 0, percent: null })),
    batteryPercent: null,
    trainings: [], progress: [], plan: [], iwp: { needed: false, note: "" },
    notes: { equipment: "", newEquipment: "", measureNext: "", inspectionNext: "" },
    confirmed: null,
  };
}

/** Tháng mới chép từ tháng trước: xe nâng / giàn giáo (số lượng mặc định, bỏ số sửa riêng từng ngày), bảng thiết bị pin. */
export function reportFromPrevious(month: string, previous: MonthlyReport, newId: () => string): MonthlyReport {
  const base = emptyReport(month, newId);
  return {
    ...base,
    equipment: previous.equipment.map((row) => ({ ...row, id: newId(), days: {} })),
    battery: previous.battery.map((row) => ({ ...row, id: newId() })),
    batteryPercent: previous.batteryPercent,
  };
}

const whole = (value: unknown) => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0; };
const text = (value: unknown, max = 2000) => (typeof value === "string" ? value.slice(0, max) : "");
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : []);
const photos = (value: unknown) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, MAX_PHOTOS) : []);
const isKind = (value: unknown): value is EquipmentKind => typeof value === "string" && value in EQUIPMENT_LABEL;

export function parseProfile(value: unknown, project: { name: string; customerName: string }): MonthlyProfile {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const base = emptyProfile(project);
  return {
    coverTitle: text(raw.coverTitle, 200) || base.coverTitle,
    coverSubtitle: text(raw.coverSubtitle, 200) || base.coverSubtitle,
    clientShort: text(raw.clientShort, 40) || base.clientShort,
    scope: Array.isArray(raw.scope) ? raw.scope.map((line) => text(line, 300)).filter((line) => line.trim()).slice(0, 30) : [],
    sitePlan: typeof raw.sitePlan === "string" && raw.sitePlan ? raw.sitePlan : null,
  };
}

export function parseReport(value: unknown, month: string, newId: () => string): MonthlyReport {
  const raw = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
  const last = monthDays(month).length;
  const base = emptyReport(month, newId);
  const notes = (raw.notes && typeof raw.notes === "object" ? raw.notes : {}) as Record<string, unknown>;
  const iwp = (raw.iwp && typeof raw.iwp === "object" ? raw.iwp : {}) as Record<string, unknown>;
  return {
    month,
    equipment: Array.isArray(raw.equipment) ? list(raw.equipment).map((row) => ({
      id: text(row.id, 60) || newId(), kind: isKind(row.kind) ? row.kind : "other", label: text(row.label, 120), count: whole(row.count), remark: text(row.remark, 200),
      days: Object.fromEntries(Object.entries((row.days ?? {}) as Record<string, unknown>).filter(([day]) => Number.isInteger(Number(day)) && Number(day) >= 1 && Number(day) <= last).map(([day, count]) => [day, whole(count)])),
    })) : base.equipment,
    battery: Array.isArray(raw.battery) ? list(raw.battery).map((row) => ({ id: text(row.id, 60) || newId(), name: text(row.name, 200), electric: whole(row.electric), battery: whole(row.battery), percent: percentOf(row.percent) })) : base.battery,
    batteryPercent: percentOf(raw.batteryPercent),
    trainings: list(raw.trainings).map((row) => ({ id: text(row.id, 60) || newId(), date: text(row.date, 10), topic: text(row.topic, 500), attendees: whole(row.attendees), photos: photos(row.photos) })),
    progress: list(raw.progress).map((row) => ({ id: text(row.id, 60) || newId(), area: text(row.area, 200), text: text(row.text), photos: photos(row.photos) })),
    plan: list(raw.plan).map((row) => ({ id: text(row.id, 60) || newId(), area: text(row.area, 200), workers: whole(row.workers), text: text(row.text), photos: photos(row.photos) })),
    iwp: { needed: iwp.needed === true, note: text(iwp.note, 1000) },
    notes: { equipment: text(notes.equipment), newEquipment: text(notes.newEquipment), measureNext: text(notes.measureNext), inspectionNext: text(notes.inspectionNext) },
    confirmed: confirmedOf(raw.confirmed),
  };
}

const percentOf = (value: unknown) => (typeof value === "number" && Number.isFinite(value) ? Math.round(Math.min(100, Math.max(0, value)) * 100) / 100 : null);

function confirmedOf(value: unknown): MonthlyReport["confirmed"] {
  const raw = (value && typeof value === "object" ? value : null) as Record<string, unknown> | null;
  const at = text(raw?.at, 40);
  return raw && at ? { by: text(raw.by, 120), at } : null;
}

/** Các phần nhập của báo cáo tháng (mỗi phần một tab); `true` = đã có dữ liệu. */
export type InputPart = "profile" | "equipment" | "battery" | "training" | "progress" | "plan";
export function partsDone(report: MonthlyReport | null, profile: MonthlyProfile | null, profileSaved: boolean): Record<InputPart, boolean> {
  return {
    profile: Boolean(profile && profileSaved && profile.scope.length),
    equipment: Boolean(report?.equipment.some((row) => row.count > 0 || Object.values(row.days).some((n) => n > 0))),
    battery: Boolean(report && overallRatio(report) !== null),
    training: Boolean(report?.trainings.some((item) => item.topic.trim())),
    progress: Boolean(report?.progress.some((item) => item.text.trim())),
    plan: Boolean(report?.plan.some((item) => item.text.trim() || item.area.trim())),
  };
}

/** Số lượng ngày `day` (sửa riêng từng ngày, không thì số mặc định). */
export const equipmentOn = (row: EquipmentRow, day: number) => row.days[String(day)] ?? row.count;

/** Tỷ lệ của một thiết bị (%): số tự gõ, không thì tính từ số máy. */
export const rowRatio = (row: { electric: number; battery: number; percent?: number | null }) => row.percent ?? (row.electric + row.battery ? (row.battery / (row.electric + row.battery)) * 100 : null);
/** Tỷ lệ chung tính từ bảng (%): có dòng tự gõ thì lấy trung bình các dòng, không thì tính theo số máy; null khi chưa có gì. */
export function batteryRatio(rows: readonly { electric: number; battery: number; percent?: number | null }[]): number | null {
  if (rows.some((row) => (row.percent ?? null) !== null)) {
    const values = rows.map(rowRatio).filter((value): value is number => value !== null);
    return values.reduce((sum, value) => sum + value, 0) / values.length;
  }
  const battery = rows.reduce((sum, row) => sum + row.battery, 0);
  const total = rows.reduce((sum, row) => sum + row.electric + row.battery, 0);
  return total ? (battery / total) * 100 : null;
}
/** Tỷ lệ chung đưa vào báo cáo: số tự gõ, không thì tính từ bảng. */
export const overallRatio = (report: { battery: readonly BatteryRow[]; batteryPercent: number | null }) => report.batteryPercent ?? batteryRatio(report.battery);
export const percentText = (value: number | null) => (value === null ? "—" : `${value.toFixed(2).replace(/\.?0+$/, "")}%`);

/** Kế hoạch thi công tháng M từ Manpower Chart tháng M: mỗi khu vực một mục, số người đông nhất trong tháng, các công việc thành gạch đầu dòng. */
export function planFromManpower(chart: ManpowerChart, newId: () => string): PlanItem[] {
  const days = monthDays(chart.month);
  return chart.areas.filter((area) => area.name.trim()).map((area) => ({
    id: newId(), area: area.name.trim(),
    workers: Math.max(0, ...days.map((day) => countOn(area, day.day))),
    text: area.tasks.map((task) => task.name.trim()).filter(Boolean).map((name) => `- ${name.replace(/^công việc\s*\d*\s*:\s*/i, "")}`).join("\n"),
    photos: [],
  }));
}

/** Tiến độ tháng M-1 gợi ý từ Manpower Chart tháng đó: mỗi khu vực một mục, các công việc thành "- Đã …". */
export function progressFromManpower(chart: ManpowerChart, newId: () => string): ProgressItem[] {
  return chart.areas.filter((area) => area.name.trim()).map((area) => ({
    id: newId(), area: area.name.trim(),
    text: area.tasks.map((task) => task.name.trim().replace(/^công việc\s*\d*\s*:\s*/i, "")).filter(Boolean).map((name) => `- Đã ${name.charAt(0).toLowerCase()}${name.slice(1)}`).join("\n"),
    photos: [],
  }));
}

/** Manpower Chart làm nguồn cho Tiến độ: tháng trước; chưa lập thì lấy tháng báo cáo. */
export const progressSource = (previous: ManpowerChart | null, current: ManpowerChart | null): ManpowerChart | null =>
  previous?.areas.some((area) => area.name.trim()) ? previous : current;

/**
 * Tự điền Tiến độ, Kế hoạch từ Manpower Chart khi mục còn trống (chưa có chữ, chưa có ảnh); mục đã nhập thì giữ nguyên.
 * filled = có điền thêm (cần lưu).
 */
export function fillFromManpower(report: MonthlyReport, previous: ManpowerChart | null, current: ManpowerChart | null, newId: () => string): { report: MonthlyReport; filled: boolean } {
  const source = progressSource(previous, current);
  const noProgress = !report.progress.some((item) => item.area.trim() || item.text.trim() || item.photos.length);
  const noPlan = !report.plan.some((item) => item.area.trim() || item.text.trim() || item.photos.length);
  const progress = noProgress && source ? progressFromManpower(source, newId) : [];
  const plan = noPlan && current ? planFromManpower(current, newId) : [];
  if (!progress.length && !plan.length) return { report, filled: false };
  return { report: { ...report, confirmed: null, ...(progress.length ? { progress } : {}), ...(plan.length ? { plan } : {}) }, filled: true };
}

/** Thiết bị lần đầu có trong Báo cáo thiết bị trong tháng (theo tên / mã), so với các lần kiểm tra trước đó. */
export function newToolsIn(checks: readonly ToolCheck[], month: string): string[] {
  const key = (serial: string) => serial.trim().toLowerCase();
  const before = new Set(checks.filter((check) => check.date.slice(0, 7) < month).flatMap((check) => check.rows.map((row) => key(row.serial))));
  const found = new Map<string, string>();
  for (const check of checks.filter((item) => item.date.slice(0, 7) === month)) {
    for (const row of check.rows) if (row.serial.trim() && !before.has(key(row.serial)) && !found.has(key(row.serial))) found.set(key(row.serial), row.serial.trim());
  }
  return [...found.values()];
}

/** Những phần còn thiếu trước khi xuất PowerPoint (chỉ nhắc, vẫn xuất được). */
export function reportWarnings(report: MonthlyReport, profile: MonthlyProfile): string[] {
  const out: string[] = [];
  if (!profile.scope.length) out.push("Tổng quan dự án: chưa có phạm vi công việc");
  if (!profile.sitePlan) out.push("Tổng quan dự án: chưa có ảnh mặt bằng");
  if (overallRatio(report) === null) out.push("Chưa nhập số máy hoặc tỷ lệ thiết bị cầm tay dùng pin");
  if (!report.progress.length) out.push(`Chưa có tiến độ tháng ${monthNo(previousMonth(report.month))}`);
  if (!report.plan.length) out.push(`Chưa có kế hoạch thi công tháng ${monthNo(report.month)}`);
  if (report.plan.some((item) => !item.photos.length)) out.push("Có công việc kế hoạch chưa có ảnh bản vẽ");
  return out;
}
