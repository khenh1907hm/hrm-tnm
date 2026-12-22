import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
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
});
