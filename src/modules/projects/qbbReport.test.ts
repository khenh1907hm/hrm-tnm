import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { emptyProfile, emptyReport, newTraining, olderTools, parseProfile, parseReport, partsMissing, qbbWarnings, similarTool, splitTools, takePrevious, unconfirmedNew, type MonthlyProfile, type MonthlyReport } from "./monthlyReport";
import { buildQbbDeck, type QbbInput } from "./qbbDeck";
import { actualOnDay, blankDays, machinePercent, machineRatio, planInMonth, planOnDay, qbbInfo, requirementGroups, staffMonths, sumOf, timeText } from "./qbbReport";
import { QBB } from "./reportTemplates";
import type { ToolCheck } from "./toolCheck";

let n = 0;
const id = () => `id${++n}`;
const project = { name: "QBB ASIA FACTORY", customerName: "QBB", address: "Đồng Nai", plannedStart: "2026-09-01", plannedEnd: "2027-04-30" };
const check = (date: string, serials: string[]): ToolCheck => ({ id: date, date, checkedBy: "A", updatedAt: "", rows: serials.map((serial) => ({ serial, subcon: "TNM", typeName: "", items: ["outlook"], photos: {}, result: "OK", note: "" })) });

async function deck(profile: MonthlyProfile, report: MonthlyReport, more: Partial<QbbInput> = {}) {
  const zip = await JSZip.loadAsync(await buildQbbDeck({ template: QBB, project, profile, report, chartNext: null, orgChart: null, toolChecks: [], images: new Map(), logos: { left: null, right: null }, ...more }));
  const names = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).sort((a, b) => Number(/\d+/.exec(a)![0]) - Number(/\d+/.exec(b)![0]));
  return Promise.all(names.map(async (name) => (await zip.file(name)!.async("string")).replace(/<\/a:p>/g, "\n").replace(/<[^>]+>/g, "")));
}

describe("dữ liệu Mẫu QBB", () => {
  it("báo cáo, thông tin dự án lưu trước khi có mẫu này vẫn đọc được", () => {
    const oldProfile = { ...emptyProfile(project), qbb: undefined };
    const oldReport = { ...emptyReport("2026-11", id), qbb: undefined };
    expect(parseProfile(oldProfile, project).qbb.staff.roles).toHaveLength(4);
    expect(parseReport(oldReport, "2026-11", id).qbb.requirements).toHaveLength(14);
  });
  it("báo cáo cũ chỉ có một ảnh BGĐ thì ảnh đó vẫn còn", () => {
    const old = { ...emptyReport("2026-11", id) }, { visitPhotos, ...qbb } = old.qbb;
    expect(visitPhotos).toEqual([]);
    expect(parseReport({ ...old, qbb: { ...qbb, visitPhoto: "a.jpg" } }, "2026-11", id).qbb.visitPhotos).toEqual(["a.jpg"]);
    expect(parseReport({ ...old, qbb: { ...qbb, visitPhotos: ["a", "b", ""] } }, "2026-11", id).qbb.visitPhotos).toEqual(["a", "b"]);
  });
  it("thiết bị đổi tên: nhắc xác nhận, gợi ý tên cũ gần giống", () => {
    const checks = [check("2026-11-04", ["Máy khoan pin 01", "Box điện 2"]), check("2026-12-03", ["KHOAN PIN-1", "BOX ĐIỆN-1", "Cưa kiếm", "Box điện 2"])];
    expect(unconfirmedNew(checks, "2026-12", { "cưa kiếm": "new" })).toEqual(["KHOAN PIN-1", "BOX ĐIỆN-1"]);
    const older = olderTools(checks, "2026-12");
    expect(older).toEqual(["Máy khoan pin 01", "Box điện 2"]);
    expect(["KHOAN PIN-1", "BOX ĐIỆN-1", "Cưa kiếm", "ĐÈN PIN-1", "MÁY MÀI PIN-1", "KHOAN BÊ TÔNG PIN-1"].map((name) => similarTool(name, older))).toEqual(["Máy khoan pin 01", "Box điện 2", null, null, null, null]);
  });
  it("nhắc phần còn thiếu trước khi xuất", () => {
    const profile = emptyProfile(project), report = emptyReport("2026-12", id), more = { orgChart: true, tools: 2, unconfirmed: 1 };
    profile.qbb.staff.roles[0]!.plan = 1; profile.qbb.staff.roles[3]!.plan = 5; profile.qbb.staff.roles[3]!.actual = { "2026-12": 0 };
    const text = qbbWarnings(report, profile, more).join("\n");
    for (const part of ["số thực tế tháng 12 của Chỉ huy trưởng", "14/14 dòng chưa có % thực tế tháng 12", "% kế hoạch tháng 1", "chưa có kế hoạch tháng 1", "BGĐ đi check: chưa có ảnh", "1 thiết bị đang tính là mới", "chưa nhập số máy", "Huấn luyện: chưa có buổi nào"]) expect(text).toContain(part);
    expect(text).not.toContain("Sơ đồ tổ chức");
    expect(partsMissing(report, profile).staff).toEqual(["2 vị trí chưa có số người", "1 vị trí chưa có số thực tế tháng 12"]);
  });
  it("lưu rồi đọc lại giữ nguyên mọi ô, kể cả cột thêm của bảng thiết bị pin", () => {
    const profile = emptyProfile(project), report = emptyReport("2026-11", id);
    profile.qbb.staff.roles[0] = { id: "x", name: "CHT", plan: 0, months: { "2027-01": 3 }, actual: { "2026-11": 1 } };
    profile.qbb.mainImage = "a.jpg";
    report.qbb.staffDays = { x: { plan: { "6": 2 }, actualCount: 0, actual: { "31": 5 } } };
    report.qbb.requirements[0]!.actual = 72.5;
    report.qbb.toolGroup = { a1: "old" };
    report.battery = [{ id: "m", name: "Máy", electric: 1, battery: 2, percent: null, type: "T", unit: "Cái", strict: true, contractor: "B", remark: "r" }];
    expect(parseProfile(JSON.parse(JSON.stringify(profile)), project)).toEqual(profile);
    expect(parseReport(JSON.parse(JSON.stringify(report)), "2026-11", id)).toEqual(report);
  });
  it("nhập một số ra cả hàng, tháng và ngày sửa riêng thì giữ số riêng", () => {
    const role = { id: "x", name: "", plan: 3, months: { "2026-12": 8 }, actual: {} };
    expect([planInMonth(role, "2026-11"), planInMonth(role, "2026-12")]).toEqual([3, 8]);
    const staff = { from: "", to: "", roles: [role] };
    const off = blankDays(staff, project, "2026-12", { month: "2026-12", issuedOn: "", rev: "", areas: [], holidays: [{ from: 24, to: 25, note: "" }] });
    const days = { plan: { "6": 2 }, actualCount: 7, actual: { "8": 0 } };
    expect([1, 6, 13, 24].map((day) => planOnDay(role, days, "2026-12", day, off))).toEqual([8, 2, null, null]);
    expect([7, 8, 13].map((day) => actualOnDay(days, day, off))).toEqual([7, 0, null]);
    expect(blankDays(staff, project, "2027-06", null).size).toBe(30);
    expect([sumOf([1, null, 0]), sumOf([null])]).toEqual([1, null]);
  });
  it("các tháng của công trình qua năm mới, tối đa 36, ngày dự án trống vẫn có một tháng", () => {
    expect(staffMonths({ from: "", to: "", roles: [] }, project, "2026-12")).toEqual(["2026-09", "2026-10", "2026-11", "2026-12", "2027-01", "2027-02", "2027-03", "2027-04"]);
    expect(staffMonths({ from: "2020-01", to: "2030-01", roles: [] }, project, "2026-12")).toHaveLength(36);
    expect(staffMonths({ from: "", to: "", roles: [] }, { plannedStart: "", plannedEnd: "" }, "2026-12")).toEqual(["2026-12"]);
  });
  it("tỷ lệ pin tính từ số máy, gõ riêng thì lấy số gõ", () => {
    expect([machinePercent({ electric: 1, battery: 2, percent: null }), machinePercent({ electric: 1, battery: 2, percent: 50 }), machinePercent({ electric: 0, battery: 0, percent: null })]).toEqual([66.67, 50, null]);
    expect(machineRatio([{ electric: 1, battery: 0, percent: null }, { electric: 0, battery: 9, percent: null }])).toBe(90);
  });
  it("thiết bị mới là lần đầu được đo, người lập đổi nhóm được", () => {
    const checks = [check("2026-10-03", ["A1"]), check("2026-11-04", ["a1 ", "B1", "B2"])];
    const serials = (own: Record<string, "old" | "new">) => { const split = splitTools(checks, "2026-11", own); return [split.old, split.new].map((list) => list.map((item) => item.row.serial.trim())); };
    expect(serials({})).toEqual([["a1"], ["B1", "B2"]]);
    expect(serials({ b2: "old" })).toEqual([["a1", "B2"], ["B1"]]);
  });
  it("lấy bảng yêu cầu tháng trước chỉ khi bấm nút, không lấy % thực tế", () => {
    const previous = emptyReport("2026-10", id), report = emptyReport("2026-11", id);
    Object.assign(previous.qbb.requirements[0]!, { name: "Riêng", actual: 90, next: 95 });
    const taken = takePrevious(report, previous, id);
    expect(taken.parts).toContain("bảng đáp ứng yêu cầu");
    expect(taken.report.qbb.requirements[0]).toMatchObject({ name: "Riêng", actual: null, next: 95 });
  });
  it("thông tin để trống thì lấy của dự án", () => {
    expect(qbbInfo(emptyProfile(project).qbb, project)).toEqual({ customerName: "QBB", projectName: "QBB ASIA FACTORY", location: "Đồng Nai", schedule: "01.Sep.2026 ~ 30.Apr.2027" });
    expect(timeText("08:30")).toBe("8h30");
    expect(requirementGroups(emptyReport("2026-11", id).qbb.requirements)).toHaveLength(13);
  });
});

describe("file Mẫu QBB", () => {
  it("chưa nhập gì vẫn đủ các trang", async () => {
    const slides = await deck(emptyProfile(project), emptyReport("2026-12", id));
    expect(slides).toHaveLength(14);
    expect(slides[1]).toContain("Tiến độ tháng 01");
    expect(slides[1]).toContain("hoạt động trong tháng 12.2026");
  });
  it("mỗi khu vực một trang kế hoạch, tiêu đề giống file gốc, không ghi (TT)", async () => {
    const report = emptyReport("2026-11", id);
    report.planNext = ["Tầng 1", "Tầng mái"].map((area) => ({ id: id(), area, workers: 3, text: "Kéo dây", photos: [] }));
    const slides = await deck(emptyProfile(project), report);
    expect(slides.filter((slide) => slide.includes("4. Tiến độ trong tháng 12:"))).toHaveLength(2);
    expect(slides.join("")).not.toContain("(TT)");
  });
  it("danh sách dài sang trang và không mất dòng nào", async () => {
    const profile = emptyProfile(project), report = emptyReport("2026-11", id);
    profile.scope = Array.from({ length: 30 }, (_, index) => `Mục-${index}-${"x".repeat(index % 4 ? 5 : 200)}.`);
    profile.qbb.staff.roles = Array.from({ length: 12 }, (_, index) => ({ id: `r${index}`, name: `Vị-trí-${index}.`, plan: 1, months: {}, actual: {} }));
    report.qbb.requirements = Array.from({ length: 60 }, (_, index) => ({ id: id(), name: `Yêu-cầu-${index}.`, timing: "", sub: "", joined: false, target: 100, actual: 50, next: 100, remark: "" }));
    report.battery = Array.from({ length: 40 }, (_, index) => ({ id: id(), name: `Máy-${index}.`, electric: 1, battery: 1, percent: null }));
    report.trainings = [{ ...newTraining(id(), "2026-11-10"), people: Array.from({ length: 70 }, (_, index) => ({ employeeId: null, code: "", name: `Người-${index}.`, dob: "", contractor: "" })) }];
    const tools = Array.from({ length: 53 }, (_, index) => `TB-${index}.`);
    const text = (await deck(profile, report, { toolChecks: [check("2026-10-01", tools.slice(0, 30)), check("2026-11-02", tools)] })).join("\n");
    const once = (word: string) => expect(text.split(word).length - 1, word).toBe(1);
    profile.scope.forEach((_, index) => once(`Mục-${index}-`));
    report.qbb.requirements.forEach((row) => once(row.name));
    report.battery.forEach((row) => once(row.name));
    report.trainings[0]!.people.forEach((person) => once(person.name));
    tools.forEach(once);
    profile.qbb.staff.roles.forEach((role) => expect(text.split(role.name).length - 1).toBe(2));
    expect(text.split("Hành động tiếp theo").length - 1).toBe(1);
  });
});
