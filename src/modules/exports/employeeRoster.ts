import ExcelJS from "exceljs";
import type { Certificate } from "../certificates/types";
import type { Employee } from "../employees/types";
import { HEIGHT_SAFETY_TYPE } from "../excel-template/certificateGroups";

export type RosterData = {
  employees: readonly Employee[];
  /** Chứng chỉ hiện hành của các nhân sự trên. */
  certificates: readonly Certificate[];
  certificateTypes: readonly { key: string; name: string; requiredForPositions: readonly string[] }[];
  today: string;
  exportedBy: string;
  /** Tên dự án đang tham gia theo id nhân sự (cột "Dự án"). */
  projects?: Readonly<Record<string, string>>;
};

/** Mẫu danh sách công nhân của công ty (đã bỏ hết dữ liệu; dòng 12 giữ làm khuôn định dạng). */
export const ROSTER_TEMPLATE_URL = "/templates/DS_NHAN_SU.xlsx";
const ACTIVE_SHEET = "DS- dang lam viec";
const OFF_SHEET = "DS - OFF";
const FIRST_ROW = 12;
const LAST_COLUMN = 36; // AJ
const DIRECTOR = "NGUYỄN GIA LUÂN";
const RED = "FFFF0000";
const DATE_FORMAT = "dd/mm/yyyy";
const CCCD_TYPE = "custom-ctype-cccd";
const CONTRACT_TYPE = "custom-ctype-labor-contract";

/** "2026-03-15" → ngày Excel (UTC, không lệch múi giờ). */
const toDate = (iso: string | null | undefined): Date | null => {
  if (!iso) return null;
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y!, m! - 1, d!));
};
const vnDate = (iso: string | null | undefined, shortYear = false) => {
  if (!iso) return "";
  const [y, m, d] = iso.split("-");
  return `${d}/${m}/${shortYear ? y!.slice(2) : y}`;
};
function addMonths(iso: string, months: number): string {
  const [y, m, d] = iso.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y!, m! - 1 + months + 1, 0)).getUTCDate();
  return new Date(Date.UTC(y!, m! - 1 + months, Math.min(d!, lastDay))).toISOString().slice(0, 10);
}
/** Số tháng tròn của thời hạn (ngày hết hạn tính cả ngày cuối). */
function monthsBetween(from: string, to: string): number {
  const days = (toDate(to)!.getTime() - toDate(from)!.getTime()) / 86_400_000 + 1;
  return Math.max(1, Math.round(days / 30.44));
}
function ageOn(dob: string, today: string): number | null {
  if (!dob) return null;
  const years = Number(today.slice(0, 4)) - Number(dob.slice(0, 4));
  return today.slice(5) < dob.slice(5) ? years - 1 : years;
}

/** Chứng chỉ hạn xa nhất của một loại (không thời hạn coi như xa nhất). */
function latest(certificates: readonly Certificate[], type: string): Certificate | undefined {
  return certificates.filter((certificate) => certificate.type === type)
    .sort((a, b) => (b.expiryDate ?? "9999-12-31").localeCompare(a.expiryDate ?? "9999-12-31"))[0];
}

type CellValue = string | number | Date | null;

function rowValues(employee: Employee, own: readonly Certificate[], data: RosterData, active: boolean, index: number): Record<string, CellValue> {
  const { today } = data;
  const card = latest(own, CCCD_TYPE);
  const contract = latest(own, CONTRACT_TYPE);
  const insurance = latest(own, "ins");
  // Theo mẫu: bảo hiểm đã hết hạn thì để trống cả cụm cột
  const insured = insurance && (!insurance.expiryDate || insurance.expiryDate >= today) ? insurance : undefined;
  const health = latest(own, "health");
  const sixMonths = health?.issueDate ? addMonths(health.issueDate, 6) : null;
  const safety = (type: string): CellValue => {
    const certificate = latest(own, type);
    if (!certificate) return null;
    if (!certificate.expiryDate) return "KTH";
    return certificate.expiryDate < today ? "HHSD" : toDate(certificate.expiryDate);
  };
  const contractEnd: CellValue = !contract ? null : !contract.expiryDate ? "KXDTH" : contract.expiryDate < today ? "HHSD" : toDate(contract.expiryDate);
  return {
    C: active ? "Active" : "Block",
    D: employee.code,
    F: index,
    G: employee.name,
    H: vnDate(employee.dob),
    I: ageOn(employee.dob, today),
    J: employee.cccd,
    K: vnDate(card?.issueDate, true),
    M: employee.address,
    N: employee.extraFields?.chucDanhGoc?.trim() || employee.position,
    O: employee.phone,
    P: toDate(contract?.issueDate),
    Q: contractEnd,
    R: insured?.title ?? null,
    S: insured?.number ?? null,
    U: insured?.issueDate && insured.expiryDate ? monthsBetween(insured.issueDate, insured.expiryDate) : null,
    V: toDate(insured?.issueDate),
    W: toDate(insured?.expiryDate),
    X: toDate(health?.issueDate),
    Y: sixMonths && sixMonths >= today ? toDate(sixMonths) : null,
    Z: toDate(health?.expiryDate),
    AC: safety("atld"),
    AD: safety("elec"),
    AE: safety(HEIGHT_SAFETY_TYPE),
    AF: safety("fork"),
    AI: data.projects?.[employee.id] ?? null,
  };
}

function fillSheet(sheet: ExcelJS.Worksheet, employees: readonly Employee[], data: RosterData, active: boolean): void {
  const template = sheet.getRow(FIRST_ROW);
  const height = template.height;
  const styles = Array.from({ length: LAST_COLUMN }, (_, column) => ({ ...template.getCell(column + 1).style }));

  employees.forEach((employee, index) => {
    const row = sheet.getRow(FIRST_ROW + index);
    if (height) row.height = height;
    styles.forEach((style, column) => { row.getCell(column + 1).style = { ...style, fill: { type: "pattern", pattern: "none" } }; });
    const own = data.certificates.filter((certificate) => certificate.employeeId === employee.id);
    for (const [column, value] of Object.entries(rowValues(employee, own, data, active, index + 1))) {
      const cell = row.getCell(column);
      cell.value = value === "" ? null : value;
      if (value instanceof Date) cell.numFmt = DATE_FORMAT;
      else if (column === "I" || column === "F" || column === "U") cell.numFmt = "0";
      else cell.numFmt = "@";
      if (value === "HHSD" || value === "Block") cell.font = { ...cell.font, color: { argb: RED } };
    }
  });

  const last = FIRST_ROW + Math.max(employees.length, 1) - 1;
  // Chân trang: ngày lập, chức danh và tên người ký
  const footer = (rowNumber: number, value: CellValue, bold: boolean) => {
    const cell = sheet.getCell(`M${rowNumber}`);
    cell.value = value;
    cell.font = { name: "Times New Roman", size: 12, bold, italic: bold };
    cell.alignment = { horizontal: "center", vertical: "middle" };
    return cell;
  };
  footer(last + 3, toDate(data.today), false).numFmt = '"Ngày  "dd"  tháng  "mm"  năm  "yyyy';
  footer(last + 4, "Giám đốc", true);
  footer(last + 10, DIRECTOR, true);

  sheet.autoFilter = `A11:AJ${last}`;
  sheet.pageSetup.printArea = `D1:AJ${last + 10}`;
  sheet.pageSetup.printTitlesRow = "9:10";
  sheet.pageSetup.fitToPage = true;
  sheet.pageSetup.fitToWidth = 1;
  sheet.pageSetup.fitToHeight = 0;
}

/**
 * Xuất theo mẫu "Danh sách công nhân" của công ty: sheet đang làm việc và sheet đã nghỉ,
 * mỗi người một dòng. Cột không có dữ liệu trong hồ sơ (nơi cấp, ngày ký bảo hiểm, chiều cao, cân nặng…) để trống.
 */
export async function buildEmployeeRosterWorkbook(data: RosterData, template: Uint8Array): Promise<Uint8Array> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(template.slice().buffer as ArrayBuffer);
  workbook.creator = data.exportedBy;
  const activeSheet = workbook.getWorksheet(ACTIVE_SHEET);
  const offSheet = workbook.getWorksheet(OFF_SHEET);
  if (!activeSheet || !offSheet) throw new Error("Mẫu danh sách nhân sự không đúng.");

  const isActive = (employee: Employee) => !employee.archivedAt && (employee.status === "active" || employee.status === "on_leave");
  fillSheet(activeSheet, data.employees.filter(isActive), data, true);
  fillSheet(offSheet, data.employees.filter((employee) => !isActive(employee)), data, false);

  const buffer = await workbook.xlsx.writeBuffer();
  return new Uint8Array(buffer as ArrayBuffer);
}
