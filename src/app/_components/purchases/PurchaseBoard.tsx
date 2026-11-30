"use client";
import { useMemo, useState } from "react";
import { ExternalLink, LayoutGrid, Maximize2 } from "lucide-react";
import { PurchaseList } from "./PurchasesPage";
import { MoreCards, useIncremental } from "../IncrementalList";
import { formatVnd } from "../../../modules/projects/cost";
import type { Project } from "../../../modules/projects/types";
import type { PurchaseOrder, PurchasePayment, PurchaseStatus } from "../../../modules/purchases/types";
import { OrderMiniPath } from "./OrderProgress";
import "../approvalBoard.css";

/** Cột của bảng đơn hàng theo tình trạng (đơn hủy không hiện, lọc "Đã hủy" ở danh sách). */
const COLUMNS: readonly { key: string; title: string; hint: string; statuses: readonly PurchaseStatus[] }[] = [
  { key: "draft", title: "Nháp / bị trả về", hint: "Người lập đang soạn hoặc sửa theo góp ý.", statuses: ["draft", "rejected"] },
  { key: "signing", title: "Đang ký duyệt", hint: "Đã gửi, đang chờ các khối ký.", statuses: ["submitted"] },
  { key: "approved", title: "Đã duyệt · PO", hint: "Phát hành PO, NCC ký nhận, tạm ứng (nếu có).", statuses: ["approved"] },
  { key: "ordered", title: "Đang giao hàng", hint: "Đã đặt, theo dõi đến khi hàng về.", statuses: ["ordered"] },
  { key: "received", title: "Nhận hàng · chứng từ", hint: "Nhập kho, thu hóa đơn chứng từ, thanh toán.", statuses: ["received"] },
  { key: "completed", title: "Hoàn tất", hint: "Đơn đã xong.", statuses: ["completed"] },
];

/**
 * Xem nhanh các đơn đang ở tình trạng nào: mỗi cột một nhóm tình trạng, mỗi thẻ có dải các bước của đơn và bước hiện tại.
 * Người dùng thấy đơn của mình, quản lý (xem tất cả) thấy mọi đơn — lọc theo tab ở trên.
 */
export function PurchaseBoard(props: { orders: readonly PurchaseOrder[]; projects: readonly Project[]; pending: readonly PurchasePayment[]; onOpen: (id: string) => void; hideProject?: boolean | undefined; resetKey?: string | undefined }) {
  const projectById = useMemo(() => new Map(props.projects.map((project) => [project.id, project])), [props.projects]);
  const paysByOrder = useMemo(() => {
    const map = new Map<string, PurchasePayment[]>();
    for (const payment of props.pending) map.set(payment.orderId, [...(map.get(payment.orderId) ?? []), payment]);
    return map;
  }, [props.pending]);
  // Bấm tiêu đề một cột: mở riêng cột đó thành danh sách rộng (đủ cột thông tin, lướt tải thêm); bấm lại / "Bảng tình trạng" để quay về
  const [focus, setFocus] = useState<string | null>(null);
  const ordersOf = (column: (typeof COLUMNS)[number]) => props.orders.filter((order) => column.statuses.includes(order.status));
  const focused = COLUMNS.find((column) => column.key === focus) ?? null;
  if (focused) {
    const list = ordersOf(focused);
    return (
      <div className="po-board-focus">
        <div className="po-focus-head">
          <button type="button" className="button" onClick={() => setFocus(null)}><LayoutGrid className="ico" size={15} aria-hidden="true" /> Bảng tình trạng</button>
          <div className="po-focus-tabs" role="tablist" aria-label="Cột tình trạng">
            {COLUMNS.map((column) => (
              <button key={column.key} type="button" role="tab" aria-selected={column.key === focused.key} className={`po-focus-tab po-col-${column.key}${column.key === focused.key ? " is-on" : ""}`} onClick={() => setFocus(column.key)}>
                {titleOf(column, props.hideProject)} <span className="ab-count">{ordersOf(column).length}</span>
              </button>
            ))}
          </div>
        </div>
        <small className="muted">{hintOf(focused, props.hideProject)}</small>
        <PurchaseList orders={[...list]} projects={props.projects} pending={props.pending} onOpen={props.onOpen} hideProject={Boolean(props.hideProject)} resetKey={`${focused.key}|${props.resetKey ?? ""}`} />
      </div>
    );
  }
  return (
    <div className="ab-board po-board">
      {COLUMNS.map((column) => (
        <BoardColumn key={column.key} column={column} orders={ordersOf(column)} onFocus={() => setFocus(column.key)}
          projectById={projectById} paysByOrder={paysByOrder} onOpen={props.onOpen} hideProject={props.hideProject} resetKey={props.resetKey} />
      ))}
    </div>
  );
}

const titleOf = (column: (typeof COLUMNS)[number], hideProject?: boolean) => column.key === "approved" && hideProject ? "Đã duyệt" : column.title;
const hintOf = (column: (typeof COLUMNS)[number], hideProject?: boolean) => column.key === "approved" && hideProject ? "Sếp đã duyệt, chờ đặt hàng." : column.hint;

/** Một cột: tiêu đề ghi đủ tổng số đơn, thẻ hiện dần (30 thẻ, lướt tới cuối cột thì hiện thêm). */
function BoardColumn(props: { column: (typeof COLUMNS)[number]; orders: readonly PurchaseOrder[]; onFocus: () => void; projectById: ReadonlyMap<string, Project>; paysByOrder: ReadonlyMap<string, PurchasePayment[]>; onOpen: (id: string) => void; hideProject?: boolean | undefined; resetKey?: string | undefined }) {
  const { column } = props;
  const list = useIncremental(props.orders, { resetKey: props.resetKey });
  return (
    <div className={`ab-col po-col-${column.key}`}>
      <header>
        <button type="button" className="po-col-open" title="Mở cột này thành danh sách rộng" onClick={props.onFocus}><b>{titleOf(column, props.hideProject)}</b><Maximize2 size={13} aria-hidden="true" /></button>
        <span className="ab-count">{list.total}</span>
      </header>
      <small className="ab-hint muted">{hintOf(column, props.hideProject)}</small>
      <div className="ab-cards">
        {list.total ? list.visible.map((order) => {
          const project = order.projectId ? props.projectById.get(order.projectId) ?? null : null;
          const pays = props.paysByOrder.get(order.id) ?? [];
          return (
            <article key={order.id} className={`ab-card po-card${order.status === "rejected" ? " late" : ""}`} onClick={() => props.onOpen(order.id)}>
              <div className="ab-card-top">
                <span className="ab-type">{order.code}</span>
                {!props.hideProject && project && <span className="pill">{project.code}</span>}
                {order.poNo && <span className="pill ok">{order.poNo}</span>}
              </div>
              <b className="ab-title">{order.title || "—"}</b>
              <span className="ab-amount">{formatVnd(order.totalActual ?? order.totalEstimate)}</span>
              <OrderMiniPath order={order} payments={pays} />
              {pays.some((payment) => payment.status === "requested") && <small className="warn-text">Có khoản chi chờ duyệt</small>}
              {pays.some((payment) => payment.status === "approved") && <small className="warn-text">Có khoản chờ kế toán chi</small>}
              <small className="muted">{order.supplier ? `${order.supplier} · ` : ""}Người lập: {order.requesterName || "—"}</small>
              <div className="ab-actions">
                <button type="button" className="link-button" onClick={(event) => { event.stopPropagation(); props.onOpen(order.id); }}><ExternalLink size={13} aria-hidden="true" /> Mở đơn</button>
              </div>
            </article>
          );
        }) : <p className="ab-empty muted">Không có đơn.</p>}
        <MoreCards list={list} />
      </div>
    </div>
  );
}
