/** Trao đổi và giao việc trong dự án (bảng project_messages; quy tắc ghi ở máy chủ: 20270101560000_project_chat_tasks.sql). */
export type TaskType = "general" | "purchase" | "invoice" | "project" | "document";
export const TASK_TYPE_LABELS: Record<TaskType, string> = { general: "Việc chung", purchase: "Mua hàng", invoice: "Gửi hóa đơn", project: "Tạo dự án", document: "Hồ sơ, bản vẽ" };
export type TaskStatus = "open" | "doing" | "done" | "cancelled";
export const TASK_STATUS_LABELS: Record<TaskStatus, string> = { open: "Chưa làm", doing: "Đang làm", done: "Đã xong", cancelled: "Đã hủy" };

export type ChatPerson = { userId: string; name: string; note: string };
export type ChatFile = { path: string; fileName: string; sizeBytes: number };
export type ChatMessage = {
  id: string;
  projectId: string;
  parentId: string | null;
  kind: "message" | "task" | "event";
  taskType: TaskType | null;
  body: string;
  dueOn: string | null;
  status: TaskStatus | null;
  doneAt: string | null;
  doneByName: string;
  authorId: string | null;
  authorName: string;
  createdAt: string;
  deleted: boolean;
  people: { userId: string; name: string }[];
  files: ChatFile[];
  replies: ChatMessage[];
};
export type ChatDraft = { kind: "message" | "task"; taskType: TaskType; body: string; dueOn: string | null; people: string[] };
export type ChatFilter = "all" | "tasks" | "mine";
/** Một việc đang mở ở trang "Việc của tôi". */
export type MyTask = { id: string; projectId: string; projectCode: string; projectName: string; taskType: TaskType; body: string; dueOn: string | null; status: TaskStatus; authorName: string; createdAt: string; people: string[]; mine: boolean };

export const MAX_CHAT_FILES = 10;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;

/** Kiểm tra trước khi gửi (máy chủ kiểm tra lại). Trả về câu báo lỗi hoặc null. */
export function chatDraftIssue(draft: ChatDraft, files: readonly { name: string; size: number }[]): string | null {
  const text = draft.body.trim();
  if (draft.kind === "task" && !text) return "Ghi nội dung việc cần làm.";
  if (draft.kind === "task" && !draft.people.length) return "Chọn người nhận việc.";
  if (!text && !files.length) return "Nhập nội dung hoặc đính kèm tệp.";
  if (text.length > 4000) return "Nội dung dài quá 4.000 ký tự.";
  if (files.length > MAX_CHAT_FILES) return `Mỗi tin đính kèm tối đa ${MAX_CHAT_FILES} tệp.`;
  const big = files.find((file) => file.size > MAX_FILE_BYTES);
  if (big) return `Tệp ${big.name} lớn hơn 25 MB.`;
  const empty = files.find((file) => file.size === 0);
  if (empty) return `Tệp ${empty.name} trống.`;
  return null;
}

export const isOpenTask = (status: TaskStatus | null) => status === "open" || status === "doing";
/** Quá hạn: việc còn mở mà hạn đã trước hôm nay. */
export const isOverdue = (task: { dueOn: string | null; status: TaskStatus | null }, today: string) => Boolean(task.dueOn && isOpenTask(task.status) && task.dueOn < today);

/** Các bước người xem được bấm: người nhận việc làm / xong; người giao và PM thêm mở lại, hủy. */
export function taskActions(task: Pick<ChatMessage, "status" | "authorId" | "people">, me: string | null, isPm: boolean): TaskStatus[] {
  if (!me || !task.status) return [];
  const owner = isPm || task.authorId === me;
  const assigned = task.people.some((person) => person.userId === me);
  if (!owner && !assigned) return [];
  if (!isOpenTask(task.status)) return owner ? ["open"] : [];
  return [...(task.status === "open" ? ["doing" as const] : []), "done", ...(owner ? ["cancelled" as const] : [])];
}

/** Mục của dự án để làm loại việc này (đường dẫn ?muc=); null = không có mục riêng. */
export const TASK_LINKS: Partial<Record<TaskType, { slug: string | null; label: string }>> = {
  purchase: { slug: "yeu-cau-vat-tu", label: "Mở Purchasing" },
  invoice: { slug: "de-nghi-thanh-toan", label: "Mở đề nghị thanh toán" },
  project: { slug: null, label: "Mở danh sách dự án" },
  document: { slug: "tai-lieu", label: "Mở Documents" },
};
