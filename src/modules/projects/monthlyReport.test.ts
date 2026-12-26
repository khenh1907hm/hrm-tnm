import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import type { Inspection } from "../inspections/types";
import { newArea, type ManpowerChart } from "./manpowerChart";
import { besideText, buildMonthlyDeck, monthlyDeckFileName, type DeckImage } from "./monthlyDeck";
import {
  clockText, progressFromPlan, overallRatio, emptyProfile, emptyReport, equipmentOn, newToolsIn, newTraining, nextMonth, parseProfile, parseReport, percentText,
  planFromManpower, previousMonth, progressFromManpower, projectPeriod, reportFromPrevious, reportWarnings, partsDone, partsMissing, fillFromManpower, takePrevious } from "./monthlyReport";
import type { ToolCheck } from "./toolCheck";
import { MEGA } from "./reportTemplates";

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

  it("bấm lấy dữ liệu tháng trước: có kế hoạch kèm ảnh, IWP, ghi chú; không lấy huấn luyện, tiến độ, thiết bị mới; không bịa kế hoạch tháng sau", () => {
    const prev = { ...emptyReport("2026-11", newId), plan: [{ id: "n", area: "Kéo cáp", workers: 4, text: "- a", photos: ["p"] }], progress: [{ id: "x", area: "A", text: "t", photos: [] }], iwp: { needed: true, note: "làm IWP", photos: ["i"] } };
    prev.notes = { ...prev.notes, measureNext: "đo tiếp", newEquipment: "2 máy" };
    const next = takePrevious(emptyReport("2026-12", newId), prev, newId).report;
    expect(next.planNext).toEqual([]);
    expect(next.plan).toMatchObject([{ area: "Kéo cáp", workers: 4, text: "- a", photos: ["p"] }]);
    expect([next.iwp, next.notes.measureNext, next.notes.newEquipment, next.progress, next.trainings]).toEqual([prev.iwp, "đo tiếp", "", [], []]);
  });

  it("bấm lấy dữ liệu tháng trước: chỉ điền phần trống, phần đã nhập giữ nguyên", () => {
    const base = emptyReport("2026-11", newId), rows = (count: number) => base.equipment.map((row) => ({ ...row, count }));
    const prev = { ...base, equipment: rows(5), battery: base.battery.map((row) => ({ ...row, battery: 2, percent: 100 })), notes: { ...base.notes, measureNext: "cũ", trainingNext: "học" } };
    const now = { ...emptyReport("2026-12", newId), equipment: rows(1) };
    now.notes = { ...now.notes, measureNext: "mới" };
    const out = takePrevious(now, prev, newId);
    expect(out.parts).toEqual(["thiết bị pin"]);
    expect(out.report.month).toBe("2026-12");
    expect(out.report.equipment.map((row) => row.count)).toEqual([1, 1, 1]);
    expect(out.report.battery.every((row) => row.percent === 100)).toBe(true);
    expect([out.report.notes.measureNext, out.report.notes.trainingNext]).toEqual(["mới", "học"]);
    expect(takePrevious(out.report, prev, newId).parts).toEqual([]);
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
    expect(partsDone(null, null, false)).toEqual({ profile: false, equipment: false, battery: false, training: false, progress: false, plan: false, staff: false, requirements: false, visit: false });
    const profile = { ...emptyProfile({ name: "Mega", customerName: "TVE" }), scope: ["BMS"] };
    const filled = { ...report, equipment: report.equipment.map((row, index) => (index ? row : { ...row, count: 2 })), battery: [{ id: "b", name: "Khoan", electric: 1, battery: 4, percent: null }], trainings: [{ ...newTraining("t", "2026-10-05"), topic: "An toàn điện", attendees: 10 }] };
    expect(partsDone(filled, profile, true)).toEqual({ profile: true, equipment: true, battery: true, training: true, progress: false, plan: false, staff: false, requirements: false, visit: false });
    expect(partsDone(filled, profile, false).profile).toBe(false);
    expect(partsMissing(null, null)).toEqual({ profile: [], equipment: [], battery: [], training: [], progress: [], plan: [], staff: [], requirements: [], visit: [] });
    const lack = partsMissing({ ...filled, plan: [{ id: "p", area: "Tầng 1", workers: 3, text: "- Kéo dây", photos: [] }] }, profile);
    expect(lack.plan).toEqual(["chưa có kế hoạch tháng 12"]);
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
      progress: progressFromManpower(chart, newId).map((item) => ({ ...item, photos: ["m/plan.jpg", "m/site.jpg"] })),
      plan: planFromManpower(chart, newId).map((item) => ({ ...item, photos: ["m/plan.jpg"] })),
      trainings: [{ ...newTraining("tr", "2026-11-10"), topic: "An toàn điện", attendees: 12, photos: ["m/tr.jpg"] }],
      planNext: [{ id: "n", area: "Cẩu tủ MDB", workers: 14, text: "", photos: ["m/plan.jpg", "m/site.jpg"] }],
      iwp: { needed: true, note: "", photos: ["m/plan.jpg", "m/site.jpg"] },
    };
    report.battery[0] = { ...report.battery[0]!, electric: 2, battery: 10, percent: 95 }; report.battery[1] = { ...report.battery[1]!, percent: 100 };
    const inspection = { checkDate: "2026-11-15", reporterName: "Nguyễn Gia Luân", items: [{ beforePhoto: "i/1.jpg", afterPhoto: null }] } as unknown as Inspection;
    const bytes = await buildMonthlyDeck({
      template: MEGA, project: { code: "MEGA", name: "MEGA BMS", customerName: "Taikisha", pmName: "Minh", ...projectPeriod({ plannedStart: "2026-10-01", plannedEnd: "2027-04-30", actualStart: null, actualEnd: null }) },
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
    // bìa, I, II, III.1, III.2, IV, IV.1, IV.2 (tháng sau chưa nhập nên không có), IV.3, IV.4, IV.5, IV.6, IV.7, V (việc đã làm) + 1 trang ảnh, V.2 + 2 bản vẽ, VI (2 ảnh)
    expect(slides).toHaveLength(20);
    const all = (await Promise.all(slides.map((name) => zip.file(name)!.async("string")))).join("\n");
    for (const text of ["TỔNG QUAN DỰ ÁN", "SƠ ĐỒ TỔ CHỨC", "III.1. KẾ HOẠCH NHÂN SỰ THÁNG 12", "III.2. KẾ HOẠCH NHÂN SỰ THÁNG 01", "IV.5", "95%", "97.5% (Đạt)", "V.2. KẾ HOẠCH CÔNG VIỆC THÁNG 01 (TT)", "LẬP IWP THÁNG 12 &amp; 01", "Nguyễn Gia Luân", "TẾT", "Dây điện để dưới sàn", "bắt đầu từ: 10/2026 dự kiến đến 4/2027"]) expect(all).toContain(text);
    // Báo cáo tháng 12: việc đã làm của tháng 12, kế hoạch của tháng 1, không còn kế hoạch tháng 12
    for (const text of ["CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG 12 &amp; KẾ HOẠCH THÁNG 01", "V.1. CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG 12", "- Đã lắp máng cáp, đã kéo dây"]) expect(all).toContain(text);
    expect(all).not.toMatch(/KẾ HOẠCH (THI CÔNG|CÔNG VIỆC) THÁNG 12/);
    expect(Object.keys(zip.files).some((name) => name.startsWith("ppt/charts/"))).toBe(true);
    expect(monthlyDeckFileName("2026-12", "MEGA", "x")).toBe("20261201 - MEGA - Báo cáo họp tháng Thiên Nhật Minh (T 12)");
  });
});

describe("chỉ báo cáo đúng một tháng", () => {
  const deckText = async (report: ReturnType<typeof emptyReport>, extra: Partial<Parameters<typeof buildMonthlyDeck>[0]> = {}) => {
    const zip = await JSZip.loadAsync(await buildMonthlyDeck({ template: MEGA, project: { code: "M", name: "M", customerName: "T", pmName: "", start: "", end: "" }, profile: emptyProfile(project), report, manpower: { chart, actual: {} }, orgChart: null, toolChecks: [], inspections: [], images: new Map([["tien-do.jpg", img]]), logos: { left: null, right: null }, today: "2026-12-03", ...extra }));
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
  it("phiếu Ban Giám đốc ghi dài: các hàng cao lên nhưng bảng không vượt khung", async () => {
    const long = "Dây điện để dưới sàn, chưa treo lên giá đỡ, có nước đọng gần tủ điện tạm ".repeat(4);
    const items = Array.from({ length: 4 }, () => ({ location: "Tầng 2", problem: long, countermeasure: long, comment: long, beforePhoto: null, afterPhoto: null }));
    const text = await deckText(emptyReport("2026-12", newId), { inspections: [{ checkDate: "2026-12-14", reporterName: "Sếp", items } as unknown as Inspection] });
    const tables = [...text.matchAll(/<p:graphicFrame>[\s\S]*?<\/p:graphicFrame>/g)].map(([frame]) => frame).filter((frame) => frame.includes("Countermeasure:"));
    expect(tables).toHaveLength(4);
    for (const frame of tables) {
      const top = Number(/<a:off x="\d+" y="(\d+)"/.exec(frame)![1]) / 914400;
      const rows = [...frame.matchAll(/<a:tr h="(\d+)"/g)].map(([, h]) => Number(h) / 914400);
      expect(rows[3]).toBeGreaterThan(0.42);
      expect(top + rows.reduce((sum, h) => sum + h, 0)).toBeLessThanOrEqual(top > 1 ? 5.21 : 5.61);
    }
  });
  it("việc đã làm: thiếu ảnh thì báo, thêm ảnh thì có trang ảnh trong file", async () => {
    const report = { ...emptyReport("2026-12", newId), progress: progressFromManpower(chart, newId) };
    expect(partsMissing(report, null).progress).toEqual(["1 khu vực chưa có ảnh"]);
    const plain = await deckText(report);
    expect(plain).toContain("V. CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG 12");
    expect(plain).not.toContain("<p:pic>");
    const done = { ...report, progress: report.progress.map((item) => ({ ...item, photos: ["tien-do.jpg"] })) };
    expect(partsMissing(done, null).progress).toEqual([]);
    const text = await deckText(done);
    expect(text).toContain("V.1. CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG 12");
    expect(text).toContain("<p:pic>");
  });
  it("việc đã làm lấy từ kế hoạch đã đặt cho tháng đó", () => {
    expect(progressFromPlan([{ id: "p", area: "Tầng 1", workers: 3, text: "- Kéo dây\nĐã treo ty", photos: ["a"] }], newId)).toMatchObject([{ area: "Tầng 1", text: "- Đã kéo dây\n- Đã treo ty", photos: [] }]);
  });
  it("IWP: chỉ có ảnh thì ảnh hết trang; có chữ thì đặt trên hoặc cạnh ảnh; chữ quá dài thì để riêng", () => {
    const image = (width: number, height: number) => ({ ...img, width, height });
    expect(besideText(image(1600, 800), "Lắp giàn giáo", 12)!.text.w).toBeGreaterThan(9);
    const tall = besideText(image(800, 1200), "Lắp giàn giáo sàn thép chịu tải 5 tấn để nhận máy biến áp vào phòng điện tầng 2", 12)!;
    expect(tall.text.w).toBeLessThan(4);
    expect(tall.image.h).toBeGreaterThan(5);
    expect(tall.image.x).toBeGreaterThanOrEqual(tall.text.x + tall.text.w);
    expect(besideText(image(1600, 1000), "Rất dài. ".repeat(400), 12)).toBeNull();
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

  it("việc đã làm lấy của tháng báo cáo; kế hoạch tháng sau không tự điền", () => {
    const blank = { ...emptyReport("2026-12", id), progress: [{ id: "x", area: "", text: "", photos: [] }], plan: [] };
    const out = fillFromManpower(blank, chart, id);
    expect(out.filled).toBe(true);
    expect(out.report.progress.map((item) => [item.area, item.text])).toEqual([["Tầng 1", "- Đã kéo dây"]]);
    expect(out.report.planNext).toEqual([]);
  });

  it("mục đã nhập thì giữ nguyên", () => {
    const typed = { ...emptyReport("2026-12", id), progress: [{ id: "x", area: "Kho", text: "xong", photos: [] }], plan: [{ id: "y", area: "Kho", text: "", workers: 1, photos: [] }] };
    expect(fillFromManpower(typed, chart, id)).toEqual({ report: typed, filled: false });
  });
});
