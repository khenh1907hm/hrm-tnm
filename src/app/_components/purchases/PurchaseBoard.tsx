"use client";
import { useMemo } from "react";
import { ExternalLink } from "lucide-react";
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
  return (
    <div className="ab-board po-board">
      {COLUMNS.map((column) => (
        <BoardColumn key={column.key} column={column} orders={props.orders.filter((order) => column.statuses.includes(order.status))}
          projectById={projectById} paysByOrder={paysByOrder} onOpen={props.onOpen} hideProject={props.hideProject} resetKey={props.resetKey} />
      ))}
    </div>
  );
}

/** Một cột: tiêu đề ghi đủ tổng số đơn, thẻ hiện dần (30 thẻ, lướt tới cuối cột thì hiện thêm). */
function BoardColumn(props: { column: (typeof COLUMNS)[number]; orders: readonly PurchaseOrder[]; projectById: ReadonlyMap<string, Project>; paysByOrder: ReadonlyMap<string, PurchasePayment[]>; onOpen: (id: string) => void; hideProject?: boolean | undefined; resetKey?: string | undefined }) {
  const { column } = props;
  const list = useIncremental(props.orders, { resetKey: props.resetKey });
  return (
    <div className={`ab-col po-col-${column.key}`}>
      <header><b>{column.key === "approved" && props.hideProject ? "Đã duyệt" : column.title}</b><span className="ab-count">{list.total}</span></header>
      <small className="ab-hint muted">{column.key === "approved" && props.hideProject ? "Sếp đã duyệt, chờ đặt hàng." : column.hint}</small>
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
