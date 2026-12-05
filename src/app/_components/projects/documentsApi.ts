"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { cleanCode, type DocCategory } from "../../../modules/projects/documentNumber";

/** Danh mục bản vẽ / tài liệu dự án (bảng project_documents, project_document_settings; kho file project-documents). */
export const DOC_BUCKET = "project-documents";
type Row = Record<string, unknown>;

export type ProjectDoc = {
  id: string; category: DocCategory; projectName: string; projectCode: string; originator: string; type: string; system: string; systemType: string;
  seq: number; revision: number; number: string; title: string; note: string; filePath: string | null; fileName: string | null; fileSize: number | null;
  updatedAt: string;
};
export type DocSettings = { projectName: string; projectCode: string; saved: boolean };
export type DocInput = Omit<ProjectDoc, "id" | "filePath" | "fileName" | "fileSize" | "updatedAt">;

export const docsAvailable = () => Boolean(getSupabaseClient());
function client() {
  const value = getSupabaseClient();
  if (!value) throw new Error("Danh mục tài liệu cần đăng nhập (chế độ thật).");
  return value;
}
const fail = (error: { message: string; code?: string } | null) => {
  if (!error) return;
  if (error.code === "23505" || error.message.includes("duplicate key")) throw new Error("DOC_DUPLICATE");
  throw new Error(error.message.includes("row-level security") ? "Chỉ PM, chỉ huy trưởng, phòng Kỹ thuật hoặc Admin được sửa danh mục tài liệu." : error.message);
};
const parse = (row: Row): ProjectDoc => ({
  id: String(row.id), category: row.category === "drawing" ? "drawing" : "document", projectName: String(row.project_name ?? ""), projectCode: String(row.project_code ?? ""),
  originator: String(row.originator ?? ""), type: String(row.doc_type ?? ""), system: String(row.system ?? ""), systemType: String(row.system_type ?? ""),
  seq: Number(row.seq ?? 0), revision: Number(row.revision ?? 0), number: String(row.number ?? ""), title: String(row.title ?? ""), note: String(row.note ?? ""),
  filePath: (row.file_path as string | null) ?? null, fileName: (row.file_name as string | null) ?? null, fileSize: row.file_size === null || row.file_size === undefined ? null : Number(row.file_size),
  updatedAt: String(row.updated_at ?? ""),
});

export async function canEdit(projectId: string): Promise<boolean> {
  const { data } = await client().rpc("project_documents_can_edit", { p_project: projectId });
  return data === true;
}

export async function getSettings(projectId: string): Promise<DocSettings> {
  const { data, error } = await client().from("project_document_settings").select("project_name, project_code").eq("project_id", projectId).maybeSingle();
  fail(error);
  const row = data as Row | null;
  return { projectName: String(row?.project_name ?? ""), projectCode: String(row?.project_code ?? ""), saved: Boolean(row) };
}
export async function saveSettings(projectId: string, value: { projectName: string; projectCode: string }): Promise<void> {
  const { error } = await client().from("project_document_settings").upsert({ project_id: projectId, project_name: cleanCode(value.projectName).slice(0, 12), project_code: cleanCode(value.projectCode).slice(0, 12) });
  fail(error);
}

export async function listDocs(projectId: string): Promise<ProjectDoc[]> {
  const { data, error } = await client().from("project_documents").select("*").eq("project_id", projectId).order("number", { ascending: true }).limit(5000);
  fail(error);
  return ((data ?? []) as Row[]).map(parse);
}

const columns = (input: DocInput) => ({
  category: input.category, project_name: cleanCode(input.projectName), project_code: cleanCode(input.projectCode), originator: cleanCode(input.originator),
  doc_type: input.type, system: input.system, system_type: input.category === "document" ? input.systemType : "", seq: input.seq,
  revision: input.category === "document" ? input.revision : 0, number: input.number, title: input.title.trim(), note: input.note.trim(),
});
export async function createDoc(projectId: string, input: DocInput): Promise<string> {
  const { data, error } = await client().from("project_documents").insert({ project_id: projectId, ...columns(input) }).select("id").single();
  fail(error);
  return String((data as Row).id);
}
export async function updateDoc(id: string, input: DocInput): Promise<void> {
  const { error } = await client().from("project_documents").update(columns(input)).eq("id", id);
  fail(error);
}
export async function deleteDoc(doc: ProjectDoc): Promise<void> {
  const { error } = await client().from("project_documents").delete().eq("id", doc.id);
  fail(error);
  if (doc.filePath) await client().storage.from(DOC_BUCKET).remove([doc.filePath]);
}

/** Tải file lên <dự án>/<ngẫu nhiên>.<đuôi>, gắn vào dòng; file cũ (nếu có) bị xóa. */
export async function attachFile(projectId: string, doc: ProjectDoc, file: File): Promise<void> {
  if (file.size > 50 * 1024 * 1024) throw new Error("File tối đa 50 MB.");
  const supabase = client();
  const dot = file.name.lastIndexOf(".");
  const ext = dot > 0 ? file.name.slice(dot).toLowerCase().replace(/[^.a-z0-9]/g, "") : "";
  const path = `${projectId}/${crypto.randomUUID()}${ext}`;
  const { error } = await supabase.storage.from(DOC_BUCKET).upload(path, file, { contentType: file.type || "application/octet-stream", upsert: false });
  if (error) throw new Error(`Chưa tải được file: ${error.message}`);
  const { error: rowError } = await supabase.from("project_documents").update({ file_path: path, file_name: file.name, file_size: file.size }).eq("id", doc.id);
  if (rowError) { await supabase.storage.from(DOC_BUCKET).remove([path]); fail(rowError); }
  if (doc.filePath) await supabase.storage.from(DOC_BUCKET).remove([doc.filePath]);
}

/** Đường dẫn tải về tạm thời (1 giờ), trình duyệt lưu file với tên `downloadName`. */
export async function fileUrl(path: string, downloadName: string): Promise<string> {
  const { data, error } = await client().storage.from(DOC_BUCKET).createSignedUrl(path, 3600, { download: downloadName });
  if (error || !data) throw new Error(error?.message ?? "Không lấy được file.");
  return data.signedUrl;
}
