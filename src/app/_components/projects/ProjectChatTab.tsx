"use client";
import "./projectChat.css";
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, AtSign, CalendarClock, Check, ExternalLink, ListTodo, Paperclip, Reply, RotateCcw, Send, Trash2, UserRound, X } from "lucide-react";
import { normalizeText } from "../../../lib/text";
import {
  chatDraftIssue, defaultMentions, isOpenTask, isOverdue, mentionedIds, mentionQuery, splitMentions, taskActions, TASK_LINKS, TASK_STATUS_LABELS, TASK_TYPE_LABELS,
  type ChatDraft, type ChatFile, type ChatMessage, type ChatPerson, type MentionOption, type TaskStatus,
} from "../../../modules/projects/chat";
import { openAppLink } from "../accountApi";
import { confirmDialog, promptDialog } from "../dialogs";
import { AttachmentViewer, canPreview } from "../purchases/AttachmentViewer";
import { downloadBytes } from "../purchases/FormExport";
import { formatSize, type Attachment, type AttachmentApi } from "../purchases/purchaseFiles";
import { projectPath, VIEW_PATHS } from "../routes";
import { SkeletonLines } from "../Skeleton";
import type { Notify } from "../Toast";
import { CHAT_READ_EVENT } from "../bellApi";
import type { TabProps } from "./ProjectDetail";
import { noteLabel } from "./ChatPeople";
import { CHAT_PAGE, chatApi } from "./projectChatApi";
import { TaskFormModal } from "./TaskFormModal";

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });
const text = (error: unknown) => (error instanceof Error ? error.message : "Không thực hiện được, thử lại.");
const STATUS_TONE: Record<TaskStatus, string> = { open: "warn", doing: "info", done: "ok", cancelled: "none" };
const ACTION_LABELS: Record<TaskStatus, string> = { open: "Mở lại", doing: "Bắt đầu làm", done: "Đã xong", cancelled: "Hủy việc" };

const dayOf = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: "Asia/Ho_Chi_Minh" });
const timeOf = (iso: string) => new Date(iso).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" });
/** Tin liền nhau của cùng một người trong 5 phút thì gộp: chỉ tin đầu có tên và ảnh đại diện. */
const joins = (before: ChatMessage | undefined, item: ChatMessage) => Boolean(before && before.kind !== "event" && item.kind !== "event" && before.authorId === item.authorId && dayOf(before.createdAt) === dayOf(item.createdAt) && Date.parse(item.createdAt) - Date.parse(before.createdAt) < 300_000);
const initial = (name: string) => (name.trim().split(/\s+/).at(-1)?.[0] ?? "?").toUpperCase();
const NEAR_END = 80;

/** Nhóm chat của dự án: tin cũ ở trên, tin mới nối tiếp ở dưới, gắn tên bằng @, trả lời có trích tin, giao việc kèm tệp. */
export function ProjectChatTab({ data, viewer, setNotice, active = true }: Pick<TabProps, "data" | "viewer" | "setNotice"> & { /** Khung nổi đang đóng: giữ tin soạn dở nhưng không tải, không đánh dấu đã đọc. */ active?: boolean }) {
  const api = chatApi();
  const projectId = data.project.id;
  const [people, setPeople] = useState<ChatPerson[] | null>(null);
  const [tags, setTags] = useState<{ tag: string; userId: string }[]>([]);
  const [me, setMe] = useState<string | null>(null);
  const [limit, setLimit] = useState(CHAT_PAGE);
  const [page, setPage] = useState<{ messages: ChatMessage[]; more: boolean } | null>(null);
  const [failed, setFailed] = useState("");
  const [replyTo, setReplyTo] = useState<ChatMessage | null>(null);
  // Tin cần cuộn tới: từ thông báo (?tin=<id>) hoặc bấm vào tin được trích
  const [target, setTarget] = useState<string | null>(() => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("tin")));
  const [marked, setMarked] = useState<string | null>(null);
  const [fresh, setFresh] = useState(false);
  const [tasking, setTasking] = useState(false);

  const turn = useRef(0), readUpTo = useRef("");
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try {
      const next = await api.list(projectId, limit);
      // Lượt tải cũ về sau lượt mới thì bỏ
      if (mine !== turn.current) return;
      setPage(next); setFailed("");
      const last = next.messages.at(-1)?.id ?? "none";
      if (document.visibilityState === "visible" && readUpTo.current !== last) { readUpTo.current = last; void api.markRead(projectId).then(() => { window.dispatchEvent(new Event(CHAT_READ_EVENT)); }).catch(() => { readUpTo.current = ""; }); }
    } catch (error) { if (mine === turn.current) setFailed(text(error)); }
  }, [api, projectId, limit]);
  useEffect(() => {
    if (!active) return;
    const tick = () => { if (document.visibilityState === "visible") void load(); };
    const first = window.setTimeout(() => void load(), 0);
    const timer = window.setInterval(tick, 5_000);
    window.addEventListener("focus", tick);
    return () => { turn.current += 1; window.clearTimeout(first); window.clearInterval(timer); window.removeEventListener("focus", tick); };
  }, [load, active]);
  useEffect(() => {
    let current = true;
    void Promise.all([api.people(projectId), api.me(), api.tags(projectId).catch(() => [])]).then(([list, id, roles]) => { if (current) { setPeople(list); setMe(id); setTags(roles); } }, () => { if (current) setPeople([]); });
    return () => { current = false; };
  }, [api, projectId]);

  const messages = page?.messages;

  // Khung cao vừa đúng phần màn hình còn lại dưới đầu trang (tên dự án, thanh tab dài ngắn tùy dự án) để ô nhắn luôn hiện.
  // Điện thoại: đầu trang chiếm gần hết màn hình thì giữ khung cao, mở tab là cuộn tới ô nhắn. Khung nổi (ChatDock) tự có chiều cao riêng.
  const frame = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const view = frame.current;
    if (!view || view.closest(".pj-dock")) return;
    const measure = () => {
      const top = Math.round(view.getBoundingClientRect().top + window.scrollY), fits = window.innerHeight - top >= 320;
      view.style.setProperty("--pc-top", `${fits ? top : 190}px`);
      return fits;
    };
    if (!measure()) view.scrollIntoView({ block: "end" });
    window.addEventListener("resize", measure);
    const watch = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure);
    watch?.observe(document.body);
    return () => { window.removeEventListener("resize", measure); watch?.disconnect(); };
  }, []);

  // Cuộn: đang ở cuối thì theo tin mới; đang đọc tin cũ thì giữ nguyên chỗ, chỉ hiện nút "Tin mới"
  const box = useRef<HTMLDivElement>(null);
  const atEnd = useRef(true);
  const seen = useRef<{ first: string; last: string; height: number } | null>(null);
  const toEnd = useCallback(() => { atEnd.current = true; setFresh(false); if (box.current) box.current.scrollTop = box.current.scrollHeight; }, []);
  useLayoutEffect(() => {
    const view = box.current;
    if (!view || !active) return;
    if (!messages) { seen.current = null; atEnd.current = true; return; }
    const before = seen.current, first = messages[0]?.id ?? "", last = messages.at(-1)?.id ?? "";
    if (!before || atEnd.current) view.scrollTop = view.scrollHeight;
    else {
      if (before.first !== first && messages.some((item) => item.id === before.first)) view.scrollTop += view.scrollHeight - before.height;
      if (before.last !== last) setFresh(true);
    }
    seen.current = { first, last, height: view.scrollHeight };
  }, [messages, active]);
  // Khung đổi cỡ (bàn phím điện thoại, ô soạn cao lên): đang ở cuối thì vẫn ở cuối
  useEffect(() => {
    const view = box.current;
    if (!view || typeof ResizeObserver === "undefined") return;
    const watch = new ResizeObserver(() => { if (atEnd.current) view.scrollTop = view.scrollHeight; });
    watch.observe(view);
    return () => watch.disconnect();
  }, []);
  const loadOlder = () => { atEnd.current = false; setLimit((value) => (messages && value <= messages.length ? value + CHAT_PAGE : value)); };
  const onScroll = () => {
    const view = box.current;
    if (!view) return;
    atEnd.current = view.scrollHeight - view.scrollTop - view.clientHeight < NEAR_END;
    if (atEnd.current && fresh) setFresh(false);
    if (view.scrollTop < 60 && page?.more && !target) loadOlder();
  };

  useEffect(() => {
    if (!target || !messages || !active) return;
    let current = true;
    const row = box.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(target)}"]`);
    void (async () => {
      if (row) {
        atEnd.current = false;
        row.scrollIntoView({ block: "center" });
        setMarked(target); setTarget(null);
        return;
      }
      const depth = await api.depth(projectId, target).catch(() => null);
      if (!current) return;
      if (depth === null || depth <= messages.length) { setTarget(null); setNotice("Tin này không còn.", "error"); }
      else if (depth > 990) { setTarget(null); setNotice("Tin này quá cũ, không mở lại được trong khung chat.", "error"); }
      else setLimit((value) => Math.max(value, depth + 10));
    })();
    return () => { current = false; };
  }, [target, messages, active, api, projectId, setNotice]);
  useEffect(() => { if (!marked) return; const timer = window.setTimeout(() => setMarked(null), 2500); return () => window.clearTimeout(timer); }, [marked]);

  const act = async (action: () => Promise<unknown>, done?: string) => {
    try { await action(); if (done) setNotice(done, "success"); } catch (error) { setNotice(text(error), "error"); }
    await load();
  };
  const quick = useMemo(() => defaultMentions(people ?? [], tags, me), [people, tags, me]);
  const itemProps = { me, isPm: viewer.isPm, isAdmin: viewer.isAdmin, today: data.today, projectId, setNotice, act, onReply: setReplyTo, onQuote: setTarget };

  return (
    <div className="pc-chat" ref={frame}>
      <div className="pc-top">
        {people && people.length > 0 && <span className="muted" title={people.map((person) => person.name).join(", ")}>{people.length} người trong nhóm</span>}
      </div>
      <div className="pc-scroll" ref={box} onScroll={onScroll} tabIndex={0} role="log" aria-label="Tin nhắn của dự án">
        {page?.more && <button type="button" className="link-button pc-older" onClick={loadOlder}>Xem tin cũ hơn</button>}
        {failed && <p className="warn-text" role="alert">{failed} <button type="button" className="link-button" onClick={() => void load()}>Tải lại</button></p>}
        {!messages ? (!failed && <SkeletonLines label="Đang tải trao đổi…" />)
          : !messages.length ? <p className="pc-none muted">Chưa có tin nào. Nhắn tin đầu tiên cho cả nhóm.</p>
          : messages.map((message, index) => <div key={message.id} data-id={message.id} className={marked === message.id ? "pc-row marked" : "pc-row"}>
            {(!index || dayOf(messages[index - 1]!.createdAt) !== dayOf(message.createdAt)) && <p className="pc-day"><span>{dayOf(message.createdAt) === data.today ? "Hôm nay" : dmy(dayOf(message.createdAt))}</span></p>}
            <MessageBubble {...itemProps} message={message} joined={joins(messages[index - 1], message)} />
          </div>)}
      </div>
      {fresh && <button type="button" className="pc-new" onClick={toEnd}><ArrowDown size={15} aria-hidden="true" /> Tin mới</button>}
      <Composer projectId={projectId} people={people} quick={quick} members={data.members} me={me} setNotice={setNotice} replyTo={replyTo} onReply={setReplyTo}
        onSent={async () => { toEnd(); await load(); }} onTask={() => setTasking(true)} />
      {tasking && <TaskFormModal project={data.project} setNotice={setNotice} onClose={() => setTasking(false)} onSent={async () => { toEnd(); await load(); }} />}
    </div>
  );
}

type ComposerProps = { projectId: string; people: ChatPerson[] | null; quick: MentionOption[]; members: TabProps["data"]["members"]; me: string | null; setNotice: Notify; onSent: () => Promise<void>; replyTo: ChatMessage | null; onReply: (message: ChatMessage | null) => void; onTask: () => void };
function Composer(props: ComposerProps) {
  const { replyTo, onReply, quick } = props;
  const [body, setBody] = useState("");
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [asking, setAsking] = useState<{ from: number; query: string } | null>(null);
  const [cursor, setCursor] = useState(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const listId = useId();
  // Một mã cho mỗi tin đang soạn: gửi lại sau khi mất mạng không tạo tin trùng
  const id = useRef<string | null>(null);
  const options = useMemo<MentionOption[]>(() => [...quick, ...(props.people ?? []).filter((person) => person.userId !== props.me && !quick.some((item) => item.insert === person.name)).map((person) => ({ key: person.userId, label: person.name, hint: noteLabel(person, props.members), insert: person.name, userIds: [person.userId] }))], [quick, props.people, props.me, props.members]);
  const tokens = normalizeText(asking?.query ?? "").split(/\s+/).filter(Boolean);
  const matches = asking ? options.filter((item) => tokens.every((token) => normalizeText(`${item.label} ${item.hint}`).includes(token))) : [];
  const at = Math.min(cursor, matches.length - 1);

  // Ô nhập cao dần theo nội dung
  useLayoutEffect(() => { const box = input.current; if (!box) return; box.style.height = "auto"; box.style.height = `${Math.min(box.scrollHeight + 2, 160)}px`; }, [body]);
  useEffect(() => { if (replyTo) input.current?.focus(); }, [replyTo]);
  useEffect(() => { if (asking) document.getElementById(`${listId}-${at}`)?.scrollIntoView({ block: "nearest" }); }, [asking, at, listId]);

  const look = () => { const box = input.current; if (!box) return; const next = box.selectionStart === box.selectionEnd ? mentionQuery(box.value.slice(0, box.selectionStart), options) : null; setAsking(next); if (next?.query !== asking?.query) setCursor(0); };
  const insert = (item: MentionOption, from: number, to: number) => {
    const before = body.slice(0, from), after = body.slice(to);
    const added = `${before && !/\s$/.test(before) ? " " : ""}@${item.insert} `;
    setBody(before + added + after.replace(/^ /, "")); setAsking(null);
    window.setTimeout(() => { const box = input.current, end = before.length + added.length; box?.focus(); box?.setSelectionRange(end, end); }, 0);
  };
  const tagQuick = (item: MentionOption) => { const place = input.current?.selectionStart ?? body.length; insert(item, asking?.from ?? place, place); };
  const addFiles = (list: Iterable<File>) => {
    // Đổi tệp sau một lần gửi hỏng: dùng mã mới để không lẫn với tệp đã tải lên trước đó
    id.current = null;
    setFiles((current) => [...current, ...Array.from(list).filter((file) => !current.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified))]);
  };
  const send = async () => {
    const ready: ChatDraft = { kind: "message", taskType: "general", dueOn: null, body, people: mentionedIds(body, options) };
    const issue = chatDraftIssue(ready, files);
    if (issue) { props.setNotice(issue, "error"); return; }
    setBusy(true);
    try {
      id.current ??= crypto.randomUUID();
      await chatApi().send(id.current, props.projectId, replyTo?.id ?? null, ready, files);
      id.current = null;
      setBody(""); setFiles([]); setAsking(null); onReply(null);
      await props.onSent();
    } catch (error) { props.setNotice(text(error), "error"); } finally { setBusy(false); window.setTimeout(() => input.current?.focus(), 0); }
  };
  const onKeyDown = (event: React.KeyboardEvent<HTMLTextAreaElement>) => {
    // Bộ gõ tiếng Việt đang ghép chữ: để Enter cho bộ gõ
    if (event.nativeEvent.isComposing) return;
    if (matches.length) {
      if (event.key === "ArrowDown" || event.key === "ArrowUp") { event.preventDefault(); setCursor((at + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length); return; }
      if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); insert(matches[at]!, asking!.from, input.current!.selectionStart); return; }
    }
    if (event.key === "Escape" && (asking || replyTo)) { event.preventDefault(); event.stopPropagation(); if (asking) setAsking(null); else onReply(null); return; }
    // Điện thoại: Enter xuống dòng, gửi bằng nút
    if (event.key === "Enter" && !event.shiftKey && !window.matchMedia("(pointer: coarse)").matches) { event.preventDefault(); if (!busy) void send(); }
  };
  return (
    <form className={`pc-composer${over ? " over" : ""}`} aria-label="Soạn tin" onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (!busy) void send(); }}
      onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) { event.preventDefault(); setOver(true); } }} onDragLeave={() => setOver(false)}
      onDrop={(event) => { event.preventDefault(); event.stopPropagation(); setOver(false); addFiles(event.dataTransfer.files); }}>
      {quick.length > 0 && <div className="pc-quick" role="group" aria-label="Gắn tên nhanh">{quick.map((item) => <button key={item.key} type="button" title={item.hint} disabled={busy} onClick={() => tagQuick(item)}>@{item.label}</button>)}</div>}
      {replyTo && <div className="pc-replying"><Reply size={15} aria-hidden="true" /><span>Trả lời <b>{replyTo.authorName}</b>: {replyTo.body || replyTo.files.map((file) => file.fileName).join(", ")}</span><button type="button" className="pc-x" aria-label="Bỏ trả lời" onClick={() => onReply(null)}><X size={15} aria-hidden="true" /></button></div>}
      {files.length > 0 && <ul className="pc-files">{files.map((file, index) => <li key={`${file.name}|${file.size}|${index}`}><Paperclip size={14} aria-hidden="true" /><span>{file.name}</span><small className="muted">{formatSize(file.size)}</small><button type="button" className="pc-x" aria-label={`Bỏ tệp ${file.name}`} disabled={busy} onClick={() => { id.current = null; setFiles((current) => current.filter((_, item) => item !== index)); }}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
      <div className="pc-line">
        <label className="pc-tool" title="Đính kèm tệp"><Paperclip size={19} aria-hidden="true" /><span className="sr-only">Đính kèm tệp</span><input type="file" multiple hidden disabled={busy} onChange={(event) => { const list = Array.from(event.target.files ?? []); event.target.value = ""; addFiles(list); }} /></label>
        <button type="button" className="pc-tool" title="Giao việc" aria-label="Giao việc" onClick={props.onTask}><ListTodo size={19} aria-hidden="true" /></button>
        <div className="pc-write">
          <textarea ref={input} rows={1} maxLength={4000} value={body} disabled={busy} aria-label="Nội dung tin" placeholder="Nhập tin nhắn, gõ @ để gắn tên" role="combobox" aria-autocomplete="list" aria-expanded={matches.length > 0} aria-controls={listId} aria-activedescendant={matches.length ? `${listId}-${at}` : undefined}
            onChange={(event) => { setBody(event.target.value); look(); }} onClick={look} onKeyUp={(event) => { if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key)) look(); }} onBlur={() => window.setTimeout(() => setAsking(null), 150)} onKeyDown={onKeyDown}
            onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); addFiles(event.clipboardData.files); } }} />
          {matches.length > 0 && <ul className="pc-options up" id={listId} role="listbox" aria-label="Gắn tên">{matches.map((item, index) => <li key={item.key} id={`${listId}-${index}`} role="option" aria-selected={index === at} onMouseDown={(event) => { event.preventDefault(); insert(item, asking!.from, input.current!.selectionStart); }}>{item.userIds.length > 1 ? <AtSign size={15} aria-hidden="true" /> : <UserRound size={15} aria-hidden="true" />} {item.label} <small className="muted">{item.hint}</small></li>)}</ul>}
        </div>
        <button type="submit" className="pc-tool send" disabled={busy} aria-label="Gửi" title="Gửi (Enter)"><Send size={19} aria-hidden="true" /></button>
      </div>
    </form>
  );
}

type BubbleProps = { message: ChatMessage; joined: boolean; me: string | null; isPm: boolean; isAdmin: boolean; today: string; projectId: string; setNotice: Notify; act: (action: () => Promise<unknown>, done?: string) => Promise<void>; onReply: (message: ChatMessage) => void; onQuote: (id: string) => void };
function MessageBubble(props: BubbleProps) {
  const { message, me, joined } = props;
  if (message.kind === "event") return <p className="pc-event muted"><b>{message.authorName}</b> {message.body}{message.quote && !message.quote.deleted && <> · <button type="button" className="link-button" onClick={() => props.onQuote(message.quote!.id)}>{message.quote.body.slice(0, 60)}</button></>} <small>{timeOf(message.createdAt)}</small></p>;
  const own = message.authorId !== null && message.authorId === me;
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
  const remove = async () => { if (await confirmDialog(message.kind === "task" ? "Thu hồi việc này? Nội dung và tệp không xem lại được, việc chuyển sang đã hủy." : "Thu hồi tin này? Nội dung và tệp không xem lại được.")) await props.act(() => chatApi().remove(message.id)); };
  return (
    <article className={`pc-msg${own ? " own" : ""}${joined ? " joined" : ""}`}>
      {!own && <span className="pc-avatar" aria-hidden="true">{joined ? "" : initial(message.authorName)}</span>}
      <div className={`pc-bubble${task ? " task" : ""}${message.people.some((person) => person.userId === me) ? " forme" : ""}`}>
        {!own && !joined && <b className="pc-author">{message.authorName || "—"}</b>}
        {message.deleted ? <p className="muted"><i>Tin đã thu hồi</i></p> : <>
          {message.quote && <button type="button" className="pc-quote" onClick={() => props.onQuote(message.quote!.id)}><b>{message.quote.authorName}</b><span>{message.quote.deleted ? "Tin đã thu hồi" : message.quote.body}</span></button>}
          {task && <>
            <p className="pc-meta"><span className="pill none">{TASK_TYPE_LABELS[message.taskType ?? "general"]}</span><span className={`pill ${STATUS_TONE[message.status!]}`}>{TASK_STATUS_LABELS[message.status!]}</span></p>
            <p className="pc-meta"><span><UserRound size={14} aria-hidden="true" /> Giao cho <b>{message.people.map((person) => person.name).join(", ")}</b></span>
              {message.dueOn && <span className={late ? "warn-text" : undefined}><CalendarClock size={14} aria-hidden="true" /> Hạn {dmy(message.dueOn)}{late ? " (quá hạn)" : ""}</span>}
              {message.status === "done" && message.doneAt && <span><Check size={14} aria-hidden="true" /> {message.doneByName} xong {when(message.doneAt)}</span>}</p>
          </>}
          <Body message={message} setNotice={props.setNotice} />
          {task && <div className="button-row">
            {taskActions(message, me, props.isPm).map((status) => <button key={status} type="button" className={`button${status === "done" ? " primary" : status === "cancelled" ? " danger" : ""}`} onClick={() => void change(status)}>{status === "done" ? <Check className="ico" size={16} aria-hidden="true" /> : status === "open" ? <RotateCcw className="ico" size={16} aria-hidden="true" /> : null} {ACTION_LABELS[status]}</button>)}
            {link && <button type="button" className="link-button" onClick={() => openAppLink(link.slug ? `${projectPath(props.projectId)}?muc=${link.slug}` : VIEW_PATHS.projects)}><ExternalLink size={14} aria-hidden="true" /> {link.label}</button>}
          </div>}
        </>}
        <small className="pc-time" title={when(message.createdAt)}>{timeOf(message.createdAt)}</small>
      </div>
      {!message.deleted && <span className="pc-actions">
        <button type="button" className="pc-x" aria-label={`Trả lời ${message.authorName}`} title="Trả lời" onClick={() => props.onReply(message)}><Reply size={16} aria-hidden="true" /></button>
        {(props.isAdmin || own) && <button type="button" className="pc-x" aria-label="Thu hồi" title="Thu hồi" onClick={() => void remove()}><Trash2 size={15} aria-hidden="true" /></button>}
      </span>}
    </article>
  );
}

function Body({ message, setNotice }: { message: ChatMessage; setNotice: Notify }) {
  const [viewing, setViewing] = useState<ChatFile | null>(null);
  const save = async (file: ChatFile) => { try { const blob = await chatApi().download(file); downloadBytes(new Uint8Array(await blob.arrayBuffer()), file.fileName, blob.type || "application/octet-stream"); } catch (error) { setNotice(text(error), "error"); } };
  return <>
    {message.body && <p className="pc-body">{splitMentions(message.body, message.people).map((part, index) => part.mention ? <b key={index} className="pc-mention">{part.text}</b> : <Linked key={index} text={part.text} />)}</p>}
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
