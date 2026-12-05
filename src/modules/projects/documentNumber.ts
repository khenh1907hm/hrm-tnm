/**
 * Quy tắc đánh số bản vẽ / tài liệu dự án (000 Project Document Name Protocol.xlsx).
 *  - Bản vẽ:  Project Name / Project Code / Originator / Drawing Type / System / Sequential No.          vd MUFG/TNM/SD/AC/001
 *  - Tài liệu: Project Name / Project Code / Originator / Document Type / System / System Type / Seq. / Version
 *                                                                                                       vd MUFG/TNM/ITP-MAT/AC/CHI/001/REV.00
 * Phần để trống (Project Code chưa đặt, hệ thống không có System Type) thì bỏ, không để hai dấu "/" liền nhau.
 */

export type DocCategory = "drawing" | "document";
export const DOC_CATEGORY_LABELS: Record<DocCategory, string> = { drawing: "Drawing", document: "Document" };

export type CodeOption = { code: string; label: string };

/** Originator: đơn vị lập tài liệu. Có thể nhập mã khác (2–5 chữ in hoa). */
export const ORIGINATORS: readonly CodeOption[] = [
  { code: "MUFG", label: "MUFG" },
  { code: "OVC", label: "Obayashi" },
  { code: "TNM", label: "TNM" },
];

export const DRAWING_TYPES: readonly CodeOption[] = [
  { code: "PD", label: "Permission Drawing" },
  { code: "BD", label: "Basic Design Drawing" },
  { code: "DD", label: "Detail Design Drawing" },
  { code: "SD", label: "Shop Drawing" },
];

export const DOCUMENT_TYPES: readonly CodeOption[] = [
  { code: "BOQ", label: "Bill of Quantity" },
  { code: "CNT", label: "Contract" },
  { code: "DFL", label: "Defect List" },
  { code: "DCS", label: "Design Calculation Sheet" },
  { code: "DSR", label: "Design Report" },
  { code: "DSI", label: "Design Instruction" },
  { code: "HSP", label: "Health & Safety Plan" },
  { code: "ITP", label: "Inspection & Test Plan" },
  { code: "ITP-MAT", label: "Inspection & Test Plan – Material" },
  { code: "ITP-INS", label: "Inspection & Test Plan – Installation" },
  { code: "ITP-TC", label: "Inspection & Test Plan – T&C" },
  { code: "MOS", label: "Method Statement" },
  { code: "MOM", label: "Minutes of Meeting" },
  { code: "NCR", label: "Non Conformance Report" },
  { code: "WKS", label: "Work Sequence / Procedure" },
  { code: "WKP", label: "Work Permit" },
  { code: "RFI", label: "Request for Information" },
  { code: "SR", label: "Site Report" },
  { code: "VO", label: "Variation Order" },
  { code: "SSI", label: "Site Safety Patrol" },
  { code: "SIR", label: "Site Inspection Report" },
  { code: "MAR", label: "Material Approval" },
];

/** Hệ thống. General (GE), Auto (AUT) chỉ có trong bảng của tài liệu. */
export const SYSTEMS: readonly (CodeOption & { documentOnly?: boolean })[] = [
  { code: "AC", label: "ACMV" },
  { code: "PL", label: "Plumbing" },
  { code: "FF", label: "Fire Fighting" },
  { code: "CDA", label: "Compressed Air" },
  { code: "CNG", label: "Natural Gas" },
  { code: "LPG", label: "LPG" },
  { code: "COL", label: "Process Cooling" },
  { code: "ELC", label: "Electrical" },
  { code: "ST", label: "Steam System" },
  { code: "OT", label: "Others" },
  { code: "GE", label: "General", documentOnly: true },
  { code: "AUT", label: "Auto", documentOnly: true },
];

/** System Type theo từng hệ thống (chỉ tài liệu). Hệ thống không có trong bảng thì không có System Type. */
export const SYSTEM_TYPES: Readonly<Record<string, readonly CodeOption[]>> = {
  PL: [
    { code: "WSL", label: "Water Supply Work" }, { code: "SNF", label: "Sanitary Fixture" }, { code: "DRA", label: "Drainage Work" },
    { code: "SEP", label: "Septic Tank" }, { code: "PWWT", label: "Process WWT" }, { code: "KIT", label: "Kitchen Work" },
  ],
  AC: [
    { code: "CHI", label: "Chiller Work" }, { code: "PAC", label: "Packaged AC" }, { code: "REF", label: "Refrigerant" }, { code: "ACD", label: "AC Drain" },
    { code: "VEN", label: "Ventilation Fan" }, { code: "DUC", label: "Ducting Work" }, { code: "ACC", label: "AC Automatic Control" },
  ],
  FF: [{ code: "HYR", label: "Hydrant Work" }, { code: "SPR", label: "Sprinkler System" }, { code: "FOAM", label: "Foam System" }, { code: "FM200", label: "FM200" }],
  ELC: [
    { code: "MV", label: "MV System" }, { code: "SUB", label: "Substation" }, { code: "MFE", label: "Main Feeder" }, { code: "PMF", label: "Production Main Feeder" },
    { code: "PSL", label: "Power Supply" }, { code: "LTG", label: "Lighting System" }, { code: "SOS", label: "Socket System" }, { code: "LAN", label: "LAN System" },
    { code: "TEL", label: "Telephone System" }, { code: "CCTV", label: "CCTV System" }, { code: "FAS", label: "Fire Alarm System" }, { code: "PAS", label: "PA System" },
    { code: "SEC", label: "Security System" }, { code: "LPS", label: "Lightning Protection System" }, { code: "EAR", label: "Grounding" },
  ],
  ST: [{ code: "BOL", label: "Boiler" }, { code: "STP", label: "Steam Piping" }],
  CDA: [{ code: "COMP", label: "Compressor" }, { code: "COP", label: "Compressor Piping" }],
};

export const typesOf = (category: DocCategory) => category === "drawing" ? DRAWING_TYPES : DOCUMENT_TYPES;
export const systemsOf = (category: DocCategory) => SYSTEMS.filter((system) => category === "document" || !system.documentOnly);
export const systemTypesOf = (category: DocCategory, system: string): readonly CodeOption[] => category === "document" ? SYSTEM_TYPES[system] ?? [] : [];
export const labelOf = (options: readonly CodeOption[], code: string) => options.find((option) => option.code === code)?.label ?? code;

export type DocNumberParts = {
  category: DocCategory;
  /** Tên dự án viết tắt theo quy tắc (vd MUFG). */
  projectName: string;
  /** Mã dự án (để trống thì bỏ phần này). */
  projectCode: string;
  originator: string;
  type: string;
  system: string;
  /** Chỉ tài liệu; hệ thống không có System Type thì để trống. */
  systemType: string;
  seq: number;
  /** Chỉ tài liệu: REV.00, REV.01… */
  revision: number;
};

/** Chuẩn hóa một mã: chữ in hoa, bỏ khoảng trắng, chỉ giữ chữ, số, gạch ngang. */
export const cleanCode = (value: string) => value.normalize("NFKD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "D").toUpperCase().replace(/[^A-Z0-9-]/g, "");

export const seqText = (seq: number) => String(Math.max(0, Math.trunc(seq))).padStart(3, "0");
export const revText = (revision: number) => `REV.${String(Math.max(0, Math.trunc(revision))).padStart(2, "0")}`;

/** DOC-01: ghép số theo vị trí, bỏ phần trống. */
export function docNumber(parts: DocNumberParts): string {
  const head = [parts.projectName, parts.projectCode, parts.originator, parts.type, parts.system].map(cleanCode);
  const tail = parts.category === "document" ? [cleanCode(parts.systemType), seqText(parts.seq), revText(parts.revision)] : [seqText(parts.seq)];
  return [...head, ...tail].filter(Boolean).join("/");
}

/** Phần số không gồm số thứ tự và phiên bản: các tài liệu cùng "tiền tố" đánh số thứ tự chung. */
export const seriesKey = (parts: Omit<DocNumberParts, "seq" | "revision">) =>
  [parts.category, cleanCode(parts.projectName), cleanCode(parts.projectCode), cleanCode(parts.originator), cleanCode(parts.type), cleanCode(parts.system), parts.category === "document" ? cleanCode(parts.systemType) : ""].join("|");

/** DOC-02: số thứ tự kế tiếp của một loạt = lớn nhất đang có + 1 (các phiên bản của cùng tài liệu dùng chung số thứ tự). */
export function nextSeq(existing: readonly (Omit<DocNumberParts, "revision"> & { revision?: number })[], parts: Omit<DocNumberParts, "seq" | "revision">): number {
  const key = seriesKey(parts);
  return existing.filter((item) => seriesKey(item) === key).reduce((max, item) => Math.max(max, item.seq), 0) + 1;
}

/** DOC-03: kiểm tra trước khi lưu; trả mã lỗi đầu tiên hoặc null. */
export function docIssue(parts: DocNumberParts & { title: string }): string | null {
  if (!cleanCode(parts.projectName)) return "DOC_PROJECT_NAME_REQUIRED";
  if (!/^[A-Z0-9]{2,5}$/.test(cleanCode(parts.originator))) return "DOC_ORIGINATOR_INVALID";
  if (!typesOf(parts.category).some((option) => option.code === parts.type)) return "DOC_TYPE_INVALID";
  if (!systemsOf(parts.category).some((option) => option.code === parts.system)) return "DOC_SYSTEM_INVALID";
  const subtypes = systemTypesOf(parts.category, parts.system);
  if (parts.systemType && !subtypes.some((option) => option.code === parts.systemType)) return "DOC_SYSTEM_TYPE_INVALID";
  if (!Number.isInteger(parts.seq) || parts.seq < 1 || parts.seq > 999) return "DOC_SEQ_INVALID";
  if (parts.category === "document" && (!Number.isInteger(parts.revision) || parts.revision < 0 || parts.revision > 99)) return "DOC_REVISION_INVALID";
  if (parts.title.trim().length < 2) return "DOC_TITLE_REQUIRED";
  return null;
}

/** DOC-04: tên file tải về = số (dấu "/" đổi thành "_") + tiêu đề + đuôi file gốc. Bỏ ký tự Windows không cho dùng. */
export function docFileName(number: string, title: string, originalName: string): string {
  const dot = originalName.lastIndexOf(".");
  const ext = dot > 0 ? originalName.slice(dot).toLowerCase().replace(/[^.a-z0-9]/g, "") : "";
  const safe = (value: string) => value.replace(/[\\/:*?"<>|\u0000-\u001f]+/g, " ").replace(/\s+/g, " ").trim();
  const head = number.replace(/\//g, "_");
  const name = safe(title).slice(0, 120);
  return `${head}${name ? ` - ${name}` : ""}${ext}`;
}

export const DOC_ERRORS: Record<string, string> = {
  DOC_PROJECT_NAME_REQUIRED: "Chưa đặt Project Name (tên viết tắt dự án, vd MUFG) ở phần cài đặt đánh số.",
  DOC_ORIGINATOR_INVALID: "Originator phải là mã 2–5 chữ / số (vd TNM, OVC, MUFG).",
  DOC_TYPE_INVALID: "Chọn loại bản vẽ / tài liệu.",
  DOC_SYSTEM_INVALID: "Chọn hệ thống (System).",
  DOC_SYSTEM_TYPE_INVALID: "System Type không thuộc hệ thống đã chọn.",
  DOC_SEQ_INVALID: "Số thứ tự phải từ 1 đến 999.",
  DOC_REVISION_INVALID: "Phiên bản (REV) phải từ 0 đến 99.",
  DOC_TITLE_REQUIRED: "Nhập tên bản vẽ / tài liệu.",
  DOC_DUPLICATE: "Số này đã có trong danh mục của dự án.",
};
