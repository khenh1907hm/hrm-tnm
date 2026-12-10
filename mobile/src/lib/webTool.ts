import { Linking, Platform } from "react-native";
import { webBase } from "./notifications";

/**
 * Mở một công cụ chỉ có trên web (vd Báo cáo bảo trì M&E ở trang Công cụ).
 * Bản app trên trình duyệt (tnm.com.vn/app) cùng tên miền, cùng phiên đăng nhập: chuyển trang ngay trong tab.
 * App cài trên máy: mở trình duyệt.
 */
export const MAINTENANCE_TOOL_PATH = "/cong-cu#bao-tri";
export function openWebTool(path: string) {
  if (Platform.OS === "web" && typeof window !== "undefined") { window.location.assign(path); return; }
  void Linking.openURL(`${webBase()}${path}`);
}
