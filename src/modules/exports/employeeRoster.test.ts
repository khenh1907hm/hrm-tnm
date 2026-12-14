import { readFileSync } from "node:fs";
import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { fixedClock } from "../../lib/clock";
import { sequentialIds } from "../../lib/ids";
import { createHrApp } from "../../app-core/createHrApp";
import { createDemoRepositories } from "../../repositories/memory/seedDemo";
import type { Certificate } from "../certificates/types";
import type { Employee } from "../employees/types";
import { buildEmployeeRosterWorkbook, type RosterData } from "./employeeRoster";

const file = { id: "f", name: "a.pdf", mime: "application/pdf", size: 1 };
const employee = (patch: Partial<Employee>): Employee => ({
  id: "e1", code: "TNM001", name: "Nguyễn Văn A", dob: "1990-05-02", gender: "Nam", cccd: "079090000001", phone: "0901234567", home: "Hà Nội", address: "TP.HCM", currentAddress: "",
  position: "Nhân viên hiện trường", group: 3, startDate: "2020-01-15", emergencyContactId: "c1", status: "active", endDate: null,
  version: 1, archivedAt: null, archivedBy: null, archiveReason: null, cccdMismatchOverrideReason: null, ...patch,
});
const certificate = (patch: Partial<Certificate>): Certificate => ({
  id: "c", employeeId: "e1", type: "atld", title: "", number: "N1", expiryDate: "2027-01-01", issueDate: "2025-01-01", document: file, supplementaryFiles: [],
  state: "current", version: 1, replacedBy: null, archiveReason: null, ...patch,
});

async function read(bytes: Uint8Array) {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes.slice().buffer);
  return workbook;
}

describe("buildEmployeeRosterWorkbook", () => {
  const data: RosterData = {
    today: "2026-10-12", exportedBy: "admin",
    certificateTypes: [
      { key: "atld", name: "An toàn lao động", requiredForPositions: ["Nhân viên hiện trường"] },
      { key: "health", name: "Khám sức khỏe", requiredForPositions: ["Nhân viên hiện trường"] },
      { key: "weld", name: "Chứng chỉ hàn", requiredForPositions: [] },
    ],
    employees: [
      employee({}),
      employee({ id: "e2", code: "TNM002", name: "Lê Thị C", gender: "Nữ", currentAddress: "Đà Nẵng", group: null, emergencyContactId: null, status: "resigned", endDate: "2026-09-30", position: "Giám đốc" }),
      employee({ id: "e3", code: "TNM003", archivedAt: "2026-10-01T00:00:00Z" }),
      employee({ id: "e4", code: "TNM004", position: "Giám đốc" }),
    ],
    certificates: [
      certificate({ id: "a1", title: "Nhóm 3", number: "ATLD-3", expiryDate: "2026-10-20" }),
      certificate({ id: "a2", title: "Nhóm 1", number: "ATLD-1", expiryDate: "2027-05-01" }),
      certificate({ id: "h1", type: "health", number: "KSK", expiryDate: "2026-10-01", issueDate: null, supplementaryFiles: [{ file, label: "Mặt sau" }] }),
      certificate({ id: "w1", employeeId: "e2", type: "weld", number: "H-1", expiryDate: "2028-01-01" }),
      certificate({ id: "x1", employeeId: "e3", type: "legacy", number: "L-1", expiryDate: "2028-01-01" }),
      certificate({ id: "w4", employeeId: "e4", type: "weld", number: "H-4", expiryDate: "2026-10-30" }),
    ],
  };

  const template = new Uint8Array(readFileSync("public/templates/DS_NHAN_SU.xlsx"));
  const extra = [
    certificate({ id: "i1", type: "ins", title: "Bao-Minh-BT", number: "AD01", issueDate: "2026-09-15", expiryDate: "2026-12-13" }),
    certificate({ id: "c1", type: "custom-ctype-labor-contract", issueDate: "2026-10-01", expiryDate: null }),
  ];

  it("fills the company roster form: working people and people who left on separate sheets", async () => {
    const workbook = await read(await buildEmployeeRosterWorkbook({ ...data, certificates: [...data.certificates, ...extra], projects: { e1: "Công trình A" } }, template));
    const sheet = workbook.getWorksheet("DS- dang lam viec")!;
    expect(sheet.getCell("F6").value).toBe("DANH SÁCH CÔNG NHÂN - THIÊN NHẬT MINH");
    const row = sheet.getRow(12);
    expect(["C", "D", "F", "G", "H", "I", "J", "Q", "R", "S", "U", "AC", "AI"].map((column) => row.getCell(column).value))
      .toEqual(["Active", "TNM001", 1, "Nguyễn Văn A", "02/05/1990", 36, "079090000001", "KXDTH", "Bao-Minh-BT", "AD01", 3, expect.any(Date), "Công trình A"]);
    expect(row.getCell("Z").value).toBeInstanceOf(Date);
    expect(sheet.getCell("G13").value).toBe("Nguyễn Văn A");
    expect(sheet.getCell("D13").value).toBe("TNM004");
    const off = workbook.getWorksheet("DS - OFF")!;
    expect([off.getCell("C12").value, off.getCell("D12").value, off.getCell("D13").value]).toEqual(["Block", "TNM002", "TNM003"]);
    expect(sheet.pageSetup.printArea).toBe("D1:AJ23");
  });

  it("keeps no personal data inside the published template", async () => {
    const workbook = await read(template);
    for (const sheet of workbook.worksheets) expect(sheet.rowCount).toBeLessThanOrEqual(12);
  });
});

describe("exports.employeeRoster use case", () => {
  it("returns full CCCD for the chosen employees, sorted by code, and writes an audit entry", async () => {
    const clock = fixedClock("2026-10-12T09:00:00+07:00");
    const repositories = await createDemoRepositories(clock, sequentialIds("seed-roster"));
    const app = createHrApp({ clock, ids: sequentialIds("roster"), repositories });
    const admin = { id: "admin", role: "admin" as const };
    const listed = await app.employees.list(admin, { pageSize: 3 });
    if (!listed.ok) throw new Error("seed");
    const ids = listed.value.items.map((item) => item.id).reverse();
    const result = await app.exports.employeeRoster({ id: "hr", role: "hr" }, { employeeIds: [...ids, ids[0]!] });
    if (!result.ok) throw new Error(result.errors[0]?.code);
    expect(result.value.employees.map((item) => item.code)).toEqual(["TNM001", "TNM002", "TNM003"]);
    expect(result.value.employees[0]!.cccd).not.toContain("•");
    expect(result.value.certificates.every((item) => item.state === "current" && ids.includes(item.employeeId))).toBe(true);
    expect(result.value.today).toBe("2026-10-12");
    const audit = await repositories.audit.list();
    expect(audit.some((event) => event.action === "employee.roster.export")).toBe(true);
    expect(await app.exports.employeeRoster(admin, { employeeIds: [] })).toMatchObject({ ok: false });
    expect(await app.exports.employeeRoster(admin, { employeeIds: ["missing"] })).toMatchObject({ ok: false });
  });
});
