import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { chartFromSetup, countOn, newArea, parseSetupAreas, pastedTasks, type ManpowerChart, type ManpowerSetup } from "./manpowerChart";
import { applyDetails, copyDetails, detailMonths, detailRuns, detailsOfTask, ensureTask, missingTasks, monthsBetween, parseDetails, pruneDetails, withDetailDay, withRun, type ManpowerDetail } from "./manpowerDetail";
import { buildDetailWorkbook, byZone } from "./manpowerDetailWorkbook";
import { applyChartImport, applyDetailImport, parseManpowerFile, suggestArea, worksOf, type ParsedChart, type ParsedDetails } from "./manpowerImport";
import { buildManpowerWorkbook } from "./manpowerWorkbook";

const setup: ManpowerSetup = { mainContractor: "", projectTitle: "DỰ ÁN A", workItem: "Electrical Works", subcontractor: "NHÀ THẦU PHỤ", areas: [
  { id: "a", name: "Khu vực tầng 1F", count: 5, tasks: [{ id: "t1", name: "Kéo dây" }, { id: "t2", name: "Lắp máng" }] },
  { id: "b", name: "Khu vực ngoài nhà", count: 2, tasks: [] },
] };
const row = (id: string, taskId: string, zone: string, days: Record<string, number>): ManpowerDetail => ({ id, areaId: "a", taskId, zone, name: `Hạng mục ${id}`, days });
const details = [row("d1", "t1", "ZONE 1", { "2026-10-30": 3, "2026-10-31": 3, "2026-11-02": 3 }), row("d2", "t1", "ZONE 2", { "2026-11-02": 2 })];
let seq = 0;
const uid = () => `n${(seq += 1)}`;

describe("detail manpower", () => {
  it("đợt làm: bỏ Chủ nhật, nhiều đợt, sửa lẻ từng ngày", () => {
    let item = withRun(row("x", "t1", "", {}), { from: "2026-10-30", to: "2026-11-03", count: 4 }, true); // 01/11 là Chủ nhật
    expect(Object.keys(item.days)).toEqual(["2026-10-30", "2026-10-31", "2026-11-02", "2026-11-03"]);
    expect(detailRuns(item.days)).toEqual([{ from: "2026-10-30", to: "2026-11-03", count: 4 }]);
    item = withDetailDay(item, "2026-11-02", 2);
    expect(detailRuns(item.days).map((run) => run.count)).toEqual([4, 2, 4]);
    expect(withRun(item, { from: "2026-10-30", to: "2026-11-03", count: 0 }, false).days).toEqual({});
    expect(detailMonths([item])).toEqual({ from: "2026-10", to: "2026-11" });
    expect(monthsBetween("2026-11", "2027-02")).toEqual(["2026-11", "2026-12", "2027-01", "2027-02"]);
  });

  it("bảng tháng lấy đúng phần ngày, khu vực không có detail giữ số nhập tay", () => {
    const chart: ManpowerChart = chartFromSetup("2026-11", setup, "2026-11-01");
    expect(chart.areas[0]!.tasks.map((task) => task.name)).toEqual(["Kéo dây", "Lắp máng"]);
    const next = applyDetails(chart, setup, details);
    expect([countOn(next.areas[0]!, 2), countOn(next.areas[0]!, 3), countOn(next.areas[1]!, 3)]).toEqual([5, 0, 2]);
    expect(next.areas[0]).toMatchObject({ auto: true, tasks: [{ from: 2, to: 2, on: [2] }, { from: null }] });
    expect(applyDetails({ ...chart, month: "2027-01" }, setup, details).areas[0]!.auto).toBeUndefined();
    expect(applyDetails({ ...chart, month: "2027-01" }, setup, details).areas[0]!.tasks[0]!.on).toEqual([]);
    // bảng cũ khác id vẫn khớp theo tên
    const old = { ...chart, areas: [{ ...newArea("z", "khu vực  tầng 1f", 9), tasks: [{ id: "q", name: "kéo dây", from: null, to: null }] }] };
    expect(applyDetails(old, setup, details).areas[0]!.tasks[0]!.on).toEqual([2]);
    expect(detailsOfTask(setup, details, old.areas[0]!, old.areas[0]!.tasks[0]!)).toHaveLength(2);
    expect(missingTasks(setup, old.areas[0]!).map((task) => task.name)).toEqual(["Lắp máng"]);
  });

  it("gắn, chép, bỏ detail", () => {
    const added = ensureTask(setup, { id: "c", name: "Khu vực mới", count: 1 }, { id: "t9", name: "Sơn" });
    expect([added.areaId, added.taskId, added.setup.areas.length]).toEqual(["c", "t9", 3]);
    expect(ensureTask(setup, setup.areas[0]!, setup.areas[0]!.tasks[0]!).setup).toBe(setup);
    const copied = copyDetails(setup, details, { areaId: "a", zone: "ZONE 1" }, { areaId: "b", zone: "ZONE 9" }, false, uid);
    expect(copied.count).toBe(1);
    expect(copied.details.at(-1)).toMatchObject({ areaId: "b", zone: "ZONE 9", days: {} });
    expect(copied.setup.areas[1]!.tasks.map((task) => task.name)).toEqual(["Kéo dây"]);
    expect(pruneDetails({ ...setup, areas: [] }, details)).toEqual([]);
  });

  it("đọc dữ liệu lưu và công việc dán từ Excel", () => {
    expect(parseSetupAreas([{ id: "a", name: "A", count: 1, tasks: [{ id: "t", name: "x" }, { name: "không id" }] }])[0]!.tasks).toEqual([{ id: "t", name: "x" }]);
    expect(parseSetupAreas([{ id: "a", name: "A" }])[0]!.tasks).toEqual([]);
    expect(parseDetails([{ id: "1", areaId: "a", taskId: "t", days: { "2026-10-01": "2", sai: 3, "2026-10-02": 0 } }, { id: "2" }])).toEqual([{ id: "1", areaId: "a", taskId: "t", zone: "", name: "", days: { "2026-10-01": 2 } }]);
    expect(pastedTasks("1\tCông việc 1 : Lắp máng\r\n2\tKéo dây\n\n")).toEqual(["Lắp máng", "Kéo dây"]);
  });

  it("xuất file chi tiết rồi đọc lại được: zone, hạng mục, số người, dòng cộng là công thức", async () => {
    expect(byZone([details[0]!, details[1]!, row("d3", "t2", "zone 1", {})]).map((item) => item.id)).toEqual(["d1", "d3", "d2"]);
    const bytes = await buildDetailWorkbook({ setup, details, from: "2026-10", to: "2026-11" });
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(bytes as unknown as ArrayBuffer);
    const ws = wb.worksheets[0]!;
    expect(ws.getCell("A4").value).toBe("SUBCON");
    expect(ws.getCell("B10").value).toBe("MAN POWER");
    expect(ws.getCell("AI10").value).toMatchObject({ formula: "SUM(AI8:AI9)", result: 5 }); // 02/11
    expect(ws.getCell("AI11").value).toMatchObject({ formula: "AI10", result: 5 });
    const parsed = await parseManpowerFile(bytes) as ParsedDetails;
    expect(parsed.kind).toBe("details");
    expect(parsed.notes).toEqual([]);
    expect(parsed.areas).toEqual([{ name: "Khu vực tầng 1F", rows: details.map((item) => ({ zone: item.zone, name: item.name, days: item.days })) }]);
  });

  it("đọc mẫu chi tiết: tháng thừa của mẫu cũ bị bỏ, zone theo ô gộp, T&C của cả khu vực", async () => {
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet("Central");
    const put = (address: string, value: ExcelJS.CellValue) => { ws.getCell(address).value = value; };
    put("A3", "SUBCON"); put("B3", "DETAIL OF WORKS");
    ws.mergeCells("C3:D3"); put("C3", new Date("2026-10-01T00:00:00Z")); put("C4", 30); put("D4", { formula: "C4+1", result: 31 }); put("C5", "F"); put("D5", "S");
    ws.mergeCells("E3:F3"); put("E3", new Date("2013-08-01T00:00:00Z")); put("E4", 15); put("F4", 16);
    put("A6", "TNM"); put("B6", "1 FL");
    ws.mergeCells("A7:A8"); put("A7", "ZONE 1.1\nZONE 2.1"); put("B7", "LẮP MÁNG"); put("C7", 3); put("B8", "KÉO DÂY"); put("D8", 2); put("E8", 9);
    put("B9", "T&C"); put("D9", 1);
    put("B10", "MAN POWER "); put("C10", { formula: "SUM(C7:C9)", result: 3 });
    put("B11", "TOTAL MAN POWER"); put("C11", { formula: "C10", result: 3 });
    const parsed = await parseManpowerFile(await wb.xlsx.writeBuffer() as ArrayBuffer) as ParsedDetails;
    expect(parsed.areas).toEqual([{ name: "1 FL", rows: [
      { zone: "ZONE 1.1, ZONE 2.1", name: "LẮP MÁNG", days: { "2026-10-30": 3 } }, { zone: "ZONE 1.1, ZONE 2.1", name: "KÉO DÂY", days: { "2026-10-31": 2 } }, { zone: "", name: "T&C", days: { "2026-10-31": 1 } },
    ] }]);
    expect(parsed.notes).toEqual(["1 ô số người nằm ở các cột tháng cũ còn sót của mẫu: không nhập."]);
    expect(worksOf(parsed.areas[0]!)).toEqual(["LẮP MÁNG", "KÉO DÂY", "T&C"]);
    expect([suggestArea("1 FL", setup.areas), suggestArea("EXTERNAL", setup.areas), suggestArea("4FL +ROOF", setup.areas)]).toEqual(["a", "b", null]);
    const done = applyDetailImport(parsed, { areas: ["a"], tasks: [{ "LẮP MÁNG": "t2" }] }, setup, [...details, { ...row("k", "x", "", {}), areaId: "b" }], uid);
    expect(done.details.map((item) => item.areaId)).toEqual(["b", "a", "a", "a"]);
    expect(done.details[1]!.taskId).toBe("t2");
    expect(done.setup.areas[0]!.tasks.map((task) => task.name)).toEqual(["Kéo dây", "Lắp máng", "T&C"]);
  });

  it("đọc mẫu tháng: chính file xuất ra đọc lại đúng khu vực, công việc, khoảng ngày, số người", async () => {
    const chart: ManpowerChart = { month: "2026-10", issuedOn: "2026-09-24", rev: "02", areas: [
      { ...newArea("a", "Khu vực tầng 1F", 5), days: { "4": 0 }, tasks: [{ id: "t1", name: "Kéo dây", from: 3, to: 5 }, { id: "t2", name: "Lắp máng", from: null, to: null }] },
      { ...newArea("m", "Khu vực mới", 2), tasks: [{ id: "m1", name: "Sơn", from: 1, to: 31 }] },
    ] };
    const parsed = await parseManpowerFile(await buildManpowerWorkbook({ setup, chart, actual: {} })) as ParsedChart;
    expect(parsed).toMatchObject({ kind: "chart", month: "2026-10", rev: "02", projectTitle: "DỰ ÁN A", workItem: "Electrical Works", subcontractor: "NHÀ THẦU PHỤ" });
    expect(parsed.areas[0]!.tasks).toEqual([{ name: "Kéo dây", from: 3, to: 5 }, { name: "Lắp máng", from: null, to: null }]);
    const done = applyChartImport(parsed, setup, uid);
    expect(done.chart.areas[0]).toEqual(chart.areas[0]);
    expect(done.setup.areas.map((area) => [area.name, area.tasks.length])).toEqual([["Khu vực tầng 1F", 2], ["Khu vực ngoài nhà", 0], ["Khu vực mới", 1]]);
  });

  it("file không đúng mẫu thì báo rõ", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("x").getCell("A1").value = "abc";
    await expect(parseManpowerFile(await wb.xlsx.writeBuffer() as ArrayBuffer)).rejects.toThrow("Không nhận ra mẫu");
    await expect(parseManpowerFile(new Uint8Array([1, 2, 3]))).rejects.toThrow("Không mở được file");
  });
});
