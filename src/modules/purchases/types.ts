/** Đặt hàng (mua hàng) cho dự án hoặc văn phòng, có phê duyệt (migration 20261112090000_purchase_orders.sql). */
import type { Installment } from "./schedule";

export type PurchaseKind = "project" | "office";
export const PURCHASE_KIND_LABELS: Record<PurchaseKind, string> = { project: "Dự án", office: "Văn phòng" };

export type PaymentDueMode = "tnm" | "days";
export type PurchaseStatus = "draft" | "submitted" | "approved" | "rejected" | "ordered" | "received" | "completed" | "cancelled";
export const PURCHASE_STATUS_LABELS: Record<PurchaseStatus, string> = {
  draft: "Nháp",
  submitted: "Chờ duyệt",
  approved: "Đã duyệt",
  rejected: "Bị từ chối",
  ordered: "Đang theo dõi",
  received: "Đã nhận hàng",
  completed: "Hoàn tất",
  cancelled: "Đã hủy",
};

export type PurchaseItem = {
  id: string;
  name: string;
  spec: string;
  unit: string;
  quantity: number;
  unitPrice: number;
  receivedQty: number;
  acceptedQty: number;
  inspectionNote: string;
};

export type PurchaseOrder = {
  id: string;
  code: string;
  kind: PurchaseKind;
  projectId: string | null;
  title: string;
  requesterId: string;
  requesterName: string;
  department: string;
  neededBy: string | null;
  deliveryAddress: string;
  supplier: string;
  /** Người liên hệ bên NCC (ô "Tới" trên PO). */
  supplierContact: string;
  /** Địa chỉ, điện thoại, email NCC (ô Địa chỉ / Điện thoại / Email trên P-CC-08). */
  supplierAddress: string;
  supplierPhone: string;
  supplierEmail: string;
  expectedDelivery: string | null;
  note: string;
  status: PurchaseStatus;
  totalEstimate: number;
  totalActual: number | null;
  decisionNote: string;
  submittedAt: string | null;
  approvedAt: string | null;
  orderedAt: string | null;
  receivedAt: string | null;
  completedAt: string | null;
  createdAt: string;
  items: PurchaseItem[];
  /** Mã ngân sách (mã chi phí P-COST-03), bắt buộc với đơn dự án khi gửi duyệt. */
  budgetCode: string | null;
  /** Phiếu yêu cầu vật tư (YCVT) đã sinh ra đơn này, nếu có. */
  materialRequest?: { id: string; number: string } | null;
  /** Ảnh chụp lúc gửi / duyệt: A = ngân sách của mã, B = đã đặt trước đơn này. */
  budgetA: number | null;
  budgetB: number | null;
  /** Đơn đi chuỗi ký theo bộ phận (đơn dự án theo quy trình mới). */
  usesChain: boolean;
  /** Điều kiện thanh toán của NCC: có cần tạm ứng (bao nhiêu %), có cần thanh toán trước khi giao hàng. */
  advanceRequired: boolean;
  advancePct: number | null;
  prepayRequired: boolean;
  /** % thanh toán trước khi nhận hàng (null ở đơn cũ: phần trước giao là toàn bộ phần còn lại sau tạm ứng). */
  prepayPct?: number | null;
  /**
   * Hạn thanh toán phần sau nhận hàng, tính từ ngày thu đủ chứng từ: "tnm" (mặc định, quy định Thiên Nhật Minh: đủ chứng từ trong tháng
   * thì chi ngày 15 tháng sau) hoặc "days" (sau paymentDueDays ngày).
   */
  paymentDueMode?: PaymentDueMode;
  paymentDueDays?: number | null;
  /** Thuế suất VAT (%) theo báo giá NCC; giá đơn lưu chưa VAT, đề nghị thanh toán cộng lại VAT theo thuế suất này. Đơn cũ: 8. */
  vatRate?: number;
  /** Lịch thanh toán nhiều đợt (đặt khi đổi hạn / chia đợt hoặc phụ lục PO); null: mỗi mốc một đợt theo % trên đơn. */
  paymentSchedule?: Installment[] | null;
  /** Số phụ lục PO đã duyệt (0: chưa điều chỉnh điều kiện thanh toán). */
  termsRevision?: number;
  /** Phụ lục PO đang chờ ký duyệt: chưa lập đề nghị thanh toán mới, chưa đổi hạn được. */
  pendingAmendmentId?: string | null;
  /** PO chính thức (P-CC-08) do Hành chánh phát hành sau khi Lãnh đạo duyệt, và ngày NCC ký nhận PO (PO chỉ hiệu lực khi NCC ký bản sao gửi lại). */
  poNo: string;
  poIssuedAt: string | null;
  supplierAcceptedAt: string | null;
  supplierAcceptNote: string;
  /** Số biên bản giao nhận có chữ ký hai bên (rủi ro chuyển sang bên mua khi có xác nhận bằng văn bản của cả hai bên). */
  receiptRecordNo: string;
  /** Nhập kho (sau nhận hàng, kiểm đếm): ngày, số phiếu nhập kho, vị trí kho, ghi chú, người nhập. */
  stockedAt: string | null;
  stockReceiptNo: string;
  stockLocation: string;
  stockNote: string;
  stockedByName: string;
  /** Đã thu đủ chứng từ (hóa đơn GTGT, biên bản giao nhận, phiếu nhập kho…) để thanh toán. */
  docsCollectedAt: string | null;
  docsNote: string;
};

export type PurchaseDraft = Pick<PurchaseOrder, "kind" | "projectId" | "title" | "department" | "neededBy" | "deliveryAddress" | "supplier" | "supplierContact" | "supplierAddress" | "supplierPhone" | "supplierEmail" | "note" | "budgetCode" | "advanceRequired" | "advancePct" | "prepayRequired" | "prepayPct" | "paymentDueMode" | "paymentDueDays" | "vatRate"> & { items: Omit<PurchaseItem, "receivedQty" | "acceptedQty" | "inspectionNote">[] };

export type PaymentKind = "advance" | "prepayment" | "final";
export const PAYMENT_KIND_LABELS: Record<PaymentKind, string> = { advance: "Tạm ứng", prepayment: "Thanh toán trước", final: "Thanh toán còn lại" };
export type PurchasePaymentStatus = "requested" | "approved" | "paid" | "rejected";
export const PURCHASE_PAYMENT_STATUS_LABELS: Record<PurchasePaymentStatus, string> = { requested: "Chờ ký duyệt", approved: "Chờ kế toán chi", paid: "Đã chi", rejected: "Từ chối / trả về" };

export type PurchasePayment = {
  id: string;
  orderId: string;
  kind: PaymentKind;
  amount: number;
  payee: string;
  note: string;
  status: PurchasePaymentStatus;
  requestedAt: string;
  approvedAt: string | null;
  paidAt: string | null;
  paidMethod: string;
  decisionNote: string;
  /** Số đề nghị thanh toán (RFP-…), số và ngày hóa đơn ("tạm ứng" khi tạm ứng), thuế GTGT; amount là tiền trước thuế. */
  rfpNo: string;
  invoiceNo: string;
  invoiceDate: string | null;
  vatAmount: number;
  /** Khoản của đơn dự án: ký theo chuỗi Phụ trách → P. Kỹ thuật → P. Vật tư → Lãnh đạo rồi Kế toán chi. */
  usesChain: boolean;
};

export type PurchaseEvent = { id: string; orderId: string; at: string; actorName: string; action: string; note: string };

/** Vai trò của người đăng nhập với đặt hàng (hàm purchase_my_roles). */
export type PurchaseRoles = { isApprover: boolean; isPayer: boolean; seesAll: boolean; /** Thuộc P. Vật tư (phát hành PO). */ isPoIssuer?: boolean };
export type PurchaseApprover = { employeeId: string; name: string; hasAccount: boolean };

export type ReceiveLine = { id: string; receivedQty: number; acceptedQty: number; note: string };
/** Biên bản giao nhận của một lần nhận hàng. */
export type ReceiptRecord = { recordNo: string; signedByBoth: boolean };

/** Nội dung một đề nghị tạm ứng / thanh toán (mẫu P-CF-03). */
export type PaymentRequestInput = { kind: PaymentKind; amount: number; vatAmount: number; invoiceNo: string; invoiceDate: string | null; payee: string; note: string };
