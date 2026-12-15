import { describe, expect, it } from "vitest";
import JSZip from "jszip";
import { buildDocumentXml, buildMaintenanceDocx, fitPhoto, PHOTO_COLS, SUMMARY_COLS, xmlEscape } from "./docx";
import { addPair, checklistFromPrevious, defaultPhotoGroups, firstEmptySlot, mergeEdits, movePhoto, parsePhotoGroups as parseGroups40, MAX_SLOTS, nextFromPrevious, putSlot, removePair, printedPhotoGroups, defaultChecklist, itemSpans, landscapeCrop, ordinal, parseChecklist, parsePhotoGroups, photoRows, reportFileName, reportHeading, suggestDescription } from "./types";

const project = { code: "OVC01", name: "MUFG Office Relocation", customerName: "Obayashi Viet Nam Corporation" };
const report = (photos = 3) => ({
  inspectionNo: 2, reportDate: "2026-10-17", checklist: defaultChecklist(),
  photoGroups: [{ id: "g1", description: "Visually check for HVAC system\n-> The system is working normally", sourceGroupId: null, refPhotos: [], photos: Array.from({ length: photos }, (_, i) => ({ path: `r/u/${i}.jpg`, w: 1600, h: 1200 })) }],
});

describe("landscapeCrop", () => {
  it("ảnh dọc / vuông cắt giữa thành 4:3 ngang, ảnh ngang giữ nguyên", () => {
    expect(landscapeCrop(1200, 1600)).toEqual({ originX: 0, originY: 350, width: 1200, height: 900 });
    expect(landscapeCrop(1000, 1000)).toEqual({ originX: 0, originY: 125, width: 1000, height: 750 });
    expect(landscapeCrop(1600, 1200)).toBeNull();
    expect(landscapeCrop(1920, 1080)).toBeNull();
  });
});
describe("báo cáo bảo trì: dữ liệu", () => {
  it("số thứ tự tiếng Anh", () => {
    expect([1, 2, 3, 4, 11, 12, 13, 21, 22, 101].map(ordinal)).toEqual(["1st", "2nd", "3rd", "4th", "11th", "12th", "13th", "21st", "22nd", "101st"]);
  });
  it("tiêu đề lấy từ dự án, như mẫu", () => {
    const h = reportHeading({ inspectionNo: 2, reportDate: "2026-10-17" }, project);
    expect(h).toEqual({ left: "OBAYASHI VIET NAM CORPORATION", right: "MUFG OFFICE RELOCATION PROJECT", timeLine: "(2nd Time of The Year 2026)", numberLine: "Inspection No.2/2026", dateLine: "Date : 17-10-2026" });
    expect(reportHeading({ inspectionNo: 1, reportDate: "2026-01-02" }, { name: "ABC Project", customerName: "" }).right).toBe("ABC PROJECT");
  });
  it("tên tệp", () => {
    expect(reportFileName({ reportDate: "2026-10-17" }, project)).toBe("OVC01 M&E Maintenance in Oct 2026.docx");
  });
  it("mẫu mặc định có 2 phần như file OVC", () => {
    const c = defaultChecklist();
    expect(c.parts.map((p) => p.title)).toEqual(["I. MECHANICAL INSPECTION - CHECKLIST", "II. ELECTRICAL INSPECTION - CHECKLIST"]);
    expect(c.parts[0]!.groups.map((g) => g.title)).toEqual(["HVAC SYSTEM", "FIRE FIGHTING SYSTEM", "SMOKE EXHAUST SYSTEM", "PLUMBING SYSTEM", "OTHERs"]);
  });
  it("chép kỳ trước: giữ nội dung, đổi id", () => {
    const prev = defaultChecklist();
    prev.parts[0]!.groups[0]!.rows[0]!.result = "Đã thay";
    const next = checklistFromPrevious(prev);
    expect(next.parts[0]!.groups[0]!.rows[0]!.result).toBe("Đã thay");
    expect(next.parts[0]!.groups[0]!.rows[0]!.id).not.toBe(prev.parts[0]!.groups[0]!.rows[0]!.id);
    expect(checklistFromPrevious(null).parts).toHaveLength(2);
  });
  it("đọc JSON lạ không vỡ", () => {
    expect(parseChecklist(null)).toEqual({ parts: [] });
    expect(parseChecklist({ parts: [{ title: 5, groups: [{ rows: [{ checked: "yes" }] }] }] }).parts[0]!.groups[0]!.rows[0]!.checked).toBe(false);
    expect(parsePhotoGroups([{ photos: [{ path: "" }, { path: "a.jpg", w: -1 }] }])[0]!.photos).toEqual([null, { path: "a.jpg", w: 4, h: 3 }]);
  });
  it("gộp ô Item cho dòng nối tiếp", () => {
    expect(itemSpans([{ item: "A" }, { item: "" }, { item: "" }, { item: "B" }, { item: "" }])).toEqual([3, 0, 0, 2, 0]);
    expect(itemSpans([{ item: "" }, { item: "" }])).toEqual([1, 1]);
  });
  it("ảnh xếp 2 cột", () => {
    expect(photoRows([1, 2, 3])).toEqual([[1, 2], [3, null]]);
    expect(photoRows([])).toEqual([]);
  });
  it("gợi ý mô tả ảnh", () => {
    const g = defaultChecklist().parts[0]!.groups[0]!;
    expect(suggestDescription(g)).toBe("Visually check for HVAC system\n-> The system is working normally\n- Filter is dirty -> Cleaned filter");
    expect(suggestDescription({ id: "x", title: "FIRE FIGHTING SYSTEM", rows: [] })).toBe("Visually check for Fire Fighting system\n-> The system is working normally");
  });
});

describe("báo cáo bảo trì: Word", () => {
  it("cột bảng vừa khổ giấy", () => {
    expect(SUMMARY_COLS.reduce((a, b) => a + b, 0)).toBe(PHOTO_COLS.reduce((a, b) => a + b, 0));
  });
  it("ảnh giữ tỉ lệ trong khung", () => {
    expect(fitPhoto(1600, 1200, 400, 300)).toEqual({ cx: 400, cy: 300 });
    // Ảnh dọc: cũng lấp kín khung ngang, cắt phần giữa
    expect(fitPhoto(1200, 1600, 400, 300)).toEqual({ cx: 400, cy: 300, crop: { l: 0, t: 21875, r: 0, b: 21875 } });
    // Ảnh ngang 16:9 (điện thoại): lấp kín khung 4:3, cắt đều hai bên
    expect(fitPhoto(1920, 1080, 400, 300)).toEqual({ cx: 400, cy: 300, crop: { l: 12500, t: 0, r: 12500, b: 0 } });
    // Ảnh gần vuông: lấp kín, cắt trên dưới
    expect(fitPhoto(1000, 1000, 400, 300)).toEqual({ cx: 400, cy: 300, crop: { l: 0, t: 12500, r: 0, b: 12500 } });
  });
  it("thoát ký tự XML", () => {
    expect(xmlEscape("M&E <a> \u0001")).toBe("M&amp;E &lt;a&gt; ");
  });
  it("nhúng ảnh có sẵn, ảnh trùng dùng chung, thiếu ảnh để trống", () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const r = report(3);
    r.photoGroups.push({ id: "g2", description: "x", sourceGroupId: null, refPhotos: [], photos: [{ path: "r/u/0.jpg", w: 1, h: 1 }] });
    const { xml, media } = buildDocumentXml({ report: r, project, images: { "r/u/0.jpg": { bytes, ext: "jpeg", w: 4, h: 3 }, "r/u/1.jpg": { bytes, ext: "png", w: 4, h: 3 } } });
    expect(media.map((m) => m.file)).toEqual(["image1.jpeg", "image2.png"]);
    expect(xml.match(/<w:drawing>/g)).toHaveLength(3);
    expect(xml).toContain("PHOTO REPORT OF M&amp;E INSPECTION AND MAINTENANCE WORK");
    expect(xml).toContain("Inspection No.2/2026");
    expect(xml).toContain('<w:vMerge w:val="restart"/>');
  });
  it("không có nhóm ảnh thì không có trang ảnh", () => {
    const { xml } = buildDocumentXml({ report: { ...report(0), photoGroups: [] }, project, images: {} });
    expect(xml).not.toContain("PHOTO REPORT");
  });
  it("gói docx đủ phần", async () => {
    const out = await buildMaintenanceDocx({ report: report(1), project, images: { "r/u/0.jpg": { bytes: new Uint8Array([9]), ext: "jpeg", w: 4, h: 3 } } });
    const zip = await JSZip.loadAsync(out);
    expect(Object.keys(zip.files).sort()).toEqual(["[Content_Types].xml", "_rels/.rels", "docProps/core.xml", "word/_rels/document.xml.rels", "word/document.xml", "word/media/image1.jpeg", "word/settings.xml", "word/styles.xml"]);
  });
});

describe("báo cáo bảo trì: ảnh kỳ trước", () => {
  it("kỳ sau giữ mục ảnh, ảnh cũ thành ảnh tham chiếu, nối đúng nhóm kiểm tra mới", () => {
    const checklist = defaultChecklist();
    const hvac = checklist.parts[0]!.groups[0]!;
    const photo = { path: "old/u/1.jpg", w: 4, h: 3 };
    const next = nextFromPrevious({ checklist, photoGroups: [
      { id: "a", description: "HVAC", sourceGroupId: hvac.id, photos: [photo], refPhotos: [] },
      { id: "b", description: "", sourceGroupId: null, photos: [], refPhotos: [] },
    ] });
    expect(next.photoGroups).toHaveLength(1);
    expect(next.photoGroups[0]).toMatchObject({ description: "HVAC", photos: [], refPhotos: [photo] });
    expect(next.photoGroups[0]!.sourceGroupId).toBe(next.checklist.parts[0]!.groups[0]!.id);
    expect(next.photoGroups[0]!.sourceGroupId).not.toBe(hvac.id);
  });
  it("kỳ trước chưa chụp lại thì giữ ảnh tham chiếu cũ hơn", () => {
    const ref = { path: "older/u/1.jpg", w: 4, h: 3 };
    const next = nextFromPrevious({ checklist: defaultChecklist(), photoGroups: [{ id: "a", description: "x", sourceGroupId: null, photos: [], refPhotos: [ref] }] });
    expect(next.photoGroups[0]!.refPhotos).toEqual([ref]);
  });
  it("chỉ in mục đã có ảnh mới", () => {
    const ref = { path: "o.jpg", w: 4, h: 3 };
    const groups = [
      { id: "1", description: "chép, chưa chụp", sourceGroupId: null, photos: [], refPhotos: [ref] },
      { id: "2", description: "đã chụp", sourceGroupId: null, photos: [ref], refPhotos: [ref] },
      { id: "3", description: "mục mẫu chưa chụp", sourceGroupId: null, photos: [], refPhotos: [] },
      { id: "4", description: "", sourceGroupId: null, photos: [], refPhotos: [] },
    ];
    expect(printedPhotoGroups(groups).map((g) => g.id)).toEqual(["2"]);
    const { xml } = buildDocumentXml({ report: { inspectionNo: 1, reportDate: "2026-11-01", checklist: defaultChecklist(), photoGroups: [groups[0]!] }, project, images: {} });
    expect(xml).not.toContain("PHOTO REPORT");
  });
});

describe("6 mục ảnh theo mẫu", () => {
  it("báo cáo đầu tiên có sẵn 6 mục ảnh như trang PHOTO REPORT, gắn đúng nhóm kiểm tra", () => {
    const next = nextFromPrevious(null);
    expect(next.photoGroups).toHaveLength(6);
    const groups = next.checklist.parts.flatMap((p) => p.groups);
    const titles = next.photoGroups.map((g) => groups.find((x) => x.id === g.sourceGroupId)?.title);
    expect(titles).toEqual(["HVAC SYSTEM", "FIRE FIGHTING SYSTEM", "PLUMBING SYSTEM", "ELECTRICAL SYSTEM - GENERAL", "LIGHTING SYSTEM", "SOCKET OUTLET SYSTEM"]);
    expect(next.photoGroups[3]!.description).toContain("Check distribution panel");
    expect(next.photoGroups.every((g) => g.photos.length === 0 && g.refPhotos.length === 0)).toBe(true);
  });
  it("kỳ sau vẫn chép mục ảnh kỳ trước (không thêm mục mẫu)", () => {
    const checklist = defaultChecklist();
    const previous = { checklist, photoGroups: [{ id: "a", description: "HVAC", sourceGroupId: null, photos: [{ path: "p.jpg", w: 4, h: 3 }], refPhotos: [] }] };
    expect(nextFromPrevious(previous).photoGroups).toHaveLength(1);
  });
  it("danh mục khác tên vẫn có 6 mục, chưa gắn nhóm", () => {
    expect(defaultPhotoGroups({ parts: [] }).map((g) => g.sourceGroupId)).toEqual([null, null, null, null, null, null]);
  });
});

describe("cặp ảnh Trước / Sau", () => {
  const p = (path: string) => ({ path, w: 4, h: 3 });
  it("đặt ảnh theo ô, thêm / bỏ cặp", () => {
    expect(putSlot([], 1, p("a"))).toEqual([null, p("a")]);
    expect(firstEmptySlot([p("a"), null, p("b")])).toBe(1);
    expect(firstEmptySlot([p("a"), p("b")])).toBe(2);
    expect(addPair([p("a")])).toEqual([p("a"), null, null, null]);
    expect(addPair([])).toEqual([null, null, null, null]);
    expect(removePair([p("a"), p("b"), p("c"), p("d")], 0)).toEqual([p("c"), p("d")]);
  });
  it("Word: mỗi hàng một cặp, ô chưa chụp để trống, bỏ cặp trống", () => {
    expect(photoRows([null, p("a"), null, null, p("b")])).toEqual([[null, p("a")], [p("b"), null]]);
    const { xml } = buildDocumentXml({ report: { ...report(0), photoGroups: [{ id: "g", description: "x", sourceGroupId: null, refPhotos: [], photos: [null, null] }] }, project, images: {} });
    expect(xml).not.toContain("PHOTO REPORT");
  });
  it("đọc dữ liệu cũ (không có ô trống) vẫn đúng cặp", () => {
    const [g] = parsePhotoGroups([{ id: "g", description: "", photos: [p("a"), p("b"), null, { path: "" }], refPhotos: [null, p("r")] }]);
    expect(g!.photos).toEqual([p("a"), p("b"), null, null]);
    expect(g!.refPhotos).toEqual([p("r")]);
  });
});

describe("gộp khi nhiều người cùng sửa", () => {
  const base = { ...nextFromPrevious(null), inspectionNo: 1, reportDate: "2026-12-11" };
  const clone = <T,>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
  it("mỗi người sửa một dòng khác nhau: giữ cả hai", () => {
    const mine = clone(base), theirs = clone(base);
    mine.checklist.parts[0]!.groups[0]!.rows[0]!.result = "A sửa";
    theirs.checklist.parts[0]!.groups[0]!.rows[1]!.remark = "B sửa";
    theirs.reportDate = "2026-12-12";
    const merged = mergeEdits(base, mine, theirs);
    expect(merged.checklist.parts[0]!.groups[0]!.rows[0]!.result).toBe("A sửa");
    expect(merged.checklist.parts[0]!.groups[0]!.rows[1]!.remark).toBe("B sửa");
    expect(merged.reportDate).toBe("2026-12-12");
  });
  it("hai người chụp các ô khác nhau, và cùng một ô trống", () => {
    const mine = clone(base), theirs = clone(base);
    mine.photoGroups[0]!.photos = [{ path: "m.jpg", w: 4, h: 3 }];
    theirs.photoGroups[0]!.photos = [{ path: "t.jpg", w: 4, h: 3 }, { path: "t2.jpg", w: 4, h: 3 }];
    theirs.photoGroups[1]!.photos = [null, { path: "x.jpg", w: 4, h: 3 }];
    const merged = mergeEdits(base, mine, theirs);
    expect(merged.photoGroups[0]!.photos.map((x) => x?.path)).toEqual(["t.jpg", "t2.jpg", "m.jpg"]);
    expect(merged.photoGroups[1]!.photos.map((x) => x?.path ?? null)).toEqual([null, "x.jpg"]);
  });
  it("thêm / xóa dòng và mục ảnh theo id", () => {
    const mine = clone(base), theirs = clone(base);
    const rows = mine.checklist.parts[0]!.groups[0]!.rows;
    rows.splice(1, 0, { id: "new", item: "Mới", work: "", checked: false, result: "", proposal: "", remark: "" });
    theirs.photoGroups.splice(2, 1);
    theirs.photoGroups.push({ id: "pg", description: "B thêm", sourceGroupId: null, photos: [], refPhotos: [] });
    const merged = mergeEdits(base, mine, theirs);
    expect(merged.checklist.parts[0]!.groups[0]!.rows[1]!.id).toBe("new");
    expect(merged.photoGroups).toHaveLength(6);
    expect(merged.photoGroups.at(-1)!.description).toBe("B thêm");
  });
  it("cùng sửa một ô chữ: giữ bản trên máy mình", () => {
    const mine = clone(base), theirs = clone(base);
    mine.photoGroups[0]!.description = "mình";
    theirs.photoGroups[0]!.description = "người kia";
    expect(mergeEdits(base, mine, theirs).photoGroups[0]!.description).toBe("mình");
  });
});

describe("movePhoto", () => {
  const p = (path: string) => ({ path, w: 4, h: 3 });
  const g = (id: string, photos: ({ path: string; w: number; h: number } | null)[]): Parameters<typeof movePhoto>[0][number] => ({ id, description: id, sourceGroupId: null, photos, refPhotos: [] });
  const paths = (groups: ReturnType<typeof g>[]) => groups.map((x) => x.photos.map((y) => y?.path ?? null));
  it("moves a photo to an empty slot, in the same group or another one", () => {
    const groups = [g("a", [p("1"), null]), g("b", [])];
    expect(paths(movePhoto(groups, "1", "a", 1))).toEqual([[null, "1"], []]);
    expect(paths(movePhoto(groups, "1", "b", 1))).toEqual([[null, null], [null, "1"]]);
  });
  it("leaves everything as is when the target is taken or the photo is gone", () => {
    const groups = [g("a", [p("1"), p("2")])];
    expect(movePhoto(groups, "1", "a", 1)).toBe(groups);
    expect(movePhoto(groups, "9", "a", 2)).toBe(groups);
  });
});

describe("photo slot limit", () => {
  it("keeps up to 40 machines (80 slots) per group", () => {
    const photos = Array.from({ length: MAX_SLOTS + 2 }, (_, i) => ({ path: `p${i}`, w: 4, h: 3 }));
    expect(MAX_SLOTS).toBe(80);
    expect(parseGroups40([{ id: "g", photos }])[0]!.photos).toHaveLength(80);
  });
});

describe("Item mới sang trang mới và trang đính kèm", () => {
  const groups = [0, 1, 2].map((i) => ({ id: `g${i}`, description: `D${i}`, sourceGroupId: null, refPhotos: [], photos: [{ path: "p", w: 4, h: 3 }, null] }));
  const base = { report: { inspectionNo: 1, reportDate: "2026-10-17", checklist: defaultChecklist(), photoGroups: groups }, project: null, images: { p: { bytes: new Uint8Array([1]), ext: "jpeg" as const, w: 4, h: 3 } } };
  it("mỗi Item là một bảng, ngăn bằng đoạn ngắt trang", () => {
    const { xml } = buildDocumentXml(base);
    // 1 ngắt trang trước Photo Report + 2 ngắt giữa 3 Item
    expect(xml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(3);
  });
  it("mỗi ảnh đính kèm một trang, thêm vào gói", () => {
    const { xml, media } = buildDocumentXml({ ...base, attachmentPages: [{ bytes: new Uint8Array([2]), ext: "jpeg", w: 600, h: 800 }, { bytes: new Uint8Array([3]), ext: "png", w: 800, h: 600 }] });
    expect(xml.match(/<w:pageBreakBefore\/>/g)).toHaveLength(5);
    expect(media.filter((m) => m.file.startsWith("att"))).toHaveLength(2);
  });
});
