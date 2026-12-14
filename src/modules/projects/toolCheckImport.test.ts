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
});
