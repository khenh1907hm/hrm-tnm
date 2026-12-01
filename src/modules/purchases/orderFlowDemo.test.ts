import { describe, expect, it } from "vitest";
import { fixedClock } from "../../lib/clock";
import { createMemoryProjectStore } from "../../repositories/projects/memoryProjectStore";
import { createMemoryPurchaseStore } from "../../repositories/purchases/memoryPurchaseStore";
import { orderPath, type PathStep } from "./flow";

/**
 * Chạy hết quy trình đặt hàng dự án theo báo giá demo (Viễn Tin Nam Long, cáp Benka 200 m, 20.000 đ/m trước VAT,
 * chuyển khoản 100% trước khi nhận hàng) và kiểm tra thanh tiến trình sau từng bước:
 * luôn đúng một bước "đang dừng" (xanh dương) cho tới khi xong, "Hoàn tất" chỉ xanh lá khi đơn hoàn tất.
 */
const clock = fixedClock("2026-11-12T09:00:00+07:00");
const current = (steps: PathStep[]) => steps.filter((step) => step.state === "current").map((step) => step.key);
const stateOf = (steps: PathStep[], key: string) => steps.find((step) => step.key === key)?.state;

describe("quy trình đặt hàng demo: thanh tiến trình từng bước", () => {
  it("YCVT → POD → ký → PO → đặt hàng → thanh toán trước giao 100% → nhận hàng → nhập kho → chứng từ → hoàn tất", async () => {
    let seq = 0;
    const projects = createMemoryProjectStore({ clock });
    const store = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    const signAll = async (docType: Parameters<typeof store.listSteps>[0], docId: string) => {
      for (const step of await store.listSteps(docType, docId)) if (step.result === "pending") await store.sign(step.id, true, "");
    };
    // Ngân sách 177 CABLE đã duyệt
    const sheet = await store.newBudgetSheet("proj-1");
    await store.saveBudgetSheet(sheet, { confirmation: "confirmed", exchangeRate: 26_500, quoteNo: "TNM Q-DEMO-01-2026", offerPrice: 9_500_000, contractValue: 9_000_000, note: "" },
      [{ code: "177", nett: 4_000_000, budget: 4_500_000, supplier: "Viễn Tin Nam Long", contingency: 0, remark: "" }]);
    await store.submitBudgetSheet(sheet);
    await signAll("budget", sheet);

    // YCVT → ký → Làm POD
    const request = await store.saveMaterialRequest({ projectId: "proj-1", requestedOn: "2026-11-12", note: "", items: [
      { id: "tmp-1", name: "Cáp tín hiệu chống nhiễu Shielded twisted Benka", spec: "1x2x18 AWG, 2 x 1.5mm (Benka 177 1218)", maker: "Benka", unit: "Mét", quantity: 200, neededOn: "2026-12-05", note: "", budgetCode: "177" },
    ] });
    await store.submitMaterialRequest(request);
    await signAll("material", request);
    const podId = await store.orderFromGroup(request, "177");

    const path = async () => {
      const order = (await store.getOrder(podId))!;
      return orderPath(order, await store.listPayments(podId));
    };
    const check = async (label: string, expected: string[]) => {
      const steps = await path();
      expect(current(steps), label).toEqual(expected);
      return steps;
    };

    // POD: điền NCC, giá trước VAT, điều kiện thanh toán 100% trước nhận hàng
    const pod = (await store.getOrder(podId))!;
    await store.saveDraft({ ...pod, id: podId, supplier: "Công ty TNHH Viễn Tin Nam Long", supplierContact: "Phòng kinh doanh", advanceRequired: false, advancePct: null, prepayRequired: true, prepayPct: 100,
      items: pod.items.map((item) => ({ ...item, unitPrice: 20_000 })) });
    let steps = await check("POD nháp", ["draft"]);
    expect(stateOf(steps, "completed")).toBe("todo");
    expect(steps.map((step) => step.key)).toEqual(expect.arrayContaining(["prepayment", "prepayment_pay"]));
    expect(steps.map((step) => step.key)).not.toContain("final"); // 100% trước nhận hàng: không còn thanh toán sau

    await store.submit(podId);
    steps = await check("Đã gửi ký", ["submitted"]);
    await signAll("purchase", podId);
    steps = await check("Duyệt xong, chờ PO", ["po"]);
    expect(stateOf(steps, "completed")).toBe("todo");

    await store.issuePo(podId, "Công ty TNHH Viễn Tin Nam Long", "Phòng kinh doanh");
    await store.supplierAccept(podId, "NCC ký PO");
    await store.markOrdered(podId, "Công ty TNHH Viễn Tin Nam Long", "Phòng kinh doanh", "2026-11-14", "");
    steps = await check("Đã đặt hàng: chờ đề nghị thanh toán trước giao", ["prepayment"]);

    await store.requestPayment(podId, { kind: "prepayment", amount: 4_000_000, vatAmount: 320_000, invoiceNo: "HD-DEMO-0001", invoiceDate: "2026-11-13", payee: "Viễn Tin Nam Long", note: "" });
    const [payment] = await store.listPayments(podId);
    await signAll("payment", payment!.id);
    steps = await check("Đề nghị đã duyệt: chờ kế toán chi", ["prepayment_pay"]);
    await store.pay(payment!.id, "Chuyển khoản", "");
    steps = await check("Đã chi: chờ nhận hàng", ["received"]);
    expect(stateOf(steps, "completed")).toBe("todo");

    const order = (await store.getOrder(podId))!;
    await store.receive(podId, order.items.map((item) => ({ id: item.id, receivedQty: 200, acceptedQty: 200, note: "" })), "Nhận đủ", { recordNo: "BBGN-DEMO-01", signedByBoth: true });
    steps = await check("Đã nhận: chờ nhập kho", ["stocked"]);
    await store.stockIn(podId, "", "Kho công trường", "");
    steps = await check("Đã nhập kho: chờ chứng từ", ["docs"]);
    await store.collectDocs(podId, "Hóa đơn + biên bản giao nhận");
    steps = await check("Đủ chứng từ: chờ hoàn tất", ["completed"]);
    expect(stateOf(steps, "completed")).toBe("current");

    await store.complete(podId, "");
    steps = await path();
    expect(current(steps)).toEqual([]);
    expect(stateOf(steps, "completed")).toBe("done");
  });

  it("tạm ứng 30% + sau nhận hàng 70%: tạm ứng → đặt hàng → nhận hàng → nhập kho → chứng từ → đề nghị thanh toán → chi → hoàn tất", async () => {
    let seq = 0;
    const projects = createMemoryProjectStore({ clock });
    const store = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    const signAll = async (docType: Parameters<typeof store.listSteps>[0], docId: string) => {
      for (const step of await store.listSteps(docType, docId)) if (step.result === "pending") await store.sign(step.id, true, "");
    };
    const sheet = await store.newBudgetSheet("proj-1");
    await store.saveBudgetSheet(sheet, { confirmation: "confirmed", exchangeRate: 26_500, quoteNo: "", offerPrice: 0, contractValue: 9_000_000, note: "" },
      [{ code: "177", nett: 4_000_000, budget: 4_500_000, supplier: "", contingency: 0, remark: "" }]);
    await store.submitBudgetSheet(sheet);
    await signAll("budget", sheet);
    const order = await store.saveDraft({ kind: "project", projectId: "proj-1", budgetCode: "177", advanceRequired: true, advancePct: 30, prepayRequired: false, prepayPct: null, title: "Cáp Benka", department: "", neededBy: null, deliveryAddress: "", supplier: "Viễn Tin Nam Long", supplierContact: "", supplierAddress: "", supplierPhone: "", supplierEmail: "", note: "", items: [{ id: "", name: "Cáp", spec: "", unit: "Mét", quantity: 200, unitPrice: 20_000 }] });
    const id = order.id;
    const now = async () => current(orderPath((await store.getOrder(id))!, await store.listPayments(id)));
    await store.submit(id); await signAll("purchase", id);
    expect(await now()).toEqual(["po"]);
    await store.issuePo(id, "Viễn Tin Nam Long", ""); await store.supplierAccept(id, "");
    expect(await now()).toEqual(["advance"]);
    await store.requestPayment(id, { kind: "advance", amount: 1_200_000, vatAmount: 0, invoiceNo: "", invoiceDate: null, payee: "Viễn Tin Nam Long", note: "" });
    const advance = (await store.listPayments(id))[0]!;
    await signAll("payment", advance.id);
    expect(await now()).toEqual(["advance_pay"]);
    await store.pay(advance.id, "Chuyển khoản", "");
    expect(await now()).toEqual(["ordered"]);
    await store.markOrdered(id, "Viễn Tin Nam Long", "", "2026-11-14", "");
    expect(await now()).toEqual(["ordered"]);
    const placed = (await store.getOrder(id))!;
    await store.receive(id, placed.items.map((item) => ({ id: item.id, receivedQty: 200, acceptedQty: 200, note: "" })), "", { recordNo: "BBGN-2", signedByBoth: true });
    expect(await now()).toEqual(["stocked"]);
    await store.stockIn(id, "", "Kho", "");
    expect(await now()).toEqual(["docs"]);
    await store.collectDocs(id, "");
    expect(await now()).toEqual(["final"]);
    // Mới chi tạm ứng 30%: chưa hoàn tất được, phải đề nghị và chi 70% còn lại
    await expect(store.complete(id, "")).rejects.toThrow("PO_UNPAID");
    await store.requestPayment(id, { kind: "final", amount: 2_800_000, vatAmount: 320_000, invoiceNo: "HD-2", invoiceDate: "2026-11-15", payee: "Viễn Tin Nam Long", note: "" });
    const final = (await store.listPayments(id)).find((payment) => payment.kind === "final")!;
    await signAll("payment", final.id);
    expect(await now()).toEqual(["final_pay"]);
    await store.pay(final.id, "Chuyển khoản", "");
    expect(await now()).toEqual(["completed"]);
    await store.complete(id, "");
    expect(await now()).toEqual([]);
  });

  it("trả sau nhận hàng 100%: phát hành PO là đặt hàng được, NCC ký xác nhận không bắt buộc", async () => {
    let seq = 0;
    const projects = createMemoryProjectStore({ clock });
    const store = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    const signAll = async (docType: Parameters<typeof store.listSteps>[0], docId: string) => {
      for (const step of await store.listSteps(docType, docId)) if (step.result === "pending") await store.sign(step.id, true, "");
    };
    const sheet = await store.newBudgetSheet("proj-1");
    await store.saveBudgetSheet(sheet, { confirmation: "confirmed", exchangeRate: 26_500, quoteNo: "", offerPrice: 0, contractValue: 9_000_000, note: "" },
      [{ code: "177", nett: 4_000_000, budget: 4_500_000, supplier: "", contingency: 0, remark: "" }]);
    await store.submitBudgetSheet(sheet);
    await signAll("budget", sheet);
    const order = await store.saveDraft({ kind: "project", projectId: "proj-1", budgetCode: "177", advanceRequired: false, advancePct: null, prepayRequired: false, prepayPct: null, title: "Cáp Benka", department: "", neededBy: null, deliveryAddress: "", supplier: "Viễn Tin Nam Long", supplierContact: "", supplierAddress: "", supplierPhone: "", supplierEmail: "", note: "", items: [{ id: "", name: "Theo báo giá số 9058221", spec: "", unit: "Gói", quantity: 1, unitPrice: 4_000_000 }] });
    const id = order.id;
    const now = async () => current(orderPath((await store.getOrder(id))!, await store.listPayments(id)));
    await store.submit(id); await signAll("purchase", id);
    expect(await now()).toEqual(["po"]);
    await store.issuePo(id, "Viễn Tin Nam Long", "");
    // Không chờ NCC ký: bước PO xong, đang ở Theo dõi / đặt hàng
    expect(await now()).toEqual(["ordered"]);
    await store.markOrdered(id, "Viễn Tin Nam Long", "", "2026-11-14", "");
    expect((await store.getOrder(id))!.status).toBe("ordered");
  });
});
