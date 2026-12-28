import { monthNo } from "./monthlyReport";

/**
 * Folder báo cáo tháng (như "20261029 - Mega - Bao cao an toan & chat luong T11"): mỗi phần của Báo cáo họp tháng là một file.
 * Nhận biết file nào trong folder cũ dùng cho phần nào (theo tên file) và đặt tên file thống nhất. Không có thao tác xóa hay sửa file cũ.
 */
export type FolderKind = "deck" | "manpower" | "equipment" | "tools" | "battery" | "training" | "inspection" | "iwp" | "schedule";
export const FOLDER_KINDS: readonly { key: FolderKind; section: string; label: string }[] = [
  { key: "deck", section: "I–VI", label: "Báo cáo họp tháng (PowerPoint)" },
  { key: "manpower", section: "III", label: "Manpower Chart" },
  { key: "equipment", section: "IV.1–2", label: "Xe nâng, giàn giáo" },
  { key: "tools", section: "IV.3–4", label: "Tool check, đo thiết bị điện" },
  { key: "battery", section: "IV.5", label: "Tỷ lệ thiết bị cầm tay pin" },
  { key: "training", section: "IV.6", label: "Báo cáo huấn luyện (BC-04-F07)" },
  { key: "inspection", section: "IV.7", label: "Ban Giám Đốc kiểm tra công trình" },
  { key: "schedule", section: "V", label: "Tiến độ nhà thầu chính (tham khảo)" },
  { key: "iwp", section: "VI", label: "Biện pháp IWP" },
];
export const kindOf = (key: FolderKind) => FOLDER_KINDS.find((item) => item.key === key)!;

const plain = (value: string) => value.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase().replace(/[_\-.\s]+/g, " ");
/** Thứ tự quan trọng: "Month Schedule & Manpower" của nhà thầu chính là tiến độ, không phải Manpower Chart. */
const RULES: readonly [FolderKind, RegExp][] = [
  ["training", /bc 04 f07|huan luyen|training|bao cao huong dan/],
  ["deck", /hop thang|safety committee/],
  ["schedule", /schedule|tien do/],
  ["manpower", /manpower|ke hoach nhan (su|luc)/],
  ["battery", /(ty le|thong ke).*\bpin\b|\bpin\b.*(ty le|thong ke|81)|battery/],
  ["equipment", /scis+or? ?lift|scaf+old|scafoding|gian giao|xe nang/],
  ["inspection", /ban giam doc|\bbgd\b|qhse|kiem tra cong tr(inh|uong)/],
  ["tools", /tool ?(check|&)|bh 06 f02|bao cao (tb|thiet bi)|dung cu|do thiet bi/],
  ["iwp", /\biwp\b|bien phap/],
];
const EXTENSIONS = new Set(["xlsx", "xlsm", "xls", "pptx", "ppt", "docx", "doc", "pdf"]);
const extensionOf = (name: string) => /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";

export function classifyFile(name: string): FolderKind | null {
  if (name.startsWith("~$") || !EXTENSIONS.has(extensionOf(name))) return null;
  const text = plain(name);
  return RULES.find(([, rule]) => rule.test(text))?.[0] ?? null;
}

export type FolderFile = { path: string; name: string; size: number; modified: number };
export type ScannedFile = FolderFile & { kind: FolderKind | null; picked: boolean };

/** Xếp file theo phần báo cáo; mỗi phần chọn sẵn một file sửa được (Excel, PowerPoint, Word) mới nhất, không có thì lấy PDF mới nhất. */
export function scanFolder(files: readonly FolderFile[]): ScannedFile[] {
  const order = (kind: FolderKind | null) => (kind ? FOLDER_KINDS.findIndex((item) => item.key === kind) : FOLDER_KINDS.length);
  const rows = files.filter((file) => !file.name.startsWith("~$")).map((file) => ({ ...file, kind: classifyFile(file.name), picked: false }));
  for (const { key } of FOLDER_KINDS) {
    const same = rows.filter((row) => row.kind === key);
    const best = same.sort((a, b) => Number(extensionOf(a.name) === "pdf") - Number(extensionOf(b.name) === "pdf") || b.modified - a.modified || b.name.localeCompare(a.name))[0];
    if (best) best.picked = true;
  }
  return rows.sort((a, b) => order(a.kind) - order(b.kind) || a.path.localeCompare(b.path));
}

const safe = (value: string) => value.replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim();
/** Tên file mẫu lấy từ folder cũ: "IV.5 - Tỷ lệ thiết bị cầm tay pin.xlsx"; trùng tên thì thêm (2), (3)… */
export function templateNames(files: readonly { name: string; kind: FolderKind | null }[]): string[] {
  const used = new Set<string>();
  return files.map(({ name, kind }) => {
    const ext = extensionOf(name);
    const base = safe(kind ? `${kindOf(kind).section} - ${kindOf(kind).label.replace(/ \((PowerPoint|BC-04-F07|tham khảo)\)$/, "")}` : name.replace(/\.[^.]+$/, ""));
    let out = `${base}.${ext}`;
    for (let index = 2; used.has(out.toLowerCase()); index += 1) out = `${base} (${index}).${ext}`;
    used.add(out.toLowerCase());
    return out;
  });
}

/** Tên file của tháng như folder mẫu: "20261201 - Mega - Manpower Chart (T 12).xlsx". */
export const monthFileName = (month: string, projectCode: string, label: string, ext: string) => `${safe(`${month.replace("-", "")}01 - ${projectCode} - ${label} (T ${monthNo(month)})`)}.${ext}`;
/**
 * Tên folder báo cáo của tháng: "Month Report T12 - Mega" (tên quá dài thì cắt; Windows không nhận dấu chấm cuối tên).
 * withYear: "Month Report T12-2027 - Mega", chỉ dùng khi tên thường đã là của năm khác.
 */
export function monthFolderName(month: string, project: { code: string; name: string }, withYear = false): string {
  const label = `Month Report T${month.slice(5, 7)}${withYear ? `-${month.slice(0, 4)}` : ""}`;
  return safe([label, project.code.trim() || project.name.trim()].filter(Boolean).join(" - ")).slice(0, 100).replace(/[. ]+$/, "");
}
/**
 * Chọn sẵn file ở folder cha để chép vào folder của tháng: chỉ khi chắc là của tháng đó (ngày bên trong, hoặc tên có "(T 12)").
 * Không ghi tháng hoặc của tháng khác thì để người dùng tự chọn, không mang số liệu tháng này sang tháng khác.
 */
export function fitsMonth(file: { name: string; month: string }, month: string): boolean {
  if (file.month) return file.month === month;
  const hint = /\(\s*T\s*(\d{1,2})\s*\)/i.exec(file.name)?.[1];
  return hint !== undefined && Number(hint) === Number(month.slice(5));
}
/** Người dùng chọn nhầm chính folder của một tháng thay vì folder cha. */
export const isMonthFolder = (name: string) => /^Month Report T\d{1,2}(-\d{4})?( - |$)/i.test(name.trim());
