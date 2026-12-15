import ExcelJS from "exceljs";
import JSZip from "jszip";
import { countOn, holidaySpans, monthDays, planTotal, roman, taskCovers, taskPrefix, withHolidays, type ManpowerChart, type ManpowerSetup } from "./manpowerChart";

/** Xuất Manpower Chart theo mẫu (sheet Schedule, A4 ngang, một trang) kèm biểu đồ cột thật của Excel. */

const FIRST = 10; // cột J = ngày 1
const DAY_WIDTH = 4.6;
const FONT = "Times New Roman";
const BLUE = "FF0070C0";
const LABEL = "FF0000FF";
const RED = "FFFF0000";
const SUNDAY = "FFE7E6E6";
const HEAD = "FFEBF1DE";
const HOLIDAY = "FFF8CBAD";
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
type Side = ExcelJS.BorderStyle | undefined;
const colName = (index: number): string => (index > 26 ? colName(Math.floor((index - 1) / 26)) : "") + String.fromCharCode(65 + ((index - 1) % 26));
const fill = (argb: string): ExcelJS.Fill => ({ type: "pattern", pattern: "solid", fgColor: { argb } });

export async function buildManpowerWorkbook(input: { setup: ManpowerSetup; chart: ManpowerChart; actual: Readonly<Record<number, number>> }): Promise<Uint8Array> {
  const { setup, actual } = input;
  const chart = withHolidays(input.chart);
  const spans = holidaySpans(input.chart);
  const days = monthDays(chart.month);
  const last = FIRST + days.length - 1;
  const remark = last + 1;
  const end = remark + 1;
  const monthName = MONTHS[Number(chart.month.slice(5, 7)) - 1]!;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Schedule", { views: [{ state: "frozen", xSplit: 9, ySplit: 12, showGridLines: false }] });
  const widths = [2.12, 4.25, 3.75, 5.62, 5.62, 5.62, 5.62, 7.25, 10];
  widths.forEach((width, index) => { ws.getColumn(index + 1).width = width; });
  for (let col = FIRST; col <= last; col += 1) ws.getColumn(col).width = DAY_WIDTH;
  ws.getColumn(remark).width = 8.25;
  ws.getColumn(end).width = 1.4;

  const border = (row: number, col: number, side: { left?: Side; right?: Side; top?: Side; bottom?: Side }) => {
    const cell = ws.getCell(row, col);
    const next: Partial<ExcelJS.Borders> = { ...cell.border };
    for (const key of ["left", "right", "top", "bottom"] as const) { const style = side[key]; if (style) next[key] = { style }; }
    cell.border = next;
  };
  const put = (row: number, col: number, value: ExcelJS.CellValue, font: Partial<ExcelJS.Font> = {}, horizontal: ExcelJS.Alignment["horizontal"] = "left") => {
    const cell = ws.getCell(row, col);
    cell.value = value;
    cell.font = { name: FONT, size: 8, ...font };
    cell.alignment = { horizontal, vertical: "middle" };
    return cell;
  };

  // Đầu trang
  ([[5, "Main Contractor  :", setup.mainContractor, false], [6, "Project Title  :", setup.projectTitle, false], [7, "Work Item  :", setup.workItem, true]] as const).forEach(([row, label, value, bold]) => {
    ws.mergeCells(row, 2, row, 5);
    put(row, 2, label, { size: 9, bold: true }, "right");
    ws.mergeCells(row, 6, row, 14);
    put(row, 6, value, { size: 9, bold }).alignment = { horizontal: "left", vertical: "middle", indent: 2, shrinkToFit: true };
    ws.getRow(row).height = 15;
  });
  ws.mergeCells(5, 15, 7, last - 9);
  put(5, 15, "MANPOWER CHART", { name: "Arial", size: 30, bold: true, color: { argb: "FF0000D4" } }, "center");
  const issued = chart.issuedOn ? `${chart.issuedOn.slice(8, 10)}/${MONTHS[Number(chart.issuedOn.slice(5, 7)) - 1]}/${chart.issuedOn.slice(2, 4)}` : "";
  ([[5, "Subcontractor:", setup.subcontractor], [6, "Date:", issued], [7, "Rev.", chart.rev]] as const).forEach(([row, label, value]) => {
    ws.mergeCells(row, last - 8, row, last - 5);
    put(row, last - 8, label, { size: 9, bold: true }, "right");
    ws.mergeCells(row, last - 4, row, end);
    put(row, last - 4, value, { size: 9, bold: true }).alignment = { horizontal: "left", vertical: "middle", indent: 1, shrinkToFit: true };
  });

  // Dòng năm, tháng, ngày
  ws.mergeCells(9, 2, 12, 2);
  put(9, 2, "No.", { size: 9 }, "center");
  ws.mergeCells(9, 3, 12, 8);
  put(9, 3, "D e s c r i p t i o n", { size: 14 }, "center");
  ws.mergeCells(9, remark, 12, end);
  put(9, remark, "Remarks", { size: 9 }, "center");
  ["Year", "Month", "Monday Date", "Date No."].forEach((label, index) => { put(9 + index, 9, label, { bold: true }); ws.getRow(9 + index).height = 12; });
  ws.mergeCells(9, FIRST, 9, last);
  put(9, FIRST, Number(chart.month.slice(0, 4)), { bold: true }, "center").fill = fill(HEAD);
  ws.mergeCells(10, FIRST, 10, last);
  put(10, FIRST, monthName, { bold: true }, "center").fill = fill(HEAD);
  days.forEach((day, index) => {
    put(11, FIRST + index, new Date(`${day.iso}T00:00:00Z`), { bold: true, size: 7 }, "center").numFmt = "d-mmm";
    put(12, FIRST + index, day.day, { bold: true }, "center");
  });

  // Khu vực, công việc
  ws.getRow(13).height = 8;
  const firstBody = 14;
  let row = firstBody;
  chart.areas.forEach((area, areaIndex) => {
    ws.getRow(row).height = 12;
    put(row, 2, roman(areaIndex + 1), { color: { argb: LABEL } }, "center");
    ws.mergeCells(row, 3, row, 9);
    put(row, 3, area.name, { bold: true, color: { argb: LABEL } });
    days.forEach((day, index) => { put(row, FIRST + index, countOn(area, day.day), {}, "center"); });
    row += 1;
    area.tasks.forEach((task, taskIndex) => {
      ws.getRow(row).height = 3;
      row += 1;
      ws.getRow(row).height = 10.5;
      put(row, 2, taskIndex + 1, {}, "center");
      ws.mergeCells(row, 3, row, 9);
      put(row, 3, `${taskPrefix(taskIndex, area.tasks.length)} ${task.name}`).alignment = { horizontal: "left", vertical: "middle", shrinkToFit: true };
      days.forEach((day, index) => { if (taskCovers(task, day.day)) ws.getCell(row, FIRST + index).fill = fill(BLUE); });
      row += 1;
    });
    ws.getRow(row).height = 6.75;
    row += 1;
  });
  const lastBody = Math.max(row - 1, firstBody);
  const plan = lastBody + 1;
  const actualRow = plan + 1;
  ([[plan, "A", "TOTAL WORKER DAYS PLAN", null], [actualRow, "B", "TOTAL WORKER DAYS ACTUAL", RED], [plan + 2, "C", "MANPOWER CHART", null]] as const).forEach(([line, mark, label, color]) => {
    ws.getRow(line).height = 15;
    const font: Partial<ExcelJS.Font> = { size: 9, ...(color ? { color: { argb: color } } : {}) };
    put(line, 2, mark, font, "center");
    put(line, 4, label, font);
  });
  days.forEach((day, index) => {
    const name = colName(FIRST + index);
    put(plan, FIRST + index, { formula: `SUBTOTAL(9,${name}${firstBody}:${name}${lastBody})`, result: planTotal(chart.areas, day.day) }, {}, "center");
    put(actualRow, FIRST + index, actual[day.day] ?? null, { color: { argb: RED } }, "center");
  });
  const chartTop = plan + 3;
  const bottom = chartTop + 6;
  for (let line = chartTop; line <= bottom; line += 1) ws.getRow(line).height = 13.5;

  // Nền Chủ nhật (trừ ô đã tô công việc)
  days.forEach((day, index) => {
    if (!day.sunday) return;
    for (let line = 11; line <= actualRow; line += 1) {
      const cell = ws.getCell(line, FIRST + index);
      if (cell.fill?.type !== "pattern") cell.fill = fill(SUNDAY);
    }
  });

  // Ngày nghỉ: gộp cả khối thân bảng, ghi chú viết dọc như mẫu "TET HOLIDAY"
  for (const span of spans) {
    const from = FIRST + span.from - 1, to = FIRST + span.to - 1;
    for (let line = firstBody; line <= lastBody; line += 1) for (let col = from; col <= to; col += 1) ws.getCell(line, col).value = null;
    ws.mergeCells(firstBody, from, lastBody, to);
    const cell = ws.getCell(firstBody, from);
    cell.value = span.note;
    cell.font = { name: FONT, size: 11, bold: true, color: { argb: BLUE } };
    cell.alignment = { horizontal: "center", vertical: "middle", textRotation: 90 };
    cell.fill = fill(HOLIDAY);
    for (const line of [11, 12, plan, actualRow]) for (let col = from; col <= to; col += 1) ws.getCell(line, col).fill = fill(HOLIDAY);
  }

  // Kẻ khung
  for (let line = 9; line <= bottom; line += 1) {
    const head = line <= 12;
    const rowLine: Side = head ? "thin" : line < chartTop ? "hair" : undefined;
    for (let col = 2; col <= end; col += 1) {
      const day = col >= FIRST && col <= last;
      border(line, col, {
        top: line === 9 ? "medium" : rowLine,
        bottom: line === 12 || line === bottom ? "medium" : rowLine,
        left: col === 2 ? "medium" : col === 3 || col === FIRST || col === remark || (head && col === 9) ? "thin" : day ? "hair" : undefined,
        right: col === end ? "medium" : undefined,
      });
    }
  }
  for (let col = 2; col <= end; col += 1) { border(4, col, { top: "medium" }); border(8, col, { bottom: "medium" }); }
  for (let line = 4; line <= 8; line += 1) { border(line, 2, { left: "medium" }); border(line, end, { right: "medium" }); }
  ws.getRow(4).height = 8;
  ws.getRow(8).height = 8;

  ws.pageSetup = {
    paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 1, horizontalCentered: true,
    printArea: `B4:${colName(end)}${bottom}`, margins: { left: 0.27, right: 0.27, top: 0.4, bottom: 0.4, header: 0.2, footer: 0.2 },
  };
  const raw = new Uint8Array(await wb.xlsx.writeBuffer() as ArrayBuffer);
  const axisWidth = widths[8]!;
  return injectChart(raw, {
    plan: days.map((day) => planTotal(chart.areas, day.day)), actual: days.map((day) => actual[day.day] ?? null),
    range: (line) => `Schedule!$${colName(FIRST)}$${line}:$${colName(last)}$${line}`,
    planRow: plan, actualRow, dayRow: 12,
    anchor: { fromCol: FIRST - 2, toCol: last, fromRow: chartTop - 1, toRow: bottom },
    plotX: axisWidth / (axisWidth + DAY_WIDTH * days.length),
  });
}

type ChartInput = {
  plan: number[]; actual: (number | null)[]; range: (row: number) => string; planRow: number; actualRow: number; dayRow: number;
  anchor: { fromCol: number; toCol: number; fromRow: number; toRow: number }; plotX: number;
};

/** ExcelJS không tạo được biểu đồ: thêm drawing + chart vào file đã ghi. Trục số nằm ở cột I, mỗi cột biểu đồ thẳng với cột ngày. */
async function injectChart(xlsx: Uint8Array, input: ChartInput): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(xlsx);
  const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';
  const office = "http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const main = "http://schemas.openxmlformats.org/drawingml/2006/main";
  const chartNs = "http://schemas.openxmlformats.org/drawingml/2006/chart";
  const cache = (values: (number | null)[]) => `<c:numCache><c:formatCode>General</c:formatCode><c:ptCount val="${values.length}"/>${values.map((value, index) => (value === null ? "" : `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`)).join("")}</c:numCache>`;
  const cat = `<c:cat><c:numRef><c:f>${input.range(input.dayRow)}</c:f>${cache(input.plan.map((_, index) => index + 1))}</c:numRef></c:cat>`;
  const series = (index: number, name: string, color: string, row: number, values: (number | null)[]) => `<c:ser><c:idx val="${index}"/><c:order val="${index}"/><c:tx><c:v>${name}</c:v></c:tx><c:spPr><a:solidFill><a:srgbClr val="${color}"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></c:spPr><c:invertIfNegative val="0"/>${cat}<c:val><c:numRef><c:f>${input.range(row)}</c:f>${cache(values)}</c:numRef></c:val></c:ser>`;
  const hasActual = input.actual.some((value) => value !== null);
  const chart = `${head}<c:chartSpace xmlns:c="${chartNs}" xmlns:a="${main}" xmlns:r="${office}"><c:roundedCorners val="0"/><c:chart><c:autoTitleDeleted val="1"/><c:plotArea><c:layout><c:manualLayout><c:layoutTarget val="inner"/><c:xMode val="edge"/><c:yMode val="edge"/><c:x val="${input.plotX.toFixed(5)}"/><c:y val="0.1"/><c:w val="${(1 - input.plotX).toFixed(5)}"/><c:h val="0.82"/></c:manualLayout></c:layout>`
    + `<c:barChart><c:barDir val="col"/><c:grouping val="clustered"/><c:varyColors val="0"/>${series(0, "PLAN", "0000D4", input.planRow, input.plan)}${hasActual ? series(1, "ACTUAL", "DD0806", input.actualRow, input.actual) : ""}<c:gapWidth val="${hasActual ? 80 : 150}"/><c:axId val="771883173"/><c:axId val="173541063"/></c:barChart>`
    + `<c:catAx><c:axId val="771883173"/><c:scaling><c:orientation val="minMax"/></c:scaling><c:delete val="1"/><c:axPos val="b"/><c:majorTickMark val="none"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:crossAx val="173541063"/><c:crosses val="autoZero"/><c:auto val="1"/><c:lblAlgn val="ctr"/><c:lblOffset val="100"/><c:noMultiLvlLbl val="0"/></c:catAx>`
    + `<c:valAx><c:axId val="173541063"/><c:scaling><c:orientation val="minMax"/><c:min val="0"/></c:scaling><c:delete val="0"/><c:axPos val="l"/><c:numFmt formatCode="0" sourceLinked="0"/><c:majorTickMark val="out"/><c:minorTickMark val="none"/><c:tickLblPos val="nextTo"/><c:spPr><a:ln w="19050"><a:solidFill><a:srgbClr val="000000"/></a:solidFill></a:ln></c:spPr><c:txPr><a:bodyPr/><a:lstStyle/><a:p><a:pPr><a:defRPr sz="700"/></a:pPr><a:endParaRPr lang="en-US"/></a:p></c:txPr><c:crossAx val="771883173"/><c:crosses val="autoZero"/><c:crossBetween val="between"/></c:valAx>`
    + `<c:spPr><a:noFill/></c:spPr></c:plotArea><c:plotVisOnly val="1"/><c:dispBlanksAs val="gap"/></c:chart><c:spPr><a:noFill/><a:ln><a:noFill/></a:ln></c:spPr></c:chartSpace>`;
  const { anchor } = input;
  const point = (tag: string, col: number, row: number) => `<xdr:${tag}><xdr:col>${col}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
  const drawing = `${head}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="${main}"><xdr:twoCellAnchor>${point("from", anchor.fromCol, anchor.fromRow)}${point("to", anchor.toCol, anchor.toRow)}<xdr:graphicFrame macro=""><xdr:nvGraphicFramePr><xdr:cNvPr id="2" name="Manpower chart"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><xdr:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/></xdr:xfrm><a:graphic><a:graphicData uri="${chartNs}"><c:chart xmlns:c="${chartNs}" xmlns:r="${office}" r:id="rId1"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
  const rels = (id: string, type: string, target: string) => `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="${id}" Type="${office}/${type}" Target="${target}"/></Relationships>`;
  zip.file("xl/charts/chart1.xml", chart);
  zip.file("xl/drawings/drawing1.xml", drawing);
  zip.file("xl/drawings/_rels/drawing1.xml.rels", rels("rId1", "chart", "../charts/chart1.xml"));
  zip.file("xl/worksheets/_rels/sheet1.xml.rels", rels("rIdChart", "drawing", "../drawings/drawing1.xml"));
  const sheetPath = "xl/worksheets/sheet1.xml";
  const sheet = await zip.file(sheetPath)!.async("string");
  zip.file(sheetPath, sheet.replace("</worksheet>", `<drawing xmlns:r="${office}" r:id="rIdChart"/></worksheet>`));
  const types = await zip.file("[Content_Types].xml")!.async("string");
  zip.file("[Content_Types].xml", types.replace("</Types>", '<Override PartName="/xl/drawings/drawing1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/><Override PartName="/xl/charts/chart1.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/></Types>'));
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
