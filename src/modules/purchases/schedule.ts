/**
 * Lịch thanh toán nhiều đợt của một đơn và điều chỉnh sau khi đơn đã duyệt (migration 20261231130000_purchase_payment_amendments.sql).
 *
 * Mỗi đợt thuộc một mốc: tạm ứng, trước nhận hàng, sau nhận hàng. Một mốc có thể chia nhiều đợt (vd sau nhận hàng 2 lần 35%).
 * Tổng % của mỗi mốc vẫn ghi vào advancePct / prepayPct như cũ nên các bước của đơn và giới hạn đề nghị thanh toán không đổi.
 *
 * Hai cách điều chỉnh:
 *  1) Đổi hạn / chia đợt (reschedule): % của từng mốc giữ nguyên, chỉ tách đợt, đổi hạn, đổi cách tính hạn sau nhận hàng.
 *     Kế toán, người duyệt, phụ trách dự án hoặc Admin làm ngay, ghi lý do vào nhật ký.
 *  2) Phụ lục PO (amendment): đổi % các mốc, thêm / bỏ tạm ứng, trước nhận hàng... Đi ký duyệt lại như đơn (sếp ký), chờ ký thì
 *     không lập đề nghị thanh toán mới. Duyệt xong đơn lên phiên bản mới (PL01, PL02…), các khoản đã chi giữ nguyên.
 */
import { paymentSplit } from "./flow";
import type { PaymentDueMode, PaymentKind, PurchaseOrder, PurchasePayment } from "./types";

export type Installment = { kind: PaymentKind; pct: number; /** Hạn trả (yyyy-mm-dd); null: theo mốc (sau nhận hàng tính từ ngày đủ chứng từ). */ due: string | null; note: string };
export type PaymentTerms = { schedule: Installment[]; paymentDueMode: PaymentDueMode; paymentDueDays: number | null };

export type AmendmentKind = "reschedule" | "amendment";
export type AmendmentReason = "cash" | "supplier" | "other";
export const AMENDMENT_REASON_LABELS: Record<AmendmentReason, string> = { cash: "Công ty thiếu tiền / cần giãn thanh toán", supplier: "Nhà cung cấp yêu cầu thay đổi", other: "Lý do khác" };
export type AmendmentStatus = "submitted" | "approved" | "rejected" | "cancelled";
export const AMENDMENT_STATUS_LABELS: Record<AmendmentStatus, string> = { submitted: "Chờ ký duyệt", approved: "Đã duyệt, đang áp dụng", rejected: "Bị trả về", cancelled: "Đã rút" };

export type PurchaseAmendment = {
  id: string;
  orderId: string;
  kind: AmendmentKind;
  /** Số phụ lục (1, 2…); đổi hạn / chia đợt là 0. */
  revision: number;
  /** Số phụ lục, vd "PO-2612-0003-PL01"; đổi hạn để trống. */
  number: string;
  reasonKind: AmendmentReason;
  reason: string;
  oldTerms: PaymentTerms;
  newTerms: PaymentTerms;
  status: AmendmentStatus;
  usesChain: boolean;
  /** Người lập (rút được phụ lục khi đang chờ ký). */
  requestedBy: string | null;
  requestedByName: string;
  requestedAt: string;
  decidedAt: string | null;
  decisionNote: string;
};

export const MILESTONE_LABELS: Record<PaymentKind, string> = { advance: "Tạm ứng", prepayment: "Trước nhận hàng", final: "Sau nhận hàng" };
const RANK: Record<PaymentKind, number> = { advance: 0, prepayment: 1, final: 2 };
const KINDS: readonly PaymentKind[] = ["advance", "prepayment", "final"];
export const MAX_INSTALLMENTS = 12;
const round2 = (value: number) => Math.round(value * 100) / 100;
const isDate = (value: string) => /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

type TermsOrder = Partial<Pick<PurchaseOrder, "advanceRequired" | "advancePct" | "prepayRequired" | "prepayPct" | "paymentDueMode" | "paymentDueDays" | "paymentSchedule">>;

/** Lịch theo điều kiện cũ của đơn: mỗi mốc một đợt. */
export function defaultSchedule(order: TermsOrder): Installment[] {
  const split = paymentSplit(order);
  return ([["advance", split.advance], ["prepayment", split.prepay], ["final", split.final]] as const)
    .filter(([, pct]) => pct > 0).map(([kind, pct]) => ({ kind, pct, due: null, note: "" }));
}
/** Xếp các đợt theo mốc (tạm ứng → trước nhận hàng → sau nhận hàng), giữ thứ tự trong cùng mốc. */
export const sortSchedule = (schedule: readonly Installment[]): Installment[] =>
  schedule.map((item, index) => ({ item, index })).sort((a, b) => RANK[a.item.kind] - RANK[b.item.kind] || a.index - b.index).map(({ item }) => item);
/** Lịch đang áp dụng của đơn. */
export function scheduleOf(order: TermsOrder): Installment[] {
  return order.paymentSchedule && order.paymentSchedule.length ? sortSchedule(order.paymentSchedule) : defaultSchedule(order);
}
export function termsOf(order: TermsOrder): PaymentTerms {
  return { schedule: scheduleOf(order), paymentDueMode: order.paymentDueMode === "days" ? "days" : "tnm", paymentDueDays: order.paymentDueMode === "days" ? order.paymentDueDays ?? null : null };
}
/** Tổng % của từng mốc. */
export function milestonePcts(schedule: readonly Installment[]): Record<PaymentKind, number> {
  const out: Record<PaymentKind, number> = { advance: 0, prepayment: 0, final: 0 };
  for (const item of schedule) out[item.kind] = round2(out[item.kind] + item.pct);
  return out;
}
/** Điều kiện thanh toán ghi lên đơn khi áp dụng lịch mới (giữ các bước, giới hạn đề nghị như cũ). */
export function termsFields(terms: PaymentTerms): Pick<PurchaseOrder, "advanceRequired" | "advancePct" | "prepayRequired" | "prepayPct" | "paymentDueMode" | "paymentDueDays"> & { paymentSchedule: Installment[] } {
  const pcts = milestonePcts(terms.schedule);
  return {
    advanceRequired: pcts.advance > 0, advancePct: pcts.advance > 0 ? pcts.advance : null,
    prepayRequired: pcts.prepayment > 0, prepayPct: pcts.prepayment > 0 ? pcts.prepayment : null,
    paymentDueMode: terms.paymentDueMode, paymentDueDays: terms.paymentDueMode === "days" ? terms.paymentDueDays : null,
    paymentSchedule: sortSchedule(terms.schedule).map((item) => ({ kind: item.kind, pct: round2(item.pct), due: item.due || null, note: item.note.trim() })),
  };
}

/** Lịch hợp lệ: 1–12 đợt, mỗi đợt > 0%, tổng đúng 100%, hạn là ngày, cách tính hạn sau nhận hàng hợp lệ. */
export function scheduleIssue(terms: PaymentTerms): string | null {
  const { schedule } = terms;
  if (!schedule.length || schedule.length > MAX_INSTALLMENTS) return "PO_SCHEDULE_COUNT";
  for (const item of schedule) {
    if (!KINDS.includes(item.kind)) return "PO_BAD_PAYMENT";
    if (!(Number.isFinite(item.pct) && item.pct > 0 && item.pct <= 100)) return "PO_SCHEDULE_PCT";
    if (item.due && !isDate(item.due)) return "PO_SCHEDULE_DUE";
    if (item.note.length > 200) return "PO_SCHEDULE_NOTE";
  }
  if (Math.abs(schedule.reduce((sum, item) => sum + item.pct, 0) - 100) > 0.01) return "PO_SCHEDULE_TOTAL";
  if (milestonePcts(schedule).final > 0 && terms.paymentDueMode === "days" && !(terms.paymentDueDays && Number.isInteger(terms.paymentDueDays) && terms.paymentDueDays > 0 && terms.paymentDueDays <= 365)) return "PO_DUE_DAYS";
  return null;
}

const sameTerms = (a: PaymentTerms, b: PaymentTerms) => JSON.stringify(termsFields(a)) === JSON.stringify(termsFields(b));
const ADJUSTABLE = new Set(["approved", "ordered", "received"]);
type AdjustOrder = TermsOrder & Pick<PurchaseOrder, "status" | "totalEstimate" | "totalActual"> & Partial<Pick<PurchaseOrder, "pendingAmendmentId">>;

/** Đổi hạn / chia đợt: % từng mốc phải giữ nguyên (đổi % thì lập phụ lục PO). */
export function rescheduleIssue(order: AdjustOrder, next: PaymentTerms): string | null {
  if (!ADJUSTABLE.has(order.status)) return "PO_BAD_STATUS";
  if (order.pendingAmendmentId) return "PO_AMEND_PENDING";
  const issue = scheduleIssue(next); if (issue) return issue;
  const before = milestonePcts(scheduleOf(order)), after = milestonePcts(next.schedule);
  if (KINDS.some((kind) => Math.abs(before[kind] - after[kind]) > 0.01)) return "PO_RESCHEDULE_CHANGES_TERMS";
  if (sameTerms(termsOf(order), next)) return "PO_AMEND_NO_CHANGE";
  return null;
}

/** Số tiền (trước thuế) mỗi mốc đã đề nghị (không tính khoản bị trả về). */
const usedOf = (payments: readonly Pick<PurchasePayment, "kind" | "amount" | "status">[], kind: PaymentKind) =>
  payments.filter((payment) => payment.kind === kind && payment.status !== "rejected").reduce((sum, payment) => sum + payment.amount, 0);

/**
 * Phụ lục PO: lịch mới hợp lệ, khác lịch cũ, mỗi mốc không thấp hơn số đã đề nghị / đã chi của mốc đó;
 * đã nhận hàng thì không tăng phần trước nhận hàng.
 */
export function amendmentIssue(order: AdjustOrder, payments: readonly Pick<PurchasePayment, "kind" | "amount" | "status">[], next: PaymentTerms): string | null {
  if (!ADJUSTABLE.has(order.status)) return "PO_BAD_STATUS";
  if (order.pendingAmendmentId) return "PO_AMEND_PENDING";
  const issue = scheduleIssue(next); if (issue) return issue;
  if (sameTerms(termsOf(order), next)) return "PO_AMEND_NO_CHANGE";
  const basis = order.totalActual ?? order.totalEstimate;
  const after = milestonePcts(next.schedule);
  for (const kind of KINDS) if (Math.round(basis * after[kind] / 100) < usedOf(payments, kind)) return "PO_AMEND_BELOW_PAID";
  if (order.status === "received" && after.prepayment > milestonePcts(scheduleOf(order)).prepayment + 0.01) return "PO_PREPAY_TOO_LATE";
  return null;
}

export type InstallmentState = "paid" | "pending" | "overdue" | "open";
export type InstallmentRow = { index: number; installment: Installment; amount: number; paid: number; pending: number; remaining: number; state: InstallmentState };

/**
 * Tiến độ từng đợt: số tiền mỗi đợt (làm tròn cộng dồn để tổng đúng giá trị đơn), tiền đã chi / đang chờ của mốc
 * dồn lần lượt vào các đợt của mốc đó (đợt trước đủ rồi mới sang đợt sau).
 */
export function installmentRows(order: TermsOrder & Pick<PurchaseOrder, "totalEstimate" | "totalActual">, payments: readonly Pick<PurchasePayment, "kind" | "amount" | "status">[], today: string): InstallmentRow[] {
  const schedule = scheduleOf(order);
  const basis = order.totalActual ?? order.totalEstimate;
  let cumPct = 0, cumAmount = 0;
  const rows = schedule.map((installment, index) => {
    cumPct += installment.pct;
    const upto = Math.round(basis * Math.min(cumPct, 100) / 100);
    const amount = upto - cumAmount; cumAmount = upto;
    return { index, installment, amount, paid: 0, pending: 0, remaining: amount, state: "open" as InstallmentState };
  });
  for (const kind of KINDS) {
    const mine = rows.filter((row) => row.installment.kind === kind);
    if (!mine.length) continue;
    let paid = payments.filter((payment) => payment.kind === kind && payment.status === "paid").reduce((sum, payment) => sum + payment.amount, 0);
    let pending = payments.filter((payment) => payment.kind === kind && (payment.status === "requested" || payment.status === "approved")).reduce((sum, payment) => sum + payment.amount, 0);
    mine.forEach((row, at) => {
      const last = at === mine.length - 1;
      row.paid = last ? paid : Math.min(paid, row.amount); paid -= row.paid;
      const room = Math.max(0, row.amount - row.paid);
      row.pending = last ? pending : Math.min(pending, room); pending -= row.pending;
      row.remaining = Math.max(0, row.amount - row.paid - row.pending);
    });
  }
  for (const row of rows) {
    row.state = row.paid >= row.amount ? "paid" : row.remaining === 0 ? "pending" : row.installment.due && row.installment.due < today ? "overdue" : "open";
  }
  return rows;
}
/** Đợt kế tiếp còn phải đề nghị của một mốc (để gợi ý số tiền khi lập đề nghị). */
export function nextInstallment(rows: readonly InstallmentRow[], kind: PaymentKind): InstallmentRow | null {
  return rows.find((row) => row.installment.kind === kind && row.remaining > 0) ?? null;
}

const pctText = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
/** Lịch viết gọn một dòng, vd "Tạm ứng 30% · Sau nhận hàng 35% (15/01/2027) · Sau nhận hàng 35%". */
export function scheduleText(schedule: readonly Installment[]): string {
  return sortSchedule(schedule).map((item) => `${MILESTONE_LABELS[item.kind]} ${pctText(item.pct)}${item.due ? ` (hạn ${item.due.split("-").reverse().join("/")})` : ""}`).join(" · ");
}
