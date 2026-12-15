"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { loadPdfjs } from "../../../lib/pdfjs";
import { landscapeCrop, nextFromPrevious, parseChecklist, parsePhotoGroups, type Checklist, type MaintenancePhoto, type MaintenanceProject, type MaintenanceReport, type PhotoGroup } from "../../../modules/maintenance/types";

/** Báo cáo bảo trì M&E: bảng maintenance_reports, kho ảnh maintenance-photos (<báo cáo>/<người tải>/…). */
const BUCKET = "maintenance-photos";
type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));

function client() {
  const value = getSupabaseClient();
  if (!value) throw new Error("Báo cáo bảo trì cần đăng nhập (chế độ thật).");
  return value;
}
/** Chế độ demo (chưa cấu hình Supabase): giữ báo cáo và ảnh trong bộ nhớ trình duyệt để thử công cụ. */
const demo = { reports: new Map<string, MaintenanceReport>(), photos: new Map<string, Blob>() };
const isDemo = () => getSupabaseClient() === null;
const DEMO_PROJECT: MaintenanceProject = { projectId: "demo-project", code: "DEMO", name: "MUFG Office Relocation", customerName: "Obayashi Viet Nam Corporation", status: "active" };
const stamp = () => new Date().toISOString();
const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };

const toReport = (row: Row): MaintenanceReport => ({
  id: str(row.id), projectId: str(row.project_id), inspectionNo: Number(row.inspection_no ?? 1), reportDate: str(row.report_date),
  checklist: parseChecklist(row.checklist), photoGroups: parsePhotoGroups(row.photo_groups),
  createdByName: str(row.created_by_name), updatedByName: str(row.updated_by_name), createdAt: str(row.created_at), updatedAt: str(row.updated_at),
});

export async function maintenanceProjects(): Promise<MaintenanceProject[]> {
  if (isDemo()) return [DEMO_PROJECT];
  const { data, error } = await client().rpc("maintenance_report_projects");
  fail(error);
  return ((data ?? []) as Row[]).map((row) => ({ projectId: str(row.project_id), code: str(row.code), name: str(row.name), customerName: str(row.customer_name), status: str(row.status), kind: str(row.kind) || "construction" }));
}
export async function listReports(projectId: string): Promise<MaintenanceReport[]> {
  if (isDemo()) return [...demo.reports.values()].filter((r) => r.projectId === projectId).sort((a, b) => b.reportDate.localeCompare(a.reportDate) || b.createdAt.localeCompare(a.createdAt));
  const { data, error } = await client().from("maintenance_reports").select("*").eq("project_id", projectId)
    .order("report_date", { ascending: false }).order("created_at", { ascending: false }).limit(100);
  fail(error);
  return ((data ?? []) as Row[]).map(toReport);
}
export async function getReport(id: string): Promise<MaintenanceReport | null> {
  if (isDemo()) return demo.reports.get(id) ?? null;
  const { data, error } = await client().from("maintenance_reports").select("*").eq("id", id).maybeSingle();
  fail(error);
  return data ? toReport(data as Row) : null;
}

/** Báo cáo mới: chép danh mục + kết quả của báo cáo gần nhất (không chép ảnh), số lần = lần trước + 1 trong cùng năm. */
export async function createReport(projectId: string, reportDate: string, previous: MaintenanceReport | null): Promise<MaintenanceReport> {
  const sameYear = previous && previous.reportDate.slice(0, 4) === reportDate.slice(0, 4);
  if (isDemo()) {
    const now = stamp();
    const created: MaintenanceReport = { id: crypto.randomUUID(), projectId, inspectionNo: sameYear ? previous.inspectionNo + 1 : 1, reportDate, ...nextFromPrevious(previous), createdByName: "Demo", updatedByName: "Demo", createdAt: now, updatedAt: now };
    demo.reports.set(created.id, created);
    return created;
  }
  const { data, error } = await client().from("maintenance_reports").insert({
    project_id: projectId, report_date: reportDate, inspection_no: sameYear ? previous.inspectionNo + 1 : 1,
    ...(({ checklist, photoGroups }) => ({ checklist, photo_groups: photoGroups }))(nextFromPrevious(previous)),
  }).select("*").single();
  fail(error);
  return toReport(data as Row);
}

export type ReportPatch = { inspectionNo: number; reportDate: string; checklist: Checklist; photoGroups: PhotoGroup[] };
/**
 * Lưu cả báo cáo; chỉ ghi khi bản trên máy chủ chưa bị ai sửa sau lần mình tải (updated_at khớp).
 * Trả về bản mới, hoặc null nếu người khác vừa sửa.
 */
export async function saveReport(id: string, knownUpdatedAt: string, patch: ReportPatch): Promise<MaintenanceReport | null> {
  if (isDemo()) {
    const current = demo.reports.get(id);
    if (!current || current.updatedAt !== knownUpdatedAt) return null;
    const next = { ...current, ...patch, updatedAt: new Date(Math.max(Date.now(), Date.parse(current.updatedAt) + 1)).toISOString() };
    demo.reports.set(id, next);
    return next;
  }
  const { data, error } = await client().from("maintenance_reports").update({
    inspection_no: patch.inspectionNo, report_date: patch.reportDate, checklist: patch.checklist, photo_groups: patch.photoGroups,
  }).eq("id", id).eq("updated_at", knownUpdatedAt).select("*");
  fail(error);
  const rows = (data ?? []) as Row[];
  return rows[0] ? toReport(rows[0]) : null;
}
/** Nghe thay đổi của một báo cáo (người khác lưu): gọi lại với updated_at mới. Trả về hàm hủy. */
export function watchReport(id: string, onChange: (updatedAt: string) => void): () => void {
  const supabase = getSupabaseClient();
  if (!supabase) return () => undefined;
  const channel = supabase.channel(`maintenance-report:${id}:${Math.random().toString(36).slice(2, 8)}`)
    .on("postgres_changes", { event: "UPDATE", schema: "public", table: "maintenance_reports", filter: `id=eq.${id}` }, (payload) => {
      onChange(str((payload.new as Row).updated_at));
    })
    .subscribe();
  return () => { void supabase.removeChannel(channel); };
}
export async function deleteReport(id: string) {
  if (isDemo()) { demo.reports.delete(id); return; }
  const { data, error } = await client().from("maintenance_reports").delete().eq("id", id).select("id");
  fail(error);
  if (!data?.length) throw new Error("Chỉ PM của dự án mới xóa được báo cáo bảo trì.");
}
/** PM của dự án (và Admin) xóa được: máy chủ chặn người khác (xóa 0 dòng). */
export async function canManage(projectId: string): Promise<boolean> {
  if (isDemo()) return true;
  const { data, error } = await client().rpc("maintenance_can_manage", { pid: projectId });
  return !error && data === true;
}

/** Thu nhỏ ảnh (cạnh dài 1600 px, JPEG) rồi tải lên; trả về đường dẫn + kích thước để xếp ảnh trong Word. */
/** Người làm bảo trì của dự án: chỉ PM (và Admin) xem, thêm, bỏ được (máy chủ chặn người khác). */
export type MaintenanceMember = { employeeId: string; name: string; code: string; addedBy: string };
const demoMembers = new Map<string, MaintenanceMember[]>();
export async function listMembers(projectId: string): Promise<MaintenanceMember[]> {
  if (isDemo()) return demoMembers.get(projectId) ?? [];
  const { data, error } = await client().rpc("maintenance_members_of", { pid: projectId });
  fail(error);
  return ((data ?? []) as Row[]).map((r) => ({ employeeId: str(r.employee_id), name: str(r.name), code: str(r.code), addedBy: str(r.added_by_name) }));
}
export async function memberCandidates(projectId: string): Promise<{ employeeId: string; name: string; code: string }[]> {
  if (isDemo()) return [{ employeeId: "demo-1", name: "Nguyễn Văn An", code: "NV001" }, { employeeId: "demo-2", name: "Trần Thị Bình", code: "NV002" }]
    .filter((c) => !(demoMembers.get(projectId) ?? []).some((m) => m.employeeId === c.employeeId));
  const { data, error } = await client().rpc("maintenance_member_candidates", { pid: projectId, q: "" });
  fail(error);
  return ((data ?? []) as Row[]).map((r) => ({ employeeId: str(r.employee_id), name: str(r.name), code: str(r.code) }));
}
export async function addMember(projectId: string, employee: { employeeId: string; name: string; code: string }) {
  if (isDemo()) { demoMembers.set(projectId, [...(demoMembers.get(projectId) ?? []), { ...employee, addedBy: "Demo" }]); return; }
  const { error } = await client().rpc("maintenance_add_member", { pid: projectId, eid: employee.employeeId });
  fail(error);
}
export async function removeMember(projectId: string, employeeId: string) {
  if (isDemo()) { demoMembers.set(projectId, (demoMembers.get(projectId) ?? []).filter((m) => m.employeeId !== employeeId)); return; }
  const { error } = await client().rpc("maintenance_remove_member", { pid: projectId, eid: employeeId });
  fail(error);
}

/** Ảnh bất kỳ (kể cả xoay theo EXIF) → JPEG, cạnh dài tối đa maxSide; landscape = cắt giữa thành khung ngang 4:3. */
async function toJpeg(file: Blob, maxSide: number, quality: number, landscape = false) {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => { throw new Error("Không đọc được ảnh (định dạng chưa hỗ trợ)."); });
  const src = (landscape ? landscapeCrop(bitmap.width, bitmap.height) : null) ?? { originX: 0, originY: 0, width: bitmap.width, height: bitmap.height };
  const scale = Math.min(1, maxSide / Math.max(src.width, src.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(src.width * scale); canvas.height = Math.round(src.height * scale);
  const g = canvas.getContext("2d");
  if (g) { g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); g.drawImage(bitmap, src.originX, src.originY, src.width, src.height, 0, 0, canvas.width, canvas.height); }
  bitmap.close();
  const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Không đọc được ảnh.")), "image/jpeg", quality));
  return { blob, w: canvas.width, h: canvas.height };
}
/** Nén ảnh trước khi đưa vào Word / PDF: cạnh dài 1200 px (hơn 300 dpi ở khổ ô ảnh) nên in vẫn nét; không nhỏ hơn được thì giữ bản gốc. */
export async function compactPhoto(bytes: Uint8Array, size: { w: number; h: number }): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  try {
    const small = await toJpeg(new Blob([bytes as BlobPart]), 1200, 0.78);
    if (small.blob.size < bytes.length) return { bytes: new Uint8Array(await small.blob.arrayBuffer()), w: small.w, h: small.h };
  } catch { /* không nén được: dùng ảnh gốc */ }
  return { bytes, w: size.w, h: size.h };
}
/** Tệp đính kèm → các trang ảnh để chèn vào file Word: ảnh thì nén lại, PDF thì vẽ từng trang (rộng 1240 px ≈ 150 dpi khổ A4) rồi nén JPEG. */
export async function attachmentPages(bytes: Uint8Array, mime: string, maxPages = 60): Promise<{ bytes: Uint8Array; ext: "jpeg"; w: number; h: number }[]> {
  if (mime !== "application/pdf") {
    const { blob, w, h } = await toJpeg(new Blob([bytes as BlobPart]), 1800, 0.82);
    return [{ bytes: new Uint8Array(await blob.arrayBuffer()), ext: "jpeg", w, h }];
  }
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: bytes.slice() });
  const doc = await task.promise;
  const out: { bytes: Uint8Array; ext: "jpeg"; w: number; h: number }[] = [];
  try {
    for (let n = 1; n <= Math.min(doc.numPages, maxPages); n++) {
      const page = await doc.getPage(n);
      const base = page.getViewport({ scale: 1 });
      const viewport = page.getViewport({ scale: 1240 / base.width });
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
      const g = canvas.getContext("2d");
      if (g) { g.fillStyle = "#fff"; g.fillRect(0, 0, canvas.width, canvas.height); }
      await page.render({ canvas, viewport }).promise;
      const blob = await new Promise<Blob>((resolve, reject) => canvas.toBlob((value) => value ? resolve(value) : reject(new Error("Không vẽ được trang PDF.")), "image/jpeg", 0.8));
      out.push({ bytes: new Uint8Array(await blob.arrayBuffer()), ext: "jpeg", w: canvas.width, h: canvas.height });
    }
  } finally { void task.destroy(); }
  return out;
}
export async function uploadPhoto(reportId: string, file: Blob): Promise<MaintenancePhoto> {
  const { blob, w, h } = await toJpeg(file, 1600, 0.82, true);
  const canvas = { width: w, height: h };
  if (isDemo()) {
    const path = `${reportId}/demo/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    demo.photos.set(path, blob);
    return { path, w: canvas.width, h: canvas.height };
  }
  const supabase = client();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  const path = `${reportId}/${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
  const { error } = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "image/jpeg", upsert: false });
  if (error) throw new Error(`Chưa tải được ảnh: ${error.message}`);
  return { path, w: canvas.width, h: canvas.height };
}
export async function removePhotos(paths: readonly string[]) {
  if (!paths.length) return;
  if (isDemo()) { paths.forEach((path) => demo.photos.delete(path)); return; }
  await client().storage.from(BUCKET).remove([...paths]);
}
export async function photoUrls(paths: readonly string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  if (isDemo()) return Object.fromEntries(list.flatMap((path) => { const blob = demo.photos.get(path); return blob ? [[path, URL.createObjectURL(blob)]] : []; }));
  const { data } = await client().storage.from(BUCKET).createSignedUrls(list, 3600);
  return Object.fromEntries((data ?? []).filter((item) => item.path && item.signedUrl).map((item) => [item.path!, item.signedUrl as string]));
}
export async function photoBytes(path: string): Promise<Uint8Array> {
  if (isDemo()) { const blob = demo.photos.get(path); if (!blob) throw new Error("Không tải được ảnh."); return new Uint8Array(await blob.arrayBuffer()); }
  const { data, error } = await client().storage.from(BUCKET).download(path);
  if (error || !data) throw new Error("Không tải được ảnh.");
  return new Uint8Array(await data.arrayBuffer());
}

/* ---------- Tài liệu đính kèm (bản scan đã ký, biên bản đo…) ---------- */
export type MaintenanceAttachment = { id: string; reportId: string; path: string; name: string; mime: string; sizeBytes: number; createdBy: string; createdByName: string; createdAt: string };
const demoAttachments = new Map<string, MaintenanceAttachment[]>();
const MAX_ATTACHMENT = 25 * 1024 * 1024;
const toAttachment = (row: Row): MaintenanceAttachment => ({
  id: str(row.id), reportId: str(row.report_id), path: str(row.path), name: str(row.name), mime: str(row.mime),
  sizeBytes: Number(row.size_bytes ?? 0), createdBy: str(row.created_by), createdByName: str(row.created_by_name), createdAt: str(row.created_at),
});
export async function listAttachments(reportId: string): Promise<MaintenanceAttachment[]> {
  if (isDemo()) return demoAttachments.get(reportId) ?? [];
  const { data, error } = await client().from("maintenance_attachments").select("*").eq("report_id", reportId).order("sort").order("created_at");
  fail(error);
  return (data ?? []).map((row) => toAttachment(row as Row));
}
/** PDF giữ nguyên; ảnh (chụp / scan) chuyển JPEG cạnh dài 2400 px để ghép vào PDF rõ chữ. */
export async function uploadAttachment(reportId: string, file: File): Promise<MaintenanceAttachment> {
  const pdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!pdf && !file.type.startsWith("image/") && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) throw new Error(`${file.name}: chỉ nhận PDF hoặc ảnh.`);
  const body = pdf ? { blob: file as Blob } : await toJpeg(file, 2400, 0.86);
  if (body.blob.size > MAX_ATTACHMENT) throw new Error(`${file.name}: tệp quá 25 MB.`);
  const mime = pdf ? "application/pdf" : "image/jpeg";
  const name = pdf ? file.name : file.name.replace(/\.[^.]+$/, "") + ".jpg";
  const suffix = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${pdf ? "pdf" : "jpg"}`;
  if (isDemo()) {
    const path = `${reportId}/demo/${suffix}`;
    demo.photos.set(path, body.blob);
    const item: MaintenanceAttachment = { id: path, reportId, path, name, mime, sizeBytes: body.blob.size, createdBy: "demo", createdByName: "Demo", createdAt: stamp() };
    demoAttachments.set(reportId, [...(demoAttachments.get(reportId) ?? []), item]);
    return item;
  }
  const supabase = client();
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  const path = `${reportId}/${auth.user.id}/${suffix}`;
  const { error: upError } = await supabase.storage.from(BUCKET).upload(path, body.blob, { contentType: mime, upsert: false });
  if (upError) throw new Error(`Chưa tải được ${file.name}: ${upError.message}`);
  const { data, error } = await supabase.from("maintenance_attachments").insert({ report_id: reportId, path, name: name.slice(0, 300), mime, size_bytes: body.blob.size, sort: Date.now() % 2000000000 }).select("*").single();
  if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(error.message); }
  return toAttachment(data as Row);
}
export async function removeAttachment(item: MaintenanceAttachment) {
  if (isDemo()) { demoAttachments.set(item.reportId, (demoAttachments.get(item.reportId) ?? []).filter((a) => a.id !== item.id)); demo.photos.delete(item.path); return; }
  const supabase = client();
  const { data, error } = await supabase.from("maintenance_attachments").delete().eq("id", item.id).select("id");
  fail(error);
  if (!data?.length) throw new Error("Chỉ người tải lên hoặc PM của dự án mới xóa được tệp này.");
  await supabase.storage.from(BUCKET).remove([item.path]);
}
export async function currentUserId(): Promise<string | null> {
  if (isDemo()) return "demo";
  const { data } = await client().auth.getUser();
  return data.user?.id ?? null;
}
