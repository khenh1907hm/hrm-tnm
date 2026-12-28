import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { fitsMonth, isMonthFolder, monthFolderName, classifyFile, monthFileName, scanFolder, templateNames } from "./monthlyFolder";
import { buildBatteryWorkbook, buildEquipmentWorkbook } from "./monthlyFolderWorkbooks";
import { emptyReport, newTraining } from "./monthlyReport";
import { buildTrainingWorkbook } from "./trainingWorkbook";

let seq = 0;
const id = () => `i${++seq}`;
const open = async (bytes: Uint8Array) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(bytes.slice().buffer); return wb; };
const file = (name: string, modified = 1) => ({ path: name, name, size: 10, modified });

describe("folder mẫu báo cáo tháng", () => {
  it("nhận ra từng file của folder Mega T11", () => {
    const names: [string, string | null][] = [
      ["20260525 - Mega - Scissolift Scafoding  (T 10).xlsx", "equipment"],
      ["20260925 - Mega - Báo cáo Ban Giám Đốc kiểm tra công trình (T 9).xlsx", "inspection"],
      ["20260925 - Mega - Tool check - (T 9).xlsx", "tools"],
      ["20260925 - Mega - Tỷ lệ thiết bị cầm tay pin (T 11).xlsx", "battery"],
      ["20260925 - Mega -Manpower Chart ( T 10 ).xlsx", "manpower"],
      ["20261029 - Mega - Báo cáo họp tháng Thiên Nhật Minh ( T 11 ) - BMS -REV0.1.pptx", "deck"],
      ["BH-06-F02 Bao cao TB.xlsx", "tools"],
      ["Mega- Weekly Detail Schedule by zone progress report 2210.pdf", "schedule"],
      ["RED-Month Schedule & Manpower for Sub-con  0910.xlsx", "schedule"],
      ["BC-04-F07 Bao cao huong dan.xlsx", "training"],
      ["~$Tool check.xlsx", null], ["ảnh công trường.jpg", null], ["Hợp đồng.pdf", null],
    ];
    expect(names.map(([name]) => [name, classifyFile(name)])).toEqual(names);
    // Tên file kiểu Unicode tách dấu (macOS) vẫn nhận ra
    expect(classifyFile("Tỷ lệ thiết bị cầm tay pin.xlsx".normalize("NFD"))).toBe("battery");
  });

  it("mỗi phần chọn sẵn một file: ưu tiên file sửa được, mới nhất; file lạ không chọn", () => {
    const rows = scanFolder([file("Tool check (T 9).xlsx", 1), file("Tool check (T 10).xlsx", 2), file("Tool check (T 11).pdf", 9), file("Ghi chú.docx", 9)]);
    expect(rows.filter((row) => row.picked).map((row) => row.name)).toEqual(["Tool check (T 10).xlsx"]);
    expect(rows.at(-1)!.kind).toBeNull();
  });

  it("tên file mẫu không trùng nhau, không có ký tự cấm", () => {
    expect(templateNames([{ name: "a.xlsx", kind: "tools" }, { name: "b.xlsx", kind: "tools" }, { name: "c.PPTX", kind: "deck" }])).toEqual(["IV.3–4 - Tool check, đo thiết bị điện.xlsx", "IV.3–4 - Tool check, đo thiết bị điện (2).xlsx", "I–VI - Báo cáo họp tháng.pptx"]);
    expect(monthFileName("2026-12", "PR/144", "Tool check", "xlsx")).toBe("20261201 - PR-144 - Tool check (T 12).xlsx");
  });

  it("Excel xe nâng: hai tháng, tháng sau theo số dự kiến", async () => {
    const report = emptyReport("2026-12", id);
    report.equipment[0] = { ...report.equipment[0]!, count: 2, days: { "3": 5 }, nextCount: 4 };
    const wb = await open(await buildEquipmentWorkbook(report));
    expect(wb.worksheets.map((ws) => ws.name)).toEqual(["T12-2026", "T1-2027"]);
    expect([wb.worksheets[0]!.getCell(5, 2).value, wb.worksheets[0]!.getCell(5, 4).value, wb.worksheets[1]!.getCell(5, 2).value]).toEqual([2, 5, 4]);
  });

  it("Excel tỷ lệ pin: dòng là số gõ, chưa gõ thì trống; ô Tổng là trung bình", async () => {
    const report = { ...emptyReport("2026-12", id), battery: [{ id: "a", name: "Khoan", electric: 1, battery: 3, percent: null }, { id: "b", name: "Cưa", electric: 0, battery: 0, percent: 95 }] };
    const ws = (await open(await buildBatteryWorkbook(report, { name: "Mega", pmName: "Vinh" }, "2026-12-22"))).worksheets[0]!;
    expect([ws.getCell("F8").value, ws.getCell("F9").value, ws.getCell("F10").value]).toEqual([null, 0.95, { formula: 'IF(COUNT(F8:F9)=0,"",AVERAGE(F8:F9))', result: 0.95 }]);
    expect(ws.getCell("E10").value).toMatchObject({ formula: "C10+D10", result: 4 });
  });
});

describe("báo cáo huấn luyện BC-04-F07", () => {
  const bytes = readFileSync("public/templates/bao-cao-thang/BC-04-F07.xlsx");
  const template = () => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  const photo = { buffer: new Uint8Array([255, 216, 255, 217]).buffer, width: 800, height: 600 };
  const project = { code: "PR-144", name: "Mega" };

  it("điền đủ thông tin, ảnh, chú giải, danh sách quá 25 người", async () => {
    const people = Array.from({ length: 27 }, (_, index) => ({ employeeId: null, code: `TNM${index}`, name: `Người ${index + 1}`, dob: "1990-02-01", contractor: "" }));
    const training = { ...newTraining("t", "2026-11-13"), topic: "Sử dụng máy khoan sắt", presenter: "Vũ Văn Trân - SO", timeFrom: "08:00", timeTo: "08:30", agenda: "Kiểm tra máy\nĐeo kính", subjects: ["Kiểm tra máy", "", ""], photos: ["a", "b", "c"], captions: { a: "Buổi học" }, people };
    const wb = await open(await buildTrainingWorkbook(template(), { project, training, photos: new Map([["a", photo], ["b", photo], ["c", photo]]) }));
    const ws = wb.getWorksheet("Training report")!;
    expect(ws.getCell("N4").value).toBe("PR-144 - MEGA");
    expect(String(ws.getCell("C9").value)).toContain("Vũ Văn Trân - SO");
    expect(String(ws.getCell("C11").value)).toContain("08:00 To/Đến 08:30   Date/Ngày: 13/11/2026");
    expect([ws.getCell("A21").value, ws.getCell("B36").value, ws.getCell("AA36").value]).toEqual(["1. Kiểm tra máy", "Buổi học", "Kiểm tra máy"]);
    expect([ws.getRow(43).hidden, ws.getRow(61).hidden]).toEqual([false, true]);
    expect(ws.getImages()).toHaveLength(5); // 2 logo + 3 ảnh
    expect([ws.getCell("D112").value, ws.getCell("S112").value, ws.getCell("A164").value, ws.getCell("D164").value]).toEqual(["Người 1", "01/02/1990", 27, "Người 27"]);
    expect(ws.pageSetup.printArea).toBe("A1:AW167");
    expect(wb.getWorksheet("Attendance list")!.getCell("C30").value).toBe("Người 27");
  });

  it("file mẫu trong app không còn dữ liệu nhân viên của bên khác", async () => {
    const wb = await open(new Uint8Array(await buildTrainingWorkbook(template(), { project, training: null, photos: new Map() })));
    const text = wb.worksheets.flatMap((ws) => { const out: string[] = []; ws.eachRow((row) => row.eachCell((cell) => { out.push(JSON.stringify(cell.value)); })); return out; }).join(" ");
    expect(text).not.toMatch(/S20809|VLOOKUP|\[1\]/);
  });
});

describe("tên folder báo cáo tháng", () => {
  it("MR + tháng - mã - tên dự án, bỏ ký tự Windows không nhận", () => {
    expect(monthFolderName("2026-12", { code: "Mega", name: "MEGA FACTORY" })).toBe("Month Report T12 - Mega");
    expect(monthFolderName("2027-01", { code: "P/1", name: "Nhà máy A: B Co., Ltd." })).toBe("Month Report T01 - P-1");
    expect(monthFolderName("2027-01", { code: " ", name: "Nhà máy A: B Co., Ltd." })).toBe("Month Report T01 - Nhà máy A- B Co., Ltd");
    expect(monthFolderName("2027-12", { code: "Mega", name: "MEGA FACTORY" }, true)).toBe("Month Report T12-2027 - Mega");
    expect([["a.xlsx", "2026-12"], ["a (T 12).xlsx", "2026-11"], ["a (T 12).xlsx", ""], ["a (T 11).xlsx", ""], ["a.xlsx", ""]].map(([name, month]) => fitsMonth({ name: name!, month: month! }, "2026-12"))).toEqual([true, false, true, false, false]);
    expect(["Month Report T12 - Mega", "month report T01-2027 - X", "Month Report 2026", "Bao cao thang"].map(isMonthFolder)).toEqual([true, true, false, false]);
  });
});
