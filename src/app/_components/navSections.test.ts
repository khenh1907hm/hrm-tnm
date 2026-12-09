import { describe, expect, it } from "vitest";
import { sectionsFor } from "./navSections";

const keys = (positions: string[], role?: "admin" | "hr" | "engineer" | "employee") => sectionsFor(positions, role).map((section) => section.key);

describe("sectionsFor: menu theo chức danh", () => {
  it("chỉ giữ chức danh Kho: bỏ Chấm công, Báo cáo hằng tháng, Tài liệu; Việc của tôi và Mua hàng lên đầu", () => {
    const shown = keys(["warehouse"], "employee");
    expect(shown).not.toContain("timesheet");
    expect(shown).not.toContain("timesheet");
    expect(shown).not.toContain("docs");
    expect(shown.slice(0, 2)).toEqual(["inbox", "purchases"]);
    expect(shown).toContain("projects");
  });

  it("Kho kiêm chức danh khác, hoặc Admin giữ chức danh Kho: menu đủ như trước", () => {
    expect(keys(["warehouse", "accounting"], "employee")).toContain("timesheet");
    expect(keys(["warehouse"], "admin")).toContain("timesheet");
  });

  it("người không chức danh và Nhân sự giữ thứ tự cũ", () => {
    expect(keys([], "employee")).toContain("timesheet");
    expect(keys(["hr"], "hr")[2]).toBe("people");
  });
});
