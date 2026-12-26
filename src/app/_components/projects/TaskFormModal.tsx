"use client";
import "./projectChat.css";
import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Paperclip, X } from "lucide-react";
import { systemClock, todayVN } from "../../../lib/clock";
import { chatDraftIssue, defaultMentions, TASK_TYPE_LABELS, type ChatPerson, type TaskType } from "../../../modules/projects/chat";
import { formatSize } from "../purchases/purchaseFiles";
import type { Notify } from "../Toast";
import { PeoplePicker } from "./ChatPeople";
import { chatApi } from "./projectChatApi";

type TaskProject = { id: string; code: string; name: string };
type Team = { projectId: string; people: ChatPerson[]; tags: { tag: string; userId: string }[]; me: string | null; failed: boolean };

/** Form giao việc: mở từ trang "Việc của tôi" (chọn dự án) hoặc từ khung chat (dự án đang mở). Việc hiện trong chat của dự án và ở "Việc của tôi" của người nhận. */
export function TaskFormModal(props: { /** Dự án cố định; không có thì chọn trong projects. */ project?: TaskProject; projects?: readonly TaskProject[] | null; setNotice: Notify; onClose: () => void; onSent: () => Promise<void> | void }) {
  const { onClose } = props;
  const [chosen, setChosen] = useState(props.project?.id ?? "");
  const projectId = chosen || (props.projects?.length === 1 ? props.projects[0]!.id : "");
  const [team, setTeam] = useState<Team | null>(null);
  const [body, setBody] = useState("");
  const [taskType, setTaskType] = useState<TaskType>("general");
  const [dueOn, setDueOn] = useState("");
  const [people, setPeople] = useState<string[]>([]);
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  // Một mã cho mỗi việc đang soạn: gửi lại sau khi mất mạng không tạo việc trùng
  const id = useRef<string | null>(null);
  const card = useRef<HTMLElement>(null);
  useEffect(() => { const before = document.activeElement as HTMLElement | null; card.current?.querySelector<HTMLElement>("select, input, textarea")?.focus(); return () => before?.focus?.(); }, []);
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    const api = chatApi();
    void Promise.all([api.people(projectId), api.tags(projectId).catch(() => []), api.me()]).then(
      ([list, tags, me]) => { if (active) setTeam({ projectId, people: list, tags, me, failed: false }); },
      () => { if (active) setTeam({ projectId, people: [], tags: [], me: null, failed: true }); });
    return () => { active = false; };
  }, [projectId]);
  const ready = team?.projectId === projectId ? team : null;
  const quick = useMemo(() => (ready ? defaultMentions(ready.people, ready.tags, ready.me) : []), [ready]);
  const today = todayVN(systemClock);
  const addFiles = (list: Iterable<File>) => { id.current = null; setFiles((current) => [...current, ...Array.from(list).filter((file) => !current.some((item) => item.name === file.name && item.size === file.size && item.lastModified === file.lastModified))]); };
  const send = async () => {
    const draft = { kind: "task" as const, taskType, body, dueOn: dueOn || null, people };
    const problem = !projectId ? "Chọn dự án." : chatDraftIssue(draft, files);
    setIssue(problem ?? "");
    if (problem) return;
    setBusy(true);
    try {
      id.current ??= crypto.randomUUID();
      await chatApi().send(id.current, projectId, null, draft, files);
      props.setNotice(`Đã giao việc cho ${people.length === 1 ? ready?.people.find((person) => person.userId === people[0])?.name ?? "1 người" : `${people.length} người`}.`, "success");
      onClose();
      await props.onSent();
    } catch (error) { setIssue(error instanceof Error ? error.message : "Không giao được việc, thử lại."); setBusy(false); }
  };
  return createPortal(
    <div className="modal-backdrop pc-task-modal" onKeyDown={(event) => { event.stopPropagation(); if (event.key === "Escape" && !busy) onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="pc-task-title" ref={card}>
        <header><h2 id="pc-task-title">Giao việc</h2><button type="button" className="close" aria-label="Đóng" disabled={busy} onClick={onClose}>×</button></header>
        <form onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); if (!busy) void send(); }}
          onDragOver={(event) => { if (event.dataTransfer.types.includes("Files")) event.preventDefault(); }} onDrop={(event) => { if (!event.dataTransfer.files.length) return; event.preventDefault(); addFiles(event.dataTransfer.files); }}>
          <div className="pc-task-form">
            {props.project ? <p className="muted">Dự án <b>{props.project.code}</b> · {props.project.name}</p>
              : <label className="field"><span>Dự án *</span><select value={projectId} disabled={busy || !props.projects} onChange={(event) => { id.current = null; setChosen(event.target.value); setPeople([]); }}>
                <option value="">{!props.projects ? "Đang tải…" : props.projects.length ? "Chọn dự án" : "Bạn chưa có dự án nào đang mở"}</option>
                {props.projects?.map((project) => <option key={project.id} value={project.id}>{project.code} · {project.name}</option>)}
              </select></label>}
            {projectId ? <>
              <PeoplePicker label="Giao cho *" people={ready?.people ?? null} members={[]} me={null} value={people} onChange={setPeople} />
              {quick.length > 0 && <div className="pc-quick" role="group" aria-label="Chọn nhanh">{quick.map((item) => <button key={item.key} type="button" title={item.hint} onClick={() => setPeople((current) => [...new Set([...current, ...item.userIds])])}>{item.label}</button>)}</div>}
              {ready?.failed && <p className="warn-text" role="alert">Không tải được danh sách người của dự án. Đóng rồi mở lại.</p>}
            </> : <p className="muted">Chọn dự án để hiện danh sách người nhận việc.</p>}
            <label className="field"><span>Việc cần làm *</span><textarea rows={4} maxLength={4000} value={body} placeholder="vd: Gửi hóa đơn đợt 1 cho khách, kèm biên bản nghiệm thu" onChange={(event) => setBody(event.target.value)}
              onPaste={(event) => { if (event.clipboardData.files.length) { event.preventDefault(); addFiles(event.clipboardData.files); } }} /></label>
            <div className="pc-task-fields">
              <label className="field"><span>Loại việc</span><select value={taskType} onChange={(event) => setTaskType(event.target.value as TaskType)}>{(Object.keys(TASK_TYPE_LABELS) as TaskType[]).map((type) => <option key={type} value={type}>{TASK_TYPE_LABELS[type]}</option>)}</select></label>
              <label className="field"><span>Hạn xong (không bắt buộc)</span><input type="date" min={today} value={dueOn} onChange={(event) => setDueOn(event.target.value)} /></label>
            </div>
            <div><label className="button"><Paperclip className="ico" size={16} aria-hidden="true" /> Đính kèm tệp<input type="file" multiple hidden disabled={busy} onChange={(event) => { const list = Array.from(event.target.files ?? []); event.target.value = ""; addFiles(list); }} /></label></div>
            {files.length > 0 && <ul className="pc-files">{files.map((file, index) => <li key={`${file.name}|${file.size}|${index}`}><Paperclip size={14} aria-hidden="true" /><span>{file.name}</span><small className="muted">{formatSize(file.size)}</small><button type="button" className="pc-x" aria-label={`Bỏ tệp ${file.name}`} disabled={busy} onClick={() => { id.current = null; setFiles((current) => current.filter((_, item) => item !== index)); }}><X size={14} aria-hidden="true" /></button></li>)}</ul>}
            {issue && <p className="warn-text" role="alert">{issue}</p>}
          </div>
          <footer><button type="button" className="button" disabled={busy} onClick={onClose}>Hủy</button><button type="submit" className="button primary" disabled={busy}>{busy ? "Đang gửi…" : "Giao việc"}</button></footer>
        </form>
      </section>
    </div>, document.body);
}
