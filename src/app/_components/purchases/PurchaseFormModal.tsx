"use client";
import { useEffect, useRef, useState } from "react";
import { FileSearch, Plus, ShoppingCart, Sparkles, Trash2 } from "lucide-react";
import { formatVnd } from "../../../modules/projects/cost";
import type { Project } from "../../../modules/projects/types";
import { draftIssue, estimateTotal, lineTotal, paymentSplit, paymentTermsLabel, termsIssue, TNM_PAYMENT_RULE } from "../../../modules/purchases/flow";
import { nextPurchaseRound, orderTitle } from "../../../modules/purchases/orderTitle";
import type { PurchaseStore } from "../../../modules/purchases/store";
import { PURCHASE_KIND_LABELS, type PurchaseDraft, type PurchaseKind, type PurchaseOrder } from "../../../modules/purchases/types";
import { errorMessage, moneyInput, parseMoney, projectText } from "../projects/projectShared";
import { budgetCheck, costCodeLabel, type BudgetStatus, type CostCode } from "../../../modules/purchases/budget";
import { BudgetCheckBox } from "./BudgetCheckBox";
import { AttachmentsField, type PendingFile } from "./AttachmentsField";
import { filesAvailable, listAttachments, uploadAttachment, type PurchaseAttachment } from "./purchaseFiles";
import { readQuote } from "./quoteImport";
import { finalQuotePrice } from "../../../modules/purchases/quoteParse";
import { DELIVERY_LABELS, deliveryAddressFor, deliveryKindOf, deliveryText, type DeliveryKind } from "../../../modules/purchases/delivery";
import { confirmDialog } from "../dialogs";

type ItemDraft = PurchaseDraft["items"][number];
const blankItem = (): ItemDraft => ({ id: "", name: "", spec: "", unit: "", quantity: 1, unitPrice: 0 });

/** Soạn đơn nháp (PUR-02): dự án hoặc văn phòng, danh sách hàng cần mua. Lưu nháp hoặc Lập đơn (gửi sếp duyệt). */
/** Các mức % chọn được: 10, 20, … tới `max`; giữ thêm giá trị đang có nếu lẻ (đơn cũ, báo giá ghi 35%). */
const pctOptions = (max: number, current: number | null | undefined): number[] => {
  const list = Array.from({ length: Math.floor(Math.max(0, max) / 10) }, (_, index) => (index + 1) * 10);
  return current && !list.includes(current) ? [...list, current].sort((a, b) => a - b) : list;
};

/** Thuế suất VAT chọn được khi tách giá đã gồm VAT. */
const VAT_RATES = [0, 5, 8, 10] as const;
/** Thuế suất gần nhất trong danh sách (VAT trên báo giá / giá chưa VAT). */
const snapVat = (pct: number) => VAT_RATES.reduce((best, rate) => Math.abs(rate - pct) < Math.abs(best - pct) ? rate : best, 8 as number);

export function PurchaseFormModal(props: { store: PurchaseStore; projects: readonly Project[]; initial: PurchaseOrder | null; defaultProjectId?: string | null; lockProject?: boolean; /** Trang Đặt hàng dự án / Văn phòng: cố định loại đơn, ẩn ô "Mua cho". */ fixedKind?: PurchaseKind; /** Hiện ngay trên trang PO nháp (không phải hộp nổi): đủ các ô và nút đọc báo giá PDF. */ inline?: boolean; onClose: () => void; onSaved: (order: PurchaseOrder, submitted: boolean) => void }) {
  const start = props.initial;
  const [draft, setDraft] = useState<Omit<PurchaseDraft, "items">>(() => start
    ? { kind: start.kind, projectId: start.projectId, title: start.title, department: start.department, neededBy: start.neededBy, deliveryAddress: start.deliveryAddress, supplier: start.supplier, supplierContact: start.supplierContact, supplierAddress: start.supplierAddress, supplierPhone: start.supplierPhone, supplierEmail: start.supplierEmail, note: start.note, budgetCode: start.budgetCode,
      advanceRequired: start.advanceRequired, advancePct: start.advancePct, prepayRequired: start.prepayRequired, prepayPct: start.prepayRequired ? start.prepayPct ?? paymentSplit(start).prepay : null, paymentDueMode: start.paymentDueMode ?? "tnm", paymentDueDays: start.paymentDueDays ?? null, vatRate: start.vatRate ?? 8 }
    : { kind: props.fixedKind ?? (props.defaultProjectId ? "project" : "office"), projectId: props.defaultProjectId ?? null, title: "", department: "", neededBy: null,
      deliveryAddress: deliveryAddressFor(props.fixedKind ?? (props.defaultProjectId ? "project" : "office"), props.projects.find((project) => project.id === props.defaultProjectId) ?? null), supplier: "", supplierContact: "", supplierAddress: "", supplierPhone: "", supplierEmail: "", note: "", budgetCode: null, advanceRequired: false, advancePct: null, prepayRequired: false, prepayPct: null, paymentDueMode: "tnm", paymentDueDays: null, vatRate: 8 });
  const [items, setItems] = useState<ItemDraft[]>(() => start?.items.map((item) => ({ id: item.id, name: item.name, spec: item.spec, unit: item.unit, quantity: item.quantity, unitPrice: item.unitPrice })) ?? [blankItem()]);
  // Giá cuối cùng theo báo giá: thuế suất, giá nhập có gồm VAT không, số đã nhập (để tự tách giá chưa VAT)
  const [vat, setVat] = useState<{ rate: number; included: boolean; entered: number } | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  // Tệp đính kèm: tệp đã lưu (khi sửa đơn) và tệp chờ tải lên sau khi lưu đơn
  const live = filesAvailable();
  const [existing, setExisting] = useState<PurchaseAttachment[]>([]);
  const [pending, setPending] = useState<PendingFile[]>([]);
  useEffect(() => {
    if (!start || !live) return;
    let active = true;
    void listAttachments(start.id).then((list) => { if (active) setExisting(list); }, () => undefined);
    return () => { active = false; };
  }, [start, live]);
  // Nhập từ báo giá NCC: ô nào được điền tự động thì tô vàng để kiểm tra
  const [importing, setImporting] = useState(false);
  const [imported, setImported] = useState<{ source: "text" | "ai"; fields: Set<string>; warnings: string[] } | null>(null);
  const ai = (field: string) => (imported?.fields.has(field) ? "po-ai" : undefined);
  const importQuote = async (file: File | undefined) => {
    if (!file) return;
    setImporting(true); setError("");
    try {
      const { data, source, problems } = await readQuote(file);
      const fields = new Set<string>();
      const warnings = [...problems];
      setDraft((current) => {
        const next = { ...current };
        if (data.supplier) { next.supplier = data.supplier; fields.add("supplier"); }
        if (data.contact) { next.supplierContact = data.contact; fields.add("supplierContact"); }
        if (data.address) { next.supplierAddress = data.address; fields.add("supplierAddress"); }
        if (data.phone) { next.supplierPhone = data.phone; fields.add("supplierPhone"); }
        if (data.email) { next.supplierEmail = data.email; fields.add("supplierEmail"); }
        if (!current.title.trim()) { next.title = `Mua theo báo giá ${data.quoteNo || ""}${data.supplier ? ` – ${data.supplier}` : ""}`.replace(/\s+/g, " ").trim(); fields.add("title"); }
        // Ghi chú, lý do mua: người lập tự nhập, không lấy từ báo giá
        if (data.advancePct) { next.advanceRequired = true; next.advancePct = data.advancePct; fields.add("terms"); }
        // Báo giá ghi thanh toán trước giao: phần còn lại sau tạm ứng trả trước khi nhận hàng
        // Trả trước nhận hàng: báo giá ghi % thì lấy %, không ghi thì là phần còn lại sau tạm ứng
        if (data.prepay) { next.prepayRequired = true; next.prepayPct = data.prepayPct ?? (Math.max(0, 100 - (next.advanceRequired ? next.advancePct ?? 0 : 0)) || null); fields.add("terms"); }
        // Báo giá ghi công nợ / thanh toán "30 ngày" → chọn "Sau 30 ngày"; không ghi thì giữ quy định TNM (ngày 15 tháng sau)
        if (data.paymentDays) { next.paymentDueMode = "days"; next.paymentDueDays = data.paymentDays; fields.add("terms"); }
        return next;
      });
      // Chỉ lấy giá cuối cùng của báo giá: một dòng "Theo báo giá số …", chi tiết xem ở tệp báo giá đính kèm
      const final = finalQuotePrice(data);
      if (final) {
        const blank = items.every((item) => !item.name.trim() && item.unitPrice === 0);
        if (blank || await confirmDialog(`Thay ${items.length} dòng hàng đang có bằng giá cuối cùng của báo giá (${formatVnd(final.amount)})?`)) {
          const name = `Theo báo giá${data.quoteNo ? ` số ${data.quoteNo}` : ""}${data.supplier ? ` của ${data.supplier}` : ""}`;
          const spec = data.items.length ? `Chi tiết ${data.items.length} hạng mục theo báo giá đính kèm` : "Chi tiết theo báo giá đính kèm";
          // Báo giá tách sẵn thuế: giá cuối là giá chưa VAT; báo giá ghi "đã gồm VAT" mà không tách: tự tách theo thuế suất (mặc định 8%)
          const rate = data.vat && final.amount > 0 ? snapVat(data.vat / final.amount * 100) : 8;
          const included = !data.vat && Boolean(data.vatIncluded);
          setVat({ rate, included, entered: final.amount });
          setDraft((current) => ({ ...current, vatRate: rate }));
          setItems([{ id: "", name, spec, unit: "Gói", quantity: 1, unitPrice: included ? Math.round(final.amount / (1 + rate / 100)) : final.amount }]);
          fields.add("items");
        }
        if (final.from === "items") warnings.push("Báo giá không ghi rõ tổng cộng: giá cuối lấy bằng cộng các dòng, kiểm tra lại.");
      } else warnings.push("Không đọc được giá cuối cùng của báo giá: nhập tay giá.");
      if (data.vat) warnings.push(`Giá cuối là giá chưa VAT (thuế trên báo giá ${formatVnd(data.vat)}).`);
      else if (data.vatIncluded) warnings.push("Báo giá ghi giá ĐÃ GỒM VAT: đã tự tách ra giá chưa VAT theo thuế suất 8%. Thuế suất khác thì chọn lại ở ô VAT bên dưới.");
      // Báo giá NCC chính là tệp "Báo giá có ký xác nhận hoặc PO/Hợp đồng"
      if (live) setPending((current) => [...current, { key: `signed_quote-${file.name}-${file.size}-${Date.now()}`, kind: "signed_quote", file }]);
      setImported({ source, fields, warnings });
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Chưa đọc được báo giá.");
    } finally { setImporting(false); }
  };
  const set = <K extends keyof typeof draft>(key: K, value: (typeof draft)[K]) => setDraft((current) => ({ ...current, [key]: value }));
  // Giao tới: Văn phòng / Dự án / Khác; đổi dự án thì địa chỉ giao theo dự án mới
  const projectById = (id: string | null) => props.projects.find((project) => project.id === id) ?? null;
  const [delivery, setDelivery] = useState<DeliveryKind>(() => deliveryKindOf(start?.deliveryAddress ?? "", projectById(start?.projectId ?? props.defaultProjectId ?? null), props.fixedKind ?? (props.defaultProjectId ? "project" : "office")));
  const chooseDelivery = (kind: DeliveryKind) => {
    setDelivery(kind);
    set("deliveryAddress", deliveryAddressFor(kind, projectById(draft.projectId), draft.deliveryAddress));
  };
  // Tên đơn tự đặt POD-<mã dự án>-<mã vật tư>-<lần mua> khi chọn dự án và mã; nếu người lập đã tự gõ tên khác thì giữ nguyên
  const autoTitle = useRef("");
  const applyAutoTitle = async (projectId: string | null, budgetCode: string | null) => {
    const project = projectById(projectId);
    if (!project || !budgetCode) return;
    try {
      const round = nextPurchaseRound(await props.store.listOrders({ projectId: project.id }), project.id, budgetCode, start?.id);
      const title = orderTitle(project.code, budgetCode, round);
      setDraft((current) => (current.title.trim() && current.title !== autoTitle.current ? current : { ...current, title }));
      autoTitle.current = title;
    } catch { /* không lấy được danh sách đơn: để người lập tự nhập tên */ }
  };
  const chooseProject = (id: string | null) => {
    set("projectId", id);
    void applyAutoTitle(id, draft.budgetCode);
    if (delivery === "project") set("deliveryAddress", deliveryAddressFor("project", projectById(id)));
  };
  // Giá cuối cùng theo báo giá (một dòng "Theo báo giá …"): chỉ hiện một ô giá, chọn VAT để tự tách giá chưa VAT
  const finalMode = items.length === 1 && /^Theo báo giá/i.test(items[0]!.name);
  const finalVat = vat ?? { rate: draft.vatRate ?? 8, included: false, entered: items[0]?.unitPrice ?? 0 };
  const applyFinal = (next: { rate: number; included: boolean; entered: number }) => {
    setVat(next);
    setDraft((current) => ({ ...current, vatRate: next.rate }));
    setItems((current) => current.map((item, index) => index === 0 ? { ...item, unitPrice: next.included ? Math.round(next.entered / (1 + next.rate / 100)) : next.entered } : item));
  };
  const setItem = (index: number, patch: Partial<ItemDraft>) => setItems((current) => current.map((item, at) => at === index ? { ...item, ...patch } : item));
  const usable = props.projects.filter((project) => project.status !== "archived" && project.status !== "done");
  const lockedProject = props.lockProject ? props.projects.find((project) => project.id === draft.projectId) ?? null : null;
  // Đơn dự án: chọn mã ngân sách trong lần ngân sách đã duyệt, xem ngay A–E (PRC-01..03)
  const [status, setStatus] = useState<{ key: string; found: BudgetStatus | null } | null>(null);
  const [codes, setCodes] = useState<CostCode[]>([]);
  const projectId = draft.kind === "project" ? draft.projectId : null;
  useEffect(() => {
    let active = true;
    void props.store.costCodes().then((list) => { if (active) setCodes(list); }, () => undefined);
    return () => { active = false; };
  }, [props.store]);
  const amount = estimateTotal(items);
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    const code = draft.budgetCode || null;
    const key = `${projectId}:${code ?? ""}`;
    // Chờ ngừng gõ rồi mới hỏi máy chủ
    const timer = window.setTimeout(() => void props.store.budgetStatus(projectId, code, amount, start?.id ?? null).then((found) => { if (active) setStatus({ key, found }); }, () => { if (active) setStatus({ key, found: null }); }), 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [props.store, projectId, draft.budgetCode, start?.id, amount]);
  const budget = status && status.key.startsWith(`${projectId}:`) ? status.found : null;
  const codeOptions = budget?.codes ?? [];
  const current = status?.key === `${projectId}:${draft.budgetCode}` ? budget : null;
  // Admin, Giám đốc thấy đủ A–E; người khác thấy ngân sách của mã (A) và trong hay vượt, không thấy số dư
  const check = current && draft.budgetCode && current.a !== null && current.b !== null ? budgetCheck(draft.budgetCode, current.sheetNumber, current.a, current.b, amount) : null;

  const save = async (submit: boolean) => {
    const cleaned = items.filter((item) => item.name.trim() || item.unitPrice > 0);
    const problem = draftIssue({ ...draft, items: cleaned }, submit);
    if (problem) { setError(projectText(problem)); return; }
    if (submit && draft.kind === "project" && !draft.budgetCode) { setError(projectText("PO_BUDGET_CODE_REQUIRED")); return; }
    if (submit && current?.over) { setError(projectText("PO_OVER_BUDGET")); return; }
    // Điều kiện thanh toán: % hợp lệ, tạm ứng + trước nhận hàng không quá 100% (phần sau nhận hàng tự đủ 100%)
    const terms = termsIssue(draft);
    if (terms) { setError(projectText(terms)); return; }
    if (submit && draft.kind === "project" && draft.supplier.trim().length < 2) { setError(projectText("PO_SUPPLIER_REQUIRED")); return; }
    if (submit && draft.kind === "project" && live && ![...existing, ...pending].some((item) => item.kind === "signed_quote")) { setError(projectText("PO_ATTACH_REQUIRED")); return; }
    setBusy(true); setError("");
    try {
      const saved = await props.store.saveDraft({ ...draft, items: cleaned, ...(start ? { id: start.id } : {}) });
      // Tải tệp chờ lên trước khi gửi duyệt (máy chủ kiểm tra có báo giá có ký)
      for (const item of pending) await uploadAttachment(saved.id, item.kind, item.file);
      setPending([]);
      if (submit) await props.store.submit(saved.id);
      props.onSaved(saved, submit);
    } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  return (
    <div className={props.inline ? "po-form-inline" : "modal-backdrop"} role="presentation" onKeyDown={(event) => { if (event.key === "Escape" && !props.inline) props.onClose(); }}>
      <section className={props.inline ? "panel" : "modal-card"} role={props.inline ? "region" : "dialog"} aria-modal={props.inline ? undefined : true} aria-labelledby="po-form-title" style={props.inline ? undefined : { maxWidth: 960 }}>
        <header><h2 id="po-form-title"><ShoppingCart className="ico" size={18} aria-hidden="true" /> {props.inline && start ? `PO nháp ${start.code}` : start ? `Sửa đơn ${start.code}` : "Đơn hàng mới"}{props.lockProject && lockedProject ? ` · ${lockedProject.code}` : ""}</h2>{!props.inline && <button type="button" className="close" aria-label="Đóng" onClick={props.onClose}>×</button>}</header>
        <div className="form-grid">
          <div className="po-import">
            <label className="button primary"><FileSearch size={16} aria-hidden="true" /> {importing ? "Đang đọc báo giá…" : "Nhập từ báo giá NCC (PDF / ảnh)"}
              <input type="file" hidden accept="application/pdf,.pdf,image/*" disabled={importing} onChange={(event) => { void importQuote(event.target.files?.[0]); event.target.value = ""; }} />
            </label>
            <small className="muted">Tự điền nhà cung cấp, dòng hàng, đơn giá, điều khoản; tệp báo giá tự đính kèm. Ô tô vàng là ô được điền tự động: kiểm tra lại trước khi gửi.</small>
            {imported && <div style={{ flexBasis: "100%" }}>
              <small><Sparkles size={13} aria-hidden="true" /> Đã đọc bằng {imported.source === "text" ? "chữ trong PDF (không dùng AI)" : "AI Gemini"}.</small>
              {imported.warnings.map((warning) => <p key={warning} className="warn-text" style={{ margin: "2px 0" }}><small>⚠ {warning}</small></p>)}
            </div>}
          </div>
          {props.lockProject ? null : <>{!props.fixedKind && <label className="field"><span>Mua cho</span><select value={draft.kind} onChange={(event) => { const kind = event.target.value as PurchaseKind; set("kind", kind); if (kind === "office") { chooseProject(null); if (delivery === "project") chooseDelivery("office"); } }}>
            {(Object.keys(PURCHASE_KIND_LABELS) as PurchaseKind[]).map((key) => <option key={key} value={key}>{PURCHASE_KIND_LABELS[key]}</option>)}
          </select></label>}
          {draft.kind === "project"
            ? <label className="field"><span>Dự án *</span><select value={draft.projectId ?? ""} onChange={(event) => chooseProject(event.target.value || null)}>
              <option value="">— Chọn dự án —</option>
              {usable.map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}
            </select>{!usable.length && <small className="field-hint">Bạn chưa thuộc dự án nào đang mở.</small>}</label>
            : null}</>}
          {draft.kind === "project"
            ? <label className="field"><span>Mã ngân sách *</span><select value={draft.budgetCode ?? ""} disabled={!projectId} onChange={(event) => { const code = event.target.value || null; set("budgetCode", code); void applyAutoTitle(draft.projectId, code); }}>
              <option value="">— Chọn mã chi phí —</option>
              {codeOptions.map((code) => <option key={code} value={code}>{costCodeLabel(code, codes)}</option>)}
            </select>{projectId && status?.key.startsWith(`${projectId}:`) && !budget && <small className="field-hint">Dự án chưa có ngân sách theo mã được duyệt (tab Ngân sách trong dự án).</small>}</label>
            : <label className="field"><span>Bộ phận</span><input value={draft.department} placeholder="vd: Hành chính – Nhân sự" onChange={(event) => set("department", event.target.value)} /></label>}
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Nội dung đơn *</span><input className={ai("title")} value={draft.title} maxLength={300} autoFocus placeholder="vd: Mua ống đồng đợt 2 / Mua giấy in, mực máy in tháng 11" onChange={(event) => set("title", event.target.value)} /></label>
          <label className="field"><span>Cần hàng trước ngày</span><input type="date" value={draft.neededBy ?? ""} onChange={(event) => set("neededBy", event.target.value || null)} /></label>
          <label className="field"><span>Giao tới</span>
            <select value={delivery} onChange={(event) => chooseDelivery(event.target.value as DeliveryKind)}>
              {(Object.keys(DELIVERY_LABELS) as DeliveryKind[]).map((key) => <option key={key} value={key}>{DELIVERY_LABELS[key]}</option>)}
            </select>
            {delivery === "other"
              ? <input value={draft.deliveryAddress} placeholder="Địa chỉ nhận hàng" style={{ marginTop: 4 }} onChange={(event) => set("deliveryAddress", event.target.value)} />
              : <small className="field-hint">{deliveryText(draft.deliveryAddress)
                || (delivery === "project" && draft.projectId ? "Dự án chưa có địa chỉ công trình: nhập ở Sửa dự án (tab Settings của dự án)." : "Chọn dự án để lấy địa chỉ công trình")}</small>}
          </label>
          <label className="field"><span>Nhà cung cấp{draft.kind === "project" ? " *" : ""}</span><input className={ai("supplier")} value={draft.supplier} placeholder="Tên công ty nhà cung cấp" onChange={(event) => set("supplier", event.target.value)} /></label>
          <label className="field"><span>Người liên hệ (Tới)</span><input className={ai("supplierContact")} value={draft.supplierContact} placeholder="vd: Phòng kinh doanh / Ông Nguyễn Văn A" onChange={(event) => set("supplierContact", event.target.value)} /></label>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Địa chỉ nhà cung cấp</span><input className={ai("supplierAddress")} value={draft.supplierAddress} placeholder="Số nhà, đường, phường, tỉnh / thành" onChange={(event) => set("supplierAddress", event.target.value)} /></label>
          <label className="field"><span>Điện thoại NCC</span><input className={ai("supplierPhone")} value={draft.supplierPhone} inputMode="tel" placeholder="Số điện thoại liên hệ" onChange={(event) => set("supplierPhone", event.target.value)} /></label>
          <label className="field"><span>Email NCC</span><input className={ai("supplierEmail")} value={draft.supplierEmail} type="email" placeholder="email@nhacungcap.vn" onChange={(event) => set("supplierEmail", event.target.value)} /></label>

          {finalMode ? (() => {
            const net = items[0]!.unitPrice;
            const tax = Math.round(net * finalVat.rate / 100);
            return (
              <div className={`po-final${imported?.fields.has("items") ? " po-ai-box" : ""}`} style={{ gridColumn: "1 / -1" }}>
                <div className="po-final-head"><b>Giá cuối cùng theo báo giá</b><small className="muted">{items[0]!.name}{items[0]!.spec ? ` · ${items[0]!.spec}` : ""}</small></div>
                <div className="po-final-row">
                  <label className="field"><span>Giá cuối cùng (VNĐ) *</span><input inputMode="numeric" value={moneyInput(finalVat.included ? finalVat.entered : net)} onChange={(event) => applyFinal({ ...finalVat, entered: parseMoney(event.target.value) })} /></label>
                  <label className="field"><span>Giá trên đã gồm VAT?</span><select value={finalVat.included ? "yes" : "no"} onChange={(event) => applyFinal({ ...finalVat, included: event.target.value === "yes", entered: event.target.value === "yes" ? net + tax : net })}>
                    <option value="no">Chưa gồm VAT</option><option value="yes">Đã gồm VAT (tự tách)</option></select></label>
                  <label className="field"><span>Thuế suất VAT</span><select value={finalVat.rate} onChange={(event) => applyFinal({ ...finalVat, rate: Number(event.target.value) })}>
                    {VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label>
                </div>
                <p className="po-final-sum">Giá chưa VAT <b>{formatVnd(net)}</b> · VAT {finalVat.rate}% {formatVnd(tax)} · Tổng thanh toán <b>{formatVnd(net + tax)}</b>
                  <small className="muted"> (đơn, ngân sách và PO tính theo giá chưa VAT; đề nghị thanh toán cộng lại VAT)</small></p>
                <button type="button" className="link-button" onClick={() => { setVat(null); setItems([{ ...items[0]!, name: "", spec: "" }]); }}>Nhập chi tiết từng dòng hàng thay vì giá cuối cùng</button>
              </div>
            );
          })() : (
          <div style={{ gridColumn: "1 / -1" }}>
            <div className="table-scroll">
              <table className={`pj-table po-items${imported?.fields.has("items") ? " po-ai" : ""}`}>
                <thead><tr><th>Tên hàng *</th><th>Quy cách</th><th>ĐVT</th><th className="pj-num">Số lượng</th><th className="pj-num">Đơn giá</th><th className="pj-num">Thành tiền</th><th /></tr></thead>
                <tbody>{items.map((item, index) => (
                  <tr key={index}>
                    <td><input aria-label="Tên hàng" value={item.name} onChange={(event) => setItem(index, { name: event.target.value })} /></td>
                    <td><input aria-label="Quy cách" value={item.spec} onChange={(event) => setItem(index, { spec: event.target.value })} /></td>
                    <td style={{ width: 80 }}><input aria-label="Đơn vị tính" value={item.unit} placeholder="cái" onChange={(event) => setItem(index, { unit: event.target.value })} /></td>
                    <td style={{ width: 100 }}><input aria-label="Số lượng" type="number" min={0} step="any" value={item.quantity} onChange={(event) => setItem(index, { quantity: Number(event.target.value) })} /></td>
                    <td style={{ width: 150 }}><input aria-label="Đơn giá" inputMode="numeric" value={moneyInput(item.unitPrice)} onChange={(event) => setItem(index, { unitPrice: parseMoney(event.target.value) })} /></td>
                    <td className="pj-num">{formatVnd(lineTotal(item))}</td>
                    <td><button type="button" className="button danger icon-button" aria-label="Xóa dòng" disabled={items.length === 1} onClick={() => setItems((current) => current.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden="true" /></button></td>
                  </tr>
                ))}</tbody>
                <tfoot><tr><td colSpan={5}>Tổng (chưa VAT)</td><td className="pj-num">{formatVnd(estimateTotal(items))}</td><td /></tr>
                  <tr><td colSpan={5}><label className="po-vat-pick">VAT <select aria-label="Thuế suất VAT" value={draft.vatRate ?? 8} onChange={(event) => setDraft((current) => ({ ...current, vatRate: Number(event.target.value) }))}>{VAT_RATES.map((rate) => <option key={rate} value={rate}>{rate}%</option>)}</select></label></td><td className="pj-num">{formatVnd(Math.round(estimateTotal(items) * (draft.vatRate ?? 8) / 100))}</td><td /></tr>
                  <tr><td colSpan={5}><b>Tổng thanh toán (gồm VAT)</b></td><td className="pj-num"><b>{formatVnd(estimateTotal(items) + Math.round(estimateTotal(items) * (draft.vatRate ?? 8) / 100))}</b></td><td /></tr></tfoot>
              </table>
            </div>
            <button type="button" className="button" onClick={() => setItems((current) => [...current, blankItem()])}><Plus className="ico" size={16} aria-hidden="true" /> Thêm dòng</button>
          </div>
          )}
          {check && <div style={{ gridColumn: "1 / -1" }}><BudgetCheckBox check={check} /></div>}
          {!check && current && draft.budgetCode && <p className={current.over ? "warn-text" : "muted"} role={current.over ? "alert" : undefined} style={{ gridColumn: "1 / -1", margin: 0 }}>{current.a !== null ? `Ngân sách của mã: ${formatVnd(current.a)}. ` : ""}{current.over ? "Vượt ngân sách của mã. Không gửi duyệt được: cần Lãnh đạo duyệt bổ sung ngân sách trước." : "Trong ngân sách."}</p>}
          <fieldset className={`po-terms${imported?.fields.has("terms") ? " po-ai-box" : ""}`} style={{ gridColumn: "1 / -1" }}>
            <legend>Điều kiện thanh toán của nhà cung cấp</legend>
            {/* Chia 100% giá trị đơn: tạm ứng + trước nhận hàng (chọn cả hai được, nhập %); phần sau nhận hàng tự tính = 100% − hai phần kia */}
            {(() => {
              const total = estimateTotal(items);
              const split = paymentSplit(draft);
              const money = (pct: number) => formatVnd(Math.round(total * pct / 100));
              const over = split.advance + split.prepay > 100;
              return (
                <div className="po-split">
                  <label className={`po-split-row${draft.advanceRequired ? " is-on" : ""}`}>
                    <input type="checkbox" checked={draft.advanceRequired} onChange={(event) => setDraft((current) => ({ ...current, advanceRequired: event.target.checked, advancePct: event.target.checked ? current.advancePct ?? 30 : null }))} />
                    <span className="po-split-text"><b>Tạm ứng</b><small>Lập đề nghị tạm ứng sau khi NCC ký PO, chi xong mới đặt hàng.</small></span>
                    <span className="po-split-pct"><select aria-label="% tạm ứng" disabled={!draft.advanceRequired} value={draft.advanceRequired ? String(draft.advancePct ?? "") : ""} onChange={(event) => set("advancePct", event.target.value === "" ? null : Number(event.target.value))}>
                      {!draft.advanceRequired && <option value="">—</option>}
                      {pctOptions(100, draft.advancePct).map((value) => <option key={value} value={value}>{value}</option>)}
                    </select> %</span>
                    <span className="po-split-money">{draft.advanceRequired ? money(split.advance) : "—"}</span>
                  </label>
                  <label className={`po-split-row${draft.prepayRequired ? " is-on" : ""}`}>
                    <input type="checkbox" checked={draft.prepayRequired} onChange={(event) => setDraft((current) => ({ ...current, prepayRequired: event.target.checked,
                      // Bật lên: gợi ý phần còn lại sau tạm ứng
                      prepayPct: event.target.checked ? current.prepayPct ?? (Math.floor(Math.max(0, 100 - (current.advanceRequired ? current.advancePct ?? 0 : 0)) / 10) * 10 || null) : null }))} />
                    <span className="po-split-text"><b>Thanh toán trước khi nhận hàng</b><small>Đề nghị thanh toán (kèm hóa đơn), ký duyệt, kế toán chi rồi NCC mới giao hàng.</small></span>
                    <span className="po-split-pct"><select aria-label="% thanh toán trước khi nhận hàng" disabled={!draft.prepayRequired} value={draft.prepayRequired ? String(draft.prepayPct ?? "") : ""} onChange={(event) => set("prepayPct", event.target.value === "" ? null : Number(event.target.value))}>
                      {!draft.prepayRequired && <option value="">—</option>}
                      {/* Chỉ các mức để tạm ứng + trước nhận hàng không quá 100% */}
                      {pctOptions(100 - split.advance, draft.prepayPct).map((value) => <option key={value} value={value}>{value}</option>)}
                    </select> %</span>
                    <span className="po-split-money">{draft.prepayRequired ? money(split.prepay) : "—"}</span>
                  </label>
                  <div className={`po-split-row is-auto${over ? " is-bad" : ""}`}>
                    <span aria-hidden="true" className="po-split-lock">=</span>
                    <span className="po-split-text"><b>Thanh toán sau khi nhận hàng</b><small>Tự tính = 100% − tạm ứng − trước nhận hàng. Nhận hàng, nhập kho, thu chứng từ rồi mới đề nghị.</small></span>
                    <span className="po-split-pct"><b>{over ? "—" : split.final.toLocaleString("vi-VN", { maximumFractionDigits: 2 })}</b> %</span>
                    <span className="po-split-money">{over ? "—" : money(split.final)}</span>
                  </div>
                  {over && <p className="form-error" role="alert">{projectText("PO_TERMS_OVER_100")}</p>}
                  {/* Hạn thanh toán phần sau nhận hàng: mặc định quy định TNM (ngày 15 tháng sau tháng đủ chứng từ), hoặc sau n ngày */}
                  {!over && split.final > 0 && (
                    <div className="po-due">
                      <span className="po-due-label">Hạn thanh toán phần sau nhận hàng (tính từ ngày đủ hóa đơn, chứng từ)</span>
                      <label className={`po-due-opt${draft.paymentDueMode !== "days" ? " is-on" : ""}`}>
                        <input type="radio" name="po-due" checked={draft.paymentDueMode !== "days"} onChange={() => setDraft((current) => ({ ...current, paymentDueMode: "tnm", paymentDueDays: null }))} />
                        <span><b>Theo quy định Thiên Nhật Minh: chi ngày 15 tháng sau</b><small>{TNM_PAYMENT_RULE} Ví dụ: đủ chứng từ ngày 03/12 hay 31/12 đều chi ngày 15/01.</small></span>
                      </label>
                      <label className={`po-due-opt${draft.paymentDueMode === "days" ? " is-on" : ""}`}>
                        <input type="radio" name="po-due" checked={draft.paymentDueMode === "days"} onChange={() => setDraft((current) => ({ ...current, paymentDueMode: "days", paymentDueDays: current.paymentDueDays ?? 30 }))} />
                        <span><b>Sau
                          <input type="number" aria-label="Số ngày thanh toán" min={1} max={365} step={1} disabled={draft.paymentDueMode !== "days"} value={draft.paymentDueMode === "days" ? draft.paymentDueDays ?? "" : ""}
                            onChange={(event) => set("paymentDueDays", event.target.value === "" ? null : Math.round(Number(event.target.value)))} />
                          ngày</b><small>Theo thỏa thuận với NCC: tính từ ngày nhận đủ hóa đơn, chứng từ.</small></span>
                      </label>
                    </div>
                  )}
                </div>
              );
            })()}
            <p className="po-term-summary">{paymentTermsLabel(draft)}</p>
          </fieldset>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Ghi chú, lý do mua</span><input value={draft.note} placeholder="Người lập tự nhập: lý do mua, ghi chú cho người duyệt" onChange={(event) => set("note", event.target.value)} /></label>
          {live && <fieldset className="po-terms" style={{ gridColumn: "1 / -1" }}>
            <legend>Attach file</legend>
            <AttachmentsField existing={existing} pending={pending} onPendingChange={setPending} editable requireSigned={draft.kind === "project"} setNotice={(message) => setError(message)} />
          </fieldset>}
          {error && <p className="form-error" role="alert" style={{ gridColumn: "1 / -1" }}>{error}</p>}
        </div>
        <footer>
          {!props.inline && <button type="button" className="button" onClick={props.onClose}>Hủy</button>}
          <button type="button" className="button" disabled={busy} onClick={() => void save(false)}>Lưu nháp</button>
          <button type="button" className="button primary" disabled={busy || Boolean(current?.over)} onClick={() => void save(true)}>{busy ? "Đang gửi…" : draft.kind === "project" ? "Lập đơn, gửi ký duyệt" : "Lập đơn, gửi sếp duyệt"}</button>
        </footer>
      </section>
    </div>
  );
}
