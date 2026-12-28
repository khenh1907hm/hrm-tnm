"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, ChevronUp, Download, FolderDown, FolderPlus, FolderSync, Link2, Link2Off } from "lucide-react";
import { FOLDER_KINDS, isMonthFolder, monthFolderName, scanFolder, templateNames, type FolderKind, type ScannedFile } from "../../../modules/projects/monthlyFolder";
import { MANIFEST } from "../../../modules/projects/folderSet";
import { downloadBytes } from "../purchases/FormExport";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import { CopyDialog, hasOldSet, KIND_LABEL, kindOfName, monthFolder, parentFiles, scanSet, SyncDialog, type ParentFile, type SyncScan } from "./FolderSync";
import { monthLabel, type MonthlyState, type OutFile } from "./useMonthlyReport";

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
 * Folder của Báo cáo tháng, đầu trang. Người dùng liên kết folder cha; mỗi tháng một folder con "Month Report T12 - Mã dự án" chứa bộ file của tháng đó. Chưa liên kết: liên kết folder trên máy, hoặc tải folder mẫu trống. Đã liên kết: khung xanh
 * với tên folder, xem file (nhận ra file nào thuộc phần nào, chép thành bộ mẫu trong folder con mới), cập nhật bộ file dùng chung, bỏ liên kết.
 * Muốn đổi folder thì bỏ liên kết trước. File cũ giữ nguyên.
 */
export function MonthlyFolder(props: { m: MonthlyState; setNotice: Notify }) {
  const { m, setNotice } = props;
  const { projectId, project, month } = m;
  const [saved, setSaved] = useState<folder.FolderHandle | null>(null);
  const [listed, setLinked] = useState<{ /** Tháng lúc xem; null: danh sách không theo tháng. */ month: string | null; name: string; handle: folder.FolderHandle | null; files: ScannedFile[]; open: Map<string, () => Promise<File>> } | null>(null);
  const [busy, setBusy] = useState("");
  // Đổi tháng là đổi folder con nên danh sách đang mở không còn đúng
  const linked = listed && (listed.month === null || listed.month === month) ? listed : null;
  const [scan, setScan] = useState<{ data: SyncScan; handle: folder.FolderHandle } | null>(null);
  /** File ở folder cha đang chờ người dùng đồng ý chép vào folder của tháng. */
  const [offer, setOffer] = useState<{ root: folder.FolderHandle; own: folder.FolderHandle; month: string; files: ParentFile[] } | null>(null);
  // Lưu xong phải dựng file bằng dữ liệu mới nhất, không phải dữ liệu lúc bấm nút
  const current = useRef(m);
  useEffect(() => { current.current = m; });
  const latest = () => current.current;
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
    setLinked({ month: handle ? month : null, name, handle, files: scanFolder(files.map(({ path, name: file, size: bytes, modified }) => ({ path, name: file, size: bytes, modified }))), open: new Map(files.map((file) => [file.path, file.open])) });
  };
  /** File trong folder của tháng đang chọn; tháng chưa có file thì xem cả folder đã liên kết. */
  const view = async (root: folder.FolderHandle) => {
    const own = await monthFolder(root, month, project!, false), files = own ? await folder.listFolder(own) : [];
    if (own && files.length) show(own.name, own, files); else show(root.name, root, await folder.listFolder(root));
  };
  const read = (handle: folder.FolderHandle) => run("Đang đọc folder…", async () => {
    if (!(await folder.allow(handle, "read"))) throw new Error("Chưa cho phép đọc folder.");
    await view(handle);
  });
  const link = async () => {
    if (!folder.canLinkFolder()) { input.current?.click(); return; }
    await run("Đang chọn folder…", async () => {
      const handle = await folder.pickFolder(m.canEdit ? "readwrite" : "read");
      if (!handle) return;
      if (isMonthFolder(handle.name)) throw new Error(`"${handle.name}" là folder của một tháng. Chọn folder chứa nó, web tự tạo folder từng tháng bên trong.`);
      const made = m.canEdit ? await monthFolder(handle, month, project!, true) : null;
      setSaved(handle);
      await folder.rememberFolder(projectId, handle);
      await view(handle);
      setNotice(`Đã liên kết folder "${handle.name}".${made ? ` Folder tháng này: "${made.name}".` : ""}`, "success");
      const files = made ? await parentFiles(handle, made, month, project!) : [];
      if (made && files.length) setOffer({ root: handle, own: made, month, files });
    });
  };
  const unlink = () => { void folder.forgetFolder(projectId); setSaved(null); setLinked(null); setScan(null); setOffer(null); };
  const compare = async (root: folder.FolderHandle, own: folder.FolderHandle) => {
    const data = await scanSet(own, latest());
    if (!data.from && !data.known.length && await hasOldSet(root)) data.notes.push(`Bộ file cũ nằm ngay trong "${root.name}" được giữ nguyên, nhưng từ nay web chỉ đọc folder của từng tháng. File nào đã sửa mà chưa cập nhật lên web thì chép vào "${own.name}" rồi bấm Cập nhật folder lại.`);
    setScan({ data, handle: own });
  };
  /** Trả lời hộp hỏi chép file: chép các file đã chọn (hoặc không) rồi so folder với web. */
  const answer = (names: string[]) => run(names.length ? "Đang chép file…" : "Đang quét folder…", async () => {
    if (!offer) return;
    await folder.copyFiles(offer.root, offer.own, names);
    setOffer(null);
    setLinked(null);
    if (names.length) setNotice(`Đã chép ${names.length} file vào "${offer.own.name}". File gốc giữ nguyên.`, "success");
    if (latest().ready) await compare(offer.root, offer.own);
  });
  /** Quét cả folder rồi mở popup các chỗ khác; bấm Cập nhật trong popup mới ghi. */
  const update = (handle: folder.FolderHandle) => run("Đang quét folder…", async () => {
    // Xin quyền ngay khi vừa bấm; dựng file xong mới hỏi thì trình duyệt không cho
    if (!(await folder.allow(handle, "readwrite"))) throw new Error("Chưa cho phép đọc, ghi folder.");
    setScan(null);
    setLinked(null);
    const own = (await monthFolder(handle, month, project!, true))!;
    const files = await parentFiles(handle, own, month, project!);
    if (files.length) setOffer({ root: handle, own, month, files }); else await compare(handle, own);
  });
  /** Đổi file dùng cho một phần: quét lại theo lựa chọn đó. */
  const choose = (handle: folder.FolderHandle, choices: Record<string, string>) => run("Đang đọc file…", async () => {
    setScan({ data: await scanSet(handle, latest(), choices), handle });
  });

  const downloadTemplate = () => run("Đang chuẩn bị…", async () => {
    const files = await m.monthFiles(true);
    await saveZip(`${folder.TEMPLATE_FOLDER} - ${project!.code}`.replace(/[\\/:*?"<>|]+/g, "-"), asItems(files));
    setNotice(`Đã tải folder mẫu (${files.length} file).`, "success");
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

  // Folder đã có bộ file của web: mỗi phần một dòng, file khác gom xuống dưới
  const own = linked?.handle ? linked.files.flatMap((file) => { const kind = file.path.includes("/") ? null : kindOfName(file.name); return kind ? [{ file, kind }] : []; }) : [];
  const order = Object.keys(KIND_LABEL);
  own.sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind) || a.file.name.localeCompare(b.file.name));
  const rest = linked?.files.filter((file) => file.name !== MANIFEST && !file.name.startsWith("~$") && !own.some((item) => item.file === file)) ?? [];
  const linkedName = saved?.name ?? linked?.name ?? "";
  return (
    <>
      {linkedName ? <div className="mf-bar mf-linked">
        <span className="mf-status"><CheckCircle2 size={18} aria-hidden="true" /> <span>Đã liên kết folder: <b>{linkedName}</b>{saved && <small>Mỗi tháng một folder riêng bên trong. Đang chọn tháng {monthLabel(month)}{project ? `: ${monthFolderName(month, project)}` : ""}.</small>}</span></span>
        {running && <span role="status">{running}</span>}
        <span className="button-row">
          {saved && <button type="button" className="button" disabled={Boolean(running) || !project} aria-expanded={Boolean(linked)} onClick={() => { if (linked) setLinked(null); else void read(saved); }}>{linked ? <ChevronUp size={15} aria-hidden="true" /> : <ChevronDown size={15} aria-hidden="true" />} {linked ? "Ẩn file" : "Xem file"}</button>}
          {saved && m.canEdit && <button type="button" className="button" disabled={Boolean(running) || Boolean(m.busy) || !m.ready} title="Tạo folder của tháng đang chọn nếu chưa có, xem các chỗ khác giữa folder và web rồi mới cập nhật" onClick={() => void update(saved)}><FolderSync size={15} aria-hidden="true" /> Cập nhật folder</button>}
          <button type="button" className="button" disabled={Boolean(running)} onClick={unlink}><Link2Off size={15} aria-hidden="true" /> Bỏ liên kết</button>
        </span>
      </div> : <div className="mf-bar">
        <button type="button" className="button" disabled={Boolean(running) || !project} onClick={() => void link()}><Link2 size={16} aria-hidden="true" /> Liên kết folder có sẵn</button>
        <button type="button" className="button" disabled={Boolean(running) || !m.ready} title="PowerPoint và các file Excel trống theo đúng mẫu" onClick={() => void downloadTemplate()}><FolderDown size={16} aria-hidden="true" /> Tải folder mẫu trống</button>
        {running && <span className="muted" role="status">{running}</span>}
      </div>}
      <input ref={(element) => { input.current = element; element?.setAttribute("webkitdirectory", ""); }} type="file" multiple hidden onChange={(event) => {
        const files = Array.from(event.target.files ?? []);
        event.target.value = "";
        if (files.length) show(files[0]!.webkitRelativePath.split("/")[0] || "Folder đã chọn", null, folder.listPicked(files));
      }} />

      {saved && offer && offer.month === month && <CopyDialog key={offer.own.name} files={offer.files} root={offer.root.name} own={offer.own.name} month={month} running={running || m.busy} onCopy={(names) => void answer(names)} onSkip={() => void answer([])} onClose={() => setOffer(null)} />}
      {saved && scan && scan.data.month === month && <SyncDialog scan={scan.data} handle={scan.handle} latest={latest} running={running || m.busy} setBusy={setBusy} run={run} setNotice={setNotice} onChoose={(choices) => void choose(scan.handle, choices)} onClose={() => setScan(null)} />}

      {linked && <section className="panel pj-section">
        <div className="mr-body">
        {!linked.files.length ? <p className="muted">Folder không có file nào.</p> : own.length > 0 ? <>
          <div className="table-scroll"><table className="pj-table mf-table">
            <thead><tr><th>Phần</th><th>File</th><th className="pj-num">Dung lượng</th><th>Sửa lần cuối</th></tr></thead>
            <tbody>{own.map(({ file, kind }) => <tr key={file.path}><td>{KIND_LABEL[kind]}</td><td>{file.name}</td><td className="pj-num">{size(file.size)}</td><td>{day(file.modified)}</td></tr>)}</tbody>
          </table></div>
          {rest.length > 0 && <details className="mf-known"><summary>File khác trong folder ({rest.length})</summary><p className="muted">Bấm Cập nhật folder để web lấy số liệu từ các file này rồi cất vào folder con &quot;{folder.ARCHIVE_FOLDER}&quot;.</p><ul>{rest.map((file) => <li key={file.path}>{file.path}</li>)}</ul></details>}
        </> : <>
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
