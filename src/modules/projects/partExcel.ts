import ExcelJS from "exceljs";
import { oneLine, lines, same } from "./folderSet";
import { imagesOf, isoOf, open, plain, readBattery, readSetFile, type PhotoToken } from "./folderSetFiles";
import { loadCells } from "./manpowerImport";
import { monthDays } from "./manpowerChart";
import { MAX_IWP_PHOTOS, MAX_PHOTOS, clockText, nextMonth, type BatteryRow, type EquipmentRow, type MonthlyProfile, type MonthlyReport, type PlanItem, type ProgressItem } from "./monthlyReport";
import { MAX_VISIT_PHOTOS, machinePercent, machineRatio, planInMonth, shortMonth, toolKey, type QbbMonth, type QbbProfile, type Requirement, type StaffRole, type ToolGroup } from "./qbbReport";

/**
 * Nhập, tải Excel riêng từng tab của Báo cáo họp tháng. Bảng được tìm theo TÊN CỘT (không theo vị trí ô), nên đọc được file mẫu web tạo,
 * bảng người dùng chép từ PowerPoint sang, và file thêm dòng, đổi thứ tự cột. Ô sai thì báo đúng địa chỉ ô và không lấy gì.
 */
export type ExcelPart = "profile" | "staff" | "requirements" | "visit" | "battery" | "plan" | "progress" | "equipment" | "toolGroups";

const isMaster = (cell: ExcelJS.Cell) => !cell.isMerged || cell.master.address === cell.address;
/** Chữ của ô; ô bị gộp vào ô bên trái thì coi như trống, gộp vào ô phía trên cùng cột cũng trống (xem joinedAbove). */
const textAt = (ws: ExcelJS.Worksheet, row: number, col: number) => {
  const cell = ws.getCell(row, col), value = isMaster(cell) ? plain(cell.value) : null;
  return value === null || value instanceof Date ? "" : lines(String(value).normalize("NFC"));
};
const joinedAbove = (ws: ExcelJS.Worksheet, row: number, col: number) => { const cell = ws.getCell(row, col); return cell.isMerged && Number(cell.master.row) < row; };
const place = (ws: ExcelJS.Worksheet, row: number, col: number) => `Sheet ${ws.name}, ô ${ws.getCell(row, col).address}`;
const EMPTY = /^[-–—./]*$/;

/** Số trong ô; ô trống hoặc gạch ngang là null. */
function numberAt(ws: ExcelJS.Worksheet, row: number, col: number, max: number): { value: number; bare: boolean } | null {
  const cell = ws.getCell(row, col), raw = isMaster(cell) ? plain(cell.value) : null;
  if (raw === null || (typeof raw === "string" && EMPTY.test(raw.trim()))) return null;
  const typed = typeof raw === "string" ? /^(\d+(?:[.,]\d+)?)\s*(%?)$/.exec(raw.trim()) : null;
  const shown = typeof raw === "number" && /%/.test(cell.numFmt ?? "");
  const value = typeof raw === "number" ? raw * (shown ? 100 : 1) : typed ? Number(typed[1]!.replace(",", ".")) : NaN;
  if (!Number.isFinite(value) || value < 0 || value > max + 1e-6) throw new Error(`${place(ws, row, col)}: "${raw instanceof Date ? "ngày tháng" : String(raw)}" không phải số từ 0 đến ${max}.`);
  return { value, bare: typeof raw === "number" && !shown };
}
function countAt(ws: ExcelJS.Worksheet, row: number, col: number | undefined): number | null {
  const found = col ? numberAt(ws, row, col, 9999) : null;
  if (found && !Number.isInteger(found.value)) throw new Error(`${place(ws, row, col!)}: "${found.value}" phải là số nguyên.`);
  return found?.value ?? null;
}
/** Đọc các cột %: "81%", ô định dạng %, hoặc số 81. Cả bảng chỉ có số từ 0 đến 1 thì là dạng thập phân (0,81 = 81%). */
function percents(ws: ExcelJS.Worksheet, rows: readonly number[], cols: readonly (number | undefined)[]) {
  const found = new Map<string, { value: number; bare: boolean }>();
  for (const row of rows) for (const col of cols) { const value = col ? numberAt(ws, row, col, 100) : null; if (value) found.set(`${row}|${col}`, value); }
  const bare = [...found.values()].filter((item) => item.bare);
  const decimal = bare.some((item) => item.value > 0) && bare.every((item) => item.value <= 1);
  return (row: number, col: number | undefined): number | null => { const item = found.get(`${row}|${col}`); return item ? Math.round(item.value * (item.bare && decimal ? 100 : 1) * 100) / 100 : null; };
}

type Column<K extends string> = { key: K; test: RegExp; need?: boolean };
type Table<K extends string> = { ws: ExcelJS.Worksheet; head: number; first: number; cols: Partial<Record<K, number>> };
/** Tìm bảng có đủ các cột cần. Tiêu đề hai dòng (dòng trên gộp ô) vẫn đọc được. */
function findTable<K extends string>(wb: ExcelJS.Workbook, columns: readonly Column<K>[]): Table<K> | null {
  for (const ws of wb.worksheets) { const found = tableIn(ws, columns); if (found) return found; }
  return null;
}
function tableIn<K extends string>(ws: ExcelJS.Worksheet, columns: readonly Column<K>[]): Table<K> | null {
  if (ws.state !== "visible") return null;
  for (let head = 1; head <= Math.min(ws.rowCount, 40); head += 1) {
    const cols: Partial<Record<K, number>> = {}, used = new Set<string>();
    const scan = (row: number) => { for (const { key, test } of columns) if (!cols[key]) for (let col = 1; col <= Math.min(ws.columnCount, 60); col += 1) if (!used.has(`${row}|${col}`) && test.test(oneLine(textAt(ws, row, col)))) { cols[key] = col; used.add(`${row}|${col}`); break; } };
    scan(head);
    const main = columns.find((item) => item.need)!;
    if (!cols[main.key]) continue;
    let first = head + 1;
    while (first <= ws.rowCount && joinedAbove(ws, first, cols[main.key]!) && Number(ws.getCell(first, cols[main.key]!).master.row) === head) { scan(first); first += 1; }
    if (columns.every((item) => !item.need || cols[item.key])) return { ws, head, first, cols };
  }
  return null;
}
/** Dòng cộng cuối bảng, không nhầm với tên việc như "Tổng vệ sinh". */
const IS_TOTAL = /^(tổng( cộng| số| nhân công| nhân lực)?|tỉ lệ|tỷ lệ|total)\s*:?$/i;
const missing = (names: string): never => { throw new Error(`Không thấy bảng có các cột ${names}. Bấm Tải file Excel để lấy đúng mẫu.`); };
/** Các dòng dữ liệu của bảng: bỏ dòng trống và dòng tổng. */
function dataRows<K extends string>({ ws, first }: Table<K>, filled: (row: number) => boolean): number[] {
  const out: number[] = [];
  for (let row = first; row <= ws.rowCount; row += 1) if (!IS_TOTAL.test(oneLine([1, 2, 3].map((col) => textAt(ws, row, col)).find(Boolean) ?? "")) && filled(row)) out.push(row);
  return out;
}

// ---------- Kiểu dữ liệu đọc được ----------
type Info = Partial<Record<"coverTitle" | "coverSubtitle" | "date" | "from" | "to" | "customerName" | "projectName" | "location" | "schedule" | "contractor" | "clientShort", string>> & { scope?: string[]; photos: Partial<Record<"mainImage" | "productImage" | "sitePlan", string>> };
export type StaffTable = {
  /** Bảng theo tháng. */ byMonth: { months: string[]; rows: { name: string; plan: number | null; months: Record<string, number>; actual: Record<string, number> }[] } | null;
  /** Bảng theo ngày của tháng kế hoạch. */ byDay: { name: string; plan: number | null; actualCount: number | null; days: Record<string, number>; actual: Record<string, number> }[] | null;
};
type Work = { area: string; workers: number | null; text: string; photos: string[] };
export type PartData =
  | { part: "profile"; info: Info }
  | { part: "staff"; staff: StaffTable }
  | { part: "requirements"; rows: Omit<Requirement, "id">[] }
  | { part: "visit"; photos: string[] }
  | { part: "battery"; rows: Omit<BatteryRow, "id">[] }
  | { part: "plan"; rows: Work[] | null; iwp: { needed: boolean | null; note: string; photos: string[] } | null }
  | { part: "progress"; rows: Work[] }
  | { part: "equipment"; rows: { label: string; count: number; days: Record<string, number>; next: number | null; remark: string }[] }
  | { part: "toolGroups"; groups: Record<string, ToolGroup> };
/** month: tháng ghi trong file ("" = file không ghi). summary: có gì trong file, để hỏi người dùng trước khi thay. */
export type PartFile = { data: PartData; month: string; summary: string; notes: string[] };

const REQUIREMENT_COLUMNS: readonly Column<"name" | "timing" | "sub" | "target" | "actual" | "next" | "remark">[] = [
  { key: "name", test: /^(các )?(hạng mục )?yêu cầu/i, need: true }, { key: "timing", test: /^thời (điểm|gian)/i }, { key: "sub", test: /^(dòng phụ|khu vực)/i },
  { key: "target", test: /chỉ tiêu|mục tiêu|target/i, need: true }, { key: "actual", test: /thực tế|actual/i }, { key: "next", test: /kế hoạch|plan/i }, { key: "remark", test: /remark|ghi chú/i },
];
function readRequirements(wb: ExcelJS.Workbook, notes: string[]): Omit<Requirement, "id">[] {
  const table = findTable(wb, REQUIREMENT_COLUMNS) ?? missing('"Yêu cầu", "Chỉ tiêu"');
  const { ws, head, cols } = table, name = cols.name!;
  // Bảng chép từ PowerPoint: ô Thời điểm gộp 2 cột, cột sau là tên dòng phụ
  if (!cols.sub && cols.timing) { const beside = ws.getCell(head, cols.timing + 1); if (beside.isMerged && Number(beside.master.col) === cols.timing && Number(beside.master.row) === head) cols.sub = cols.timing + 1; }
  const at = (row: number, col: number | undefined) => (col ? textAt(ws, row, col) : "");
  const numbers = [cols.target, cols.actual, cols.next];
  const rows = dataRows(table, (row) => Boolean(at(row, name) || at(row, cols.sub) || numbers.some((col) => at(row, col))));
  const value = percents(ws, rows, numbers);
  if (rows.length > 60) notes.push(`Chỉ lấy 60 dòng đầu trong ${rows.length} dòng.`);
  return rows.slice(0, 60).map((row, index) => ({
    name: oneLine(at(row, name)).slice(0, 300), timing: oneLine(at(row, cols.timing)).slice(0, 200), sub: oneLine(at(row, cols.sub)).slice(0, 80), joined: index > 0 && !at(row, name),
    target: value(row, cols.target), actual: value(row, cols.actual), next: value(row, cols.next), remark: at(row, cols.remark).slice(0, 300),
  }));
}

/** Chữ trang 8 tự điền khi ô để trống. */
const MACHINE_DEFAULTS: Partial<Record<keyof BatteryRow, string>> = { unit: "Máy", contractor: "TNM" };
const MACHINE_COLUMNS: readonly Column<"name" | "type" | "unit" | "strict" | "electric" | "battery" | "percent" | "contractor" | "remark">[] = [
  { key: "name", test: /^(machine|máy|tên (máy|thiết bị))/i, need: true }, { key: "type", test: /mã hiệu|^type|^model/i }, { key: "unit", test: /đơn vị|^unit/i }, { key: "strict", test: /^yes|nghiêm ngặt/i },
  { key: "percent", test: /(%|tỷ lệ|tỉ lệ|plan).*\bpin\b/i }, { key: "battery", test: /^(?!.*(%|tỷ lệ|tỉ lệ|plan)).*\bpin\b/i, need: true }, { key: "electric", test: /^(?!.*(%|tỷ lệ|tỉ lệ|plan)).*(dùng|máy|tay) điện/i, need: true },
  { key: "contractor", test: /nhà thầu/i }, { key: "remark", test: /remark|ghi chú/i },
];
/** File có nhiều sheet cùng loại bảng: hỏi người dùng lấy sheet nào. best: sheet web đoán. null: không lấy. */
export type SheetPick = (sheets: readonly string[], best: number) => Promise<number | null>;
/** Tên sheet có số của tháng báo cáo: "TNM-12", "T12-2026", "Tháng 12". */
const sheetOfMonth = (name: string, month: string) => new RegExp(`(^|\\D)0?${Number(month.slice(5))}(\\D|$)`).test(name.replace(/20\d\d/g, " "));
async function pickMachines(wb: ExcelJS.Workbook, month: string, notes: string[], pick?: SheetPick) {
  const found = wb.worksheets.flatMap((ws) => { const table = tableIn(ws, MACHINE_COLUMNS); return table ? [{ table, rows: dataRows(table, (row) => Boolean(textAt(ws, row, table.cols.name!))) }] : []; });
  if (!found.length) return missing('"Máy, thiết bị thi công", "Dùng điện", "Dùng pin"');
  const makers = ({ table: { ws, cols }, rows }: (typeof found)[number]) => new Set(cols.contractor ? rows.map((row) => oneLine(textAt(ws, row, cols.contractor!))).filter(Boolean) : []);
  const ours = (item: (typeof found)[number]) => { const all = makers(item); return all.size === 1 && /tnm/i.test([...all][0]!); };
  const filled = found.map((item) => item.rows.length > 0);
  const guess = [(at: number) => filled[at]! && sheetOfMonth(found[at]!.table.ws.name, month), (at: number) => filled[at]! && ours(found[at]!), (at: number) => filled[at]!].map((test) => found.findIndex((_, at) => test(at))).find((at) => at >= 0) ?? 0;
  const at = found.length > 1 && pick ? await pick(found.map((item) => `${item.table.ws.name} (${item.rows.length} thiết bị)`), guess) : guess;
  if (at === null) throw new Error("bạn chưa chọn sheet nên web chưa lấy gì.");
  const chosen = found[at]!, { ws, head, first } = chosen.table;
  if (found.length > 1) notes.push(`Lấy sheet ${ws.name}, không lấy sheet ${found.filter((item) => item !== chosen).map((item) => item.table.ws.name).join(", ")}.`);
  const others = [...makers(chosen)].filter((name) => !/tnm/i.test(name));
  if (others.length) notes.push(`Sheet ${ws.name} có cả thiết bị của nhà thầu ${others.slice(0, 5).join(", ")}.`);
  const months = new Set<string>();
  for (let row = head; row < first; row += 1) for (let col = 1; col <= Math.min(ws.columnCount, 60); col += 1) { const cell = ws.getCell(row, col), raw = isMaster(cell) ? plain(cell.value) : null, value = raw instanceof Date ? isoOf(raw).slice(0, 7) : typeof raw === "string" ? monthOf(oneLine(raw)) : ""; if (value) months.add(value); }
  if (months.size && !months.has(month)) notes.push(`Bảng ghi tháng ${[...months].map((value) => value.split("-").reverse().join("/")).join(", ")}, báo cáo đang mở là tháng ${month.split("-").reverse().join("/")}: kiểm tra lại số lượng.`);
  return chosen;
}
async function readMachines(wb: ExcelJS.Workbook, bytes: ArrayBuffer, month: string, notes: string[], pick?: SheetPick): Promise<Omit<BatteryRow, "id">[]> {
  // Mẫu thống kê của công ty (STT, Tên thiết bị…) có luật đọc tỷ lệ riêng
  const company = findTable(wb, [{ key: "stt", test: /^stt$/i, need: true }, { key: "name", test: /^tên thiết bị/i, need: true }]);
  if (company) return (await readBattery(bytes)).rows;
  const { table: { ws, cols }, rows } = await pickMachines(wb, month, notes, pick);
  const at = (row: number, col: number | undefined, max: number) => (col ? oneLine(textAt(ws, row, col)).slice(0, max) : "");
  const value = percents(ws, rows, [cols.percent]);
  return rows.map((row) => {
    const electric = countAt(ws, row, cols.electric) ?? 0, battery = countAt(ws, row, cols.battery) ?? 0, percent = value(row, cols.percent);
    return {
      name: at(row, cols.name, 200), electric, battery, percent: percent === machinePercent({ electric, battery, percent: null }) ? null : percent,
      ...(cols.type ? { type: at(row, cols.type, 80) } : {}), ...(cols.unit ? { unit: at(row, cols.unit, 30) } : {}), ...(cols.contractor ? { contractor: at(row, cols.contractor, 80) } : {}), ...(cols.remark ? { remark: at(row, cols.remark, 200) } : {}),
      ...(cols.strict ? { strict: /^(x|o|có|co|yes|y|1|true|✓|✔)$/i.test(at(row, cols.strict, 10)) } : {}),
    };
  });
}

const PLAN_COLUMNS: readonly Column<"area" | "workers" | "text">[] = [
  { key: "area", test: /^(khu vực|hạng mục|vị trí)/i, need: true }, { key: "workers", test: /^(?!.*tháng này)(số người|nhân lực|nhân công|số lượng)/i }, { key: "text", test: /^(?!.*(tháng này|đã làm|thực hiện))(công việc|việc|nội dung)/i, need: true },
];
const PROGRESS_COLUMNS: readonly Column<"area" | "text">[] = [{ key: "area", test: /^(khu vực|hạng mục|vị trí)/i, need: true }, { key: "text", test: /^(?!.*(tháng sau|sẽ làm|kế hoạch))(công việc|việc|đã làm|nội dung)/i, need: true }];
/** Mỗi khu vực một dòng; ảnh đặt trên dòng nào (bất kỳ cột nào) là của khu vực đó. */
async function readWork(wb: ExcelJS.Workbook, table: Table<"area" | "workers" | "text">, token: PhotoToken, notes: string[]): Promise<Work[]> {
  const { ws, first, cols } = table;
  const images = (await imagesOf(wb, ws, token, notes)).filter((image) => image.row >= first);
  const area = (row: number) => oneLine(textAt(ws, row, cols.area!)).slice(0, 200), text = (row: number) => textAt(ws, row, cols.text!);
  const out: (Work & { row: number })[] = [];
  for (const row of dataRows(table, (value) => Boolean(area(value) || text(value) || images.some((image) => image.row === value)))) {
    const last = out.at(-1);
    // Ô Khu vực gộp nhiều dòng: các dòng sau là việc của cùng khu vực
    if (last && joinedAbove(ws, row, cols.area!)) { last.text = lines(`${last.text}\n${text(row)}`); last.photos.push(...images.filter((image) => image.row === row).map((image) => image.token)); continue; }
    out.push({ row, area: area(row), workers: countAt(ws, row, cols.workers), text: text(row), photos: images.filter((image) => image.row === row).map((image) => image.token) });
  }
  return out.map((item) => {
    if (item.photos.length > MAX_PHOTOS) notes.push(`${item.area || `Dòng ${item.row}`}: chỉ lấy ${MAX_PHOTOS} ảnh đầu.`);
    if (item.text.length > 2000) notes.push(`${item.area || `Dòng ${item.row}`}: nội dung quá dài, chỉ lấy 2000 chữ cái đầu.`);
    return { area: item.area, workers: item.workers, text: item.text.slice(0, 2000), photos: item.photos.slice(0, MAX_PHOTOS) };
  });
}

/** Dòng "nhãn | nội dung": ô có chữ đầu tiên bên phải nhãn. */
type Field = { ws: ExcelJS.Worksheet; row: number; cell: ExcelJS.Cell | null };
function findField(wb: ExcelJS.Workbook, test: RegExp): Field | null {
  for (const ws of wb.worksheets) if (ws.state === "visible") for (let row = 1; row <= Math.min(ws.rowCount, 200); row += 1) for (let col = 1; col <= 3; col += 1) {
    if (!test.test(oneLine(textAt(ws, row, col)))) continue;
    for (let next = col + 1; next <= Math.min(ws.columnCount, 12); next += 1) { const cell = ws.getCell(row, next); if (isMaster(cell) && plain(cell.value) !== null && String(plain(cell.value)).trim()) return { ws, row, cell }; }
    return { ws, row, cell: null };
  }
  return null;
}
const stringOf = (field: Field | null) => { const raw = field?.cell ? plain(field.cell.value) : null; return raw === null ? "" : raw instanceof Date ? isoOf(raw).split("-").reverse().join("/") : lines(String(raw).normalize("NFC")); };
function dateOf(field: Field | null): string {
  if (!field?.cell) return "";
  const raw = stringOf(field), iso = /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : isoOf(field.cell.value), time = Date.parse(`${iso}T00:00:00Z`);
  if (!iso || !Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== iso) throw new Error(`${place(field.ws, field.row, Number(field.cell.col))}: "${raw}" không phải ngày (viết dạng 25/12/2026).`);
  return iso;
}
function timeOf(field: Field | null): string {
  if (!field?.cell) return "";
  const raw = plain(field.cell.value);
  const text = raw instanceof Date ? raw.toISOString().slice(11, 16) : typeof raw === "number" && raw < 1 ? new Date(Math.round(raw * 1440) * 60000).toISOString().slice(11, 16) : clockText(String(raw));
  if (!/^\d{2}:\d{2}$/.test(text)) throw new Error(`${place(field.ws, field.row, Number(field.cell.col))}: "${String(raw)}" không phải giờ (viết dạng 08:30).`);
  return text;
}
const INFO_LABEL = {
  coverTitle: "Tiêu đề bìa", coverSubtitle: "Tên công trình trên bìa", date: "Ngày họp", from: "Từ giờ", to: "Đến giờ", customerName: "Customer name", projectName: "Project name", location: "Location",
  schedule: "Schedule Installation working", contractor: "Nhà thầu chính, viết đủ", clientShort: "Nhà thầu chính, viết tắt", scope: "Phạm vi công việc", mainImage: "Ảnh Main Image", productImage: "Ảnh Product", sitePlan: "Ảnh mặt bằng tổng quan",
};
const INFO_TEST: Record<keyof typeof INFO_LABEL, RegExp> = {
  coverTitle: /^tiêu đề bìa/i, coverSubtitle: /^(tên công trình|dòng dưới tiêu đề)/i, date: /^ngày họp/i, from: /^từ giờ/i, to: /^đến giờ/i, customerName: /^customer name/i, projectName: /^project name/i, location: /^location/i,
  schedule: /^schedule/i, contractor: /^nhà thầu chính,? viết đủ/i, clientShort: /^(nhà thầu chính,? viết tắt|tên viết tắt)/i, scope: /^phạm vi công việc/i, mainImage: /^(ảnh )?main image/i, productImage: /^(ảnh )?product/i, sitePlan: /^ảnh mặt bằng/i,
};
async function readInfo(wb: ExcelJS.Workbook, token: PhotoToken, notes: string[]): Promise<Info> {
  const field = (key: keyof typeof INFO_TEST) => findField(wb, INFO_TEST[key]);
  const out: Info = { photos: {} };
  const limits = { coverTitle: 120, coverSubtitle: 120, customerName: 200, projectName: 200, location: 300, schedule: 100, contractor: 80, clientShort: 30 } as const;
  for (const key of Object.keys(limits) as (keyof typeof limits)[]) { const value = oneLine(stringOf(field(key))).slice(0, limits[key]); if (value) out[key] = value; }
  const date = dateOf(field("date")), from = timeOf(field("from")), to = timeOf(field("to"));
  if (date) out.date = date;
  if (from) out.from = from;
  if (to) out.to = to;
  const scope = field("scope");
  if (scope) {
    const list = stringOf(scope).split("\n");
    // Bảng chép từ PowerPoint: nhãn gộp nhiều dòng, mỗi dòng một mục
    for (let row = scope.row + 1; scope.cell && row <= scope.ws.rowCount && joinedAbove(scope.ws, row, Math.max(1, Number(scope.cell.col) - 1)); row += 1) list.push(textAt(scope.ws, row, Number(scope.cell.col)));
    const clean = list.map((line) => oneLine(line).slice(0, 300)).filter(Boolean).slice(0, 30);
    if (clean.length) out.scope = clean;
  }
  for (const key of ["mainImage", "productImage", "sitePlan"] as const) {
    const found = field(key);
    const image = found && (await imagesOf(wb, found.ws, token, notes)).find((item) => item.row === found.row);
    if (image) out.photos[key] = image.token;
  }
  return out;
}

// ---------- Nhân sự ----------
const MONTH_NAMES = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const monthKey = (year: string, month: number) => (month >= 1 && month <= 12 ? `${year.length === 2 ? `20${year}` : year}-${String(month).padStart(2, "0")}` : "");
function monthOf(text: string): string {
  const number = /^(?:t|tháng)?\s*(\d{1,2})\s*[/.-]\s*(\d{4}|\d{2})$/i.exec(text), word = /^([a-z]{3})[a-z]*[\s./-]*(\d{4}|\d{2})$/i.exec(text);
  return number ? monthKey(number[2]!, Number(number[1])) : word ? monthKey(word[2]!, MONTH_NAMES.indexOf(word[1]!.toLowerCase()) + 1) : "";
}
const STAFF_NAME = /^(vị trí|chức danh|chức vụ|position|item$)/i;
function readStaff(wb: ExcelJS.Workbook, month: string, notes: string[]): StaffTable {
  const N = nextMonth(month), lastDay = monthDays(N).length;
  const out: StaffTable = { byMonth: null, byDay: null };
  for (const ws of wb.worksheets) if (ws.state === "visible") for (let head = 1; head <= Math.min(ws.rowCount, 200); head += 1) {
    let name = 0, all = 0;
    const months = new Map<number, string>(), days = new Map<number, number>(), dates = new Map<number, string>();
    for (let col = 1; col <= Math.min(ws.columnCount, 80); col += 1) {
      const cell = ws.getCell(head, col), raw = isMaster(cell) ? plain(cell.value) : null, text = raw instanceof Date || raw === null ? "" : oneLine(String(raw).normalize("NFC"));
      if (!name && STAFF_NAME.test(text)) name = col;
      else if (/^mọi tháng|^mỗi ngày/i.test(text)) all = col;
      else if (raw instanceof Date) dates.set(col, isoOf(raw));
      else if (monthOf(text)) months.set(col, monthOf(text));
      else { const day = /^(\d{1,2})(?:\s*(?:cn|t\d|\n.*)?)?$/i.exec(text); if (day && Number(day[1]) >= 1 && Number(day[1]) <= 31) days.set(col, Number(day[1])); }
    }
    if (!name) continue;
    // Ô tiêu đề là ngày tháng của Excel: nhiều ô cùng một tháng thì là các ngày, mỗi ô một tháng thì là các tháng
    if (dates.size) {
      const kinds = new Set([...dates.values()].map((iso) => iso.slice(0, 7)));
      if (dates.size > 1 && kinds.size === 1) { if (!kinds.has(N)) throw new Error(`Sheet ${ws.name}: bảng theo ngày là của tháng ${[...kinds][0]!.split("-").reverse().join("/")}, cần tháng ${N.split("-").reverse().join("/")}.`); for (const [col, iso] of dates) days.set(col, Number(iso.slice(8))); } else for (const [col, iso] of dates) months.set(col, iso.slice(0, 7));
    }
    // Bảng chép từ PowerPoint: tên tháng ở dòng trên, số ngày ở dòng dưới
    if (joinedAbove(ws, head + 1, name)) {
      const below = new Map<number, number>();
      for (let col = 1; col <= Math.min(ws.columnCount, 80); col += 1) { const day = /^\d{1,2}$/.exec(textAt(ws, head + 1, col)); if (day && Number(day[0]) >= 1 && Number(day[0]) <= 31) below.set(col, Number(day[0])); }
      if (below.size >= 28) { const own = [...months.values()][0]; if (own && own !== N) throw new Error(`Sheet ${ws.name}: bảng theo ngày là của tháng ${own.split("-").reverse().join("/")}, cần tháng ${N.split("-").reverse().join("/")}.`); months.clear(); days.clear(); for (const [col, day] of below) days.set(col, day); head += 1; }
    }
    const byDay = days.size >= 5 && days.size > months.size;
    if (!byDay && !months.size && !all) continue;
    const columns = byDay ? days : months;
    const before = Math.min(...columns.keys(), all || Infinity);
    type Lines = { name: string; plan: number | null; actual: number | null; plans: Record<string, number>; actuals: Record<string, number> };
    const rows: Lines[] = [];
    let row = head + 1, late = 0, planRow = 0;
    for (; row <= ws.rowCount; row += 1) {
      const text = oneLine(textAt(ws, row, name)), kind = Array.from({ length: Math.max(0, before - name - 1) }, (_, index) => textAt(ws, row, name + 1 + index)).join(" ");
      if (STAFF_NAME.test(text)) break;
      if (/^tổng|^total/i.test(text)) { for (row += 1; row <= ws.rowCount && joinedAbove(ws, row, name); row += 1); break; }
      const actual = /thực tế|actual/i.test(kind), last = rows.at(-1);
      // Dòng không ghi vị trí chỉ là "Thực tế" của vị trí ngay trên; dòng trống của file mẫu thì bỏ
      const current = last && (text || joinedAbove(ws, row, name) || (actual && row === planRow + 1)) ? last : undefined;
      const item = text && !(actual && current && same(current.name) === same(text)) ? { name: text.slice(0, 80), plan: null, actual: null, plans: {}, actuals: {} } : current;
      if (!item) continue;
      const values: Record<string, number> = {};
      for (const [col, key] of columns) {
        const value = countAt(ws, row, col);
        if (value === null || (typeof key === "number" && key > lastDay)) continue;
        if (actual && typeof key === "string" && key > month) { late += 1; continue; }
        values[String(key)] = value;
      }
      const each = all ? countAt(ws, row, all) : null;
      if (item !== current) { if (!kind && each === null && !Object.keys(values).length && !joinedAbove(ws, row + 1, name)) continue; rows.push(item); }
      if (actual) { item.actual = each; item.actuals = values; } else if (item === current && !/kế hoạch|plan/i.test(kind)) continue; else { item.plan = each; item.plans = values; planRow = row; }
    }
    if (late) notes.push(`Bỏ ${late} ô thực tế của các tháng sau tháng ${month.split("-").reverse().join("/")}.`);
    if (rows.length > 12) notes.push(`Chỉ lấy 12 vị trí đầu trong ${rows.length} vị trí.`);
    const kept = rows.slice(0, 12);
    if (kept.length && byDay && !out.byDay) out.byDay = kept.map((item) => ({ name: item.name, plan: item.plan, actualCount: item.actual, days: item.plans, actual: item.actuals }));
    else if (kept.length && !byDay && !out.byMonth) out.byMonth = { months: [...months.values()].sort(), rows: kept.map((item) => ({ name: item.name, plan: item.plan, months: item.plans, actual: item.actuals })) };
    head = row - 1;
  }
  if (!out.byMonth && !out.byDay) missing('"Vị trí" và các tháng (hoặc các ngày)');
  return out;
}

const GROUP_COLUMNS: readonly Column<"serial" | "group">[] = [{ key: "serial", test: /^(mã thiết bị|serial|mã hiệu|mã số)/i, need: true }, { key: "group", test: /^(nhóm|mới|cũ)/i, need: true }];

async function openAny(bytes: ArrayBuffer, notes: string[]) {
  try { return await open(bytes); } catch { const wb = await loadCells(bytes); notes.push("File có thành phần lạ nên chỉ đọc được chữ và số, không lấy được ảnh."); return wb; }
}
/** Tháng ghi ở dòng đầu file mẫu ("… báo cáo tháng 11/2026"). */
function monthIn(wb: ExcelJS.Workbook): string {
  for (const ws of wb.worksheets) { const found = /báo cáo tháng (\d{2})\/(\d{4})/i.exec(textAt(ws, 1, 1)); if (found) return `${found[2]}-${found[1]}`; }
  return "";
}

export async function readPartFile(part: ExcelPart, bytes: ArrayBuffer, month: string, token: PhotoToken, pick?: SheetPick): Promise<PartFile> {
  const notes: string[] = [];
  const wb = await openAny(bytes, notes);
  const found = await readPart(part, wb, bytes, month, token, notes, pick);
  return { ...found, month: monthIn(wb), notes: [...new Set(notes)] };
}
async function readPart(part: ExcelPart, wb: ExcelJS.Workbook, bytes: ArrayBuffer, month: string, token: PhotoToken, notes: string[], pick?: SheetPick): Promise<Pick<PartFile, "data" | "summary">> {
  const some = <T>(rows: T[], what: string) => { if (!rows.length) throw new Error("File chưa có dòng nào được điền."); return `${rows.length} ${what}`; };
  if (part === "requirements") { const rows = readRequirements(wb, notes); return { data: { part, rows }, summary: some(rows, "dòng yêu cầu") }; }
  if (part === "battery") { const rows = await readMachines(wb, bytes, month, notes, pick); return { data: { part, rows }, summary: some(rows, "thiết bị") }; }
  if (part === "equipment") { const { data } = await readSetFile("equipment", bytes, month, token); const rows = data.equipment!.map((row) => ({ ...row, days: row.days ?? {} })); return { data: { part, rows }, summary: some(rows, "loại thiết bị") }; }
  if (part === "progress") { const table = findTable(wb, PROGRESS_COLUMNS) ?? missing('"Khu vực", "Công việc đã làm"'); const rows = await readWork(wb, table, token, notes); return { data: { part, rows }, summary: some(rows, "khu vực") }; }
  if (part === "plan") {
    const table = findTable(wb, PLAN_COLUMNS), needed = findField(wb, /^cần làm iwp/i), note = findField(wb, /^ghi chú iwp/i), image = findField(wb, /^ảnh iwp/i);
    if (!table && !needed) missing('"Khu vực", "Công việc tháng sau"');
    const rows = table ? await readWork(wb, table, token, notes) : [];
    const photos = image ? (await imagesOf(wb, image.ws, token, notes)).filter((item) => item.row === image.row).slice(0, MAX_IWP_PHOTOS).map((item) => item.token) : [];
    const answer = stringOf(needed), text = stringOf(note).slice(0, 1000);
    const iwp = answer || text || photos.length ? { needed: answer ? /^(có|co|yes|x)$/i.test(answer) : null, note: text, photos } : null;
    if (!rows.length && !iwp) throw new Error("File chưa có dòng nào được điền.");
    return { data: { part, rows: rows.length ? rows : null, iwp }, summary: [rows.length ? `${rows.length} công việc` : "", iwp ? "phần IWP" : ""].filter(Boolean).join(", ") };
  }
  if (part === "staff") { const staff = readStaff(wb, month, notes); return { data: { part, staff }, summary: [staff.byMonth ? `bảng theo tháng (${staff.byMonth.rows.length} vị trí)` : "", staff.byDay ? `bảng theo ngày (${staff.byDay.length} vị trí)` : ""].filter(Boolean).join(", ") }; }
  if (part === "profile") {
    const info = await readInfo(wb, token, notes), count = Object.keys(info).length - 1 + Object.keys(info.photos).length;
    if (!count) throw new Error("Không thấy mục nào của phần thông tin bìa, dự án. Bấm Tải file Excel để lấy đúng mẫu.");
    return { data: { part, info }, summary: `${count} mục có nội dung (ô trống thì giữ nguyên trên web)` };
  }
  if (part === "visit") {
    const sizes = new Set<string>();
    for (const ws of wb.worksheets) if (ws.state === "visible") await imagesOf(wb, ws, async (photo) => { const code = await token(photo); sizes.add(code); return code; }, notes);
    if (!sizes.size) throw new Error("File không có ảnh nào. Chèn ảnh bằng Insert > Pictures > Place over Cells rồi thử lại.");
    if (sizes.size > MAX_VISIT_PHOTOS) notes.push(`File có ${sizes.size} ảnh, một trang chứa tối đa ${MAX_VISIT_PHOTOS} ảnh nên chỉ lấy ${MAX_VISIT_PHOTOS} ảnh đầu.`);
    const photos = [...sizes].slice(0, MAX_VISIT_PHOTOS);
    return { data: { part, photos }, summary: `${photos.length} ảnh` };
  }
  const table = findTable(wb, GROUP_COLUMNS) ?? missing('"Mã thiết bị", "Nhóm"');
  const groups: Record<string, ToolGroup> = {};
  for (const row of dataRows(table, (value) => Boolean(textAt(table.ws, value, table.cols.serial!)))) {
    const text = oneLine(textAt(table.ws, row, table.cols.group!));
    if (!text) continue;
    if (!/^(mới|new|cũ|old)$/i.test(text)) throw new Error(`${place(table.ws, row, table.cols.group!)}: "${text}" phải là Mới hoặc Cũ.`);
    groups[toolKey(textAt(table.ws, row, table.cols.serial!))] = /^(mới|new)$/i.test(text) ? "new" : "old";
  }
  return { data: { part: "toolGroups", groups }, summary: some(Object.keys(groups), "thiết bị") };
}

// ---------- Đưa vào báo cáo ----------
/** Ghép dòng mới với dòng cũ cùng tên để giữ mã dòng, ảnh và các cột file không có. */
function matcher<T>(olds: readonly T[], nameOf: (item: T) => string) {
  const left = [...olds];
  return (name: string): T | undefined => { const at = left.findIndex((item) => same(nameOf(item)) === same(name)); return at < 0 ? undefined : left.splice(at, 1)[0]; };
}
const kindOf = (label: string): EquipmentRow["kind"] => (/scissor|xe nâng người/i.test(label) ? "scissorlift" : /giàn giáo nâng/i.test(label) ? "mobile" : /^giàn giáo$/i.test(label) ? "scaffold" : "other");

export function applyPart(data: PartData, now: { profile: MonthlyProfile; report: MonthlyReport }, newId: () => string): { profile: MonthlyProfile; report: MonthlyReport } {
  const { profile, report } = now;
  const inReport = (patch: Partial<MonthlyReport>) => ({ profile, report: { ...report, confirmed: null, ...patch } });
  const inMonth = (patch: Partial<QbbMonth>) => inReport({ qbb: { ...report.qbb, ...patch } });
  switch (data.part) {
    case "requirements": { const old = matcher(report.qbb.requirements, (row) => `${row.name}|${row.sub}`); return inMonth({ requirements: data.rows.map((row) => ({ id: old(`${row.name}|${row.sub}`)?.id ?? newId(), ...row })) }); }
    case "visit": return inMonth({ visitPhotos: data.photos });
    case "toolGroups": return inMonth({ toolGroup: { ...report.qbb.toolGroup, ...data.groups } });
    case "battery": { const old = matcher(report.battery, (row) => row.name); return inReport({ battery: data.rows.map((row) => { const before = old(row.name), next: BatteryRow = { id: newId(), ...before, ...row }; /* Ô trống hoặc đúng chữ mặc định của mẫu: không lưu riêng */ for (const key of ["type", "unit", "contractor", "remark"] as const) if (!next[key] || (!before?.[key] && next[key] === MACHINE_DEFAULTS[key])) delete next[key]; return next; }) }); }
    case "equipment": { const old = matcher(report.equipment, (row) => row.label); return inReport({ equipment: data.rows.map(({ next, ...row }) => { const own = old(row.label); return { id: own?.id ?? newId(), kind: own?.kind ?? kindOf(row.label), ...row, nextCount: next }; }) }); }
    case "progress": { const old = matcher(report.progress, (row) => row.area); return inReport({ progress: data.rows.map((row): ProgressItem => { const own = old(row.area); return { id: own?.id ?? newId(), area: row.area, text: row.text, photos: row.photos.length ? row.photos : own?.photos ?? [] }; }) }); }
    case "plan": {
      const old = matcher(report.planNext, (row) => row.area);
      return inReport({
        ...(data.rows ? { planNext: data.rows.map((row): PlanItem => { const own = old(row.area); return { id: own?.id ?? newId(), area: row.area, workers: row.workers ?? 0, text: row.text, photos: row.photos.length ? row.photos : own?.photos ?? [] }; }) } : {}),
        ...(data.iwp ? { iwp: { needed: data.iwp.needed ?? report.iwp.needed, note: data.iwp.note || report.iwp.note, photos: data.iwp.photos.length ? data.iwp.photos : report.iwp.photos } } : {}),
      });
    }
    case "profile": {
      const { photos, date, from, to, scope, coverTitle, coverSubtitle, clientShort, ...own } = data.info, { sitePlan, ...images } = photos, { meeting } = report.qbb;
      return {
        profile: { ...profile, ...(coverTitle ? { coverTitle } : {}), ...(coverSubtitle ? { coverSubtitle } : {}), ...(clientShort ? { clientShort } : {}), ...(scope ? { scope } : {}), ...(sitePlan ? { sitePlan } : {}), qbb: { ...profile.qbb, ...own, ...images } },
        report: date || from || to ? { ...report, confirmed: null, qbb: { ...report.qbb, meeting: { date: date ?? meeting.date, from: from ?? meeting.from, to: to ?? meeting.to } } } : report,
      };
    }
    case "staff": return applyStaff(data.staff, now, newId);
  }
}

function applyStaff({ byMonth, byDay }: StaffTable, { profile, report }: { profile: MonthlyProfile; report: MonthlyReport }, newId: () => string) {
  const N = nextMonth(report.month);
  let staff: QbbProfile["staff"] = profile.qbb.staff;
  if (byMonth) {
    const old = matcher(staff.roles, (role) => role.name), { months } = byMonth, listed = new Set(months);
    // Tháng không có trong file thì giữ số cũ; ô bằng số "Mọi tháng" thì không cần ghi riêng
    const outside = (values: Record<string, number> | undefined) => Object.fromEntries(Object.entries(values ?? {}).filter(([key]) => !listed.has(key)));
    staff = {
      ...(months.length ? { from: months[0]!, to: months.at(-1)! } : { from: staff.from, to: staff.to }),
      roles: byMonth.rows.map((row): StaffRole => { const own = old(row.name); return { id: own?.id ?? newId(), name: row.name, plan: row.plan, months: { ...outside(own?.months), ...Object.fromEntries(Object.entries(row.months).filter(([, value]) => value !== row.plan)) }, actual: { ...outside(own?.actual), ...row.actual } }; }),
    };
  }
  let { staffDays } = report.qbb;
  if (byDay) {
    const old = matcher(staff.roles, (role) => role.name), found = byDay.map((row) => ({ row, role: old(row.name) ?? null }));
    const added = found.filter((item) => !item.role).map((item) => { item.role = { id: newId(), name: item.row.name, plan: null, months: {}, actual: {} }; return item.role; });
    const roles = [...staff.roles, ...added].slice(0, 12);
    staff = { ...staff, roles: roles.map((role) => { const plan = found.find((item) => item.role!.id === role.id)?.row.plan ?? null; if (plan === null || plan === planInMonth(role, N)) return role; const months = { ...role.months }; if (plan === role.plan) delete months[N]; else months[N] = plan; return { ...role, months }; }) };
    staffDays = { ...staffDays, ...Object.fromEntries(found.map(({ row, role }) => [role!.id, { plan: row.days, actualCount: row.actualCount, actual: row.actual }])) };
  }
  return { profile: { ...profile, qbb: { ...profile.qbb, staff } }, report: byDay ? { ...report, confirmed: null, qbb: { ...report.qbb, staffDays } } : report };
}

// ---------- File mẫu kèm dữ liệu đang có ----------
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const HEAD = 4;
type Value = string | number | null;
const PHOTO_HINT = "Thêm ảnh: Insert > Pictures > Place over Cells, đặt góc trên bên trái của ảnh vào đúng dòng. Không thêm ảnh thì web giữ ảnh đang có.";
function addSheet(wb: ExcelJS.Workbook, input: { /** Tiêu đề hai dòng: chữ dòng trên của các cột gộp chung; cột khác gộp hai dòng làm một. */ groups?: readonly { from: number; to: number; text: string }[]; name: string; title: string; month: string; hint: string; columns: readonly [string, number][]; rows: Value[][]; blank?: number; height?: number }) {
  const { columns, groups } = input, first = HEAD + (groups ? 2 : 1);
  const ws = wb.addWorksheet(input.name, { views: [{ state: "frozen", ySplit: first - 1 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  Object.assign(ws.getCell(1, 1), { value: `${input.title} - báo cáo tháng ${input.month.slice(5)}/${input.month.slice(0, 4)}`, font: { bold: true, size: 13 } });
  Object.assign(ws.getCell(2, 1), { value: input.hint, font: { italic: true, color: { argb: "FF666666" } } });
  const head = (row: number, col: number, text: string) => Object.assign(ws.getCell(row, col), { value: text, numFmt: "@", font: { bold: true }, border: box, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2F0D9" } }, alignment: { vertical: "middle", horizontal: "center", wrapText: true } });
  columns.forEach(([text, width], index) => {
    const col = index + 1, group = groups?.find((item) => col >= item.from && col <= item.to);
    ws.getColumn(col).width = width;
    head(HEAD, col, group ? (group.from === col ? group.text : "") : text);
    if (!groups) return;
    head(HEAD + 1, col, group ? text : "");
    if (!group) ws.mergeCells(HEAD, col, HEAD + 1, col);
  });
  for (const group of groups ?? []) ws.mergeCells(HEAD, group.from, HEAD, group.to);
  if (groups) { ws.getRow(HEAD).height = 64; ws.getRow(HEAD + 1).height = 48; }
  const rows = [...input.rows, ...Array.from({ length: input.blank ?? 0 }, () => columns.map((): Value => null))];
  rows.forEach((cells, at) => {
    const row = first + at;
    const height = Math.max(input.height ?? 0, ...cells.map((value, index) => (typeof value === "string" ? value.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / ((columns[index]?.[1] ?? 10) - 1))), 0) * 15 + 3 : 0)));
    if (height > 18) ws.getRow(row).height = Math.min(400, height);
    columns.forEach((_, index) => Object.assign(ws.getCell(row, index + 1), { value: cells[index] ?? null, border: box, alignment: { vertical: "middle", wrapText: true, horizontal: typeof cells[index] === "string" ? "left" : "center" } }));
  });
  return ws;
}

export type PartSource = { profile: MonthlyProfile; report: MonthlyReport; staffMonths: readonly string[]; tools: readonly { serial: string; group: ToolGroup }[]; qbb: boolean };
export async function buildPartWorkbook(part: Exclude<ExcelPart, "equipment">, source: PartSource): Promise<Uint8Array> {
  const { profile, report } = source, { month } = report, N = nextMonth(month), mm = month.slice(5), nn = N.slice(5);
  const wb = new ExcelJS.Workbook();
  if (part === "requirements") {
    const rows = report.qbb.requirements;
    let no = 0;
    const ws = addSheet(wb, {
      name: "Dap ung yeu cau", title: "Đáp ứng yêu cầu của nhà thầu chính", month, blank: 5,
      hint: "Nhập % dạng 100 hoặc 100%. Yêu cầu có nhiều dòng phụ: để trống ô Yêu cầu ở các dòng phụ phía dưới.",
      columns: [["STT", 6], ["Yêu cầu", 48], ["Thời điểm", 32], ["Dòng phụ", 18], ["Chỉ tiêu (%)", 12], [`Tháng ${mm} thực tế (%)`, 14], [`Tháng ${nn} kế hoạch (%)`, 14], ["Remark", 30]],
      rows: rows.map((row) => [row.joined ? null : (no += 1), row.joined ? null : row.name || null, row.joined ? null : row.timing || null, row.sub || null, row.target, row.actual, row.next, row.remark || null]),
    });
    for (let index = 0; index < rows.length; index += 1) { let end = index; while (rows[end + 1]?.joined) end += 1; if (end > index) for (const col of [1, 2, 3]) ws.mergeCells(HEAD + 1 + index, col, HEAD + 1 + end, col); index = end; }
  } else if (part === "battery") {
    // Cùng khung với bảng trên trang 8 của file báo cáo
    const rows = report.battery, blank = 8, target = profile.qbb.batteryTarget;
    const ws = addSheet(wb, {
      name: "Thiet bi pin", title: "Bảng thiết bị pin", month, blank, hint: "Nhập số lượng dùng điện, dùng pin; tổng và tỷ lệ tự tính. Chỉ gõ đè Plan dùng pin khi muốn khác số tự tính. Kiểm soát nghiêm ngặt: ghi O vào YES hoặc NO.",
      groups: [{ from: 5, to: 6, text: "Equipment for strictly control\nThiết bị cần kiểm soát nghiêm ngặt" }, { from: 7, to: 11, text: shortMonth(month) }],
      columns: [["NO.", 6], ["MACHINE/ TOOL\n(Máy, Tbị thi công)", 46], ["Type\nMã hiệu", 18], ["Unit\nĐơn vị", 10], ["YES", 13], ["NO", 13], ["Q'TY\nSố lượng", 11], ["Q'TY\nSố lượng\ndùng điện", 11], ["Q'TY\nSố lượng\ndùng pin", 11], ["Plan\ndùng điện", 11], ["Plan\ndùng pin", 11], ["Nhà thầu", 14], ["REMARKS\nGhi chú", 28]],
      rows: rows.map((row, index) => [index + 1, row.name || null, row.type || null, row.unit || MACHINE_DEFAULTS.unit!, row.strict ? "O" : null, row.strict ? null : "O", null, row.electric || null, row.battery || null, null, null, row.contractor || MACHINE_DEFAULTS.contractor!, row.remark || null]),
    });
    const first = HEAD + 2, last = first + rows.length + blank - 1, end = last + 1;
    const put = (row: number, col: number, formula: string, result: number | string, color?: string) => { const cell = ws.getCell(row, col); cell.value = { formula, result }; if (col >= 10 && col <= 11) cell.numFmt = "0.0%;;"; cell.font = { ...cell.font, ...(color ? { color: { argb: color } } : {}) }; };
    const RED = "FFFF0000", BLUE = "FF0000FF", share = (percent: number | null) => (percent === null ? "" : Math.round(percent * 100) / 10_000);
    for (let row = first; row <= last; row += 1) {
      const item = rows[row - first], count = item ? item.electric + item.battery : 0, percent = item ? machinePercent(item) : null;
      put(row, 7, `IF(H${row}+I${row}=0,"",H${row}+I${row})`, count || "");
      put(row, 10, `IF(K${row}="","",1-K${row})`, percent === null ? "" : share(100 - percent), RED);
      put(row, 11, `IF(H${row}+I${row}=0,"",ROUND(I${row}/(H${row}+I${row}),4))`, share(percent), BLUE);
      for (const col of [4, 5, 6, 12]) ws.getCell(row, col).alignment = { vertical: "middle", horizontal: "center" };
      if (item && item.percent !== null) ws.getCell(row, 11).value = item.percent / 100;
    }
    const electric = rows.reduce((sum, row) => sum + row.electric, 0), battery = rows.reduce((sum, row) => sum + row.battery, 0), ratio = machineRatio(rows);
    for (let col = 1; col <= 13; col += 1) Object.assign(ws.getCell(end, col), { border: box, font: { bold: true }, alignment: { vertical: "middle", horizontal: "center" } });
    ws.getCell(end, 1).value = "Tỉ lệ"; ws.mergeCells(end, 1, end, 6);
    put(end, 7, `SUM(G${first}:G${last})`, electric + battery); put(end, 8, `SUM(H${first}:H${last})`, electric); put(end, 9, `SUM(I${first}:I${last})`, battery);
    put(end, 10, `IF(K${end}="","",1-K${end})`, ratio === null ? "" : share(100 - ratio), RED);
    put(end, 11, `IF(G${end}>0,ROUND(I${end}/G${end},4),IF(COUNT(K${first}:K${last})=0,"",AVERAGE(K${first}:K${last})))`, share(ratio), BLUE);
    put(end, 13, `IF(K${end}="","",IF(K${end}>=${target / 100},"Đạt","Chưa đạt"))`, ratio === null ? "" : ratio >= target ? "Đạt" : "Chưa đạt", RED);
  } else if (part === "plan" || part === "progress") {
    const next = part === "plan";
    addSheet(wb, {
      name: next ? "Ke hoach" : "Tien do", title: next ? `Kế hoạch thi công tháng ${nn}` : "Công việc đã thực hiện", month, blank: 6, height: 60, hint: `Mỗi khu vực một dòng. Xuống dòng trong ô: Alt + Enter. ${PHOTO_HINT}`,
      columns: next ? [["Khu vực", 34], ["Số người tháng sau", 12], ["Công việc tháng sau", 62], ["Bản vẽ tháng sau", 60]] : [["Khu vực", 34], ["Công việc đã làm", 62], ["Ảnh", 60]],
      rows: next ? report.planNext.map((row) => [row.area || null, row.workers || null, row.text || null, null]) : report.progress.map((row) => [row.area || null, row.text || null, null]),
    });
    if (next && !source.qbb) addSheet(wb, { name: "IWP", title: "IWP", month, height: 30, hint: PHOTO_HINT, columns: [["Mục", 30], ["Nội dung", 95]], rows: [["Cần làm IWP (Có / Không)", report.iwp.needed ? "Có" : "Không"], ["Ghi chú IWP", report.iwp.note || null], ["Ảnh IWP", null]] });
  } else if (part === "staff") {
    const { roles } = profile.qbb.staff, months = source.staffMonths, days = monthDays(N);
    const pairs = (ws: ExcelJS.Worksheet, extra = 4) => { for (let index = 0; index < roles.length + extra; index += 1) ws.mergeCells(HEAD + 1 + index * 2, 1, HEAD + 2 + index * 2, 1); };
    const blank = Array.from({ length: 4 }).flatMap((): Value[][] => [[null, "Kế hoạch"], [null, "Thực tế"]]);
    pairs(addSheet(wb, {
      name: "Theo thang", title: "Nhân sự của công trình", month, hint: `Điền cột Mọi tháng là đủ cả hàng kế hoạch; tháng nào khác thì điền riêng. Thực tế chỉ điền tới tháng ${mm}. Thêm hoặc bớt cột tháng cũng được.`,
      columns: [["Vị trí", 28], ["Loại", 11], ["Mọi tháng", 10], ...months.map((value): [string, number] => [`${value.slice(5)}/${value.slice(0, 4)}`, 9])],
      rows: [...roles.flatMap((role): Value[][] => [[role.name, "Kế hoạch", role.plan, ...months.map((value) => role.months[value] ?? null)], [null, "Thực tế", null, ...months.map((value) => role.actual[value] ?? null)]]), ...blank],
    }));
    pairs(addSheet(wb, {
      name: "Theo ngay", title: `Nhân sự tháng ${nn}/${N.slice(0, 4)} theo ngày`, month, hint: `Cột Mỗi ngày tự điền cho mọi ngày làm việc, trừ Chủ nhật và ngày nghỉ. Kế hoạch để trống thì lấy số tháng ${nn} ở sheet Theo thang. Chỉ điền riêng ngày nào khác.`,
      columns: [["Vị trí", 28], ["Loại", 11], ["Mỗi ngày", 10], ...days.map((day): [string, number] => [String(day.day), 5])],
      rows: [...roles.flatMap((role): Value[][] => { const own = report.qbb.staffDays[role.id]; return [[role.name, "Kế hoạch", null, ...days.map(({ day }) => own?.plan[String(day)] ?? null)], [null, "Thực tế", own?.actualCount ?? null, ...days.map(({ day }) => own?.actual[String(day)] ?? null)]]; }), ...blank],
    }));
  } else if (part === "profile") {
    const { qbb } = profile, { meeting } = report.qbb, day = meeting.date.split("-").reverse().join("/"), scope = profile.scope.join("\n");
    const keys: [keyof typeof INFO_LABEL, string][] = source.qbb
      ? [["mainImage", ""], ["productImage", ""], ["coverSubtitle", profile.coverSubtitle], ["date", day], ["from", meeting.from], ["to", meeting.to], ["customerName", qbb.customerName], ["projectName", qbb.projectName], ["location", qbb.location], ["schedule", qbb.schedule], ["contractor", qbb.contractor], ["clientShort", profile.clientShort], ["scope", scope]]
      : [["coverTitle", profile.coverTitle], ["coverSubtitle", profile.coverSubtitle], ["clientShort", profile.clientShort], ["scope", scope], ["sitePlan", ""]];
    const ws = addSheet(wb, { name: "Thong tin", title: "Thông tin bìa, dự án", month, hint: `Ô để trống thì web giữ nguyên. Phạm vi công việc: mỗi dòng một mục (Alt + Enter). ${PHOTO_HINT}`, columns: [["Mục", 34], ["Nội dung", 90]], rows: keys.map(([key, value]) => [INFO_LABEL[key], value || null]) });
    keys.forEach(([key], index) => { ws.getCell(HEAD + 1 + index, 2).numFmt = "@"; if (/Image|sitePlan/.test(key)) ws.getRow(HEAD + 1 + index).height = 110; });
  } else if (part === "visit") {
    addSheet(wb, { name: "BGD di check", title: "BGĐ đi check site", month, height: 300, blank: 2, hint: `Chèn tối đa ${MAX_VISIT_PHOTOS} ảnh: Insert > Pictures > Place over Cells. Trên slide các ảnh tự xếp thành lưới.`, columns: [["Ảnh BGĐ đi check", 100]], rows: [[null]] });
  } else {
    addSheet(wb, { name: "Thiet bi moi, cu", title: "Thiết bị mới và cũ", month, hint: "Sửa cột Nhóm: Mới hoặc Cũ.", columns: [["STT", 6], ["Mã thiết bị", 46], ["Nhóm", 12]], rows: source.tools.map((item, index) => [index + 1, item.serial, item.group === "new" ? "Mới" : "Cũ"]) });
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
