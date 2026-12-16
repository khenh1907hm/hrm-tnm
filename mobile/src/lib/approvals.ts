import { apiFetch } from "./auth";
import { setBadge } from "./badges";
import { supabase } from "./supabase";

/**
 * Duyệt phiếu trên app (dùng chung với bảng "Đơn phiếu cần duyệt" của web, RPC my_approval_board):
 * yêu cầu vật tư, đơn đặt hàng, đề nghị thanh toán, ngân sách… Ký / trả về bước đang chờ; Giám đốc duyệt thẳng được.
 */
export type ApprovalColumn = "todo" | "waiting" | "approved" | "returned";
export type ApprovalCard = {
  docType: string; docId: string; projectCode: string; title: string; amount: number; creatorName: string; column: ApprovalColumn;
  stepId: string | null; role: string | null; assignee: string; targetDate: string | null; canSign: boolean; signed: number; total: number; updatedAt: string; link: string;
};

export const DOC_LABEL: Record<string, string> = {
  material: "Yêu cầu vật tư", purchase: "Đơn đặt hàng", payment: "Đề nghị thanh toán", budget: "Ngân sách", explanatory: "Báo cáo giải thích", contract: "Confirm Contract", amendment: "Phụ lục PO (đổi thanh toán)",
};
export const ROLE_LABEL: Record<string, string> = {
  pic: "Phụ trách", technical: "P. Kỹ thuật", material: "P. Vật tư", accounting: "P. Kế toán", leader: "Lãnh đạo", admin_office: "P. HC-KT",
};

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));

const KNOWN: Record<string, string> = {
  STEP_NOT_YOURS: "Bước này không phải của bạn ký.", NOT_DIRECTOR: "Chỉ Giám đốc duyệt thẳng được.", FORBIDDEN: "Bạn không có quyền với phiếu này.",
  PO_OVER_BUDGET: "Đơn vượt ngân sách, cần ghi lý do.", PO_REASON_REQUIRED: "Cần ghi lý do.", BAD_INPUT: "Dữ liệu chưa hợp lệ.",
};
const fail = (error: { message: string } | null) => {
  if (!error) return;
  throw new Error(Object.entries(KNOWN).find(([code]) => error.message.includes(code))?.[1] ?? error.message);
};

export async function loadBoard(): Promise<ApprovalCard[]> {
  const { data, error } = await supabase.rpc("my_approval_board");
  fail(error);
  const cards = ((data ?? []) as Row[]).map((row) => ({
    docType: str(row.doc_type), docId: str(row.doc_id), projectCode: str(row.project_code), title: str(row.title), amount: Number(row.amount ?? 0),
    creatorName: str(row.creator_name), column: str(row.column_key) as ApprovalColumn, stepId: row.current_step_id ? str(row.current_step_id) : null,
    role: row.step_role ? str(row.step_role) : null, assignee: str(row.current_assignee), targetDate: row.current_target ? str(row.current_target) : null,
    canSign: Boolean(row.can_sign), signed: Number(row.signed_count ?? 0), total: Number(row.total_count ?? 0), updatedAt: str(row.updated_at), link: str(row.link),
  }));
  setBadge("approve", cards.filter((card) => card.canSign).length);
  return cards;
}

/** Phiếu mình đã ký (khóa "loại:id"): đã xong phần mình dù còn chờ người ký sau. */
export async function mySignedDocs(): Promise<Set<string>> {
  const userId = (await supabase.auth.getSession()).data.session?.user.id;
  if (!userId) return new Set();
  const { data, error } = await supabase.from("approval_steps").select("doc_type, doc_id").eq("signer_id", userId).eq("result", "signed").order("acted_at", { ascending: false }).limit(1000);
  fail(error);
  return new Set(((data ?? []) as Row[]).map((row) => `${str(row.doc_type)}:${str(row.doc_id)}`));
}

export async function isDirector(): Promise<boolean> {
  const { data } = await supabase.rpc("my_account");
  const row = Array.isArray(data) ? (data[0] as Row | undefined) : undefined;
  return Boolean(row?.is_director) || str(row?.role) === "admin";
}

/** Gửi email thông báo cho người ký tiếp (giống bản web), lỗi thì bỏ qua. */
export const dispatchEmails = () => { setTimeout(() => void apiFetch("/api/notifications/approvals", { method: "POST" }).catch(() => undefined), 300); };

export async function sign(stepId: string, approve: boolean, note: string) {
  const { error } = await supabase.rpc("approval_sign", { p_step: stepId, p_approve: approve, p_note: note });
  fail(error);
  dispatchEmails();
}
export async function directorApprove(docType: string, docId: string, note: string) {
  const { error } = await supabase.rpc("approval_director_approve", { p_type: docType, p_doc: docId, p_note: note });
  fail(error);
  dispatchEmails();
}

export const money = (value: number) => `${Math.round(value).toLocaleString("vi-VN")} đ`;

export type DocDetail = {
  facts: [string, string][];
  items: { title: string; sub?: string; left?: string; right?: string }[];
  table?: { columns: string[]; rows: string[][]; foot: string[] } | null;
  totals: [string, string][];
  files: { name: string; size: number; by: string; url: string | null }[];
  steps: { id: string; role: string; assignee: string; result: string; signer: string; note: string; actedAt: string; target: string }[];
};

/** Toàn bộ một phiếu để xem ngay trong app; null khi không có quyền hoặc phiếu không còn. */
export async function loadDetail(docType: string, docId: string): Promise<DocDetail | null> {
  const { data, error } = await supabase.rpc("approval_doc_detail", { p_type: docType, p_doc: docId });
  fail(error);
  if (!data) return null;
  const raw = data as Omit<DocDetail, "files"> & { files: { bucket: string; path: string; name: string; size: number; by: string }[] };
  // Xin link sẵn để bấm là mở ngay (trình duyệt điện thoại chặn cửa sổ mở sau khi chờ)
  const files = await Promise.all(raw.files.map(async (file) => {
    const { data: signed } = await supabase.storage.from(file.bucket).createSignedUrl(file.path, 3600);
    return { name: file.name, size: file.size, by: file.by, url: signed?.signedUrl ?? null };
  }));
  return { ...raw, files };
}
