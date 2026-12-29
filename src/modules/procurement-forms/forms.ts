/**
 * Xuất biểu mẫu mua hàng dự án ra Excel bằng chính file mẫu của công ty (public/templates/quy-trinh/*.xlsx):
 * mở mẫu, điền số liệu đúng ô, giữ nguyên bố cục, logo, công thức; ô ký điền tên người ký và ngày ký trên web.
 * P-COST-08 dùng khung P-COST-08.xlsx dựng lại từ file .xls gốc (chỉ chữ, định dạng, logo; file .xls gốc có macro lạ nên không dùng trực tiếp).
 */
import ExcelJS from "exceljs";
import { signerLabel, type ApprovalRole, type ApprovalStep } from "../purchases/approval";
import { quoteAmount, quoteText, costCodeLabel, sheetTotals, type BudgetSheet, type CostCode } from "../purchases/budget";
import type { ContractDraft, ProjectContract } from "../purchases/contract";
import { explanationText, lineD, lineE, type ExplanatoryReport } from "../purchases/explanatory";
import { cheapestByItem, quoteTotal, type MaterialQuote, type MaterialRequest } from "../purchases/materials";
import type { PurchaseOrder, PurchasePayment } from "../purchases/types";
import { deliveryText } from "../purchases/delivery";
import { paymentSplit } from "../purchases/flow";
import { vndInWords } from "./vndWords";
import { TNM_COMPANY, TNM_HEADER_LINES } from "../company/tnm";

export { FORM_TITLES, type FormCode } from "./titles";
import type { FormCode } from "./titles";
/** Mẫu Excel của công ty nằm trong thư mục public (P-COST-08 dựng trong code). */
export const templatePath = (code: FormCode) => `/templates/quy-trinh/${code}.xlsx`;

export type ProjectInfo = { code: string; name: string; site?: string; plannedStart?: string | null; plannedEnd?: string | null };
/**
 * Một bước ký trên mẫu. Khi xuất có chữ ký (setSignContext): `signature` là ảnh chữ ký trong hồ sơ người ký (null = hồ sơ chưa có chữ ký,
 * ghi tên thay chữ ký); `printed` = bản in để ký tay (để trống chỗ ký, chỉ ghi họ tên ở dưới). Không có cả hai: ghi tên như trước.
 */
export type SignImage = { bytes: Uint8Array; width: number; height: number; extension: "png" | "jpeg" };
export type SignStep = Pick<ApprovalStep, "role" | "result" | "signerName" | "actedAt" | "targetDate"> & { id?: string; signature?: SignImage | null; printed?: boolean;
  /** Ô ký theo phòng ban của người ký, khi khác vai trò của bước. */
  box?: ApprovalRole | undefined;
  /** Ảnh chữ ký của những người ký chung một ô. */
  signatures?: SignImage[] };

/** Cách xuất ô ký của lần xuất đang chạy: bản điện tử (lấy chữ ký trong hồ sơ) hoặc bản in (để trống chỗ ký). */
export type SignContext = { print: boolean; load: (stepIds: readonly string[]) => Promise<Map<string, SignImage>> };
let signContext: SignContext | null = null;
export function setSignContext(context: SignContext | null) { signContext = context; }
/** Gắn chữ ký (hoặc đánh dấu bản in) vào các bước đã ký theo cách xuất đang chạy. */
async function prepareSteps(steps: readonly SignStep[]): Promise<SignStep[]> {
  const context = signContext;
  if (!context) return [...steps];
  if (context.print) return steps.map((step) => ({ ...step, printed: true }));
  const ids = steps.filter((step) => step.result === "signed" && step.id).map((step) => step.id!);
  const images = ids.length ? await context.load(ids).catch(() => new Map<string, SignImage>()) : new Map<string, SignImage>();
  return steps.map((step) => step.result === "signed" ? { ...step, signature: (step.id && images.get(step.id)) || null } : step);
}

type Value = ExcelJS.CellValue;
const toDate = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const [y, m, d] = iso.slice(0, 10).split("-").map(Number);
  return y && m && d ? new Date(Date.UTC(y, m - 1, d)) : null;
};
/** Ngày theo giờ Việt Nam của một mốc thời gian (timestamptz). */
const vnDay = (iso: string | null | undefined) => iso ? new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString().slice(0, 10) : null;
const dmy = (iso: string | null | undefined) => iso ? iso.slice(0, 10).split("-").reverse().join("/") : "";
/** Ngày giờ duyệt theo giờ Việt Nam: "dd/mm/yyyy HH:mm". */
export const vnDateTime = (iso: string | null | undefined) => {
  if (!iso) return "";
  const local = new Date(new Date(iso).getTime() + 7 * 3600_000).toISOString();
  return `${dmy(local)} ${local.slice(11, 16)}`;
};

async function open(template: ArrayBuffer | Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(template instanceof Uint8Array ? template.slice().buffer : template);
  const sheet = workbook.worksheets[0];
  if (!sheet) throw new Error("FORM_TEMPLATE_BROKEN");
  // Các ô của mẫu dùng chung một đối tượng kiểu: tách riêng, nếu không đổi canh lề một ô sẽ kéo các ô khác theo
  sheet.eachRow({ includeEmpty: true }, (row) => row.eachCell({ includeEmpty: true }, (cell) => { cell.style = { ...cell.style }; }));
  return { workbook, sheet };
}
async function finish(workbook: ExcelJS.Workbook): Promise<Uint8Array> {
  workbook.creator = "Quản trị Online TNM";
  for (const sheet of workbook.worksheets) {
    fitTexts(sheet);
    // Bỏ nền vàng đánh dấu ô nhập liệu của mẫu
    sheet.eachRow({ includeEmpty: true }, (row) => row.eachCell({ includeEmpty: true }, (cell) => {
      const fill = cell.fill;
      if (fill?.type === "pattern" && fill.fgColor?.argb === "FFFFFF00") cell.style = { ...cell.style, fill: { type: "pattern", pattern: "none" } };
    }));
    // Bỏ kết quả công thức còn lưu từ số mẫu để Excel / LibreOffice tính lại theo số mới
    sheet.eachRow({ includeEmpty: false }, (row) => row.eachCell({ includeEmpty: false }, (cell) => {
      const value = cell.value;
      // (exceljs không trả về kết quả 0 trong .value nhưng vẫn ghi lại khi lưu, nên luôn gán lại)
      if (value && typeof value === "object" && ("formula" in value || "sharedFormula" in value)) {
        const { result: _result, ...rest } = value as ExcelJS.CellFormulaValue;
        cell.value = rest as ExcelJS.CellValue;
      }
    }));
    // Một số mẫu còn chân trang của công ty khác
    const footer = sheet.headerFooter;
    for (const key of ["oddFooter", "evenFooter", "firstFooter", "oddHeader", "evenHeader", "firstHeader"] as const) {
      if (footer[key]) footer[key] = footer[key]!.replace(/Takasago Vietnam Co\., ?Ltd\.?/g, "Thien Nhat Minh Co., Ltd.");
    }
  }
  // Excel / LibreOffice tính lại công thức của mẫu khi mở
  workbook.calcProperties = { ...workbook.calcProperties, fullCalcOnLoad: true };
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
function put(sheet: ExcelJS.Worksheet, address: string, value: Value) {
  sheet.getCell(address).value = value === undefined ? null : value;
  if (typeof value === "string") filledTexts.set(sheet, (filledTexts.get(sheet) ?? new Set()).add(address));
}
/** Dấu X vào ô vuông của mẫu: căn giữa ngang và dọc, giữ khung / màu nền sẵn có. */
function tick(sheet: ExcelJS.Worksheet, address: string) {
  const cell = sheet.getCell(address);
  cell.value = "X";
  cell.alignment = { ...cell.alignment, horizontal: "center", vertical: "middle" };
  cell.font = { ...cell.font, bold: true };
}
function putDate(sheet: ExcelJS.Worksheet, address: string, iso: string | null | undefined) {
  const cell = sheet.getCell(address);
  cell.value = toDate(iso);
  if (cell.value && !cell.numFmt) cell.numFmt = "dd/mm/yyyy";
}
function merge(sheet: ExcelJS.Worksheet, range: string) {
  try { sheet.mergeCells(range); } catch { /* đã gộp sẵn trong mẫu */ }
}
/** Chữ trong ô ký: tên người duyệt; mẫu không có ô ngày riêng bên dưới thì thêm dòng thời gian duyệt. */
const signText = (step: SignStep | undefined) => {
  if (!step) return "";
  const name = signerLabel(step.signerName);
  if (step.result === "signed") return name || "Đã ký";
  if (step.result === "returned") return `${name}\n(trả về)`;
  if (step.result === "skipped") return "";
  return "";
};
/**
 * Bước ký của một khối trên mẫu. Khối duyệt lần lượt có nhiều bước cùng vai trò: gộp vào một ô
 * (tên những người đã ký, giờ ký của người ký sau cùng).
 */
export const stepOf = (steps: readonly SignStep[], role: ApprovalRole): SignStep | undefined => {
  const list = steps.filter((step) => step.role === role);
  if (list.length <= 1) return list[0];
  if (list.some((step) => step.result === "returned")) return list.find((step) => step.result === "returned");
  const signed = list.filter((step) => step.result === "signed");
  if (!signed.length) return list.find((step) => step.result === "pending") ?? list[0];
  const last = [...signed].sort((a, b) => String(a.actedAt).localeCompare(String(b.actedAt))).at(-1)!;
  // Đã có người ký thì in tên những người đã ký (kể cả khi cấp sau chưa ký)
  const signatures = signed.flatMap((step) => step.signature ? [step.signature] : []);
  return { ...last, signerName: signed.map((step) => step.signerName).filter(Boolean).join(", "), ...(signatures.length ? { signature: signatures[0], signatures } : {}) };
};
/** Khung (ô gộp) chứa một ô; ô không gộp thì chính nó. */
function boxOf(sheet: ExcelJS.Worksheet, address: string): { top: number; left: number; bottom: number; right: number } {
  const cell = sheet.getCell(address);
  const merges = (sheet as unknown as { _merges: Record<string, { model: { top: number; left: number; bottom: number; right: number } }> })._merges;
  const master = cell.isMerged ? cell.master.address : cell.address;
  const model = merges?.[master]?.model;
  return model ?? { top: Number(cell.row), left: Number(cell.col), bottom: Number(cell.row), right: Number(cell.col) };
}
const colPx = (sheet: ExcelJS.Worksheet, col: number) => Math.round((sheet.getColumn(col).width ?? 9) * 7 + 5);
const rowPx = (sheet: ExcelJS.Worksheet, row: number) => Math.round((sheet.getRow(row).height ?? 15) * 4 / 3);
/** Vị trí (cột / hàng có phần lẻ) của một điểm cách mép trái / trên của khung `px` điểm ảnh. */
function anchorAt(start: number, end: number, px: number, size: (index: number) => number): number {
  let left = px;
  for (let index = start; index <= end; index += 1) {
    const width = size(index);
    if (left < width) return index - 1 + left / width;
    left -= width;
  }
  return end;
}

/** Số dòng ước tính khi chữ tự xuống dòng trong khung rộng `widthPx`. */
const wrappedLines = (text: string, sizePt: number, widthPx: number) => {
  const perLine = Math.max(4, Math.floor(widthPx / (sizePt * 0.62 * 4 / 3)));
  return text.split("\n").reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / perLine)), 0);
};
/** Khung thấp hơn mức cần thì nới hàng cuối của khung (mẫu có ô ký chỉ một hàng). */
function ensureHeight(sheet: ExcelJS.Worksheet, box: { top: number; bottom: number }, neededPx: number) {
  let total = 0;
  for (let row = box.top; row <= box.bottom; row += 1) total += rowPx(sheet, row);
  if (total >= neededPx) return;
  sheet.getRow(box.bottom).height = Math.ceil((rowPx(sheet, box.bottom) + neededPx - total) * 3 / 4);
}

/** Bề rộng ký tự Arial (phần nghìn cỡ chữ) từ dấu cách đến ~; chữ có dấu tính theo chữ gốc. */
const ARIAL = [278, 278, 355, 556, 556, 889, 667, 191, 333, 333, 389, 584, 278, 333, 278, 278, 556, 556, 556, 556, 556, 556, 556, 556, 556, 556, 278, 278, 584, 584, 584, 556, 1015,
  667, 667, 722, 722, 667, 611, 778, 722, 278, 500, 667, 556, 833, 722, 778, 667, 778, 722, 667, 611, 722, 667, 944, 667, 667, 611, 278, 278, 278, 469, 556, 333,
  556, 556, 500, 556, 556, 278, 556, 556, 222, 222, 500, 222, 833, 556, 556, 556, 556, 333, 500, 278, 556, 500, 722, 500, 500, 500, 334, 260, 334, 584];
const ARIAL_EXTRA: Record<string, number> = { "đ": 556, "Đ": 722, "–": 556, "·": 333, "\u031b": 110 };
const arialWidth = (text: string) => [...text.normalize("NFD")].reduce((sum, char) =>
  sum + (/[\u0300-\u031a\u031c-\u036f]/.test(char) ? 0 : ARIAL_EXTRA[char] ?? ARIAL[char.charCodeAt(0) - 32] ?? 800), 0) / 1000;
/** Bề rộng dòng tính theo cỡ chữ (em), trừ hao 3% vì mỗi máy vẽ chữ hơi khác nhau. */
const lineLimit = (sizePt: number, widthPx: number) => widthPx * 0.97 / (sizePt * 4 / 3);
/** Số dòng khi chữ Arial tự xuống dòng theo từ (từ dài hơn cả dòng thì bị ngắt). */
function arialLines(text: string, sizePt: number, widthPx: number): number {
  const limit = lineLimit(sizePt, widthPx);
  const space = arialWidth(" ");
  return text.split("\n").reduce((total, paragraph) => {
    let lines = 1, used = 0;
    for (const word of paragraph.split(" ")) {
      const width = arialWidth(word);
      if (used > 0 && used + space + width > limit) { lines += 1; used = 0; }
      used += (used > 0 ? space : 0) + width;
      while (used > limit) { lines += 1; used -= limit; }
    }
    return total + lines;
  }, 0);
}
/** Ngắt dòng từ cuối lên: các dòng dưới đầy, phần ngắn ở dòng trên cùng. Từ 3 dòng trở lên thì hai dòng đầu chia đều, tránh một chữ lẻ. */
function linesFromEnd(text: string, sizePt: number, widthPx: number): string[] {
  const limit = lineLimit(sizePt, widthPx);
  return text.split("\n").flatMap((paragraph) => {
    const lines: string[] = [];
    for (const word of paragraph.trim().split(/\s+/).reverse()) {
      const joined = lines.length ? `${word} ${lines[0]}` : word;
      if (lines.length && arialWidth(joined) <= limit) lines[0] = joined; else lines.unshift(word);
    }
    if (lines.length >= 3 && arialWidth(lines[0]!) < limit * 0.4) {
      const words = `${lines[0]} ${lines[1]}`.split(" ");
      let top = words.shift()!;
      while (words.length > 1 && arialWidth(top) < arialWidth(words.join(" "))) top += ` ${words.shift()}`;
      if (arialWidth(top) <= limit) lines.splice(0, 2, top, words.join(" "));
    }
    return lines;
  });
}
/** Các ô chữ đã điền (qua put) của từng sheet: trước khi lưu, fitTexts nới để không ô nào bị che chữ. */
const filledTexts = new WeakMap<ExcelJS.Worksheet, Set<string>>();
const defaultHeight = (sheet: ExcelJS.Worksheet) => sheet.properties.defaultRowHeight || 15;
const fontOf = (cell: ExcelJS.Cell) => ({ size: cell.font?.size ?? 10, wide: (cell.font?.bold ? 1.06 : 1) * (cell.font?.name === "Times New Roman" ? 0.93 : 1) });
/** Khung in của sheet: cột cuối và hàng cuối của vùng in. */
function printEnd(sheet: ExcelJS.Worksheet): { col: number; row: number } {
  const match = /:\$?([A-Z]+)\$?(\d+)$/.exec(sheet.pageSetup.printArea ?? "");
  return match ? { col: sheet.getColumn(match[1]!).number, row: Number(match[2]) } : { col: sheet.columnCount, row: sheet.rowCount };
}
/** Chỗ chữ được phép chiếm: khung gộp; ô không gộp thì tràn phải tới sát ô có chữ, ô gộp khác hoặc đường kẻ dọc. */
function textBox(sheet: ExcelJS.Worksheet, address: string) {
  const cell = sheet.getCell(address);
  const area = { ...boxOf(sheet, address) };
  if (cell.isMerged || cell.alignment?.wrapText) return area;
  const last = printEnd(sheet).col;
  while (area.right < last) {
    const next = sheet.getCell(area.top, area.right + 1);
    if (next.isMerged || (next.value !== null && next.value !== "") || next.border?.left || sheet.getCell(area.top, area.right).border?.right) break;
    area.right += 1;
  }
  return area;
}
/** Bề rộng chữ trong khung (điểm ảnh). Độ rộng cột tính theo chữ số Arial 10 = 7,39 điểm ảnh, đo từ gạch chân trên PDF của 4 mẫu. */
const boxWidth = (sheet: ExcelJS.Worksheet, area: { left: number; right: number }) => {
  let width = -5;
  for (let col = area.left; col <= area.right; col += 1) width += (sheet.getColumn(col).width ?? 9) * 7.39;
  return width;
};
/**
 * Chữ dài hơn khung thì tự xuống dòng và nới hàng. Ô điền trên gạch chân: chữ nở lên trên, căn phải, dòng cuối luôn đầy và nằm
 * trên gạch, ngang với tiêu đề của ô. Ô trong bảng (có viền hai bên), khung nhiều hàng và ô không gạch chân giữ kiểu của mẫu.
 */
function fitTexts(sheet: ExcelJS.Worksheet) {
  for (const address of filledTexts.get(sheet) ?? []) {
    const cell = sheet.getCell(address);
    if (typeof cell.value !== "string" || !cell.value.trim()) continue;
    const area = textBox(sheet, address);
    const { size, wide } = fontOf(cell);
    const lines = arialLines(cell.value, size * wide, boxWidth(sheet, area));
    if (lines === 1) continue;
    const table = Boolean(cell.border?.left && sheet.getCell(area.top, area.right).border?.right);
    if (!cell.isMerged && area.right > area.left) {
      // Gộp ô làm mất gạch chân của các ô bên phải: giữ lại
      const borders = Array.from({ length: area.right - area.left + 1 }, (_, index) => ({ ...sheet.getCell(area.top, area.left + index).border }));
      sheet.mergeCells(area.top, area.left, area.bottom, area.right);
      borders.forEach((border, index) => { const part = sheet.getCell(area.top, area.left + index); part.style = { ...part.style, border }; });
    }
    const multiRow = area.bottom > area.top;
    const field = !table && !multiRow;
    // Ô số báo giá của P-COST-01 / P-COST-03 không có gạch chân nhưng nằm cùng hàng ô có gạch
    const fromEnd = field && (Boolean(cell.border?.bottom) || (sheet.name === "P-COST-01" && address === "E19") || (sheet.name === "P-COST-03" && address === "D13"));
    let count = lines;
    if (fromEnd) {
      const parts = linesFromEnd(cell.value, size * wide, boxWidth(sheet, area));
      count = parts.reduce((sum, part) => sum + arialLines(part, size * wide, boxWidth(sheet, area)), 0);
      cell.value = parts.join("\n");
    }
    cell.alignment = { ...cell.alignment, wrapText: true, shrinkToFit: false, ...(field ? { vertical: "bottom" as const } : {}), ...(fromEnd ? { horizontal: "right" as const } : {}) };
    if (field) {
      sheet.getRow(area.top).eachCell({ includeEmpty: false }, (other) => {
        if (other.style.alignment?.vertical && other.style.alignment.vertical !== "bottom") other.alignment = { ...other.alignment, vertical: "bottom" };
      });
    }
    growRows(sheet, area.top, area.bottom, count * size * 1.3 + 3);
  }
}
/** Nới đều các hàng của khung cho đủ chiều cao (điểm); Excel giới hạn 409 điểm mỗi hàng. */
function growRows(sheet: ExcelJS.Worksheet, top: number, bottom: number, needed: number) {
  let current = 0;
  for (let row = top; row <= bottom; row += 1) current += sheet.getRow(row).height ?? defaultHeight(sheet);
  if (current >= needed) return;
  const extra = (needed - current) / (bottom - top + 1);
  for (let row = top; row <= bottom; row += 1) sheet.getRow(row).height = Math.min(409, (sheet.getRow(row).height ?? defaultHeight(sheet)) + extra);
}
/** Mẫu in theo tỷ lệ cố định: hàng đã nới làm phiếu cao hơn một trang A4 thì giảm tỷ lệ cho vừa. */
function fitScale(sheet: ExcelJS.Worksheet) {
  if (sheet.pageSetup.fitToPage) return;
  const { row: last } = printEnd(sheet);
  let total = 0;
  for (let row = 1; row <= last; row += 1) total += sheet.getRow(row).height ?? defaultHeight(sheet);
  const { top = 0.75, bottom = 0.75 } = sheet.pageSetup.margins ?? {};
  const fit = Math.floor((841.9 - (top + bottom) * 72) / total * 100);
  if (fit < (sheet.pageSetup.scale ?? 100)) sheet.pageSetup.scale = Math.max(10, fit);
}
/**
 * Đoạn văn trên nhiều dòng kẻ của mẫu: ngắt từ cuối lên nên dòng trên cùng ngắn, các dòng dưới đầy, căn phải như các ô khác.
 * Dài hơn số dòng kẻ thì phần còn lại dồn vào dòng kẻ cuối (fitTexts nới hàng đó).
 */
function putLines(sheet: ExcelJS.Worksheet, addresses: readonly string[], text: string) {
  const first = sheet.getCell(addresses[0]!);
  const { size, wide } = fontOf(first);
  const lines = linesFromEnd(text.replace(/\s+/g, " ").trim(), size * wide, Math.min(...addresses.map((address) => boxWidth(sheet, textBox(sheet, address)))));
  addresses.forEach((address, index) => {
    const part = index === addresses.length - 1 ? lines.slice(index).join(" ") : lines[index];
    put(sheet, address, part || null);
    if (lines.length > 1 && part) sheet.getCell(address).alignment = { ...sheet.getCell(address).alignment, horizontal: "right" };
  });
}

/**
 * Ghi một ô ký:
 *  - có ảnh chữ ký trong hồ sơ: chèn ảnh chữ ký ở phần trên khung, dưới là họ tên (và giờ ký);
 *  - hồ sơ chưa có chữ ký: chỉ ghi họ tên (và giờ ký) vào ô;
 *  - bản in: để trống chỗ ký tay, chỉ ghi họ tên (và giờ ký) sát đáy khung.
 */
function writeSign(sheet: ExcelJS.Worksheet, address: string, step: SignStep | undefined, options: { size: number; font?: string }) {
  const cell = sheet.getCell(address);
  const baseFont = { ...cell.font, size: options.size, ...(options.font ? { name: options.font } : {}) };
  cell.font = baseFont;
  const plain = signText(step) || null;
  if (!step || step.result !== "signed" || (step.signature === undefined && !step.printed)) {
    cell.value = plain;
    cell.alignment = { ...cell.alignment, wrapText: true, vertical: "middle", horizontal: "center" };
    return;
  }
  const name = signerLabel(step.signerName) || "Đã ký";
  const below = name;
  const box = boxOf(sheet, address);
  let boxW = 0;
  for (let col = box.left; col <= box.right; col += 1) boxW += colPx(sheet, col);
  const belowH = Math.round(wrappedLines(below, options.size, boxW) * options.size * 1.35 * 4 / 3) + 4;
  if (step.printed) {
    // Chừa chỗ ký tay phía trên họ tên
    ensureHeight(sheet, box, belowH + 44);
    cell.value = below;
    cell.alignment = { ...cell.alignment, wrapText: true, vertical: "bottom", horizontal: "center" };
    return;
  }
  if (!step.signature) {
    // Chưa có chữ ký trong hồ sơ: chỉ ghi tên người ký vào ô
    cell.value = below;
    cell.alignment = { ...cell.alignment, wrapText: true, vertical: "middle", horizontal: "center" };
    return;
  }
  cell.value = below;
  cell.alignment = { ...cell.alignment, wrapText: true, vertical: "bottom", horizontal: "center" };
  // Chỗ cho ảnh chữ ký phía trên họ tên
  ensureHeight(sheet, box, belowH + 46);
  let boxH = 0;
  for (let row = box.top; row <= box.bottom; row += 1) boxH += rowPx(sheet, row);
  // Nhiều người ký chung ô: chữ ký xếp cạnh nhau
  const images = step.signatures?.length ? step.signatures : [step.signature];
  const slot = boxW / images.length;
  images.forEach((signature, index) => placeSignature(sheet, signature, box, { left: slot * index, width: slot, height: boxH - belowH - 2 }));
}

function placeSignature(sheet: ExcelJS.Worksheet, signature: SignImage, box: { top: number; left: number; bottom: number; right: number }, area: { left: number; width: number; height: number }) {
  const areaH = Math.max(12, area.height);
  const scale = Math.min((area.width * 0.9) / signature.width, areaH / signature.height);
  const width = Math.max(1, Math.round(signature.width * scale)), height = Math.max(1, Math.round(signature.height * scale));
  const image = sheet.workbook.addImage({ buffer: signature.bytes.slice().buffer as ArrayBuffer, extension: signature.extension });
  sheet.addImage(image, {
    tl: { col: anchorAt(box.left, box.right, area.left + (area.width - width) / 2, (index) => colPx(sheet, index)), row: anchorAt(box.top, box.bottom, Math.max(2, (areaH - height) / 2), (index) => rowPx(sheet, index)) } as ExcelJS.Anchor,
    ext: { width, height }, editAs: "oneCell",
  });
}

function signBox(sheet: ExcelJS.Worksheet, steps: readonly SignStep[], boxes: readonly [ApprovalRole, string, string | null][]) {
  for (const [role, nameCell, dateCell] of boxes) {
    const step = stepOf(steps, role);
    writeSign(sheet, nameCell, step, { size: 8 });
    if (dateCell) putDate(sheet, dateCell, step?.result === "signed" ? vnDay(step.actedAt) : null);
  }
}
const box = (checked: boolean) => checked ? "☑" : "☐";

/* ───────────────────────── P-COST-03 Ngân sách ───────────────────────── */
export type BudgetFormInput = { sheet: BudgetSheet; project: ProjectInfo; codes: readonly CostCode[]; steps: readonly SignStep[] };

export async function fillBudgetSheet(template: ArrayBuffer | Uint8Array, input: BudgetFormInput): Promise<Uint8Array> {
  input = { ...input, steps: await prepareSteps(input.steps) };
  const { workbook, sheet: ws } = await open(template);
  const { sheet, project } = input;
  // Tìm dòng của từng mã trong mẫu (cột B bên trái, cột K bên phải), xóa số mẫu
  const rows = new Map<string, { row: number; right: boolean }>();
  for (let row = 19; row <= 62; row += 1) {
    for (const [col, right] of [[2, false], [11, true]] as const) {
      const code = String(ws.getCell(row, col).value ?? "").trim();
      if (!/^[1-4]\d{2}$/.test(code)) continue;
      rows.set(code, { row, right });
      for (const target of right ? [13, 14, 15, 17] : [4, 5, 6, 8]) ws.getCell(row, target).value = null;
    }
  }
  const extra: string[] = [];
  for (const line of sheet.lines) {
    const place = rows.get(line.code);
    if (!place) { extra.push(`${costCodeLabel(line.code, input.codes)}: ngân sách ${line.budget.toLocaleString("vi-VN")}`); continue; }
    const [nett, budget, supplier, contingency] = place.right ? [13, 14, 15, 17] : [4, 5, 6, 8];
    ws.getCell(place.row, nett).value = line.nett || null;
    ws.getCell(place.row, budget).value = line.budget || null;
    put(ws, ws.getCell(place.row, supplier).address, quoteAmount(line.supplier) ?? (line.supplier || null));
    if (quoteAmount(line.supplier) !== null) ws.getCell(place.row, supplier).numFmt = "#,##0";
    put(ws, ws.getCell(place.row, contingency).address, line.contingency || (place.right && line.remark ? line.remark : null));
  }
  put(ws, "B6", `${box(sheet.confirmation === "confirmed")} XÁC NHẬN   /   ${box(sheet.confirmation === "tentative")} XN TẠM`);
  put(ws, "D8", project.code);
  put(ws, "G8", sheet.number);
  put(ws, "D9", project.name);
  putDate(ws, "D10", project.plannedStart);
  putDate(ws, "F10", project.plannedEnd);
  put(ws, "L10", sheet.contractValue);
  put(ws, "D13", sheet.quoteNo);
  put(ws, "G13", sheet.exchangeRate);
  put(ws, "H13", Number(sheet.createdAt.slice(0, 4)) || null);
  put(ws, "D14", sheet.offerPrice);
  putDate(ws, "Q2", vnDay(sheet.approvedAt ?? sheet.submittedAt ?? sheet.createdAt));
  put(ws, "Q3", Math.max(0, sheet.revision - 1));
  signBox(ws, input.steps, [["leader", "M3", null], ["technical", "N3", null], ["pic", "O3", null]]);
  for (const [role, cell] of [["leader", "M7"], ["technical", "N7"], ["pic", "O7"]] as const) {
    const step = stepOf(input.steps, role);
    put(ws, cell, `Ngày: ${step?.result === "signed" ? dmy(vnDay(step.actedAt)) : ""}`);
  }
  const totals = sheetTotals(sheet);
  // Ghi chú và tổng nằm dưới bảng: gộp ngang phiếu và đưa vào vùng in
  merge(ws, "B63:Q63");
  merge(ws, "B64:Q64");
  if (extra.length || sheet.note) {
    put(ws, "B63", [sheet.note, extra.length ? `Mã khác: ${extra.join("; ")}` : ""].filter(Boolean).join(" · "));
    ws.getCell("B63").font = { name: "Arial", size: 14 };
    ws.getRow(63).height = 22;
  }
  ws.getCell("B63").alignment = { horizontal: "center", vertical: "middle" };
  ws.getCell("B64").alignment = { horizontal: "right", vertical: "middle" };
  ws.pageSetup.printArea = "A1:S64";
  ws.getCell("B64").value = `Xuất từ Quản trị Online TNM. Tổng ngân sách ${totals.total.toLocaleString("vi-VN")} đ, lợi nhuận B ${totals.profitB.toLocaleString("vi-VN")} đ.`;
  ws.getCell("B64").font = { italic: true, size: 8, color: { argb: "FF64748B" } };
  return finish(workbook);
}

/* ───────────────────────── P-CC-07 / P-CC-08 Đơn đặt hàng ───────────────────────── */
export type OrderFormInput = {
  order: PurchaseOrder;
  project: ProjectInfo;
  steps: readonly SignStep[];
  /** Số ngân sách đang dùng (S…-01). */
  budgetNumber: string;
  quoteRef?: string;
  quoteDate?: string | null;
  /** Đơn lập từ bảng so sánh báo giá (tích ô "Bảng so sánh"). */
  hasComparison?: boolean;
};

export function paymentTermsText(order: Pick<PurchaseOrder, "advanceRequired" | "advancePct" | "prepayRequired"> & Partial<Pick<PurchaseOrder, "prepayPct" | "paymentDueMode" | "paymentDueDays">>): string {
  const split = paymentSplit(order);
  const pct = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
  const parts = [
    ...(split.advance ? [`Tạm ứng ${pct(split.advance)} sau khi NCC ký xác nhận PO`] : []),
    ...(split.prepay ? [`thanh toán ${pct(split.prepay)} trước khi giao hàng (theo đề nghị thanh toán được duyệt)`] : []),
    ...(split.final ? [`thanh toán ${pct(split.final)} sau khi nhận hàng, có biên bản giao nhận hai bên ký và hóa đơn GTGT, ${order.paymentDueMode === "days" && order.paymentDueDays
      ? `trong vòng ${order.paymentDueDays} ngày kể từ ngày nhận đủ chứng từ`
      : "chi vào ngày 15 tháng sau tháng nhận đủ chứng từ (theo quy định thanh toán của Thiên Nhật Minh)"}`] : []),
  ];
  const text = parts.join("; ");
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}.`;
}
/** Danh mục hàng trong một ô; quá 3000 ký tự thì ghi rõ còn bao nhiêu mặt hàng, không cắt ngang. */
const itemsSummary = (order: PurchaseOrder) => {
  let text = "";
  for (const [index, item] of order.items.entries()) {
    const part = `${item.name}${item.spec ? ` (${item.spec})` : ""}: ${item.quantity.toLocaleString("vi-VN")} ${item.unit}`;
    if (index > 0 && text.length + part.length > 3000) return `${text}; và ${order.items.length - index} mặt hàng khác`;
    text += `${index ? "; " : ""}${part}`;
  }
  return text;
};

function addItemsSheet(workbook: ExcelJS.Workbook, order: PurchaseOrder, title: string) {
  const ws = workbook.addWorksheet("Chi tiết hàng", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  ws.columns = [{ width: 6 }, { width: 38 }, { width: 28 }, { width: 9 }, { width: 11 }, { width: 16 }, { width: 18 }];
  ws.addRow([`${title} · ${order.poNo || order.code} · DANH MỤC HÀNG HÓA`]).font = { bold: true, size: 13 };
  ws.addRow([`Nhà cung cấp: ${order.supplier || "—"}    Mã ngân sách: ${order.budgetCode ?? "—"}`]);
  ws.addRow([]);
  const head = ws.addRow(["STT", "Tên hàng", "Quy cách / thông số", "ĐVT", "Số lượng", "Đơn giá (VNĐ)", "Thành tiền (VNĐ)"]);
  head.font = { bold: true };
  head.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2E8F0" } }; });
  const first = ws.rowCount + 1;
  order.items.forEach((item, index) => {
    const row = ws.addRow([index + 1, item.name, item.spec, item.unit, item.quantity, item.unitPrice, null]);
    row.getCell(7).value = { formula: `ROUND(E${row.number}*F${row.number},0)` };
  });
  const total = ws.addRow(["", "Cộng (chưa gồm VAT)", "", "", "", "", null]);
  total.getCell(7).value = { formula: `SUM(G${first}:G${Math.max(first, ws.rowCount - 1)})` };
  total.font = { bold: true };
  for (let row = first - 1; row <= ws.rowCount; row += 1) {
    ws.getRow(row).eachCell({ includeEmpty: true }, (cell, col) => {
      if (col > 7) return;
      cell.border = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };
      if (col >= 5) cell.numFmt = "#,##0";
      cell.alignment = { vertical: "middle", wrapText: col === 2 || col === 3 };
    });
  }
}

function fillOrderHeader(ws: ExcelJS.Worksheet, input: OrderFormInput, issueIso: string | null, poNo: string) {
  const { order, project } = input;
  put(ws, "C10", order.supplier || null);
  // Mẫu lấy lại tên NCC bằng công thức =C10 (Kính gửi, ô ký Bên Bán): ghi chữ trực tiếp để tên dài cũng tự xuống dòng
  for (const address of ["D20", "B62"]) if ((ws.getCell(address).value as ExcelJS.CellFormulaValue | null)?.formula === "C10") put(ws, address, order.supplier || null);
  putDate(ws, "S10", issueIso);
  put(ws, "S12", poNo);
  put(ws, "S14", project.code);
  put(ws, "S16", project.name);
  put(ws, "C18", order.supplierContact || null);
  put(ws, "S18", order.budgetCode ?? "");
  put(ws, "G22", order.title);
  put(ws, "B24", itemsSummary(order));
  put(ws, "B29", input.quoteRef ?? "");
  putDate(ws, "P29", input.quoteDate ?? null);
  // Số tiền bằng chữ đứng ngay sau nhãn "Giá Trị Đơn Hàng" (cùng hàng, trên gạch chân của ô đơn vị: P-CC-07 ô F33, P-CC-08 ô H33);
  // hàng dưới chỉ còn "(VND số tiền)", bỏ gạch chân trống
  const words = ["F33", "H33"].find((address) => /Việt Nam Đồng/.test(String(ws.getCell(address).value ?? ""))) ?? "H33";
  put(ws, words, vndInWords(order.totalEstimate));
  ws.getCell(words).alignment = { horizontal: "left", vertical: "bottom" };
  put(ws, "B35", null);
  for (let col = 2; col <= 18; col += 1) {
    const cell = ws.getRow(35).getCell(col);
    if (cell.border?.bottom) cell.border = { ...cell.border, bottom: {} };
  }
  put(ws, "U35", order.totalEstimate);
}

/** P-CC-07 đơn đặt hàng nháp: ngày mục tiêu và ô ký 6 bộ phận, phần xác nhận đặt hàng A–E. */
export async function fillPurchaseDraft(template: ArrayBuffer | Uint8Array, input: OrderFormInput): Promise<Uint8Array> {
  input = { ...input, steps: await prepareSteps(input.steps) };
  const { workbook, sheet: ws } = await open(template);
  const { order } = input;
  fillOrderHeader(ws, input, vnDay(order.submittedAt ?? order.createdAt), order.code);
  put(ws, "F12", null);
  // Hàng 3: ngày mục tiêu; hàng 5: người ký; hàng 8: ngày ký (HC, Lãnh đạo, Kế toán, Vật tư, Kỹ thuật, Phụ trách)
  const columns: [ApprovalRole, string][] = [["admin_office", "J"], ["leader", "M"], ["accounting", "P"], ["material", "S"], ["technical", "V"], ["pic", "Y"]];
  for (const [role, col] of columns) putDate(ws, `${col}3`, stepOf(input.steps, role)?.targetDate ?? null);
  signBox(ws, input.steps, columns.map(([role, col]) => [role, `${col}5`, `${col}8`] as [ApprovalRole, string, string]));
  putDate(ws, "J37", order.expectedDelivery ?? order.neededBy);
  put(ws, "J39", deliveryText(order.deliveryAddress) || null);
  putLines(ws, ["J41", "J42"], [paymentTermsText(order), order.note].filter(Boolean).join(" · "));
  tick(ws, "I44");
  put(ws, "J54", input.budgetNumber || null);
  put(ws, "J55", order.budgetA ?? null);
  put(ws, "J56", order.budgetB ?? null);
  if (input.hasComparison) tick(ws, "J65");
  addItemsSheet(workbook, order, "ĐƠN ĐẶT HÀNG (NHÁP)");
  return finish(workbook);
}

/** P-CC-08 PO chính thức gửi NCC ký: chỉ trang PO. Điều khoản & điều kiện là file PDF của công ty, ghép khi xuất "PDF gộp gửi NCC". */
export async function fillPurchaseOrder(template: ArrayBuffer | Uint8Array, input: OrderFormInput): Promise<Uint8Array> {
  const { workbook, sheet: ws } = await open(template);
  const { order } = input;
  fillOrderHeader(ws, input, vnDay(order.poIssuedAt ?? order.approvedAt ?? order.createdAt), order.poNo || order.code);
  // Địa chỉ, điện thoại, email NCC (ô vàng của mẫu)
  // Địa chỉ NCC: ô rộng như ô NCC (C:K), dài thì fitTexts cho xuống dòng
  const addressFont = ws.getCell("F12").font;
  const addressBorder = ws.getCell("F12").border;
  ws.unMergeCells("F12:K12");
  for (let col = 3; col <= 11; col += 1) {
    const cell = ws.getRow(12).getCell(col);
    cell.value = null;
    cell.font = addressFont;
    cell.border = { ...cell.border, bottom: addressBorder?.bottom ?? { style: "thin" } };
  }
  ws.mergeCells("C12:K12");
  put(ws, "C12", order.supplierAddress || null);
  ws.getCell("C12").alignment = { horizontal: "left", vertical: "bottom" };
  put(ws, "F14", order.supplierPhone || null);
  put(ws, "F16", order.supplierEmail || null);
  putDate(ws, "J39", order.expectedDelivery ?? order.neededBy);
  put(ws, "J41", deliveryText(order.deliveryAddress) || null);
  putLines(ws, ["J43", "J44"], [paymentTermsText(order), order.note].filter(Boolean).join(" · "));
  tick(ws, "I46");
  for (const address of ["P56", "P58"]) tick(ws, address);
  // Tỷ lệ in cố định: để "vừa 1 trang" thì máy chuyển PDF (ComPDF) thu PO còn khoảng 1/3 khổ, dồn góc trên trái
  Object.assign(ws.pageSetup, { fitToPage: false, scale: 77, horizontalCentered: true });
  fitTexts(ws);
  fitScale(ws);
  return finish(workbook);
}

/* ───────────────────────── P-CF-03 Yêu cầu thanh toán ───────────────────────── */
export type PaymentFormInput = {
  payment: PurchasePayment;
  order: PurchaseOrder;
  project: ProjectInfo;
  steps: readonly SignStep[];
  budgetNumber: string;
  /** Các khoản đã chi trước của PO (lịch sử thanh toán). */
  history: readonly PurchasePayment[];
};

export async function fillPaymentRequest(template: ArrayBuffer | Uint8Array, input: PaymentFormInput): Promise<Uint8Array> {
  input = { ...input, steps: await prepareSteps(input.steps) };
  const { workbook, sheet: ws } = await open(template);
  const { payment, order, project } = input;
  const poAmount = order.totalActual ?? order.totalEstimate;
  const paidBefore = input.history.reduce((sum, item) => sum + item.amount, 0);
  put(ws, "E9", [project.code, input.budgetNumber].filter(Boolean).join(" / "));
  put(ws, "K9", project.name);
  put(ws, "V9", payment.rfpNo || "RFP-");
  putDate(ws, "D10", vnDay(payment.requestedAt));
  putDate(ws, "O10", vnDay(payment.paidAt));
  const line = (row: number, item: PurchasePayment, paid: number) => {
    put(ws, `B${row}`, item.payee || order.supplier);
    put(ws, `F${row}`, order.budgetCode ?? "");
    put(ws, `G${row}`, order.poNo || order.code);
    put(ws, `I${row}`, poAmount);
    put(ws, `I${row + 1}`, paid);
    put(ws, `L${row}`, item.invoiceNo || (item.kind === "advance" ? "tạm ứng" : ""));
    putDate(ws, `L${row + 1}`, item.invoiceDate);
    put(ws, `Q${row}`, item.amount);
    put(ws, `Q${row + 1}`, item.vatAmount);
    put(ws, `R${row}`, item.amount);
    put(ws, `U${row}`, item.vatAmount);
  };
  line(16, payment, paidBefore);
  let running = 0;
  input.history.slice(0, 4).forEach((item, index) => { running += item.amount; line(32 + index * 2, item, running); });
  put(ws, "R40", { formula: "SUM(R32:T39)" });
  put(ws, "U40", { formula: "SUM(U32:X39)" });
  put(ws, "R42", { formula: "R40+U40" });
  signBox(ws, input.steps, [["leader", "L4", "L6"], ["material", "Q4", "Q6"], ["technical", "R4", "R6"], ["pic", "U4", "U6"]]);
  const accountant = ws.getCell("J4");
  accountant.value = payment.paidAt ? `Đã chi\n${payment.paidMethod || ""}`.trim() : null;
  accountant.alignment = { wrapText: true, vertical: "middle", horizontal: "center" };
  accountant.font = { size: 8 };
  putDate(ws, "J6", vnDay(payment.paidAt));
  if (input.history.length > 4) put(ws, "B45", `Còn ${input.history.length - 4} khoản đã chi trước đó không đủ chỗ in, tổng đã chi trước: ${paidBefore.toLocaleString("vi-VN")} đ.`);
  return finish(workbook);
}

/* ───────────────────────── P-COST-05 Báo cáo giải thích ───────────────────────── */
export type ExplanatoryFormInput = { report: ExplanatoryReport; project: ProjectInfo; steps: readonly SignStep[];
  /** false: người xuất không được xem số tiền còn lại, để trống B (đã đặt), D và E. */ showBalance?: boolean };

export async function fillExplanatory(template: ArrayBuffer | Uint8Array, input: ExplanatoryFormInput): Promise<Uint8Array> {
  input = { ...input, steps: await prepareSteps(input.steps) };
  const { workbook, sheet: ws } = await open(template);
  const { report, project } = input;
  const showBalance = input.showBalance !== false;
  merge(ws, "S2:U2");
  putDate(ws, "S2", vnDay(report.submittedAt ?? report.createdAt));
  ws.getCell("S2").alignment = { horizontal: "center" };
  put(ws, "S4", report.createdByName || null);
  put(ws, "B11", report.kind === "budget_change" ? "X" : null);
  put(ws, "B12", report.kind === "warranty" ? "X" : null);
  put(ws, "B13", report.kind === "other" ? "X" : null);
  put(ws, "F15", `${project.code}   (số báo cáo ${report.number})`);
  put(ws, "F17", project.name);
  putDate(ws, "K19", report.warrantyDoneOn);
  const sample = ws.getRow(24);
  for (let row = 24; row <= 38; row += 1) {
    for (const range of ["B:E", "F:I", "J:M", "N:Q", "R:U"]) {
      const [from, to] = range.split(":");
      merge(ws, `${from}${row}:${to}${row}`);
    }
    for (const col of row === 38 ? ["B", "F", "J", "N", "R"] : ["A", "B", "F", "J", "N", "R"]) {
      const cell = ws.getCell(`${col}${row}`);
      cell.value = null;
      cell.numFmt = sample.getCell(col).numFmt || "#,##0";
      if (col !== "A") cell.alignment = { horizontal: "right" };
    }
  }
  report.lines.slice(0, 14).forEach((line, index) => {
    const row = 24 + index;
    put(ws, `A${row}`, Number(line.code));
    put(ws, `B${row}`, line.budgetA);
    put(ws, `J${row}`, line.neededC);
    if (!showBalance) return;
    put(ws, `F${row}`, line.orderedB);
    put(ws, `N${row}`, { formula: `F${row}+J${row}`, result: lineD(line) });
    put(ws, `R${row}`, { formula: `N${row}-B${row}`, result: lineE(line) });
  });
  for (const col of showBalance ? ["B", "F", "J", "N", "R"] : ["B", "J"]) put(ws, `${col}38`, { formula: `SUM(${col}24:${col}37)` });
  merge(ws, "A42:U46");
  const text = ws.getCell("A42");
  put(ws, "A42", explanationText(report));
  text.alignment = { wrapText: true, vertical: "top" };
  const attachments: [keyof ExplanatoryReport["attachments"], number][] = [["customerRequest", 49], ["overQuote", 51], ["incident", 53], ["drawing", 55]];
  for (const [key, row] of attachments) { put(ws, `I${row}`, report.attachments[key] ? "X" : null); put(ws, `K${row}`, report.attachments[key] ? null : "X"); }
  const boxes: [ApprovalRole, string][] = [["leader", "L"], ["accounting", "N"], ["material", "P"], ["technical", "R"], ["pic", "T"]];
  // Hàng 10: ngày ký của từng ô
  for (const [, col] of boxes) {
    const range = `${col}10:${String.fromCharCode(col.charCodeAt(0) + 1)}10`;
    merge(ws, range);
    const cell = ws.getCell(`${col}10`);
    cell.style = { font: { size: 8 }, numFmt: "dd/mm/yyyy", alignment: { horizontal: "center", vertical: "middle", shrinkToFit: true }, border: { top: { style: "thin" }, left: { style: "thin" }, right: { style: "thin" }, bottom: { style: "thin" } } };
  }
  signBox(ws, input.steps, boxes.map(([role, col]) => [role, `${col}7`, `${col}10`] as [ApprovalRole, string, string]));
  fitTexts(ws);
  fitScale(ws);
  return finish(workbook);
}

/* ───────────────────────── P-COST-01 Xác nhận dự án ───────────────────────── */
export type ContractFormInput = { contract: ProjectContract; project: ProjectInfo; steps: readonly SignStep[] };

/**
 * Lưu ý (E50): vừa một dòng thì giữ nguyên các dòng kẻ của mẫu; dài hơn (hoặc có xuống dòng) thì gộp E50:W53 thành một khung
 * tự xuống dòng và nới hàng. Không để chữ tràn khỏi ô: mẫu in vừa một trang nên chữ tràn ngang làm cả phiếu bị thu nhỏ.
 */
function fillContractNote(ws: ExcelJS.Worksheet, note: string) {
  const text = note.replace(/\r\n?/g, "\n").trim();
  if (!text) return;
  const top = 50, bottom = 53, size = 10;
  const width = boxWidth(ws, { left: ws.getColumn("E").number, right: ws.getColumn("W").number });
  const lines = arialLines(text, size, width);
  merge(ws, lines === 1 ? "E50:W50" : "E50:W53");
  const cell = ws.getCell("E50");
  cell.value = text;
  cell.alignment = { horizontal: "left", vertical: "top", wrapText: true };
  ws.getCell("C50").alignment = { ...ws.getCell("C50").alignment, vertical: "top" };
  if (lines === 1) return;
  // Chỉ còn một đường kẻ ở đáy khung
  for (let row = top; row <= bottom; row += 1) {
    for (let col = ws.getColumn("C").number; col <= ws.getColumn("W").number; col += 1) {
      const edge = ws.getCell(row, col);
      edge.style = { ...edge.style, border: row === bottom ? { bottom: { style: "thin" } } : {} };
    }
  }
  // Phiếu cao hết trang thì đường kẻ đáy không đè lên chân trang
  ws.pageSetup.margins = { ...ws.pageSetup.margins!, bottom: 0.4 };
  growRows(ws, top, bottom, lines * size * 1.3 + 6);
}

export async function fillContract(template: ArrayBuffer | Uint8Array, input: ContractFormInput): Promise<Uint8Array> {
  // Ô ký theo người ký; bước Lập phiếu và bước Lãnh đạo giữ nguyên ô
  input = { ...input, steps: (await prepareSteps(input.steps)).map((step) => step.box && step.role !== "pic" && step.role !== "leader" ? { ...step, role: step.box } : step) };
  const { workbook, sheet: ws } = await open(template);
  const { contract, project } = input;
  const attach = contract.attachments;
  put(ws, "Q2", `${box(contract.confirmation === "confirmed")} Xác Nhận  /  ${box(contract.confirmation === "tentative")} Xác Nhận Tạm   (lần ${contract.revision})`);
  putDate(ws, "F12", contract.issuedOn);
  put(ws, "E14", project.code);
  put(ws, "K14", project.name);
  putLines(ws, ["F16", "F17"], contract.description);
  put(ws, "E19", contract.quoteNo || null);
  putDate(ws, "Q19", contract.quoteDate);
  put(ws, "I21", contract.quoteValue);
  put(ws, "L24", contract.confirmedValue);
  merge(ws, "G29:L29");
  merge(ws, "P29:S29");
  put(ws, "G29", contract.customerDocNo || null);
  ws.getCell("G29").alignment = { wrapText: false, vertical: "bottom" };
  putDate(ws, "P29", contract.customerDocDate);
  putLines(ws, ["G31", "G32", "G33"], contract.paymentTerms);
  put(ws, "E35", contract.customerName || null);
  put(ws, "Q35", contract.ownerName || null);
  putDate(ws, "G37", contract.startOn);
  putDate(ws, "P37", contract.endOn);
  const mark = (address: string, label: string, checked: boolean, active: boolean) => put(ws, address, `${active ? `${box(checked)} ` : ""}${label}`);
  const confirmed = contract.confirmation === "confirmed";
  mark("G40", "Báo giá có ký xác nhận hoặc PO/Hợp Đồng", attach.signedQuoteOrPo, confirmed);
  mark("G41", "Báo giá TNM gửi có ký đóng dấu", attach.stampedQuote, confirmed);
  mark("G42", "Tiến độ tổng", attach.masterSchedule, confirmed);
  mark("G43", "Bản vẽ", attach.drawings, confirmed);
  mark("G45", "Báo giá TNM gửi có ký đóng dấu", attach.stampedQuote, !confirmed);
  mark("G46", "Thông tin hướng dẫn từ khách hàng", attach.customerInstruction, !confirmed);
  mark("G48", "Tiến độ tổng", attach.masterSchedule, !confirmed);
  mark("G49", "Bản vẽ", attach.drawings, !confirmed);
  fillContractNote(ws, contract.note);
  // Ô ký: HC, Kế toán (KT), Lãnh đạo, VT-Kho, P. Kỹ thuật, Phụ trách. Trong ô chỉ ghi tên người ký,
  // ô "Ngày:" bên dưới (hàng 10) ghi ngày giờ ký
  const boxes: [ApprovalRole, string][] = [["admin_office", "L"], ["accounting", "N"], ["leader", "P"], ["material", "R"], ["technical", "T"], ["pic", "V"]];
  for (const [role, col] of boxes) {
    merge(ws, `${col}6:${String.fromCharCode(col.charCodeAt(0) + 1)}9`);
    const step = stepOf(input.steps, role);
    if (step?.result === "signed" || step?.result === "returned") writeSign(ws, `${col}6`, { ...step, signerName: step.signerName.split(", ").join("\n") }, { size: step.signerName.includes(", ") ? 7 : 8 });
    else ws.getCell(`${col}6`).value = null;
    const time = ws.getCell(`${col}10`);
    time.value = step?.result === "signed" && step.actedAt ? vnDateTime(step.actedAt).replace(/\/(\d{2})(\d{2}) /, "/$2 ") : null;
    time.font = { ...time.font, size: 7 };
    time.alignment = { horizontal: "center", vertical: "middle", shrinkToFit: true };
    // Gộp ô làm mất viền phải / viền đáy của khung: kẻ lại
    const left = col.charCodeAt(0);
    for (let row = 6; row <= 9; row += 1) {
      for (const [code, side] of [[left, "left"], [left + 1, "right"]] as const) {
        const cell = ws.getCell(`${String.fromCharCode(code)}${row}`);
        cell.style = { ...cell.style, border: { [side]: { style: "thin" }, ...(row === 9 ? { bottom: { style: "thin" } } : {}) } };
      }
    }
  }
  return finish(workbook);
}

/* ───────────────────────── P-COST-08 Phiếu yêu cầu vật tư (dựng mẫu mới) ───────────────────────── */
export type MaterialFormInput = { request: MaterialRequest; project: ProjectInfo; steps: readonly SignStep[]; quotes?: readonly MaterialQuote[]; codes?: readonly CostCode[] };

const thin: Partial<ExcelJS.Borders> = { top: { style: "thin" }, left: { style: "thin" }, bottom: { style: "thin" }, right: { style: "thin" } };

/**
 * P-COST-08 điền vào khung mẫu của công ty (public/templates/quy-trinh/P-COST-08.xlsx, dựng lại từ file .xls gốc,
 * chỉ giữ chữ, định dạng, logo; không mang macro): Tên / Số dự án C10, C11; Ngày, Người yêu cầu H10, H11;
 * bảng vật tư từ dòng 14 (21 dòng sẵn, nhiều hơn thì chèn thêm); ô ký dưới dòng 36.
 */
export async function fillMaterialRequest(template: ArrayBuffer | Uint8Array, input: MaterialFormInput): Promise<Uint8Array> {
  input = { ...input, steps: await prepareSteps(input.steps) };
  const { request, project } = input;
  const { workbook, sheet: ws } = await open(template);
  put(ws, "C10", project.name);
  put(ws, "C11", project.code);
  put(ws, "H10", dmy(request.requestedOn));
  put(ws, "H11", request.requesterName);
  const first = 14, slots = 21;
  const extra = Math.max(0, request.items.length - slots);
  // Chèn thêm dòng (chép định dạng dòng giữa bảng) để dòng cuối có viền đôi vẫn nằm cuối
  if (extra) {
    ws.duplicateRow(first + slots - 2, extra, true);
    for (let index = 0; index < extra; index += 1) merge(ws, `B${first + slots - 1 + index}:C${first + slots - 1 + index}`);
  }
  request.items.forEach((item, index) => {
    const rowNo = first + index;
    put(ws, `A${rowNo}`, index + 1);
    put(ws, `B${rowNo}`, item.name);
    put(ws, `D${rowNo}`, item.spec);
    put(ws, `E${rowNo}`, item.maker);
    put(ws, `F${rowNo}`, item.unit);
    put(ws, `G${rowNo}`, item.quantity);
    // Khung mẫu dùng chung một đối tượng định dạng cho nhiều ô: gán bản sao riêng cho từng ô, nếu không
    // đổi định dạng ô ngày sẽ kéo cả ô số lượng (và ngược lại: ngày hiện "46,357.", số lượng hiện "1.")
    const qty = ws.getCell(`G${rowNo}`);
    qty.style = { ...qty.style, numFmt: Number.isInteger(item.quantity) ? "#,##0" : "#,##0.###" };
    const day = ws.getCell(`H${rowNo}`);
    day.style = { ...day.style, numFmt: "dd/mm/yyyy" };
    putDate(ws, `H${rowNo}`, item.neededOn);
    put(ws, `I${rowNo}`, [item.note, item.budgetCode ? `Mã NS ${item.budgetCode}` : ""].filter(Boolean).join(" · "));
    for (const col of ["B", "D", "E", "I"]) ws.getCell(`${col}${rowNo}`).alignment = { ...ws.getCell(`${col}${rowNo}`).alignment, wrapText: true, vertical: "middle" };
    for (const col of ["A", "F", "G", "H"]) ws.getCell(`${col}${rowNo}`).alignment = { ...ws.getCell(`${col}${rowNo}`).alignment, horizontal: "center", vertical: "middle" };
  });
  const labelRow = 36 + extra;
  // Dòng trống giữa bảng và ô ký: ghi chú chung của phiếu
  if (request.note) {
    merge(ws, `A${labelRow - 1}:I${labelRow - 1}`);
    put(ws, `A${labelRow - 1}`, `Ghi chú: ${request.note}`);
    ws.getCell(`A${labelRow - 1}`).alignment = { wrapText: true, vertical: "middle" };
    ws.getRow(labelRow - 1).height = 30;
  }
  const kho = stepOf(input.steps, "warehouse");
  const vt = stepOf(input.steps, "material");
  const vtKho = kho?.result === "signed" && vt?.result === "signed" ? { ...vt, signerName: [kho.signerName, vt.signerName].filter(Boolean).join(", ") }
    : vt?.result === "signed" ? vt : kho?.result === "signed" ? kho : vt ?? kho;
  const boxes: [string, SignStep | undefined | "requester"][] = [["B{r}:C{e}", stepOf(input.steps, "leader")], ["D{r}:E{e}", stepOf(input.steps, "technical")], ["F{r}:H{e}", vtKho], ["I{r}:I{e}", "requester"]];
  for (let row = labelRow + 1; row <= labelRow + 4; row += 1) ws.getRow(row).height = 16;
  for (const [range, step] of boxes) {
    const address = range.replace("{r}", String(labelRow + 1)).replace("{e}", String(labelRow + 3));
    merge(ws, address);
    const first = address.split(":")[0]!;
    const cell = ws.getCell(first);
    if (step === "requester") {
      cell.value = request.requesterName;
      cell.alignment = { horizontal: "center", vertical: "bottom", wrapText: true };
      cell.font = { name: "Times New Roman", size: 9 };
    } else writeSign(ws, first, step?.result === "signed" ? step : undefined, { size: 9, font: "Times New Roman" });
    const dateRange = range.replace("{r}", String(labelRow + 4)).replace("{e}", String(labelRow + 4));
    const [from, to] = dateRange.split(":");
    if (from !== to) merge(ws, dateRange);
    const date = ws.getCell(from!);
    date.value = step === "requester" ? dmy(request.requestedOn) : step?.result === "signed" ? dmy(vnDay(step.actedAt)) : null;
    date.style = { ...date.style, font: { name: "Times New Roman", size: 9 }, alignment: { horizontal: "center", vertical: "middle" } };
  }
  ws.pageSetup.printArea = `A1:I${labelRow + 4}`;
  if (input.quotes?.length) addComparisonSheet(workbook, request, project, input.quotes);
  return finish(workbook);
}

/** Bản dựng trong code (dự phòng khi không tải được khung mẫu). */
export async function buildMaterialRequest(input: MaterialFormInput): Promise<Uint8Array> {
  input = { ...input, steps: await prepareSteps(input.steps) };
  const { request, project } = input;
  const workbook = new ExcelJS.Workbook();
  const ws = workbook.addWorksheet("P-COST-08", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0, margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.5, header: 0.3, footer: 0.3 } } });
  ws.headerFooter.oddHeader = "&R&8P-COST-08";
  ws.headerFooter.oddFooter = "&L&8Rev. 00&R&8Thien Nhat Minh Co., Ltd";
  ws.columns = [{ width: 5 }, { width: 26 }, { width: 2 }, { width: 24 }, { width: 14 }, { width: 8 }, { width: 10 }, { width: 13 }, { width: 18 }];
  ws.getCell("C1").value = TNM_COMPANY.nameEn;
  ws.getCell("C1").font = { bold: true, size: 13, color: { argb: "FF1E3A8A" } };
  TNM_HEADER_LINES.slice(0, 3).forEach((text, index) => {
    ws.getCell(`C${index + 2}`).value = text;
    ws.getCell(`C${index + 2}`).font = { size: 9 };
  });
  ws.mergeCells("A6:I6");
  ws.getCell("A6").value = "PHIẾU YÊU CẦU VẬT TƯ";
  ws.getCell("A6").font = { bold: true, size: 16 };
  ws.getCell("A6").alignment = { horizontal: "center" };
  const field = (row: number, label: string, value: string, labelRight: string, valueRight: string) => {
    ws.mergeCells(`A${row}:D${row}`);
    ws.getCell(`A${row}`).value = { richText: [{ text: `${label}: `, font: { bold: true } }, { text: value }] };
    ws.mergeCells(`F${row}:G${row}`);
    ws.getCell(`F${row}`).value = labelRight; ws.getCell(`F${row}`).font = { bold: true };
    ws.mergeCells(`H${row}:I${row}`); ws.getCell(`H${row}`).value = valueRight;
    for (const col of ["A", "H"]) ws.getCell(`${col}${row}`).border = { bottom: { style: "hair" } };
  };
  field(8, "Tên dự án", project.name, "Ngày yêu cầu:", dmy(request.requestedOn));
  field(9, "Số dự án", project.code, "Người yêu cầu:", request.requesterName);
  field(10, "Số phiếu", request.number, "Nơi giao:", project.site ?? "");
  const head = ws.getRow(12);
  ["STT", "Tên vật tư", "", "Thông số kỹ thuật", "Nhà sản xuất", "Đơn vị", "Số lượng", "Ngày cần sử dụng", "Ghi chú / mã NS"].forEach((text, index) => { head.getCell(index + 1).value = text || null; });
  ws.mergeCells("B12:C12");
  head.font = { bold: true };
  head.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
  head.height = 30;
  const rows = Math.max(15, request.items.length);
  for (let index = 0; index < rows; index += 1) {
    const rowNo = 13 + index;
    const item = request.items[index];
    const row = ws.getRow(rowNo);
    ws.mergeCells(`B${rowNo}:C${rowNo}`);
    if (item) {
      row.values = [index + 1, item.name, null, item.spec, item.maker, item.unit, item.quantity, toDate(item.neededOn), [item.note, item.budgetCode ? `Mã ${item.budgetCode}` : ""].filter(Boolean).join(" · ")];
    }
    row.getCell(8).numFmt = "dd/mm/yyyy";
    row.getCell(7).numFmt = "#,##0.###";
    for (let col = 1; col <= 9; col += 1) {
      row.getCell(col).border = thin;
      row.getCell(col).alignment = { vertical: "middle", wrapText: col === 2 || col === 4 || col === 9, ...(col === 1 || col === 6 ? { horizontal: "center" as const } : {}) };
    }
  }
  let row = 13 + rows + 1;
  if (request.note) { ws.mergeCells(`A${row}:I${row}`); ws.getCell(`A${row}`).value = `Ghi chú: ${request.note}`; ws.getCell(`A${row}`).alignment = { wrapText: true }; row += 2; }
  // Ô ký: Lãnh đạo, P. Kỹ thuật, Phòng Vật tư - Kho (gộp người ký của Kho và P. Vật tư), Người yêu cầu
  const kho = stepOf(input.steps, "warehouse");
  const vt = stepOf(input.steps, "material");
  const vtKho = kho?.result === "signed" && vt?.result === "signed" ? { ...vt, signerName: [kho.signerName, vt.signerName].filter(Boolean).join(", ") }
    : vt?.result === "signed" ? vt : kho?.result === "signed" ? kho : vt ?? kho;
  const signs: [string, string, SignStep | undefined | "requester"][] = [
    ["A", "Lãnh Đạo", stepOf(input.steps, "leader")], ["D", "P. Kỹ Thuật", stepOf(input.steps, "technical")],
    ["F", "Phòng Vật Tư, Kho", vtKho], ["I", "Người Yêu Cầu", "requester"],
  ];
  for (const [col, label, step] of signs) {
    const end = col === "A" ? "B" : col === "D" ? "E" : col === "F" ? "H" : "I";
    ws.mergeCells(`${col}${row}:${end}${row}`);
    ws.mergeCells(`${col}${row + 1}:${end}${row + 2}`);
    ws.mergeCells(`${col}${row + 3}:${end}${row + 3}`);
    const date = ws.getCell(`${col}${row + 3}`);
    date.value = step === "requester" ? dmy(request.requestedOn) : step?.result === "signed" ? dmy(vnDay(step.actedAt)) : null;
    date.font = { size: 9 };
    date.alignment = { horizontal: "center", vertical: "middle" };
    ws.getCell(`${col}${row}`).value = label;
    ws.getCell(`${col}${row}`).font = { bold: true };
    ws.getCell(`${col}${row}`).alignment = { horizontal: "center" };
    const sign = ws.getCell(`${col}${row + 1}`);
    if (step === "requester") {
      sign.value = request.requesterName;
      sign.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
      sign.font = { size: 9 };
    } else writeSign(ws, `${col}${row + 1}`, step?.result === "signed" ? step : undefined, { size: 9 });
  }
  if (input.quotes?.length) addComparisonSheet(workbook, request, project, input.quotes);
  return finish(workbook);
}

/** Bảng so sánh báo giá: mỗi nhà cung cấp hai cột (đơn giá, thành tiền), tô xanh giá thấp nhất từng dòng. */
function addComparisonSheet(workbook: ExcelJS.Workbook, request: MaterialRequest, project: ProjectInfo, quotes: readonly MaterialQuote[]) {
  const ws = workbook.addWorksheet("Bảng so sánh", { pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  const cheapest = cheapestByItem(quotes, request.items);
  ws.columns = [{ width: 5 }, { width: 30 }, { width: 8 }, { width: 10 }, ...quotes.flatMap(() => [{ width: 14 }, { width: 16 }])];
  ws.addRow([`BẢNG SO SÁNH BÁO GIÁ · ${request.number}`]).font = { bold: true, size: 13 };
  ws.addRow([`Dự án: ${project.code} · ${project.name}`]);
  ws.addRow([]);
  const head1 = ws.addRow(["STT", "Vật tư", "ĐVT", "SL", ...quotes.flatMap((quote) => [`${quote.supplier}${quote.selected ? " (đã chọn)" : ""}`, ""])]);
  quotes.forEach((_, index) => ws.mergeCells(head1.number, 5 + index * 2, head1.number, 6 + index * 2));
  const head2 = ws.addRow(["", "", "", "", ...quotes.flatMap(() => ["Đơn giá", "Thành tiền"])]);
  for (const head of [head1, head2]) { head.font = { bold: true }; head.alignment = { horizontal: "center", wrapText: true }; }
  request.items.forEach((item, index) => {
    const row = ws.addRow([index + 1, `${item.name}${item.spec ? ` (${item.spec})` : ""}`, item.unit, item.quantity, ...quotes.flatMap((quote): (number | string | null)[] => {
      const price = quote.prices[item.id] ?? 0;
      return price > 0 ? [price, Math.round(price * item.quantity)] : ["—", null];
    })]);
    quotes.forEach((quote, qIndex) => {
      if (cheapest[item.id] === quote.id) for (const col of [5 + qIndex * 2, 6 + qIndex * 2]) row.getCell(col).fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFDCFCE7" } };
    });
  });
  const total = ws.addRow(["", "Tổng (chưa VAT)", "", "", ...quotes.flatMap((quote) => ["", quoteTotal(quote, request.items)])]);
  total.font = { bold: true };
  ws.addRow(["", "Thời gian giao (ngày)", "", "", ...quotes.flatMap((quote) => [quote.deliveryDays ?? "—", ""])]);
  ws.addRow(["", "Điều kiện thanh toán", "", "", ...quotes.flatMap((quote) => [quote.paymentTerms || "—", ""])]);
  ws.addRow(["", "Số / ngày báo giá", "", "", ...quotes.flatMap((quote) => [[quote.quoteRef, dmy(quote.quoteDate)].filter(Boolean).join(" · ") || "—", ""])]);
  for (let row = head1.number; row <= ws.rowCount; row += 1) {
    ws.getRow(row).eachCell({ includeEmpty: true }, (cell, col) => {
      if (col > 4 + quotes.length * 2) return;
      cell.border = thin;
      if (col >= 4 && typeof cell.value === "number") cell.numFmt = "#,##0";
      cell.alignment = { ...cell.alignment, vertical: "middle", wrapText: true };
    });
  }
}

/* ───────────────────────── Nhập ngân sách từ file P-COST-03 cũ ───────────────────────── */
const numberOf = (value: ExcelJS.CellValue): number => {
  if (typeof value === "number") return value;
  if (value && typeof value === "object" && "result" in value && typeof value.result === "number") return value.result;
  if (typeof value === "string") { const parsed = Number(value.replace(/[^\d.-]/g, "")); return Number.isFinite(parsed) ? parsed : 0; }
  return 0;
};
const textOf = (value: ExcelJS.CellValue): string => {
  if (value === null || value === undefined) return "";
  if (typeof value === "object" && "richText" in value) return value.richText.map((part) => part.text).join("");
  if (typeof value === "object" && "result" in value) return String(value.result ?? "");
  if (value instanceof Date) return "";
  return String(value);
};

export type ImportedBudget = { lines: { code: string; nett: number; budget: number; supplier: string; contingency: number; remark: string }[]; quoteNo: string; exchangeRate: number; offerPrice: number; contractValue: number };

/**
 * PRC-78: đọc file ngân sách Excel cũ theo mẫu P-COST-03 (mã ở cột B / K; giá gốc, ngân sách, NCC, dự phòng ở D E F H / M N O Q).
 * Mã không có trong danh mục thì bỏ qua; số làm tròn về số nguyên không âm.
 */
export async function parseBudgetWorkbook(bytes: ArrayBuffer | Uint8Array, catalog: readonly CostCode[]): Promise<ImportedBudget> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes instanceof Uint8Array ? bytes.slice().buffer : bytes);
  const known = new Set(catalog.map((item) => item.code));
  const amount = (value: ExcelJS.CellValue) => Math.max(0, Math.round(numberOf(value)));
  let best: ImportedBudget | null = null;
  for (const ws of workbook.worksheets) {
    const lines = new Map<string, ImportedBudget["lines"][number]>();
    ws.eachRow((row) => {
      for (const [col, cols] of [[2, [4, 5, 6, 8]], [11, [13, 14, 15, 17]]] as const) {
        const code = textOf(row.getCell(col).value).trim();
        if (!known.has(code) || lines.has(code)) continue;
        const [nett, budget, supplier, contingency] = cols.map((index) => row.getCell(index).value);
        const line = { code, nett: amount(nett!), budget: amount(budget!), supplier: typeof supplier === "number" || (supplier && typeof supplier === "object" && "result" in supplier && typeof supplier.result === "number") ? quoteText(numberOf(supplier)) : textOf(supplier!).trim().slice(0, 200), contingency: typeof contingency === "string" ? 0 : amount(contingency!), remark: typeof contingency === "string" ? contingency.slice(0, 200) : "" };
        if (line.nett || line.budget || line.contingency || line.supplier) lines.set(code, line);
      }
    });
    const result: ImportedBudget = {
      lines: [...lines.values()].sort((a, b) => a.code.localeCompare(b.code)),
      quoteNo: textOf(ws.getCell("D13").value).replace(/\s+/g, " ").trim().slice(0, 200),
      exchangeRate: amount(ws.getCell("G13").value) || 26_500,
      offerPrice: amount(ws.getCell("D14").value),
      contractValue: amount(ws.getCell("L10").value),
    };
    if (!best || result.lines.length > best.lines.length) best = result;
  }
  if (!best || !best.lines.length) throw new Error("BUDGET_IMPORT_EMPTY");
  return best;
}

/* ───────────────────────── Nhập Confirm Contract từ file P-COST-01 ───────────────────────── */
export type ImportedContract = {
  fields: Partial<Pick<ContractDraft, "confirmation" | "issuedOn" | "description" | "quoteNo" | "quoteDate" | "quoteValue" | "confirmedValue" | "customerDocNo" | "customerDocDate" | "paymentTerms" | "customerName" | "ownerName" | "startOn" | "endOn" | "note">>;
  projectCode: string;
  projectName: string;
};

/** Ngày trong ô Excel (kiểu ngày, số ngày Excel, hoặc chữ dd/mm/yyyy) → YYYY-MM-DD. */
const dateOf = (value: ExcelJS.CellValue): string | null => {
  const raw = value && typeof value === "object" && "result" in value ? (value.result as ExcelJS.CellValue) : value;
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw.toISOString().slice(0, 10);
  if (typeof raw === "number" && raw > 20000 && raw < 80000) return new Date(Date.UTC(1899, 11, 30) + raw * 86_400_000).toISOString().slice(0, 10);
  const match = typeof raw === "string" ? raw.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) : null;
  return match ? `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}` : null;
};

/**
 * Đọc file Confirm Contract (P-COST-01) theo mẫu công ty: ngày ban hành F12, số / tên dự án E14 / K14, miêu tả F16–F17,
 * báo giá số E19, ngày báo giá Q19, giá trị báo giá I21, giá trị xác nhận L24, chứng từ khách G29 / P29,
 * điều khoản thanh toán G31–G33, khách hàng E35, chủ đầu tư Q35, ngày bắt đầu / hoàn thành G37 / P37, lưu ý E50.
 * Ô trống thì bỏ qua (giữ giá trị đang có). Tìm sheet có nhiều ô khớp nhất.
 */
export async function parseContractWorkbook(bytes: ArrayBuffer | Uint8Array): Promise<ImportedContract> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes instanceof Uint8Array ? bytes.slice().buffer : bytes);
  let best: ImportedContract | null = null;
  let bestCount = 0;
  for (const ws of workbook.worksheets) {
    const text = (address: string) => textOf(ws.getCell(address).value).replace(/\s+/g, " ").trim();
    const money = (address: string) => Math.max(0, Math.round(numberOf(ws.getCell(address).value)));
    const fields: ImportedContract["fields"] = {};
    const confirmBox = text("Q2");
    if (/☑\s*Xác Nhận Tạm/i.test(confirmBox)) fields.confirmation = "tentative";
    else if (/☑\s*Xác Nhận/i.test(confirmBox)) fields.confirmation = "confirmed";
    const issued = dateOf(ws.getCell("F12").value); if (issued) fields.issuedOn = issued;
    const description = [text("F16"), text("F17")].filter(Boolean).join(" "); if (description) fields.description = description.slice(0, 500);
    const quoteNo = text("E19"); if (quoteNo) fields.quoteNo = quoteNo.slice(0, 200);
    const quoteDate = dateOf(ws.getCell("Q19").value); if (quoteDate) fields.quoteDate = quoteDate;
    const quoteValue = money("I21"); if (quoteValue) fields.quoteValue = quoteValue;
    const confirmedValue = money("L24"); if (confirmedValue) fields.confirmedValue = confirmedValue;
    const docNo = text("G29"); if (docNo) fields.customerDocNo = docNo.slice(0, 200);
    const docDate = dateOf(ws.getCell("P29").value); if (docDate) fields.customerDocDate = docDate;
    const terms = ["G31", "G32", "G33"].map(text).filter(Boolean).join(" "); if (terms) fields.paymentTerms = terms.slice(0, 2000);
    const customer = text("E35"); if (customer) fields.customerName = customer.slice(0, 200);
    const owner = text("Q35"); if (owner) fields.ownerName = owner.slice(0, 200);
    const start = dateOf(ws.getCell("G37").value); if (start) fields.startOn = start;
    const end = dateOf(ws.getCell("P37").value); if (end) fields.endOn = end;
    const note = text("E50"); if (note) fields.note = note.slice(0, 2000);
    const count = Object.keys(fields).length;
    if (count > bestCount) { bestCount = count; best = { fields, projectCode: text("E14"), projectName: text("K14") }; }
  }
  if (!best || bestCount < 2) throw new Error("CONTRACT_IMPORT_EMPTY");
  return best;
}
