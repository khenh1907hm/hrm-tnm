import { describe, expect, it } from "vitest";
import { ACCESS_ITEMS, ACCESS_KEYS, actorFromProfile, can, defaultAccess, effectiveAccess, hasAccess, needsHrWorkspace, normalizeAccess, PERMISSIONS, POSITION_ACCESS, toggleAccess, type Permission } from "./permissions";

const permissions = Object.keys(PERMISSIONS) as Permission[];

describe("quyền theo từng người", () => {
  it("HR chưa tùy chỉnh giữ đúng bảng quyền cũ, nên migration không đổi quyền của ai", () => {
    for (const permission of permissions) {
      expect(can({ id: "u", role: "hr" }, permission)).toBe((PERMISSIONS[permission] as readonly string[]).includes("hr"));
    }
  });

  it("Admin luôn đủ quyền, kể cả có danh sách tùy chỉnh lọt vào", () => {
    for (const permission of permissions) expect(can({ id: "u", role: "admin", access: [] }, permission)).toBe(true);
    expect(actorFromProfile("u", "admin", ["tools"])).toEqual({ id: "u", role: "admin" });
  });

  it("Nhật ký không mở qua tick quyền, kể cả tick đủ mọi mục", () => {
    expect(can({ id: "u", role: "hr", access: ACCESS_KEYS }, "auditRead")).toBe(false);
  });

  it("Kỹ sư mặc định chỉ có Công cụ, không vào được dữ liệu nhân sự", () => {
    const engineer = { id: "u", role: "engineer" } as const;
    expect(defaultAccess("engineer")).toEqual(["tools"]);
    for (const permission of permissions) expect(can(engineer, permission)).toBe(false);
    expect(needsHrWorkspace(effectiveAccess("engineer", null))).toBe(false);
  });

  it("Kỹ sư được tick Xuất nhân sự thì xuất được nhưng không sửa, không nhập", () => {
    const actor = actorFromProfile("u", "engineer", ["employees.export"])!;
    expect(can(actor, "export")).toBe(true);
    expect(can(actor, "employeeRead")).toBe(true);
    expect(can(actor, "employeeWrite")).toBe(false);
    expect(can(actor, "employeeImport")).toBe(false);
    expect(hasAccess(actor, "tools")).toBe(false);
    expect(needsHrWorkspace(actor.access!)).toBe(true);
  });

  it("HR bị bỏ tick Nhập thì không nhập được nhưng vẫn sửa được", () => {
    const actor = actorFromProfile("u", "hr", ACCESS_KEYS.filter((key) => key !== "employees.import"))!;
    expect(can(actor, "employeeImport")).toBe(false);
    expect(can(actor, "employeeWrite")).toBe(true);
  });

  it("danh sách rỗng là thu hết quyền, khác với chưa tùy chỉnh", () => {
    expect(effectiveAccess("hr", [])).toEqual([]);
    expect(effectiveAccess("hr", null)).toEqual(ACCESS_KEYS.filter((key) => !["projects.manage", "projects.finance", "projects.rates", "purchases.approve"].includes(key)));
  });

  it("quyền phòng ban máy chủ tính sẵn thay cho bảng mặc định của chức danh", () => {
    // Trưởng phòng Kỹ thuật mà phòng đã bỏ tick "Sửa dự án": không còn quyền đó
    expect(effectiveAccess("employee", null, ["technical"], ["tools", "projects.view"])).toEqual(["tools", "projects.view"]);
    // Máy chủ chưa có cột dept_access: vẫn theo chức danh như cũ
    expect(effectiveAccess("employee", null, ["technical"], null)).toContain("projects.manage");
    // Thành viên phòng ban (không có chức danh) vẫn nhận quyền phòng
    expect(effectiveAccess("employee", null, [], ["purchases.view"])).toEqual(expect.arrayContaining(["tools", "purchases.view"]));
  });

  it("Chờ cấp quyền hay vai trò lạ không có gì, kể cả còn danh sách cũ", () => {
    expect(effectiveAccess("pending", ACCESS_KEYS)).toEqual([]);
    expect(actorFromProfile("u", "pending", ACCESS_KEYS)).toBeNull();
    expect(actorFromProfile("u", "superuser", null)).toBeNull();
  });

  it("chuẩn hóa: bỏ khóa lạ, tự thêm mục bắt buộc", () => {
    expect(normalizeAccess(["employees.export", "xoa-het", 1])).toEqual(["employees.view", "employees.export"]);
  });

  it("tick một mục kéo theo mục cần, bỏ mục gốc kéo theo mục phụ thuộc", () => {
    expect(toggleAccess([], "certificates.edit", true)).toEqual(["employees.view", "certificates.edit"]);
    expect(toggleAccess(["employees.view", "certificates.edit", "signatures.manage"], "employees.view", false)).toEqual(["signatures.manage"]);
    expect(toggleAccess(["employees.view", "certificates.edit"], "certificates.edit", false)).toEqual(["employees.view"]);
  });

  it("mọi mục bắt buộc đều có trong danh mục", () => {
    for (const item of ACCESS_ITEMS) for (const needed of item.requires) expect(ACCESS_KEYS).toContain(needed);
  });
});

describe("quyền theo chức năng", () => {
  it("ACC_08 new function-level keys exist; HR default excludes money, rates, project management and purchase approval", () => {
    for (const key of ["projects.finance", "projects.rates", "purchases.approve", "purchases.pay"] as const) expect(ACCESS_KEYS).toContain(key);
    const hr = defaultAccess("hr");
    for (const key of ["projects.manage", "projects.finance", "projects.rates", "purchases.approve"] as const) expect(hr).not.toContain(key);
    expect(hr).toContain("purchases.pay");
    expect(normalizeAccess(["purchases.approve"])).toEqual(["purchases.view", "purchases.approve"]);
    expect(normalizeAccess(["projects.finance"])).toEqual(["projects.view", "projects.finance"]);
    expect(needsHrWorkspace(["purchases.view", "purchases.approve", "projects.view", "projects.finance", "tools"])).toBe(false);
  });
});

describe("quyền theo chức danh", () => {
  it("ACC_09 cộng dồn nhiều chức danh và quyền tick thêm; gỡ chức danh thì hết", () => {
    const both = effectiveAccess("hr", null, ["accounting", "hr"]);
    expect(both).toEqual(expect.arrayContaining(["employees.view", "projects.finance", "purchases.pay"]));
    expect(effectiveAccess("employee", null, ["accounting"])).toEqual(expect.arrayContaining(["tools", "purchases.view", "purchases.pay", "projects.finance"]));
    expect(effectiveAccess("employee", ["employees.view"], ["technical"])).toEqual(expect.arrayContaining(["employees.view", "projects.manage", "purchases.view"]));
    expect(effectiveAccess("employee", null, ["warehouse"])).not.toContain("purchases.pay");
    expect(effectiveAccess("employee", null, [])).toEqual(["tools"]);
    expect(effectiveAccess("pending", null, ["accounting"])).toEqual([]);
  });
  it("không chức danh nào tự có quyền duyệt đơn", () => {
    for (const position of Object.keys(POSITION_ACCESS)) expect(effectiveAccess("employee", null, [position])).not.toContain("purchases.approve");
  });
});
