import { PDFDocument } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { buildMaintenanceBundle, buildMaintenancePdf } from "./pdf";
import { defaultChecklist } from "./types";

const project = { code: "OVC01", name: "MUFG Office Relocation", customerName: "Obayashi Viet Nam Corporation" };
const report = { inspectionNo: 2, reportDate: "2026-10-17", checklist: defaultChecklist(), photoGroups: [{ id: "g1", description: "Visually check for HVAC system", sourceGroupId: null, refPhotos: [], photos: [{ path: "missing.jpg", w: 1600, h: 1200 }, null] }] };

describe("bộ PDF báo cáo bảo trì", () => {
  it("dựng báo cáo (không font nhúng vẫn chạy), thiếu ảnh để ô trống", async () => {
    const bytes = await buildMaintenancePdf({ report, project, images: {} }, { regular: null, bold: null });
    const doc = await PDFDocument.load(bytes);
    expect(doc.getPageCount()).toBeGreaterThanOrEqual(2);
  });
  it("gom báo cáo + PDF đính kèm, bỏ qua tệp hỏng kèm cảnh báo", async () => {
    const attached = await PDFDocument.create();
    attached.addPage(); attached.addPage();
    const reportPdf = await PDFDocument.create(); reportPdf.addPage();
    const result = await buildMaintenanceBundle(await reportPdf.save(), [
      { name: "scan.pdf", mime: "application/pdf", bytes: await attached.save() },
      { name: "hong.jpg", mime: "image/jpeg", bytes: new Uint8Array([1, 2, 3]) },
    ]);
    expect(result.pageCount).toBe(3);
    expect(result.warnings).toEqual(["hong.jpg: tệp hỏng hoặc không đọc được, đã bỏ qua"]);
  });
});
