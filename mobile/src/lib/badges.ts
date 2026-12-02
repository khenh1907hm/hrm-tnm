import { useSyncExternalStore } from "react";

/** Số việc đang chờ trên thanh menu (Mua hàng, Duyệt); cập nhật mỗi khi danh sách tương ứng được tải. */
export type BadgeKey = "orders" | "approve";
let counts: Record<BadgeKey, number> = { orders: 0, approve: 0 };
const listeners = new Set<() => void>();
export function setBadge(key: BadgeKey, value: number) {
  if (counts[key] === value) return;
  counts = { ...counts, [key]: value };
  listeners.forEach((listener) => listener());
}
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };
const snapshot = () => counts;
export const useBadges = () => useSyncExternalStore(subscribe, snapshot, snapshot);
