import { SkeletonPage } from "./Skeleton";
import { SectionTabs } from "./SectionTabs";
import { TopBarActions } from "./TopBarActions";
import { ApprovalBoardPage } from "./ApprovalBoardPage";
import { SiteWorkPanel, useSiteTasks } from "./SiteWorkPanel";
import { useCallback, useEffect, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import "./employee.css";
import { Avatar } from "./Avatar";
import { myAccount } from "./accountApi";
import { isWorkerEmail } from "../../lib/workerLogin";
import { usePathname, useSearchParams } from "next/navigation";
import { AirVent, Cable, Camera, ClipboardCheck, SunMedium, FolderKanban, KeyRound, LogOut, PackageSearch, ShoppingCart, Sparkles, Users, Wrench, type LucideIcon, ClipboardSignature, ClipboardList } from "lucide-react";
import { PurchasesPage } from "./purchases/PurchasesPage";
import { getPurchaseStore } from "./purchases/usePurchaseStore";
import { MyOrdersBoard } from "./purchases/MyOrdersBoard";
import SkillsClient from "../skills/SkillsClient";
import { BeforeAfterTool } from "./BeforeAfterTool";
import { MaintenanceReportTool } from "./maintenance/MaintenanceReportTool";
import { CalcDocEditor } from "./calc/CalcDocEditor";
import { CalcDocsPanel } from "./calc/CalcDocsPanel";
import { CALC_TOOLS, type CalcTool } from "../../modules/calc-docs/calcDocs";
import { ToolFold } from "./ToolFold";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { EMPLOYEE_VIEWS, parseRoute, projectPath, purchasePath, routePath, VIEW_TITLES } from "./routes";
import type { PageView } from "./shared";
import { LIMITED_ROLE_INFO, type LimitedRole } from "./workspaceRole";
import { hasAccess, type Actor, type ActorRole } from "../../modules/auth/permissions";
import { ProjectsPage } from "./projects/ProjectsPage";
import { ownProjectCreator } from "./projects/ownProjectCreator";
import { TimesheetPage } from "./projects/TimesheetPage";
import { OrgChartTool } from "./projects/OrgChartTab";
import { useProjectStore } from "./projects/useProjectStore";
import { useToast } from "./Toast";
import { MonthlyReportsPage } from "./reports/MonthlyReportsPage";

/** Công trường của tôi (PM / Chỉ huy trưởng) ở đầu trang Việc của tôi. */
function SiteWork(props: { live: boolean }) {
  const tasks = useSiteTasks(props.live);
  return tasks ? <SiteWorkPanel tasks={tasks} /> : null;
}

const NAV_META: Partial<Record<PageView, readonly [string, LucideIcon]>> = {
  skills: ["Kho Skill AI", Sparkles],
  tools: ["Công cụ", Wrench],
  projects: ["Dự án", FolderKanban],
  timesheet: ["Chấm công", ClipboardCheck],
  projectPurchases: ["Mua cho dự án", PackageSearch],
  purchases: ["Mua hàng", ShoppingCart],
  approvals: ["Việc của tôi", ClipboardSignature],
  monthlyReports: ["Báo cáo hằng tháng", ClipboardList],
};

/**
 * Nhân viên thường chỉ có Chấm công (tự chấm, lịch tháng, giải trình). Thêm:
 *  - Dự án: được tick quyền xem dự án, hoặc là PM / Kỹ sư / Chỉ huy trưởng / An toàn của một dự án.
 *  - Đặt hàng: có quyền mua hàng (purchases.*), xem dự án, hoặc giữ vai trò quản lý trong dự án (PM, giám sát, kỹ sư, tổ trưởng); Chỉ huy trưởng và An toàn thì không.
 *  - Chấm công: mọi tài khoản đã liên kết hồ sơ nhân sự.
 */
function useHasProjects(store: ReturnType<typeof useProjectStore>["store"], ready: boolean, actor: Actor | undefined): { has: boolean; buys: boolean; attends: boolean; known: boolean } {
  const byAccess = actor ? hasAccess(actor, "projects.view") : false;
  const buyAccess = actor ? hasAccess(actor, "purchases.view") : false;
  const [found, setFound] = useState<{ member: boolean; staff: boolean; attends: boolean } | null>(null);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void store.myEmployeeId().then(async (employeeId) => {
      // Tổ viên không đọc được bảng thành viên: dự án mình đang làm lấy qua hàm my_attendance_context
      const [memberships, attending] = employeeId ? await Promise.all([store.listMembershipsOf(employeeId), store.myAttendance()]) : [[], []];
      if (active) setFound({
        member: memberships.some((item) => item.role === "pm" || item.role === "engineer" || item.role === "commander" || item.role === "safety"),
        staff: memberships.some((item) => item.role !== "worker" && item.role !== "commander" && item.role !== "safety"),
        attends: employeeId !== null || attending.length > 0,
      });
    }).catch(() => { if (active) setFound({ member: false, staff: false, attends: false }); });
    return () => { active = false; };
  }, [store, ready]);
  // Người được tạo dự án của chính mình cần thấy trang Dự án dù chưa có dự án nào
  const [creator, setCreator] = useState(false);
  useEffect(() => {
    let active = true;
    void ownProjectCreator().then((value) => { if (active) setCreator(value !== null); });
    return () => { active = false; };
  }, []);
  const has = byAccess || creator || found?.member === true;
  return { has, buys: byAccess || creator || buyAccess || found?.staff === true, attends: has || found?.attends === true, known: found !== null };
}

const CALC_ICONS: Record<CalcTool, LucideIcon> = { "sut-ap": Cable, "tai-lanh": AirVent, "dien-mat-troi": SunMedium };
const CALC_PARAM = "ban-tinh";

/** Trang Công cụ: các công cụ làm việc dùng chung (kèm Sơ đồ tổ chức nhà thầu để ai cũng in được). */
export function ToolsPage(props: { orgChart?: Parameters<typeof OrgChartTool>[0] | undefined }) {
  // Bản tính đang mở nằm trên địa chỉ (/cong-cu?ban-tinh=<id>) để tải lại trang hoặc bấm Quay lại vẫn đúng
  const docId = useSearchParams().get(CALC_PARAM);
  const [lastTool, setLastTool] = useState<CalcTool | null>(null);
  const openDoc = (id: string) => window.history.pushState(null, "", `${routePath("tools")}?${CALC_PARAM}=${encodeURIComponent(id)}`);
  if (docId) return <CalcDocEditor key={docId} access={{ id: docId }} onExit={(tool) => { setLastTool(tool); window.history.replaceState(null, "", routePath("tools")); }} />;
  return (
    <section className="tools-page">
      <div className="page-head"><div><h1>Công cụ</h1><p>Các công cụ làm việc dùng chung của công ty. Bấm vào từng công cụ để mở, bấm lại để thu gọn.</p></div></div>
      {props.orgChart && (
        <ToolFold icon={<Users size={20} />} title="Sơ đồ tổ chức dự án" summary="Lập và in sơ đồ tổ chức nhà thầu, lấy dữ liệu từ dự án hoặc nhập tự do.">
          <OrgChartTool {...props.orgChart} inline />
        </ToolFold>
      )}
      <ToolFold id="bao-tri" icon={<ClipboardCheck size={20} />} title="Báo cáo bảo trì M&E" summary="Nhập kết quả kiểm tra và chụp ảnh ngay ở công trình, xem trước báo cáo, xuất Word đúng mẫu.">
        <MaintenanceReportTool />
      </ToolFold>
      <ToolFold icon={<Camera size={20} />} title="Ảnh Trước / Sau công trình" summary="Chụp hiện trạng và sau thi công, lập bảng Before / After, xuất Word hoặc Excel.">
        <BeforeAfterTool />
      </ToolFold>
      {CALC_TOOLS.map((tool) => {
        const Icon = CALC_ICONS[tool.key];
        return (
          <ToolFold key={tool.key} id={tool.key} icon={<Icon size={20} />} title={tool.title} summary={tool.summary} defaultOpen={lastTool === tool.key}>
            <CalcDocsPanel tool={tool.key} onOpen={openDoc} />
          </ToolFold>
        );
      })}
      <p className="muted tools-moved">Hướng dẫn TIA Portal MCP và cách tải công cụ từ GitHub đã chuyển sang <Link href="/skills#cong-cu-github">Kho Skill AI</Link>.</p>
    </section>
  );
}

/**
 * Khung app giới hạn cho người không có mục nhân sự nào: chỉ có Công cụ (nếu được cấp) và Kho Skill AI.
 * Kỹ sư mở thẳng trang Công cụ; Nhân viên mở Kho Skill AI.
 * Không dựng app nhân sự, không tải dữ liệu nhân sự (RLS ở Supabase cũng chặn những người này).
 */
export function EmployeeWorkspace(props: { role?: Exclude<ActorRole, "admin">; canUseTools?: boolean; actor?: Actor; email: string | null; onSignOut: () => void; mode: "demo" | "live"; onExitPreview?: (() => void) | undefined }) {
  const roleInfo = LIMITED_ROLE_INFO[(props.role === "hr" ? "employee" : props.role ?? "employee") satisfies LimitedRole];
  const label = props.role === "hr" ? "HR" : roleInfo.label;
  const canUseTools = props.canUseTools ?? true;
  const projectStore = useProjectStore(props.mode, null);
  const projects = useHasProjects(projectStore.store, projectStore.ready, props.actor);
  const setNotice = useToast();
  const nav = roleInfo.nav.filter((key) => (canUseTools || key !== "tools") && (key !== "projects" || projects.has) && (key !== "projectPurchases" || projects.buys) && (key !== "monthlyReports" || projects.has || projects.buys) && (key !== "timesheet" || projects.attends));
  // Mua hàng: vai trò nào cũng có; ai tham gia quản lý dự án có thêm tab "Mua cho dự án" ngay trong trang
  // Công nhân có dự án đang thi công: mở thẳng trang Chấm công
  const home: PageView = projects.attends && !projects.has ? "timesheet" : roleInfo.home;
  const route = parseRoute(usePathname());
  // Mở thẳng trang dự án/chấm công: chờ biết người này có dự án hay không rồi mới chuyển hướng
  const waitingProjects = route !== null && (route.view === "projects" || route.view === "timesheet" || route.view === "purchases" || route.view === "projectPurchases") && !projects.known;
  const allowed = waitingProjects || (route && EMPLOYEE_VIEWS.includes(route.view) && nav.includes(route.view) && !route.employeeId);
  const view: PageView = allowed ? route.view : home;
  const [changingPassword, setChangingPassword] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  // Trang gốc hoặc đường dẫn của trang nhân sự (vd /nhan-su) → chuyển về trang mở đầu của vai trò
  useEffect(() => {
    // Chờ biết có dự án hay không (trang mở đầu của công nhân là Chấm công)
    if (!allowed && projects.known) window.history.replaceState(window.history.state, "", routePath(home));
  }, [allowed, home, projects.known]);
  useEffect(() => { document.title = `${VIEW_TITLES[view]} · Thiên Nhật Minh`; }, [view]);

  const navigate = useCallback((next: PageView) => {
    const path = routePath(next);
    if (path !== window.location.pathname) window.history.pushState(null, "", path);
  }, []);

  const go = (event: React.MouseEvent, key: PageView) => {
    // Giữ Ctrl/Cmd/Shift hoặc chuột giữa thì để trình duyệt mở tab mới
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setMenuOpen(false);
    navigate(key);
  };
  // Mua cho dự án là một tab của Mua hàng, không đứng riêng trên menu
  const links = nav.filter((key) => key !== "projectPurchases").map((key) => [key, ...NAV_META[key]!] as const);
  const isActive = (key: PageView) => view === key || (key === "purchases" && view === "projectPurchases");
  const [myEmployeeId, setMyEmployeeId] = useState<string | null>(null);
  useEffect(() => { if (props.mode === "live") void myAccount().then((account) => setMyEmployeeId(account?.employeeId ?? null), () => undefined); }, [props.mode]);
  const initials = (props.email ?? "?").replace(/@.*/, "").replace(/[^a-zA-Z0-9]/g, "").slice(0, 2).toUpperCase() || "?";
  // Tài khoản chấm công hiện mã nhân viên (TNM001) thay cho email nội bộ
  const login = props.email ? (isWorkerEmail(props.email) ? props.email.split("@")[0]!.toUpperCase() : props.email) : "";
  const account = (
    <>
      {props.mode === "demo"
        ? <><span className="emp-account-line">Đang xem thử vai trò {label}</span>{props.onExitPreview && <button type="button" className="button" onClick={props.onExitPreview}>Quay lại Admin</button>}</>
        : <><span className="emp-account-line"><Avatar employeeId={myEmployeeId} className="emp-avatar" text={initials} /><span><b title={props.email ?? ""}>{login}</b><small>{label}</small></span></span></>}
      {props.mode === "live" && props.email && <button type="button" className="button" onClick={() => { setMenuOpen(false); setChangingPassword(true); }}><KeyRound className="ico" size={16} aria-hidden="true" /> Đổi mật khẩu</button>}
      {props.mode === "live" && <button type="button" className="button" onClick={props.onSignOut}><LogOut className="ico" size={16} aria-hidden="true" /> Đăng xuất</button>}
    </>
  );

  return (
    <div className="app-shell emp-shell">
      {/* Điện thoại: thanh trên cùng (logo, tên trang, tài khoản) và thanh điều hướng dưới đáy */}
      <header className="emp-topbar">
        <Image className="emp-topbar-logo" src="/tnm-emblem.png" alt="Thiên Nhật Minh" width={120} height={75} priority />
        <b>{VIEW_TITLES[view]}</b>
        {props.mode === "live" && <TopBarActions compact email={props.email} onSignOut={props.onSignOut} onNotice={(message) => setNotice(message, "success")} />}
        <button type="button" className="emp-avatar-button" aria-label="Tài khoản" aria-expanded={menuOpen} onClick={() => setMenuOpen((value) => !value)}><Avatar employeeId={myEmployeeId} className="emp-avatar" text={initials} /></button>
      </header>
      {menuOpen && <div className="emp-menu" role="dialog" aria-label="Tài khoản">{account}</div>}
      <nav className="emp-tabbar" aria-label="Chức năng">
        {links.map(([key, text, Icon]) => (
          <a key={key} href={routePath(key)} className={isActive(key) ? "active" : undefined} aria-current={isActive(key) ? "page" : undefined} onClick={(event) => go(event, key)}>
            <Icon size={22} aria-hidden="true" /><span>{text}</span>
          </a>
        ))}
      </nav>

      <aside className="side-nav emp-side">
        <div className="brand">
          <Image className="brand-logo" src="/tnm-emblem.png" alt="Logo Thiên Nhật Minh" width={240} height={150} priority />
          <div className="brand-text"><b>Thiên Nhật Minh</b><span>Quản trị Online TNM</span></div>
        </div>
        <nav aria-label="Chức năng">
          {links.map(([key, label, Icon]) => (
            <a className={isActive(key) ? "nav-item active" : "nav-item"} key={key} href={routePath(key)} aria-current={isActive(key) ? "page" : undefined} onClick={(event) => go(event, key)}>
              <Icon size={18} aria-hidden="true" />
              <span className="nav-label">{label}</span>
            </a>
          ))}
        </nav>
        <div className="side-foot emp-side-foot">{account}</div>
      </aside>
      {changingPassword && props.email && <ChangePasswordModal email={props.email} onClose={() => setChangingPassword(false)} />}
      <main className="main-content emp-main" onClick={() => setMenuOpen(false)}>
        {props.mode === "live" && <div className="emp-desktop-only"><TopBarActions email={props.email} onSignOut={props.onSignOut} onNotice={(message) => setNotice(message, "success")} /></div>}
        {view === "skills" && <SkillsClient embedded />}
        {view === "approvals" && <><SiteWork live={props.mode === "live"} /><ApprovalBoardPage live={props.mode === "live"} setNotice={setNotice} />
          <MyOrdersBoard store={getPurchaseStore(props.mode)} projectStore={projectStore.ready ? projectStore.store : null} onOpenOrder={(orderId) => window.history.pushState(null, "", purchasePath(orderId))} /></>}
        {view === "monthlyReports" && props.actor && <MonthlyReportsPage actor={props.actor} projectStore={projectStore.store} employees={null} setNotice={setNotice} />}
        {view === "tools" && <ToolsPage orgChart={props.actor ? { store: projectStore.store, ready: projectStore.ready, actor: props.actor, employees: null, setNotice } : undefined} />}
        {view === "projects" && (!props.actor || waitingProjects ? <SkeletonPage kind="cards" /> : <ProjectsPage store={projectStore.store} ready={projectStore.ready} actor={props.actor} employees={null} projectId={route?.projectId ?? null} setNotice={setNotice}
          onOpen={(projectId) => { const path = projectId ? projectPath(projectId) : routePath("projects"); if (path !== window.location.pathname) window.history.pushState(null, "", path); }} />)}
        {(view === "purchases" || view === "projectPurchases") && !route?.purchaseId && nav.includes("projectPurchases") && props.actor && <SectionTabs actor={props.actor} view={view} onNavigate={navigate} />}
        {(view === "purchases" || view === "projectPurchases") && props.actor && <PurchasesPage key={view} scope={view === "projectPurchases" ? "project" : "office"} store={getPurchaseStore(props.mode)} projectStore={projectStore.store} ready={projectStore.ready} actor={props.actor} employees={null} orderId={route?.purchaseId ?? null} setNotice={setNotice}
          onOpen={(orderId) => { const path = orderId ? purchasePath(orderId) : routePath("purchases"); if (path !== window.location.pathname) window.history.pushState(null, "", path); }} />}
        {view === "timesheet" && (!props.actor || waitingProjects ? <SkeletonPage kind="cards" /> : <TimesheetPage store={projectStore.store} ready={projectStore.ready} actor={props.actor} setNotice={setNotice} onOpenProject={(projectId) => window.history.pushState(null, "", projectPath(projectId))} />)}
      </main>
    </div>
  );
}
