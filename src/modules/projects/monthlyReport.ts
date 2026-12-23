/**
 * Báo cáo họp tháng (mẫu "Báo cáo họp tháng Thiên Nhật Minh (T..)" gửi nhà thầu chính, xuất PowerPoint).
 * Mọi số liệu là của đúng tháng báo cáo M. Riêng kế hoạch (nhân sự, xe nâng / giàn giáo, thi công) có thêm tháng M+1 khi người lập
 * đã nhập; không tự chép số tháng này sang tháng sau.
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
export type EquipmentRow = { id: string; kind: EquipmentKind; label: string; count: number; days: Record<string, number>; remark: string;
  /** Số lượng dự kiến tháng sau (M+1); null = chưa nhập. */
  nextCount: number | null };
/** percent: tỷ lệ pin (%) người lập gõ, không tự tính từ số máy; null = chưa nhập. */
export type BatteryRow = { id: string; name: string; electric: number; battery: number; percent: number | null };
/** Người dự huấn luyện. Người trong hồ sơ: ngày sinh lấy từ hồ sơ lúc xuất file (theo quyền người xuất), không chép vào báo cáo. */
export type TrainingPerson = { employeeId: string | null; code: string; name: string; dob: string; contractor: string };
/**
 * Buổi huấn luyện (IV.6, và file Báo cáo huấn luyện BC-04-F07). subjects: tên 3 đề mục; ảnh 1–2 thuộc đề mục 1, 3–4 đề mục 2, 5–8 đề mục 3.
 * captions: chú giải theo đường dẫn ảnh.
 */
export type Training = {
  id: string; date: string; topic: string; attendees: number; photos: string[];
  presenter: string; timeFrom: string; timeTo: string; agenda: string; subjects: string[]; captions: Record<string, string>; people: TrainingPerson[];
};
export type ProgressItem = { id: string; area: string; text: string; photos: string[] };
export type PlanItem = { id: string; area: string; workers: number; text: string; photos: string[] };
export type MonthlyNotes = {
  /** IV.1 kết quả thực hiện / dự kiến nhập thêm xe nâng, giàn giáo. */
  equipment: string;
  /** IV.3 thiết bị mới nhập; trống thì in câu mẫu theo dữ liệu Báo cáo thiết bị. */
  newEquipment: string;
  /** IV.4 hành động tiếp theo. */
  measureNext: string;
  /** IV.6 hành động tiếp theo. */
  trainingNext: string;
  /** IV.7 hành động tiếp theo. */
  inspectionNext: string;
};
export type MonthlyReport = {
  month: string;
  equipment: EquipmentRow[];
  battery: BatteryRow[];
  trainings: Training[];
  progress: ProgressItem[];
  plan: PlanItem[];
  /** Kế hoạch thi công tháng sau (M+1). */
  planNext: PlanItem[];
  /** Mẫu không có phần Tiến độ; bật thì thêm mục VII ở cuối file. */
  includeProgress: boolean;
  iwp: { needed: boolean; note: string; photos: string[] };
  notes: MonthlyNotes;
  /** Người lập xác nhận báo cáo đã đủ, sẵn sàng xuất; sửa bất kỳ mục nào thì bỏ xác nhận. */
  confirmed: { by: string; at: string } | null;
};

export const BATTERY_TARGET = 81;
export const MAX_PHOTOS = 4;
export const MAX_TRAINING_PHOTOS = 8;
export const MAX_IWP_PHOTOS = 6;
/** Đề mục (0–2) của ảnh huấn luyện thứ index. */
export const subjectOf = (index: number) => Math.min(2, Math.floor(index / 2));
export const newTraining = (id: string, date: string): Training => ({ id, date, topic: "", attendees: 0, photos: [], presenter: "", timeFrom: "", timeTo: "", agenda: "", subjects: ["", "", ""], captions: {}, people: [] });
/** Số người dự: có danh sách thì đếm danh sách. */
export const attendeeCount = (item: Training) => item.people.length || item.attendees;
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
    equipment: (["scissorlift", "mobile", "scaffold"] as const).map((kind) => ({ id: newId(), kind, label: EQUIPMENT_LABEL[kind], count: 0, days: {}, remark: "", nextCount: null })),
    battery: DEFAULT_BATTERY.map((name) => ({ id: newId(), name, electric: 0, battery: 0, percent: null })),
    trainings: [], progress: [], plan: [], planNext: [], includeProgress: false, iwp: { needed: false, note: "", photos: [] },
    notes: { equipment: "", newEquipment: "", measureNext: "", trainingNext: "", inspectionNext: "" },
    confirmed: null,
  };
}

/**
 * Tháng mới chép từ bản gần nhất: xe nâng / giàn giáo (số dự kiến tháng sau của bản trước, bỏ số sửa riêng từng ngày), thiết bị pin,
 * kế hoạch kèm ảnh (kế hoạch tháng sau của bản trước; không có thì kế hoạch của bản trước), IWP, ghi chú.
 * Không chép việc đã làm trong tháng: huấn luyện, tiến độ, thiết bị mới nhập.
 */
export function reportFromPrevious(month: string, previous: MonthlyReport, newId: () => string): MonthlyReport {
  const base = emptyReport(month, newId);
  return {
    ...base,
    equipment: previous.equipment.map((row) => ({ ...row, id: newId(), count: row.nextCount ?? row.count, nextCount: null, days: {} })),
    battery: previous.battery.map((row) => ({ ...row, id: newId() })),
    includeProgress: previous.includeProgress,
    plan: (blank(previous.planNext) ? previous.plan : previous.planNext).map((item) => ({ ...item, id: newId() })),
    iwp: { ...previous.iwp, photos: [...previous.iwp.photos] },
    notes: { ...previous.notes, newEquipment: "" },
  };
}

const whole = (value: unknown) => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0; };
const text = (value: unknown, max = 2000) => (typeof value === "string" ? value.slice(0, max) : "");
const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object") : []);
const photos = (value: unknown, max = MAX_PHOTOS) => (Array.isArray(value) ? value.filter((item): item is string => typeof item === "string" && item.length > 0).slice(0, max) : []);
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
      nextCount: typeof row.nextCount === "number" ? whole(row.nextCount) : null,
      days: Object.fromEntries(Object.entries((row.days ?? {}) as Record<string, unknown>).filter(([day]) => Number.isInteger(Number(day)) && Number(day) >= 1 && Number(day) <= last).map(([day, count]) => [day, whole(count)])),
    })) : base.equipment,
    battery: Array.isArray(raw.battery) ? list(raw.battery).map((row) => ({ id: text(row.id, 60) || newId(), name: text(row.name, 200), electric: whole(row.electric), battery: whole(row.battery), percent: percentOf(row.percent) })) : base.battery,
    trainings: list(raw.trainings).map((row) => ({ id: text(row.id, 60) || newId(), date: text(row.date, 10), topic: text(row.topic, 500), attendees: whole(row.attendees), photos: photos(row.photos, MAX_TRAINING_PHOTOS),
      presenter: text(row.presenter, 200), timeFrom: clockText(text(row.timeFrom, 8)), timeTo: clockText(text(row.timeTo, 8)), agenda: text(row.agenda),
      subjects: [0, 1, 2].map((index) => text(Array.isArray(row.subjects) ? row.subjects[index] : "", 200)),
      captions: Object.fromEntries(Object.entries((row.captions && typeof row.captions === "object" ? row.captions : {}) as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string").map(([path, value]) => [path, value.slice(0, 300)])),
      people: list(row.people).map((person) => ({ employeeId: text(person.employeeId, 60) || null, code: text(person.code, 40), name: text(person.name, 120), dob: text(person.dob, 10), contractor: text(person.contractor, 120) })).slice(0, 70),
    })),
    progress: list(raw.progress).map((row) => ({ id: text(row.id, 60) || newId(), area: text(row.area, 200), text: text(row.text), photos: photos(row.photos) })),
    plan: planOf(raw.plan, newId),
    planNext: planOf(raw.planNext, newId),
    includeProgress: raw.includeProgress === true,
    iwp: { needed: iwp.needed === true, note: text(iwp.note, 1000), photos: photos(iwp.photos, MAX_IWP_PHOTOS) },
    notes: { equipment: text(notes.equipment), newEquipment: text(notes.newEquipment), measureNext: text(notes.measureNext), trainingNext: text(notes.trainingNext), inspectionNext: text(notes.inspectionNext) },
    confirmed: confirmedOf(raw.confirmed),
  };
}

/** "8:00", "8h30", "8:00:00" → "08:00", "08:30": ô giờ trên web chỉ hiện đúng dạng này. Không phải giờ thì giữ nguyên chữ. */
export function clockText(value: string): string {
  const found = /^\s*(\d{1,2})\s*[:hg.]\s*(\d{2})?(?::\d{2})?\s*([ap]m)?\s*$/i.exec(value);
  if (!found || Number(found[1]) > 23 || Number(found[2] ?? 0) > 59) return value.trim();
  const half = found[3]?.toLowerCase(), hour = Number(found[1]);
  return `${String(half === "pm" && hour < 12 ? hour + 12 : half === "am" && hour === 12 ? 0 : hour).padStart(2, "0")}:${found[2] ?? "00"}`;
}

const planOf = (value: unknown, newId: () => string): PlanItem[] => list(value).map((row) => ({ id: text(row.id, 60) || newId(), area: text(row.area, 200), workers: whole(row.workers), text: text(row.text), photos: photos(row.photos) }));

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
    battery: Boolean(report?.battery.some((row) => row.percent !== null || row.electric + row.battery > 0)),
    training: Boolean(report?.trainings.length),
    progress: Boolean(report?.progress.some((item) => item.text.trim())),
    plan: Boolean(report?.plan.some((item) => item.text.trim() || item.area.trim())),
  };
}

const lacking = <T,>(items: readonly T[], unit: string, what: string, bad: (item: T) => boolean) => { const n = items.filter(bad).length; return n ? [`${n} ${unit} chưa có ${what}`] : []; };
/**
 * Ảnh của một công việc V.1: chưa có bản vẽ thì dùng ảnh đã thêm cho cùng khu vực ở tab Tiến độ (khi phần Tiến độ không có trang riêng
 * trong file), để ảnh đã tải lên không bị bỏ sót.
 */
export function planPhotos(report: Pick<MonthlyReport, "progress" | "includeProgress">, item: PlanItem): string[] {
  if (item.photos.length || report.includeProgress || !item.area.trim()) return item.photos;
  const name = (value: string) => value.replace(/\s+/g, " ").trim().toLowerCase();
  return report.progress.find((row) => name(row.area) === name(item.area))?.photos ?? [];
}
/** Kế hoạch tháng này, kèm ảnh sẽ đưa vào file. */
export const planShown = (report: MonthlyReport): PlanItem[] => report.plan.map((item) => ({ ...item, photos: planPhotos(report, item) }));

/** Chỗ còn trống trong các công việc kế hoạch. */
export const planMissing = (items: readonly PlanItem[]) => [
  ...lacking(items, "công việc", "tên khu vực", (item) => !item.area.trim()), ...lacking(items, "công việc", "nội dung", (item) => !item.text.trim()),
  ...lacking(items, "công việc", "số người", (item) => !item.workers), ...lacking(items, "công việc", "ảnh", (item) => !item.photos.length),
];
export const iwpMissing = (iwp: MonthlyReport["iwp"]) => (iwp.needed && !iwp.photos.length ? ["IWP chưa có ảnh"] : []);
/** Trường còn trống của từng phần đã nhập: tab hiện vàng và ghi rõ thiếu gì (chỉ nhắc, vẫn lưu và xuất được). */
export function partsMissing(report: MonthlyReport | null, profile: MonthlyProfile | null): Record<InputPart, string[]> {
  const trainings = report?.trainings ?? [], progress = report?.includeProgress ? report.progress : [];
  const month = (value: string, list: string[]) => list.map((item) => `tháng ${monthNo(value)}: ${item}`);
  return {
    profile: profile ? [
      ...(profile.coverTitle.trim() ? [] : ["chưa có tiêu đề bìa"]), ...(profile.clientShort.trim() ? [] : ["chưa có tên viết tắt nhà thầu chính"]),
      ...(profile.scope.length ? [] : ["chưa có phạm vi công việc"]), ...(profile.sitePlan ? [] : ["chưa có ảnh mặt bằng"]),
    ] : [],
    equipment: [],
    battery: report ? [
      ...lacking(report.battery, "thiết bị", "tỷ lệ pin", (row) => row.electric + row.battery > 0 && row.percent === null),
    ] : [],
    training: [
      ...lacking(trainings, "buổi", "chủ đề", (item) => !item.topic.trim()), ...lacking(trainings, "buổi", "người hướng dẫn", (item) => !item.presenter.trim()),
      ...lacking(trainings, "buổi", "giờ học", (item) => !item.timeFrom || !item.timeTo), ...lacking(trainings, "buổi", "nội dung", (item) => !item.agenda.trim()),
      ...lacking(trainings, "buổi", "ảnh", (item) => !item.photos.length), ...lacking(trainings, "buổi", "người dự", (item) => !attendeeCount(item)),
    ],
    progress: [
      ...lacking(progress, "khu vực", "tên", (item) => !item.area.trim()), ...lacking(progress, "khu vực", "nội dung", (item) => !item.text.trim()), ...lacking(progress, "khu vực", "ảnh", (item) => !item.photos.length),
    ],
    plan: report ? [
      ...month(report.month, planMissing(planShown(report))),
      ...month(nextMonth(report.month), report.planNext.length ? planMissing(report.planNext) : ["chưa có kế hoạch"]), ...iwpMissing(report.iwp),
    ] : [],
  };
}

/** Số lượng ngày `day` (sửa riêng từng ngày, không thì số mặc định). */
export const equipmentOn = (row: EquipmentRow, day: number) => row.days[String(day)] ?? row.count;

/** Số lượng ngày `day` của `month`: tháng báo cáo theo bảng ngày, tháng sau theo số dự kiến (null = chưa nhập). */
export const equipmentIn = (row: EquipmentRow, reportMonth: string, month: string, day: number): number | null => (month === reportMonth ? equipmentOn(row, day) : row.nextCount);

/** Tỷ lệ chung: trung bình các tỷ lệ đã nhập ở từng thiết bị (dòng chưa nhập không tính); null = chưa nhập dòng nào. */
export function overallRatio(report: { battery: readonly { percent: number | null }[] }): number | null {
  const typed = report.battery.flatMap((row) => row.percent ?? []);
  return typed.length ? Math.round(typed.reduce((sum, value) => sum + value, 0) / typed.length * 100) / 100 : null;
}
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

/** Tiến độ gợi ý từ Manpower Chart của tháng báo cáo: mỗi khu vực một mục, các công việc thành "- Đã …". */
export function progressFromManpower(chart: ManpowerChart, newId: () => string): ProgressItem[] {
  return chart.areas.filter((area) => area.name.trim()).map((area) => ({
    id: newId(), area: area.name.trim(),
    text: area.tasks.map((task) => task.name.trim().replace(/^công việc\s*\d*\s*:\s*/i, "")).filter(Boolean).map((name) => `- Đã ${name.charAt(0).toLowerCase()}${name.slice(1)}`).join("\n"),
    photos: [],
  }));
}

export const blank = (items: readonly { area: string; text: string; photos: string[] }[]) => !items.some((item) => item.area.trim() || item.text.trim() || item.photos.length);
/**
 * Tự điền Tiến độ, Kế hoạch (tháng này và tháng sau) từ Manpower Chart khi mục còn trống (chưa có chữ, chưa có ảnh); mục đã nhập thì giữ nguyên.
 * filled = có điền thêm (cần lưu).
 */
export function fillFromManpower(report: MonthlyReport, current: ManpowerChart | null, newId: () => string, next: ManpowerChart | null = null): { report: MonthlyReport; filled: boolean } {
  const progress = blank(report.progress) && current ? progressFromManpower(current, newId) : [];
  const plan = blank(report.plan) && current ? planFromManpower(current, newId) : [];
  const planNext = blank(report.planNext) && next ? planFromManpower(next, newId) : [];
  if (!progress.length && !plan.length && !planNext.length) return { report, filled: false };
  return { report: { ...report, confirmed: null, ...(progress.length ? { progress } : {}), ...(plan.length ? { plan } : {}), ...(planNext.length ? { planNext } : {}) }, filled: true };
}

/**
 * Báo cáo của tháng chưa lập, lấy lại từ bản gần nhất; chỗ còn trống điền từ Manpower Chart đã lưu. Kế hoạch tháng sau để trống cho tới khi có người nhập.
 * carried: Manpower Chart của tháng này chép từ tháng trước (chưa lưu), chỉ dùng khi chưa có kế hoạch nào.
 */
export function carryReport(month: string, previous: MonthlyReport, charts: { current: ManpowerChart | null; next: ManpowerChart | null; carried: ManpowerChart | null }, newId: () => string): MonthlyReport {
  let { report } = fillFromManpower(reportFromPrevious(month, previous, newId), charts.current, newId, charts.next);
  if (blank(report.plan) && charts.carried) report = { ...report, plan: planFromManpower(charts.carried, newId) };
  return report;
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
  if (overallRatio(report) === null) out.push("Chưa nhập tỷ lệ pin của thiết bị cầm tay nào");
  if (report.includeProgress && !report.progress.length) out.push(`Chưa có tiến độ tháng ${monthNo(report.month)}`);
  if (!report.plan.length) out.push(`Chưa có kế hoạch thi công tháng ${monthNo(report.month)}`);
  if (!report.planNext.length) out.push(`Chưa có kế hoạch thi công tháng ${monthNo(nextMonth(report.month))}, file sẽ không có trang này`);
  if ([...planShown(report), ...report.planNext].some((item) => !item.photos.length)) out.push("Có công việc kế hoạch chưa có ảnh bản vẽ");
  return out;
}
