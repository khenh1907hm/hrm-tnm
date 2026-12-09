import { describe, expect, it } from "vitest";
import { EMPLOYEE_VIEWS } from "./routes";
import { isLimitedRole, LIMITED_ROLE_INFO, parseProfileRole } from "./workspaceRole";

describe("workspaceRole", () => {
  it("đọc đúng các vai trò đã biết, kể cả Kỹ sư", () => {
    for (const role of ["admin", "hr", "engineer", "employee", "pending"]) expect(parseProfileRole(role)).toBe(role);
  });

  it("vai trò lạ hoặc thiếu hồ sơ → chờ cấp quyền", () => {
    expect(parseProfileRole("superuser")).toBe("pending");
    expect(parseProfileRole(undefined)).toBe("pending");
    expect(parseProfileRole(null)).toBe("pending");
  });

  it("Kỹ sư và Nhân viên dùng khung giới hạn; Admin, HR thì không", () => {
    expect(isLimitedRole("engineer")).toBe(true);
    expect(isLimitedRole("employee")).toBe(true);
    expect(isLimitedRole("admin")).toBe(false);
    expect(isLimitedRole("hr")).toBe(false);
    expect(isLimitedRole("pending")).toBe(false);
  });

  it("PRC_84 mở thẳng Việc của tôi; Mua hàng nằm ngay sau với mọi vai trò", () => {
    expect(LIMITED_ROLE_INFO.engineer.label).toBe("Kỹ sư");
    for (const info of Object.values(LIMITED_ROLE_INFO)) {
      expect(info.home).toBe("approvals");
      expect(info.nav.slice(0, 2)).toEqual(["approvals", "purchases"]);
    }
  });

  it("khung giới hạn chỉ có các màn hình được phép", () => {
    for (const info of Object.values(LIMITED_ROLE_INFO)) {
      // Báo cáo hằng tháng nằm trong dự án; đường dẫn cũ vẫn mở được (chuyển vào dự án) nhưng không còn trên menu
      expect([...info.nav].sort()).toEqual(EMPLOYEE_VIEWS.filter((view) => view !== "monthlyReports").sort());
      expect(EMPLOYEE_VIEWS).toContain(info.home);
    }
  });
});
