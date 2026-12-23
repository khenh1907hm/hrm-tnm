import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import type { ManpowerChart } from "./manpowerChart";
import { carryReport, emptyProfile, emptyReport } from "./monthlyReport";
import { chartFromPrevious } from "./manpowerChart";
import { applyShared, diffShared, readShared, sharedForMonth, sharedFrom, writeShared } from "./sharedWorkbook";

let n = 0;
const id = () => `n${(n += 1)}`;
const profile = { ...emptyProfile({ name: "Mega", customerName: "T" }), scope: ["Hệ BMS", "Tủ điện"] };
const chart: ManpowerChart = { month: "2026-12", issuedOn: "", rev: "00", areas: [
  { id: "a", name: "Tầng 1", count: 5, days: { "6": 0 }, tasks: [{ id: "t1", name: "Kéo cáp", from: 1, to: 31 }, { id: "t2", name: "Đấu tủ", from: 5, to: 20 }] },
  { id: "b", name: "Tầng 2", count: 3, days: {}, tasks: [{ id: "t3", name: "Lắp ống", from: null, to: null }] },
] };
const base = emptyReport("2026-12", id);
const report = { ...base, equipment: base.equipment.map((row, index) => index ? row : { ...row, count: 2, nextCount: 4, days: { "3": 1 } }),
  plan: [{ id: "p", area: "Tầng 1", workers: 5, text: "- Kéo cáp\n- Đấu tủ", photos: ["anh.jpg"] }], planNext: [{ id: "q", area: "Tầng 3", workers: 0, text: "", photos: [] }], iwp: { needed: true, note: "IWP", photos: ["i"] } };
const web = sharedFrom(report, profile, chart);
const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const change = async (bytes: Uint8Array, work: (wb: ExcelJS.Workbook) => void) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer(bytes)); work(wb); return new Uint8Array(await wb.xlsx.writeBuffer()); };

describe("file Excel dữ liệu dùng chung", () => {
  it("ghi rồi đọc lại đúng như cũ, không có chỗ khác nhau", async () => {
    const file = await readShared(buffer(await writeShared(null, "2026-12", web)));
    expect(file).toEqual({ month: "2026-12", data: web, base: web });
    expect(diffShared(web, file)).toEqual([]);
  });

  it("sửa một ô trong Excel: chỉ phần đó khác, đưa lên giữ ảnh và số riêng từng ngày", async () => {
    const bytes = await change(await writeShared(null, "2026-12", web), (wb) => { wb.getWorksheet("Nhan luc")!.getCell("B4").value = 8; wb.getWorksheet("Ke hoach")!.getCell("B4").value = "8"; });
    const file = await readShared(buffer(bytes));
    const diffs = diffShared(web, file);
    expect(diffs.map((item) => [item.section, item.changed, item.lines])).toEqual([
      ["people", "excel", [{ what: "Tầng 1 · số người", web: "5", excel: "8" }]],
      ["plan", "excel", [{ what: "Tầng 1 · tháng này, số người", web: "5", excel: "8" }]],
    ]);
    const next = applyShared(file.data, ["people", "plan"], { report, profile, chart, shown: chart }, id);
    expect(next.chart.areas[0]).toEqual({ ...chart.areas[0], count: 8 });
    expect(next.report.plan).toEqual([{ ...report.plan[0], workers: 8 }]);
    expect(next.report.equipment).toEqual(report.equipment);
    expect(diffShared(sharedFrom(next.report, next.profile, next.chart), file)).toEqual([]);
  });

  it("biết bên nào vừa sửa: web, hoặc cả hai", async () => {
    const bytes = await writeShared(null, "2026-12", web);
    const edited = { ...web, equipment: web.equipment.map((row, index) => index ? row : { ...row, count: 9 }) };
    expect(diffShared(edited, await readShared(buffer(bytes))).map((item) => item.changed)).toEqual(["web"]);
    const both = await change(bytes, (wb) => { wb.getWorksheet("Xe nang, gian giao")!.getCell("B4").value = 7; });
    expect(diffShared(edited, await readShared(buffer(both))).map((item) => item.changed)).toEqual(["both"]);
  });

  it("sang tháng sau dùng lại file cũ: khớp với dữ liệu web tự lấy lại; tháng cũ không bị file mới ghi vào", async () => {
    const file = await readShared(buffer(await writeShared(null, "2026-12", web)));
    const nextChart = chartFromPrevious("2027-01", chart, "2027-01-02");
    const nextReport = carryReport("2027-01", report, { previous: chart, current: null, next: null, carried: nextChart }, id);
    const { file: moved, rolled } = sharedForMonth(file, "2027-01");
    expect(rolled).toBe(true);
    expect(diffShared(sharedFrom(nextReport, profile, nextChart), moved)).toEqual([]);
    expect(moved.data.equipment![0]).toMatchObject({ count: 4, next: null });
    expect(() => sharedForMonth({ ...file, month: "2027-02" }, "2027-01")).toThrow("02/2027");
  });

  it("số người lấy từ detail thì không so và không ghi đè", () => {
    const shown: ManpowerChart = { ...chart, areas: chart.areas.map((area, index) => index ? area : { ...area, auto: true, days: { "2": 11 }, tasks: area.tasks.map((task) => ({ ...task, on: [2] })) }) };
    const now = sharedFrom(report, profile, shown);
    expect(now.people[0]!.count).toBe(11);
    expect(diffShared(now, { month: "2026-12", data: web, base: null })).toEqual([]);
    expect(applyShared(web, ["people"], { report, profile, chart, shown }, id).chart).toEqual(chart);
  });

  it("ghi lại một phần: giữ các phần khác và sheet người dùng thêm; bớt dòng thì xóa dòng thừa", async () => {
    const bytes = await change(await writeShared(null, "2026-12", web), (wb) => { wb.addWorksheet("Cua toi").getCell("A1").value = "x"; wb.getWorksheet("Nhan luc")!.getCell("B4").value = 8; });
    const less = { ...web, battery: web.battery.slice(0, 2) };
    const out = await writeShared(buffer(bytes), "2026-12", less, ["battery"]);
    const file = await readShared(buffer(out));
    expect([file.data.battery!.length, file.data.people![0]!.count, file.base!.battery.length]).toEqual([2, 8, 2]);
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer(out));
    expect(wb.getWorksheet("Cua toi")!.getCell("A1").value).toBe("x");
  });

  it("nhập sai thì báo đúng ô; thiếu sheet thì bỏ qua phần đó", async () => {
    const bytes = await writeShared(null, "2026-12", web);
    await expect(readShared(buffer(await change(bytes, (wb) => { wb.getWorksheet("Nhan luc")!.getCell("B4").value = "mười"; })))).rejects.toThrow('ô B4: "mười" không phải số');
    await expect(readShared(buffer(await change(bytes, (wb) => { wb.getWorksheet("Huong dan")!.getCell("B2").value = "tháng 1"; })))).rejects.toThrow("01/2027");
    const file = await readShared(buffer(await change(bytes, (wb) => { wb.removeWorksheet("Ke hoach"); })));
    expect(diffShared(web, file)).toEqual([]);
  });
});
