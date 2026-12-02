import { describe, expect, it } from "vitest";
import { fixedClock } from "../../lib/clock";
import { createMemoryProjectStore } from "../projects/memoryProjectStore";
import { createMemoryPurchaseStore } from "./memoryPurchaseStore";

describe("memory purchase store", () => {
  it("PUR_05 full flow: draft → submit → approve → advance paid → order → receive → final paid → complete writes a project material expense", async () => {
    let seq = 0;
    const clock = fixedClock("2026-11-12T09:00:00+07:00");
    const projects = createMemoryProjectStore({ clock, newId: () => `p${++seq}` });
    const store = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    // Ngân sách theo mã đã duyệt (mã 177 Cable 10 triệu) thì đơn dự án mới gửi được
    const sheetId = await store.newBudgetSheet("proj-1");
    await store.saveBudgetSheet(sheetId, { confirmation: "confirmed", exchangeRate: 25_000, quoteNo: "", offerPrice: 0, contractValue: 0, note: "" }, [{ code: "177", nett: 8_000_000, budget: 10_000_000, supplier: "", contingency: 0, remark: "" }]);
    await store.submitBudgetSheet(sheetId);
    for (const step of await store.listSteps("budget", sheetId)) if (step.result === "pending") await store.sign(step.id, true, "");
    const draft = await store.saveDraft({ kind: "project", projectId: "proj-1", budgetCode: "177", advanceRequired: true, advancePct: 40, prepayRequired: false, title: "Ống đồng đợt 2", department: "", neededBy: null, deliveryAddress: "", supplier: "", supplierContact: "", supplierAddress: "", supplierPhone: "", supplierEmail: "", note: "", items: [{ id: "", name: "Ống đồng", spec: "D12", unit: "m", quantity: 100, unitPrice: 50_000 }] });
    expect(draft).toMatchObject({ code: "DH-2611-0001", status: "draft", totalEstimate: 5_000_000 });
    await expect(store.decide(draft.id, true, "")).rejects.toThrow("PO_BAD_STATUS");
    await store.submit(draft.id);
    await expect(store.decide(draft.id, true, "OK")).rejects.toThrow("PO_USE_CHAIN");
    const chain = await store.listSteps("purchase", draft.id);
    await expect(store.sign(chain[0]!.id, false, "x")).rejects.toThrow("PO_REASON_REQUIRED");
    for (const step of chain.filter((item) => item.role !== "admin_office")) await store.sign(step.id, true, step.role === "leader" ? "OK" : "");
    expect((await store.getOrder(draft.id))!.status).toBe("approved");
    // PO chỉ hiệu lực khi NCC ký nhận; NCC cần tạm ứng: chưa chi tạm ứng thì chưa đặt hàng được
    await expect(store.markOrdered(draft.id, "Vật tư Hòa Phát", "", null, "")).rejects.toThrow("PO_NOT_ISSUED");
    await store.issuePo(draft.id, "Vật tư Hòa Phát", "Anh Bình");
    await expect(store.requestPayment(draft.id, { kind: "advance", amount: 2_000_000, vatAmount: 0, invoiceNo: "", invoiceDate: null, payee: "", note: "" })).rejects.toThrow("PO_NOT_ACCEPTED");
    await store.supplierAccept(draft.id, "NCC ký ngày 13/11");
    await expect(store.markOrdered(draft.id, "Vật tư Hòa Phát", "", null, "")).rejects.toThrow("PO_ADVANCE_NOT_PAID");
    await store.requestPayment(draft.id, { kind: "advance", amount: 2_000_000, vatAmount: 0, invoiceNo: "", invoiceDate: null, payee: "Vật tư Hòa Phát", note: "" });
    const [advance] = await store.listPayments(draft.id);
    expect(advance).toMatchObject({ rfpNo: "RFP-2611-0001", invoiceNo: "tạm ứng", usesChain: true });
    await expect(store.pay(advance!.id, "Chuyển khoản", "")).rejects.toThrow("PO_PAYMENT_NOT_APPROVED");
    await expect(store.decidePayment(advance!.id, true, "")).rejects.toThrow("PO_USE_CHAIN");
    for (const step of await store.listSteps("payment", advance!.id)) await store.sign(step.id, true, "");
    await store.pay(advance!.id, "Chuyển khoản", "");
    await expect(store.markOrdered(draft.id, "", "", null, "")).rejects.toThrow("PO_SUPPLIER_REQUIRED");
    await store.markOrdered(draft.id, "Vật tư Hòa Phát", "0901", "2026-11-20", "");
    const order = (await store.getOrder(draft.id))!;
    await expect(store.receive(draft.id, [{ id: order.items[0]!.id, receivedQty: 100, acceptedQty: 95, note: "" }], "Nhận đủ")).rejects.toThrow("PO_RECEIPT_RECORD_REQUIRED");
    await store.receive(draft.id, [{ id: order.items[0]!.id, receivedQty: 100, acceptedQty: 95, note: "5 m móp" }], "Nhận đủ", { recordNo: "BBGN-01", signedByBoth: true });
    expect((await store.getOrder(draft.id))!.totalActual).toBe(4_750_000);
    // Thanh toán còn lại chỉ lập khi đã thu đủ chứng từ
    await expect(store.requestPayment(draft.id, { kind: "final", amount: 2_750_000, vatAmount: 220_000, invoiceNo: "HD001", invoiceDate: null, payee: "", note: "" })).rejects.toThrow("PO_FINAL_TOO_EARLY");
    await expect(store.complete(draft.id, "")).rejects.toThrow("PO_NOT_STOCKED");
    expect(await store.stockIn(draft.id, "", "Kho công trường", "")).toMatch(/^PNK-DH-/);
    await expect(store.receive(draft.id, [], "")).rejects.toThrow("PO_ALREADY_STOCKED");
    await expect(store.complete(draft.id, "")).rejects.toThrow("PO_DOCS_NOT_COLLECTED");
    await store.collectDocs(draft.id, "HĐ GTGT HD001, BBGN-01");
    await expect(store.requestPayment(draft.id, { kind: "final", amount: 3_000_000, vatAmount: 0, invoiceNo: "HD001", invoiceDate: null, payee: "", note: "" })).rejects.toThrow("PO_PAY_OVER");
    await store.requestPayment(draft.id, { kind: "final", amount: 2_750_000, vatAmount: 220_000, invoiceNo: "HD001", invoiceDate: "2026-11-20", payee: "Vật tư Hòa Phát", note: "" });
    await expect(store.complete(draft.id, "")).rejects.toThrow("PO_PAYMENTS_PENDING");
    const final = (await store.listPayments(draft.id)).find((payment) => payment.kind === "final")!;
    for (const step of await store.listSteps("payment", final.id)) await store.sign(step.id, true, "");
    await store.pay(final.id, "Chuyển khoản", "");
    await store.complete(draft.id, "");
    expect((await store.getOrder(draft.id))!.status).toBe("completed");
    expect((await projects.listExpenses("proj-1"))?.map((expense) => [expense.category, expense.amount, expense.status])).toEqual([["material", 4_750_000, "approved"]]);
    expect((await store.listEvents(draft.id)).map((event) => event.action)).toEqual(["submit", "sign:pic", "sign:technical", "sign:material", "sign:accounting", "approve", "issue_po", "supplier_accept",
      "payment_request:advance", "payment_sign:pic", "payment_sign:technical", "payment_sign:material", "payment_approve:advance", "paid:advance", "order", "receive",
      "stock_in", "collect_docs", "payment_request:final", "payment_sign:pic", "payment_sign:technical", "payment_sign:material", "payment_approve:final", "paid:final", "complete"]);
    await expect(store.cancel(draft.id, "Hủy thử")).rejects.toThrow("PO_CANCEL_TOO_LATE");
  });

  it("PRC_83 làm trước: thu chứng từ, đề nghị và ký thanh toán còn lại trước khi hàng về; chi chỉ sau khi nhận hàng; thực nhận ít hơn thì đề nghị bị trả về", async () => {
    let seq = 0;
    const clock = fixedClock("2026-12-02T09:00:00+07:00");
    const projects = createMemoryProjectStore({ clock, newId: () => `p${++seq}` });
    const store = createMemoryPurchaseStore({ clock, newId: () => `id${++seq}`, projects });
    const sheetId = await store.newBudgetSheet("proj-1");
    await store.saveBudgetSheet(sheetId, { confirmation: "confirmed", exchangeRate: 25_000, quoteNo: "", offerPrice: 0, contractValue: 0, note: "" }, [{ code: "177", nett: 8_000_000, budget: 10_000_000, supplier: "", contingency: 0, remark: "" }]);
    await store.submitBudgetSheet(sheetId);
    for (const step of await store.listSteps("budget", sheetId)) if (step.result === "pending") await store.sign(step.id, true, "");
    const { id } = await store.saveDraft({ kind: "project", projectId: "proj-1", budgetCode: "177", advanceRequired: false, advancePct: null, prepayRequired: false, title: "Van", department: "", neededBy: null, deliveryAddress: "", supplier: "", supplierContact: "", supplierAddress: "", supplierPhone: "", supplierEmail: "", note: "", items: [{ id: "", name: "Van", spec: "", unit: "cái", quantity: 10, unitPrice: 100_000 }] });
    const rfp = (amount: number) => store.requestPayment(id, { kind: "final", amount, vatAmount: 0, invoiceNo: "HD1", invoiceDate: null, payee: "", note: "" });
    await store.submit(id);
    await expect(store.collectDocs(id, "")).rejects.toThrow("PO_BAD_STATUS");
    for (const step of (await store.listSteps("purchase", id)).filter((item) => item.role !== "admin_office")) await store.sign(step.id, true, "");
    await expect(store.collectDocs(id, "")).rejects.toThrow("PO_NOT_ISSUED");
    await store.issuePo(id, "NCC A", "");
    await store.collectDocs(id, "CO/CQ gửi trước");
    await expect(rfp(1_000_000)).rejects.toThrow("PO_FINAL_TOO_EARLY");
    await store.markOrdered(id, "NCC A", "", null, "");
    await rfp(1_000_000);
    const first = (await store.listPayments(id))[0]!;
    for (const step of await store.listSteps("payment", first.id)) await store.sign(step.id, true, "");
    await expect(store.pay(first.id, "CK", "")).rejects.toThrow("PO_FINAL_NOT_RECEIVED");
    const item = (await store.getOrder(id))!.items[0]!;
    await store.receive(id, [{ id: item.id, receivedQty: 8, acceptedQty: 8, note: "" }], "", { recordNo: "BB1", signedByBoth: true });
    expect((await store.listPayments(id)).find((payment) => payment.id === first.id)!.status).toBe("rejected");
    await store.stockIn(id, "", "", "");
    await rfp(800_000);
    const second = (await store.listPayments(id)).find((payment) => payment.status === "requested")!;
    for (const step of await store.listSteps("payment", second.id)) await store.sign(step.id, true, "");
    await store.pay(second.id, "CK", "");
    await store.complete(id, "");
    expect((await store.getOrder(id))!.status).toBe("completed");
  });
});
