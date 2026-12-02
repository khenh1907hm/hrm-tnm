import ExcelJS from "exceljs";
import { monthDays, type ManpowerSetup } from "./manpowerChart";
import { isSunday, monthsBetween, sameName, totalOn, type ManpowerDetail } from "./manpowerDetail";

/** Xuất file chi tiết theo mẫu "Month Schedule & Manpower for Sub-con": SUBCON | DETAIL OF WORKS | tháng, ngày, thứ; MAN POWER từng khu vực và TOTAL MAN POWER là công thức. */

const FONT = "Tahoma";
const FIRST = 3; // cột C = ngày đầu
const HEAD = 4;
const WEEK = ["Su", "M", "T", "W", "Th", "F", "S"];
const SUNDAY = "FFD9D9D9";
const WORK = "FFBDD7EE";
const TOTAL = "FFC6E0B4";
const AREA = "FFFFF2CC";
const colName = (index: number): string => (index > 26 ? colName(Math.floor((index - 1) / 26)) : "") + String.fromCharCode(65 + ((index - 1) % 26));
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });
const thin = { style: "thin" as const, color: { argb: "FFA6A6A6" } };
const box: Partial<ExcelJS.Borders> = { left: thin, right: thin, top: thin, bottom: thin };

/** Dòng cùng zone đứng cạnh nhau (dòng không ghi zone giữ nguyên chỗ). */
export function byZone(details: readonly ManpowerDetail[]): ManpowerDetail[] {
  const groups: ManpowerDetail[][] = [];
  for (const item of details) {
    const found = item.zone.trim() ? groups.find((group) => sameName(group[0]!.zone, item.zone)) : undefined;
    if (found) found.push(item); else groups.push([item]);
  }
  return groups.flat();
}

export async function buildDetailWorkbook(input: { setup: ManpowerSetup; details: readonly ManpowerDetail[]; from: string; to: string }): Promise<Uint8Array> {
  const { setup, details } = input;
  const months = monthsBetween(input.from, input.to).map((month) => ({ month, days: monthDays(month) }));
  const days = months.flatMap((item) => item.days);
  const last = FIRST + days.length - 1;
  const remark = last + 1;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Manpower", { views: [{ state: "frozen", xSplit: 2, ySplit: HEAD + 2, showGridLines: false }] });
  ws.getColumn(1).width = 24;
  ws.getColumn(2).width = 40;
  for (let col = FIRST; col <= last; col += 1) ws.getColumn(col).width = 3.7;
  ws.getColumn(remark).width = 12;
  const put = (row: number, col: number, value: ExcelJS.CellValue, font: Partial<ExcelJS.Font> = {}, horizontal: ExcelJS.Alignment["horizontal"] = "center", wrapText = true) => {
    const cell = ws.getCell(row, col);
    cell.value = value;
    cell.font = { name: FONT, size: 9, ...font };
    cell.alignment = { horizontal, vertical: "middle", wrapText };
    return cell;
  };
  put(1, 1, setup.projectTitle, { size: 14, bold: true }, "left", false);
  put(2, 1, "SUB-CON MAN POWER", { size: 12, bold: true }, "left", false);
  put(3, 1, [setup.subcontractor, setup.workItem].filter(Boolean).join(" - "), { bold: true }, "left", false);

  // Tháng, ngày, thứ
  ([[1, "SUBCON"], [2, "DETAIL OF WORKS"], [remark, "Remark"]] as const).forEach(([col, label]) => { ws.mergeCells(HEAD, col, HEAD + 2, col); put(HEAD, col, label, { bold: true }); });
  let col = FIRST;
  for (const { month, days: list } of months) {
    ws.mergeCells(HEAD, col, HEAD, col + list.length - 1);
    put(HEAD, col, new Date(`${month}-01T00:00:00Z`), { bold: true }).numFmt = "mmm-yyyy";
    for (const day of list) {
      put(HEAD + 1, col, day.day, { size: 8 });
      put(HEAD + 2, col, WEEK[new Date(`${day.iso}T00:00:00Z`).getUTCDay()]!, { size: 8, ...(day.sunday ? { color: { argb: "FFFF0000" } } : {}) });
      col += 1;
    }
  }

  let row = HEAD + 3;
  const totals: { row: number; items: ManpowerDetail[] }[] = [];
  for (const area of setup.areas) {
    const items = byZone(details.filter((item) => item.areaId === area.id));
    if (!items.length) continue;
    put(row, 1, setup.subcontractor, { bold: true }).alignment = { horizontal: "center", vertical: "middle", shrinkToFit: true };
    put(row, 2, area.name, { bold: true }, "left");
    for (let at = 1; at <= remark; at += 1) ws.getCell(row, at).fill = fill(AREA);
    row += 1;
    const first = row;
    items.forEach((item, index) => {
      const zone = item.zone.trim();
      const before = items[index - 1];
      if (!before || !zone || !sameName(before.zone, zone)) {
        const size = zone ? items.slice(index).findIndex((other) => !sameName(other.zone, zone)) : 1;
        const height = size === -1 ? items.length - index : size;
        if (height > 1) ws.mergeCells(row, 1, row + height - 1, 1);
        put(row, 1, zone);
      }
      put(row, 2, item.name.trim() || area.tasks.find((task) => task.id === item.taskId)?.name || "", {}, "left");
      days.forEach((day, at) => {
        const count = item.days[day.iso];
        if (count) put(row, FIRST + at, count).fill = fill(WORK);
      });
      row += 1;
    });
    put(row, 2, "MAN POWER", { bold: true }, "left");
    days.forEach((day, at) => { const name = colName(FIRST + at); put(row, FIRST + at, { formula: `SUM(${name}${first}:${name}${row - 1})`, result: totalOn(items, day.iso) }, { bold: true }); });
    for (let at = 1; at <= remark; at += 1) ws.getCell(row, at).fill = fill(TOTAL);
    totals.push({ row, items });
    row += 1;
  }
  put(row, 2, "TOTAL MAN POWER", { bold: true }, "left");
  days.forEach((day, at) => {
    const name = colName(FIRST + at);
    put(row, FIRST + at, { formula: totals.map((item) => `${name}${item.row}`).join("+") || "0", result: totals.reduce((sum, item) => sum + totalOn(item.items, day.iso), 0) }, { bold: true });
  });
  for (let at = 1; at <= remark; at += 1) ws.getCell(row, at).fill = fill(TOTAL);

  for (let line = HEAD; line <= row; line += 1) {
    ws.getRow(line).height = 18;
    for (let at = 1; at <= remark; at += 1) ws.getCell(line, at).border = box;
  }
  days.forEach((day, at) => {
    if (!isSunday(day.iso)) return;
    for (let line = HEAD + 1; line < row; line += 1) { const cell = ws.getCell(line, FIRST + at); if (cell.fill?.type !== "pattern") cell.fill = fill(SUNDAY); }
  });
  // Số 0 của dòng cộng không in, dễ nhìn như mẫu
  for (const line of [...totals.map((item) => item.row), row]) for (let at = FIRST; at <= last; at += 1) ws.getCell(line, at).numFmt = "0;-0;;@";
  ws.pageSetup = {
    paperSize: 8 as ExcelJS.PaperSize, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, horizontalCentered: true,
    printArea: `A1:${colName(remark)}${row}`, printTitlesRow: `${HEAD}:${HEAD + 2}`, margins: { left: 0.27, right: 0.27, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
  };
  return new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
}
