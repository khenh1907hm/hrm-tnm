"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { loadPdfjs } from "../../../lib/pdfjs";
import { parseProfile, parseReport, type MonthlyProfile, type MonthlyReport } from "../../../modules/projects/monthlyReport";
import type { DeckImage } from "../../../modules/projects/monthlyDeck";
import { reportTemplate, type ReportTemplate } from "../../../modules/projects/reportTemplates";
import { parseToolCheck, type ImportedPhoto, type ToolCheck } from "../../../modules/projects/toolCheck";

/** Gọi Supabase cho Báo cáo họp tháng (bảng monthly_report_profiles, monthly_reports, kho ảnh monthly-report-photos). */
export const PHOTO_BUCKET = "monthly-report-photos";
export const TOOL_BUCKET = "tool-check-photos";
export const INSPECTION_BUCKET = "site-inspection-photos";
type Row = Record<string, unknown>;
const uid = () => crypto.randomUUID();

function client() {
  const value = getSupabaseClient();
  if (!value) throw new Error("Báo cáo tháng cần đăng nhập (chế độ thật).");
  return value;
}
const fail = (error: { message: string } | null) => {
  if (!error) return;
  throw new Error(error.message.includes("row-level security") ? "Chỉ người phụ trách dự án, chỉ huy trưởng, kỹ sư, an toàn dự án hoặc Admin được sửa báo cáo tháng." : error.message);
};

export async function canEdit(projectId: string): Promise<boolean> {
  const { data } = await client().rpc("manpower_can_edit", { p_project: projectId });
  return data === true;
}

/** Phần khai của dự án đang lưu; mẫu báo cáo nằm cùng chỗ, ở khóa `template`. */
async function profileDoc(projectId: string): Promise<Row> {
  const { data, error } = await client().from("monthly_report_profiles").select("doc").eq("project_id", projectId).maybeSingle();
  fail(error);
  return ((data as Row | null)?.doc ?? {}) as Row;
}
async function writeProfileDoc(projectId: string, doc: Row): Promise<void> {
  const { data: auth } = await client().auth.getUser();
  const { error } = await client().from("monthly_report_profiles").upsert({ project_id: projectId, doc, updated_by: auth.user?.id ?? null });
  fail(error);
}
/** saved: đã khai thông tin dự án (mới chỉ chọn mẫu báo cáo thì chưa tính). */
export async function getProfile(projectId: string, project: { name: string; customerName: string }): Promise<{ profile: MonthlyProfile; saved: boolean; template: ReportTemplate }> {
  const doc = await profileDoc(projectId);
  return { profile: parseProfile(doc, project), saved: Object.keys(doc).some((key) => key !== "template"), template: reportTemplate(doc.template) };
}
/** Lưu thông tin dự án, giữ nguyên mẫu báo cáo đang chọn. */
export async function saveProfile(projectId: string, profile: MonthlyProfile): Promise<void> {
  const { template } = await profileDoc(projectId);
  await writeProfileDoc(projectId, { ...profile, ...(template ? { template } : {}) });
}
export const getTemplate = async (projectId: string): Promise<ReportTemplate> => reportTemplate((await profileDoc(projectId)).template);
/** Chọn mẫu báo cáo của dự án, giữ nguyên thông tin đã khai. */
export async function saveTemplate(projectId: string, id: string): Promise<void> {
  await writeProfileDoc(projectId, { ...await profileDoc(projectId), template: id });
}

export async function getReport(projectId: string, month: string): Promise<MonthlyReport | null> {
  const { data, error } = await client().from("monthly_reports").select("doc").eq("project_id", projectId).eq("month", month).maybeSingle();
  fail(error);
  return data ? parseReport((data as Row).doc, month, uid) : null;
}
/** Bản gần nhất trước tháng này (để chép danh sách thiết bị, ghi chú). */
export async function previousReport(projectId: string, month: string): Promise<MonthlyReport | null> {
  const { data, error } = await client().from("monthly_reports").select("month, doc").eq("project_id", projectId).lt("month", month).order("month", { ascending: false }).limit(1).maybeSingle();
  fail(error);
  return data ? parseReport((data as Row).doc, String((data as Row).month), uid) : null;
}
export async function saveReport(projectId: string, report: MonthlyReport): Promise<void> {
  const { data: auth } = await client().auth.getUser();
  const { error } = await client().from("monthly_reports").upsert({ project_id: projectId, month: report.month, doc: report, updated_by: auth.user?.id ?? null }, { onConflict: "project_id,month" });
  fail(error);
}

/** Thu nhỏ ảnh (cạnh dài 1600 px, JPEG) rồi tải lên <dự án>/<người tải>/…; trả về đường dẫn trong kho. */
export async function uploadPhoto(projectId: string, file: Blob): Promise<string> {
  const supabase = client();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  const context = canvas.getContext("2d")!;
  context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height);
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Không đọc được ảnh.")), "image/jpeg", 0.85));
  const path = `${projectId}/${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Chưa tải được ảnh: ${error.message}`);
  return path;
}
export async function removePhoto(path: string) { await client().storage.from(PHOTO_BUCKET).remove([path]); }

export async function signedUrls(bucket: string, paths: readonly string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data } = await client().storage.from(bucket).createSignedUrls(list, 3600);
  return Object.fromEntries((data ?? []).filter((item) => item.path && item.signedUrl).map((item) => [item.path!, item.signedUrl as string]));
}

export async function toolChecks(projectId: string): Promise<ToolCheck[]> {
  const { data, error } = await client().from("tool_checks").select("id, check_date, checked_by, rows, updated_at").eq("project_id", projectId).order("check_date", { ascending: true }).limit(500);
  fail(error);
  return ((data ?? []) as Row[]).map((row) => parseToolCheck(row));
}

/** Ảnh trong file Tool check → kho ảnh. */
export async function uploadToolPhoto(projectId: string, photo: ImportedPhoto): Promise<string> {
  const { data: auth } = await client().auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  const { uploadImported } = await import("../projects/ToolChecksTab");
  return uploadImported(projectId, auth.user.id, photo);
}
export async function saveToolCheck(projectId: string, id: string | null, check: Pick<ToolCheck, "date" | "checkedBy" | "rows">): Promise<void> {
  const record = { project_id: projectId, check_date: check.date, checked_by: check.checkedBy.trim(), rows: check.rows };
  const table = client().from("tool_checks");
  const { error } = id ? await table.update(record).eq("id", id).select("id").single() : await table.insert(record).select("id").single();
  fail(error);
}

/** Ảnh trong kho → data URL thu nhỏ (cạnh dài `max` px) để chèn PowerPoint. Lỗi thì bỏ qua ảnh đó. */
export async function loadImages(items: readonly { bucket: string; path: string }[], max = 1400, onProgress?: (done: number, total: number) => void): Promise<Map<string, DeckImage>> {
  const out = new Map<string, DeckImage>();
  const byBucket = new Map<string, string[]>();
  for (const item of items) if (item.path) byBucket.set(item.bucket, [...(byBucket.get(item.bucket) ?? []), item.path]);
  const urls: Record<string, string> = {};
  for (const [bucket, paths] of byBucket) Object.assign(urls, await signedUrls(bucket, paths));
  const all = Object.entries(urls);
  let done = 0;
  for (const [path, url] of all) {
    try { out.set(path, await imageFromBlob(await (await fetch(url)).blob(), max)); } catch { /* ảnh lỗi: bỏ qua */ }
    onProgress?.(++done, all.length);
  }
  return out;
}

export async function imageFromBlob(blob: Blob, max = 1400, type: "image/jpeg" | "image/png" = "image/jpeg"): Promise<DeckImage> {
  const bitmap = await createImageBitmap(blob);
  const scale = Math.min(1, max / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale)); canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d")!;
  if (type === "image/jpeg") { context.fillStyle = "#fff"; context.fillRect(0, 0, canvas.width, canvas.height); }
  context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return { data: canvas.toDataURL(type, 0.85), width: canvas.width, height: canvas.height };
}

export async function publicImage(path: string): Promise<DeckImage | null> {
  try {
    const response = await fetch(path);
    return response.ok ? await imageFromBlob(await response.blob(), 600, "image/png") : null;
  } catch { return null; }
}

export const isPdf = (file: File) => file.type === "application/pdf" || /\.pdf$/i.test(file.name);
const MAX_PDF_PAGES = 30;
/** Mỗi trang của file PDF (bản vẽ) thành một ảnh JPEG nền trắng. */
export async function pdfPages(file: File, longest = 2200): Promise<Blob[]> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  try {
    const doc = await task.promise.catch((error: unknown) => { throw new Error((error as { name?: string })?.name === "PasswordException" ? `${file.name} có mật khẩu nên web không đọc được.` : `Không mở được ${file.name}.`); });
    if (doc.numPages > MAX_PDF_PAGES) throw new Error(`${file.name} có ${doc.numPages} trang, tối đa ${MAX_PDF_PAGES} trang mỗi lần. Tách bớt trang rồi thử lại.`);
    const out: Blob[] = [];
    for (let number = 1; number <= doc.numPages; number += 1) {
      const page = await doc.getPage(number), base = page.getViewport({ scale: 1 }), viewport = page.getViewport({ scale: longest / Math.max(base.width, base.height) });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      await page.render({ canvas, viewport, background: "#ffffff", intent: "print" }).promise;
      out.push(await new Promise<Blob>((resolve, reject) => canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error(`Không đọc được trang ${number} của ${file.name}.`))), "image/jpeg", 0.92)));
      canvas.width = 0; canvas.height = 0;
    }
    return out;
  } finally { void task.destroy(); }
}

/** Trang đầu của một PDF → ảnh PNG (dùng cho sơ đồ tổ chức). */
export async function pdfToImage(bytes: Uint8Array, width = 2400): Promise<DeckImage> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: bytes });
  const doc = await task.promise;
  try {
    const page = await doc.getPage(1);
    const base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: width / base.width });
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
    await page.render({ canvas, viewport }).promise;
    return { data: canvas.toDataURL("image/png"), width: canvas.width, height: canvas.height };
  } finally { void task.destroy(); }
}
