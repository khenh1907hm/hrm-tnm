"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { CopyPlus, Download, FilePlus2, FileSpreadsheet, Paperclip, Pencil, Save, Trash2, X } from "lucide-react";
import { SkeletonDetail } from "../Skeleton";
import {
  DOC_CATEGORY_LABELS, DOC_ERRORS, ORIGINATORS, cleanCode, docFileName, docIssue, docNumber, labelOf, nextSeq, systemTypesOf, systemsOf, typesOf,
  type DocCategory,
} from "../../../modules/projects/documentNumber";
import * as api from "./documentsApi";
import type { TabProps } from "./ProjectDetail";
import { errorMessage } from "./projectShared";
import { confirmDialog } from "../dialogs";

type Draft = { id: string | null; category: DocCategory; originator: string; type: string; system: string; systemType: string; seq: number; revision: number; title: string; note: string; file: File | null };
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const message = (error: unknown) => { const text = errorMessage(error); return DOC_ERRORS[text] ?? text; };
const sizeText = (bytes: number | null) => bytes === null ? "" : bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;

/**
 * Tab Documents: danh mục bản vẽ / tài liệu dự án, đánh số theo 000 Project Document Name Protocol (DOC-01..04).
 * Số tự ghép từ bảng mã, số thứ tự tự gợi ý; file tải về mang đúng số; xuất danh mục ra Excel.
 */
export function DocumentsTab({ data, setNotice }: TabProps) {
  const projectId = data.project.id;
  const live = api.docsAvailable();
  const [docs, setDocs] = useState<api.ProjectDoc[] | null>(null);
  const [settings, setSettings] = useState<api.DocSettings | null>(null);
  const [head, setHead] = useState({ projectName: "", projectCode: "" });
  const [canEdit, setCanEdit] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<{ category: "" | DocCategory; system: string; text: string }>({ category: "", system: "", text: "" });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (!live) return;
    let active = true;
    void Promise.all([api.listDocs(projectId), api.getSettings(projectId), api.canEdit(projectId).catch(() => false)]).then(([list, value, edit]) => {
      if (!active) return;
      setDocs(list); setSettings(value); setCanEdit(edit);
      setHead((current) => attempt === 0 || !current.projectName ? { projectName: value.projectName, projectCode: value.projectCode } : current);
    }, (error: unknown) => { if (active) { setNotice(message(error), "error"); setDocs([]); setSettings({ projectName: "", projectCode: "", saved: false }); } });
    return () => { active = false; };
  }, [live, projectId, setNotice, attempt]);

  const run = useCallback(async (action: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try { await action(); setNotice(done, "success"); setAttempt((value) => value + 1); return true; } catch (error) { setNotice(message(error), "error"); return false; } finally { setBusy(false); }
  }, [setNotice]);

  const parts = (value: Draft) => ({ category: value.category, projectName: settings?.projectName ?? "", projectCode: settings?.projectCode ?? "", originator: value.originator, type: value.type, system: value.system, systemType: value.systemType, seq: value.seq, revision: value.revision });
  const suggest = (value: Draft): Draft => value.id ? value : { ...value, seq: nextSeq(docs ?? [], parts(value)) };
  const change = (patch: Partial<Draft>) => setDraft((current) => {
    if (!current) return current;
    let next = { ...current, ...patch };
    if (patch.category) next = { ...next, type: typesOf(next.category)[0]!.code, system: systemsOf(next.category).some((item) => item.code === next.system) ? next.system : "AC" };
    if (!systemTypesOf(next.category, next.system).some((item) => item.code === next.systemType)) next = { ...next, systemType: "" };
    // Đổi phần đầu số thì gợi ý lại số thứ tự (trừ khi đang sửa hoặc người dùng tự gõ số thứ tự)
    return "seq" in patch ? next : suggest(next);
  });

  const visible = useMemo(() => {
    const text = filter.text.trim().toLowerCase();
    return (docs ?? []).filter((doc) => (!filter.category || doc.category === filter.category) && (!filter.system || doc.system === filter.system)
      && (!text || `${doc.number} ${doc.title} ${doc.note} ${doc.fileName ?? ""}`.toLowerCase().includes(text)));
  }, [docs, filter]);

  if (!live) return <div className="pj-page"><section className="panel pj-section"><h2>Documents</h2><p className="muted">Danh mục tài liệu cần đăng nhập tài khoản thật.</p></section></div>;
  if (!docs || !settings) return <SkeletonDetail label="Đang tải danh mục tài liệu…" />;

  const startNew = (category: DocCategory) => setDraft(suggest({ id: null, category, originator: "TNM", type: typesOf(category)[0]!.code, system: "AC", systemType: "", seq: 1, revision: 0, title: "", note: "", file: null }));
  const startEdit = (doc: api.ProjectDoc) => setDraft({ id: doc.id, category: doc.category, originator: doc.originator, type: doc.type, system: doc.system, systemType: doc.systemType, seq: doc.seq, revision: doc.revision, title: doc.title, note: doc.note, file: null });
  const startRevision = (doc: api.ProjectDoc) => {
    const top = (docs ?? []).filter((item) => item.category === "document" && item.number.replace(/\/REV\.\d+$/, "") === doc.number.replace(/\/REV\.\d+$/, "")).reduce((max, item) => Math.max(max, item.revision), doc.revision);
    setDraft({ id: null, category: doc.category, originator: doc.originator, type: doc.type, system: doc.system, systemType: doc.systemType, seq: doc.seq, revision: top + 1, title: doc.title, note: "", file: null });
  };

  const saveDraft = async (value: Draft) => {
    const p = parts(value);
    const issue = docIssue({ ...p, title: value.title });
    if (issue) { setNotice(DOC_ERRORS[issue] ?? issue, "error"); return; }
    const input: api.DocInput = { ...p, number: docNumber(p), title: value.title, note: value.note };
    const ok = await run(async () => {
      const id = value.id ?? await api.createDoc(projectId, input);
      if (value.id) await api.updateDoc(value.id, input);
      if (value.file) {
        const saved = (await api.listDocs(projectId)).find((item) => item.id === id);
        if (saved) await api.attachFile(projectId, saved, value.file);
      }
    }, value.id ? `Đã lưu ${input.number}.` : `Đã thêm ${input.number}.`);
    if (ok) setDraft(null);
  };

  const download = async (doc: api.ProjectDoc) => {
    if (!doc.filePath) return;
    try { window.open(await api.fileUrl(doc.filePath, docFileName(doc.number, doc.title, doc.fileName ?? doc.filePath)), "_blank", "noopener"); } catch (error) { setNotice(message(error), "error"); }
  };

  const exportExcel = async () => {
    try {
      const ExcelJS = (await import("exceljs")).default;
      const book = new ExcelJS.Workbook();
      const sheet = book.addWorksheet("Document Register");
      sheet.addRow([`DOCUMENT REGISTER – ${data.project.code} ${data.project.name}`]).font = { bold: true, size: 14 };
      sheet.addRow([`Numbering: ${settings.projectName || "<Project Name>"}${settings.projectCode ? `/${settings.projectCode}` : ""}/Originator/Type/System/(System Type)/Seq./(REV)`]);
      sheet.addRow([]);
      const header = sheet.addRow(["No.", "Document No.", "Category", "Title", "Originator", "Type", "System", "System Type", "Rev.", "File", "Note", "Updated"]);
      header.font = { bold: true };
      header.eachCell((cell) => { cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFD9E1F2" } }; cell.border = { bottom: { style: "thin" } }; });
      visible.forEach((doc, index) => sheet.addRow([
        index + 1, doc.number, DOC_CATEGORY_LABELS[doc.category], doc.title, doc.originator, `${doc.type} – ${labelOf(typesOf(doc.category), doc.type)}`,
        `${doc.system} – ${labelOf(systemsOf(doc.category), doc.system)}`, doc.systemType ? `${doc.systemType} – ${labelOf(systemTypesOf(doc.category, doc.system), doc.systemType)}` : "",
        doc.category === "document" ? `REV.${String(doc.revision).padStart(2, "0")}` : "", doc.fileName ? docFileName(doc.number, doc.title, doc.fileName) : "", doc.note, doc.updatedAt.slice(0, 10),
      ]));
      [6, 34, 11, 44, 11, 34, 24, 28, 9, 50, 30, 12].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
      sheet.views = [{ state: "frozen", ySplit: 4 }];
      const bytes = new Uint8Array(await book.xlsx.writeBuffer());
      const { downloadBytes } = await import("../purchases/FormExport");
      downloadBytes(bytes, `${data.project.code} Document Register.xlsx`, XLSX);
    } catch (error) { setNotice(message(error), "error"); }
  };

  const headChanged = cleanCode(head.projectName) !== settings.projectName || cleanCode(head.projectCode) !== settings.projectCode;
  const sample = (category: DocCategory) => docNumber({ category, projectName: cleanCode(head.projectName) || "MUFG", projectCode: cleanCode(head.projectCode), originator: "TNM", type: category === "drawing" ? "SD" : "ITP-MAT", system: "AC", systemType: category === "drawing" ? "" : "CHI", seq: 1, revision: 0 });
  const preview = draft ? docNumber(parts(draft)) : "";
  const subtypes = draft ? systemTypesOf(draft.category, draft.system) : [];
  const customOriginator = draft ? !ORIGINATORS.some((item) => item.code === draft.originator) : false;

  return (
    <div className="pj-page">
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Documents <small className="muted">(Drawing &amp; Document numbering)</small></h2>
          <div className="button-row">
            {canEdit && settings.projectName && <button type="button" className="button primary" disabled={busy} onClick={() => startNew("drawing")}><FilePlus2 className="ico" size={16} aria-hidden="true" /> Thêm bản vẽ</button>}
            {canEdit && settings.projectName && <button type="button" className="button primary" disabled={busy} onClick={() => startNew("document")}><FilePlus2 className="ico" size={16} aria-hidden="true" /> Thêm tài liệu</button>}
            <button type="button" className="button" disabled={!visible.length} onClick={() => void exportExcel()}><FileSpreadsheet className="ico" size={16} aria-hidden="true" /> Xuất Excel</button>
          </div>
        </div>
        <div className="doc-head">
          <label className="field"><span>Project Name (viết tắt)</span><input value={head.projectName} disabled={!canEdit} maxLength={12} placeholder="vd MUFG" onChange={(event) => setHead({ ...head, projectName: cleanCode(event.target.value) })} /></label>
          <label className="field"><span>Project Code (không bắt buộc)</span><input value={head.projectCode} disabled={!canEdit} maxLength={12} placeholder="để trống thì bỏ" onChange={(event) => setHead({ ...head, projectCode: cleanCode(event.target.value) })} /></label>
          {canEdit && <button type="button" className="button" disabled={busy || !headChanged || !cleanCode(head.projectName)} onClick={() => void run(() => api.saveSettings(projectId, head), "Đã lưu phần đầu số.")}><Save className="ico" size={16} aria-hidden="true" /> Lưu</button>}
          <div className="doc-sample muted">
            <div>Bản vẽ: <code>{sample("drawing")}</code></div>
            <div>Tài liệu: <code>{sample("document")}</code></div>
          </div>
        </div>
        {!settings.projectName && <p className="muted">{canEdit ? "Đặt Project Name (tên viết tắt dự án theo quy tắc, vd MUFG) rồi bấm Lưu để bắt đầu đánh số." : "Dự án chưa đặt Project Name để đánh số tài liệu."}</p>}
        {settings.projectName && headChanged && docs.length > 0 && <p className="muted">Đổi phần đầu số chỉ áp dụng cho bản vẽ / tài liệu thêm sau; số đã cấp giữ nguyên.</p>}
      </section>

      {draft && (
        <section className="panel pj-section doc-form">
          <div className="pj-section-head">
            <h3>{draft.id ? "Sửa" : draft.revision > 0 && draft.category === "document" ? "Phiên bản mới" : "Thêm"} {draft.category === "drawing" ? "bản vẽ" : "tài liệu"}</h3>
            <button type="button" className="button ghost" onClick={() => setDraft(null)} aria-label="Đóng"><X size={16} aria-hidden="true" /></button>
          </div>
          <div className="doc-number" aria-live="polite"><span className="muted">Số:</span> <strong>{preview}</strong></div>
          <div className="doc-grid">
            <label className="field"><span>Loại</span>
              <select value={draft.category} disabled={Boolean(draft.id)} onChange={(event) => change({ category: event.target.value as DocCategory })}>
                <option value="drawing">Drawing (bản vẽ)</option><option value="document">Document (tài liệu)</option>
              </select>
            </label>
            <label className="field"><span>Originator</span>
              <select value={customOriginator ? "__other" : draft.originator} onChange={(event) => change({ originator: event.target.value === "__other" ? "" : event.target.value })}>
                {ORIGINATORS.map((item) => <option key={item.code} value={item.code}>{item.code} – {item.label}</option>)}
                <option value="__other">Khác…</option>
              </select>
            </label>
            {customOriginator && <label className="field"><span>Mã Originator</span><input value={draft.originator} maxLength={5} placeholder="2–5 chữ" onChange={(event) => change({ originator: cleanCode(event.target.value) })} /></label>}
            <label className="field"><span>{draft.category === "drawing" ? "Drawing Type" : "Document Type"}</span>
              <select value={draft.type} onChange={(event) => change({ type: event.target.value })}>
                {typesOf(draft.category).map((item) => <option key={item.code} value={item.code}>{item.code} – {item.label}</option>)}
              </select>
            </label>
            <label className="field"><span>System</span>
              <select value={draft.system} onChange={(event) => change({ system: event.target.value })}>
                {systemsOf(draft.category).map((item) => <option key={item.code} value={item.code}>{item.code} – {item.label}</option>)}
              </select>
            </label>
            {draft.category === "document" && (
              <label className="field"><span>System Type</span>
                <select value={draft.systemType} disabled={!subtypes.length} onChange={(event) => change({ systemType: event.target.value })}>
                  <option value="">{subtypes.length ? "(không chọn)" : "(hệ thống này không có)"}</option>
                  {subtypes.map((item) => <option key={item.code} value={item.code}>{item.code} – {item.label}</option>)}
                </select>
              </label>
            )}
            <label className="field"><span>Số thứ tự</span><input type="number" min={1} max={999} value={draft.seq} onChange={(event) => change({ seq: Math.trunc(Number(event.target.value) || 0) })} /></label>
            {draft.category === "document" && <label className="field"><span>Phiên bản (REV)</span><input type="number" min={0} max={99} value={draft.revision} onChange={(event) => change({ revision: Math.trunc(Number(event.target.value) || 0) })} /></label>}
            <label className="field wide"><span>Tên bản vẽ / tài liệu</span><input value={draft.title} maxLength={300} onChange={(event) => change({ title: event.target.value })} /></label>
            <label className="field wide"><span>Ghi chú</span><input value={draft.note} maxLength={2000} onChange={(event) => change({ note: event.target.value })} /></label>
            <label className="field wide"><span>File (PDF, DWG, Excel… tối đa 50 MB, không bắt buộc)</span><input type="file" onChange={(event) => change({ file: event.target.files?.[0] ?? null })} /></label>
          </div>
          <div className="button-row">
            <button type="button" className="button primary" disabled={busy} onClick={() => void saveDraft(draft)}><Save className="ico" size={16} aria-hidden="true" /> {busy ? "Đang lưu…" : "Lưu"}</button>
            <button type="button" className="button" onClick={() => setDraft(null)}>Hủy</button>
          </div>
        </section>
      )}

      <section className="panel pj-section">
        <div className="pj-toolbar doc-filter">
          <select value={filter.category} onChange={(event) => setFilter({ ...filter, category: event.target.value as "" | DocCategory })} aria-label="Lọc loại">
            <option value="">Tất cả ({docs.length})</option>
            <option value="drawing">Bản vẽ ({docs.filter((doc) => doc.category === "drawing").length})</option>
            <option value="document">Tài liệu ({docs.filter((doc) => doc.category === "document").length})</option>
          </select>
          <select value={filter.system} onChange={(event) => setFilter({ ...filter, system: event.target.value })} aria-label="Lọc hệ thống">
            <option value="">Mọi hệ thống</option>
            {systemsOf("document").map((item) => <option key={item.code} value={item.code}>{item.code} – {item.label}</option>)}
          </select>
          <input type="search" placeholder="Tìm số, tên, ghi chú…" value={filter.text} onChange={(event) => setFilter({ ...filter, text: event.target.value })} />
        </div>
        {visible.length === 0 ? <p className="muted">{docs.length ? "Không có dòng nào khớp bộ lọc." : "Chưa có bản vẽ / tài liệu nào."}</p> : (
          <div className="table-scroll">
            <table className="pj-table doc-table">
              <thead><tr><th>Số</th><th>Tên</th><th>Loại</th><th>Hệ thống</th><th>File</th>{canEdit && <th aria-label="Thao tác" />}</tr></thead>
              <tbody>
                {visible.map((doc) => (
                  <tr key={doc.id}>
                    <td><code className="doc-code">{doc.number}</code></td>
                    <td>{doc.title}{doc.note && <div className="muted small">{doc.note}</div>}</td>
                    <td title={labelOf(typesOf(doc.category), doc.type)}>{doc.type}<div className="muted small">{doc.category === "drawing" ? "Bản vẽ" : "Tài liệu"}</div></td>
                    <td title={labelOf(systemsOf(doc.category), doc.system)}>{doc.system}{doc.systemType && ` / ${doc.systemType}`}</td>
                    <td>{doc.filePath
                      ? <button type="button" className="link-button" title={docFileName(doc.number, doc.title, doc.fileName ?? "")} onClick={() => void download(doc)}><Download size={14} aria-hidden="true" /> Tải ({sizeText(doc.fileSize)})</button>
                      : <span className="muted">—</span>}</td>
                    {canEdit && (
                      <td className="doc-actions">
                        <label className="button ghost small" title="Tải file lên (thay file cũ)">
                          <Paperclip size={14} aria-hidden="true" />
                          <input type="file" hidden onChange={(event) => {
                            const file = event.target.files?.[0];
                            event.target.value = "";
                            if (file) void run(() => api.attachFile(projectId, doc, file), `Đã gắn file cho ${doc.number}.`);
                          }} />
                        </label>
                        <button type="button" className="button ghost small" title="Sửa" onClick={() => startEdit(doc)}><Pencil size={14} aria-hidden="true" /></button>
                        {doc.category === "document" && <button type="button" className="button ghost small" title="Lập phiên bản mới (REV + 1)" onClick={() => startRevision(doc)}><CopyPlus size={14} aria-hidden="true" /></button>}
                        <button type="button" className="button ghost small" title="Xóa" disabled={busy} onClick={async () => { if (await confirmDialog(`Xóa ${doc.number}${doc.filePath ? " và file đính kèm" : ""}? Không khôi phục được.`)) void run(() => api.deleteDoc(doc), `Đã xóa ${doc.number}.`); }}><Trash2 size={14} aria-hidden="true" /></button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
