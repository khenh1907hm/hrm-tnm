import ExcelJS from "exceljs";
import { commonOf, lines, oneLine, OTHER_FIELDS, same, type SetArea, type SetBattery, type SetData, type SetEquipment, type SetKind, type SetCheck, type SetInspection, type SetOther, type SetPlan, type SetProgress, type SetTraining, trainingOf } from "./folderSet";
import { loadCells, parseChartSheet, parseManpowerFile } from "./manpowerImport";
import { monthDays } from "./manpowerChart";
import { MAX_IWP_PHOTOS, MAX_PHOTOS, clockText, nextMonth } from "./monthlyReport";
import { ITEM_KEYS, parseToolCheckWorkbook, type ImportedPhoto, type LoadedImage } from "./toolCheck";
import { FIRST_PERSON, FRAMES } from "./trainingWorkbook";

/** Đọc lại các file Excel của bộ dùng chung (đúng mẫu web đã xuất), và file "Ke hoach, IWP, ghi chu". */
export function plain(value: ExcelJS.CellValue): string | number | Date | boolean | null {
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
export async function open(bytes: ArrayBuffer) {
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(bytes); } catch { throw new Error("Không mở được file (đang lưu dở hoặc bị hỏng)."); }
  return wb;
}

async function readPeople(bytes: ArrayBuffer, notes: string[]): Promise<{ month: string; people: SetArea[] }> {
  const parsed = await parseManpowerFile(bytes, true);
  if (parsed.kind !== "chart") throw new Error("Không phải mẫu Manpower Chart tháng.");
  const days = monthDays(parsed.month);
  for (const area of parsed.areas) for (const task of area.tasks) if (task.skipped) notes.push(`${oneLine(area.name)} · ${oneLine(task.name)}: ngày ${task.skipped.join(", ")} không tô màu, nhưng web chỉ ghi được một khoảng liền nên tính từ ngày ${task.from} đến ngày ${task.to}.`);
  return { month: parsed.month, people: parsed.areas.map((area) => ({
    name: oneLine(area.name), ...commonOf(days.map((day) => area.counts[day.day] ?? 0)),
    tasks: area.tasks.filter((task) => task.name.trim()).map((task) => ({ name: oneLine(task.name), from: task.from, to: task.to === days.length ? "end" as const : task.to })),
  })) };
}

const EQUIPMENT_TITLE = /^Danh sách sử dụng\s+(.+?)\s+tháng\s+(\d+)$/i;
async function readEquipment(bytes: ArrayBuffer, month: string): Promise<SetEquipment[]> {
  const wb = await loadCells(bytes);
  const sheet = (value: string) => wb.getWorksheet(`T${Number(value.slice(5, 7))}-${value.slice(0, 4)}`);
  const read = (ws: ExcelJS.Worksheet, value: string) => {
    const days = monthDays(value).length;
    const out: { label: string; counts: (number | null)[]; remark: string }[] = [];
    for (let row = 1; row <= ws.rowCount; row += 1) {
      const label = EQUIPMENT_TITLE.exec(oneLine(textAt(ws, row, 1)))?.[1];
      if (label) out.push({ label, counts: Array.from({ length: days }, (_, index) => whole(ws, row + 4, index + 2)), remark: oneLine(textAt(ws, row + 4, days + 2)) });
    }
    return out;
  };
  // Sheet bị đổi tên: tìm theo dòng tiêu đề "Danh sách sử dụng … tháng n"
  const titled = (value: string) => wb.worksheets.find((ws) => { for (let row = 1; row <= Math.min(ws.rowCount, 12); row += 1) { const no = EQUIPMENT_TITLE.exec(oneLine(textAt(ws, row, 1)))?.[2]; if (no) return Number(no) === Number(value.slice(5, 7)); } return false; });
  const now = sheet(month) ?? titled(month), next = sheet(nextMonth(month)) ?? titled(nextMonth(month));
  if (!now) throw new Error(`Thiếu sheet T${Number(month.slice(5, 7))}-${month.slice(0, 4)}.`);
  const later = next ? read(next, nextMonth(month)) : [];
  const rows = read(now, month);
  if (!rows.length) throw new Error('Không thấy bảng "Danh sách sử dụng …".');
  return rows.map((row) => { const at = later.findIndex((item) => same(item.label) === same(row.label)); const found = at >= 0 ? later.splice(at, 1)[0]! : null; const next = found?.counts.filter((value) => value !== null) ?? []; return { label: row.label, ...commonOf(row.counts.map((value) => value ?? 0)), next: next.length ? commonOf(next).count : null, remark: row.remark }; });
}

export async function readBattery(bytes: ArrayBuffer): Promise<SetBattery> {
  const wb = await loadCells(bytes);
  for (const ws of wb.worksheets) {
    let head = 0;
    for (let row = 1; row <= Math.min(ws.rowCount, 30) && !head; row += 1) if (/^stt$/i.test(textAt(ws, row, 1)) && /tên thiết bị/i.test(textAt(ws, row, 2))) head = row;
    if (!head) continue;
    /**
     * Ô tỷ lệ là số người lập gõ (ô %, số thường, hoặc chữ như "95.34 >81% ==>Đạt"); file tự làm có công thức thì lấy kết quả đang hiện.
     * Công thức chia IF(E8=0,"",D8/E8) do web bản cũ tự ghi, không phải số người lập nhập nên bỏ qua.
     */
    const percent = (row: number) => {
      const cell = ws.getCell(row, 6), raw = plain(cell.value);
      if (isFormula(cell) && /^IF\(E\d+=0,"",D\d+\/E\d+\)$/i.test(cell.formula.replace(/\s/g, ""))) return null;
      const lead = typeof raw === "string" ? /^\s*(\d+(?:[.,]\d+)?)\s*(?:%|[><=≥≤(]|$)/.exec(raw)?.[1] : undefined;
      const value = lead ? Number(lead.replace(",", ".")) : numberAt(ws, row, 6, 100);
      if (value !== null && value > 100) throw new Error(`Sheet ${ws.name}, ô ${cell.address}: "${String(raw)}" không phải số từ 0 đến 100.`);
      return value === null ? null : value * (typeof raw === "number" && value <= 1 ? 100 : 1);
    };
    const round = (value: number | null) => (value === null ? null : Math.round(value * 100) / 100);
    const rows: SetBattery["rows"] = [];
    for (let row = head + 1; row <= ws.rowCount; row += 1) {
      // Ô Tổng không đọc: web tự lấy trung bình các dòng
      if (/^tổng/i.test(textAt(ws, row, 1))) return { rows };
      const name = oneLine(textAt(ws, row, 2));
      if (name) rows.push({ name, electric: whole(ws, row, 3) ?? 0, battery: whole(ws, row, 4) ?? 0, percent: round(percent(row)) });
    }
    return { rows };
  }
  throw new Error('Không thấy bảng có cột "STT", "Tên thiết bị".');
}

// ---------- Ảnh trong file ----------
/** Đổi ảnh nằm trong file thành mã ảnh: đường dẫn trong kho nếu là ảnh web đã ghi, "new:…" nếu là ảnh mới. */
export type PhotoToken = (photo: ImportedPhoto) => Promise<string>;
const READABLE = /^(png|jpe?g|gif|bmp|webp)$/i;
/** Ảnh trên sheet theo vị trí góc trên trái (cộng một chút cho ảnh đặt hơi lệch lên ô trước), từ trái sang, trên xuống. */
const EMU = 9525;
/** Vị trí góc trên trái của ảnh theo ô (0-based, phần lẻ là phần của ô). exceljs tự tính phần lẻ sai theo cỡ cột, dòng nên lấy số gốc trong file. */
function placeOf(ws: ExcelJS.Worksheet, tl: ExcelJS.Anchor) {
  const width = (ws.getColumn(tl.nativeCol + 1).width ?? 9) * 7 + 5, height = (ws.getRow(tl.nativeRow + 1).height ?? 15) * 4 / 3;
  return { col: tl.nativeCol + Math.min(0.99, tl.nativeColOff / EMU / width), row: tl.nativeRow + Math.min(0.99, tl.nativeRowOff / EMU / height) };
}
export async function imagesOf(wb: ExcelJS.Workbook, ws: ExcelJS.Worksheet, token: PhotoToken, notes: string[]) {
  const out: { row: number; col: number; token: string }[] = [];
  const placed = ws.getImages().map((image) => ({ image, at: placeOf(ws, (image.range as { tl: ExcelJS.Anchor }).tl) })).sort((a, b) => Math.floor(a.at.row + 0.2) - Math.floor(b.at.row + 0.2) || a.at.col - b.at.col);
  for (const { image, at } of placed) {
    const media = wb.getImage(Number(image.imageId));
    if (!media?.buffer || !READABLE.test(String(media.extension))) { notes.push(`Sheet ${ws.name}: có ảnh loại ${media?.extension ?? "lạ"} không đọc được, dùng ảnh JPG hoặc PNG.`); continue; }
    out.push({ row: Math.floor(at.row + 0.2) + 1, col: Math.floor(at.col + 0.05) + 1, token: await token({ buffer: (media.buffer as unknown as Uint8Array).slice().buffer as ArrayBuffer, extension: media.extension }) });
  }
  return out;
}

// ---------- Ke hoach, IWP, ghi chu ----------
const PLAN = "Ke hoach", PROGRESS = "Tien do", OTHER = "IWP, ghi chu", FIRST = 4;
const PHOTO_WIDTH = 62, THUMB = 104;
const PLAN_COLUMNS: readonly [string, number][] = [["Khu vực", 30], ["Số người tháng sau", 14], ["Công việc tháng sau", 60], ["Ảnh tháng sau", PHOTO_WIDTH]];
/** File của bản web trước có thêm các cột "tháng này" (nay là sheet Tien do). */
const OLD_PLAN_COLUMNS: readonly [string, number][] = [["Khu vực", 30], ["Số người tháng này", 14], ["Công việc tháng này", 60], ["Số người tháng sau", 14], ["Công việc tháng sau", 60], ["Ảnh tháng này", PHOTO_WIDTH], ["Ảnh tháng sau", PHOTO_WIDTH]];
const PROGRESS_COLUMNS: readonly [string, number][] = [["Khu vực", 30], ["Công việc đã làm", 60], ["Ảnh", PHOTO_WIDTH]];
const IWP_PHOTOS = "Ảnh IWP";
const HINT = "Thêm ảnh: Insert > Pictures, chọn Place over Cells, đặt góc trên bên trái của ảnh vào ô Ảnh.";
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } };
const box = { top: thin, left: thin, bottom: thin, right: thin };
type Value = string | number | null | { photos: readonly string[] };
export async function buildContentWorkbook(data: Pick<SetData, "plan" | "other" | "progress">, images: ReadonlyMap<string, LoadedImage> = new Map()): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const sheet = (name: string, title: string, hint: string, columns: readonly [string, number][], rows: Value[][]) => {
    const ws = wb.addWorksheet(name, { views: [{ state: "frozen", ySplit: FIRST - 1 }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    Object.assign(ws.getCell(1, 1), { value: title, font: { bold: true, size: 13 } });
    Object.assign(ws.getCell(2, 1), { value: hint, font: { italic: true, color: { argb: "FF666666" } } });
    columns.forEach(([text, width], index) => { ws.getColumn(index + 1).width = width; Object.assign(ws.getCell(FIRST - 1, index + 1), { value: text, font: { bold: true }, border: box, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCE6F1" } }, alignment: { vertical: "middle", horizontal: "center", wrapText: true } }); });
    rows.forEach((cells, at) => {
      const row = FIRST + at;
      const textLines = Math.max(1, ...cells.map((value) => (typeof value === "string" ? value.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 58)), 0) : 1)));
      if (cells.some((value) => value && typeof value === "object" && value.photos.some((path) => images.has(path)))) ws.getRow(row).height = Math.max(84, textLines * 15 + 4);
      cells.forEach((value, index) => {
        const photos = value && typeof value === "object" ? value.photos : null;
        Object.assign(ws.getCell(row, index + 1), { value: photos ? null : value, border: box, font: { bold: index === 0 }, alignment: { vertical: "top", wrapText: true, horizontal: typeof value === "number" ? "center" : "left" } });
        (photos ?? []).flatMap((path) => images.get(path) ?? []).forEach((image, order) => {
          const scale = Math.min((THUMB - 6) / image.width, (THUMB - 6) / image.height);
          const id = wb.addImage({ buffer: image.buffer as ExcelJS.Buffer, extension: "jpeg" });
          ws.addImage(id, { tl: { nativeCol: index, nativeColOff: (4 + order * THUMB) * EMU, nativeRow: row - 1, nativeRowOff: 4 * EMU } as ExcelJS.Anchor, ext: { width: Math.round(image.width * scale), height: Math.round(image.height * scale) }, editAs: "oneCell" });
        });
      });
    });
  };
  sheet(PLAN, "Kế hoạch thi công tháng sau", `Mỗi khu vực một dòng. Xuống dòng trong ô: Alt + Enter. ${HINT}`, PLAN_COLUMNS, data.plan.map((row) => [row.area || null, row.nextWorkers, row.nextText || null, { photos: row.nextPhotos ?? [] }]));
  sheet(PROGRESS, "Công việc đã thực hiện trong tháng báo cáo", `Mỗi khu vực một dòng. ${HINT}`, PROGRESS_COLUMNS, (data.progress ?? []).map((row) => [row.area || null, row.text || null, { photos: row.photos ?? [] }]));
  sheet(OTHER, "IWP, ghi chú", `Chỉ sửa cột Nội dung. ${HINT}`, [["Mục", 44], ["Nội dung", 95]], [
    ...OTHER_FIELDS.map(({ key, label }) => { const value = data.other[key]; return [label, typeof value === "boolean" ? (value ? "Có" : "Không") : value || null]; }),
    [IWP_PHOTOS, { photos: data.other.iwpPhotos ?? [] }],
  ]);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function readContent(bytes: ArrayBuffer, token: PhotoToken, notes: string[]): Promise<Partial<SetData>> {
  const wb = await open(bytes);
  const plan = wb.getWorksheet(PLAN), progress = wb.getWorksheet(PROGRESS), other = wb.getWorksheet(OTHER);
  if (!plan && !other && !progress) throw new Error(`Thiếu sheet "${PLAN}" và "${OTHER}".`);
  /** Số cột ảnh có trong sheet (bản cũ không có cột ảnh). */
  const check = (ws: ExcelJS.Worksheet, columns: readonly [string, number][], need: number) => columns.filter(([text], index) => {
    const ok = same(textAt(ws, FIRST - 1, index + 1)) === same(text);
    if (!ok && index < need) throw new Error(`Sheet ${ws.name}: dòng ${FIRST - 1}, cột ${index + 1} phải là "${text}".`);
    return ok;
  }).length;
  const photosAt = (ws: ExcelJS.Worksheet, images: { row: number; col: number; token: string }[], row: number, col: number, max: number) => {
    const found = images.filter((image) => image.row === row && image.col === col);
    if (found.length > max) notes.push(`Sheet ${ws.name}, dòng ${row}: chỉ lấy ${max} ảnh đầu.`);
    return found.slice(0, max).map((image) => image.token);
  };
  const strays = (ws: ExcelJS.Worksheet, images: { row: number; col: number }[], ok: (row: number, col: number) => boolean) => { const lost = images.filter((image) => !ok(image.row, image.col)); if (lost.length) notes.push(`Sheet ${ws.name}: ${lost.length} ảnh nằm ngoài ô Ảnh nên không lấy (${lost.map((image) => ws.getCell(image.row, image.col).address).join(", ")}).`); };
  const out: Partial<SetData> = {};
  if (plan) {
    const old = same(textAt(plan, FIRST - 1, 2)) === same(OLD_PLAN_COLUMNS[1]![0]);
    const withPhotos = old ? check(plan, OLD_PLAN_COLUMNS, 5) === 7 : check(plan, PLAN_COLUMNS, 4) === 4;
    const at = old ? { workers: 4, text: 5, photos: 7 } : { workers: 2, text: 3, photos: 4 };
    let unused = 0;
    const images = await imagesOf(wb, plan, token, notes);
    const rows = new Set<number>();
    out.plan = [];
    for (let row = FIRST; row <= Math.max(plan.rowCount, ...images.map((image) => image.row)); row += 1) {
      const nextPhotos = photosAt(plan, images, row, at.photos, MAX_PHOTOS);
      const item: SetPlan = { area: oneLine(textAt(plan, row, 1)), workers: null, text: "", nextWorkers: whole(plan, row, at.workers), nextText: textAt(plan, row, at.text), ...(withPhotos ? { photos: [], nextPhotos } : {}) };
      if (old && (textAt(plan, row, 3) || images.some((image) => image.row === row && image.col === 6))) unused += 1;
      if (old && item.area) rows.add(row);
      if (old ? item.nextWorkers === null && !item.nextText && !nextPhotos.length : !item.area && !item.nextText) continue;
      item.nextWorkers ??= 0;
      rows.add(row);
      out.plan.push(item);
    }
    strays(plan, images, (row, col) => withPhotos && rows.has(row) && (col === at.photos || (old && col === 6)));
    if (unused) notes.push(`Sheet ${PLAN}: ${unused} công việc ở cột "tháng này" không lấy, vì báo cáo chỉ còn việc đã làm (sheet ${PROGRESS}) và kế hoạch tháng sau.`);
  }
  if (progress) {
    check(progress, PROGRESS_COLUMNS, 3);
    const images = await imagesOf(wb, progress, token, notes);
    const rows = new Set<number>();
    out.progress = [];
    for (let row = FIRST; row <= progress.rowCount; row += 1) {
      const item: SetProgress = { area: oneLine(textAt(progress, row, 1)), text: textAt(progress, row, 2), photos: photosAt(progress, images, row, 3, MAX_PHOTOS) };
      if (!item.area && !item.text) continue;
      rows.add(row);
      out.progress.push(item);
    }
    strays(progress, images, (row, col) => rows.has(row) && col === 3);
  }
  if (other) {
    const rowOf = (label: string) => { for (let row = FIRST; row <= other.rowCount; row += 1) if (same(textAt(other, row, 1)) === same(label)) return row; return 0; };
    const value = (key: keyof SetOther) => { const row = rowOf(OTHER_FIELDS.find((field) => field.key === key)!.label); return row ? textAt(other, row, 2) : ""; };
    const at = rowOf(IWP_PHOTOS);
    const images = await imagesOf(wb, other, token, notes);
    strays(other, images, (row, col) => row === at && col === 2);
    out.other = { iwpNeeded: /^(có|co|yes|x)$/i.test(value("iwpNeeded")), iwpNote: value("iwpNote"), equipment: value("equipment"), newEquipment: value("newEquipment"), measureNext: value("measureNext"), trainingNext: value("trainingNext"), inspectionNext: value("inspectionNext"), ...(at ? { iwpPhotos: photosAt(other, images, at, 2, MAX_IWP_PHOTOS) } : {}) };
  }
  return out;
}

/** month: tháng của bộ file (theo bản nhớ). Manpower Chart tự ghi tháng của nó. notes: chỗ không lấy được, để báo người dùng. */
export async function readSetFile(kind: SetKind, bytes: ArrayBuffer, month: string, token: PhotoToken): Promise<{ month: string; data: Partial<SetData>; notes: string[] }> {
  const notes: string[] = [];
  if (kind === "manpower" || kind === "manpowerNext") { const { month: own, people } = await readPeople(bytes, notes); return { month: own, data: { people }, notes }; }
  if (kind === "equipment") return { month, data: { equipment: await readEquipment(bytes, month) }, notes };
  if (kind === "battery") return { month, data: { battery: await readBattery(bytes) }, notes };
  if (kind === "content") return { month, data: await readContent(bytes, token, notes), notes };
  throw new Error("Web không đọc ngược được loại file này.");
}

export async function readCheckFile(bytes: ArrayBuffer, token: PhotoToken): Promise<SetCheck> {
  const file = await parseToolCheckWorkbook(bytes);
  const rows: SetCheck["rows"] = [];
  for (const { images, ...row } of file.rows) {
    const photos: SetCheck["rows"][number]["photos"] = {};
    for (const key of ITEM_KEYS) if (images[key]) photos[key] = await token(images[key]);
    rows.push({ serial: oneLine(row.serial), subcon: oneLine(row.subcon), result: row.result, note: oneLine(row.note), items: row.items, photos });
  }
  return { date: file.date ?? "", checkedBy: oneLine(file.checkedBy), rows };
}

export const isoOf = (value: ExcelJS.CellValue): string => {
  const raw = plain(value);
  if (raw instanceof Date) return raw.toISOString().slice(0, 10);
  // Ngày nằm trong ô chưa định dạng ngày: Excel lưu thành số ngày kể từ 30/12/1899
  if (typeof raw === "number" && raw > 36526 && raw < 73050) return new Date(Date.UTC(1899, 11, 30) + Math.floor(raw) * 86400000).toISOString().slice(0, 10);
  const found = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(String(raw ?? ""));
  return found ? `${found[3]}-${found[2]!.padStart(2, "0")}-${found[1]!.padStart(2, "0")}` : "";
};
/** Báo cáo huấn luyện BC-04-F07 (đúng vị trí trainingWorkbook.ts đã điền). */
export async function readTrainingFile(bytes: ArrayBuffer, token: PhotoToken): Promise<{ training: SetTraining; notes: string[] }> {
  const wb = await open(bytes);
  const ws = wb.getWorksheet("Training report"), list = wb.getWorksheet("Attendance list");
  if (!ws) throw new Error('Thiếu sheet "Training report".');
  const notes: string[] = [];
  const at = (address: string) => { const cell = ws.getCell(address); return textAt(ws, Number(cell.row), Number(cell.col)); };
  // Đọc theo vị trí ô: thêm, xóa dòng làm lệch hết thì dừng, không đọc sai
  if (!/người hướng dẫn/i.test(at("C9")) || !/thời gian/i.test(at("C11")) || at(`A${FIRST_PERSON}`) !== "1") throw new Error("Mẫu huấn luyện đã bị thêm hoặc xóa dòng nên web không đọc đúng ô được.");
  // Dòng chấm, câu hướng dẫn in sẵn của mẫu thì coi như chưa điền
  const real = (value: string) => (/^[.…_\s-]*$|^\s*\[Full name|^\s*\(Ghi nội dung/i.test(value) ? "" : value.trim());
  const time = /From\/Từ(.*?)To\/Đến(.*?)Date\/Ngày\s*:?(.*)$/i.exec(oneLine(at("C11")));
  const topic = at("M107");
  const images = (await imagesOf(wb, ws, token, notes)).filter((image) => image.row >= 20);
  const frameOf = (image: { row: number; col: number }) => FRAMES.findIndex((frame) => image.row >= frame.row - 1 && image.row < frame.row + frame.rows + 1 && (frame.col === 2 ? image.col < 26 : image.col >= 26));
  const placed = FRAMES.map((_, index) => images.find((image) => frameOf(image) === index));
  // Mẫu ẩn các khung chưa dùng nên ảnh thêm thường nằm lệch khung hoặc chồng khung: xếp vào khung trống kế tiếp
  for (const image of images) if (!placed.includes(image)) { const free = placed.indexOf(undefined); if (free < 0) { notes.push(`Chỉ lấy ${FRAMES.length} ảnh đầu.`); break; } placed[free] = image; }
  const photos = placed.map((image) => image?.token ?? "");
  const people: SetTraining["people"] = [];
  for (let row = FIRST_PERSON; row <= ws.rowCount; row += 2) {
    const name = oneLine(at(`D${row}`));
    if (!name || !/^\d+$/.test(at(`A${row}`))) continue;
    let code = "";
    if (list) for (let line = 4; line <= list.rowCount && !code; line += 1) if (same(textAt(list, line, 3)) === same(name)) code = oneLine(textAt(list, line, 2));
    people.push({ name, code, contractor: oneLine(at(`Z${row}`)), dob: isoOf(ws.getCell(`S${row}`).value) });
  }
  const subject = (address: string, index: number) => { const value = at(address).replace(/^\s*\d+\s*\.\s*/, "").trim(); return same(value) === same(`Subject ${index}/Đề mục ${index}`) ? "" : real(value); };
  return { notes, training: trainingOf({
    date: isoOf(time?.[3] ?? ""), topic, presenter: real(at("C9").replace(/^.*?Người hướng dẫn\s*:/i, "")), timeFrom: real(time?.[1] ?? ""), timeTo: real(time?.[2] ?? ""), agenda: real(at("C17")),
    subjects: [subject("A21", 1), subject("A40", 2), subject("A58", 3)], photos, captions: FRAMES.map((frame) => at(frame.note)), people,
  }) };
}

/**
 * Báo cáo Ban Giám đốc kiểm tra (QHSE PHOTO REPORT). Tìm theo nhãn (Location, Problem, Comment…) nên đọc được cả file web xuất lẫn file
 * công ty tự làm có dòng, cột lệch nhau. project: tên dự án ghi trong file.
 */
export async function readInspectionFile(bytes: ArrayBuffer, token: PhotoToken): Promise<{ inspection: SetInspection; project: string; notes: string[] }> {
  const wb = await open(bytes), notes: string[] = [];
  const RIGHT = 17, isTitle = (ws: ExcelJS.Worksheet) => { for (let row = 1; row <= 6; row += 1) for (let col = 1; col <= 12; col += 1) if (/^qhse photo report$/i.test(oneLine(textAt(ws, row, col)))) return true; return false; };
  const ws = wb.worksheets.find((item) => item.state === "visible" && isTitle(item));
  if (!ws) throw new Error('Không thấy tiêu đề "QHSE PHOTO REPORT".');
  const main = (row: number, col: number) => { const cell = ws.getCell(row, col); return !cell.isMerged || cell.master.address === cell.address; };
  const at = (row: number, col: number) => (main(row, col) ? textAt(ws, row, col) : "");
  /** Cột có nhãn trong khoảng [from, to]; 0 = không có. */
  const label = (row: number, from: number, to: number, test: RegExp) => { for (let col = from; col <= to; col += 1) if (test.test(at(row, col))) return col; return 0; };
  /** Ô có giá trị đầu tiên bên phải nhãn. */
  const valueCell = (row: number, from: number, to: number) => { for (let col = from; col <= to; col += 1) if (main(row, col) && plain(ws.getCell(row, col).value) !== null && String(plain(ws.getCell(row, col).value)).trim()) return ws.getCell(row, col); return null; };
  const textOf = (cell: ExcelJS.Cell | null) => (cell ? textAt(ws, Number(cell.row), Number(cell.col)) : "");
  const clock = (cell: ExcelJS.Cell | null) => { const raw = cell && plain(cell.value); return raw instanceof Date ? raw.toISOString().slice(11, 16) : typeof raw === "number" && raw < 1 ? new Date(Math.round(raw * 1440) * 60000).toISOString().slice(11, 16) : clockText(oneLine(textOf(cell))); };
  const last = ws.rowCount;
  const head = (test: RegExp) => { for (let row = 1; row <= Math.min(last, 13); row += 1) for (const [from, to] of [[1, RIGHT - 2], [RIGHT - 1, 31]] as const) { const col = label(row, from, to, test); if (col) return valueCell(row, col + 1, to); } return null; };
  const starts: number[] = [];
  for (let row = 14; row <= last; row += 1) if (label(row, 1, 6, /^location\s*:?/i)) starts.push(row);
  if (!starts.length) throw new Error('Không thấy dòng "Location:" của phiếu kiểm tra.');
  const images = await imagesOf(wb, ws, token, notes);
  let above = 14, extra = 0;
  const items = starts.map((row, index): SetInspection["items"][number] => {
    const end = Math.min(last, (starts[index + 1] ?? last + 1) - 1, row + 14);
    /** Chữ từ sau nhãn `from` tới trước nhãn `to` ở một bên của phiếu. */
    const block = (first: number, final: number, from: RegExp, to: RegExp) => {
      const out: string[] = [];
      let on = false;
      for (let line = row; line <= end; line += 1) for (let col = first; col <= final; col += 1) {
        const text = at(line, col);
        if (!text) continue;
        if (on && to.test(text)) return lines(out.join("\n"));
        if (!on && from.test(text)) { on = true; const rest = text.replace(from, "").trim(); if (rest) out.push(rest); } else if (on) out.push(text);
      }
      return lines(out.join("\n"));
    };
    const dateAt = (test: RegExp, first: number, final: number) => { for (let line = row; line <= end; line += 1) { const col = label(line, first, final, test); if (col) { above = line; const cell = valueCell(line, col + 1, final); return cell ? isoOf(cell.value) : ""; } } return ""; };
    const place = label(row, 1, 6, /^location\s*:?/i), hour = label(row, 7, RIGHT - 2, /^time\s*:?/i);
    const inside = images.filter((image) => image.row > above && image.row < row);
    const side = (after: boolean) => { const list = inside.filter((image) => (image.col >= RIGHT - 1) === after); extra += Math.max(0, list.length - 1); return list[0]?.token ?? ""; };
    const photos = { before: side(false), after: side(true) };
    let person = "";
    for (let col = RIGHT - 1; col <= 31 && !person; col += 1) person = /person in charge[^:]*:\s*(.*)$/i.exec(oneLine(at(row, col)))?.[1] ?? "";
    return {
      location: oneLine(textOf(valueCell(row, place + 1, (hour || RIGHT - 1) - 1))), time: hour ? clock(valueCell(row, hour + 1, RIGHT - 2)) : "",
      problem: block(1, RIGHT - 2, /^problem\s*:?/i, /^countermeasure\s*:?/i), countermeasure: block(1, RIGHT - 2, /^countermeasure\s*:?/i, /^target time\s*:?/i),
      comment: block(RIGHT - 1, 31, /^comment\s*:?/i, /^finish time\s*:?/i), person,
      finish: dateAt(/^finish time\s*:?/i, RIGHT - 1, 31), target: dateAt(/^target time\s*:?/i, 1, RIGHT - 2), photos,
    };
  });
  if (extra) notes.push(`Mỗi khung Before, After chỉ lấy một ảnh; bỏ qua ${extra} ảnh.`);
  const attention = oneLine(textOf(head(/^attention to\s*:?/i))), dateCell = head(/^check date\s*:?/i);
  return { notes, project: oneLine(textOf(head(/^project/i))), inspection: {
    date: dateCell ? isoOf(dateCell.value) : "", reporter: oneLine(textOf(head(/^reported by\s*:?/i))), attention, cc: oneLine(textOf(head(/^cc\s*:?$/i))),
    items: items.map((item) => ({ ...item, person: same(item.person) === same(attention) ? "" : item.person })).filter((item) => [item.location, item.problem, item.countermeasure, item.comment, item.photos.before, item.photos.after].some(Boolean)),
  } };
}

// ---------- Nhận loại file theo cấu trúc ----------
/**
 * Loại file theo nội dung bên trong, không xem tên. month: tháng ghi trong file ("" = file không ghi tháng).
 * Chỉ nhận mẫu mà web đọc được; bảng khác mẫu thì trả null.
 */
export async function detectFile(bytes: ArrayBuffer | Uint8Array): Promise<{ kind: Exclude<SetKind, "deck" | "manpowerNext">; month: string } | null> {
  const wb = await loadCells(bytes);
  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") continue;
    const rows: string[][] = [];
    for (let row = 1; row <= Math.min(ws.rowCount, 40); row += 1) {
      const line: string[] = [];
      for (let col = 1; col <= Math.min(ws.columnCount, 48); col += 1) { const cell = ws.getCell(row, col); line.push(cell.isMerged && cell.master.address !== cell.address ? "" : oneLine(textAt(ws, row, col))); }
      rows.push(line);
    }
    const has = (test: RegExp) => rows.some((line) => line.some((text) => test.test(text)));
    /** Một dòng tiêu đề có đủ các cột. */
    const header = (...tests: RegExp[]) => rows.some((line) => tests.every((test) => line.some((text) => test.test(text))));
    if (has(/^date\s*no\.?$/i) && has(/^no\.?$/i)) { const month = parseChartSheet(ws, true)?.month ?? ""; return { kind: "manpower", month }; }
    if (ws.name === "Training report" && has(/người hướng dẫn/i)) return { kind: "training", month: "" };
    if (has(/^qhse photo report$/i)) return { kind: "inspection", month: "" };
    if ((has(/serial|mã thiết bị/i) && has(/checking\s*date|ngày kiểm tra/i)) || (has(/^code$/i) && has(/^check\s*date$/i) && has(/visual check|resistance/i))) return { kind: "tools", month: "" };
    if (has(EQUIPMENT_TITLE)) {
      const months = wb.worksheets.flatMap((item) => { const found = /^T(\d{1,2})-(\d{4})$/i.exec(item.name.trim()); return found ? [`${found[2]}-${found[1]!.padStart(2, "0")}`] : []; }).sort();
      return { kind: "equipment", month: months[0] ?? "" };
    }
    if (header(/^stt$/i, /tên thiết bị/i) && has(/\bpin\b/i)) return { kind: "battery", month: "" };
    if (header(/^khu vực$/i, /^công việc tháng (này|sau)$/i)) return { kind: "content", month: "" };
  }
  return null;
}

/** Loại, tháng (theo ngày ghi bên trong) và dự án ghi trong file, để người dùng chọn file trước khi chép vào folder của tháng. null: không nhận ra. */
export async function describeFile(bytes: ArrayBuffer): Promise<{ kind: SetKind; month: string; project: string } | null> {
  const found = await detectFile(bytes);
  if (!found) return null;
  const skip = async () => "", { kind } = found;
  let date = found.month, project = "";
  // Nhận ra mẫu mà đọc ngày bị lỗi thì coi như chưa rõ tháng
  try {
    if (kind === "tools") date = (await readCheckFile(bytes, skip)).date;
    else if (kind === "training") date = (await readTrainingFile(bytes, skip)).training.date;
    else if (kind === "inspection") { const read = await readInspectionFile(bytes, skip); date = read.inspection.date; project = read.project; }
  } catch { date = ""; }
  return { kind, month: date.slice(0, 7), project };
}

// ---------- Dấu của từng ô ----------
const short = (value: string) => { let hash = 2166136261; for (let index = 0; index < value.length; index += 1) hash = Math.imul(hash ^ value.charCodeAt(index), 16777619); return (hash >>> 0).toString(36); };
/** Chữ, số và màu nền của mọi ô (rút gọn), để biết người dùng đã sửa ô nào. Công thức không tính. */
export async function cellPrint(bytes: ArrayBuffer | Uint8Array): Promise<Record<string, string>> {
  const wb = await loadCells(bytes);
  const out: Record<string, string> = {};
  for (const ws of wb.worksheets) ws.eachRow({ includeEmpty: true }, (row) => row.eachCell({ includeEmpty: true }, (cell) => {
    if (cell.isMerged && cell.master.address !== cell.address) return;
    const value = isFormula(cell) ? null : plain(cell.value);
    const text = value === null ? "" : value instanceof Date ? value.toISOString() : oneLine(String(value));
    const fill = cell.fill as ExcelJS.FillPattern | undefined;
    const color = fill?.type === "pattern" && fill.pattern === "solid" ? fill.fgColor as { argb?: string; theme?: number; indexed?: number } | undefined : undefined;
    const paint = color?.argb ? (/^..FFFFFF$/i.test(color.argb) ? "" : color.argb.toUpperCase().slice(2)) : color?.theme !== undefined ? (color.theme ? `t${color.theme}` : "") : color?.indexed !== undefined ? `i${color.indexed}` : "";
    if (text || paint) out[`${wb.worksheets.length > 1 ? `${ws.name}!` : ""}${cell.address}`] = short(`${text}|${paint}`);
  }));
  return out;
}
/** Các ô khác nhau, gộp ô liền nhau trên một dòng: ["J16:Z16", "C20"]. */
export function changedCells(before: Record<string, string>, after: Record<string, string>): string[] {
  const parsed = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter((key) => before[key] !== after[key]).map((key) => {
    const [, sheet, letters, row] = /^(.*!)?([A-Z]+)(\d+)$/.exec(key)!;
    return { sheet: sheet ?? "", letters: letters!, row: Number(row), col: [...letters!].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0) };
  }).sort((a, b) => a.sheet.localeCompare(b.sheet) || a.row - b.row || a.col - b.col);
  const out: { start: (typeof parsed)[number]; end: (typeof parsed)[number] }[] = [];
  for (const cell of parsed) {
    const last = out.at(-1);
    if (last && last.end.sheet === cell.sheet && last.end.row === cell.row && last.end.col === cell.col - 1) last.end = cell; else out.push({ start: cell, end: cell });
  }
  return out.map(({ start, end }) => `${start.sheet}${start.letters}${start.row}${end === start ? "" : `:${end.letters}${end.row}`}`);
}
