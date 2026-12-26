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
  /** Tin được trích khi trả lời; null = không trả lời tin nào. */
  quote: ChatQuote | null;
};
export type ChatQuote = { id: string; authorName: string; body: string; kind: ChatMessage["kind"]; deleted: boolean };
export type ChatDraft = { kind: "message" | "task"; taskType: TaskType; body: string; dueOn: string | null; people: string[] };
/** Một lựa chọn khi gõ @: một người, hoặc một bộ phận (nhiều người). insert = chữ đứng sau dấu @ trong tin. */
export type MentionOption = { key: string; label: string; hint: string; insert: string; userIds: string[] };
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

/** Người mặc định luôn có sẵn để gắn tên, theo thứ tự hiện. Nhãn trống = gọi bằng tên riêng của người đó. */
const DEFAULT_TAGS: readonly { tag: string; label: string; hint: string }[] = [
  { tag: "hr", label: "", hint: "Nhân sự" }, { tag: "leader", label: "Sếp", hint: "" }, { tag: "warehouse", label: "Kho", hint: "" },
  { tag: "accounting", label: "Kế toán", hint: "" }, { tag: "intake", label: "", hint: "Kiểm soát đầu vào" }, { tag: "pm", label: "PM", hint: "" },
];
const givenName = (name: string) => name.trim().split(/\s+/).at(-1) ?? "";

/** Các nút gắn tên nhanh của dự án; bộ phận chưa có ai mở được dự án thì không hiện. */
export function defaultMentions(people: readonly ChatPerson[], tags: readonly { tag: string; userId: string }[], me: string | null): MentionOption[] {
  return DEFAULT_TAGS.flatMap(({ tag, label, hint }) => {
    const members = people.filter((person) => person.userId !== me && tags.some((item) => item.tag === tag && item.userId === person.userId));
    if (!members.length) return [];
    if (label) return [{ key: tag, label, hint: members.map((person) => person.name).join(", "), insert: label, userIds: members.map((person) => person.userId) }];
    return members.map((person) => ({ key: `${tag}:${person.userId}`, label: givenName(person.name), hint: `${person.name} · ${hint}`, insert: person.name, userIds: [person.userId] }));
  });
}

const escaped = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** "@tên" đứng riêng: không dính vào chữ phía trước (địa chỉ email) hay phía sau ("@Kho" khác "@Khoa"). */
const mentionPattern = (names: readonly string[]) => {
  const list = [...new Set(names.filter(Boolean))].sort((a, b) => b.length - a.length).map(escaped);
  return list.length ? new RegExp(`(?<![\\p{L}\\p{N}])@(?:${list.join("|")})(?![\\p{L}\\p{N}])`, "gu") : null;
};
/** Những người được gắn tên trong tin. */
export function mentionedIds(body: string, options: readonly MentionOption[]): string[] {
  const pattern = mentionPattern(options.map((item) => item.insert));
  const found = new Set((pattern ? body.match(pattern) ?? [] : []).map((item) => item.slice(1)));
  return [...new Set(options.filter((item) => found.has(item.insert)).flatMap((item) => item.userIds))];
}
/** Cắt tin thành đoạn thường và đoạn gắn tên để tô màu. */
export function splitMentions(body: string, people: readonly { name: string }[]): { text: string; mention: boolean }[] {
  const pattern = people.length ? mentionPattern([...people.map((person) => person.name), ...DEFAULT_TAGS.map((item) => item.label)]) : null;
  if (!pattern) return [{ text: body, mention: false }];
  const parts: { text: string; mention: boolean }[] = [];
  let at = 0;
  for (const match of body.matchAll(pattern)) {
    if (match.index > at) parts.push({ text: body.slice(at, match.index), mention: false });
    parts.push({ text: match[0], mention: true });
    at = match.index + match[0].length;
  }
  if (at < body.length) parts.push({ text: body.slice(at), mention: false });
  return parts;
}
/** Chữ đang gõ sau dấu @ ngay trước con trỏ; null = không đang gắn tên. */
export function mentionQuery(before: string, options: readonly MentionOption[]): { from: number; query: string } | null {
  const match = /(?:^|\s)@([^@\n]{0,40})$/.exec(before);
  if (!match) return null;
  const query = match[1]!;
  // Vừa chọn xong một tên rồi gõ tiếp thì thôi gợi ý
  if (/^\s/.test(query) || options.some((item) => query.startsWith(`${item.insert} `))) return null;
  return { from: before.length - query.length - 1, query };
}
