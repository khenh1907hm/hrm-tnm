"use client";
import "./projectChat.css";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { CalendarClock, Check, CornerDownRight, ExternalLink, ListTodo, MessageSquare, Paperclip, RotateCcw, Search, Send, Trash2, UserRound, X } from "lucide-react";
import { normalizeText } from "../../../lib/text";
import {
  chatDraftIssue, isOpenTask, isOverdue, taskActions, TASK_LINKS, TASK_STATUS_LABELS, TASK_TYPE_LABELS,
  type ChatDraft, type ChatFile, type ChatFilter, type ChatMessage, type ChatPerson, type TaskStatus, type TaskType,
} from "../../../modules/projects/chat";
import { MEMBER_ROLE_LABELS, type MemberRole } from "../../../modules/projects/types";
import { openAppLink } from "../accountApi";
import { confirmDialog, promptDialog } from "../dialogs";
import { AttachmentViewer, canPreview } from "../purchases/AttachmentViewer";
import { downloadBytes } from "../purchases/FormExport";
import { formatSize, type Attachment, type AttachmentApi } from "../purchases/purchaseFiles";
import { projectPath, VIEW_PATHS } from "../routes";
import { SkeletonLines } from "../Skeleton";
import type { Notify } from "../Toast";
import type { TabProps } from "./ProjectDetail";
import { CHAT_PAGE, chatApi } from "./projectChatApi";

const NOTE_LABELS: Record<string, string> = { leader: "Lãnh đạo", technical: "Kỹ thuật", material: "Vật tư", warehouse: "Kho", accounting: "Kế toán", intake: "Tiếp nhận", sales: "Kinh doanh", approver: "Người duyệt", director: "Giám đốc / Admin" };
const noteLabel = (person: ChatPerson, members: TabProps["data"]["members"]) => {
  // "leader" là Tổ trưởng trong dự án, hoặc phòng Lãnh đạo: xem người đó có trong tổ của dự án không
  if (person.note === "leader" && members.some((member) => member.role === "leader" && member.displayName === person.name)) return MEMBER_ROLE_LABELS.leader;
  return NOTE_LABELS[person.note] ?? MEMBER_ROLE_LABELS[person.note as MemberRole] ?? "";
};
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const text = (error: unknown) => (error instanceof Error ? error.message : "Không thực hiện được, thử lại.");
const STATUS_TONE: Record<TaskStatus, string> = { open: "warn", doing: "info", done: "ok", cancelled: "none" };
const ACTION_LABELS: Record<TaskStatus, string> = { open: "Mở lại", doing: "Bắt đầu làm", done: "Đã xong", cancelled: "Hủy việc" };
const emptyDraft = (kind: ChatDraft["kind"] = "message"): ChatDraft => ({ kind, taskType: "general", body: "", dueOn: null, people: [] });

/** Trao đổi chung của dự án và giao việc cho từng người, kèm tệp. Tin mới nhất ở trên; trả lời nằm dưới tin gốc. */
export function ProjectChatTab({ data, viewer, setNotice, active = true }: Pick<TabProps, "data" | "viewer" | "setNotice"> & { /** Khung nổi đang đóng: giữ tin soạn dở nhưng không tải, không đánh dấu đã đọc. */ active?: boolean }) {
  const api = chatApi();
  const projectId = data.project.id;
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [me, setMe] = useState<string | null>(null);
  const [filter, setFilter] = useState<ChatFilter>("all");
  const [limit, setLimit] = useState(CHAT_PAGE);
  const [page, setPage] = useState<{ key: string; messages: ChatMessage[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState("");
  // Mở từ thông báo: ?tin=<id> đưa tin đó lên đầu, kể cả tin cũ
  const [focusId, setFocusId] = useState(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("tin")));
  const [focused, setFocused] = useState<ChatMessage | null>(null);
  const key = `${filter}`;

  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const [next, one] = await Promise.all([api.list(projectId, filter, limit), focusId ? api.one(projectId, focusId) : null]);
      // Lượt tải cũ về sau lượt mới thì bỏ
      if (mine !== turn.current) return;
      setPage({ key: filter, ...next }); setFocused(one); setFailed("");
      if (document.visibilityState === "visible") void api.markRead(projectId).catch(() => undefined);
    } catch (error) { if (mine === turn.current) setFailed(text(error)); }
  }, [api, projectId, filter, limit, focusId]);
  useEffect(() => {
    if (!active) return;
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(tick, 15_000);
    window.addEventListener("focus", tick);
    return () => { turn.current += 1; window.clearTimeout(first); window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [load, active]);
  useEffect(() => {
    let active = true;
    void Promise.all([api.people(projectId), api.me()]).then(([list, id]) => { if (active) { setPeople(list); setMe(id); } }, () => { if (active) setPeople([]); });
    return () => { active = false; };
  }, [api, projectId]);

  const act = async (action: () => Promise<unknown>, done?: string) => {
    try { await action(); if (done) setNotice(done, "success"); } catch (error) { setNotice(text(error), "error"); }
    await load();
  };
  const shown = page?.key === key ? page : null;
  const messages = shown ? shown.messages.filter((item) => item.id !== focused?.id) : [];
  const itemProps = { people: people ?? [], members: data.members, me, isPm: viewer.isPm, isAdmin: viewer.isAdmin, today: data.today, projectId, setNotice, act, reload: load };

  return (
    <div className="pj-page pc-chat">
      <section className="panel pj-section" aria-label="Soạn tin hoặc giao việc">
        <Composer projectId={projectId} people={people} members={data.members} me={me} today={data.today} setNotice={setNotice} onSent={load} />
      </section>

      <div className="pj-toolbar">
        <div className="role-switch" role="group" aria-label="Lọc">
          {([["all", "Tất cả"], ["tasks", "Việc đang mở"], ["mine", "Giao cho tôi"]] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={filter === value} onClick={() => { setFilter(value); setLimit(CHAT_PAGE); setFocusId(null); }}>{label}</button>)}
        </div>
        <span className="muted">Mọi người mở được dự án này đều đọc được tin và tệp ở đây.</span>
      </div>

      {failed && <p className="warn-text" role="alert">{failed} <button type="button" className="link-button" onClick={() => void load()}>Tải lại</button></p>}
      {focused && <div className="pc-focus"><MessageCard {...itemProps} message={focused} highlight /><button type="button" className="link-button" onClick={() => setFocusId(null)}>Xem tất cả trao đổi</button></div>}
      {!shown ? (!failed && <SkeletonLines label="Đang tải trao đổi…" />) : !messages.length && !focused ? (
        <div className="panel empty-state"><p>{filter === "all" ? "Chưa có trao đổi nào. Nhắn tin đầu tiên hoặc giao việc ở khung trên." : filter === "tasks" ? "Không có việc nào đang mở." : "Không có việc nào đang giao cho bạn."}</p></div>
      ) : <div className="pc-list">{messages.map((message) => <MessageCard key={message.id} {...itemProps} message={message} />)}</div>}
      {shown?.more && <button type="button" className="button" onClick={() => setLimit((value) => value + CHAT_PAGE)}>Xem tin cũ hơn</button>}
    </div>
  );
}

type ComposerProps = { projectId: string; people: ChatPerson[] | null; members: TabProps["data"]["members"]; me: string | null; today: string; setNotice: Notify; onSent: () => Promise<void>; parentId?: string; onCancel?: () => void };
function Composer(props: ComposerProps) {
  const reply = Boolean(props.parentId);
  const [draft, setDraft] = useState<ChatDraft>(emptyDraft());
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  // Một mã cho mỗi tin đang soạn: gửi lại sau khi mất mạng không tạo tin trùng
  const id = useRef<string | null>(null);
  const set = (part: Partial<ChatDraft>) => setDraft((current) => ({ ...current, ...part }));
  const task = draft.kind === "task";
  const addFiles = (list: Iterable<File>) => {
    // Đổi tệp sau một lần gửi hỏng: dùng mã mới để không lẫn với tệp đã tải lên trước đó
    id.current = null;
    setFiles((current) => [...current, ...Array.from(list).filter((file) => !current.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified))]);
  };
  const send = async () => {
    const issue = chatDraftIssue(draft, files);
    if (issue) { props.setNotice(issue, "error"); return; }
    setBusy(true);
    try {
      id.current ??= crypto.randomUUID();
      await chatApi().send(id.current, props.projectId, props.parentId ?? null, draft, files);
      id.current = null;
      if (task) props.setNotice(`Đã giao việc cho ${draft.people.length === 1 ? props.people?.find((person) => person.userId === draft.people[0])?.name ?? "1 người" : `${draft.people.length} người`}.`, "success");
      setDraft(emptyDraft(draft.kind)); setFiles([]);
      props.onCancel?.();
      await props.onSent();
    } catch (error) { props.setNotice(text(error), "error"); } finally { setBusy(false); }
  };
  return (
    <form className={`pc-composer${over ? " over" : ""}`} onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (!busy) void send(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setOver(false); addFiles(event.dataTransfer.files); }}>
      {!reply && <div className="role-switch" role="group" aria-label="Loại tin">
        <button type="button" aria-pressed={!task} onClick={() => set({ kind: "message" })}><MessageSquare className="ico" size={15} aria-hidden="true" /> Nhắn tin</button>
        <button type="button" aria-pressed={task} onClick={() => set({ kind: "task" })}><ListTodo className="ico" size={15} aria-hidden="true" /> Giao việc</button>
      </div>}
      {task && <div className="pc-task-fields">
        <label className="field"><span>Loại việc</span><select value={draft.taskType} onChange={(event) => set({ taskType: event.target.value as TaskType })}>{(Object.keys(TASK_TYPE_LABELS) as TaskType[]).map((type) => <option key={type} value={type}>{TASK_TYPE_LABELS[type]}</option>)}</select></label>
        <label className="field"><span>Hạn xong (không bắt buộc)</span><input type="date" min={props.today} value={draft.dueOn ?? ""} onChange={(event) => set({ dueOn: event.target.value || null })} /></label>
      </div>}
      <PeoplePicker label={task ? "Giao cho *" : "Nhắc tên (không bắt buộc)"} people={props.people} members={props.members} me={task ? null : props.me} value={draft.people} onChange={(next) => set({ people: next })} />
      <label className="field"><span className={reply ? "sr-only" : undefined}>{task ? "Việc cần làm *" : reply ? "Trả lời" : "Nội dung"}</span>
        <textarea rows={reply ? 2 : 3} maxLength={4000} value={draft.body} placeholder={task ? "vd: Gửi hóa đơn đợt 1 cho khách, kèm biên bản nghiệm thu" : reply ? "Viết trả lời…" : "Nhắn cho cả dự án…"} onChange={(event) => set({ body: event.target.value })}
          onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); addFiles(event.clipboardData.files); } }} /></label>
      {files.length > 0 && <ul className="pc-files">{files.map((file, index) => <li key={`${file.name}|${file.size}|${index}`}><Paperclip size={14} aria-hidden="true" /><span>{file.name}</span><small className="muted">{formatSize(file.size)}</small><button type="button" className="pc-x" aria-label={`Bỏ tệp ${file.name}`} disabled={busy} onClick={() => { id.current = null; setFiles((current) => current.filter((_, item) => item !== index)); }}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
      <div className="button-row">
        <label className="button"><Paperclip className="ico" size={16} aria-hidden="true" /> Đính kèm<input type="file" multiple hidden disabled={busy} onChange={(event) => { const list = Array.from(event.target.files ?? []); event.target.value = ""; addFiles(list); }} /></label>
        <button type="submit" className="button primary" disabled={busy}><Send className="ico" size={16} aria-hidden="true" /> {busy ? "Đang gửi…" : task ? "Giao việc" : "Gửi"}</button>
        {props.onCancel && <button type="button" className="button" disabled={busy} onClick={props.onCancel}>Đóng</button>}
      </div>
    </form>
  );
}

function PeoplePicker(props: { label: string; people: ChatPerson[] | null; members: TabProps["data"]["members"]; me: string | null; value: string[]; onChange: (next: string[]) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const people = useMemo(() => props.people ?? [], [props.people]);
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const matches = people.filter((person) => person.userId !== props.me && !props.value.includes(person.userId) && tokens.every((token) => normalizeText(`${person.name} ${noteLabel(person, props.members)}`).includes(token)));
  const pick = (person: ChatPerson) => { props.onChange([...props.value, person.userId]); setQuery(""); };
  return (
    <div className="field pc-people" ref={box}>
      <span>{props.label}</span>
      <div className="pc-people-box">
        {props.value.map((id) => { const name = people.find((person) => person.userId === id)?.name ?? "?"; return <span key={id} className="pc-chip">{name}<button type="button" className="pc-x" aria-label={`Bỏ ${name}`} onClick={() => props.onChange(props.value.filter((item) => item !== id))}><X size={13} aria-hidden="true" /></button></span>; })}
        <span className="pc-search"><Search size={14} aria-hidden="true" /><input type="text" role="combobox" aria-label={props.label} aria-expanded={open} aria-controls={listId} value={query} placeholder={props.people ? "Tìm tên hoặc bộ phận" : "Đang tải…"} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (open && matches[0] && query.trim()) pick(matches[0]); } else if (event.key === "Escape") setOpen(false); else if (event.key === "Backspace" && !query && props.value.length) props.onChange(props.value.slice(0, -1)); }} /></span>
      </div>
      {open && props.people && <ul className="pc-options" id={listId}>{matches.length ? matches.slice(0, 50).map((person) => <li key={person.userId}><button type="button" onClick={() => pick(person)}><UserRound size={15} aria-hidden="true" /> {person.name} <small className="muted">{noteLabel(person, props.members)}</small></button></li>) : <li className="muted">Không có ai khớp. Chỉ chọn được người có tài khoản và mở được dự án này.</li>}</ul>}
    </div>
  );
}

type CardProps = { message: ChatMessage; highlight?: boolean; people: ChatPerson[]; members: TabProps["data"]["members"]; me: string | null; isPm: boolean; isAdmin: boolean; today: string; projectId: string; setNotice: Notify; act: (action: () => Promise<unknown>, done?: string) => Promise<void>; reload: () => Promise<void> };
function MessageCard(props: CardProps) {
  const { message, me } = props;
  const [replying, setReplying] = useState(false);
  const task = message.kind === "task" && !message.deleted;
  const late = isOverdue(message, props.today);
  const link = task && isOpenTask(message.status) && message.taskType ? TASK_LINKS[message.taskType] : undefined;
  const change = async (status: TaskStatus) => {
    let note = "";
    if (status !== "doing") {
      const asked = await promptDialog(status === "done" ? "Ghi chú khi xong (không bắt buộc):" : status === "open" ? "Vì sao mở lại? (không bắt buộc)" : "Vì sao hủy? (không bắt buộc)");
      if (asked === null) return;
      note = asked;
    }
    await props.act(() => chatApi().setStatus(message.id, status, note), status === "done" ? "Đã báo xong việc." : undefined);
  };
  const canRemove = (item: ChatMessage) => item.kind !== "event" && !item.deleted && (props.isAdmin || item.authorId === me);
  const remove = async (item: ChatMessage) => { if (await confirmDialog(item.kind === "task" ? "Thu hồi việc này? Nội dung và tệp không xem lại được, việc chuyển sang đã hủy." : "Thu hồi tin này? Nội dung và tệp không xem lại được.")) await props.act(() => chatApi().remove(item.id)); };
  return (
    <article className={`panel pc-card${task ? " task" : ""}${props.highlight ? " highlight" : ""}`}>
      <header><b>{message.authorName || "—"}</b><small className="muted">{when(message.createdAt)}</small>
        {task && <><span className="pill none">{TASK_TYPE_LABELS[message.taskType ?? "general"]}</span><span className={`pill ${STATUS_TONE[message.status!]}`}>{TASK_STATUS_LABELS[message.status!]}</span></>}
        {canRemove(message) && <button type="button" className="pc-x pc-remove" aria-label="Thu hồi" title="Thu hồi" onClick={() => void remove(message)}><Trash2 size={15} aria-hidden="true" /></button>}</header>
      {message.deleted ? <p className="muted"><i>Tin đã thu hồi</i></p> : <>
        {task && <p className="pc-meta"><span><UserRound size={14} aria-hidden="true" /> Giao cho <b>{message.people.map((person) => person.name).join(", ")}</b></span>
          {message.dueOn && <span className={late ? "warn-text" : undefined}><CalendarClock size={14} aria-hidden="true" /> Hạn {dmy(message.dueOn)}{late ? " (quá hạn)" : ""}</span>}
          {message.status === "done" && message.doneAt && <span><Check size={14} aria-hidden="true" /> {message.doneByName} xong {when(message.doneAt)}</span>}</p>}
        <Body message={message} setNotice={props.setNotice} />
        {task && <div className="button-row">
          {taskActions(message, me, props.isPm).map((status) => <button key={status} type="button" className={`button${status === "done" ? " primary" : status === "cancelled" ? " danger" : ""}`} onClick={() => void change(status)}>{status === "done" ? <Check className="ico" size={16} aria-hidden="true" /> : status === "open" ? <RotateCcw className="ico" size={16} aria-hidden="true" /> : null} {ACTION_LABELS[status]}</button>)}
          {link && <button type="button" className="link-button" onClick={() => openAppLink(link.slug ? `${projectPath(props.projectId)}?muc=${link.slug}` : VIEW_PATHS.projects)}><ExternalLink size={14} aria-hidden="true" /> {link.label}</button>}
        </div>}
      </>}
      {message.replies.length > 0 && <ul className="pc-replies">{message.replies.map((item) => item.kind === "event"
        ? <li key={item.id} className="pc-event muted"><b>{item.authorName}</b> {item.body} <small>{when(item.createdAt)}</small></li>
        : <li key={item.id}><header><b>{item.authorName}</b><small className="muted">{when(item.createdAt)}</small>{canRemove(item) && <button type="button" className="pc-x pc-remove" aria-label="Thu hồi" title="Thu hồi" onClick={() => void remove(item)}><Trash2 size={14} aria-hidden="true" /></button>}</header><Body message={item} setNotice={props.setNotice} /></li>)}</ul>}
      {!message.deleted && (replying
        ? <Composer projectId={props.projectId} people={props.people} members={props.members} me={me} today={props.today} setNotice={props.setNotice} onSent={props.reload} parentId={message.id} onCancel={() => setReplying(false)} />
        : <button type="button" className="link-button pc-reply" onClick={() => setReplying(true)}><CornerDownRight size={14} aria-hidden="true" /> Trả lời</button>)}
    </article>
  );
}

function Body({ message, setNotice }: { message: ChatMessage; setNotice: Notify }) {
  const [viewing, setViewing] = useState<ChatFile | null>(null);
  const save = async (file: ChatFile) => { try { const blob = await chatApi().download(file); downloadBytes(new Uint8Array(await blob.arrayBuffer()), file.fileName, blob.type || "application/octet-stream"); } catch (error) { setNotice(text(error), "error"); } };
  return <>
    {message.kind === "message" && message.people.length > 0 && <p className="pc-meta"><span>Nhắc: <b>{message.people.map((person) => person.name).join(", ")}</b></span></p>}
    {message.body && <p className="pc-body"><Linked text={message.body} /></p>}
    {message.files.length > 0 && <ul className="pc-files">{message.files.map((file) => <li key={file.path}><Paperclip size={14} aria-hidden="true" /><button type="button" className="link-button" title={canPreview(file.fileName) ? "Xem" : "Tải về"} onClick={() => canPreview(file.fileName) ? setViewing(file) : void save(file)}>{file.fileName}</button><small className="muted">{formatSize(file.sizeBytes)}</small></li>)}</ul>}
    {viewing && <AttachmentViewer item={asAttachment(viewing)} api={viewerApi} onClose={() => setViewing(null)} />}
  </>;
}
const asAttachment = (file: ChatFile): Attachment => ({ id: file.path, parentId: "", kind: "chat", path: file.path, fileName: file.fileName, sizeBytes: file.sizeBytes, uploadedByName: "", createdAt: "" });
/** Khung xem tệp dùng chung chỉ cần đọc nội dung. */
const viewerApi: AttachmentApi = {
  async list() { return []; }, async upload() { /* chỉ xem */ }, async remove() { /* chỉ xem */ }, async open() { /* chỉ xem */ },
  async download(item) { return new Uint8Array(await (await chatApi().download({ path: item.path, fileName: item.fileName, sizeBytes: item.sizeBytes })).arrayBuffer()); },
};

/** Địa chỉ web trong tin bấm được; phần còn lại hiện nguyên chữ. */
function Linked({ text: body }: { text: string }) {
  return <>{body.split(/(https?:\/\/[^\s<>"]+)/g).map((part, index) => index % 2 ? <a key={index} href={part} target="_blank" rel="noreferrer noopener">{part}</a> : part)}</>;
}
