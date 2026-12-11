import { describe, expect, it } from "vitest";
import { buildMaintenanceDocx } from "./docx";
import { parseMaintenanceDocx } from "./importDocx";
import { defaultChecklist, defaultPhotoGroups } from "./types";

// JPEG nhỏ nhất (1×1) đủ để kiểm tra ảnh được đọc lại đúng chỗ
const JPG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9]);
const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1]);

describe("nhập báo cáo bảo trì cũ từ Word", () => {
  it("đọc lại đúng file app xuất: số lần, ngày, bảng kiểm tra, ảnh Trước / Sau", async () => {
    const checklist = defaultChecklist();
    checklist.parts[0]!.groups[0]!.rows[0]!.result = "Lọc bẩn & đã vệ sinh <ok>";
    checklist.parts[0]!.groups[0]!.rows[1]!.checked = false;
    const groups = defaultPhotoGroups(checklist);
    const p = (n: number) => ({ path: `p${n}`, w: 4, h: 3 });
    groups[0]!.photos = [p(1), p(2), null, p(3)];
    groups[1]!.photos = [p(4), null];
    groups[2]!.photos = [];
    groups[3]!.photos = [p(5), p(6)];
    const images = { p1: { bytes: JPG, ext: "jpeg" as const, w: 4, h: 3 }, p2: { bytes: PNG, ext: "png" as const, w: 4, h: 3 }, p3: { bytes: JPG, ext: "jpeg" as const, w: 4, h: 3 },
      p4: { bytes: JPG, ext: "jpeg" as const, w: 4, h: 3 }, p5: { bytes: JPG, ext: "jpeg" as const, w: 4, h: 3 }, p6: { bytes: JPG, ext: "jpeg" as const, w: 4, h: 3 } };
    const bytes = await buildMaintenanceDocx({ report: { inspectionNo: 3, reportDate: "2026-10-17", checklist, photoGroups: groups }, project: { name: "MUFG", customerName: "OVC", code: "BT" }, images });
    const got = await parseMaintenanceDocx(bytes);

    expect(got.inspectionNo).toBe(3);
    expect(got.reportDate).toBe("2026-10-17");
    // Bảng kiểm tra: đủ phần, nhóm, dòng như bản gốc
    const shape = (c: typeof checklist) => c.parts.map((part) => [part.title, part.groups.map((g) => [g.title, g.rows.filter((r) => r.item || r.work || r.result).map((r) => [r.item, r.work, r.checked, r.result, r.proposal, r.remark])])]);
    expect(shape(got.checklist)).toEqual(shape(checklist));
    // Ảnh: mục không có ảnh không in nên không đọc lại; ô trống giữ đúng vị trí
    expect(got.photoGroups.map((g) => g.description)).toEqual([groups[0]!.description, groups[1]!.description, groups[3]!.description]);
    expect(got.photoGroups.map((g) => g.slots.map((s) => (s ? s.ext : "_")).join(","))).toEqual(["jpeg,png,_,jpeg", "jpeg,_", "jpeg,jpeg"]);
    expect(got.photoCount).toBe(6);
  });

  it("báo lỗi dễ hiểu khi không phải file báo cáo bảo trì", async () => {
    await expect(parseMaintenanceDocx(new Uint8Array([1, 2, 3]))).rejects.toThrow();
  });
});
