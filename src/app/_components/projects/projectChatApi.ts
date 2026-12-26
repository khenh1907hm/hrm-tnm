"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { dispatchNotificationEmails } from "../../../lib/approvalEmailDispatch";
import type { ChatDraft, ChatFile, ChatFilter, ChatMessage, ChatPerson, MyTask, TaskStatus, TaskType } from "../../../modules/projects/chat";
import { storageName } from "../purchases/purchaseFiles";

const BUCKET = "project-files";
const PAGE = 30;
type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));
const orNull = (value: unknown) => (value === null || value === undefined || value === "" ? null : String(value));

const ERRORS: Record<string, string> = {
  FORBIDDEN: "Bạn không có quyền làm việc này trong dự án.", CHAT_EMPTY: "Nhập nội dung hoặc đính kèm tệp.", CHAT_TOO_LONG: "Nội dung quá dài.",
  CHAT_TOO_MANY_FILES: "Mỗi tin đính kèm tối đa 10 tệp.", CHAT_TOO_MANY_PEOPLE: "Chọn tối đa 20 người.", CHAT_BAD_PERSON: "Có người vừa chọn không còn mở được dự án này. Tải lại trang rồi chọn lại.",
  CHAT_BAD_FILE: "Tệp chưa tải lên xong, gửi lại giúp.", CHAT_NOT_FOUND: "Tin này không còn. Tải lại trang.", TASK_NEEDS_PERSON: "Chọn người nhận việc.", TASK_BAD_STATUS: "Trạng thái không hợp lệ.",
};
const fail = (message: string): never => {
  const code = /\b[A-Z][A-Z_]{4,}\b/.exec(message)?.[0] ?? "";
  if (/project_messages|project_chat|project_task|my_project_tasks/.test(message) && /does not exist|not find|schema cache/i.test(message)) throw new Error("Phần trao đổi đang được bật, vui lòng quay lại sau.");
  throw new Error(ERRORS[code] ?? (/fetch|network/i.test(message) ? "Mất kết nối mạng, thử lại." : "Không thực hiện được, thử lại."));
};

export type ChatPage = { messages: ChatMessage[]; more: boolean };
export type ChatApi = {
  me(): Promise<string | null>;
  people(projectId: string): Promise<ChatPerson[]>;
  /** Tin gốc mới nhất trước, kèm trả lời. limit tăng dần khi bấm "Xem tin cũ hơn". */
  list(projectId: string, filter: ChatFilter, limit: number): Promise<ChatPage>;
  /** Một tin gốc theo id (mở từ thông báo); không còn thì null. */
  one(projectId: string, id: string): Promise<ChatMessage | null>;
  send(id: string, projectId: string, parentId: string | null, draft: ChatDraft, files: readonly File[]): Promise<void>;
  setStatus(id: string, status: TaskStatus, note: string): Promise<void>;
  remove(id: string): Promise<void>;
  download(file: ChatFile): Promise<Blob>;
  unread(projectId: string): Promise<number>;
  markRead(projectId: string): Promise<void>;
};
export const CHAT_PAGE = PAGE;

const COLUMNS = "*, project_message_people(user_id, name), project_message_files(path, file_name, size_bytes)";
const fromRow = (row: Row): ChatMessage => ({
  id: str(row.id), projectId: str(row.project_id), parentId: orNull(row.parent_id), kind: row.kind as ChatMessage["kind"], taskType: orNull(row.task_type) as TaskType | null, body: str(row.body),
  dueOn: orNull(row.due_on), status: orNull(row.status) as TaskStatus | null, doneAt: orNull(row.done_at), doneByName: str(row.done_by_name), authorId: orNull(row.created_by), authorName: str(row.created_by_name),
  createdAt: str(row.created_at), deleted: row.deleted_at !== null && row.deleted_at !== undefined,
  people: ((row.project_message_people ?? []) as Row[]).map((item) => ({ userId: str(item.user_id), name: str(item.name) })).sort((a, b) => a.name.localeCompare(b.name, "vi")),
  files: ((row.project_message_files ?? []) as Row[]).map((item) => ({ path: str(item.path), fileName: str(item.file_name), sizeBytes: Number(item.size_bytes ?? 0) })),
  replies: [],
});

function liveApi(): ChatApi {
  const client = getSupabaseClient()!;
  const rpc = async (name: string, args: Record<string, unknown>) => { const { data, error } = await client.rpc(name, args); if (error) fail(error.message); return data as unknown; };
  const withReplies = async (roots: ChatMessage[]) => {
    if (!roots.length) return roots;
    const replies: ChatMessage[] = [];
    // Máy chủ trả tối đa 1.000 dòng mỗi lần
    for (let from = 0; ; from += 1000) {
      const { data, error } = await client.from("project_messages").select(COLUMNS).in("parent_id", roots.map((item) => item.id)).order("created_at").order("id").range(from, from + 999);
      if (error) fail(error.message);
      replies.push(...((data ?? []) as Row[]).map(fromRow));
      if ((data ?? []).length < 1000) break;
    }
    return roots.map((root) => ({ ...root, replies: replies.filter((item) => item.parentId === root.id && !item.deleted) }));
  };
  const me = async () => (await client.auth.getSession()).data.session?.user.id ?? null;
  return {
    me,
    async people(projectId) { return ((await rpc("project_chat_people", { p_project: projectId }) ?? []) as Row[]).map((row) => ({ userId: str(row.user_id), name: str(row.name), note: str(row.note) })); },
    async list(projectId, filter, limit) {
      const mine = filter === "mine" ? await me() : null;
      // Lọc theo người nhận qua một liên kết riêng để danh sách người của tin vẫn đủ
      let query = client.from("project_messages").select(filter === "mine" ? `${COLUMNS}, assigned:project_message_people!inner(user_id)` : COLUMNS).eq("project_id", projectId).is("parent_id", null);
      if (filter !== "all") query = query.eq("kind", "task").in("status", ["open", "doing"]).is("deleted_at", null);
      if (filter === "mine") query = query.eq("assigned.user_id", mine ?? "00000000-0000-0000-0000-000000000000");
      const { data, error } = await query.order("created_at", { ascending: false }).limit(limit + 1);
      if (error) fail(error.message);
      const rows = ((data ?? []) as unknown as Row[]).map(fromRow);
      return { messages: await withReplies(rows.slice(0, limit)), more: rows.length > limit };
    },
    async one(projectId, id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const { data, error } = await client.from("project_messages").select(COLUMNS).eq("project_id", projectId).eq("id", id).is("parent_id", null).maybeSingle();
      if (error) fail(error.message);
      return data ? (await withReplies([fromRow(data as unknown as Row)]))[0]! : null;
    },
    async send(id, projectId, parentId, draft, files) {
      const uploaded: { path: string; name: string; size: number }[] = [];
      for (const [index, file] of files.entries()) {
        const path = `${projectId}/chat-${id}-${index + 1}-${storageName(file.name)}`;
        const { error } = await client.storage.from(BUCKET).upload(path, file, { upsert: false, contentType: file.type || "application/octet-stream" });
        // Gửi lại sau khi mất mạng: tệp lần trước đã lên rồi thì dùng luôn
        if (error && !/exists|duplicate/i.test(error.message)) throw new Error(`Không tải được tệp ${file.name}, thử gửi lại.`);
        uploaded.push({ path, name: file.name, size: file.size });
      }
      await rpc("project_message_send", { p_id: id, p_project: projectId, p_parent: parentId, p_kind: draft.kind, p_task_type: draft.kind === "task" ? draft.taskType : null, p_body: draft.body, p_due: draft.kind === "task" ? draft.dueOn : null, p_people: draft.people, p_files: uploaded });
      if (draft.people.length) dispatchNotificationEmails();
    },
    async setStatus(id, status, note) { await rpc("project_task_set_status", { p_id: id, p_status: status, p_note: note }); if (status === "done") dispatchNotificationEmails(); },
    async remove(id) { await rpc("project_message_delete", { p_id: id }); },
    async download(file) { const { data, error } = await client.storage.from(BUCKET).download(file.path); if (error || !data) throw new Error(`Không tải được tệp ${file.fileName}.`); return data; },
    async unread(projectId) { return Number(await rpc("project_chat_unread", { p_project: projectId }) ?? 0); },
    async markRead(projectId) { await rpc("project_chat_mark_read", { p_project: projectId }); },
  };
}

/** Bản demo: giữ trong phiên đang mở, một người dùng. */
const DEMO_ME = "demo-me";
const demoPeople: ChatPerson[] = [{ userId: DEMO_ME, name: "Bản demo", note: "pm" }, { userId: "demo-1", name: "Nguyễn Văn An", note: "commander" }, { userId: "demo-2", name: "Trần Thị Bình", note: "accounting" }, { userId: "demo-3", name: "Lê Minh Châu", note: "engineer" }];
const demoRows: ChatMessage[] = [];
const demoFiles = new Map<string, File>();
export const demoChatApi: ChatApi = {
  async me() { return DEMO_ME; },
  async people() { return demoPeople; },
  async list(projectId, filter, limit) {
    const roots = demoRows.filter((item) => item.projectId === projectId && !item.parentId && (filter === "all" || (item.kind === "task" && !item.deleted && (item.status === "open" || item.status === "doing") && (filter === "tasks" || item.people.some((person) => person.userId === DEMO_ME))))).reverse();
    return { messages: roots.slice(0, limit).map((root) => ({ ...root, replies: demoRows.filter((item) => item.parentId === root.id && !item.deleted) })), more: roots.length > limit };
  },
  async one(projectId, id) { const root = demoRows.find((item) => item.projectId === projectId && item.id === id); return root ? { ...root, replies: demoRows.filter((item) => item.parentId === id && !item.deleted) } : null; },
  async send(id, projectId, parentId, draft, files) {
    if (demoRows.some((item) => item.id === id)) return;
    const task = draft.kind === "task";
    const saved = files.map((file, index) => { const path = `${projectId}/chat-${id}-${index}-${file.name}`; demoFiles.set(path, file); return { path, fileName: file.name, sizeBytes: file.size }; });
    demoRows.push({ id, projectId, parentId, kind: draft.kind, taskType: task ? draft.taskType : null, body: draft.body.trim(), dueOn: task ? draft.dueOn : null, status: task ? "open" : null, doneAt: null, doneByName: "", authorId: DEMO_ME, authorName: "Bản demo", createdAt: new Date().toISOString(), deleted: false, people: demoPeople.filter((person) => draft.people.includes(person.userId)), files: saved, replies: [] });
  },
  async setStatus(id, status, note) {
    const task = demoRows.find((item) => item.id === id);
    if (!task || task.status === status) return;
    const label = { open: "mở lại việc", doing: "đang làm", done: "đã làm xong", cancelled: "hủy việc" }[status];
    Object.assign(task, { status, doneAt: status === "done" ? new Date().toISOString() : null, doneByName: status === "done" ? "Bản demo" : "" });
    demoRows.push({ ...task, id: crypto.randomUUID(), parentId: id, kind: "event", taskType: null, status: null, body: note.trim() ? `${label}: ${note.trim()}` : label, authorId: DEMO_ME, authorName: "Bản demo", createdAt: new Date().toISOString(), people: [], files: [], replies: [] });
  },
  async remove(id) { const item = demoRows.find((row) => row.id === id); if (item) Object.assign(item, { deleted: true, body: "", files: [], status: item.kind === "task" ? "cancelled" : null }); },
  async download(file) { return demoFiles.get(file.path)!; },
  async unread() { return 0; },
  async markRead() { /* demo chỉ có một người */ },
};

let live: ChatApi | null = null;
export const chatApi = (): ChatApi => (getSupabaseClient() ? (live ??= liveApi()) : demoChatApi);

export async function myProjectTasks(): Promise<MyTask[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc("my_project_tasks");
  if (error || !Array.isArray(data)) return [];
  return (data as Row[]).map((row) => ({
    id: str(row.id), projectId: str(row.project_id), projectCode: str(row.project_code), projectName: str(row.project_name), taskType: str(row.task_type) as TaskType, body: str(row.body), dueOn: orNull(row.due_on),
    status: str(row.status) as TaskStatus, authorName: str(row.created_by_name), createdAt: str(row.created_at), people: Array.isArray(row.people) ? row.people.map(str) : [], mine: row.mine === true,
  }));
}
