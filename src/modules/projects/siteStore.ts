/**
 * Kho công trình (Cách 1: phiếu cấp phát ngày). Sáng kho cấp vật tư / dụng cụ cho từng nhóm của báo cáo ngày
 * (mỗi dòng công việc là một nhóm), nhóm trưởng ký trên máy của kho; cuối ngày thu hồi đồ phải trả.
 * Vật tư tiêu hao chỉ nhập số dư trả lại, đã dùng = cấp − trả. Báo cáo ngày cuối ngày có thêm phần kho.
 */
import type { DailyReport } from "./dailyReport";

/** Tiêu hao: dùng là hết (ốc vít, băng keo…). Thu hồi: cuối ngày phải trả (búa, máy khoan…). */
export type SiteItemKind = "consumable" | "returnable";
export const SITE_KIND_LABELS: Record<SiteItemKind, string> = { consumable: "Tiêu hao", returnable: "Thu hồi" };

/** Một món trong danh mục chung của công ty (mọi dự án dùng chung). */
export type SiteItem = { id: string; code: string; name: string; unit: string; kind: SiteItemKind; highValue: boolean; archived: boolean };
export type SiteItemInput = Omit<SiteItem, "id" | "archived"> & { id?: string | null; archived?: boolean };

/**
 * Kết quả thu hồi một dòng. pending: chưa trả; ok: trả đủ; missing: thiếu; damaged: trả nhưng hỏng;
 * kept: để lại công trình qua đêm (CHT cho phép). Vật tư tiêu hao chỉ có pending / ok (đã chốt số dư).
 */
export type SiteReturnResult = "pending" | "ok" | "missing" | "damaged" | "kept";
export const SITE_RESULT_LABELS: Record<SiteReturnResult, string> = { pending: "Chưa trả", ok: "Đủ", missing: "Thiếu", damaged: "Hỏng", kept: "Để lại công trình" };

export type SiteIssueLine = {
  id: string;
  itemId: string | null;
  name: string;
  unit: string;
  kind: SiteItemKind;
  /** Số cấp buổi sáng. */
  qty: number;
  /** Tiêu hao: số dư trả lại. Thu hồi: số trả về kho. */
  returned: number;
  result: SiteReturnResult;
  note: string;
  returnedByName: string;
  returnedAt: string | null;
};

/** Một phiếu cấp cho một nhóm trong một ngày. */
export type SiteIssue = {
  id: string;
  projectId: string;
  date: string;
  /** Số phiếu CP-<mã DA>-<yymmdd>-<stt>. */
  no: string;
  /** STT dòng công việc trong báo cáo ngày; null = nhóm thêm tay. */
  groupNo: number | null;
  task: string;
  leader: string;
  members: string[];
  /** Người ký nhận (mặc định nhóm trưởng). */
  receiver: string;
  /** Chữ ký (ảnh PNG dạng data URL). */
  signature: string;
  cancelled: boolean;
  createdByName: string;
  createdAt: string;
  lines: SiteIssueLine[];
};

export type SiteIssueLineInput = { itemId: string | null; name: string; unit: string; kind: SiteItemKind; qty: number };
export type SiteIssueInput = {
  date: string;
  groupNo: number | null;
  task: string;
  leader: string;
  members: string[];
  receiver: string;
  signature: string;
  lines: SiteIssueLineInput[];
};
export type SiteReturnInput = { result: SiteReturnResult; returned: number; note: string };

/** Một nhóm nhận đồ trong ngày: lấy từ dòng công việc của báo cáo ngày, hoặc kho thêm tay. */
export type SiteGroup = { key: string; groupNo: number | null; task: string; leader: string; members: string[] };

const norm = (text: string) => text.trim().toLocaleLowerCase("vi").replace(/\s+/g, " ");
const groupKey = (task: string, leader: string, members: readonly string[]) => [norm(task), norm(leader), ...members.map(norm)].join("|");

/** Nhóm trong ngày: mỗi dòng công việc của báo cáo ngày là một nhóm; cộng thêm nhóm đã có phiếu nhưng không nằm trong báo cáo (nhóm thêm tay). */
export function groupsOf(report: Pick<DailyReport, "tasks"> | null, issues: readonly SiteIssue[], extra: readonly SiteGroup[] = []): SiteGroup[] {
  const groups: SiteGroup[] = (report?.tasks ?? []).map((task) => ({ key: groupKey(task.task, task.leader, task.members), groupNo: task.no, task: task.task, leader: task.leader, members: [...task.members] }));
  const seen = new Set(groups.map((group) => group.key));
  for (const issue of issues) {
    if (issue.cancelled) continue;
    const key = groupKey(issue.task, issue.leader, issue.members);
    if (seen.has(key)) continue;
    seen.add(key);
    groups.push({ key, groupNo: null, task: issue.task, leader: issue.leader, members: [...issue.members] });
  }
  for (const group of extra) {
    const key = groupKey(group.task, group.leader, group.members);
    if (!seen.has(key)) { seen.add(key); groups.push({ ...group, key }); }
  }
  return groups;
}

/** Phiếu (còn hiệu lực) của một nhóm. */
export const issuesOfGroup = (group: SiteGroup, issues: readonly SiteIssue[]) =>
  issues.filter((issue) => !issue.cancelled && groupKey(issue.task, issue.leader, issue.members) === group.key);

/** Tên hiển thị của nhóm: "#2 Kéo dây MD · Đạt (Nhật, Trưởng)". */
export function groupLabel(group: Pick<SiteGroup, "groupNo" | "task" | "leader" | "members">): string {
  const people = group.leader ? `${group.leader}${group.members.length ? ` (${group.members.join(", ")})` : ""}` : group.members.join(", ");
  return `${group.groupNo ? `#${group.groupNo} ` : ""}${group.task || "Nhóm khác"}${people ? ` · ${people}` : ""}`;
}

/** Dòng chưa xong việc thu hồi: đồ thu hồi chưa trả, hoặc vật tư tiêu hao chưa chốt số dư. */
export const isOpen = (line: SiteIssueLine) => line.result === "pending";

/** SI-01: kiểm tra phiếu cấp trước khi lưu. Trả mã lỗi đầu tiên, null khi hợp lệ. */
export function issueProblem(input: SiteIssueInput): string | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.date)) return "SI_DATE_REQUIRED";
  if (!input.task.trim() && !input.leader.trim()) return "SI_GROUP_REQUIRED";
  if (!input.receiver.trim()) return "SI_RECEIVER_REQUIRED";
  if (!input.signature.startsWith("data:image/")) return "SI_SIGNATURE_REQUIRED";
  if (!input.lines.length) return "SI_LINES_REQUIRED";
  if (input.lines.some((line) => !line.name.trim() || !Number.isFinite(line.qty) || line.qty <= 0)) return "SI_BAD_LINE";
  return null;
}

/** SI-02: kiểm tra một lần thu hồi. */
export function returnProblem(line: Pick<SiteIssueLine, "kind" | "qty">, input: SiteReturnInput): string | null {
  if (!Number.isFinite(input.returned) || input.returned < 0 || input.returned > line.qty) return "SI_BAD_RETURN";
  if (line.kind === "consumable") return input.result === "ok" ? null : "SI_BAD_RETURN";
  if (input.result === "pending") return "SI_BAD_RETURN";
  if (input.result === "ok" && input.returned !== line.qty) return "SI_BAD_RETURN";
  if ((input.result === "missing" || input.result === "damaged") && input.note.trim().length < 3) return "SI_NOTE_REQUIRED";
  if (input.result === "missing" && input.returned >= line.qty) return "SI_BAD_RETURN";
  return null;
}

/** Gom dòng cấp mới: cùng món thì cộng số lượng, bỏ dòng số lượng 0. */
export function mergeLines(lines: readonly SiteIssueLineInput[]): SiteIssueLineInput[] {
  const out: SiteIssueLineInput[] = [];
  for (const line of lines) {
    if (!(line.qty > 0)) continue;
    const same = out.find((item) => (line.itemId && item.itemId === line.itemId) || (!line.itemId && !item.itemId && norm(item.name) === norm(line.name) && item.unit === line.unit));
    if (same) same.qty = round3(same.qty + line.qty);
    else out.push({ ...line, name: line.name.trim(), unit: line.unit.trim() });
  }
  return out;
}

const round3 = (value: number) => Math.round(value * 1000) / 1000;

/** Dòng "Cấp giống hôm qua": lấy các món của nhóm này ở ngày gần nhất trước đó (cùng tên công việc + nhóm trưởng). */
export function linesLikeBefore(group: SiteGroup, earlier: readonly SiteIssue[]): SiteIssueLineInput[] {
  const match = (issue: SiteIssue) => !issue.cancelled && norm(issue.task) === norm(group.task) && norm(issue.leader) === norm(group.leader);
  const lastDate = earlier.filter(match).map((issue) => issue.date).sort().pop();
  if (!lastDate) return [];
  return mergeLines(earlier.filter((issue) => match(issue) && issue.date === lastDate).flatMap((issue) =>
    issue.lines.map((line) => ({ itemId: line.itemId, name: line.name, unit: line.unit, kind: line.kind, qty: line.qty }))));
}

export type ConsumableUse = { name: string; unit: string; issued: number; returned: number; used: number; open: boolean; groups: string[] };
export type ToolStatus = { name: string; unit: string; group: string; qty: number; returned: number; result: SiteReturnResult; note: string };

/** Vật tư tiêu hao đã dùng trong ngày (gộp theo món): đã dùng = cấp − dư trả lại. open = còn phiếu chưa chốt số dư. */
export function consumablesUsed(issues: readonly SiteIssue[]): ConsumableUse[] {
  const rows = new Map<string, ConsumableUse>();
  for (const issue of issues) {
    if (issue.cancelled) continue;
    for (const line of issue.lines) {
      if (line.kind !== "consumable") continue;
      const key = `${norm(line.name)}|${line.unit}`;
      const row = rows.get(key) ?? { name: line.name, unit: line.unit, issued: 0, returned: 0, used: 0, open: false, groups: [] };
      row.issued = round3(row.issued + line.qty);
      row.returned = round3(row.returned + line.returned);
      row.used = round3(row.issued - row.returned);
      row.open = row.open || line.result === "pending";
      const label = issue.task || issue.leader;
      if (label && !row.groups.includes(label)) row.groups.push(label);
      rows.set(key, row);
    }
  }
  return [...rows.values()].sort((a, b) => a.name.localeCompare(b.name, "vi"));
}

/** Dụng cụ thu hồi trong ngày, từng dòng theo nhóm; chưa trả / thiếu / hỏng xếp trước. */
export function toolsOf(issues: readonly SiteIssue[]): ToolStatus[] {
  const order: Record<SiteReturnResult, number> = { pending: 0, missing: 1, damaged: 2, kept: 3, ok: 4 };
  return issues.filter((issue) => !issue.cancelled).flatMap((issue) => issue.lines.filter((line) => line.kind === "returnable").map((line) => ({
    name: line.name, unit: line.unit, group: groupLabel(issue), qty: line.qty, returned: line.returned, result: line.result, note: line.note,
  }))).sort((a, b) => order[a.result] - order[b.result] || a.name.localeCompare(b.name, "vi"));
}

/** Dụng cụ cần báo chỉ huy trưởng: chưa trả, thiếu hoặc hỏng. */
export const toolsToFlag = (issues: readonly SiteIssue[]) => toolsOf(issues).filter((tool) => tool.result === "pending" || tool.result === "missing" || tool.result === "damaged");

/** Phần kho gửi kèm file Excel báo cáo ngày (fill_report.py vẽ sheet "Kho công trình"). */
export type WarehouseSection = {
  issues: number;
  consumables: ConsumableUse[];
  tools: (ToolStatus & { resultLabel: string; flag: boolean })[];
  signers: WarehouseSlip[];
};

/** Một phiếu cấp trong báo cáo cuối ngày (phần trên của sheet Kho công trình). */
export type WarehouseSlip = {
  no: string;
  group: string;
  groupNo: number | null;
  task: string;
  leader: string;
  receiver: string;
  /** Giờ lập phiếu (HH:MM, giờ Việt Nam). */
  time: string;
  items: number;
  /** Tình trạng thu hồi: "Đã thu đủ", "Chưa thu hồi 1", "Thiếu / hỏng 1"… */
  status: string;
  /** true khi còn món chưa trả hoặc thiếu / hỏng: tô đỏ. */
  flag: boolean;
  signature: string;
};

function slipStatus(issue: SiteIssue): { status: string; flag: boolean } {
  const tools = issue.lines.filter((line) => line.kind === "returnable");
  const bad = tools.filter((line) => line.result === "missing" || line.result === "damaged").length;
  const out = tools.filter((line) => line.result === "pending").length;
  const open = issue.lines.filter((line) => line.kind === "consumable" && line.result === "pending").length;
  const parts = [bad ? `Thiếu / hỏng ${bad}` : "", out ? `Chưa thu hồi ${out}` : "", open ? `Chưa chốt số dư ${open}` : ""].filter(Boolean);
  return { status: parts.length ? parts.join(" · ") : "Đã thu đủ", flag: bad + out > 0 };
}

function timeVN(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const minutes = (date.getUTCHours() * 60 + date.getUTCMinutes() + 7 * 60) % (24 * 60);
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function warehouseSection(issues: readonly SiteIssue[]): WarehouseSection {
  const live = issues.filter((issue) => !issue.cancelled);
  return {
    issues: live.length,
    consumables: consumablesUsed(live),
    tools: toolsOf(live).map((tool) => ({ ...tool, resultLabel: SITE_RESULT_LABELS[tool.result], flag: tool.result === "pending" || tool.result === "missing" || tool.result === "damaged" })),
    signers: live.map((issue): WarehouseSlip => ({
      no: issue.no, group: groupLabel(issue), groupNo: issue.groupNo, task: issue.task, leader: issue.leader, receiver: issue.receiver,
      time: timeVN(issue.createdAt), items: issue.lines.length, ...slipStatus(issue), signature: issue.signature,
    })),
  };
}

/** Đọc danh mục dán từ Excel: mỗi dòng "Mã<TAB>Tên<TAB>ĐVT<TAB>Loại" (Loại: Tiêu hao / Thu hồi, có thể kèm "giá trị cao"). */
export function parseCatalog(text: string): { items: SiteItemInput[]; skipped: number } {
  const items: SiteItemInput[] = [];
  let skipped = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (!raw.trim()) continue;
    const cells = raw.split("\t").map((cell) => cell.trim());
    const [code = "", name = "", unit = "", kindText = ""] = cells.length >= 4 ? cells : ["", ...cells];
    const kindNorm = norm(kindText);
    const kind: SiteItemKind | null = /thu\s*h[oồ]i|return|d[uụ]ng\s*c[uụ]|thi[eế]t\s*b[iị]/.test(kindNorm) ? "returnable" : /ti[eê]u\s*hao|consum|v[aậ]t\s*t[uư]/.test(kindNorm) ? "consumable" : null;
    if (name.length < 2 || !kind || /^t[eê]n/i.test(name)) { skipped += 1; continue; }
    items.push({ code, name, unit, kind, highValue: /gi[aá]\s*tr[iị]\s*cao|high/.test(kindNorm) });
  }
  return { items, skipped };
}

/** Danh mục mẫu cho chế độ demo. */
export const DEMO_SITE_ITEMS: readonly SiteItem[] = [
  { id: "si-1", code: "VT-VIT-01", name: "Vít bắn tôn", unit: "con", kind: "consumable", highValue: false, archived: false },
  { id: "si-2", code: "VT-BK-01", name: "Băng keo điện", unit: "cuộn", kind: "consumable", highValue: false, archived: false },
  { id: "si-3", code: "VT-DR-01", name: "Dây rút nhựa", unit: "sợi", kind: "consumable", highValue: false, archived: false },
  { id: "si-4", code: "VT-CAP-01", name: "Cáp điện CXV 3x2.5", unit: "m", kind: "consumable", highValue: false, archived: false },
  { id: "si-5", code: "DC-BUA-01", name: "Búa", unit: "cái", kind: "returnable", highValue: false, archived: false },
  { id: "si-6", code: "DC-KHOAN-01", name: "Máy khoan pin", unit: "cái", kind: "returnable", highValue: true, archived: false },
  { id: "si-7", code: "DC-THANG-01", name: "Thang chữ A 2m", unit: "cái", kind: "returnable", highValue: false, archived: false },
  { id: "si-8", code: "DC-CAT-01", name: "Máy cắt cầm tay", unit: "cái", kind: "returnable", highValue: true, archived: false },
  { id: "si-9", code: "DC-DO-01", name: "Đồng hồ đo cách điện", unit: "cái", kind: "returnable", highValue: true, archived: false },
];
