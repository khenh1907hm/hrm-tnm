import ExcelJS from "exceljs";
import JSZip from "jszip";
import { monthDays, newArea, type ManpowerArea, type ManpowerChart, type ManpowerSetup, type ManpowerSetupArea } from "./manpowerChart";
import { sameName, type ManpowerDetail } from "./manpowerDetail";

/**
 * Nhập Excel vào Manpower Chart bằng quy tắc đọc cố định (không dùng AI, không gửi file đi đâu):
 *  - Mẫu tháng (sheet có "Date No." và các khu vực đánh số La Mã).
 *  - Mẫu chi tiết (sheet có "SUBCON", "DETAIL OF WORKS", tháng / ngày / thứ theo cột).
 */
/** skipped: ngày bỏ trống ở giữa (trừ Chủ nhật, ngày nghỉ), chỉ ghi khi đọc file do web xuất. */
export type ParsedTask = { name: string; from: number | null; to: number | null; skipped?: number[] };
export type ParsedChart = {
  kind: "chart"; sheet: string; month: string; mainContractor: string; projectTitle: string; workItem: string; subcontractor: string; issuedOn: string; rev: string;
  areas: { name: string; counts: Record<number, number>; tasks: ParsedTask[] }[]; notes: string[];
};
export type ParsedRow = { zone: string; name: string; days: Record<string, number> };
export type ParsedDetails = { kind: "details"; sheet: string; areas: { name: string; rows: ParsedRow[] }[]; notes: string[] };
export type ParsedFile = ParsedChart | ParsedDetails;

const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];
const ROMAN = /^[IVXLC]+$/;
const pad = (value: number) => String(value).padStart(2, "0");
const plain = (value: unknown): unknown => {
  if (value === null || value === undefined) return null;
  if (typeof value !== "object" || value instanceof Date) return value;
  const box = value as { result?: unknown; richText?: { text: string }[]; text?: unknown; error?: unknown };
  if (box.richText) return box.richText.map((part) => part.text).join("");
  if ("result" in box) return plain(box.result);
  if (box.text !== undefined) return plain(box.text);
  return null;
};
const raw = (ws: ExcelJS.Worksheet, row: number, col: number) => plain(ws.getCell(row, col).value);
const textOf = (value: unknown) => (value === null || value === undefined || value instanceof Date ? "" : String(value).replace(/\s+/g, " ").trim());
const text = (ws: ExcelJS.Worksheet, row: number, col: number) => textOf(raw(ws, row, col));
const numberAt = (ws: ExcelJS.Worksheet, row: number, col: number): number | null => { const value = raw(ws, row, col); return typeof value === "number" && Number.isFinite(value) ? value : null; };
const isMaster = (ws: ExcelJS.Worksheet, row: number, col: number) => { const cell = ws.getCell(row, col); return !cell.isMerged || cell.master.address === cell.address; };

function find(ws: ExcelJS.Worksheet, test: (value: string) => boolean, maxCol = 60): { row: number; col: number } | null {
  const rows = Math.min(ws.rowCount, 400);
  for (let row = 1; row <= rows; row += 1) for (let col = 1; col <= Math.min(ws.columnCount, maxCol); col += 1) {
    const value = text(ws, row, col);
    if (value && test(value) && isMaster(ws, row, col)) return { row, col };
  }
  return null;
}
/** Ô có chữ đầu tiên bên phải nhãn (bỏ dấu ":" đứng riêng). */
function rightOf(ws: ExcelJS.Worksheet, at: { row: number; col: number }, span = 14): unknown {
  for (let col = at.col + 1; col <= at.col + span; col += 1) {
    if (!isMaster(ws, at.row, col)) continue;
    const value = raw(ws, at.row, col);
    if (value === null || textOf(value) === ":" ) { if (!(value instanceof Date)) continue; }
    return value;
  }
  return null;
}
const isoDate = (value: unknown) => (value instanceof Date ? value.toISOString().slice(0, 10) : "");

/**
 * Ô được tô màu thật (không phải trắng, xám Chủ nhật). Mẫu tô ở hàng công việc hoặc hàng kẻ mỏng ngay trên.
 * own: file do web xuất rồi người dùng sửa: nền của mẫu đã biết trước nên nhận cả màu nhạt, đen.
 */
function painted(ws: ExcelJS.Worksheet, row: number, col: number, own = false): boolean {
  const fill = ws.getCell(row, col).fill as ExcelJS.FillPattern | undefined;
  if (fill?.type !== "pattern" || fill.pattern !== "solid") return false;
  const color = fill.fgColor as { argb?: string; theme?: number; indexed?: number } | undefined;
  // Cột ngày nghỉ của file web xuất (manpowerWorkbook HOLIDAY) không phải ngày làm
  if (color?.argb?.toUpperCase() === "FFF8CBAD") return false;
  if (color?.argb) {
    const [r, g, b] = [2, 4, 6].map((at) => parseInt(color.argb!.slice(at, at + 2), 16)) as [number, number, number];
    if (own) return !["FFE7E6E6", "FFEBF1DE"].includes(color.argb.toUpperCase()) && (Math.max(r, g, b) - Math.min(r, g, b) > 12 || Math.max(r, g, b) < 150);
    return Math.max(r, g, b) - Math.min(r, g, b) > 60;
  }
  if (own && color?.indexed !== undefined) return ![1, 9, 22, 64, 65].includes(color.indexed);
  if (own && (color?.theme === 1 || color?.theme === 3)) return true;
  return color?.theme !== undefined && color.theme >= 4;
}

/** Mẫu tháng (file 1). */
export function parseChartSheet(ws: ExcelJS.Worksheet, own = false): ParsedChart | null {
  const dateNo = find(ws, (value) => /^date\s*no\.?$/i.test(value));
  if (!dateNo) return null;
  const days: { col: number; day: number }[] = [];
  let fixed = 0;
  for (let col = dateNo.col + 1; col <= ws.columnCount && days.length < 31; col += 1) {
    const next = days.length + 1;
    const day = numberAt(ws, dateNo.row, col);
    const date = raw(ws, dateNo.row - 1, col);
    // "Date No." gõ nhầm thì theo dòng ngày ngay trên
    if (day === next) days.push({ col, day });
    else if (days.length && date instanceof Date && date.getUTCDate() === next) { days.push({ col, day: next }); fixed += 1; }
    else if (days.length) break;
  }
  const yearAt = find(ws, (value) => /^year$/i.test(value));
  const monthAt = find(ws, (value) => /^month$/i.test(value));
  const year = yearAt ? Number(rightOf(ws, yearAt)) : NaN;
  const monthValue = monthAt ? rightOf(ws, monthAt) : null;
  const monthNo = monthValue instanceof Date ? monthValue.getUTCMonth() + 1 : typeof monthValue === "number" ? monthValue : MONTHS.indexOf(textOf(monthValue).slice(0, 3).toLowerCase()) + 1;
  if (!days.length || !(year > 2000 && year < 2200) || !(monthNo >= 1 && monthNo <= 12)) return null;
  const month = `${year}-${pad(monthNo)}`;
  const last = monthDays(month).length;
  const notes: string[] = [];
  if (fixed) notes.push(`${fixed} ô “Date No.” ghi sai số ngày: đã đọc theo dòng ngày phía trên.`);
  if (days.length !== last) notes.push(`File có ${days.length} ngày, tháng ${pad(monthNo)}/${year} có ${last} ngày: chỉ lấy các ngày có thật trong tháng.`);
  const head = (test: RegExp, span?: number) => { const at = find(ws, (value) => test.test(value)); return at ? rightOf(ws, at, span) : null; };

  // Cột "No." là cột đánh số; tên nằm ngay sau
  const noAt = find(ws, (value) => /^no\.?$/i.test(value)) ?? { row: dateNo.row, col: 2 };
  const areas: ParsedChart["areas"] = [];
  let undated = 0;
  for (let row = dateNo.row + 1; row <= Math.min(ws.rowCount, dateNo.row + 600); row += 1) {
    const mark = text(ws, row, noAt.col);
    const name = text(ws, row, noAt.col + 1);
    if (/total worker/i.test(`${name} ${text(ws, row, noAt.col + 2)}`)) break;
    if (!name) continue;
    if (ROMAN.test(mark)) {
      const counts: Record<number, number> = {};
      for (const { col, day } of days) { const value = numberAt(ws, row, col); if (day <= last && value !== null && value >= 0) counts[day] = Math.trunc(value); }
      areas.push({ name, counts, tasks: [] });
    } else if (/^\d+$/.test(mark) && areas.length) {
      const on = days.filter(({ col, day }) => day <= last && (painted(ws, row, col, own) || (!text(ws, row - 1, noAt.col) && painted(ws, row - 1, col, own)))).map((item) => item.day);
      if (!on.length) undated += 1;
      const skipped = own ? days.filter(({ col, day }) => day > on[0]! && day < on.at(-1)! && !on.includes(day) && !ws.getCell(row, col).isMerged && new Date(`${month}-${pad(day)}T00:00:00Z`).getUTCDay() !== 0).map((item) => item.day) : [];
      areas.at(-1)!.tasks.push({ name: name.replace(/^công việc\s*\d*\s*:\s*/i, "").trim(), from: on[0] ?? null, to: on.at(-1) ?? null, ...(skipped.length ? { skipped } : {}) });
    }
  }
  if (!areas.length) return null;
  if (undated) notes.push(`${undated} công việc trong file không tô ngày: nhập xong chọn lại từ ngày, đến ngày.`);
  return {
    kind: "chart", sheet: ws.name, month, mainContractor: textOf(head(/^main contractor/i)), projectTitle: textOf(head(/^project title/i)), workItem: textOf(head(/^work item/i)),
    subcontractor: textOf(head(/^subcontractor/i, 8)), issuedOn: isoDate(head(/^date\s*:?$/i, 8)), rev: textOf(head(/^rev\.?$/i, 8)), areas, notes,
  };
}

/** Mẫu chi tiết (file 2). */
export function parseDetailSheet(ws: ExcelJS.Worksheet): ParsedDetails | null {
  const works = find(ws, (value) => /^detail of works?$/i.test(value), 12);
  if (!works) return null;
  const nameCol = works.col;
  const zoneCol = Math.max(1, nameCol - 1);
  const monthRow = works.row, dayRow = works.row + 1, weekRow = works.row + 2;
  const notes: string[] = [];
  const columns = new Map<number, string>();
  let head: Date | null = null;
  let newest = 0;
  let stale = false;
  const staleColumns: number[] = [];
  let staleCells = 0;
  const wrongWeekdays = new Set<string>();
  const WEEK = ["SU", "M", "T", "W", "TH", "F", "S"];
  for (let col = nameCol + 1; col <= ws.columnCount; col += 1) {
    const value = raw(ws, monthRow, col);
    // Tháng đi lùi = phần thừa của mẫu cũ: bỏ cho tới khi gặp tháng mới hơn
    if (value instanceof Date) { head = value; stale = value.getTime() < newest; newest = Math.max(newest, value.getTime()); }
    const day = numberAt(ws, dayRow, col);
    if (!head || day === null) continue;
    if (stale) { staleColumns.push(col); continue; }
    const month = `${head.getUTCFullYear()}-${pad(head.getUTCMonth() + 1)}`;
    if (day < 1 || day > monthDays(month).length) continue;
    const iso = `${month}-${pad(day)}`;
    columns.set(col, iso);
  }
  if (!columns.size) return null;

  type Raw = { zoneLabel: string; name: string; days: Record<string, number> };
  const areas: { name: string; raws: Raw[] }[] = [];
  let expectArea = true;
  let merged = "";
  for (let row = weekRow + 1; row <= Math.min(ws.rowCount, weekRow + 1500); row += 1) {
    const name = text(ws, row, nameCol);
    const zoneMaster = isMaster(ws, row, zoneCol);
    const zoneText = text(ws, row, zoneCol);
    if (/^total\s*man\s*power/i.test(name)) break;
    if (/^man\s*power$/i.test(name)) { expectArea = true; continue; }
    const days: Record<string, number> = {};
    for (const [col, iso] of columns) {
      const value = numberAt(ws, row, col);
      if (value === null || value <= 0) continue;
      days[iso] = Math.trunc(value);
      const label = text(ws, weekRow, col).toUpperCase();
      const real = new Date(`${iso}T00:00:00Z`).getUTCDay();
      if (label && label !== WEEK[real]) wrongWeekdays.add(iso);
    }
    if (name) staleCells += staleColumns.filter((col) => (numberAt(ws, row, col) ?? 0) > 0).length;
    if (!name) continue;
    if (expectArea && zoneMaster && !Object.keys(days).length) { areas.push({ name, raws: [] }); expectArea = false; merged = ""; continue; }
    if (!areas.length) areas.push({ name: "Khu vực", raws: [] });
    expectArea = false;
    if (zoneMaster) merged = zoneText;
    areas.at(-1)!.raws.push({ zoneLabel: zoneMaster ? zoneText : merged, name, days });
  }
  const parsed = areas.filter((area) => area.raws.length).map((area) => ({ name: area.name, rows: zoned(area.raws) }));
  if (!parsed.length) return null;
  if (wrongWeekdays.size) notes.push(`Từ ngày ${[...wrongWeekdays].sort()[0]!.split("-").reverse().join("/")}, thứ trong tuần ghi trong file không khớp lịch thật (${wrongWeekdays.size} ngày có người; thường do file thiếu cột ngày 31): đã nhập theo ngày và tháng ghi trong file, hãy kiểm tra lại.`);
  if (staleCells) notes.push(`${staleCells} ô số người nằm ở các cột tháng cũ còn sót của mẫu: không nhập.`);
  const months = [...new Set(parsed.flatMap((area) => area.rows.flatMap((row) => Object.keys(row.days).map((iso) => iso.slice(0, 7)))))].sort();
  if (months.length > 1 && Number(months.at(-1)!.slice(0, 4)) - Number(months[0]!.slice(0, 4)) > 2) notes.push(`File có số người ở các tháng cách xa nhau (${months[0]} đến ${months.at(-1)}): kiểm tra lại tiêu đề tháng trong file.`);
  const empty = parsed.reduce((sum, area) => sum + area.rows.filter((row) => !Object.keys(row.days).length).length, 0);
  if (empty) notes.push(`${empty} hạng mục chưa có số người: vẫn nhập, điền ngày sau.`);
  return { kind: "details", sheet: ws.name, areas: parsed, notes };
}

/** Dòng không ghi zone: theo zone ngay trên; nếu hạng mục trùng với zone trên thì thuộc zone ngay dưới. T&C là của cả khu vực. */
function zoned(raws: readonly { zoneLabel: string; name: string; days: Record<string, number> }[]): ParsedRow[] {
  let zone = "";
  let seen = new Set<string>();
  return raws.map((row, index) => {
    const key = row.name.toLowerCase();
    const label = row.zoneLabel.replace(/\s*(?=zone\s)/gi, " ").trim().replace(/\s+(?=zone\s)/gi, ", ").replace(/,\s*,/g, ",");
    if (label) { if (label !== zone) { zone = label; seen = new Set(); } }
    else if (seen.has(key)) {
      const next = raws.slice(index + 1).find((item) => item.zoneLabel);
      if (next) { zone = next.zoneLabel.replace(/\s+(?=zone\s)/gi, ", "); seen = new Set(); }
    }
    seen.add(key);
    return { zone: !label && /^t\s*&\s*c/i.test(row.name) ? "" : zone, name: row.name, days: row.days };
  });
}

/** Mở file .xlsx (bỏ hình, biểu đồ để đọc được mọi file) và nhận ra mẫu. */
/** Mở file Excel chỉ lấy ô và màu (bỏ biểu đồ, ảnh, định dạng phụ mà ExcelJS không đọc được). */
export async function loadCells(bytes: ArrayBuffer | Uint8Array): Promise<ExcelJS.Workbook> {
  const zip = await JSZip.loadAsync(bytes).catch(() => { throw new Error("Không mở được file. Hãy lưu lại dạng Excel (.xlsx) rồi thử lại."); });
  for (const path of Object.keys(zip.files)) {
    if (/^xl\/(drawings|charts|media|comments|externalLinks|printerSettings)/.test(path) || /^xl\/worksheets\/_rels\//.test(path)) zip.remove(path);
    else if (/^xl\/worksheets\/sheet\d+\.xml$/.test(path)) {
      const xml = await zip.file(path)!.async("string");
      zip.file(path, xml.replace(/<(drawing|legacyDrawing|legacyDrawingHF|picture|oleObjects|controls|extLst|conditionalFormatting|dataValidations|hyperlinks|tableParts)\b[^>]*?\/>/g, "").replace(/<(oleObjects|controls|extLst|conditionalFormatting|dataValidations|hyperlinks|tableParts)\b[\s\S]*?<\/\1>/g, ""));
    }
  }
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await zip.generateAsync({ type: "arraybuffer" }));
  return wb;
}
export async function parseManpowerFile(bytes: ArrayBuffer | Uint8Array, own = false): Promise<ParsedFile> {
  const wb = await loadCells(bytes);
  const sheets = wb.worksheets.filter((ws) => ws.state === "visible");
  for (const ws of sheets) { const found = parseChartSheet(ws, own) ?? parseDetailSheet(ws); if (found) return found; }
  throw new Error("Không nhận ra mẫu. Cần file Manpower Chart tháng (có dòng “Date No.”) hoặc file chi tiết (có cột “DETAIL OF WORKS”).");
}

// ───────── Đưa dữ liệu đọc được vào dự án
/** Số người hay gặp nhất của hàng. */
function commonCount(counts: Record<number, number>): number {
  const tally = new Map<number, number>();
  for (const value of Object.values(counts)) tally.set(value, (tally.get(value) ?? 0) + 1);
  return [...tally].sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0;
}

/** Mẫu tháng → bảng của tháng + thiết lập có thêm khu vực, công việc mới (khớp theo tên). */
export function applyChartImport(parsed: ParsedChart, setup: ManpowerSetup, uid: () => string): { setup: ManpowerSetup; chart: ManpowerChart } {
  const setupAreas: ManpowerSetupArea[] = setup.areas.map((area) => ({ ...area, tasks: [...area.tasks] }));
  const areas = parsed.areas.map((item): ManpowerArea => {
    const count = commonCount(item.counts);
    let own = setupAreas.find((area) => sameName(area.name, item.name));
    if (!own) { own = { id: uid(), name: item.name, count, tasks: [] }; setupAreas.push(own); }
    const used = new Set<string>();
    const tasks = item.tasks.map((task) => {
      let match = own.tasks.find((other) => !used.has(other.id) && sameName(other.name, task.name));
      if (!match) { match = { id: uid(), name: task.name }; own.tasks.push(match); }
      used.add(match.id);
      return { id: match.id, name: task.name, from: task.from, to: task.to };
    });
    const days = Object.fromEntries(monthDays(parsed.month).filter((day) => (item.counts[day.day] ?? 0) !== count).map((day) => [String(day.day), item.counts[day.day] ?? 0]));
    return { ...newArea(own.id, own.name, count), days, tasks };
  });
  return {
    setup: {
      mainContractor: setup.mainContractor || parsed.mainContractor, projectTitle: setup.projectTitle || parsed.projectTitle, workItem: setup.workItem || parsed.workItem,
      subcontractor: setup.subcontractor || parsed.subcontractor, areas: setupAreas,
    },
    chart: { month: parsed.month, issuedOn: parsed.issuedOn, rev: parsed.rev, areas },
  };
}

/** Khu vực có sẵn hợp với tên trong file: cùng tên, cùng số tầng ("1 FL" ↔ "Khu vực tầng 1F"), hoặc bên ngoài ("EXTERNAL" ↔ "ngoài"). */
export function suggestArea(name: string, areas: readonly ManpowerSetupArea[]): string | null {
  const same = areas.find((area) => sameName(area.name, name));
  if (same) return same.id;
  const floor = (value: string) => /(?:^|[^\d])(\d+)\s*f(?:l|loor)?(?![a-z])/i.exec(value)?.[1] ?? /tầng\s*(\d+)/i.exec(value)?.[1] ?? null;
  const mine = floor(name);
  if (mine) return areas.find((area) => floor(area.name) === mine)?.id ?? null;
  if (/external|outside|ngoài/i.test(name)) return areas.find((area) => /external|outside|ngoài/i.test(area.name))?.id ?? null;
  return null;
}
/** Tên hạng mục khác nhau trong một khu vực của file. */
export const worksOf = (area: ParsedDetails["areas"][number]) => area.rows.reduce<string[]>((out, row) => (out.some((name) => sameName(name, row.name)) ? out : [...out, row.name]), []);

/** areas[i]: id khu vực có sẵn hoặc null = tạo mới; tasks[i][hạng mục]: id công việc có sẵn, không có = công việc mới cùng tên hạng mục. */
export type DetailMapping = { areas: (string | null)[]; tasks: Record<string, string>[] };
/** Mẫu chi tiết → detail của dự án. Khu vực được ghép thì detail cũ của khu vực đó được thay bằng file. */
export function applyDetailImport(parsed: ParsedDetails, mapping: DetailMapping, setup: ManpowerSetup, details: readonly ManpowerDetail[], uid: () => string): { setup: ManpowerSetup; details: ManpowerDetail[] } {
  const setupAreas: ManpowerSetupArea[] = setup.areas.map((area) => ({ ...area, tasks: [...area.tasks] }));
  const touched = new Set(mapping.areas.filter((id): id is string => id !== null));
  const added: ManpowerDetail[] = [];
  parsed.areas.forEach((item, index) => {
    let own = setupAreas.find((area) => area.id === mapping.areas[index]);
    if (!own) { own = { id: uid(), name: item.name, count: 0, tasks: [] }; setupAreas.push(own); }
    const ids = new Map<string, string>();
    for (const work of worksOf(item)) {
      const chosen = own.tasks.find((task) => task.id === mapping.tasks[index]?.[work]) ?? own.tasks.find((task) => sameName(task.name, work));
      const id = chosen?.id ?? uid();
      if (!chosen) own.tasks.push({ id, name: work });
      ids.set(work.toLowerCase(), id);
    }
    for (const row of item.rows) {
      const taskId = ids.get(row.name.toLowerCase()) ?? [...ids].find(([name]) => sameName(name, row.name))![1];
      added.push({ id: uid(), areaId: own.id, taskId, zone: row.zone, name: row.name, days: { ...row.days } });
    }
  });
  return { setup: { ...setup, areas: setupAreas }, details: [...details.filter((item) => !touched.has(item.areaId)), ...added] };
}
