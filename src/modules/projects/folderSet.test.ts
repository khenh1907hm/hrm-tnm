import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { applySet, diffSet, diffTools, equalSet, mergeTools, moveTo, parseManifest, peopleOf, setFrom, toolsOf } from "./folderSet";
import { buildContentWorkbook, readSetFile } from "./folderSetFiles";
import { chartFromPrevious, type ManpowerChart } from "./manpowerChart";
import { buildManpowerWorkbook } from "./manpowerWorkbook";
import { buildBatteryWorkbook, buildEquipmentWorkbook } from "./monthlyFolderWorkbooks";
import { carryReport, emptyReport } from "./monthlyReport";
import { buildToolCheckWorkbook, parseToolCheckWorkbook, type ToolCheck } from "./toolCheck";

let n = 0;
const id = () => `n${(n += 1)}`;
const chart: ManpowerChart = { month: "2026-12", issuedOn: "2026-12-01", rev: "00", holidays: [{ from: 24, to: 25, note: "NOEL" }], areas: [
  { id: "a", name: "Tầng 1", count: 5, days: { "6": 0, "8": 9 }, tasks: [{ id: "t1", name: "Kéo cáp", from: 1, to: 31 }, { id: "t2", name: "Đấu tủ", from: 5, to: 20 }] },
  { id: "b", name: "Tầng 2", count: 3, days: {}, tasks: [{ id: "t3", name: "Lắp ống", from: null, to: null }] },
] };
const base = emptyReport("2026-12", id);
const report = { ...base,
  equipment: base.equipment.map((row, index) => index ? row : { ...row, count: 2, nextCount: 4, days: { "3": 1 }, remark: "thuê" }),
  battery: base.battery.map((row, index) => index ? row : { ...row, electric: 2, battery: 9 }),
  plan: [{ id: "p", area: "Tầng 1", workers: 5, text: "- Kéo cáp\n- Đấu tủ", photos: ["anh.jpg"] }], planNext: [{ id: "q", area: "Tầng 3", workers: 0, text: "", photos: [] }],
  iwp: { needed: true, note: "IWP", photos: ["i"] }, notes: { ...base.notes, measureNext: "Đo tiếp" } };
const web = setFrom(report, chart);
const now = { report, chart, shown: chart };
const setup = { mainContractor: "T", projectTitle: "M", workItem: "B", subcontractor: "TNM", areas: [] };
const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const change = async (bytes: Uint8Array, work: (wb: ExcelJS.Workbook) => void) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer(bytes)); work(wb); return buffer(new Uint8Array(await wb.xlsx.writeBuffer())); };
const build = {
  manpower: () => buildManpowerWorkbook({ setup, chart, actual: {} }), equipment: () => buildEquipmentWorkbook(report),
  battery: () => buildBatteryWorkbook(report, { name: "M", pmName: "" }, "2026-12-20"), content: () => buildContentWorkbook(web),
};
const kinds = ["manpower", "equipment", "battery", "content"] as const;

describe("bộ file dùng chung trong folder", () => {
  it("đọc lại đúng những gì đã ghi ở mọi loại file: không báo sửa", async () => {
    for (const kind of kinds) {
      const { month, data } = await readSetFile(kind, buffer(await build[kind]()), "2026-12");
      expect(month).toBe("2026-12");
      for (const [key, value] of Object.entries(data)) expect(value, kind).toEqual(web[key as keyof typeof web]);
      expect(diffSet(web, data, undefined)).toEqual([]);
    }
  });

  it("báo cáo trống cũng đọc lại được", async () => {
    const empty = emptyReport("2026-12", id), blank = setFrom(empty, null);
    for (const [kind, bytes] of [["equipment", await buildEquipmentWorkbook(empty)], ["battery", await buildBatteryWorkbook(empty, { name: "", pmName: "" }, "2026-12-01")], ["content", await buildContentWorkbook(blank)]] as const) {
      expect(diffSet(blank, (await readSetFile(kind, buffer(bytes), "2026-12")).data, undefined)).toEqual([]);
    }
  });

  it("sửa một ô: chỉ báo đúng chỗ đó; đưa vào thì giữ ảnh, mã và cách nhập của phần không đổi", async () => {
    const bytes = await change(await build.manpower(), (wb) => { const ws = wb.worksheets[0]!; for (let col = 10; col <= 40; col += 1) if (ws.getCell(14, col).value === 5) ws.getCell(14, col).value = 7; });
    const { data } = await readSetFile("manpower", bytes, "2026-12");
    const [diff] = diffSet(web, data, { people: web.people });
    expect(diff).toMatchObject({ section: "people", changed: "file", lines: [{ what: "Tầng 1 · số người", web: "5", file: "7" }] });
    const next = applySet(data, ["people"], now, id);
    expect(next.chart.areas[0]).toMatchObject({ id: "a", count: 7, tasks: chart.areas[0]!.tasks });
    expect(next.chart.areas[1]).toEqual(chart.areas[1]);
    expect(diffSet(setFrom(next.report, next.chart), data, undefined)).toEqual([]);

    const content = await change(await build.content(), (wb) => { wb.getWorksheet("Ke hoach")!.getCell("B4").value = "8"; });
    const plan = (await readSetFile("content", content, "2026-12")).data;
    expect(diffSet(web, plan, web).map((item) => [item.section, item.lines.length])).toEqual([["plan", 1]]);
    expect(applySet(plan, ["plan"], now, id).report.plan).toEqual([{ ...report.plan[0], workers: 8 }]);
  });

  it("sửa xe nâng, thiết bị pin", async () => {
    const equipment = await change(await build.equipment(), (wb) => { for (let day = 0; day < 31; day += 1) wb.getWorksheet("T12-2026")!.getCell(5, day + 2).value = 6; });
    const eq = (await readSetFile("equipment", equipment, "2026-12")).data;
    expect(applySet(eq, ["equipment"], now, id).report.equipment[0]).toMatchObject({ id: report.equipment[0]!.id, kind: "scissorlift", count: 6, nextCount: 4, days: {}, remark: "thuê" });
    const battery = await change(await build.battery(), (wb) => { wb.worksheets[0]!.getCell("D8").value = 20; wb.worksheets[0]!.getCell("F9").value = 0.5; });
    const bt = (await readSetFile("battery", battery, "2026-12")).data;
    expect(applySet(bt, ["battery"], now, id).report.battery.slice(0, 2)).toMatchObject([{ electric: 2, battery: 20, percent: null }, { percent: 50 }]);
    await expect(readSetFile("battery", await change(await build.battery(), (wb) => { wb.worksheets[0]!.getCell("D8").value = "mười"; }), "2026-12")).rejects.toThrow('ô D8: "mười"');
  });

  it("web đã đổi sau lần ghi trước: file không sửa thì không báo, file cũng sửa thì nhắc", () => {
    const mine = setFrom({ ...report, equipment: report.equipment.map((row, index) => index ? row : { ...row, count: 9 }) }, chart);
    expect(diffSet(mine, { equipment: web.equipment }, web)).toEqual([]);
    const file = { equipment: web.equipment.map((row, index) => index ? row : { ...row, remark: "mua" }) };
    expect(diffSet(mine, file, web).map((item) => item.changed)).toEqual(["both"]);
  });

  it("chọn tháng sau khi folder còn là bộ tháng trước: khớp dữ liệu web lấy lại, chỗ sửa ở cột tháng này vẫn được dùng", () => {
    const chart1 = chartFromPrevious("2027-01", { ...chart, holidays: [] }, "2027-01-02");
    const report1 = carryReport("2027-01", report, { previous: chart, current: null, next: null, carried: chart1 }, id);
    const web1 = setFrom(report1, chart1);
    const old = moveTo(web, web, "2026-12", "2027-01");
    expect(diffSet(web1, { equipment: old.equipment, plan: old.plan, people: old.people }, undefined)).toEqual([]);
    const edited = { equipment: web.equipment.map((row, index) => index ? row : { ...row, count: 7 }) };
    expect(moveTo(edited, web, "2026-12", "2027-01").equipment![0]).toMatchObject({ count: 7, next: 7 });
    expect(diffSet(web1, moveTo(edited, web, "2026-12", "2027-01"), old).map((item) => item.lines[0])).toEqual([{ what: "Xe nâng người (Scissorlift) · số lượng", web: "4", file: "7" }]);
  });

  it("số người lấy từ detail thì không so và không ghi đè", () => {
    const shown: ManpowerChart = { ...chart, areas: chart.areas.map((area, index) => index ? area : { ...area, auto: true, days: { "2": 11 }, tasks: area.tasks.map((task) => ({ ...task, on: [2] })) }) };
    expect(diffSet(setFrom(report, shown), { people: web.people }, undefined)).toEqual([]);
    expect(applySet({ people: peopleOf(chart) }, ["people"], { report, chart, shown }, id).chart).toEqual(chart);
  });

  it("Tool check: nhận ra dụng cụ sửa, giữ ảnh và loại đã có trên web", async () => {
    const check: ToolCheck = { id: "c", date: "2026-12-10", checkedBy: "Hải", updatedAt: "", rows: [{ serial: "MK-1", subcon: "TNM", typeName: "Máy khoan", items: ["outlook"], photos: {}, result: "OK", note: "" }, { serial: "MM-2", subcon: "TNM", typeName: "Máy mài", items: ["outlook"], photos: {}, result: "OK", note: "" }] };
    const bytes = await buildToolCheckWorkbook(check, { code: "M", name: "M" }, new Map());
    const read = async (data: ArrayBuffer) => { const file = await parseToolCheckWorkbook(data); return { file, tools: { date: file.date!, checkedBy: file.checkedBy, rows: file.rows.map((row) => ({ serial: row.serial, subcon: row.subcon, result: row.result, note: row.note, photos: Object.keys(row.images).length })) } }; };
    expect((await read(buffer(bytes))).tools).toEqual(toolsOf(check));
    const { file, tools } = await read(await change(bytes, (wb) => { wb.worksheets[0]!.getCell("H10").value = "NG"; wb.worksheets[0]!.getCell("I10").value = "hỏng"; }));
    expect(diffTools(check, tools, toolsOf(check))).toEqual({ changed: "file", lines: [{ what: "MM-2", web: "OK, TNM, 0 ảnh", file: "NG, TNM, hỏng, 0 ảnh" }] });
    const withPhoto = { ...check, rows: check.rows.map((row) => ({ ...row, photos: { outlook: "x.jpg" } })) };
    expect(mergeTools(withPhoto, file)[1]!.row).toMatchObject({ typeName: "Máy mài", result: "NG", photos: { outlook: "x.jpg" } });
  });

  it("bản nhớ hỏng hoặc chưa có thì coi như chưa biết gì", () => {
    expect([parseManifest(null), parseManifest("{"), parseManifest('{"version":2}')]).toEqual(Array(3).fill({ version: 1, files: {} }));
    expect(equalSet(web, JSON.parse(JSON.stringify(web)))).toBe(true);
  });
});
