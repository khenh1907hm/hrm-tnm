import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type { Inspection } from "../inspections/types";
import { newArea, type ManpowerChart } from "./manpowerChart";
import { buildMonthlyDeck, monthlyDeckFileName, type DeckImage } from "./monthlyDeck";
import {
  clockText, planPhotos, overallRatio, emptyProfile, emptyReport, equipmentOn, newToolsIn, newTraining, nextMonth, parseProfile, parseReport, percentText,
  planFromManpower, previousMonth, progressFromManpower, projectPeriod, reportFromPrevious, reportWarnings, partsDone, partsMissing, fillFromManpower, carryReport } from "./monthlyReport";
import type { ToolCheck } from "./toolCheck";

let seq = 0;
const newId = () => `id${++seq}`;
const project = { name: "MEGA BMS", customerName: "Taikisha" };
const chart: ManpowerChart = {
  month: "2026-12", issuedOn: "2026-12-01", rev: "0",
  areas: [
    { ...newArea("a", "Khu vực tầng 1F", 6), days: { "7": 9 }, tasks: [{ id: "t1", name: "Công việc 1 : Lắp máng cáp", from: 1, to: 10 }, { id: "t2", name: "Kéo dây", from: 5, to: 20 }] },
    { ...newArea("b", " ", 2), tasks: [] },
  ],
};
const check = (date: string, serials: string[]): ToolCheck => ({
  id: date, date, checkedBy: "An", updatedAt: date,
  rows: serials.map((serial) => ({ serial, subcon: "TNM", typeName: "Máy khoan", items: ["outlook", "earthing"], photos: { outlook: `p/${serial}.jpg` }, result: "OK", note: "" })),
});
// 1x1 PNG
const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const img: DeckImage = { data: PNG, width: 4, height: 3 };

describe("báo cáo họp tháng", () => {
  it("tháng trước, tháng sau, qua năm", () => {
    expect([previousMonth("2027-01"), nextMonth("2026-12"), previousMonth("2026-12")]).toEqual(["2026-12", "2027-01", "2026-11"]);
  });

  it("bản trống có 3 loại xe nâng / giàn giáo và danh sách thiết bị pin", () => {
    const report = emptyReport("2026-12", newId);
    expect(report.equipment.map((row) => row.kind)).toEqual(["scissorlift", "mobile", "scaffold"]);
    expect(report.battery.length).toBeGreaterThan(0);
    expect(reportWarnings(report, emptyProfile(project)).length).toBeGreaterThan(0);
  });

  it("xe nâng theo ngày: số mặc định, sửa riêng ngày", () => {
    const row = { ...emptyReport("2026-12", newId).equipment[0]!, count: 2, days: { "6": 0 } };
    expect([equipmentOn(row, 5), equipmentOn(row, 6)]).toEqual([2, 0]);
  });

  it("tỷ lệ thiết bị pin", () => {
    expect(percentText(100 / 3)).toBe("33.33%");
    // dòng nào lấy số gõ của dòng đó, không tính từ số máy; Tổng là trung bình các dòng đã nhập
    const report = parseReport({ battery: [{ electric: 0, battery: 0, percent: 90 }, { electric: 1, battery: 4 }, {}] }, "2026-12", newId);
    expect(report.battery.map((row) => row.percent)).toEqual([90, null, null]);
    expect(overallRatio(report)).toBe(90);
    expect(overallRatio({ battery: [100, 95, 95, 95, 95, 95, 95, null].map((percent) => ({ percent })) })).toBe(95.71);
    expect(overallRatio(emptyReport("2026-12", newId))).toBeNull();
  });

  it("đọc dữ liệu lạ an toàn", () => {
    const report = parseReport({ equipment: [{ kind: "bad", count: -3, days: { "40": 2, "3": "5" } }], trainings: [{ photos: ["a", 1, "b", "c", "d", "e"] }], iwp: null }, "2026-12", newId);
    expect(report.equipment[0]).toMatchObject({ count: 0, days: { "3": 5 } });
    expect(report.trainings[0]!.photos).toEqual(["a", "b", "c", "d", "e"]);
    expect(parseProfile(null, project).clientShort).toBe("TVE");
  });

  it("chép tháng trước: giữ danh sách, bỏ số theo ngày, ảnh, tiến độ", () => {
    const prev = { ...emptyReport("2026-11", newId), progress: [{ id: "x", area: "A", text: "t", photos: [] }] };
    prev.equipment[0]!.days = { "3": 1 };
    const next = reportFromPrevious("2026-12", prev, newId);
    expect(next.month).toBe("2026-12");
    expect(next.equipment[0]!.days).toEqual({});
    expect(next.progress).toEqual([]);
  });

  it("chép tháng trước: kế hoạch và số xe nâng dự kiến tháng sau thành của tháng này", () => {
    const prev = { ...emptyReport("2026-11", newId), planNext: [{ id: "n", area: "Kéo cáp", workers: 4, text: "", photos: ["p"] }] };
    prev.equipment[0] = { ...prev.equipment[0]!, count: 1, nextCount: 3 };
    const next = reportFromPrevious("2026-12", prev, newId);
    expect([next.equipment[0]!.count, next.equipment[0]!.nextCount, next.plan.map((item) => item.area), next.planNext]).toEqual([3, null, ["Kéo cáp"], []]);
    // Bỏ cách một tháng vẫn lấy kế hoạch mới nhất
    expect(reportFromPrevious("2027-01", prev, newId).plan.map((item) => item.area)).toEqual(["Kéo cáp"]);
  });

  it("mở tháng mới: lấy lại kế hoạch kèm ảnh, IWP, ghi chú; không lấy huấn luyện, tiến độ, thiết bị mới; không bịa kế hoạch tháng sau", () => {
    const prev = { ...emptyReport("2026-11", newId), plan: [{ id: "n", area: "Kéo cáp", workers: 4, text: "- a", photos: ["p"] }], progress: [{ id: "x", area: "A", text: "t", photos: [] }], iwp: { needed: true, note: "làm IWP", photos: ["i"] } };
    prev.notes = { ...prev.notes, measureNext: "đo tiếp", newEquipment: "2 máy" };
    const next = carryReport("2026-12", prev, { current: null, next: null, carried: null }, newId);
    expect(next.planNext).toEqual([]);
    expect(next.plan).toMatchObject([{ area: "Kéo cáp", workers: 4, text: "- a", photos: ["p"] }]);
    expect([next.iwp, next.notes.measureNext, next.notes.newEquipment, next.progress, next.trainings]).toEqual([prev.iwp, "đo tiếp", "", [], []]);
  });

  it("kế hoạch / tiến độ lấy từ Manpower Chart", () => {
    const plan = planFromManpower(chart, newId);
    expect(plan).toHaveLength(1);
    expect(plan[0]).toMatchObject({ area: "Khu vực tầng 1F", workers: 9, text: "- Lắp máng cáp\n- Kéo dây" });
    expect(progressFromManpower(chart, newId)[0]!.text).toBe("- Đã lắp máng cáp\n- Đã kéo dây");
  });

  it("thiết bị mới: serial lần đầu đo trong tháng", () => {
    const checks = [check("2026-10-05", ["A1", "A2"]), check("2026-11-04", ["a1", "B7"]), check("2026-11-20", ["B7", "C3"])];
    expect(newToolsIn(checks, "2026-11")).toEqual(["B7", "C3"]);
    expect(newToolsIn(checks, "2026-12")).toEqual([]);
  });

  it("trạng thái từng tab và xác nhận", () => {
    const report = emptyReport("2026-11", () => "x");
    expect(partsDone(null, null, false)).toEqual({ profile: false, equipment: false, battery: false, training: false, progress: false, plan: false });
    const profile = { ...emptyProfile({ name: "Mega", customerName: "TVE" }), scope: ["BMS"] };
    const filled = { ...report, equipment: report.equipment.map((row, index) => (index ? row : { ...row, count: 2 })), battery: [{ id: "b", name: "Khoan", electric: 1, battery: 4, percent: null }], trainings: [{ ...newTraining("t", "2026-10-05"), topic: "An toàn điện", attendees: 10 }] };
    expect(partsDone(filled, profile, true)).toEqual({ profile: true, equipment: true, battery: true, training: true, progress: false, plan: false });
    expect(partsDone(filled, profile, false).profile).toBe(false);
    expect(partsMissing(null, null)).toEqual({ profile: [], equipment: [], battery: [], training: [], progress: [], plan: [] });
    const lack = partsMissing({ ...filled, plan: [{ id: "p", area: "Tầng 1", workers: 3, text: "- Kéo dây", photos: [] }] }, profile);
    expect(lack.plan).toEqual(["tháng 11: 1 công việc chưa có ảnh", "tháng 12: chưa có kế hoạch"]);
    expect(lack.battery).toEqual(["1 thiết bị chưa có tỷ lệ pin"]);
    expect(lack.training).toContain("1 buổi chưa có ảnh");
    expect(partsMissing({ ...filled, battery: [{ ...filled.battery[0]!, percent: 100 }] }, profile).battery).toEqual([]);
    expect(report.confirmed).toBeNull();
    expect(parseReport({ confirmed: { by: "PM", at: "2026-11-30T03:00:00Z" } }, "2026-11", () => "x").confirmed).toEqual({ by: "PM", at: "2026-11-30T03:00:00Z" });
    expect(parseReport({ confirmed: { by: "PM" } }, "2026-11", () => "x").confirmed).toBeNull();
  });

  it("xuất PowerPoint đủ các phần", async () => {
    const report = {
      ...emptyReport("2026-12", newId),
      progress: progressFromManpower(chart, newId),
      plan: planFromManpower(chart, newId).map((item) => ({ ...item, photos: ["m/plan.jpg"] })),
      trainings: [{ ...newTraining("tr", "2026-11-10"), topic: "An toàn điện", attendees: 12, photos: ["m/tr.jpg"] }],
      planNext: [{ id: "n", area: "Cẩu tủ MDB", workers: 14, text: "", photos: ["m/plan.jpg", "m/site.jpg"] }],
      iwp: { needed: true, note: "", photos: ["m/plan.jpg", "m/site.jpg"] },
    };
    report.battery[0] = { ...report.battery[0]!, electric: 2, battery: 10, percent: 95 }; report.battery[1] = { ...report.battery[1]!, percent: 100 };
    const inspection = { checkDate: "2026-11-15", reporterName: "Nguyễn Gia Luân", items: [{ beforePhoto: "i/1.jpg", afterPhoto: null }] } as unknown as Inspection;
    const bytes = await buildMonthlyDeck({
      project: { code: "MEGA", name: "MEGA BMS", customerName: "Taikisha", pmName: "Minh", ...projectPeriod({ plannedStart: "2026-10-01", plannedEnd: "2027-04-30", actualStart: null, actualEnd: null }) },
      profile: { ...emptyProfile(project), scope: ["Lắp đặt hệ thống BMS"], sitePlan: "m/site.jpg" },
      report,
      manpower: { chart, actual: { 1: 5, 2: 6 } },
      manpowerNext: { chart: { ...chart, month: "2027-01", holidays: [{ from: 1, to: 3, note: "TẾT" }] }, actual: {} },
      orgChart: img,
      toolChecks: [check("2026-12-04", ["A1", "B2"])],
      // Phiếu ghi ngay trong tháng báo cáo cũng phải lên slide
      inspections: [inspection, { checkDate: "2026-12-14", reporterName: "Sếp", items: [{ problem: "Dây điện để dưới sàn", location: "Tầng 2", beforePhoto: "i/1.jpg", afterPhoto: null }] } as unknown as Inspection],
      images: new Map(["m/plan.jpg", "m/tr.jpg", "m/site.jpg", "i/1.jpg", "p/A1.jpg"].map((path) => [path, img])),
      logos: { left: img, right: null },
      today: "2026-12-03",
    });
    const zip = await JSZip.loadAsync(bytes);
    const slides = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    // bìa, I, II, III.1, III.2, IV, IV.1, IV.2 (tháng sau chưa nhập nên không có), IV.3, IV.4, IV.5, IV.6, IV.7, V + 1 công việc, V.2 + 2 bản vẽ, VI (2 ảnh)
    expect(slides).toHaveLength(20);
    const all = (await Promise.all(slides.map((name) => zip.file(name)!.async("string")))).join("\n");
    for (const text of ["TỔNG QUAN DỰ ÁN", "SƠ ĐỒ TỔ CHỨC", "III.1. KẾ HOẠCH NHÂN SỰ THÁNG 12", "III.2. KẾ HOẠCH NHÂN SỰ THÁNG 01", "IV.5", "95%", "97.5% (Đạt)", "V.2. KẾ HOẠCH CÔNG VIỆC THÁNG 01 (TT)", "LẬP IWP THÁNG 12 &amp; 01", "Nguyễn Gia Luân", "TẾT", "Dây điện để dưới sàn", "bắt đầu từ: 10/2026 dự kiến đến 4/2027"]) expect(all).toContain(text);
    // Mẫu không có phần Tiến độ: chỉ có khi bật
    expect(all).not.toContain("TIẾN ĐỘ CÔNG VIỆC");
    expect(Object.keys(zip.files).some((name) => name.startsWith("ppt/charts/"))).toBe(true);
    expect(monthlyDeckFileName("2026-12", "MEGA", "x")).toBe("20261201 - MEGA - Báo cáo họp tháng Thiên Nhật Minh (T 12)");
  });
});

describe("chỉ báo cáo đúng một tháng", () => {
  const deckText = async (report: ReturnType<typeof emptyReport>, extra: Partial<Parameters<typeof buildMonthlyDeck>[0]> = {}) => {
    const zip = await JSZip.loadAsync(await buildMonthlyDeck({ project: { code: "M", name: "M", customerName: "T", pmName: "", start: "", end: "" }, profile: emptyProfile(project), report, manpower: { chart, actual: {} }, orgChart: null, toolChecks: [], inspections: [], images: new Map([["tien-do.jpg", img]]), logos: { left: null, right: null }, today: "2026-12-03", ...extra }));
    const names = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name));
    return (await Promise.all(names.map((name) => zip.file(name)!.async("string")))).join("\n");
  };
  it("chưa nhập kế hoạch tháng sau, có số liệu tháng trước: file không nhắc tới hai tháng đó", async () => {
    const text = await deckText({ ...emptyReport("2026-12", newId), plan: planFromManpower(chart, newId) }, { toolChecks: [check("2026-11-04", ["CU-THANG-11"])] });
    for (const none of ["THÁNG 01", "&amp; 01", "tháng 01 ", "THÁNG 11", "áng 11/2026", "CU-THANG-11", "81%", "III.2", ">V.2."]) expect(text, none).not.toContain(none);
    expect(text).toContain("LẬP IWP THÁNG 12");
  });
  it("tỷ lệ pin trên tiêu đề là số trung bình, xe nâng tháng sau chỉ có loại đã nhập", async () => {
    const report = emptyReport("2026-12", newId);
    report.battery = report.battery.map((row, index) => ({ ...row, percent: index ? 95 : 100 }));
    report.equipment[0] = { ...report.equipment[0]!, count: 2, nextCount: 7 };
    const text = await deckText(report);
    expect(text).toContain("HÀNG THÁNG (95.71%)");
    expect(text).toContain("hàng tháng 95.71%.");
    expect(text).toContain("sử dụng trong tháng 01");
    expect(text.match(/Danh sách sử dụng Giàn giáo nâng/g)).toHaveLength(1);
  });
  it("công việc chưa có bản vẽ dùng ảnh cùng khu vực ở tab Tiến độ", async () => {
    const plan = planFromManpower(chart, newId), item = plan[0]!;
    const report = { ...emptyReport("2026-12", newId), plan, progress: [{ id: "g", area: ` ${item.area.toUpperCase()} `, text: "", photos: ["tien-do.jpg"] }] };
    expect(planPhotos(report, item)).toEqual(["tien-do.jpg"]);
    expect(planPhotos(report, { ...item, photos: ["ban-ve.jpg"] })).toEqual(["ban-ve.jpg"]);
    expect(planPhotos({ ...report, includeProgress: true }, item)).toEqual([]);
    expect(partsMissing(report, null).plan).not.toContain("tháng 12: 1 công việc chưa có ảnh");
    expect(await deckText(report)).toContain("<p:pic>");
    expect(await deckText({ ...report, progress: [] })).not.toContain("<p:pic>");
  });
  it("giờ huấn luyện đúng dạng ô giờ", () => {
    expect(["8:00", "8h30", "08:30", "8:05:00", "15:20:00 PM", "2:30 PM", "12:10 am", "sáng", ""].map(clockText)).toEqual(["08:00", "08:30", "08:30", "08:05", "15:20", "14:30", "00:10", "sáng", ""]);
  });
});

describe("thời gian công trình lấy từ dự án", () => {
  it("ưu tiên ngày thực tế, chưa có thì ngày dự kiến", () => {
    expect(projectPeriod({ plannedStart: "2026-10-01", plannedEnd: "2027-04-30", actualStart: null, actualEnd: null })).toEqual({ start: "10/2026", end: "4/2027" });
    expect(projectPeriod({ plannedStart: "2026-10-01", plannedEnd: "2027-04-30", actualStart: "2026-11-03", actualEnd: "2027-05-20" })).toEqual({ start: "11/2026", end: "5/2027" });
    expect(projectPeriod({ plannedStart: "", plannedEnd: "", actualStart: null, actualEnd: null })).toEqual({ start: "", end: "" });
  });
});

describe("tự điền Tiến độ, Kế hoạch từ Manpower Chart", () => {
  const chart = { id: "c", projectId: "p", month: "2026-12", rev: "00", issuedOn: "2026-12-01", areas: [{ id: "a", name: "Tầng 1", count: 4, days: {}, tasks: [{ id: "t", name: "Kéo dây", from: null, to: null }] }] } as never;
  let n = 0;
  const id = () => String(++n);

  it("Tiến độ, Kế hoạch lấy của tháng báo cáo; dòng trống được thay", () => {
    const blank = { ...emptyReport("2026-12", id), progress: [{ id: "x", area: "", text: "", photos: [] }], plan: [] };
    const out = fillFromManpower(blank, chart, id);
    expect(out.filled).toBe(true);
    expect(out.report.progress.map((item) => [item.area, item.text])).toEqual([["Tầng 1", "- Đã kéo dây"]]);
    expect(out.report.plan.map((item) => item.area)).toEqual(["Tầng 1"]);
  });

  it("mục đã nhập thì giữ nguyên", () => {
    const typed = { ...emptyReport("2026-12", id), progress: [{ id: "x", area: "Kho", text: "xong", photos: [] }], plan: [{ id: "y", area: "Kho", text: "", workers: 1, photos: [] }] };
    expect(fillFromManpower(typed, chart, id)).toEqual({ report: typed, filled: false });
  });
});
