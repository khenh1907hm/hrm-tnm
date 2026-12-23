"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Download, FileUp, FolderDown, FolderPlus, Link2, Link2Off } from "lucide-react";
import { FOLDER_KINDS, monthFolderName, scanFolder, templateNames, type FolderKind, type ScannedFile } from "../../../modules/projects/monthlyFolder";
import { downloadBytes } from "../purchases/FormExport";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import { openShared, SharedPanel, type SharedCompare } from "./SharedExcel";
import type { MonthlyState, OutFile } from "./useMonthlyReport";

const size = (bytes: number) => (bytes >= 1048576 ? `${(bytes / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`);
const day = (time: number) => new Date(time).toLocaleDateString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh" });
/** Trình duyệt không ghi được folder thì nén trong bộ nhớ: giới hạn tổng dung lượng. */
const ZIP_LIMIT = 300 * 1048576;

const asItems = (files: readonly OutFile[]): folder.WriteItem[] => files.map((file) => ({ name: file.name, data: async () => new Blob([file.bytes as BlobPart], { type: file.type }) }));

async function saveZip(name: string, items: readonly folder.WriteItem[]) {
  const { default: JSZip } = await import("jszip");
  const zip = new JSZip();
  // Excel, PowerPoint, PDF đã nén sẵn: chỉ gói lại
  for (const item of items) zip.file(`${name}/${item.name}`, await item.data(), { compression: "STORE" });
  downloadBytes(await zip.generateAsync({ type: "uint8array" }), `${name}.zip`, "application/zip");
}

/** Cuối trang: tải folder báo cáo của tháng đang chọn (.zip). */
export function MonthFolderDownload(props: { m: MonthlyState; setNotice: Notify }) {
  const { m, setNotice } = props;
  const [busy, setBusy] = useState(false);
  const running = busy || Boolean(m.busy);
  const download = async () => {
    setBusy(true);
    try {
      const files = await m.monthFiles(false);
      await saveZip(monthFolderName(m.month, m.project!), asItems(files));
      setNotice(`Đã tải folder báo cáo tháng (${files.length} file).`, "success");
    } catch (error) { setNotice(error instanceof Error && error.message ? error.message : "Chưa làm được.", "error"); } finally { setBusy(false); }
  };
  return (
    <div className="mf-bar mf-bottom">
      <button type="button" className="button" disabled={running || !m.report} title={m.report ? "PowerPoint và các file Excel có dữ liệu của tháng đang chọn" : "Chưa lập báo cáo tháng này"} onClick={() => void download()}><Download size={16} aria-hidden="true" /> {busy ? "Đang chuẩn bị…" : "Tải folder tháng này"}</button>
    </div>
  );
}

/**
 * Folder của Báo cáo tháng, đầu trang. Chưa liên kết: liên kết folder trên máy, hoặc tải folder mẫu trống. Đã liên kết: khung xanh
 * với tên folder, xem file (nhận ra file nào thuộc phần nào, chép thành bộ mẫu trong folder con mới), lưu báo cáo tháng, bỏ liên kết.
 * Muốn đổi folder thì bỏ liên kết trước. File cũ giữ nguyên.
 */
export function MonthlyFolder(props: { m: MonthlyState; setNotice: Notify }) {
  const { m, setNotice } = props;
  const { projectId, project, month } = m;
  const [saved, setSaved] = useState<folder.FolderHandle | null>(null);
  const [linked, setLinked] = useState<{ name: string; handle: folder.FolderHandle | null; files: ScannedFile[]; open: Map<string, () => Promise<File>> } | null>(null);
  const [busy, setBusy] = useState("");
  const [compare, setCompare] = useState<SharedCompare | null>(null);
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
      setNotice(`Đã liên kết folder "${handle.name}".`, "success");
    });
  };
  const unlink = () => { void folder.forgetFolder(projectId); setSaved(null); setLinked(null); setCompare(null); };
  const readShared = (handle: folder.FolderHandle) => run("Đang đọc file Excel…", async () => { setCompare(null); setCompare(await openShared(handle, m, setNotice)); });

  const downloadTemplate = () => run("Đang chuẩn bị…", async () => {
    const files = await m.monthFiles(true);
    await saveZip(`${folder.TEMPLATE_FOLDER} - ${project!.code}`.replace(/[\\/:*?"<>|]+/g, "-"), asItems(files));
    setNotice(`Đã tải folder mẫu (${files.length} file).`, "success");
  });
  const saveMonth = (handle: folder.FolderHandle) => run("Đang chuẩn bị…", async () => {
    // Xin quyền ghi ngay khi vừa bấm; dựng file xong mới hỏi thì trình duyệt không cho
    if (!(await folder.allow(handle, "readwrite"))) throw new Error("Chưa cho phép ghi vào folder.");
    const files = await m.monthFiles(false);
    const name = await folder.writeNewFolder(handle, monthFolderName(month, project!), asItems(files), setBusy);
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

  const linkedName = saved?.name ?? linked?.name ?? "";
  return (
    <>
      {linkedName ? <div className="mf-bar mf-linked">
        <span className="mf-status"><CheckCircle2 size={18} aria-hidden="true" /> <span>Đã liên kết folder: <b>{linkedName}</b>{saved && project && <small>Báo cáo tháng lưu vào folder con: {monthFolderName(month, project)}</small>}</span></span>
        {running && <span role="status">{running}</span>}
        <span className="button-row">
          {saved && <button type="button" className="button" disabled={Boolean(running)} aria-expanded={Boolean(linked)} onClick={() => { if (linked) setLinked(null); else void read(saved); }}>{linked ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />} {linked ? "Ẩn file" : "Xem file"}</button>}
          {saved && m.canEdit && <button type="button" className="button" disabled={Boolean(running) || Boolean(m.busy)} title="Một file Excel dùng cho mọi tháng, nằm trong folder. Chưa có thì bấm để tạo; đã sửa thì bấm để đưa lên web" onClick={() => void readShared(saved)}><FileUp size={15} aria-hidden="true" /> Cập nhật từ Excel</button>}
          {saved && <button type="button" className="button" disabled={Boolean(running) || !m.report} title={m.report ? "Tạo folder con mới, không ghi đè file cũ" : "Chưa lập báo cáo tháng này"} onClick={() => void saveMonth(saved)}><FolderPlus size={15} aria-hidden="true" /> Lưu báo cáo tháng này vào folder</button>}
          <button type="button" className="button" disabled={Boolean(running)} onClick={unlink}><Link2Off size={15} aria-hidden="true" /> Bỏ liên kết</button>
        </span>
      </div> : <div className="mf-bar">
        <button type="button" className="button" disabled={Boolean(running)} onClick={() => void link()}><Link2 size={16} aria-hidden="true" /> Liên kết folder có sẵn</button>
        <button type="button" className="button" disabled={Boolean(running) || !m.ready} title="PowerPoint và các file Excel trống theo đúng mẫu" onClick={() => void downloadTemplate()}><FolderDown size={16} aria-hidden="true" /> Tải folder mẫu trống</button>
        {running && <span className="muted" role="status">{running}</span>}
      </div>}
      <input ref={(element) => { input.current = element; element?.setAttribute("webkitdirectory", ""); }} type="file" multiple hidden onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        if (files.length) show(files[0]!.webkitRelativePath.split("/")[0] || "Folder đã chọn", null, folder.listPicked(files));
      }} />

      {saved && compare && compare.month === month && <SharedPanel compare={compare} handle={saved} m={m} busy={Boolean(running) || Boolean(m.busy)} run={run} setNotice={setNotice} onClose={() => setCompare(null)} />}

      {linked && <section className="panel pj-section">
        <div className="mr-body">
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
