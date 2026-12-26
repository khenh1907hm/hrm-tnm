import type { WorkRow } from "./reports";
import type { ProjectMember } from "./types";

/** Quy giờ ra ngày công theo giờ chuẩn mỗi ngày của dự án (vd 4 giờ = 0,5 công với chuẩn 8 giờ). */
export const toWorkdays = (hours: number, stdHours: number) => (stdHours > 0 ? hours / stdHours : 0);
/** "12,5": tối đa 2 số lẻ. */
export const formatWorkdays = (days: number) => (Math.round(days * 100) / 100).toLocaleString("vi-VN", { maximumFractionDigits: 2 });

export type PersonWorkdays = {
  employeeId: string; name: string; code: string; team: string;
  /** Trong tháng đang xem, tính đến ngày chọn. */ monthHours: number; monthOt: number;
  /** Từ đầu dự án đến ngày chọn. */ totalHours: number; totalOt: number;
  /** Phần của phiếu chưa duyệt nằm trong lũy kế (giờ thường + tăng ca). */ pendingHours: number;
};

/**
 * Công lũy kế từng người tính đến hết ngày asOf: phiếu đã gửi và đã duyệt (nháp, bị trả về không tính).
 * Người còn trong dự án mà chưa có công vẫn được liệt kê với số 0.
 */
export function cumulativeWorkdays(rows: readonly WorkRow[], members: readonly ProjectMember[], asOf: string): PersonWorkdays[] {
  const people = new Map<string, PersonWorkdays>();
  const entry = (employeeId: string, team: string) => {
    let item = people.get(employeeId);
    if (!item) {
      const mine = members.filter((member) => member.employeeId === employeeId);
      const member = mine.find((candidate) => candidate.joinedOn <= asOf && (!candidate.leftOn || candidate.leftOn >= asOf)) ?? mine[0];
      item = { employeeId, name: member?.displayName ?? employeeId, code: member?.employeeCode ?? "", team: member?.team ?? team, monthHours: 0, monthOt: 0, totalHours: 0, totalOt: 0, pendingHours: 0 };
      people.set(employeeId, item);
    }
    return item;
  };
  for (const member of members) if (member.joinedOn <= asOf && (!member.leftOn || member.leftOn >= asOf)) entry(member.employeeId, member.team);
  for (const row of rows) {
    if (row.workDate > asOf || (row.status !== "submitted" && row.status !== "approved")) continue;
    const item = entry(row.employeeId, row.team);
    item.totalHours += row.regularHours;
    item.totalOt += row.otHours;
    if (row.workDate.slice(0, 7) === asOf.slice(0, 7)) { item.monthHours += row.regularHours; item.monthOt += row.otHours; }
    if (row.status === "submitted") item.pendingHours += row.regularHours + row.otHours;
  }
  return [...people.values()].sort((a, b) => a.team.localeCompare(b.team, "vi") || a.name.localeCompare(b.name, "vi"));
}
