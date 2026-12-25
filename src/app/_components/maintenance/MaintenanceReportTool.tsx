"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowLeft, ArrowLeftRight, ArrowUp, Camera, Check, ChevronLeft, ChevronRight, Eye, FileStack, FileText, History, Paperclip, ImagePlus, ListChecks, Move, Pencil, Plus, Trash2, Upload, UserPlus, X } from "lucide-react";
import { systemClock, todayVN } from "../../../lib/clock";
import { buildMaintenanceDocx, type DocxImage } from "../../../modules/maintenance/docx";
import { parseMaintenanceDocx } from "../../../modules/maintenance/importDocx";
import { buildMaintenanceBundle, buildMaintenancePdf } from "../../../modules/maintenance/pdf";
import { MAX_PAIRS, MAX_SLOTS, addPair, defaultPhotoGroups, firstEmptySlot, mergeEdits, movePhoto, newId, pairCount, putSlot, removePair, reportFileName, sameData, suggestDescription, takenPhotos, type Checklist, type ChecklistGroup, type ChecklistRow, type MaintenanceProject, type MaintenanceReport, type PhotoGroup } from "../../../modules/maintenance/types";
import { downloadBytes } from "../purchases/FormExport";
import { useToast } from "../Toast";
import * as api from "./maintenanceApi";
import { MaintenancePreview } from "./MaintenancePreview";
import "./maintenance.css";
import { confirmDialog } from "../dialogs";

const LAST_PROJECT = "tnm.maintenance.project";
const dmy = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join("/") : "");
const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** Người làm bảo trì (chỉ PM của dự án và Admin thấy): người được thêm thấy dự án trên app và làm chung báo cáo. */
function MembersBox(props: { projectId: string }) {
  const notify = useToast();
  const [members, setMembers] = useState<api.MaintenanceMember[] | null>(null);
  const [candidates, setCandidates] = useState<{ employeeId: string; name: string; code: string }[] | null>(null);
  const [query, setQuery] = useState("");
  const [reload, setReload] = useState(0);
  useEffect(() => {
    let active = true;
    api.listMembers(props.projectId).then((list) => { if (active) setMembers(list); }, (error: Error) => { if (active) { setMembers([]); notify(error.message, "error"); } });
    return () => { active = false; };
  }, [props.projectId, reload, notify]);
  const openAdd = async () => {
    try { setCandidates(await api.memberCandidates(props.projectId)); setQuery(""); } catch (error) { notify((error as Error).message, "error"); }
  };
  const add = async (c: { employeeId: string; name: string; code: string }) => {
    try { await api.addMember(props.projectId, c); setCandidates(null); setReload((n) => n + 1); notify(`Đã thêm ${c.name}.`, "success"); } catch (error) { notify((error as Error).message, "error"); }
  };
  const remove = async (m: api.MaintenanceMember) => {
    if (!await confirmDialog(`Bỏ ${m.name || m.code} khỏi người làm bảo trì? Người này không còn thấy dự án trên app (trừ khi là thành viên dự án).`)) return;
    try { await api.removeMember(props.projectId, m.employeeId); setReload((n) => n + 1); } catch (error) { notify((error as Error).message, "error"); }
  };
  const q = query.trim().toLowerCase();
  const shown = (candidates ?? []).filter((c) => !q || c.name.toLowerCase().includes(q) || c.code.toLowerCase().includes(q)).slice(0, 50);
  return (
    <section className="mt-members" aria-label="Người làm bảo trì">
      <div className="mt-members-head">
        <b>Người làm bảo trì ({members?.length ?? "…"})</b>
        <small className="muted">Chỉ PM thấy mục này</small>
        <button type="button" className="button" onClick={() => void (candidates ? setCandidates(null) : openAdd())}><UserPlus size={15} aria-hidden="true" /> {candidates ? "Đóng" : "Thêm người"}</button>
      </div>
      {members && members.length > 0 ? (
        <ul className="mt-chips">{members.map((m) => (
          <li key={m.employeeId}><span>{m.name || m.code}{m.code && m.name ? ` · ${m.code}` : ""}</span><button type="button" aria-label={`Bỏ ${m.name}`} onClick={() => void remove(m)}><X size={13} aria-hidden="true" /></button></li>
        ))}</ul>
      ) : members && <p className="muted">Chưa thêm ai. Người được thêm thấy dự án này trên app (Bảo trì M&amp;E) và làm chung báo cáo.</p>}
      {candidates && (
        <div className="mt-pick">
          <input type="search" placeholder="Gõ tên hoặc mã nhân viên" value={query} onChange={(event) => setQuery(event.target.value)} autoFocus />
          <ul>{shown.map((c) => <li key={c.employeeId}><button type="button" onClick={() => void add(c)}>{c.name} <small className="muted">{c.code}</small></button></li>)}
            {!shown.length && <li className="muted">Không có ai khớp.</li>}</ul>
        </div>
      )}
    </section>
  );
}

/** Tải ảnh (4 ảnh một lượt), dựng file Word đúng mẫu rồi tải xuống; trả về số ảnh không tải được (để ô trống). */
async function collectImages(report: MaintenanceReport) {
  const images: Record<string, DocxImage> = {};
  const all = report.photoGroups.flatMap((g) => takenPhotos(g.photos));
  for (let i = 0; i < all.length; i += 4) {
    await Promise.all(all.slice(i, i + 4).map(async (photo) => {
      try { images[photo.path] = { ext: "jpeg", ...(await api.compactPhoto(await api.photoBytes(photo.path), photo)) }; } catch { /* thiếu ảnh: để ô trống */ }
    }));
  }
  return { images, missing: all.length - Object.keys(images).length };
}
/** Xuất mặc định kèm tài liệu đính kèm (nếu có): Word chèn từng trang vào cuối, PDF gom thành một bộ. */
type Exported = { missing: number; pages: number; warnings: string[] };
async function attachmentsOf(report: MaintenanceReport) { return api.listAttachments(report.id).catch(() => [] as api.MaintenanceAttachment[]); }
async function downloadWord(report: MaintenanceReport, project: MaintenanceProject): Promise<Exported> {
  const attachments = await attachmentsOf(report);
  return downloadWordWithAttachments(report, project, attachments);
}
async function downloadPdf(report: MaintenanceReport, project: MaintenanceProject): Promise<Exported> {
  const attachments = await attachmentsOf(report);
  return downloadBundle(report, project, attachments);
}
const exportNote = (kind: string, r: Exported) => {
  const notes = [r.missing ? `${r.missing} ảnh không tải được nên để trống` : "", ...r.warnings].filter(Boolean);
  return { text: `Đã xuất ${kind}${r.pages ? `, kèm tài liệu đính kèm` : ""}.${notes.length ? " " + notes.join("; ") : ""}`, kind: notes.length ? "warning" as const : "success" as const };
};
async function fontBytes(name: string) {
  try { const response = await fetch(`/fonts/${name}`); return response.ok ? new Uint8Array(await response.arrayBuffer()) : null; } catch { return null; }
}
/** Bộ hồ sơ PDF: báo cáo (dựng như file Word) rồi các tài liệu đính kèm theo thứ tự. */
async function downloadBundle(report: MaintenanceReport, project: MaintenanceProject, attachments: readonly api.MaintenanceAttachment[]) {
  const [{ images, missing }, regular, bold] = await Promise.all([collectImages(report), fontBytes("BeVietnamPro-Regular.ttf"), fontBytes("BeVietnamPro-Bold.ttf")]);
  const reportPdf = await buildMaintenancePdf({ report, project, images }, { regular, bold });
  const parts = [];
  const warnings: string[] = [];
  for (const a of attachments) {
    try { parts.push({ name: a.name, mime: a.mime, bytes: await api.photoBytes(a.path) }); } catch { warnings.push(`${a.name}: không tải được`); }
  }
  const bundle = await buildMaintenanceBundle(reportPdf, parts);
  downloadBytes(bundle.bytes, reportFileName(report, project).replace(/\.docx$/i, "") + (attachments.length ? " (kèm scan)" : "") + ".pdf", "application/pdf");
  return { pages: bundle.pageCount, missing, warnings: [...warnings, ...bundle.warnings] };
}
/** File Word: báo cáo rồi các tài liệu đính kèm (ảnh, trang PDF vẽ thành ảnh) mỗi trang một ảnh. */
async function downloadWordWithAttachments(report: MaintenanceReport, project: MaintenanceProject, attachments: readonly api.MaintenanceAttachment[]) {
  const { images, missing } = await collectImages(report);
  const attachmentPages: DocxImage[] = [];
  const warnings: string[] = [];
  for (const a of attachments) {
    try { attachmentPages.push(...(await api.attachmentPages(await api.photoBytes(a.path), a.mime))); } catch { warnings.push(`${a.name}: không đọc được, đã bỏ qua`); }
  }
  const bytes = await buildMaintenanceDocx({ report, project, images, attachmentPages });
  downloadBytes(bytes, attachments.length ? reportFileName(report, project).replace(/\.docx$/i, "") + " (kèm tài liệu).docx" : reportFileName(report, project), DOCX);
  return { pages: attachmentPages.length, missing, warnings };
}
const sizeText = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);

/** Đính kèm bản scan / tài liệu cho báo cáo và tải cả bộ thành một tệp PDF. */
function AttachmentsPanel(props: { report: MaintenanceReport; project: MaintenanceProject; manager: boolean; beforeExport: () => Promise<void>; onCount: (n: number) => void; onClose: () => void }) {
  const notify = useToast();
  const { report, onCount } = props;
  const [items, setItems] = useState<api.MaintenanceAttachment[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [me, setMe] = useState<string | null>(null);
  useEffect(() => {
    let alive = true;
    void api.listAttachments(report.id).then((list) => { if (alive) { setItems(list); onCount(list.length); } }).catch((error: Error) => { if (alive) { setItems([]); notify(`Chưa tải được danh sách: ${error.message}`, "error"); } });
    void api.currentUserId().then((id) => { if (alive) setMe(id); });
    return () => { alive = false; };
  }, [report.id, onCount, notify]);
  const pick = (camera: boolean) => {
    const input = document.createElement("input");
    input.type = "file";
    if (camera) { input.accept = "image/*"; input.setAttribute("capture", "environment"); } else { input.accept = "application/pdf,.pdf,image/*"; input.multiple = true; }
    input.onchange = () => void add(Array.from(input.files ?? []));
    input.click();
  };
  const add = async (files: File[]) => {
    if (!files.length) return;
    let list = items ?? [];
    for (const [i, file] of files.entries()) {
      setBusy(`Đang tải lên ${i + 1}/${files.length}…`);
      try { const item = await api.uploadAttachment(report.id, file); list = [...list, item]; setItems(list); onCount(list.length); } catch (error) { notify((error as Error).message, "error"); }
    }
    setBusy(null);
  };
  const open = async (item: api.MaintenanceAttachment) => {
    const url = (await api.photoUrls([item.path]))[item.path];
    if (url) window.open(url, "_blank", "noopener"); else notify("Không mở được tệp.", "error");
  };
  const remove = async (item: api.MaintenanceAttachment) => {
    if (!await confirmDialog(`Xóa tệp "${item.name}"?`)) return;
    try { await api.removeAttachment(item); const list = (items ?? []).filter((a) => a.id !== item.id); setItems(list); onCount(list.length); } catch (error) { notify((error as Error).message, "error"); }
  };
  const move = (index: number, delta: number) => {
    const list = [...(items ?? [])];
    const to = index + delta;
    if (to < 0 || to >= list.length) return;
    [list[index], list[to]] = [list[to]!, list[index]!];
    setItems(list);
  };
  const bundle = async () => {
    setBusy("Đang dựng bộ PDF…");
    try {
      await props.beforeExport();
      const result = await downloadBundle(report, props.project, items ?? []);
      const notes = [result.missing ? `${result.missing} ảnh không tải được` : "", ...result.warnings].filter(Boolean);
      notify(`Đã tải bộ PDF ${result.pages} trang.${notes.length ? " " + notes.join("; ") : ""}`, notes.length ? "warning" : "success");
    } catch (error) { notify(`Chưa tải được: ${(error as Error).message}`, "error"); } finally { setBusy(null); }
  };
  const word = async () => {
    setBusy("Đang dựng file Word kèm tài liệu…");
    try {
      await props.beforeExport();
      const result = await downloadWordWithAttachments(report, props.project, items ?? []);
      const notes = [result.missing ? `${result.missing} ảnh không tải được` : "", ...result.warnings].filter(Boolean);
      notify(`Đã tải file Word, kèm ${result.pages} trang tài liệu.${notes.length ? " " + notes.join("; ") : ""}`, notes.length ? "warning" : "success");
    } catch (error) { notify(`Chưa tải được: ${(error as Error).message}`, "error"); } finally { setBusy(null); }
  };
  return (
    <div className="mt-viewer mt-attach" role="dialog" aria-modal="true" aria-label="Tài liệu đính kèm">
      <header><b>Tài liệu đính kèm</b><button type="button" className="button" aria-label="Đóng" onClick={props.onClose}><X size={16} aria-hidden="true" /></button></header>
      <div className="mt-attach-body">
        <p className="muted">Đính kèm bản scan báo cáo đã ký, biên bản đo… (PDF hoặc ảnh). Xuất Word / Xuất PDF ngoài báo cáo luôn tự kèm các tệp dưới đây (Word: mỗi trang tài liệu là một ảnh ở cuối file; PDF: gom thành một bộ), theo đúng thứ tự.</p>
        <div className="mt-attach-actions">
          <button type="button" className="button" disabled={Boolean(busy)} onClick={() => pick(false)}><Upload size={15} aria-hidden="true" /> Chọn PDF / ảnh</button>
          <button type="button" className="button" disabled={Boolean(busy)} onClick={() => pick(true)}><Camera size={15} aria-hidden="true" /> Chụp bản scan</button>
          <DropInput accept="application/pdf,.pdf,image/*" disabled={Boolean(busy)} onFiles={(files) => void add(files)} />
        </div>
        {items === null ? <p className="muted">Đang tải…</p> : items.length === 0 ? <p className="muted">Chưa có tệp đính kèm.</p> : (
          <ol className="mt-attach-list">
            {items.map((item, index) => (
              <li key={item.id}>
                <span className={`mt-attach-kind ${item.mime === "application/pdf" ? "pdf" : "img"}`}>{item.mime === "application/pdf" ? "PDF" : "ẢNH"}</span>
                <button type="button" className="mt-attach-name" onClick={() => void open(item)} title="Mở xem">{item.name || "Tệp"}<small>{sizeText(item.sizeBytes)}{item.createdByName ? ` · ${item.createdByName}` : ""}</small></button>
                <button type="button" className="button" aria-label="Lên" disabled={index === 0} onClick={() => move(index, -1)}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" className="button" aria-label="Xuống" disabled={index === items.length - 1} onClick={() => move(index, 1)}><ArrowDown size={14} aria-hidden="true" /></button>
                {(props.manager || item.createdBy === me) && <button type="button" className="button danger" aria-label={`Xóa ${item.name}`} onClick={() => void remove(item)}><Trash2 size={14} aria-hidden="true" /></button>}
              </li>
            ))}
          </ol>
        )}
      </div>
      <div className="mt-viewer-bar">
        <span className="muted">{busy ?? `${items?.length ?? 0} tệp`}</span>
        <button type="button" className="button" disabled={Boolean(busy) || items === null} onClick={() => void word()}><FileText size={16} aria-hidden="true" /> Tải Word kèm tài liệu</button>
        <button type="button" className="button primary" disabled={Boolean(busy) || items === null} onClick={() => void bundle()}><FileStack size={16} aria-hidden="true" /> Tải bộ PDF</button>
      </div>
    </div>
  );
}

/** Mở chọn ảnh: camera = chụp ngay (điện thoại), còn lại chọn nhiều ảnh trong máy. */
function pickImages(camera: boolean): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file"; input.accept = "image/*";
    if (camera) input.setAttribute("capture", "environment"); else input.multiple = true;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}

/** Ô ẩn chỉ để nhận file kéo thả (FileDropLayer): các nút bên cạnh tự mở hộp chọn file. */
function DropInput(props: { accept: string; disabled?: boolean; onFiles: (files: File[]) => void }) {
  return <input type="file" hidden multiple accept={props.accept} disabled={props.disabled} onChange={(event) => { const files = Array.from(event.target.files ?? []); event.target.value = ""; if (files.length) props.onFiles(files); }} />;
}

/** Ô chữ tự giãn chiều cao theo nội dung (dễ gõ trên điện thoại). */
function AutoText(props: { value: string; onChange: (value: string) => void; placeholder?: string; label: string; className?: string }) {
  const ref = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    element.style.height = "auto";
    element.style.height = `${element.scrollHeight + 2}px`;
  }, [props.value]);
  return <textarea ref={ref} rows={1} aria-label={props.label} className={props.className} value={props.value} placeholder={props.placeholder} onChange={(event) => props.onChange(event.target.value)} />;
}

/** Công cụ "Báo cáo bảo trì M&E" trên trang Công cụ: chọn dự án → danh sách báo cáo → mở để nhập. */
/** Công cụ Bảo trì M&E; fixedProjectId = mở trong trang dự án loại Bảo trì (chỉ dự án đó, không có ô chọn dự án). */
export function MaintenanceReportTool(props: { fixedProjectId?: string } = {}) {
  const { fixedProjectId } = props;
  const notify = useToast();
  const [projects, setProjects] = useState<MaintenanceProject[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [reports, setReports] = useState<MaintenanceReport[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [date, setDate] = useState(() => todayVN(systemClock));
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let active = true;
    api.maintenanceProjects().then((list) => {
      if (!active) return;
      setProjects(list);
      // Chế độ demo chỉ có một dự án mẫu: mở trong trang dự án nào cũng dùng dự án mẫu đó
      if (fixedProjectId) { setProjectId(list.some((p) => p.projectId === fixedProjectId) ? fixedProjectId : list[0]?.projectId === "demo-project" ? "demo-project" : ""); return; }
      const last = window.localStorage.getItem(LAST_PROJECT);
      setProjectId(list.find((p) => p.projectId === last)?.projectId ?? list[0]?.projectId ?? "");
    }).catch((error: Error) => { if (active) { setProjects([]); notify(error.message, "error"); } });
    return () => { active = false; };
  }, [notify, fixedProjectId]);

  const [reloadKey, setReloadKey] = useState(0);
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    api.listReports(projectId).then((list) => { if (active) setReports(list); })
      .catch((error: Error) => { if (active) { setReports([]); notify(error.message, "error"); } });
    return () => { active = false; };
  }, [projectId, reloadKey, notify]);

  const project = projects?.find((p) => p.projectId === projectId) ?? null;
  // PM của dự án (và Admin): thấy, thêm, bỏ người làm bảo trì và xóa được báo cáo
  const [managerOf, setManagerOf] = useState<string | null>(null);
  const manager = Boolean(projectId) && managerOf === projectId;
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    api.canManage(projectId).then((ok) => { if (active) setManagerOf(ok ? projectId : null); }, () => undefined);
    return () => { active = false; };
  }, [projectId]);

  // Nhập báo cáo cũ từ file Word (đúng mẫu M&E): đọc bảng kiểm tra + ảnh, lập thành một báo cáo trong dự án
  const importInput = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState<string | null>(null);
  const importOld = async (file: File) => {
    if (!projectId) return;
    setImporting("Đang đọc file…");
    try {
      const parsed = await parseMaintenanceDocx(await file.arrayBuffer());
      const when = parsed.reportDate ?? date;
      if (!parsed.rowCount && !parsed.photoCount) throw new Error("Không đọc được dòng kiểm tra hay ảnh nào trong file.");
      if (!await confirmDialog(`Nhập "${file.name}"?\n• Lần ${parsed.inspectionNo ?? "?"} · ngày ${dmy(when)}${parsed.reportDate ? "" : " (file không ghi ngày, lấy ngày đang chọn)"}\n• ${parsed.rowCount} dòng kiểm tra · ${parsed.photoGroups.length} mục ảnh · ${parsed.photoCount} ảnh`)) return;
      const created = await api.createReport(projectId, when, null);
      const photoGroups: PhotoGroup[] = [];
      let done = 0;
      for (const g of parsed.photoGroups) {
        const slots: PhotoGroup["photos"] = [];
        for (const img of g.slots) {
          if (!img) { slots.push(null); continue; }
          setImporting(`Đang tải ảnh ${++done}/${parsed.photoCount}…`);
          try { slots.push(await api.uploadPhoto(created.id, new Blob([img.bytes as BlobPart], { type: `image/${img.ext}` }))); } catch { slots.push(null); }
        }
        photoGroups.push({ id: newId(), description: g.description, sourceGroupId: null, photos: slots, refPhotos: [] });
      }
      const saved = await api.saveReport(created.id, created.updatedAt, {
        inspectionNo: parsed.inspectionNo ?? created.inspectionNo, reportDate: when,
        checklist: parsed.rowCount ? parsed.checklist : created.checklist, photoGroups: photoGroups.length ? photoGroups : created.photoGroups,
      });
      if (!saved) throw new Error("Báo cáo vừa nhập bị sửa cùng lúc, mở lại để kiểm tra.");
      setReports((list) => [saved, ...(list ?? [])].sort((a, b) => b.reportDate.localeCompare(a.reportDate)));
      notify(`Đã nhập báo cáo lần ${saved.inspectionNo} ngày ${dmy(saved.reportDate)}.`, "success");
    } catch (error) { notify(`Chưa nhập được: ${(error as Error).message}`, "error"); } finally { setImporting(null); }
  };

  const create = async () => {
    if (!projectId) return;
    setBusy(true);
    try {
      const created = await api.createReport(projectId, date, reports?.[0] ?? null);
      setReports((list) => [created, ...(list ?? [])]);
      setOpenId(created.id);
    } catch (error) { notify((error as Error).message, "error"); } finally { setBusy(false); }
  };
  const remove = async (report: MaintenanceReport) => {
    if (!await confirmDialog(`Xóa báo cáo lần ${report.inspectionNo} ngày ${dmy(report.reportDate)} cùng ${report.photoGroups.reduce((n, g) => n + takenPhotos(g.photos).length, 0)} ảnh?`)) return;
    try {
      await api.deleteReport(report.id);
      await api.removePhotos(report.photoGroups.flatMap((g) => takenPhotos(g.photos).map((p) => p.path))).catch(() => undefined);
      setReports((list) => (list ?? []).filter((r) => r.id !== report.id));
    } catch (error) { notify((error as Error).message, "error"); }
  };

  const [downloading, setDownloading] = useState<string | null>(null);
  const download = async (report: MaintenanceReport) => {
    if (!project) return;
    setDownloading(report.id);
    try {
      const note = exportNote("Word", await downloadWord(report, project));
      notify(note.text, note.kind);
    } catch (error) { notify(`Chưa tải được: ${(error as Error).message}`, "error"); } finally { setDownloading(null); }
  };
  const downloadAsPdf = async (report: MaintenanceReport) => {
    if (!project) return;
    setDownloading(report.id);
    try {
      const note = exportNote("PDF", await downloadPdf(report, project));
      notify(note.text, note.kind);
    } catch (error) { notify(`Chưa tải được: ${(error as Error).message}`, "error"); } finally { setDownloading(null); }
  };

  if (openId && project) {
    return <ReportEditor id={openId} project={project} onClose={() => { setOpenId(null); setReports(null); setReloadKey((n) => n + 1); }} />;
  }
  return (
    <div className="tool-fold-content mt-tool">
      {fixedProjectId ? <p className="muted">Báo cáo bảo trì của dự án: người làm chụp ảnh, nhập kết quả trên app (Bảo trì M&amp;E), tất cả lưu ở đây. Về văn phòng / ở nhà mở trang này để xem, sửa và tải file Word.</p> : <p className="muted">Ra công trình mở trên điện thoại: nhập kết quả theo đúng danh mục kiểm tra, chụp ảnh thẳng vào từng nhóm, xem trước bản báo cáo rồi xuất Word đúng mẫu M&amp;E. Kỳ sau tự chép danh mục và kết quả kỳ trước, chỉ cần sửa chỗ khác.</p>}
      {projects === null ? <p className="muted">Đang tải dự án…</p> : fixedProjectId && !project ? <p className="muted">Bạn chưa có quyền xem báo cáo bảo trì của dự án này.</p> : projects.length === 0 ? <p className="muted">Bạn chưa thấy dự án nào. Cần là thành viên dự án (PM, chỉ huy, kỹ thuật…) để lập báo cáo bảo trì.</p> : (
        <>
          {!fixedProjectId && <div className="mt-row">
            <label className="field mt-grow"><span>Dự án</span>
              <select value={projectId} onChange={(event) => { setReports(null); setProjectId(event.target.value); window.localStorage.setItem(LAST_PROJECT, event.target.value); }}>
                {projects.map((p) => <option key={p.projectId} value={p.projectId}>{p.code} · {p.name}</option>)}
              </select>
            </label>
          </div>}
          {manager && project && <MembersBox projectId={project.projectId} />}
          {project && !project.customerName && <p className="mt-warn">Dự án chưa có tên khách hàng: dòng đầu báo cáo sẽ trống bên trái. Thêm khách hàng ở thông tin dự án.</p>}
          <div className="mt-row mt-new">
            <label className="field"><span>Ngày kiểm tra</span><input type="date" value={date} onChange={(event) => setDate(event.target.value)} /></label>
            <button type="button" className="button primary" disabled={busy || !date || reports === null} onClick={() => void create()}><Plus size={16} aria-hidden="true" /> Lập báo cáo mới</button>
            <button type="button" className="button" disabled={importing !== null || reports === null} onClick={() => importInput.current?.click()} title="Đưa báo cáo bảo trì đã làm trước đây (file Word đúng mẫu M&E) vào dự án"><Upload size={16} aria-hidden="true" /> {importing ?? "Nhập báo cáo cũ (Word)"}</button>
            <input ref={importInput} type="file" hidden disabled={importing !== null || reports === null} accept=".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document" onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void importOld(file); }} />
          </div>
          {reports === null ? <p className="muted">Đang tải báo cáo…</p> : reports.length === 0 ? <p className="muted">Chưa có báo cáo nào cho dự án này. Báo cáo đầu tiên dùng danh mục M&amp;E mẫu (HVAC, PCCC, hút khói, cấp thoát nước, điện, chiếu sáng, ổ cắm, báo cháy, âm thanh).</p> : (
            <ul className="mt-list">
              {reports.map((r) => (
                <li key={r.id}>
                  <button type="button" className="mt-open" onClick={() => setOpenId(r.id)}>
                    <b>Lần {r.inspectionNo}/{r.reportDate.slice(0, 4)} · {dmy(r.reportDate)}</b>
                    <small>{r.photoGroups.reduce((n, g) => n + takenPhotos(g.photos).length, 0)} ảnh · sửa bởi {r.updatedByName || r.createdByName || "—"}</small>
                  </button>
                  <button type="button" className="button" disabled={downloading !== null} onClick={() => void download(r)}><FileText size={15} aria-hidden="true" /> {downloading === r.id ? "Đang tạo…" : "Tải Word"}</button>
                  <button type="button" className="button" disabled={downloading !== null} onClick={() => void downloadAsPdf(r)}><FileStack size={15} aria-hidden="true" /> PDF</button>
                  {manager && <button type="button" className="button danger" aria-label="Xóa báo cáo" onClick={() => void remove(r)}><Trash2 size={15} aria-hidden="true" /></button>}
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

type Tab = "check" | "photos" | "preview";
type SaveState = "saved" | "dirty" | "saving" | "conflict" | "error";

/** Màn nhập liệu toàn màn hình: tab Kiểm tra / Ảnh / Xem trước (máy tính: xem trước luôn hiện bên phải). */
function ReportEditor(props: { id: string; project: MaintenanceProject; onClose: () => void }) {
  const notify = useToast();
  const [report, setReport] = useState<MaintenanceReport | null>(null);
  const [tab, setTab] = useState<Tab>("check");
  const [editList, setEditList] = useState(false);
  const [save, setSave] = useState<SaveState>("saved");
  const [uploading, setUploading] = useState(0);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [exporting, setExporting] = useState(false);
  const [attachOpen, setAttachOpen] = useState(false);
  const [attachCount, setAttachCount] = useState<number | null>(null);
  const [manager, setManager] = useState(false);
  const [refView, setRefView] = useState<{ groupId: string; index: number } | null>(null);
  /** Ảnh đang chờ di chuyển (đường dẫn), đến khi chọn ô trống hoặc Hủy */
  const [movingPath, setMovingPath] = useState<string | null>(null);
  const known = useRef("");
  // base = bản trên máy chủ lần đồng bộ cuối; latest = bản đang sửa trên trình duyệt (để gộp với thay đổi của người khác)
  const base = useRef<MaintenanceReport | null>(null);
  const latest = useRef<MaintenanceReport | null>(null);
  const remote = useRef(false);
  const pending = useRef<MaintenanceReport | null>(null);
  const timer = useRef<number | null>(null);
  const saving = useRef(false);

  const { id } = props;
  const projectId = props.project.projectId;
  useEffect(() => {
    let alive = true;
    void api.canManage(projectId).then((value) => { if (alive) setManager(value); }).catch(() => undefined);
    void api.listAttachments(id).then((list) => { if (alive) setAttachCount(list.length); }).catch(() => undefined);
    return () => { alive = false; };
  }, [id, projectId]);
  const closeRef = useRef(props.onClose);
  useEffect(() => { closeRef.current = props.onClose; });
  useEffect(() => {
    let active = true;
    api.getReport(id).then((value) => {
      if (!active) return;
      if (!value) { notify("Không tìm thấy báo cáo (có thể đã bị xóa).", "error"); closeRef.current(); return; }
      known.current = value.updatedAt;
      base.current = value; latest.current = value;
      pending.current = null;
      setReport(value);
      setSave("saved");
    }).catch((error: Error) => { if (active) notify(error.message, "error"); });
    return () => { active = false; };
  }, [id, notify]);


  // Ghi lên máy chủ (gộp các thay đổi liên tiếp, ghi lần lượt)
  const flush = async () => {
    if (saving.current || !pending.current) return;
    const next = pending.current;
    pending.current = null;
    saving.current = true;
    setSave("saving");
    try {
      let sent = next;
      let prior = base.current;
      let saved = await api.saveReport(sent.id, known.current, sent);
      // Người khác vừa lưu: gộp phần mình sửa vào bản của họ rồi ghi lại
      for (let attempt = 0; !saved && attempt < 3; attempt++) {
        const fresh = await api.getReport(sent.id);
        if (!fresh) { notify("Báo cáo vừa bị xóa ở máy khác.", "warning"); closeRef.current(); return; }
        sent = mergeEdits(base.current ?? fresh, sent, fresh);
        base.current = fresh; known.current = fresh.updatedAt; prior = fresh;
        saved = await api.saveReport(sent.id, known.current, sent);
      }
      if (!saved) { setSave("conflict"); return; }
      // Ảnh bị bỏ / chụp lại: chỉ xóa khỏi kho sau khi báo cáo đã lưu không còn dùng (máy chủ cũng chặn xóa ảnh còn dùng)
      if (prior) {
        const kept = new Set(saved.photoGroups.flatMap((g) => takenPhotos(g.photos).map((p) => p.path)));
        const dropped = prior.photoGroups.flatMap((g) => takenPhotos(g.photos).map((p) => p.path)).filter((path) => !kept.has(path));
        if (dropped.length) void api.removePhotos(dropped).catch(() => undefined);
      }
      const merged = mergeEdits(sent, latest.current ?? sent, saved);
      base.current = saved; known.current = saved.updatedAt; latest.current = merged;
      setReport(merged);
      // Phần sửa thêm trong lúc lưu (đã gộp với bản vừa lưu) để lượt sau ghi tiếp
      pending.current = sameData(merged, saved) ? null : merged;
      setSave(pending.current ? "dirty" : "saved");
    } catch (error) {
      pending.current = pending.current ?? next;
      setSave("error");
      notify(`Chưa lưu được: ${(error as Error).message}`, "error");
    } finally {
      saving.current = false;
      if (remote.current) { remote.current = false; void pull(); }
      if (pending.current) timer.current = window.setTimeout(() => void flush(), 800);
    }
  };
  /** Lấy bản mới nhất người khác vừa lưu, gộp với phần đang sửa (chỗ nào chỉ một bên sửa thì lấy bên đó). */
  const pull = async () => {
    const start = base.current;
    if (!start) return;
    const fresh = await api.getReport(start.id).catch(() => undefined);
    if (fresh === undefined || base.current !== start) return;
    if (!fresh) { notify("Báo cáo vừa bị xóa ở máy khác.", "warning"); closeRef.current(); return; }
    if (fresh.updatedAt === start.updatedAt) return;
    const merged = mergeEdits(start, latest.current ?? start, fresh);
    base.current = fresh; known.current = fresh.updatedAt; latest.current = merged;
    setReport(merged);
    pending.current = sameData(merged, fresh) ? null : merged;
    if (pending.current) { setSave("dirty"); if (timer.current) window.clearTimeout(timer.current); timer.current = window.setTimeout(() => void flush(), 800); } else setSave("saved");
  };
  // Cập nhật trực tiếp: ai đang mở cùng báo cáo thấy ngay thay đổi của nhau
  const pullRef = useRef(pull);
  useEffect(() => { pullRef.current = pull; });
  useEffect(() => api.watchReport(id, (updatedAt) => {
    if (updatedAt && updatedAt === known.current) return;
    if (saving.current) remote.current = true; else void pullRef.current();
  }), [id]);
  const update = (change: (current: MaintenanceReport) => MaintenanceReport) => {
    setReport((current) => {
      if (!current) return current;
      const next = change(current);
      pending.current = next;
      latest.current = next;
      return next;
    });
    setSave((state) => (state === "conflict" ? state : "dirty"));
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => void flush(), 1000);
  };
  // Rời trang khi chưa lưu xong: cảnh báo
  useEffect(() => {
    const warn = (event: BeforeUnloadEvent) => { if (pending.current || saving.current) event.preventDefault(); };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, []);
  const close = async () => {
    if (timer.current) window.clearTimeout(timer.current);
    await flush();
    props.onClose();
  };

  // Link ảnh (ký hạn 1 giờ) cho ảnh chưa có link; xin mỗi ảnh một lần, ảnh không còn trên máy chủ ghi "" (không xin lại mãi)
  const paths = useMemo(() => report?.photoGroups.flatMap((g) => [...takenPhotos(g.photos), ...g.refPhotos].map((p) => p.path)) ?? [], [report]);
  useEffect(() => {
    const missing = [...new Set(paths.filter((path) => !(path in urls)))];
    if (!missing.length) return;
    let active = true;
    api.photoUrls(missing).then((found) => { if (active) setUrls((current) => ({ ...current, ...Object.fromEntries(missing.map((path) => [path, found[path] ?? ""])) })); }).catch(() => undefined);
    return () => { active = false; };
  }, [paths, urls]);

  const setChecklist = (change: (checklist: Checklist) => Checklist) => update((current) => ({ ...current, checklist: change(current.checklist) }));
  const setGroup = (groupId: string, change: (group: ChecklistGroup) => ChecklistGroup | null) => setChecklist((checklist) => ({
    parts: checklist.parts.map((part) => ({ ...part, groups: part.groups.flatMap((g) => { if (g.id !== groupId) return [g]; const next = change(g); return next ? [next] : []; }) })),
  }));
  const setRow = (groupId: string, rowId: string, patch: Partial<ChecklistRow>) => setGroup(groupId, (g) => ({ ...g, rows: g.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) }));
  const setPhotoGroups = (change: (groups: PhotoGroup[]) => PhotoGroup[]) => update((current) => ({ ...current, photoGroups: change(current.photoGroups) }));

  /** Tải ảnh (source: true = chụp, false = mở hộp chọn, hoặc file vừa kéo thả) vào nhóm ảnh; nhóm chưa có thì tạo (khi chụp từ nhóm kiểm tra). */
  const addPhotos = async (target: { photoGroupId: string } | { fromGroup: ChecklistGroup }, source: boolean | File[], slot?: number) => {
    if (!report) return;
    const files = typeof source === "boolean" ? await pickImages(source) : source;
    if (!files.length) return;
    let groupId = "photoGroupId" in target ? target.photoGroupId : report.photoGroups.find((g) => g.sourceGroupId === target.fromGroup.id)?.id;
    if (!groupId) {
      groupId = newId();
      const created: PhotoGroup = { id: groupId, description: "fromGroup" in target ? suggestDescription(target.fromGroup) : "", sourceGroupId: "fromGroup" in target ? target.fromGroup.id : null, photos: [], refPhotos: [] };
      setPhotoGroups((groups) => [...groups, created]);
    }
    const targetId = groupId;
    setUploading((n) => n + files.length);
    for (const [index, file] of files.entries()) {
      try {
        const photos = latest.current?.photoGroups.find((g) => g.id === targetId)?.photos ?? [];
        if ((index > 0 || slot === undefined) && firstEmptySlot(photos) >= MAX_SLOTS) { notify(`Mỗi mục tối đa ${MAX_PAIRS} máy, ảnh còn lại chưa được thêm. Hãy thêm mục ảnh mới.`, "warning"); setUploading((n) => n - (files.length - index)); break; }
        const photo = await api.uploadPhoto(report.id, file);
        setUrls((current) => ({ ...current, [photo.path]: URL.createObjectURL(file) }));
        // Ô được bấm (Trước / Sau của một máy); chọn nhiều ảnh thì xếp tiếp vào các ô trống
        setPhotoGroups((groups) => groups.map((g) => (g.id === targetId ? { ...g, photos: putSlot(g.photos, index === 0 && slot !== undefined ? slot : firstEmptySlot(g.photos), photo) } : g)));
      } catch (error) { notify((error as Error).message, "error"); } finally { setUploading((n) => n - 1); }
    }
  };
  const removePhoto = (groupId: string, slot: number, path: string) => {
    setPhotoGroups((groups) => groups.map((g) => (g.id === groupId && g.photos[slot]?.path === path ? { ...g, photos: putSlot(g.photos, slot, null) } : g)));
  };
  /** Đổi ảnh Trước ↔ Sau trong một cặp. */
  const swapPair = (groupId: string, pair: number) => setPhotoGroups((groups) => groups.map((g) => {
    if (g.id !== groupId) return g;
    const a = g.photos[pair * 2] ?? null, b = g.photos[pair * 2 + 1] ?? null;
    return { ...g, photos: putSlot(putSlot(g.photos, pair * 2, b), pair * 2 + 1, a) };
  }));
  // Người khác vừa xóa ảnh đang chọn thì thôi chế độ di chuyển
  const moving = movingPath && report?.photoGroups.some((g) => g.photos.some((p) => p?.path === movingPath)) ? movingPath : null;
  const moveTo = (groupId: string, slot: number) => {
    if (!moving) return;
    setPhotoGroups((groups) => movePhoto(groups, moving, groupId, slot));
    setMovingPath(null);
  };
  const moveGroup = <T,>(list: T[], index: number, delta: number) => {
    const to = index + delta;
    if (to < 0 || to >= list.length) return list;
    const copy = [...list];
    [copy[index], copy[to]] = [copy[to]!, copy[index]!];
    return copy;
  };

  const exportWord = async () => {
    if (!report) return;
    setExporting(true);
    try {
      if (timer.current) window.clearTimeout(timer.current);
      await flush();
      const note = exportNote("Word", await downloadWord(report, props.project));
      notify(note.text, note.kind);
    } catch (error) { notify(`Chưa xuất được: ${(error as Error).message}`, "error"); } finally { setExporting(false); }
  };
  const exportPdf = async () => {
    if (!report) return;
    setExporting(true);
    try {
      if (timer.current) window.clearTimeout(timer.current);
      await flush();
      const note = exportNote("PDF", await downloadPdf(report, props.project));
      notify(note.text, note.kind);
    } catch (error) { notify(`Chưa xuất được: ${(error as Error).message}`, "error"); } finally { setExporting(false); }
  };

  if (!report) return <div className="mt-editor"><p className="muted" style={{ padding: 16 }}>Đang mở báo cáo…</p></div>;
  const photoCount = report.photoGroups.reduce((n, g) => n + takenPhotos(g.photos).length, 0);
  const saveLabel: Record<SaveState, string> = { saved: "Đã lưu", dirty: "Chưa lưu…", saving: "Đang lưu…", conflict: "Chưa gộp được", error: "Lỗi lưu" };

  return (
    <div className="mt-editor" role="dialog" aria-modal="true" aria-label="Báo cáo bảo trì">
      <header className="mt-bar">
        <button type="button" className="button" aria-label="Đóng" onClick={() => void close()}><ArrowLeft size={16} aria-hidden="true" /></button>
        <div className="mt-bar-title"><b>{props.project.code} · Lần {report.inspectionNo}/{report.reportDate.slice(0, 4)}</b><small className={`mt-save mt-save-${save}`}>{uploading ? `Đang tải ${uploading} ảnh…` : saveLabel[save]}</small></div>
        <button type="button" className="button" disabled={uploading > 0} onClick={() => setAttachOpen(true)} aria-label="Tài liệu đính kèm"><Paperclip size={16} aria-hidden="true" /> <span className="mt-hide-xs">Đính kèm</span>{attachCount ? ` (${attachCount})` : ""}</button>
        <button type="button" className="button primary" disabled={exporting || uploading > 0} onClick={() => void exportWord()}><FileText size={16} aria-hidden="true" /> {exporting ? "Đang xuất…" : "Xuất Word"}</button>
        <button type="button" className="button primary" disabled={exporting || uploading > 0} onClick={() => void exportPdf()}><FileStack size={16} aria-hidden="true" /> {exporting ? "Đang xuất…" : "Xuất PDF"}</button>
      </header>
      {attachOpen && <AttachmentsPanel report={report} project={props.project} manager={manager} onCount={setAttachCount} beforeExport={async () => { if (timer.current) window.clearTimeout(timer.current); await flush(); }} onClose={() => setAttachOpen(false)} />}
      {save === "conflict" && (
        <div className="mt-conflict">Nhiều người đang lưu cùng lúc, chưa gộp được thay đổi mới nhất của bạn. Sửa tiếp một chữ bất kỳ để thử lưu lại.</div>
      )}
      <nav className="mt-tabs" aria-label="Phần báo cáo">
        <button type="button" className={tab === "check" ? "on" : ""} onClick={() => setTab("check")}><ListChecks size={16} aria-hidden="true" /> Kiểm tra</button>
        <button type="button" className={tab === "photos" ? "on" : ""} onClick={() => setTab("photos")}><Camera size={16} aria-hidden="true" /> Ảnh ({photoCount})</button>
        <button type="button" className={`mt-tab-preview ${tab === "preview" ? "on" : ""}`} onClick={() => setTab("preview")}><Eye size={16} aria-hidden="true" /> Xem trước</button>
      </nav>
      <div className={`mt-body mt-show-${tab}`}>
        <section className="mt-input">
          {tab !== "photos" ? (
            <div className="mt-check">
              <div className="mt-row mt-meta">
                <label className="field"><span>Ngày kiểm tra</span><input type="date" value={report.reportDate} onChange={(event) => event.target.value && update((r) => ({ ...r, reportDate: event.target.value }))} /></label>
                <label className="field"><span>Lần thứ (trong năm)</span><input type="number" min={1} max={999} inputMode="numeric" value={report.inspectionNo} onChange={(event) => update((r) => ({ ...r, inspectionNo: Math.min(999, Math.max(1, Number(event.target.value) || 1)) }))} /></label>
                <label className="mt-toggle"><input type="checkbox" checked={editList} onChange={(event) => setEditList(event.target.checked)} /> <Pencil size={14} aria-hidden="true" /> Sửa danh mục</label>
              </div>
              {report.checklist.parts.map((part, partIndex) => (
                <div key={part.id} className="mt-part">
                  {editList
                    ? <input className="mt-part-title" aria-label="Tên phần" value={part.title} onChange={(event) => setChecklist((c) => ({ parts: c.parts.map((p) => (p.id === part.id ? { ...p, title: event.target.value } : p)) }))} />
                    : <h3 className="mt-part-title">{part.title}</h3>}
                  {part.groups.map((g, groupIndex) => {
                    const linked = report.photoGroups.find((pg) => pg.sourceGroupId === g.id);
                    const photos = linked ? takenPhotos(linked.photos).length : 0;
                    return (
                      <details key={g.id} className="mt-group" open>
                        <summary>
                          {editList ? <input aria-label="Tên nhóm" value={g.title} onClick={(event) => event.preventDefault()} onKeyDown={(event) => event.stopPropagation()} onChange={(event) => setGroup(g.id, (x) => ({ ...x, title: event.target.value }))} /> : <b>{g.title}</b>}
                          <span className="mt-count">{g.rows.filter((r) => r.checked).length}/{g.rows.length}</span>
                        </summary>
                        {g.rows.map((r, rowIndex) => (
                          <div key={r.id} className={`mt-item ${r.checked ? "is-checked" : ""}`}>
                            <div className="mt-item-head">
                              <button type="button" className={`mt-tick ${r.checked ? "on" : ""}`} aria-pressed={r.checked} aria-label={r.checked ? "Bỏ đánh dấu đã kiểm tra" : "Đánh dấu đã kiểm tra"} onClick={() => setRow(g.id, r.id, { checked: !r.checked })}><Check size={18} aria-hidden="true" /></button>
                              {editList ? (
                                <div className="mt-item-edit">
                                  <input aria-label="Hạng mục" placeholder="Hạng mục (để trống = gộp với dòng trên)" value={r.item} onChange={(event) => setRow(g.id, r.id, { item: event.target.value })} />
                                  <AutoText label="Công việc" placeholder="Công việc kiểm tra" value={r.work} onChange={(value) => setRow(g.id, r.id, { work: value })} />
                                </div>
                              ) : (
                                <div className="mt-item-text"><b>{r.item || <i className="muted">(tiếp dòng trên)</i>}</b><small>{r.work}</small></div>
                              )}
                              {editList && (
                                <div className="mt-item-tools">
                                  <button type="button" className="button" aria-label="Lên" disabled={rowIndex === 0} onClick={() => setGroup(g.id, (x) => ({ ...x, rows: moveGroup(x.rows, rowIndex, -1) }))}><ArrowUp size={14} aria-hidden="true" /></button>
                                  <button type="button" className="button" aria-label="Xuống" disabled={rowIndex === g.rows.length - 1} onClick={() => setGroup(g.id, (x) => ({ ...x, rows: moveGroup(x.rows, rowIndex, 1) }))}><ArrowDown size={14} aria-hidden="true" /></button>
                                  <button type="button" className="button danger" aria-label="Xóa dòng" onClick={() => setGroup(g.id, (x) => ({ ...x, rows: x.rows.filter((y) => y.id !== r.id) }))}><Trash2 size={14} aria-hidden="true" /></button>
                                </div>
                              )}
                            </div>
                            <AutoText className="mt-result" label="Kết quả" placeholder="Kết quả kiểm tra (Result)" value={r.result} onChange={(value) => setRow(g.id, r.id, { result: value })} />
                            <div className="mt-row mt-extra">
                              <AutoText label="Đề xuất" placeholder="Đề xuất (Proposal)" value={r.proposal} onChange={(value) => setRow(g.id, r.id, { proposal: value })} />
                              <AutoText label="Ghi chú" placeholder="Ghi chú (Remark), vd: Cleaned filter" value={r.remark} onChange={(value) => setRow(g.id, r.id, { remark: value })} />
                            </div>
                          </div>
                        ))}
                        <div className="mt-group-foot">
                          <button type="button" className="button" onClick={() => void addPhotos({ fromGroup: g }, true)}><Camera size={15} aria-hidden="true" /> Chụp ảnh{photos ? ` (${photos})` : ""}</button>
                          <button type="button" className="button" onClick={() => void addPhotos({ fromGroup: g }, false)}><ImagePlus size={15} aria-hidden="true" /> Chọn ảnh</button>
                          <DropInput accept="image/*" onFiles={(files) => void addPhotos({ fromGroup: g }, files)} />
                          {linked && linked.refPhotos.length > 0 && <button type="button" className="button mt-ref-btn" onClick={() => setRefView({ groupId: linked.id, index: 0 })}><History size={15} aria-hidden="true" /> Ảnh kỳ trước ({linked.refPhotos.length})</button>}
                          {editList && <>
                            <button type="button" className="button" onClick={() => setGroup(g.id, (x) => ({ ...x, rows: [...x.rows, { id: newId(), item: "", work: "Visual check of condition", checked: false, result: "", proposal: "", remark: "" }] }))}><Plus size={14} aria-hidden="true" /> Dòng</button>
                            <button type="button" className="button" aria-label="Nhóm lên" disabled={groupIndex === 0} onClick={() => setChecklist((c) => ({ parts: c.parts.map((p) => (p.id === part.id ? { ...p, groups: moveGroup(p.groups, groupIndex, -1) } : p)) }))}><ArrowUp size={14} aria-hidden="true" /></button>
                            <button type="button" className="button danger" onClick={async () => { if (await confirmDialog(`Xóa nhóm ${g.title}?`)) setGroup(g.id, () => null); }}><Trash2 size={14} aria-hidden="true" /> Nhóm</button>
                          </>}
                        </div>
                      </details>
                    );
                  })}
                  {editList && (
                    <div className="mt-row">
                      <button type="button" className="button" onClick={() => setChecklist((c) => ({ parts: c.parts.map((p) => (p.id === part.id ? { ...p, groups: [...p.groups, { id: newId(), title: "NEW SYSTEM", rows: [{ id: newId(), item: "", work: "Visual check of condition", checked: false, result: "", proposal: "", remark: "" }] }] } : p)) }))}><Plus size={14} aria-hidden="true" /> Thêm nhóm vào phần {partIndex + 1}</button>
                      <button type="button" className="button danger" onClick={async () => { if (await confirmDialog(`Xóa cả phần ${part.title}?`)) setChecklist((c) => ({ parts: c.parts.filter((p) => p.id !== part.id) })); }}><Trash2 size={14} aria-hidden="true" /> Xóa phần</button>
                    </div>
                  )}
                </div>
              ))}
              {editList && <button type="button" className="button" onClick={() => setChecklist((c) => ({ parts: [...c.parts, { id: newId(), title: `${["I", "II", "III", "IV", "V", "VI"][c.parts.length] ?? c.parts.length + 1}. NEW INSPECTION - CHECKLIST`, groups: [] }] }))}><Plus size={14} aria-hidden="true" /> Thêm phần</button>}
            </div>
          ) : (
            <div className="mt-photos">
              {moving && (
                <div className="mt-moving" role="status">
                  <span>Đang di chuyển ảnh. Chọn ô trống rồi bấm <b>Di chuyển vào đây</b>.</span>
                  <button type="button" className="button" onClick={() => setMovingPath(null)}>Hủy</button>
                </div>
              )}
              <p className="muted">Mỗi nhóm là một mục trong PHOTO REPORT. Mỗi máy một cặp ảnh: bên trái TRƯỚC (Before), bên phải SAU (After); bấm + Thêm máy để thêm cặp. Chụp trong tab Kiểm tra thì ảnh tự vào nhóm của hệ thống đó.</p>
              {report.photoGroups.map((g, index) => (
                <div key={g.id} className="mt-pgroup">
                  <div className="mt-pgroup-head">
                    <b>Mục {index + 1}</b>
                    <span className="mt-grow" />
                    <button type="button" className="button" aria-label="Mục lên" disabled={index === 0} onClick={() => setPhotoGroups((groups) => moveGroup(groups, index, -1))}><ArrowUp size={14} aria-hidden="true" /></button>
                    <button type="button" className="button" aria-label="Mục xuống" disabled={index === report.photoGroups.length - 1} onClick={() => setPhotoGroups((groups) => moveGroup(groups, index, 1))}><ArrowDown size={14} aria-hidden="true" /></button>
                    <button type="button" className="button danger" aria-label="Xóa mục ảnh" onClick={async () => {
                      if (!await confirmDialog(`Xóa mục ${index + 1} cùng ${takenPhotos(g.photos).length} ảnh?`)) return;
                      setPhotoGroups((groups) => groups.filter((x) => x.id !== g.id));
                    }}><Trash2 size={14} aria-hidden="true" /></button>
                  </div>
                  <AutoText label="Mô tả" placeholder="Mô tả (Description), vd: Visually check for HVAC system -> The system is working normally" value={g.description} onChange={(value) => setPhotoGroups((groups) => groups.map((x) => (x.id === g.id ? { ...x, description: value } : x)))} />
                  {g.refPhotos.length > 0 && <button type="button" className="button mt-ref-btn" onClick={() => setRefView({ groupId: g.id, index: 0 })}><History size={15} aria-hidden="true" /> Xem ảnh lần trước ({g.refPhotos.length})</button>}
                  {Array.from({ length: pairCount(g.photos) }, (_, pair) => (
                    <div key={pair} className="mt-pair">
                      <div className="mt-pair-head">
                        <b>Máy {pair + 1}</b>
                        <span className="mt-grow" />
                        <button type="button" className="button" aria-label={`Đổi ảnh trước, sau của máy ${pair + 1}`} onClick={() => swapPair(g.id, pair)}><ArrowLeftRight size={14} aria-hidden="true" /></button>
                        {pairCount(g.photos) > 1 && <button type="button" className="button danger" aria-label={`Bỏ máy ${pair + 1}`} onClick={async () => {
                          const gone = [g.photos[pair * 2], g.photos[pair * 2 + 1]].flatMap((p) => (p ? [p.path] : []));
                          if (gone.length && !await confirmDialog(`Bỏ máy ${pair + 1} cùng ${gone.length} ảnh?`)) return;
                          setPhotoGroups((groups) => groups.map((x) => (x.id === g.id ? { ...x, photos: removePair(x.photos, pair) } : x)));
                        }}><Trash2 size={14} aria-hidden="true" /></button>}
                      </div>
                      <div className="mt-thumbs">
                        {[0, 1].map((side) => {
                          const slot = pair * 2 + side;
                          const photo = g.photos[slot] ?? null;
                          return (
                            <figure key={side} className={photo ? (photo.path === moving ? "mt-slot-moving" : "") : "mt-slot-empty"}>
                              <span className={`mt-side mt-side-${side ? "after" : "before"}`}>{side ? "SAU · After" : "TRƯỚC · Before"}</span>
                              {photo ? <>
                                {/* eslint-disable-next-line @next/next/no-img-element */}
                                {urls[photo.path] ? <img src={urls[photo.path]} alt={`Máy ${pair + 1} ${side ? "sau" : "trước"}`} loading="lazy" decoding="async" /> : <span className="mp-loading">{urls[photo.path] === "" ? "Mất ảnh, chụp lại" : "…"}</span>}
                                <figcaption>
                                  <button type="button" aria-label="Chụp lại" onClick={() => void addPhotos({ photoGroupId: g.id }, true, slot)}><Camera size={16} aria-hidden="true" /></button>
                                  <button type="button" aria-label={photo.path === moving ? "Hủy di chuyển" : "Di chuyển ảnh"} title="Di chuyển" aria-pressed={photo.path === moving} onClick={() => setMovingPath(photo.path === moving ? null : photo.path)}><Move size={16} aria-hidden="true" /></button>
                                  <button type="button" aria-label="Xóa ảnh" onClick={() => removePhoto(g.id, slot, photo.path)}><X size={16} aria-hidden="true" /></button>
                                </figcaption>
                              </> : moving ? (
                                <div className="mt-slot-actions">
                                  <button type="button" className="button primary" onClick={() => moveTo(g.id, slot)}><Move size={15} aria-hidden="true" /> Di chuyển vào đây</button>
                                </div>
                              ) : (
                                <div className="mt-slot-actions">
                                  <button type="button" className="button primary" onClick={() => void addPhotos({ photoGroupId: g.id }, true, slot)}><Camera size={15} aria-hidden="true" /> Chụp</button>
                                  <button type="button" className="button" onClick={() => void addPhotos({ photoGroupId: g.id }, false, slot)}><ImagePlus size={15} aria-hidden="true" /> Chọn</button>
                                  <DropInput accept="image/*" onFiles={(files) => void addPhotos({ photoGroupId: g.id }, files, slot)} />
                                </div>
                              )}
                            </figure>
                          );
                        })}
                      </div>
                    </div>
                  ))}
                  <button type="button" className="button mt-add-pair" disabled={pairCount(g.photos) >= MAX_PAIRS} onClick={() => setPhotoGroups((groups) => groups.map((x) => (x.id === g.id ? { ...x, photos: addPair(x.photos) } : x)))}><Plus size={15} aria-hidden="true" /> {pairCount(g.photos) >= MAX_PAIRS ? `Đã đủ ${MAX_PAIRS} máy` : "Thêm máy (cặp Trước / Sau)"}</button>
                </div>
              ))}
              {report.photoGroups.length === 0 && <button type="button" className="button primary" onClick={() => setPhotoGroups(() => defaultPhotoGroups(report.checklist))}><Plus size={15} aria-hidden="true" /> Thêm 6 mục ảnh theo mẫu</button>}
              <button type="button" className="button" onClick={() => setPhotoGroups((groups) => [...groups, { id: newId(), description: "", sourceGroupId: null, photos: [], refPhotos: [] }])}><Plus size={15} aria-hidden="true" /> Thêm mục ảnh</button>
            </div>
          )}
        </section>
        <section className="mt-preview" aria-label="Xem trước">
          <MaintenancePreview report={report} project={props.project} urls={urls} />
        </section>
      </div>
      {refView && (() => {
        const group = report.photoGroups.find((g) => g.id === refView.groupId);
        const photo = group?.refPhotos[refView.index];
        if (!group || !photo) return null;
        const total = group.refPhotos.length;
        return (
          <div className="mt-viewer" role="dialog" aria-modal="true" aria-label="Ảnh kỳ trước">
            <header><b>Ảnh kỳ trước {refView.index + 1}/{total}</b><button type="button" className="button" aria-label="Đóng" onClick={() => setRefView(null)}><X size={16} aria-hidden="true" /></button></header>
            <div className="mt-viewer-img">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {urls[photo.path] ? <img src={urls[photo.path]} alt={`Ảnh kỳ trước ${refView.index + 1}`} /> : <span className="mp-loading">{urls[photo.path] === "" ? "Ảnh đã mất trên máy chủ, hãy chụp lại" : "Đang tải ảnh…"}</span>}
            </div>
            <p className="mt-viewer-desc">{group.description.split(/\n/)[0]}</p>
            <div className="mt-viewer-bar">
              <button type="button" className="button" aria-label="Ảnh trước" disabled={refView.index === 0} onClick={() => setRefView({ ...refView, index: refView.index - 1 })}><ChevronLeft size={18} aria-hidden="true" /></button>
              <button type="button" className="button primary" onClick={() => { setRefView(null); void addPhotos({ photoGroupId: group.id }, true); }}><Camera size={16} aria-hidden="true" /> Chụp lại góc này</button>
              <button type="button" className="button" aria-label="Ảnh sau" disabled={refView.index >= total - 1} onClick={() => setRefView({ ...refView, index: refView.index + 1 })}><ChevronRight size={18} aria-hidden="true" /></button>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
