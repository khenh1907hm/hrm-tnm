"use client";
import { useEffect, useState } from "react";
import { HardHat } from "lucide-react";
import { getSupabaseClient } from "../../lib/supabase/client";
import { projectPath } from "./routes";

/** Một dự án người đăng nhập là PM / Chỉ huy trưởng (khớp public.my_site_tasks). */
export type SiteTask = {
  projectId: string; code: string; name: string; role: "pm" | "commander"; members: number; dailyToday: boolean; lastDaily: string | null;
  waiting: number; rejected: number; inspections: number; month: string; monthlyConfirmed: boolean;
};

export async function loadSiteTasks(): Promise<SiteTask[]> {
  const client = getSupabaseClient();
  if (!client) return [];
  const { data, error } = await client.rpc("my_site_tasks");
  if (error || !Array.isArray(data)) return [];
  return (data as Record<string, unknown>[]).map((row) => ({
    projectId: String(row.project_id), code: String(row.code ?? ""), name: String(row.name ?? ""), role: row.my_role === "pm" ? "pm" : "commander",
    members: Number(row.members ?? 0), dailyToday: row.daily_today === true, lastDaily: row.last_daily ? String(row.last_daily) : null,
    waiting: Number(row.timesheets_waiting ?? 0), rejected: Number(row.timesheets_rejected ?? 0), inspections: Number(row.inspections_todo ?? 0),
    month: String(row.monthly_month ?? ""), monthlyConfirmed: row.monthly_confirmed === true,
  }));
}

/** Số việc còn mở của một dự án (đếm vào tab Việc tôi cần làm). */
export const openCount = (task: SiteTask) => (task.dailyToday ? 0 : 1) + task.waiting + task.rejected + task.inspections;

const dm = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;
const link = (task: SiteTask, query: string) => `${projectPath(task.projectId)}?${query}`;

/**
 * Công trường của tôi: mọi việc của PM / Chỉ huy trưởng gom theo dự án — báo cáo ngày hôm nay, chấm công chờ duyệt / bị trả về,
 * lỗi kiểm tra công trình cần khắc phục, báo cáo tháng, thành viên. Bấm ô để mở đúng mục trong dự án.
 */
export function SiteWorkPanel(props: { tasks: readonly SiteTask[] }) {
  if (!props.tasks.length) return null;
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2><HardHat className="ico" size={18} aria-hidden="true" /> Công trường của tôi</h2></div>
      <p className="muted">Dự án bạn là PM hoặc Chỉ huy trưởng. Mỗi ngày: gửi báo cáo ngày, duyệt chấm công, khắc phục lỗi kiểm tra; cuối tháng: lập và xác nhận báo cáo tháng.</p>
      <div className="table-scroll"><table className="pj-table">
        <thead><tr><th>Dự án</th><th>Vai trò</th><th>Báo cáo ngày</th><th>Chấm công</th><th>Lỗi cần khắc phục</th><th>Báo cáo tháng</th><th className="pj-num">Thành viên</th></tr></thead>
        <tbody>{props.tasks.map((task) => (
          <tr key={task.projectId}>
            <td><a className="link-button" href={projectPath(task.projectId)}>{task.code} {task.name !== task.code ? task.name : ""}</a></td>
            <td>{task.role === "pm" ? "PM" : "Chỉ huy trưởng"}</td>
            <td><a href={link(task, "muc=bao-cao-ngay")} className={task.dailyToday ? "pill ok" : "pill warn"}>
              {task.dailyToday ? "Đã gửi hôm nay" : `Chưa gửi hôm nay${task.lastDaily ? ` (lần cuối ${dm(task.lastDaily)})` : ""}`}</a></td>
            <td><a href={link(task, "muc=cham-cong")} className={task.waiting || task.rejected ? "pill warn" : "pill"}>
              {task.waiting || task.rejected ? [task.waiting ? `${task.waiting} chờ duyệt` : "", task.rejected ? `${task.rejected} bị trả về` : ""].filter(Boolean).join(", ") : "Không có việc chờ"}</a></td>
            <td><a href={link(task, "muc=bao-cao-thang&phan=cong-trinh")} className={task.inspections ? "pill warn" : "pill"}>{task.inspections ? `${task.inspections} phiếu` : "Không có"}</a></td>
            <td><a href={link(task, "muc=bao-cao-thang")} className={task.monthlyConfirmed ? "pill ok" : "pill"}>
              {task.monthlyConfirmed ? `Đã xác nhận T${Number(task.month.slice(5, 7))}` : `Chưa xác nhận T${Number(task.month.slice(5, 7))}`}</a></td>
            <td className="pj-num"><a className="link-button" href={link(task, "muc=so-do")}>{task.members}</a></td>
          </tr>
        ))}</tbody>
      </table></div>
    </section>
  );
}

/** Tải danh sách khi đang ở chế độ thật. */
export function useSiteTasks(live: boolean): SiteTask[] | null {
  const [tasks, setTasks] = useState<SiteTask[] | null>(live ? null : []);
  useEffect(() => {
    if (!live) return;
    let active = true;
    void loadSiteTasks().then((value) => { if (active) setTasks(value); });
    return () => { active = false; };
  }, [live]);
  return tasks;
}
