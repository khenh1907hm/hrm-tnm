import type { CertificateTypeRecord } from "../certificate-types/types";
import type { ParsedCertificate } from "../ocr/parseCertificateText";

const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, "d").toLowerCase().replace(/\s+/g, " ").trim();

/** Loại riêng "An toàn làm việc trên cao" (do Admin tạo, key ngẫu nhiên) tìm theo tên. */
export const findHeightSafetyType = (types: readonly Pick<CertificateTypeRecord, "key" | "name" | "archived">[]) =>
  types.find((type) => !type.archived && /an toan (lam viec )?tren cao/.test(plain(type.name)) && !/suc khoe/.test(plain(type.name))) ?? null;

/**
 * CERT-15: thẻ ATLĐ có lĩnh vực "Làm việc trên cao" thuộc loại riêng "An toàn làm việc trên cao" (nếu có loại đó),
 * không phải loại ATLĐ chung (đang đặt tên "An toàn trong công trình xây dựng"). Tên phân biệt chỉ còn "Nhóm N".
 */
export function resolveDetectedType(parsed: Pick<ParsedCertificate, "kind" | "title" | "safetyGroup">, types: readonly Pick<CertificateTypeRecord, "key" | "name" | "archived">[]): { kind: string | null; title: string | undefined } {
  const height = parsed.kind === "atld" && parsed.title && /lam viec tren cao/.test(plain(parsed.title)) ? findHeightSafetyType(types) : null;
  if (!height) return { kind: parsed.kind, title: parsed.title };
  return { kind: height.key, title: parsed.safetyGroup ? `Nhóm ${parsed.safetyGroup}` : undefined };
}
