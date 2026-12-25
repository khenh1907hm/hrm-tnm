import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { slimWorkbookForPdf } from "./slimWorkbook";

/** File có công thức, vùng in, và (tùy chọn) liên kết ngoài + tên vùng rác như cover file thật. */
async function sample(options: { junk: boolean; result?: number | undefined }) {
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet("CFC", { pageSetup: { printArea: "A1:C5" } });
  sheet.getCell("A1").value = 5;
  sheet.getCell("B1").value = { formula: "A1*2", ...(options.result === undefined ? {} : { result: options.result }) } as ExcelJS.CellFormulaValue;
  sheet.getCell("C1").value = "Giữ nguyên";
  const bytes = new Uint8Array(await book.xlsx.writeBuffer());
  if (!options.junk) return bytes;
  const zip = await JSZip.loadAsync(bytes);
  const edit = async (name: string, change: (xml: string) => string) => zip.file(name, change(await zip.file(name)!.async("string")));
  await edit("xl/workbook.xml", (xml) => xml.replace("<definedNames>", `<externalReferences><externalReference r:id="rId99"/></externalReferences><definedNames>${Array.from({ length: 300 }, (_, index) => `<definedName name="rac${index}">[1]Gia!$A$${index + 1}</definedName>`).join("")}`));
  await edit("xl/_rels/workbook.xml.rels", (xml) => xml.replace("</Relationships>", `<Relationship Id="rId99" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/externalLink" Target="externalLinks/externalLink1.xml"/></Relationships>`));
  await edit("[Content_Types].xml", (xml) => xml.replace("</Types>", `<Override PartName="/xl/externalLinks/externalLink1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.externalLink+xml"/></Types>`));
  zip.file("xl/externalLinks/externalLink1.xml", "<externalLink/>");
  return zip.generateAsync({ type: "uint8array" });
}

describe("dọn file Excel trước khi chuyển PDF", () => {
  it("bỏ liên kết ngoài và tên vùng rác, giữ số đã tính, chữ và vùng in", async () => {
    const slim = await slimWorkbookForPdf(await sample({ junk: true, result: 10 }));
    const zip = await JSZip.loadAsync(slim);
    expect(Object.keys(zip.files).some((name) => name.includes("externalLink"))).toBe(false);
    expect(await zip.file("xl/workbook.xml")!.async("string")).not.toMatch(/externalReference|rac\d/);
    expect(await zip.file("[Content_Types].xml")!.async("string")).not.toContain("externalLink");
    expect(await zip.file("xl/_rels/workbook.xml.rels")!.async("string")).not.toContain("externalLink");
    const book = new ExcelJS.Workbook();
    await book.xlsx.load(slim.slice().buffer);
    const sheet = book.worksheets[0]!;
    expect([sheet.getCell("A1").value, sheet.getCell("B1").value, sheet.getCell("C1").value]).toEqual([5, 10, "Giữ nguyên"]);
    expect(sheet.pageSetup.printArea).toBe("A1:C5");
  });

  it("file gọn sẵn, file có công thức chưa tính, file hỏng: trả lại nguyên vẹn", async () => {
    for (const bytes of [await sample({ junk: false, result: 10 }), await sample({ junk: true }), new Uint8Array([1, 2, 3])]) expect(await slimWorkbookForPdf(bytes)).toBe(bytes);
  });
});
