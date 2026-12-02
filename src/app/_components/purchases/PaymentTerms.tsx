"use client";
import { useState } from "react";
import { CalendarClock, FileSignature, Plus, Printer, Trash2 } from "lucide-react";
import { formatVnd } from "../../../modules/projects/cost";
import { paymentDueLabel } from "../../../modules/purchases/flow";
import {
  AMENDMENT_REASON_LABELS, AMENDMENT_STATUS_LABELS, MAX_INSTALLMENTS, MILESTONE_LABELS, amendmentIssue, installmentRows, milestonePcts, rescheduleIssue, scheduleText, termsOf,
  type AmendmentReason, type Installment, type PaymentTerms, type PurchaseAmendment,
} from "../../../modules/purchases/schedule";
import type { PaymentKind, PurchaseOrder, PurchasePayment } from "../../../modules/purchases/types";
import { projectText } from "../projects/projectShared";

const dmy = (date: string | null) => date ? date.split("-").reverse().join("/") : "";
const pct = (value: number) => `${value.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}%`;
const KINDS: readonly PaymentKind[] = ["advance", "prepayment", "final"];
const STATE: Record<ReturnType<typeof installmentRows>[number]["state"], [string, string]> = { paid: ["Đã chi", "ok"], pending: ["Đang đề nghị", "warn"], overdue: ["Quá hạn", "bad"], open: ["Chưa trả", ""] };

/** Lịch thanh toán từng đợt của đơn: số tiền, hạn, đã chi / đang đề nghị / còn lại. */
export function ScheduleTable(props: { order: PurchaseOrder; payments: readonly PurchasePayment[]; today: string }) {
  const rows = installmentRows(props.order, props.payments, props.today);
  if (!rows.length) return null;
  const many = rows.length > 1;
  return (
    <div className="table-scroll">
      <table className="pj-table">
        <thead><tr><th>Đợt</th><th>Mốc</th><th className="pj-num">%</th><th className="pj-num">Số tiền (trước thuế)</th><th>Hạn</th><th className="pj-num">Đã chi</th><th className="pj-num">Còn phải trả</th><th>Tình trạng</th></tr></thead>
        <tbody>{rows.map((row) => (
          <tr key={row.index}>
            <td>{many ? `Đợt ${row.index + 1}` : "Một lần"}{row.installment.note ? <><br /><small className="muted">{row.installment.note}</small></> : null}</td>
            <td>{MILESTONE_LABELS[row.installment.kind]}</td>
            <td className="pj-num">{pct(row.installment.pct)}</td>
            <td className="pj-num">{formatVnd(row.amount)}</td>
            <td>{row.installment.due ? dmy(row.installment.due) : <small className="muted">{row.installment.kind === "final" ? paymentDueLabel(props.order) : row.installment.kind === "advance" ? "khi NCC xác nhận PO" : "trước khi giao hàng"}</small>}</td>
            <td className="pj-num">{formatVnd(row.paid)}{row.pending ? <><br /><small className="muted">chờ {formatVnd(row.pending)}</small></> : null}</td>
            <td className="pj-num"><b>{formatVnd(row.remaining)}</b></td>
            <td><span className={`pill ${STATE[row.state][1]}`}>{STATE[row.state][0]}</span></td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

export type TermsMode = "reschedule" | "amendment";

/**
 * Form điều chỉnh thanh toán.
 * - reschedule: tách đợt, đổi hạn, đổi cách tính hạn sau nhận hàng; tổng % từng mốc phải giữ nguyên (áp dụng ngay).
 * - amendment: phụ lục PO, đổi % / thêm bỏ mốc; gửi ký duyệt lại.
 */
export function TermsEditor(props: { mode: TermsMode; order: PurchaseOrder; payments: readonly PurchasePayment[]; onCancel: () => void;
  onSubmit: (terms: PaymentTerms, reasonKind: AmendmentReason, reason: string) => Promise<void> }) {
  const { order, mode } = props;
  const current = termsOf(order);
  const [rows, setRows] = useState<Installment[]>(() => current.schedule.map((item) => ({ ...item })));
  const [dueMode, setDueMode] = useState(current.paymentDueMode);
  const [dueDays, setDueDays] = useState<number | null>(current.paymentDueDays);
  const [reasonKind, setReasonKind] = useState<AmendmentReason>("cash");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const basis = order.totalActual ?? order.totalEstimate;
  const terms: PaymentTerms = { schedule: rows, paymentDueMode: dueMode, paymentDueDays: dueMode === "days" ? dueDays : null };
  const issue = mode === "reschedule" ? rescheduleIssue(order, terms) : amendmentIssue(order, props.payments, terms);
  const before = milestonePcts(current.schedule), after = milestonePcts(rows);
  const total = rows.reduce((sum, row) => sum + (Number.isFinite(row.pct) ? row.pct : 0), 0);
  // Đổi hạn: chỉ chia lại trong các mốc đang có
  const kinds = mode === "reschedule" ? KINDS.filter((kind) => before[kind] > 0) : KINDS;
  const update = (index: number, patch: Partial<Installment>) => setRows((list) => list.map((row, at) => at === index ? { ...row, ...patch } : row));
  /** Tách một đợt làm hai nửa (cùng mốc). */
  const split = (index: number) => setRows((list) => {
    const row = list[index]!; const half = Math.round(row.pct * 50) / 100;
    return [...list.slice(0, index), { ...row, pct: half }, { ...row, pct: Math.round((row.pct - half) * 100) / 100, due: null, note: "" }, ...list.slice(index + 1)];
  });
  const add = () => setRows((list) => [...list, { kind: kinds[kinds.length - 1] ?? "final", pct: Math.max(0, Math.round((100 - total) * 100) / 100), due: null, note: "" }]);
  const showIssue = issue && issue !== "PO_AMEND_NO_CHANGE";
  return (
    <div className="pj-page po-terms-editor">
      <p className="muted" style={{ margin: 0 }}>{mode === "reschedule"
        ? "Đổi hạn / chia đợt: giữ nguyên % của từng mốc (tạm ứng, trước nhận hàng, sau nhận hàng), chỉ tách thành nhiều đợt, đặt hạn từng đợt. Áp dụng ngay, ghi lý do vào nhật ký."
        : `Phụ lục PO: đổi % các mốc, thêm / bỏ tạm ứng hoặc thanh toán trước nhận hàng, đổi số lần thanh toán. ${order.usesChain ? "Gửi ký lại theo chuỗi ký của đơn" : "Gửi sếp duyệt"}; chờ duyệt thì chưa lập đề nghị thanh toán mới. Các khoản đã chi giữ nguyên.`}</p>
      <div className="table-scroll">
        <table className="pj-table po-items">
          <thead><tr><th>Đợt</th><th>Mốc</th><th className="pj-num">%</th><th className="pj-num">Số tiền</th><th>Hạn (không bắt buộc)</th><th>Ghi chú</th><th /></tr></thead>
          <tbody>{rows.map((row, index) => (
            <tr key={index}>
              <td>{index + 1}</td>
              <td><select aria-label={`Mốc đợt ${index + 1}`} value={row.kind} onChange={(event) => update(index, { kind: event.target.value as PaymentKind })}>
                {kinds.map((kind) => <option key={kind} value={kind}>{MILESTONE_LABELS[kind]}</option>)}</select></td>
              <td style={{ width: 90 }}><input type="number" min={0} max={100} step="0.01" aria-label={`% đợt ${index + 1}`} value={Number.isFinite(row.pct) ? row.pct : ""} onChange={(event) => update(index, { pct: Number(event.target.value) })} /></td>
              <td className="pj-num">{formatVnd(Math.round(basis * (Number.isFinite(row.pct) ? row.pct : 0) / 100))}</td>
              <td style={{ width: 150 }}><input type="date" aria-label={`Hạn đợt ${index + 1}`} value={row.due ?? ""} onChange={(event) => update(index, { due: event.target.value || null })} /></td>
              <td><input aria-label={`Ghi chú đợt ${index + 1}`} maxLength={200} value={row.note} placeholder={row.kind === "final" ? "vd: sau khi nghiệm thu" : ""} onChange={(event) => update(index, { note: event.target.value })} /></td>
              <td className="po-actions" style={{ flexWrap: "nowrap" }}>
                <button type="button" className="link-button" title="Tách đợt này làm hai" onClick={() => split(index)} disabled={rows.length >= MAX_INSTALLMENTS}>Tách đôi</button>
                <button type="button" className="icon-button" aria-label={`Xóa đợt ${index + 1}`} onClick={() => setRows((list) => list.filter((_, at) => at !== index))} disabled={rows.length <= 1}><Trash2 size={15} aria-hidden="true" /></button>
              </td>
            </tr>
          ))}</tbody>
          <tfoot><tr><td colSpan={2}>Tổng</td><td className={`pj-num ${Math.abs(total - 100) > 0.01 ? "bad-text" : ""}`}><b>{pct(Math.round(total * 100) / 100)}</b></td><td className="pj-num">{formatVnd(Math.round(basis * total / 100))}</td><td colSpan={3} /></tr></tfoot>
        </table>
      </div>
      <div className="button-row" style={{ justifyContent: "flex-start" }}>
        <button type="button" className="button" onClick={add} disabled={rows.length >= MAX_INSTALLMENTS}><Plus className="ico" size={16} aria-hidden="true" /> Thêm đợt</button>
      </div>
      <p className="po-terms-line">{KINDS.filter((kind) => before[kind] > 0 || after[kind] > 0).map((kind) => (
        <span key={kind} className={`pill ${Math.abs(before[kind] - after[kind]) > 0.01 ? "warn" : ""}`}>{MILESTONE_LABELS[kind]}: {pct(before[kind])}{Math.abs(before[kind] - after[kind]) > 0.01 ? ` → ${pct(after[kind])}` : ""}</span>
      ))}</p>
      {after.final > 0 && (
        <div className="po-due">
          <span className="po-due-label">Hạn phần sau nhận hàng (đợt không ghi hạn)</span>
          <label className={`po-due-opt ${dueMode === "tnm" ? "is-on" : ""}`}><input type="radio" checked={dueMode === "tnm"} onChange={() => setDueMode("tnm")} /><span><b>Ngày 15 tháng sau</b><small>Quy định TNM: đủ chứng từ trong tháng thì chi ngày 15 tháng sau.</small></span></label>
          <label className={`po-due-opt ${dueMode === "days" ? "is-on" : ""}`}><input type="radio" checked={dueMode === "days"} onChange={() => { setDueMode("days"); if (!dueDays) setDueDays(30); }} /><span><b>Sau <input type="number" min={1} max={365} value={dueDays ?? ""} onChange={(event) => setDueDays(event.target.value ? Number(event.target.value) : null)} /> ngày</b><small>Tính từ ngày thu đủ chứng từ.</small></span></label>
        </div>
      )}
      <div className="po-inline">
        {mode === "amendment" && <label className="field"><span>Lý do điều chỉnh *</span><select value={reasonKind} onChange={(event) => setReasonKind(event.target.value as AmendmentReason)}>
          {(Object.keys(AMENDMENT_REASON_LABELS) as AmendmentReason[]).map((key) => <option key={key} value={key}>{AMENDMENT_REASON_LABELS[key]}</option>)}</select></label>}
        <label className="field" style={{ gridColumn: "span 2" }}><span>{mode === "amendment" ? "Diễn giải *" : "Lý do đổi hạn / chia đợt *"}</span>
          <input value={reason} autoFocus placeholder={mode === "amendment" ? "vd: NCC đồng ý giảm tạm ứng còn 20%, phần còn lại trả 2 lần sau nghiệm thu (email ngày …)" : "vd: Dòng tiền tháng này thiếu, NCC đồng ý chia 70% còn lại làm 2 lần"} onChange={(event) => setReason(event.target.value)} /></label>
      </div>
      {showIssue && <p className="form-error" role="alert">{projectText(issue)}</p>}
      <div className="button-row">
        <button type="button" className="button" onClick={props.onCancel}>Hủy</button>
        <button type="button" className="button primary" disabled={Boolean(issue) || reason.trim().length < 3 || busy}
          onClick={() => { setBusy(true); void props.onSubmit(terms, reasonKind, reason.trim()).finally(() => setBusy(false)); }}>
          {mode === "reschedule" ? <><CalendarClock className="ico" size={16} aria-hidden="true" /> Lưu lịch thanh toán mới</> : <><FileSignature className="ico" size={16} aria-hidden="true" /> {order.usesChain ? "Lập phụ lục, gửi ký" : "Lập phụ lục, gửi sếp duyệt"}</>}
        </button>
      </div>
    </div>
  );
}

/** Lịch sử điều chỉnh thanh toán của đơn (phụ lục, đổi hạn). */
export function AmendmentHistory(props: { amendments: readonly PurchaseAmendment[]; order: PurchaseOrder }) {
  if (!props.amendments.length) return null;
  return (
    <div className="table-scroll">
      <table className="pj-table po-amend-table">
        <thead><tr><th>Điều chỉnh</th><th>Điều kiện cũ</th><th>Điều kiện mới</th><th>Lý do</th><th>Tình trạng</th><th /></tr></thead>
        <tbody>{props.amendments.map((item) => (
          <tr key={item.id}>
            <td>{item.kind === "amendment" ? <b>{item.number}</b> : "Đổi hạn / chia đợt"}<br /><small className="muted">{new Date(item.requestedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", dateStyle: "short", timeStyle: "short" })}{item.requestedByName ? ` · ${item.requestedByName}` : ""}</small></td>
            <td><small>{scheduleText(item.oldTerms.schedule)}</small></td>
            <td><small>{scheduleText(item.newTerms.schedule)}</small></td>
            <td>{item.kind === "amendment" ? <small className="muted">{AMENDMENT_REASON_LABELS[item.reasonKind]}<br /></small> : null}{item.reason}</td>
            <td><span className={`pill ${item.status === "approved" ? "ok" : item.status === "submitted" ? "warn" : item.status === "rejected" ? "bad" : ""}`}>{item.kind === "reschedule" ? "Đã áp dụng" : AMENDMENT_STATUS_LABELS[item.status]}</span>{item.decisionNote ? <><br /><small className="muted">{item.decisionNote}</small></> : null}</td>
            <td>{item.kind === "amendment" && item.status !== "cancelled" && <button type="button" className="icon-button" title="In phụ lục để NCC ký" aria-label={`In ${item.number}`} onClick={() => printAmendment(item, props.order)}><Printer size={15} aria-hidden="true" /></button>}</td>
          </tr>
        ))}</tbody>
      </table>
    </div>
  );
}

const escapeHtml = (value: string) => value.replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]!));
/** Bản in phụ lục PO (điều chỉnh điều kiện thanh toán) để gửi NCC ký xác nhận. */
export function printAmendment(item: PurchaseAmendment, order: PurchaseOrder) {
  const basis = order.totalActual ?? order.totalEstimate;
  const table = (terms: PaymentTerms) => {
    let cum = 0, cumAmount = 0;
    return `<table><thead><tr><th>Đợt</th><th>Mốc thanh toán</th><th>%</th><th>Số tiền (chưa VAT)</th><th>Hạn</th><th>Ghi chú</th></tr></thead><tbody>${terms.schedule.map((row, index) => {
      cum += row.pct; const upto = Math.round(basis * Math.min(cum, 100) / 100); const amount = upto - cumAmount; cumAmount = upto;
      return `<tr><td>${index + 1}</td><td>${MILESTONE_LABELS[row.kind]}</td><td class="n">${pct(row.pct)}</td><td class="n">${formatVnd(amount)}</td><td>${row.due ? dmy(row.due) : row.kind === "final" ? escapeHtml(paymentDueLabel(terms)) : ""}</td><td>${escapeHtml(row.note)}</td></tr>`;
    }).join("")}</tbody></table>`;
  };
  const html = `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>${escapeHtml(item.number)}</title><style>
    body{font:13px/1.45 Arial,sans-serif;margin:24px;color:#111} h1{font-size:18px;text-align:center;margin:0 0 4px} .c{text-align:center;margin:0 0 16px}
    table{width:100%;border-collapse:collapse;margin:6px 0 14px} th,td{border:1px solid #444;padding:5px 7px;text-align:left} th{background:#f2f2f2} .n{text-align:right}
    .sig{display:grid;grid-template-columns:1fr 1fr;gap:40px;margin-top:28px;text-align:center} .sig div{min-height:110px} h2{font-size:14px;margin:14px 0 4px}
    @media print{body{margin:12mm}}</style></head><body>
    <h1>PHỤ LỤC ĐƠN ĐẶT HÀNG – ĐIỀU CHỈNH ĐIỀU KIỆN THANH TOÁN</h1>
    <p class="c">Số: <b>${escapeHtml(item.number)}</b> · kèm PO ${escapeHtml(order.poNo || order.code)} · ngày ${new Date(item.requestedAt).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" })}</p>
    <p>Bên mua: <b>CÔNG TY TNHH THIÊN NHẬT MINH</b><br>Nhà cung cấp: <b>${escapeHtml(order.supplier || "—")}</b>${order.supplierContact ? ` · ${escapeHtml(order.supplierContact)}` : ""}<br>
    Đơn hàng: ${escapeHtml(order.title)} · Giá trị (chưa VAT): <b>${formatVnd(basis)}</b></p>
    <p>Lý do: ${escapeHtml(AMENDMENT_REASON_LABELS[item.reasonKind])}. ${escapeHtml(item.reason)}</p>
    <h2>Điều kiện thanh toán cũ</h2>${table(item.oldTerms)}
    <h2>Điều kiện thanh toán mới (thay thế điều kiện cũ kể từ ngày ký phụ lục)</h2>${table(item.newTerms)}
    <p>Các khoản đã thanh toán trước ngày ký phụ lục được giữ nguyên và trừ vào các đợt theo điều kiện mới. Các điều khoản khác của đơn đặt hàng không thay đổi.</p>
    <div class="sig"><div><b>ĐẠI DIỆN BÊN MUA</b><br><small>(ký, ghi rõ họ tên)</small></div><div><b>ĐẠI DIỆN NHÀ CUNG CẤP</b><br><small>(ký, ghi rõ họ tên, đóng dấu)</small></div></div>
    <script>window.onload=function(){window.print()}</script></body></html>`;
  const win = window.open("", "_blank");
  if (!win) return;
  win.document.write(html);
  win.document.close();
}
