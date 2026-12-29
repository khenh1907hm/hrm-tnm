import { describe, expect, it } from "vitest";
import type { Actor } from "../../../modules/auth/permissions";
import type { MemberRole, Project, ProjectMember } from "../../../modules/projects/types";
import { projectTabAllowed, viewerFor } from "./projectShared";

const project = { id: "p1", pmEmployeeId: null } as Project;
const employee: Actor = { id: "u1", role: "employee", access: [] };
const viewer = (role: MemberRole, actor: Actor = employee) => viewerFor(actor, "e1", project, [{ projectId: "p1", employeeId: "e1", role, team: "" } as ProjectMember]);
const none = { seesOverview: false, signsHere: false, preparesContract: false };
const TABS = ["overview", "contract", "budget", "explanatory", "materials", "podraft", "purchases", "payments", "timesheets", "checks", "daily", "monthly", "members"];
const open = (role: MemberRole, extra = none, actor?: Actor) => TABS.filter((tab) => projectTabAllowed(tab, viewer(role, actor), extra));

describe("vai trò trong dự án", () => {
  it("ACC_10 Chỉ huy trưởng thấy ngày công, thành viên; không thấy tiền và mua hàng", () => {
    expect(open("commander")).toEqual(["timesheets", "checks", "daily", "monthly", "members"]);
    expect(viewer("commander")).toMatchObject({ isLead: true, canSeeMoney: false });
  });
  it("ACC_10 An toàn chỉ còn báo cáo và thành viên, không thấy ngày công", () => {
    expect(open("safety")).toEqual(["daily", "monthly", "members"]);
    expect(viewer("safety")).toMatchObject({ isSafety: true, isLead: false, canSeeMoney: false, seesWorkdays: false });
  });
  it("ACC_10 Kỹ sư trong dự án xem giống PM, trừ Overview (số tiền còn lại)", () => {
    const pm = open("pm");
    expect(open("engineer")).toEqual(pm);
    expect(pm).toEqual(TABS.filter((tab) => tab !== "overview"));
  });
  it("ACC_10 người ký duyệt hoặc có quyền mua hàng vẫn xem được phần mua hàng", () => {
    expect(open("commander", { ...none, signsHere: true })).toContain("purchases");
    expect(open("commander", none, { ...employee, access: ["purchases.view"] })).toContain("purchases");
  });
});
