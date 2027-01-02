import { matchByName, type OrgChart } from "./orgChart";
import { MEMBER_ROLE_LABELS, type ProjectMember } from "./types";

/** Một người ở Nhân sự → Danh sách: thành viên dự án, người trên sơ đồ tổ chức, hoặc cả hai. */
export type ProjectPerson = {
  key: string;
  /** null: ô trên sơ đồ chỉ gõ tên, chưa gắn hồ sơ nhân sự. */
  employeeId: string | null;
  code: string;
  name: string;
  /** Chức vụ trên sơ đồ; không có trên sơ đồ thì vai trò trong dự án. */
  title: string;
  phone: string;
  email: string;
  onChart: boolean;
  member: ProjectMember | null;
};

const isIn = (member: ProjectMember, today: string) => !member.leftOn || member.leftOn >= today;
export const isPersonIn = (person: ProjectPerson, today: string) => !person.member || isIn(person.member, today);

/**
 * Gộp thành viên dự án với người trên sơ đồ tổ chức, mỗi người một dòng (chỉ để xem: không thêm ai vào thành viên dự án).
 * Trùng theo hồ sơ nhân sự; ô chỉ có tên thì theo tên, trùng tên nhiều người thì để riêng.
 */
export function projectPeople(members: readonly ProjectMember[], chart: OrgChart | null, today: string): ProjectPerson[] {
  const people = new Map<string, ProjectPerson>();
  for (const member of members) {
    const old = people.get(member.employeeId)?.member;
    // Một người vào dự án nhiều đợt: lấy đợt đang làm, không thì đợt mới nhất
    if (old && (Number(isIn(old, today)) - Number(isIn(member, today)) || old.joinedOn.localeCompare(member.joinedOn)) >= 0) continue;
    people.set(member.employeeId, { key: member.employeeId, employeeId: member.employeeId, code: member.employeeCode, name: member.displayName, title: MEMBER_ROLE_LABELS[member.role], phone: "", email: "", onChart: false, member });
  }
  const options = [...people.values()].map((person) => ({ id: person.key, name: person.name }));
  for (const box of chart?.people ?? []) {
    const name = box.name.trim();
    if (!name && !box.employeeId) continue;
    const key = box.employeeId ?? matchByName(name, options)?.id ?? `o:${name.toLocaleUpperCase("vi")}`;
    const title = box.titleVi.trim() || box.titleEn.trim();
    const old = people.get(key);
    if (old?.onChart) { if (title && !old.title.split(", ").includes(title)) people.set(key, { ...old, title: `${old.title}, ${title}` }); continue; }
    people.set(key, {
      key, employeeId: old?.employeeId ?? box.employeeId, code: old?.code ?? "", name: old?.name || name, title: title || old?.title || "Chưa ghi chức vụ",
      phone: box.phone, email: box.email, onChart: true, member: old?.member ?? null,
    });
  }
  return [...people.values()].sort((a, b) => Number(isPersonIn(b, today)) - Number(isPersonIn(a, today)) || a.name.localeCompare(b.name, "vi", { sensitivity: "base" }));
}
