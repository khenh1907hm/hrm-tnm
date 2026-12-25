import { describe, expect, it } from "vitest";
import { createFromCover, updateFromCover } from "../../app/_components/projects/coverCreate";
import { fixedClock } from "../../lib/clock";
import { createMemoryProjectStore } from "../../repositories/projects/memoryProjectStore";
import { createMemoryPurchaseStore } from "../../repositories/purchases/memoryPurchaseStore";
import type { CoverImport } from "./coverImport";
import { coverInfo, coverTarget, planCoverUpdate, withoutRepeats } from "./coverUpdate";

const line = (code: string, budget: number, more = {}) => ({ code, nett: budget, budget, supplier: "", contingency: 0, remark: "", ...more });
const cover = (more: Partial<CoverImport> = {}): CoverImport => ({
  project: { code: "PR-1", name: "Murata", customerName: "Taikisha", address: "Đồng Nai", plannedStart: "2026-09-17", plannedEnd: "2026-10-17" },
  contract: { quoteNo: "Q-1 R0", quoteDate: "2026-09-17", quoteValue: 10_000_000, confirmedValue: 10_000_000, customerName: "Taikisha" },
  budget: { lines: [line("182", 6_000_000), line("399", 2_000_000)], quoteNo: "Q-1 R0", exchangeRate: 25_000, offerPrice: 10_000_000, contractValue: 10_000_000 },
  items: [], sheets: { quote: "TVE", boq: null, budget: "BS" }, ...more,
});
const next = cover({
  project: { ...cover().project, name: "Murata 2", plannedEnd: "2026-11-17" },
  contract: { quoteNo: "Q-1 R1", quoteValue: 12_000_000, confirmedValue: 12_000_000, customerName: "" },
  budget: { lines: [line("182", 7_000_000), line("221", 1_000_000)], quoteNo: "", exchangeRate: 26_000, offerPrice: 0, contractValue: 12_000_000 },
});

async function setup() {
  let seq = 0;
  const clock = fixedClock("2026-12-17T09:00:00+07:00"), newId = () => `id${++seq}`;
  const store = createMemoryProjectStore({ clock, newId });
  const purchase = createMemoryPurchaseStore({ clock, newId, projects: store });
  const { project } = await createFromCover({ store, purchase, cover: cover(), today: "2026-12-17", code: "PR-1", name: "Murata", address: "Đồng Nai", pm: null, selfPm: null,
    extras: { ownerName: "Murata VN", confirmation: "confirmed", site: { siteLat: null, siteLng: null, workStart: "08:00", workEnd: "17:00", lunchStart: "12:00", lunchEnd: "13:00" }, members: [] }, storeCover: async () => undefined });
  const saved: string[] = [];
  const read = async () => ({ project: (await store.listProjects()).find((item) => item.id === project.id)!, contracts: await purchase.listContracts(project.id), sheets: await purchase.listBudgetSheets(project.id) });
  const update = async (file: CoverImport, parts = { project: true, contract: true, budget: true }, storeCover = async (id: string) => { saved.push(id); }) => {
    const current = await read();
    return updateFromCover({ store, purchase, cover: file, project: current.project, plan: planCoverUpdate(file, current), parts, storeCover });
  };
  return { purchase, read, update, saved, project };
}

describe("PRC_85 import cover lên dự án đã có", () => {
  it("ghi thẳng vào lần nháp đang có, không sinh thêm lần; ô cover trống giữ phần nhập tay", async () => {
    const { read, update, saved, project } = await setup();
    const steps = await update(next);
    expect(steps.every((step) => step.ok)).toBe(true);
    expect(saved).toEqual([project.id]);
    const { project: after, contracts, sheets } = await read();
    expect(after).toMatchObject({ name: "Murata 2", plannedEnd: "2026-11-17", customerName: "Taikisha", address: "Đồng Nai" });
    expect(contracts).toHaveLength(1);
    expect(contracts[0]).toMatchObject({ quoteNo: "Q-1 R1", confirmedValue: 12_000_000, customerName: "Taikisha", ownerName: "Murata VN", confirmation: "confirmed" });
    expect(sheets).toHaveLength(1);
    expect(sheets[0]).toMatchObject({ exchangeRate: 26_000, offerPrice: 10_000_000, contractValue: 12_000_000, quoteNo: "Q-1 R1" });
    expect(sheets[0]!.lines.map((item) => [item.code, item.budget])).toEqual([["182", 7_000_000], ["221", 1_000_000]]);
  });

  it("import lại đúng cover cũ: không có gì thay đổi", async () => {
    const { read } = await setup();
    const plan = planCoverUpdate(cover(), await read());
    expect([plan.project.changes, plan.contract.changes, plan.budget.changes]).toEqual([[], [], []]);
  });

  it("lần đang ký giữ nguyên, phần bỏ chọn không ghi", async () => {
    const { purchase, read, update } = await setup();
    const { contracts } = await read();
    await purchase.submitContract(contracts[0]!.id);
    expect((await update(next, { project: false, contract: true, budget: false })).map((step) => step.label)).toEqual(["Lưu cover mới làm bản hiện hành"]);
    const after = await read();
    expect(after.contracts[0]).toMatchObject({ status: "submitted", quoteNo: "Q-1 R0" });
    expect(after.project.name).toBe("Murata");
    expect(after.sheets[0]!.exchangeRate).toBe(25_000);
  });

  it("lưu tệp lỗi thì dừng, chưa đổi dữ liệu nào", async () => {
    const { read, update } = await setup();
    await expect(update(next, undefined, async () => { throw new Error("mất mạng"); })).rejects.toThrow("mất mạng");
    expect((await read()).contracts[0]!.quoteNo).toBe("Q-1 R0");
  });

  it("dự án chưa có phiếu nào: lập lần 1", async () => {
    const { purchase, read, update } = await setup();
    const before = await read();
    await purchase.deleteContract(before.contracts[0]!.id); await purchase.deleteBudgetSheet(before.sheets[0]!.id);
    expect((await update(next)).map((step) => step.label)).toEqual(expect.arrayContaining(["Lập lần Confirm Contract mới theo cover", "Lập lần ngân sách mới theo cover"]));
    expect((await read()).contracts[0]).toMatchObject({ revision: 1, quoteNo: "Q-1 R1" });
  });

  it("chọn lần ghi vào theo trạng thái của lần mới nhất", () => {
    const at = (revision: number, status: "draft" | "submitted" | "approved" | "rejected" | "superseded") => ({ revision, status });
    expect(coverTarget([])).toEqual({ mode: "new", item: null });
    expect(coverTarget([at(1, "superseded"), at(2, "approved")])).toEqual({ mode: "new", item: at(2, "approved") });
    expect(coverTarget([at(1, "approved"), at(2, "draft")])).toMatchObject({ mode: "edit", item: { revision: 2 } });
    expect(coverTarget([at(1, "rejected")])).toMatchObject({ mode: "edit" });
    expect(coverTarget([at(3, "submitted")])).toMatchObject({ mode: "locked" });
  });

  it("bảng thay đổi ghi rõ cũ → mới, mã thêm, mã bỏ, đổi NCC", async () => {
    const current = await (await setup()).read();
    const plan = planCoverUpdate(next, current);
    expect(plan.project.changes).toContainEqual({ label: "Ngày kết thúc (dự kiến)", from: "17/10/2026", to: "17/11/2026" });
    expect(plan.contract.changes).toContainEqual({ label: "Giá trị xác nhận", from: "10.000.000 đ", to: "12.000.000 đ" });
    expect(plan.budget.changes).toEqual([
      { label: "Mã 182", from: "6.000.000 đ", to: "7.000.000 đ" }, { label: "Mã 221", from: "", to: "1.000.000 đ" },
      { label: "Mã 399", from: "2.000.000 đ", to: "bỏ (cover không có mã này)" }, { label: "Tỷ giá", from: "25.000", to: "26.000" },
    ]);
    const base = cover().budget!;
    for (const more of [{ supplier: "NCC A" }, { nett: 1 }, { contingency: 5 }, { remark: "x" }])
      expect(planCoverUpdate(cover({ budget: { ...base, lines: [line("182", 6_000_000, more), line("399", 2_000_000)] } }), current).budget.changes).toEqual([{ label: "Mã 182", from: "", to: "đổi giá gốc, NCC, dự phòng hoặc ghi chú" }]);
    expect(planCoverUpdate(cover({ budget: null }), current).budget.changes).toEqual([]);
    expect(planCoverUpdate(next, { ...current, contracts: [], sheets: [] }).budget.changes[0]).toEqual({ label: "Tổng ngân sách", from: "", to: "8.000.000 đ" });
    expect(planCoverUpdate(next, { ...current, contracts: [] }).contract.changes[0]).toEqual({ label: "Báo giá số", from: "", to: "Q-1 R1" });
  });

  it("tóm tắt lưu cùng cover; cùng một tệp chỉ gộp một lần", () => {
    expect(coverInfo(cover())).toEqual({ quoteNo: "Q-1 R0", quoteDate: "2026-09-17", customerName: "Taikisha", value: 10_000_000, plannedStart: "2026-09-17", plannedEnd: "2026-10-17", budgetTotal: 8_000_000, budgetCodes: 2 });
    expect(coverInfo(cover({ contract: {}, budget: null }))).toMatchObject({ quoteNo: "", quoteDate: null, value: 0, budgetTotal: null, budgetCodes: 0 });
    const file = (id: string, fileName: string, sizeBytes: number) => ({ id, fileName, sizeBytes });
    expect(withoutRepeats([file("a", "c.xlsx", 9), file("b", "c.xlsx", 9), file("c", "c.xlsx", 8)]).map((item) => item.id)).toEqual(["a", "c"]);
  });
});
