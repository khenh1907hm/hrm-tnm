"use client";
import { getSupabaseClient } from "../../lib/supabase/client";
import type { ApprovalDocType } from "../../modules/purchases/approval";
import { DOC_PROJECT_TAB } from "../../modules/purchases/store";
import type { HandledStep, PendingApproval, ProjectNames } from "./bellItems";
import { projectOrderPath, projectPath, purchasePath } from "./routes";

type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000).toISOString();

/** Phiếu đang chờ người đăng nhập ký. */
export async function myPendingApprovals(): Promise<PendingApproval[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc("my_approvals");
  if (error) return [];
  return ((data ?? []) as Row[]).map((row) => {
    const docType = str(row.doc_type) as ApprovalDocType;
    const docId = str(row.doc_id);
    const projectId = str(row.project_id);
    const orderId = str(row.order_id ?? docId);
    const link = docType === "purchase" ? (projectId ? projectOrderPath(projectId, docId, "don-nhap") : purchasePath(docId))
      : docType === "payment" ? (projectId ? projectOrderPath(projectId, orderId, "de-nghi-thanh-toan") : purchasePath(orderId))
      : docType === "amendment" ? (projectId ? projectOrderPath(projectId, orderId, "dat-hang") : purchasePath(orderId))
      : projectId ? `${projectPath(projectId)}?muc=${DOC_PROJECT_TAB[docType] ?? ""}` : "";
    return { stepId: str(row.step_id), docType, title: str(row.title), projectId, projectCode: str(row.project_code), targetDate: str(row.target_date), link };
  });
}

/** Các bước tôi đã ký / trả về trong 60 ngày (bỏ bước người lập: tự ký lúc gửi). */
export async function myHandledSteps(): Promise<HandledStep[]> {
  const client = getSupabaseClient();
  const userId = (await client?.auth.getSession())?.data.session?.user.id;
  if (!client || !userId) return [];
  const { data, error } = await client.from("approval_steps").select("doc_type, doc_id, result, acted_at")
    .eq("signer_id", userId).in("result", ["signed", "returned"]).neq("role", "pic").gte("acted_at", daysAgo(60)).order("acted_at", { ascending: false }).limit(100);
  if (error) return [];
  return ((data ?? []) as Row[]).map((row) => ({ docType: str(row.doc_type), docId: str(row.doc_id), result: str(row.result) as HandledStep["result"], actedAt: str(row.acted_at) }));
}

/** Mã và tên các dự án người này xem được. */
export async function projectNames(): Promise<ProjectNames> {
  const client = getSupabaseClient();
  if (!client) return {};
  const { data, error } = await client.from("projects").select("id, code, name").limit(1000);
  if (error) return {};
  return Object.fromEntries(((data ?? []) as Row[]).map((row) => [str(row.id), { code: str(row.code), name: str(row.name) }]));
}

/** Một dự án có tin nhắn: tin mới nhất và số tin chưa đọc. */
export type Conversation = { projectId: string; lastId: string; author: string; text: string; at: string; unread: number };
/** Phát khi người dùng vừa đọc trao đổi của một dự án, để nút Tin nhắn đếm lại ngay. */
export const CHAT_READ_EVENT = "tnm:chat-read";

// Số chưa đọc theo tin mới nhất của dự án: không có tin mới thì không hỏi lại máy chủ
const unreadCache = new Map<string, { lastId: string; unread: number }>();
export function forgetUnread() { unreadCache.clear(); }

/** Trao đổi 30 ngày gần đây, mỗi dự án một dòng, mới nhất trước. */
export async function myConversations(): Promise<Conversation[]> {
  const client = getSupabaseClient();
  const userId = (await client?.auth.getSession())?.data.session?.user.id;
  if (!client || !userId) return [];
  const { data, error } = await client.from("project_messages").select("id, project_id, body, created_by, created_by_name, created_at")
    .is("deleted_at", null).gte("created_at", daysAgo(30)).order("created_at", { ascending: false }).limit(500);
  if (error) return [];
  const latest = new Map<string, Row>();
  const fromOthers = new Set<string>();
  for (const row of (data ?? []) as Row[]) {
    const projectId = str(row.project_id);
    if (!latest.has(projectId)) latest.set(projectId, row);
    if (str(row.created_by) !== userId) fromOthers.add(projectId);
  }
  return Promise.all([...latest].slice(0, 30).map(async ([projectId, row]) => {
    const lastId = str(row.id);
    const key = `${userId}:${projectId}`;
    let unread = 0;
    if (fromOthers.has(projectId)) {
      const hit = unreadCache.get(key);
      if (hit?.lastId === lastId) unread = hit.unread;
      else {
        const result = await client.rpc("project_chat_unread", { p_project: projectId });
        unread = Number(result.data ?? 0);
        if (!result.error) unreadCache.set(key, { lastId, unread });
      }
    }
    return { projectId, lastId, author: str(row.created_by) === userId ? "Bạn" : str(row.created_by_name), text: str(row.body).replace(/\s+/g, " ").trim() || "Tệp đính kèm", at: str(row.created_at), unread };
  }));
}
