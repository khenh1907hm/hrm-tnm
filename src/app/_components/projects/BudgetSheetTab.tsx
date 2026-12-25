"use client";
import { SkeletonTable } from "../Skeleton";
import { Fragment, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import type { ReactNode } from "react";
import { AsideSlotContext } from "./asideSlot";
import { FilePlus2, FileUp, Save, Send, Trash2 } from "lucide-react";
import type { ProjectContract } from "../../../modules/purchases/contract";
import { FormExportButtons } from "../purchases/FormExport";
import { budgetFileName } from "../../../modules/purchases/orderTitle";
import { formatVnd } from "../../../modules/projects/cost";
import { quoteAmount,
  BUDGET_SHEET_STATUS_LABELS, CONFIRMATION_LABELS, COST_GROUP_LABELS, COST_GROUPS, sheetIssue, sheetTotals,
  type BudgetLine, type BudgetSheet, type BudgetSheetHeader, type Confirmation, type CostCode,
} from "../../../modules/purchases/budget";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { ApprovalChain } from "../purchases/ApprovalChain";
import { CoverPanel } from "./CoverPanel";
import { splitCover } from "./coverFiles";
import { contractFiles } from "../purchases/purchaseFiles";
import type { TabProps } from "./ProjectDetail";
import { errorMessage, moneyInput, parseMoney } from "./projectShared";

const sumQuotes = (values: string[]) => values.reduce((sum, value) => sum + (quoteAmount(value) ?? 0), 0);
import { confirmDialog } from "../dialogs";

const TONE: Record<BudgetSheet["status"], string> = { draft: "", submitted: "warn", approved: "ok", rejected: "bad", superseded: "" };
const headerOf = (sheet: BudgetSheet): BudgetSheetHeader => ({ confirmation: sheet.confirmation, exchangeRate: sheet.exchangeRate, quoteNo: sheet.quoteNo, offerPrice: sheet.offerPrice, contractValue: sheet.contractValue, note: sheet.note });
/** Số lấy từ Confirm Contract đã duyệt (ô trống trong Confirm Contract thì giữ số đang có). */
const fromContract = (contract: ProjectContract, header: BudgetSheetHeader): Partial<BudgetSheetHeader> => ({
  contractValue: contract.confirmedValue || header.contractValue, quoteNo: contract.quoteNo || header.quoteNo,
  offerPrice: contract.quoteValue || header.offerPrice, confirmation: contract.confirmation,
});
const DEFAULT_EXCHANGE_RATE = 26_500;
const pctText = (value: number | null) => value === null ? "—" : `${(value * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;

/**
 * Tab Ngân sách của dự án theo mẫu P-COST-03: các lần lập (số ngân sách -01, -02…), bảng mã #100–#400,
 * giá gốc, ngân sách, nhà cung cấp, dự phòng, lợi nhuận A / B; gửi ký Phụ trách → P. Kỹ thuật → Lãnh đạo.
 */
export function BudgetSheetTab({ store: projectStore, data, viewer, setNotice, reload }: TabProps) {
  // Chuỗi ký đưa sang khung bên phải của tab (nếu có), không thì để tại chỗ
  const asideSlot = useContext(AsideSlotContext);
  const inAside = (node: ReactNode) => asideSlot ? createPortal(node, asideSlot) : node;
  const store = useMemo(() => getPurchaseStore(projectStore.mode), [projectStore.mode]);
  const [sheets, setSheets] = useState<BudgetSheet[] | null>(null);
  const [codes, setCodes] = useState<CostCode[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [draft, setDraft] = useState<{ id: string; header: BudgetSheetHeader; lines: BudgetLine[] } | null>(null);
  const [withCover, setWithCover] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const projectId = data.project.id;
  // Chỉ lấy số từ Confirm Contract (P-COST-01) đã được duyệt; lần đang chờ ký thì chỉ báo
  const [contract, setContract] = useState<ProjectContract | null>(null);
  const [pendingContract, setPendingContract] = useState<ProjectContract | null>(null);
  const fetchAll = useCallback(() => Promise.all([store.listBudgetSheets(projectId), store.costCodes(), store.listContracts(projectId).catch(() => [])]), [store, projectId]);
  useEffect(() => {
    let active = true;
    void fetchAll().then(([list, catalog, contracts]) => { if (active) { setSheets(list); setCodes(catalog); setContract(contracts.find((item) => item.status === "approved") ?? null); setPendingContract(contracts.find((item) => item.status === "submitted" || item.status === "draft" || item.status === "rejected") ?? null); } }, (error: unknown) => { if (active) { setNotice(errorMessage(error), "error"); setSheets([]); } });
    return () => { active = false; };
  }, [fetchAll, setNotice, attempt]);

  const current = sheets?.find((sheet) => sheet.id === selected) ?? sheets?.[0] ?? null;
  const canEdit = viewer.isLead || viewer.canEditProject;
  const editable = Boolean(current && canEdit && (current.status === "draft" || current.status === "rejected"));
  const base = current && draft?.id === current.id ? draft : current ? { id: current.id, header: headerOf(current), lines: current.lines } : null;
  // Có Confirm Contract đã duyệt thì loại, số báo giá, giá báo khách, giá trị hợp đồng luôn theo Confirm Contract (kể cả lần đã duyệt)
  const working = base && contract ? { ...base, header: { ...base.header, ...fromContract(contract, base.header) } } : base;
  const locked = Boolean(contract);
  const totals = working ? sheetTotals({ ...working.header, lines: working.lines }) : null;
  const dirty = Boolean(draft && current && draft.id === current.id);
  const refresh = () => { setDraft(null); setAttempt((value) => value + 1); };

  if (!sheets) return <SkeletonTable rows={6} cols={6} label="Đang tải ngân sách…" />;

  const setHeader = (patch: Partial<BudgetSheetHeader>) => working && setDraft({ ...working, header: { ...working.header, ...patch } });
  const setLine = (code: string, patch: Partial<BudgetLine>) => {
    if (!working) return;
    const exists = working.lines.some((line) => line.code === code);
    const lines = exists ? working.lines.map((line) => line.code === code ? { ...line, ...patch } : line) : [...working.lines, { code, nett: 0, budget: 0, supplier: "", contingency: 0, remark: "", ...patch }];
    setDraft({ ...working, lines: lines.sort((a, b) => a.code.localeCompare(b.code)) });
  };
  const run = async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await action(); setNotice(done, "success"); refresh(); await reload(); } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  const clean = (lines: readonly BudgetLine[]) => lines.filter((line) => line.nett || line.budget || line.contingency || line.supplier.trim() || line.remark.trim());
  const save = (then?: () => Promise<unknown>) => working && run(async () => {
    const issue = sheetIssue({ ...working.header, lines: clean(working.lines) }, Boolean(then), codes);
    if (issue) throw new Error(issue);
    await store.saveBudgetSheet(working.id, working.header, clean(working.lines));
    if (then) await then();
  }, then ? "Đã gửi ngân sách đi ký duyệt." : "Đã lưu ngân sách.");
  const open = sheets.some((sheet) => ["draft", "submitted", "rejected"].includes(sheet.status));
  const lineOf = (code: string) => working?.lines.find((line) => line.code === code);
  // Lần mới chưa có dòng nào thì hiện đủ mã để nhập
  // Đang sửa: hiện đủ mã để nhập (có thể chỉ xem mã đã nhập); đã khóa: chỉ mã có số (có thể xem đủ)
  const visible = (code: CostCode) => (editable ? !showAll : showAll) || Boolean(lineOf(code.code));

  return (
    <div className="pj-page">
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Ngân sách dự án theo mã <small className="muted">(P-COST-03)</small></h2>
          <div className="button-row">
            {canEdit && !open && <button type="button" className="button primary" disabled={busy} onClick={() => void run(async () => {
              const id = await store.newBudgetSheet(projectId);
              // Lấy sẵn giá trị hợp đồng, báo giá, loại xác nhận từ Confirm Contract đã duyệt
              // Lần đầu: tỷ giá mặc định 26.500
              const created = (await store.listBudgetSheets(projectId)).find((sheet) => sheet.id === id);
              if (created && (contract || !sheets.length)) {
                const header = { ...headerOf(created), ...(sheets.length ? {} : { exchangeRate: DEFAULT_EXCHANGE_RATE }) };
                await store.saveBudgetSheet(id, contract ? { ...header, ...fromContract(contract, header) } : header, created.lines);
              }
              setSelected(id);
            }, `${sheets.length ? "Đã lập lần ngân sách mới (chép từ lần trước)" : "Đã lập ngân sách nháp"}${contract ? `, lấy số từ Confirm Contract lần ${contract.revision} đã duyệt` : ""}.`)}><FilePlus2 className="ico" size={16} aria-hidden="true" /> {sheets.length ? "Lập lần ngân sách mới" : "Lập ngân sách"}</button>}
            {editable && <button type="button" className="button" disabled={busy || !dirty} onClick={() => void save()}><Save className="ico" size={16} aria-hidden="true" /> Lưu</button>}
            {editable && <button type="button" className="button primary" disabled={busy} onClick={() => void save(() => store.submitBudgetSheet(working!.id))}><Send className="ico" size={16} aria-hidden="true" /> Lưu và gửi ký</button>}
            {editable && <button type="button" className="button danger" disabled={busy} onClick={async () => { if (await confirmDialog("Xóa lần ngân sách nháp này?")) void run(async () => { await store.deleteBudgetSheet(working!.id); setSelected(null); }, "Đã xóa nháp."); }}><Trash2 className="ico" size={16} aria-hidden="true" /> Xóa nháp</button>}
            {editable && (
              <label className="button" title="Đọc file ngân sách Excel cũ theo mẫu P-COST-03 vào lần nháp này (chưa lưu, xem lại rồi bấm Lưu)">
                <FileUp className="ico" size={16} aria-hidden="true" /> Nhập từ Excel
                <input type="file" accept=".xlsx" hidden onChange={(event) => {
                  const file = event.target.files?.[0];
                  event.target.value = "";
                  if (!file || !working) return;
                  void (async () => {
                    try {
                      const { parseBudgetWorkbook } = await import("../../../modules/procurement-forms/forms");
                      const imported = await parseBudgetWorkbook(await file.arrayBuffer(), codes);
                      setDraft({ id: working.id, header: { ...working.header, quoteNo: imported.quoteNo || working.header.quoteNo, exchangeRate: imported.exchangeRate, offerPrice: imported.offerPrice || working.header.offerPrice, contractValue: imported.contractValue || working.header.contractValue }, lines: imported.lines });
                      const emptyBudget = imported.lines.every((line) => !line.budget && !line.nett);
                      setNotice(`Đã đọc ${imported.lines.length} mã từ ${file.name}${emptyBudget ? " (file chỉ có cột Dự phòng/Remark, cột Giá gốc và Ngân sách (C) đang trống)" : ""}. Xem lại rồi bấm Lưu.`, emptyBudget ? "info" : "success");
                    } catch (error) { setNotice(errorMessage(error), "error"); }
                  })();
                }} />
              </label>
            )}
            {current && working && <FormExportButtons code="P-COST-03" fileBase={budgetFileName(current.number)} setNotice={setNotice} build={async (forms, template) => forms.fillBudgetSheet(template!, {
              sheet: { ...current, ...working.header, lines: working.lines }, codes,
              project: { code: data.project.code, name: data.project.name, site: data.project.site, plannedStart: data.project.plannedStart ?? contract?.startOn, plannedEnd: data.project.plannedEnd ?? contract?.endOn },
              steps: current.status === "draft" ? [] : await store.listSteps("budget", current.id),
            })} withCover={withCover} attachments={withCover ? async () => ({ api: contractFiles, items: [], cover: (await splitCover(projectId, [])).cover }) : undefined} />}
          </div>
        </div>
        {working && contract && <p className="muted">Loại, số báo giá, giá báo khách và giá trị hợp đồng lấy theo Confirm Contract lần {contract.revision} đã duyệt (sửa ở tab Confirm Contract).</p>}
        {canEdit && !contract && pendingContract && <p className="muted">Confirm Contract lần {pendingContract.revision} chưa được duyệt: ngân sách chỉ lấy số khi Confirm Contract đã duyệt.</p>}
        {!sheets.length
          ? <p className="muted">Dự án chưa có ngân sách theo mã. {canEdit ? "Bấm Lập ngân sách để bắt đầu. Đơn đặt hàng của dự án chỉ gửi duyệt được khi đã có ngân sách được Lãnh đạo duyệt." : "PM, CHT hoặc P. Kỹ thuật lập ngân sách."}</p>
          : (
            <div className="pj-tabs" role="tablist" aria-label="Các lần lập ngân sách">
              {sheets.map((sheet) => <button key={sheet.id} type="button" role="tab" aria-selected={current?.id === sheet.id} onClick={() => { setSelected(sheet.id); setDraft(null); }}>{sheet.number} <span className={`pill ${TONE[sheet.status]}`}>{BUDGET_SHEET_STATUS_LABELS[sheet.status]}</span></button>)}
            </div>
          )}
        {current && working && totals && (
          <>
            <div className="bs-head">
              <label className="field"><span>Loại</span><select disabled={!editable || locked} value={working.header.confirmation} onChange={(event) => setHeader({ confirmation: event.target.value as Confirmation })}>{(Object.keys(CONFIRMATION_LABELS) as Confirmation[]).map((key) => <option key={key} value={key}>{CONFIRMATION_LABELS[key]}</option>)}</select></label>
              <label className="field"><span>Số báo giá</span><input disabled={!editable || locked} value={working.header.quoteNo} onChange={(event) => setHeader({ quoteNo: event.target.value })} /></label>
              <label className="field"><span>Giá báo khách (VNĐ)</span><input disabled={!editable || locked} inputMode="numeric" value={moneyInput(working.header.offerPrice)} onChange={(event) => setHeader({ offerPrice: parseMoney(event.target.value) })} /></label>
              <label className="field"><span>Giá trị hợp đồng (VNĐ)</span><input disabled={!editable || locked} inputMode="numeric" value={moneyInput(working.header.contractValue)} onChange={(event) => setHeader({ contractValue: parseMoney(event.target.value) })} /></label>
              <label className="field"><span>Tỷ giá VND/USD</span><input disabled={!editable} inputMode="numeric" value={moneyInput(working.header.exchangeRate)} onChange={(event) => setHeader({ exchangeRate: parseMoney(event.target.value) })} /></label>
            </div>
            <div className="pj-kpis">
              <div className="pj-kpi"><span>Tổng giá gốc (nett)</span><b>{formatVnd(totals.nett)}</b><small>Lợi nhuận báo giá {formatVnd(totals.quoteProfit)} ({pctText(totals.quoteProfitPct)})</small></div>
              <div className="pj-kpi"><span>Chi phí trực tiếp (#100~#300)</span><b>{formatVnd(totals.direct)}</b><small>Lợi nhuận A {formatVnd(totals.profitA)} ({pctText(totals.profitAPct)})</small></div>
              <div className="pj-kpi"><span>Tổng chi phí (#100~#400)</span><b>{formatVnd(totals.total)}</b><small>Lợi nhuận B {formatVnd(totals.profitB)} ({pctText(totals.profitBPct)})</small></div>
              <div className={`pj-kpi ${totals.profitB < 0 ? "over" : ""}`}><span>Lợi nhuận (HĐ − giá gốc)</span><b>{formatVnd(totals.profit)}</b><small>{pctText(totals.profitPct)} giá trị hợp đồng</small></div>
            </div>
            <label className="bs-toggle"><input type="checkbox" checked={showAll} onChange={(event) => setShowAll(event.target.checked)} /> {editable ? "Chỉ hiện mã đã nhập" : "Hiện tất cả mã chi phí"}</label>
            <div className="table-scroll">
              <table className="pj-table bs-table">
                <thead><tr><th>Mã</th><th>Hạng mục công việc</th><th className="pj-num">Giá gốc (nett)</th><th className="pj-num">Ngân sách (C)</th><th className="pj-num">NCC / thầu phụ báo giá</th><th className="pj-num">Dự phòng (D)</th><th className="pj-num">C / tổng</th></tr></thead>
                <tbody>
                  {COST_GROUPS.map((group) => {
                    const rows = codes.filter((code) => code.group === group && visible(code));
                    const sub = totals.byGroup[group];
                    if (!rows.length && !showAll) return null;
                    return (
                      <Fragment key={group}>
                        <tr className="bs-group"><td colSpan={7}>{COST_GROUP_LABELS[group]}</td></tr>
                        {rows.map((code) => {
                          const line = lineOf(code.code);
                          return (
                            <tr key={code.code}>
                              <td>{code.code}</td>
                              <td>{code.name}</td>
                              {editable ? <>
                                <td><input aria-label={`Giá gốc ${code.code}`} inputMode="numeric" value={moneyInput(line?.nett ?? 0)} onChange={(event) => setLine(code.code, { nett: parseMoney(event.target.value) })} /></td>
                                <td><input aria-label={`Ngân sách ${code.code}`} inputMode="numeric" value={moneyInput(line?.budget ?? 0)} onChange={(event) => setLine(code.code, { budget: parseMoney(event.target.value) })} /></td>
                                <td><input aria-label={`Giá NCC / thầu phụ báo ${code.code}`} inputMode="numeric" value={line?.supplier ?? ""} onChange={(event) => setLine(code.code, { supplier: moneyInput(parseMoney(event.target.value)) })} /></td>
                                <td><input aria-label={`Dự phòng ${code.code}`} inputMode="numeric" value={moneyInput(line?.contingency ?? 0)} onChange={(event) => setLine(code.code, { contingency: parseMoney(event.target.value) })} /></td>
                              </> : <>
                                <td className="pj-num">{formatVnd(line?.nett ?? 0)}</td>
                                <td className="pj-num"><b>{formatVnd(line?.budget ?? 0)}</b></td>
                                <td className="pj-num">{quoteAmount(line?.supplier ?? "") === null ? line?.supplier ?? "" : formatVnd(quoteAmount(line!.supplier)!)}</td>
                                <td className="pj-num">{line?.contingency ? formatVnd(line.contingency) : ""}</td>
                              </>}
                              <td className="pj-num">{pctText(totals.total && line?.budget ? line.budget / totals.total : null)}</td>
                            </tr>
                          );
                        })}
                        <tr className="bs-sub"><td colSpan={2}>Cộng #{group}</td><td className="pj-num">{formatVnd(sub.nett)}</td><td className="pj-num">{formatVnd(sub.budget)}</td><td className="pj-num">{formatVnd(sumQuotes(codes.filter((code) => code.group === group).map((code) => lineOf(code.code)?.supplier ?? "")))}</td><td className="pj-num">{sub.contingency ? formatVnd(sub.contingency) : ""}</td><td className="pj-num">{pctText(totals.total ? sub.budget / totals.total : null)}</td></tr>
                      </Fragment>
                    );
                  })}
                </tbody>
                <tfoot><tr><td colSpan={2}>Tổng (#100 ~ #400)</td><td className="pj-num">{formatVnd(totals.nett)}</td><td className="pj-num">{formatVnd(totals.total)}</td><td colSpan={3} /></tr></tfoot>
              </table>
            </div>
            {!current.lines.length && !editable && <p className="muted">Lần này chưa có dòng nào.</p>}
            {current.status === "approved" && <p className="muted">Ngân sách đã duyệt được dùng để kiểm tra đơn đặt hàng (A–E). 4 khoản ngân sách ở tab Tổng quan đã được tính lại từ các nhóm mã.</p>}
          </>
        )}
        <CoverPanel store={projectStore} project={data.project} viewer={viewer} include={withCover} onInclude={setWithCover} setNotice={setNotice} onUpdated={() => { setSelected(null); refresh(); void reload(); }} />
      </section>
      {/* Chuỗi ký nằm khung bên phải (trên Người duyệt), như phiếu YCVT và đơn hàng */}
      {current && current.status !== "draft" && inAside(<ApprovalChain store={store} docType="budget" docId={current.id} refreshKey={attempt} title={`Chuỗi ký ngân sách ${current.number}`} compact={Boolean(asideSlot)} onChanged={() => { refresh(); void reload(); }} setNotice={setNotice} />)}
      {current?.status === "rejected" && <p className="warn-text">Ngân sách bị trả về: sửa rồi bấm Lưu và gửi ký lại.</p>}
      <p className="muted">Vượt ngân sách, đổi mã hoặc bảo hành: lập Explanatory Report (P-COST-05) ở tab Explanatory Report.</p>
    </div>
  );
}
