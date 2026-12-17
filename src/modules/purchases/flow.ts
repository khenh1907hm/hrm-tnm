import { ROLE_LABELS, type Department } from "./approval";
import type { PaymentKind, PurchaseItem, PurchaseOrder, PurchasePayment, PurchaseRoles, PurchaseStatus } from "./types";

/** PUR-01: thành tiền một dòng (làm tròn đến đồng) và tổng dự kiến / thực nhận của đơn. */
export const lineTotal = (item: Pick<PurchaseItem, "quantity" | "unitPrice">) => Math.round(item.quantity * item.unitPrice);
export const estimateTotal = (items: readonly Pick<PurchaseItem, "quantity" | "unitPrice">[]) => items.reduce((sum, item) => sum + lineTotal(item), 0);
export const actualTotal = (items: readonly Pick<PurchaseItem, "acceptedQty" | "unitPrice">[]) => items.reduce((sum, item) => sum + Math.round(item.acceptedQty * item.unitPrice), 0);

/** PUR-02: kiểm tra đơn trước khi lưu / lập đơn. Trả về mã lỗi đầu tiên hoặc null. */
export function draftIssue(draft: { kind: string; projectId: string | null; title: string; items: readonly Pick<PurchaseItem, "name" | "quantity" | "unitPrice">[] }, submitting: boolean): string | null {
  if (!draft.title.trim()) return "PO_TITLE_REQUIRED";
  if (draft.kind === "project" && !draft.projectId) return "PO_PROJECT_REQUIRED";
  if (draft.items.some((item) => !item.name.trim() || !(item.quantity > 0) || !(item.unitPrice >= 0) || !Number.isFinite(item.unitPrice))) return "PO_ITEM_INVALID";
  if (submitting && !draft.items.length) return "PO_NO_ITEMS";
  return null;
}

/**
 * Các giai đoạn hiển thị trên thanh tiến trình (theo quy trình mua hàng của công ty):
 * Đơn hàng nháp → Lập đơn hàng → Duyệt → PO → Tạm ứng → Thực hiện chi tạm ứng → Theo dõi đơn hàng → Thanh toán trước nhận hàng
 * → Thực hiện chi TT trước → Nhận hàng, kiểm đếm → Nhập kho → Thu thập chứng từ & thanh toán → Thực hiện chi TT sau nhận hàng → Thành công / Thất bại.
 */
export const FLOW_STEPS = [
  { key: "draft", label: "Đơn hàng nháp" },
  { key: "submitted", label: "Lập đơn hàng" },
  { key: "approved", label: "Duyệt" },
  { key: "po", label: "PO, NCC ký nhận" },
  { key: "advance", label: "Yêu cầu tạm ứng (RFP)" },
  { key: "advance_pay", label: "Thực hiện chi tạm ứng" },
  { key: "ordered", label: "Theo dõi đơn hàng" },
  { key: "prepayment", label: "Yêu cầu thanh toán trước nhận hàng (RFP)" },
  { key: "prepayment_pay", label: "Thực hiện chi TT trước nhận hàng" },
  { key: "received", label: "Nhận hàng, kiểm đếm" },
  { key: "stocked", label: "Nhập kho" },
  { key: "final", label: "Thu thập chứng từ & yêu cầu thanh toán (RFP)" },
  { key: "final_pay", label: "Thực hiện chi TT sau nhận hàng" },
  { key: "completed", label: "Thành công" },
  { key: "failed", label: "Thất bại" },
] as const;
export type FlowStepKey = typeof FLOW_STEPS[number]["key"];
export type StepState = "done" | "current" | "todo" | "skipped";

/** Giai đoạn giao được cho phòng ban (trừ hai kết quả cuối). */
export type AssignableStage = Exclude<FlowStepKey, "completed" | "failed">;
export const ASSIGNABLE_STAGES = FLOW_STEPS.map((step) => step.key).filter((key): key is AssignableStage => key !== "completed" && key !== "failed");
/** Phòng ban phụ trách một giai đoạn: "pic" = người lập / phụ trách dự án, "" = không giao. */
export type StageDepartment = "" | "pic" | Department;
export type StageDepartments = Record<AssignableStage, StageDepartment>;
export const STAGE_DEPARTMENT_DEFAULTS: StageDepartments = {
  // Người lập / phụ trách nắm đơn từ nháp tới PO, theo dõi, chứng từ; chỉ nhận hàng, nhập kho giao cho Kho
  draft: "pic", submitted: "pic", approved: "leader", po: "pic", advance: "pic", advance_pay: "accounting", ordered: "pic",
  prepayment: "pic", prepayment_pay: "accounting", received: "warehouse", stocked: "warehouse", final: "pic", final_pay: "accounting",
};
export const STAGE_DEPARTMENT_OPTIONS: readonly StageDepartment[] = ["pic", "technical", "material", "warehouse", "accounting", "leader", ""];
export const stageDepartmentLabel = (value: StageDepartment) => value === "" ? "Không giao" : value === "pic" ? "Người lập / Phụ trách" : ROLE_LABELS[value];
/** Gộp cấu hình đã lưu với mặc định (bỏ giá trị lạ). */
export function mergeStageDepartments(saved: Partial<Record<string, string>> | null | undefined): StageDepartments {
  const out = { ...STAGE_DEPARTMENT_DEFAULTS };
  for (const key of ASSIGNABLE_STAGES) {
    const value = saved?.[key];
    if (value !== undefined && (STAGE_DEPARTMENT_OPTIONS as readonly string[]).includes(value)) out[key] = value as StageDepartment;
  }
  return out;
}
/** Giai đoạn chỉ người lập / sếp / phòng ban được giao (và Admin) bấm được: nhận hàng, nhập kho, thu thập chứng từ. */
export type EnforcedStage = "received" | "stocked" | "final";

const ORDER_RANK: Record<PurchaseStatus, number> = { draft: 0, rejected: 0, submitted: 1, approved: 2, ordered: 4, received: 6, completed: 8, cancelled: -1 };
const STEP_RANK: Record<FlowStepKey, number> = {
  draft: 0, submitted: 1, approved: 2, po: 2.5, advance: 3, advance_pay: 3.5, ordered: 4, prepayment: 5, prepayment_pay: 5.5,
  received: 6, stocked: 6.5, final: 7, final_pay: 7.5, completed: 8, failed: 9,
};
const PAY_STEPS: Partial<Record<FlowStepKey, PaymentKind>> = { advance_pay: "advance", prepayment_pay: "prepayment", final_pay: "final" };

type StepOrder = Pick<PurchaseOrder, "status"> & Partial<Pick<PurchaseOrder, "advanceRequired" | "prepayRequired" | "usesChain" | "poIssuedAt" | "supplierAcceptedAt" | "stockedAt" | "docsCollectedAt">>;

/**
 * PUR-03: trạng thái từng giai đoạn. Tạm ứng / thanh toán trước là tùy chọn: bước đề nghị xong khi khoản đã ký duyệt,
 * bước "Thực hiện chi" xong khi kế toán đã chi; bỏ qua khi đơn đã qua bước đó mà không có khoản nào.
 */
export function stepStates(order: StepOrder, payments: readonly Pick<PurchasePayment, "kind" | "status">[]): Record<FlowStepKey, StepState> {
  const rank = ORDER_RANK[order.status];
  const states = {} as Record<FlowStepKey, StepState>;
  const cancelled = order.status === "cancelled";
  const completed = order.status === "completed";
  // PRC-30: NCC không cần tạm ứng / thanh toán trước thì bước đó "Không dùng" ngay từ đầu
  const notNeeded = (kind: PaymentKind) => (kind === "advance" && order.advanceRequired === false) || (kind === "prepayment" && order.prepayRequired === false);
  const byRank = (key: FlowStepKey): StepState => rank > STEP_RANK[key] || completed ? "skipped" : "todo";
  for (const step of FLOW_STEPS) {
    const key = step.key;
    if (key === "failed") { states.failed = cancelled ? "current" : completed ? "skipped" : "todo"; continue; }
    if (key === "completed") { states.completed = completed ? "done" : "todo"; continue; }
    // PRC-34: bước PO chỉ có ở đơn dự án (đi chuỗi ký)
    if (key === "po") {
      if (!order.usesChain) states.po = "skipped";
      else if (cancelled) states.po = "todo";
      // Trả sau nhận hàng: phát hành PO là xong bước PO (NCC ký không bắt buộc)
      else if (order.supplierAcceptedAt || rank > ORDER_RANK.approved || (order.poIssuedAt && !needsSupplierAccept(order))) states.po = "done";
      else states.po = order.status === "approved" ? "current" : "todo";
      continue;
    }
    if (key === "advance" || key === "prepayment") {
      const mine = payments.filter((payment) => payment.kind === key && payment.status !== "rejected");
      if (mine.some((payment) => payment.status === "requested")) states[key] = "current";
      else if (mine.some((payment) => payment.status === "approved" || payment.status === "paid")) states[key] = "done";
      else if (notNeeded(key)) states[key] = "skipped";
      else if (key === "advance" && order.advanceRequired && rank >= ORDER_RANK.approved && !cancelled) states[key] = poBlock(order) ? "todo" : "current";
      else states[key] = byRank(key);
      continue;
    }
    const payKind = PAY_STEPS[key];
    if (payKind) {
      const mine = payments.filter((payment) => payment.kind === payKind && payment.status !== "rejected");
      // Thanh toán còn lại ký xong trước khi hàng về: chờ nhận hàng rồi mới tới lượt chi
      if (mine.some((payment) => payment.status === "approved")) states[key] = payKind === "final" && order.status === "ordered" ? "todo" : "current";
      else if (mine.some((payment) => payment.status === "paid")) states[key] = "done";
      else if (mine.length) states[key] = "todo";
      else if (payKind !== "final" && (states[payKind] === "skipped" || notNeeded(payKind))) states[key] = "skipped";
      else states[key] = byRank(key);
      continue;
    }
    if (cancelled) { states[key] = "todo"; continue; }
    if (key === "received" && order.status === "received") { states.received = "done"; continue; }
    // Thanh toán trước khi nhận hàng: đã đặt hàng thì bước Theo dõi coi như xong; việc đang chờ là đề nghị / chi thanh toán trước giao,
    // chi xong thì chờ Nhận hàng (thanh không quay ngược về bước Theo dõi đứng trước các bước đã xong)
    if (key === "ordered" && order.status === "ordered" && order.prepayRequired) { states.ordered = "done"; continue; }
    if (key === "stocked") {
      states.stocked = order.stockedAt || completed ? "done" : order.status === "received" ? "current" : "todo";
      continue;
    }
    if (key === "final") {
      const pending = payments.some((payment) => payment.kind === "final" && payment.status === "requested");
      states.final = order.docsCollectedAt || completed ? (pending ? "current" : "done") : order.status === "received" && order.stockedAt ? "current" : "todo";
      continue;
    }
    // Đơn đã được duyệt (status approved trở đi) thì bước Duyệt đã xong; bước đang dừng là bước sau (PO / tạm ứng / đặt hàng),
    // tránh hai bước cùng sáng "đang ở" (Duyệt và PO)
    if (key === "approved" && rank >= ORDER_RANK.approved) { states.approved = "done"; continue; }
    states[key] = rank > STEP_RANK[key] || completed ? "done" : rank === STEP_RANK[key] ? "current" : "todo";
  }
  return states;
}

/** Còn hủy được đơn: chưa nhận hàng (đã nhận / hoàn tất / đã hủy thì không). */
export const cancellable = (status: PurchaseStatus) => ["draft", "submitted", "rejected", "approved", "ordered"].includes(status);

export type PurchaseAction =
  | "edit" | "submit" | "approve" | "reject" | "order" | "track" | "requestAdvance" | "requestPrepayment" | "requestFinal"
  | "receive" | "stockIn" | "collectDocs" | "complete" | "cancel" | "decidePayment" | "pay" | "issuePo" | "supplierAccept"
  /** Đổi hạn / chia đợt thanh toán (giữ % từng mốc) và lập phụ lục PO đổi điều kiện thanh toán (đi ký lại). */
  | "reschedule" | "amend";

/**
 * PUR-04: hành động được phép theo trạng thái đơn và vai trò (giống các hàm purchase_* ở Supabase).
 * Người lập: sửa và lập đơn khi nháp / bị từ chối; đặt hàng, đề nghị chi, nhận hàng, hoàn tất. Sếp: duyệt đơn, duyệt khoản chi,
 * và làm được mọi việc của người lập trừ sửa đơn. Kế toán (payer): chi khoản đã duyệt. Hủy: người lập trước khi đặt hàng, sếp hoặc Admin khi chưa xong.
 */
export function allowedActions(order: Pick<PurchaseOrder, "status" | "requesterId"> & Partial<Pick<PurchaseOrder, "usesChain" | "advanceRequired" | "advancePct" | "prepayPct" | "prepayRequired" | "poIssuedAt" | "supplierAcceptedAt" | "stockedAt" | "docsCollectedAt" | "totalEstimate" | "totalActual" | "pendingAmendmentId">>, me: { userId: string; isAdmin: boolean; isProjectLead?: boolean; isPoIssuer?: boolean; /** Giai đoạn người xem làm được theo phòng ban được giao (purchase_stage_permissions). */ stages?: ReadonlySet<EnforcedStage> } & PurchaseRoles, payments: readonly (Pick<PurchasePayment, "status"> & Partial<Pick<PurchasePayment, "kind" | "usesChain" | "amount">>)[] = []): Set<PurchaseAction> {
  const actions = new Set<PurchaseAction>();
  const mine = order.requesterId === me.userId;
  const handler = mine || me.isApprover || me.isAdmin;
  const status = order.status;
  const may = (stage: EnforcedStage) => me.isAdmin || Boolean(me.stages?.has(stage));
  if (mine && (status === "draft" || status === "rejected")) actions.add("edit");
  // Admin gửi ký được đơn của người khác (tự test cả quy trình)
  if ((mine || me.isAdmin) && (status === "draft" || status === "rejected")) actions.add("submit");
  if (me.isApprover && status === "submitted" && !order.usesChain) { actions.add("approve"); actions.add("reject"); }
  // PRC-31: NCC cần tạm ứng thì phải chi xong tạm ứng mới sang Đặt hàng, theo dõi
  if (handler && status === "approved" && !orderBlock(order, payments)) actions.add("order");
  // PRC-34: người lập / phụ trách dự án phát hành PO, rồi ghi nhận NCC ký nhận (Kho / Vật tư làm thay được)
  if (order.usesChain && status === "approved" && !order.poIssuedAt && (handler || me.isProjectLead || me.isPoIssuer)) actions.add("issuePo");
  if (order.usesChain && status === "approved" && order.poIssuedAt && !order.supplierAcceptedAt && (handler || me.isProjectLead || me.isPoIssuer)) actions.add("supplierAccept");
  if (status === "approved" || status === "ordered" || status === "received") {
    actions.add("track");
    // Đang chờ ký phụ lục PO: chưa lập đề nghị thanh toán mới, chưa đổi hạn / lập phụ lục khác
    const amending = Boolean(order.pendingAmendmentId);
    if (!amending && (me.isPayer || me.isApprover || me.isAdmin || me.isProjectLead)) actions.add("reschedule");
    if (!amending && (handler || me.isPayer || me.isProjectLead)) actions.add("amend");
    if ((handler || me.isPayer) && !amending) {
      // Đơn đi quy trình mới: chỉ mở loại khoản NCC cần (đơn cũ giữ như trước)
      const terms = order.advanceRequired !== undefined;
      if ((!terms || order.advanceRequired) && !poBlock(order)) actions.add("requestAdvance");
      if ((!terms || order.prepayRequired) && status !== "received") actions.add("requestPrepayment");
      if (!paymentTimingIssue({ status, ...(order.usesChain !== undefined ? { usesChain: order.usesChain } : {}), ...(order.docsCollectedAt !== undefined ? { docsCollectedAt: order.docsCollectedAt } : {}) }, "final")
        // Phần sau nhận hàng = 0% (đã trả hết trước) thì không có đề nghị thanh toán sau nhận hàng (đơn cũ chưa ghi điều kiện: vẫn cho)
        && (order.advanceRequired === undefined || paymentSplit(order).final > 0)) actions.add("requestFinal");
    }
  }
  if ((handler || me.isProjectLead || may("received")) && (status === "ordered" || (status === "received" && !order.stockedAt)) && !receiveBlock(order, payments)) actions.add("receive");
  // Nhập kho (mặc định Kho), thu thập chứng từ (mặc định người lập) rồi mới hoàn tất
  if (status === "received" && !order.stockedAt && may("stocked")) actions.add("stockIn");
  // Chứng từ (CO/CQ, QA/QC, hóa đơn) thu được ngay từ khi có PO, không phải chờ nhận hàng / nhập kho
  if (!order.docsCollectedAt && may("final") && (status === "ordered" || status === "received" || (status === "approved" && (!order.usesChain || Boolean(order.poIssuedAt))))) actions.add("collectDocs");
  if ((handler || may("final")) && status === "received" && order.stockedAt && order.docsCollectedAt && !order.pendingAmendmentId
    && !payments.some((payment) => payment.status === "requested" || payment.status === "approved") && !unpaidBlock(order, payments)) actions.add("complete");
  // Hủy đơn: chỉ trước khi nhận hàng. Người lập: tới khi duyệt; người duyệt / Admin: tới khi đang giao. Đã nhận hàng, nhập kho, hoàn tất thì không hủy được.
  if (cancellable(status) && ((mine && ["draft", "submitted", "rejected", "approved"].includes(status)) || me.isApprover || me.isAdmin)) actions.add("cancel");
  if (me.isApprover && payments.some((payment) => payment.status === "requested" && !payment.usesChain)) actions.add("decidePayment");
  if (me.isPayer && payments.some((payment) => payment.status === "approved" && !payBlock(order, payment))) actions.add("pay");
  return actions;
}

/** Thanh toán còn lại lập, ký trước được nhưng chỉ chi khi đã nhận hàng, kiểm đếm. */
export const payBlock = (order: Pick<PurchaseOrder, "status">, payment: Partial<Pick<PurchasePayment, "kind">>): string | null =>
  payment.kind === "final" && order.status === "ordered" ? "PO_FINAL_NOT_RECEIVED" : null;


/**
 * Hoàn tất chỉ khi đã chi đủ giá trị đơn (tiền trước thuế): tạm ứng / trả trước + thanh toán còn lại = giá trị thực nhận.
 * Ví dụ tạm ứng 30% · sau nhận hàng 70%: chi xong tạm ứng mà chưa đề nghị và chi 70% còn lại thì chưa hoàn tất được.
 */
export function unpaidBlock(order: Partial<Pick<PurchaseOrder, "totalEstimate" | "totalActual">>, payments: readonly (Pick<PurchasePayment, "status"> & Partial<Pick<PurchasePayment, "amount">>)[]): string | null {
  const basis = order.totalActual ?? order.totalEstimate;
  if (basis === undefined || basis === null || basis <= 0) return null;
  const paid = payments.filter((payment) => payment.status === "paid").reduce((sum, payment) => sum + (payment.amount ?? 0), 0);
  return paid < basis ? "PO_UNPAID" : null;
}

/**
 * NCC ký xác nhận (PO hoặc báo giá có ô "Xác nhận đơn hàng") chỉ bắt buộc khi TNM chi tiền trước khi có hàng
 * (tạm ứng / thanh toán trước nhận hàng); đơn trả sau nhận hàng thì không bắt buộc.
 */
export const needsSupplierAccept = (order: Partial<Pick<PurchaseOrder, "advanceRequired" | "prepayRequired">>) => Boolean(order.advanceRequired || order.prepayRequired);
/** PRC-34: đơn dự án phải được phát hành PO rồi mới tạm ứng / đặt hàng; có chi tiền trước thì NCC phải ký xác nhận. */
export function poBlock(order: Partial<Pick<PurchaseOrder, "usesChain" | "poIssuedAt" | "supplierAcceptedAt" | "advanceRequired" | "prepayRequired">>): string | null {
  if (!order.usesChain) return null;
  if (!order.poIssuedAt) return "PO_NOT_ISSUED";
  return order.supplierAcceptedAt || !needsSupplierAccept(order) ? null : "PO_NOT_ACCEPTED";
}

/** PRC-31: lý do chưa được Đặt hàng (PO chưa hiệu lực, hoặc NCC cần tạm ứng mà tạm ứng chưa chi xong), hoặc null. */
export function orderBlock(order: Partial<Pick<PurchaseOrder, "advanceRequired" | "prepayRequired" | "usesChain" | "poIssuedAt" | "supplierAcceptedAt">>, payments: readonly (Pick<PurchasePayment, "status"> & Partial<Pick<PurchasePayment, "kind">>)[]): string | null {
  const po = poBlock(order);
  if (po) return po;
  if (!order.advanceRequired) return null;
  return payments.some((payment) => payment.kind === "advance" && payment.status === "paid") ? null : "PO_ADVANCE_NOT_PAID";
}

/** PRC-32: kiểm tra một đề nghị trước khi gửi: số tiền > 0, thuế không âm, số hóa đơn không bắt buộc (tạm ứng ghi "tạm ứng"), tổng trước thuế không vượt giá trị đơn. */
export function paymentIssue(order: Pick<PurchaseOrder, "totalEstimate" | "totalActual"> & Partial<Pick<PurchaseOrder, "advanceRequired" | "advancePct" | "prepayRequired" | "prepayPct">>, payments: readonly (Pick<PurchasePayment, "amount" | "status"> & Partial<Pick<PurchasePayment, "kind">>)[], input: { kind: PaymentKind; amount: number; vatAmount: number; invoiceNo: string }): string | null {
  if (!(input.amount > 0) || !Number.isInteger(input.amount)) return "PO_BAD_AMOUNT";
  if (!(input.vatAmount >= 0) || !Number.isInteger(input.vatAmount)) return "PO_BAD_AMOUNT";
  // Số hóa đơn không bắt buộc: có trường hợp phải thanh toán trước thì NCC mới xuất hóa đơn
  const basis = order.totalActual ?? order.totalEstimate;
  const live = payments.filter((payment) => payment.status !== "rejected");
  if (live.reduce((sum, payment) => sum + payment.amount, 0) + input.amount > basis) return "PO_PAY_OVER";
  // Tạm ứng không vượt % đã chốt trên PO
  if (input.kind === "advance" && order.advancePct && order.advancePct > 0) {
    const advanced = live.filter((payment) => payment.kind === "advance").reduce((sum, payment) => sum + payment.amount, 0);
    if (advanced + input.amount > Math.round(basis * order.advancePct / 100)) return "PO_ADVANCE_OVER_PCT";
  }
  // Thanh toán trước nhận hàng không vượt % đã chốt
  if (input.kind === "prepayment" && order.prepayPct && order.prepayPct > 0) {
    const prepaid = live.filter((payment) => payment.kind === "prepayment").reduce((sum, payment) => sum + payment.amount, 0);
    if (prepaid + input.amount > Math.round(basis * order.prepayPct / 100)) return "PO_PREPAY_OVER_PCT";
  }
  return null;
}

/**
 * Thời điểm được lập từng loại đề nghị (như máy chủ purchase_request_rfp):
 * thanh toán trước giao chỉ trước khi nhận hàng; thanh toán còn lại / sau nhận hàng lập được từ khi đã đặt hàng (đơn dự án: đã thu đủ chứng từ), chi thì chờ nhận hàng.
 */
export function paymentTimingIssue(order: Pick<PurchaseOrder, "status"> & Partial<Pick<PurchaseOrder, "usesChain" | "docsCollectedAt">>, kind: PaymentKind): string | null {
  if (kind === "prepayment" && order.status === "received") return "PO_PREPAY_TOO_LATE";
  if (kind === "final" && ((order.status !== "ordered" && order.status !== "received") || (order.usesChain && !order.docsCollectedAt))) return "PO_FINAL_TOO_EARLY";
  return null;
}

/** Thanh toán trước khi nhận hàng: chưa chi đề nghị thanh toán trước giao thì chưa nhận hàng được. */
export function receiveBlock(order: Pick<PurchaseOrder, "status"> & Partial<Pick<PurchaseOrder, "prepayRequired">>, payments: readonly (Pick<PurchasePayment, "status"> & Partial<Pick<PurchasePayment, "kind">>)[]): string | null {
  if (order.status !== "ordered" || !order.prepayRequired) return null;
  return payments.some((payment) => payment.kind === "prepayment" && payment.status === "paid") ? null : "PO_PREPAY_NOT_PAID";
}

/** PUR-05: tổng tiền theo loại khoản chi đã chi, và số còn phải trả nhà cung cấp so với tiền thực nhận (tạm ứng tính vào đã trả). */
export function paymentSummary(order: Pick<PurchaseOrder, "totalEstimate" | "totalActual">, payments: readonly Pick<PurchasePayment, "kind" | "amount" | "status">[]) {
  const paid = (kind?: PaymentKind) => payments.filter((payment) => payment.status === "paid" && (!kind || payment.kind === kind)).reduce((sum, payment) => sum + payment.amount, 0);
  const pending = payments.filter((payment) => payment.status === "requested" || payment.status === "approved").reduce((sum, payment) => sum + payment.amount, 0);
  const basis = order.totalActual ?? order.totalEstimate;
  return { advance: paid("advance"), prepayment: paid("prepayment"), final: paid("final"), paid: paid(), pending, remaining: basis - paid() };
}

export const EVENT_LABELS: Record<string, string> = {
  create: "Lập đơn từ phiếu yêu cầu vật tư", submit: "Lập đơn, gửi duyệt", approve: "Duyệt đơn", reject: "Trả về / từ chối đơn",
  issue_po: "Phát hành PO", supplier_accept: "NCC ký xác nhận PO", remind_supplier: "Đã nhắc NCC giao hàng",
  "payment_sign:pic": "Phụ trách ký đề nghị thanh toán", "payment_sign:technical": "P. Kỹ thuật ký đề nghị thanh toán", "payment_sign:material": "P. Vật tư ký đề nghị thanh toán",
  "sign:pic": "Phụ trách ký", "sign:technical": "P. Kỹ thuật ký", "sign:material": "P. Vật tư ký", "sign:accounting": "Kế toán ký", "sign:leader": "Lãnh đạo ký", "sign:admin_office": "Hành chánh ký nhận", order: "Đặt hàng", track: "Cập nhật theo dõi",
  receive: "Nhận hàng, kiểm đếm", stock_in: "Nhập kho", collect_docs: "Đã thu đủ chứng từ", complete: "Hoàn tất đơn (thành công)", cancel: "Hủy đơn (thất bại)",
  "payment_request:advance": "Đề nghị tạm ứng", "payment_request:prepayment": "Đề nghị thanh toán trước", "payment_request:final": "Đề nghị thanh toán còn lại",
  "payment_approve:advance": "Sếp duyệt tạm ứng", "payment_approve:prepayment": "Sếp duyệt thanh toán trước", "payment_approve:final": "Sếp duyệt thanh toán còn lại",
  "payment_reject:advance": "Sếp từ chối tạm ứng", "payment_reject:prepayment": "Sếp từ chối thanh toán trước", "payment_reject:final": "Sếp từ chối thanh toán còn lại",
  "paid:advance": "Đã chi tạm ứng", "paid:prepayment": "Đã chi thanh toán trước", "paid:final": "Đã chi thanh toán còn lại",
  reschedule: "Đổi hạn / chia đợt thanh toán", amend_request: "Lập phụ lục PO đổi điều kiện thanh toán, gửi ký", amend_approve: "Duyệt phụ lục PO, áp dụng điều kiện thanh toán mới",
  amend_reject: "Trả về phụ lục PO", amend_cancel: "Rút phụ lục PO", "amend_sign:pic": "Phụ trách ký phụ lục PO", "amend_sign:technical": "P. Kỹ thuật ký phụ lục PO",
  "amend_sign:material": "P. Vật tư ký phụ lục PO", "amend_sign:accounting": "Kế toán ký phụ lục PO", "amend_sign:leader": "Lãnh đạo ký phụ lục PO",
};

/** PUR-03: phần trăm tiến độ và tên bước hiện tại của đơn (cho thanh tiến độ ở danh sách). */
export function progressOf(status: PurchaseStatus, order?: Partial<Pick<PurchaseOrder, "stockedAt" | "docsCollectedAt">>): { percent: number; label: string } {
  if (status === "received" && order) {
    if (order.docsCollectedAt) return { percent: 93, label: "Đủ chứng từ, chờ thanh toán / hoàn tất" };
    if (order.stockedAt) return { percent: 88, label: "Đã nhập kho, chờ thu chứng từ" };
    return { percent: 80, label: "Đã nhận hàng, chờ nhập kho" };
  }
  const map: Record<PurchaseStatus, [number, string]> = {
    draft: [5, "Đang soạn nháp"], rejected: [5, "Sếp trả về, cần sửa"], submitted: [20, "Chờ sếp duyệt"], approved: [35, "Đã duyệt, chờ đặt hàng"],
    ordered: [60, "Đang theo dõi giao hàng"], received: [85, "Đã nhận, chờ thanh toán / hoàn tất"], completed: [100, "Hoàn tất"], cancelled: [0, "Đã hủy"],
  };
  const [percent, label] = map[status];
  return { percent, label };
}

/** Gợi ý việc tiếp theo cho người đang xem (hiện dưới thanh tiến trình). */
export function nextHint(order: Pick<PurchaseOrder, "status" | "requesterId"> & Partial<Pick<PurchaseOrder, "advanceRequired" | "prepayRequired" | "usesChain" | "poIssuedAt" | "supplierAcceptedAt" | "stockedAt" | "docsCollectedAt">>,me: { userId: string } & PurchaseRoles, payments: readonly (Pick<PurchasePayment, "status"> & Partial<Pick<PurchasePayment, "kind">>)[]): string {
  const mine = order.requesterId === me.userId;
  if (me.isApprover && order.status === "submitted") return "Bạn là người duyệt: xem hàng cần mua rồi bấm Duyệt đơn hoặc Từ chối.";
  if (me.isApprover && payments.some((payment) => payment.status === "requested")) return "Có khoản tạm ứng / thanh toán đang chờ duyệt ở mục Tạm ứng và thanh toán.";
  if (me.isPayer && payments.some((payment) => payment.status === "approved" && !payBlock(order, payment))) return "Có khoản đã được sếp duyệt chờ bạn Thực hiện chi.";
  switch (order.status) {
    case "draft": return mine ? "Kiểm tra lại hàng cần mua rồi bấm Lập đơn, gửi duyệt." : "Đơn đang được soạn.";
    case "rejected": return mine ? "Sếp đã trả về: sửa theo góp ý rồi lập lại." : "Sếp đã trả về cho người lập sửa.";
    case "submitted": return "Đang chờ sếp duyệt.";
    case "approved": return order.usesChain && !order.poIssuedAt
      ? "Đã duyệt. Người lập phát hành PO chính thức (P-CC-08) gửi nhà cung cấp."
      : order.usesChain && !order.supplierAcceptedAt && needsSupplierAccept(order)
        ? "PO đã phát hành. Đơn có tạm ứng / trả trước nên NCC phải ký xác nhận: tải PO hoặc báo giá NCC đã ký vào bước PO rồi bấm NCC đã ký xác nhận."
        : "advanceRequired" in order && order.advanceRequired
      ? orderBlock(order, payments)
        ? "Đã duyệt. NCC cần tạm ứng: lập Đề nghị tạm ứng, ký duyệt xong và kế toán chi rồi mới Đặt hàng, theo dõi."
        : "Tạm ứng đã chi. Bấm Đặt hàng để chuyển sang theo dõi đơn hàng."
      : "Đã duyệt. NCC không cần tạm ứng: bấm Đặt hàng để chuyển sang theo dõi đơn hàng.";
    case "ordered": return "prepayRequired" in order && order.prepayRequired
      ? "Đang theo dõi. NCC cần thanh toán trước: lập Đề nghị thanh toán trước (kèm hóa đơn). Hàng về thì bấm Nhận hàng, kiểm tra."
      : `Đang chờ giao hàng: cập nhật theo dõi khi có tin; hàng về thì bấm Nhận hàng, kiểm tra.${order.docsCollectedAt ? " Đã đủ chứng từ: lập được đề nghị thanh toán còn lại ngay, chi sau khi nhận hàng." : " NCC gửi CO/CQ, QA/QC, hóa đơn trước thì tải lên và bấm Đã thu đủ chứng từ được luôn."}`;
    case "received": return !order.stockedAt
      ? "Đã nhận hàng, kiểm đếm. Kho lập phiếu nhập kho: bấm Nhập kho (còn sai số lượng thì sửa lại Nhận hàng trước khi nhập kho)."
      : !order.docsCollectedAt
        ? "Đã nhập kho. Thu thập chứng từ (hóa đơn GTGT, biên bản giao nhận, phiếu nhập kho, CO/CQ…) rồi bấm Đã thu đủ chứng từ; đề nghị thanh toán phần còn lại nếu còn."
        : "Đủ chứng từ. Đề nghị thanh toán phần còn lại (nếu còn), kế toán chi xong thì bấm Hoàn tất đơn (Thành công).";
    case "completed": return "Đơn đã hoàn tất.";
    default: return "Đơn đã hủy.";
  }
}

/** Bước trên thanh tiến trình mới: như FLOW_STEPS nhưng tách "Hóa đơn, chứng từ cho kho" khỏi đề nghị thanh toán cuối. */
export type PathKey = Exclude<FlowStepKey, "failed"> | "docs";
export type PathStep = { key: PathKey; label: string; state: StepState; /** Giai đoạn để lấy phòng ban phụ trách. */ stage: AssignableStage | null };
export const PATH_LABELS: Record<PathKey, string> = {
  draft: "Đơn nháp", submitted: "Gửi ký duyệt", approved: "Duyệt", po: "PO, NCC ký nhận", advance: "Đề nghị tạm ứng", advance_pay: "Chi tạm ứng",
  ordered: "Theo dõi đơn hàng", prepayment: "Đề nghị TT trước giao", prepayment_pay: "Chi TT trước giao", received: "Nhận hàng, kiểm đếm", stocked: "Nhập kho",
  docs: "Hóa đơn, chứng từ cho kho", final: "Đề nghị thanh toán", final_pay: "Chi thanh toán", completed: "Hoàn tất",
};
/**
 * Điều kiện thanh toán của đơn (hai câu hỏi độc lập trên form):
 * 1) Tạm ứng: có (bao nhiêu %) / không. 2) Thanh toán (phần còn lại nếu có tạm ứng): trước khi nhận hàng / sau khi nhận hàng.
 */
export const payBeforeDelivery = (order: Partial<Pick<PurchaseOrder, "prepayRequired">>) => Boolean(order.prepayRequired);

type Terms = Partial<Pick<PurchaseOrder, "advanceRequired" | "advancePct" | "prepayRequired" | "prepayPct" | "paymentDueMode" | "paymentDueDays">>;
const round2 = (value: number) => Math.round(value * 100) / 100;
/**
 * Chia 100% giá trị đơn thành 3 phần: tạm ứng, thanh toán trước khi nhận hàng, thanh toán sau khi nhận hàng.
 * Phần sau nhận hàng tự tính = 100% − tạm ứng − trước nhận hàng. Đơn cũ chọn "trước khi nhận hàng" chưa ghi %:
 * phần trước nhận hàng là toàn bộ phần còn lại sau tạm ứng.
 */
export function paymentSplit(order: Terms): { advance: number; prepay: number; final: number } {
  const advance = order.advanceRequired ? Math.max(0, order.advancePct ?? 0) : 0;
  const prepay = order.prepayRequired ? Math.max(0, order.prepayPct ?? round2(100 - advance)) : 0;
  return { advance, prepay, final: Math.max(0, round2(100 - advance - prepay)) };
}
/** Điều kiện thanh toán hợp lệ: % tạm ứng / trước nhận hàng > 0 khi đã chọn, cộng lại không quá 100%. */
export function termsIssue(order: Terms): string | null {
  if (order.advanceRequired && !(order.advancePct !== null && order.advancePct !== undefined && order.advancePct > 0 && order.advancePct <= 100)) return "PO_ADVANCE_PCT";
  if (order.prepayRequired && order.prepayPct !== undefined && !(order.prepayPct !== null && order.prepayPct > 0 && order.prepayPct <= 100)) return "PO_PREPAY_PCT";
  const split = paymentSplit(order);
  if (round2(split.advance + split.prepay) > 100) return "PO_TERMS_OVER_100";
  if (split.final > 0 && order.paymentDueMode === "days" && !(order.paymentDueDays && Number.isInteger(order.paymentDueDays) && order.paymentDueDays > 0 && order.paymentDueDays <= 365)) return "PO_DUE_DAYS";
  return null;
}
/** Quy định Thiên Nhật Minh về hạn thanh toán (ghi chú trên form và PO). */
export const TNM_PAYMENT_RULE = "Quy định Thiên Nhật Minh: đủ hóa đơn, chứng từ trong tháng (từ ngày 1 đến cuối tháng) thì chi vào ngày 15 tháng sau.";
/**
 * Hạn thanh toán phần sau nhận hàng (yyyy-mm-dd), tính từ ngày muộn hơn giữa thu đủ chứng từ và nhận hàng (giờ Việt Nam):
 * quy định TNM → ngày 15 tháng sau (giữ nguyên ngày 15 kể cả cuối tuần / lễ); "sau n ngày" → cộng n ngày. Chưa đủ chứng từ hoặc chưa nhận hàng → null.
 */
export function paymentDueDate(order: Partial<Pick<PurchaseOrder, "paymentDueMode" | "paymentDueDays" | "docsCollectedAt" | "receivedAt">>): string | null {
  if (!order.docsCollectedAt || order.receivedAt === null) return null;
  const from = Math.max(new Date(order.docsCollectedAt).getTime(), order.receivedAt ? new Date(order.receivedAt).getTime() : 0);
  const anchor = new Date(from + 7 * 3_600_000); // giờ Việt Nam
  const y = anchor.getUTCFullYear(), m = anchor.getUTCMonth(), d = anchor.getUTCDate();
  const due = order.paymentDueMode === "days" && order.paymentDueDays && order.paymentDueDays > 0
    ? new Date(Date.UTC(y, m, d + order.paymentDueDays))
    : new Date(Date.UTC(y, m + 1, 15));
  return due.toISOString().slice(0, 10);
}
/** Cách tính hạn thanh toán, viết gọn. */
export function paymentDueLabel(order: Partial<Pick<PurchaseOrder, "paymentDueMode" | "paymentDueDays">>): string {
  return order.paymentDueMode === "days" && order.paymentDueDays ? `sau ${order.paymentDueDays} ngày kể từ khi đủ chứng từ` : "ngày 15 tháng sau (quy định TNM)";
}
const pctText = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
export function paymentTermsLabel(order: Terms): string {
  const split = paymentSplit(order);
  const parts = [
    split.advance ? `Tạm ứng ${pctText(split.advance)}` : "Không tạm ứng",
    ...(split.prepay ? [`Trước nhận hàng ${pctText(split.prepay)}`] : []),
    ...(split.final ? [`Sau nhận hàng ${pctText(split.final)} (${order.paymentDueMode === "days" && order.paymentDueDays ? `${order.paymentDueDays} ngày` : "chi ngày 15 tháng sau"})`] : []),
  ];
  return parts.join(" · ");
}

/**
 * Các bước của riêng một đơn theo điều kiện thanh toán (mỗi đơn khác nhau):
 * Nháp → Gửi ký → Duyệt → [PO] → [Tạm ứng → Chi tạm ứng] → Theo dõi → [Đề nghị TT trước giao → Chi] → Nhận hàng → Nhập kho
 * → Hóa đơn, chứng từ cho kho → [Đề nghị thanh toán → Chi] → Hoàn tất. Bước trong [] chỉ có khi đơn cần (hoặc đã có khoản đó).
 */
export function orderPath(order: StepOrder & Partial<Pick<PurchaseOrder, "advancePct" | "prepayPct">>, payments: readonly Pick<PurchasePayment, "kind" | "status">[]): PathStep[] {
  const states = stepStates(order, payments);
  const has = (kind: PaymentKind) => payments.some((payment) => payment.kind === kind && payment.status !== "rejected");
  const completed = order.status === "completed";
  const keys: PathKey[] = ["draft", "submitted", "approved"];
  if (order.usesChain) keys.push("po");
  if (order.advanceRequired || has("advance")) keys.push("advance", "advance_pay");
  keys.push("ordered");
  if (order.prepayRequired || has("prepayment")) keys.push("prepayment", "prepayment_pay");
  keys.push("received", "stocked", "docs");
  // Thanh toán sau nhận hàng: chỉ khi còn % sau nhận hàng (100% − tạm ứng − trước nhận hàng) hoặc đã có khoản đó
  if (paymentSplit(order).final > 0 || has("final")) keys.push("final", "final_pay");
  keys.push("completed");

  const finalPays = payments.filter((payment) => payment.kind === "final" && payment.status !== "rejected");
  const docsDone = Boolean(order.docsCollectedAt) || completed;
  const stateOf = (key: PathKey): StepState => {
    if (key === "docs") return docsDone ? "done" : order.status === "received" && order.stockedAt ? "current" : "todo";
    if (key === "final") {
      if (finalPays.some((payment) => payment.status === "requested")) return "current";
      if (finalPays.some((payment) => payment.status === "approved" || payment.status === "paid")) return "done";
      return completed ? "skipped" : docsDone && order.status === "received" ? "current" : "todo";
    }
    const state = states[key];
    // Bước đã chọn trong điều kiện thanh toán thì không "Không dùng" khi chưa tới
    return state === "skipped" && !completed && order.status !== "cancelled" ? "todo" : state;
  };
  const steps = keys.map((key) => ({ key, label: PATH_LABELS[key], state: stateOf(key), stage: key === "docs" ? "final" as const : key === "completed" ? null : key }));
  // Chỉ một bước "đang ở": bước current đầu tiên; các bước current sau đó (chạy song song) giữ nguyên để người dùng thấy
  if (!steps.some((step) => step.state === "current") && order.status !== "cancelled" && !completed) {
    const next = steps.find((step) => step.state === "todo");
    if (next) next.state = "current";
  }
  return steps;
}

/**
 * Bước trên thanh tiến trình mà một hoạt động trong nhật ký đơn thuộc về (để bấm vào bước xem lịch sử của bước đó).
 * Ký đề nghị thanh toán (payment_sign:*) không ghi loại khoản: gán theo đề nghị gần nhất trước thời điểm ký.
 */
export function eventStep(event: { action: string; at: string }, payments: readonly Pick<PurchasePayment, "kind" | "requestedAt">[] = []): PathKey {
  const [verb, detail] = event.action.split(":");
  const kind = (detail === "advance" || detail === "prepayment" || detail === "final") ? detail as PaymentKind : null;
  const requestStep: Record<PaymentKind, PathKey> = { advance: "advance", prepayment: "prepayment", final: "final" };
  const payStep: Record<PaymentKind, PathKey> = { advance: "advance_pay", prepayment: "prepayment_pay", final: "final_pay" };
  switch (verb) {
    case "create": return "draft";
    case "submit": case "sign": return "submitted";
    case "approve": case "reject": return "approved";
    case "issue_po": case "supplier_accept": return "po";
    // Điều chỉnh thanh toán sau khi duyệt: xem ở bước Duyệt (đơn nào cũng có bước này)
    case "reschedule": case "amend_request": case "amend_approve": case "amend_reject": case "amend_cancel": case "amend_sign": return "approved";
    case "order": case "track": case "remind_supplier": return "ordered";
    case "receive": return "received";
    case "stock_in": return "stocked";
    case "collect_docs": return "docs";
    case "complete": case "cancel": return "completed";
    case "payment_request": case "payment_approve": case "payment_reject": return kind ? requestStep[kind] : "final";
    case "paid": return kind ? payStep[kind] : "final_pay";
    case "payment_sign": {
      const before = [...payments].filter((payment) => payment.requestedAt <= event.at).sort((a, b) => b.requestedAt.localeCompare(a.requestedAt))[0];
      return before ? requestStep[before.kind] : "final";
    }
    default: return "ordered";
  }
}

/**
 * Thanh quy trình mua hàng của dự án (thay 4 khối cũ): YCVT rồi các bước của đơn, mỗi cặp "đề nghị → chi" gộp một khối.
 * Mỗi đơn nằm ở khối chứa bước hiện tại của nó; đơn đã hoàn tất / đã hủy nằm ở "Hoàn tất".
 */
export type FlowGroup = "material" | "draft" | "submitted" | "approved" | "po" | "advance" | "ordered" | "prepayment" | "received" | "stocked" | "docs" | "final" | "completed";
export const FLOW_GROUPS: readonly { key: FlowGroup; label: string; form?: string }[] = [
  { key: "material", label: "Yêu cầu vật tư", form: "P-COST-08" }, { key: "draft", label: "Đơn nháp", form: "P-CC-07" }, { key: "submitted", label: "Gửi ký duyệt" },
  { key: "approved", label: "Duyệt" }, { key: "po", label: "PO, NCC ký nhận", form: "P-CC-08" }, { key: "advance", label: "Tạm ứng", form: "P-CF-03" },
  { key: "ordered", label: "Theo dõi đơn hàng" }, { key: "prepayment", label: "TT trước giao", form: "P-CF-03" }, { key: "received", label: "Nhận hàng, kiểm đếm" },
  { key: "stocked", label: "Nhập kho" }, { key: "docs", label: "Hóa đơn, chứng từ" }, { key: "final", label: "Thanh toán", form: "P-CF-03" }, { key: "completed", label: "Hoàn tất" },
];
export function groupOfStep(key: PathKey): FlowGroup {
  if (key === "advance_pay") return "advance";
  if (key === "prepayment_pay") return "prepayment";
  if (key === "final_pay") return "final";
  return key;
}
export function orderGroup(order: Parameters<typeof orderPath>[0], payments: Parameters<typeof orderPath>[1]): FlowGroup {
  if (order.status === "completed" || order.status === "cancelled") return "completed";
  const current = orderPath(order, payments).find((step) => step.state === "current");
  return current ? groupOfStep(current.key) : "draft";
}
