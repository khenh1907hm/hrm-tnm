/**
 * Import cover lên dự án ĐÃ CÓ (PRC-85): so cover mới với dữ liệu đang lưu để cho xem trước phần đổi, và chọn lần được ghi vào.
 * Chỉ tính toán, không ghi gì (phần ghi: updateFromCover ở src/app/_components/projects/coverCreate.ts).
 */
import { formatVnd } from "../projects/cost";
import type { Project } from "../projects/types";
import type { BudgetSheet } from "../purchases/budget";
import type { ContractDraft, ProjectContract } from "../purchases/contract";
import type { CoverImport } from "./coverImport";

/** Thông tin tóm tắt lưu cùng mỗi bản cover trong kho của dự án. */
export type CoverInfo = { quoteNo: string; quoteDate: string | null; customerName: string; value: number; plannedStart: string | null; plannedEnd: string | null; budgetTotal: number | null; budgetCodes: number };
export function coverInfo(cover: CoverImport): CoverInfo {
  return {
    quoteNo: cover.contract.quoteNo ?? "", quoteDate: cover.contract.quoteDate ?? null, customerName: cover.project.customerName, value: cover.contract.confirmedValue ?? 0,
    plannedStart: cover.project.plannedStart, plannedEnd: cover.project.plannedEnd,
    budgetTotal: cover.budget ? totalOf(cover.budget.lines) : null, budgetCodes: cover.budget?.lines.length ?? 0,
  };
}

export type CoverChange = { label: string; from: string; to: string };
/** Ghi vào đâu: lần còn sửa được (edit), lập lần mới (new), hay đang ký nên chưa ghi được (locked). */
export type CoverTarget<T> = { mode: "edit"; item: T } | { mode: "new"; item: T | null } | { mode: "locked"; item: T };
export type CoverPlan = {
  project: { patch: Partial<Pick<Project, "name" | "customerName" | "plannedStart" | "plannedEnd">>; changes: CoverChange[] };
  contract: { target: CoverTarget<ProjectContract>; patch: Partial<ContractDraft>; changes: CoverChange[] };
  budget: { target: CoverTarget<BudgetSheet>; changes: CoverChange[] };
};

const totalOf = (lines: readonly { budget: number }[]) => lines.reduce((sum, line) => sum + line.budget, 0);

/** Mỗi loại phiếu chỉ có một lần đang mở; danh sách không cần sắp trước. */
export function coverTarget<T extends { status: ProjectContract["status"]; revision: number }>(list: readonly T[]): CoverTarget<T> {
  const newest = [...list].sort((a, b) => b.revision - a.revision)[0];
  if (!newest) return { mode: "new", item: null };
  if (newest.status === "draft" || newest.status === "rejected") return { mode: "edit", item: newest };
  return { mode: newest.status === "submitted" ? "locked" : "new", item: newest };
}

const CONTRACT_LABELS: Partial<Record<keyof ContractDraft, string>> = {
  description: "Miêu tả công việc", quoteNo: "Báo giá số", quoteDate: "Ngày báo giá", quoteValue: "Giá trị báo giá", confirmedValue: "Giá trị xác nhận", paymentTerms: "Điều khoản thanh toán",
  customerName: "Tên khách hàng", ownerName: "Chủ đầu tư", startOn: "Ngày bắt đầu", endOn: "Ngày hoàn thành",
};
const PROJECT_LABELS = { name: "Tên dự án", customerName: "Khách hàng", plannedStart: "Ngày bắt đầu (dự kiến)", plannedEnd: "Ngày kết thúc (dự kiến)" } as const;

const show = (value: unknown) => typeof value === "number" ? formatVnd(value) : typeof value === "string" ? value.replace(/^(\d{4})-(\d\d)-(\d\d)$/, "$3/$2/$1") : "";
/** Chỉ lấy ô cover có ghi và khác dữ liệu đang lưu: ô cover để trống không xóa phần đã nhập tay. */
function diff<T extends object>(from: Partial<T>, to: Partial<T>, labels: Partial<Record<keyof T, string>>) {
  const patch: Partial<T> = {}, changes: CoverChange[] = [];
  for (const key of Object.keys(labels) as (keyof T)[]) {
    const value = to[key];
    if (!value || value === from[key]) continue;
    patch[key] = value;
    changes.push({ label: labels[key]!, from: show(from[key]), to: show(value) });
  }
  return { patch, changes };
}

export function planCoverUpdate(cover: CoverImport, current: { project: Project; contracts: readonly ProjectContract[]; sheets: readonly BudgetSheet[] }): CoverPlan {
  const contract = coverTarget(current.contracts), sheet = coverTarget(current.sheets);
  const budget = cover.budget, old = sheet.item;
  const changes: CoverChange[] = [];
  if (budget) {
    const money = (label: string, from: number | undefined, to: number) => { if (from !== to) changes.push({ label, from: from === undefined ? "" : formatVnd(from), to: formatVnd(to) }); };
    money("Tổng ngân sách", old ? totalOf(old.lines) : undefined, totalOf(budget.lines));
    const before = new Map(old?.lines.map((line) => [line.code, line]));
    for (const line of budget.lines) {
      const was = before.get(line.code);
      before.delete(line.code);
      money(`Mã ${line.code}`, was?.budget, line.budget);
      if (was && was.budget === line.budget && (was.nett !== line.nett || was.supplier !== line.supplier || was.contingency !== line.contingency || was.remark !== line.remark)) changes.push({ label: `Mã ${line.code}`, from: "", to: "đổi giá gốc, NCC, dự phòng hoặc ghi chú" });
    }
    for (const line of before.values()) changes.push({ label: `Mã ${line.code}`, from: formatVnd(line.budget), to: "bỏ (cover không có mã này)" });
    if (old && old.exchangeRate !== budget.exchangeRate) changes.push({ label: "Tỷ giá", from: old.exchangeRate.toLocaleString("vi-VN"), to: budget.exchangeRate.toLocaleString("vi-VN") });
  }
  return {
    project: diff<Pick<Project, "name" | "customerName" | "plannedStart" | "plannedEnd">>(current.project, { ...cover.project } as Partial<Project>, PROJECT_LABELS),
    contract: { target: contract, ...diff<ContractDraft>(contract.item ?? {}, cover.contract, CONTRACT_LABELS) },
    budget: { target: sheet, changes },
  };
}

/** Cùng một tệp đính kèm nhiều lần (trùng tên và dung lượng) thì khi xuất PDF chỉ gộp một lần. */
export function withoutRepeats<T extends { fileName: string; sizeBytes: number }>(items: readonly T[]): T[] {
  const seen = new Set<string>();
  return items.filter((item) => { const key = `${item.sizeBytes}|${item.fileName}`; if (seen.has(key)) return false; seen.add(key); return true; });
}
