/**
 * Tên mặc định của đơn hàng nháp dự án: POD-<mã dự án>-<mã vật tư (mã ngân sách)>-<lần mua>, vd POD-Pr2026-147-182-01.
 * Lần mua = số đơn đã có của cùng dự án và cùng mã vật tư + 1 (đơn đang soạn không tính).
 */
export function nextPurchaseRound(orders: readonly { id: string; projectId: string | null; budgetCode: string | null }[], projectId: string, budgetCode: string, excludeId?: string): number {
  return orders.filter((order) => order.projectId === projectId && order.budgetCode === budgetCode && order.id !== excludeId).length + 1;
}

export const orderTitle = (projectCode: string, budgetCode: string, round: number): string => `POD-${projectCode.trim()}-${budgetCode.trim()}-${String(round).padStart(2, "0")}`;

/**
 * Tên POD của một đơn dự án đã có: giữ tên nếu đã đúng dạng POD-…, chưa thì tính theo mã dự án, mã vật tư và thứ tự lập.
 * Đơn chưa chọn mã vật tư → null (chưa đặt tên POD được).
 */
export function podNameOf(order: { id: string; projectId: string | null; budgetCode: string | null; title: string; createdAt: string }, projectCode: string,
  orders: readonly { id: string; projectId: string | null; budgetCode: string | null; createdAt: string }[]): string | null {
  if (/^POD-/i.test(order.title.trim())) return order.title.trim();
  if (!order.projectId || !order.budgetCode || !projectCode.trim()) return null;
  const earlier = orders.filter((item) => item.projectId === order.projectId && item.budgetCode === order.budgetCode && item.id !== order.id
    && (item.createdAt < order.createdAt || (item.createdAt === order.createdAt && item.id < order.id)));
  return orderTitle(projectCode, order.budgetCode, earlier.length + 1);
}
