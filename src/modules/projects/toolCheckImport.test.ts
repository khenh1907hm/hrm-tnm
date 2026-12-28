import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { describeFile } from "./folderSetFiles";
import { buildToolCheckWorkbook, mergeToolRows, parseToolCheckWorkbook, type ToolCheck } from "./toolCheck";

const png = Uint8Array.from(Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

describe("nhập Báo cáo thiết bị từ Excel", () => {
  const check: ToolCheck = { id: "c", date: "2026-12-14", checkedBy: "Kiên", updatedAt: "", rows: [
    { serial: "Máy khoan 1", subcon: "Đội A", typeName: "", items: ["outlook", "function"], photos: { outlook: "p1" }, result: "NG", note: "đứt dây" },
    { serial: "Thang 1", subcon: "", typeName: "", items: ["outlook"], photos: {}, result: "OK", note: "" },
  ] };

  it("đọc lại đúng file app xuất ra, kèm ảnh và mục không áp dụng", async () => {
    const images = new Map([["p1", { buffer: png.slice().buffer, width: 1, height: 1 }]]);
    const bytes = await buildToolCheckWorkbook(check, { code: "PR1", name: "Test" }, images);
    const parsed = await parseToolCheckWorkbook(bytes.slice().buffer as ArrayBuffer);
    expect([parsed.date, parsed.checkedBy, parsed.rows.length]).toEqual(["2026-12-14", "Kiên", 2]);
    expect(parsed.rows[0]).toMatchObject({ serial: "Máy khoan 1", subcon: "Đội A", items: ["outlook", "function"], result: "NG", note: "đứt dây" });
    expect(Object.keys(parsed.rows[0]!.images)).toEqual(["outlook"]);
    expect(parsed.rows[1]).toMatchObject({ serial: "Thang 1", items: ["outlook"], result: "OK" });
  });

  it("gộp vào phiếu của tháng: sửa dòng trùng Serial, giữ ảnh cũ, thêm dòng mới", () => {
    const merged = mergeToolRows(check.rows, [{ ...check.rows[0]!, serial: "máy khoan 1", photos: {}, result: "OK" }, { ...check.rows[1]!, serial: "Box 1" }]);
    expect(merged.map((row) => [row.serial, row.result])).toEqual([["máy khoan 1", "OK"], ["Thang 1", "OK"], ["Box 1", "OK"]]);
    expect(merged[0]!.photos).toEqual({ outlook: "p1" });
  });

  it("đọc mẫu của công ty: mỗi dụng cụ gộp 7 dòng, mỗi ảnh gộp 4 cột, nhãn và giá trị ở hai vùng gộp", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Electrical tool & machine");
    const put = (range: string, value: string) => { ws.mergeCells(range); ws.getCell(range.split(":")[0]!).value = value; };
    put("C5:E5", "Checked by:"); put("F5:I5", "PHAN A"); put("L5:N5", " Checking date:"); put("O5:Q5", "19/10/2026");
    put("B9:C10", "Serial/\nCode"); put("D9:E10", "Sub con."); put("F9:U9", "Photo"); put("V9:W10", "Result \n(OK/NG)");
    put("F10:I10", "Out look check"); put("J10:M10", "Earthling connection"); put("N10:Q10", "Resistance"); put("R10:U10", "Functions test");
    ["MÁY CẮT", "MÁY KHOAN PIN 02", "MÁY KHOAN PIN 02"].forEach((name, index) => {
      const top = 11 + index * 7;
      put(`B${top}:C${top + 6}`, name); put(`D${top}:E${top + 6}`, "TNM"); put(`V${top}:W${top + 6}`, index === 1 ? "NG" : "OK");
      for (const [from, to] of [["F", "I"], ["J", "M"], ["N", "Q"], ["R", "U"]]) {
        ws.mergeCells(`${from}${top}:${to}${top + 6}`);
        if (index && from !== "F") ws.getCell(`${from}${top}`).border = { diagonal: { up: true, down: false, style: "thin" } };
      }
      const imageId = wb.addImage({ buffer: png.slice().buffer as ArrayBuffer, extension: "png" });
      // Ảnh lệch lên dòng trên một chút như trong file thật: vẫn thuộc dụng cụ chứa tâm ảnh
      ws.addImage(imageId, { tl: { col: 5.1, row: top - 1.3 }, br: { col: 8.9, row: top + 5.8 } } as unknown as ExcelJS.ImageRange);
      if (!index) ws.addImage(imageId, { tl: { col: 17.1, row: top - 0.9 }, br: { col: 20.9, row: top + 5.8 } } as unknown as ExcelJS.ImageRange);
    });
    const parsed = await parseToolCheckWorkbook(await wb.xlsx.writeBuffer() as unknown as ArrayBuffer);
    expect([parsed.date, parsed.checkedBy]).toEqual(["2026-10-19", "PHAN A"]);
    expect(parsed.rows.map((row) => [row.serial, row.result, row.items.length, Object.keys(row.images)])).toEqual([
      ["MÁY CẮT", "OK", 4, ["outlook", "function"]], ["MÁY KHOAN PIN 02", "NG", 1, ["outlook"]], ["MÁY KHOAN PIN 02 (2)", "OK", 1, ["outlook"]],
    ]);
  });

  it("đọc mẫu ELECTRIC TOOL CHECK: Code, Reporter, Instrument check, số đo MΩ, hạn tem", async () => {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("TVE-TNM");
    const put = (range: string, value: ExcelJS.CellValue) => { ws.mergeCells(range); ws.getCell(range.split(":")[0]!).value = value; };
    put("B5:D5", "Check date"); put("E5:I5", new Date(Date.UTC(2026, 11, 3))); put("L5:M5", " Exprity date"); ws.getCell("N5").value = "From: "; put("O5:P5", new Date(Date.UTC(2026, 11, 3))); ws.getCell("Q5").value = "To:"; put("R5:S5", new Date(Date.UTC(2027, 0, 3)));
    put("B6:D6", "Reporter"); put("E6:I6", "Thanh Tuan");
    put("B7:C8", "Code"); put("D7:E8", "Sub con."); put("F7:Q7", "Photo"); put("R7:S8", "Actual (MΏ)");
    put("F8:I8", "Visual check"); put("J8:M8", "Instrument check"); put("N8:Q8", "Resistance  (@500V;> 2 MΏ)");
    const image = wb.addImage({ buffer: png.slice().buffer as ArrayBuffer, extension: "png" });
    ([["KHOAN PIN-1", null, 2], ["BOX ĐIỆN-1", 1340, 3], ["DÂY NGUỒN-1", 1.5, 3]] as const).forEach(([name, actual, photos], index) => {
      const top = 9 + index * 5;
      put(`B${top}:C${top + 4}`, name); put(`D${top}:E${top + 4}`, "TVE-TNM"); put(`R${top}:S${top + 4}`, actual);
      for (let at = 0; at < photos; at += 1) ws.addImage(image, { tl: { col: 5.1 + at * 4, row: top - 0.9 }, br: { col: 8.9 + at * 4, row: top + 3.8 } } as unknown as ExcelJS.ImageRange);
    });
    const bytes = await wb.xlsx.writeBuffer() as unknown as ArrayBuffer;
    expect(await describeFile(bytes)).toEqual({ kind: "tools", month: "2026-12", project: "" });
    const parsed = await parseToolCheckWorkbook(bytes);
    expect([parsed.date, parsed.checkedBy]).toEqual(["2026-12-03", "Thanh Tuan"]);
    expect(parsed.rows.map((row) => [row.serial, row.subcon, row.items, Object.keys(row.images), row.result, row.note])).toEqual([
      ["KHOAN PIN-1", "TVE-TNM", ["outlook", "function"], ["outlook", "function"], "OK", "hạn tem 03/01/2027"],
      ["BOX ĐIỆN-1", "TVE-TNM", ["outlook", "earthing", "resistance"], ["outlook", "earthing", "resistance"], "OK", "Cách điện 1340 MΩ, hạn tem 03/01/2027"],
      ["DÂY NGUỒN-1", "TVE-TNM", ["outlook", "earthing", "resistance"], ["outlook", "earthing", "resistance"], "NG", "Cách điện 1.5 MΩ, hạn tem 03/01/2027"],
    ]);
  });
});
