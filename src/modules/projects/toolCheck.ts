import ExcelJS from "exceljs";

/**
 * Kiểm tra dụng cụ, máy điện (mẫu "TOOL & MACHINE CHECK PHOTO REPORT", sheet Electrical tool & machine).
 * Dữ liệu do app điện thoại nhập (mobile/src/lib/toolCheck.ts); web xem và xuất Excel kèm ảnh.
 */
export const ITEM_KEYS = ["outlook", "earthing", "resistance", "function"] as const;
export type ItemKey = (typeof ITEM_KEYS)[number];
export const ITEM_LABEL: Record<ItemKey, { en: string; vi: string }> = {
  outlook: { en: "Out look check", vi: "Bên ngoài" },
  earthing: { en: "Earthing connection (<0.3Ω)", vi: "Tiếp địa" },
  resistance: { en: "Resistance (≥2MΩ @ 500V)", vi: "Cách điện" },
  function: { en: "Functions test", vi: "Chạy thử" },
};

export type ToolCheckRow = { serial: string; subcon: string; typeName: string; items: ItemKey[]; photos: Partial<Record<ItemKey, string>>; result: "OK" | "NG"; note: string };
export type ToolCheck = { id: string; date: string; checkedBy: string; rows: ToolCheckRow[]; updatedAt: string };

type Raw = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

export function parseToolCheck(raw: Raw): ToolCheck {
  const rows = (Array.isArray(raw.rows) ? (raw.rows as Raw[]) : []).map((r): ToolCheckRow => {
    const photos: Partial<Record<ItemKey, string>> = {};
    const p = (r.photos ?? {}) as Raw;
    for (const key of ITEM_KEYS) if (p[key]) photos[key] = str(p[key]);
    const items = (Array.isArray(r.items) ? (r.items as unknown[]).map(String) : ["outlook"]).filter((k): k is ItemKey => (ITEM_KEYS as readonly string[]).includes(k));
    return { serial: str(r.serial), subcon: str(r.subcon), typeName: str(r.typeName), items: items.length ? items : ["outlook"], photos, result: r.result === "NG" ? "NG" : "OK", note: str(r.note) };
  });
  return { id: str(raw.id), date: str(raw.check_date), checkedBy: str(raw.checked_by), rows, updatedAt: str(raw.updated_at) };
}

export const photoCount = (check: ToolCheck) => check.rows.reduce((sum, r) => sum + Object.keys(r.photos).length, 0);
export const missingCount = (check: ToolCheck) => check.rows.reduce((sum, r) => sum + r.items.filter((k) => !r.photos[k]).length, 0);

/** Ảnh đã tải về (JPEG) kèm kích thước, theo đường dẫn trong bucket. */
export type LoadedImage = { buffer: ArrayBuffer; width: number; height: number };

/** Ảnh nhúng trong file nhập vào (chưa tải lên kho). */
export type ImportedPhoto = { buffer: ArrayBuffer; extension: string };
export type ImportedRow = Omit<ToolCheckRow, "photos"> & { images: Partial<Record<ItemKey, ImportedPhoto>> };
export type ImportedCheck = { date: string | null; checkedBy: string; rows: ImportedRow[] };

const cellString = (value: unknown): string => {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const record = value as Raw;
    if (Array.isArray(record.richText)) return record.richText.map((part) => str((part as Raw).text)).join("").trim();
    return cellString(record.result ?? record.text ?? null);
  }
  return String(value).trim();
};
const isoFrom = (text: string) => {
  const vn = /(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/.exec(text);
  if (vn) return `${vn[3]}-${vn[2]!.padStart(2, "0")}-${vn[1]!.padStart(2, "0")}`;
  return /\d{4}-\d{2}-\d{2}/.exec(text)?.[0] ?? null;
};

/** Số đo cách điện dưới 2 MΩ là không đạt; ô không phải số (">1000", "OL") thì không kết luận. */
const tooLow = (text: string) => { const found = /^(\d+(?:[.,]\d+)?)\s*(m\s*[ωΏ])?$/i.exec(text); return Boolean(found) && Number(found![1]!.replace(",", ".")) < 2; };

/** Ô nằm trong vùng gộp nhưng không phải ô đầu vùng (exceljs trả cùng nội dung với ô đầu). */
const isInner = (cell: ExcelJS.Cell) => cell.isMerged && cell.master.address !== cell.address;
/** Trình duyệt vẽ được; EMF, WMF (logo cũ) thì bỏ qua. */
const READABLE = new Set(["png", "jpeg", "jpg", "gif", "bmp", "webp"]);

/**
 * Đọc file theo mẫu TOOL & MACHINE CHECK PHOTO REPORT kèm ảnh: file app xuất ra (mỗi dụng cụ một dòng) và mẫu của công ty
 * (mỗi dụng cụ gộp nhiều dòng, mỗi mục ảnh gộp nhiều cột). Ảnh thuộc ô chứa tâm ảnh.
 * Đọc cả mẫu ELECTRIC TOOL CHECK PHOTO REPORT (Code, Visual check, Instrument check, Resistance, Actual MΩ, hạn tem): số đo và hạn tem
 * ghi vào Ghi chú của từng dụng cụ để app điện thoại và file xuất ra đều giữ được.
 */
export async function parseToolCheckWorkbook(bytes: ArrayBuffer): Promise<ImportedCheck> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(bytes);
  for (const ws of wb.worksheets) {
    /** Nội dung ô kế bên phải (bỏ qua phần còn lại của vùng gộp và ô trống). */
    const rightOf = (r: number, col: number): string => {
      for (let c = col + 1; c <= Math.min(ws.columnCount, col + 12); c += 1) {
        const cell = ws.getCell(r, c);
        const text = isInner(cell) ? "" : cellString(cell.value);
        if (text) return /:\s*$/.test(text) ? "" : text;
      }
      return "";
    };
    const eachMain = (r: number, visit: (text: string, col: number) => void) => ws.getRow(r).eachCell((cell, col) => { if (!isInner(cell)) visit(cellString(cell.value), col); });
    let header = 0, serialCol = 0, subconCol = 0, resultCol = 0, noteCol = 0, actualCol = 0, instrumentCol = 0, date: string | null = null, expiry: string | null = null, checkedBy = "";
    for (let r = 1; r <= Math.min(ws.rowCount, 30) && !header; r += 1) {
      eachMain(r, (text, col) => {
        const by = /(?:checked\s*by|^reporter)\s*:?\s*(.*)/i.exec(text);
        if (by) checkedBy = by[1]!.trim() || rightOf(r, col);
        if (/check(ing)?\s*date|ngày kiểm tra/i.test(text)) date = isoFrom(text) ?? isoFrom(rightOf(r, col));
        if (/^(to|đến)\s*:?$/i.test(text)) expiry = isoFrom(rightOf(r, col));
        if (/serial|mã thiết bị|^code$/i.test(text)) { header = r; serialCol = col; }
      });
    }
    if (!header) continue;
    const photoCols: Partial<Record<ItemKey, number>> = {};
    let first = header + 1;
    for (const r of [header, header + 1]) eachMain(r, (raw, col) => {
      const text = raw.toLowerCase();
      if (/sub\s*con|đội|thầu phụ/.test(text)) subconCol = col;
      if (/result|kết quả/.test(text)) resultCol = col;
      if (/remark|ghi chú/.test(text)) noteCol = col;
      if (/^actual|số đo/.test(text)) actualCol = col;
      if (/instrument/.test(text)) { instrumentCol = col; if (r > header) first = r + 1; }
      const key = /out\s*look|visual|bên ngoài/.test(text) ? "outlook" : /earth|tiếp địa/.test(text) ? "earthing" : /resistance|cách điện/.test(text) ? "resistance" : /function|chạy thử/.test(text) ? "function" : null;
      if (key) { photoCols[key] = col; if (r > header) first = r + 1; }
    });
    // Instrument check: đồng hồ đo tiếp địa (dụng cụ có đo cách điện) hoặc ảnh chạy thử (máy pin); chọn theo từng dòng ở dưới
    if (instrumentCol) { photoCols.earthing ??= instrumentCol; photoCols.function ??= instrumentCol; }
    for (const key of ITEM_KEYS) photoCols[key] ??= serialCol + PHOTO_COL[key] - 2;
    /** Cột cuối của mục ảnh: hết vùng gộp của ô tiêu đề. */
    const lastCol = (key: ItemKey) => {
      const from = photoCols[key]!;
      let to = from;
      const head = [first - 1, header].map((r) => ws.getCell(r, from)).find((cell) => cell.isMerged && !isInner(cell));
      while (head && ws.getCell(Number(head.row), to + 1).isMerged && ws.getCell(Number(head.row), to + 1).master.address === head.address) to += 1;
      return to;
    };
    const span = Object.fromEntries(ITEM_KEYS.map((key) => [key, [photoCols[key]!, lastCol(key)]])) as Record<ItemKey, [number, number]>;

    const images: { row: number; col: number; photo: ImportedPhoto }[] = [];
    for (const placed of ws.getImages()) {
      const media = wb.getImage(Number(placed.imageId));
      if (!media?.buffer || !READABLE.has(String(media.extension).toLowerCase())) continue;
      const { tl, br } = placed.range as { tl: ExcelJS.Anchor; br?: ExcelJS.Anchor };
      const data = media.buffer as unknown as Uint8Array;
      images.push({
        row: br ? Math.floor((tl.row + br.row) / 2) + 1 : tl.nativeRow + 1, col: br ? Math.floor((tl.col + br.col) / 2) + 1 : tl.nativeCol + 1,
        photo: { buffer: data.slice().buffer as ArrayBuffer, extension: media.extension },
      });
    }

    const rows: ImportedRow[] = [];
    const seen = new Map<string, number>();
    for (let r = first; r <= ws.rowCount; r += 1) {
      const cell = ws.getCell(r, serialCol);
      if (isInner(cell)) continue;
      const name = cellString(cell.value).replace(/\s+/g, " ");
      if (/^total\b|^tổng/i.test(name)) break;
      if (!name) continue;
      let bottom = r;
      while (bottom < ws.rowCount && ws.getCell(bottom + 1, serialCol).isMerged && ws.getCell(bottom + 1, serialCol).master.address === cell.address) bottom += 1;
      // Hai dụng cụ cùng tên trong một file là hai cái khác nhau: đánh số để không đè lên nhau
      const same = (seen.get(name.toLowerCase()) ?? 0) + 1;
      seen.set(name.toLowerCase(), same);
      const rowImages: Partial<Record<ItemKey, ImportedPhoto>> = {};
      for (const key of ITEM_KEYS) {
        const found = images.find((image) => image.row >= r && image.row <= bottom && image.col >= span[key][0] && image.col <= span[key][1]);
        if (found) rowImages[key] = found.photo;
      }
      const actual = actualCol ? cellString(ws.getCell(r, actualCol).value) : "";
      if (instrumentCol) delete rowImages[rowImages.resistance || actual ? "function" : "earthing"];
      const items = ITEM_KEYS.filter((key) => {
        if (instrumentCol) return key === "outlook" || Boolean(rowImages[key]) || (key === "resistance" && Boolean(actual)); const diagonal = ws.getCell(r, photoCols[key]!).border?.diagonal; return rowImages[key] || !(diagonal && (diagonal.up || diagonal.down)); });
      rows.push({
        serial: same > 1 ? `${name} (${same})` : name, subcon: subconCol ? cellString(ws.getCell(r, subconCol).value) : "", typeName: "", items: items.length ? items : ["outlook"], images: rowImages,
        result: (resultCol && /ng|không đạt/i.test(cellString(ws.getCell(r, resultCol).value))) || tooLow(actual) ? "NG" : "OK",
        note: [noteCol ? cellString(ws.getCell(r, noteCol).value) : "", actual ? `Cách điện ${actual}${/[a-zΩΏ]/i.test(actual) ? "" : " MΩ"}` : "", expiry ? `hạn tem ${expiry.split("-").reverse().join("/")}` : ""].filter(Boolean).join(", "),
      });
    }
    if (rows.length) return { date, checkedBy, rows };
  }
  throw new Error('Không đọc được file: cần bảng có cột "Serial/Code" và ít nhất một dụng cụ (dùng file xuất từ app làm mẫu).');
}

/** Gộp dòng nhập vào phiếu đã có của tháng: trùng Serial thì sửa (giữ ảnh cũ nếu file không có ảnh), Serial mới thì thêm. */
export function mergeToolRows(current: readonly ToolCheckRow[], incoming: readonly ToolCheckRow[]): ToolCheckRow[] {
  const key = (serial: string) => serial.trim().toLowerCase();
  const out = [...current];
  for (const row of incoming) {
    const at = out.findIndex((item) => key(item.serial) === key(row.serial));
    if (at < 0) { out.push(row); continue; }
    const old = out[at]!;
    out[at] = { ...row, subcon: row.subcon || old.subcon, typeName: row.typeName || old.typeName, note: row.note || old.note, photos: { ...old.photos, ...row.photos } };
  }
  return out;
}

const PHOTO_COL = { outlook: 4, earthing: 5, resistance: 6, function: 7 } as const satisfies Record<ItemKey, number>;
const COL_WIDTH = [2, 22, 10, 34, 34, 34, 34, 10, 24];
const ROW_PT = 150;
const px = (chars: number) => Math.floor(chars * 7 + 5);

/**
 * Xuất Excel theo mẫu TOOL & MACHINE CHECK PHOTO REPORT: mỗi dụng cụ một dòng, ảnh đặt giữa ô của từng mục,
 * mục không áp dụng cho loại đó để trống có gạch chéo (như file mẫu), Result OK / NG (có danh sách chọn), dòng NG tô đỏ.
 */
export async function buildToolCheckWorkbook(check: ToolCheck, project: { code: string; name: string }, images: ReadonlyMap<string, LoadedImage>): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Electrical tool & machine", { pageSetup: { orientation: "landscape", paperSize: 9, fitToPage: true, fitToWidth: 1, fitToHeight: 0 }, views: [{ showGridLines: false }] });
  COL_WIDTH.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
  const thin = { style: "thin" as const, color: { argb: "FF000000" } };
  const box = { top: thin, left: thin, bottom: thin, right: thin };
  const center = { vertical: "middle" as const, horizontal: "center" as const, wrapText: true };

  ws.mergeCells("B2:H2");
  Object.assign(ws.getCell("B2"), { value: "TOOL & MACHINE CHECK PHOTO REPORT", font: { bold: true, size: 18 }, alignment: { horizontal: "center" } });
  ws.mergeCells("B3:H3");
  Object.assign(ws.getCell("B3"), { value: `Project: ${project.code} · ${project.name}`, font: { size: 11 }, alignment: { horizontal: "center" } });
  ws.getCell("D4").value = `Checked by: ${check.checkedBy}`;
  ws.getCell("F4").value = `Checking date: ${check.date.split("-").reverse().join("/")}`;
  ws.getRow(4).font = { bold: true, size: 12 };
  ws.getCell("B5").value = "Applied to 220/380V tool & machine. Consult AZ dept. for further information.";
  ws.getCell("B5").font = { italic: true, size: 10 };

  ws.mergeCells("B7:B8"); ws.mergeCells("C7:C8"); ws.mergeCells("D7:G7"); ws.mergeCells("H7:H8"); ws.mergeCells("I7:I8");
  ws.getCell("B7").value = "Serial/\nCode";
  ws.getCell("C7").value = "Sub con.";
  ws.getCell("D7").value = "Photo";
  ws.getCell("H7").value = "Result \n(OK/NG)";
  ws.getCell("I7").value = "Remark";
  for (const key of ITEM_KEYS) ws.getCell(8, PHOTO_COL[key]).value = ITEM_LABEL[key].en;
  for (const row of [7, 8]) for (let c = 2; c <= 9; c++) {
    const cell = ws.getCell(row, c);
    cell.border = box; cell.alignment = center; cell.font = { bold: true };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } };
  }
  ws.getRow(7).height = 24; ws.getRow(8).height = 30;

  check.rows.forEach((item, index) => {
    const r = 9 + index;
    const row = ws.getRow(r);
    row.height = ROW_PT;
    row.getCell(2).value = item.serial;
    row.getCell(3).value = item.subcon;
    row.getCell(8).value = item.result;
    row.getCell(9).value = item.note || null;
    for (let c = 2; c <= 9; c++) { const cell = row.getCell(c); cell.border = box; cell.alignment = center; }
    row.getCell(2).font = { bold: true };
    row.getCell(8).font = { bold: true, color: { argb: item.result === "NG" ? "FFC00000" : "FF00703C" } };
    row.getCell(8).dataValidation = { type: "list", allowBlank: false, formulae: ['"OK,NG"'] };
    if (item.result === "NG") for (let c = 2; c <= 9; c++) row.getCell(c).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFE4E4" } };

    for (const key of ITEM_KEYS) {
      const col = PHOTO_COL[key];
      // Mục không áp dụng: để trống, gạch chéo như file mẫu
      if (!item.items.includes(key)) { row.getCell(col).value = null; row.getCell(col).border = { ...box, diagonal: { up: true, down: false, style: "hair", color: { argb: "FF000000" } } }; continue; }
      const path = item.photos[key];
      const image = path ? images.get(path) : undefined;
      if (!image) { row.getCell(col).value = path ? "(photo not loaded)" : "No photo"; row.getCell(col).font = { color: { argb: "FFC00000" }, italic: true }; continue; }
      const boxW = px(COL_WIDTH[col - 1]!) - 8, boxH = Math.floor((ROW_PT * 4) / 3) - 8;
      const scale = Math.min(boxW / image.width, boxH / image.height);
      const w = Math.round(image.width * scale), h = Math.round(image.height * scale);
      const id = wb.addImage({ buffer: image.buffer as ExcelJS.Buffer, extension: "jpeg" });
      // Đặt giữa ô: lệch theo phần lẻ của cột / dòng (ExcelJS tính col, row bắt đầu từ 0)
      ws.addImage(id, { tl: { col: col - 1 + (boxW + 8 - w) / 2 / px(COL_WIDTH[col - 1]!), row: r - 1 + (boxH + 8 - h) / 2 / ((ROW_PT * 4) / 3) } as ExcelJS.Anchor, ext: { width: w, height: h }, editAs: "oneCell" });
    }
  });

  const last = 9 + check.rows.length;
  const ok = check.rows.filter((r) => r.result === "OK").length;
  ws.getCell(last + 1, 2).value = `Total: ${check.rows.length} · OK: ${ok} · NG: ${check.rows.length - ok}`;
  ws.getCell(last + 1, 2).font = { bold: true };
  ws.pageSetup.printArea = `A1:I${last + 1}`;
  ws.pageSetup.printTitlesRow = "7:8";
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
