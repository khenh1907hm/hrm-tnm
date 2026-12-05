import { describe, expect, it } from "vitest";
import type { Certificate } from "./types";
import { needsCertificates, type Employee } from "../employees/types";
import { SYSTEM_CERTIFICATE_TYPES } from "../certificate-types/types";
import { getCertificateChecklist } from "./checklist";
import { resolveDetectedType } from "./detectedType";

const employee: Employee = {
  id: "w1", code: "TNM901", name: "Nguyễn Văn Bình", dob: "1988-05-12", gender: "Nam", cccd: "079088012346", phone: "0839395293",
  home: "Tỉnh giả", address: "Địa chỉ giả", position: "Nhân viên hiện trường", group: 3, startDate: "2020-01-15", emergencyContactId: "cmd-1",
  status: "active", endDate: null, version: 1, archivedAt: null, archivedBy: null, archiveReason: null, cccdMismatchOverrideReason: null,
};
const expired: Certificate = {
  id: "c1", employeeId: "w1", type: "health", title: "", number: "S1", issueDate: null, expiryDate: "2026-01-01", document: { id: "d1", name: "d1.pdf", mime: "application/pdf", size: 1 },
  supplementaryFiles: [], state: "current", version: 1, replacedBy: null, archiveReason: null,
};

describe("chứng chỉ của nhân sự không còn hoạt động", () => {
  it("CERT_14 chỉ người đang làm / tạm nghỉ chưa lưu trữ mới bắt buộc và bị báo thiếu, hết hạn", () => {
    expect(needsCertificates(employee)).toBe(true);
    expect(needsCertificates({ ...employee, status: "on_leave" })).toBe(true);
    expect(needsCertificates({ ...employee, status: "inactive" })).toBe(false);
    expect(needsCertificates({ ...employee, status: "resigned" })).toBe(false);
    expect(needsCertificates({ ...employee, archivedAt: "2026-10-01T00:00:00Z" })).toBe(false);

    const active = getCertificateChecklist(employee, SYSTEM_CERTIFICATE_TYPES, [expired], "2026-10-12");
    expect(active.summary.missing).toBeGreaterThan(0);
    expect(active.summary.expired).toBe(1);

    const inactive = getCertificateChecklist({ ...employee, status: "inactive" }, SYSTEM_CERTIFICATE_TYPES, [expired], "2026-10-12");
    expect(inactive.rows.some((row) => row.status === "missing")).toBe(false);
    expect(inactive.summary).toEqual({ missing: 0, expiring: 0, expired: 0 });
    // Chứng chỉ vẫn hiện để xem
    expect(inactive.rows.some((row) => row.number === "S1")).toBe(true);
  });
});

describe("thẻ ATLĐ làm việc trên cao", () => {
  const types = [
    { key: "atld", name: "An toàn trong công trình xây dựng", archived: false },
    { key: "custom-ctype-height-health", name: "Sức khỏe làm việc trên cao", archived: false },
    { key: "custom-height", name: "An toàn làm việc trên cao", archived: false },
  ];
  it("CERT_15 đưa vào loại An toàn làm việc trên cao, tên chỉ còn Nhóm N", () => {
    expect(resolveDetectedType({ kind: "atld", title: "Nhóm 3 - Làm việc trên cao", safetyGroup: 3 }, types)).toEqual({ kind: "custom-height", title: "Nhóm 3" });
    // Lĩnh vực khác giữ loại ATLĐ chung
    expect(resolveDetectedType({ kind: "atld", title: "Nhóm 3 - Công trình xây dựng", safetyGroup: 3 }, types)).toEqual({ kind: "atld", title: "Nhóm 3 - Công trình xây dựng" });
    // Chưa có loại riêng (hoặc đã ẩn) thì giữ như cũ
    expect(resolveDetectedType({ kind: "atld", title: "Nhóm 3 - Làm việc trên cao", safetyGroup: 3 }, types.map((type) => ({ ...type, archived: type.key === "custom-height" }))).kind).toBe("atld");
    expect(resolveDetectedType({ kind: "health" }, types)).toEqual({ kind: "health", title: undefined });
  });
});
