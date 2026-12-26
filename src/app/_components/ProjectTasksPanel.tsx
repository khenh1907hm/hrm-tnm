"use client";
import { useCallback, useEffect, useState } from "react";
import { ListTodo } from "lucide-react";
import { systemClock, todayVN } from "../../lib/clock";
import { isOverdue, TASK_STATUS_LABELS, TASK_TYPE_LABELS, type MyTask } from "../../modules/projects/chat";
import { myProjectTasks } from "./projects/projectChatApi";
import { projectPath } from "./routes";

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Việc được giao trong tab Messages & Tasks của các dự án (chỉ việc còn mở). Bấm để mở đúng việc trong dự án. */
export function ProjectTasksPanel(props: { title: string; tasks: readonly MyTask[]; showPeople?: boolean }) {
  if (!props.tasks.length) return null;
  const today = todayVN(systemClock);
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2><ListTodo className="ico" size={18} aria-hidden="true" /> {props.title} ({props.tasks.length})</h2></div>
      <div className="table-scroll"><table className="pj-table">
        <thead><tr><th>Việc</th><th>Loại</th><th>Dự án</th><th>{props.showPeople ? "Giao cho" : "Người giao"}</th><th>Hạn</th><th>Trạng thái</th></tr></thead>
        <tbody>{props.tasks.map((task) => (
          <tr key={task.id}>
            <td><a className="link-button" href={`${projectPath(task.projectId)}?muc=trao-doi&tin=${task.id}`}>{task.body.length > 120 ? `${task.body.slice(0, 120)}…` : task.body}</a></td>
            <td>{TASK_TYPE_LABELS[task.taskType] ?? ""}</td>
            <td>{task.projectCode}<br /><small className="muted">{task.projectName}</small></td>
            <td>{props.showPeople ? task.people.join(", ") : task.authorName}</td>
            <td>{task.dueOn ? <span className={isOverdue(task, today) ? "pill bad" : undefined}>{dmy(task.dueOn)}{isOverdue(task, today) ? " quá hạn" : ""}</span> : "—"}</td>
            <td><span className={`pill ${task.status === "doing" ? "info" : "warn"}`}>{TASK_STATUS_LABELS[task.status]}</span></td>
          </tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

export function useProjectTasks(): { tasks: MyTask[] | null; reload: () => Promise<void> } {
  const [tasks, setTasks] = useState<MyTask[] | null>(null);
  const reload = useCallback(async () => { setTasks(await myProjectTasks().catch(() => [])); }, []);
  useEffect(() => {
    let active = true;
    void myProjectTasks().then((value) => { if (active) setTasks(value); }, () => { if (active) setTasks([]); });
    return () => { active = false; };
  }, []);
  return { tasks, reload };
}
