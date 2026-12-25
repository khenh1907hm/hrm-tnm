"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import type { CoverInfo } from "../../../modules/procurement-forms/coverUpdate";
import { storageName } from "../purchases/purchaseFiles";

/** Một bản cover trong kho của dự án; danh sách mới trước, bản đầu là bản hiện hành. */
export type StoredCover = { id: string; projectId: string; path: string; fileName: string; sizeBytes: number; info: Partial<CoverInfo>; uploadedByName: string; createdAt: string };

const BUCKET = "project-files";
// Demo: giữ trong phiên đang mở
const demo: { cover: StoredCover; bytes: Uint8Array }[] = [];

type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));

export const coverFiles = {
  async list(projectId: string): Promise<StoredCover[]> {
    const client = getSupabaseClient();
    if (!client) return demo.filter((item) => item.cover.projectId === projectId).map((item) => item.cover).reverse();
    const { data, error } = await client.from("project_covers").select("*").eq("project_id", projectId).order("created_at", { ascending: false });
    if (error) throw new Error("Chưa tải được cover file của dự án.");
    return ((data ?? []) as Row[]).map((row) => ({
      id: str(row.id), projectId: str(row.project_id), path: str(row.path), fileName: str(row.file_name), sizeBytes: Number(row.size_bytes ?? 0),
      info: (row.info ?? {}) as Partial<CoverInfo>, uploadedByName: str(row.uploaded_by_name), createdAt: str(row.created_at),
    }));
  },
  /** Lưu bản mới thành bản hiện hành. Máy chủ tự gắn vào Confirm Contract nháp / bị trả về, thay cover cũ. */
  async save(projectId: string, file: File, info: CoverInfo): Promise<void> {
    if (file.size > 25 * 1024 * 1024) throw new Error(`Tệp ${file.name} lớn hơn 25 MB.`);
    const client = getSupabaseClient();
    const path = `${projectId}/cover-${Date.now()}-${storageName(file.name)}`;
    if (!client) {
      demo.push({ cover: { id: path, projectId, path, fileName: file.name, sizeBytes: file.size, info, uploadedByName: "Bản demo", createdAt: new Date().toISOString() }, bytes: new Uint8Array(await file.arrayBuffer()) });
      return;
    }
    const { error: upload } = await client.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || "application/octet-stream" });
    if (upload) throw new Error(`Không tải được tệp ${file.name}: ${upload.message}`);
    const { data: user } = await client.auth.getUser();
    const { error } = await client.from("project_covers").insert({ project_id: projectId, path, file_name: file.name, size_bytes: file.size, info, uploaded_by: user.user?.id, uploaded_by_name: str(user.user?.user_metadata?.full_name) || str(user.user?.email) });
    if (error) throw new Error(`Không lưu được tệp ${file.name}: ${error.message}`);
  },
  async download(cover: StoredCover): Promise<Uint8Array> {
    const client = getSupabaseClient();
    if (!client) return demo.find((item) => item.cover.id === cover.id)!.bytes;
    const { data, error } = await client.storage.from(BUCKET).download(cover.path);
    if (error || !data) throw new Error(`Không tải được tệp ${cover.fileName}.`);
    return new Uint8Array(await data.arrayBuffer());
  },
};
