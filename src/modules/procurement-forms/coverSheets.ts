/**
 * Hai tab Cover và Detail của cover file (PRC-86): tìm đúng hai sheet, dựng bảng để xem trong app, và cắt riêng hai sheet khi xuất PDF.
 * Các sheet khác trong cùng file (CFC, Budget) là bản nội bộ hoặc trùng với phiếu nên không hiện, không gộp.
 */
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { slimWorkbookForPdf } from "../exports/pdf/slimWorkbook";
import { findCoverSheets } from "./coverImport";

/** flow: như Excel, wrap = xuống dòng trong ô, spill = tràn sang ô trống bên cạnh, clip = ô bên cạnh có chữ nên cắt. */
export type SheetCell = { text: string; flow: "wrap" | "spill" | "clip"; colSpan: number; rowSpan: number; align: "left" | "center" | "right"; bold: boolean; italic: boolean; color: string; fill: string; borders: string };
export type SheetView = { name: string; widths: number[]; rows: SheetCell[][] };
const MAX_ROWS = 600, MAX_COLS = 40;

async function loadBook(bytes: Uint8Array) {
  const zip = await JSZip.loadAsync(await slimWorkbookForPdf(bytes));
  const xml = await zip.file("xl/workbook.xml")!.async("string");
  // Chỉ cần vùng in; tên vùng khác (có khi hàng chục nghìn) làm ExcelJS tràn bộ nhớ
  zip.file("xl/workbook.xml", xml.replace(/<definedName\s[^>]*?(?:\/>|>[^<]*<\/definedName>)/g, (tag) => /name="_xlnm\.Print_Area"/.test(tag) && !tag.includes("#") ? tag : "").replace(/<definedNames>\s*<\/definedNames>/, ""));
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(await zip.generateAsync({ type: "arraybuffer" }));
  return book;
}

/** File gửi chuyển PDF: chỉ Cover và Detail. Không nhận ra đủ hai sheet thì giữ cả file, không tự bỏ gì. */
export async function coverForPdf(bytes: Uint8Array): Promise<Uint8Array> {
  try {
    const { quote, boq } = findCoverSheets(await loadBook(bytes));
    if (quote && boq) return await slimWorkbookForPdf(bytes, [quote.name, boq.name]);
  } catch { /* không đọc được: để máy chuyển PDF thử với file gốc */ }
  return slimWorkbookForPdf(bytes);
}

export async function coverTabs(bytes: Uint8Array): Promise<{ cover: SheetView | null; detail: SheetView | null }> {
  const { quote, boq } = findCoverSheets(await loadBook(bytes));
  return { cover: quote && sheetView(quote), detail: boq && sheetView(boq) };
}

const two = (value: number) => String(value).padStart(2, "0");
/** Chữ hiện trong ô theo định dạng số của Excel (các dạng dùng trong báo giá: số, số lẻ, %, ngày). */
export function cellText(value: ExcelJS.CellValue, format = ""): string {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return `${two(value.getUTCDate())}/${two(value.getUTCMonth() + 1)}/${value.getUTCFullYear()}`;
  if (typeof value === "number") {
    const main = format.split(";")[0]!.replace(/"[^"]*"|\[[^\]]*\]|\\./g, "");
    const decimals = /\.(0+)/.exec(main)?.[1]!.length;
    if (main.includes("%")) return `${(value * 100).toLocaleString("vi-VN", { minimumFractionDigits: decimals ?? 0, maximumFractionDigits: decimals ?? 0 })}%`;
    if (/#,##|_\(\*/.test(main)) return value === 0 && /-/.test(format.split(";")[2] ?? "") ? "-" : value.toLocaleString("vi-VN", { minimumFractionDigits: decimals ?? 0, maximumFractionDigits: decimals ?? 0 });
    return value.toLocaleString("vi-VN", { useGrouping: false, maximumFractionDigits: decimals ?? 2 });
  }
  if (typeof value !== "object") return String(value);
  if ("richText" in value) return value.richText.map((part) => part.text).join("");
  if ("text" in value) return cellText(value.text as ExcelJS.CellValue);
  if ("result" in value) return cellText(value.result as ExcelJS.CellValue, format);
  return "";
}

const rgb = (color: Partial<ExcelJS.Color> | undefined) => { const hex = color?.argb; return hex && /^[0-9a-f]{8}$/i.test(hex) ? `#${hex.slice(2)}` : ""; };
const columnOf = (letters: string) => [...letters].reduce((sum, letter) => sum * 26 + letter.charCodeAt(0) - 64, 0);

const withFlow = (cells: SheetCell[]) => cells.map((cell, index): SheetCell => {
  const beside = cells[cell.align === "right" ? index - 1 : index + 1];
  return cell.flow === "spill" && beside?.text ? { ...cell, flow: "clip" } : cell;
});

function sheetView(ws: ExcelJS.Worksheet): SheetView {
  // Có vùng in thì chỉ hiện vùng in, giống tờ giấy
  const area = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(ws.pageSetup.printArea ?? "");
  const box = area ? { left: columnOf(area[1]!), top: Number(area[2]), right: columnOf(area[3]!), bottom: Number(area[4]) } : { left: 1, top: 1, right: 0, bottom: 0 };
  if (!area) ws.eachRow((row, number) => row.eachCell((cell, col) => { if (cellText(cell.value).trim()) { box.right = Math.max(box.right, col); box.bottom = number; } }));
  const cols = Array.from({ length: Math.min(MAX_COLS, Math.max(0, box.right - box.left + 1)) }, (_, index) => box.left + index).filter((col) => !ws.getColumn(col).hidden);
  const lines = Array.from({ length: Math.min(MAX_ROWS, Math.max(0, box.bottom - box.top + 1)) }, (_, index) => box.top + index).filter((row) => !ws.getRow(row).hidden);
  // Ô gộp: tính số cột / hàng đang hiện của từng ô gốc
  const spans = new Map<string, { cols: Set<number>; rows: Set<number> }>();
  for (const row of lines) for (const col of cols) {
    const key = ws.getCell(row, col).master.address;
    const span = spans.get(key) ?? { cols: new Set(), rows: new Set() };
    span.cols.add(col); span.rows.add(row); spans.set(key, span);
  }
  const drawn = new Set<string>();
  return {
    name: ws.name, widths: cols.map((col) => Math.round((ws.getColumn(col).width ?? 9) * 7 + 5)),
    rows: lines.map((row) => withFlow(cols.flatMap((col): SheetCell[] => {
      const cell = ws.getCell(row, col).master;
      if (drawn.has(cell.address)) return [];
      drawn.add(cell.address);
      const span = spans.get(cell.address)!, number = typeof (cell.type === ExcelJS.ValueType.Formula ? cell.result : cell.value) === "number", align = cell.alignment?.horizontal;
      const fill = cell.fill?.type === "pattern" && cell.fill.pattern === "solid" ? rgb(cell.fill.fgColor) : "";
      return [{
        text: cellText(cell.value, cell.numFmt), flow: cell.alignment?.wrapText ? "wrap" : "spill", colSpan: span.cols.size, rowSpan: span.rows.size, align: align === "center" || align === "centerContinuous" ? "center" : align === "right" || (number && align !== "left") ? "right" : "left",
        bold: Boolean(cell.font?.bold), italic: Boolean(cell.font?.italic), color: rgb(cell.font?.color), fill, borders: (["top", "right", "bottom", "left"] as const).map((side) => cell.border?.[side]?.style ? "1" : "0").join(""),
      }];
    }))),
  };
}
