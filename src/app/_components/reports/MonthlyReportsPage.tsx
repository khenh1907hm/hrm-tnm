"use client";
import { useEffect, useState, type ReactNode } from "react";
import { BatteryCharging, CalendarRange, Camera, Check, ClipboardCheck, FileText, Forklift, GraduationCap, HardHat, ListChecks, Presentation, Users, UsersRound, Wrench } from "lucide-react";
import { getSupabaseClient } from "../../../lib/supabase/client";
import type { Actor } from "../../../modules/auth/permissions";
import type { ProjectStore } from "../../../modules/projects/store";
import type { EmployeeSource } from "../projects/projectShared";
import { myAccount } from "../accountApi";
import { projectPath, VIEW_PATHS } from "../routes";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import { ManpowerCharts } from "./ManpowerCharts";
import { MonthFolderDownload, MonthlyFolder } from "./MonthlyFolder";
import { MonthlyPart, MonthlyPicker, MonthlySummary, stepsOf } from "./MonthlyReportBuilder";
import { SiteExcel } from "./PartExcel";
import { ToolGroups } from "./QbbParts";
import { useMonthlyReport, type Part } from "./useMonthlyReport";
import { SiteInspections, type InspectionViewer } from "./SiteInspections";
import "../projects/projects.css";
import "../purchases/purchases.css";
import "./reports.css";

type Tab = Part;
const TAB_PARAM: Record<Tab, string> = {
  site: "cong-trinh", tools: "thiet-bi", manpower: "manpower", profile: "thong-tin-du-an", equipment: "xe-nang", battery: "thiet-bi-pin",
  training: "huan-luyen", progress: "tien-do", plan: "ke-hoach", monthly: "bao-cao-thang",
  staff: "nhan-su", requirements: "yeu-cau", visit: "bgd-check",
};
const TAB_ICON: Record<Tab, typeof HardHat> = {
  site: HardHat, tools: Wrench, manpower: Users, profile: FileText, equipment: Forklift, battery: BatteryCharging,
  training: GraduationCap, progress: ListChecks, plan: CalendarRange, monthly: Presentation,
  staff: UsersRound, requirements: ClipboardCheck, visit: Camera,
};
/** Phần đang mở (?phan=); không có thì null (dùng phần mặc định). */
const tabFromUrl = (): Tab | null => {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get("phan");
  if (value === null) return null;
  return (Object.keys(TAB_PARAM) as Tab[]).find((key) => TAB_PARAM[key] === value) ?? "site";
};
const INPUT_TABS = new Set<Tab>(["profile", "equipment", "battery", "training", "progress", "plan", "staff", "requirements", "visit"]);
/** Mặc định mở phần 1 (thông tin bìa); link một phiếu kiểm tra (?phieu=) mở Báo cáo công trình. */
const defaultTab = (): Tab => (openFromUrl() ? "site" : "profile");
const openFromUrl = () => (typeof window === "undefined" ? null : new URLSearchParams(window.location.search).get("phieu"));
const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");

/** Báo cáo thiết bị (Kiểm tra dụng cụ điện) của mọi dự án, mỗi tháng một phiếu; bấm để mở trong dự án. */
function ToolReports(props: { setNotice: Notify }) {
  const [rows, setRows] = useState<{ id: string; projectId: string; code: string; name: string; date: string; by: string; total: number; ng: number }[] | null>(() => getSupabaseClient() ? null : []);
  const { setNotice } = props;
  useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    let active = true;
    void client.from("tool_checks").select("id, project_id, check_date, checked_by, rows, projects(code, name)").order("check_date", { ascending: false }).limit(200).then(({ data, error }) => {
      if (!active) return;
      if (error) { setNotice(error.message, "error"); setRows([]); return; }
      setRows(((data ?? []) as Record<string, unknown>[]).map((row) => {
        const list = Array.isArray(row.rows) ? row.rows as Record<string, unknown>[] : [];
        const project = (row.projects ?? {}) as Record<string, unknown>;
        return { id: String(row.id), projectId: String(row.project_id), code: String(project.code ?? ""), name: String(project.name ?? ""), date: String(row.check_date), by: String(row.checked_by ?? ""), total: list.length, ng: list.filter((item) => item.result === "NG").length };
      }));
    });
    return () => { active = false; };
  }, [setNotice]);
  if (!rows) return <SkeletonTable rows={4} />;
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>Báo cáo thiết bị <small className="muted">(Tool &amp; machine check)</small></h2></div>
      <p className="muted">Kiểm tra dụng cụ, máy điện hằng tháng của từng dự án. Lập phiếu trên app điện thoại (nút + → Kiểm tra dụng cụ điện) hoặc trong dự án: Reports → Monthly Report → Tool Check; chọn thiết bị từ danh sách có sẵn, cùng loại tự đánh số 1, 2, 3.</p>
      {!rows.length ? <p className="muted">Chưa có phiếu kiểm tra thiết bị nào.</p> : (
        <div className="table-scroll"><table className="pj-table">
          <thead><tr><th>Tháng</th><th>Dự án</th><th>Ngày kiểm tra</th><th>Người kiểm tra</th><th className="pj-num">Thiết bị</th><th className="pj-num">NG</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.id}><td>{row.date.slice(5, 7)}/{row.date.slice(0, 4)}</td>
              <td><a className="link-button" href={`${projectPath(row.projectId)}?muc=kiem-tra-dung-cu`}>{row.code} {row.name}</a></td>
              <td>{dmy(row.date)}</td><td>{row.by || "—"}</td><td className="pj-num">{row.total}</td><td className={`pj-num${row.ng ? " warn-text" : ""}`}>{row.ng}</td></tr>
          ))}</tbody>
        </table></div>
      )}
    </section>
  );
}

/** Đường dẫn cũ /bao-cao-hang-thang (thông báo, dấu trang): mở đúng dự án của phiếu; không có phiếu thì về danh sách dự án. */
function MonthlyRedirect() {
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const id = params.get("phieu");
    const part = params.get("muc");
    const go = (path: string) => window.location.replace(path);
    const client = getSupabaseClient();
    if (!id || !client) { go(VIEW_PATHS.projects); return; }
    void client.from("site_inspections").select("project_id").eq("id", id).maybeSingle().then(({ data }) => {
      const projectId = data ? String((data as { project_id: unknown }).project_id ?? "") : "";
      const next = new URLSearchParams({ muc: "bao-cao-thang", phieu: id });
      if (part) next.set("phan", part);
      go(projectId ? `${projectPath(projectId)}?${next}` : VIEW_PATHS.projects);
    }, () => go(VIEW_PATHS.projects));
  }, []);
  return <SkeletonTable rows={3} />;
}

/**
 * BÁO CÁO HẰNG THÁNG của một dự án (dự án → Reports → Monthly Report): mỗi phần của Báo cáo họp tháng một tab — Báo cáo công trình
 * (kiểm tra công trường), Báo cáo thiết bị (kiểm tra dụng cụ điện), Manpower Chart, rồi các phần nhập thêm (thông tin dự án, xe nâng,
 * thiết bị pin, huấn luyện, tiến độ, kế hoạch). Tab xanh khi tháng đang chọn đã có phần đó; tab cuối Báo cáo tháng tổng hợp, xác nhận
 * và xuất PowerPoint. Phần đang mở ở ?phan=, phiếu ở ?phieu=. Không có projectId (đường dẫn cũ ngoài menu) thì chuyển vào dự án.
 */
export function MonthlyReportsPage(props: { actor: Actor; projectStore: ProjectStore; employees: EmployeeSource; setNotice: Notify; projectId?: string; toolsSlot?: (onSaved: () => void) => ReactNode; initialTab?: Tab }) {
  if (!props.projectId) return <MonthlyRedirect />;
  return <ProjectMonthly {...props} projectId={props.projectId} />;
}

function ProjectMonthly(props: { actor: Actor; projectStore: ProjectStore; employees: EmployeeSource; setNotice: Notify; projectId: string; toolsSlot?: (onSaved: () => void) => ReactNode; initialTab?: Tab }) {
  const { setNotice, projectId } = props;
  const [tab, setTab] = useState<Tab>(() => tabFromUrl() ?? props.initialTab ?? defaultTab());
  const [openId, setOpenId] = useState<string | null>(openFromUrl);
  const [viewer, setViewer] = useState<InspectionViewer | null>(null);
  useEffect(() => {
    let active = true;
    void Promise.all([myAccount(), props.projectStore.myEmployeeId().catch(() => null), getSupabaseClient()?.auth.getUser()]).then(([account, employeeId, auth]) => {
      if (!active) return;
      setViewer({ userId: auth?.data.user?.id ?? "", employeeId: employeeId ?? account?.employeeId ?? null, isAdmin: props.actor.role === "admin", name: account?.fullName || account?.loginEmail || "" });
    });
    return () => { active = false; };
  }, [props.actor.role, props.projectStore]);
  useEffect(() => {
    const sync = () => { setTab(tabFromUrl() ?? defaultTab()); setOpenId(openFromUrl()); };
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  const go = (next: Tab, id: string | null = null) => {
    const params = new URLSearchParams(window.location.search);
    params.set("muc", "bao-cao-thang");
    if (TAB_PARAM[next]) params.set("phan", TAB_PARAM[next]); else params.delete("phan");
    if (id) params.set("phieu", id); else params.delete("phieu");
    window.history.pushState(null, "", `${window.location.pathname}?${params}`);
    setTab(next); setOpenId(id);
  };
  const live = getSupabaseClient() !== null;
  const m = useMonthlyReport(props.projectStore, props.employees, setNotice, live, projectId);
  const { refresh } = m;
  const qbb = m.ready?.template.layout === "qbb";
  const open = (next: Tab) => { if (next !== tab) refresh(); go(next); };
  return (
    <section className="pj-page">
      {!openId && live && <MonthlyFolder m={m} setNotice={setNotice} />}
      {!openId && live && <MonthlyPicker m={m} showSave={INPUT_TABS.has(tab) || (qbb && tab === "tools")} lockProject />}
      {!openId && <nav aria-label="Phần báo cáo"><ol className="op-track op-nav mr-nav">
        {stepsOf(m.ready?.template).map(({ key, label, sub }, index) => {
          const Icon = TAB_ICON[key];
          const done = Boolean(m.saved?.[key]), lack = done ? m.missing[key] : [];
          return (
            <li key={key} className={`op-step ${tab === key ? "is-current" : lack.length ? "is-partial" : done ? "is-done" : "is-todo"}`}>
              <button type="button" className="op-nav-btn" aria-current={tab === key ? "page" : undefined} title={lack.length ? `Còn thiếu: ${lack.join("; ")}` : done ? "Đã lưu" : "Chưa có"} onClick={() => open(key)}>
                <span className="op-num" aria-hidden="true">{lack.length ? "!" : done ? <Check size={13} /> : index + 1}</span>
                <span className="op-text"><span className="op-label"><Icon size={13} aria-hidden="true" /> {label}</span><small className="op-dept">{sub}</small></span>
              </button>
            </li>
          );
        })}
      </ol></nav>}
      {!live ? <p className="muted">Báo cáo hằng tháng cần đăng nhập (chế độ thật).</p>
        : tab === "site" ? (viewer ? <>{!openId && <SiteExcel m={m} />}<SiteInspections key={`${m.month}|${m.revision}`} viewer={viewer} projectId={projectId} month={m.month} onMonth={(value) => void m.pickMonth(value)} openId={openId} onOpen={(id) => go("site", id)} onSaved={refresh} setNotice={setNotice} /></> : <SkeletonTable rows={4} />)
          : tab === "tools" ? <>{props.toolsSlot ? props.toolsSlot(refresh) : <ToolReports setNotice={setNotice} />}{qbb && <ToolGroups m={m} />}</>
            : tab === "manpower" ? (m.projectId ? <ManpowerCharts key={m.revision} projectStore={props.projectStore} setNotice={setNotice} selection={{ projectId: m.projectId, month: m.month, pickProject: m.pickProject, pickMonth: m.pickMonth, onSaved: refresh, onDirty: m.setManpowerDirty }} /> : <SkeletonTable rows={4} />)
              : tab === "monthly" ? <MonthlySummary m={m} viewerName={viewer?.name ?? ""} go={open} />
                : <MonthlyPart m={m} part={tab} employees={props.employees} />}
      {!openId && live && <MonthFolderDownload m={m} setNotice={setNotice} />}
    </section>
  );
}
