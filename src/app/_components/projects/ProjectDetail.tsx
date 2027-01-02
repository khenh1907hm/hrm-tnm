"use client";
import dynamic from "next/dynamic";
import { SkeletonDetail } from "../Skeleton";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowLeft, BarChart3, LayoutDashboard, MapPin, ShoppingCart, Users, type LucideIcon } from "lucide-react";
import { isLink, siteMapUrl } from "../../../lib/mapsLink";
import { systemClock, todayVN } from "../../../lib/clock";
import type { Actor } from "../../../modules/auth/permissions";
import { projectDuration } from "../../../modules/projects/calendar";
import type { ProjectStore } from "../../../modules/projects/store";
import type { AttendanceCheck } from "../../../modules/projects/attendance";
import {
  PROJECT_STATUS_LABELS, type ProjectFinance, type Holiday, type LaborSettings, type MemberRate, type PeriodLock, type Project, type ProjectBudget, type ProjectExpense,
  type ProjectMember, type Subcontract, type SubcontractPayment, type Timesheet, type TimesheetCost,
} from "../../../modules/projects/types";
import type { Notify } from "../Toast";
import { ApprovalTreePanel } from "./ApprovalTreePanel";
import { AsideSlotContext } from "./asideSlot";
import { CONTRACT_STATE_UI, myAccount, projectApprovers, projectContractStates, type ContractState } from "../accountApi";
import { SubmitForSigning } from "./SubmitForSigning";
import { OverviewTab } from "./OverviewTab";
import { errorMessage, projectTabAllowed, viewerFor, type EmployeeSource, type ProjectViewer } from "./projectShared";
import { canPrepareContract, isProjectEngineer, signsInProject, seesProjectPurchases } from "./ownProjectCreator";
import { formatDateVn } from "./ProjectsPage";
import type { ProcurementStage } from "../purchases/ProjectProcurement";
import { confirmDialog, promptDialog } from "../dialogs";
import { ChatDock } from "./ChatDock";
import { chatApi } from "./projectChatApi";
import { myPendingApprovals } from "../bellApi";
import type { PendingApproval } from "../bellItems";
import { ProjectHeaderTools } from "./ProjectHeaderTools";
import { groupOfDoc, groupOfTab, itemHas, resolveReportTab, visibleGroups, type ProjectGroupKey, type ProjectTab as Tab } from "./projectNav";

/** Mỗi tab tải khi mở (Excel, PDF, sơ đồ… không nằm trong lần mở dự án đầu tiên). */
const TabLoading = () => <SkeletonDetail />;
const SettingsTab = dynamic(() => import("./SettingsTab").then((mod) => mod.SettingsTab), { loading: TabLoading });
const ChecksTab = dynamic(() => import("./ChecksTab").then((mod) => mod.ChecksTab), { loading: TabLoading });
const PeopleTab = dynamic(() => import("./PeopleTab").then((mod) => mod.PeopleTab), { loading: TabLoading });
const DailySummary = dynamic(() => import("./DailySummary").then((mod) => mod.DailySummary), { loading: TabLoading });
const OrgChartTab = dynamic(() => import("./OrgChartTab").then((mod) => mod.OrgChartTab), { loading: TabLoading });
const BudgetSheetTab = dynamic(() => import("./BudgetSheetTab").then((mod) => mod.BudgetSheetTab), { loading: TabLoading });
const ContractTab = dynamic(() => import("./ContractTab").then((mod) => mod.ContractTab), { loading: TabLoading });
const DailyReportTab = dynamic(() => import("./DailyReportTab").then((mod) => mod.DailyReportTab), { loading: TabLoading });
const ReportsTab = dynamic(() => import("./ReportsTab").then((mod) => mod.ReportsTab), { loading: TabLoading });
const ProjectChatTab = dynamic(() => import("./ProjectChatTab").then((mod) => mod.ProjectChatTab), { loading: TabLoading });
const TimesheetsTab = dynamic(() => import("./TimesheetsTab").then((mod) => mod.TimesheetsTab), { loading: TabLoading });
const MonthlyReportTab = dynamic(() => import("./MonthlyReportTab").then((mod) => mod.MonthlyReportTab), { loading: TabLoading });
const ExplanatoryTab = dynamic(() => import("./ExplanatoryTab").then((mod) => mod.ExplanatoryTab), { loading: TabLoading });
const MaintenanceReportTool = dynamic(() => import("../maintenance/MaintenanceReportTool").then((mod) => mod.MaintenanceReportTool), { loading: TabLoading });
const DocumentsTab = dynamic(() => import("./DocumentsTab").then((mod) => mod.DocumentsTab), { loading: TabLoading });
const ProjectProcurement = dynamic(() => import("../purchases/ProjectProcurement").then((mod) => mod.ProjectProcurement), { loading: TabLoading });

/** Toàn bộ dữ liệu một dự án (tải một lần, tải lại sau mỗi thao tác). Các mục tiền là [] khi người xem không được xem tiền. */
export type ProjectData = {
  project: Project;
  members: ProjectMember[];
  memberRates: MemberRate[];
  budgets: ProjectBudget[];
  timesheets: Timesheet[];
  costs: TimesheetCost[];
  subcontracts: Subcontract[];
  payments: SubcontractPayment[];
  expenses: ProjectExpense[];
  locks: PeriodLock[];
  /** Vốn dự án; null khi chưa nhập hoặc không được xem tiền. */
  finance: ProjectFinance | null;
  /** Lượt tự chấm công GPS của dự án (phạm vi người xem đọc được). */
  checks: AttendanceCheck[];
  holidays: Holiday[];
  settings: LaborSettings;
  myEmployeeId: string | null;
  today: string;
};

export type TabProps = {
  store: ProjectStore;
  data: ProjectData;
  viewer: ProjectViewer;
  /** Chỉ Admin và Giám đốc xem số dư còn lại (và số đã dùng, từ đó tính ra số dư). */
  showBudget: boolean;
  actor: Actor;
  employees: EmployeeSource;
  reload: () => Promise<void>;
  setNotice: Notify;
};

async function fetchProjectData(store: ProjectStore, project: Project): Promise<ProjectData> {
  const today = todayVN(systemClock);
  // Khởi công sớm hơn dự kiến thì công những ngày đó vẫn phải có
  const from = project.actualStart && project.actualStart < project.plannedStart ? project.actualStart : project.plannedStart;
  const to = project.actualEnd ?? (project.plannedEnd > today ? project.plannedEnd : today);
  const [members, memberRates, budgets, timesheets, costs, subcontracts, payments, expenses, locks, holidays, settings, myEmployeeId, finance, checks] = await Promise.all([
    store.listMembers(project.id), store.listMemberRates(project.id), store.getBudgets(project.id), store.listTimesheets(project.id, from, to),
    store.listCosts(project.id, "0001-01-01", "9999-12-31"), store.listSubcontracts(project.id), store.listPayments(project.id), store.listExpenses(project.id),
    store.listLocks(project.id), store.listHolidays(), store.getSettings(), store.myEmployeeId(), store.getFinance(project.id), store.listChecks(project.id, project.plannedStart, to),
  ]);
  return { project, members, memberRates: memberRates ?? [], budgets: budgets ?? [], timesheets, costs: costs ?? [], subcontracts, payments: payments ?? [], expenses: expenses ?? [], locks, holidays, settings, myEmployeeId, finance, checks, today };
}

/** Thanh 4 nhóm của dự án Thi công: xem projectNav.ts. */
const GROUP_ICONS: Record<ProjectGroupKey, LucideIcon> = { overview: LayoutDashboard, reports: BarChart3, purchasing: ShoppingCart, people: Users };
/** Dự án Bảo trì: không hợp đồng, ngân sách, mua hàng, chấm công; tab đầu là báo cáo bảo trì (xem, sửa, tải Word). */
const MAINTENANCE_TABS: readonly [Tab, string, string?][] = [["maintenance", "Báo cáo bảo trì"], ["members", "Org Chart & Members"], ["chat", "Messages & Tasks", "Trao đổi chung và giao việc"], ["documents", "Documents"], ["settings", "Settings"]];
/** Giai đoạn mua hàng: một tab "Purchasing", bên trong là sub-nav 4 bước. */
const PROCUREMENT = new Set<string>(["materials", "podraft", "purchases", "payments"]);
/** Mở thẳng một mục qua đường dẫn ?muc=ngan-sach (từ "Chờ tôi ký", thông báo). */
export const TAB_SLUGS: Record<Tab, string> = {
  maintenance: "bao-tri", overview: "tong-quan", contract: "hop-dong", budget: "ngan-sach", explanatory: "bao-cao-giai-thich", materials: "yeu-cau-vat-tu", podraft: "don-nhap", purchases: "dat-hang", payments: "de-nghi-thanh-toan", people: "nhan-su", members: "so-do", chat: "trao-doi", daily: "bao-cao-ngay", weekly: "bao-cao-tuan",
  timesheets: "cham-cong", checks: "cham-cong-gps", tools: "kiem-tra-dung-cu", monthly: "bao-cao-thang", reports: "bao-cao", documents: "tai-lieu", settings: "cai-dat",
};
const tabFromUrl = (): Tab => {
  if (typeof window === "undefined") return "overview";
  const slug = new URLSearchParams(window.location.search).get("muc");
  return (Object.entries(TAB_SLUGS).find(([, value]) => value === slug)?.[0] as Tab | undefined) ?? "overview";
};

export function ProjectDetail(props: { store: ProjectStore; actor: Actor; employees: EmployeeSource; project: Project; setNotice: Notify; onBack: () => void; onEdit: () => void; onChanged: () => void; children?: ReactNode }) {
  const { store, project, actor, setNotice } = props;
  const [data, setData] = useState<ProjectData | null>(null);
  const isMaintenance = project.kind === "maintenance";
  const [picked, setTab] = useState<Tab>(() => {
    const fromUrl = tabFromUrl();
    if (!isMaintenance) return fromUrl === "maintenance" ? "overview" : fromUrl;
    return MAINTENANCE_TABS.some(([key]) => key === fromUrl) ? fromUrl : "maintenance";
  });
  // Ô đầu khung bên phải: đơn hàng đang mở đưa chuỗi ký vào đây
  const [asideSlot, setAsideSlot] = useState<HTMLDivElement | null>(null);

  const reload = useCallback(async () => {
    try { setData(await fetchProjectData(store, project)); } catch (error) { setNotice(errorMessage(error), "error"); }
  }, [store, project, setNotice]);

  useEffect(() => {
    let active = true;
    void fetchProjectData(store, project).then((next) => { if (active) setData(next); }, (error: unknown) => { if (active) setNotice(errorMessage(error), "error"); });
    return () => { active = false; };
  }, [store, project, setNotice]);

  // Người duyệt của dự án và Giám đốc xem được ngân sách, hợp đồng để ký
  const [approverAccess, setApproverAccess] = useState({ isApprover: false, isDirector: false });
  useEffect(() => {
    if (store.mode !== "live" || !data) return;
    let active = true;
    void Promise.all([projectApprovers(project.id).catch(() => []), myAccount(), signsInProject(project.id)]).then(([list, account, hasStep]) => {
      if (active) setApproverAccess({ isApprover: hasStep || (Boolean(data.myEmployeeId) && list.some((item) => item.employeeId === data.myEmployeeId)), isDirector: Boolean(account?.isDirector) });
    });
    return () => { active = false; };
  }, [store.mode, project.id, data]);
  // Nhân viên kỹ thuật (không mang vai trò Kỹ sư trong dự án) chỉ máy chủ mới biết
  const [isEngineer, setIsEngineer] = useState(false);
  useEffect(() => {
    if (store.mode !== "live") return;
    let active = true;
    void isProjectEngineer(project.id).then((value) => { if (active) setIsEngineer(value); });
    return () => { active = false; };
  }, [store.mode, project.id]);
  const [purchaseView, setPurchaseView] = useState<boolean | null>(null);
  useEffect(() => {
    if (store.mode !== "live") return;
    let active = true;
    void seesProjectPurchases(project.id).then((value) => { if (active) setPurchaseView(value); });
    return () => { active = false; };
  }, [store.mode, project.id]);
  const viewer = useMemo(() => {
    if (!data) return null;
    const local = viewerFor(actor, data.myEmployeeId, project, data.members);
    const base = { ...local, seesPurchasing: purchaseView ?? local.seesPurchasing };
    return isEngineer ? { ...base, isLead: true, canSeeMoney: true } : base;
  }, [actor, data, project, isEngineer, purchaseView]);
  const signsHere = approverAccess.isApprover || approverAccess.isDirector;
  // Overview chỉ Admin và Giám đốc xem; người khác (kể cả mở bằng đường dẫn) vào thẳng Org Chart & Members
  const seesOverview = actor.role === "admin" || approverAccess.isDirector;
  // Kỹ sư lập được Confirm Contract thì thấy tab này (không kèm tiền ở các tab khác)
  const [preparesContract, setPreparesContract] = useState(false);
  useEffect(() => {
    if (store.mode !== "live") return;
    let active = true;
    void canPrepareContract(project.id).then((value) => { if (active) setPreparesContract(value === true); });
    return () => { active = false; };
  }, [store.mode, project.id]);
  // Mục không được xem (kể cả mở bằng đường dẫn) thì về Org Chart & Members
  const allowed = (key: Tab) => key === "overview" ? seesOverview : !viewer || isMaintenance || projectTabAllowed(key, viewer, { seesOverview, signsHere, preparesContract });
  const canDaily = Boolean(viewer?.isLead || viewer?.canEditProject || viewer?.isSafety);
  const opened: Tab = allowed(picked) ? picked : "members";
  const tab: Tab = viewer && !isMaintenance ? resolveReportTab(opened, { daily: canDaily, workdays: viewer.seesWorkdays }) : opened;
  // Tin mới trong Trao đổi & giao việc (mở tab là coi như đã đọc)
  const [unread, setUnread] = useState(0);
  const [chatOpen, setChatOpen] = useState(false);
  useEffect(() => {
    if (store.mode !== "live" || picked === "chat" || chatOpen) return;
    let active = true;
    const tick = () => { if (document.visibilityState === "visible") void chatApi().unread(project.id).then((value) => { if (active) setUnread(value); }, () => undefined); };
    tick();
    const timer = window.setInterval(tick, 60_000);
    return () => { active = false; window.clearInterval(timer); };
  }, [store.mode, project.id, picked, chatOpen]);
  const [contractState, setContractState] = useState<ContractState | null>(null);
  useEffect(() => {
    if (store.mode !== "live" || !data) return;
    let active = true;
    void projectContractStates().then((value) => { if (active) setContractState(value[project.id] ?? "none"); }, () => undefined);
    return () => { active = false; };
  }, [store.mode, project.id, data]);
  const stateUi = contractState && !isMaintenance ? CONTRACT_STATE_UI[contractState] : null;
  // Dự án Bảo trì: người làm bảo trì (Org Chart & Members) chỉ PM (và người quản lý dự án) thấy
  const maintenanceTabs = MAINTENANCE_TABS.filter(([key]) => key !== "members" || viewer?.isPm || viewer?.canEditProject);
  const groups = isMaintenance || !viewer ? [] : visibleGroups((key) => allowed(key) && resolveReportTab(key, { daily: canDaily, workdays: viewer.seesWorkdays }) === key);
  const currentKey = groupOfTab(tab)?.key;
  const group = groups.find((item) => item.key === currentKey) ?? null;
  // Số cam cạnh tên nhóm: phiếu chờ chính người này ký, phiếu công chờ duyệt
  const [toSign, setToSign] = useState<PendingApproval[]>([]);
  useEffect(() => {
    if (store.mode !== "live" || isMaintenance || !data) return;
    let active = true;
    void myPendingApprovals().then((list) => { if (active) setToSign(list.filter((item) => item.projectId === project.id)); });
    return () => { active = false; };
  }, [store.mode, isMaintenance, project.id, data]);
  const waiting = (key: ProjectGroupKey) => key === "people" ? (viewer?.isLead && viewer.seesWorkdays ? (data?.timesheets ?? []).filter((sheet) => sheet.status === "submitted").length : 0)
    : toSign.filter((item) => groupOfDoc(item.docType) === key).length;
  const duration = data ? projectDuration(project, data.holidays, data.today) : null;

  const mapUrl = siteMapUrl(project);
  const [hiding, setHiding] = useState(false);
  const setStatus = async (status: Project["status"], done: string) => {
    setHiding(true);
    try { await store.saveProject({ ...project, status }); setNotice(done, "success"); props.onChanged(); if (status === "archived") props.onBack(); }
    catch (error) { setNotice(errorMessage(error), "error"); } finally { setHiding(false); }
  };
  const toggleHidden = async () => {
    if (project.status === "archived") { await setStatus("done", "Đã hiện lại dự án (trạng thái Hoàn thành)."); return; }
    if (await confirmDialog(`Ẩn dự án ${project.code}? Dự án chuyển sang Lưu trữ, không hiện ở danh sách đang mở (xem lại ở thanh lọc "Đã ẩn").`)) await setStatus("archived", "Đã ẩn dự án (Lưu trữ).");
  };
  // Xóa hẳn: chỉ Admin, gõ lại mã dự án để xác nhận; dự án đã có chấm công / đơn hàng thì máy chủ từ chối
  const removeProject = async () => {
    const typed = await promptDialog(`Xóa hẳn dự án ${project.code} - ${project.name}? Thành viên, ngân sách, báo cáo… của dự án bị xóa theo và không khôi phục được.
Gõ lại mã dự án để xác nhận:`);
    if (typed === null) return;
    if (typed.trim().toLowerCase() !== project.code.trim().toLowerCase()) { setNotice("Mã dự án không khớp, chưa xóa.", "error"); return; }
    setHiding(true);
    try { await store.deleteProject(project.id); setNotice(`Đã xóa dự án ${project.code}.`, "success"); props.onChanged(); props.onBack(); }
    catch (error) { setNotice(errorMessage(error), "error"); } finally { setHiding(false); }
  };
  return (
    <section className="pj-page">
      <div>
        <button type="button" className="back-button" onClick={props.onBack}><ArrowLeft className="ico" size={16} aria-hidden="true" /> Danh sách dự án</button>
        <div className="page-head">
          <div>
            <span className="pj-code">{project.code} · {isMaintenance ? "Bảo trì · " : ""}{PROJECT_STATUS_LABELS[project.status]}</span>
            {stateUi && <span className={`cc-pill cc-${stateUi.tone}`} style={{ marginLeft: 8 }}>{stateUi.label}</span>}
            <h1>{project.name}</h1>
            <p>{[project.customerName, isLink(project.site) ? "" : project.site].filter(Boolean).join(" · ")}
              {mapUrl && <>{project.customerName || (project.site && !isLink(project.site)) ? " · " : ""}<a href={mapUrl} target="_blank" rel="noreferrer"><MapPin className="ico" size={14} aria-hidden="true" /> Bản đồ công trường</a></>}</p>
            {!isMaintenance && <p className="muted">
              Dự kiến {formatDateVn(project.plannedStart)} – {formatDateVn(project.plannedEnd)}
              {duration && ` (${duration.planned.calendar} ngày, ${duration.planned.working} ngày làm việc)`}
              {project.actualStart && ` · Thực tế từ ${formatDateVn(project.actualStart)}${project.actualEnd ? ` đến ${formatDateVn(project.actualEnd)}` : ""}${duration?.actual ? ` (${duration.actual.working} ngày làm việc)` : ""}`}
            </p>}
          </div>
          <div className="pj-head-actions">
            {/* Ẩn = chuyển sang Lưu trữ: không hiện ở danh sách "Đang mở", xem lại ở thanh lọc "Đã ẩn" */}
            <ProjectHeaderTools groups={groups} onTab={setTab} busy={hiding} archived={project.status === "archived"}
              onSettings={!isMaintenance && viewer ? () => setTab("settings") : undefined}
              onEdit={viewer?.canEditProject ? props.onEdit : undefined}
              onToggleHidden={viewer?.canEditProject ? () => void toggleHidden() : undefined}
              onRemove={actor.role === "admin" ? () => void removeProject() : undefined} />
          </div>
        </div>
      </div>
      {stateUi && stateUi.tone !== "ok" && <div className={`cc-banner cc-${stateUi.tone}`} role="status">
        {stateUi.tone === "bad" ? "Confirm Contract bị từ chối: sửa lại ở mục Hợp đồng rồi gửi ký lại. Dự án chưa được tạo thành công." : "Dự án đang chờ: chỉ được tạo thành công khi Confirm Contract được duyệt (mục Hợp đồng, cần đính kèm Báo giá có ký)."}
        {tab !== "contract" && allowed("contract") && <button type="button" className="link-button" onClick={() => setTab("contract")}>Mở Hợp đồng</button>}
      </div>}
      {/* Mở dự án là gửi ký được ngay; ở tab Confirm Contract / Ngân sách đã có nút riêng */}
      {!isMaintenance && viewer && tab !== "contract" && tab !== "budget" && <SubmitForSigning store={store} projectId={project.id} setNotice={setNotice} onOpen={setTab} onSent={() => void reload()}
        canContract={(viewer.isLead && viewer.canSeeMoney) || viewer.canEditProject || preparesContract} canBudget={(viewer.isLead && viewer.canSeeMoney) || viewer.canEditProject} />}
      {isMaintenance ? (
        <div className="pj-tabs" role="tablist" aria-label="Mục của dự án">
          {maintenanceTabs.map(([key, label, form]) => <button key={key} type="button" role="tab" aria-selected={tab === key} aria-label={label} title={form ? `${label} · ${form}` : undefined} onClick={() => setTab(key)}>{label}{key === "chat" && unread > 0 && picked !== "chat" && <span className="pj-tab-count" title={`${unread} tin mới`}>{unread > 99 ? "99+" : unread}</span>}</button>)}
        </div>
      ) : <div className="pj-nav">
        <div className="pj-tabs pj-groups" role="tablist" aria-label="Mục của dự án">
          {groups.map((item) => {
            const Icon = GROUP_ICONS[item.key];
            const count = waiting(item.key);
            return <button key={item.key} type="button" role="tab" aria-selected={item.key === group?.key} onClick={() => { if (item.key !== group?.key) setTab(item.items[0]!.tab); }}><Icon size={18} aria-hidden="true" /> {item.label}{count > 0 && <span className="pj-group-count" title={item.key === "people" ? `${count} phiếu công chờ duyệt` : `${count} phiếu chờ bạn ký`}>{count}</span>}</button>;
          })}
        </div>
        {group && group.items.length > 1 && <div className="pj-subtabs" role="tablist" aria-label={group.label}>
          {group.items.map((item) => <button key={item.tab} type="button" role="tab" aria-selected={itemHas(item, tab)} onClick={() => { if (!itemHas(item, tab)) setTab(item.tab); }}>{item.label}</button>)}
        </div>}
      </div>}
      {!data || !viewer ? <SkeletonDetail label="Đang tải dữ liệu dự án…" /> : (() => {
        const tabProps: TabProps = { store, data, viewer, showBudget: actor.role === "admin" || approverAccess.isDirector, actor, employees: props.employees, reload: async () => { await reload(); props.onChanged(); }, setNotice };
        if (tab === "maintenance") return <MaintenanceReportTool fixedProjectId={project.id} />;
        if (tab === "overview") return <OverviewTab {...tabProps} />;
        // Confirm Contract, Ngân sách, Đặt hàng: bên phải là khung người duyệt (Admin, Giám đốc sửa được)
        const withApprovers = (content: ReactNode, docType: "contract" | "budget" | "explanatory" | "material" | "purchase" | "payment") => store.mode !== "live" ? content : (
          <div className="pj-with-aside">
            <div className="pj-with-aside-main"><AsideSlotContext.Provider value={asideSlot}>{content}</AsideSlotContext.Provider></div>
            <div className="pj-aside-col">
              <div className="pj-aside-slot" ref={setAsideSlot} />
              <ApprovalTreePanel key={docType} projectId={project.id} docType={docType} canEdit={actor.role === "admin" || approverAccess.isDirector} members={data.members} today={data.today} setNotice={setNotice} />
            </div>
          </div>
        );
        if (tab === "budget") return withApprovers(<BudgetSheetTab {...tabProps} />, "budget");
        if (tab === "contract") return withApprovers(<ContractTab {...tabProps} />, "contract");
        if (tab === "members" && isMaintenance && !maintenanceTabs.some(([key]) => key === "members")) return <MaintenanceReportTool fixedProjectId={project.id} />;
        if (tab === "people") return <PeopleTab {...tabProps} />;
        if (tab === "members") return <OrgChartTab {...tabProps} />;
        if (tab === "chat") return <ProjectChatTab {...tabProps} />;
        if (tab === "timesheets") return <TimesheetsTab {...tabProps} />;
        if (tab === "checks") return <ChecksTab {...tabProps} />;
        if (tab === "documents") return <DocumentsTab {...tabProps} />;
        if (tab === "settings") return <SettingsTab {...tabProps} onEditInfo={props.onEdit} />;
        if (tab === "explanatory") return withApprovers(<ExplanatoryTab {...tabProps} />, "explanatory");
        if (PROCUREMENT.has(tab)) {
          const stage = tab as ProcurementStage;
          // Thanh quy trình đầy đủ; khung Người duyệt theo loại phiếu của khối đang chọn
          return withApprovers(<ProjectProcurement {...tabProps} stage={stage} onStage={setTab} />, stage === "materials" ? "material" : stage === "payments" ? "payment" : "purchase");
        }
        if (tab === "monthly" || tab === "tools") return <MonthlyReportTab {...tabProps} section={tab === "tools" ? "tools" : "site"} />;
        if (tab === "daily") return <DailyReportTab {...tabProps} />;
        if (tab === "weekly") return <div className="pj-page dr-page"><DailySummary {...tabProps} refreshKey={0} /></div>;
        return <ReportsTab {...tabProps} />;
      })()}
      {data && viewer && tab !== "chat" && <ChatDock data={data} viewer={viewer} setNotice={setNotice} open={chatOpen} unread={unread} onOpen={(open) => { setChatOpen(open); setUnread(0); }} onFull={() => { setChatOpen(false); setTab("chat"); }} />}
      {props.children}
    </section>
  );
}
