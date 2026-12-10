import AsyncStorage from "@react-native-async-storage/async-storage";
import { decode } from "base64-arraybuffer";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Platform } from "react-native";
import { supabase } from "../supabase";
import { buildMaintenanceDocx, type DocxImage } from "./docx";
import { nextFromPrevious, parseChecklist, parsePhotoGroups, reportFileName, type Checklist, type MaintenancePhoto, type MaintenanceProject, type MaintenanceReport, type PhotoGroup } from "./types";

/**
 * Báo cáo bảo trì M&E trong app (cùng bảng maintenance_reports, kho ảnh maintenance-photos với web Công cụ).
 * Như Báo cáo thiết bị: sửa trên máy (nháp giữ cả ảnh chưa tải), bấm Lưu mới tải ảnh lên và ghi báo cáo.
 */
const BUCKET = "maintenance-photos";
type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const fail = (error: { message: string } | null) => { if (error) throw new Error(error.message); };

/** Ảnh trong app: đã tải (path) hoặc mới chụp trên máy (uri), chưa tải. */
export type AppPhoto = { path?: string; uri?: string; w: number; h: number };
export type AppPhotoGroup = Omit<PhotoGroup, "photos"> & { photos: AppPhoto[] };
export type AppReport = Omit<MaintenanceReport, "photoGroups"> & { photoGroups: AppPhotoGroup[] };

const toReport = (row: Row): AppReport => ({
  id: str(row.id), projectId: str(row.project_id), inspectionNo: Number(row.inspection_no ?? 1), reportDate: str(row.report_date),
  checklist: parseChecklist(row.checklist), photoGroups: parsePhotoGroups(row.photo_groups),
  createdByName: str(row.created_by_name), updatedByName: str(row.updated_by_name), createdAt: str(row.created_at), updatedAt: str(row.updated_at),
});

export async function maintenanceProjects(): Promise<MaintenanceProject[]> {
  const { data, error } = await supabase.rpc("maintenance_report_projects");
  fail(error);
  return ((data ?? []) as Row[]).map((row) => ({ projectId: str(row.project_id), code: str(row.code), name: str(row.name), customerName: str(row.customer_name), status: str(row.status) }));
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
  const prev = previous ? { checklist: previous.checklist, photoGroups: previous.photoGroups.map((g) => ({ ...g, photos: g.photos.filter((p): p is MaintenancePhoto => Boolean(p.path)) as MaintenancePhoto[] })) } : null;
  const next = nextFromPrevious(prev);
  const { data, error } = await supabase.from("maintenance_reports").insert({
    project_id: projectId, report_date: reportDate, inspection_no: sameYear ? previous.inspectionNo + 1 : 1, checklist: next.checklist, photo_groups: next.photoGroups,
  }).select("*").single();
  fail(error);
  return toReport(data as Row);
}
export async function deleteReport(id: string) {
  const { error } = await supabase.from("maintenance_reports").delete().eq("id", id);
  fail(error);
}

/** Thu nhỏ cạnh dài 1600 px, JPEG ~82% (giống bản web). */
async function prepare(photo: AppPhoto): Promise<{ base64: string; w: number; h: number }> {
  const context = ImageManipulator.manipulate(photo.uri!);
  if (Math.max(photo.w, photo.h) > 1600 || !photo.w) context.resize(photo.w >= photo.h ? { width: 1600 } : { height: 1600 });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.82, base64: true });
  if (!saved.base64) throw new Error("Không đọc được ảnh.");
  return { base64: saved.base64, w: saved.width, h: saved.height };
}

export type SaveInput = { inspectionNo: number; reportDate: string; checklist: Checklist; photoGroups: AppPhotoGroup[] };
/**
 * Tải ảnh mới rồi lưu cả báo cáo; chỉ ghi khi bản trên máy chủ chưa bị ai sửa sau lần mình tải (updated_at khớp).
 * Trả về bản mới (ảnh đã có path, giữ uri để xem ngay), hoặc null nếu người khác vừa sửa (ảnh đã tải vẫn giữ trong kết quả lỗi).
 */
export async function saveReport(report: Pick<AppReport, "id" | "updatedAt" | "photoGroups">, input: SaveInput, onProgress?: (done: number, total: number) => void): Promise<{ report: AppReport | null; groups: AppPhotoGroup[] }> {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  const pending = input.photoGroups.flatMap((g) => g.photos.filter((p) => p.uri && !p.path));
  let done = 0;
  onProgress?.(0, pending.length);
  const groups: AppPhotoGroup[] = [];
  for (const group of input.photoGroups) {
    const photos: AppPhoto[] = [];
    for (const photo of group.photos) {
      if (photo.path || !photo.uri) { photos.push(photo); continue; }
      const ready = await prepare(photo);
      const path = `${report.id}/${auth.user.id}/${Date.now()}-${Math.random().toString(36).slice(2, 8)}.jpg`;
      const result = await supabase.storage.from(BUCKET).upload(path, decode(ready.base64), { contentType: "image/jpeg", upsert: false });
      if (result.error) throw new Error(`Chưa tải được ảnh: ${result.error.message}`);
      photos.push({ path, uri: photo.uri, w: ready.w, h: ready.h });
      onProgress?.(++done, pending.length);
    }
    groups.push({ ...group, photos });
  }
  const photoGroups: PhotoGroup[] = groups.map((g) => ({ ...g, photos: g.photos.flatMap((p) => (p.path ? [{ path: p.path, w: p.w, h: p.h }] : [])) }));
  const { data, error } = await supabase.from("maintenance_reports").update({
    inspection_no: input.inspectionNo, report_date: input.reportDate, checklist: input.checklist, photo_groups: photoGroups,
  }).eq("id", report.id).eq("updated_at", report.updatedAt).select("*");
  fail(error);
  const row = ((data ?? []) as Row[])[0];
  if (!row) return { report: null, groups };
  // Ảnh đã bỏ khỏi báo cáo: xóa khỏi kho (ảnh tham chiếu là của kỳ trước, không đụng tới)
  const kept = new Set(photoGroups.flatMap((g) => g.photos.map((p) => p.path)));
  const removed = report.photoGroups.flatMap((g) => g.photos.flatMap((p) => (p.path && !kept.has(p.path) ? [p.path] : [])));
  if (removed.length) void supabase.storage.from(BUCKET).remove(removed).catch(() => undefined);
  const saved = toReport(row);
  const uris = new Map(groups.flatMap((g) => g.photos.filter((p) => p.path && p.uri).map((p) => [p.path!, p.uri!] as const)));
  return { report: { ...saved, photoGroups: saved.photoGroups.map((g) => ({ ...g, photos: g.photos.map((p) => { const uri = p.path ? uris.get(p.path) : undefined; return uri ? { ...p, uri } : p; }) })) }, groups };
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
  const paths = [...new Set(report.photoGroups.flatMap((g) => g.photos.map((p) => p.path).filter((p): p is string => Boolean(p))))];
  const images: Record<string, DocxImage> = {};
  let done = 0;
  onProgress?.(0, paths.length);
  for (let i = 0; i < paths.length; i += 4) {
    await Promise.all(paths.slice(i, i + 4).map(async (path) => {
      const { data, error } = await supabase.storage.from(BUCKET).download(path);
      if (error || !data) throw new Error("Không tải được ảnh.");
      const photo = report.photoGroups.flatMap((g) => g.photos).find((p) => p.path === path)!;
      images[path] = { bytes: new Uint8Array(await data.arrayBuffer()), ext: "jpeg", w: photo.w, h: photo.h };
      onProgress?.(++done, paths.length);
    }));
  }
  const saved: MaintenanceReport = { ...report, photoGroups: report.photoGroups.map((g) => ({ ...g, photos: g.photos.flatMap((p) => (p.path ? [{ path: p.path, w: p.w, h: p.h }] : [])) })) };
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

/** Nháp trên máy theo báo cáo (giữ ảnh chưa tải) để thoát app không mất. */
export type Draft = { updatedAt: string; input: SaveInput };
const draftKey = (id: string) => `tnm.maintenanceDraft:${id}`;
export async function readDraft(id: string): Promise<Draft | null> {
  try { const raw = await AsyncStorage.getItem(draftKey(id)); return raw ? JSON.parse(raw) as Draft : null; } catch { return null; }
}
export async function writeDraft(id: string, value: Draft | null): Promise<void> {
  try { if (value) await AsyncStorage.setItem(draftKey(id), JSON.stringify(value)); else await AsyncStorage.removeItem(draftKey(id)); } catch { /* bỏ qua */ }
}
