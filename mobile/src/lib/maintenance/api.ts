import AsyncStorage from "@react-native-async-storage/async-storage";
import { decode } from "base64-arraybuffer";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Platform } from "react-native";
import { supabase } from "../supabase";
import { buildMaintenanceDocx, type DocxImage } from "./docx";
import { landscapeCrop, nextFromPrevious, parseChecklist, parsePhotoGroups, reportFileName, takenPhotos, type Checklist, type MaintenanceProject, type MaintenanceReport, type PhotoGroup, type PhotoSlot } from "./types";

/**
 * Báo cáo bảo trì M&E trong app (cùng bảng maintenance_reports, kho ảnh maintenance-photos với web Công cụ).
 * Làm chung nhiều người: sửa trên máy là tự lưu (ảnh tải lên ngay), ai mở cùng báo cáo nhận thay đổi trực tiếp (Realtime)
 * và gộp với phần mình đang sửa (mergeEdits). Nháp trên máy giữ phần chưa lưu được (mất sóng).
 */
const BUCKET = "maintenance-photos";
type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };

/** Ảnh trong app: đã tải (path) hoặc mới chụp trên máy (uri), chưa tải. */
export type AppPhoto = { path?: string; uri?: string; w: number; h: number };
export type AppPhotoGroup = Omit<PhotoGroup, "photos"> & { photos: (AppPhoto | null)[] };
export type AppReport = Omit<MaintenanceReport, "photoGroups"> & { photoGroups: AppPhotoGroup[] };

const toReport = (row: Row): AppReport => ({
  id: str(row.id), projectId: str(row.project_id), inspectionNo: Number(row.inspection_no ?? 1), reportDate: str(row.report_date),
  checklist: parseChecklist(row.checklist), photoGroups: parsePhotoGroups(row.photo_groups),
  createdByName: str(row.created_by_name), updatedByName: str(row.updated_by_name), createdAt: str(row.created_at), updatedAt: str(row.updated_at),
});

export async function maintenanceProjects(): Promise<MaintenanceProject[]> {
  const { data, error } = await supabase.rpc("maintenance_report_projects");
  fail(error);
  return ((data ?? []) as Row[]).map((row) => ({ projectId: str(row.project_id), code: str(row.code), name: str(row.name), customerName: str(row.customer_name), status: str(row.status), kind: str(row.kind) || "construction" }));
}
export async function getReport(id: string): Promise<AppReport | null> {
  const { data, error } = await supabase.from("maintenance_reports").select("*").eq("id", id).maybeSingle();
  fail(error);
  return data ? toReport(data as Row) : null;
}
export async function listReports(projectId: string): Promise<AppReport[]> {
  const { data, error } = await supabase.from("maintenance_reports").select("*").eq("project_id", projectId)
    .order("report_date", { ascending: false }).order("created_at", { ascending: false }).limit(100);
  fail(error);
  return ((data ?? []) as Row[]).map(toReport);
}

/** Báo cáo mới: chép danh mục + kết quả báo cáo gần nhất, ảnh kỳ trước thành ảnh tham chiếu; số lần = lần trước + 1 trong cùng năm. */
export async function createReport(projectId: string, reportDate: string, previous: AppReport | null): Promise<AppReport> {
  const sameYear = previous && previous.reportDate.slice(0, 4) === reportDate.slice(0, 4);
  const prev = previous ? { checklist: previous.checklist, photoGroups: previous.photoGroups.map((g) => ({ ...g, photos: storedSlots(g.photos) })) } : null;
  const next = nextFromPrevious(prev);
  const { data, error } = await supabase.from("maintenance_reports").insert({
    project_id: projectId, report_date: reportDate, inspection_no: sameYear ? previous.inspectionNo + 1 : 1, checklist: next.checklist, photo_groups: next.photoGroups,
  }).select("*").single();
  fail(error);
  return toReport(data as Row);
}
/** Chỉ PM của dự án (và Admin) xóa được: máy chủ chặn người khác (xóa 0 dòng). */
export async function deleteReport(id: string) {
  const { data, error } = await supabase.from("maintenance_reports").delete().eq("id", id).select("id");
  fail(error);
  if (!data?.length) throw new Error("Chỉ PM của dự án mới xóa được báo cáo bảo trì.");
}
/** PM của dự án (hoặc Admin): xem / thêm / bỏ người làm bảo trì, xóa báo cáo. */
export async function canManage(projectId: string): Promise<boolean> {
  const { data, error } = await supabase.rpc("maintenance_can_manage", { pid: projectId });
  return !error && data === true;
}

/** Ảnh dọc cắt giữa thành khung ngang 4:3, thu nhỏ cạnh dài 1600 px, JPEG ~82% (giống bản web). */
async function prepare(photo: AppPhoto): Promise<{ base64: string; w: number; h: number }> {
  const context = ImageManipulator.manipulate(photo.uri!);
  const crop = landscapeCrop(photo.w, photo.h);
  if (crop) context.crop(crop);
  const w = crop?.width ?? photo.w, h = crop?.height ?? photo.h;
  if (Math.max(w, h) > 1600 || !w) context.resize(w >= h ? { width: 1600 } : { height: 1600 });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
  if (!saved.base64) throw new Error("Không đọc được ảnh.");
  return { base64: saved.base64, w: saved.width, h: saved.height };
}

/** Nén ảnh trước khi đưa vào Word (giống bản web): cạnh dài 1200 px, in vẫn nét; không nhỏ hơn được thì giữ bản gốc. */
async function compact(blob: Blob, size: { w: number; h: number }): Promise<{ bytes: Uint8Array; w: number; h: number }> {
  const url = URL.createObjectURL(blob);
  try {
    const context = ImageManipulator.manipulate(url);
    if (Math.max(size.w, size.h) > 1200) context.resize(size.w >= size.h ? { width: 1200 } : { height: 1200 });
    const saved = await (await context.renderAsync()).saveAsync({ format: SaveFormat.JPEG, compress: 0.78 });
    const small = await (await fetch(saved.uri)).blob();
    if (small.size < blob.size) return { bytes: new Uint8Array(await small.arrayBuffer()), w: saved.width, h: saved.height };
  } catch { /* không nén được: dùng ảnh gốc */ } finally { URL.revokeObjectURL(url); }
  return { bytes: new Uint8Array(await blob.arrayBuffer()), w: size.w, h: size.h };
}

export type SaveInput = { inspectionNo: number; reportDate: string; checklist: Checklist; photoGroups: AppPhotoGroup[] };
export const inputOf = (r: Pick<AppReport, "inspectionNo" | "reportDate" | "checklist" | "photoGroups">): SaveInput => ({ inspectionNo: r.inspectionNo, reportDate: r.reportDate, checklist: r.checklist, photoGroups: r.photoGroups });
/** Ô ảnh để ghi: ảnh chưa tải (chỉ có uri) thành ô trống. */
const storedSlots = (slots: readonly (AppPhoto | null)[]): PhotoSlot[] => slots.map((p) => (p?.path ? { path: p.path, w: p.w, h: p.h } : null));

/** Tải các ảnh mới chụp (chỉ có uri) lên kho; trả về uri → ảnh đã tải. */
export async function uploadPending(reportId: string, groups: readonly AppPhotoGroup[], onProgress?: (done: number, total: number) => void): Promise<Map<string, AppPhoto>> {
  const pending = groups.flatMap((g) => g.photos.filter((p): p is AppPhoto => Boolean(p?.uri && !p.path)));
  const out = new Map<string, AppPhoto>();
  if (!pending.length) return out;
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  let done = 0;
  onProgress?.(0, pending.length);
  for (const photo of pending) {
    const ready = await prepare(photo);
    const path = `${reportId}/${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
    const result = await supabase.storage.from(BUCKET).upload(path, decode(ready.base64), { contentType: "image/jpeg", upsert: false });
    if (result.error) throw new Error(`Chưa tải được ảnh: ${result.error.message}`);
    out.set(photo.uri!, { path, uri: photo.uri, w: ready.w, h: ready.h });
    onProgress?.(++done, pending.length);
  }
  return out;
}
/** Thay ảnh chưa tải bằng ảnh đã tải (theo uri). */
export const withUploads = (groups: readonly AppPhotoGroup[], uploaded: ReadonlyMap<string, AppPhoto>): AppPhotoGroup[] => (uploaded.size
  ? groups.map((g) => ({ ...g, photos: g.photos.map((p) => (p?.uri && !p.path ? uploaded.get(p.uri) ?? p : p)) }))
  : [...groups]);

/**
 * Ghi cả báo cáo; chỉ ghi khi bản trên máy chủ chưa bị ai sửa sau lần mình đồng bộ (updated_at khớp).
 * Trả về bản mới, hoặc null nếu người khác vừa lưu (gộp rồi ghi lại).
 */
export async function writeReport(id: string, knownUpdatedAt: string, input: SaveInput): Promise<AppReport | null> {
  const { data, error } = await supabase.from("maintenance_reports").update({
    inspection_no: input.inspectionNo, report_date: input.reportDate, checklist: input.checklist,
    photo_groups: input.photoGroups.map((g) => ({ ...g, photos: storedSlots(g.photos) })),
  }).eq("id", id).eq("updated_at", knownUpdatedAt).select("*");
  fail(error);
  const row = ((data ?? []) as Row[])[0];
  return row ? toReport(row) : null;
}
/** Xóa khỏi kho ảnh không còn trong báo cáo (ảnh tham chiếu là của kỳ trước, không đụng tới). */
export function removeDropped(before: readonly AppPhotoGroup[], after: readonly AppPhotoGroup[]) {
  const kept = new Set(after.flatMap((g) => takenPhotos(g.photos).map((p) => p.path)));
  const removed = before.flatMap((g) => takenPhotos(g.photos).flatMap((p) => (p.path && !kept.has(p.path) ? [p.path] : [])));
  if (removed.length) void supabase.storage.from(BUCKET).remove(removed).catch(() => undefined);
}

/** Nghe thay đổi báo cáo bảo trì của dự án (người khác sửa / lập / xóa). Trả về hàm hủy. */
export function watchReports(projectId: string, onChange: (event: { type: "INSERT" | "UPDATE" | "DELETE"; id: string; updatedAt: string }) => void): () => void {
  const channel = supabase.channel(`maintenance:${projectId}:${Math.random().toString(36).slice(2, 8)}`)
    .on("postgres_changes", { event: "*", schema: "public", table: "maintenance_reports", filter: `project_id=eq.${projectId}` }, (payload) => {
      const row = (payload.eventType === "DELETE" ? payload.old : payload.new) as Row;
      onChange({ type: payload.eventType, id: str(row.id), updatedAt: str(row.updated_at) });
    })
    .subscribe();
  return () => { void supabase.removeChannel(channel); };
}

/** Thành viên bảo trì của dự án: người được thêm thấy dự án và làm báo cáo cùng. */
export type Member = { employeeId: string; name: string; code: string; addedBy: string; isMe: boolean };
export async function listMembers(projectId: string): Promise<Member[]> {
  const { data, error } = await supabase.rpc("maintenance_members_of", { pid: projectId });
  fail(error);
  return ((data ?? []) as Row[]).map((r) => ({ employeeId: str(r.employee_id), name: str(r.name), code: str(r.code), addedBy: str(r.added_by_name), isMe: r.is_me === true }));
}
export async function memberCandidates(projectId: string): Promise<{ employeeId: string; name: string; code: string }[]> {
  const { data, error } = await supabase.rpc("maintenance_member_candidates", { pid: projectId, q: "" });
  fail(error);
  return ((data ?? []) as Row[]).map((r) => ({ employeeId: str(r.employee_id), name: str(r.name), code: str(r.code) }));
}
export async function addMember(projectId: string, employeeId: string) {
  const { error } = await supabase.rpc("maintenance_add_member", { pid: projectId, eid: employeeId });
  fail(error);
}
export async function removeMember(projectId: string, employeeId: string) {
  const { error } = await supabase.rpc("maintenance_remove_member", { pid: projectId, eid: employeeId });
  fail(error);
}

export async function photoUrls(paths: readonly string[]): Promise<Record<string, string>> {
  const list = [...new Set(paths.filter(Boolean))];
  if (!list.length) return {};
  const { data } = await supabase.storage.from(BUCKET).createSignedUrls(list, 3600);
  return Object.fromEntries((data ?? []).filter((item) => item.path && item.signedUrl).map((item) => [item.path!, item.signedUrl as string]));
}

/** Xuất Word (bản app trên trình duyệt tnm.com.vn/app): tải ảnh đã lưu, ghép file .docx rồi tải xuống. */
export const canExportWord = Platform.OS === "web";
export async function exportWord(report: AppReport, project: MaintenanceProject | null, onProgress?: (done: number, total: number) => void): Promise<string> {
  const paths = [...new Set(report.photoGroups.flatMap((g) => g.photos.map((p) => p?.path).filter((p): p is string => Boolean(p))))];
  const images: Record<string, DocxImage> = {};
  let done = 0;
  onProgress?.(0, paths.length);
  for (let i = 0; i < paths.length; i += 4) {
    await Promise.all(paths.slice(i, i + 4).map(async (path) => {
      const { data, error } = await supabase.storage.from(BUCKET).download(path);
      if (error || !data) throw new Error("Không tải được ảnh.");
      const photo = report.photoGroups.flatMap((g) => takenPhotos(g.photos)).find((p) => p.path === path)!;
      images[path] = { ext: "jpeg", ...(await compact(data, photo)) };
      onProgress?.(++done, paths.length);
    }));
  }
  const saved: MaintenanceReport = { ...report, photoGroups: report.photoGroups.map((g) => ({ ...g, photos: storedSlots(g.photos) })) };
  const bytes = await buildMaintenanceDocx({ report: saved, project, images });
  const name = reportFileName(report, project);
  const blob = new Blob([bytes as BlobPart], { type: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url; link.download = name;
  document.body.appendChild(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
  return name;
}

/** Nháp trên máy theo báo cáo (phần chưa lưu được, cả ảnh chưa tải): base = bản máy chủ lúc bắt đầu sửa, để gộp khi mở lại. */
export type Draft = { updatedAt: string; input: SaveInput; base?: SaveInput };
const draftKey = (id: string) => `tnm.maintenanceDraft:${id}`;
export async function readDraft(id: string): Promise<Draft | null> {
  try { const raw = await AsyncStorage.getItem(draftKey(id)); return raw ? JSON.parse(raw) as Draft : null; } catch { return null; }
}
export async function writeDraft(id: string, value: Draft | null): Promise<void> {
  try { if (value) await AsyncStorage.setItem(draftKey(id), JSON.stringify(value)); else await AsyncStorage.removeItem(draftKey(id)); } catch { /* bỏ qua */ }
}

/* ---------- Tài liệu đính kèm (bản scan đã ký, biên bản đo…) — cùng bảng với web ---------- */
export type MaintenanceAttachment = { id: string; reportId: string; path: string; name: string; mime: string; sizeBytes: number; createdBy: string; createdByName: string; createdAt: string };
const toAttachment = (row: Record<string, unknown>): MaintenanceAttachment => ({
  id: String(row.id ?? ""), reportId: String(row.report_id ?? ""), path: String(row.path ?? ""), name: String(row.name ?? ""), mime: String(row.mime ?? ""),
  sizeBytes: Number(row.size_bytes ?? 0), createdBy: String(row.created_by ?? ""), createdByName: String(row.created_by_name ?? ""), createdAt: String(row.created_at ?? ""),
});
export async function listAttachments(reportId: string): Promise<MaintenanceAttachment[]> {
  const { data, error } = await supabase.from("maintenance_attachments").select("*").eq("report_id", reportId).order("sort").order("created_at");
  fail(error);
  return (data ?? []).map((row) => toAttachment(row as Record<string, unknown>));
}
export async function currentUserId(): Promise<string | null> {
  const { data } = await supabase.auth.getUser();
  return data.user?.id ?? null;
}
async function insertAttachment(reportId: string, path: string, name: string, mime: string, size: number) {
  const { data, error } = await supabase.from("maintenance_attachments").insert({ report_id: reportId, path, name: name.slice(0, 300), mime, size_bytes: size, sort: Date.now() % 2000000000 }).select("*").single();
  if (error) { await supabase.storage.from(BUCKET).remove([path]); throw new Error(error.message); }
  return toAttachment(data as Record<string, unknown>);
}
const attachmentPath = async (reportId: string, ext: string) => {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  return `${reportId}/${auth.user.id}/att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`;
};
/** Ảnh chụp bản scan: JPEG cạnh dài 2400 px (đủ rõ chữ khi ghép PDF). */
export async function uploadScanImage(reportId: string, photo: { uri: string; w: number; h: number }, name: string): Promise<MaintenanceAttachment> {
  const context = ImageManipulator.manipulate(photo.uri);
  if (Math.max(photo.w, photo.h) > 2400 || !photo.w) context.resize(photo.w >= photo.h ? { width: 2400 } : { height: 2400 });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.86, base64: true });
  if (!saved.base64) throw new Error("Không đọc được ảnh.");
  const bytes = decode(saved.base64);
  const path = await attachmentPath(reportId, "jpg");
  const result = await supabase.storage.from(BUCKET).upload(path, bytes, { contentType: "image/jpeg", upsert: false });
  if (result.error) throw new Error(`Chưa tải được ảnh: ${result.error.message}`);
  return insertAttachment(reportId, path, name, "image/jpeg", bytes.byteLength);
}
/** Tệp PDF (chỉ trên bản web của app: chọn tệp trong máy). */
export async function uploadPdfBlob(reportId: string, blob: Blob, name: string): Promise<MaintenanceAttachment> {
  if (blob.size > 25 * 1024 * 1024) throw new Error(`${name}: tệp quá 25 MB.`);
  const path = await attachmentPath(reportId, "pdf");
  const result = await supabase.storage.from(BUCKET).upload(path, blob, { contentType: "application/pdf", upsert: false });
  if (result.error) throw new Error(`Chưa tải được ${name}: ${result.error.message}`);
  return insertAttachment(reportId, path, name, "application/pdf", blob.size);
}
export async function removeAttachment(item: MaintenanceAttachment) {
  const { data, error } = await supabase.from("maintenance_attachments").delete().eq("id", item.id).select("id");
  fail(error);
  if (!data?.length) throw new Error("Chỉ người tải lên hoặc PM của dự án mới xóa được tệp này.");
  await supabase.storage.from(BUCKET).remove([item.path]);
}
export async function attachmentUrl(path: string): Promise<string | null> {
  const { data } = await supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
  return data?.signedUrl ?? null;
}
