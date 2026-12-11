import JSZip from "jszip";
import { newId, type Checklist, type ChecklistGroup, type ChecklistPart, type ChecklistRow } from "./types";

/**
 * Đọc lại file Word báo cáo bảo trì cũ (mẫu "SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK" + "PHOTO REPORT"):
 * số lần kiểm tra, ngày, bảng kiểm tra và ảnh theo từng mục (mỗi dòng ảnh = một cặp Trước / Sau).
 * Đọc thẳng XML trong .docx (không cần trình duyệt) để chạy được cả trong kiểm thử.
 */
export type ImportedImage = { bytes: Uint8Array; ext: "jpeg" | "png" | "gif" | "webp" };
export type ImportedPhotoGroup = { description: string; slots: (ImportedImage | null)[] };
export type ImportedReport = {
  inspectionNo: number | null;
  reportDate: string | null;
  checklist: Checklist;
  photoGroups: ImportedPhotoGroup[];
  /** Số dòng kiểm tra và số ảnh đọc được, để hỏi lại người dùng trước khi nhập. */
  rowCount: number;
  photoCount: number;
};

type Cell = { text: string; span: number; merged: boolean; blips: string[]; sym: boolean };

const decode = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, "\"").replace(/&apos;/g, "'").replace(/&amp;/g, "&");

/** Chữ trong một đoạn XML: mỗi đoạn văn (w:p) một dòng, w:br / w:tab thành xuống dòng / cách. */
function textOf(xml: string): string {
  return xml.split(/<\/w:p>/).map((p) => {
    let out = "";
    const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:br\b[^>]*\/>|<w:tab\b[^>]*\/>/g;
    for (let m = re.exec(p); m; m = re.exec(p)) out += m[1] !== undefined ? decode(m[1]) : m[0].startsWith("<w:br") ? "\n" : " ";
    return out;
  }).map((line) => line.replace(/[ \t]+$/g, "")).join("\n").replace(/^\n+|\n+$/g, "").replace(/\n{2,}/g, "\n");
}

/** Phần tử con cùng cấp (không lấy phần lồng bên trong, ví dụ bảng trong ô). */
function children(xml: string, tag: string): string[] {
  const out: string[] = [];
  const open = new RegExp(`<${tag}(?=[\\s>/])`, "g");
  const any = new RegExp(`<(/?)${tag}(?=[\\s>/])[^>]*?(/?)>`, "g");
  for (let m = open.exec(xml); m; m = open.exec(xml)) {
    any.lastIndex = m.index;
    let depth = 0;
    let end = -1;
    for (let t = any.exec(xml); t; t = any.exec(xml)) {
      if (t[2] === "/") { if (depth === 0) { end = any.lastIndex; break; } continue; }
      depth += t[1] === "/" ? -1 : 1;
      if (depth === 0) { end = any.lastIndex; break; }
    }
    if (end < 0) break;
    out.push(xml.slice(m.index, end));
    open.lastIndex = end;
  }
  return out;
}

function cellsOf(row: string): Cell[] {
  return children(row, "w:tc").map((tc) => {
    const span = Number(/<w:gridSpan\s+w:val="(\d+)"/.exec(tc)?.[1] ?? 1);
    const vm = /<w:vMerge(?:\s+w:val="(\w+)")?\s*\/>/.exec(tc);
    const blips: string[] = [];
    const re = /<a:blip\b[^>]*r:embed="([^"]+)"/g;
    for (let m = re.exec(tc); m; m = re.exec(tc)) if (m[1]) blips.push(m[1]);
    return { text: textOf(tc), span, merged: Boolean(vm) && vm?.[1] !== "restart", blips, sym: /<w:sym\b/.test(tc) };
  });
}

const PART = /^[IVX]+\s*[.)]\s*\S/;
const norm = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

function parseSummary(rows: Cell[][]): { checklist: Checklist; rowCount: number } {
  const parts: ChecklistPart[] = [];
  let part: ChecklistPart | null = null;
  let group: ChecklistGroup | null = null;
  let lastItem = "";
  let rowCount = 0;
  const ensurePart = () => part ?? (parts.push(part = { id: newId(), title: "", groups: [] }), part);
  const ensureGroup = () => group ?? (ensurePart().groups.push(group = { id: newId(), title: "", rows: [] }), group);
  for (const cells of rows) {
    const filled = cells.filter((c) => c.text);
    // Dòng tiêu đề: ô đầu gộp nhiều cột (hoặc bảng ít cột), các ô còn lại trống
    const titleRow = (cells.length < 4 || (cells[0]?.span ?? 1) >= 2) && cells.slice(1).every((c) => !c.text && !c.sym);
    if (titleRow) {
      // Dòng tiêu đề trải cả bảng: "I. MECHANICAL…" là phần, còn lại là nhóm
      const title = filled.map((c) => c.text).join(" ").trim();
      if (!title) continue;
      if (PART.test(title)) { parts.push(part = { id: newId(), title, groups: [] }); group = null; }
      else { ensurePart().groups.push(group = { id: newId(), title, rows: [] }); }
      lastItem = "";
      continue;
    }
    const [item, work, check, result, proposal, remark] = cells as [Cell, Cell, Cell, Cell, Cell?, Cell?];
    // Ô "Item" gộp dọc: dòng tiếp theo để trống tên mục (giống cách app gộp ô khi xuất Word)
    const itemText = item.merged && lastItem ? "" : item.text;
    if (!item.merged) lastItem = item.text;
    const row: ChecklistRow = {
      id: newId(), item: itemText, work: work?.text ?? "", checked: Boolean(check?.text || check?.sym),
      result: result?.text ?? "", proposal: proposal?.text ?? "", remark: remark?.text ?? "",
    };
    if (!row.item && !row.work && !row.result && !row.proposal && !row.remark && !row.checked) continue;
    ensureGroup().rows.push(row);
    rowCount += 1;
  }
  return { checklist: { parts: parts.filter((p) => p.title || p.groups.length) }, rowCount };
}

async function loadImages(zip: JSZip): Promise<(rid: string) => Promise<ImportedImage | null>> {
  const rels = (await zip.file("word/_rels/document.xml.rels")?.async("string")) ?? "";
  const target = new Map<string, string>();
  const re = /<Relationship\b[^>]*>/g;
  for (let m = re.exec(rels); m; m = re.exec(rels)) {
    const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
    const to = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
    if (id && to) target.set(id, to);
  }
  const cache = new Map<string, Promise<ImportedImage | null>>();
  return (rid) => {
    const to = target.get(rid);
    if (!to) return Promise.resolve(null);
    const path = to.startsWith("/") ? to.slice(1) : `word/${to.replace(/^\.\//, "")}`;
    const ext = path.split(".").pop()?.toLowerCase() ?? "";
    const kind = ext === "jpg" || ext === "jpeg" ? "jpeg" : ext === "png" ? "png" : ext === "gif" ? "gif" : ext === "webp" ? "webp" : null;
    if (!kind) return Promise.resolve(null); // EMF/WMF…: trình duyệt không đọc được, bỏ qua
    let entry = cache.get(path);
    if (!entry) {
      entry = (async () => {
        const file = zip.file(path);
        return file ? { bytes: await file.async("uint8array"), ext: kind } : null;
      })();
      cache.set(path, entry);
    }
    return entry;
  };
}

async function parsePhotos(rows: Cell[][], image: (rid: string) => Promise<ImportedImage | null>): Promise<ImportedPhotoGroup[]> {
  const groups: ImportedPhotoGroup[] = [];
  let current: ImportedPhotoGroup | null = null;
  for (const cells of rows) {
    if (cells.length < 3) continue;
    const [no, desc, ...photoCells] = cells as [Cell, Cell, ...Cell[]];
    // Dòng ảnh tiếp của cùng mục: ô Item / Description gộp dọc, hoặc để trống mà vẫn có ảnh
    const hasPhoto = photoCells.some((c) => c.blips.length);
    const continues = current !== null && (no.merged || desc.merged || (!no.text && !desc.text && hasPhoto));
    if (!continues) {
      if (!no.text && !desc.text && photoCells.every((c) => !c.blips.length)) continue;
      groups.push(current = { description: desc.text, slots: [] });
    }
    const pair = await Promise.all(photoCells.slice(0, 2).map((c) => (c.blips[0] ? image(c.blips[0]) : Promise.resolve(null))));
    while (pair.length < 2) pair.push(null);
    current!.slots.push(...pair);
  }
  // Bỏ cặp trống ở cuối mỗi mục
  for (const g of groups) while (g.slots.length > 2 && g.slots.at(-1) === null && g.slots.at(-2) === null) g.slots.splice(-2, 2);
  return groups;
}

export async function parseMaintenanceDocx(data: ArrayBuffer | Uint8Array): Promise<ImportedReport> {
  const zip = await JSZip.loadAsync(data);
  const xml = await zip.file("word/document.xml")?.async("string");
  if (!xml) throw new Error("Không phải file Word (.docx).");
  const body = /<w:body>([\s\S]*)<\/w:body>/.exec(xml)?.[1] ?? xml;
  const all = textOf(body);
  const no = /Inspection\s*No\.?\s*:?\s*(\d{1,3})\s*\/\s*(\d{4})/i.exec(all);
  const date = /Date\s*:?\s*(\d{1,2})\s*[-/.]\s*(\d{1,2})\s*[-/.]\s*(\d{4})/i.exec(all);
  const reportDate = date ? `${date[3]}-${(date[2] ?? "").padStart(2, "0")}-${(date[1] ?? "").padStart(2, "0")}` : null;

  const image = await loadImages(zip);
  const summaryRows: Cell[][] = [];
  const photoRows: Cell[][] = [];
  let mode: "summary" | "photo" | null = null;
  for (const tbl of children(body, "w:tbl")) {
    for (const tr of children(tbl, "w:tr")) {
      const cells = cellsOf(tr);
      const head = norm(cells.map((c) => c.text).join(" | "));
      // Dòng tiêu đề (có thể lặp lại đầu mỗi trang): chuyển chế độ, không lấy làm dữ liệu
      if (head.includes("specific works")) { mode = "summary"; continue; }
      if (head.includes("description") && head.includes("photo")) { mode = "photo"; continue; }
      if (mode === "summary") summaryRows.push(cells);
      else if (mode === "photo") photoRows.push(cells);
    }
  }
  if (!mode) throw new Error("Không thấy bảng kiểm tra (cột Specific Works) hay bảng ảnh (cột Description / Photo) trong file.");
  const { checklist, rowCount } = parseSummary(summaryRows);
  const photoGroups = await parsePhotos(photoRows, image);
  return {
    inspectionNo: no ? Number(no[1]) : null, reportDate, checklist, photoGroups, rowCount,
    photoCount: photoGroups.reduce((n, g) => n + g.slots.filter(Boolean).length, 0),
  };
}
