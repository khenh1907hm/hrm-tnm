"use client";
import { useState } from "react";
import { FolderSync as SyncIcon, X } from "lucide-react";
import {
  FILE_SECTIONS, MANIFEST, SECTION_LABEL, SET_FILES, diffSet, diffTools, equalSet, moveTo, parseManifest, peopleOf, toolsOf,
  type Manifest, type SetData, type SetEntry, type SetKind, type SetLine, type SetSection,
} from "../../../modules/projects/folderSet";
import type { ImportedCheck } from "../../../modules/projects/toolCheck";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import { monthLabel, type MonthlyState } from "./useMonthlyReport";

/** Một phần người dùng đã sửa trong file, chờ chọn lấy theo file hay giữ theo web. */
type Change = { id: string; name: string; label: string; lines: SetLine[]; changed: "file" | "both"; section?: SetSection; data?: Partial<SetData>; tools?: ImportedCheck & { date: string } };
/** File đã sửa mà web không lấy được: giữ file đó hoặc ghi đè. */
type Issue = { name: string; text: string };
export type SyncScan = { month: string; changes: Change[]; issues: Issue[] };

const KINDS = Object.keys(SET_FILES) as SetKind[];
const numbered = (kind: SetKind, index: number) => (index ? SET_FILES[kind].replace(/(\.[^.]+)$/, ` (${index + 1})$1`) : SET_FILES[kind]);
/** File thuộc bộ: đúng tên cố định, có thể kèm (2), (3). File khác trong folder không động tới. */
const kindOfName = (name: string) => KINDS.find((kind) => { const [, base, ext] = /^(.*)(\.[^.]+)$/.exec(SET_FILES[kind])!; return name.toLowerCase().endsWith(ext!) && new RegExp(`^${base!.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}( \\(\\d+\\))?$`, "i").test(name.slice(0, -ext!.length)); }) ?? null;
const hashOf = async (bytes: ArrayBuffer | Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as BufferSource))].map((value) => value.toString(16).padStart(2, "0")).join("");
const message = (error: unknown) => (error instanceof Error && error.message ? error.message : "Không đọc được file.");
const readManifest = async (handle: folder.FolderHandle) => { const bytes = await folder.readOwnFile(handle, MANIFEST); return parseManifest(bytes && new TextDecoder().decode(bytes)); };

/** Quét folder: file nào trong bộ đã sửa từ lần ghi trước và sửa chỗ nào. */
export async function scanSet(handle: folder.FolderHandle, m: MonthlyState): Promise<SyncScan> {
  const { readSetFile } = await import("../../../modules/projects/folderSetFiles");
  const { parseToolCheckWorkbook } = await import("../../../modules/projects/toolCheck");
  const { month } = m;
  const web = m.setNow();
  const manifest = await readManifest(handle);
  const changes: Change[] = [], issues: Issue[] = [];
  let people: { name: string; exact: boolean } | null = null;
  for (const name of (await folder.rootFiles(handle)).sort()) {
    const kind = kindOfName(name);
    if (!kind) continue;
    const bytes = (await folder.readOwnFile(handle, name))!;
    const entry = manifest.files[name];
    if (entry && entry.hash === await hashOf(bytes)) continue;
    try {
      if (kind === "tools") {
        const file = await parseToolCheckWorkbook(bytes);
        const date = file.date ?? "";
        const tools = { date, checkedBy: file.checkedBy, rows: file.rows.map((row) => ({ serial: row.serial, subcon: row.subcon.replace(/\s+/g, " ").trim(), result: row.result, note: row.note.replace(/\s+/g, " ").trim(), photos: Object.keys(row.images).length })) };
        if (entry?.tools && JSON.stringify(entry.tools) === JSON.stringify(tools)) continue;
        if (!date) throw new Error("Chưa ghi ngày kiểm tra (Checking date).");
        if (date.slice(0, 7) !== month) throw new Error(`Phiếu của tháng ${monthLabel(date)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        const found = diffTools(m.checkOf(date), tools, entry?.tools);
        if (found) changes.push({ id: name, name, label: "Tool check", ...found, tools: { ...file, date } });
        continue;
      }
      if (!FILE_SECTIONS[kind]) throw new Error("Web không đọc ngược được loại file này; sửa nội dung ở trên web.");
      const read = await readSetFile(kind, bytes, entry?.month ?? month);
      if (entry?.data && read.month === entry.month && equalSet(entry.data, read.data)) continue;
      if (kind === "manpowerNext" || kind === "manpower") {
        if (read.month > month) throw new Error(`Manpower Chart của tháng ${monthLabel(read.month)}. Muốn đưa lên web thì chọn tháng đó rồi cập nhật.`);
        // Hai file Manpower cùng sửa: lấy file đúng tháng đang chọn
        const exact = read.month === month;
        if (people) {
          if (people.exact || !exact) throw new Error(`Đã lấy số người từ "${people.name}".`);
          const other = people.name;
          changes.splice(0, changes.length, ...changes.filter((item) => item.section !== "people"));
          issues.push({ name: other, text: `Đã lấy số người từ "${name}".` });
        }
        people = { name, exact };
      }
      const base = entry?.data && moveTo(entry.data, entry.data, entry.month, month);
      const data = moveTo(read.data, entry?.data, read.month, month);
      for (const diff of diffSet(web, data, base)) changes.push({ id: `${name}|${diff.section}`, name, label: SECTION_LABEL[diff.section], ...diff, data });
    } catch (error) { issues.push({ name, text: message(error) }); }
  }
  return { month, changes, issues };
}

/** Ghi đè cả bộ file bằng dữ liệu tháng đang chọn. keep: file để nguyên. */
async function writeSet(handle: folder.FolderHandle, m: MonthlyState, keep: ReadonlySet<string>, onProgress: (text: string) => void): Promise<number> {
  const { buildContentWorkbook } = await import("../../../modules/projects/folderSetFiles");
  const now = m.setNow();
  const files = await m.monthFiles(false);
  const manifest = await readManifest(handle);
  const next: Manifest = { version: 1, files: {} };
  const count = new Map<SetKind, number>();
  const items: { name: string; bytes: Uint8Array; entry: Omit<SetEntry, "hash"> }[] = files.map((file) => {
    const index = count.get(file.kind) ?? 0;
    count.set(file.kind, index + 1);
    const { kind, bytes } = file;
    const data: Partial<SetData> | undefined = kind === "manpower" ? { people: now.people } : kind === "manpowerNext" ? { people: peopleOf(m.ready!.manpowerNext) } : kind === "equipment" ? { equipment: now.equipment } : kind === "battery" ? { battery: now.battery } : undefined;
    return { name: numbered(kind, index), bytes, entry: { kind, month: kind === "manpowerNext" ? m.N : m.month, ...(data ? { data } : {}), ...(file.check ? { tools: toolsOf(file.check) } : {}) } };
  });
  items.push({ name: SET_FILES.content, bytes: await buildContentWorkbook(now), entry: { kind: "content", month: m.month, data: { plan: now.plan, other: now.other } } });

  const failed: string[] = [];
  let done = 0;
  for (const [index, { name, bytes, entry }] of items.entries()) {
    onProgress(`Đang ghi ${index + 1}/${items.length}…`);
    const old = manifest.files[name];
    if (keep.has(name)) { if (old) next.files[name] = old; continue; }
    try {
      await folder.writeOwnFile(handle, name, bytes);
      next.files[name] = { ...entry, hash: await hashOf(bytes) };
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

type Run = (label: string, work: () => Promise<void>) => Promise<void>;
type SyncProps = { handle: folder.FolderHandle; latest: () => MonthlyState; setBusy: (text: string) => void; setNotice: Notify };

/** Lưu phần đã chọn vào báo cáo tháng đang mở rồi ghi cả bộ file. */
export async function applySync(props: SyncProps, scan: SyncScan, taken: readonly Change[], keep: ReadonlySet<string>) {
  const m = props.latest();
  if (m.month !== scan.month) throw new Error("Đã đổi sang tháng khác. Bấm Cập nhật folder lần nữa.");
  const { revision } = m;
  const saved = await m.takeSet(
    Object.assign({}, ...taken.flatMap((item) => item.section && item.data ? [{ [item.section]: item.data[item.section] }] : [])) as Partial<SetData>,
    taken.flatMap((item) => (item.section ? [item.section] : [])),
    taken.flatMap((item) => (item.tools ? [item.tools] : [])),
  );
  // Chờ trang nhận dữ liệu vừa lưu rồi mới dựng file
  for (let turn = 0; saved && props.latest().revision === revision; turn += 1) {
    if (turn > 100) throw new Error("Đã lưu lên web nhưng chưa tải lại được dữ liệu để ghi folder. Bấm Cập nhật folder lần nữa.");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  const now = props.latest();
  if (now.month !== scan.month) throw new Error("Đã lưu lên web. Bạn vừa đổi tháng nên folder chưa được ghi; bấm Cập nhật folder lần nữa.");
  const count = await writeSet(props.handle, now, keep, props.setBusy);
  props.setNotice(`Đã cập nhật ${count} file trong folder theo tháng ${monthLabel(now.month)}${taken.length ? " và đưa chỗ sửa lên web" : ""}.${keep.size ? ` Giữ nguyên ${keep.size} file.` : ""}`, "success");
}

export function SyncPanel(props: SyncProps & { scan: SyncScan; busy: boolean; run: Run; onClose: () => void }) {
  const { scan } = props;
  const [web, setWeb] = useState<ReadonlySet<string>>(new Set());
  const [overwrite, setOverwrite] = useState<ReadonlySet<string>>(new Set());
  const toggle = (set: ReadonlySet<string>, key: string, on: boolean) => { const next = new Set(set); if (on) next.add(key); else next.delete(key); return next; };
  const names = [...new Set([...scan.changes, ...scan.issues].map((item) => item.name))];
  const apply = () => props.run("Đang cập nhật…", async () => {
    await applySync(props, scan, scan.changes.filter((item) => !web.has(item.id)), new Set(scan.issues.filter((item) => !overwrite.has(item.name)).map((item) => item.name)));
    props.onClose();
  });
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>{names.length} file đã sửa trong folder</h2><button type="button" className="button" aria-label="Đóng" disabled={props.busy} onClick={props.onClose}><X size={15} aria-hidden="true" /></button></div>
      <p className="muted mr-note">Chỗ sửa chỉ đưa vào báo cáo tháng <b>{monthLabel(scan.month)}</b>. Các tháng khác trên web giữ nguyên.</p>
      <div className="mr-body">
        {scan.changes.map((item) => (
          <fieldset key={item.id} className="mf-diff">
            <legend>{item.name} <small className="muted">{item.label}</small> {item.changed === "both" && <span className="pill warn">Web cũng khác, kiểm tra lại</span>}</legend>
            <div className="table-scroll"><table className="pj-table">
              <thead><tr><th>Mục</th>
                <th><label><input type="radio" name={`mf-${item.id}`} checked={!web.has(item.id)} onChange={() => setWeb(toggle(web, item.id, false))} /> Lấy theo file</label></th>
                <th><label><input type="radio" name={`mf-${item.id}`} checked={web.has(item.id)} onChange={() => setWeb(toggle(web, item.id, true))} /> Giữ theo web</label></th></tr></thead>
              <tbody>{item.lines.map((line) => <tr key={line.what}><td>{line.what}</td><td className={web.has(item.id) ? "" : "is-picked"}>{line.file || "(không có)"}</td><td className={web.has(item.id) ? "is-picked" : ""}>{line.web || "(không có)"}</td></tr>)}</tbody>
            </table></div>
          </fieldset>
        ))}
        {scan.issues.length > 0 && <fieldset className="mf-diff">
          <legend>File đã sửa nhưng không đưa lên web được</legend>
          <div className="table-scroll"><table className="pj-table">
            <thead><tr><th>File</th><th>Lý do</th><th>Xử lý</th></tr></thead>
            <tbody>{scan.issues.map((item) => <tr key={item.name}><td>{item.name}</td><td>{item.text}</td><td><select aria-label={`Xử lý ${item.name}`} value={overwrite.has(item.name) ? "web" : "keep"} onChange={(event) => setOverwrite(toggle(overwrite, item.name, event.target.value === "web"))}><option value="keep">Giữ file bạn sửa</option><option value="web">Ghi đè bằng dữ liệu web</option></select></td></tr>)}</tbody>
          </table></div>
        </fieldset>}
        <div className="button-row"><button type="button" className="button primary" disabled={props.busy} onClick={() => void apply()}><SyncIcon size={15} aria-hidden="true" /> Cập nhật</button></div>
      </div>
    </section>
  );
}
