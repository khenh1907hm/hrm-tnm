import { monthDays, countOn, withHolidays, taskCovers, type ManpowerArea, type ManpowerChart } from "./manpowerChart";
import { EQUIPMENT_LABEL, MAX_IWP_PHOTOS, MAX_PHOTOS, MAX_TRAINING_PHOTOS, clockText, equipmentOn, newTraining, subjectOf, type EquipmentKind, type MonthlyReport, type PlanItem, type Training } from "./monthlyReport";
import type { Inspection } from "../inspections/types";
import { ITEM_KEYS, ITEM_LABEL, type ItemKey, type ToolCheck, type ToolCheckRow } from "./toolCheck";

/**
 * Folder đã liên kết chứa MỘT bộ file dùng cho mọi tháng. Người dùng sửa thẳng trong các file đó; web so file với bản đã ghi lần trước
 * để biết file nào đã sửa, đưa chỗ sửa vào báo cáo của THÁNG ĐANG CHỌN (tháng khác không đổi), rồi ghi đè cả bộ.
 * Phần này là dữ liệu của từng file và cách so sánh; đọc Excel ở folderSetFiles.ts.
 */
/** Tên cố định của các file trong bộ (nhiều phiếu cùng loại thêm (2), (3)). */
export const SET_FILES = {
  deck: "Bao cao thang.pptx", manpower: "Manpower Chart - Thang nay.xlsx", manpowerNext: "Manpower Chart - Thang sau.xlsx",
  equipment: "Xe nang, gian giao.xlsx", battery: "Thiet bi pin.xlsx", content: "Ke hoach, IWP, ghi chu.xlsx",
  tools: "Tool check.xlsx", training: "Huan luyen BC-04-F07.xlsx", inspection: "Ban Giam doc kiem tra.xlsx",
} as const;
export type SetKind = keyof typeof SET_FILES;
export const MANIFEST = "_tnm-dong-bo.json";

export type SetTask = { name: string; from: number | null; to: number | "end" | null; auto?: boolean };
/** count: số hay gặp nhất trong tháng; days: ngày khác số đó (không có = không biết, của tháng khác). auto: số lấy từ detail. */
export type SetArea = { name: string; count: number; days?: Record<string, number>; tasks: SetTask[]; auto?: boolean };
export type SetEquipment = { label: string; count: number; days?: Record<string, number>; /** null: chưa nhập số tháng sau. */ next: number | null; remark: string };
export type SetBattery = { rows: { name: string; electric: number; battery: number; percent: number | null }[] };
/** Ảnh ghi bằng đường dẫn trong kho; ảnh chỉ có trong file là "new:<mã>" cho tới khi tải lên. Không có trường ảnh = file không ghi ảnh. */
/** workers = null: tháng đó không có mục này. */
export type SetPlan = { area: string; workers: number | null; text: string; photos?: string[]; nextWorkers: number | null; nextText: string; nextPhotos?: string[] };
export type SetProgress = { area: string; text: string; photos?: string[] };
export type SetOther = { iwpNeeded: boolean; iwpNote: string; equipment: string; newEquipment: string; measureNext: string; trainingNext: string; inspectionNext: string; iwpPhotos?: string[] };
export type SetData = { people: SetArea[]; equipment: SetEquipment[]; battery: SetBattery; plan: SetPlan[]; progress?: SetProgress[]; other: SetOther };
export type SetSection = keyof SetData;
export type SetCheck = { date: string; checkedBy: string; rows: { serial: string; subcon: string; result: "OK" | "NG"; note: string; items?: ItemKey[]; photos: Partial<Record<ItemKey, string>> }[] };
/** photos, captions theo 8 khung ảnh của mẫu ("" = trống). */
export type SetTraining = { date: string; topic: string; presenter: string; timeFrom: string; timeTo: string; agenda: string; subjects: string[]; photos: string[]; captions: string[]; people: { name: string; contractor: string; code: string; dob?: string }[] };
/** Phiếu Ban Giám đốc kiểm tra. person: người phụ trách khi khác "Gửi tới". */
export type SetIssue = { location: string; time: string; problem: string; countermeasure: string; target: string; person: string; comment: string; finish: string; photos: { before: string; after: string } };
export type SetInspection = { date: string; reporter: string; attention: string; cc: string; items: SetIssue[] };
export const SECTION_LABEL: Record<SetSection, string> = { people: "Nhân lực", equipment: "Xe nâng, giàn giáo", battery: "Thiết bị pin", plan: "Kế hoạch thi công", progress: "Tiến độ đã làm", other: "IWP, ghi chú" };
export const FILE_SECTIONS: Partial<Record<SetKind, readonly SetSection[]>> = { manpower: ["people"], manpowerNext: ["people"], equipment: ["equipment"], battery: ["battery"], content: ["plan", "progress", "other"] };

/** Các file cùng một phần: dùng file nào. ask: phải hỏi, web không tự đoán. */
export function choosePart(candidates: readonly { name: string; own: boolean; hash: string }[], before: PartChoice | undefined, picked: string | undefined): { use: string | null; ask: boolean } {
  const has = (name: string | undefined) => candidates.some((item) => item.name === name);
  if (picked && has(picked)) return { use: picked, ask: false };
  if (candidates.length < 2) return { use: candidates[0]?.name ?? null, ask: false };
  // File đang dùng sửa thì bình thường; file kia (tự đặt tên) mới có hoặc vừa sửa thì hỏi lại
  if (before && has(before.use) && candidates.every((item) => item.own || item.name === before.use || before.hashes[item.name] === item.hash)) return { use: before.use, ask: false };
  return { use: null, ask: true };
}

/** Bản nhớ của lần ghi trước: dấu nhận dạng (hash), tháng và dữ liệu của từng file. */
export type SetEntry = { kind: SetKind; month: string; hash: string; data?: Partial<SetData>; check?: SetCheck; training?: SetTraining; trainingId?: string; inspection?: SetInspection;
  /** Ảnh đã ghi vào file (để nhận ra ảnh mới, ảnh thay) và dấu của từng ô (để biết ô nào đã sửa). */
  photos?: KnownPhoto[]; print?: Record<string, string> };
export type KnownPhoto = { path: string; hash: string; look: string };
/**
 * read: file người dùng tự đặt tên, web chỉ đọc (dữ liệu lần đọc trước, để biết chỗ mới sửa).
 * done: dấu các file đã cất vào folder "File cu" và đã xử lý xong, không đọc lại.
 * parts: mỗi phần đang dùng file nào, kèm dấu của các file tự đặt tên cùng phần lúc chọn (có file mới hoặc file khác đổi thì hỏi lại).
 */
export type Manifest = { version: 1; files: Record<string, SetEntry>; read?: Record<string, SetEntry>; parts?: Record<string, PartChoice>; done?: string[];
  /** true: phiếu BGĐ trong "File cu" đã được xét (bản cũ của web bỏ qua loại file này). */
  inspections?: boolean };
/** Lựa chọn "không lấy file nào" của một phần. */
export const NO_FILE = "-";
export type PartChoice = { use: string; hashes: Record<string, string> };
export function parseManifest(json: string | null): Manifest {
  try {
    const value = JSON.parse(json ?? "") as Manifest;
    if (value.version === 1 && value.files && typeof value.files === "object") return value;
  } catch { /* chưa có hoặc hỏng: coi như chưa biết gì về các file */ }
  return { version: 1, files: {} };
}

export const lines = (value: string) => value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).join("\n").trim();
export const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
export const same = (value: string) => oneLine(value).toLowerCase();
const lastDay = (month: string) => monthDays(month).length;

/** Số hay gặp nhất và các ngày khác số đó. */
export function commonOf(counts: readonly number[]): { count: number; days: Record<string, number> } {
  const tally = new Map<number, number>();
  for (const value of counts) tally.set(value, (tally.get(value) ?? 0) + 1);
  const count = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
  return { count, days: Object.fromEntries(counts.flatMap((value, index) => value === count ? [] : [[String(index + 1), value]])) };
}

/** chart: đã tính số từ detail (applyDetails). */
export function peopleOf(chart: ManpowerChart | null): SetArea[] {
  if (!chart) return [];
  const days = monthDays(chart.month).map((day) => day.day);
  return withHolidays(chart).areas.filter((area) => area.name.trim()).map((area, _, all) => {
    const source = chart.areas.find((item) => item.id === area.id) ?? all[0]!;
    return {
      name: oneLine(area.name), ...commonOf(days.map((day) => countOn(area, day))), ...(source.auto ? { auto: true } : {}),
      tasks: area.tasks.filter((task) => task.name.trim()).map((task): SetTask => {
        const on = days.filter((day) => taskCovers(task, day));
        const auto = Boolean(source.tasks.find((item) => item.id === task.id)?.on);
        return { name: oneLine(task.name), from: on[0] ?? null, to: on.length ? (on.at(-1) === days.length ? "end" : on.at(-1)!) : null, ...(auto ? { auto } : {}) };
      }),
    };
  });
}
/** Dữ liệu trên web của tháng đang chọn, cùng dạng với dữ liệu đọc từ file. */
export function setFrom(report: MonthlyReport, chart: ManpowerChart | null): SetData {
  const days = monthDays(report.month);
  const left = [...report.planNext];
  const plan: SetPlan[] = report.plan.map((item) => {
    const at = left.findIndex((other) => same(other.area) === same(item.area));
    const next = at >= 0 ? left.splice(at, 1)[0]! : null;
    return { area: oneLine(item.area), workers: item.workers, text: lines(item.text), photos: item.photos, nextWorkers: next?.workers ?? null, nextText: lines(next?.text ?? ""), nextPhotos: next?.photos ?? [] };
  });
  for (const item of left) plan.push({ area: oneLine(item.area), workers: null, text: "", photos: [], nextWorkers: item.workers, nextText: lines(item.text), nextPhotos: item.photos });
  const { notes } = report;
  return {
    people: peopleOf(chart),
    equipment: report.equipment.filter((row) => row.label.trim()).map((row) => ({ label: oneLine(row.label), ...commonOf(days.map((day) => equipmentOn(row, day.day))), next: row.nextCount, remark: oneLine(row.remark) })),
    battery: { rows: report.battery.filter((row) => row.name.trim()).map((row) => ({ name: oneLine(row.name), electric: row.electric, battery: row.battery, percent: row.percent })) },
    plan: plan.filter((row) => row.area || row.text || row.nextText || row.photos?.length || row.nextPhotos?.length),
    progress: report.progress.filter((item) => item.area.trim() || item.text.trim() || item.photos.length).map((item) => ({ area: oneLine(item.area), text: lines(item.text), photos: item.photos })),
    other: { iwpNeeded: report.iwp.needed, iwpNote: lines(report.iwp.note), equipment: lines(notes.equipment), newEquipment: lines(notes.newEquipment), measureNext: lines(notes.measureNext), trainingNext: lines(notes.trainingNext), inspectionNext: lines(notes.inspectionNext), iwpPhotos: report.iwp.photos },
  };
}
/** Tên dụng cụ trùng nhau được đánh số như khi đọc file. */
export function checkOf(check: Pick<ToolCheck, "date" | "checkedBy" | "rows">): SetCheck {
  const names = uniqueSerials(check.rows);
  return { date: check.date, checkedBy: oneLine(check.checkedBy), rows: check.rows.map((row, index) => ({ serial: names[index]!, subcon: oneLine(row.subcon), result: row.result, note: oneLine(row.note), items: row.items, photos: Object.fromEntries(row.items.flatMap((key) => (row.photos[key] ? [[key, row.photos[key]!]] : []))) })).filter((row) => row.serial) };
}
export const DEFAULT_TRAINEE = "THIÊN NHẬT MINH";
/** Câu file tự điền khi web để trống (nội dung, đề mục 1, chú giải = chủ đề) thì coi như trống. */
export function trainingOf(item: Omit<SetTraining, "photos" | "captions"> & { photos: string[]; captions: string[] | Record<string, string> }): SetTraining {
  const topic = lines(item.topic);
  const other = (value: string, ...fallback: string[]) => (fallback.some((text) => text && same(text) === same(value)) ? "" : lines(value));
  const subjects = [0, 1, 2].map((index) => other(item.subjects[index] ?? "", index ? "" : topic));
  const photos = Array.from({ length: MAX_TRAINING_PHOTOS }, (_, index) => item.photos[index] ?? "");
  const { captions } = item;
  return {
    date: item.date, topic, presenter: oneLine(item.presenter), timeFrom: clockText(oneLine(item.timeFrom)), timeTo: clockText(oneLine(item.timeTo)), agenda: other(item.agenda, topic), subjects, photos,
    captions: photos.map((path, index) => (path ? other((Array.isArray(captions) ? captions[index] : captions[path]) ?? "", subjects[subjectOf(index)] || topic, topic) : "")),
    people: item.people.map((person) => ({ name: oneLine(person.name), contractor: oneLine(person.contractor) || DEFAULT_TRAINEE, code: oneLine(person.code), ...(person.dob !== undefined ? { dob: person.dob } : {}) })).filter((person) => person.name),
  };
}
/** Phiếu BGĐ trên web, cùng dạng với phiếu đọc từ file. */
export function inspectionOf(value: Pick<Inspection, "checkDate" | "reporterName" | "attentionName" | "cc" | "items">): SetInspection {
  const attention = oneLine(value.attentionName);
  return {
    date: value.checkDate.slice(0, 10), reporter: oneLine(value.reporterName), attention, cc: oneLine(value.cc),
    items: value.items.map((item) => ({
      location: oneLine(item.location), time: clockText(oneLine(item.foundTime)), problem: lines(item.problem), countermeasure: lines(item.countermeasure), target: item.targetDate ?? "",
      person: same(item.fixedByName) === same(attention) ? "" : oneLine(item.fixedByName), comment: lines(item.comment), finish: item.finishDate ?? "", photos: { before: item.beforePhoto ?? "", after: item.afterPhoto ?? "" },
    })),
  };
}
function uniqueSerials(rows: readonly { serial: string }[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => { const name = oneLine(row.serial); const count = (seen.get(name.toLowerCase()) ?? 0) + 1; seen.set(name.toLowerCase(), count); return count > 1 ? `${name} (${count})` : name; });
}

// ---------- Đưa về tháng đang chọn ----------
/**
 * File được ghi cho tháng khác tháng đang chọn: bỏ số riêng từng ngày (ngày của tháng kia). Bộ file tháng trước thì lấy cột "tháng sau",
 * trừ chỗ người dùng chỉ sửa ở cột "tháng này". Không động tới dữ liệu của tháng kia trên web.
 */
export function moveTo<T extends Partial<SetData>>(data: T, base: Partial<SetData> | undefined, from: string, to: string): T {
  if (from === to) return data;
  const later = to > from;
  const last = lastDay(to), before = lastDay(from);
  const out: Partial<SetData> = { ...data };
  if (data.people) out.people = data.people.map(({ days: _days, ...area }) => { void _days; return { ...area, tasks: area.tasks.map((task) => ({ ...task, from: task.from === null ? null : Math.min(task.from, last), to: typeof task.to === "number" && (task.to >= last || task.to >= before) ? "end" as const : task.to })) }; });
  if (data.equipment) out.equipment = data.equipment.map((row) => {
    const old = base?.equipment?.find((item) => same(item.label) === same(row.label));
    const now = later && !(old && old.count !== row.count && old.next === row.next) ? row.next ?? row.count : row.count;
    return { label: row.label, count: now, next: null, remark: row.remark };
  });
  if (data.plan) {
    const now = (rows: readonly SetPlan[]) => rows.filter((row) => row.workers !== null || row.text).map((row) => ({ area: row.area, workers: row.workers ?? 0, text: row.text, ...(row.photos ? { photos: row.photos } : {}) }));
    const next = (rows: readonly SetPlan[]) => rows.filter((row) => row.nextWorkers !== null || row.nextText).map((row) => ({ area: row.area, workers: row.nextWorkers ?? 0, text: row.nextText, ...(row.nextPhotos ? { photos: row.nextPhotos } : {}) }));
    const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const onlyNow = base?.plan && !equal(now(base.plan), now(data.plan)) && equal(next(base.plan), next(data.plan));
    const rows = later && !onlyNow && next(data.plan).length ? next(data.plan) : now(data.plan);
    out.plan = rows.map((row) => ({ ...row, nextWorkers: null, nextText: "", ...(row.photos ? { nextPhotos: [] } : {}) }));
  }
  // Tiến độ là việc đã làm của riêng tháng đó
  delete out.progress;
  return out as T;
}

// ---------- So sánh từng mục ----------
/** Một mục nhỏ nhất chọn được (số người, ngày của một công việc, một ảnh…). cmp: giá trị để so; raw: dữ liệu để ghép lại. */
export type Cell = { key: string; group: string; part: string; what: string; text: string; cmp: string; raw: unknown; photos?: string[] };
export type Side = { text: string; photos?: string[] };
/** by: sửa ở file, ở web, hay cả hai (hoặc không biết). locked: web tính từ nơi khác, không lấy theo file được. */
export type SyncLine = { key: string; what: string; file: Side | null; web: Side | null; by: "file" | "web" | "both"; locked?: string };

const range = (task: SetTask) => (task.from === null ? "chưa có ngày" : `ngày ${task.from}–${task.to === "end" ? "cuối tháng" : task.to}`);
const byDay = (days: Record<string, number>) => {
  const groups = new Map<number, string[]>();
  for (const [day, count] of Object.entries(days)) groups.set(count, [...(groups.get(count) ?? []), day]);
  return [...groups].map(([count, list]) => `ngày ${list.join(", ")}: ${count}`).join("; ");
};
export const OTHER_FIELDS: readonly { key: Exclude<keyof SetOther, "iwpPhotos">; label: string }[] = [
  { key: "iwpNeeded", label: "Cần làm IWP (Có / Không)" }, { key: "iwpNote", label: "Ghi chú IWP" }, { key: "equipment", label: "Ghi chú xe nâng, giàn giáo" },
  { key: "newEquipment", label: "Thiết bị mới nhập" }, { key: "measureNext", label: "Đo thiết bị điện: hành động tiếp theo" },
  { key: "trainingNext", label: "Huấn luyện: hành động tiếp theo" }, { key: "inspectionNext", label: "Ban Giám đốc kiểm tra: hành động tiếp theo" },
];
const EMPTY_OTHER: SetOther = { iwpNeeded: false, iwpNote: "", equipment: "", newEquipment: "", measureNext: "", trainingNext: "", inspectionNext: "" };

function collector() {
  const cells: Cell[] = [];
  const used = new Map<string, number>();
  /** Tên trùng thì đánh số để không đè lên nhau. */
  const unique = (name: string, scope = "") => { const key = `${scope}|${same(name)}`; const count = (used.get(key) ?? 0) + 1; used.set(key, count); return count > 1 ? `${name} (${count})` : name; };
  const add = (group: string, part: string, what: string, text: string, raw: unknown, photos?: string[]) => { cells.push({ key: `${same(group)}|${same(part)}`, group, part, what, text, cmp: photos ? photos.join("|") : text, raw, ...(photos ? { photos } : {}) }); };
  const photos = (group: string, part: string, what: string, list: string[] | undefined) => { if (list?.length) add(group, part, what, `${list.length} ảnh`, list, list); };
  return { cells, unique, add, photos };
}
export function cellsOf(section: SetSection, data: Partial<SetData>): Cell[] {
  const { cells, unique, add, photos } = collector();
  if (section === "people") for (const area of data.people ?? []) {
    const name = unique(area.name);
    add(name, "count", `${name} · số người`, String(area.count), { name: area.name, count: area.count });
    if (area.days && Object.keys(area.days).length) add(name, "days", `${name} · số người ngày khác`, byDay(area.days), area.days);
    for (const task of area.tasks) { const own = unique(task.name, name); add(name, `task ${own}`, `${name} · ${own}`, range(task), task); }
  }
  if (section === "equipment") for (const row of data.equipment ?? []) {
    const name = unique(row.label);
    add(name, "count", `${name} · số lượng`, String(row.count), { label: row.label, count: row.count });
    if (row.days && Object.keys(row.days).length) add(name, "days", `${name} · số lượng ngày khác`, byDay(row.days), row.days);
    // Bằng số tháng này: file của bản web cũ tự chép sang, coi như chưa nhập
    if (row.next !== null && row.next !== row.count) add(name, "next", `${name} · tháng sau`, String(row.next), row.next);
    if (row.remark) add(name, "remark", `${name} · ghi chú`, row.remark, row.remark);
  }
  if (section === "battery" && data.battery) {
    for (const row of data.battery.rows) { const name = unique(row.name); add(name, "row", name, `điện ${row.electric}, pin ${row.battery}`, { ...row, percent: null }); if (row.percent !== null) add(name, "rate", `${name} · tỷ lệ pin`, `${row.percent}%`, row.percent); }
  }
  if (section === "plan") for (const row of data.plan ?? []) {
    const name = unique(row.area || "(chưa có khu vực)");
    const side = (part: string, label: string, workers: number | null, text: string, list: string[] | undefined) => {
      if (workers === null && !text && !list?.length) return;
      add(name, `${part}workers`, `${name} · ${label}, số người`, String(workers ?? 0), { area: row.area, workers: workers ?? 0 });
      if (text) add(name, `${part}text`, `${name} · ${label}, công việc`, text, text);
      photos(name, `${part}photos`, `${name} · ${label}, ảnh`, list);
    };
    side("", "tháng này", row.workers, row.text, row.photos);
    side("next", "tháng sau", row.nextWorkers, row.nextText, row.nextPhotos);
  }
  if (section === "progress") for (const row of data.progress ?? []) {
    const name = unique(row.area || "(chưa có khu vực)");
    add(name, "text", `${name} · đã làm`, row.text || "(chưa ghi)", { area: row.area, text: row.text });
    photos(name, "photos", `${name} · ảnh đã làm`, row.photos);
  }
  if (section === "other" && data.other) {
    for (const { key, label } of OTHER_FIELDS) {
      const value = data.other[key];
      const text = typeof value === "boolean" ? (value ? "Có" : "Không") : value;
      if (text) add("", key, label, text, value);
    }
    photos("", "iwpPhotos", "Ảnh IWP", data.other.iwpPhotos);
  }
  return cells;
}
/** Ghép các mục đã chọn thành dữ liệu của phần đó. */
export function fromCells(section: SetSection, cells: readonly Cell[]): Partial<SetData> {
  const groups = new Map<string, Map<string, Cell>>();
  for (const cell of cells) { const key = same(cell.group); if (!groups.has(key)) groups.set(key, new Map()); groups.get(key)!.set(cell.part, cell); }
  const all = [...groups.values()];
  const get = <T,>(group: Map<string, Cell>, part: string, none: T): T => (group.has(part) ? group.get(part)!.raw as T : none);
  if (section === "people") return { people: all.filter((group) => group.has("count")).map((group) => ({ ...get(group, "count", { name: "", count: 0 }), days: get(group, "days", {}), tasks: [...group.values()].filter((cell) => cell.part.startsWith("task ")).map((cell) => cell.raw as SetTask) })) };
  if (section === "equipment") return { equipment: all.filter((group) => group.has("count")).map((group) => { const head = get(group, "count", { label: "", count: 0 }); return { ...head, days: get(group, "days", {}), next: get<number | null>(group, "next", null), remark: get(group, "remark", "") }; }) };
  if (section === "battery") return { battery: { rows: all.flatMap((group) => (group.has("row") ? [{ ...group.get("row")!.raw as SetBattery["rows"][number], percent: get<number | null>(group, "rate", null) }] : [])) } };
  if (section === "plan") return { plan: all.map((group): SetPlan => {
    const head = group.get("workers") ?? group.get("nextworkers");
    const side = (part: string) => { const has = group.has(`${part}workers`); return { has, workers: has ? get(group, `${part}workers`, { workers: 0 }).workers : null, text: has ? get(group, `${part}text`, "") : "", photos: has ? get<string[]>(group, `${part}photos`, []) : [] }; };
    const now = side(""), next = side("next");
    return { area: (head?.raw as { area: string } | undefined)?.area ?? "", workers: now.workers, text: now.text, photos: now.photos, nextWorkers: next.workers, nextText: next.text, nextPhotos: next.photos };
  }).filter((row) => row.workers !== null || row.nextWorkers !== null) };
  if (section === "progress") return { progress: all.filter((group) => group.has("text")).map((group) => ({ ...get(group, "text", { area: "", text: "" }), photos: get<string[]>(group, "photos", []) })) };
  const other: SetOther = { ...EMPTY_OTHER, iwpPhotos: [] };
  for (const cell of cells) Object.assign(other, { [cell.part]: cell.raw });
  return { other };
}

/** Tool check: mỗi dụng cụ một mục, mỗi ảnh một mục. */
export function checkCells(check: SetCheck | null | undefined): Cell[] {
  const { cells, add } = collector();
  if (!check) return cells;
  if (check.checkedBy) add("", "by", "Người kiểm tra", check.checkedBy, check.checkedBy);
  for (const { photos, ...row } of check.rows) {
    add(row.serial, "row", row.serial, [row.result, row.subcon, row.note].filter(Boolean).join(", "), row);
    for (const key of ITEM_KEYS) if (photos[key]) add(row.serial, key, `${row.serial} · ảnh ${ITEM_LABEL[key].vi}`, "1 ảnh", photos[key], [photos[key]!]);
  }
  return cells;
}
export function checkFrom(date: string, cells: readonly Cell[]): SetCheck {
  const rows = cells.filter((cell) => cell.part === "row").map((cell) => ({ ...(cell.raw as Omit<SetCheck["rows"][number], "photos">), photos: Object.fromEntries(cells.filter((item) => item.photos && same(item.group) === same(cell.group)).map((item) => [item.part, item.raw as string])) as SetCheck["rows"][number]["photos"] }));
  return { date, checkedBy: String(cells.find((cell) => cell.part === "by")?.raw ?? ""), rows };
}

const dmy = (iso: string) => iso.split("-").reverse().join("/");
export function trainingCells(item: SetTraining | null | undefined): Cell[] {
  const { cells, add } = collector();
  if (!item) return cells;
  const text = (part: string, what: string, value: string) => { if (value) add("", part, what, value, value); };
  if (item.date) add("", "date", "Ngày huấn luyện", dmy(item.date), item.date);
  text("topic", "Chủ đề", item.topic); text("presenter", "Người hướng dẫn", item.presenter);
  text("timeFrom", "Từ giờ", item.timeFrom); text("timeTo", "Đến giờ", item.timeTo); text("agenda", "Nội dung", item.agenda);
  item.subjects.forEach((value, index) => text(`subject ${index}`, `Đề mục ${index + 1}`, value));
  item.photos.forEach((value, index) => { if (value) add("", `photo ${index}`, `Ảnh ${index + 1}`, "1 ảnh", value, [value]); });
  item.captions.forEach((value, index) => text(`caption ${index}`, `Chú giải ảnh ${index + 1}`, value));
  if (item.people.length) add("", "people", "Người dự", `${item.people.length} người: ${item.people.map((person) => person.name).join(", ")}`, item.people);
  if (cells.length) { const last = cells.at(-1)!; if (last.part === "people") last.cmp = item.people.map((person) => `${same(person.name)}/${same(person.contractor)}/${same(person.code)}`).join("|"); }
  return cells;
}
export function trainingFrom(cells: readonly Cell[]): SetTraining {
  const get = (part: string) => String(cells.find((cell) => cell.part === part)?.raw ?? "");
  const list = (part: string, count: number) => Array.from({ length: count }, (_, index) => get(`${part} ${index}`));
  return { date: get("date"), topic: get("topic"), presenter: get("presenter"), timeFrom: get("timeFrom"), timeTo: get("timeTo"), agenda: get("agenda"), subjects: list("subject", 3), photos: list("photo", MAX_TRAINING_PHOTOS), captions: list("caption", MAX_TRAINING_PHOTOS), people: (cells.find((cell) => cell.part === "people")?.raw ?? []) as SetTraining["people"] };
}

const ISSUE_FIELDS: readonly { key: Exclude<keyof SetIssue, "photos">; label: string }[] = [
  { key: "location", label: "vị trí" }, { key: "time", label: "giờ" }, { key: "problem", label: "vấn đề" }, { key: "countermeasure", label: "cách giải quyết" }, { key: "target", label: "hạn xong" },
  { key: "person", label: "người phụ trách" }, { key: "comment", label: "ghi chú sau khi sửa" }, { key: "finish", label: "ngày hoàn thành" },
];
const INSPECTION_HEAD = [["date", "Ngày kiểm tra"], ["reporter", "Người kiểm tra"], ["attention", "Gửi tới"], ["cc", "CC"]] as const;
const isDate = (key: string) => key === "date" || key === "target" || key === "finish";
export function inspectionCells(item: SetInspection | null | undefined): Cell[] {
  const { cells, add } = collector();
  if (!item) return cells;
  for (const [key, label] of INSPECTION_HEAD) if (item[key]) add("", key, label, isDate(key) ? dmy(item[key]) : item[key], item[key]);
  item.items.forEach((issue, index) => {
    const name = `Lỗi ${index + 1}`;
    for (const { key, label } of ISSUE_FIELDS) if (issue[key]) add(name, key, `${name} · ${label}`, isDate(key) ? dmy(issue[key]) : issue[key], issue[key]);
    for (const [side, label] of [["before", "ảnh trước"], ["after", "ảnh sau khi sửa"]] as const) if (issue.photos[side]) add(name, side, `${name} · ${label}`, "1 ảnh", issue.photos[side], [issue.photos[side]]);
  });
  return cells;
}
export function inspectionFrom(cells: readonly Cell[]): SetInspection {
  const get = (group: string, part: string) => String(cells.find((cell) => cell.group === group && cell.part === part)?.raw ?? "");
  const names = [...new Set(cells.map((cell) => cell.group).filter(Boolean))].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4)));
  return {
    date: get("", "date"), reporter: get("", "reporter"), attention: get("", "attention"), cc: get("", "cc"),
    items: names.map((name) => ({ ...Object.fromEntries(ISSUE_FIELDS.map(({ key }) => [key, get(name, key)])) as Omit<SetIssue, "photos">, photos: { before: get(name, "before"), after: get(name, "after") } })),
  };
}
const GENERIC = new Set(["factory", "project", "cong", "trinh", "nha", "may", "xuong", "dept", "company", "ltd", "tnm", "vietnam", "viet", "nam", "phase"]);
const words = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().split(/[^a-z0-9]+/).filter((word) => word.length > 2 && !GENERIC.has(word) && !/^pr20\d\d$/.test(word)); // "Pr2026" đứng trước mã của mọi dự án
/** Tên dự án ghi trong file có phải dự án này không. File không ghi, hoặc chỉ có chữ chung chung, thì không kết luận là khác. */
export function sameProject(text: string, project: { code: string; name: string }): boolean {
  const found = words(text), own = new Set([...words(project.code), ...words(project.name)]);
  return !found.length || !own.size || found.some((word) => own.has(word));
}

/** Mọi chỗ khác nhau. base: bản web ghi vào file lần trước; webLines = false: không nêu chỗ chỉ web đổi (file của tháng khác). */
export function linesOf(web: readonly Cell[], file: readonly Cell[], base: readonly Cell[] | undefined, webLines = true): SyncLine[] {
  const map = (cells: readonly Cell[]) => new Map(cells.map((cell) => [cell.key, cell]));
  const a = map(web), b = map(file), c = base && map(base);
  const side = (cell: Cell | undefined): Side | null => (cell ? { text: cell.text, ...(cell.photos ? { photos: cell.photos } : {}) } : null);
  return [...new Set([...b.keys(), ...a.keys()])].flatMap((key): SyncLine[] => {
    const mine = a.get(key), theirs = b.get(key);
    if ((mine?.cmp ?? "") === (theirs?.cmp ?? "")) return [];
    const old = c?.get(key)?.cmp ?? "";
    const fileChanged = !c || (theirs?.cmp ?? "") !== old, webChanged = !c || (mine?.cmp ?? "") !== old;
    if (!fileChanged && !webLines) return [];
    return [{ key, what: (theirs ?? mine)!.what, file: side(theirs), web: side(mine), by: !fileChanged ? "web" : webChanged ? "both" : "file" }];
  });
}
/** Dữ liệu sau khi chọn: các mục trong `picked` theo file, còn lại theo web. */
export function pickCells(web: readonly Cell[], file: readonly Cell[], picked: ReadonlySet<string>): Cell[] {
  const mine = new Map(web.map((cell) => [cell.key, cell])), theirs = new Map(file.map((cell) => [cell.key, cell]));
  return [...new Set([...theirs.keys(), ...mine.keys()])].flatMap((key) => { const cell = picked.has(key) ? theirs.get(key) : mine.get(key); return cell ? [cell] : []; });
}
/** Phần file không ghi (số riêng từng ngày của tháng khác, cột ảnh của bản cũ) và số lấy từ bảng chi tiết thì theo web. */
export function align(data: Partial<SetData>, web: SetData): Partial<SetData> {
  return {
    ...data,
    ...(data.people ? { people: data.people.map((area): SetArea => {
      const own = web.people.find((item) => same(item.name) === same(area.name));
      if (!own) return area;
      const days = own.auto ? own.days : area.days ?? own.days;
      return { ...area, ...(own.auto ? { count: own.count, auto: true } : {}), ...(days ? { days } : {}), tasks: area.tasks.map((task) => { const mine = own.tasks.find((item) => same(item.name) === same(task.name)); return mine?.auto ? { ...task, from: mine.from, to: mine.to, auto: true } : task; }) };
    }) } : {}),
    ...(data.equipment ? { equipment: data.equipment.map((row) => { const days = row.days ?? web.equipment.find((item) => same(item.label) === same(row.label))?.days; return { ...row, ...(days ? { days } : {}) }; }) } : {}),
    ...(data.plan ? { plan: data.plan.map((row) => { const own = web.plan.find((item) => same(item.area) === same(row.area)); return { ...row, photos: row.photos ?? own?.photos ?? [], nextPhotos: row.nextPhotos ?? own?.nextPhotos ?? [] }; }) } : {}),
    ...(data.progress ? { progress: data.progress.map((row) => ({ ...row, photos: row.photos ?? web.progress?.find((item) => same(item.area) === same(row.area))?.photos ?? [] })) } : {}),
    ...(data.other ? { other: { ...data.other, iwpPhotos: data.other.iwpPhotos ?? web.other.iwpPhotos ?? [] } } : {}),
  };
}
/** Số người, ngày mà web tính từ bảng chi tiết nhưng file đã sửa: chỉ báo cho biết. */
export function lockedLines(web: SetData, file: Partial<SetData>, base: Partial<SetData> | undefined): SyncLine[] {
  const plain = (data: Partial<SetData>) => new Map(cellsOf("people", data).map((cell) => [cell.key, cell]));
  const old = plain(base ?? web), now = plain(file), mine = cellsOf("people", web);
  const auto = (cell: Cell) => { const area = web.people.find((item) => same(item.name) === same(cell.group)); return cell.part.startsWith("task ") ? Boolean((cell.raw as SetTask).auto) : Boolean(area?.auto); };
  return mine.flatMap((cell): SyncLine[] => {
    const theirs = now.get(cell.key);
    if (!auto(cell) || !theirs || theirs.cmp === cell.cmp || theirs.cmp === old.get(cell.key)?.cmp) return [];
    return [{ key: `locked ${cell.key}`, what: cell.what, file: { text: theirs.text }, web: { text: cell.text }, by: "file", locked: "Web tính từ bảng chi tiết, sửa ở tab Manpower Chart" }];
  });
}

// ---------- Đưa vào báo cáo ----------
/** Ghép dòng mới với dòng cũ để giữ ảnh, mã: cùng tên trước; số dòng còn lại bằng nhau thì coi là đổi tên. */
function pair<A, B>(olds: readonly A[], news: readonly B[], oldName: (item: A) => string, newName: (item: B) => string): (A | null)[] {
  const left = new Set(olds.map((_, index) => index));
  const found: (A | null)[] = news.map((item) => { for (const index of left) if (same(oldName(olds[index]!)) === same(newName(item))) { left.delete(index); return olds[index]!; } return null; });
  const rest = [...left];
  if (rest.length === found.filter((item) => item === null).length) return found.map((item) => item ?? olds[rest.shift()!]!);
  return found;
}
const kindOf = (text: string): EquipmentKind => (Object.keys(EQUIPMENT_LABEL) as EquipmentKind[]).find((kind) => same(EQUIPMENT_LABEL[kind]) === same(text)) ?? "other";

/** chart: bảng gốc (số nhập tay); shown: bảng đã tính từ detail. Dòng không đổi giữ nguyên cách nhập trên web. */
export function applySet(data: Partial<SetData>, sections: readonly SetSection[], now: { report: MonthlyReport; chart: ManpowerChart; shown: ManpowerChart }, newId: () => string): { report: MonthlyReport; chart: ManpowerChart } {
  let { report, chart } = now;
  const web = setFrom(report, now.shown);
  const file = align(data, web);
  const wanted = (key: SetSection) => sections.includes(key);
  if (wanted("people") && file.people) {
    const last = lastDay(chart.month);
    const old = pair(chart.areas, file.people, (item) => item.name, (item) => item.name);
    chart = { ...chart, areas: file.people.map((area, index): ManpowerArea => {
      const own = old[index] ?? null;
      const mine = own && web.people.find((item) => same(item.name) === same(own.name));
      const shown = own ? now.shown.areas.find((item) => item.id === own.id) : undefined;
      const tasks = pair(own?.tasks ?? [], area.tasks, (item) => item.name, (item) => item.name);
      const kept = own && (shown?.auto || (mine && mine.count === area.count && byDay(mine.days ?? {}) === byDay(area.days ?? {})));
      return {
        id: own?.id ?? newId(), name: area.name, count: kept ? own.count : area.count, days: kept ? own.days : area.days ?? {},
        tasks: area.tasks.map((task, at) => {
          const item = tasks[at] ?? null;
          const seen = item && mine?.tasks.find((other) => same(other.name) === same(item.name));
          if (item && (shown?.tasks.find((other) => other.id === item.id)?.on || (seen && range(seen) === range(task)))) return { ...item, name: task.name };
          const from = task.from === null ? null : Math.min(task.from, last);
          return { id: item?.id ?? newId(), name: task.name, from, to: from === null ? null : task.to === "end" || task.to === null ? last : Math.max(from, Math.min(task.to, last)) };
        }),
      };
    }) };
  }
  if (wanted("equipment") && file.equipment) {
    const old = pair(report.equipment, file.equipment, (item) => item.label, (item) => item.label);
    report = { ...report, equipment: file.equipment.map((row, index) => ({ id: old[index]?.id ?? newId(), kind: kindOf(row.label), label: row.label, count: row.count, days: row.days ?? {}, remark: row.remark, nextCount: row.next === null || row.next === row.count ? (old[index]?.nextCount === row.count ? row.count : null) : row.next })) };
  }
  if (wanted("battery") && file.battery) {
    const old = pair(report.battery, file.battery.rows, (item) => item.name, (item) => item.name);
    report = { ...report, battery: file.battery.rows.map((row, index) => ({ id: old[index]?.id ?? newId(), ...row })) };
  }
  if (wanted("plan") && file.plan) {
    const build = (items: readonly PlanItem[], rows: { area: string; workers: number; text: string; photos: string[] }[]) => {
      const old = pair(items, rows, (item) => item.area, (item) => item.area);
      return rows.map((row, index): PlanItem => ({ id: old[index]?.id ?? newId(), ...row }));
    };
    const plan = build(report.plan, file.plan.filter((row) => row.workers !== null || row.text).map((row) => ({ area: row.area, workers: row.workers ?? 0, text: row.text, photos: (row.photos ?? []).slice(0, MAX_PHOTOS) })));
    const planNext = build(report.planNext, file.plan.filter((row) => row.nextWorkers !== null || row.nextText).map((row) => ({ area: row.area, workers: row.nextWorkers ?? 0, text: row.nextText, photos: (row.nextPhotos ?? []).slice(0, MAX_PHOTOS) })));
    report = { ...report, plan, planNext };
  }
  if (wanted("progress") && file.progress) {
    const old = pair(report.progress, file.progress, (item) => item.area, (item) => item.area);
    report = { ...report, progress: file.progress.map((row, index) => ({ id: old[index]?.id ?? newId(), area: row.area, text: row.text, photos: (row.photos ?? []).slice(0, MAX_PHOTOS) })) };
  }
  if (wanted("other") && file.other) {
    const { iwpNeeded, iwpNote, iwpPhotos, ...notes } = file.other;
    report = { ...report, iwp: { needed: iwpNeeded, note: iwpNote, photos: (iwpPhotos ?? report.iwp.photos).slice(0, MAX_IWP_PHOTOS) }, notes: { ...report.notes, ...notes } };
  }
  return { report: { ...report, confirmed: null }, chart };
}
/** Dòng Tool check đã chọn → dòng lưu trên web: giữ loại dụng cụ và các mục kiểm tra đã có. */
export function applyCheck(web: ToolCheck | null, picked: SetCheck): ToolCheckRow[] {
  const names = uniqueSerials(web?.rows ?? []);
  return picked.rows.map((row) => {
    const at = names.findIndex((name) => same(name) === same(row.serial));
    const old = at >= 0 ? web!.rows[at]! : null;
    const items = ITEM_KEYS.filter((key) => (old?.items ?? row.items ?? ["outlook"]).includes(key) || row.photos[key]);
    return { serial: old?.serial ?? row.serial, subcon: row.subcon, typeName: old?.typeName ?? "", items, photos: row.photos, result: row.result, note: row.note };
  });
}
/** id: buổi đã có trên web; không có thì thêm buổi mới. Người đã có giữ mã nhân viên. */
export function applyTraining(report: MonthlyReport, id: string | undefined, picked: SetTraining, newId: () => string): MonthlyReport {
  const own = report.trainings.find((item) => item.id === id);
  const old = own ?? newTraining(newId(), picked.date);
  const left = [...old.people];
  const people = picked.people.map((person) => {
    const at = left.findIndex((item) => same(item.name) === same(person.name));
    const known = at >= 0 ? left.splice(at, 1)[0]! : null;
    const contractor = known && !known.contractor && person.contractor === DEFAULT_TRAINEE ? "" : person.contractor;
    return known ? { ...known, contractor, code: person.code || known.code } : { employeeId: null, code: person.code, name: person.name, dob: person.dob ?? "", contractor };
  });
  const next: Training = {
    ...old, date: picked.date || old.date, topic: picked.topic, presenter: picked.presenter, timeFrom: picked.timeFrom, timeTo: picked.timeTo, agenda: picked.agenda, subjects: picked.subjects, people,
    photos: picked.photos.filter(Boolean), captions: Object.fromEntries(picked.photos.flatMap((path, index) => (path && picked.captions[index] ? [[path, picked.captions[index]!]] : []))),
  };
  return { ...report, confirmed: null, trainings: own ? report.trainings.map((item) => (item === own ? next : item)) : [...report.trainings, next] };
}
/** Thay mã ảnh (đường dẫn, "new:…") ở mọi chỗ trong dữ liệu; trả "" thì bỏ ảnh đó. */
export function mapPhotos<T>(value: T, swap: (token: string) => string): T {
  const walk = (item: unknown, inside: boolean): unknown => {
    if (typeof item === "string") return inside && item ? swap(item) : item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, inside));
    if (item && typeof item === "object") return Object.fromEntries(Object.entries(item).map(([key, entry]) => [key, walk(entry, inside || /photos$/i.test(key))]));
    return item;
  };
  return walk(value, false) as T;
}
