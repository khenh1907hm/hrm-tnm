"use client";
import { useEffect, useMemo, useState } from "react";
import { FolderSync as SyncIcon } from "lucide-react";
import {
  FILE_SECTIONS, MANIFEST, SECTION_LABEL, SET_FILES, align, cellsOf, checkCells, checkFrom, checkOf, fromCells, linesOf, lockedLines, mapPhotos, moveTo, parseManifest, peopleOf, pickCells, trainingCells,
  trainingFrom, trainingOf, type Cell, type KnownPhoto, type Manifest, type SetData, type SetEntry, type SetKind, type SetSection, type SetTraining, type Side, type SyncLine,
} from "../../../modules/projects/folderSet";
import type { ImportedPhoto, LoadedImage } from "../../../modules/projects/toolCheck";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import { monthLabel, type MonthlyState, type SetTake } from "./useMonthlyReport";

type Target = { type: "set"; section: SetSection } | { type: "check"; date: string } | { type: "training"; id?: string | undefined };
/** Một phần của một file có chỗ khác với web. */
type Group = { id: string; name: string; label: string; lines: SyncLine[]; web: Cell[]; file: Cell[]; target: Target };
/** File đã sửa mà web không lấy được: giữ file đó hoặc ghi đè. */
type Issue = { name: string; text: string };
/** from: tháng của bộ file đang có trong folder ("" = chưa có). edited: ô đã sửa theo từng file. */
export type SyncScan = { month: string; from: string; groups: Group[]; issues: Issue[]; notes: string[]; edited: Record<string, string>; others: number; images: Map<string, ImportedPhoto> };

const KINDS = Object.keys(SET_FILES) as SetKind[];
const EMPTY_TRAINING: SetTraining = { date: "", topic: "", presenter: "", timeFrom: "", timeTo: "", agenda: "", subjects: [], photos: [], captions: [], people: [] };
const numbered = (kind: SetKind, index: number) => (index ? SET_FILES[kind].replace(/(\.[^.]+)$/, ` (${index + 1})$1`) : SET_FILES[kind]);
/** File thuộc bộ: đúng tên cố định, có thể kèm (2), (3). File khác trong folder không động tới. */
const kindOfName = (name: string) => KINDS.find((kind) => { const [, base, ext] = /^(.*)(\.[^.]+)$/.exec(SET_FILES[kind])!; return name.toLowerCase().endsWith(ext!) && new RegExp(`^${base!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\(\\d+\\))?$`, "i").test(name.slice(0, -ext!.length)); }) ?? null;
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

/** Quét folder: so mọi file trong bộ với dữ liệu trên web của tháng đang chọn. Không ghi gì. */
export async function scanSet(handle: folder.FolderHandle, m: MonthlyState): Promise<SyncScan> {
  const { cellPrint, changedCells, readCheckFile, readSetFile, readTrainingFile } = await import("../../../modules/projects/folderSetFiles");
  const { month } = m;
  const web = m.setNow();
  const manifest = await readManifest(handle);
  const names = (await folder.rootFiles(handle)).sort();
  const scan: SyncScan = { month, from: monthOf(manifest), groups: [], issues: [], notes: [], edited: {}, others: names.filter((name) => name !== MANIFEST && !name.startsWith("~$") && !kindOfName(name)).length, images: new Map() };
  let people: { name: string; exact: boolean } | null = null;
  for (const name of names) {
    const kind = kindOfName(name);
    if (!kind) continue;
    const bytes = (await folder.readOwnFile(handle, name))!;
    const entry = manifest.files[name];
    const edited = !entry || entry.hash !== await hashOf(bytes);
    /** File có chỗ sửa mà web nhận ra được. */
    let understood = false;
    const groups: Group[] = [];
    const add = (target: Target, label: string, mine: Cell[], theirs: Cell[], base: Cell[] | undefined, webLines: boolean, extra: SyncLine[] = []) => {
      if (extra.length || !base || linesOf(base, theirs, undefined).length) understood = true;
      const lines = [...linesOf(mine, theirs, base, webLines), ...extra];
      if (lines.length) groups.push({ id: `${name}|${label}`, name, label, lines, web: mine, file: theirs, target });
    };
    const token = async (photo: ImportedPhoto) => {
      const hash = await hashOf(photo.buffer);
      const known = entry?.photos ?? [];
      const exact = known.find((item) => item.hash === hash);
      if (exact) return exact.path;
      const look = await lookOf(photo.buffer, mime(photo.extension)).catch(() => "");
      if (!look) throw new Error("Có ảnh không mở được, dùng ảnh JPG hoặc PNG.");
      const alike = known.find((item) => sameLook(item.look, look));
      if (alike) return alike.path;
      scan.images.set(`new:${hash}`, photo);
      return `new:${hash}`;
    };
    try {
      if (kind === "deck" || kind === "inspection") {
        // Mở ra lưu lại mà không sửa ô nào thì coi như chưa sửa
        if (edited && !(kind === "inspection" && entry?.print && !changedCells(entry.print, await cellPrint(bytes)).length)) throw new Error(kind === "deck" ? "Web không lấy chữ, ảnh từ PowerPoint. Sửa nội dung, ảnh ở file Excel hoặc trên web." : "Web không lấy từ file này. Sửa ở tab Báo cáo công trình.");
        continue;
      }
      if (kind === "tools") {
        const file = edited ? await readCheckFile(bytes, token) : entry.check;
        if (!file || (!edited && !file.date)) continue;
        if (!file.date) throw new Error("Chưa ghi ngày kiểm tra (Checking date).");
        const own = file.date.slice(0, 7) === month;
        if (!own && edited && (!entry?.check || linesOf(checkCells(entry.check), checkCells(file), undefined).length)) throw new Error(`Phiếu của tháng ${monthLabel(file.date)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        if (own) { const mine = m.checkOf(file.date); add({ type: "check", date: file.date }, `Tool check ${file.date.split("-").reverse().join("/")}`, checkCells(mine && checkOf(mine)), checkCells(file), entry?.check && checkCells(entry.check), true); }
      } else if (kind === "training") {
        if (!edited && !entry.training) continue;
        const read = edited ? await readTrainingFile(bytes, token) : { training: entry.training!, notes: [] };
        const base = entry?.training && trainingCells(entry.training), theirs = trainingCells(read.training);
        const own = !entry || entry.month === month;
        if (!own && linesOf(base ?? [], theirs, undefined).length) throw new Error(`Huấn luyện trong báo cáo tháng ${monthLabel(entry.month)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        if (own && (theirs.length || base?.length)) {
          if (edited && !read.training.date) throw new Error("Chưa ghi ngày huấn luyện (ô Date/Ngày).");
          const mine = m.report?.trainings.find((item) => item.id === entry?.trainingId);
          scan.notes.push(...read.notes.map((text) => `${name}: ${text}`));
          add({ type: "training", id: mine?.id }, mine ? "Huấn luyện" : "Buổi huấn luyện mới", trainingCells(mine && trainingOf(mine)), theirs, base, true);
        }
      } else {
        if (!edited && !entry.data) continue;
        const read = edited ? await readSetFile(kind, bytes, entry?.month ?? month, token) : { month: entry.month, data: entry.data!, notes: [] };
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
          add({ type: "set", section }, SECTION_LABEL[section], cellsOf(section, web), cellsOf(section, theirs), old?.[section] ? cellsOf(section, old) : undefined, kind !== "manpowerNext" && read.month === month, section === "people" && read.month === month ? lockedLines(web, read.data, base) : []);
        }
      }
      if (edited && entry) {
        const cells = entry.print ? changedCells(entry.print, await cellPrint(bytes)) : null;
        if (cells?.length) scan.edited[name] = cells.length > 8 ? `${cells.slice(0, 8).join(", ")} và ${cells.length - 8} chỗ khác` : cells.join(", ");
        if (!understood && (cells === null || cells.length)) throw new Error(cells ? `Đã sửa ô ${scan.edited[name]} nhưng web không dùng các ô này.` : "File đã được lưu lại, web không thấy số liệu nào khác.");
      }
      scan.groups.push(...groups);
    } catch (error) { scan.issues.push({ name, text: message(error) }); }
  }
  return scan;
}

/** Ghi đè cả bộ file bằng dữ liệu tháng đang chọn. keep: file để nguyên. */
async function writeSet(handle: folder.FolderHandle, m: MonthlyState, keep: ReadonlySet<string>, onProgress: (text: string) => void): Promise<number> {
  const { buildContentWorkbook, cellPrint } = await import("../../../modules/projects/folderSetFiles");
  const now = m.setNow();
  const files = await m.monthFiles(false);
  const manifest = await readManifest(handle);
  const next: Manifest = { version: 1, files: {} };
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
  await folder.writeOwnFile(handle, MANIFEST, new TextEncoder().encode(JSON.stringify(next)));
  if (failed.length) throw new Error(`Đã ghi ${done} file. Chưa ghi được: ${failed.join(", ")}. Đóng các file này trong Excel, PowerPoint rồi bấm Cập nhật folder lần nữa.`);
  return done;
}

type SyncProps = { handle: folder.FolderHandle; latest: () => MonthlyState; setBusy: (text: string) => void; setNotice: Notify };

/** Các mục chọn "theo file" → dữ liệu lưu lên web. */
function takeOf(scan: SyncScan, byFile: (group: Group, line: SyncLine) => boolean): SetTake {
  const take: SetTake = { data: {}, sections: [], checks: [], trainings: [], images: scan.images };
  for (const group of scan.groups) {
    const picked = new Set(group.lines.filter((line) => byFile(group, line)).map((line) => line.key));
    if (!picked.size) continue;
    const cells = pickCells(group.web, group.file, picked);
    const { target } = group;
    if (target.type === "set") { Object.assign(take.data, fromCells(target.section, cells)); take.sections.push(target.section); }
    else if (target.type === "check") take.checks.push(checkFrom(target.date, cells));
    else take.trainings.push({ id: target.id, training: trainingFrom(cells) });
  }
  return take;
}

/** Lưu phần đã chọn vào báo cáo tháng đang mở rồi ghi cả bộ file. */
async function applySync(props: SyncProps, scan: SyncScan, take: SetTake, count: number, keep: ReadonlySet<string>) {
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
  const files = await writeSet(props.handle, now, keep, props.setBusy);
  props.setNotice(`Đã ${count ? `đưa ${count} chỗ sửa lên web và ` : ""}ghi ${files} file vào folder theo tháng ${monthLabel(now.month)}.${keep.size ? ` Giữ nguyên ${keep.size} file.` : ""}`, "success");
}

const BY = { file: ["info", "Sửa trong file"], web: ["none", "Sửa trên web"], both: ["warn", "Hai bên khác nhau"] } as const;

/** Popup xem mọi chỗ khác giữa folder và web, chọn từng chỗ lấy theo bên nào; bấm Cập nhật mới ghi. */
export function SyncDialog(props: SyncProps & { scan: SyncScan; running: string; run: (label: string, work: () => Promise<void>) => Promise<void>; onClose: () => void }) {
  const { scan, running } = props;
  // Mặc định: chỗ chỉ web sửa thì theo web, còn lại theo file
  const [picks, setPicks] = useState<Record<string, "file" | "web">>({});
  const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set());
  const idOf = (group: Group, line: SyncLine) => `${group.id}|${line.key}`;
  const sideOf = (group: Group, line: SyncLine) => (line.locked ? "web" : picks[idOf(group, line)] ?? (line.by === "web" ? "web" : "file"));
  const m = props.latest;

  const local = useMemo(() => new Map([...scan.images].map(([token, photo]) => [token, URL.createObjectURL(new Blob([photo.buffer], { type: mime(photo.extension) }))])), [scan]);
  useEffect(() => () => { for (const url of local.values()) URL.revokeObjectURL(url); }, [local]);
  const [remote, setRemote] = useState<Record<string, string>>({});
  useEffect(() => {
    let active = true;
    const list = scan.groups.filter((group) => group.target.type === "check").flatMap((group) => group.lines.flatMap((line) => [...line.file?.photos ?? [], ...line.web?.photos ?? []])).filter((token) => !token.startsWith("new:"));
    if (list.length) void m().toolUrls(list).then((found) => { if (active) setRemote(found); });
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
  const toWeb = lines.filter(({ group, line }) => sideOf(group, line) === "file").length;
  const toFile = lines.length - toWeb;
  const keep = new Set(scan.issues.filter((item) => !overwrite.has(item.name)).map((item) => item.name));
  const apply = () => props.run("Đang cập nhật…", async () => {
    await applySync(props, scan, takeOf(scan, (group, line) => sideOf(group, line) === "file"), toWeb, keep);
    props.onClose();
  });
  const close = () => { if (!running) props.onClose(); };
  return (
    <div className="modal-backdrop mf-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
      <section className="modal-card mf-dialog" role="dialog" aria-modal="true" aria-labelledby="mf-title">
        <header><h2 id="mf-title">Cập nhật folder, tháng {monthLabel(scan.month)}</h2><button type="button" className="close" aria-label="Đóng" autoFocus disabled={Boolean(running)} onClick={close}>×</button></header>
        <div className="mf-dialog-body">
          {!scan.from && <p>Folder chưa có bộ file của web. Bấm Cập nhật để tạo.</p>}
          {scan.from && scan.from !== scan.month && <p>Bộ file trong folder đang là tháng <b>{monthLabel(scan.from)}</b>, sẽ được ghi lại thành tháng <b>{monthLabel(scan.month)}</b>. Dữ liệu tháng {monthLabel(scan.from)} trên web giữ nguyên.</p>}
          {lines.length > 0 ? <p>Folder và web khác nhau <b>{lines.length} chỗ</b>. Chọn bên muốn giữ ở từng dòng.</p> : scan.from === scan.month && !scan.issues.length && <p>Folder và web đang giống nhau, không có chỗ nào khác.</p>}
          {scan.groups.map((group) => (
            <fieldset key={group.id} className="mf-diff" disabled={Boolean(running)}>
              <legend>{group.name} <small className="muted">{group.label}</small>{scan.edited[group.name] && <small className="muted mf-cells">Ô đã sửa trong file: {scan.edited[group.name]}</small>}</legend>
              <div className="table-scroll"><table className="pj-table">
                <thead><tr><th>Mục</th><th>Trong folder</th><th>Trên web</th></tr></thead>
                <tbody>{group.lines.map((line) => {
                  const side = sideOf(group, line), id = idOf(group, line);
                  const cell = (own: "file" | "web", data: Side | null) => <td className={side === own ? "is-picked" : ""}><label><input type="radio" name={id} aria-label={`${line.what}: lấy theo ${own === "file" ? "folder" : "web"}`} checked={side === own} disabled={Boolean(line.locked)} onChange={() => setPicks((current) => ({ ...current, [id]: own }))} /> <span>{value(data)}</span></label></td>;
                  return <tr key={line.key}><td>{line.what} <span className={`pill ${BY[line.by][0]}`}>{BY[line.by][1]}</span>{line.locked && <small className="muted">{line.locked}</small>}</td>{cell("file", line.file)}{cell("web", line.web)}</tr>;
                })}</tbody>
              </table></div>
            </fieldset>
          ))}
          {scan.issues.length > 0 && <fieldset className="mf-diff" disabled={Boolean(running)}>
            <legend>File đã sửa nhưng web không lấy được</legend>
            <div className="table-scroll"><table className="pj-table">
              <thead><tr><th>File</th><th>Lý do</th><th>Xử lý</th></tr></thead>
              <tbody>{scan.issues.map((item) => <tr key={item.name}><td>{item.name}</td><td>{item.text}</td><td><select aria-label={`Xử lý ${item.name}`} value={overwrite.has(item.name) ? "web" : "keep"} onChange={(event) => { const next = new Set(overwrite); if (event.target.value === "web") next.add(item.name); else next.delete(item.name); setOverwrite(next); }}><option value="keep">Giữ file bạn sửa</option><option value="web">Ghi đè bằng dữ liệu web</option></select></td></tr>)}</tbody>
            </table></div>
          </fieldset>}
          {scan.notes.map((text) => <p key={text} className="mf-note">{text}</p>)}
          {scan.others > 0 && <p className="muted">{scan.others} file khác trong folder không thuộc bộ file của web: không đọc, không sửa.</p>}
        </div>
        <footer>
          <span className="mf-sum" role="status">{running || (lines.length ? `${toWeb} chỗ đưa lên web, ${toFile} chỗ ghi vào file` : "Ghi lại bộ file theo dữ liệu web")}</span>
          <button type="button" className="button" disabled={Boolean(running)} onClick={close}>Hủy</button>
          <button type="button" className="button primary" disabled={Boolean(running)} onClick={() => void apply()}><SyncIcon size={15} aria-hidden="true" /> Cập nhật</button>
        </footer>
      </section>
    </div>
  );
}
