"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Trash2, UserCheck } from "lucide-react";
import { getSupabaseClient } from "../../../lib/supabase/client";
import type { Actor } from "../../../modules/auth/permissions";
import type { ProjectStore } from "../../../modules/projects/store";
import { EmployeePicker } from "../projects/ProjectsPage";
import type { EmployeeSource } from "../projects/projectShared";
import { myAccount } from "../accountApi";
import { projectPath, VIEW_PATHS } from "../routes";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import { confirmDialog } from "../dialogs";
import * as api from "./inspectionApi";
import { ManpowerCharts } from "./ManpowerCharts";
import { MonthlyFolder } from "./MonthlyFolder";
import { MonthlyFooter, MonthlyPart, MonthlyPicker, MonthlySummary, STEPS } from "./MonthlyReportBuilder";
import { useMonthlyReport, type Part } from "./useMonthlyReport";
import { SiteInspections, type InspectionViewer } from "./SiteInspections";
import "../projects/projects.css";
import "../purchases/purchases.css";
import "./reports.css";

type Tab = Part;
const TAB_PARAM: Record<Tab, string> = {
  site: "cong-trinh", tools: "thiet-bi", manpower: "manpower", profile: "thong-tin-du-an", equipment: "xe-nang", battery: "thiet-bi-pin",
  training: "huan-luyen", progress: "tien-do", plan: "ke-hoach", monthly: "bao-cao-thang",
};
/** Phần đang mở (?phan=); không có thì null (dùng phần mặc định). */
const tabFromUrl = (): Tab | null => {
  if (typeof window === "undefined") return null;
  const value = new URLSearchParams(window.location.search).get("phan");
  if (value === null) return null;
  return (Object.keys(TAB_PARAM) as Tab[]).find((key) => TAB_PARAM[key] === value) ?? "site";
};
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

/** Người được lập Báo cáo công trình: Sếp (Giám đốc) hoặc Admin chỉ định. */
function InspectorSettings(props: { employees: EmployeeSource; setNotice: Notify }) {
  const [list, setList] = useState<{ employeeId: string; code: string; name: string }[] | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const load = useCallback(() => api.listInspectors().then(setList, () => setList([])), []);
  useEffect(() => {
    let active = true;
    void api.listInspectors().then((value) => { if (active) setList(value); }, () => { if (active) setList([]); });
    return () => { active = false; };
  }, []);
  return (
    <section className="panel pj-section">
      <h2><UserCheck className="ico" size={18} aria-hidden="true" /> Người lập Báo cáo công trình</h2>
      <p className="muted">Những người này (và Giám đốc, Admin) được đi công trường lập báo cáo lỗi. Chỉ Giám đốc hoặc Admin chỉnh được danh sách.</p>
      {!list ? <SkeletonTable rows={2} /> : <ul className="file-chips">{list.map((item) => <li key={item.employeeId} className="file-chip">{item.name || item.employeeId}{item.code ? ` · ${item.code}` : ""} <button type="button" className="link-button" aria-label={`Bỏ ${item.name}`} onClick={() => void api.removeInspector(item.employeeId).then(load, (error: unknown) => props.setNotice(error instanceof Error ? error.message : "Không bỏ được.", "error"))}><Trash2 size={13} aria-hidden="true" /></button></li>)}
        {!list.length && <li><small className="muted">Chưa có ai (chỉ Giám đốc, Admin lập được).</small></li>}</ul>}
      <EmployeePicker key={pickerKey} label="Thêm người lập báo cáo" source={props.employees} exclude={new Set((list ?? []).map((item) => item.employeeId))} onPick={(option) => {
        if (!option) return;
        void api.addInspector(option.id).then(() => { setPickerKey((value) => value + 1); void load(); props.setNotice(`Đã thêm ${option.name}.`, "success"); }, (error: unknown) => props.setNotice(error instanceof Error ? error.message : "Không thêm được.", "error"));
      }} />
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
  const [isDirector, setIsDirector] = useState(false);
  const [settings, setSettings] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([myAccount(), props.projectStore.myEmployeeId().catch(() => null), getSupabaseClient()?.auth.getUser()]).then(([account, employeeId, auth]) => {
      if (!active) return;
      setViewer({ userId: auth?.data.user?.id ?? "", employeeId: employeeId ?? account?.employeeId ?? null, isAdmin: props.actor.role === "admin", name: account?.fullName || account?.loginEmail || "" });
      setIsDirector(Boolean(account?.isDirector));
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
  // Manpower Chart giữ bản nháp riêng: rời tab hay đổi tháng khi chưa lưu thì hỏi trước
  const manpowerDirty = useRef(false);
  const onManpowerDirty = useCallback((value: boolean) => { manpowerDirty.current = value; }, []);
  const leaveManpower = async () => {
    if (tab !== "manpower" || !manpowerDirty.current) return true;
    if (!await confirmDialog("Manpower Chart đang sửa chưa lưu. Bỏ các thay đổi?")) return false;
    manpowerDirty.current = false;
    return true;
  };
  const open = async (next: Tab) => { if (next === tab || !await leaveManpower()) return; refresh(); go(next); };
  const pickMonth = async (value: string) => { if (value !== m.month && await leaveManpower()) await m.pickMonth(value); };
  // Báo cáo cần Manpower Chart của tháng này và tháng sau: xem tháng sau không làm đổi tháng báo cáo
  const [manpowerMonth, setManpowerMonth] = useState("");
  const chartMonth = manpowerMonth === m.N ? m.N : m.month;
  const pickChartMonth = async (value: string) => {
    if (value === m.month || value === m.N) { setManpowerMonth(value); return true; }
    return m.pickMonth(value);
  };
  const doneCount = STEPS.filter(({ key }) => key !== "monthly" && key !== "progress" && m.saved?.[key]).length;
  return (
    <section className="pj-page">
      {!openId && live && <section className="panel pj-section mr-head">
        <MonthlyPicker m={m} pickMonth={pickMonth} done={doneCount} total={STEPS.length - 2} />
        <MonthlyFolder m={m} setNotice={setNotice}>
          {(isDirector || props.actor.role === "admin") && <button type="button" className="button" aria-expanded={settings} onClick={() => setSettings((value) => !value)}><UserCheck className="ico" size={16} aria-hidden="true" /> Người lập báo cáo công trình</button>}
        </MonthlyFolder>
      </section>}
      {settings && !openId && <InspectorSettings employees={props.employees} setNotice={setNotice} />}
      {!openId && <nav aria-label="Các bước của báo cáo tháng"><ol className="mr-steps">
        {STEPS.map(({ key, label }, index) => {
          const done = Boolean(m.saved?.[key]);
          const state = key === "monthly" ? (done ? "Đã xác nhận" : "Bước cuối") : done ? "Đã có" : key === "progress" ? "Không bắt buộc" : "Chưa có";
          return (
            <li key={key}>
              <button type="button" className={`mr-step${done ? " is-done" : ""}`} aria-current={tab === key ? "step" : undefined} onClick={() => void open(key)}>
                <span className="mr-step-no" aria-hidden="true">{done ? <Check size={14} /> : index + 1}</span>
                <span className="mr-step-text"><b>{label}</b><small>{live && !m.saved ? "…" : state}</small></span>
              </button>
            </li>
          );
        })}
      </ol></nav>}
      {!live ? <p className="muted">Báo cáo hằng tháng cần đăng nhập (chế độ thật).</p>
        : tab === "site" ? (viewer ? <SiteInspections viewer={viewer} projectId={projectId} openId={openId} onOpen={(id) => go("site", id)} onSaved={refresh} setNotice={setNotice} /> : <SkeletonTable rows={4} />)
          : tab === "tools" ? (props.toolsSlot ? props.toolsSlot(refresh) : <ToolReports setNotice={setNotice} />)
            : tab === "manpower" ? (m.projectId ? <ManpowerCharts projectStore={props.projectStore} setNotice={setNotice} selection={{ projectId: m.projectId, month: chartMonth, months: [m.month, m.N], pickProject: m.pickProject, pickMonth: pickChartMonth, onSaved: refresh, onDirty: onManpowerDirty }} /> : <SkeletonTable rows={4} />)
              : tab === "monthly" ? <MonthlySummary m={m} viewerName={viewer?.name ?? ""} go={(next) => void open(next)} />
                : <MonthlyPart m={m} part={tab} employees={props.employees} />}
      {!openId && live && <MonthlyFooter m={m} tab={tab} go={(next) => void open(next)} />}
    </section>
  );
}
