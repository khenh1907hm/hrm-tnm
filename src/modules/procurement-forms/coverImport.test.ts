import ExcelJS from "exceljs";
import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { fixedClock } from "../../lib/clock";
import { createFromCover } from "../../app/_components/projects/coverCreate";
import { createMemoryProjectStore } from "../../repositories/projects/memoryProjectStore";
import { createMemoryPurchaseStore } from "../../repositories/purchases/memoryPurchaseStore";
import { parseCoverWorkbook } from "./coverImport";

/** Dựng file 3 sheet giống file thật của dự án MURATA: báo giá (có ô gộp), BoQ, Budget Sheet P-COST-03. */
async function buildCover(options: { withBudget?: boolean; junkNames?: boolean } = {}) {
  const wb = new ExcelJS.Workbook();
  const tve = wb.addWorksheet("TVE");
  tve.getCell("B8").value = "To   "; tve.getCell("C8").value = "TAIKISHA VIETNAM ENGINEERING INC.";
  tve.getCell("B10").value = "Att"; tve.getCell("C10").value = "Mr. TRUONG VIET HAI - Project Manager";
  tve.getCell("F10").value = "Ref No. "; tve.getCell("G10").value = "TNM Q-170926 (MURATA) R0";
  tve.getCell("F11").value = "Date"; tve.getCell("G11").value = new Date(Date.UTC(2026, 8, 17));
  tve.getCell("F13").value = "Project"; tve.getCell("G13").value = "MURATA BIEN HOA FACTORY";
  tve.getCell("F14").value = "Scope of works"; tve.getCell("G14").value = "Electrical equipment supply";
  tve.getCell("B16").value = "QUOTATION";
  tve.getCell("C23").value = "SUB - TOTAL"; tve.getCell("G23").value = { formula: "G21+G22", result: 10_000_000 };
  tve.getCell("C25").value = "GRAND - TOTAL"; tve.getCell("G25").value = 10_800_000;
  tve.getCell("B28").value = "Place of Delivery / Complete"; tve.getCell("E28").value = "Dong Nai City"; tve.mergeCells("B28:D28");
  tve.getCell("B29").value = "Terms of Payment"; tve.getCell("E29").value = "By bank as Taikisha rule"; tve.mergeCells("B29:D29");
  tve.getCell("B46").value = "30% Advance Payment  of the total contract value upon contract signing. Monthly progress payment based on the actual work volume completed and approved.";
  const detail = wb.addWorksheet("Detail ");
  detail.getCell("A1").value = "PROJECT: Murata Bien Hoa Project"; detail.getCell("A2").value = "LOCATION : DONG NAI CTY"; detail.getCell("A3").value = "OWNER : ";
  detail.getCell("A4").value = "BILL OF QUANTITY - BREAKDOWN"; detail.getCell("K7").value = "TOTAL";
  detail.getCell("B15").value = "TOTAL"; detail.getCell("K15").value = { formula: "SUBTOTAL(9,K10:K14)", result: 10_000_000 };
  if (options.withBudget !== false) {
    const bs = wb.addWorksheet("1.8 Confirm Budget Sheet");
    bs.getCell("C8").value = "SỐ DỰ ÁN :"; bs.getCell("D8").value = "Pr2026-147";
    bs.getCell("C9").value = "TÊN DỰ ÁN :"; bs.getCell("D9").value = "MURATA BIEN HOA FACTORY";
    bs.getCell("C10").value = "THỜI GIAN DỰ ÁN :"; bs.getCell("D10").value = new Date(Date.UTC(2026, 8, 17)); bs.getCell("E10").value = "~"; bs.getCell("F10").value = new Date(Date.UTC(2026, 9, 17));
    bs.getCell("L10").value = 10_000_000;
    bs.getCell("C13").value = "SỐ BÁO GIÁ"; bs.getCell("D13").value = "TNM Q-170926 (MURATA) R0"; bs.getCell("F13").value = "Exchange rate (VND/USD) :"; bs.getCell("G13").value = 25_000;
    bs.getCell("C14").value = "GIÁ BÁO OFFER (VND) :"; bs.getCell("D14").value = 10_000_000;
    bs.getCell("C16").value = "LỢI NHUẬN BÁO GIÁ(VND) :"; bs.getCell("D16").value = 4_000_000; bs.getCell("F16").value = "PROFIT (%) :"; bs.getCell("G16").value = 0.4;
    bs.getCell("B46").value = 182; bs.getCell("D46").value = 6_000_000; bs.getCell("E46").value = 6_000_000; bs.getCell("F46").value = 6_000_000;
    bs.getCell("K39").value = 399; bs.getCell("M39").value = 2_000_000; bs.getCell("N39").value = 2_000_000; bs.getCell("O39").value = 2_000_000;
  }
  const bytes = new Uint8Array(await wb.xlsx.writeBuffer());
  if (!options.junkNames) return bytes;
  // Thêm hàng nghìn tên định nghĩa rác như file Budget Sheet thật (4,4 MB)
  const zip = await JSZip.loadAsync(bytes);
  const xml = await zip.file("xl/workbook.xml")!.async("string");
  const junk = Array.from({ length: 4000 }, (_, index) => `<definedName name="\\junk${index}">#N/A</definedName>`).join("");
  zip.file("xl/workbook.xml", xml.includes("<definedNames>") ? xml.replace("<definedNames>", `<definedNames>${junk}`) : xml.replace("</workbook>", `<definedNames>${junk}</definedNames></workbook>`));
  return zip.generateAsync({ type: "uint8array" });
}

describe("parseCoverWorkbook (import cover file 3 sheet)", () => {
  it("đọc dự án, Confirm Contract, ngân sách và bỏ qua nhãn bị ô gộp lặp lại", async () => {
    const cover = await parseCoverWorkbook(await buildCover());
    expect(cover.sheets).toEqual({ quote: "TVE", boq: "Detail ", budget: "1.8 Confirm Budget Sheet" });
    expect(cover.project).toEqual({ code: "Pr2026-147", name: "MURATA BIEN HOA FACTORY", customerName: "TAIKISHA VIETNAM ENGINEERING INC.", address: "Dong Nai City", plannedStart: "2026-09-17", plannedEnd: "2026-10-17" });
    expect(cover.contract).toMatchObject({
      description: "Electrical equipment supply", quoteNo: "TNM Q-170926 (MURATA) R0", quoteDate: "2026-09-17", quoteValue: 10_000_000, confirmedValue: 10_000_000,
      customerName: "TAIKISHA VIETNAM ENGINEERING INC.", startOn: "2026-09-17", endOn: "2026-10-17",
    });
    expect(cover.contract.paymentTerms).toBe("By bank as Taikisha rule. 30% Advance Payment of the total contract value upon contract signing. Monthly progress payment based on the actual work volume completed and approved.");
    expect(cover.contract.note).toContain("Giao hàng: Dong Nai City");
    expect(cover.budget?.lines.map((line) => line.code)).toEqual(["182", "399"]);
    expect(cover.budget).toMatchObject({ exchangeRate: 25_000, offerPrice: 10_000_000, contractValue: 10_000_000 });
  });

  it("phân loại đã có / cần kiểm tra / phải nhập tay", async () => {
    const { items } = await parseCoverWorkbook(await buildCover());
    const status = (label: string) => items.find((item) => item.label === label);
    expect(status("Mã dự án")?.status).toBe("ok");
    expect(status("Địa chỉ công trình")?.status).toBe("check");
    expect(status("Số chứng từ khách (PO / HĐ) và ngày")).toBeUndefined();
    expect(status("File đính kèm: Báo giá có ký xác nhận hoặc PO / HĐ")).toBeUndefined();
    expect(status("Dự phòng")).toBeUndefined();
    expect(status("Lợi nhuận báo giá")).toBeUndefined();
    expect(status("Chủ đầu tư")).toMatchObject({ status: "manual", required: false });
    expect(status("Số ngân sách")?.value).toBe("Pr2026-147-01");
    expect(status("Giá NCC / thầu phụ")?.status).toBe("ok");
    expect(status("Tổng BoQ")?.status).toBe("ok");
  });

  it("file chỉ có báo giá, thiếu Budget Sheet thì mã dự án và ngân sách phải nhập tay", async () => {
    const { items, budget } = await parseCoverWorkbook(await buildCover({ withBudget: false }));
    expect(budget).toBeNull();
    expect(items.find((item) => item.label === "Mã dự án")).toMatchObject({ status: "manual", required: true });
    expect(items.find((item) => item.label === "Ngân sách theo mã")).toMatchObject({ status: "manual", required: true });
  });

  it("đọc được file có hàng nghìn tên định nghĩa rác (không tràn bộ nhớ)", async () => {
    const cover = await parseCoverWorkbook(await buildCover({ junkNames: true }));
    expect(cover.project.code).toBe("Pr2026-147");
    expect(cover.budget?.lines).toHaveLength(2);
  });

  it("file không phải cover thì báo lỗi", async () => {
    const wb = new ExcelJS.Workbook();
    wb.addWorksheet("x").getCell("A1").value = "abc";
    await expect(parseCoverWorkbook(new Uint8Array(await wb.xlsx.writeBuffer()))).rejects.toThrow("COVER_IMPORT_EMPTY");
  });
});

describe("createFromCover (tạo dự án + Confirm Contract nháp + ngân sách nháp)", () => {
  it("tạo đủ 3 thứ và ngân sách lấy đúng số", async () => {
    let seq = 0;
    const clock = fixedClock("2026-12-17T09:00:00+07:00");
    const projects = createMemoryProjectStore({ clock, newId: () => `p${++seq}` });
    const purchase = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    const cover = await parseCoverWorkbook(await buildCover());
    const { project, steps } = await createFromCover({ store: projects, purchase, cover, today: "2026-12-17", code: cover.project.code, name: cover.project.name, address: "KCN Biên Hòa 2, Đồng Nai", pm: null, selfPm: null, extras: { ownerName: "Murata Vietnam", confirmation: "confirmed", site: { siteLat: 10.95, siteLng: 106.85, workStart: "08:00", workEnd: "17:00", lunchStart: "12:00", lunchEnd: "13:00" }, members: [{ id: "e1", code: "NV001", name: "Nguyễn Văn A", role: "engineer" }] }, storeCover: async () => undefined });
    expect(steps.filter((step) => !step.ok)).toEqual([]);
    expect(project).toMatchObject({ code: "Pr2026-147", name: "MURATA BIEN HOA FACTORY", customerName: "TAIKISHA VIETNAM ENGINEERING INC.", address: "KCN Biên Hòa 2, Đồng Nai", plannedStart: "2026-09-17", plannedEnd: "2026-10-17", status: "planning" });
    const [contract] = await purchase.listContracts(project.id);
    expect(project).toMatchObject({ siteLat: 10.95, siteLng: 106.85 });
    expect(await projects.listMembers(project.id)).toMatchObject([{ employeeId: "e1", role: "engineer" }]);
    expect(contract).toMatchObject({ status: "draft", confirmation: "confirmed", ownerName: "Murata Vietnam", quoteNo: "TNM Q-170926 (MURATA) R0", confirmedValue: 10_000_000, customerName: "TAIKISHA VIETNAM ENGINEERING INC." });
    const [sheet] = await purchase.listBudgetSheets(project.id);
    expect(sheet).toMatchObject({ number: "Pr2026-147-01", status: "draft", exchangeRate: 25_000, offerPrice: 10_000_000, contractValue: 10_000_000, confirmation: contract!.confirmation });
    expect(sheet!.lines.map((line) => [line.code, line.budget, line.supplier])).toEqual([["182", 6_000_000, "6.000.000"], ["399", 2_000_000, "2.000.000"]]);
    expect(steps.find((step) => step.label === "Lưu cover file của dự án")).toMatchObject({ ok: true });
  });

  const run = async (storeCover: (projectId: string) => Promise<void>, failContract = false) => {
    let seq = 0;
    const clock = fixedClock("2026-12-17T09:00:00+07:00");
    const projects = createMemoryProjectStore({ clock, newId: () => `p${++seq}` });
    const purchase = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    const calls: string[] = [];
    const store = { ...purchase, newContract: async (id: string) => { if (failContract) throw new Error("FORBIDDEN"); return purchase.newContract(id); }, saveContract: async (...args: Parameters<typeof purchase.saveContract>) => { calls.push("save"); await purchase.saveContract(...args); } };
    const cover = await parseCoverWorkbook(await buildCover());
    const { project, steps } = await createFromCover({ store: projects, purchase: store, cover, today: "2026-12-17", code: cover.project.code, name: cover.project.name, address: "Đồng Nai", pm: null, selfPm: null,
      extras: { ownerName: "", confirmation: "tentative", site: { siteLat: null, siteLng: null, workStart: "08:00", workEnd: "17:00", lunchStart: "12:00", lunchEnd: "13:00" }, members: [] },
      storeCover: async (id) => { calls.push(`cover:${id}`); await storeCover(id); } });
    return { project, steps, calls, contracts: await purchase.listContracts(project.id), sheets: await purchase.listBudgetSheets(project.id) };
  };
  const attachStep = (steps: readonly { label: string }[]) => steps.find((step) => step.label === "Lưu cover file của dự án");

  it("lưu cover vào kho của dự án trước khi lập Confirm Contract (máy chủ tự gắn vào lần vừa lập)", async () => {
    const { project, steps, calls } = await run(async () => undefined);
    expect(calls).toEqual([`cover:${project.id}`, "save"]);
    expect(attachStep(steps)).toMatchObject({ ok: true });
  });

  it("tải tệp lỗi: báo rõ ở bước đính kèm, vẫn còn Confirm Contract và ngân sách nháp", async () => {
    const { steps, contracts, sheets } = await run(async () => { throw new Error("Không tải được tệp cover.xlsx: mất mạng"); });
    expect(attachStep(steps)).toMatchObject({ ok: false, detail: "Không tải được tệp cover.xlsx: mất mạng" });
    expect([contracts.length, sheets.length]).toEqual([1, 1]);
  });

  it("không lập được Confirm Contract thì cover vẫn nằm trong kho của dự án", async () => {
    const { project, steps, calls } = await run(async () => undefined, true);
    expect(calls).toEqual([`cover:${project.id}`]);
    expect(steps.find((step) => step.label.startsWith("Confirm Contract"))).toMatchObject({ ok: false });
  });
});
