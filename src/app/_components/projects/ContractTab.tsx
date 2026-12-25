"use client";
import { SkeletonDetail } from "../Skeleton";
import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { AsideSlotContext } from "./asideSlot";
import { SavedAttachments } from "../purchases/AttachmentsField";
import { contractFiles, filesAvailable, type Attachment } from "../purchases/purchaseFiles";
import { FilePlus2, FileSearch, FileUp, Save, Send, Trash2 } from "lucide-react";
import { formatVnd } from "../../../modules/projects/cost";
import { CONFIRMATION_LABELS, type Confirmation } from "../../../modules/purchases/budget";
import {
  CONTRACT_ATTACHMENT_LABELS, CONTRACT_STATUS_LABELS, REQUIRED_ATTACHMENTS, contractDraftOf, contractIssue, missingAttachments,
  type ContractDraft, type ProjectContract,
} from "../../../modules/purchases/contract";
import { ApprovalChain } from "../purchases/ApprovalChain";
import { FormExportButtons, withSignBoxes } from "../purchases/FormExport";
import { contractFileName } from "../../../modules/purchases/orderTitle";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { withoutRepeats } from "../../../modules/procurement-forms/coverUpdate";
import { CoverPanel } from "./CoverPanel";
import { splitCover } from "./coverFiles";
import type { TabProps } from "./ProjectDetail";
import { errorMessage, moneyInput, parseMoney } from "./projectShared";
import { canPrepareContract } from "./ownProjectCreator";
import { confirmDialog } from "../dialogs";

const TONE: Record<ProjectContract["status"], string> = { draft: "", submitted: "warn", approved: "ok", rejected: "bad", superseded: "" };

/**
 * Tab Hợp đồng của dự án theo mẫu P-COST-01 (Xác nhận dự án): giá trị báo giá, giá trị xác nhận (giá trị hợp đồng),
 * chứng từ khách, điều khoản thanh toán, hồ sơ kèm theo; ký Phụ trách → P. Kỹ thuật → VT-Kho → Lãnh đạo → Kế toán → Hành chánh.
 * Giá trị hợp đồng đã duyệt được gợi ý vào ngân sách P-COST-03.
 */
export function ContractTab({ store: projectStore, data, viewer, reload, setNotice }: TabProps) {
  // Chuỗi ký đưa sang khung bên phải của tab (nếu có), không thì để tại chỗ
  const asideSlot = useContext(AsideSlotContext);
  const inAside = (node: ReactNode) => asideSlot ? createPortal(node, asideSlot) : node;
  const store = useMemo(() => getPurchaseStore(projectStore.mode), [projectStore.mode]);
  const [list, setList] = useState<ProjectContract[] | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; body: ContractDraft } | null>(null);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const projectId = data.project.id;
  // Tệp thật của lần xác nhận đang xem (chế độ thật); cờ hồ sơ lấy theo tệp
  const live = filesAvailable();
  const [files, setFiles] = useState<{ id: string; items: Attachment[] } | null>(null);
  const [filesKey, setFilesKey] = useState(0);
  const [withCover, setWithCover] = useState(false);
  const [reading, setReading] = useState(false);
  const onFiles = useCallback((items: Attachment[], id: string) => setFiles({ id, items }), []);
  const load = useCallback(() => store.listContracts(projectId), [store, projectId]);
  useEffect(() => {
    let active = true;
    void load().then((items) => { if (active) setList(items); }, (error: unknown) => { if (active) { setNotice(errorMessage(error), "error"); setList([]); } });
    return () => { active = false; };
  }, [load, setNotice, attempt]);
  // Chế độ thật: hỏi máy chủ (cùng quyền với lúc lưu); demo: PM, CHT hoặc người quản lý dự án
  const [allowed, setAllowed] = useState<boolean | null>(null);
  useEffect(() => {
    if (projectStore.mode !== "live") return;
    let active = true;
    void canPrepareContract(data.project.id).then((value) => { if (active) setAllowed(value); });
    return () => { active = false; };
  }, [projectStore.mode, data.project.id]);
  if (!list) return <SkeletonDetail label="Đang tải xác nhận dự án…" />;

  const current = list.find((item) => item.id === selected) ?? list[0] ?? null;
  const canEdit = projectStore.mode === "live" ? allowed === true : viewer.isLead || viewer.canEditProject;
  const editable = Boolean(current && canEdit && (current.status === "draft" || current.status === "rejected"));
  const body = current ? (draft?.id === current.id ? draft.body : contractDraftOf(current)) : null;
  const set = (patch: Partial<ContractDraft>) => current && body && setDraft({ id: current.id, body: { ...body, ...patch } });
  const open = list.some((item) => ["draft", "submitted", "rejected"].includes(item.status));
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await action(); setNotice(done, "success"); setDraft(null); setAttempt((value) => value + 1); } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  const fileFlags = live && files && files.id === current?.id
    ? Object.fromEntries((Object.keys(CONTRACT_ATTACHMENT_LABELS) as (keyof typeof CONTRACT_ATTACHMENT_LABELS)[]).map((key) => [key, files.items.some((item) => item.kind === key)])) as ContractDraft["attachments"]
    : null;
  const save = (submit: boolean) => current && body && run(async () => {
    const final = fileFlags ? { ...body, attachments: fileFlags } : body;
    const issue = contractIssue(final, submit);
    if (issue) throw new Error(issue);
    await store.saveContract(current.id, final);
    if (submit) await store.submitContract(current.id);
  }, submit ? "Đã gửi xác nhận dự án đi ký duyệt." : "Đã lưu xác nhận dự án.");
  const text = (label: string, key: "description" | "quoteNo" | "customerDocNo" | "customerName" | "ownerName", wide = false) => (
    <label className={`field${wide ? " wide" : ""}`}><span>{label}</span><input disabled={!editable} value={body![key]} onChange={(event) => set({ [key]: event.target.value })} /></label>
  );
  const date = (label: string, key: "issuedOn" | "quoteDate" | "customerDocDate" | "startOn" | "endOn") => (
    <label className="field"><span>{label}</span><input type="date" disabled={!editable} value={body![key] ?? ""} onChange={(event) => set({ [key]: event.target.value || (key === "issuedOn" ? body!.issuedOn : null) })} /></label>
  );
  const missing = body ? missingAttachments(fileFlags ? { ...body, attachments: fileFlags } : body) : [];

  const coverPanel = <CoverPanel store={projectStore} project={data.project} viewer={viewer} include={withCover} onInclude={setWithCover} setNotice={setNotice}
    onUpdated={() => { setDraft(null); setSelected(null); setFilesKey((value) => value + 1); setAttempt((value) => value + 1); void reload(); }} />;

  return (
    <div className="pj-page">
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Confirm Contract <small className="muted">(Xác nhận dự án P-COST-01)</small></h2>
          <div className="button-row">
            {canEdit && !open && <button type="button" className="button primary" disabled={busy} onClick={() => void run(async () => { setSelected(await store.newContract(projectId)); }, list.length ? "Đã lập lần sửa mới (chép từ lần trước)." : "Đã lập xác nhận dự án nháp.")}><FilePlus2 className="ico" size={16} aria-hidden="true" /> {list.length ? "Lập lần sửa hợp đồng" : "Lập xác nhận dự án"}</button>}
            {editable && current && body && (
              <label className="button" title="Đọc file Confirm Contract Excel theo mẫu P-COST-01 vào lần nháp này (chưa lưu: xem lại rồi bấm Lưu)">
                <FileUp className="ico" size={16} aria-hidden="true" /> Nhập từ Excel
                <input type="file" accept=".xlsx" hidden onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  void (async () => {
                    try {
                      const { parseContractWorkbook } = await import("../../../modules/procurement-forms/forms");
                      const imported = await parseContractWorkbook(await file.arrayBuffer());
                      setDraft({ id: current.id, body: { ...body, ...imported.fields } });
                      const otherProject = imported.projectCode && imported.projectCode.toLowerCase() !== data.project.code.toLowerCase();
                      setNotice(`Đã đọc ${Object.keys(imported.fields).length} mục từ ${file.name}${otherProject ? ` (lưu ý: file ghi số dự án ${imported.projectCode}, khác dự án này)` : ""}. Xem lại rồi bấm Lưu.`, otherProject ? "warning" : "success");
                    } catch (error) { setNotice(errorMessage(error), "error"); }
                  })();
                }} />
              </label>
            )}
            {editable && current && body && (
              <label className="button" title="Đọc PDF / ảnh báo giá TNM gửi khách hoặc PO / hợp đồng khách gửi để tự điền (dò chữ trước, không được mới nhờ AI)">
                <FileSearch className="ico" size={16} aria-hidden="true" /> {reading ? "Đang đọc…" : "Đọc PDF báo giá / PO khách"}
                <input type="file" accept="application/pdf,.pdf,image/*" hidden disabled={reading} onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file) return;
                  setReading(true);
                  void (async () => {
                    try {
                      const { readCustomerDoc } = await import("../purchases/quoteImport");
                      const { data: doc, source } = await readCustomerDoc(file);
                      const patch: Partial<ContractDraft> = {};
                      if (doc.kind === "po") {
                        if (doc.number) patch.customerDocNo = doc.number;
                        if (doc.date) patch.customerDocDate = doc.date;
                        if (doc.total) patch.confirmedValue = Math.round(doc.total);
                      } else {
                        if (doc.number) patch.quoteNo = doc.number;
                        if (doc.date) patch.quoteDate = doc.date;
                        if (doc.total) { patch.quoteValue = Math.round(doc.total); if (!body.confirmedValue) patch.confirmedValue = Math.round(doc.total); }
                      }
                      if (doc.customerName && !body.customerName.trim()) patch.customerName = doc.customerName.slice(0, 200);
                      if (doc.ownerName && !body.ownerName.trim()) patch.ownerName = doc.ownerName.slice(0, 200);
                      if (doc.paymentTerms && !body.paymentTerms.trim()) patch.paymentTerms = doc.paymentTerms.slice(0, 2000);
                      if (doc.description && !body.description.trim()) patch.description = doc.description.slice(0, 500);
                      if (doc.startOn && !body.startOn) patch.startOn = doc.startOn;
                      if (doc.endOn && !body.endOn) patch.endOn = doc.endOn;
                      setDraft({ id: current.id, body: { ...body, ...patch } });
                      // Đính kèm luôn tệp vừa đọc: PO / hợp đồng khách → "Báo giá có ký hoặc PO / HĐ"; báo giá TNM → "Báo giá TNM gửi có ký đóng dấu"
                      const kind = doc.kind === "po" ? "signedQuoteOrPo" : "stampedQuote";
                      if (live) { await contractFiles.upload(current.id, kind, file).catch(() => undefined); setFilesKey((value) => value + 1); }
                      setNotice(`Đã đọc ${doc.kind === "po" ? "PO / hợp đồng khách" : "báo giá"} bằng ${source === "text" ? "chữ trong PDF (không dùng AI)" : "AI Gemini"}: điền ${Object.keys(patch).length} mục${live ? `, đính kèm vào "${CONTRACT_ATTACHMENT_LABELS[kind]}"` : ""}. Xem lại rồi bấm Lưu.`, "success");
                    } catch (error) { setNotice(error instanceof Error && !/^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : errorMessage(error), "error"); }
                    finally { setReading(false); }
                  })();
                }} />
              </label>
            )}
            {editable && <button type="button" className="button" disabled={busy || draft?.id !== current?.id} onClick={() => void save(false)}><Save className="ico" size={16} aria-hidden="true" /> Lưu</button>}
            {editable && <button type="button" className="button primary" disabled={busy} onClick={() => void save(true)}><Send className="ico" size={16} aria-hidden="true" /> Lưu và gửi ký</button>}
            {editable && <button type="button" className="button danger" disabled={busy} onClick={async () => { if (await confirmDialog("Xóa lần xác nhận nháp này?")) void run(async () => { await store.deleteContract(current!.id); setSelected(null); }, "Đã xóa nháp."); }}><Trash2 className="ico" size={16} aria-hidden="true" /> Xóa nháp</button>}
            {current && body && <FormExportButtons code="P-COST-01" fileBase={contractFileName(data.project.code, current.revision)} setNotice={setNotice} build={async (forms, template) => forms.fillContract(template!, {
              contract: { ...current, ...body }, project: { code: data.project.code, name: data.project.name },
              steps: current.status === "draft" ? [] : await withSignBoxes(await store.listSteps("contract", current.id)),
            })} withCover={withCover} attachments={async () => {
              const { own, cover } = await splitCover(projectId, await contractFiles.list(current.id));
              return { api: contractFiles, items: withoutRepeats(own), cover: withCover ? cover : undefined };
            }} />}
          </div>
        </div>
        {!list.length
          ? <p className="muted">Chưa có xác nhận dự án. {canEdit ? "Bấm Lập xác nhận dự án khi trúng thầu (nhận PO / email thông báo) để ghi giá trị hợp đồng, điều khoản thanh toán của khách và đi ký." : "PM, Kỹ sư hoặc P. Kỹ thuật lập."}</p>
          : (
            <div className="pj-tabs" role="tablist" aria-label="Các lần xác nhận">
              {list.map((item) => <button key={item.id} type="button" role="tab" aria-selected={current?.id === item.id} onClick={() => { setSelected(item.id); setDraft(null); }}>Lần {item.revision} <span className={`pill ${TONE[item.status]}`}>{CONTRACT_STATUS_LABELS[item.status]}</span></button>)}
            </div>
          )}
        {current && body && (
          <>
            <div className="bs-head">
              <label className="field"><span>Trường hợp</span><select disabled={!editable} value={body.confirmation} onChange={(event) => set({ confirmation: event.target.value as Confirmation })}>{(Object.keys(CONFIRMATION_LABELS) as Confirmation[]).map((key) => <option key={key} value={key}>{CONFIRMATION_LABELS[key]}</option>)}</select></label>
              {date("Ngày ban hành", "issuedOn")}
              {text("Miêu tả công việc", "description", true)}
            </div>
            <h3 className="ct-sub">Báo giá và giá trị</h3>
            <div className="bs-head">
              {text("Báo giá số", "quoteNo")}
              {date("Ngày báo giá", "quoteDate")}
              <label className="field"><span>Giá trị báo giá (VNĐ)</span><input disabled={!editable} inputMode="numeric" value={moneyInput(body.quoteValue)} onChange={(event) => set({ quoteValue: parseMoney(event.target.value) })} /></label>
              <label className="field"><span>Giá trị xác nhận = giá trị HĐ (VNĐ)</span><input disabled={!editable} inputMode="numeric" value={moneyInput(body.confirmedValue)} onChange={(event) => set({ confirmedValue: parseMoney(event.target.value) })} /></label>
            </div>
            <h3 className="ct-sub">Khách hàng</h3>
            <div className="bs-head">
              {text("Tên khách hàng", "customerName")}
              {text("Chủ đầu tư", "ownerName")}
              {text("Số chứng từ khách (PO / HĐ)", "customerDocNo")}
              {date("Ngày chứng từ", "customerDocDate")}
              {date("Ngày bắt đầu dự án", "startOn")}
              {date("Ngày hoàn thành", "endOn")}
            </div>
            <label className="field"><span>Điều khoản thanh toán của khách</span><textarea rows={3} disabled={!editable} value={body.paymentTerms} placeholder="Ví dụ: Tạm ứng 15%, thanh toán theo tiến độ tháng đến 95% sau 45 ngày ký nghiệm thu khối lượng, 5% còn lại sau 2 tháng khi phát hành bảo lãnh bảo hành" onChange={(event) => set({ paymentTerms: event.target.value })} /></label>
            <fieldset className="exp-attach po-terms"><legend>Attach file ({CONFIRMATION_LABELS[body.confirmation]})</legend>
              {live ? (
                <SavedAttachments key={`${current.id}-${filesKey}`} parentId={current.id} api={contractFiles} editable={canEdit && current.status !== "superseded"} requireSigned setNotice={setNotice}
                  kinds={REQUIRED_ATTACHMENTS[body.confirmation].map((key) => ({ kind: key, label: CONTRACT_ATTACHMENT_LABELS[key], required: key === "signedQuoteOrPo" }))}
                  onChanged={onFiles} />
              ) : REQUIRED_ATTACHMENTS[body.confirmation].map((key) => (
                <label key={key}><input type="checkbox" disabled={!editable} checked={body.attachments[key]} onChange={(event) => set({ attachments: { ...body.attachments, [key]: event.target.checked } })} /> {CONTRACT_ATTACHMENT_LABELS[key]}</label>
              ))}
            </fieldset>
            {missing.length > 0 && <p className="warn-text">Còn thiếu hồ sơ: {missing.map((key) => CONTRACT_ATTACHMENT_LABELS[key]).join("; ")}.{" Vẫn gửi ký được, người ký sẽ thấy."}</p>}
            {coverPanel}
            <label className="field"><span>Lưu ý</span><textarea rows={3} maxLength={2000} disabled={!editable} value={body.note} onChange={(event) => set({ note: event.target.value })} /></label>
            {current.status === "approved" && <p className="muted">Đã duyệt: giá trị hợp đồng {formatVnd(current.confirmedValue)} được gợi ý khi lập ngân sách P-COST-03 (tab Ngân sách).</p>}
          </>
        )}
        {!(current && body) && coverPanel}
      </section>
      {current && current.status !== "draft" && inAside(<ApprovalChain store={store} docType="contract" docId={current.id} refreshKey={attempt} title={`Chuỗi ký Confirm Contract lần ${current.revision}`} compact={Boolean(asideSlot)} onChanged={() => setAttempt((value) => value + 1)} setNotice={setNotice} />)}
      {current?.status === "rejected" && <p className="warn-text">Xác nhận bị trả về: sửa rồi bấm Lưu và gửi ký lại.</p>}
    </div>
  );
}
