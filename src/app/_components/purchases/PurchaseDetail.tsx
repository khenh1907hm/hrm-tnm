"use client";
import { paymentFileName, podNameOf, poFileName } from "../../../modules/purchases/orderTitle";
import { SkeletonPage } from "../Skeleton";
import { useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AsideSlotContext } from "../projects/asideSlot";
import { ArrowLeft, CalendarClock, Check, FileSignature, FolderCheck, PackageCheck, Pencil, Printer, Send, Truck, Warehouse, X } from "lucide-react";
import { formatVnd } from "../../../modules/projects/cost";
import { systemClock, todayVN } from "../../../lib/clock";
import type { Project } from "../../../modules/projects/types";
import { allowedActions, lineTotal, needsSupplierAccept, nextHint, orderBlock, orderPath, payBlock, paymentDueDate, paymentDueLabel, paymentIssue, paymentSplit, receiveBlock, paymentSummary, stageDepartmentLabel, type EnforcedStage, type PathKey, type StageDepartments } from "../../../modules/purchases/flow";
import { OrderProgress } from "./OrderProgress";
import { projectOrderPath, routePath } from "../routes";
import { StepDetail } from "./StepDetail";
import type { PurchaseStore } from "../../../modules/purchases/store";
import {
  PAYMENT_KIND_LABELS, PURCHASE_KIND_LABELS, PURCHASE_PAYMENT_STATUS_LABELS, PURCHASE_STATUS_LABELS, type PaymentKind, type PaymentRequestInput, type PurchaseEvent, type ReceiptRecord, type PurchaseOrder, type PurchasePayment, type PurchaseRoles,
} from "../../../modules/purchases/types";
import type { Notify } from "../Toast";
import { errorMessage, moneyInput, parseMoney, projectText } from "../projects/projectShared";
import { PurchaseFormModal } from "./PurchaseFormModal";
import { ApprovalChain } from "./ApprovalChain";
import { FormExportButtons, PoBundleButton } from "./FormExport";
import { listAttachments, purchaseFiles, type Attachment } from "./purchaseFiles";
import { SavedAttachments } from "./AttachmentsField";
import { PaymentProofField } from "./PaymentProofField";
import { deliveryText } from "../../../modules/purchases/delivery";
import { MaterialRequestsPanel } from "../projects/MaterialsTab";
import { AmendmentHistory, printAmendment, ScheduleTable, TermsEditor } from "./PaymentTerms";
import { AMENDMENT_REASON_LABELS, installmentRows, nextInstallment, scheduleText, type PurchaseAmendment } from "../../../modules/purchases/schedule";
import { promptDialog } from "../dialogs";

export const STATUS_TONE: Record<PurchaseOrder["status"], string> = { draft: "", submitted: "warn", approved: "ok", rejected: "bad", ordered: "warn", received: "ok", completed: "ok", cancelled: "" };
/** Tiêu đề khung thao tác đang mở ở cuối đơn. */
const PANEL_TITLES = { order: "Đặt hàng", payment: "Đề nghị thanh toán", track: "Cập nhật theo dõi giao hàng", receive: "Nhận hàng, kiểm đếm", issuePo: "Phát hành PO",
  stockIn: "Nhập kho", docs: "Đã thu đủ chứng từ", reschedule: "Đổi hạn / chia đợt thanh toán", amend: "Phụ lục PO: đổi thanh toán" } as const;
const PAY_TONE: Record<PurchasePayment["status"], string> = { requested: "warn", approved: "warn", paid: "ok", rejected: "bad" };
const dateTime = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const dmy = (date: string | null) => date ? date.split("-").reverse().join("/") : "—";

/** Chi tiết một đơn hàng: thanh tiến trình, các nút theo vai trò (PUR-04), khoản chi, theo dõi, nhận hàng, nhật ký. */
export function PurchaseDetail(props: { /** Bước mở sẵn khi vào đơn (vd từ danh sách đề nghị thanh toán). */ initialStep?: PathKey | null; store: PurchaseStore; orderId: string; projects: readonly Project[]; roles: PurchaseRoles; userId: string; isAdmin: boolean; leadProjectIds: ReadonlySet<string>; onBack: () => void; onChanged: () => void; setNotice: Notify }) {
  const { store, setNotice } = props;
  const [order, setOrder] = useState<PurchaseOrder | null | undefined>(undefined);
  const [payments, setPayments] = useState<PurchasePayment[]>([]);
  const [events, setEvents] = useState<PurchaseEvent[]>([]);
  const [editing, setEditing] = useState(false);
  const [panel, setPanel] = useState<"order" | "payment" | "track" | "receive" | "issuePo" | "stockIn" | "docs" | "reschedule" | "amend" | null>(null);
  const [amendments, setAmendments] = useState<PurchaseAmendment[]>([]);
  /** Khoản chi đang mở khung Thực hiện chi / Từ chối (thay hộp hỏi của trình duyệt). */
  const [payDecision, setPayDecision] = useState<{ paymentId: string; mode: "pay" | "reject" } | null>(null);
  // Bổ sung số hóa đơn sau khi đã lập đề nghị (NCC có thể xuất hóa đơn sau khi nhận tiền)
  const [invoiceEdit, setInvoiceEdit] = useState<{ paymentId: string; no: string; date: string } | null>(null);
  /** Khu thao tác cuối khung đơn: form đang mở (đặt hàng, đề nghị thanh toán…) và thanh nút. */
  const bottomRef = useRef<HTMLDivElement>(null);
  // Mở form từ thanh nút dưới: cuộn để thấy đầu form (form nằm ngay trên thanh nút)
  useEffect(() => {
    if (!panel && !payDecision) return;
    const form = bottomRef.current?.querySelector(".po-panel");
    form?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [panel, payDecision]);
  const [chainKey, setChainKey] = useState(0);
  const [departments, setDepartments] = useState<StageDepartments | undefined>(undefined);
  const [stages, setStages] = useState<ReadonlySet<EnforcedStage>>(new Set());
  const [picked, setPicked] = useState<PathKey | null>(props.initialStep ?? null);
  /** Đang xem bước "Yêu cầu vật tư" (phiếu YCVT đã duyệt + báo giá) thay cho bước của đơn. */
  const [materialOpen, setMaterialOpen] = useState(false);
  const [formKey, setFormKey] = useState(0);
  const [today] = useState(() => todayVN(systemClock));
  // Tab dự án có khung bên phải: chuỗi ký hiện ở đó, trên khung Người duyệt
  const asideSlot = useContext(AsideSlotContext);

  const fetchAll = useCallback(() => Promise.all([store.getOrder(props.orderId), store.listPayments(props.orderId), store.listEvents(props.orderId), store.stagePermissions(props.orderId).catch(() => [] as EnforcedStage[]),
    store.listAmendments(props.orderId).catch(() => [] as PurchaseAmendment[])]), [store, props.orderId]);
  const apply = useCallback(([next, pays, logs, mine, changes]: Awaited<ReturnType<typeof fetchAll>>) => { setOrder(next); setPayments(pays); setEvents(logs); setStages(new Set(mine)); setAmendments(changes); }, []);
  useEffect(() => {
    let active = true;
    void store.stageDepartments().then((value) => { if (active) setDepartments(value); }, () => undefined);
    return () => { active = false; };
  }, [store]);
  const reload = useCallback(async () => { try { apply(await fetchAll()); props.onChanged(); } catch (error) { setNotice(errorMessage(error), "error"); } }, [fetchAll, apply, props, setNotice]);
  useEffect(() => {
    let active = true;
    void fetchAll().then((result) => { if (active) apply(result); }, (error: unknown) => { if (active) { setNotice(errorMessage(error), "error"); setOrder(null); } });
    return () => { active = false; };
  }, [fetchAll, apply, setNotice]);

  const act = async (action: () => Promise<unknown>, done: string) => {
    try { await action(); setNotice(done, "success"); setPanel(null); setPayDecision(null); await reload(); } catch (error) { setNotice(errorMessage(error), "error"); }
  };
  const openPanel = (next: NonNullable<typeof panel>) => { setPayDecision(null); setPanel(next); };
  const ask = async (question: string, min = 3) => { const answer = await promptDialog(question) ?? ""; return answer.trim().length >= min ? answer.trim() : null; };

  if (order === undefined) return <SkeletonPage kind="detail" label="Đang tải đơn hàng…" />;
  if (order === null) return <section className="pj-page"><div className="panel empty-state"><p>Không tìm thấy đơn hàng, hoặc bạn không có quyền xem.</p><button type="button" className="button" onClick={props.onBack}>Về danh sách</button></div></section>;

  const project = order.projectId ? props.projects.find((item) => item.id === order.projectId) : null;
  const me = { userId: props.userId, isAdmin: props.isAdmin, isProjectLead: order.projectId ? props.leadProjectIds.has(order.projectId) : false, stages, ...props.roles };
  const deptName = (stage: "received" | "stocked" | "final") => departments?.[stage] ? stageDepartmentLabel(departments[stage]) : "";
  const actions = allowedActions(order, me, payments);
  const summary = paymentSummary(order, payments);
  /** Dữ liệu chung cho P-CC-07 / P-CC-08 / P-CF-03: dự án, số ngân sách đang dùng, chuỗi ký. */
  const orderFormInput = async () => {
    const check = order.projectId && order.budgetCode ? await store.budgetStatus(order.projectId, order.budgetCode, 0, order.id).catch(() => null) : null;
    return {
      order, budgetNumber: check?.sheetNumber ?? "",
      hasComparison: /YCVT-/.test(order.note) || (store.mode === "live" && (await listAttachments(order.id).catch(() => [])).some((item) => item.kind === "price_comparison")),
      project: { code: project?.code ?? order.department ?? "", name: project?.name ?? (order.kind === "office" ? "Văn phòng" : ""), site: project?.site ?? "" },
      steps: order.usesChain && order.status !== "draft" ? await store.listSteps("purchase", order.id) : [],
    };
  };
  // Bước đang xem lịch sử / kết quả: mặc định bước hiện tại
  const steps = orderPath(order, payments);
  const shownStep = steps.find((step) => step.key === picked) ?? steps.find((step) => step.state === "current") ?? steps[0]!;
  // PO nháp người lập sửa được: hiện thẳng form đầy đủ (NCC, giao hàng, dòng hàng, điều kiện thanh toán, tệp, nút đọc báo giá PDF)
  const editInline = actions.has("edit") && !materialOpen && (shownStep.key === "draft" || shownStep.key === "submitted");
  const paymentForm = (payment: PurchasePayment) => (
    <FormExportButtons key={payment.id} compact code="P-CF-03" fileBase={paymentFileName(payment.rfpNo, order.code, order.budgetCode)} setNotice={setNotice} build={async (forms, template) => {
      const base = await orderFormInput();
      const history = payments.filter((item) => item.id !== payment.id && item.status === "paid" && (item.paidAt ?? "") <= (payment.paidAt ?? "9999")).sort((a, b) => (a.paidAt ?? "").localeCompare(b.paidAt ?? ""));
      return forms.fillPaymentRequest(template!, { payment, order, project: base.project, budgetNumber: base.budgetNumber, history, steps: payment.usesChain ? await store.listSteps("payment", payment.id) : [] });
    }} />
  );
  const podFileName = async () => {
    const [{ project }, orders] = await Promise.all([orderFormInput(), order.projectId ? store.listOrders({ projectId: order.projectId }) : Promise.resolve([])]);
    return podNameOf(order, project.code, orders);
  };
  const poName = async () => poFileName(await podFileName(), order.poNo);
  const PAY_KIND: Partial<Record<PathKey, PaymentKind>> = { advance: "advance", advance_pay: "advance", prepayment: "prepayment", prepayment_pay: "prepayment", final: "final", final_pay: "final" };
  const stepForms = (key: PathKey) => {
    if (key === "draft" || key === "submitted" || key === "approved") return <span className="po-form-item">Đơn nháp <FormExportButtons code="P-CC-07" fileBase={/^POD-/i.test(order.title.trim()) ? order.title.trim() : order.code} fileName={podFileName} setNotice={setNotice} build={async (forms, template) => forms.fillPurchaseDraft(template!, await orderFormInput())} /></span>;
    if (key === "po" && order.poNo) return <span className="po-form-item">PO <FormExportButtons code="P-CC-08" fileBase={order.poNo} fileName={poName} setNotice={setNotice} build={async (forms, template) => forms.fillPurchaseOrder(template!, await orderFormInput())} />
      {store.mode === "live" && <PoBundleButton fileBase={order.poNo} fileName={poName} orderId={order.id} setNotice={setNotice} build={async (forms, template) => forms.fillPurchaseOrder(template, await orderFormInput())} />}</span>;
    const kind = PAY_KIND[key];
    const list = kind ? payments.filter((payment) => payment.kind === kind && payment.status !== "rejected") : [];
    return list.length ? <span className="po-form-item">Đề nghị thanh toán {list.map(paymentForm)}</span> : null;
  };
  // Nhắc ngày giao: còn ≤ 3 ngày hoặc quá hẹn, đơn đang chờ giao → người lập nhắc NCC
  const due = (order.status === "approved" || order.status === "ordered") ? (order.expectedDelivery ?? order.neededBy) : null;
  const dueDays = due ? Math.round((Date.parse(`${due}T00:00:00+07:00`) - Date.parse(`${today}T00:00:00+07:00`)) / 86_400_000) : null;
  /** Thông tin riêng của bước đang xem: hàng của đơn, hoặc các khoản chi của bước tạm ứng / thanh toán. */
  const itemsTable = (
    <div className="table-scroll">
      <table className="pj-table">
        <thead><tr><th>Tên hàng</th><th>Quy cách</th><th>ĐVT</th><th className="pj-num">SL đặt</th><th className="pj-num">Đơn giá</th><th className="pj-num">Thành tiền</th>{order.receivedAt && <><th className="pj-num">SL nhận</th><th className="pj-num">SL đạt</th><th>Kiểm tra</th></>}</tr></thead>
        <tbody>{order.items.map((item) => (
          <tr key={item.id}>
            <td>{item.name}</td><td>{item.spec}</td><td>{item.unit}</td>
            <td className="pj-num">{item.quantity.toLocaleString("vi-VN")}</td><td className="pj-num">{formatVnd(item.unitPrice)}</td><td className="pj-num">{formatVnd(lineTotal(item))}</td>
            {order.receivedAt && <><td className="pj-num">{item.receivedQty.toLocaleString("vi-VN")}</td><td className={`pj-num ${item.acceptedQty < item.quantity ? "warn-text" : ""}`}>{item.acceptedQty.toLocaleString("vi-VN")}</td><td>{item.inspectionNote}</td></>}
          </tr>
        ))}</tbody>
        <tfoot><tr><td colSpan={5}>Tổng dự kiến{order.totalActual !== null ? " / thực nhận" : ""}</td><td className="pj-num">{formatVnd(order.totalEstimate)}</td>{order.receivedAt && <td colSpan={3} className="pj-num">Thực nhận: {formatVnd(order.totalActual ?? 0)}</td>}</tr></tfoot>
      </table>
    </div>
  );
  const supplierInfo = [order.supplierContact, order.supplierAddress, order.supplierPhone, order.supplierEmail].filter(Boolean).join(" · ");
  const stepExtra = (key: PathKey): ReactNode => {
    if (key === "draft" || key === "submitted" || key === "approved") return <>
      {itemsTable}
      <p className="po-terms-line">Điều kiện NCC: {(() => { const split = paymentSplit(order); const pct = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`; return <>
        <span className={`pill ${split.advance ? "warn" : ""}`}>{split.advance ? `Tạm ứng ${pct(split.advance)}` : "Không tạm ứng"}</span>
        {split.prepay > 0 && <span className="pill warn">Trước nhận hàng {pct(split.prepay)}</span>}
        {split.final > 0 && <span className="pill">Sau nhận hàng {pct(split.final)}</span>}
        {order.termsRevision ? <span className="pill ok">Theo phụ lục PL{String(order.termsRevision).padStart(2, "0")}</span> : null}
      </>; })()}{order.note ? ` · ${order.note}` : ""}</p>
      {key === "approved" && order.status !== "draft" && order.status !== "submitted" && order.status !== "rejected" && <>
        <h3 className="po-subhead">Lịch thanh toán</h3>
        <ScheduleTable order={order} payments={payments} today={today} />
        {amendments.length > 0 && <><h3 className="po-subhead">Điều chỉnh thanh toán</h3><AmendmentHistory amendments={amendments} order={order} /></>}
      </>}
    </>;
    if (key === "po" || key === "ordered") return <p className="po-terms-line">NCC: <b>{order.supplier || "—"}</b>{supplierInfo ? ` · ${supplierInfo}` : ""} · Giao dự kiến {dmy(order.expectedDelivery)}{order.deliveryAddress ? ` · Giao tới ${deliveryText(order.deliveryAddress)}` : ""}</p>;
    if (key === "received" || key === "stocked") return itemsTable;
    // Hạn thanh toán phần sau nhận hàng: tính từ ngày đủ chứng từ (quy định TNM: ngày 15 tháng sau, hoặc sau n ngày)
    const dueLine = (() => {
      if (paymentSplit(order).final <= 0) return null;
      const due = paymentDueDate(order);
      const today = todayVN(systemClock);
      const left = due ? Math.round((Date.parse(due) - Date.parse(today)) / 86_400_000) : null;
      return <p className="po-terms-line">Hạn thanh toán: {due
        ? <><b className={left !== null && left < 0 ? "bad-text" : left !== null && left <= 3 ? "warn-text" : undefined}>{dmy(due)}</b>{left !== null && left < 0 ? ` (quá hạn ${-left} ngày)` : left === 0 ? " (hôm nay)" : left !== null ? ` (còn ${left} ngày)` : ""}</>
        : <span className="muted">tính khi đủ hóa đơn, chứng từ và đã nhận hàng</span>} · <small className="muted">{paymentDueLabel(order)}</small></p>;
    })();
    if (key === "docs") return dueLine;
    const kind = PAY_KIND[key];
    if (!kind) return null;
    const list = payments.filter((payment) => payment.kind === kind);
    return <>
      {kind === "final" && dueLine}
      <ScheduleTable order={order} payments={payments} today={today} />
      <p className="po-terms-line">Đã chi tạm ứng {formatVnd(summary.advance)} · Đã chi thanh toán {formatVnd(summary.prepayment + summary.final)} · Chờ duyệt / chờ chi {formatVnd(summary.pending)} · <b>Còn phải trả {formatVnd(summary.remaining)}</b></p>
      {!list.length ? <p className="muted">Chưa có đề nghị nào ở bước này.</p> : (
        <div className="table-scroll">
          <table className="pj-table">
            <thead><tr><th>Đề nghị</th><th>Hóa đơn</th><th className="pj-num">Giá trị</th><th>Người nhận</th><th>Trạng thái</th><th /></tr></thead>
            <tbody>{list.map((payment) => (
              <tr key={payment.id}>
                <td>{payment.rfpNo || PAYMENT_KIND_LABELS[payment.kind]}<br /><small className="muted">{dateTime(payment.requestedAt)}{payment.note ? ` · ${payment.note}` : ""}</small></td>
                <td>{invoiceEdit?.paymentId === payment.id ? (
                  <div className="po-invoice-edit">
                    <input aria-label="Số hóa đơn" placeholder="Số hóa đơn" value={invoiceEdit.no} onChange={(event) => setInvoiceEdit({ ...invoiceEdit, no: event.target.value })} />
                    <input type="date" aria-label="Ngày hóa đơn" value={invoiceEdit.date} onChange={(event) => setInvoiceEdit({ ...invoiceEdit, date: event.target.value })} />
                    <span className="button-row">
                      <button type="button" className="button primary" onClick={() => void act(async () => { await store.setInvoice(payment.id, invoiceEdit.no, invoiceEdit.date || null); setInvoiceEdit(null); }, "Đã cập nhật hóa đơn.")}>Lưu</button>
                      <button type="button" className="button" onClick={() => setInvoiceEdit(null)}>Hủy</button>
                    </span>
                  </div>
                ) : <>
                  {payment.invoiceNo || "—"}{payment.invoiceDate ? <><br /><small className="muted">{dmy(payment.invoiceDate)}</small></> : null}
                  {payment.kind !== "advance" && payment.status !== "rejected" && (requestKinds.length > 0 || props.roles.isPayer || props.roles.isApprover) && <><br /><button type="button" className="link-button" onClick={() => setInvoiceEdit({ paymentId: payment.id, no: payment.invoiceNo, date: payment.invoiceDate ?? "" })}>{payment.invoiceNo ? "Sửa hóa đơn" : "Cập nhật hóa đơn"}</button></>}
                </>}</td>
                <td className="pj-num"><b>{formatVnd(payment.amount + payment.vatAmount)}</b>{payment.vatAmount ? <><br /><small className="muted">VAT {formatVnd(payment.vatAmount)}</small></> : null}</td>
                <td>{payment.payee}</td>
                <td><span className={`pill ${PAY_TONE[payment.status]}`}>{PURCHASE_PAYMENT_STATUS_LABELS[payment.status]}</span>{payment.paidAt && <><br /><small className="muted">{dateTime(payment.paidAt)}{payment.paidMethod ? ` · ${payment.paidMethod}` : ""}</small></>}{payment.decisionNote && <><br /><small className="muted">{payment.decisionNote}</small></>}</td>
                <td className="po-actions">
                  {payment.status === "requested" && props.roles.isApprover && !payment.usesChain && <>
                    <button type="button" className="button primary" onClick={() => void act(() => store.decidePayment(payment.id, true, ""), "Đã duyệt khoản chi.")}>Duyệt</button>
                    <button type="button" className="button danger" onClick={() => { setPanel(null); setPayDecision({ paymentId: payment.id, mode: "reject" }); }}>Từ chối</button>
                  </>}
                  {payment.status === "approved" && payBlock(order, payment) && <small className="muted">Chi sau khi nhận hàng</small>}
                  {payment.status === "approved" && props.roles.isPayer && !payBlock(order, payment) && <button type="button" className="button primary" onClick={() => { setPanel(null); setPayDecision({ paymentId: payment.id, mode: "pay" }); }}>Thực hiện chi</button>}
                </td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
    </>;
  };
  // Chuỗi ký: đơn đặt hàng, và đề nghị chi của bước đang xem (nếu là bước tạm ứng / thanh toán)
  const shownKind = PAY_KIND[shownStep.key];
  const pendingAmendment = order.pendingAmendmentId ? amendments.find((item) => item.id === order.pendingAmendmentId) ?? null : null;
  const chains = <>
    {pendingAmendment?.usesChain && <ApprovalChain store={store} docType="amendment" docId={pendingAmendment.id} refreshKey={chainKey} title={`Ký phụ lục ${pendingAmendment.number}`} compact={Boolean(asideSlot)} onChanged={() => void reload()} setNotice={setNotice} />}
    {order.usesChain && <ApprovalChain store={store} docType="purchase" docId={order.id} refreshKey={chainKey} title="Chuỗi ký đơn đặt hàng" compact={Boolean(asideSlot)} onChanged={() => void reload()} setNotice={setNotice} />}
    {shownKind && payments.filter((payment) => payment.kind === shownKind && payment.usesChain && payment.status !== "rejected").map((payment) => (
      <ApprovalChain key={payment.id} store={store} docType="payment" docId={payment.id} refreshKey={chainKey} title={`Ký đề nghị ${PAYMENT_KIND_LABELS[payment.kind].toLowerCase()} ${payment.rfpNo}`} compact={Boolean(asideSlot)} onChanged={() => void reload()} setNotice={setNotice} />
    ))}
  </>;
  const requestKinds = ([["advance", "requestAdvance"], ["prepayment", "requestPrepayment"], ["final", "requestFinal"]] as const).filter(([, action]) => actions.has(action)).map(([kind]) => kind);

  // Nút ít dùng gom vào "Thao tác khác" để bước kế tiếp luôn dễ thấy
  const hasMore = (actions.has("track") && order.status !== "approved") || (actions.has("receive") && order.status === "received") || ["reschedule", "amend", "cancel"].some((key) => actions.has(key as "cancel"));
  return (
    <section className="pj-page">
      <div>
        <button type="button" className="back-button" onClick={props.onBack}><ArrowLeft className="ico" size={16} aria-hidden="true" /> Danh sách đơn hàng</button>
        <div className="page-head">
          <div>
            <span className="pj-code">{order.code} · {PURCHASE_KIND_LABELS[order.kind]}{project ? ` · ${project.code} ${project.name}` : order.department ? ` · ${order.department}` : ""}</span>
            <h1>{order.title}</h1>
            <p>Người lập: {order.requesterName || "—"} · Lập lúc {dateTime(order.createdAt)}{order.neededBy ? ` · Cần trước ${dmy(order.neededBy)}` : ""}</p>
          </div>
          <span className={`pill ${STATUS_TONE[order.status]}`} style={{ fontSize: 14 }}>{PURCHASE_STATUS_LABELS[order.status]}</span>
        </div>
      </div>

      <section className="panel pj-section" aria-label="Tiến trình đơn hàng">
        <OrderProgress order={order} payments={payments} departments={departments} hint={nextHint(order, { userId: props.userId, ...props.roles }, payments)} selected={materialOpen ? null : shownStep.key} onSelect={(key) => { setMaterialOpen(false); setPicked(key); }}
          material={order.materialRequest ? { number: order.materialRequest.number, selected: materialOpen, onSelect: () => setMaterialOpen(true) } : null} />
        {dueDays !== null && dueDays <= 3 && (
          <div className={`po-due${dueDays < 0 ? " is-over" : ""}`} role="status">
            <b>{dueDays > 0 ? `Còn ${dueDays} ngày tới hạn giao (${dmy(due)})` : dueDays === 0 ? `Hôm nay là hạn giao (${dmy(due)})` : `Quá hạn giao ${-dueDays} ngày (hạn ${dmy(due)})`}</b>
            <span>{order.requesterId === props.userId ? "Nhắc nhà cung cấp giao đúng hẹn, rồi ghi lại." : `Người lập ${order.requesterName || ""} cần nhắc nhà cung cấp.`}</span>
          </div>
        )}
        {order.status === "rejected" && <p className="warn-text">{order.usesChain ? "Bị trả về" : "Sếp từ chối"}: {order.decisionNote}. Sửa đơn rồi lập lại.</p>}
        {order.status === "cancelled" && <p className="warn-text">Đơn đã hủy: {order.decisionNote}</p>}
        {actions.has("track") && order.status === "approved" && orderBlock(order, payments) && <p className="warn-text">{projectText("PO_ADVANCE_NOT_PAID")}</p>}
        {receiveBlock(order, payments) && <p className="warn-text">{projectText("PO_PREPAY_NOT_PAID")}</p>}
        {order.status === "received" && !order.stockedAt && !actions.has("stockIn") && deptName("stocked") && <p className="muted">Chờ <b>{deptName("stocked")}</b> nhập kho.</p>}
        {order.status === "received" && order.stockedAt && !order.docsCollectedAt && !actions.has("collectDocs") && deptName("final") && <p className="muted">Chờ <b>{deptName("final")}</b> thu thập chứng từ.</p>}
        {editInline ? <PurchaseFormModal key={`${order.id}-${formKey}`} inline store={store} projects={props.projects} initial={order} lockProject={Boolean(order.projectId)} onClose={() => undefined}
          onSaved={(_, submitted) => { setNotice(submitted ? (order.kind === "project" ? "Đã lập đơn, gửi ký duyệt." : "Đã lập đơn, gửi sếp duyệt.") : "Đã lưu nháp.", "success"); setFormKey((value) => value + 1); setChainKey((value) => value + 1); void reload(); }} />
        : materialOpen && order.materialRequest ? (() => {
          const project = props.projects.find((item) => item.id === order.projectId);
          const scope = project ? { projectId: project.id, code: project.code, name: project.name, site: project.site } : { projectId: null, code: "VP", name: "Văn phòng", site: "" };
          return <MaterialRequestsPanel store={store} scope={scope} fixedRequestId={order.materialRequest.id} myEmployeeId={null} isAdmin={props.isAdmin}
            isLead={Boolean(order.projectId && props.leadProjectIds.has(order.projectId))} canSeeMoney
            orderHref={(id) => order.projectId ? projectOrderPath(order.projectId, id, "dat-hang") : `${routePath("purchases")}/${encodeURIComponent(id)}`} setNotice={setNotice} />;
        })() : <StepDetail step={shownStep} order={order} payments={payments} events={events} forms={stepForms(shownStep.key)} extra={stepExtra(shownStep.key)} live={store.mode === "live"} editable={order.status !== "cancelled"} setNotice={setNotice} />}
        <div className="po-bottom" ref={bottomRef}>
          {pendingAmendment && (
            <div className="po-due" role="status">
              <b>Phụ lục {pendingAmendment.number} đang chờ {pendingAmendment.usesChain ? "ký duyệt" : "sếp duyệt"}: chưa lập đề nghị thanh toán mới.</b>
              <span>{AMENDMENT_REASON_LABELS[pendingAmendment.reasonKind]} · {pendingAmendment.reason}</span>
              <span className="muted">Cũ: {scheduleText(pendingAmendment.oldTerms.schedule)}<br />Mới: <b>{scheduleText(pendingAmendment.newTerms.schedule)}</b></span>
              <div className="po-actions">
                {!pendingAmendment.usesChain && props.roles.isApprover && <>
                  <button type="button" className="button primary" onClick={async () => { const note = await promptDialog("Ghi chú khi duyệt phụ lục (có thể để trống):"); if (note !== null) void act(() => store.decideAmendment(pendingAmendment.id, true, note), "Đã duyệt phụ lục, điều kiện thanh toán mới đã áp dụng."); }}><Check className="ico" size={16} aria-hidden="true" /> Duyệt phụ lục</button>
                  <button type="button" className="button danger" onClick={async () => { const why = await ask("Lý do trả về phụ lục (ít nhất 3 ký tự):"); if (why) void act(() => store.decideAmendment(pendingAmendment.id, false, why), "Đã trả về phụ lục, đơn giữ điều kiện cũ."); }}><X className="ico" size={16} aria-hidden="true" /> Trả về</button>
                </>}
                <button type="button" className="button" onClick={() => printAmendment(pendingAmendment, order)}><Printer className="ico" size={16} aria-hidden="true" /> In phụ lục</button>
                {(pendingAmendment.requestedBy === props.userId || props.isAdmin) && <button type="button" className="button danger" onClick={async () => { const why = await promptDialog("Rút phụ lục (đơn giữ điều kiện cũ). Ghi chú:", ""); if (why !== null) void act(() => store.cancelAmendment(pendingAmendment.id, why), "Đã rút phụ lục."); }}>Rút phụ lục</button>}
              </div>
            </div>
          )}
          {(() => {
            const payment = payDecision ? payments.find((item) => item.id === payDecision.paymentId) : undefined;
            if (!payDecision || !payment) return null;
            const title = `${payDecision.mode === "pay" ? "Thực hiện chi" : "Từ chối"} ${PAYMENT_KIND_LABELS[payment.kind].toLowerCase()}${payment.rfpNo ? ` ${payment.rfpNo}` : ""}`;
            return <div className={`po-panel${payDecision.mode === "reject" ? " is-danger" : ""}`} role="region" aria-label={title}>
              <div className="po-panel-head"><b>{title}</b>
                <button type="button" className="po-panel-close" aria-label="Đóng" onClick={() => setPayDecision(null)}><X size={16} aria-hidden="true" /></button></div>
              <PayDecisionPanel key={`${payment.id}-${payDecision.mode}`} mode={payDecision.mode} payment={payment} proofOrderId={store.mode === "live" ? order.id : null} onCancel={() => setPayDecision(null)}
                onSubmit={(text, note) => payDecision.mode === "pay"
                  ? act(() => store.pay(payment.id, text, note), "Đã thực hiện chi.")
                  : act(() => store.decidePayment(payment.id, false, text), "Đã từ chối khoản chi.")} />
            </div>;
          })()}
          {panel && <div className="po-panel" role="region" aria-label={PANEL_TITLES[panel]}>
          <div className="po-panel-head"><b>{panel === "payment" ? `Đề nghị ${requestKinds.map((kind) => PAYMENT_KIND_LABELS[kind].toLowerCase()).join(" / ")}` : PANEL_TITLES[panel]}</b>
            <button type="button" className="po-panel-close" aria-label="Đóng" onClick={() => setPanel(null)}><X size={16} aria-hidden="true" /></button></div>
          {panel === "order" &&<OrderPanel order={order} onCancel={() => setPanel(null)} onSubmit={(supplier, contact, expected, note) => act(() => store.markOrdered(order.id, supplier, contact, expected, note), "Đã đặt hàng, bắt đầu theo dõi.")} />}
          {panel === "issuePo" && <IssuePoPanel order={order} onCancel={() => setPanel(null)} onSubmit={(supplier, contact) => act(() => store.issuePo(order.id, supplier, contact), "Đã phát hành PO. Gửi PO cho nhà cung cấp ký xác nhận.")} />}
          {(panel === "reschedule" || panel === "amend") && <TermsEditor key={panel} mode={panel === "amend" ? "amendment" : "reschedule"} order={order} payments={payments} onCancel={() => setPanel(null)}
            onSubmit={(terms, reasonKind, reason) => panel === "amend"
              ? act(async () => { await store.requestAmendment(order.id, terms, reasonKind, reason); setChainKey((value) => value + 1); }, order.usesChain ? "Đã lập phụ lục PO, gửi ký duyệt lại." : "Đã lập phụ lục PO, gửi sếp duyệt.")
              : act(() => store.reschedule(order.id, terms, reason), "Đã lưu lịch thanh toán mới.")} />}
          {panel === "payment" && <PaymentPanel kinds={requestKinds} order={order} payments={payments} remaining={Math.max(0, summary.remaining - summary.pending)} onCancel={() => setPanel(null)}
            onSubmit={(input) => act(async () => { await store.requestPayment(order.id, input); setChainKey((value) => value + 1); }, `Đã gửi đề nghị ${PAYMENT_KIND_LABELS[input.kind].toLowerCase()} ${order.usesChain ? "đi ký duyệt" : "cho sếp duyệt"}.`)} />}
          {panel === "track" && <TrackPanel expected={order.expectedDelivery} onCancel={() => setPanel(null)} onSubmit={(note, expected) => act(() => store.track(order.id, note, expected), "Đã cập nhật theo dõi.")} />}
          {panel === "receive" && <ReceivePanel order={order} setNotice={setNotice} onCancel={() => setPanel(null)} onSubmit={(lines, note, record) => act(() => store.receive(order.id, lines, note, record), "Đã ghi nhận hàng và kết quả kiểm tra.")} />}
          {panel === "stockIn" && <StockInPanel order={order} setNotice={setNotice} onCancel={() => setPanel(null)} onSubmit={(receiptNo, location, note) => act(() => store.stockIn(order.id, receiptNo, location, note), order.docsCollectedAt ? "Đã nhập kho." : "Đã nhập kho. Tiếp theo: thu thập chứng từ để thanh toán.")} />}
          {panel === "docs" && <DocsPanel order={order} setNotice={setNotice} onCancel={() => setPanel(null)} onSubmit={(note) => act(() => store.collectDocs(order.id, note), "Đã ghi nhận đủ chứng từ. Đề nghị thanh toán phần còn lại (nếu còn).")} />}
          </div>}
          <div className="po-actionbar" role="toolbar" aria-label="Thao tác với đơn hàng">
            {actions.has("track") && dueDays !== null && dueDays <= 3 && <button type="button" className="button" onClick={async () => { const note = await promptDialog("Đã nhắc NCC. Ghi chú (NCC hẹn giao ngày nào, người liên hệ…):", ""); if (note !== null) void act(() => store.track(order.id, `Đã nhắc NCC giao hàng${note.trim() ? `: ${note.trim()}` : ""}`, null), "Đã ghi lại việc nhắc NCC."); }}>Đã nhắc NCC</button>}
            {actions.has("edit") && !editInline && <button type="button" className="button" onClick={() => setEditing(true)}><Pencil className="ico" size={16} aria-hidden="true" /> Sửa đơn</button>}
            {actions.has("submit") && !editInline && <button type="button" className="button primary" onClick={() => void act(async () => { await store.submit(order.id); setChainKey((value) => value + 1); }, order.kind === "project" ? "Đã lập đơn, gửi ký duyệt." : "Đã lập đơn, gửi sếp duyệt.")}><Send className="ico" size={16} aria-hidden="true" /> Lập đơn, gửi duyệt</button>}
            {actions.has("approve") && <button type="button" className="button primary" onClick={async () => { const note = await promptDialog("Ghi chú khi duyệt (có thể để trống):"); if (note !== null) void act(() => store.decide(order.id, true, note), "Đã duyệt đơn hàng."); }}><Check className="ico" size={16} aria-hidden="true" /> Duyệt đơn</button>}
            {actions.has("reject") && <button type="button" className="button danger" onClick={async () => { const why = await ask("Lý do từ chối (ít nhất 3 ký tự):"); if (why) void act(() => store.decide(order.id, false, why), "Đã từ chối, đơn trả về người lập."); }}><X className="ico" size={16} aria-hidden="true" /> Từ chối</button>}
            {actions.has("issuePo") && <button type="button" className="button primary" onClick={() => openPanel("issuePo")}><Send className="ico" size={16} aria-hidden="true" /> Phát hành PO</button>}
            {actions.has("supplierAccept") && <button type="button" className="button primary" onClick={async () => { const note = await promptDialog("NCC đã ký xác nhận (bản sao PO hoặc báo giá có ô Xác nhận đơn hàng). Ghi chú (ngày ký, tệp đã tải lên…):", ""); if (note !== null) void act(() => store.supplierAccept(order.id, note), "Đã ghi nhận NCC ký xác nhận."); }}><Check className="ico" size={16} aria-hidden="true" /> NCC đã ký xác nhận{needsSupplierAccept(order) ? "" : " (không bắt buộc)"}</button>}
            {actions.has("order") && <button type="button" className="button primary" onClick={() => openPanel("order")}><Truck className="ico" size={16} aria-hidden="true" /> Đặt hàng</button>}
            {requestKinds.length > 0 && <button type="button" className="button" onClick={() => openPanel("payment")}>Đề nghị {requestKinds.map((kind) => PAYMENT_KIND_LABELS[kind].toLowerCase()).join(" / ")}</button>}
            {actions.has("receive") && order.status !== "received" && <button type="button" className="button primary" onClick={() => openPanel("receive")}><PackageCheck className="ico" size={16} aria-hidden="true" /> Nhận hàng, kiểm đếm</button>}
            {actions.has("stockIn") && <button type="button" className="button primary" onClick={() => openPanel("stockIn")}><Warehouse className="ico" size={16} aria-hidden="true" /> Nhập kho</button>}
            {actions.has("collectDocs") && <button type="button" className={`button ${order.stockedAt ? "primary" : ""}`} title={order.stockedAt ? undefined : "NCC gửi chứng từ trước thì ghi nhận luôn, không cần chờ nhập kho"} onClick={() => openPanel("docs")}><FolderCheck className="ico" size={16} aria-hidden="true" /> Đã thu đủ chứng từ{order.stockedAt ? "" : " (trước)"}</button>}
            {actions.has("complete") && <button type="button" className="button primary" onClick={() => void act(() => store.complete(order.id, ""), order.kind === "project" ? "Đã hoàn tất. Tiền thực nhận đã ghi vào chi phí vật tư của dự án." : "Đã hoàn tất đơn hàng.")}><Check className="ico" size={16} aria-hidden="true" /> Hoàn tất đơn (Thành công)</button>}
            {hasMore && (
              <details className="po-more" onClick={(event) => { if ((event.target as HTMLElement).closest(".po-more-menu button")) event.currentTarget.removeAttribute("open"); }}>
                <summary className="button">Thao tác khác</summary>
                <div className="po-more-menu">
                  {actions.has("track") && order.status !== "approved" && <button type="button" className="button" onClick={() => openPanel("track")}>Cập nhật theo dõi</button>}
                  {actions.has("receive") && order.status === "received" && <button type="button" className="button" onClick={() => openPanel("receive")}><PackageCheck className="ico" size={16} aria-hidden="true" /> Sửa nhận hàng, kiểm đếm</button>}
                  {actions.has("reschedule") && <button type="button" className="button" title="Giữ % từng mốc, tách đợt / đổi hạn; áp dụng ngay" onClick={() => openPanel("reschedule")}><CalendarClock className="ico" size={16} aria-hidden="true" /> Đổi hạn / chia đợt</button>}
                  {actions.has("amend") && <button type="button" className="button" title="Đổi % các mốc, số lần thanh toán; ký duyệt lại" onClick={() => openPanel("amend")}><FileSignature className="ico" size={16} aria-hidden="true" /> Phụ lục PO: đổi thanh toán</button>}
                  {actions.has("cancel") && <button type="button" className="button danger" onClick={async () => { const why = await ask("Lý do hủy đơn (ít nhất 3 ký tự):"); if (why) void act(() => store.cancel(order.id, why), "Đã hủy đơn."); }}>Hủy đơn</button>}
                </div>
              </details>
            )}
          </div>
        </div>
      </section>

      {asideSlot ? createPortal(chains, asideSlot) : chains}

      {editing && <PurchaseFormModal store={store} projects={props.projects} initial={order} onClose={() => setEditing(false)} onSaved={(_, submitted) => { setEditing(false); setNotice(submitted ? "Đã lập đơn, gửi sếp duyệt." : "Đã lưu nháp.", "success"); void reload(); }} />}
    </section>
  );
}

function OrderPanel(props: { order: PurchaseOrder; onCancel: () => void; onSubmit: (supplier: string, contact: string, expected: string | null, note: string) => Promise<void> }) {
  const [supplier, setSupplier] = useState(props.order.supplier);
  const [contact, setContact] = useState(props.order.supplierContact);
  const [expected, setExpected] = useState(props.order.neededBy ?? "");
  const [note, setNote] = useState("");
  return (
    <div className="po-inline">
      <label className="field"><span>Nhà cung cấp *</span><input value={supplier} autoFocus onChange={(event) => setSupplier(event.target.value)} /></label>
      <label className="field"><span>Liên hệ</span><input value={contact} onChange={(event) => setContact(event.target.value)} /></label>
      <label className="field"><span>Ngày giao dự kiến</span><input type="date" value={expected} onChange={(event) => setExpected(event.target.value)} /></label>
      <label className="field"><span>Ghi chú (số PO, báo giá…)</span><input value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" onClick={() => void props.onSubmit(supplier, contact, expected || null, note)}>Xác nhận đặt hàng</button></div>
    </div>
  );
}

/** Đề nghị tạm ứng / thanh toán (P-CF-03): tiền trước thuế, thuế GTGT, số và ngày hóa đơn (tạm ứng ghi "tạm ứng"). */
function PaymentPanel(props: { kinds: PaymentKind[]; order: PurchaseOrder; payments: readonly PurchasePayment[]; remaining: number; onCancel: () => void; onSubmit: (input: PaymentRequestInput) => Promise<void> }) {
  const { order } = props;
  // Số gợi ý theo % đã chốt trên PO, trừ phần cùng loại đã đề nghị (không tính khoản bị trả về)
  const basis = order.totalActual ?? order.totalEstimate;
  const split = paymentSplit(order);
  const used = (of: PaymentKind) => props.payments.filter((payment) => payment.kind === of && payment.status !== "rejected").reduce((sum, payment) => sum + payment.amount, 0);
  // Lịch nhiều đợt: gợi ý số còn lại của đợt kế tiếp trong mốc (vd đợt 1/2 của phần sau nhận hàng)
  const rows = installmentRows(order, props.payments, todayVN(systemClock));
  const suggest = (of: PaymentKind) => {
    const next = rows.filter((row) => row.installment.kind === of).length > 1 ? nextInstallment(rows, of) : null;
    if (next) return Math.max(0, Math.min(next.remaining, props.remaining));
    const pct = of === "advance" ? split.advance : of === "prepayment" ? split.prepay : 0;
    return pct > 0 ? Math.max(0, Math.min(Math.round(basis * pct / 100) - used(of), props.remaining)) : props.remaining;
  };
  const nextOf = (of: PaymentKind) => { const mine = rows.filter((row) => row.installment.kind === of); const next = nextInstallment(rows, of); return mine.length > 1 && next ? `Đợt ${next.index + 1} (${mine.indexOf(next) + 1}/${mine.length} của ${of === "final" ? "phần sau nhận hàng" : of === "advance" ? "tạm ứng" : "phần trước nhận hàng"})${next.installment.due ? `, hạn ${next.installment.due.split("-").reverse().join("/")}` : ""}` : ""; };
  const [kind, setKind] = useState<PaymentKind>(props.kinds[0]!);
  const [amount, setAmount] = useState(suggest(props.kinds[0]!));
  // Thuế GTGT tự tính theo thuế suất của đơn (như báo giá) để đề nghị đúng số tiền phải trả; sửa tay thì giữ số đã sửa
  const rate = order.vatRate ?? 8;
  const vatOf = (net: number) => Math.round(net * rate / 100);
  const [vat, setVat] = useState(vatOf(suggest(props.kinds[0]!)));
  const [vatEdited, setVatEdited] = useState(false);
  const changeAmount = (next: number) => { setAmount(next); if (!vatEdited) setVat(vatOf(next)); };
  const [invoiceNo, setInvoiceNo] = useState("");
  const [invoiceDate, setInvoiceDate] = useState("");
  const [payee, setPayee] = useState(order.supplier);
  const [note, setNote] = useState("");
  const isAdvance = kind === "advance";
  const issue = paymentIssue(order, props.payments, { kind, amount, vatAmount: vat, invoiceNo });
  return (
    <div className="po-inline">
      <label className="field"><span>Loại</span><select value={kind} onChange={(event) => { const next = event.target.value as PaymentKind; setKind(next); changeAmount(suggest(next)); }}>{props.kinds.map((item) => <option key={item} value={item}>{PAYMENT_KIND_LABELS[item]}</option>)}</select></label>
      <label className="field"><span>Số tiền trước thuế (VNĐ) *</span><input inputMode="numeric" autoFocus value={moneyInput(amount)} onChange={(event) => changeAmount(parseMoney(event.target.value))} /><small className="field-hint">Còn có thể đề nghị {formatVnd(props.remaining)}{nextOf(kind) ? ` · ${nextOf(kind)}` : ""}</small></label>
      <label className="field"><span>Thuế GTGT · {rate}% theo báo giá</span><input inputMode="numeric" value={moneyInput(vat)} onChange={(event) => { setVatEdited(true); setVat(parseMoney(event.target.value)); }} />
        <span className="button-row">{[0, 5, 8, 10].map((pct) => <button key={pct} type="button" className="link-button" onClick={() => { setVatEdited(pct !== rate); setVat(Math.round(amount * pct / 100)); }}>{pct}%</button>)}</span></label>
      {isAdvance
        ? <p className="field"><span>Số hóa đơn</span><small className="field-hint">Tạm ứng: ghi “tạm ứng”, hóa đơn nộp khi thanh toán.</small></p>
        : <>
          <label className="field"><span>Số hóa đơn</span><input value={invoiceNo} placeholder="Để trống nếu NCC chưa xuất hóa đơn" onChange={(event) => setInvoiceNo(event.target.value)} /></label>
          <label className="field"><span>Ngày hóa đơn</span><input type="date" value={invoiceDate} onChange={(event) => setInvoiceDate(event.target.value)} /></label>
        </>}
      <label className="field"><span>Người nhận</span><input value={payee} onChange={(event) => setPayee(event.target.value)} /></label>
      <label className="field"><span>Nội dung</span><input value={note} placeholder={isAdvance ? "vd: Tạm ứng 30% theo báo giá" : "vd: Thanh toán đợt 2 theo hóa đơn"} onChange={(event) => setNote(event.target.value)} /></label>
      <p className="field"><span>Giá trị đề nghị (gồm VAT)</span><b>{formatVnd(amount + vat)}</b></p>
      {issue && amount > 0 && <p className="form-error" role="alert">{projectText(issue)}</p>}
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" disabled={Boolean(issue)} onClick={() => void props.onSubmit({ kind, amount, vatAmount: vat, invoiceNo, invoiceDate: invoiceDate || null, payee, note })}>{order.usesChain ? "Gửi ký duyệt" : "Gửi sếp duyệt"}</button></div>
    </div>
  );
}

function TrackPanel(props: { expected: string | null; onCancel: () => void; onSubmit: (note: string, expected: string | null) => Promise<void> }) {
  const [note, setNote] = useState("");
  const [expected, setExpected] = useState(props.expected ?? "");
  return (
    <div className="po-inline">
      <label className="field" style={{ gridColumn: "span 2" }}><span>Tiến độ *</span><input value={note} autoFocus placeholder="vd: NCC báo đã xuất kho, xe giao chiều mai" onChange={(event) => setNote(event.target.value)} /></label>
      <label className="field"><span>Ngày giao dự kiến</span><input type="date" value={expected} onChange={(event) => setExpected(event.target.value)} /></label>
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" disabled={note.trim().length < 2} onClick={() => void props.onSubmit(note, expected && expected !== props.expected ? expected : null)}>Lưu</button></div>
    </div>
  );
}

/** Phát hành PO chính thức (P-CC-08): xác nhận nhà cung cấp; hệ thống cấp số PO. */
function IssuePoPanel(props: { order: PurchaseOrder; onCancel: () => void; onSubmit: (supplier: string, contact: string) => Promise<void> }) {
  const [supplier, setSupplier] = useState(props.order.supplier);
  const [contact, setContact] = useState(props.order.supplierContact);
  return (
    <div className="po-inline">
      <label className="field"><span>Nhà cung cấp *</span><input value={supplier} autoFocus onChange={(event) => setSupplier(event.target.value)} /></label>
      <label className="field"><span>Người nhận PO (Ông/Bà, điện thoại)</span><input value={contact} onChange={(event) => setContact(event.target.value)} /></label>
      <p className="field"><span>Lưu ý</span><small className="field-hint">Đơn có tạm ứng / trả trước: NCC phải ký xác nhận (bản sao PO, hoặc báo giá NCC đã ký ô “Xác nhận đơn hàng”) rồi mới chi tiền và đặt hàng. Đơn trả sau nhận hàng: không bắt buộc NCC ký.</small></p>
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" disabled={supplier.trim().length < 2} onClick={() => void props.onSubmit(supplier, contact)}>Phát hành PO</button></div>
    </div>
  );
}

/**
 * Tệp bằng chứng bắt buộc của một bước (nhận hàng, nhập kho, thu chứng từ): tải lên thẳng vào đơn, báo số tệp đã có
 * để khóa nút xác nhận khi chưa có tệp. Máy chủ cũng chặn (PO_RECEIVE / STOCK / DOCS_PROOF_REQUIRED).
 */
function ProofFiles(props: { orderId: string; kind: "delivery" | "stock" | "docs"; label: string; setNotice: Notify; onCount: (count: number) => void }) {
  const { kind, label, onCount } = props;
  const kinds = useMemo(() => [{ kind, label, required: true }], [kind, label]);
  const changed = useCallback((items: Attachment[]) => onCount(items.filter((item) => item.kind === kind).length), [kind, onCount]);
  return <SavedAttachments parentId={props.orderId} api={purchaseFiles} kinds={kinds} editable requireSigned onlyKinds setNotice={props.setNotice} onChanged={changed}
    missingText="Chưa có tệp: chụp ảnh hoặc tải lên ít nhất một tệp" />;
}

function ReceivePanel(props: { order: PurchaseOrder; setNotice: Notify; onCancel: () => void; onSubmit: (lines: { id: string; receivedQty: number; acceptedQty: number; note: string }[], note: string, record: ReceiptRecord) => Promise<void> }) {
  const [proofs, setProofs] = useState(0);
  const [recordNo, setRecordNo] = useState("");
  const [signedByBoth, setSignedByBoth] = useState(false);
  const needsRecord = props.order.usesChain;
  const [lines, setLines] = useState(() => props.order.items.map((item) => ({ id: item.id, receivedQty: item.receivedQty || item.quantity, acceptedQty: item.acceptedQty || item.quantity, note: item.inspectionNote })));
  const [note, setNote] = useState("");
  const update = (index: number, patch: Partial<(typeof lines)[number]>) => setLines((current) => current.map((line, at) => at === index ? { ...line, ...patch } : line));
  return (
    <div className="pj-page">
      <div className="table-scroll">
        <table className="pj-table po-items">
          <thead><tr><th>Hàng</th><th className="pj-num">SL đặt</th><th className="pj-num">SL nhận</th><th className="pj-num">SL đạt</th><th>Kết quả kiểm tra</th></tr></thead>
          <tbody>{props.order.items.map((item, index) => (
            <tr key={item.id}>
              <td>{item.name} <small className="muted">{item.unit}</small></td>
              <td className="pj-num">{item.quantity.toLocaleString("vi-VN")}</td>
              <td style={{ width: 110 }}><input type="number" min={0} step="any" aria-label={`Số nhận ${item.name}`} value={lines[index]!.receivedQty} onChange={(event) => update(index, { receivedQty: Number(event.target.value) })} /></td>
              <td style={{ width: 110 }}><input type="number" min={0} step="any" aria-label={`Số đạt ${item.name}`} value={lines[index]!.acceptedQty} onChange={(event) => update(index, { acceptedQty: Number(event.target.value) })} /></td>
              <td><input aria-label={`Ghi chú kiểm tra ${item.name}`} value={lines[index]!.note} placeholder="Đạt / thiếu / lỗi…" onChange={(event) => update(index, { note: event.target.value })} /></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <label className="field"><span>Ghi chú biên bản nhận hàng</span><input value={note} placeholder="vd: Nhận tại công trường, người nhận: …" onChange={(event) => setNote(event.target.value)} /></label>
      <small className="muted">Số đạt không được lớn hơn số nhận. Tiền thực nhận = số đạt × đơn giá. Nhận nhiều đợt thì lưu lại nhiều lần.</small>
      <div className="po-inline">
        <label className="field"><span>Số biên bản giao nhận (nếu có)</span><input value={recordNo} placeholder="vd: BBGN-0012" onChange={(event) => setRecordNo(event.target.value)} /></label>
        <label className="po-term"><input type="checkbox" checked={signedByBoth} onChange={(event) => setSignedByBoth(event.target.checked)} /><span><b>Biên bản đã có chữ ký của cả hai bên</b><small>Rủi ro hàng hóa chỉ chuyển sang bên mua khi có xác nhận bằng văn bản của cả hai bên (điều khoản PO).</small></span></label>
      </div>
      <ProofFiles orderId={props.order.id} kind="delivery" label="Bằng chứng nhận hàng: biên bản giao nhận, ảnh hàng nhận" setNotice={props.setNotice} onCount={setProofs} />
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" disabled={!proofs || (needsRecord && !signedByBoth)} title={proofs ? undefined : "Cần ít nhất một tệp bằng chứng"} onClick={() => void props.onSubmit(lines, note, { recordNo, signedByBoth })}>Lưu kết quả nhận hàng</button></div>
    </div>
  );
}

/** Nhập kho sau khi nhận hàng, kiểm đếm: số phiếu nhập kho (để trống thì tự cấp), vị trí kho; số lượng nhập = số đạt. */
function StockInPanel(props: { order: PurchaseOrder; setNotice: Notify; onCancel: () => void; onSubmit: (receiptNo: string, location: string, note: string) => Promise<void> }) {
  const [proofs, setProofs] = useState(0);
  const [receiptNo, setReceiptNo] = useState("");
  const [location, setLocation] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [quality, setQuality] = useState<string[] | null>(null);
  const orderId = props.order.id;
  useEffect(() => {
    let active = true;
    void listAttachments(orderId).then((files) => { if (active) setQuality(files.filter((file) => file.kind === "quality").map((file) => file.fileName)); }, () => undefined);
    return () => { active = false; };
  }, [orderId]);
  return (
    <div className="pj-page">
      {quality && (quality.length
        ? <p className="list-notice">CO/CQ, QA/QC đã có: {quality.join(", ")}. Xem ở bước Nhận hàng hoặc Nhập kho.</p>
        : <p className="list-notice is-warn">Chưa có CO/CQ, QA/QC của lô hàng: nên xin người lập đơn tải lên trước khi nhập kho (vẫn nhập kho được).</p>)}
      <div className="table-scroll">
        <table className="pj-table po-items">
          <thead><tr><th>Hàng nhập kho</th><th>ĐVT</th><th className="pj-num">SL đặt</th><th className="pj-num">SL nhận</th><th className="pj-num">SL nhập kho (đạt)</th></tr></thead>
          <tbody>{props.order.items.map((item) => (
            <tr key={item.id}><td>{item.name}{item.spec ? <><br /><small className="muted">{item.spec}</small></> : null}</td><td>{item.unit}</td>
              <td className="pj-num">{item.quantity.toLocaleString("vi-VN")}</td><td className="pj-num">{item.receivedQty.toLocaleString("vi-VN")}</td>
              <td className="pj-num"><b>{item.acceptedQty.toLocaleString("vi-VN")}</b></td></tr>
          ))}</tbody>
        </table>
      </div>
      <div className="po-inline">
        <label className="field"><span>Số phiếu nhập kho</span><input value={receiptNo} autoFocus placeholder={`Để trống: PNK-${props.order.code}`} onChange={(event) => setReceiptNo(event.target.value)} /></label>
        <label className="field"><span>Kho / vị trí</span><input value={location} placeholder="vd: Kho công trường, kệ A2" onChange={(event) => setLocation(event.target.value)} /></label>
        <label className="field"><span>Ghi chú</span><input value={note} placeholder="vd: Người giao, người nhận kho" onChange={(event) => setNote(event.target.value)} /></label>
      </div>
      <small className="muted">Số lượng nhập kho lấy theo số đạt ở bước Nhận hàng, kiểm đếm. Sai số lượng thì sửa Nhận hàng trước, nhập kho xong không sửa được.</small>
      <ProofFiles orderId={props.order.id} kind="stock" label="Bằng chứng nhập kho: phiếu nhập kho, ảnh hàng trong kho" setNotice={props.setNotice} onCount={setProofs} />
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" disabled={busy || !proofs} title={proofs ? undefined : "Cần ít nhất một tệp bằng chứng"} onClick={() => { setBusy(true); void props.onSubmit(receiptNo, location, note).finally(() => setBusy(false)); }}>Xác nhận nhập kho</button></div>
    </div>
  );
}

/** Đã thu đủ chứng từ: bắt buộc có ít nhất một tệp hóa đơn / chứng từ; ghi chú số hóa đơn, BBGN… */
function DocsPanel(props: { order: PurchaseOrder; setNotice: Notify; onCancel: () => void; onSubmit: (note: string) => Promise<void> }) {
  const [proofs, setProofs] = useState(0);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <div className="pj-page">
      <ProofFiles orderId={props.order.id} kind="docs" label="Hóa đơn GTGT, chứng từ giao hàng" setNotice={props.setNotice} onCount={setProofs} />
      <label className="field"><span>Ghi chú</span><input value={note} placeholder="vd: HĐ GTGT số…, BBGN, phiếu nhập kho, CO/CQ" onChange={(event) => setNote(event.target.value)} /></label>
      {!props.order.stockedAt && <small className="muted">NCC gửi chứng từ trước thì ghi nhận luôn, không cần chờ nhập kho.</small>}
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button><button type="button" className="button primary" disabled={busy || !proofs} title={proofs ? undefined : "Cần ít nhất một tệp chứng từ"} onClick={() => { setBusy(true); void props.onSubmit(note).finally(() => setBusy(false)); }}>Xác nhận đã thu đủ chứng từ</button></div>
    </div>
  );
}

const PAY_METHODS = ["Chuyển khoản", "Tiền mặt", "Ủy nhiệm chi"] as const;
/** Kế toán xác nhận đã chi (hình thức chi, ghi chú) hoặc người duyệt từ chối khoản chi (lý do). */
function PayDecisionPanel(props: { mode: "pay" | "reject"; payment: PurchasePayment; proofOrderId: string | null; onCancel: () => void; onSubmit: (text: string, note: string) => Promise<void> }) {
  const { payment } = props;
  const isPay = props.mode === "pay";
  const [text, setText] = useState(isPay ? "Chuyển khoản" : "");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [matched, setMatched] = useState(false);
  const ready = isPay ? text.trim().length >= 2 && (matched || !props.proofOrderId) : text.trim().length >= 3;
  return (
    <div className="po-inline">
      <p className="field"><span>Người nhận</span><span className="po-readonly">{payment.payee || "—"}</span></p>
      <p className="field"><span>Hóa đơn</span><span className="po-readonly">{payment.invoiceNo || "—"}{payment.invoiceDate ? ` · ${dmy(payment.invoiceDate)}` : ""}</span></p>
      <p className="field"><span>Số tiền {isPay ? "chi" : "đề nghị"} (gồm VAT)</span><b>{formatVnd(payment.amount + payment.vatAmount)}</b></p>
      {isPay ? <>
        {props.proofOrderId && <PaymentProofField orderId={props.proofOrderId} paymentId={payment.id} due={payment.amount + payment.vatAmount} onMatched={setMatched} />}
        <label className="field"><span>Hình thức chi *</span><input value={text} autoFocus placeholder="vd: Chuyển khoản Vietcombank" onChange={(event) => setText(event.target.value)} />
          <span className="button-row">{PAY_METHODS.map((method) => <button key={method} type="button" className="link-button" onClick={() => setText(method)}>{method}</button>)}</span></label>
        <label className="field"><span>Ghi chú</span><input value={note} placeholder="vd: Số UNC, ngân hàng, người nhận tiền mặt" onChange={(event) => setNote(event.target.value)} /></label>
      </> : (
        <label className="field po-inline-wide"><span>Lý do từ chối *</span><input value={text} autoFocus placeholder="vd: Sai số hóa đơn, thiếu chứng từ" onChange={(event) => setText(event.target.value)} />
          <small className="field-hint">Ít nhất 3 ký tự. Người lập sẽ thấy lý do này và lập lại đề nghị.</small></label>
      )}
      <div className="button-row"><button type="button" className="button" onClick={props.onCancel}>Hủy</button>
        <button type="button" className={`button ${isPay ? "primary" : "danger-solid"}`} disabled={!ready || busy}
          onClick={() => { setBusy(true); void props.onSubmit(text.trim(), note.trim()).finally(() => setBusy(false)); }}>
          {isPay ? <><Check className="ico" size={16} aria-hidden="true" /> Xác nhận đã chi</> : <><X className="ico" size={16} aria-hidden="true" /> Từ chối khoản chi</>}</button></div>
    </div>
  );
}
