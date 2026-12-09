import { useEffect, useState } from "react";
import { supabase } from "./supabase";

/** Chức năng / báo cáo của người đăng nhập theo chức danh (Admin chỉnh ở web: Quy trình duyệt → Màn hình điện thoại theo chức danh). */
export type FeatureKey = "daily" | "monthly" | "inspection" | "tool_check" | "docs" | "receive" | "stock" | "pay"
  | "rep_purchase" | "rep_payment" | "rep_stock" | "rep_project" | "rep_people";
export type MyFeatures = { positions: string[]; features: FeatureKey[] };

/** Không đọc được (mất mạng) thì giữ các mục công trường như trước. */
const FALLBACK: MyFeatures = { positions: [], features: ["daily", "monthly", "inspection", "tool_check"] };

export const POSITION_LABEL: Record<string, string> = {
  leader: "Sếp (Giám đốc)", technical: "Trưởng phòng Kỹ thuật", accounting: "Kế toán", intake: "Kiểm soát đầu vào", sales: "Kinh doanh", warehouse: "Kho", hr: "Nhân sự", commander: "Chỉ huy trưởng",
};
export const positionsText = (positions: readonly string[]) => positions.map((key) => POSITION_LABEL[key] ?? key).join(" + ");

export async function loadFeatures(): Promise<MyFeatures> {
  const { data, error } = await supabase.rpc("my_mobile_features");
  if (error || !data) return FALLBACK;
  const value = data as Partial<MyFeatures>;
  return { positions: value.positions ?? [], features: value.features ?? [] };
}

/** null = đang tải. Tải lại mỗi khi `active` đổi thành true (mở bảng Tạo mới). */
export function useFeatures(active = true): MyFeatures | null {
  const [value, setValue] = useState<MyFeatures | null>(null);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    void loadFeatures().catch(() => FALLBACK).then((next) => { if (alive) setValue(next); });
    return () => { alive = false; };
  }, [active]);
  return value;
}

/** Một khối báo cáo: các ô số theo quyền của người xem. */
export type ReportTile = { label: string; value: number; tone?: "bad" | "warn"; money?: boolean };
export type ReportBlock = { key: string; title: string; tiles: ReportTile[] };
export async function loadRoleReport(): Promise<ReportBlock[]> {
  const { data, error } = await supabase.rpc("my_role_report");
  if (error) throw new Error(error.message);
  return (data ?? []) as ReportBlock[];
}
