import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { buildEquipmentWorkbook, buildBatteryWorkbook } from "./monthlyFolderWorkbooks";
import { emptyProfile, emptyReport, type MonthlyProfile, type MonthlyReport } from "./monthlyReport";
import { applyPart, buildPartWorkbook, readPartFile, type ExcelPart, type PartData, type PartSource } from "./partExcel";

const M = "2026-11";
let no = 0;
const id = () => `n${(no += 1)}`;
const project = { name: "QBB ASIA", customerName: "QBB" };
const token = async (photo: { buffer: ArrayBuffer }) => `new:${photo.buffer.byteLength}`;
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64");
const buf = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
function start(): { profile: MonthlyProfile; report: MonthlyReport } { return { profile: emptyProfile(project), report: emptyReport(M, id) }; }
const source = (now: ReturnType<typeof start>, extra: Partial<PartSource> = {}): PartSource => ({ ...now, staffMonths: ["2026-09", "2026-10", "2026-11", "2026-12"], tools: [], qbb: true, ...extra });
const read = async (part: ExcelPart, bytes: Uint8Array) => (await readPartFile(part, buf(bytes), M, token));
const roundTrip = async (part: Exclude<ExcelPart, "equipment">, now: ReturnType<typeof start>, extra: Partial<PartSource> = {}) => { const file = await read(part, await buildPartWorkbook(part, source(now, extra))); expect(file.month).toBe(M); return applyPart(file.data, now, id); };
/** File tự làm: các ô theo dòng. */
async function sheet(rows: unknown[][], after?: (ws: ExcelJS.Worksheet, wb: ExcelJS.Workbook) => void) {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("Sheet1");
  rows.forEach((row, index) => { ws.getRow(index + 1).values = row as ExcelJS.CellValue[]; });
  after?.(ws, wb);
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
async function reopen(bytes: Uint8Array, change: (wb: ExcelJS.Workbook) => void) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf(bytes)); change(wb); return new Uint8Array(await wb.xlsx.writeBuffer()); }
const rowsOf = <P extends PartData["part"]>(data: PartData, part: P) => { if (data.part !== part) throw new Error("sai phần"); return data as Extract<PartData, { part: P }>; };

describe("nhập Excel từng mục báo cáo tháng", () => {
  it("đáp ứng yêu cầu: tải ra rồi nhập lại y nguyên, giữ dòng phụ gộp ô", async () => {
    const now = start();
    now.report.qbb.requirements = now.report.qbb.requirements.map((row, index) => ({ ...row, actual: index === 8 ? 81.25 : 100, next: 90, remark: index ? "" : "Ghi chú" }));
    expect((await roundTrip("requirements", now)).report.qbb.requirements).toEqual(now.report.qbb.requirements);
  });

  it("đáp ứng yêu cầu: bảng chép từ PowerPoint, % kiểu Excel, dòng tổng, đổi thứ tự cột", async () => {
    const bytes = await sheet([["Báo cáo"], ["Stt", "Yêu cầu", "Thời điểm", null, "Chỉ tiêu", "Tháng 11\n(thực tế)", "Tháng 12\n(kế hoạch)", "Remark"],
      [1, "Tổng vệ sinh công trường", "Hàng tháng", null, 1, 0.5, "100%", "x"], [2, "Dùng máy pin", "Đến cuối", "Hiện hữu", 1, 0.95, "—", null], [null, null, null, "Khu mới", 0.81, null, "81 %", null], ["Tổng"]],
    (ws) => { ws.mergeCells("C2:D2"); ws.mergeCells("C3:D3"); ws.mergeCells("A4:A5"); ws.mergeCells("B4:B5"); ws.mergeCells("C4:C5"); });
    expect(rowsOf((await read("requirements", bytes)).data, "requirements").rows).toEqual([
      { name: "Tổng vệ sinh công trường", timing: "Hàng tháng", sub: "", joined: false, target: 100, actual: 50, next: 100, remark: "x" },
      { name: "Dùng máy pin", timing: "Đến cuối", sub: "Hiện hữu", joined: false, target: 100, actual: 95, next: null, remark: "" },
      { name: "", timing: "", sub: "Khu mới", joined: true, target: 81, actual: null, next: 81, remark: "" },
    ]);
    const moved = await sheet([["Remark", "Chỉ tiêu (%)", "Yêu cầu"], ["a", 1, "Việc A"], ["b", 80, "Việc B"]]);
    expect(rowsOf((await read("requirements", moved)).data, "requirements").rows.map((row) => [row.name, row.target, row.remark])).toEqual([["Việc A", 1, "a"], ["Việc B", 80, "b"]]);
  });

  it("ô sai thì báo đúng địa chỉ ô, nhầm file thì báo thiếu cột", async () => {
    await expect(read("requirements", await sheet([["Yêu cầu", "Chỉ tiêu"], ["A", 120]]))).rejects.toThrow("ô B2");
    await expect(read("requirements", await sheet([["Yêu cầu", "Chỉ tiêu"], ["A", "nhiều"]]))).rejects.toThrow('"nhiều"');
    await expect(read("battery", await sheet([["Máy", "Dùng điện", "Dùng pin"], ["Khoan", 1.5, 2]]))).rejects.toThrow("số nguyên");
    for (const part of ["requirements", "battery", "plan", "progress", "staff", "toolGroups", "profile"] as const) await expect(read(part, await sheet([["Tên", "Tuổi"], ["An", 20]])), part).rejects.toThrow("Tải file Excel");
    await expect(readPartFile("battery", new TextEncoder().encode("abc").buffer as ArrayBuffer, M, token)).rejects.toThrow("Không mở được file");
    await expect(read("battery", await sheet([["Máy", "Dùng điện", "Dùng pin"]]))).rejects.toThrow("chưa có dòng nào");
  });

  it("thiết bị pin: mẫu QBB, mẫu công ty và bảng hai dòng tiêu đề của PowerPoint", async () => {
    const now = start();
    now.report.battery = [{ id: "a", name: "Máy khoan", electric: 2, battery: 8, percent: null, type: "GSB", unit: "Cái", strict: true, contractor: "TNM", remark: "ok" }, { id: "b", name: "Máy cắt", electric: 0, battery: 0, percent: 81.5 }];
    expect((await roundTrip("battery", now)).report.battery).toEqual([now.report.battery[0], { ...now.report.battery[1], strict: false }]);

    const company = await read("battery", await buildBatteryWorkbook(now.report, { name: "QBB", pmName: "" }, "2026-11-30"));
    expect(applyPart(company.data, now, id).report.battery).toEqual(now.report.battery);

    const slide = await sheet([["NO.", "MACHINE/ TOOL\n(Máy, Tbị thi công)", "Type\nMã hiệu", "Unit\nĐơn vị", "Equipment for strictly control\nThiết bị cần kiểm soát nghiêm ngặt", null, "Nov-26", null, null, null, null, "Nhà thầu", "REMARKS\nGhi chú"],
      [null, null, null, null, "YES", "NO", "Q'TY\nSố lượng", "Q'TY\nSố lượng\ndùng điện", "Q'TY\nSố lượng\ndùng pin", "Plan\ndùng điện", "Plan\ndùng pin"],
      [1, "Máy khoan", "GSB", "Máy", "O", null, 10, 2, 8, "20%", "80%", "TNM", "ok"], [2, "Máy cắt", null, "Máy", null, "O", 4, 1, 3, "10%", "90%"], ["Tỉ lệ", null, null, null, null, null, 14, 3, 11]],
    (ws) => { for (const range of ["A1:A2", "B1:B2", "C1:C2", "D1:D2", "E1:F1", "G1:K1", "L1:L2", "M1:M2", "A5:F5"]) ws.mergeCells(range); });
    const rows = rowsOf((await read("battery", slide)).data, "battery").rows;
    expect(rows).toMatchObject([{ name: "Máy khoan", electric: 2, battery: 8, percent: null, strict: true, type: "GSB", remark: "ok" }, { name: "Máy cắt", electric: 1, battery: 3, percent: 90, strict: false }]);
  });

  it("file thiết bị pin tải ra có cùng khung cột với trang 8, đổi số lượng thì tỷ lệ cũ không bị giữ", async () => {
    const now = start();
    now.report.battery = [{ id: "a", name: "Đèn chiếu sáng tạm", electric: 0, battery: 9, percent: null }, { id: "b", name: "Máy hàn điện", electric: 1, battery: 0, percent: null }, { id: "c", name: "Máy khoan", electric: 1, battery: 2, percent: null }];
    expect((await roundTrip("battery", now)).report.battery).toEqual(now.report.battery.map((row) => ({ ...row, strict: false })));
    const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf(await buildPartWorkbook("battery", source(now))));
    const ws = wb.worksheets[0]!, line = (row: number) => Array.from({ length: 13 }, (_, index) => { const cell = ws.getCell(row, index + 1); return cell.isMerged && cell.master.address !== cell.address ? "" : cell.text.split("\n").at(-1); });
    expect(line(4)).toEqual(["NO.", "(Máy, Tbị thi công)", "Mã hiệu", "Đơn vị", "Thiết bị cần kiểm soát nghiêm ngặt", "", "Nov-26", "", "", "", "", "Nhà thầu", "Ghi chú"]);
    expect(line(5).slice(4, 11)).toEqual(["YES", "NO", "Số lượng", "dùng điện", "dùng pin", "dùng điện", "dùng pin"]);
    expect(line(17).slice(6, 13)).toEqual(["13", "2", "11", "0.1538", "0.8462", "", "Đạt"]);
  });

  it("kế hoạch, tiến độ: lấy ảnh đúng dòng, không có ảnh thì giữ ảnh cũ, IWP để trống thì giữ", async () => {
    const now = start();
    now.report.planNext = [{ id: "a", area: "Tầng 1", workers: 5, text: "Kéo dây\nLắp máng", photos: ["cu.jpg"] }, { id: "b", area: "Mái", workers: 0, text: "Đi ống", photos: [] }];
    now.report.iwp = { needed: true, note: "Có nâng", photos: ["iwp.jpg"] };
    expect((await roundTrip("plan", now, { qbb: false })).report).toMatchObject({ planNext: now.report.planNext, iwp: now.report.iwp });
    const bytes = await reopen(await buildPartWorkbook("plan", source(now)), (wb) => { const ws = wb.getWorksheet("Ke hoach")!; ws.addImage(wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: "png" }), { tl: { col: 3, row: 5 }, ext: { width: 80, height: 60 } }); });
    expect(applyPart((await read("plan", bytes)).data, now, id).report.planNext.map((row) => row.photos)).toEqual([["cu.jpg"], [`new:${PNG.byteLength}`]]);
    now.report.progress = [{ id: "p", area: "Tầng 1", text: "Đã kéo dây", photos: ["x.jpg"] }];
    const file = await buildPartWorkbook("progress", source(now));
    expect(applyPart((await read("progress", file)).data, now, id).report.progress).toEqual(now.report.progress);
    // Nhầm file tiến độ vào kế hoạch thì không nhận
    await expect(read("plan", file)).rejects.toThrow("Không thấy bảng");
  });

  it("xe nâng, giàn giáo: file web xuất nhập lại y nguyên", async () => {
    const now = start();
    now.report.equipment = now.report.equipment.map((row, index) => ({ ...row, count: index + 1, days: index ? {} : { 3: 9 }, nextCount: index + 5, remark: index ? "" : "Thuê" }));
    expect(applyPart((await read("equipment", await buildEquipmentWorkbook(now.report))).data, now, id).report.equipment).toEqual(now.report.equipment);
  });

  it("thông tin bìa: ngày giờ kiểu Excel, ô trống giữ nguyên, ảnh vào đúng chỗ", async () => {
    const now = start();
    now.profile = { ...now.profile, scope: ["Điện", "BMS"], qbb: { ...now.profile.qbb, customerName: "QBB", mainImage: "cu.jpg" } };
    now.report.qbb.meeting = { date: "2026-12-05", from: "08:30", to: "" };
    const same = await roundTrip("profile", now);
    expect(same).toEqual(now);
    const bytes = await reopen(await buildPartWorkbook("profile", source(now)), (wb) => {
      const ws = wb.worksheets[0]!;
      ws.eachRow((row) => { const label = String(row.getCell(1).value); if (label === "Ngày họp") row.getCell(2).value = new Date(Date.UTC(2026, 11, 9)); if (label === "Đến giờ") row.getCell(2).value = "10h"; if (label === "Location") row.getCell(2).value = "Bình Dương"; if (label === "Customer name") row.getCell(2).value = null;
        if (label === "Ảnh Product") ws.addImage(wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: "png" }), { tl: { col: 1, row: row.number - 1 }, ext: { width: 50, height: 50 } }); });
    });
    const next = applyPart((await read("profile", bytes)).data, now, id);
    expect(next.report.qbb.meeting).toEqual({ date: "2026-12-09", from: "08:30", to: "10:00" });
    expect(next.profile.qbb).toMatchObject({ location: "Bình Dương", customerName: "QBB", mainImage: "cu.jpg", productImage: `new:${PNG.byteLength}` });
    await expect(read("profile", await sheet([["Ngày họp", "31/02/2026"]]))).rejects.toThrow("không phải ngày");
  });

  it("nhân sự: tải ra nhập lại y nguyên, giữ số riêng của tháng, của ngày", async () => {
    const now = start(), [first, second] = now.profile.qbb.staff.roles;
    Object.assign(first!, { plan: 1, months: { "2026-10": 3, "2027-05": 7 }, actual: { "2026-10": 2 } });
    Object.assign(second!, { plan: null, months: { "2026-12": 0 } });
    now.report.qbb.staffDays = { [first!.id]: { plan: { 5: 0 }, actualCount: 4, actual: { 7: 6 } } };
    const next = await roundTrip("staff", now);
    expect(next.profile.qbb.staff).toEqual({ from: "2026-09", to: "2026-12", roles: now.profile.qbb.staff.roles });
    expect(next.report.qbb.staffDays[first!.id]).toEqual(now.report.qbb.staffDays[first!.id]);
  });

  it("nhân sự: bảng tự làm, tiêu đề tháng là ngày của Excel, bảng PowerPoint theo ngày", async () => {
    const now = start();
    const monthly = await sheet([["Vị trí", "Loại", new Date(Date.UTC(2026, 10, 1)), new Date(Date.UTC(2026, 11, 1))], ["Công nhân", "Kế hoạch", 20, 30], [null, "Thực tế", 18, 25], ["Bảo vệ", "Kế hoạch", 2, 2], ["Bảo vệ", "Thực tế", 1, null], ["Tổng nhân công", "Kế hoạch", 22, 32], [null, "Thực tế", 19, 25]]);
    const file = await read("staff", monthly), next = applyPart(file.data, now, id);
    expect(file.notes.join()).toContain("Bỏ 1 ô thực tế");
    expect(next.profile.qbb.staff.roles).toMatchObject([{ id: "role4", name: "Công nhân", plan: null, months: { "2026-11": 20, "2026-12": 30 }, actual: { "2026-11": 18 } }, { name: "Bảo vệ", months: { "2026-11": 2, "2026-12": 2 }, actual: { "2026-11": 1 } }]);

    const days = Array.from({ length: 31 }, (_, index) => index + 1);
    const daily = (title: string) => sheet([["Item", null, title], [null, null, ...days], ["Công nhân", "Kế hoạch", ...days.map(() => 5)], [null, "Thực tế", ...days.map((day) => (day < 10 ? 4 : null))], ["Tổng nhân công", "Kế hoạch", ...days]], (ws) => { ws.mergeCells("A1:B2"); ws.mergeCells("C1:AG1"); ws.mergeCells("A3:A4"); });
    const data = rowsOf((await read("staff", await daily("Dec-26"))).data, "staff").staff;
    expect(data.byMonth).toBeNull();
    expect(data.byDay).toHaveLength(1);
    expect(data.byDay![0]).toMatchObject({ name: "Công nhân", days: { 1: 5, 31: 5 }, actual: { 9: 4 } });
    expect(applyPart({ part: "staff", staff: data }, now, id).profile.qbb.staff.roles).toHaveLength(4);
    await expect(read("staff", await daily("Nov-26"))).rejects.toThrow("tháng 11/2026");
  });

  it("ảnh BGĐ lấy hết ảnh theo thứ tự; nhóm thiết bị; file của tháng khác ghi rõ tháng", async () => {
    const now = start();
    const photo = await sheet([["Ảnh"]], (ws, wb) => { ws.addImage(wb.addImage({ buffer: PNG as unknown as ExcelJS.Buffer, extension: "png" }), "A2:B5"); ws.addImage(wb.addImage({ buffer: Buffer.concat([PNG, Buffer.alloc(50)]) as unknown as ExcelJS.Buffer, extension: "png" }), "D2:F5"); });
    const file = await read("visit", photo);
    expect(applyPart(file.data, now, id).report.qbb.visitPhotos).toEqual([`new:${PNG.byteLength}`, `new:${PNG.byteLength + 50}`]);
    expect([file.summary, file.notes]).toEqual(["2 ảnh", []]);
    await expect(read("visit", await buildPartWorkbook("visit", source(now)))).rejects.toThrow("không có ảnh");
    const next = await roundTrip("toolGroups", now, { tools: [{ serial: "Máy hàn 1", group: "new" }, { serial: "Máy cắt 2", group: "old" }] });
    expect(next.report.qbb.toolGroup).toEqual({ "máy hàn 1": "new", "máy cắt 2": "old" });
    const other = await buildPartWorkbook("requirements", source({ ...now, report: { ...now.report, month: "2026-10" } }));
    expect((await read("requirements", other)).month).toBe("2026-10");
  });

  it("thiết bị pin: file nhiều sheet thì lấy sheet của tháng báo cáo, người dùng đổi được, ghi rõ nhà thầu khác và tháng lệch", async () => {
    const head = ["NO.", "MACHINE/ TOOL", "Dùng điện", "Dùng pin", "Nhà thầu", new Date(Date.UTC(2026, 9, 1))];
    const wb = new ExcelJS.Workbook();
    const fill = (name: string, rows: unknown[][]) => [head, ...rows].forEach((row, at) => { (wb.getWorksheet(name) ?? wb.addWorksheet(name)).getRow(at + 1).values = row as ExcelJS.CellValue[]; });
    fill("Equipment", [[1, "Máy A", 1, 0, "BME"], [2, "Máy B", 1, 0, "TNM"]]);
    fill("TNM-10", [[1, "Máy cũ", 9, 9, "TNM"]]);
    fill("TNM-11", [[1, "Máy khoan", 1, 3, "TNM"]]);
    const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
    const file = await read("battery", bytes);
    expect(rowsOf(file.data, "battery").rows).toMatchObject([{ name: "Máy khoan", electric: 1, battery: 3 }]);
    expect(file.notes.join(" ")).toContain("Lấy sheet TNM-11");
    expect(file.notes.join(" ")).toContain("Bảng ghi tháng 10/2026");
    const asked: [readonly string[], number][] = [];
    const other = await readPartFile("battery", buf(bytes), M, token, async (sheets, best) => { asked.push([sheets, best]); return 0; });
    expect(asked).toEqual([[["Equipment (2 thiết bị)", "TNM-10 (1 thiết bị)", "TNM-11 (1 thiết bị)"], 2]]);
    expect(rowsOf(other.data, "battery").rows).toHaveLength(2);
    expect(other.notes.join(" ")).toContain("nhà thầu BME");
    await expect(readPartFile("battery", buf(bytes), M, token, async () => null)).rejects.toThrow("chưa chọn sheet");
  });
});
