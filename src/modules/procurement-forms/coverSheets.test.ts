import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { slimWorkbookForPdf } from "../exports/pdf/slimWorkbook";
import { cellText, coverForPdf, coverTabs } from "./coverSheets";

/** File thật có 4 tờ: CFC, ngân sách, Cover, Detail. */
async function file(options: { detail?: boolean; area?: boolean } = {}) {
  const book = new ExcelJS.Workbook();
  book.addWorksheet("CFC & Co", { pageSetup: { printArea: "A1:B2" } }).getCell("A1").value = "PHIẾU CFC";
  book.addWorksheet("BUG").getCell("A1").value = "NGÂN SÁCH NỘI BỘ";
  const cover = book.addWorksheet("Cover(TVE)", options.area === false ? {} : { pageSetup: { printArea: "A1:D6" } });
  cover.getCell("A1").value = "QUOTATION"; cover.mergeCells("A1:C1");
  cover.getCell("A1").font = { bold: true, italic: true, color: { argb: "FFFF0000" } }; cover.getCell("A1").alignment = { horizontal: "center" };
  cover.getCell("A1").fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFFFF00" } };
  cover.getCell("A2").value = "Ref No."; cover.getCell("D2").value = "Q-1";
  cover.getCell("D3").value = { formula: "Detail!B2", result: 22_000_000 } as ExcelJS.CellFormulaValue; cover.getCell("D3").numFmt = "#,##0"; cover.getCell("D3").border = { top: { style: "thin" }, left: { style: "thin" } };
  cover.getCell("D4").value = 5; cover.getCell("D4").alignment = { horizontal: "left" };
  cover.getCell("A5").value = "dòng ẩn"; cover.getRow(5).hidden = true;
  cover.getCell("B6").value = "cột ẩn"; cover.getColumn(2).hidden = true; cover.getColumn(4).width = 20;
  cover.getCell("A6").value = "phải"; cover.getCell("A6").alignment = { horizontal: "right" };
  cover.getCell("C6").value = "dài"; cover.getCell("C6").alignment = { wrapText: true }; cover.getCell("D6").value = 7;
  if (options.area !== false) cover.getCell("F9").value = "ngoài vùng in";
  if (options.detail !== false) {
    const detail = book.addWorksheet("Detail");
    detail.getCell("A1").value = "BILL OF QUANTITY - BREAKDOWN"; detail.getCell("B2").value = 22_000_000;
  }
  return new Uint8Array(await book.xlsx.writeBuffer());
}
const names = async (bytes: Uint8Array) => { const book = new ExcelJS.Workbook(); await book.xlsx.load(bytes.slice().buffer); return book.worksheets.map((sheet) => sheet.name); };

describe("PRC_86 Cover và Detail đi liền", () => {
  it("PDF chỉ kèm Cover và Detail: gỡ hẳn CFC và ngân sách, giữ số đã tính và vùng in", async () => {
    const bytes = await coverForPdf(await file());
    expect(await names(bytes)).toEqual(["Cover(TVE)", "Detail"]);
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(bytes.slice().buffer);
    expect(book.getWorksheet("Cover(TVE)")!.getCell("D3").value).toBe(22_000_000);
    expect(book.getWorksheet("Cover(TVE)")!.pageSetup.printArea).toBe("A1:D6");
    const zip = await JSZip.loadAsync(bytes);
    expect(zip.file(/worksheets\/sheet\d+\.xml$/)).toHaveLength(2);
    expect(await zip.file("[Content_Types].xml")!.async("string")).not.toContain("sheet1.xml");
  });

  it("thiếu Detail hoặc file hỏng: không tự bỏ gì", async () => {
    expect(await names(await coverForPdf(await file({ detail: false })))).toEqual(["CFC & Co", "BUG", "Cover(TVE)"]);
    expect(await coverForPdf(new Uint8Array([1, 2]))).toEqual(new Uint8Array([1, 2]));
    const whole = await file();
    expect(await slimWorkbookForPdf(whole, ["không có"])).toBe(whole);
    expect(await names(await slimWorkbookForPdf(whole, ["CFC & Co"]))).toEqual(["CFC & Co"]);
  });

  it("hai tab để xem: đúng vùng in, ô gộp, căn lề, bỏ hàng và cột ẩn", async () => {
    const { cover, detail } = await coverTabs(await file());
    expect(cover!.widths).toHaveLength(3);
    expect(cover!.rows).toHaveLength(5);
    expect(cover!.rows[0]![0]).toMatchObject({ text: "QUOTATION", colSpan: 2, rowSpan: 1, align: "center", bold: true, italic: true, color: "#FF0000", fill: "#FFFF00" });
    expect(cover!.rows[2]!.at(-1)).toMatchObject({ text: "22.000.000", align: "right", borders: "1001" });
    expect(cover!.rows[3]!.at(-1)).toMatchObject({ text: "5", align: "left" });
    expect(cover!.rows[4]![0]).toMatchObject({ text: "phải", align: "right" });
    expect(cover!.rows[1]!.map((cell) => cell.flow)).toEqual(["spill", "clip", "spill"]);
    expect(cover!.rows[4]!.map((cell) => cell.flow)).toEqual(["spill", "wrap", "clip"]);
    expect(JSON.stringify(cover)).not.toMatch(/ẩn|ngoài vùng/);
    expect(detail).toMatchObject({ name: "Detail", rows: [{ length: 2 }, { length: 2 }] });
    expect((await coverTabs(await file({ detail: false, area: false }))).detail).toBeNull();
    const other = new ExcelJS.Workbook(); other.addWorksheet("X").getCell("A1").value = "BILL OF QUANTITY";
    expect((await coverTabs(new Uint8Array(await other.xlsx.writeBuffer()))).cover).toBeNull();
  });

  it("chữ trong ô theo định dạng số của Excel", () => {
    const show = (value: ExcelJS.CellValue, format?: string) => cellText(value, format);
    expect([show(null), show("a"), show(true), show(1234.567), show(1234.5, "#,##0.00"), show(0.08, "0%"), show(0.085, "0.0%"), show(0, '_(* #,##0_);_(* (#,##0);_(* "-"_)'), show(0, "#,##0"), show(new Date(Date.UTC(2026, 11, 3)))])
      .toEqual(["", "a", "true", "1234,57", "1.234,50", "8%", "8,5%", "-", "0", "03/12/2026"]);
    expect([show({ richText: [{ text: "x" }, { text: "y" }] }), show({ text: "link", hyperlink: "h" }), show({ formula: "A1", result: 2 }), show({ error: "#REF!" })]).toEqual(["xy", "link", "2", ""]);
  });
});
