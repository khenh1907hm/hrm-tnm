import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { chartFromPrevious, chartFromSetup, chartWarnings, countOn, missingAreas, monthDays, newArea, parseAreas, planTotal, roman, taskPrefix, withDay, withRange, type ManpowerArea, type ManpowerSetup, holidaySpans, withHolidays, parseHolidays } from "./manpowerChart";
import { buildManpowerWorkbook } from "./manpowerWorkbook";

const setup: ManpowerSetup = { mainContractor: "NHÀ THẦU A", projectTitle: "DỰ ÁN A", workItem: "Electrical Works", subcontractor: "THIEN NHAT MINH Co. Ltd", areas: [{ id: "a", name: "Khu vực ngoài nhà xưởng", count: 4, tasks: [] }, { id: "b", name: "Khu vực tầng 1F", count: 12, tasks: [{ id: "s1", name: "Kéo dây đèn" }] }] };
const areas: ManpowerArea[] = [
  { ...newArea("a", "Khu vực ngoài nhà xưởng", 4), days: { "6": 2 }, tasks: [{ id: "t1", name: "Đào đất lắp ống", from: 3, to: 5 }] },
  { ...newArea("b", "Khu vực tầng 1F", 12), tasks: [{ id: "t2", name: "Lắp máng cáp", from: 1, to: 30 }, { id: "t3", name: "Kéo dây", from: null, to: null }] },
];

describe("manpower chart", () => {
  it("sinh ngày đúng theo tháng, năm nhuận, Chủ nhật", () => {
    expect(["2026-11", "2026-10", "2028-02", "2027-02"].map((month) => monthDays(month).length)).toEqual([30, 31, 29, 28]);
    expect(monthDays("2026-12").filter((day) => day.sunday).map((day) => day.day)).toEqual([6, 13, 20, 27]);
  });

  it("số La Mã và tên công việc", () => {
    expect([1, 4, 7, 9, 14, 40].map(roman)).toEqual(["I", "IV", "VII", "IX", "XIV", "XL"]);
    expect(taskPrefix(0, 1)).toBe("Công việc :");
    expect(taskPrefix(1, 3)).toBe("Công việc 2 :");
  });

  it("số người cả hàng, sửa riêng từng ngày, cộng tổng", () => {
    expect([countOn(areas[0]!, 5), countOn(areas[0]!, 6), planTotal(areas, 6)]).toEqual([4, 2, 14]);
    expect(withDay(areas[0]!, 6, 4).days).toEqual({});
    expect(withDay(areas[0]!, 7, 0).days).toEqual({ "6": 2, "7": 0 });
  });

  it("chọn khoảng ngày không bị ngược", () => {
    const task = { id: "t", name: "", from: null, to: null };
    expect(withRange(task, "from", 5)).toMatchObject({ from: 5, to: 5 });
    expect(withRange({ ...task, from: 5, to: 8 }, "from", 10)).toMatchObject({ from: 10, to: 10 });
    expect(withRange({ ...task, from: 5, to: 8 }, "to", 2)).toMatchObject({ from: 2, to: 2 });
    expect(withRange({ ...task, from: 5, to: 8 }, "to", null)).toMatchObject({ from: null, to: null });
  });

  it("lập từ khu vực đã thiết lập hoặc chép tháng trước", () => {
    expect(chartFromSetup("2026-12", setup, "2026-12-01").areas.map((area) => area.count)).toEqual([4, 12]);
    const next = chartFromPrevious("2026-12", { month: "2026-11", issuedOn: "", rev: "02", areas }, "2026-12-01");
    expect(next.rev).toBe("00");
    expect(next.areas[0]!.days).toEqual({});
    expect(next.areas[1]!.tasks[0]).toMatchObject({ id: "t2", name: "Lắp máng cáp", from: areas[1]!.tasks[0]!.from });
    expect(missingAreas(setup, [areas[0]!]).map((area) => area.id)).toEqual(["b"]);
    expect(chartWarnings({ month: "2026-11", issuedOn: "", rev: "", areas })).toEqual(["Khu vực tầng 1F: 1 công việc chưa chọn ngày"]);
  });

  it("chép tháng trước: giữ khoảng ngày, đến cuối tháng thì vẫn đến cuối tháng, nghỉ Chủ nhật", () => {
    const sundays = Object.fromEntries(monthDays("2026-12").filter((day) => day.sunday).map((day) => [String(day.day), 0]));
    const area = { id: "a", name: "A", count: 5, days: { ...sundays, "8": 9 }, tasks: [{ id: "1", name: "x", from: 1, to: 31 }, { id: "2", name: "y", from: 5, to: 20 }, { id: "3", name: "z", from: null, to: null }] };
    const next = chartFromPrevious("2027-02", { month: "2026-12", issuedOn: "", rev: "", areas: [area] }, "2027-02-01").areas[0]!;
    expect(next.tasks.map((item) => [item.from, item.to])).toEqual([[1, 28], [5, 20], [null, null]]);
    expect(next.days).toEqual({ "7": 0, "14": 0, "21": 0, "28": 0 });
  });

  it("đọc dữ liệu đã lưu, bỏ ngày ngoài tháng", () => {
    const [area] = parseAreas([{ id: "a", name: "A", count: "3", days: { "31": 5, "30": 1 }, tasks: [{ id: "t", name: "x", from: 1, to: 31 }] }], "2026-11");
    expect(area).toEqual({ id: "a", name: "A", count: 3, days: { "30": 1 }, tasks: [{ id: "t", name: "x", from: null, to: null }] });
    expect(parseAreas(null, "2026-11")).toEqual([]);
  });

  it("xuất Excel theo mẫu: ngày đúng năm, tô màu đúng khoảng, tổng có công thức, có biểu đồ", async () => {
    const bytes = await buildManpowerWorkbook({ setup, chart: { month: "2026-11", issuedOn: "2026-10-30", rev: "01", areas }, actual: { 2: 15 } });
    const zip = await JSZip.loadAsync(bytes);
    expect(await zip.file("xl/charts/chart1.xml")!.async("string")).toContain("Schedule!$J$24:$AM$24");
    expect(await zip.file("xl/worksheets/sheet1.xml")!.async("string")).toContain("<drawing ");
    for (const path of ["xl/drawings/drawing1.xml", "xl/charts/chart1.xml", "xl/drawings/_rels/drawing1.xml.rels", "xl/worksheets/_rels/sheet1.xml.rels"]) zip.remove(path); // ExcelJS không đọc biểu đồ
    const sheetXml = await zip.file("xl/worksheets/sheet1.xml")!.async("string");
    zip.file("xl/worksheets/sheet1.xml", sheetXml.replace(/<drawing [^>]*>/, ""));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await zip.generateAsync({ type: "arraybuffer" }));
    const ws = wb.getWorksheet("Schedule")!;
    expect(ws.getCell("J9").value).toBe(2026);
    expect((ws.getCell("AM11").value as Date).toISOString().slice(0, 10)).toBe("2026-11-30");
    expect(ws.getCell("AM12").value).toBe(30);
    expect(ws.getCell("AN9").value).toBe("Remarks");
    expect(ws.getCell("C14").value).toBe("Khu vực ngoài nhà xưởng");
    expect([ws.getCell("J14").value, ws.getCell("O14").value]).toEqual([4, 2]);
    expect(ws.getCell("C16").value).toBe("Công việc : Đào đất lắp ống");
    const color = (ref: string) => (ws.getCell(ref).fill as ExcelJS.FillPattern | undefined)?.fgColor?.argb;
    expect(["K16", "L16", "M16", "N16", "O16"].map(color)).toEqual([undefined, "FF0070C0", "FF0070C0", "FF0070C0", undefined]);
    expect(ws.getCell("C20").value).toBe("Công việc 1 : Lắp máng cáp");
    expect(ws.getCell("D24").value).toBe("TOTAL WORKER DAYS PLAN");
    expect(ws.getCell("O24").value).toMatchObject({ formula: "SUBTOTAL(9,O14:O23)", result: 14 });
    expect(ws.getCell("K25").value).toBe(15);
  });
});

describe("ngày nghỉ", () => {
  const chart = { month: "2026-12", issuedOn: "", rev: "00", holidays: [{ from: 3, to: 4, note: "" }, { from: 4, to: 5, note: "Nghỉ lễ" }], areas: [{ id: "a", name: "A", count: 2, days: {}, tasks: [{ id: "t", name: "x", from: 1, to: 6 }] }] };

  it("gộp đợt chồng nhau, ngày nghỉ không có người và không tô việc", () => {
    expect(holidaySpans(chart)).toEqual([{ from: 3, to: 5, note: "Nghỉ lễ" }]);
    const off = withHolidays(chart);
    expect([planTotal(off.areas, 2), planTotal(off.areas, 4)]).toEqual([2, 0]);
    expect(off.areas[0]!.tasks[0]!.on).toEqual([1, 2, 6]);
    expect(parseHolidays([{ from: 30, to: 32 }, { from: 1, to: 2, note: "n" }], "2026-12")).toEqual([{ from: 1, to: 2, note: "n" }]);
  });
});
