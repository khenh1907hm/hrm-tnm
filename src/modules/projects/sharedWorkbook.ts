import ExcelJS from "exceljs";
import { countOn, monthDays, type ManpowerArea, type ManpowerChart } from "./manpowerChart";
import { EQUIPMENT_LABEL, type EquipmentKind, type MonthlyProfile, type MonthlyReport, type PlanItem } from "./monthlyReport";

/**
 * File Excel dữ liệu DÙNG CHUNG cho mọi tháng, nằm trong folder đã liên kết. File ghi tháng dữ liệu và (sheet ẩn) bản dữ liệu của lần
 * cập nhật gần nhất, nhờ đó biết từng phần được sửa trong Excel, trên web hay cả hai. Mở tháng sau thì số "tháng sau" thành số tháng này.
 * Ảnh, huấn luyện, tiến độ, đo thiết bị, kiểm tra công trường không nằm trong file (nhập trên web).
 */
/** to = "end": đến cuối tháng (tháng nào cũng đúng). auto: số lấy từ detail của Manpower Chart, không sửa bằng Excel. */
export type SharedTask = { name: string; from: number | null; to: number | "end" | null; auto?: boolean };
export type SharedArea = { name: string; count: number; tasks: SharedTask[]; auto?: boolean };
export type SharedEquipment = { label: string; count: number; next: number | null; remark: string };
export type SharedBattery = { name: string; electric: number; battery: number; percent: number | null };
/** workers, text = null: tháng đó không có mục này. */
export type SharedPlan = { area: string; workers: number | null; text: string; nextWorkers: number | null; nextText: string };
export type SharedOther = { scope: string; batteryPercent: number | null; iwpNeeded: boolean; iwpNote: string; equipment: string; measureNext: string; trainingNext: string; inspectionNext: string };
export type SharedData = { people: SharedArea[]; equipment: SharedEquipment[]; battery: SharedBattery[]; plan: SharedPlan[]; other: SharedOther };
export type SharedSection = keyof SharedData;
export type SharedFile = { month: string; data: Partial<SharedData>; base: SharedData | null };

export const SHARED_SECTIONS: readonly { key: SharedSection; sheet: string; label: string }[] = [
  { key: "people", sheet: "Nhan luc", label: "Nhân lực (Manpower Chart)" },
  { key: "equipment", sheet: "Xe nang, gian giao", label: "Xe nâng, giàn giáo" },
  { key: "battery", sheet: "Thiet bi pin", label: "Thiết bị pin" },
  { key: "plan", sheet: "Ke hoach", label: "Kế hoạch thi công" },
  { key: "other", sheet: "Noi dung khac", label: "Phạm vi công việc, IWP, ghi chú" },
];
const GUIDE = "Huong dan";
const MEMORY = "_tnm";
const FIRST = 4;
export const sharedFileName = (code: string) => `Du lieu dung chung - ${code.replace(/[\\/:*?"<>|]+/g, "-").trim()}.xlsx`;

const lines = (value: string) => value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).join("\n").trim();
const same = (value: string) => value.trim().replace(/\s+/g, " ").toLowerCase();
const lastDay = (month: string) => monthDays(month).length;

/** Dữ liệu trên web của một tháng. chart: bảng đã tính số từ detail (applyDetails). */
export function sharedFrom(report: MonthlyReport, profile: MonthlyProfile, chart: ManpowerChart | null): SharedData {
  const last = lastDay(report.month);
  const left = [...report.planNext];
  const plan: SharedPlan[] = report.plan.map((item) => {
    const at = left.findIndex((other) => same(other.area) === same(item.area));
    const next = at >= 0 ? left.splice(at, 1)[0]! : null;
    return { area: item.area.trim(), workers: item.workers, text: lines(item.text), nextWorkers: next?.workers ?? null, nextText: lines(next?.text ?? "") };
  });
  for (const item of left) plan.push({ area: item.area.trim(), workers: null, text: "", nextWorkers: item.workers, nextText: lines(item.text) });
  return {
    people: (chart?.areas ?? []).filter((area) => area.name.trim()).map((area) => ({
      name: area.name.trim(), count: area.auto ? Math.max(0, ...monthDays(report.month).map((day) => countOn(area, day.day))) : area.count, ...(area.auto ? { auto: true } : {}),
      tasks: area.tasks.filter((task) => task.name.trim()).map((task) => ({ name: task.name.trim(), from: task.from, to: task.to === last ? "end" as const : task.to, ...(task.on ? { auto: true } : {}) })),
    })),
    equipment: report.equipment.filter((row) => row.label.trim()).map((row) => ({ label: row.label.trim(), count: row.count, next: row.nextCount, remark: row.remark.trim() })),
    battery: report.battery.filter((row) => row.name.trim()).map((row) => ({ name: row.name.trim(), electric: row.electric, battery: row.battery, percent: row.percent })),
    plan: plan.filter((row) => row.area || row.text || row.nextText),
    other: {
      scope: lines(profile.scope.join("\n")), batteryPercent: report.batteryPercent, iwpNeeded: report.iwp.needed, iwpNote: lines(report.iwp.note), equipment: lines(report.notes.equipment),
      measureNext: lines(report.notes.measureNext), trainingNext: lines(report.notes.trainingNext), inspectionNext: lines(report.notes.inspectionNext),
    },
  };
}

/** Sang tháng mới: số và kế hoạch "tháng sau" thành của tháng này; kế hoạch tháng sau chưa có thì như tháng này. */
export function rollShared<T extends Partial<SharedData>>(data: T): T {
  return {
    ...data,
    ...(data.equipment ? { equipment: data.equipment.map((row) => ({ ...row, count: row.next ?? row.count, next: null })) } : {}),
    ...(data.plan ? { plan: rollPlan(data.plan) } : {}),
  };
}
function rollPlan(rows: readonly SharedPlan[]): SharedPlan[] {
  const next = rows.filter((row) => row.nextWorkers !== null || row.nextText);
  const now = next.length ? next.map((row) => ({ area: row.area, workers: row.nextWorkers ?? 0, text: row.nextText })) : rows.map((row) => ({ area: row.area, workers: row.workers ?? 0, text: row.text }));
  return now.map((row) => ({ ...row, nextWorkers: row.workers, nextText: row.text }));
}

// ---------- So sánh ----------
const show = (value: number | string | null) => (value === null || value === "" ? "" : String(value));
const range = (task: SharedTask) => (task.from === null ? "" : `ngày ${task.from}–${task.to === "end" ? "cuối tháng" : task.to}`);
/** Một phần dữ liệu thành các dòng "tên → giá trị". */
function flatten(section: SharedSection, data: Partial<SharedData>): Map<string, string> {
  const out = new Map<string, string>();
  const names = new Map<string, number>();
  const unique = (name: string) => { const count = (names.get(same(name)) ?? 0) + 1; names.set(same(name), count); return count > 1 ? `${name} (${count})` : name; };
  if (section === "people") for (const area of data.people ?? []) {
    const name = unique(area.name);
    out.set(`${name} · số người`, String(area.count));
    for (const task of area.tasks) out.set(`${unique(`${name} · ${task.name}`)}`, range(task) || "chưa chọn ngày");
  }
  if (section === "equipment") for (const row of data.equipment ?? []) {
    const name = unique(row.label);
    out.set(`${name} · số lượng`, String(row.count));
    if (row.next !== null) out.set(`${name} · tháng sau`, String(row.next));
    if (row.remark) out.set(`${name} · ghi chú`, row.remark);
  }
  if (section === "battery") for (const row of data.battery ?? []) {
    out.set(unique(row.name), `điện ${row.electric}, pin ${row.battery}${row.percent === null ? "" : `, ${row.percent}%`}`);
  }
  if (section === "plan") for (const row of data.plan ?? []) {
    const name = unique(row.area || "(chưa có khu vực)");
    if (row.workers !== null || row.text) { out.set(`${name} · tháng này, số người`, show(row.workers ?? 0)); if (row.text) out.set(`${name} · tháng này, nội dung`, row.text); }
    if (row.nextWorkers !== null || row.nextText) { out.set(`${name} · tháng sau, số người`, show(row.nextWorkers ?? 0)); if (row.nextText) out.set(`${name} · tháng sau, nội dung`, row.nextText); }
  }
  if (section === "other" && data.other) for (const field of OTHER) {
    const value = field.kind === "yes" ? (data.other[field.key] ? "Có" : "Không") : show(data.other[field.key] as string | number | null);
    if (value) out.set(field.label, value);
  }
  return out;
}
export type SharedLine = { what: string; web: string; excel: string };
/** excel / web: chỉ bên đó sửa từ lần cập nhật trước; both: hai bên cùng sửa, hoặc không biết. */
export type SharedDiff = { section: SharedSection; label: string; lines: SharedLine[]; changed: "excel" | "web" | "both" };

function linesOf(section: SharedSection, a: Partial<SharedData>, b: Partial<SharedData>): SharedLine[] {
  const web = flatten(section, a), excel = flatten(section, b);
  // Tên so không phân biệt hoa thường
  const keys = new Map<string, string>();
  for (const key of [...excel.keys(), ...web.keys()]) if (!keys.has(same(key))) keys.set(same(key), key);
  const pick = (map: Map<string, string>, key: string) => map.get(key) ?? [...map].find(([name]) => same(name) === same(key))?.[1] ?? "";
  return [...keys.values()].map((what) => ({ what, web: pick(web, what), excel: pick(excel, what) })).filter((line) => line.web !== line.excel);
}
/** Số lấy từ detail thì theo web, không tính là khác nhau. */
function withAuto<T extends Partial<SharedData>>(data: T, web: SharedData): T {
  if (!data.people) return data;
  return { ...data, people: data.people.map((area) => {
    const own = web.people.find((item) => same(item.name) === same(area.name));
    if (!own) return area;
    return { ...area, ...(own.auto ? { count: own.count, auto: true } : {}), tasks: area.tasks.map((task) => { const mine = own.tasks.find((item) => same(item.name) === same(task.name)); return mine?.auto ? { ...task, from: mine.from, to: mine.to, auto: true } : task; }) };
  }) };
}
export function diffShared(web: SharedData, file: SharedFile): SharedDiff[] {
  const excel = withAuto(file.data, web);
  const base = file.base ? withAuto(file.base, web) : null;
  return SHARED_SECTIONS.flatMap(({ key, label }) => {
    if (!excel[key]) return [];
    const found = linesOf(key, web, excel);
    if (!found.length) return [];
    const webSame = base && !linesOf(key, web, base).length;
    const excelSame = base && !linesOf(key, base, excel).length;
    return [{ section: key, label, lines: found, changed: webSame ? "excel" as const : excelSame ? "web" as const : "both" as const }];
  });
}

/** File của tháng trước thì chuyển sang tháng đang mở; file của tháng sau tháng đang mở thì báo lỗi. */
export function sharedForMonth(file: SharedFile, month: string): { file: SharedFile; rolled: boolean } {
  if (file.month > month) throw new Error(`File Excel đang dùng cho tháng ${label(file.month)}. Mở tháng đó để cập nhật, hoặc sửa ô "Tháng dữ liệu" trong sheet ${GUIDE}.`);
  if (file.month === month) return { file, rolled: false };
  return { file: { month, data: rollShared(file.data), base: file.base ? rollShared(file.base) : null }, rolled: true };
}
const label = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;

// ---------- Đưa dữ liệu Excel vào báo cáo ----------
/** Ghép dòng mới với dòng cũ để giữ ảnh, số riêng từng ngày: cùng tên trước; số dòng còn lại bằng nhau thì coi là đổi tên. */
function pair<A, B>(olds: readonly A[], news: readonly B[], oldName: (item: A) => string, newName: (item: B) => string): (A | null)[] {
  const left = new Set(olds.map((_, index) => index));
  const found: (A | null)[] = news.map((item) => { for (const index of left) if (same(oldName(olds[index]!)) === same(newName(item))) { left.delete(index); return olds[index]!; } return null; });
  const rest = [...left];
  if (rest.length === found.filter((item) => item === null).length) return found.map((item) => item ?? olds[rest.shift()!]!);
  return found;
}
const kindOf = (text: string): EquipmentKind => (Object.keys(EQUIPMENT_LABEL) as EquipmentKind[]).find((kind) => same(EQUIPMENT_LABEL[kind]) === same(text)) ?? "other";

/** chart: bảng gốc (số nhập tay); shown: bảng đã tính từ detail, cùng thứ tự khu vực. */
export function applyShared(data: Partial<SharedData>, sections: readonly SharedSection[], now: { report: MonthlyReport; profile: MonthlyProfile; chart: ManpowerChart; shown: ManpowerChart }, newId: () => string): { report: MonthlyReport; profile: MonthlyProfile; chart: ManpowerChart } {
  let { report, profile, chart } = now;
  const wanted = (key: SharedSection) => sections.includes(key);
  if (wanted("people") && data.people) {
    const last = lastDay(chart.month);
    const old = pair(chart.areas, data.people, (item) => item.name, (item) => item.name);
    chart = { ...chart, areas: data.people.map((area, index): ManpowerArea => {
      const own = old[index] ?? null;
      const shown = own ? now.shown.areas.find((item) => item.id === own.id) : undefined;
      const tasks = pair(own?.tasks ?? [], area.tasks, (item) => item.name, (item) => item.name);
      return {
        id: own?.id ?? newId(), name: area.name, count: shown?.auto ? own!.count : area.count, days: own?.days ?? {},
        tasks: area.tasks.map((task, at) => {
          const mine = tasks[at] ?? null;
          if (mine && shown?.tasks.find((item) => item.id === mine.id)?.on) return { ...mine, name: task.name };
          const from = task.from === null ? null : Math.min(task.from, last);
          return { id: mine?.id ?? newId(), name: task.name, from, to: from === null ? null : task.to === "end" || task.to === null ? last : Math.max(from, Math.min(task.to, last)) };
        }),
      };
    }) };
  }
  if (wanted("equipment") && data.equipment) {
    const old = pair(report.equipment, data.equipment, (item) => item.label, (item) => item.label);
    report = { ...report, equipment: data.equipment.map((row, index) => ({ id: old[index]?.id ?? newId(), kind: kindOf(row.label), label: row.label, count: row.count, days: old[index]?.days ?? {}, remark: row.remark, nextCount: row.next })) };
  }
  if (wanted("battery") && data.battery) {
    const old = pair(report.battery, data.battery, (item) => item.name, (item) => item.name);
    report = { ...report, battery: data.battery.map((row, index) => ({ id: old[index]?.id ?? newId(), ...row })) };
  }
  if (wanted("plan") && data.plan) {
    const build = (items: readonly PlanItem[], rows: { area: string; workers: number; text: string }[]) => {
      const old = pair(items, rows, (item) => item.area, (item) => item.area);
      return rows.map((row, index): PlanItem => ({ id: old[index]?.id ?? newId(), ...row, photos: old[index]?.photos ?? [] }));
    };
    const plan = build(report.plan, data.plan.filter((row) => row.workers !== null || row.text).map((row) => ({ area: row.area, workers: row.workers ?? 0, text: row.text })));
    const planNext = build(report.planNext, data.plan.filter((row) => row.nextWorkers !== null || row.nextText).map((row) => ({ area: row.area, workers: row.nextWorkers ?? 0, text: row.nextText })));
    // Khu vực mới có trong tháng sau: dùng ảnh bản vẽ của tháng này
    report = { ...report, plan, planNext: planNext.map((item) => item.photos.length ? item : { ...item, photos: plan.find((own) => same(own.area) === same(item.area))?.photos ?? [] }) };
  }
  if (wanted("other") && data.other) {
    const { other } = data;
    profile = { ...profile, scope: other.scope.split("\n").map((line) => line.trim()).filter(Boolean).slice(0, 30) };
    report = { ...report, batteryPercent: other.batteryPercent, iwp: { ...report.iwp, needed: other.iwpNeeded, note: other.iwpNote }, notes: { ...report.notes, equipment: other.equipment, measureNext: other.measureNext, trainingNext: other.trainingNext, inspectionNext: other.inspectionNext } };
  }
  return { report: { ...report, confirmed: null }, profile, chart };
}

// ---------- Excel ----------
const OTHER: readonly { key: keyof SharedOther; label: string; kind: "text" | "yes" | "percent" }[] = [
  { key: "scope", label: "Phạm vi công việc (mỗi dòng một ý)", kind: "text" },
  { key: "batteryPercent", label: "Tỷ lệ pin chung, % (trống = tự tính)", kind: "percent" },
  { key: "iwpNeeded", label: "Cần làm IWP (Có / Không)", kind: "yes" },
  { key: "iwpNote", label: "Ghi chú IWP", kind: "text" },
  { key: "equipment", label: "Ghi chú xe nâng, giàn giáo", kind: "text" },
  { key: "measureNext", label: "Đo thiết bị điện: hành động tiếp theo", kind: "text" },
  { key: "trainingNext", label: "Huấn luyện: hành động tiếp theo", kind: "text" },
  { key: "inspectionNext", label: "Ban Giám đốc kiểm tra: hành động tiếp theo", kind: "text" },
];
const HEAD: Record<SharedSection, { hint: string; columns: [string, number][] }> = {
  people: { hint: "Mỗi khu vực một dòng có tên và số người; các công việc của khu vực ghi ở những dòng bên dưới, để trống cột Khu vực.", columns: [["Khu vực", 34], ["Số người mỗi ngày", 14], ["Công việc", 60], ["Từ ngày", 12], ["Đến ngày", 14]] },
  equipment: { hint: "Cột Tháng sau để trống nếu giống tháng này.", columns: [["Thiết bị", 40], ["Số lượng tháng này", 16], ["Số lượng tháng sau", 16], ["Ghi chú", 40]] },
  battery: { hint: "Tỷ lệ % để trống thì tự tính theo số máy.", columns: [["Tên thiết bị", 44], ["Số máy dùng điện", 16], ["Số máy dùng pin", 16], ["Tỷ lệ pin, %", 14]] },
  plan: { hint: "Mỗi khu vực một dòng. Hai cột tháng sau để trống nếu tháng sau không làm. Xuống dòng trong ô: Alt + Enter.", columns: [["Khu vực", 30], ["Số người tháng này", 14], ["Công việc tháng này", 60], ["Số người tháng sau", 14], ["Công việc tháng sau", 60]] },
  other: { hint: "Chỉ sửa cột Nội dung.", columns: [["Mục", 44], ["Nội dung", 90]] },
};
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
type Cell = string | number | null;

function rowsOf(section: SharedSection, data: SharedData): Cell[][] {
  if (section === "people") return data.people.flatMap((area) => [[area.name, area.count, null, null, null], ...area.tasks.map((task): Cell[] => [null, null, task.name, task.from, task.to === "end" ? "Cuối tháng" : task.to])]);
  if (section === "equipment") return data.equipment.map((row) => [row.label, row.count, row.next, row.remark || null]);
  if (section === "battery") return data.battery.map((row) => [row.name, row.electric, row.battery, row.percent]);
  if (section === "plan") return data.plan.map((row) => [row.area || null, row.workers, row.text || null, row.nextWorkers, row.nextText || null]);
  return OTHER.map((field) => [field.label, field.kind === "yes" ? (data.other[field.key] ? "Có" : "Không") : ((data.other[field.key] as string | number | null) ?? null) || null]);
}

/** Ghi file. old: file đang có, chỉ thay các dòng dữ liệu của `sections`, giữ phần khác người dùng đã thêm. */
export async function writeShared(old: ArrayBuffer | null, month: string, data: SharedData, sections: readonly SharedSection[] = SHARED_SECTIONS.map((item) => item.key)): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  if (old) await wb.xlsx.load(old);
  const guide = wb.getWorksheet(GUIDE) ?? wb.addWorksheet(GUIDE);
  guide.getColumn(1).width = 22; guide.getColumn(2).width = 100;
  guide.getCell("A1").value = "DỮ LIỆU DÙNG CHUNG CHO BÁO CÁO THÁNG"; guide.getCell("A1").font = { bold: true, size: 14 };
  guide.getCell("A2").value = "Tháng dữ liệu"; guide.getCell("B2").numFmt = "@"; guide.getCell("B2").value = label(month); guide.getCell("B2").font = { bold: true };
  ["Một file này dùng cho mọi tháng. Tháng nào thay đổi thì chỉ sửa chỗ đó.", "Sửa xong bấm Lưu, đóng file, rồi trên web bấm \"Cập nhật từ Excel\".", "Không đổi tên file, tên sheet và dòng tiêu đề của bảng.", "Ảnh, huấn luyện, tiến độ, đo thiết bị điện và kiểm tra công trường nhập trên web."].forEach((text, index) => { guide.getCell(4 + index, 1).value = `${index + 1}.`; guide.getCell(4 + index, 2).value = text; });
  for (const { key, sheet, label: title } of SHARED_SECTIONS) {
    const found = wb.getWorksheet(sheet);
    if (found && !sections.includes(key)) continue;
    const ws = found ?? wb.addWorksheet(sheet, { views: [{ state: "frozen", ySplit: FIRST - 1 }] });
    const { hint, columns } = HEAD[key];
    if (!found) columns.forEach(([, width], index) => { ws.getColumn(index + 1).width = width; });
    ws.getCell(1, 1).value = title; ws.getCell(1, 1).font = { bold: true, size: 13 };
    ws.getCell(2, 1).value = hint; ws.getCell(2, 1).font = { italic: true, color: { argb: "FF666666" } };
    columns.forEach(([text], index) => Object.assign(ws.getCell(FIRST - 1, index + 1), { value: text, font: { bold: true }, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } }, border: { top: thin, left: thin, bottom: thin, right: thin }, alignment: { vertical: "middle", horizontal: "center", wrapText: true } }));
    const rows = rowsOf(key, data);
    for (let row = FIRST + rows.length; row <= ws.rowCount; row += 1) columns.forEach((_, index) => { ws.getCell(row, index + 1).value = null; });
    rows.forEach((cells, at) => cells.forEach((value, index) => Object.assign(ws.getCell(FIRST + at, index + 1), {
      value, border: { top: thin, left: thin, bottom: thin, right: thin }, alignment: { vertical: "top", wrapText: true, horizontal: typeof value === "number" ? "center" : "left" },
      font: { bold: index === 0 && (key === "people" || key === "plan") },
    })));
  }
  const memory = wb.getWorksheet(MEMORY) ?? wb.addWorksheet(MEMORY, { state: "veryHidden" });
  const json = JSON.stringify(data);
  const parts = json.match(/[\s\S]{1,30000}/g) ?? [];
  for (let row = 1; row <= Math.max(memory.rowCount, parts.length); row += 1) memory.getCell(row, 1).value = parts[row - 1] ?? null;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

function plain(value: ExcelJS.CellValue): string | number | Date | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || value instanceof Date) return value;
  if ("richText" in value) return value.richText.map((part) => part.text).join("");
  if ("result" in value || "formula" in value || "sharedFormula" in value) return plain((value as { result?: ExcelJS.CellValue }).result ?? null);
  if ("text" in value) return typeof value.text === "string" ? value.text : plain(value.text as ExcelJS.CellValue);
  return null;
}

export async function readShared(bytes: ArrayBuffer): Promise<SharedFile> {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(bytes); } catch { throw new Error("Không đọc được file Excel dùng chung. File có thể đang lưu dở hoặc bị hỏng."); }
  const guide = plain(wb.getWorksheet(GUIDE)?.getCell("B2").value ?? null);
  const typed = guide instanceof Date ? guide.toISOString().slice(0, 7) : /^\s*(\d{1,2})\s*[/-]\s*(\d{4})\s*$/.exec(String(guide ?? ""));
  const month = typeof typed === "string" ? typed : typed ? `${typed[2]}-${typed[1]!.padStart(2, "0")}` : "";
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw new Error(`Ô "Tháng dữ liệu" trong sheet ${GUIDE} phải ghi dạng 01/2027.`);

  const table = (section: SharedSection) => {
    const { sheet } = SHARED_SECTIONS.find((item) => item.key === section)!;
    const ws = wb.getWorksheet(sheet);
    if (!ws) return null;
    const { columns } = HEAD[section];
    columns.forEach(([text], index) => { if (same(String(plain(ws.getCell(FIRST - 1, index + 1).value) ?? "")) !== same(text)) throw new Error(`Sheet ${sheet}: dòng ${FIRST - 1} phải giữ đúng tiêu đề "${text}" ở cột ${index + 1}.`); });
    const wrong = (row: number, col: number, want: string) => new Error(`Sheet ${sheet}, ô ${ws.getCell(row, col).address}: "${String(plain(ws.getCell(row, col).value))}" ${want}.`);
    const text = (row: number, col: number) => { const value = plain(ws.getCell(row, col).value); return value === null || value instanceof Date ? "" : lines(String(value)); };
    const number = (row: number, col: number, max = 9999): number | null => {
      const raw = plain(ws.getCell(row, col).value);
      if (raw === null || raw === "" || (typeof raw === "string" && !raw.trim())) return null;
      const value = typeof raw === "string" ? Number(raw.trim().replace(",", ".").replace(/%$/, "")) : Number(raw);
      if (raw instanceof Date || !Number.isFinite(value) || value < 0 || value > max) throw wrong(row, col, `không phải số từ 0 đến ${max}`);
      return value;
    };
    const percent = (row: number, col: number) => { const value = number(row, col, 100); const asPercent = typeof plain(ws.getCell(row, col).value) === "number" && (ws.getCell(row, col).numFmt ?? "").includes("%"); return value === null ? null : Math.round(value * (asPercent ? 100 : 1) * 100) / 100; };
    const whole = (row: number, col: number) => { const value = number(row, col); return value === null ? null : Math.floor(value); };
    const day = (row: number, col: number): number | "end" | null => {
      const raw = plain(ws.getCell(row, col).value);
      if (raw instanceof Date) return raw.getUTCDate();
      if (typeof raw === "string" && /cuối|hết/i.test(raw)) return "end";
      const value = whole(row, col);
      if (value !== null && (value < 1 || value > 31)) throw wrong(row, col, "phải là ngày từ 1 đến 31");
      return value;
    };
    const rows: number[] = [];
    for (let row = FIRST; row <= ws.rowCount; row += 1) if (columns.some((_, index) => { const value = plain(ws.getCell(row, index + 1).value); return value !== null && String(value).trim() !== ""; })) rows.push(row);
    return { rows, text, whole, percent, day, wrong, sheet };
  };

  const data: Partial<SharedData> = {};
  const people = table("people");
  if (people) {
    const areas: SharedArea[] = [];
    for (const row of people.rows) {
      const name = people.text(row, 1), task = people.text(row, 3).replace(/\n/g, " ");
      if (name) areas.push({ name, count: people.whole(row, 2) ?? 0, tasks: [] });
      if (!areas.length) throw new Error(`Sheet ${people.sheet}, dòng ${row}: chưa có tên khu vực phía trên.`);
      const start = people.day(row, 4), end = people.day(row, 5);
      if (!task) { if (!name) throw new Error(`Sheet ${people.sheet}, dòng ${row}: thiếu tên khu vực hoặc tên công việc.`); continue; }
      const from = start === "end" ? 31 : start;
      if (from !== null && typeof end === "number" && end < from) throw people.wrong(row, 5, "nhỏ hơn cột Từ ngày");
      areas.at(-1)!.tasks.push({ name: task, from: from ?? (end === null ? null : 1), to: end ?? (from === null ? null : "end") });
    }
    data.people = areas;
  }
  const equipment = table("equipment");
  if (equipment) data.equipment = equipment.rows.filter((row) => equipment.text(row, 1)).map((row) => ({ label: equipment.text(row, 1), count: equipment.whole(row, 2) ?? 0, next: equipment.whole(row, 3), remark: equipment.text(row, 4) }));
  const battery = table("battery");
  if (battery) data.battery = battery.rows.filter((row) => battery.text(row, 1)).map((row) => ({ name: battery.text(row, 1), electric: battery.whole(row, 2) ?? 0, battery: battery.whole(row, 3) ?? 0, percent: battery.percent(row, 4) }));
  const plan = table("plan");
  if (plan) data.plan = plan.rows.map((row) => {
    const item: SharedPlan = { area: plan.text(row, 1), workers: plan.whole(row, 2), text: plan.text(row, 3), nextWorkers: plan.whole(row, 4), nextText: plan.text(row, 5) };
    if (item.text) item.workers ??= 0;
    if (item.nextText) item.nextWorkers ??= 0;
    if (item.workers === null && item.nextWorkers === null) item.workers = 0;
    return item;
  });
  const other = table("other");
  if (other) {
    const at = (key: keyof SharedOther) => other.rows.find((row) => same(other.text(row, 1)) === same(OTHER.find((field) => field.key === key)!.label));
    const text = (key: keyof SharedOther) => { const row = at(key); return row ? other.text(row, 2) : ""; };
    const percent = at("batteryPercent");
    data.other = { scope: text("scope"), batteryPercent: percent ? other.percent(percent, 2) : null, iwpNeeded: /^(có|co|yes|x)$/i.test(text("iwpNeeded")), iwpNote: text("iwpNote"), equipment: text("equipment"), measureNext: text("measureNext"), trainingNext: text("trainingNext"), inspectionNext: text("inspectionNext") };
  }

  let base: SharedData | null = null;
  const memory = wb.getWorksheet(MEMORY);
  if (memory) {
    let json = "";
    for (let row = 1; row <= memory.rowCount; row += 1) json += String(plain(memory.getCell(row, 1).value) ?? "");
    try { const value = JSON.parse(json) as SharedData; if (SHARED_SECTIONS.every((item) => value[item.key])) base = value; } catch { /* không có bản nhớ: coi như cả hai bên đều sửa */ }
  }
  return { month, data, base };
}
