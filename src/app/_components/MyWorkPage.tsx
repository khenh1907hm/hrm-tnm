"use client";
import { useEffect, useState } from "react";
import { BellRing, Banknote, Eye, FileSignature, Inbox, ListTodo, PackageCheck, Send, type LucideIcon } from "lucide-react";
import type { Actor } from "../../modules/auth/permissions";
import type { ProjectStore } from "../../modules/projects/store";
import type { Project } from "../../modules/projects/types";
import type { PurchaseStore } from "../../modules/purchases/store";
import { useUrlParam } from "./urlParams";
import { ApprovalBoardPage } from "./ApprovalBoardPage";
import { TaskFormModal } from "./projects/TaskFormModal";
import { MyOrdersBoard } from "./purchases/MyOrdersBoard";
import { SkeletonTiles } from "./Skeleton";
import { ProjectTasksPanel, useProjectTasks } from "./ProjectTasksPanel";
import { openCount, SiteWorkPanel, useSiteTasks } from "./SiteWorkPanel";
import { canOpenView } from "./routes";
import type { PageView } from "./shared";
import type { Notify } from "./Toast";

type WorkTab = "todo" | "assigned" | "follow";
/** Mỗi tab một đường dẫn: /don-can-duyet?muc=… */
const WORK_SLUGS: Record<WorkTab, string> = { todo: "can-lam", assigned: "da-giao", follow: "theo-doi" };
const WORK_TABS: readonly { key: WorkTab; label: string; hint: string; icon: LucideIcon }[] = [
  { key: "todo", label: "Việc tôi cần làm", hint: "Việc được giao trong dự án, phiếu chờ tôi duyệt, PO cần phát hành, khoản chờ chi, hàng chờ nhập kho", icon: ListTodo },
  { key: "assigned", label: "Việc tôi đã giao", hint: "Việc tôi giao trong dự án; đơn, phiếu tôi lập đang chờ người khác ký, xử lý", icon: Send },
  { key: "follow", label: "Công việc cần theo dõi", hint: "Đơn của các dự án tôi được CC", icon: Eye },
];

type Tile = { key: string; label: string; hint: string; count: number; icon: LucideIcon; tone: "warn" | "bad" | "info"; go: () => void };

/**
 * "Việc của tôi": trang mở đầu của mọi người, 3 tab:
 *  - Việc tôi cần làm: ô tóm tắt việc đang chờ (chứng chỉ, khoản chờ chi, PO cần phát hành, hàng chờ nhập kho), Công trường của tôi
 *    (PM / Chỉ huy trưởng: báo cáo ngày, chấm công, lỗi cần khắc phục, báo cáo tháng) + bảng phiếu cần duyệt;
 *  - Việc tôi đã giao: đơn, phiếu tôi lập (bảng tình trạng);
 *  - Công việc cần theo dõi: đơn của các dự án tôi được CC (người xem được mọi đơn chọn thêm "Tất cả").
 */
export function MyWorkPage(props: { live: boolean; actor: Actor; store: PurchaseStore; projectStore: ProjectStore | null; certCount: number; onNavigate: (view: PageView) => void; onOpenOrder: (orderId: string) => void; setNotice: Notify }) {
  const { store } = props;
  const [muc, setMuc] = useUrlParam("muc");
  const tab = (Object.keys(WORK_SLUGS) as WorkTab[]).find((key) => WORK_SLUGS[key] === muc) ?? "todo";
  const setTab = (next: WorkTab) => setMuc(WORK_SLUGS[next]);
  const [work, setWork] = useState<{ pay: number; po: number; stock: number; firstStock: string | null } | null>(null);
  const siteTasks = useSiteTasks(props.live);
  const { tasks: projectTasks, reload: reloadTasks } = useProjectTasks();
  const [assigning, setAssigning] = useState(false);
  const [projects, setProjects] = useState<Project[] | null>(null);
  const openAssign = () => {
    setAssigning(true);
    void props.projectStore?.listProjects().then((list) => setProjects(list.filter((project) => project.status !== "archived").sort((a, b) => a.code.localeCompare(b.code))), () => { setProjects([]); props.setNotice("Không tải được danh sách dự án.", "error"); });
  };
  const assignedToMe = (projectTasks ?? []).filter((task) => task.mine);
  const assignedByMe = (projectTasks ?? []).filter((task) => !task.mine);
  useEffect(() => {
    let active = true;
    void Promise.all([store.myRoles(), store.listOrders(), store.listPendingPayments(), store.myUserId()]).then(([roles, orders, pending, me]) => {
      if (!active) return;
      const stock = orders.filter((order) => order.status === "received" && !order.stockedAt);
      setWork({
        pay: roles.isPayer ? pending.filter((payment) => payment.status === "approved").length : 0,
        // PO do người lập nắm: đơn của tôi (Admin, Kho / Vật tư thấy mọi đơn)
        po: orders.filter((order) => order.usesChain && order.status === "approved" && !order.poIssuedAt
          && (order.requesterId === me || roles.isPoIssuer || props.actor.role === "admin")).length,
        stock: stock.length,
        firstStock: stock.length === 1 ? stock[0]!.id : null,
      });
    }, () => { if (active) setWork({ pay: 0, po: 0, stock: 0, firstStock: null }); });
    return () => { active = false; };
  }, [store, props.actor.role]);

  const tiles: Tile[] = [
    ...(canOpenView(props.actor, "alerts") ? [{ key: "certs", label: "Chứng chỉ cần chú ý", hint: "Hết hạn, sắp hết hạn", count: props.certCount, icon: BellRing, tone: "bad" as const, go: () => props.onNavigate("alerts") }] : []),
    { key: "pay", label: "Khoản chờ chi", hint: "Đã duyệt, chờ kế toán chi", count: work?.pay ?? 0, icon: Banknote, tone: "warn", go: () => props.onNavigate("purchases") },
    { key: "po", label: "PO cần phát hành", hint: "Đơn của bạn đã duyệt, chưa có PO", count: work?.po ?? 0, icon: FileSignature, tone: "info", go: () => props.onNavigate("projectPurchases") },
    { key: "stock", label: "Hàng về chờ nhập kho", hint: "Đã nhận, chưa nhập kho", count: work?.stock ?? 0, icon: PackageCheck, tone: "info", go: () => work?.firstStock ? props.onOpenOrder(work.firstStock) : props.onNavigate("projectPurchases") },
  ];
  const shown = tiles.filter((tile) => tile.count > 0 || tile.key === "certs");

  return (
    <>
      <div className="page-head">
        <div><h1><Inbox className="ico" size={22} aria-hidden="true" /> Việc của tôi</h1><p>Những việc đang chờ bạn. Bấm một ô để mở.</p></div>
        {props.projectStore && <button type="button" className="button primary" onClick={openAssign}><ListTodo className="ico" size={16} aria-hidden="true" /> Giao việc</button>}
      </div>
      <div className="pc-tabs" role="tablist" aria-label="Việc của tôi">
        {WORK_TABS.map((item) => {
          const Icon = item.icon;
          const count = item.key === "todo" && work ? shown.reduce((sum, tile) => sum + (tile.key === "certs" ? 0 : tile.count), 0) + (siteTasks ?? []).reduce((sum, task) => sum + openCount(task), 0) + assignedToMe.length : item.key === "assigned" ? assignedByMe.length : 0;
          return (
            <button key={item.key} type="button" role="tab" aria-selected={tab === item.key} className={tab === item.key ? "is-on" : undefined} title={item.hint} onClick={() => setTab(item.key)}>
              <Icon size={16} aria-hidden="true" /><span>{item.label}</span>{count > 0 && <b className="pc-count">{count}</b>}
            </button>
          );
        })}
      </div>
      {tab === "todo" && <>
        {!work && <SkeletonTiles />}
        {work && shown.length > 0 && (
          <div className="mywork-tiles">
            {shown.map((tile) => {
              const Icon = tile.icon;
              return (
                <button key={tile.key} type="button" className={`mywork-tile tone-${tile.tone}${tile.count ? "" : " is-zero"}`} onClick={tile.go}>
                  <Icon size={20} aria-hidden="true" />
                  <span className="mywork-label">{tile.label}<small>{tile.hint}</small></span>
                  <b>{tile.count}</b>
                </button>
              );
            })}
          </div>
        )}
        <ProjectTasksPanel title="Việc được giao cho tôi" tasks={assignedToMe} />
        {siteTasks && <SiteWorkPanel tasks={siteTasks} />}
        <ApprovalBoardPage live={props.live} setNotice={props.setNotice} />
      </>}
      {tab === "assigned" && <><ProjectTasksPanel title="Việc tôi giao trong dự án" tasks={assignedByMe} showPeople /><MyOrdersBoard key="mine" store={store} projectStore={props.projectStore} mode="mine" onOpenOrder={props.onOpenOrder} /></>}
      {tab === "follow" && <MyOrdersBoard key="follow" store={store} projectStore={props.projectStore} mode="follow" onOpenOrder={props.onOpenOrder} />}
      {assigning && <TaskFormModal projects={projects} setNotice={props.setNotice} onClose={() => setAssigning(false)} onSent={async () => { setTab("assigned"); await reloadTasks(); }} />}
    </>
  );
}
