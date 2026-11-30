import { describe, expect, it } from "vitest";
import { validateEmployee } from "./rules";
import type { EmployeeInput } from "./types";

const base: EmployeeInput = { code: "TNM0100", name: "Nguyễn Văn An", dob: "1990-01-01", gender: "Nam", cccd: "001090012345", phone: "", home: "", address: "", position: "Nhân viên kỹ thuật", group: null, startDate: "2015-01-01", emergencyContactId: null, status: "active", endDate: null };

describe("email hồ sơ nhân sự (không bắt buộc)", () => {
  it("bỏ trống vẫn hợp lệ; có nhập thì đúng định dạng, lưu chữ thường", () => {
    expect(validateEmployee(base, "2026-11-30").errors.filter((item) => item.field === "email")).toEqual([]);
    const ok = validateEmployee({ ...base, email: "  An.Nguyen@ThienNhatMinh.com " }, "2026-11-30");
    expect(ok.value.email).toBe("an.nguyen@thiennhatminh.com");
    expect(ok.errors.some((item) => item.field === "email")).toBe(false);
    expect(validateEmployee({ ...base, email: "an@" }, "2026-11-30").errors.map((item) => item.code)).toContain("EMAIL_INVALID");
  });
});
