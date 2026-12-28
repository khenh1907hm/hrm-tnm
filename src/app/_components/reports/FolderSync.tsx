"use client";
import { useEffect, useState } from "react";
import { ChevronRight, FolderSync as SyncIcon } from "lucide-react";
import {
  FILE_SECTIONS, MANIFEST, NO_FILE, SECTION_LABEL, SET_FILES, align, cellsOf, checkCells, choosePart, checkFrom, checkOf, fromCells, inspectionCells, inspectionFrom, inspectionOf, linesOf, lockedLines, mapPhotos, moveTo, parseManifest, peopleOf, pickCells, sameProject, trainingCells,
  trainingFrom, trainingOf, type Cell, type KnownPhoto, type Manifest, type SetCheck, type SetData, type SetEntry, type SetInspection, type SetKind, type SetSection, type SetTraining, type Side, type SyncLine,
} from "../../../modules/projects/folderSet";
import { fitsMonth, isMonthFolder, monthFolderName } from "../../../modules/projects/monthlyFolder";
import type { ImportedPhoto, LoadedImage } from "../../../modules/projects/toolCheck";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import { monthLabel, type MonthlyState, type SetTake } from "./useMonthlyReport";

type Target = { type: "set"; section: SetSection } | { type: "check"; date: string } | { type: "training"; id?: string | undefined } | { type: "inspection" };
/** Một phần của một file có chỗ khác với web. */
type Group = { id: string; name: string; label: string; lines: SyncLine[]; web: Cell[]; file: Cell[]; target: Target;
  /** File tự đặt tên, lần đầu đọc: mục web có mà file không có thì mặc định giữ của web. */
  careful: boolean;
  /** Bộ file của tháng khác, web chưa từng ghi: mặc định không lấy, người dùng bấm mới lấy. */
  far: boolean };
/** File đã sửa mà web không lấy được: giữ file đó hoặc ghi đè. */
type Issue = { name: string; text: string };
/** Một file Excel web nhận ra. own: file web tạo và ghi lại; còn lại chỉ đọc. used = null: chưa chọn. */
type Known = { name: string; label: string; own: boolean; used: boolean | null; text: string };
/** Phần có từ hai file trở lên. */
type Part = { key: string; label: string; files: { name: string; own: boolean; info?: string }[]; use: string | null };
/** from: tháng của bộ file đang có trong folder ("" = chưa có). edited: ô đã sửa theo từng file. */
export type SyncScan = { month: string; from: string; groups: Group[]; issues: Issue[]; notes: string[]; edited: Record<string, string>; others: string[]; images: Map<string, ImportedPhoto>;
  known: Known[]; parts: Part[];
  /** File tự đặt tên bị bỏ qua vì là của tháng khác: tháng cần chọn để lấy, số file. */
  elsewhere: { month: string; count: number } | null;
  /** File tự đặt tên cất được vào "File cu" sau khi cập nhật (file của tháng khác thì để nguyên cho người dùng chuyển đi). */
  tidy: { name: string; hash: string }[];
  /** File của bộ mà web không còn bản nhớ, không biết đã sửa tay chưa: cất bản đang có rồi mới ghi bản mới. */
  backup: string[];
  /** File trong "File cu" được đọc ở lần này. */
  archived: string[];
  /** Phiếu BGĐ mà bản cũ của web đã đánh dấu "xong" dù chưa đọc: bỏ dấu đó. */
  undone: string[]; choices: Record<string, string>; read: Record<string, SetEntry>; chosen: NonNullable<Manifest["parts"]> };

const KINDS = Object.keys(SET_FILES) as SetKind[];
export const KIND_LABEL: Record<SetKind, string> = { deck: "Báo cáo PowerPoint", manpower: "Manpower Chart", manpowerNext: "Manpower Chart tháng sau", equipment: "Xe nâng, giàn giáo", battery: "Thiết bị pin", content: "Kế hoạch, IWP, ghi chú", tools: "Tool check", training: "Huấn luyện", inspection: "Ban Giám đốc kiểm tra" };
/** File lớn hơn thì không mở thử (trình duyệt dễ đứng). */
const DETECT_LIMIT = 80 * 1048576;
const EMPTY_INSPECTION: SetInspection = { date: "", reporter: "", attention: "", cc: "", items: [] };
const EMPTY_TRAINING: SetTraining = { date: "", topic: "", presenter: "", timeFrom: "", timeTo: "", agenda: "", subjects: [], photos: [], captions: [], people: [] };
const numbered = (kind: SetKind, index: number) => (index ? SET_FILES[kind].replace(/(\.[^.]+)$/, ` (${index + 1})$1`) : SET_FILES[kind]);
/** File thuộc bộ: đúng tên cố định, có thể kèm (2), (3). File khác trong folder không động tới. */
export const kindOfName = (name: string) => KINDS.find((kind) => { const [, base, ext] = /^(.*)(\.[^.]+)$/.exec(SET_FILES[kind])!; return name.toLowerCase().endsWith(ext!) && new RegExp(`^${base!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\(\\d+\\))?$`, "i").test(name.slice(0, -ext!.length)); }) ?? null;
const hashOf = async (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))].map((value) => value.toString(16).padStart(2, "0")).join("");
const message = (error: unknown) => (error instanceof Error && error.message ? error.message : "Không đọc được file.");
const readManifest = async (handle: folder.FolderHandle) => { const bytes = await folder.readOwnFile(handle, MANIFEST); return parseManifest(bytes && new TextDecoder().decode(bytes)); };
const mime = (extension: string) => `image/${extension.toLowerCase() === "jpg" ? "jpeg" : extension.toLowerCase()}`;

const LOOK = 32, LOOK_MAX = 40, LOOK_MEAN = 10.5;
/** Dấu hình ảnh (ảnh xám 32 × 32): Excel có thể nén lại ảnh khi lưu nên mã file đổi mà hình vẫn vậy. */
async function lookOf(buffer: ArrayBuffer, type: string): Promise<string> {
  const bitmap = await createImageBitmap(new Blob([buffer], { type }));
  const canvas = document.createElement("canvas");
  // Vẽ ở cỡ lớn rồi tự lấy trung bình từng ô, để ảnh to nhỏ khác nhau vẫn ra cùng kết quả
  const step = 8, size = LOOK * step;
  canvas.width = size; canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.imageSmoothingQuality = "high";
  context.fillStyle = "#fff"; context.fillRect(0, 0, size, size);
  context.drawImage(bitmap, 0, 0, size, size);
  const shape = (bitmap.width / bitmap.height).toFixed(3);
  bitmap.close();
  const { data } = context.getImageData(0, 0, size, size);
  const sum = new Float64Array(LOOK * LOOK);
  for (let y = 0; y < size; y += 1) for (let x = 0; x < size; x += 1) { const at = (y * size + x) * 4; sum[Math.floor(y / step) * LOOK + Math.floor(x / step)]! += data[at]! * 0.3 + data[at + 1]! * 0.59 + data[at + 2]! * 0.11; }
  return `${shape}|${btoa(String.fromCharCode(...Array.from(sum, (value) => Math.round(value / (step * step)))))}`;
}
/** Cùng một hình: cùng tỉ lệ, không ô nào lệch sáng tối nhiều. Đo trên ảnh báo cáo thật: cùng ảnh bị nén lệch tối đa 37, hai trang giấy gần giống nhau lệch từ 71. */
function sameLook(a: string, b: string): boolean {
  const parse = (value: string) => { const at = value.indexOf("|"); return at < 0 ? null : { shape: Number(value.slice(0, at)), light: atob(value.slice(at + 1)) }; };
  const one = parse(a), two = parse(b);
  if (!one || !two || one.light.length !== two.light.length || Math.abs(one.shape / two.shape - 1) > 0.04) return false;
  let total = 0;
  for (let index = 0; index < one.light.length; index += 1) { const gap = Math.abs(one.light.charCodeAt(index) - two.light.charCodeAt(index)); if (gap > LOOK_MAX) return false; total += gap; }
  return total / one.light.length <= LOOK_MEAN;
}

/** Tháng của bộ file: tháng gặp nhiều nhất (file được giữ lại vẫn mang tháng cũ). */
function monthOf(manifest: Manifest): string {
  const months = Object.values(manifest.files).filter((entry) => ["deck", "manpower", "equipment", "battery", "content"].includes(entry.kind)).map((entry) => entry.month);
  return [...new Set(months)].sort((a, b) => months.filter((item) => item === b).length - months.filter((item) => item === a).length)[0] ?? "";
}

/**
 * Folder của một tháng bên trong folder đã liên kết. Tên không ghi năm: tên đó đã là của cùng tháng năm khác thì thêm năm, không đụng số liệu năm cũ.
 * create = false: chưa có thì null.
 */
export async function monthFolder(root: folder.FolderHandle, month: string, project: { code: string; name: string }, create: boolean): Promise<folder.FolderHandle | null> {
  const found = await folder.subfolder(root, monthFolderName(month, project), false);
  const of = found ? monthOf(await readManifest(found)) : "";
  if (found && !(of.slice(5) === month.slice(5) && of !== month)) return found;
  return folder.subfolder(root, monthFolderName(month, project, Boolean(found)), create);
}
/** Bộ file kiểu cũ (một bộ dùng cho mọi tháng) nằm ngay trong folder đã liên kết. */
export const hasOldSet = async (root: folder.FolderHandle) => (await folder.readOwnFile(root, MANIFEST)) !== null;

/** File Excel nằm ngay trong folder cha. kind null: web không nhận ra. fits: đúng tháng, đúng dự án nên chọn sẵn. */
export type ParentFile = { name: string; kind: SetKind | null; month: string; project: string; fits: boolean };
/**
 * Folder của tháng còn trống mà folder cha có file Excel: liệt kê để hỏi người dùng có chép vào không. Chỉ đọc.
 * Folder cha dùng chung cho dự án khác thì không chọn sẵn file nào, vì hầu hết file không ghi dự án. Mọi file đều của tháng khác thì khỏi hỏi.
 */
export async function parentFiles(root: folder.FolderHandle, own: folder.FolderHandle, month: string, project: { code: string; name: string }): Promise<ParentFile[]> {
  if ((await folder.rootFiles(own)).some((name) => !name.startsWith("~$"))) return [];
  const { describeFile } = await import("../../../modules/projects/folderSetFiles");
  const out: ParentFile[] = [];
  const ownNames = [monthFolderName(month, project), monthFolderName(month, project, true)].map((name) => name.replace(/^Month Report T[\d-]+/, ""));
  const shared = (await folder.subfolderNames(root)).some((name) => isMonthFolder(name) && !ownNames.includes(name.replace(/^Month Report T[\d-]+/i, "")));
  for (const name of (await folder.rootFiles(root)).filter((item) => /\.xls[xm]$/i.test(item) && !item.startsWith("~$")).sort()) {
    const bytes = await folder.readOwnFile(root, name);
    if (!bytes) continue;
    const found = bytes.byteLength > DETECT_LIMIT ? null : await describeFile(bytes).catch(() => null);
    const foreign = Boolean(found?.project) && !sameProject(found!.project, project);
    out.push({ name, kind: found?.kind ?? null, month: found?.month ?? "", project: foreign ? found!.project : "", fits: Boolean(found) && !foreign && !shared && fitsMonth({ name, month: found!.month }, month) });
  }
  const known = out.filter((file) => file.kind);
  if (known.length && known.every((file) => file.month && file.month !== month)) return [];
  return out.sort((a, b) => Number(!a.kind) - Number(!b.kind));
}

/** Hỏi trước khi chép file từ folder cha vào folder của tháng. File gốc giữ nguyên. */
export function CopyDialog(props: { files: readonly ParentFile[]; root: string; own: string; month: string; running: string; onCopy: (names: string[]) => void; onSkip: () => void; onClose: () => void }) {
  const { files, running } = props;
  const [picked, setPicked] = useState<ReadonlySet<string>>(() => new Set(files.filter((file) => file.fits).map((file) => file.name)));
  const toggle = (name: string, on: boolean) => { const next = new Set(picked); if (on) next.add(name); else next.delete(name); setPicked(next); };
  const close = () => { if (!running) props.onClose(); };
  return (
    <div className="modal-backdrop mf-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
      <section className="modal-card mf-dialog" role="dialog" aria-modal="true" aria-labelledby="mf-copy-title">
        <header><h2 id="mf-copy-title">Chép file vào {props.own}?</h2><button type="button" className="close" aria-label="Đóng" autoFocus disabled={Boolean(running)} onClick={close}>×</button></header>
        <div className="mf-dialog-body">
          <p>Folder của tháng {monthLabel(props.month)} còn trống, còn &quot;{props.root}&quot; đang có {files.length} file Excel. Chọn file thuộc dự án này, tháng này để chép vào. File gốc giữ nguyên.</p>
          <div className="table-scroll"><table className="pj-table mf-copy">
            <thead><tr><th>Chép</th><th>File</th><th>Là phần</th><th>Tháng</th></tr></thead>
            <tbody>{files.map((file) => <tr key={file.name}>
              <td><input type="checkbox" aria-label={`Chép ${file.name}`} checked={picked.has(file.name)} disabled={Boolean(running) || !file.kind} onChange={(event) => toggle(file.name, event.target.checked)} /></td>
              <td>{file.name}</td>
              <td>{file.kind ? KIND_LABEL[file.kind] : "Không nhận ra mẫu"}{file.project && <> <span className="pill warn">Dự án {file.project}</span></>}</td>
              <td>{!file.kind ? "" : !file.month ? "Không ghi tháng" : file.month === props.month ? monthLabel(file.month) : <span className="pill warn">{monthLabel(file.month)}</span>}</td>
            </tr>)}</tbody>
          </table></div>
          {files.some((file) => !file.kind) && <p className="muted">File không nhận ra mẫu thì chép vào web cũng không đọc được. Dùng nút Nhập Excel ở từng phần của báo cáo.</p>}
        </div>
        <footer>
          <span className="mf-sum" role="status">{running || `Đã chọn ${picked.size} file`}</span>
          <button type="button" className="button" disabled={Boolean(running)} onClick={props.onSkip}>Không chép</button>
          <button type="button" className="button primary" disabled={Boolean(running) || !picked.size} onClick={() => props.onCopy(files.filter((file) => picked.has(file.name)).map((file) => file.name))}>Chép {picked.size} file</button>
        </footer>
      </section>
    </div>
  );
}

type Reading = { month: string; data?: Partial<SetData>; check?: SetCheck; training?: SetTraining; inspection?: SetInspection; notes: string[] };
/** own: file của bộ, web ghi lại được. entry: bản nhớ để biết chỗ mới sửa. */
type Job = { name: string; kind: SetKind; own: boolean; bytes: ArrayBuffer | Uint8Array; hash: string; entry: SetEntry | undefined; careful: boolean; reading?: Reading; photos: KnownPhoto[];
  /** Huấn luyện, phiếu BGĐ của tháng khác hoặc dự án khác: phải hỏi mới lấy. info: file ghi ngày, dự án nào. */
  off?: boolean; project?: string; info?: string };
/** Ảnh nằm ở kho nào: ảnh của kho này không dùng lại cho kho kia được. */
const storeOf = (kind: SetKind) => (kind === "tools" || kind === "inspection" ? kind : "report");
/** Ngày cùng thứ tự trong tháng đang chọn (31 → ngày cuối tháng). */
const dayIn = (month: string, date: string) => `${month}-${String(Math.min(Number(date.slice(8, 10)) || 1, new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5)), 0)).getUTCDate())).padStart(2, "0")}`;
const dmy = (iso: string) => iso.split("-").reverse().join("/");
/** File mẫu trống, bảng toàn số 0: không dùng để khỏi xóa mất số trên web. */
function isBlank(reading: Reading): boolean {
  const { data, check, training, inspection } = reading;
  if (inspection) return !inspection.items.length;
  if (check) return !check.rows.length;
  if (training) return !trainingCells(training).length;
  if (data?.equipment) return data.equipment.every((row) => !row.count && !row.next && !row.remark && !Object.keys(row.days ?? {}).length);
  if (data?.battery) return data.battery.rows.every((row) => !row.electric && !row.battery && row.percent === null);
  if (data?.people) return !data.people.length;
  return !data?.plan?.length && !data?.progress?.length && !cellsOf("other", data ?? {}).some((cell) => cell.part !== "iwpNeeded");
}

/**
 * Quét folder: so mọi file với dữ liệu trên web của tháng đang chọn. Không ghi gì.
 * File của bộ nhận theo tên; mọi file Excel khác nhận theo cấu trúc bên trong (file đổi tên, file tự đặt tên). choices: file người dùng chọn cho từng phần.
 */
export async function scanSet(handle: folder.FolderHandle, m: MonthlyState, choices: Record<string, string> = {}): Promise<SyncScan> {
  const { cellPrint, changedCells, detectFile, readCheckFile, readInspectionFile, readSetFile, readTrainingFile } = await import("../../../modules/projects/folderSetFiles");
  const { month } = m;
  const web = m.setNow();
  const manifest = await readManifest(handle);
  const names = (await folder.rootFiles(handle)).filter((name) => name !== MANIFEST && !name.startsWith("~$")).sort();
  const stored = (await folder.archivedFiles(handle)).filter((name) => /\.xls[xm]$/i.test(name) && !name.includes("/~$")).sort();
  const scan: SyncScan = { month, from: monthOf(manifest), groups: [], issues: [], notes: [], edited: {}, others: [], images: new Map(), known: [], parts: [], elsewhere: null, tidy: [], backup: [], archived: [], undone: [], choices, chosen: {},
    read: Object.fromEntries(Object.entries(manifest.read ?? {}).filter(([name]) => names.includes(name))) };
  const tokenOf = (job: Job) => async (photo: ImportedPhoto) => {
    const hash = await hashOf(photo.buffer);
    // Ảnh của chính file này trước, rồi tới ảnh trong bộ file: ảnh đã có trên web thì không tải lên lần nữa
    const known = [...job.entry?.photos ?? [], ...Object.values(manifest.files).filter((item) => storeOf(item.kind) === storeOf(job.kind)).flatMap((item) => item.photos ?? [])].filter((item) => !item.path.startsWith("new:"));
    let found = known.find((item) => item.hash === hash);
    if (!found) {
      const look = await lookOf(photo.buffer, mime(photo.extension)).catch(() => "");
      if (!look) throw new Error("Có ảnh không mở được, dùng ảnh JPG hoặc PNG.");
      found = known.find((item) => sameLook(item.look, look)) ?? { path: `new:${hash}`, hash, look };
    }
    if (!job.photos.some((item) => item.path === found.path)) job.photos.push(found);
    if (found.path.startsWith("new:")) scan.images.set(found.path, photo);
    return found.path;
  };
  const readJob = async (job: Job): Promise<Reading> => {
    const token = tokenOf(job);
    if (job.kind === "tools") { const check = await readCheckFile(job.bytes as ArrayBuffer, token); return { month: check.date.slice(0, 7), check, notes: [] }; }
    if (job.kind === "training") { const { training, notes } = await readTrainingFile(job.bytes as ArrayBuffer, token); return { month: job.entry?.month ?? month, training, notes }; }
    if (job.kind === "inspection") { const { inspection, project, notes } = await readInspectionFile(job.bytes as ArrayBuffer, token); job.project = project; return { month: inspection.date.slice(0, 7), inspection, notes }; }
    return readSetFile(job.kind, job.bytes as ArrayBuffer, job.entry?.month ?? month, token);
  };

  /** Mỗi tháng một phiếu BGĐ: web đã có phiếu thì không mời lấy phiếu của tháng khác, dự án khác. */
  const hasInspection = m.shownInspections.some((item) => item.items.length > 0);
  const placeInspection = (job: Job) => {
    const { date } = job.reading!.inspection!, foreign = !sameProject(job.project ?? "", m.project!);
    job.off = date.slice(0, 7) !== month || foreign;
    if (job.off) job.info = `file ghi ngày ${dmy(date)}${date.slice(0, 7) === month ? "" : `, khi lấy sẽ ghi thành ${dmy(dayIn(month, date))}`}${foreign ? `, dự án ${job.project}` : ""}`;
  };
  /** Dấu "đã xét" của phiếu BGĐ: phiếu tháng khác chỉ hỏi một lần, tới đúng tháng của nó vẫn được đọc. */
  const seenKey = (job: Job) => `insp:${job.off ? "" : month}:${job.hash}`;

  // ----- File nào là phần nào -----
  const jobs: Job[] = [];
  /** Tháng ghi trong các file tự đặt tên bị bỏ qua (huấn luyện thuộc báo cáo tháng sau nên không dùng để đoán tháng). */
  const other: string[] = [];
  let passed = 0;
  const lost = Object.entries(manifest.files).filter(([name]) => !names.includes(name));
  // File đã cất mà chưa lấy (của tháng khác): tới đúng tháng của nó thì đọc
  for (const name of stored) {
    const bytes = (await folder.readOwnFile(handle, name))!;
    const hash = await hashOf(bytes);
    if ((manifest.done?.includes(hash) && manifest.inspections) || bytes.byteLength > DETECT_LIMIT) continue;
    const found = await detectFile(bytes).catch(() => null);
    if (manifest.done?.includes(hash)) { if (found?.kind !== "inspection") continue; scan.undone.push(hash); }
    if (!found || (found.kind === "equipment" && found.month !== month)) continue;
    const job: Job = { name, bytes, hash, careful: false, photos: [], kind: found.kind, own: false, entry: undefined };
    try {
      job.reading = await readJob(job);
      if (isBlank(job.reading)) continue;
      if (job.kind === "inspection") {
        if (!job.reading.month) continue;
        placeInspection(job);
        if (manifest.done?.includes(seenKey(job)) || (job.off && hasInspection)) continue;
        jobs.push(job);
        scan.archived.push(seenKey(job));
        scan.known.push({ name, label: KIND_LABEL.inspection, own: false, used: false, text: "" });
        continue;
      }
      const hint = /\(\s*T\s*(\d{1,2})\s*\)/i.exec(name)?.[1];
      const own = job.kind === "training" ? job.reading.training!.date.slice(0, 7) : job.kind === "battery" || job.kind === "content" ? (hint && Number(hint) === Number(month.slice(5)) ? month : "") : job.kind === "equipment" ? found.month : job.reading.month;
      if (own !== month) continue;
      if (job.kind === "equipment") job.reading.month = own;
      jobs.push(job);
      scan.archived.push(hash);
      scan.known.push({ name, label: KIND_LABEL[found.kind], own: false, used: false, text: "" });
    } catch { /* file đã cất bị hỏng: bỏ qua */ }
  }
  /** File ngoài folder đọc bị lỗi: để nguyên chỗ cũ cho người dùng sửa. */
  const broken = new Set<string>();
  const hashes = new Map<string, string>(), waitMonth = new Set<string>();
  for (const name of names) {
    const ext = /\.[^.]+$/.exec(name)?.[0]?.toLowerCase() ?? "";
    const named = kindOfName(name);
    if (!named && ext !== ".xlsx" && ext !== ".xlsm") { scan.others.push(name); continue; }
    const bytes = (await folder.readOwnFile(handle, name))!;
    const hash = await hashOf(bytes);
    const base = { name, bytes, hash, careful: false, photos: [] as KnownPhoto[] };
    const entry = manifest.files[name];
    if (named) {
      const found = entry?.hash === hash || named === "deck" ? null : await detectFile(bytes).catch(() => null);
      if (!found || found.kind === (named === "manpowerNext" ? "manpower" : named)) {
        const job: Job = { ...base, kind: named, own: true, entry };
        // Phiếu BGĐ đã sửa: đọc ngay để biết của tháng nào, dự án nào. Lỗi đọc thì báo ở phần so sánh.
        if (named === "inspection" && entry?.hash !== hash) try { job.reading = await readJob(job); if (job.reading.month && !isBlank(job.reading)) placeInspection(job); } catch { delete job.reading; }
        jobs.push(job); scan.known.push({ name, label: KIND_LABEL[named], own: true, used: true, text: "File của bộ" }); continue; }
      // Tên một đằng, bên trong một nẻo: không đọc, không ghi đè nếu người dùng chưa cho phép
      scan.known.push({ name, label: KIND_LABEL[found.kind], own: true, used: false, text: "Tên không khớp nội dung" });
      scan.issues.push({ name, text: `Tên là file ${KIND_LABEL[named]} nhưng bên trong là ${KIND_LABEL[found.kind]}. Đổi lại đúng tên, hoặc chọn ghi đè.` });
      continue;
    }
    if (bytes.byteLength > DETECT_LIMIT) { scan.others.push(name); scan.notes.push(`${name}: file quá lớn nên web không mở để nhận dạng.`); continue; }
    const found = await detectFile(bytes).catch(() => null);
    if (!found) { scan.others.push(name); continue; }
    hashes.set(name, hash);
    const row: Known = { name, label: KIND_LABEL[found.kind], own: false, used: false, text: "" };
    scan.known.push(row);
    // File của bộ vừa bị đổi tên: giống hệt bản đã ghi, hoặc cùng loại cùng tháng với file đang thiếu
    const at = lost.findIndex(([, old]) => old.hash === hash);
    const near = at >= 0 ? at : lost.findIndex(([, old]) => (old.kind === "manpowerNext" ? "manpower" : old.kind) === found.kind && (!found.month || old.month === found.month));
    const renamed = scan.read[name] || near < 0 ? null : lost.splice(near, 1)[0]!;
    const job: Job = { ...base, kind: found.kind, own: false, entry: scan.read[name] ?? renamed?.[1] };
    if (renamed) row.text = `Tên cũ: ${renamed[0]}. `;
    // Bảng xe nâng mỗi sheet một tháng: không có sheet của tháng đang chọn thì là file tháng khác
    if (found.kind === "equipment" && found.month && found.month !== month) { passed += 1; waitMonth.add(name); other.push(found.month); row.text += `Của tháng ${monthLabel(found.month)}, không dùng cho tháng ${monthLabel(month)}`; continue; }
    try {
      job.reading = await readJob(job);
      const { reading } = job;
      if (isBlank(reading)) { row.text += "Mẫu trống, không dùng"; continue; }
      if (job.kind === "inspection" && reading.month) placeInspection(job);
      const own = job.kind === "training" ? reading.training!.date.slice(0, 7) : job.kind === "battery" || job.kind === "content" || (job.off && !hasInspection) ? month : job.kind === "equipment" ? found.month || month : reading.month;
      if (!own) { row.text += job.kind === "training" ? "Chưa ghi ngày huấn luyện" : "Chưa ghi ngày kiểm tra"; broken.add(name); continue; }
      if (job.kind === "equipment") reading.month = own;
      // Bảng không ghi tháng bên trong: tên có "(T 11)" của tháng khác thì không dùng
      const hint = job.kind === "battery" || job.kind === "content" ? /\(\s*T\s*(\d{1,2})\s*\)/i.exec(name)?.[1] : undefined;
      if (hint && Number(hint) !== Number(month.slice(5))) { passed += 1; waitMonth.add(name); row.text += `Tên ghi tháng ${Number(hint)}, không dùng cho tháng ${monthLabel(month)}`; continue; }
      if (job.kind === "inspection" && job.off && hasInspection && own === month) { waitMonth.add(name); row.text += `Của dự án ${job.project}, không dùng`; continue; }
      if (job.kind === "training") job.off = own !== month;
      else if (own !== month) { passed += 1; waitMonth.add(name); other.push(own); row.text += `Của tháng ${monthLabel(own)}, không dùng cho tháng ${monthLabel(month)}`; continue; }
      if (job.kind === "inspection") scan.archived.push(seenKey(job));
      jobs.push(job);
    } catch (error) { row.text += message(error); broken.add(name); }
  }

  if (other.length && !jobs.some((job) => !job.own && !job.off)) {
    const times = (value: string) => other.filter((item) => item === value).length;
    scan.elsewhere = { month: [...new Set(other)].sort((a, b) => times(b) - times(a) || a.localeCompare(b))[0]!, count: passed };
  }

  // ----- Hai file cùng một phần thì hỏi -----
  const groupsOf = new Map<string, Job[]>();
  /** File của bộ còn là tháng khác, chưa sửa, trong khi có file tự đặt tên đúng tháng: dùng file đúng tháng. */
  const outdated = new Set<Job>();
  for (const job of jobs) {
    if (job.kind === "deck" || job.kind === "manpowerNext") continue;
    // Phiếu BGĐ của bộ chưa sửa, để trống hoặc của tháng khác thì không tranh phần
    if (job.kind === "inspection" && job.own && (job.entry?.hash === job.hash ? job.entry.inspection?.date.slice(0, 7) !== month : !job.reading?.month || isBlank(job.reading))) continue;
    const date = (job.reading?.training ?? job.entry?.training)?.date ?? "";
    // File trống của bộ thì không tranh phần với file có dữ liệu
    if (job.own && job.entry?.hash === job.hash && (job.kind === "training" ? !date || job.entry.month !== month : job.kind === "tools" ? job.entry.check?.date.slice(0, 7) !== month : job.entry.month !== month && jobs.some((item) => !item.own && item.kind === job.kind))) { if (job.kind !== "training" && job.kind !== "tools") { outdated.add(job); } continue; }
    const key = job.kind === "training" ? `training ${date}` : job.kind;
    groupsOf.set(key, [...(groupsOf.get(key) ?? []), job]);
  }
  const skipped = new Set<Job>(outdated);
  for (const job of outdated) Object.assign(scan.known.find((item) => item.name === job.name)!, { used: false, text: `File của bộ, còn là tháng ${monthLabel(job.entry!.month)}` });
  for (const [key, list] of groupsOf) {
    const foreign = list.filter((job) => !job.own);
    /** Phiếu của bộ bị thay bằng phiếu tháng khác, dự án khác cũng phải hỏi. */
    const off = list.every((job) => job.off);
    if (!foreign.length && !off) continue;
    // Nhiều phiếu của bộ cùng phần (Tool check (2)…) tính là một lựa chọn
    const own = list.find((job) => job.own);
    // Của tháng khác, dự án khác: thêm lựa chọn "Không lấy" nên lần đầu luôn hỏi
    const files: { name: string; own: boolean; hash: string; kind: SetKind; info?: string }[] = [...(own ? [own] : []), ...foreign, ...(off ? [{ name: NO_FILE, own: true, hash: "", kind: list[0]!.kind }] : [])];
    const before = manifest.parts?.[key];
    const { use, ask } = choosePart(files, before, choices[key]);
    const label = `${KIND_LABEL[files[0]!.kind]}${key.startsWith("training ") ? ` ${key.slice(9).split("-").reverse().join("/")}${off ? ` (khác tháng báo cáo ${monthLabel(month)})` : ""}` : ""}`;
    if (files.length > 1) scan.parts.push({ key, label, files: files.map(({ name, own: mine, info }) => ({ name, own: mine, ...(info ? { info } : {}) })), use });
    for (const job of list) {
      const row = scan.known.find((item) => item.name === job.name)!;
      const chosen = job.own ? use === own?.name : use === job.name;
      row.used = ask ? null : chosen;
      row.text = job.own ? `File của bộ${ask ? ", chờ chọn" : chosen ? "" : ", không dùng"}` : `${row.text}${ask ? "Chờ chọn" : chosen ? "Web chỉ đọc, không ghi lại" : "Không dùng"}`;
      if (!chosen) skipped.add(job);
      if (job.off) waitMonth.add(job.name);
      // Sửa trong file của bộ mà lại dùng file khác: không âm thầm ghi đè chỗ sửa đó
      if (!chosen && !ask && job.own && job.entry?.hash !== job.hash) scan.issues.push({ name: job.name, text: `File này đã sửa, nhưng phần ${label} đang chọn ${use === NO_FILE ? "không lấy" : `dùng "${use}"`}.` });
      job.careful = !job.own && !job.entry && !choices[key];
    }
    if (use) scan.chosen[key] = { use, hashes: Object.fromEntries(foreign.map((job) => [job.name, job.hash])) };
  }
  for (const [key, value] of Object.entries(manifest.parts ?? {})) if (!scan.chosen[key] && !groupsOf.get(key)?.some((job) => !job.own) && names.includes(value.use)) scan.chosen[key] = value;

  // Bộ file chưa có bản nhớ mà Manpower Chart ghi tháng khác: cả bộ là của tháng đó, không tự lấy vào tháng đang chọn
  const chartJob = jobs.find((job) => job.own && !job.entry && job.kind === "manpower");
  const chartMonth = chartJob ? (chartJob.reading ??= await readJob(chartJob).catch(() => undefined) as Reading)?.month : "";
  const far = chartMonth && chartMonth !== month ? chartMonth : "";
  if (far) scan.notes.push(`Bộ file này là của tháng ${monthLabel(far)} nên không tự lấy vào tháng ${monthLabel(month)}. Muốn lấy thì bấm Folder ở trên, hoặc chuyển các file sang folder của tháng ${monthLabel(far)}.`);

  // ----- So với web -----
  let people: { name: string; exact: boolean } | null = null;
  for (const job of jobs) {
    if (skipped.has(job)) continue;
    const { name, kind, bytes, entry, own: writable } = job;
    const edited = entry?.hash !== job.hash;
    /** File có chỗ sửa mà web nhận ra được. */
    let understood = false;
    const groups: Group[] = [];
    /** File Manpower tháng sau của bộ đó có thể đúng là tháng đang chọn. */
    const away = () => Boolean(far && writable && !entry && !(kind === "manpowerNext" && job.reading?.month === month));
    const add = (target: Target, label: string, mine: Cell[], theirs: Cell[], base: Cell[] | undefined, webLines: boolean, extra: SyncLine[] = []) => {
      if (extra.length || !base || linesOf(base, theirs, undefined).length) understood = true;
      const lines = [...linesOf(mine, theirs, base, webLines), ...extra];
      if (lines.length) groups.push({ id: `${name}|${label}`, name, label, lines, web: mine, file: theirs, target, careful: job.careful, far: away() });
      // Không lấy thì file bị ghi lại: cất bản đang có trước
      if (lines.length && away() && !scan.backup.includes(name)) scan.backup.push(name);
    };
    try {
      if (writable && !entry && kind === "manpowerNext") {
        // Chưa có bản nhớ: chỉ thay file khi trống, của tháng cũ hoặc giống web; có số liệu thì xử lý như file đã sửa
        const { month: of, data } = job.reading ??= await readJob(job);
        const known = of === m.N ? cellsOf("people", { people: peopleOf(m.ready!.manpowerNext) }) : [];
        if (of < month || !data?.people?.length || !linesOf(known, cellsOf("people", data), undefined).length) { scan.backup.push(name); continue; }
      }
      if (kind === "deck") {
        if (edited) throw new Error("Web không lấy chữ, ảnh từ PowerPoint. Sửa nội dung, ảnh ở file Excel hoặc trên web.");
        continue;
      }
      // Bản nhớ của bản cũ có thể thiếu dữ liệu của file chưa sửa
      const reading = edited ? job.reading ?? await readJob(job) : null;
      if (kind === "tools") {
        const file = reading?.check ?? entry?.check;
        if (!file || (!edited && !file.date)) continue;
        if (!file.date) throw new Error("Chưa ghi ngày kiểm tra (Checking date).");
        const own = file.date.slice(0, 7) === month;
        if (!own && edited && (!entry?.check || linesOf(checkCells(entry.check), checkCells(file), undefined).length)) throw new Error(`Phiếu của tháng ${monthLabel(file.date)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        if (own) { const mine = m.checkOf(file.date); add({ type: "check", date: file.date }, `Tool check ${file.date.split("-").reverse().join("/")}`, checkCells(mine && checkOf(mine)), checkCells(file), entry?.check && checkCells(entry.check), writable); }
      } else if (kind === "inspection") {
        const file = reading?.inspection ?? entry?.inspection;
        if (!file) continue;
        const own = file.date.slice(0, 7) === month || Boolean(job.off);
        if (!file.date) { if (edited && file.items.length) throw new Error("Chưa ghi ngày kiểm tra (Check date)."); if (!edited || !entry?.inspection?.items.length) continue; }
        if (!own && edited) throw new Error(entry?.inspection?.items.length && !file.items.length ? "Phiếu kiểm tra trong file đã bị xóa hết. Muốn xóa phiếu thì làm ở tab Báo cáo công trình." : `Phiếu của tháng ${monthLabel(file.date)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        if (own) {
          const moved = (value: SetInspection) => (job.off ? { ...value, date: dayIn(month, value.date) } : value);
          const old = m.ready!.inspections[0];
          scan.notes.push(...(reading?.notes ?? []).map((text) => `${name}: ${text}`));
          add({ type: "inspection" }, old ? "Ban Giám đốc kiểm tra" : "Báo cáo công trình mới", inspectionCells(old && inspectionOf(old)), inspectionCells(moved(file)), entry?.inspection && inspectionCells(moved(entry.inspection)), writable);
          // Chỉ web đổi thì không cần quyền sửa phiếu
          if (groups.some((group) => group.lines.some((line) => line.by !== "web"))) { const blocked = await m.inspectionBlock(); if (blocked) throw new Error(blocked.charAt(0).toUpperCase() + blocked.slice(1)); }
        }
      } else if (kind === "training") {
        const training = reading?.training ?? entry?.training;
        if (!training) continue;
        const read = { training, notes: reading?.notes ?? [] };
        const base = entry?.training && trainingCells(entry.training), theirs = trainingCells(read.training);
        const own = !entry || !writable || entry.month === month;
        if (!own && linesOf(base ?? [], theirs, undefined).length) throw new Error(`Huấn luyện trong báo cáo tháng ${monthLabel(entry!.month)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        if (own && (theirs.length || base?.length)) {
          if (edited && !read.training.date) throw new Error("Chưa ghi ngày huấn luyện (ô Date/Ngày).");
          const mine = m.report?.trainings.find((item) => item.id === entry?.trainingId) ?? (writable && entry ? undefined : m.report?.trainings.find((item) => item.date === read.training.date && (!writable || trainingOf(item).topic.trim() === read.training.topic.trim())));
          scan.notes.push(...read.notes.map((text) => `${name}: ${text}`));
          add({ type: "training", id: mine?.id }, mine ? "Huấn luyện" : "Buổi huấn luyện mới", trainingCells(mine && trainingOf(mine)), theirs, base, writable);
        }
      } else {
        const data = reading?.data ?? entry?.data;
        if (!data) continue;
        const read = { month: reading?.month ?? entry!.month, data, notes: reading?.notes ?? [] };
        scan.notes.push(...read.notes.map((text) => `${name}: ${text}`));
        const base = entry?.data;
        const changed = (section: SetSection) => !base || linesOf(cellsOf(section, align(base, web)), cellsOf(section, align(read.data, web)), undefined).length > 0;
        if (kind === "manpower" || kind === "manpowerNext") {
          const mine = edited && (changed("people") || lockedLines(web, read.data, base).length > 0);
          if (mine && read.month > month) throw new Error(`Manpower Chart của tháng ${monthLabel(read.month)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
          if (!mine && read.month > month) { if (!edited) continue; }
          // Hai file Manpower cùng sửa: lấy file đúng tháng đang chọn
          if (mine) {
            const exact = read.month === month;
            if (people && (people.exact || !exact)) throw new Error(`Đã lấy số người từ "${people.name}".`);
            if (people) { const other = people.name; scan.groups = scan.groups.filter((item) => item.name !== other); scan.issues.push({ name: other, text: `Đã lấy số người từ "${name}".` }); }
            people = { name, exact };
          }
        }
        if (read.month !== month && read.data.progress && edited && changed("progress")) scan.notes.push(`${name}: tiến độ trong file là của báo cáo tháng ${monthLabel(read.month)} nên không lấy cho tháng ${monthLabel(month)}.`);
        const moved = (data: Partial<SetData>) => align(moveTo(data, base, read.month, month), web);
        const theirs = moved(read.data), old = base && align(moveTo(base, base, read.month, month), web);
        for (const section of FILE_SECTIONS[kind]!) {
          if (!theirs[section]) continue;
          add({ type: "set", section }, SECTION_LABEL[section], cellsOf(section, web), cellsOf(section, theirs), old?.[section] ? cellsOf(section, old) : undefined, writable && kind !== "manpowerNext" && read.month === month, section === "people" && read.month === month ? lockedLines(web, read.data, base) : []);
        }
      }
      if (edited && entry) {
        const cells = entry.print ? changedCells(entry.print, await cellPrint(bytes)) : null;
        if (cells?.length) scan.edited[name] = cells.length > 8 ? `${cells.slice(0, 8).join(", ")} và ${cells.length - 8} chỗ khác` : cells.join(", ");
        if (writable && !understood && (cells === null || cells.length)) throw new Error(cells ? `Đã sửa ô ${scan.edited[name]} nhưng web không dùng các ô này.` : "File đã được lưu lại, web không thấy số liệu nào khác.");
      }
      scan.groups.push(...groups);
      if (!writable && !stored.includes(name)) {
        const { data, check, training, inspection } = reading ?? {};
        const lesson = kind === "training" ? m.report?.trainings.find((item) => item.date === training?.date)?.id ?? entry?.trainingId : undefined;
        // Ngày sinh không ghi vào bản nhớ
        scan.read[name] = reading ? { kind, month: reading.month || month, hash: job.hash, ...(data ? { data } : {}), ...(check ? { check } : {}), ...(inspection ? { inspection } : {}), ...(training ? { training: { ...training, people: training.people.map(({ name: person, contractor, code }) => ({ name: person, contractor, code })) } } : {}), ...(lesson ? { trainingId: lesson } : {}), ...(job.photos.length ? { photos: job.photos } : {}), print: await cellPrint(bytes) } : { ...entry! };
      }
    } catch (error) { if (writable) scan.issues.push({ name, text: message(error) }); else { broken.add(name); scan.archived = scan.archived.filter((hash) => !hash.endsWith(job.hash)); scan.notes.push(`${name}: ${message(error)}`); } }
  }
  scan.tidy = [...hashes].filter(([name]) => !broken.has(name) && !waitMonth.has(name)).map(([name, hash]) => ({ name, hash }));
  return scan;
}

/** Ghi đè cả bộ file bằng dữ liệu tháng đang chọn. keep: file để nguyên. */
async function writeSet(handle: folder.FolderHandle, m: MonthlyState, scan: SyncScan, keep: ReadonlySet<string>, tidy: boolean, onProgress: (text: string) => void): Promise<{ files: number; moved: number; stuck: string[] }> {
  const { buildContentWorkbook, cellPrint } = await import("../../../modules/projects/folderSetFiles");
  const now = m.setNow();
  const files = await m.monthFiles(false);
  const manifest = await readManifest(handle);
  const next: Manifest = { version: 1, files: {}, read: { ...scan.read }, parts: { ...scan.chosen }, done: [...new Set([...manifest.done ?? [], ...scan.archived])].filter((hash) => !scan.undone.includes(hash)), inspections: true };
  const count = new Map<SetKind, number>();
  type Item = { name: string; bytes: Uint8Array; entry: Omit<SetEntry, "hash" | "print" | "photos">; photos?: ReadonlyMap<string, LoadedImage> | undefined };
  /** Bản nhớ chỉ ghi ảnh đã thật sự nằm trong file (ảnh không tải được thì bỏ). */
  const loaded = <T,>(value: T, photos: ReadonlyMap<string, LoadedImage>): T => mapPhotos(value, (path) => (photos.has(path) ? path : ""));
  const items = files.map((file): Item => {
    const index = count.get(file.kind) ?? 0;
    count.set(file.kind, index + 1);
    const { kind, bytes } = file;
    const photos = file.photos ?? new Map<string, LoadedImage>();
    const data: Partial<SetData> | undefined = kind === "manpower" ? { people: now.people } : kind === "manpowerNext" ? { people: peopleOf(m.ready!.manpowerNext) } : kind === "equipment" ? { equipment: now.equipment } : kind === "battery" ? { battery: now.battery } : undefined;
    return { name: numbered(kind, index), bytes, photos, entry: {
      kind, month: kind === "manpowerNext" ? m.N : m.month, ...(data ? { data } : {}),
      ...(kind === "tools" ? { check: file.check ? loaded(checkOf(file.check), photos) : { date: "", checkedBy: "", rows: [] } } : {}),
      ...(kind === "inspection" ? { inspection: file.inspection ? loaded(inspectionOf(file.inspection), photos) : EMPTY_INSPECTION } : {}),
      // Ngày sinh không ghi vào bản nhớ
      ...(kind === "training" ? (file.training ? { trainingId: file.training.id, training: loaded(trainingOf({ ...file.training, people: file.training.people.map(({ name, contractor, code }) => ({ name, contractor, code })) }), photos) } : { training: EMPTY_TRAINING }) : {}),
    } };
  });
  const content = { plan: now.plan, progress: now.progress ?? [], other: now.other };
  const paths = new Set<string>();
  mapPhotos(content, (path) => { paths.add(path); return path; });
  const photos = await m.loadPhotos([...paths]);
  const written = loaded(content, photos);
  written.plan = written.plan.map((row) => ({ ...row, photos: row.photos?.filter(Boolean) ?? [], nextPhotos: row.nextPhotos?.filter(Boolean) ?? [] }));
  written.progress = written.progress.map((row) => ({ ...row, photos: row.photos?.filter(Boolean) ?? [] }));
  written.other = { ...written.other, iwpPhotos: written.other.iwpPhotos?.filter(Boolean) ?? [] };
  items.push({ name: SET_FILES.content, bytes: await buildContentWorkbook(content, photos), photos, entry: { kind: "content", month: m.month, data: written } });

  const failed: string[] = [];
  let done = 0;
  for (const [index, { name, bytes, entry, photos: own }] of items.entries()) {
    onProgress(`Đang ghi ${index + 1}/${items.length}…`);
    const old = manifest.files[name];
    if (keep.has(name)) { if (old) next.files[name] = old; continue; }
    const known: KnownPhoto[] = [];
    for (const [path, image] of own ?? []) known.push({ path, hash: await hashOf(image.buffer), look: await lookOf(image.buffer, "image/jpeg").catch(() => "") });
    const print = entry.kind === "deck" ? undefined : await cellPrint(bytes);
    try {
      if (scan.backup.includes(name)) {
        const current = await folder.readOwnFile(handle, name);
        await folder.archiveFile(handle, name);
        if (current) next.done!.push(await hashOf(current));
      }
      await folder.writeOwnFile(handle, name, bytes);
      next.files[name] = { ...entry, hash: await hashOf(bytes), ...(known.length ? { photos: known } : {}), ...(print ? { print } : {}) };
      done += 1;
    } catch { failed.push(name); if (old) next.files[name] = old; }
  }
  // File thừa của lần trước (vd hai buổi huấn luyện còn một): chỉ bỏ khi đúng là bản web đã ghi, chưa ai sửa
  for (const [name, entry] of Object.entries(manifest.files)) {
    if (next.files[name] || items.some((item) => item.name === name)) continue;
    const bytes = await folder.readOwnFile(handle, name);
    if (!bytes) continue;
    if (keep.has(name) || entry.hash !== await hashOf(bytes)) next.files[name] = entry; else await folder.removeOwnFile(handle, name).catch(() => { next.files[name] = entry; });
  }
  // Mỗi phần còn một file: ghi đủ bộ rồi mới cất file tự đặt tên
  let moved = 0;
  const stuck: string[] = [];
  if (tidy && !failed.length) for (const { name, hash } of scan.tidy) {
    onProgress(`Đang cất file cũ ${moved + 1}/${scan.tidy.length}…`);
    try {
      // Vừa sửa trong lúc popup đang mở thì để nguyên
      const bytes = await folder.readOwnFile(handle, name);
      if (!bytes || await hashOf(bytes) !== hash) { stuck.push(name); continue; }
      await folder.archiveFile(handle, name);
    } catch { stuck.push(name); continue; }
    moved += 1;
    delete next.read![name];
    for (const [key, part] of Object.entries(next.parts!)) { delete part.hashes[name]; if (part.use === name || !Object.keys(part.hashes).length) delete next.parts![key]; }
    // Phiếu BGĐ đã có dấu riêng (seenKey)
    if (scan.known.find((item) => item.name === name)?.label !== KIND_LABEL.inspection) next.done!.push(hash);
  }
  await folder.writeOwnFile(handle, MANIFEST, new TextEncoder().encode(JSON.stringify(next)));
  if (failed.length) throw new Error(`Đã ghi ${done} file. Chưa ghi được: ${failed.join(", ")}. Đóng các file này trong Excel, PowerPoint rồi bấm Cập nhật folder lần nữa.`);
  return { files: done, moved, stuck };
}

type SyncProps = { handle: folder.FolderHandle; latest: () => MonthlyState; setBusy: (text: string) => void; setNotice: Notify };

/** Các mục chọn "theo file" → dữ liệu lưu lên web. */
function takeOf(scan: SyncScan, byFile: (group: Group, line: SyncLine) => boolean): SetTake {
  const take: SetTake = { data: {}, sections: [], checks: [], trainings: [], inspection: null, images: scan.images };
  for (const group of scan.groups) {
    const picked = new Set(group.lines.filter((line) => byFile(group, line)).map((line) => line.key));
    if (!picked.size) continue;
    const cells = pickCells(group.web, group.file, picked);
    const { target } = group;
    if (target.type === "set") { Object.assign(take.data, fromCells(target.section, cells)); take.sections.push(target.section); }
    else if (target.type === "check") take.checks.push(checkFrom(target.date, cells));
    else if (target.type === "inspection") take.inspection = inspectionFrom(cells);
    else take.trainings.push({ id: target.id, training: trainingFrom(cells) });
  }
  return take;
}

/** Lưu phần đã chọn vào báo cáo tháng đang mở rồi ghi cả bộ file. */
async function applySync(props: SyncProps, scan: SyncScan, take: SetTake, count: number, keep: ReadonlySet<string>, tidy: boolean) {
  const m = props.latest();
  if (m.month !== scan.month) throw new Error("Đã đổi sang tháng khác. Bấm Cập nhật folder lần nữa.");
  const { revision } = m;
  props.setBusy("Đang lưu lên web…");
  const saved = await m.takeSet(take);
  // Chờ trang nhận dữ liệu vừa lưu rồi mới dựng file
  for (let turn = 0; saved && props.latest().revision === revision; turn += 1) {
    if (turn > 100) throw new Error("Đã lưu lên web nhưng chưa tải lại được dữ liệu để ghi folder. Bấm Cập nhật folder lần nữa.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const now = props.latest();
  if (now.month !== scan.month) throw new Error("Đã lưu lên web. Bạn vừa đổi tháng nên folder chưa được ghi; bấm Cập nhật folder lần nữa.");
  const { files, moved, stuck } = await writeSet(props.handle, now, scan, keep, tidy, props.setBusy);
  props.setNotice(`Đã ${count ? `đưa ${count} chỗ sửa lên web và ` : ""}ghi ${files} file vào folder "${props.handle.name}".${keep.size ? ` Giữ nguyên ${keep.size} file.` : ""}${moved ? ` Đã cất ${moved} file cũ vào "${folder.ARCHIVE_FOLDER}".` : ""}${stuck.length ? ` Chưa cất được: ${stuck.join(", ")} (đang mở hoặc vừa sửa).` : ""}`, "success");
}

const BY = { file: ["info", "Sửa trong file"], web: ["none", "Sửa trên web"], both: ["warn", "Hai bên khác nhau"] } as const;

/** Popup xem mọi chỗ khác giữa folder và web, chọn từng chỗ lấy theo bên nào; bấm Cập nhật mới ghi. */
export function SyncDialog(props: SyncProps & { scan: SyncScan; running: string; onChoose: (choices: Record<string, string>) => void; run: (label: string, work: () => Promise<void>) => Promise<void>; onClose: () => void }) {
  const { scan, running } = props;
  // Mặc định: chỗ chỉ web sửa thì theo web, còn lại theo file (file mới đọc lần đầu mà thiếu mục nào thì giữ mục đó của web)
  const [picks, setPicks] = useState<Record<string, "file" | "web">>({});
  const [tidy, setTidy] = useState(true);
  const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set());
  const idOf = (group: Group, line: SyncLine) => `${group.id}|${line.key}`;
  const sideOf = (group: Group, line: SyncLine) => (line.locked ? "web" : picks[idOf(group, line)] ?? (line.by === "web" || group.far || (group.careful && !line.file) ? "web" : "file"));
  const m = props.latest;

  // Ảnh trong file: tạo và thu hồi địa chỉ trong cùng một effect, để không bao giờ dùng địa chỉ đã thu hồi
  const [local, setLocal] = useState<ReadonlyMap<string, string>>(new Map());
  useEffect(() => {
    let active = true;
    const made = new Map([...scan.images].map(([token, photo]) => [token, URL.createObjectURL(new Blob([photo.buffer], { type: mime(photo.extension) }))]));
    queueMicrotask(() => { if (active) setLocal(made); });
    return () => { active = false; for (const url of made.values()) URL.revokeObjectURL(url); };
  }, [scan]);
  const [remote, setRemote] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    const listOf = (type: Target["type"]) => scan.groups.filter((group) => group.target.type === type).flatMap((group) => group.lines.flatMap((line) => [...line.file?.photos ?? [], ...line.web?.photos ?? []])).filter((token) => !token.startsWith("new:"));
    const show = (found: Record<string, string>) => { if (active) setRemote((map) => ({ ...map, ...found })); };
    const tools = listOf("check"), site = listOf("inspection");
    if (tools.length) void m().toolUrls(tools).then(show);
    if (site.length) void m().siteUrls(site).then(show);
    return () => { active = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- chỉ xin link một lần cho mỗi lần quét
  }, [scan]);
  const [urls] = useState(() => props.latest().urls);
  const value = (side: Side | null) => {
    if (!side) return "(không có)";
    if (!side.photos) return side.text;
    return <span className="mf-photos">{side.photos.map((token, index) => { const url = local.get(token) ?? urls[token] ?? remote[token]; return url ? <img key={token + index} src={url} alt={`Ảnh ${index + 1}`} /> : <span key={token + index}>Ảnh {index + 1}</span>; })}</span>;
  };

  const lines = scan.groups.flatMap((group) => group.lines.map((line) => ({ group, line })));
  const pickAll = (side: "file" | "web") => setPicks(Object.fromEntries(lines.map(({ group, line }) => [idOf(group, line), side])));
  const toWeb = lines.filter(({ group, line }) => sideOf(group, line) === "file").length;
  const toFile = lines.length - toWeb;
  const [opened, setOpened] = useState("");
  /** Mỗi file có thay đổi một dòng: tên, vài chữ về chỗ đổi; bấm vào mới hiện chi tiết. */
  const changed = [...new Set([...scan.groups.map((group) => group.name), ...scan.issues.map((item) => item.name)])].map((name) => {
    const groups = scan.groups.filter((group) => group.name === name), issue = scan.issues.find((item) => item.name === name);
    const all = groups.flatMap((group) => group.lines.map((line) => ({ group, line })));
    const up = all.filter(({ group, line }) => sideOf(group, line) === "file").length;
    const text = [...(all.length > 2 ? groups.map((group) => (groups.length > 1 ? `${group.label} (${group.lines.length})` : group.label)) : all.map(({ line }) => line.what)), ...(issue ? [issue.text] : [])].join(" · ");
    return { name, groups, issue, up, down: all.length - up, clash: all.filter(({ group, line }) => line.by === "both" && line.file && line.web && sideOf(group, line) === "file").length, text };
  });
  const waiting = scan.parts.filter((part) => !part.use);
  const own = scan.known.filter((item) => !item.own || item.used === false);
  const keep = new Set(scan.issues.filter((item) => !overwrite.has(item.name)).map((item) => item.name));
  const apply = () => props.run("Đang cập nhật…", async () => {
    await applySync(props, scan, takeOf(scan, (group, line) => sideOf(group, line) === "file"), toWeb, keep, tidy && scan.tidy.length > 0);
    props.onClose();
  });
  const close = () => { if (!running) props.onClose(); };
  return (
    <div className="modal-backdrop mf-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
      <section className="modal-card mf-dialog" role="dialog" aria-modal="true" aria-labelledby="mf-title">
        <header><h2 id="mf-title">Cập nhật folder {props.handle.name}</h2><button type="button" className="close" aria-label="Đóng" autoFocus disabled={Boolean(running)} onClick={close}>×</button></header>
        <div className="mf-dialog-body">
          {scan.elsewhere && <p className="list-notice is-warn" role="alert"><span><b>Chưa lấy {scan.elsewhere.count} file trong folder</b> vì đó là số liệu tháng {monthLabel(scan.elsewhere.month)}, còn web đang chọn tháng {monthLabel(scan.month)}. Muốn đưa lên web: bấm Hủy, chuyển các file đó sang folder của tháng <b>{monthLabel(scan.elsewhere.month)}</b>, chọn tháng đó rồi bấm Cập nhật folder.</span></p>}
          {!scan.from && !scan.known.some((item) => item.own) && <p>Folder chưa có bộ file của web. Bấm Cập nhật để tạo.</p>}
          {scan.from && scan.from !== scan.month && <p>Bộ file trong folder đang là tháng <b>{monthLabel(scan.from)}</b>, sẽ được ghi lại thành tháng <b>{monthLabel(scan.month)}</b>. Dữ liệu tháng {monthLabel(scan.from)} trên web giữ nguyên.</p>}
          {scan.parts.length > 0 && <fieldset className="mf-diff mf-parts" disabled={Boolean(running)}>
            <legend>Chọn file muốn dùng</legend>
            {scan.parts.map((part) => <label key={part.key}><span>{part.label}</span><select aria-label={`File dùng cho ${part.label}`} value={part.use ?? ""} onChange={(event) => props.onChoose({ ...scan.choices, [part.key]: event.target.value })}>
              {!part.use && <option value="">Chọn file…</option>}
              {part.files.map((file) => <option key={file.name} value={file.name}>{file.name === NO_FILE ? "Không lấy" : part.files.some((item) => item.name === NO_FILE) && (!file.own || file.info) ? `Lấy vào tháng ${monthLabel(scan.month)}: ${file.name}${file.info ? ` (${file.info})` : ""}` : `${file.name}${file.own ? " (file của bộ)" : ""}${file.info ? ` (${file.info})` : ""}`}</option>)}
            </select></label>)}
          </fieldset>}
          {changed.length > 0 ? <>
            <div className="mf-pick"><p><b>{changed.length} file thay đổi.</b> Bấm vào file để xem từng chỗ.</p>{lines.length > 0 && <span>Lấy hết theo <button type="button" className="button small" disabled={Boolean(running)} onClick={() => pickAll("file")}>Folder</button> <button type="button" className="button small" disabled={Boolean(running)} onClick={() => pickAll("web")}>Web</button></span>}</div>
            <ul className="mf-files">{changed.map((file) => {
              const shown = opened === file.name;
              return <li key={file.name} className={shown ? "is-open" : ""}>
                <button type="button" className="mf-file" aria-expanded={shown} onClick={() => setOpened(shown ? "" : file.name)}>
                  <ChevronRight size={16} aria-hidden="true" />
                  <span className="mf-file-name"><b>{file.name.split("/").at(-1)}</b><small>{file.text}</small></span>
                  <span className="mf-file-tags">{file.up > 0 && <span className="pill info">{file.up} chỗ lên web</span>}{file.down > 0 && <span className="pill none">{file.down} chỗ ghi vào file</span>}{file.clash > 0 && <span className="pill warn">đè {file.clash} chỗ trên web</span>}{file.issue && <span className="pill warn">{overwrite.has(file.name) ? "Ghi đè" : "Giữ nguyên"}</span>}</span>
                </button>
                {shown && <fieldset className="mf-diff" disabled={Boolean(running)}>
                  {file.issue && <label className="mf-issue"><span>{file.issue.text}</span><select aria-label={`Xử lý ${file.name}`} value={overwrite.has(file.name) ? "web" : "keep"} onChange={(event) => { const next = new Set(overwrite); if (event.target.value === "web") next.add(file.name); else next.delete(file.name); setOverwrite(next); }}><option value="keep">Giữ file bạn sửa</option><option value="web">Ghi đè bằng dữ liệu web</option></select></label>}
                  {scan.edited[file.name] && <small className="muted mf-cells">Ô đã sửa trong file: {scan.edited[file.name]}</small>}
                  {file.groups.map((group) => <div key={group.id}>
                    {file.groups.length > 1 && <h3>{group.label}</h3>}
                    <div className="table-scroll"><table className="pj-table">
                      <thead><tr><th>Mục</th><th>Trong folder</th><th>Trên web</th></tr></thead>
                      <tbody>{group.lines.map((line) => {
                        const side = sideOf(group, line), id = idOf(group, line);
                        const cell = (own: "file" | "web", data: Side | null) => <td className={side === own ? "is-picked" : ""}><label><input type="radio" name={id} aria-label={`${line.what}: lấy theo ${own === "file" ? "folder" : "web"}`} checked={side === own} disabled={Boolean(line.locked)} onChange={() => setPicks((current) => ({ ...current, [id]: own }))} /> <span>{value(data)}</span></label></td>;
                        return <tr key={line.key}><td>{line.what} <span className={`pill ${BY[line.by][0]}`}>{line.by !== "both" ? BY[line.by][1] : !line.web ? "Chỉ có trong file" : !line.file ? "Chỉ có trên web" : BY.both[1]}</span>{line.locked && <small className="muted">{line.locked}</small>}</td>{cell("file", line.file)}{cell("web", line.web)}</tr>;
                      })}</tbody>
                    </table></div>
                  </div>)}
                </fieldset>}
              </li>;
            })}</ul>
          </> : scan.from === scan.month && !waiting.length && !scan.elsewhere && <p>Folder và web đang giống nhau, không có chỗ nào khác.</p>}
          {scan.notes.map((text) => <p key={text} className="mf-note">{text}</p>)}
          {scan.known.length > 0 && <details className="mf-known">
            <summary>File web đã nhận ra ({scan.known.length})</summary>
            <div className="table-scroll"><table className="pj-table">
              <thead><tr><th>File</th><th>Là phần</th><th>Cách dùng</th></tr></thead>
              <tbody>{[...own, ...scan.known.filter((item) => !own.includes(item))].map((item) => <tr key={item.name}><td>{item.name}</td><td>{item.label}</td><td>{item.used && <span className="pill ok">Dùng</span>} {item.text}</td></tr>)}</tbody>
            </table></div>
          </details>}
          {scan.tidy.length > 0 && <label className="mf-tidy"><input type="checkbox" checked={tidy} disabled={Boolean(running)} onChange={(event) => setTidy(event.target.checked)} /> <span><b>Dọn folder, mỗi phần còn một file:</b> cất {scan.tidy.length} file tự đặt tên vào folder con &quot;{folder.ARCHIVE_FOLDER}&quot;, không xóa.</span></label>}
          {scan.backup.length > 0 && <p className="muted">{scan.backup.join(", ")}: web không rõ bạn đã sửa file hay chưa nên cất bản đang có vào &quot;{folder.ARCHIVE_FOLDER}&quot; rồi ghi bản mới.</p>}
          {scan.others.length > 0 && <p className="muted">Không nhận ra, web không đọc và không sửa: {scan.others.slice(0, 6).join(", ")}{scan.others.length > 6 ? ` và ${scan.others.length - 6} file khác` : ""}.</p>}
        </div>
        <footer>
          <span className="mf-sum" role="status">{running || (waiting.length ? "Chọn file ở trên trước khi cập nhật" : lines.length ? `${toWeb} chỗ đưa lên web, ${toFile} chỗ ghi vào file` : "Ghi lại bộ file theo dữ liệu web")}</span>
          <button type="button" className="button" disabled={Boolean(running)} onClick={close}>Hủy</button>
          <button type="button" className="button primary" disabled={Boolean(running) || waiting.length > 0} onClick={() => void apply()}><SyncIcon size={15} aria-hidden="true" /> Cập nhật</button>
        </footer>
      </section>
    </div>
  );
}
