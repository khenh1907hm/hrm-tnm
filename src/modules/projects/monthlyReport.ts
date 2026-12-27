/**
 * Báo cáo họp tháng (mẫu "Báo cáo họp tháng Thiên Nhật Minh (T..)" gửi nhà thầu chính, xuất PowerPoint).
 * Mọi số liệu là của đúng tháng báo cáo M. Riêng kế hoạch (nhân sự, xe nâng / giàn giáo, thi công) có thêm tháng M+1 khi người lập
 * đã nhập; không tự chép số tháng này sang tháng sau.
 */
import { addMonths } from "../../lib/dates";
import { countOn, monthDays, type ManpowerChart } from "./manpowerChart";
import { machineRatio, planInMonth, emptyQbbMonth, emptyQbbProfile, parseQbbMonth, parseQbbProfile, toolKey, type QbbMonth, type QbbProfile, type ToolGroup } from "./qbbReport";
import type { ToolCheck, ToolCheckRow } from "./toolCheck";

/** Phần khai một lần của dự án. */
export type MonthlyProfile = {
  coverTitle: string;
  coverSubtitle: string;
  /** Tên viết tắt nhà thầu chính dùng trong câu chữ (vd TVE). */
  clientShort: string;
  scope: string[];
  /** Ảnh mặt bằng tổng quan (đường dẫn trong kho monthly-report-photos). */
  sitePlan: string | null;
  /** Phần khai riêng của Mẫu QBB. */
  qbb: QbbProfile;
};

export type EquipmentKind = "scissorlift" | "mobile" | "scaffold" | "other";
export type EquipmentRow = { id: string; kind: EquipmentKind; label: string; count: number; days: Record<string, number>; remark: string;
  /** Số lượng dự kiến tháng sau (M+1); null = chưa nhập. */
  nextCount: number | null };
/** percent: tỷ lệ pin (%) người lập gõ, không tự tính từ số máy; null = chưa nhập. */
export type BatteryRow = { id: string; name: string; electric: number; battery: number; percent: number | null;
  /** Các cột chỉ có ở bảng của Mẫu QBB. strict: thiết bị cần kiểm soát nghiêm ngặt. */
  type?: string; unit?: string; strict?: boolean; contractor?: string; remark?: string };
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
  iwp: { needed: boolean; note: string; photos: string[] };
  notes: MonthlyNotes;
  /** Người lập xác nhận báo cáo đã đủ, sẵn sàng xuất; sửa bất kỳ mục nào thì bỏ xác nhận. */
  confirmed: { by: string; at: string } | null;
  /** Phần theo tháng riêng của Mẫu QBB. */
  qbb: QbbMonth;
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
/** Danh sách máy trên trang 8 của file mẫu QBB. */
export const QBB_MACHINES = ["Đèn chiếu sáng tạm", "Máy hàn điện", "Máy khoan sắt", "Máy mài cầm tay", "Máy cưa lọng", "Máy khoan bê tông"];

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
  return { coverTitle: "SAFETY COMMITTEE", coverSubtitle: `${project.name.toUpperCase()} PROJECT`, clientShort: "TVE", scope: [], sitePlan: null, qbb: emptyQbbProfile() };
}

export function emptyReport(month: string, newId: () => string, qbb = false): MonthlyReport {
  return {
    month,
    equipment: (["scissorlift", "mobile", "scaffold"] as const).map((kind) => ({ id: newId(), kind, label: EQUIPMENT_LABEL[kind], count: 0, days: {}, remark: "", nextCount: null })),
    battery: (qbb ? QBB_MACHINES : DEFAULT_BATTERY).map((name) => ({ id: newId(), name, electric: 0, battery: 0, percent: null })),
    trainings: [], progress: [], plan: [], planNext: [], iwp: { needed: false, note: "", photos: [] },
    notes: { equipment: "", newEquipment: "", measureNext: "", trainingNext: "", inspectionNext: "" },
    confirmed: null, qbb: emptyQbbMonth(newId),
  };
}

/**
 * Dữ liệu lấy được từ bản gần nhất (chỉ khi người dùng bấm nút): xe nâng / giàn giáo (số dự kiến tháng sau của bản trước, bỏ số sửa riêng từng ngày), thiết bị pin,
 * kế hoạch kèm ảnh (kế hoạch tháng sau của bản trước; không có thì kế hoạch của bản trước), IWP, ghi chú.
 * Không chép việc đã làm trong tháng: huấn luyện, tiến độ, thiết bị mới nhập.
 */
export function reportFromPrevious(month: string, previous: MonthlyReport, newId: () => string): MonthlyReport {
  const base = emptyReport(month, newId);
  return {
    ...base,
    equipment: previous.equipment.map((row) => ({ ...row, id: newId(), count: row.nextCount ?? row.count, nextCount: null, days: {} })),
    battery: previous.battery.map((row) => ({ ...row, id: newId() })),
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
    qbb: parseQbbProfile(raw.qbb),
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
    battery: Array.isArray(raw.battery) ? list(raw.battery).map((row) => ({ id: text(row.id, 60) || newId(), name: text(row.name, 200), electric: whole(row.electric), battery: whole(row.battery), percent: percentOf(row.percent), ...machineExtra(row) })) : base.battery,
    trainings: list(raw.trainings).map((row) => ({ id: text(row.id, 60) || newId(), date: text(row.date, 10), topic: text(row.topic, 500), attendees: whole(row.attendees), photos: photos(row.photos, MAX_TRAINING_PHOTOS),
      presenter: text(row.presenter, 200), timeFrom: clockText(text(row.timeFrom, 8)), timeTo: clockText(text(row.timeTo, 8)), agenda: text(row.agenda),
      subjects: [0, 1, 2].map((index) => text(Array.isArray(row.subjects) ? row.subjects[index] : "", 200)),
      captions: Object.fromEntries(Object.entries((row.captions && typeof row.captions === "object" ? row.captions : {}) as Record<string, unknown>).filter((entry): entry is [string, string] => typeof entry[1] === "string").map(([path, value]) => [path, value.slice(0, 300)])),
      people: list(row.people).map((person) => ({ employeeId: text(person.employeeId, 60) || null, code: text(person.code, 40), name: text(person.name, 120), dob: text(person.dob, 10), contractor: text(person.contractor, 120) })).slice(0, 70),
    })),
    progress: list(raw.progress).map((row) => ({ id: text(row.id, 60) || newId(), area: text(row.area, 200), text: text(row.text), photos: photos(row.photos) })),
    plan: planOf(raw.plan, newId),
    planNext: planOf(raw.planNext, newId),
    iwp: { needed: iwp.needed === true, note: text(iwp.note, 1000), photos: photos(iwp.photos, MAX_IWP_PHOTOS) },
    notes: { equipment: text(notes.equipment), newEquipment: text(notes.newEquipment), measureNext: text(notes.measureNext), trainingNext: text(notes.trainingNext), inspectionNext: text(notes.inspectionNext) },
    confirmed: confirmedOf(raw.confirmed),
    qbb: parseQbbMonth(raw.qbb, newId),
  };
}

/** Các cột thêm của bảng thiết bị pin Mẫu QBB; không có thì không ghi khóa. */
function machineExtra(row: Record<string, unknown>): Partial<BatteryRow> {
  const type = text(row.type, 80), unit = text(row.unit, 30), contractor = text(row.contractor, 80), remark = text(row.remark, 200);
  return { ...(type ? { type } : {}), ...(unit ? { unit } : {}), ...(row.strict === true ? { strict: true } : {}), ...(contractor ? { contractor } : {}), ...(remark ? { remark } : {}) };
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
export type InputPart = "profile" | "equipment" | "battery" | "training" | "progress" | "plan" | "staff" | "requirements" | "visit";
export function partsDone(report: MonthlyReport | null, profile: MonthlyProfile | null, profileSaved: boolean): Record<InputPart, boolean> {
  return {
    profile: Boolean(profile && profileSaved && profile.scope.length),
    equipment: Boolean(report?.equipment.some((row) => row.count > 0 || Object.values(row.days).some((n) => n > 0))),
    battery: Boolean(report?.battery.some((row) => row.percent !== null || row.electric + row.battery > 0)),
    training: Boolean(report?.trainings.length),
    progress: Boolean(report?.progress.some((item) => item.text.trim())),
    plan: Boolean(report && (report.planNext.some((item) => item.text.trim() || item.area.trim()) || report.iwp.photos.length || report.iwp.note.trim())),
    staff: Boolean(profile && profileSaved && profile.qbb.staff.roles.some((role) => role.plan !== null || Object.keys(role.months).length)),
    requirements: Boolean(report?.qbb.requirements.some((row) => row.actual !== null || row.next !== null)),
    visit: Boolean(report?.qbb.visitPhotos.length),
  };
}

const lacking = <T,>(items: readonly T[], unit: string, what: string, bad: (item: T) => boolean) => { const n = items.filter(bad).length; return n ? [`${n} ${unit} chưa có ${what}`] : []; };
/** Việc đã làm suy từ kế hoạch đã đặt cho chính tháng đó (khi chưa có Manpower Chart). */
export const progressFromPlan = (items: readonly PlanItem[], newId: () => string): ProgressItem[] => items.filter((item) => item.area.trim()).map((item) => ({
  id: newId(), area: item.area.trim(), photos: [],
  text: item.text.split("\n").map((line) => line.replace(/^\s*-\s*/, "").trim()).filter(Boolean).map((line) => (/^đã /i.test(line) ? `- ${line}` : `- Đã ${line.charAt(0).toLowerCase()}${line.slice(1)}`)).join("\n"),
}));
/** Chỗ còn trống trong các công việc kế hoạch. */
export const planMissing = (items: readonly PlanItem[]) => [
  ...lacking(items, "công việc", "tên khu vực", (item) => !item.area.trim()), ...lacking(items, "công việc", "nội dung", (item) => !item.text.trim()),
  ...lacking(items, "công việc", "số người", (item) => !item.workers), ...lacking(items, "công việc", "ảnh", (item) => !item.photos.length),
];
export const iwpMissing = (iwp: MonthlyReport["iwp"]) => (iwp.needed && !iwp.photos.length ? ["IWP chưa có ảnh"] : []);
/** Mẫu QBB: vị trí có kế hoạch tháng báo cáo nhưng chưa nhập số người thực tế. */
const rolesWithoutActual = (report: MonthlyReport, profile: MonthlyProfile | null) => (profile?.qbb.staff.roles ?? []).filter((role) => role.name.trim() && planInMonth(role, report.month) && role.actual[report.month] === undefined);
/** Trường còn trống của từng phần đã nhập: tab hiện vàng và ghi rõ thiếu gì (chỉ nhắc, vẫn lưu và xuất được). */
export function partsMissing(report: MonthlyReport | null, profile: MonthlyProfile | null): Record<InputPart, string[]> {
  const trainings = report?.trainings ?? [], progress = report?.progress ?? [];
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
      ...(report.planNext.length ? planMissing(report.planNext) : [`chưa có kế hoạch tháng ${monthNo(nextMonth(report.month))}`]), ...iwpMissing(report.iwp),
    ] : [],
    staff: [
      ...lacking(profile?.qbb.staff.roles ?? [], "vị trí", "số người", (role) => role.plan === null && !Object.keys(role.months).length),
      ...(report ? lacking(rolesWithoutActual(report, profile), "vị trí", `số thực tế tháng ${monthNo(report.month)}`, () => true) : []),
    ],
    requirements: report ? [
      ...lacking(report.qbb.requirements, "yêu cầu", `% thực tế tháng ${monthNo(report.month)}`, (row) => row.actual === null),
      ...lacking(report.qbb.requirements, "yêu cầu", `% kế hoạch tháng ${monthNo(nextMonth(report.month))}`, (row) => row.next === null),
    ] : [],
    visit: [],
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
 * Tự điền việc đã làm từ Manpower Chart của chính tháng báo cáo khi mục còn trống; mục đã nhập thì giữ nguyên.
 * Dữ liệu của tháng khác không bao giờ tự điền: phải có người bấm nút. filled = có điền thêm (cần lưu).
 */
export function fillFromManpower(report: MonthlyReport, current: ManpowerChart | null, newId: () => string): { report: MonthlyReport; filled: boolean } {
  const progress = blank(report.progress) && current ? progressFromManpower(current, newId) : [];
  return progress.length ? { report: { ...report, confirmed: null, progress }, filled: true } : { report, filled: false };
}

/** Người dùng bấm "Lấy dữ liệu tháng …": điền các phần còn trống từ báo cáo tháng trước, phần đã nhập giữ nguyên. parts: xe nâng, pin có lấy. */
export function takePrevious(report: MonthlyReport, previous: MonthlyReport, newId: () => string): { report: MonthlyReport; parts: string[] } {
  const from = reportFromPrevious(report.month, previous, newId);
  const noEquipment = (rows: readonly EquipmentRow[]) => rows.every((row) => !row.count && !row.nextCount && !row.remark.trim() && !Object.keys(row.days).length);
  const noBattery = (rows: readonly BatteryRow[]) => rows.every((row) => row.percent === null && !row.electric && !row.battery);
  const equipment = noEquipment(report.equipment) && !noEquipment(from.equipment), battery = noBattery(report.battery) && !noBattery(from.battery);
  // Bảng đáp ứng yêu cầu của Mẫu QBB: lấy danh sách và % kế hoạch, % thực tế phải nhập mới
  const filled = (value: MonthlyReport) => value.qbb.requirements.some((row) => row.actual !== null || row.next !== null);
  const requirements = !filled(report) && filled(previous);
  const iwp = !report.iwp.needed && !report.iwp.note.trim() && !report.iwp.photos.length;
  const notes = Object.fromEntries(Object.entries(report.notes).map(([key, value]) => [key, value.trim() ? value : from.notes[key as keyof MonthlyNotes]])) as MonthlyNotes;
  return {
    report: { ...report, confirmed: null, notes, ...(equipment ? { equipment: from.equipment } : {}), ...(battery ? { battery: from.battery } : {}), ...(blank(report.plan) ? { plan: from.plan } : {}), ...(iwp ? { iwp: from.iwp } : {}),
      ...(requirements ? { qbb: { ...report.qbb, requirements: previous.qbb.requirements.map((row) => ({ ...row, id: newId(), actual: null })) } } : {}) },
    parts: [...(equipment ? ["xe nâng, giàn giáo"] : []), ...(battery ? ["thiết bị pin"] : []), ...(requirements ? ["bảng đáp ứng yêu cầu"] : [])],
  };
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

/** Thiết bị đã đo trong tháng, chia cũ / mới (Mẫu QBB): mới = lần đầu có trong Báo cáo thiết bị, trừ thiết bị người lập đã đổi nhóm. */
export function splitTools(checks: readonly ToolCheck[], month: string, own: Record<string, ToolGroup>): Record<ToolGroup, { check: ToolCheck; row: ToolCheckRow }[]> {
  const fresh = new Set(newToolsIn(checks, month).map(toolKey));
  const out: Record<ToolGroup, { check: ToolCheck; row: ToolCheckRow }[]> = { old: [], new: [] };
  for (const check of checks.filter((item) => item.date.slice(0, 7) === month).sort((a, b) => a.date.localeCompare(b.date))) {
    for (const row of check.rows) out[own[toolKey(row.serial)] ?? (fresh.has(toolKey(row.serial)) ? "new" : "old")].push({ check, row });
  }
  return out;
}

/** Thiết bị web tính là mới chỉ vì tên chưa từng có, người lập chưa xác nhận (đổi tên thiết bị cũ cũng rơi vào đây). */
export const unconfirmedNew = (checks: readonly ToolCheck[], month: string, own: Record<string, ToolGroup>): string[] => newToolsIn(checks, month).filter((serial) => !own[toolKey(serial)]);
/** Tên các thiết bị đã đo ở những tháng trước, mỗi tên một lần, tháng gần nhất trước. */
export const olderTools = (checks: readonly ToolCheck[], month: string): string[] => [...new Map([...checks].filter((check) => check.date.slice(0, 7) < month).sort((a, b) => b.date.localeCompare(a.date)).flatMap((check) => check.rows.filter((row) => row.serial.trim()).map((row) => [toolKey(row.serial), row.serial.trim()] as const)).reverse()).values()].reverse();
/** Thiết bị cũ có tên gần giống ("KHOAN PIN-1" và "Máy khoan pin 01"), để nhắc người lập; null: không có. */
export function similarTool(serial: string, older: readonly string[]): string | null {
  const words = (value: string) => new Set(value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().split(/[^a-z0-9]+/).map((word) => word.replace(/^0+(?=\d)/, "")).filter((word) => word && word !== "may"));
  // "pin", "điện", số thứ tự không nói lên loại máy: đèn pin 1 không giống khoan pin 1
  const kind = (all: Set<string>) => new Set([...all].filter((word) => /[a-z]/.test(word) && !["pin", "dien", "cam", "tay", "dung"].includes(word)));
  const share = (a: Set<string>, b: Set<string>) => [...a].filter((word) => b.has(word)).length / Math.max(1, new Set([...a, ...b]).size);
  const own = words(serial);
  let best: string | null = null, top = 0;
  for (const name of older) {
    const other = words(name), score = share(own, other);
    if (share(kind(own), kind(other)) >= 0.6 && score > top) { best = name; top = score; }
  }
  return best;
}

/** Những phần còn thiếu trước khi xuất PowerPoint (chỉ nhắc, vẫn xuất được). more: dữ liệu nằm ngoài báo cáo tháng. */
export function qbbWarnings(report: MonthlyReport, profile: MonthlyProfile, more?: { orgChart: boolean; tools: number; unconfirmed: number }): string[] {
  const m = monthNo(report.month), n = monthNo(nextMonth(report.month)), { roles } = profile.qbb.staff;
  const planned = roles.some((role) => role.plan !== null || Object.keys(role.months).length), noActual = rolesWithoutActual(report, profile);
  const rows = report.qbb.requirements, empty = (key: "actual" | "next") => rows.filter((row) => row[key] === null).length;
  return [
    ...(profile.qbb.mainImage ? [] : ["Bìa: chưa có Main Image"]), ...(profile.qbb.productImage ? [] : ["Bìa: chưa có ảnh Product"]),
    ...(report.qbb.meeting.date ? [] : ["Bìa: chưa có ngày họp"]),
    ...(report.planNext.some((item) => !item.photos.length) ? ["Có khu vực ở phần Tiến độ chưa có ảnh bản vẽ"] : []),
    ...(more && !more.orgChart ? ["2. Sơ đồ tổ chức: chưa lưu ở mục Sơ đồ & thành viên"] : []),
    ...(!planned ? ["3. Nhân sự: chưa nhập số người"] : noActual.length ? [`3. Nhân sự: chưa có số thực tế tháng ${m} của ${noActual.map((role) => role.name.trim()).join(", ")}`] : []),
    ...(blank(report.planNext) ? [`4. Tiến độ: chưa có kế hoạch tháng ${n}`] : []),
    ...(empty("actual") ? [`5. Đáp ứng yêu cầu: ${empty("actual")}/${rows.length} dòng chưa có % thực tế tháng ${m}`] : []),
    ...(empty("next") ? [`5. Đáp ứng yêu cầu: ${empty("next")}/${rows.length} dòng chưa có % kế hoạch tháng ${n}`] : []),
    ...(report.qbb.visitPhotos.length ? [] : ["6. BGĐ đi check: chưa có ảnh"]),
    ...(more && !more.tools ? [`7. Chưa có phiếu đo thiết bị điện tháng ${m}`] : []),
    ...(more?.unconfirmed ? [`7. ${more.unconfirmed} thiết bị đang tính là mới nhưng chưa được xác nhận`] : []),
    ...(machineRatio(report.battery) === null ? ["8. Thiết bị pin: chưa nhập số máy"] : []),
    ...(report.trainings.length ? [] : [`8. Huấn luyện: chưa có buổi nào trong tháng ${m}`]),
  ];
}
export function reportWarnings(report: MonthlyReport, profile: MonthlyProfile): string[] {
  const out: string[] = [];
  if (!profile.scope.length) out.push("Tổng quan dự án: chưa có phạm vi công việc");
  if (!profile.sitePlan) out.push("Tổng quan dự án: chưa có ảnh mặt bằng");
  if (overallRatio(report) === null) out.push("Chưa nhập tỷ lệ pin của thiết bị cầm tay nào");
  if (blank(report.progress)) out.push(`Chưa có công việc đã thực hiện tháng ${monthNo(report.month)}`);
  else if (report.progress.some((item) => !item.photos.length)) out.push("Có công việc đã thực hiện chưa có ảnh");
  if (!report.planNext.length) out.push(`Chưa có kế hoạch thi công tháng ${monthNo(nextMonth(report.month))}, file sẽ không có trang này`);
  if (report.planNext.some((item) => !item.photos.length)) out.push("Có công việc kế hoạch chưa có ảnh bản vẽ");
  return out;
}
