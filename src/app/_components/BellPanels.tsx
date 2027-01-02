"use client";
import { useState } from "react";
import { CheckCheck, Mail } from "lucide-react";
import type { AppNotification } from "./accountApi";
import type { Conversation } from "./bellApi";
import { inProject, projectIdOfLink, projectLabel, projectOptions, type BellEntry, type BellGroups, type ProjectNames } from "./bellItems";
import { projectPath } from "./routes";

const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
/** Phần "Đã xử lý" hiện trước từng này mục, còn lại bấm để xem thêm. */
const DONE_SHOWN = 8;

function EntryList(props: { entries: readonly BellEntry[]; names: ProjectNames; tone: "pending" | "unread" | "done"; onGo: (link: string, ids: string[]) => void }) {
  return (
    <ul className="top-list">
      {props.entries.map((item) => {
        const project = projectLabel(item.projectId, item.projectCode, props.names);
        return (
          <li key={item.key}>
            <button type="button" className={`top-item ${props.tone}`} onClick={() => props.onGo(item.link, item.noteIds)}>
              {/* Mã - tên dự án nằm cạnh tên khâu; dài quá thì tự xuống dòng */}
              <span className="top-item-head"><b>{item.title}</b>{project && <span className="top-item-project">({project})</span>}</span>
              {item.detail && <span>{item.detail}</span>}
              <small className="muted">{item.note}</small>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/** Khung chuông: lọc theo dự án, cần duyệt ở trên, thông báo mới, việc đã xử lý ở dưới cùng. */
export function BellPanel(props: {
  groups: BellGroups; names: ProjectNames; loadingDone: boolean; emailHint: boolean;
  onGo: (link: string, ids?: string[]) => void; onBoard: () => void; onReadAll: (ids: string[]) => void; onSetEmail: () => void;
}) {
  const { groups, names } = props;
  const [picked, setPicked] = useState("");
  const [allDone, setAllDone] = useState(false);
  const options = projectOptions(groups, names);
  // Dự án đang lọc không còn mục nào (vừa ký xong) thì về Tất cả
  const filter = options.some((option) => option.id === picked) ? picked : "";
  const only = (entries: readonly BellEntry[]) => entries.filter((entry) => inProject(entry, filter));
  const todo = only(groups.todo), news = only(groups.news), done = only(groups.done);
  const unreadIds = news.flatMap((entry) => entry.noteIds);
  return (
    <div className="top-pop" role="dialog" aria-label="Thông báo">
      <header><b>Thông báo</b>{unreadIds.length > 0 && <button type="button" className="link-button" onClick={() => props.onReadAll(unreadIds)}><CheckCheck size={14} aria-hidden="true" /> Đã đọc hết</button>}</header>
      <label className="top-filter"><span className="sr-only">Lọc theo dự án</span>
        <select value={filter} onChange={(event) => { setPicked(event.target.value); setAllDone(false); }}>
          <option value="">Tất cả dự án</option>
          {options.map((option) => <option key={option.id} value={option.id}>{option.label} ({option.count})</option>)}
        </select>
      </label>
      <h4>Cần bạn duyệt {todo.length > 0 && <span className="pill warn">{todo.length}</span>}<button type="button" className="link-button top-board-link" onClick={props.onBoard}>Xem bảng duyệt</button></h4>
      {!todo.length ? <p className="muted top-empty">Không có phiếu nào đang chờ bạn ký.</p> : <EntryList entries={todo} names={names} tone="pending" onGo={props.onGo} />}
      {news.length > 0 && <><h4>Thông báo mới <span className="pill">{news.length}</span></h4><EntryList entries={news} names={names} tone="unread" onGo={props.onGo} /></>}
      <div className="top-done">
        <h4>Đã xử lý</h4>
        {done.length > 0 ? <EntryList entries={allDone ? done : done.slice(0, DONE_SHOWN)} names={names} tone="done" onGo={props.onGo} />
          : <p className="muted top-empty">{props.loadingDone ? "Đang tải…" : "Không có việc nào còn theo dõi. Phiếu đã duyệt xong thì không hiện ở đây."}</p>}
        {!allDone && done.length > DONE_SHOWN && <button type="button" className="link-button" onClick={() => setAllDone(true)}>Xem thêm {done.length - DONE_SHOWN} mục</button>}
      </div>
      {props.emailHint && <p className="top-hint"><Mail size={14} aria-hidden="true" /> Chưa đặt email nhận thông báo. <button type="button" className="link-button" onClick={props.onSetEmail}>Đặt ngay</button></p>}
    </div>
  );
}

/** Khung tin nhắn: người khác nhắc / giao việc cho tôi, rồi trao đổi của từng dự án. */
export function MessagePanel(props: { conversations: Conversation[] | null; mentions: readonly AppNotification[]; names: ProjectNames; onGo: (link: string, ids?: string[]) => void }) {
  const { conversations, mentions, names } = props;
  return (
    <div className="top-pop" role="dialog" aria-label="Tin nhắn">
      <header><b>Tin nhắn</b></header>
      {mentions.length > 0 && <>
        <h4>Nhắc đến bạn <span className="pill warn">{mentions.length}</span></h4>
        <ul className="top-list">{mentions.map((item) => (
          <li key={item.id}><button type="button" className="top-item pending" onClick={() => props.onGo(item.link, [item.id])}><b>{item.title}</b>{item.body && <span>{item.body}</span>}<small className="muted">{when(item.createdAt)}</small></button></li>
        ))}</ul>
      </>}
      <h4>Trao đổi theo dự án</h4>
      {!conversations ? <p className="muted top-empty">Đang tải…</p> : !conversations.length ? <p className="muted top-empty">Chưa có tin nhắn nào trong 30 ngày qua. Mở một dự án rồi bấm Message để bắt đầu.</p> : (
        <ul className="top-list">{conversations.map((talk) => (
          <li key={talk.projectId}>
            <button type="button" className={`top-item${talk.unread ? " unread" : ""}`} onClick={() => props.onGo(`${projectPath(talk.projectId)}?muc=trao-doi`, mentions.filter((item) => projectIdOfLink(item.link) === talk.projectId).map((item) => item.id))}>
              <span className="top-item-head"><b>{projectLabel(talk.projectId, "Dự án", names)}</b>{talk.unread > 0 && <span className="top-count">{talk.unread > 99 ? "99+" : talk.unread}</span>}</span>
              <span className="top-item-line">{talk.author ? `${talk.author}: ` : ""}{talk.text}</span>
              <small className="muted">{when(talk.at)}</small>
            </button>
          </li>
        ))}</ul>
      )}
    </div>
  );
}
