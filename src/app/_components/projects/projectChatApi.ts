"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { dispatchNotificationEmails } from "../../../lib/approvalEmailDispatch";
import type { ChatDraft, ChatFile, ChatFilter, ChatMessage, ChatPerson, ChatQuote, MyTask, TaskStatus, TaskType } from "../../../modules/projects/chat";
import { storageName } from "../purchases/purchaseFiles";

const BUCKET = "project-files";
const PAGE = 40;
/** Máy chủ trả tối đa 1.000 dòng mỗi lần. */
const MOST = 999;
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
  /** Ai giữ vai trò nào để gắn tên nhanh (Sếp, Kho, Kế toán, PM…). */
  tags(projectId: string): Promise<{ tag: string; userId: string }[]>;
  /** `limit` tin mới nhất, xếp từ cũ đến mới như nhóm chat. Lọc việc: chỉ các việc, theo thứ tự giao. */
  list(projectId: string, filter: ChatFilter, limit: number): Promise<ChatPage>;
  /** Tin này cách tin mới nhất bao nhiêu tin (mở từ thông báo, bấm tin được trích); không còn thì null. */
  depth(projectId: string, id: string): Promise<number | null>;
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
  quote: null,
});
const asQuote = (item: ChatMessage): ChatQuote => ({ id: item.id, authorName: item.authorName, body: item.body || item.files.map((file) => file.fileName).join(", "), kind: item.kind, deleted: item.deleted });

function liveApi(): ChatApi {
  const client = getSupabaseClient()!;
  const rpc = async (name: string, args: Record<string, unknown>) => { const { data, error } = await client.rpc(name, args); if (error) fail(error.message); return data as unknown; };
  /** Gắn nội dung tin được trích; tin gốc nằm ngoài phần đang tải thì lấy thêm. */
  const withQuotes = async (rows: Row[]) => {
    const quoted = (row: Row) => orNull(row.quote_id) ?? orNull(row.parent_id);
    const known = new Map(rows.map((row) => [str(row.id), fromRow(row)]));
    const missing = [...new Set(rows.map(quoted).filter((id): id is string => id !== null && !known.has(id)))];
    for (let at = 0; at < missing.length; at += 100) {
      const { data, error } = await client.from("project_messages").select(COLUMNS).in("id", missing.slice(at, at + 100));
      if (error) fail(error.message);
      for (const row of (data ?? []) as unknown as Row[]) known.set(str(row.id), fromRow(row));
    }
    return rows.map((row) => { const source = known.get(quoted(row) ?? ""); return { ...known.get(str(row.id))!, quote: source ? asQuote(source) : null }; });
  };
  const me = async () => (await client.auth.getSession()).data.session?.user.id ?? null;
  return {
    me,
    async people(projectId) { return ((await rpc("project_chat_people", { p_project: projectId }) ?? []) as Row[]).map((row) => ({ userId: str(row.user_id), name: str(row.name), note: str(row.note) })); },
    async tags(projectId) { return ((await rpc("project_chat_tags", { p_project: projectId }) ?? []) as Row[]).map((row) => ({ tag: str(row.tag), userId: str(row.user_id) })); },
    async list(projectId, filter, wanted) {
      const limit = Math.min(wanted, MOST);
      const mine = filter === "mine" ? await me() : null;
      // Lọc theo người nhận qua một liên kết riêng để danh sách người của tin vẫn đủ
      let query = client.from("project_messages").select(filter === "mine" ? `${COLUMNS}, assigned:project_message_people!inner(user_id)` : COLUMNS).eq("project_id", projectId);
      if (filter !== "all") query = query.eq("kind", "task").in("status", ["open", "doing"]).is("deleted_at", null);
      if (filter === "mine") query = query.eq("assigned.user_id", mine ?? "00000000-0000-0000-0000-000000000000");
      const { data, error } = await query.order("created_at", { ascending: false }).order("id").limit(limit + 1);
      if (error) fail(error.message);
      const rows = (data ?? []) as unknown as Row[];
      return { messages: (await withQuotes(rows.slice(0, limit))).reverse(), more: rows.length > limit && limit < MOST };
    },
    async depth(projectId, id) {
      if (!/^[0-9a-f-]{36}$/i.test(id)) return null;
      const { data, error } = await client.from("project_messages").select("created_at").eq("project_id", projectId).eq("id", id).maybeSingle();
      if (error) fail(error.message);
      if (!data) return null;
      const { count, error: failed } = await client.from("project_messages").select("id", { count: "exact", head: true }).eq("project_id", projectId).gte("created_at", str((data as Row).created_at));
      if (failed) fail(failed.message);
      return count ?? null;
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
const demoPeople: ChatPerson[] = [{ userId: DEMO_ME, name: "Bản demo", note: "engineer" }, { userId: "demo-1", name: "Nguyễn Văn An", note: "pm" }, { userId: "demo-2", name: "Trần Thị Bình", note: "accounting" }, { userId: "demo-3", name: "Lê Minh Châu", note: "engineer" }, { userId: "demo-4", name: "Phạm Thu Thảo", note: "" }, { userId: "demo-5", name: "Võ Quốc Dũng", note: "leader" }, { userId: "demo-6", name: "Đỗ Kim My", note: "warehouse" }, { userId: "demo-7", name: "Hồ Đăng Hòa", note: "intake" }];
const demoTags = [["hr", 4], ["leader", 5], ["warehouse", 6], ["accounting", 2], ["intake", 7], ["pm", 1]].map(([tag, id]) => ({ tag: String(tag), userId: `demo-${id}` }));
const demoRows: ChatMessage[] = [];
const demoFiles = new Map<string, File>();
const demoSeeded = new Set<string>();
/** Vài tin mẫu của người khác để bản demo có sẵn cuộc trò chuyện. */
function seedDemo(projectId: string) {
  if (demoSeeded.has(projectId)) return;
  demoSeeded.add(projectId);
  const start = Date.now() - 26 * 3_600_000;
  ([["demo-1", 0, "Sáng mai đổ bê tông khu A, mọi người chuẩn bị giúp."], ["demo-1", 1, "@Kho kiểm tra lại số ty ren còn trong kho nhé", "demo-6"], ["demo-6", 9, "Còn 120 cây, đủ dùng hết tuần."], ["demo-5", 1500, "@Bản demo gửi hình hiện trường trước 5 giờ chiều.", DEMO_ME]] as [string, number, string, string?][]).forEach(([author, minutes, body, to]) => demoRows.push({
    id: crypto.randomUUID(), projectId, parentId: null, kind: "message", taskType: null, body, dueOn: null, status: null, doneAt: null, doneByName: "", authorId: author, authorName: demoPeople.find((person) => person.userId === author)!.name,
    createdAt: new Date(start + minutes * 60_000).toISOString(), deleted: false, people: demoPeople.filter((person) => person.userId === to), files: [], quote: null,
  }));
}
export const demoChatApi: ChatApi = {
  async me() { return DEMO_ME; },
  async people() { return demoPeople; },
  async tags() { return demoTags; },
  async list(projectId, filter, limit) {
    seedDemo(projectId);
    const rows = demoRows.filter((item) => item.projectId === projectId && (filter === "all" || (item.kind === "task" && !item.deleted && (item.status === "open" || item.status === "doing") && (filter === "tasks" || item.people.some((person) => person.userId === DEMO_ME)))));
    return { messages: rows.slice(-limit).map((item) => { const source = demoRows.find((row) => row.id === item.quote?.id); return { ...item, quote: source ? asQuote(source) : null }; }), more: rows.length > limit };
  },
  async depth(projectId, id) { const rows = demoRows.filter((item) => item.projectId === projectId), at = rows.findIndex((item) => item.id === id); return at < 0 ? null : rows.length - at; },
  async send(id, projectId, parentId, draft, files) {
    if (demoRows.some((item) => item.id === id)) return;
    const task = draft.kind === "task";
    const source = demoRows.find((item) => item.id === parentId);
    const saved = files.map((file, index) => { const path = `${projectId}/chat-${id}-${index}-${file.name}`; demoFiles.set(path, file); return { path, fileName: file.name, sizeBytes: file.size }; });
    demoRows.push({ id, projectId, parentId, kind: draft.kind, taskType: task ? draft.taskType : null, body: draft.body.trim(), dueOn: task ? draft.dueOn : null, status: task ? "open" : null, doneAt: null, doneByName: "", authorId: DEMO_ME, authorName: "Bản demo", createdAt: new Date().toISOString(), deleted: false, people: demoPeople.filter((person) => draft.people.includes(person.userId)), files: saved, quote: source ? asQuote(source) : null });
  },
  async setStatus(id, status, note) {
    const task = demoRows.find((item) => item.id === id);
    if (!task || task.status === status) return;
    const label = { open: "mở lại việc", doing: "đang làm", done: "đã làm xong", cancelled: "hủy việc" }[status];
    Object.assign(task, { status, doneAt: status === "done" ? new Date().toISOString() : null, doneByName: status === "done" ? "Bản demo" : "" });
    demoRows.push({ ...task, id: crypto.randomUUID(), parentId: id, kind: "event", taskType: null, status: null, body: note.trim() ? `${label}: ${note.trim()}` : label, authorId: DEMO_ME, authorName: "Bản demo", createdAt: new Date().toISOString(), people: [], files: [], quote: asQuote(task) });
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
