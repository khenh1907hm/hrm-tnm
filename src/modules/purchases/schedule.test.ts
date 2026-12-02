import { describe, expect, it } from "vitest";
import { fixedClock } from "../../lib/clock";
import { createMemoryPurchaseStore } from "../../repositories/purchases/memoryPurchaseStore";
import { allowedActions } from "./flow";
import { amendmentIssue, installmentRows, milestonePcts, nextInstallment, rescheduleIssue, scheduleIssue, scheduleOf, termsFields, type PaymentTerms } from "./schedule";
import type { PurchasePayment } from "./types";

const base = { status: "ordered" as const, totalEstimate: 10_000_000, totalActual: null, advanceRequired: true, advancePct: 30, prepayRequired: false, prepayPct: null, paymentDueMode: "tnm" as const, paymentDueDays: null };
const pay = (kind: PurchasePayment["kind"], amount: number, status: PurchasePayment["status"] = "paid") => ({ kind, amount, status });
const terms = (schedule: PaymentTerms["schedule"], extra: Partial<PaymentTerms> = {}): PaymentTerms => ({ schedule, paymentDueMode: "tnm", paymentDueDays: null, ...extra });
const item = (kind: PurchasePayment["kind"], pct: number, due: string | null = null) => ({ kind, pct, due, note: "" });

describe("lịch thanh toán nhiều đợt", () => {
  it("PRC_79 lịch mặc định theo % trên đơn; tổng phải 100%, mỗi đợt > 0%; số tiền làm tròn cộng dồn đúng tổng", () => {
    expect(scheduleOf(base)).toEqual([item("advance", 30), item("final", 70)]);
    expect(scheduleIssue(terms([item("advance", 30), item("final", 60)]))).toBe("PO_SCHEDULE_TOTAL");
    expect(scheduleIssue(terms([item("advance", 0), item("final", 100)]))).toBe("PO_SCHEDULE_PCT");
    expect(scheduleIssue(terms([]))).toBe("PO_SCHEDULE_COUNT");
    expect(scheduleIssue(terms([item("final", 100, "2027-02-30x")]))).toBe("PO_SCHEDULE_DUE");
    expect(scheduleIssue(terms([item("final", 100)], { paymentDueMode: "days", paymentDueDays: null }))).toBe("PO_DUE_DAYS");
    expect(scheduleIssue(terms([item("advance", 30), item("final", 35), item("final", 35)]))).toBeNull();
    // 3 đợt 33,33 / 33,33 / 33,34 của 1.000.001 đ: tổng vẫn đúng giá trị đơn
    const odd = { ...base, totalEstimate: 1_000_001, paymentSchedule: [item("final", 33.33), item("final", 33.33), item("final", 33.34)] };
    const rows = installmentRows(odd, [], "2027-01-01");
    expect(rows.reduce((sum, row) => sum + row.amount, 0)).toBe(1_000_001);
  });

  it("PRC_79 tiền đã chi / đang chờ dồn lần lượt vào các đợt của mốc; quá hạn khi qua hạn mà còn tiền", () => {
    const order = { ...base, paymentSchedule: [item("advance", 30), item("final", 35, "2027-01-15"), item("final", 35, "2027-02-15")] };
    const rows = installmentRows(order, [pay("advance", 3_000_000), pay("final", 2_000_000), pay("final", 1_000_000, "requested"), pay("final", 500_000, "rejected")], "2027-01-20");
    expect(rows.map((row) => [row.amount, row.paid, row.pending, row.remaining, row.state])).toEqual([
      [3_000_000, 3_000_000, 0, 0, "paid"],
      [3_500_000, 2_000_000, 1_000_000, 500_000, "overdue"],
      [3_500_000, 0, 0, 3_500_000, "open"],
    ]);
    expect(nextInstallment(rows, "final")?.index).toBe(1);
    expect(termsFields(terms(order.paymentSchedule))).toMatchObject({ advanceRequired: true, advancePct: 30, prepayRequired: false, prepayPct: null });
  });

  it("PRC_80 đổi hạn / chia đợt phải giữ % từng mốc; đổi % thì phải lập phụ lục", () => {
    expect(rescheduleIssue(base, terms([item("advance", 30), item("final", 35, "2027-01-15"), item("final", 35)]))).toBeNull();
    expect(rescheduleIssue(base, terms([item("advance", 20), item("final", 80)]))).toBe("PO_RESCHEDULE_CHANGES_TERMS");
    expect(rescheduleIssue(base, terms([item("advance", 30), item("final", 70)]))).toBe("PO_AMEND_NO_CHANGE");
    expect(rescheduleIssue({ ...base, status: "completed" }, terms([item("advance", 30), item("final", 35), item("final", 35)]))).toBe("PO_BAD_STATUS");
    const me = { userId: "u2", isAdmin: false, isApprover: false, isPayer: true, seesAll: false };
    expect(allowedActions({ ...base, requesterId: "u1" }, me).has("reschedule")).toBe(true);
    expect(allowedActions({ ...base, requesterId: "u1" }, { ...me, isPayer: false }).has("reschedule")).toBe(false);
  });

  it("PRC_81 phụ lục: mốc mới không thấp hơn số đã đề nghị; đã nhận hàng thì không tăng phần trước nhận hàng", () => {
    const paid = [pay("advance", 3_000_000)];
    expect(amendmentIssue(base, paid, terms([item("advance", 20), item("final", 80)]))).toBe("PO_AMEND_BELOW_PAID");
    expect(amendmentIssue(base, paid, terms([item("advance", 30), item("prepayment", 20), item("final", 50)]))).toBeNull();
    expect(amendmentIssue({ ...base, status: "received" }, paid, terms([item("advance", 30), item("prepayment", 20), item("final", 50)]))).toBe("PO_PREPAY_TOO_LATE");
    expect(amendmentIssue(base, [], terms([item("advance", 10), item("final", 45), item("final", 45)]))).toBeNull();
    expect(milestonePcts([item("final", 45), item("final", 45), item("advance", 10)])).toEqual({ advance: 10, prepayment: 0, final: 90 });
  });

  it("PRC_82 phụ lục đang chờ: chặn đề nghị thanh toán mới, đổi hạn, phụ lục khác, hoàn tất", () => {
    const me = { userId: "u1", isAdmin: true, isApprover: true, isPayer: true, seesAll: true };
    const order = { ...base, requesterId: "u1", pendingAmendmentId: "a1" };
    const actions = allowedActions(order, me);
    for (const action of ["requestAdvance", "requestFinal", "reschedule", "amend"] as const) expect(actions.has(action)).toBe(false);
    expect(amendmentIssue(order, [], terms([item("final", 100)]))).toBe("PO_AMEND_PENDING");
  });
});

describe("điều chỉnh thanh toán trên store demo", () => {
  /** Đơn văn phòng đã duyệt, đặt hàng: tạm ứng 30% (đã chi) · sau nhận hàng 70%. */
  async function orderedOffice() {
    let seq = 0;
    const store = createMemoryPurchaseStore({ clock: fixedClock("2026-12-02T09:00:00+07:00"), newId: () => `id${++seq}` });
    const draft = await store.saveDraft({ kind: "office", projectId: null, budgetCode: null, advanceRequired: true, advancePct: 30, prepayRequired: false, prepayPct: null, paymentDueMode: "tnm", paymentDueDays: null, vatRate: 8,
      title: "Máy in", department: "VP", neededBy: null, deliveryAddress: "", supplier: "NCC A", supplierContact: "", supplierAddress: "", supplierPhone: "", supplierEmail: "", note: "",
      items: [{ id: "", name: "Máy in", spec: "", unit: "cái", quantity: 1, unitPrice: 10_000_000 }] });
    await store.submit(draft.id);
    await store.decide(draft.id, true, "");
    await store.requestPayment(draft.id, { kind: "advance", amount: 3_000_000, vatAmount: 0, invoiceNo: "", invoiceDate: null, payee: "", note: "" });
    const [advance] = await store.listPayments(draft.id);
    await store.decidePayment(advance!.id, true, "");
    await store.pay(advance!.id, "CK", "");
    await store.markOrdered(draft.id, "NCC A", "", null, "");
    return { store, id: draft.id };
  }

  it("PRC_80 đổi hạn / chia đợt áp dụng ngay, lưu lịch sử, % từng mốc không đổi", async () => {
    const { store, id } = await orderedOffice();
    await expect(store.reschedule(id, terms([item("advance", 30), item("final", 35, "2027-01-15"), item("final", 35, "2027-02-15")]), "")).rejects.toThrow("PO_REASON_REQUIRED");
    await store.reschedule(id, terms([item("advance", 30), item("final", 35, "2027-01-15"), item("final", 35, "2027-02-15")]), "Thiếu tiền tháng 1");
    const order = (await store.getOrder(id))!;
    expect(order.paymentSchedule).toHaveLength(3);
    expect([order.advancePct, order.prepayRequired, order.termsRevision ?? 0]).toEqual([30, false, 0]);
    expect((await store.listAmendments(id))[0]).toMatchObject({ kind: "reschedule", status: "approved" });
    expect((await store.listEvents(id)).at(-1)?.action).toBe("reschedule");
  });

  it("PRC_81 PRC_82 phụ lục: chờ duyệt chặn đề nghị thanh toán; duyệt thì áp dụng PL01; trả về giữ điều kiện cũ", async () => {
    const { store, id } = await orderedOffice();
    const next = terms([item("advance", 30), item("prepayment", 20), item("final", 50)]);
    await expect(store.requestAmendment(id, terms([item("advance", 10), item("final", 90)]), "supplier", "NCC đổi")).rejects.toThrow("PO_AMEND_BELOW_PAID");
    const first = await store.requestAmendment(id, next, "supplier", "NCC yêu cầu trả 20% trước giao");
    expect((await store.getOrder(id))!.pendingAmendmentId).toBe(first);
    await expect(store.requestPayment(id, { kind: "prepayment", amount: 1_000_000, vatAmount: 0, invoiceNo: "HD1", invoiceDate: null, payee: "", note: "" })).rejects.toThrow("PO_AMEND_PENDING");
    await expect(store.decideAmendment(first, false, "")).rejects.toThrow("PO_REASON_REQUIRED");
    await store.decideAmendment(first, false, "Chưa đồng ý");
    let order = (await store.getOrder(id))!;
    expect([order.pendingAmendmentId, order.prepayRequired]).toEqual([null, false]);

    const second = await store.requestAmendment(id, next, "supplier", "NCC yêu cầu lại");
    await store.decideAmendment(second, true, "OK");
    order = (await store.getOrder(id))!;
    expect([order.prepayRequired, order.prepayPct, order.termsRevision, order.pendingAmendmentId]).toEqual([true, 20, 2, null]);
    expect((await store.listAmendments(id)).map((change) => [change.number.slice(-4), change.status])).toEqual([["PL02", "approved"], ["PL01", "rejected"]]);
    // Theo điều kiện mới: đề nghị thanh toán trước giao 20% được
    await store.requestPayment(id, { kind: "prepayment", amount: 2_000_000, vatAmount: 0, invoiceNo: "HD1", invoiceDate: null, payee: "", note: "" });
    await expect(store.requestPayment(id, { kind: "prepayment", amount: 1, vatAmount: 0, invoiceNo: "HD1", invoiceDate: null, payee: "", note: "" })).rejects.toThrow("PO_PREPAY_OVER_PCT");
  });

  it("PRC_82 hủy đơn khi phụ lục đang chờ thì rút luôn phụ lục; người lập rút được phụ lục", async () => {
    const { store, id } = await orderedOffice();
    const change = await store.requestAmendment(id, terms([item("advance", 30), item("final", 35), item("final", 35)]), "cash", "Giãn thanh toán");
    await store.cancelAmendment(change, "Đổi ý");
    expect((await store.getOrder(id))!.pendingAmendmentId).toBeNull();
    const again = await store.requestAmendment(id, terms([item("advance", 30), item("final", 35), item("final", 35)]), "cash", "Giãn thanh toán");
    await store.cancel(id, "Hủy đơn");
    expect((await store.listAmendments(id)).find((item) => item.id === again)?.status).toBe("cancelled");
  });
});

