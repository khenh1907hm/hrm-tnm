import type { ApprovalDocType, ApprovalStep, Department, DepartmentMembers } from "./approval";
import type { EnforcedStage, StageDepartments } from "./flow";
import type { BudgetLine, BudgetSheet, BudgetSheetHeader, CostCode, BudgetStatus } from "./budget";
import type { ContractDraft, ProjectContract } from "./contract";
import type { ExplanatoryDraft, ExplanatoryReport } from "./explanatory";
import type { MaterialQuote, MaterialQuoteDraft, MaterialRequest, MaterialRequestDraft } from "./materials";
import type { AmendmentReason, PaymentTerms, PurchaseAmendment } from "./schedule";
import type { PaymentRequestInput, ReceiptRecord, PurchaseApprover, PurchaseDraft, PurchaseEvent, PurchaseOrder, PurchasePayment, PurchaseRoles, ReceiveLine } from "./types";

/** Việc của một người với đơn đã duyệt (khớp public.my_purchase_tasks): upload = tải tệp, ai xem đơn cũng làm được. */
export type PurchaseTask = "docs" | "upload" | "receive" | "stock" | "pay";
export const PURCHASE_TASK_LABELS: Record<PurchaseTask, string> = { docs: "Thu chứng từ", upload: "Tải tệp", receive: "Nhận hàng", stock: "Nhập kho", pay: "Thực hiện chi" };

/**
 * Nguồn dữ liệu đặt hàng: bộ nhớ (demo, người dùng demo là Admin + người duyệt + người chi) hoặc Supabase (RLS + hàm purchase_*).
 * Lỗi nghiệp vụ ném Error có message là mã (vd "PO_NOT_APPROVER"), dùng errorCode() ở modules/projects/store.
 */
export interface PurchaseStore {
  readonly mode: "demo" | "live";
  myUserId(): Promise<string>;
  myRoles(): Promise<PurchaseRoles>;
  approvers(): Promise<PurchaseApprover[]>;
  setApprovers(employeeIds: readonly string[]): Promise<void>;

  /** Mọi đơn người xem thấy (tải theo lô nên không bị cắt ở 1000 dòng); có projectId thì chỉ đơn của dự án đó. */
  listOrders(filter?: { projectId?: string }): Promise<PurchaseOrder[]>;
  getOrder(id: string): Promise<PurchaseOrder | null>;
  saveDraft(draft: PurchaseDraft & { id?: string }): Promise<PurchaseOrder>;
  deleteDraft(id: string): Promise<void>;
  listPayments(orderId: string): Promise<PurchasePayment[]>;
  /** Đề nghị thanh toán của nhiều đơn trong một lượt (thay vì gọi listPayments cho từng đơn). */
  listPaymentsFor(orderIds: readonly string[]): Promise<PurchasePayment[]>;
  /** Khoản chi đang chờ sếp duyệt hoặc chờ chi (trong các đơn người xem thấy). */
  listPendingPayments(): Promise<PurchasePayment[]>;
  /** Việc đến lượt tôi theo chức danh (thu chứng từ, nhận hàng, nhập kho, chi), theo mã đơn. Cùng quy tắc với app điện thoại. */
  listMyTasks(): Promise<Record<string, PurchaseTask[]>>;
  listEvents(orderId: string): Promise<PurchaseEvent[]>;

  submit(id: string): Promise<void>;
  decide(id: string, approve: boolean, note: string): Promise<void>;
  markOrdered(id: string, supplier: string, contact: string, expected: string | null, note: string): Promise<void>;
  track(id: string, note: string, expected: string | null): Promise<void>;
  requestPayment(id: string, input: PaymentRequestInput): Promise<void>;
  /** Bổ sung / sửa số và ngày hóa đơn của một đề nghị thanh toán (kể cả sau khi đã chi: NCC có thể xuất hóa đơn sau). Không áp dụng cho tạm ứng và khoản bị từ chối. */
  setInvoice(paymentId: string, invoiceNo: string, invoiceDate: string | null): Promise<void>;
  decidePayment(paymentId: string, approve: boolean, note: string): Promise<void>;
  pay(paymentId: string, method: string, note: string): Promise<void>;
  receive(id: string, lines: readonly ReceiveLine[], note: string, record?: ReceiptRecord): Promise<void>;
  /** Hành chánh phát hành PO chính thức (đơn dự án đã được Lãnh đạo duyệt); ký luôn bước Hành chánh nếu đang chờ. */
  issuePo(id: string, supplier: string, contact: string): Promise<void>;
  /** Ghi nhận NCC đã ký bản sao PO gửi lại (ngày, ghi chú nơi lưu bản ký). */
  supplierAccept(id: string, note: string): Promise<void>;
  /** Nhập kho sau khi nhận hàng, kiểm đếm; số phiếu để trống thì tự cấp PNK-<mã đơn>. Trả về số phiếu. */
  stockIn(id: string, receiptNo: string, location: string, note: string): Promise<string>;
  /** Đã thu đủ chứng từ để thanh toán (sau nhập kho). */
  collectDocs(id: string, note: string): Promise<void>;
  /** Phòng ban phụ trách từng giai đoạn (đã gộp mặc định). */
  stageDepartments(): Promise<StageDepartments>;
  /** Admin / Giám đốc: lưu phòng ban phụ trách từng giai đoạn. */
  setStageDepartments(value: StageDepartments): Promise<void>;
  /** Giai đoạn của đơn mà người đăng nhập làm được theo phòng ban được giao. */
  stagePermissions(id: string): Promise<EnforcedStage[]>;
  complete(id: string, note: string): Promise<void>;
  cancel(id: string, note: string): Promise<void>;

  /* Điều chỉnh thanh toán sau khi duyệt (modules/purchases/schedule.ts). */
  /** Lịch sử đổi hạn / phụ lục PO của đơn (mới nhất trước). */
  listAmendments(orderId: string): Promise<PurchaseAmendment[]>;
  /** Đổi hạn / chia đợt, giữ % từng mốc: áp dụng ngay (Kế toán, người duyệt, phụ trách dự án, Admin). */
  reschedule(id: string, terms: PaymentTerms, reason: string): Promise<void>;
  /** Lập phụ lục PO đổi điều kiện thanh toán; đơn dự án đi chuỗi ký, đơn văn phòng chờ sếp duyệt. Trả về id phụ lục. */
  requestAmendment(id: string, terms: PaymentTerms, reasonKind: AmendmentReason, reason: string): Promise<string>;
  /** Sếp duyệt / trả về phụ lục của đơn không đi chuỗi ký. */
  decideAmendment(amendmentId: string, approve: boolean, note: string): Promise<void>;
  /** Người lập phụ lục (hoặc Admin) rút phụ lục đang chờ ký. */
  cancelAmendment(amendmentId: string, note: string): Promise<void>;

  /* Mua hàng dự án theo quy trình (giai đoạn A): mã chi phí, ngân sách theo mã, chuỗi ký. */
  costCodes(): Promise<CostCode[]>;
  listBudgetSheets(projectId: string): Promise<BudgetSheet[]>;
  /** Lập lần ngân sách mới (chép từ lần mới nhất); trả về id. */
  newBudgetSheet(projectId: string): Promise<string>;
  saveBudgetSheet(id: string, header: BudgetSheetHeader, lines: readonly BudgetLine[]): Promise<void>;
  submitBudgetSheet(id: string): Promise<void>;
  deleteBudgetSheet(id: string): Promise<void>;
  /** A (ngân sách của mã) và B (đã đặt, trừ đơn đang xét) theo lần ngân sách đã duyệt mới nhất; null khi dự án chưa có ngân sách duyệt. */
  checkBudget(projectId: string, code: string, orderId: string | null): Promise<{ sheetNumber: string; a: number; b: number } | null>;
  /** Cho người đặt hàng: số ngân sách đang dùng, các mã chọn được, đơn `amount` có vượt không. a, b chỉ Admin / Giám đốc có (người khác null). */
  budgetStatus(projectId: string, code: string | null, amount: number, orderId: string | null): Promise<BudgetStatus | null>;
  listSteps(docType: ApprovalDocType, docId: string): Promise<(ApprovalStep & { canSign: boolean })[]>;
  sign(stepId: string, approve: boolean, note: string): Promise<void>;
  /** Nhắc gấp người đang đến lượt ký (chuông + email); trả về số người được nhắc. */
  remind(stepId: string, note: string): Promise<number>;
  myApprovals(): Promise<PendingApproval[]>;
  departments(): Promise<{ department: Department; employeeId: string; name: string }[]>;
  setDepartments(members: DepartmentMembers): Promise<void>;

  /* Báo cáo giải thích P-COST-05: Lãnh đạo duyệt thì ngân sách các mã có E > 0 được cộng thêm E. */
  listExplanatory(projectId: string): Promise<ExplanatoryReport[]>;
  saveExplanatory(draft: ExplanatoryDraft): Promise<string>;
  submitExplanatory(id: string): Promise<void>;
  deleteExplanatory(id: string): Promise<void>;

  /* Yêu cầu vật tư P-COST-08, hỏi giá, bảng so sánh, lên đơn nháp. */
  /** projectId null: YCVT của Văn phòng. */
  listMaterialRequests(projectId: string | null): Promise<MaterialRequest[]>;
  /** Quỹ Văn phòng của một năm (không chia hạng mục); null khi chưa đặt. */
  officeFund(year: number): Promise<{ amount: number; note: string } | null>;
  setOfficeFund(year: number, amount: number, note: string): Promise<void>;
  saveMaterialRequest(draft: MaterialRequestDraft): Promise<string>;
  submitMaterialRequest(id: string): Promise<void>;
  deleteMaterialRequest(id: string): Promise<void>;
  closeMaterialRequest(id: string, note: string): Promise<void>;
  /** Mã ngân sách từng dòng (P. Vật tư điền khi hỏi giá, phiếu đã duyệt). */
  setMaterialCodes(id: string, codes: Record<string, string | null>): Promise<void>;
  listQuotes(requestId: string): Promise<MaterialQuote[]>;
  saveQuote(draft: MaterialQuoteDraft): Promise<string>;
  deleteQuote(id: string): Promise<void>;
  /** Chọn báo giá và lập đơn đặt hàng nháp (mỗi mã ngân sách một đơn); trả về id các đơn. */
  ordersFromQuote(requestId: string, quoteId: string): Promise<string[]>;
  /** Lập PO nháp trống cho một hạng mục (mã ngân sách) của phiếu; văn phòng truyền null (cả phiếu một PO). Trả về id đơn. */
  orderFromGroup(requestId: string, code: string | null): Promise<string>;

  /* Xác nhận dự án P-COST-01 (mỗi lần sửa hợp đồng là một lần mới). */
  listContracts(projectId: string): Promise<ProjectContract[]>;
  newContract(projectId: string): Promise<string>;
  saveContract(id: string, draft: ContractDraft): Promise<void>;
  submitContract(id: string): Promise<void>;
  deleteContract(id: string): Promise<void>;
}

/** Một phiếu đang chờ người đăng nhập ký. */
export type PendingApproval = { stepId: string; docType: ApprovalDocType; docId: string; projectId: string | null; projectCode: string; title: string; amount: number; role: ApprovalStep["role"]; targetDate: string;
  /** Đề nghị thanh toán / phụ lục PO: đơn hàng chứa phiếu đó (để mở). */
  orderId?: string };

/** Mục của dự án mở được theo đường dẫn ?muc=… (tab). */
export const DOC_PROJECT_TAB: Partial<Record<ApprovalDocType, string>> = { budget: "ngan-sach", explanatory: "bao-cao-giai-thich", material: "yeu-cau-vat-tu", contract: "hop-dong" };
