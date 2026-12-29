"use client";
import { useEffect, useMemo, useState } from "react";
import { ArrowLeft, Check, ChevronRight, CircleDashed, Crown, ExternalLink, FileText, Paperclip, Undo2, X } from "lucide-react";
import { systemClock, todayVN } from "../../lib/clock";
import { getSupabaseClient } from "../../lib/supabase/client";
import { DOC_TYPE_LABELS, stepTitle, type ApprovalDocType, type ApprovalStep } from "../../modules/purchases/approval";
import { EXPLANATORY_KIND_LABELS, ATTACHMENT_LABELS, explanationText, lineFileCode } from "../../modules/purchases/explanatory";
import { CONTRACT_ATTACHMENT_LABELS } from "../../modules/purchases/contract";
import { quoteTotal } from "../../modules/purchases/materials";
import { MILESTONE_LABELS, AMENDMENT_REASON_LABELS, AMENDMENT_STATUS_LABELS } from "../../modules/purchases/schedule";
import { PURCHASE_STATUS_LABELS, PAYMENT_KIND_LABELS, PURCHASE_PAYMENT_STATUS_LABELS } from "../../modules/purchases/types";
import { costCodeLabel, quoteAmount, CONFIRMATION_LABELS } from "../../modules/purchases/budget";
import { paymentTermsLabel } from "../../modules/purchases/flow";
import { formatVnd } from "../../modules/projects/cost";
import { openAppLink, type BoardCard, type BoardColumn } from "./accountApi";
import { contractFiles, explanatoryFiles, formatSize, purchaseFiles, type Attachment, type AttachmentApi } from "./purchases/purchaseFiles";
import { getPurchaseStore } from "./purchases/usePurchaseStore";
import type { PurchaseOrder } from "../../modules/purchases/types";
import { errorMessage } from "./projects/projectShared";
import type { Notify } from "./Toast";
import { canSeeCodeBalance } from "./projects/ownProjectCreator";
import "./approvalMobile.css";

type Action = "approve" | "return" | "director";
const TABS: readonly { key: BoardColumn; label: string }[] = [
  { key: "todo", label: "Chờ tôi ký" }, { key: "waiting", label: "Đang chờ" }, { key: "approved", label: "Đã duyệt" }, { key: "returned", label: "Trả về" },
];
const docLabel = (type: string) => DOC_TYPE_LABELS[type as ApprovalDocType] ?? type;
const dmy = (iso: string | null) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");

/** Tên dự án theo id (thẻ duyệt chỉ có mã dự án). */
function useProjectNames(cards: readonly BoardCard[]) {
  const [names, setNames] = useState<Record<string, string>>({});
  const ids = useMemo(() => [...new Set(cards.map((card) => card.projectId).filter((id): id is string => Boolean(id)))].sort().join(","), [cards]);
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client || !ids) return;
    let active = true;
    void client.from("projects").select("id,name").in("id", ids.split(",")).then(({ data }) => {
      if (active && data) setNames(Object.fromEntries((data as { id: string; name: string }[]).map((row) => [row.id, row.name])));
    });
    return () => { active = false; };
  }, [ids]);
  return names;
}

/** Tệp đính kèm của một phiếu: đơn hàng và đề nghị thanh toán (tệp của đơn), báo cáo giải thích, Confirm Contract. */
async function loadAttachments(card: BoardCard): Promise<{ api: AttachmentApi; items: Attachment[] } | null> {
  if (card.docType === "purchase") return { api: purchaseFiles, items: await purchaseFiles.list(card.docId) };
  if (card.docType === "explanatory") return { api: explanatoryFiles, items: await explanatoryFiles.list(card.docId) };
  if (card.docType === "contract") return { api: contractFiles, items: await contractFiles.list(card.docId) };
  if (card.docType === "payment" || card.docType === "amendment") {
    const orderId = await orderIdOf(card);
    return orderId ? { api: purchaseFiles, items: await purchaseFiles.list(orderId) } : null;
  }
  return null;
}

/** Đơn mua đứng sau phiếu (đơn hàng, đề nghị thanh toán, phụ lục PO); loại khác trả về null. */
async function orderIdOf(card: BoardCard): Promise<string | null> {
  if (card.docType === "purchase") return card.docId;
  if (card.docType !== "payment" && card.docType !== "amendment") return null;
  const client = getSupabaseClient();
  const { data } = client ? await client.from(card.docType === "payment" ? "purchase_payments" : "purchase_amendments").select("order_id").eq("id", card.docId).maybeSingle() : { data: null };
  return (data as { order_id?: string } | null)?.order_id ?? null;
}

/** Nội dung đơn xem ngay trên điện thoại: thông tin chính và từng mặt hàng xếp dọc (không cần mở trang máy tính). */
function OrderContent(props: { card: BoardCard }) {
  const { card } = props;
  const [order, setOrder] = useState<PurchaseOrder | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void orderIdOf(card).then((id) => (id ? getPurchaseStore("live").getOrder(id) : null)).then((value) => { if (active) setOrder(value); }, () => { if (active) setOrder(null); });
    return () => { active = false; };
  }, [card]);
  if (order === undefined) return <section className="am-box"><h3>Nội dung đơn</h3><p className="muted">Đang tải…</p></section>;
  if (!order) return <section className="am-box"><h3>Nội dung đơn</h3><p className="muted">Không đọc được đơn này.</p></section>;
  const subtotal = order.items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0);
  const vatRate = order.vatRate ?? 8;
  const vat = Math.round((subtotal * vatRate) / 100);
  const facts: [string, string][] = [
    ["Số đơn", order.poNo || order.code], ["Nhà cung cấp", order.supplier], ["Người đề nghị", [order.requesterName, order.department].filter(Boolean).join(" · ")],
    ["Cần ngày", dmy(order.neededBy)], ["NCC hẹn giao", dmy(order.expectedDelivery)], ["Giao tới", order.deliveryAddress], ["Liên hệ NCC", [order.supplierContact, order.supplierPhone, order.supplierEmail].filter(Boolean).join(" · ")],
    ["Địa chỉ NCC", order.supplierAddress], ["Thanh toán", paymentTermsLabel(order)], ["Mã ngân sách", order.budgetCode ? costCodeLabel(order.budgetCode) : ""], ["Phiếu vật tư", order.materialRequest?.number ?? ""],
    ["Trạng thái", PURCHASE_STATUS_LABELS[order.status]], ["Ghi chú", order.note], ["Ghi chú duyệt", order.decisionNote],
  ];
  return (
    <section className="am-box">
      <h3>Nội dung đơn ({order.items.length} mặt hàng)</h3>
      <dl className="am-facts">{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      <ol className="am-items">
        {order.items.map((item) => (
          <li key={item.id}>
            <b>{item.name}</b>
            {item.spec && <small>{item.spec}</small>}
            <span><small>{item.quantity.toLocaleString("vi-VN")} {item.unit} × {formatVnd(item.unitPrice)}</small><b>{formatVnd(item.quantity * item.unitPrice)}</b></span>
          </li>
        ))}
      </ol>
      <dl className="am-facts am-totals">
        <div><dt>Cộng (chưa VAT)</dt><dd>{formatVnd(subtotal)}</dd></div>
        <div><dt>VAT {vatRate}%</dt><dd>{formatVnd(vat)}</dd></div>
        <div><dt>Tổng cộng</dt><dd><b>{formatVnd(subtotal + vat)}</b></dd></div>
      </dl>
    </section>
  );
}

/** Đề nghị thanh toán và phụ lục PO: thông tin của chính phiếu, đặt trên phần nội dung đơn. */
function SlipContent(props: { card: BoardCard }) {
  const { card } = props;
  const [facts, setFacts] = useState<[string, string][] | null>(null);
  useEffect(() => {
    let active = true;
    const store = getPurchaseStore("live");
    void orderIdOf(card).then(async (orderId): Promise<[string, string][]> => {
      if (!orderId) return [];
      if (card.docType === "payment") {
        const pay = (await store.listPayments(orderId)).find((item) => item.id === card.docId);
        if (!pay) return [];
        return [["Số đề nghị", pay.rfpNo], ["Loại", PAYMENT_KIND_LABELS[pay.kind]], ["Người nhận", pay.payee], ["Số hóa đơn", [pay.invoiceNo, dmy(pay.invoiceDate)].filter(Boolean).join(" · ")],
          ["Tiền trước thuế", formatVnd(pay.amount)], ["Thuế GTGT", formatVnd(pay.vatAmount)], ["Tổng đề nghị", formatVnd(pay.amount + pay.vatAmount)], ["Trạng thái", PURCHASE_PAYMENT_STATUS_LABELS[pay.status]], ["Ghi chú", pay.note], ["Ghi chú duyệt", pay.decisionNote]];
      }
      const doc = (await store.listAmendments(orderId)).find((item) => item.id === card.docId);
      if (!doc) return [];
      const terms = (value: typeof doc.newTerms) => value.schedule.map((part) => `${MILESTONE_LABELS[part.kind]} ${part.pct}%${part.due ? ` (hạn ${dmy(part.due)})` : ""}`).join("; ");
      return [["Số phụ lục", doc.number], ["Người lập", doc.requestedByName], ["Lý do", [AMENDMENT_REASON_LABELS[doc.reasonKind], doc.reason].filter(Boolean).join(": ")],
        ["Điều kiện cũ", terms(doc.oldTerms)], ["Điều kiện mới", terms(doc.newTerms)], ["Trạng thái", AMENDMENT_STATUS_LABELS[doc.status]], ["Ghi chú duyệt", doc.decisionNote]];
    }).then((value) => { if (active) setFacts(value); }, () => { if (active) setFacts([]); });
    return () => { active = false; };
  }, [card]);
  if (!facts?.length) return null;
  return (
    <section className="am-box">
      <h3>{docLabel(card.docType)}</h3>
      <dl className="am-facts">{facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    </section>
  );
}

/**
 * Ký duyệt trên điện thoại (màn hẹp): một danh sách thẻ gọn theo 4 nhóm, chạm thẻ mở trang chi tiết
 * (dự án, phiếu, giai đoạn ký, tệp đính kèm) với nút Ký / Trả về cố định ở đáy màn hình.
 */
export function ApprovalMobile(props: { cards: readonly BoardCard[]; isDirector: boolean; onAction: (card: BoardCard, action: Action) => void; setNotice: Notify }) {
  const [tab, setTab] = useState<BoardColumn>("todo");
  const [openKey, setOpenKey] = useState<string | null>(null);
  const names = useProjectNames(props.cards);
  const keyOf = (card: BoardCard) => `${card.docType}:${card.docId}`;
  const opened = props.cards.find((card) => keyOf(card) === openKey) ?? null;
  const list = props.cards.filter((card) => card.column === tab);
  const today = todayVN(systemClock);
  const projectLine = (card: BoardCard) => [card.projectCode, card.projectId ? names[card.projectId] : ""].filter(Boolean).join(" · ") || "Văn phòng";

  if (opened) return <ApprovalDetail card={opened} projectLine={projectLine(opened)} isDirector={props.isDirector} onBack={() => setOpenKey(null)} onAction={(action) => props.onAction(opened, action)} setNotice={props.setNotice} />;

  return (
    <div className="am">
      <nav className="am-tabs" aria-label="Nhóm phiếu">
        {TABS.map((item) => {
          const count = props.cards.filter((card) => card.column === item.key).length;
          return <button key={item.key} type="button" aria-pressed={tab === item.key} className={tab === item.key ? "is-on" : undefined} onClick={() => setTab(item.key)}>
            {item.label}{count > 0 && <b className={item.key === "todo" ? "am-badge hot" : "am-badge"}>{count}</b>}
          </button>;
        })}
      </nav>
      {!list.length ? <p className="am-empty">{tab === "todo" ? "Không có phiếu nào chờ bạn ký." : "Không có phiếu."}</p> : (
        <ul className="am-list">
          {list.map((card) => {
            const late = card.column !== "approved" && card.column !== "returned" && card.targetDate !== null && card.targetDate < today;
            return (
              <li key={keyOf(card)}>
                <button type="button" className={`am-card${late ? " is-late" : ""}`} onClick={() => setOpenKey(keyOf(card))}>
                  <span className="am-project">{projectLine(card)}</span>
                  <span className="am-doc"><span className="am-type">{docLabel(card.docType)}</span> {card.title || "—"}</span>
                  <span className="am-meta">
                    {card.amount > 0 && <b className="am-amount">{formatVnd(card.amount)}</b>}
                    <span className="am-stage">{card.column === "approved" ? "Đã duyệt xong" : card.column === "returned" ? "Bị trả về" : `Bước ${Math.min(card.signed + 1, card.total)}/${card.total}: ${stepTitle(card.role, card.assignee) || "—"}`}</span>
                    {late && <span className="am-late">Quá hạn {dmy(card.targetDate)}</span>}
                  </span>
                  <span className="am-bar" aria-hidden="true"><span style={{ width: `${card.total ? (card.signed / card.total) * 100 : 0}%` }} /></span>
                  <ChevronRight className="am-chevron" size={18} aria-hidden="true" />
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

type DocTable = { columns: string[]; rows: string[][]; foot: string[] };
const diffVnd = (value: number) => (value < 0 ? `(${formatVnd(-value)})` : formatVnd(value));
/** Báo cáo giải thích thành bảng. Người không được xem số dư chỉ thấy ngân sách cũ và số cần đặt. */
function explanatoryTable(lines: readonly { code: string; budgetA: number; orderedB: number; neededC: number }[], full: boolean): DocTable {
  const cells = (a: number, b: number, c: number) => (full ? [formatVnd(a), formatVnd(b), formatVnd(c), formatVnd(b + c), diffVnd(b + c - a)] : [formatVnd(a), formatVnd(c)]);
  const total = (pick: (line: { budgetA: number; orderedB: number; neededC: number }) => number) => sumOf(lines.map(pick));
  return {
    columns: full ? ["Mã", "Ngân sách cũ", "Đã đặt", "Cần đặt", "Ngân sách mới", "Chênh lệch"] : ["Mã", "Ngân sách cũ", "Cần đặt"],
    rows: lines.map((line) => [line.code, ...cells(line.budgetA, line.orderedB, line.neededC)]),
    foot: ["Tổng", ...cells(total((line) => line.budgetA), total((line) => line.orderedB), total((line) => line.neededC))],
  };
}

type DocView = { facts: [string, string][]; items: { key: string; title: string; sub?: string; left?: string; right?: string }[]; totals: [string, string][]; table?: DocTable };

const sumOf = (values: number[]) => values.reduce((sum, value) => sum + value, 0);

/** Nội dung các phiếu không phải đơn mua: Confirm Contract, yêu cầu vật tư, báo cáo giải thích, ngân sách. */
async function loadDocView(card: BoardCard, showBalance: boolean): Promise<DocView | null> {
  const store = getPurchaseStore("live");
  if (card.docType === "material") {
    const doc = (await store.listMaterialRequests(card.projectId)).find((item) => item.id === card.docId);
    if (!doc) return null;
    const quotes = await store.listQuotes(doc.id).catch(() => []);
    return {
      facts: [["Số phiếu", doc.number], ["Người yêu cầu", doc.requesterName], ["Ngày yêu cầu", dmy(doc.requestedOn)], ["Ghi chú", doc.note]],
      items: doc.items.map((item) => ({ key: item.id, title: item.name, sub: [item.spec, item.maker, item.note].filter(Boolean).join(" · "), left: item.neededOn ? `Cần ngày ${dmy(item.neededOn)}` : "", right: `${item.quantity.toLocaleString("vi-VN")} ${item.unit}` })),
      totals: quotes.map((quote): [string, string] => [`${quote.selected ? "✓ " : ""}${quote.supplier}`, formatVnd(quoteTotal(quote, doc.items))]),
    };
  }
  if (!card.projectId) return null;
  if (card.docType === "contract") {
    const doc = (await store.listContracts(card.projectId)).find((item) => item.id === card.docId);
    if (!doc) return null;
    return {
      facts: [["Lần", String(doc.revision)], ["Loại", CONFIRMATION_LABELS[doc.confirmation]], ["Hồ sơ kèm", Object.entries(CONTRACT_ATTACHMENT_LABELS).filter(([key]) => doc.attachments[key as keyof typeof doc.attachments]).map(([, label]) => label).join("; ")], ["Nội dung", doc.description], ["Khách hàng", doc.customerName], ["Chủ đầu tư", doc.ownerName], ["Số báo giá", doc.quoteNo], ["PO / email khách", [doc.customerDocNo, dmy(doc.customerDocDate)].filter(Boolean).join(" · ")],
        ["Thời gian", [dmy(doc.startOn), dmy(doc.endOn)].filter(Boolean).join(" – ")], ["Thanh toán", doc.paymentTerms], ["Ghi chú", doc.note]],
      items: [],
      totals: [["Giá trị báo giá", formatVnd(doc.quoteValue)], ["Giá trị xác nhận", formatVnd(doc.confirmedValue)]],
    };
  }
  if (card.docType === "explanatory") {
    const doc = (await store.listExplanatory(card.projectId)).find((item) => item.id === card.docId);
    if (!doc) return null;
    return {
      facts: [["Số báo cáo", doc.number], ["Loại", EXPLANATORY_KIND_LABELS[doc.kind]], ["Người lập", doc.createdByName], ["Ngày hoàn thành", dmy(doc.warrantyDoneOn)], ["Hồ sơ kèm", Object.entries(ATTACHMENT_LABELS).filter(([key]) => doc.attachments[key as keyof typeof doc.attachments]).map(([, label]) => label).join("; ")], ["Giải thích", explanationText(doc)]],
      // Số đã đặt và chênh lệch (tính ra số dư) chỉ người được xem số dư thấy
      items: [],
      table: explanatoryTable(doc.lines, showBalance || (await canSeeCodeBalance(card.projectId)) === true),
      totals: [],
    };
  }
  if (card.docType === "budget") {
    const doc = (await store.listBudgetSheets(card.projectId)).find((item) => item.id === card.docId);
    if (!doc) return null;
    return {
      facts: [["Số ngân sách", doc.number], ["Loại", CONFIRMATION_LABELS[doc.confirmation]], ["Số báo giá", doc.quoteNo], ["Tỷ giá", doc.exchangeRate > 1 ? doc.exchangeRate.toLocaleString("vi-VN") : ""], ["Ghi chú", doc.note]],
      items: doc.lines.map((line, index) => ({ key: `${line.code}-${index}`, title: costCodeLabel(line.code), sub: [line.nett ? `Giá nett ${formatVnd(line.nett)}` : "", line.contingency ? `Dự phòng ${formatVnd(line.contingency)}` : "", line.supplier && (quoteAmount(line.supplier) === null ? line.supplier : `NCC / thầu phụ báo ${formatVnd(quoteAmount(line.supplier)!)}`), line.remark].filter(Boolean).join(" · "), left: "Ngân sách", right: formatVnd(line.budget) })),
      totals: [["Giá báo khách", formatVnd(doc.offerPrice)], ["Giá trị hợp đồng", formatVnd(doc.contractValue)], ["Tổng ngân sách", formatVnd(sumOf(doc.lines.map((line) => line.budget)))]],
    };
  }
  return null;
}

function DocContent(props: { card: BoardCard; showBalance: boolean }) {
  const { card, showBalance } = props;
  const [view, setView] = useState<DocView | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    void loadDocView(card, showBalance).then((value) => { if (active) setView(value); }, () => { if (active) setView(null); });
    return () => { active = false; };
  }, [card, showBalance]);
  if (view === undefined) return <section className="am-box"><h3>Nội dung phiếu</h3><p className="muted">Đang tải…</p></section>;
  if (!view) return <section className="am-box"><h3>Nội dung phiếu</h3><p className="muted">Không đọc được phiếu này.</p></section>;
  return (
    <section className="am-box">
      <h3>Nội dung phiếu</h3>
      <dl className="am-facts">{view.facts.filter(([, value]) => value).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {view.items.length > 0 && <ol className="am-items">
        {view.items.map((item) => <li key={item.key}><b>{item.title}</b>{item.sub && <small>{item.sub}</small>}<span><small>{item.left}</small><b>{item.right}</b></span></li>)}
      </ol>}
      {view.table && <div className="am-table"><table>
        <thead><tr>{view.table.columns.map((column) => <th key={column}>{column}</th>)}</tr></thead>
        <tbody>{view.table.rows.map((row) => <tr key={row[0]}>{row.map((cell, index) => <td key={index}>{cell}</td>)}</tr>)}</tbody>
        <tfoot><tr>{view.table.foot.map((cell, index) => <td key={index}>{cell}</td>)}</tr></tfoot>
      </table></div>}
      {view.totals.length > 0 && <dl className="am-facts am-totals">{view.totals.map(([label, value]) => <div key={label}><dt>{label}</dt><dd><b>{value}</b></dd></div>)}</dl>}
    </section>
  );
}

function ApprovalDetail(props: { card: BoardCard; projectLine: string; isDirector: boolean; onBack: () => void; onAction: (action: Action) => void; setNotice: Notify }) {
  const { card, setNotice } = props;
  const [steps, setSteps] = useState<ApprovalStep[] | null>(null);
  const [files, setFiles] = useState<{ api: AttachmentApi; items: Attachment[] } | null | undefined>(undefined);
  useEffect(() => {
    let active = true;
    const store = getPurchaseStore("live");
    void store.listSteps(card.docType as ApprovalDocType, card.docId).then((list) => { if (active) setSteps(list); }, () => { if (active) setSteps([]); });
    void loadAttachments(card).then((value) => { if (active) setFiles(value); }, () => { if (active) setFiles(null); });
    return () => { active = false; };
  }, [card]);
  const currentId = card.stepId;

  return (
    <div className="am am-detail">
      <header className="am-head">
        <button type="button" className="am-back" onClick={props.onBack} aria-label="Quay lại danh sách"><ArrowLeft size={20} aria-hidden="true" /></button>
        <div>
          <span className="am-project">{props.projectLine}</span>
          <h2>{docLabel(card.docType)}</h2>
        </div>
      </header>

      <section className="am-box">
        <b className="am-title">{card.title || "—"}</b>
        {card.amount > 0 && <span className="am-amount big">{formatVnd(card.amount)}</span>}
        <small className="muted">{card.creatorName ? `Người lập: ${card.creatorName}` : ""}{card.updatedAt ? ` · cập nhật ${dmy(card.updatedAt)}` : ""}</small>
      </section>

      {(card.docType === "payment" || card.docType === "amendment") && <SlipContent card={card} />}

      {card.docType === "purchase" || card.docType === "payment" || card.docType === "amendment" ? <OrderContent card={card} /> : <DocContent card={card} showBalance={props.isDirector} />}

      <section className="am-box">
        <h3>Giai đoạn ký ({card.signed}/{card.total})</h3>
        {!steps ? <p className="muted">Đang tải…</p> : (
          <ol className="am-steps">
            {steps.map((step) => {
              const state = step.result === "signed" ? "done" : step.result === "returned" ? "bad" : step.result === "skipped" ? "skip" : step.id === currentId ? "now" : "todo";
              return (
                <li key={step.id} className={`is-${state}`}>
                  <span className="am-dot" aria-hidden="true">{state === "done" ? <Check size={12} strokeWidth={3} /> : state === "bad" ? <X size={12} strokeWidth={3} /> : <CircleDashed size={12} />}</span>
                  <span className="am-step-text">
                    <b>{stepTitle(step.role, step.assigneeName)}</b>
                    <small>{step.result === "signed" ? `${step.signerName} · ${dmy(step.actedAt)}` : step.result === "returned" ? `Trả về: ${step.note}` : step.result === "skipped" ? "Bỏ qua" : step.id === currentId ? `Đang chờ ký · hạn ${dmy(step.targetDate)}` : `Hạn ${dmy(step.targetDate)}`}</small>
                    {step.note && step.result === "signed" && <small className="am-note">“{step.note}”</small>}
                  </span>
                </li>
              );
            })}
          </ol>
        )}
      </section>

      <section className="am-box">
        <h3><Paperclip size={15} aria-hidden="true" /> File đính kèm</h3>
        {files === undefined ? <p className="muted">Đang tải…</p> : !files?.items.length ? <p className="muted">Không có file đính kèm.</p> : (
          <ul className="am-files">
            {files.items.map((item) => (
              <li key={item.id}>
                <button type="button" onClick={() => void files.api.open(item).catch((error: unknown) => setNotice(errorMessage(error), "error"))}>
                  <FileText size={18} aria-hidden="true" />
                  <span><b>{lineFileCode(item.kind) ? `Mã ${lineFileCode(item.kind)} · ` : ""}{item.fileName}</b><small>{formatSize(item.sizeBytes)}{item.uploadedByName ? ` · ${item.uploadedByName}` : ""}</small></span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {card.link && card.column === "returned" && <button type="button" className="am-link" onClick={() => openAppLink(card.link)}><ExternalLink size={15} aria-hidden="true" /> Mở phiếu để sửa và gửi lại</button>}
      </section>

      {(card.canSign && card.column === "todo") || (props.isDirector && card.column === "waiting") ? (
        <footer className="am-actions">
          {card.canSign && card.column === "todo" ? <>
            <button type="button" className="button danger" onClick={() => props.onAction("return")}><Undo2 size={18} aria-hidden="true" /> Trả về</button>
            <button type="button" className="button primary" onClick={() => props.onAction("approve")}><Check size={18} aria-hidden="true" /> Ký duyệt</button>
          </> : <button type="button" className="button primary" onClick={() => props.onAction("director")}><Crown size={18} aria-hidden="true" /> Duyệt ngay</button>}
        </footer>
      ) : null}
    </div>
  );
}
