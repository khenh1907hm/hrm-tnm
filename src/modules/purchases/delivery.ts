import { TNM_COMPANY } from "../company/tnm";

/**
 * Ô "Giao tới" của đơn hàng: Văn phòng (địa chỉ công ty), Dự án (địa chỉ công trình nhập khi tạo dự án) hoặc Khác (gõ tay).
 * Lưu đúng địa chỉ sẽ in trên phiếu trong delivery_address (không tiền tố); loại được đọc lại bằng cách so với
 * địa chỉ văn phòng / địa chỉ công trình. Đơn cũ còn tiền tố "Văn phòng: …" / "Dự án <mã>: …" vẫn đọc được và in bỏ tiền tố.
 */
export type DeliveryKind = "office" | "project" | "other";
export const DELIVERY_LABELS: Record<DeliveryKind, string> = { office: "Văn phòng", project: "Dự án", other: "Khác" };
export const OFFICE_ADDRESS: string = TNM_COMPANY.deliveryAddress;

type ProjectPlace = { code?: string; address?: string; site?: string };

const LEGACY_OFFICE = /^Văn phòng(?::\s*|$)/;
const LEGACY_PROJECT = /^Dự án(?:\s+[^:]+)?(?::\s*|$)/;
const isLink = (text: string) => /^https?:\/\//i.test(text.trim());
const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

/** Địa chỉ công trình của dự án: ô Địa chỉ; dự án cũ chưa nhập thì lấy Địa điểm nếu đó không phải link bản đồ. */
export function projectAddress(project: ProjectPlace | null | undefined): string {
  if (!project) return "";
  const address = project.address?.trim() ?? "";
  if (address) return address;
  const site = project.site?.trim() ?? "";
  return site && !isLink(site) ? site : "";
}

export function deliveryKindOf(address: string, project: ProjectPlace | null = null, fallback: DeliveryKind = "office"): DeliveryKind {
  const text = address.trim();
  if (!text) return fallback;
  if (same(text, OFFICE_ADDRESS) || LEGACY_OFFICE.test(text)) return "office";
  const site = projectAddress(project);
  if ((site && same(text, site)) || LEGACY_PROJECT.test(text)) return "project";
  return "other";
}

/** Địa chỉ giao theo loại; "Khác" giữ nguyên chữ người dùng gõ (địa chỉ tự điền của hai loại kia thì bỏ trống để gõ mới). */
export function deliveryAddressFor(kind: DeliveryKind, project: ProjectPlace | null, typed = ""): string {
  if (kind === "office") return OFFICE_ADDRESS;
  if (kind === "project") return projectAddress(project);
  return deliveryKindOf(typed, project) === "other" ? typed : "";
}

/** Chữ in ra phiếu / hiện trên đơn: đúng địa chỉ (bỏ tiền tố của đơn cũ, văn phòng cũ in địa chỉ văn phòng). */
export function deliveryText(address: string): string {
  const text = address.trim();
  if (LEGACY_OFFICE.test(text)) return OFFICE_ADDRESS;
  if (LEGACY_PROJECT.test(text)) return text.replace(LEGACY_PROJECT, "").trim();
  return text;
}
