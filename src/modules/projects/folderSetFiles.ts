import ExcelJS from "exceljs";
import { commonOf, lines, oneLine, OTHER_FIELDS, same, type SetArea, type SetBattery, type SetData, type SetEquipment, type SetKind, type SetOther, type SetPlan } from "./folderSet";
import { parseManpowerFile } from "./manpowerImport";
import { monthDays } from "./manpowerChart";
import { batteryRatio, nextMonth } from "./monthlyReport";

/** Đọc lại các file Excel của bộ dùng chung (đúng mẫu web đã xuất), và file "Ke hoach, IWP, ghi chu". */
function plain(value: ExcelJS.CellValue): string | number | Date | boolean | null {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || value instanceof Date) return value;
  if ("richText" in value) return value.richText.map((part) => part.text).join("");
  if ("formula" in value || "sharedFormula" in value) return plain((value as { result?: ExcelJS.CellValue }).result ?? null);
  if ("text" in value) return typeof value.text === "string" ? value.text : plain(value.text as ExcelJS.CellValue);
  return null;
}
const isFormula = (cell: ExcelJS.Cell) => cell.type === ExcelJS.ValueType.Formula;
const textAt = (ws: ExcelJS.Worksheet, row: number, col: number) => { const value = plain(ws.getCell(row, col).value); return value === null || value instanceof Date ? "" : lines(String(value)); };
function numberAt(ws: ExcelJS.Worksheet, row: number, col: number, max = 9999): number | null {
  const raw = plain(ws.getCell(row, col).value);
  if (raw === null || (typeof raw === "string" && !raw.trim())) return null;
  const value = typeof raw === "string" ? Number(raw.trim().replace(",", ".").replace(/%$/, "")) : Number(raw);
  if (raw instanceof Date || !Number.isFinite(value) || value < 0 || value > max) throw new Error(`Sheet ${ws.name}, ô ${ws.getCell(row, col).address}: "${String(raw)}" không phải số từ 0 đến ${max}.`);
  return value;
}
const whole = (ws: ExcelJS.Worksheet, row: number, col: number) => { const value = numberAt(ws, row, col); return value === null ? null : Math.floor(value); };
async function open(bytes: ArrayBuffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(bytes); } catch { throw new Error("Không mở được file (đang lưu dở hoặc bị hỏng)."); }
  return wb;
}

async function readPeople(bytes: ArrayBuffer): Promise<{ month: string; people: SetArea[] }> {
  const parsed = await parseManpowerFile(bytes);
  if (parsed.kind !== "chart") throw new Error("Không phải mẫu Manpower Chart tháng.");
  const days = monthDays(parsed.month);
  return { month: parsed.month, people: parsed.areas.map((area) => ({
    name: oneLine(area.name), ...commonOf(days.map((day) => area.counts[day.day] ?? 0)),
    tasks: area.tasks.filter((task) => task.name.trim()).map((task) => ({ name: oneLine(task.name), from: task.from, to: task.to === days.length ? "end" as const : task.to })),
  })) };
}

async function readEquipment(bytes: ArrayBuffer, month: string): Promise<SetEquipment[]> {
  const wb = await open(bytes);
  const sheet = (value: string) => wb.getWorksheet(`T${Number(value.slice(5, 7))}-${value.slice(0, 4)}`);
  const read = (ws: ExcelJS.Worksheet, value: string) => {
    const days = monthDays(value).length;
    const out: { label: string; counts: number[]; remark: string }[] = [];
    for (let row = 1; row <= ws.rowCount; row += 1) {
      const label = /^Danh sách sử dụng\s+(.+?)\s+tháng\s+\d+$/i.exec(oneLine(textAt(ws, row, 1)))?.[1];
      if (label) out.push({ label, counts: Array.from({ length: days }, (_, index) => whole(ws, row + 4, index + 2) ?? 0), remark: oneLine(textAt(ws, row + 4, days + 2)) });
    }
    return out;
  };
  const now = sheet(month), next = sheet(nextMonth(month));
  if (!now) throw new Error(`Thiếu sheet T${Number(month.slice(5, 7))}-${month.slice(0, 4)}.`);
  const later = next ? read(next, nextMonth(month)) : [];
  const rows = read(now, month);
  if (!rows.length) throw new Error('Không thấy bảng "Danh sách sử dụng …".');
  return rows.map((row) => { const at = later.findIndex((item) => same(item.label) === same(row.label)); const found = at >= 0 ? later.splice(at, 1)[0]! : null; const common = commonOf(row.counts); return { label: row.label, ...common, next: found ? commonOf(found.counts).count : common.count, remark: row.remark }; });
}

async function readBattery(bytes: ArrayBuffer): Promise<SetBattery> {
  const wb = await open(bytes);
  for (const ws of wb.worksheets) {
    let head = 0;
    for (let row = 1; row <= Math.min(ws.rowCount, 30) && !head; row += 1) if (/^stt$/i.test(textAt(ws, row, 1)) && /tên thiết bị/i.test(textAt(ws, row, 2))) head = row;
    if (!head) continue;
    /** Ô tỷ lệ: công thức hoặc trống = tự tính; gõ số thì lấy số đó (ô định dạng %). */
    const percent = (row: number) => { const cell = ws.getCell(row, 6); if (isFormula(cell)) return null; const value = numberAt(ws, row, 6, 100); return value === null ? null : Math.round(value * (typeof plain(cell.value) === "number" && value <= 1 ? 100 : 1) * 100) / 100; };
    const rows: SetBattery["rows"] = [];
    for (let row = head + 1; row <= ws.rowCount; row += 1) {
      if (/^tổng/i.test(textAt(ws, row, 1))) {
        const typed = percent(row), own = batteryRatio(rows);
        return { rows, percent: typed === null || (own !== null && Math.abs(own - typed) < 0.011) ? null : typed };
      }
      const name = oneLine(textAt(ws, row, 2));
      if (name) rows.push({ name, electric: whole(ws, row, 3) ?? 0, battery: whole(ws, row, 4) ?? 0, percent: percent(row) });
    }
    return { rows, percent: null };
  }
  throw new Error('Không thấy bảng có cột "STT", "Tên thiết bị".');
}

// ---------- Ke hoach, IWP, ghi chu ----------
const PLAN = "Ke hoach", OTHER = "IWP, ghi chu", FIRST = 4;
const PLAN_COLUMNS: readonly [string, number][] = [["Khu vực", 30], ["Số người tháng này", 14], ["Công việc tháng này", 60], ["Số người tháng sau", 14], ["Công việc tháng sau", 60]];
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
export async function buildContentWorkbook(data: Pick<SetData, "plan" | "other">): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, title: string, hint: string, columns: readonly [string, number][], rows: (string | number | null)[][]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: FIRST - 1 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    Object.assign(ws.getCell(1, 1), { value: title, font: { bold: true, size: 13 } });
    Object.assign(ws.getCell(2, 1), { value: hint, font: { italic: true, color: { argb: "FF666666" } } });
    columns.forEach(([text, width], index) => { ws.getColumn(index + 1).width = width; Object.assign(ws.getCell(FIRST - 1, index + 1), { value: text, font: { bold: true }, border: box, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } }, alignment: { vertical: "middle", horizontal: "center", wrapText: true } }); });
    rows.forEach((cells, at) => cells.forEach((value, index) => Object.assign(ws.getCell(FIRST + at, index + 1), { value, border: box, font: { bold: index === 0 }, alignment: { vertical: "top", wrapText: true, horizontal: typeof value === "number" ? "center" : "left" } })));
  };
  sheet(PLAN, "Kế hoạch thi công", "Mỗi khu vực một dòng. Hai cột tháng sau để trống nếu tháng sau không làm. Xuống dòng trong ô: Alt + Enter.", PLAN_COLUMNS, data.plan.map((row) => [row.area || null, row.workers, row.text || null, row.nextWorkers, row.nextText || null]));
  sheet(OTHER, "IWP, ghi chú", "Chỉ sửa cột Nội dung.", [["Mục", 44], ["Nội dung", 90]], OTHER_FIELDS.map(({ key, label }) => { const value = data.other[key]; return [label, typeof value === "boolean" ? (value ? "Có" : "Không") : value || null]; }));
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function readContent(bytes: ArrayBuffer): Promise<Partial<SetData>> {
  const wb = await open(bytes);
  const plan = wb.getWorksheet(PLAN), other = wb.getWorksheet(OTHER);
  if (!plan && !other) throw new Error(`Thiếu sheet "${PLAN}" và "${OTHER}".`);
  const out: Partial<SetData> = {};
  if (plan) {
    PLAN_COLUMNS.forEach(([text], index) => { if (same(textAt(plan, FIRST - 1, index + 1)) !== same(text)) throw new Error(`Sheet ${PLAN}: dòng ${FIRST - 1}, cột ${index + 1} phải là "${text}".`); });
    out.plan = [];
    for (let row = FIRST; row <= plan.rowCount; row += 1) {
      const item: SetPlan = { area: oneLine(textAt(plan, row, 1)), workers: whole(plan, row, 2), text: textAt(plan, row, 3), nextWorkers: whole(plan, row, 4), nextText: textAt(plan, row, 5) };
      if (!item.area && !item.text && !item.nextText) continue;
      if (item.text || item.nextWorkers === null && !item.nextText) item.workers ??= 0;
      if (item.nextText) item.nextWorkers ??= 0;
      out.plan.push(item);
    }
  }
  if (other) {
    const value = (key: keyof SetOther) => { const label = OTHER_FIELDS.find((field) => field.key === key)!.label; for (let row = FIRST; row <= other.rowCount; row += 1) if (same(textAt(other, row, 1)) === same(label)) return textAt(other, row, 2); return ""; };
    out.other = { iwpNeeded: /^(có|co|yes|x)$/i.test(value("iwpNeeded")), iwpNote: value("iwpNote"), equipment: value("equipment"), newEquipment: value("newEquipment"), measureNext: value("measureNext"), trainingNext: value("trainingNext"), inspectionNext: value("inspectionNext") };
  }
  return out;
}

/** month: tháng của bộ file (theo bản nhớ). Manpower Chart tự ghi tháng của nó. */
export async function readSetFile(kind: SetKind, bytes: ArrayBuffer, month: string): Promise<{ month: string; data: Partial<SetData> }> {
  if (kind === "manpower" || kind === "manpowerNext") { const { month: own, people } = await readPeople(bytes); return { month: own, data: { people } }; }
  if (kind === "equipment") return { month, data: { equipment: await readEquipment(bytes, month) } };
  if (kind === "battery") return { month, data: { battery: await readBattery(bytes) } };
  if (kind === "content") return { month, data: await readContent(bytes) };
  throw new Error("Web không đọc ngược được loại file này.");
}
