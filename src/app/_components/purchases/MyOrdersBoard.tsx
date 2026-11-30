"use client";
import { useEffect, useMemo, useState } from "react";
import { LayoutGrid } from "lucide-react";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import type { PurchaseStore } from "../../../modules/purchases/store";
import type { PurchaseKind, PurchaseOrder, PurchasePayment, PurchaseRoles } from "../../../modules/purchases/types";
import { SkeletonBoard } from "../Skeleton";
import { PurchaseBoard } from "./PurchaseBoard";
import "../projects/projects.css";
import "./purchases.css";

type Loaded = { orders: PurchaseOrder[]; pending: PurchasePayment[]; roles: PurchaseRoles; userId: string; projects: Project[]; ccProjects: string[] };

/**
 * Bảng tình trạng đơn hàng ở trang Việc của tôi: mỗi cột một nhóm tình trạng (nháp → ký duyệt → PO → giao hàng → nhận hàng → hoàn tất).
 * mode "mine" (Việc tôi đã giao): đơn / phiếu tôi lập, đang chờ người khác ký, xử lý.
 * mode "follow" (Công việc cần theo dõi): đơn của các dự án tôi được CC (Settings dự án → Quyền mua hàng);
 * người xem được mọi đơn chọn thêm "Tất cả". Lọc được đơn dự án / văn phòng.
 */
export function MyOrdersBoard(props: { store: PurchaseStore; projectStore: ProjectStore | null; mode?: "mine" | "follow"; onOpenOrder: (orderId: string) => void }) {
  const mode = props.mode ?? "mine";
  const { store, projectStore } = props;
  const [data, setData] = useState<Loaded | null>(null);
  const [failed, setFailed] = useState(false);
  const [scope, setScope] = useState<"mine" | "all" | null>(null);
  const [kind, setKind] = useState<PurchaseKind | "*">("*");
  useEffect(() => {
    let active = true;
    void Promise.all([store.listOrders(), store.listPendingPayments(), store.myRoles(), store.myUserId(), projectStore ? projectStore.listProjects().catch(() => []) : Promise.resolve([]),
      projectStore ? projectStore.myCcProjects().catch(() => [] as string[]) : Promise.resolve([] as string[])])
      .then(([orders, pending, roles, userId, projects, ccProjects]) => { if (active) setData({ orders, pending, roles, userId, projects, ccProjects }); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [store, projectStore]);

  const tab = mode === "mine" ? "mine" : scope === "all" && data?.roles.seesAll ? "all" : "cc";
  const shown = useMemo(() => {
    const cc = new Set(data?.ccProjects ?? []);
    return (data?.orders ?? []).filter((order) => order.status !== "cancelled"
      && (tab === "all" || (tab === "mine" ? order.requesterId === data?.userId : order.projectId !== null && cc.has(order.projectId)))
      && (kind === "*" || order.kind === kind));
  }, [data, tab, kind]);

  if (failed) return null;
  return (
    <section className="mywork-board" aria-labelledby="mywork-board-title">
      <div className="pj-section-head">
        <h2 id="mywork-board-title"><LayoutGrid className="ico" size={18} aria-hidden="true" /> {mode === "mine" ? "Đơn, phiếu tôi đã lập" : "Đơn của dự án tôi được CC"}</h2>
        {data && (
          <div className="mywork-board-filters">
            {mode === "follow" && data.roles.seesAll && <div className="pj-tabs" role="tablist" aria-label="Đơn nào">
              <button type="button" role="tab" aria-selected={tab === "cc"} onClick={() => setScope("mine")}>Được CC</button>
              <button type="button" role="tab" aria-selected={tab === "all"} onClick={() => setScope("all")}>Tất cả</button>
            </div>}
            <select aria-label="Loại đơn" value={kind} onChange={(event) => setKind(event.target.value as PurchaseKind | "*")}>
              <option value="*">Dự án và văn phòng</option>
              <option value="project">Đặt hàng dự án</option>
              <option value="office">Văn phòng</option>
            </select>
          </div>
        )}
      </div>
      {data && mode === "follow" && tab === "cc" && !data.ccProjects.length && <p className="muted">Bạn chưa được CC ở dự án nào. PM của dự án thêm bạn ở tab Settings → Quyền mua hàng (ô CC).</p>}
      {data && mode === "mine" && shown.length === 0 && <p className="muted">Chưa có đơn, phiếu nào bạn lập.</p>}
      {!data ? <SkeletonBoard /> : <PurchaseBoard orders={shown} projects={data.projects} pending={data.pending} onOpen={props.onOpenOrder} hideProject={kind === "office"} resetKey={`${tab}|${kind}`} />}
    </section>
  );
}
