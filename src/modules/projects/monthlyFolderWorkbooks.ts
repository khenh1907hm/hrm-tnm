import ExcelJS from "exceljs";
import { monthDays } from "./manpowerChart";
import { BATTERY_TARGET, equipmentIn, monthNo, nextMonth, overallRatio, rowRatio, type MonthlyReport } from "./monthlyReport";

/** Hai bảng Excel phụ của folder báo cáo tháng: xe nâng / giàn giáo theo ngày, tỷ lệ thiết bị cầm tay dùng pin. */
const thin = { style: "thin" as const };
const box = { top: thin, left: thin, bottom: thin, right: thin };
const center = { horizontal: "center" as const, vertical: "middle" as const, wrapText: true };
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

/** Bảng xe nâng / giàn giáo theo ngày: mỗi tháng (M và M+1) một sheet, mỗi loại một bảng. */
export async function buildEquipmentWorkbook(report: MonthlyReport): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  for (const month of [report.month, nextMonth(report.month)]) {
    const days = monthDays(month);
    const last = days.length + 2;
    const ws = wb.addWorksheet(`T${monthNo(month)}-${month.slice(0, 4)}`, { views: [{ showGridLines: false }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
    ws.getColumn(1).width = 10;
    for (let col = 2; col < last; col += 1) ws.getColumn(col).width = 4.6;
    ws.getColumn(last).width = 18;
    let row = 1;
    for (const item of report.equipment) {
      ws.getCell(row, 1).value = `Danh sách sử dụng ${item.label} tháng ${monthNo(month)}`;
      ws.getCell(row, 1).font = { bold: true, color: { argb: "FF0000FF" } };
      const top = row + 1;
      ws.mergeCells(top, 1, top, last);
      ws.getCell(top, 1).value = `${new Date(`${month}-01T00:00:00Z`).toLocaleString("en-US", { month: "short", timeZone: "UTC" })}-${month.slice(2, 4)}`;
      ws.mergeCells(top + 1, 1, top + 2, 1);
      ws.getCell(top + 1, 1).value = "Subcon";
      ws.mergeCells(top + 1, last, top + 2, last);
      ws.getCell(top + 1, last).value = "Remark";
      ws.getCell(top + 3, 1).value = "TNM";
      ws.getCell(top + 3, last).value = item.remark || null;
      for (let line = top; line <= top + 3; line += 1) for (let col = 1; col <= last; col += 1) Object.assign(ws.getCell(line, col), { border: box, alignment: center, font: { size: 9, bold: line === top || col === 1 } });
      ws.getCell(top, 1).fill = fill("FFC4D79B");
      days.forEach((day, index) => {
        ws.getCell(top + 1, index + 2).value = day.day;
        ws.getCell(top + 2, index + 2).value = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][new Date(`${day.iso}T00:00:00Z`).getUTCDay()]!;
        ws.getCell(top + 3, index + 2).value = equipmentIn(item, report.month, month, day.day);
        if (day.sunday) for (const line of [1, 2, 3]) ws.getCell(top + line, index + 2).fill = fill("FF8DB4E2");
      });
      row = top + 6;
    }
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

/** Bảng "Thống kê tỷ lệ dùng thiết bị pin cầm tay". Tổng và tỷ lệ là công thức, trừ ô người lập tự gõ tỷ lệ. */
export async function buildBatteryWorkbook(report: MonthlyReport, project: { name: string; pmName: string }, today: string): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("TNM", { pageSetup: { paperSize: 9, orientation: "portrait", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  [6, 40, 18, 18, 14, 22].forEach((width, index) => { ws.getColumn(index + 1).width = width; });
  [`Project: ${project.name}`, `PM: ${project.pmName}`, "Nội dung: Thống kê tỷ lệ dùng thiết bị pin cầm tay", `Date: ${today.split("-").reverse().join("/")}`, "Nhà thầu: THIÊN NHẬT MINH"].forEach((text, index) => { ws.getCell(index + 1, 1).value = text; });
  const head = 7;
  ws.getRow(head).values = ["STT", "Tên thiết bị", "Tổng số thiết bị cầm tay điện", "Tổng số thiết bị cầm tay pin", "Tổng số thiết bị", "Tỷ lệ thiết bị cầm tay dùng pin (%)"];
  ws.getRow(head).height = 32;
  report.battery.forEach((item, index) => {
    const row = head + 1 + index;
    const ratio = rowRatio(item);
    ws.getRow(row).values = [index + 1, item.name, item.electric, item.battery];
    ws.getCell(row, 5).value = { formula: `C${row}+D${row}`, result: item.electric + item.battery };
    ws.getCell(row, 6).value = item.percent !== null ? item.percent / 100 : { formula: `IF(E${row}=0,"",D${row}/E${row})`, result: ratio === null ? "" : ratio / 100 };
  });
  const total = head + 1 + report.battery.length;
  const sum = (key: "electric" | "battery") => report.battery.reduce((value, item) => value + item[key], 0);
  ws.mergeCells(total, 1, total, 2);
  ws.getCell(total, 1).value = "TỔNG";
  const last = Math.max(head + 1, total - 1);
  ws.getCell(total, 3).value = { formula: `SUM(C${head + 1}:C${last})`, result: sum("electric") };
  ws.getCell(total, 4).value = { formula: `SUM(D${head + 1}:D${last})`, result: sum("battery") };
  ws.getCell(total, 5).value = { formula: `C${total}+D${total}`, result: sum("electric") + sum("battery") };
  const ratio = overallRatio(report);
  const typed = report.batteryPercent !== null || report.battery.some((item) => item.percent !== null);
  ws.getCell(total, 6).value = typed && ratio !== null ? ratio / 100 : { formula: `IF(E${total}=0,"",D${total}/E${total})`, result: ratio === null ? "" : ratio / 100 };
  for (let row = head; row <= total; row += 1) for (let col = 1; col <= 6; col += 1) {
    const cell = ws.getCell(row, col);
    cell.border = box;
    cell.alignment = col === 2 && row > head && row < total ? { vertical: "middle" } : center;
    if (col === 6 && row > head) cell.numFmt = "0.00%";
    if (row === head || row === total) { cell.font = { bold: true, ...(row === total && col === 6 ? { color: { argb: "FFFF0000" } } : {}) }; cell.fill = fill("FFFCE4D6"); }
  }
  ws.getCell(total + 1, 1).value = `Mục tiêu: ≥ ${BATTERY_TARGET}%`;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
