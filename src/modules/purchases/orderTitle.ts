/**
 * Tên mặc định của đơn hàng nháp dự án: POD-<mã dự án>-<mã vật tư (mã ngân sách)>-<lần mua>, vd POD-Pr2026-147-182-01.
 * Lần mua = số đơn đã có của cùng dự án và cùng mã vật tư + 1 (đơn đang soạn không tính).
 */
export function nextPurchaseRound(orders: readonly { id: string; projectId: string | null; budgetCode: string | null }[], projectId: string, budgetCode: string, excludeId?: string): number {
  return orders.filter((order) => order.projectId === projectId && order.budgetCode === budgetCode && order.id !== excludeId).length + 1;
}

export const orderTitle = (projectCode: string, budgetCode: string, round: number): string => `POD-${projectCode.trim()}-${budgetCode.trim()}-${String(round).padStart(2, "0")}`;
