"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Download, FolderDown, FolderOpen, FolderPlus, Link2, Link2Off, RefreshCw, X } from "lucide-react";
import { FOLDER_KINDS, monthFolderName, scanFolder, templateNames, type FolderKind, type ScannedFile } from "../../../modules/projects/monthlyFolder";
import { downloadBytes } from "../purchases/FormExport";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import type { MonthlyState, OutFile } from "./useMonthlyReport";

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const day = (time: number) => new Date(time).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
/** Trình duyệt không ghi được folder thì nén trong bộ nhớ: giới hạn tổng dung lượng. */
const ZIP_LIMIT = 300 * 1048576;

async function saveZip(name: string, items: readonly folder.WriteItem[]) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  // Excel, PowerPoint, PDF đã nén sẵn: chỉ gói lại
  for (const item of items) zip.file(`${name}/${item.name}`, await item.data(), { compression: "STORE" });
  downloadBytes(await zip.generateAsync({ type: "uint8array" }), `${name}.zip`, "application/zip");
}

/**
 * Thanh nút đầu trang Báo cáo hằng tháng (children: nút Người lập báo cáo công trình). Folder mẫu của Báo cáo tháng: tải folder mẫu (trống hoặc có dữ liệu tháng này), hoặc liên kết folder cũ trên máy,
 * nhận ra file nào thuộc phần nào rồi chép các file đã chọn thành bộ mẫu trong folder con mới. File cũ giữ nguyên.
 */
export function MonthlyFolder(props: { m: MonthlyState; setNotice: Notify; children?: ReactNode }) {
  const { m, setNotice } = props;
  const { projectId, project, month } = m;
  const [saved, setSaved] = useState<folder.FolderHandle | null>(null);
  const [linked, setLinked] = useState<{ name: string; handle: folder.FolderHandle | null; files: ScannedFile[]; open: Map<string, () => Promise<File>> } | null>(null);
  const [busy, setBusy] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const running = busy || (m.busy && m.busy !== "save" ? m.busy : "");

  useEffect(() => {
    if (!projectId || !folder.canLinkFolder()) return;
    let active = true;
    void folder.savedFolder(projectId).then((handle) => { if (active) { setSaved(handle); setLinked(null); } });
    return () => { active = false; };
  }, [projectId]);

  const run = async (label: string, work: () => Promise<void>) => {
    setBusy(label);
    try { await work(); } catch (error) { setNotice(error instanceof Error && error.message ? error.message : "Chưa làm được.", "error"); } finally { setBusy(""); }
  };
  const show = (name: string, handle: folder.FolderHandle | null, files: folder.LinkedFile[]) => {
    setLinked({ name, handle, files: scanFolder(files.map(({ path, name: file, size: bytes, modified }) => ({ path, name: file, size: bytes, modified }))), open: new Map(files.map((file) => [file.path, file.open])) });
  };
  const read = (handle: folder.FolderHandle) => run("Đang đọc folder…", async () => {
    if (!(await folder.allow(handle, "read"))) throw new Error("Chưa cho phép đọc folder.");
    show(handle.name, handle, await folder.listFolder(handle));
  });
  const link = async () => {
    if (!folder.canLinkFolder()) { input.current?.click(); return; }
    await run("Đang chọn folder…", async () => {
      const handle = await folder.pickFolder();
      if (!handle) return;
      show(handle.name, handle, await folder.listFolder(handle));
      setSaved(handle);
      await folder.rememberFolder(projectId, handle);
    });
  };
  const unlink = () => { void folder.forgetFolder(projectId); setSaved(null); setLinked(null); };

  const asItems = (files: readonly OutFile[]): folder.WriteItem[] => files.map((file) => ({ name: file.name, data: async () => new Blob([file.bytes as BlobPart], { type: file.type }) }));
  const downloadFolder = (blank: boolean) => run("Đang chuẩn bị…", async () => {
    const files = await m.monthFiles(blank);
    await saveZip(blank ? `${folder.TEMPLATE_FOLDER} - ${project!.code}`.replace(/[\\/:*?"<>|]+/g, "-") : monthFolderName(month, project!.code), asItems(files));
    setNotice(blank ? `Đã tải folder mẫu (${files.length} file).` : `Đã tải folder báo cáo tháng (${files.length} file).`, "success");
  });
  const saveMonth = (handle: folder.FolderHandle) => run("Đang chuẩn bị…", async () => {
    // Xin quyền ghi ngay khi vừa bấm; dựng file xong mới hỏi thì trình duyệt không cho
    if (!(await folder.allow(handle, "readwrite"))) throw new Error("Chưa cho phép ghi vào folder.");
    const files = await m.monthFiles(false);
    const name = await folder.writeNewFolder(handle, monthFolderName(month, project!.code), asItems(files), setBusy);
    setNotice(`Đã lưu ${files.length} file vào "${handle.name}/${name}".`, "success");
  });

  const picked = linked?.files.filter((file) => file.picked) ?? [];
  const makeTemplate = () => run("Đang tạo bộ mẫu…", async () => {
    if (!linked) return;
    const names = templateNames(picked);
    const items = picked.map((file, index) => ({ name: names[index]!, data: linked.open.get(file.path)! }));
    if (linked.handle) {
      const name = await folder.writeNewFolder(linked.handle, folder.TEMPLATE_FOLDER, items, setBusy);
      setNotice(`Đã tạo "${linked.handle.name}/${name}" (${items.length} file). Các file cũ giữ nguyên.`, "success");
      return;
    }
    const total = picked.reduce((sum, file) => sum + file.size, 0);
    if (total > ZIP_LIMIT) throw new Error(`Các file đã chọn nặng ${size(total)}, trình duyệt này không nén nổi. Bỏ chọn file lớn, hoặc dùng Chrome / Edge trên máy tính.`);
    await saveZip(folder.TEMPLATE_FOLDER, items);
    setNotice(`Đã tải bộ mẫu (${items.length} file).`, "success");
  });
  const patch = (path: string, value: Partial<ScannedFile>) => setLinked((current) => current && { ...current, files: current.files.map((file) => (file.path === path ? { ...file, ...value } : file)) });

  const linkLabel = saved ? `Mở folder ${saved.name}` : "Liên kết folder có sẵn";
  return (
    <>
      <div className="pj-toolbar mf-bar">
        <button type="button" className="button" disabled={Boolean(running) || !m.ready} title="PowerPoint và các file Excel trống theo đúng mẫu" onClick={() => void downloadFolder(true)}><FolderDown size={16} aria-hidden="true" /> Tải folder mẫu trống</button>
        <button type="button" className="button" disabled={Boolean(running) || !m.report} title={m.report ? "PowerPoint và các file Excel có dữ liệu của tháng đang chọn" : "Chưa lập báo cáo tháng này"} onClick={() => void downloadFolder(false)}><Download size={16} aria-hidden="true" /> Tải folder tháng này</button>
        <button type="button" className="button mf-link" disabled={Boolean(running)} title={linkLabel} onClick={() => void (saved ? read(saved) : link())}>{saved ? <FolderOpen size={16} aria-hidden="true" /> : <Link2 size={16} aria-hidden="true" />} <span>{linkLabel}</span></button>
        {props.children}
        {running && <span className="muted" role="status">{running}</span>}
      </div>
      <input ref={(element) => { input.current = element; element?.setAttribute("webkitdirectory", ""); }} type="file" multiple hidden onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        if (files.length) show(files[0]!.webkitRelativePath.split("/")[0] || "Folder đã chọn", null, folder.listPicked(files));
      }} />

      {linked && <section className="panel pj-section">
        <div className="pj-section-head">
          <h2 className="mf-name"><FolderOpen className="ico" size={18} aria-hidden="true" /> {linked.name}</h2>
          <button type="button" className="button icon-button" aria-label="Đóng danh sách folder" onClick={() => setLinked(null)}><X size={16} aria-hidden="true" /></button>
        </div>
        <div className="mr-body">
        <div className="button-row">
          {saved && <button type="button" className="button" disabled={Boolean(running) || !m.report} onClick={() => void saveMonth(saved)}><FolderPlus size={15} aria-hidden="true" /> Lưu báo cáo tháng này vào folder</button>}
          {saved && <button type="button" className="button" disabled={Boolean(running)} onClick={() => void read(saved)}><RefreshCw size={15} aria-hidden="true" /> Đọc lại</button>}
          <button type="button" className="button" disabled={Boolean(running)} onClick={() => void link()}><Link2 size={15} aria-hidden="true" /> Liên kết folder khác</button>
          {saved && <button type="button" className="button" disabled={Boolean(running)} onClick={unlink}><Link2Off size={15} aria-hidden="true" /> Bỏ liên kết</button>}
        </div>

        {!linked.files.length ? <p className="muted">Folder không có file nào.</p> : <>
          <div className="table-scroll"><table className="pj-table mf-table">
            <thead><tr><th>Chọn</th><th>File</th><th>Dùng cho phần</th><th className="pj-num">Dung lượng</th><th>Sửa lần cuối</th></tr></thead>
            <tbody>{linked.files.map((file) => (
              <tr key={file.path} className={file.kind ? "" : "is-other"}>
                <td><input type="checkbox" aria-label={`Đưa ${file.name} vào bộ mẫu`} checked={file.picked} onChange={(event) => patch(file.path, { picked: event.target.checked })} /></td>
                <td>{file.path}</td>
                <td><select aria-label={`Phần báo cáo của ${file.name}`} value={file.kind ?? ""} onChange={(event) => patch(file.path, { kind: (event.target.value || null) as FolderKind | null })}>
                  <option value="">Không liên quan</option>
                  {FOLDER_KINDS.map((kind) => <option key={kind.key} value={kind.key}>{kind.section} · {kind.label}</option>)}
                </select></td>
                <td className="pj-num">{size(file.size)}</td>
                <td>{day(file.modified)}</td>
              </tr>
            ))}</tbody>
          </table></div>
          <div className="button-row">
            <button type="button" className="button primary" disabled={Boolean(running) || !picked.length} onClick={() => void makeTemplate()}><FolderPlus size={15} aria-hidden="true" /> {linked.handle ? "Tạo bộ mẫu trong folder" : "Tải bộ mẫu (.zip)"} ({picked.length} file)</button>
            <small className="muted">Chỉ chép ra folder con mới. File cũ không bị sửa hay xóa.</small>
          </div>
        </>}
        </div>
      </section>}
    </>
  );
}
