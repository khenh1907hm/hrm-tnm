import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { align, applyCheck, applySet, applyTraining, cellsOf, checkCells, checkFrom, checkOf, choosePart, fromCells, inspectionCells, inspectionFrom, inspectionOf, linesOf, lockedLines, mapPhotos, moveTo, NO_FILE, parseManifest, pickCells, sameProject, setFrom, trainingCells, trainingFrom, trainingOf, type SetData, type SetSection } from "./folderSet";
import { buildContentWorkbook, cellPrint, changedCells, detectFile, readCheckFile, readInspectionFile, readSetFile, readTrainingFile } from "./folderSetFiles";
import { chartFromPrevious, type ManpowerChart } from "./manpowerChart";
import { buildInspectionWorkbook } from "../inspections/export";
import { buildManpowerWorkbook } from "./manpowerWorkbook";
import { buildBatteryWorkbook, buildEquipmentWorkbook } from "./monthlyFolderWorkbooks";
import { carryReport, emptyReport, newTraining, type MonthlyReport } from "./monthlyReport";
import { buildToolCheckWorkbook, type ImportedPhoto, type LoadedImage, type ToolCheck } from "./toolCheck";
import { buildTrainingWorkbook } from "./trainingWorkbook";

let n = 0;
const id = () => `n${(n += 1)}`;
const image = (seed: number): LoadedImage => ({ buffer: new Uint8Array(Array.from({ length: 64 }, (_, index) => (index * seed) % 251)).buffer, width: 800, height: 600 });
const images = new Map(["a.jpg", "b.jpg", "c.jpg", "d.jpg", "e.jpg"].map((path, index) => [path, image(index + 3)]));
const bytesOf = (buffer: ArrayBuffer) => new Uint8Array(buffer).join();
const token = async (photo: ImportedPhoto) => [...images].find(([, item]) => bytesOf(item.buffer) === bytesOf(photo.buffer))?.[0] ?? "new:1";
const chart: ManpowerChart = { month: "2026-12", issuedOn: "2026-12-01", rev: "00", holidays: [{ from: 24, to: 25, note: "NOEL" }], areas: [
  { id: "a", name: "Tầng 1", count: 5, days: { "6": 0, "8": 9 }, tasks: [{ id: "t1", name: "Kéo cáp", from: 1, to: 31 }, { id: "t2", name: "Đấu tủ", from: 5, to: 20 }] },
  { id: "b", name: "Tầng 2", count: 3, days: {}, tasks: [{ id: "t3", name: "Lắp ống", from: null, to: null }] },
] };
const base = emptyReport("2026-12", id);
const report: MonthlyReport = { ...base,
  equipment: base.equipment.map((row, index) => index ? row : { ...row, count: 2, nextCount: 4, days: { "3": 1 }, remark: "thuê" }),
  battery: base.battery.map((row, index) => index ? row : { ...row, electric: 2, battery: 9 }),
  plan: [{ id: "cu", area: "Kho", workers: 1, text: "- Kế hoạch tháng này", photos: [] }], planNext: [{ id: "p", area: "Tầng 1", workers: 5, text: "- Kéo cáp\n- Đấu tủ", photos: ["a.jpg", "b.jpg"] }, { id: "q", area: "Tầng 3", workers: 0, text: "", photos: ["c.jpg"] }],
  progress: [{ id: "g", area: "Tầng 1", text: "- Xong", photos: ["d.jpg"] }], iwp: { needed: true, note: "IWP", photos: ["e.jpg"] }, notes: { ...base.notes, measureNext: "Đo tiếp" } };
const web = setFrom(report, chart);
const now = { report, chart, shown: chart };
const setup = { mainContractor: "T", projectTitle: "M", workItem: "B", subcontractor: "TNM", areas: [] };
const buffer = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const change = async (bytes: Uint8Array, work: (wb: ExcelJS.Workbook) => void) => { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer(bytes)); work(wb); return buffer(new Uint8Array(await wb.xlsx.writeBuffer())); };
const build = {
  manpower: (value = chart) => buildManpowerWorkbook({ setup, chart: value, actual: {} }), equipment: () => buildEquipmentWorkbook(report),
  battery: () => buildBatteryWorkbook(report, { name: "M", pmName: "" }, "2026-12-20"), content: () => buildContentWorkbook(web, images),
};
const lines = (section: SetSection, mine: SetData, file: Partial<SetData>, old?: Partial<SetData>, webLines = true) => linesOf(cellsOf(section, mine), cellsOf(section, align(file, mine)), old && cellsOf(section, align(old, mine)), webLines);
const take = (section: SetSection, mine: SetData, file: Partial<SetData>, keys: string[]) => fromCells(section, pickCells(cellsOf(section, mine), cellsOf(section, align(file, mine)), new Set(keys)));
const read = async (kind: "manpower" | "equipment" | "battery" | "content", bytes: ArrayBuffer) => (await readSetFile(kind, bytes, "2026-12", token)).data;
const paint = (ws: ExcelJS.Worksheet, row: number, from: number, to: number, color: Partial<ExcelJS.Color> | null) => { for (let day = from; day <= to; day += 1) { const cell = ws.getCell(row, 9 + day); cell.style = { ...cell.style, fill: color ? { type: "pattern", pattern: "solid", fgColor: color } : { type: "pattern", pattern: "none" } }; } };

describe("bộ file dùng chung trong folder", () => {
  it("đọc lại đúng những gì đã ghi, kể cả ảnh: không báo khác", async () => {
    for (const kind of ["manpower", "equipment", "battery", "content"] as const) {
      const { month, data, notes } = await readSetFile(kind, buffer(await build[kind]()), "2026-12", token);
      expect([month, notes]).toEqual(["2026-12", []]);
      for (const section of Object.keys(data) as SetSection[]) expect(lines(section, web, data), kind).toEqual([]);
      expect(Object.keys(data).length).toBeGreaterThan(0);
    }
  });
  it("báo cáo trống cũng đọc lại được", async () => {
    const empty = emptyReport("2026-12", id), blank = setFrom(empty, null);
    for (const [kind, bytes] of [["equipment", await buildEquipmentWorkbook(empty)], ["battery", await buildBatteryWorkbook(empty, { name: "", pmName: "" }, "2026-12-01")], ["content", await buildContentWorkbook(blank)]] as const) {
      const data = await read(kind, buffer(bytes));
      for (const section of Object.keys(data) as SetSection[]) expect(lines(section, blank, data)).toEqual([]);
    }
  });
  it("ghép lại từ các mục cho đúng dữ liệu ban đầu", () => {
    for (const section of ["people", "equipment", "battery", "plan", "progress", "other"] as const) {
      expect(lines(section, web, fromCells(section, cellsOf(section, web)))).toEqual([]);
    }
  });

  it("đổi ngày công việc trên web, file còn ngày cũ: phải hiện ra và chọn được theo file", async () => {
    const old = await read("manpower", buffer(await build.manpower()));
    const edited: ManpowerChart = { ...chart, areas: chart.areas.map((area) => ({ ...area, tasks: area.tasks.map((task) => (task.id === "t2" ? { ...task, from: 10, to: 28 } : task)) })) };
    const mine = setFrom(report, edited);
    const found = lines("people", mine, old, old);
    expect(found).toMatchObject([{ what: "Tầng 1 · Đấu tủ", file: { text: "ngày 5–20" }, web: { text: "ngày 10–28" }, by: "web" }]);
    const next = applySet(take("people", mine, old, [found[0]!.key]), ["people"], { report, chart: edited, shown: edited }, id);
    expect(next.chart.areas[0]!.tasks[1]).toMatchObject({ id: "t2", from: 5, to: 20 });
    expect(next.chart.areas[1]).toEqual(chart.areas[1]);
  });
  it("tô lại ngày trong file: nhận mọi màu, cả màu nhạt, đen, màu theo giao diện Excel", async () => {
    const start = await build.manpower();
    const old = await read("manpower", buffer(start));
    for (const color of [{ argb: "FF0070C0" }, { argb: "FFDDEBF7" }, { argb: "FFFFF2CC" }, { argb: "FF000000" }, { theme: 4, tint: 0.8 }, { theme: 1 }, { indexed: 5 }] as Partial<ExcelJS.Color>[]) {
      // Dòng 18: công việc 2 của Tầng 1
      const bytes = await change(start, (wb) => { const ws = wb.worksheets[0]!; expect(String(ws.getCell(18, 3).value)).toContain("Đấu tủ"); paint(ws, 18, 5, 20, null); paint(ws, 18, 7, 12, color); });
      expect(lines("people", web, await read("manpower", bytes), old), JSON.stringify(color)).toMatchObject([{ what: "Tầng 1 · Đấu tủ", file: { text: "ngày 7–12" }, web: { text: "ngày 5–20" }, by: "file" }]);
    }
    const gap = await readSetFile("manpower", await change(start, (wb) => paint(wb.worksheets[0]!, 18, 10, 14, null)), "2026-12", token);
    expect(gap.notes).toEqual(["Tầng 1 · Đấu tủ: ngày 10, 11, 12, 14 không tô màu, nhưng web chỉ ghi được một khoảng liền nên tính từ ngày 5 đến ngày 20."]);
    const cleared = await change(start, (wb) => paint(wb.worksheets[0]!, 18, 5, 20, null));
    expect(lines("people", web, await read("manpower", cleared), old)[0]!.file).toEqual({ text: "chưa có ngày" });
  });
  it("mỗi chỗ chọn riêng: lấy số người theo file, giữ ngày theo web", async () => {
    const start = await build.manpower();
    const old = await read("manpower", buffer(start));
    const bytes = await change(start, (wb) => { const ws = wb.worksheets[0]!; for (let col = 10; col <= 40; col += 1) if (ws.getCell(14, col).value === 5) ws.getCell(14, col).value = 7; paint(ws, 18, 21, 22, { argb: "FF0070C0" }); });
    const file = await read("manpower", bytes);
    const found = lines("people", web, file, old);
    expect(found.map((line) => line.what)).toEqual(["Tầng 1 · số người", "Tầng 1 · Đấu tủ"]);
    const next = applySet(take("people", web, file, [found[0]!.key]), ["people"], now, id);
    expect(next.chart.areas[0]).toMatchObject({ id: "a", count: 7, tasks: chart.areas[0]!.tasks });
    expect(changedCells(await cellPrint(start), await cellPrint(bytes)).at(-1)).toBe("AD18:AE18");
  });
  it("số người, ngày web tính từ bảng chi tiết: báo cho biết, không lấy theo file", () => {
    const shown: ManpowerChart = { ...chart, areas: chart.areas.map((area, index) => index ? area : { ...area, auto: true, tasks: area.tasks.map((task) => ({ ...task, on: [2] })) }) };
    const mine = setFrom(report, shown);
    const file = { people: mine.people.map((area, index) => index ? area : { ...area, count: 20 }) };
    expect(lines("people", mine, file, mine)).toEqual([]);
    expect(lockedLines(mine, file, mine)).toMatchObject([{ what: "Tầng 1 · số người", file: { text: "20" }, web: { text: "5" }, locked: expect.any(String) }]);
  });

  it("sửa xe nâng, thiết bị pin; ô sai số thì báo đúng ô", async () => {
    const equipment = await read("equipment", await change(await build.equipment(), (wb) => { for (let day = 0; day < 31; day += 1) wb.getWorksheet("T12-2026")!.getCell(5, day + 2).value = 6; }));
    expect(applySet(take("equipment", web, equipment, lines("equipment", web, equipment, web).map((line) => line.key)), ["equipment"], now, id).report.equipment[0]).toMatchObject({ id: report.equipment[0]!.id, kind: "scissorlift", count: 6, nextCount: 4, days: {}, remark: "thuê" });
    const battery = await read("battery", await change(await build.battery(), (wb) => { wb.worksheets[0]!.getCell("D8").value = 20; }));
    expect(lines("battery", web, battery, web)).toMatchObject([{ by: "file", file: { text: "điện 2, pin 20" } }]);
    // File để trống tỷ lệ, web đã gõ: tỷ lệ là dòng riêng "không có trong file", số máy vẫn khớp
    const typed = { ...web, battery: { ...web.battery, rows: web.battery.rows.map((row, index) => (index ? row : { ...row, percent: 95 })) } };
    const found = lines("battery", typed, web, web);
    expect(found).toMatchObject([{ by: "web", file: null, web: { text: "95%" } }]);
    // Ô Tổng là trung bình web tự tính nên không đọc; ô của từng dòng thì đọc đủ kiểu gõ
    const first = async (value: ExcelJS.CellValue) => (await read("battery", await change(await build.battery(), (wb) => { wb.worksheets[0]!.getCell("F8").value = value; wb.worksheets[0]!.getCell("F15").value = "một trăm"; }))).battery!.rows[0]!.percent;
    expect(await first(1)).toBe(100);
    expect(await first("95.34 >81% ==>Đạt")).toBe(95.34);
    expect(await first({ formula: "E8/F8", result: 0.9534 })).toBe(95.34);
    expect(await first({ formula: 'IF(E8=0,"",D8/E8)', result: 0.9 })).toBeNull();
    await expect(first("một trăm")).rejects.toThrow("ô F8");
    await expect(change(await build.battery(), (wb) => { wb.worksheets[0]!.getCell("D8").value = "mười"; }).then((bytes) => read("battery", bytes))).rejects.toThrow('ô D8: "mười"');
  });

  it("xe nâng tháng sau: chưa nhập thì sheet tháng sau để trống, điền vào sheet đó thì web nhận", async () => {
    const plainReport = { ...report, equipment: report.equipment.map((row) => ({ ...row, nextCount: null })) }, mine = setFrom(plainReport, chart);
    const bytes = await buildEquipmentWorkbook(plainReport);
    const same = await read("equipment", buffer(bytes));
    expect(same.equipment!.map((row) => row.next)).toEqual([null, null, null]);
    expect(lines("equipment", mine, same, mine)).toEqual([]);
    const typed = await read("equipment", await change(bytes, (wb) => { for (let day = 0; day < 31; day += 1) wb.getWorksheet("T1-2027")!.getCell(5, day + 2).value = 9; }));
    expect(lines("equipment", mine, typed, mine)).toMatchObject([{ what: "Xe nâng người (Scissorlift) · tháng sau", file: { text: "9" }, web: null, by: "file" }]);
    // File của bản web cũ tự chép số tháng này sang tháng sau: không coi là số đã nhập
    expect(lines("equipment", mine, { equipment: same.equipment!.map((row) => ({ ...row, next: row.count })) }, undefined)).toEqual([]);
  });

  it("phiếu Ban Giám đốc kiểm tra: đọc lại đúng file web xuất, nhận chỗ sửa, ảnh thêm", async () => {
    const issue = { id: "i1", seq: 1, location: "Tầng 1", foundTime: "8:00", problem: "Dây điện dưới sàn\nchưa treo", countermeasure: "Treo lên", targetDate: "2026-12-20", beforePhoto: "a.jpg", beforeMarks: [], afterPhoto: "b.jpg", afterMarks: [], comment: "Đã treo", finishDate: "2026-12-18", fixedByName: "MR. THI", fixedAt: null };
    const inspection = { id: "x", projectId: "p", number: "Q-1", checkDate: "2026-12-14", reporterId: "", reporterName: "MR. KIEN", attentionEmployeeId: null, attentionName: "MR. HAI", cc: "MR. AI", status: "open" as const, note: "", submittedAt: null, fixedAt: null, closedAt: null, createdAt: "", leftLogoId: null, showCertLogo: true, items: [issue, { ...issue, id: "i2", seq: 2, location: "Mái", beforePhoto: "c.jpg", afterPhoto: null, comment: "", finishDate: null, fixedByName: "" }] };
    const burned = (path: string) => { const found = images.get(path)!; return { bytes: new Uint8Array(found.buffer), width: found.width, height: found.height }; };
    const bytes = await buildInspectionWorkbook({ inspection, project: { code: "PR-1", name: "MURATA BIEN HOA" }, photos: { i1: { before: burned("a.jpg"), after: burned("b.jpg") }, i2: { before: burned("c.jpg") } }, leftLogo: burned("d.jpg") });
    const mine = inspectionOf(inspection);
    expect(mine.items.map((item) => [item.time, item.person])).toEqual([["08:00", "MR. THI"], ["08:00", ""]]);
    const read1 = await readInspectionFile(buffer(bytes), token);
    expect(read1).toEqual({ inspection: mine, project: "PR-1 MURATA BIEN HOA", notes: [] });
    expect(inspectionFrom(inspectionCells(mine))).toEqual(mine);
    const edited = await readInspectionFile(await change(bytes, (wb) => {
      const ws = wb.worksheets[0]!;
      ws.getCell("U4").value = new Date(Date.UTC(2026, 11, 15)); ws.getCell("B29").value = "Dây đã hỏng"; ws.getCell("Q49").value = "Đã xong"; ws.getCell("U51").value = "22/12/2026";
      ws.addImage(wb.addImage({ buffer: image(88).buffer as ExcelJS.Buffer, extension: "png" }), { tl: { col: 17.2, row: 38.3 } as ExcelJS.Anchor, ext: { width: 200, height: 150 } });
    }), token);
    const found = linesOf(inspectionCells(mine), inspectionCells(edited.inspection), inspectionCells(mine));
    expect(found.map((line) => [line.what, line.file?.text, line.by]).sort()).toEqual([["Lỗi 1 · vấn đề", "Dây đã hỏng", "file"], ["Lỗi 2 · ghi chú sau khi sửa", "Đã xong", "file"], ["Lỗi 2 · ngày hoàn thành", "22/12/2026", "file"], ["Lỗi 2 · ảnh sau khi sửa", "1 ảnh", "file"], ["Ngày kiểm tra", "15/12/2026", "file"]].sort());
    // Mẫu trống không có lỗi nào
    const blank = await readInspectionFile(buffer(await buildInspectionWorkbook({ inspection: { ...inspection, checkDate: "", reporterName: "", attentionName: "", cc: "", items: [{ ...issue, location: "", foundTime: "", problem: "", countermeasure: "", targetDate: null, comment: "", finishDate: null, fixedByName: "" }] }, project: { code: "", name: "" }, photos: {} })), token);
    expect(blank.inspection).toEqual({ date: "", reporter: "", attention: "", cc: "", items: [] });
  });

  it("tên dự án ghi trong phiếu kiểm tra", () => {
    const own = { code: "Pr2026-987", name: "MURATA BIEN HOA FACTORY" };
    expect(["Murata Biên Hòa", "Pr2026-987", "", "FACTORY PROJECT", "Pr2026-144 AEON MỸ THO", "MEGA FACTORY PROJECT"].map((text) => sameProject(text, own))).toEqual([true, true, true, true, false, false]);
  });

  it("kế hoạch: thêm ảnh, bỏ ảnh, sửa chữ trong file đều nhận ra; ảnh cũ giữ đường dẫn", async () => {
    const bytes = await change(await build.content(), (wb) => {
      const ws = wb.getWorksheet("Ke hoach")!;
      ws.getCell("B4").value = "8";
      ws.addImage(wb.addImage({ buffer: image(77).buffer as ExcelJS.Buffer, extension: "png" }), { tl: { nativeCol: 3, nativeColOff: 300 * 9525, nativeRow: 3, nativeRowOff: 4 * 9525 } as ExcelJS.Anchor, ext: { width: 900, height: 700 } });
      ws.addImage(wb.addImage({ buffer: image(77).buffer as ExcelJS.Buffer, extension: "png" }), { tl: { col: 2.5, row: 3.1 } as ExcelJS.Anchor, ext: { width: 90, height: 70 } });
    });
    const { data, notes } = await readSetFile("content", bytes, "2026-12", token);
    expect(notes).toEqual(["Sheet Ke hoach: 1 ảnh nằm ngoài ô Ảnh nên không lấy (C4)."]);
    const found = lines("plan", web, data, web);
    expect(found.map((line) => line.what)).toEqual(["Tầng 1 · số người", "Tầng 1 · ảnh"]);
    expect(applySet(take("plan", web, data, found.map((line) => line.key)), ["plan"], now, id).report).toMatchObject({ plan: [{ id: "cu" }], planNext: [{ id: "p", workers: 8, photos: ["a.jpg", "b.jpg", "new:1"] }, { id: "q", photos: ["c.jpg"] }] });
    expect(mapPhotos(data, (path) => (path === "new:1" ? "moi.jpg" : path)).plan![0]!.nextPhotos).toEqual(["a.jpg", "b.jpg", "moi.jpg"]);
    const less = await read("content", buffer(await buildContentWorkbook({ ...web, progress: [], other: { ...web.other, iwpPhotos: [] } }, images)));
    expect(lines("progress", web, less, web).map((line) => line.file)).toEqual([null, null]);
    expect(lines("other", web, less, web)).toMatchObject([{ what: "Ảnh IWP", file: null, by: "file" }]);
  });

  it("chọn tháng sau khi folder còn là bộ tháng trước: không báo khác nhầm, chỗ sửa trong file vẫn dùng được", () => {
    const chart1 = chartFromPrevious("2027-01", { ...chart, holidays: [] }, "2027-01-02");
    const web1 = setFrom(carryReport("2027-01", report, { current: null, next: null }, id), chart1);
    const old = moveTo(web, web, "2026-12", "2027-01");
    expect([old.progress, old.plan]).toEqual([undefined, undefined]);
    // Kế hoạch đã sửa trong file thì là kế hoạch của tháng đang chọn
    const typed = moveTo({ plan: web.plan.map((row, index) => index ? row : { ...row, nextWorkers: 9 }) }, web, "2026-12", "2027-01");
    expect(lines("plan", web1, typed, old, false)[0]).toMatchObject({ what: "Tầng 1 · số người", file: { text: "9" }, web: null });
    for (const section of ["people", "equipment", "plan"] as const) expect(lines(section, web1, old, old, false)).toEqual([]);
    const edited = moveTo({ equipment: web.equipment.map((row, index) => index ? row : { ...row, count: 7 }) }, web, "2026-12", "2027-01");
    expect(lines("equipment", web1, edited, old, false)[0]).toMatchObject({ what: "Xe nâng người (Scissorlift) · số lượng", web: { text: "4" }, file: { text: "7" } });
  });

  it("Tool check: nhận ra kết quả sửa, ảnh thêm, ảnh thay; giữ loại dụng cụ", async () => {
    const check: ToolCheck = { id: "c", date: "2026-12-10", checkedBy: "Hải", updatedAt: "", rows: [
      { serial: "MK-1", subcon: "TNM", typeName: "Máy khoan", items: ["outlook", "earthing"], photos: { outlook: "a.jpg", earthing: "b.jpg" }, result: "OK", note: "" },
      { serial: "MM-2", subcon: "TNM", typeName: "Máy mài", items: ["outlook"], photos: {}, result: "OK", note: "" }] };
    const start = await buildToolCheckWorkbook(check, { code: "M", name: "M" }, images);
    const mine = checkCells(checkOf(check));
    expect(linesOf(mine, checkCells(await readCheckFile(buffer(start), token)), mine)).toEqual([]);
    // Thay ảnh "Bên ngoài" của MK-1, thêm ảnh cho MM-2
    const swapped = await buildToolCheckWorkbook({ ...check, rows: check.rows.map((row) => ({ ...row, photos: { ...row.photos, outlook: "x" } })) }, { code: "M", name: "M" }, new Map([...images, ["x", image(99)]]));
    const file = await readCheckFile(await change(swapped, (wb) => { wb.worksheets[0]!.getCell("H10").value = "NG"; }), token);
    const found = linesOf(mine, checkCells(file), mine);
    expect(found.map((line) => [line.what, line.by])).toEqual([["MK-1 · ảnh Bên ngoài", "file"], ["MM-2", "file"], ["MM-2 · ảnh Bên ngoài", "file"]]);
    const rows = applyCheck(check, checkFrom("2026-12-10", pickCells(mine, checkCells(file), new Set(found.map((line) => line.key)))));
    expect(rows).toMatchObject([{ typeName: "Máy khoan", photos: { outlook: "new:1", earthing: "b.jpg" } }, { typeName: "Máy mài", result: "NG", photos: { outlook: "new:1" } }]);
  });

  it("huấn luyện: đọc lại đúng, nhận ảnh thay và người thêm, giữ mã nhân viên", async () => {
    const template = buffer(new Uint8Array(readFileSync("public/templates/bao-cao-thang/BC-04-F07.xlsx")));
    const item = { ...newTraining("h", "2026-11-13"), topic: "An toàn điện", presenter: "MR. A", timeFrom: "8:00", timeTo: "9:00", photos: ["a.jpg", "b.jpg", "c.jpg"], captions: { "b.jpg": "Lớp học" }, subjects: ["", "Thực hành", ""], people: [{ employeeId: "e1", code: "001", name: "Người Một", dob: "", contractor: "" }] };
    const make = (value: typeof item, photos: ReadonlyMap<string, LoadedImage> = images) => buildTrainingWorkbook(template, { project: { code: "M", name: "M" }, training: value, photos });
    const mine = trainingCells(trainingOf(item));
    const same = await readTrainingFile(buffer(await make(item)), token);
    expect(same.notes).toEqual([]);
    expect(linesOf(mine, trainingCells(same.training), mine)).toEqual([]);
    const edited = await make({ ...item, timeTo: "10:30", photos: ["x", "b.jpg", "c.jpg"], people: [...item.people, { employeeId: null, code: "002", name: "Người Hai", dob: "", contractor: "TNM" }] } as typeof item, new Map([...images, ["x", image(99)]]));
    const file = trainingCells((await readTrainingFile(buffer(edited), token)).training);
    const found = linesOf(mine, file, mine);
    expect(found.map((line) => line.what)).toEqual(["Đến giờ", "Ảnh 1", "Người dự"]);
    const next = applyTraining({ ...report, trainings: [item] }, "h", trainingFrom(pickCells(mine, file, new Set(found.map((line) => line.key)))), id).trainings;
    expect(next).toMatchObject([{ id: "h", date: "2026-11-13", timeTo: "10:30", photos: ["new:1", "b.jpg", "c.jpg"], captions: { "b.jpg": "Lớp học" }, people: [{ employeeId: "e1", contractor: "" }, { name: "Người Hai", code: "002" }] }]);
    const blank = await readTrainingFile(buffer(await buildTrainingWorkbook(template, { project: { code: "M", name: "M" }, training: null, photos: new Map() })), token);
    expect(trainingCells(blank.training)).toEqual([]);
  });

  it("bản nhớ hỏng hoặc chưa có thì coi như chưa biết gì; lưu lại không sửa thì không có ô nào khác", async () => {
    expect([parseManifest(null), parseManifest("{"), parseManifest('{"version":2}')]).toEqual(Array(3).fill({ version: 1, files: {} }));
    const start = await build.content();
    expect(changedCells(await cellPrint(start), await cellPrint(await change(start, () => {})))).toEqual([]);
  });
  it("file kế hoạch của bản web trước: chỉ lấy cột tháng sau, báo rõ cột tháng này không lấy", async () => {
    const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Ke hoach");
    ws.getRow(3).values = ["Khu vực", "Số người tháng này", "Công việc tháng này", "Số người tháng sau", "Công việc tháng sau", "Ảnh tháng này", "Ảnh tháng sau"];
    ws.getRow(4).values = ["Tầng 1", 4, "- Cũ", 16, "- Treo ty"]; ws.getRow(5).values = ["Mái", 2, "- Chỉ tháng này"];
    const bytes = buffer(new Uint8Array(await wb.xlsx.writeBuffer()));
    expect(await detectFile(bytes)).toEqual({ kind: "content", month: "" });
    const { data, notes } = await readSetFile("content", bytes, "2026-12", token);
    expect(data.plan).toMatchObject([{ area: "Tầng 1", nextWorkers: 16, nextText: "- Treo ty" }]);
    expect(notes).toEqual([expect.stringContaining('2 công việc ở cột "tháng này" không lấy')]);
  });
  it("nhiều ảnh trong một ô nằm cạnh nhau, không đè lên nhau, đọc lại đúng thứ tự", async () => {
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buffer(await build.content()));
    const at = wb.getWorksheet("Ke hoach")!.getImages().filter((item) => item.range.tl.nativeCol === 3 && item.range.tl.nativeRow === 3).map((item) => item.range as unknown as { tl: ExcelJS.Anchor; ext: { width: number } });
    expect(at.length).toBe(2);
    expect(at[1]!.tl.nativeColOff).toBeGreaterThanOrEqual(at[0]!.tl.nativeColOff + at[0]!.ext.width * 9525);
  });
  it("nhận loại file theo cấu trúc bên trong, không theo tên; bảng khác thì không nhận", async () => {
    const training = { ...newTraining("h", "2026-12-05"), topic: "An toàn" };
    const check: ToolCheck = { id: "c", date: "2026-12-10", checkedBy: "A", rows: [], updatedAt: "" };
    expect(await detectFile(await build.manpower())).toEqual({ kind: "manpower", month: "2026-12" });
    expect(await detectFile(await build.equipment())).toEqual({ kind: "equipment", month: "2026-12" });
    expect(await detectFile(await build.battery())).toEqual({ kind: "battery", month: "" });
    expect(await detectFile(await build.content())).toEqual({ kind: "content", month: "" });
    expect(await detectFile(await buildToolCheckWorkbook(check, { code: "M", name: "M" }, images))).toEqual({ kind: "tools", month: "" });
    expect(await detectFile(await buildTrainingWorkbook(buffer(new Uint8Array(readFileSync("public/templates/bao-cao-thang/BC-04-F07.xlsx"))), { project: { code: "M", name: "M" }, training, photos: images }))).toEqual({ kind: "training", month: "" });
    const other = new ExcelJS.Workbook(); other.addWorksheet("Bảng").getCell("A1").value = "Danh sách mua hàng";
    expect(await detectFile(new Uint8Array(await other.xlsx.writeBuffer()))).toBeNull();
  });
  it("xe nâng: sheet bị đổi tên vẫn đọc đúng tháng theo dòng tiêu đề", async () => {
    const renamed = await change(await build.equipment(), (wb) => wb.worksheets.forEach((ws, index) => { ws.name = `Bang ${index + 1}`; }));
    expect(lines("equipment", web, await read("equipment", renamed))).toEqual([]);
  });
  it("hai file cùng một phần thì hỏi, nhớ lựa chọn, có gì mới thì hỏi lại", () => {
    const own = { name: "Tool check.xlsx", own: true, hash: "1" }, mine = { name: "phieu.xlsx", own: false, hash: "2" }, more = { name: "phieu 2.xlsx", own: false, hash: "3" };
    expect(choosePart([mine], undefined, undefined)).toEqual({ use: "phieu.xlsx", ask: false });
    expect(choosePart([own, mine], undefined, undefined)).toEqual({ use: null, ask: true });
    expect(choosePart([own, mine], undefined, "phieu.xlsx")).toEqual({ use: "phieu.xlsx", ask: false });
    const before = { use: "phieu.xlsx", hashes: { "phieu.xlsx": "2" } };
    expect(choosePart([own, { ...mine, hash: "9" }], before, undefined)).toEqual({ use: "phieu.xlsx", ask: false });
    expect(choosePart([own, mine, more], before, undefined).ask).toBe(true);
    expect(choosePart([own, { ...mine, hash: "9" }], { use: own.name, hashes: { "phieu.xlsx": "2" } }, undefined).ask).toBe(true);
    expect(choosePart([own, more], before, undefined).ask).toBe(true);
    // Buổi học của tháng khác: hỏi lấy hay không, chọn "Không lấy" thì lần sau không hỏi lại
    const none = { name: NO_FILE, own: true, hash: "" };
    expect(choosePart([mine, none], undefined, undefined).ask).toBe(true);
    expect(choosePart([mine, none], { use: NO_FILE, hashes: { "phieu.xlsx": "2" } }, undefined)).toEqual({ use: NO_FILE, ask: false });
  });
});
