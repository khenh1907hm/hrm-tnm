import { describe, expect, it } from "vitest";
import { blankPerson, DEFAULT_ORG_HEADER, type OrgChart, type OrgPerson } from "./orgChart";
import { isPersonIn, projectPeople } from "./projectPeople";
import type { ProjectMember } from "./types";

const today = "2027-01-02";
const member = (employeeId: string, displayName: string, extra: Partial<ProjectMember> = {}): ProjectMember => ({
  id: `m-${employeeId}-${extra.joinedOn ?? ""}`, projectId: "p", employeeId, displayName, employeeCode: employeeId.toUpperCase(), role: "member", parentId: null, team: "", subcontractId: null, joinedOn: "2026-12-01", leftOn: null, ...extra,
});
const box = (id: string, name: string, employeeId: string | null, titleVi = "Giám sát"): OrgPerson => ({ ...blankPerson(id, "site", "right", "", titleVi), name, employeeId, phone: "0900" });
const chart = (...people: OrgPerson[]): OrgChart => ({ header: DEFAULT_ORG_HEADER, people });

describe("danh sách nhân sự dự án", () => {
  it("đưa người trên sơ đồ vào danh sách, bỏ ô trống", () => {
    const people = projectPeople([member("a", "An")], chart(box("1", "BÌNH", "b"), box("2", "CHI", null), box("3", " ", null)), today);
    expect(people.map((person) => [person.name, person.employeeId, person.onChart, Boolean(person.member)])).toEqual([["An", "a", false, true], ["BÌNH", "b", true, false], ["CHI", null, true, false]]);
    expect(people.every((person) => isPersonIn(person, today))).toBe(true);
  });
  it("người vừa là thành viên vừa trên sơ đồ chỉ một dòng, lấy chức vụ và số điện thoại trên sơ đồ", () => {
    const people = projectPeople([member("a", "Nguyễn An")], chart(box("1", "NGUYỄN AN", "a"), box("2", "NGUYỄN  AN", null, "An toàn")), today);
    expect(people).toMatchObject([{ name: "Nguyễn An", title: "Giám sát, An toàn", phone: "0900", code: "A" }]);
  });
  it("ô chỉ có tên mà trùng tên hai thành viên thì để riêng", () => {
    expect(projectPeople([member("a", "An"), member("b", "An")], chart(box("1", "AN", null)), today)).toHaveLength(3);
  });
  it("một người nhiều đợt lấy đợt đang làm; người đã rời xếp cuối", () => {
    const people = projectPeople([member("a", "An", { joinedOn: "2026-12-20" }), member("a", "An", { joinedOn: "2026-12-25", leftOn: "2026-12-28" }), member("0", "Ái", { leftOn: "2026-12-30" })], null, today);
    expect(people.map((person) => [person.name, person.member?.joinedOn, isPersonIn(person, today)])).toEqual([["An", "2026-12-20", true], ["Ái", "2026-12-01", false]]);
  });
});
