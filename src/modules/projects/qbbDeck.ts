/**
 * Mẫu QBB: báo cáo họp tháng nền xanh, khổ 16:9 (theo file "QBB ASIA - Báo cáo tháng 11 & 12 (TNM)"). Tháng báo cáo M (thực tế) và tháng kế hoạch M+1.
 * Mỗi trang là một khối trong `blocks`; QbbTemplate.blocks chọn khối và thứ tự. Danh sách dài thì tự sang trang (TT).
 */
import PptxGenJS from "pptxgenjs";
import type { ManpowerChart } from "./manpowerChart";
import { monthDays } from "./manpowerChart";
import type { DeckImage } from "./monthlyDeck";
import { attendeeCount, blank, monthNo, nextMonth, percentText, splitTools, subjectOf, type MonthlyProfile, type MonthlyReport, type Training } from "./monthlyReport";
import {
  actualOnDay, blankDays, dateText, shortMonth, machinePercent, machineRatio, planInMonth, planOnDay, qbbInfo, requirementGroups, staffMonths, sumOf, timeText,
  type QbbProject,
} from "./qbbReport";
import type { QbbTemplate } from "./reportTemplates";
import { ITEM_KEYS, ITEM_LABEL, type ToolCheck, type ToolCheckRow } from "./toolCheck";

export type QbbInput = {
  template: QbbTemplate;
  project: QbbProject;
  profile: MonthlyProfile;
  report: MonthlyReport;
  /** Manpower Chart tháng kế hoạch: chỉ để lấy ngày nghỉ. */
  chartNext: ManpowerChart | null;
  orgChart: DeckImage | null;
  toolChecks: readonly ToolCheck[];
  images: ReadonlyMap<string, DeckImage>;
  logos: { left: DeckImage | null; right: DeckImage | null };
};

type Box = { x: number; y: number; w: number; h: number };
type Slide = PptxGenJS.Slide;
type Run = PptxGenJS.TextProps;
type CellOptions = PptxGenJS.TableCellProps;

const W = 13.333, H = 7.5;
const BG = "E1FFE1", SERIF = "Times New Roman", SANS = "Arial";
const HEAD = "A3B2C1", ODD = "E0E4E8", EVEN = "F0F2F4", GRAY = "7F7F7F", RED = "FF0000", BLUE = "0000FF";
const WHITE_LINE = { type: "solid" as const, pt: 1, color: "FFFFFF" };
const BLACK_LINE = { type: "solid" as const, pt: 0.75, color: "000000" };

const pad2 = (n: number) => String(n).padStart(2, "0");
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const raw = (image: DeckImage) => image.data.replace(/^data:/, "");
const lines = (value: string) => value.split(/\r?\n/).map((line) => line.replace(/^\s*-\s*/, "").trim()).filter(Boolean);
const show = (value: number | null) => (value === null ? "" : String(value));
const pct = (value: number | null) => (value === null ? "" : percentText(value));
const chunk = <T,>(items: readonly T[], size: number): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));
/** Số dòng của đoạn chữ trong khung rộng w (inch), ước theo bề rộng trung bình. */
const lineCount = (value: string, w: number, size: number) => value.split("\n").reduce((sum, item) => sum + Math.max(1, Math.ceil(item.length * size * 0.53 / 72 / Math.max(0.2, w - 0.12))), 0);
const textHeight = (value: string, w: number, size: number) => lineCount(value, w, size) * size * 1.2 / 72;
/** Cỡ chữ lớn nhất (từ max xuống min) để chữ vừa khung. */
function sizeFor(value: string, box: { w: number; h: number }, max: number, min: number) {
  let size = max;
  while (size > min && textHeight(value, box.w, size) > box.h) size -= 0.5;
  return size;
}
function fit(image: DeckImage, box: Box): Box {
  const ratio = image.width / image.height;
  let w = box.w, h = w / ratio;
  if (h > box.h) { h = box.h; w = h * ratio; }
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}
/** Chia các mục thành trang theo chiều cao từng mục. */
function paginate<T>(items: readonly T[], height: (item: T) => number, room: number): T[][] {
  const pages: T[][] = [];
  let used = Infinity;
  for (const item of items) {
    const h = height(item);
    if (used + h > room + 1e-6) { pages.push([]); used = 0; }
    pages.at(-1)!.push(item);
    used += h;
  }
  return pages;
}
const cell = (text: string, options: CellOptions = {}): PptxGenJS.TableCell => ({ text, options: { align: "center", valign: "middle", ...options } });

export async function buildQbbDeck(input: QbbInput): Promise<Uint8Array> {
  const { profile, report } = input;
  const own = report.qbb, setup = profile.qbb;
  const M = report.month, N = nextMonth(M);
  const mm = pad2(monthNo(M)), nn = pad2(monthNo(N));
  const inM = `${mm}.${M.slice(0, 4)}`, inN = `${nn}.${N.slice(0, 4)}`;
  const info = qbbInfo(setup, input.project);
  const client = profile.clientShort.trim() || "nhà thầu chính";
  const contractor = setup.contractor.trim() || client;
  /** Tên công trình dùng trong câu chữ: bỏ chữ PROJECT ở cuối. */
  const site = info.projectName.replace(/\s+project$/i, "").trim() || "dự án";
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "TNM_16x9", width: W, height: H });
  pptx.layout = "TNM_16x9";
  pptx.title = `Báo cáo tháng ${mm} & ${nn} - ${info.projectName}`;
  pptx.company = "Thiên Nhật Minh";

  const page = (): Slide => { const s = pptx.addSlide(); s.background = { color: BG }; return s; };
  const titled = (title: string, more = false): Slide => {
    const s = page();
    const text = `${title}${more ? " (TT)" : ""}`;
    s.addText([{ text: "■ ", options: { color: "336699" } }, { text }], { x: 0.47, y: 0.04, w: W - 0.8, h: 0.43, fontFace: SERIF, fontSize: 20, bold: true, valign: "middle", margin: 0 });
    return s;
  };
  const put = (s: Slide, value: string | Run[], box: Box, options: PptxGenJS.TextPropsOptions = {}) => s.addText(value, { ...box, fontFace: SANS, fontSize: 11, color: "000000", valign: "top", margin: 0, ...options });
  const missing = (s: Slide, value: string, y = 1.2) => put(s, value, { x: 0.6, y, w: W - 1.2, h: 0.5 }, { fontSize: 14, color: GRAY });
  const picture = (s: Slide, image: DeckImage, box: Box) => { const at = fit(image, box); s.addImage({ data: raw(image), ...at }); return at; };

  const TITLE = {
    info: "1. Thông tin dự án:", org: "2. Sơ đồ tổ chức:", staff: "3. Kế hoạch nhân sự:", plan: `4. Tiến độ trong tháng ${nn}:`, requirements: `5. Báo cáo đáp ứng về yêu cầu của ${contractor}:`,
    visit: `6. Một số hình ảnh hoạt động của tháng ${inM}:`, tools: `7. IW-Một số hoạt động quan trọng của tháng ${inN}:`, quality: `8. QC-Các yêu cầu chất lượng chú ý trong tháng ${inN}`,
  };
  const roles = setup.staff.roles.filter((role) => role.name.trim());
  /** Hai hàng Kế hoạch / Thực tế của một vị trí; sáng tối xen kẽ như mẫu. */
  const staffRows = (name: string, plan: readonly string[], actual: readonly string[], size: number) => [
    [cell(name, { rowspan: 2, fill: { color: ODD }, fontSize: size }), cell("Kế hoạch", { fill: { color: ODD }, fontSize: size }), ...plan.map((text) => cell(text, { fill: { color: ODD } }))],
    [cell("Thực tế", { fill: { color: EVEN }, fontSize: size }), ...actual.map((text) => cell(text, { fill: { color: EVEN } }))],
  ];

  const blocks: Record<QbbTemplate["blocks"][number], () => void> = {
    cover: () => {
      const s = page();
      s.addText("NHÀ THẦU: THIÊN NHẬT MINH", { x: 0.15, y: 0.1, w: 9, h: 0.52, fontFace: SERIF, fontSize: 24, bold: true, color: RED, valign: "middle", margin: 0 });
      const area: Box = { x: 1.26, y: 0.69, w: 10.09, h: 6.02 };
      const main = setup.mainImage ? input.images.get(setup.mainImage) : undefined;
      const at = main ? picture(s, main, area) : area;
      if (!main) s.addText("Main Image", { ...area, fontFace: SANS, fontSize: 20, color: GRAY, align: "center", valign: "middle", fill: { color: "FFFFFF" }, line: { color: GRAY, width: 1, dashType: "dash" } });
      const name = profile.coverSubtitle.trim() || info.projectName;
      const nameBox: Box = { x: at.x + 0.2, y: at.y + at.h - 0.72, w: Math.max(3, Math.min(at.x + at.w, main ? 10.3 : W) - at.x - 0.4), h: 0.62 };
      s.addText(name, { ...nameBox, fontFace: SERIF, fontSize: sizeFor(name, nameBox, 24, 12), bold: true, color: main ? "FFFF00" : "000000", align: "center", valign: "middle", margin: 0, ...(main ? { shadow: { type: "outer", color: "000000", opacity: 0.7, blur: 3, offset: 1, angle: 45 } } : {}) });
      const product = setup.productImage ? input.images.get(setup.productImage) : undefined;
      const productArea: Box = { x: 10.37, y: 5.01, w: 2.55, h: 1.7 };
      if (product) picture(s, product, productArea);
      else s.addText("Product", { ...productArea, fontFace: SANS, fontSize: 14, color: GRAY, align: "center", valign: "middle", fill: { color: "FFFFFF" }, line: { color: GRAY, width: 1, dashType: "dash" } });
      s.addText("PRODUCT", { x: 10.37, y: 6.73, w: 2.55, h: 0.3, fontFace: SANS, fontSize: 15, bold: true, align: "center", valign: "middle", margin: 0 });
      const { date, from, to } = own.meeting;
      const time = [timeText(from), timeText(to)].filter(Boolean).join(" ~ ");
      s.addText([{ text: `Time: ${time || "…"}`, options: { breakLine: true } }, { text: `Date: ${dateText(date, "/") || "…"}` }], { x: 3.8, y: 6.76, w: 5, h: 0.68, fontFace: SERIF, fontSize: 16, align: "center", valign: "middle", margin: 0 });
    },

    agenda: () => {
      const s = page();
      s.addText("DANH MỤC THUYẾT TRÌNH", { x: 1, y: 0.4, w: W - 2, h: 0.6, fontFace: SERIF, fontSize: 32, bold: true, align: "center", valign: "middle", margin: 0 });
      const items = ["Thông tin dự án", "Sơ đồ tổ chức", `Kế hoạch nhân sự dự án – tháng ${nn}`, `Tiến độ tháng ${nn}`, `Báo cáo đáp ứng các yêu cầu của ${contractor}`,
        `Một số hình ảnh hoạt động trong tháng ${inM}`, `IW-Một số kế hoạch quan trọng trong tháng ${inN}`, `QC-Các yêu cầu chất lượng chú ý trong tháng ${inN}`];
      // Mọi dòng cùng một cỡ chữ, theo dòng dài nhất
      const size = Math.min(...items.map((text) => sizeFor(text, { w: W - 1.6, h: 0.55 }, 32, 16)));
      items.forEach((text, index) => s.addText(`${index + 1}.  ${text}`, { x: 0.85, y: 1 + index * 0.795, w: W - 1.4, h: 0.72, fontFace: SERIF, fontSize: size, bold: true, valign: "middle", margin: 0 }));
    },

    info: () => {
      const label = (text: string, options: CellOptions = {}) => cell(text, { bold: true, ...options });
      const value = (text: string, options: CellOptions = {}) => cell(text, { align: "left", bold: true, margin: [0, 0.08, 0, 0.12], ...options });
      const top: [string, string, string?][] = [["Customer name", info.customerName], ["Project name", info.projectName], ["Location", info.location], ["Schedule Installation working", info.schedule, RED]];
      const headRows = top.map(([name, text, color = "000000"]) => [label(name, { color }), value(text || "…", { color })]);
      const heights = top.map(([, text]) => Math.max(0.5, textHeight(text, 8.6, 13) + 0.18));
      const scope = profile.scope.filter((item) => item.trim());
      const rowH = (text: string) => Math.max(0.42, textHeight(text, 8.6, 13) + 0.16);
      const room = 6.35 - heights.reduce((sum, h) => sum + h, 0);
      // Trang đầu có 4 dòng thông tin; phạm vi dài thì sang trang (TT) dùng trọn trang
      const first: string[] = [];
      let used = 0;
      for (const text of scope) { if (used + rowH(text) > room) break; first.push(text); used += rowH(text); }
      const rest = scope.slice(first.length);
      // Ít mục thì thêm dòng trống cho bảng đầy trang như mẫu
      while (first.length < 9 && used + 0.45 <= room) { first.push(""); used += 0.45; }
      [first, ...paginate(rest, rowH, 6.35)].forEach((items, index) => {
        const s = titled(TITLE.info, index > 0);
        const body = items.map((text, at) => [...(at ? [] : [label("Phạm vi công việc", { rowspan: items.length, fontSize: 18 })]), value(text)]);
        s.addTable([...(index ? [] : headRows), ...body], { x: 0.31, y: 0.7, w: 12.47, colW: [3.64, 8.83], rowH: [...(index ? [] : heights), ...items.map((text) => (text ? rowH(text) : 0.45))], fontFace: SERIF, fontSize: 13, border: BLACK_LINE, fill: { color: "FFFFFF" }, margin: 0.03 });
      });
    },

    orgChart: () => {
      const s = titled(TITLE.org);
      if (!input.orgChart) { missing(s, "Chưa có sơ đồ tổ chức đã lưu của dự án (mục Org Chart & Members)."); return; }
      const area: Box = { x: 0.9, y: 0.56, w: 11.6, h: 6.75 };
      s.addShape("rect", { ...area, fill: { color: "FFFFFF" }, line: { color: "00B050", width: 1.5 } });
      picture(s, input.orgChart, { x: area.x + 0.08, y: area.y + 0.08, w: area.w - 0.16, h: area.h - 0.16 });
    },

    staffMonths: () => {
      const months = staffMonths(setup.staff, input.project, N);
      const pages = months.length <= 12 ? [months] : chunk(months, 12);
      // Vị trí nhiều thì chia trang, hàng Tổng nhân công ở trang cuối
      const groups = chunk(roles, 7);
      pages.forEach((shown, at) => (groups.length ? groups : [[]]).forEach((group, part) => {
        const last = part >= groups.length - 1;
        const s = titled(TITLE.staff, at + part > 0);
        s.addText("NHÂN SỰ CỦA CÔNG TRÌNH", { x: 2.1, y: 0.42, w: 9.1, h: 0.42, fontFace: SERIF, fontSize: 24, align: "center", valign: "middle", margin: 0 });
        const text = (month: string) => `${month.slice(5, 7)}.${month.slice(0, 4)}`;
        const body = group.flatMap((role) => staffRows(role.name, shown.map((month) => show(planInMonth(role, month))), shown.map((month) => (month > M ? "" : show(role.actual[month] ?? null))), 11));
        const total = last ? staffRows("Tổng nhân công", shown.map((month) => show(sumOf(roles.map((role) => planInMonth(role, month))))), shown.map((month) => (month > M ? "" : show(sumOf(roles.map((role) => role.actual[month] ?? null))))), 11) : [];
        const colW = (12.59 - 2.6) / Math.max(shown.length, 4);
        const rows = [[cell("Item", { colspan: 2, bold: true, fill: { color: HEAD } }), ...shown.map((month) => cell(text(month), { bold: true, fill: { color: HEAD } }))], ...body, ...total];
        s.addTable(rows, { x: 0.38, y: 0.92, w: 2.6 + colW * shown.length, colW: [1.5, 1.1, ...shown.map(() => colW)], rowH: Math.min(0.58, 6.35 / rows.length), fontFace: SERIF, fontSize: 12, border: WHITE_LINE, margin: 0.02 });
      }));
    },

    staffDays: () => {
      const days = monthDays(N), off = blankDays(setup.staff, input.project, N, input.chartNext), groups = chunk(roles, 7);
      const plan = (role: (typeof roles)[number], day: number) => planOnDay(role, own.staffDays[role.id], N, day, off);
      const actual = (role: (typeof roles)[number], day: number) => actualOnDay(own.staffDays[role.id], day, off);
      (groups.length ? groups : [[]]).forEach((group, part) => {
        const last = part >= groups.length - 1;
        const s = titled(TITLE.staff, part > 0);
        s.addText(`NHÂN SỰ CỦA THÁNG ${nn}`, { x: 2.1, y: 0.3, w: 9.1, h: 0.42, fontFace: SERIF, fontSize: 24, align: "center", valign: "middle", margin: 0 });
        const body = group.flatMap((role) => staffRows(role.name, days.map((day) => show(plan(role, day.day))), days.map((day) => show(actual(role, day.day))), 9));
        const total = last ? staffRows("Tổng nhân công", days.map((day) => show(sumOf(roles.map((role) => plan(role, day.day))))), days.map((day) => show(sumOf(roles.map((role) => actual(role, day.day))))), 9) : [];
        const fill = { color: HEAD };
        const rows = [
          [cell("Item", { colspan: 2, rowspan: 2, bold: true, fontSize: 11, fill }), cell(inN, { colspan: days.length, bold: true, fontSize: 11, fill })],
          days.map((day) => cell(String(day.day), { bold: true, fill: { color: EVEN }, color: day.sunday ? RED : "000000" })),
          ...body, ...total,
        ];
        s.addTable(rows, { x: 0.33, y: 0.8, w: 12.66, colW: [1.05, 0.76, ...days.map(() => (12.66 - 1.81) / days.length)], rowH: Math.min(0.5, 6.4 / rows.length), fontFace: SERIF, fontSize: 9, border: WHITE_LINE, margin: 0.01 });
      });
    },

    plan: () => {
      if (blank(report.planNext)) { missing(titled(TITLE.plan), `Chưa nhập kế hoạch thi công tháng ${nn}.`); return; }
      // Như file gốc: trang nào cũng cùng một tiêu đề, không ghi (TT)
      for (const item of report.planNext.filter((row) => row.area.trim() || row.text.trim() || row.photos.length)) {
        const shown = item.photos.map((path) => input.images.get(path)).filter((image): image is DeckImage => Boolean(image));
        for (const image of shown.length ? shown : [null]) {
          const s = titled(TITLE.plan);
          put(s, [{ text: "MỤC TIÊU: ", options: { bold: true } }, { text: "Mặt bằng bố trí thiết bị của khu vực." }], { x: 0.1, y: 0.5, w: W - 0.4, h: 0.25 }, { fontSize: 12 });
          const areaH = textHeight(item.area, 12.4, 12) + 0.06;
          put(s, item.area || "…", { x: 0.31, y: 0.8, w: 12.7, h: areaH }, { fontSize: 12, bold: true, underline: { style: "sng" } });
          const work = lines(item.text).join(", ");
          const body = `Công việc:\n      - Nhân lực: ${item.workers || "…"} người (Cập nhật sau theo tiến độ từng thời điểm dự án).\n      - Công việc: ${work || "…"}`;
          const size = image ? sizeFor(body, { w: 12.5, h: 1.6 }, 11, 7) : 12;
          const h = textHeight(body, 12.5, size) + 0.1;
          put(s, body, { x: 0.31, y: 0.84 + areaH, w: 12.7, h }, { fontSize: size });
          const top = 0.9 + areaH + h;
          if (image) picture(s, image, { x: 0.4, y: top, w: W - 0.8, h: H - top - 0.15 });
        }
      }
    },

    requirements: () => {
      const colW = [0.5, 3.75, 0.95, 1.4, 1.1, 1.3, 1.3, 2.42];
      const height = (row: (typeof own.requirements)[number]) => Math.max(0.4, textHeight(row.name, row.joined ? 99 : colW[1]!, 11) + 0.1, textHeight(row.remark, colW[7]!, 11) + 0.1, row.joined || row.sub ? 0 : textHeight(row.timing, colW[2]! + colW[3]!, 11) + 0.1);
      const groups = requirementGroups(own.requirements.filter((row) => row.joined || row.name.trim() || row.sub.trim())).map((rows, index) => {
        const least = rows.length > 1 || rows[0]!.sub ? textHeight(rows[0]!.timing, colW[2]!, 10) + 0.1 : 0;
        const heights = rows.map(height), lift = Math.max(0, least - heights.reduce((sum, h) => sum + h, 0)) / rows.length;
        return { no: index + 1, rows, heights: heights.map((h) => h + lift) };
      });
      const pages = paginate(groups, (group) => group.heights.reduce((sum, h) => sum + h, 0), 6.15);
      if (!pages.length) { missing(titled(TITLE.requirements), "Chưa nhập các yêu cầu."); return; }
      let stripe = 0;
      pages.forEach((shown, index) => {
        const s = titled(TITLE.requirements, index > 0);
        // Cột Thời điểm chỉ tách đôi khi trang có yêu cầu chia dòng phụ
        const halves = shown.some(({ rows }) => rows.length > 1 || rows[0]!.sub.trim());
        const wide: CellOptions = halves ? { colspan: 2 } : {};
        const head = ["Stt", "Yêu cầu", "Thời điểm", "Chỉ tiêu", `Tháng ${mm}\n(thực tế)`, `Tháng ${nn}\n(kế hoạch)`, "Remark"].map((text, col) => cell(text, { bold: true, fontSize: 13, fill: { color: HEAD }, ...(col === 2 ? wide : {}) }));
        const body = shown.flatMap(({ no, rows }) => rows.map((row, at) => {
          const fill = { color: stripe++ % 2 ? EVEN : ODD };
          const split = rows.length > 1 || Boolean(row.sub.trim());
          return [
            ...(at ? [] : [
              cell(String(no), { rowspan: rows.length, fill }), cell(row.name, { rowspan: rows.length, align: "left", fill, margin: [0, 0.05, 0, 0.08] }),
              cell(row.timing, split ? { rowspan: rows.length, fill, fontSize: 10 } : { ...wide, fill }),
            ]),
            ...(split ? [cell(row.sub, { fill })] : []),
            cell(pct(row.target), { fill }), cell(pct(row.actual), { fill, ...(row.actual !== null && row.target !== null && row.actual < row.target ? { color: RED } : {}) }), cell(pct(row.next), { fill }), cell(row.remark, { fill, align: "left", margin: [0, 0.05, 0, 0.05] }),
          ];
        }));
        s.addTable([head, ...body], { x: 0.31, y: 0.56, w: 12.72, colW: halves ? colW : [colW[0]!, colW[1]!, colW[2]! + colW[3]!, ...colW.slice(4)], rowH: [0.53, ...shown.flatMap((group) => group.heights)], fontFace: SERIF, fontSize: 11, border: WHITE_LINE, margin: 0.02 });
      });
    },

    visit: () => {
      const s = titled(TITLE.visit);
      put(s, "BGĐ nhà thầu đi check site:", { x: 0.1, y: 0.5, w: 9, h: 0.32 }, { fontFace: SERIF, fontSize: 14, bold: true, underline: { style: "sng" } });
      const photos = own.visitPhotos.flatMap((path) => input.images.get(path) ?? []);
      const cols = photos.length <= 3 ? photos.length : photos.length === 4 ? 2 : photos.length <= 6 || photos.length === 9 ? 3 : 4, rows = Math.ceil(photos.length / cols);
      const area: Box = photos.length === 1 ? { x: 1, y: 0.95, w: W - 2, h: 6.35 } : { x: 0.4, y: 0.95, w: W - 0.8, h: 6.35 }, GAP = 0.12;
      const w = (area.w - GAP * (cols - 1)) / cols, h = (area.h - GAP * (rows - 1)) / rows;
      photos.forEach((image, index) => {
        const row = Math.floor(index / cols), inRow = Math.min(cols, photos.length - row * cols);
        // Hàng cuối thiếu ảnh thì đặt giữa trang
        picture(s, image, { x: area.x + ((cols - inRow) * (w + GAP)) / 2 + (index % cols) * (w + GAP), y: area.y + row * (h + GAP), w, h });
      });
      if (!photos.length) missing(s, `Chưa có ảnh Ban Giám đốc kiểm tra công trường tháng ${inM}.`);
    },

    newTools: () => {
      const list = splitTools(input.toolChecks, M, own.toolGroup).new;
      const note = report.notes.newEquipment.trim();
      const red = list.length ? `Dưới đây là hình báo cáo của TNM nhập thiết bị điện xuống ${site} trong tháng ${mm}` : `Tháng ${mm} TNM không có thiết bị điện mới nhập xuống ${site}.`;
      const result = `Kết quả thực hiện: ${note}`.trim();
      const noteH = textHeight(result, 12.5, 11);
      toolPages(list, {
        first: (s) => {
          put(s, `Nhà thầu TNM thực hiện kiểm tra chất lượng của tất cả thiết bị điện trước khi đưa đến dự án của ${contractor}.`, { x: 0.1, y: 0.5, w: W - 0.4, h: 0.25 }, { fontSize: 12, bold: true });
          put(s, result, { x: 0.31, y: 0.8, w: 12.6, h: noteH });
          put(s, [
            { text: `Những thiết bị mới di chuyển tới công trường ${site} đảm bảo:`, options: { breakLine: true } },
            { text: `      + Lập danh sách gửi ${client} trước 1 ngày trước khi đến công trường`, options: { breakLine: true } },
            { text: "      + Được kiểm tra, dán tem TNM trước khi tới công trường", options: { breakLine: true } },
            { text: `      + Phải được AT TNM kiểm tra đo thiết bị, duyệt bởi ${client} và dán tem trước khi đưa vào công trường sử dụng` },
          ], { x: 0.31, y: 0.84 + noteH, w: 12.6, h: 0.8 });
          put(s, red, { x: 0.4, y: 1.68 + noteH, w: W - 0.8, h: 0.25 }, { color: RED, align: "center" });
        },
        top: 2.0 + noteH, tail: 0.15,
      });
    },

    oldTools: () => {
      const list = splitTools(input.toolChecks, M, own.toolGroup).old;
      const next = `Hành động tiếp theo: ${report.notes.measureNext.trim() || `Dự kiến tháng ${nn} sẽ tiến hành đo kiểm thiết bị điện của mình từ ngày 01 đến ngày 05 hàng tháng, nhà thầu TNM cũng mời ban quản lý dự án ${client} cùng tham gia, đánh giá thiết bị điện của nhà thầu TNM.`}`;
      const size = sizeFor(next, { w: 12.5, h: 0.6 }, 11, 7);
      toolPages(list, {
        first: (s) => {
          put(s, "Nhà thầu TNM tự đo kiểm thiết bị điện của mình từ ngày 01 đến ngày 05 hàng tháng", { x: 0.1, y: 0.5, w: W - 0.4, h: 0.25 }, { fontSize: 12, bold: true });
          put(s, [
            { text: "Kết quả thực hiện:", options: { breakLine: true } },
            ...(list.length ? [
              { text: `      + Tháng ${mm} nhà thầu TNM đã đo ${list.length} thiết bị điện đang dùng tại dự án và gửi báo cáo qua ${client}.`, options: { breakLine: true } },
              { text: `      + Dưới đây là 1 số hình ảnh, báo cáo chi tiết TNM đã gửi cho ban chỉ huy ${client}` },
            ] : [{ text: `      + Tháng ${mm} chưa có thiết bị cũ nào được đo trong Báo cáo thiết bị.` }]),
          ], { x: 0.31, y: 0.82, w: 12.6, h: 0.65 });
        },
        top: 1.55, tail: 0.8,
        last: (s) => put(s, next, { x: 0.31, y: 6.75, w: 12.7, h: 0.65 }, { fontSize: size, valign: "middle" }),
      });
    },

    machines: () => {
      const rows = report.battery.filter((row) => row.name.trim() && (row.electric + row.battery > 0 || row.percent !== null));
      const ratio = machineRatio(rows), target = setup.batteryTarget;
      const MAX = 14;
      (rows.length ? chunk(rows, MAX) : [[]]).forEach((shown, index, all) => {
        const s = titled(TITLE.quality, index > 0);
        put(s, "Nhà thầu lập bảng thống kê thiết bị pin hàng tháng (100%) đối với nhà máy cải tạo, và (80%) đối với nhà xưởng xây mới.", { x: 0.1, y: 0.5, w: W - 0.4, h: 0.22 }, { bold: true });
        put(s, `Dưới đây là bảng liệt kê thiết bị dùng pin của nhà thầu Thiên Nhật Minh dự kiến nhập xuống ${site} trong thời gian tới`, { x: 0.4, y: 0.76, w: W - 0.8, h: 0.22 }, { color: RED, align: "center" });
        const area: Box = { x: 0.85, y: 1.08, w: 11.63, h: 6.27 };
        s.addShape("rect", { ...area, fill: { color: "FFFFFF" }, line: { color: "0000B0", width: 2 } });
        if (input.logos.left) picture(s, input.logos.left, { x: area.x + 0.08, y: area.y + 0.06, w: 1.4, h: 0.5 });
        put(s, "LIST OF MACHINES; EQUIPMENT FOR CONSTRUCTION WORK", { x: area.x + 1.6, y: area.y + 0.1, w: area.w - 3.2, h: 0.28 }, { fontFace: SERIF, fontSize: 14, bold: true, align: "center" });
        const project = `PROJECT: ${info.projectName}`;
        put(s, project, { x: area.x + 1.6, y: area.y + 0.4, w: area.w - 3.2, h: 0.28 }, { fontFace: SERIF, fontSize: sizeFor(project, { w: area.w - 3.2, h: 0.25 }, 14, 8), bold: true, align: "center", color: BLUE });
        put(s, `${nn}/${N.slice(0, 4)}`, { x: area.x + area.w - 1.4, y: area.y + 0.5, w: 1.3, h: 0.2 }, { italic: true, align: "right" });
        const fill = { color: "9BBB59" };
        const h = (text: string, options: CellOptions = {}) => cell(text, { bold: true, fill, fontSize: 9, ...options });
        const count = (n: number) => (n ? String(n) : "");
        const last = index === all.length - 1;
        const table = [
          [h("NO.", { rowspan: 2 }), h("MACHINE/ TOOL\n(Máy, Tbị thi công)", { rowspan: 2 }), h("Type\nMã hiệu", { rowspan: 2 }), h("Unit\nĐơn vị", { rowspan: 2 }), h("Equipment for strictly control\nThiết bị cần kiểm soát nghiêm ngặt", { colspan: 2, fontSize: 8 }),
            h(shortMonth(M), { colspan: 5 }), h("Nhà thầu", { rowspan: 2 }), h("REMARKS\nGhi chú", { rowspan: 2 })],
          [h("YES"), h("NO"), h("Q'TY\nSố lượng"), h("Q'TY\nSố lượng\ndùng điện"), h("Q'TY\nSố lượng\ndùng pin"), h("Plan\ndùng điện", { color: RED }), h("Plan\ndùng pin", { color: BLUE })],
          ...shown.map((row, at) => {
            const battery = machinePercent(row);
            const plug = battery === null ? null : Math.round((100 - battery) * 100) / 100;
            return [cell(String(index * MAX + at + 1)), cell(row.name, { align: "left" }), cell(row.type ?? ""), cell(row.unit ?? "Máy"), cell(row.strict ? "O" : ""), cell(row.strict ? "" : "O"),
              cell(count(row.electric + row.battery)), cell(count(row.electric)), cell(count(row.battery)), cell(plug ? percentText(plug) : "", { color: RED }), cell(battery ? percentText(battery) : "", { color: BLUE }), cell(row.contractor ?? "TNM"), cell(row.remark ?? "")];
          }),
          ...Array.from({ length: Math.max(0, 8 - shown.length) }, () => Array.from({ length: 13 }, () => cell(""))),
          ...(last ? [[
            cell("Tỉ lệ", { colspan: 6, bold: true }), ...[rows.reduce((sum, row) => sum + row.electric + row.battery, 0), rows.reduce((sum, row) => sum + row.electric, 0), rows.reduce((sum, row) => sum + row.battery, 0)].map((n) => cell(String(n), { bold: true })),
            cell(ratio === null ? "" : percentText(Math.round((100 - ratio) * 100) / 100), { bold: true, color: RED }), cell(ratio === null ? "" : percentText(ratio), { bold: true, color: BLUE }), cell(""),
            cell(ratio === null ? "" : ratio >= target ? "Đạt" : "Chưa đạt", { bold: true, color: RED }),
          ]] : []),
        ];
        const lines = table.length - 2;
        s.addTable(table, { x: area.x + 0.05, y: area.y + 0.75, w: area.w - 0.1, colW: [0.45, 2.53, 1, 0.65, 0.8, 0.8, 0.75, 0.8, 0.8, 0.8, 0.75, 0.7, 0.7], rowH: [0.42, 0.52, ...Array.from({ length: lines }, () => Math.min(0.38, 4.45 / lines))], fontFace: SERIF, fontSize: 10, border: { type: "solid", pt: 0.5, color: "404040" }, margin: 0.02 });
      });
    },

    training: () => {
      const intro = `Nhà thầu tổ chức đào tạo các trường hợp hay mắc lỗi nhất tháng, cho công nhân của mình về cách vận hành an toàn các thiết bị cầm tay. Giáo trình theo yêu cầu ${client} và người đào tạo do chính nhà thầu tự sắp xếp.`;
      const open = () => { const s = titled(TITLE.quality); put(s, intro, { x: 0.1, y: 0.5, w: W - 0.3, h: 0.42 }); return s; };
      if (!report.trainings.length) { missing(open(), `Tháng ${mm} chưa ghi nhận buổi huấn luyện định kỳ.`); return; }
      for (const item of report.trainings) trainingPages(item, open);
    },

    thanks: () => page().addText("THANK YOU", { x: 1, y: 2.75, w: W - 2, h: 2, fontFace: SANS, fontSize: 96, bold: true, color: "FFFFFF", align: "center", valign: "middle", margin: 0, outline: { size: 1, color: "9BBB59" }, shadow: { type: "outer", color: "7F7F7F", opacity: 0.5, blur: 4, offset: 3, angle: 45 } }),
  };

  /** Bảng TOOL & MACHINE CHECK PHOTO REPORT: 2 tờ cạnh nhau một trang, mỗi thiết bị một dòng 4 ảnh. */
  function toolPages(list: readonly { check: ToolCheck; row: ToolCheckRow }[], ctx: { first: (s: Slide) => void; top: number; tail: number; last?: (s: Slide) => void }) {
    const ROW = 0.58, HEADER = 0.95, sheetW = 6.2;
    const fits = (top: number, bottom: number) => Math.max(1, Math.floor((bottom - top - HEADER) / ROW + 1e-6));
    let at = 0, index = 0;
    do {
      const s = titled(TITLE.tools, index > 0);
      if (!index) ctx.first(s);
      const top = index ? 0.6 : ctx.top;
      const left = list.length - at;
      // Trang cuối chừa chỗ cho câu Hành động tiếp theo
      const tight = fits(top, H - ctx.tail), loose = fits(top, H - 0.15);
      const per = left <= tight * 2 ? tight : Math.min(loose, Math.ceil((left - 1) / 2) || 1);
      const sheets = chunk(list.slice(at, at + per * 2), per);
      sheets.forEach((rows, side) => toolSheet(s, rows, { x: sheets.length === 1 ? (W - sheetW) / 2 : 0.35 + side * (sheetW + 0.23), y: top, w: sheetW, row: ROW }));
      at += per * 2;
      index += 1;
      if (at >= list.length) ctx.last?.(s);
    } while (at < list.length);
  }
  function toolSheet(s: Slide, rows: readonly { check: ToolCheck; row: ToolCheckRow }[], at: { x: number; y: number; w: number; row: number }) {
    const { x, y, w } = at, checks = [...new Set(rows.map((item) => item.check))];
    s.addShape("rect", { x, y, w, h: 0.95 + rows.length * at.row, fill: { color: "FFFFFF" }, line: { color: "BFBFBF", width: 0.5 } });
    if (input.logos.left) picture(s, input.logos.left, { x: x + 0.05, y: y + 0.04, w: 1, h: 0.36 });
    if (input.logos.right) picture(s, input.logos.right, { x: x + w - 1.05, y: y + 0.04, w: 1, h: 0.36 });
    put(s, "TOOL & MACHINE CHECK PHOTO REPORT", { x: x + 1.1, y: y + 0.03, w: w - 2.2, h: 0.2 }, { fontSize: 10, bold: true, align: "center", valign: "middle" });
    const by = [...new Set(checks.map((check) => check.checkedBy.trim()).filter(Boolean))].join(", ");
    const line = `Checked by: ${by || "—"}     Checking date: ${[...new Set(checks.map((check) => dmy(check.date)))].join(", ")}`;
    put(s, line, { x: x + 1.1, y: y + 0.24, w: w - 2.2, h: 0.18 }, { fontSize: sizeFor(line, { w: w - 2.2, h: 0.15 }, 8, 5), align: "center", valign: "middle" });
    const photoW = (w - 0.1 - 1.25 - 0.55 - 0.6) / 4, colW = [1.25, 0.55, photoW, photoW, photoW, photoW, 0.6];
    const top = y + 0.45, left = x + 0.05;
    const h = (text: string, options: CellOptions = {}) => cell(text, { bold: true, fontSize: 7, ...options });
    s.addTable([
      [h("Serial/ Code", { rowspan: 2 }), h("Sub con.", { rowspan: 2 }), h("Photo", { colspan: 4 }), h("Result\n(OK/NG)", { rowspan: 2 })],
      ITEM_KEYS.map((key) => h(ITEM_LABEL[key].en, { fontSize: 6, ...(key === "earthing" ? { fill: { color: "FFFF00" } } : {}) })),
      ...rows.map(({ row }) => { const name = row.serial || row.typeName; return [cell(name, { bold: true, fontSize: sizeFor(name, { w: 1.2, h: at.row - 0.1 }, 8, 5) }), cell(row.subcon || "TNM", { bold: true, fontSize: 7 }), cell(""), cell(""), cell(""), cell(""), cell(row.result, { bold: true, color: row.result === "NG" ? RED : "000000" })]; }),
    ], { x: left, y: top, w: w - 0.1, colW, rowH: [0.2, 0.25, ...rows.map(() => at.row)], fontFace: SANS, fontSize: 8, border: { type: "solid", pt: 0.5, color: "000000" }, margin: 0.01 });
    rows.forEach(({ row }, index) => ITEM_KEYS.forEach((key, k) => {
      const box: Box = { x: left + 1.8 + k * photoW, y: top + 0.45 + index * at.row, w: photoW, h: at.row };
      if (!row.items.includes(key)) { s.addShape("line", { ...box, flipV: true, line: { color: RED, width: 0.75 } }); return; }
      const image = row.photos[key] ? input.images.get(row.photos[key]!) : undefined;
      if (image) picture(s, image, { x: box.x + 0.02, y: box.y + 0.02, w: box.w - 0.04, h: box.h - 0.04 });
    }));
  }

  /** Một buổi huấn luyện theo biểu mẫu BC-04-F07: tờ trái thông tin và đề mục 1–2, tờ phải đề mục 3 và danh sách người học. */
  function trainingPages(item: Training, open: () => Slide) {
    const s = open();
    const top = 1.0, h = H - top - 0.15, w = 6.2, xs = [0.35, 6.78] as const;
    for (const x of xs) s.addShape("rect", { x, y: top, w, h, fill: { color: "FFFFFF" }, line: { color: "0000B0", width: 1.5 } });
    const photos = item.photos.map((path, index) => ({ image: input.images.get(path), subject: subjectOf(index), caption: item.captions[path]?.trim() ?? "" }));
    const pair = (subject: number, x: number, y: number, height: number) => {
      const title = `Subject ${subject + 1}/Đề mục ${subject + 1}: ${item.subjects[subject]?.trim() ?? ""}`;
      put(s, title, { x: x + 0.1, y, w: w - 0.2, h: 0.2 }, { fontSize: sizeFor(title, { w: w - 0.2, h: 0.18 }, 9, 6), bold: true, valign: "middle" });
      const shown = photos.filter((photo) => photo.subject === subject && photo.image), cols = Math.max(2, Math.ceil(shown.length / (shown.length > 2 ? 2 : 1)));
      const rows = Math.max(1, Math.ceil(shown.length / cols)), cw = (w - 0.2 - 0.1 * (cols - 1)) / cols, ch = (height - 0.24) / rows;
      if (!shown.length) { put(s, "(Chưa có ảnh)", { x: x + 0.1, y: y + 0.3, w: w - 0.2, h: 0.2 }, { fontSize: 9, color: GRAY }); return; }
      shown.forEach((photo, index) => {
        const box: Box = { x: x + 0.1 + (index % cols) * (cw + 0.1), y: y + 0.22 + Math.floor(index / cols) * ch, w: cw, h: ch - 0.26 };
        picture(s, photo.image!, box);
        put(s, photo.caption, { x: box.x, y: box.y + box.h + 0.02, w: cw, h: 0.2 }, { fontSize: sizeFor(photo.caption, { w: cw, h: 0.2 }, 8, 5), align: "center", valign: "middle" });
      });
    };
    const x = xs[0];
    if (input.logos.left) picture(s, input.logos.left, { x: x + 0.05, y: top + 0.05, w: 1, h: 0.36 });
    if (input.logos.right) picture(s, input.logos.right, { x: x + w - 1.05, y: top + 0.05, w: 1, h: 0.36 });
    put(s, [{ text: "HSE TRAINING REPORT", options: { bold: true, breakLine: true } }, { text: "BÁO CÁO HUẤN LUYỆN AN TOÀN" }], { x: x + 1.1, y: top + 0.04, w: w - 2.2, h: 0.38 }, { fontSize: 11, align: "center", valign: "middle" });
    const people = attendeeCount(item);
    const infoOf = (agenda: string) => [
      `Course/Khóa huấn luyện: ${item.topic.trim() || "…"}`, `Presenter/Người hướng dẫn: ${item.presenter.trim() || "…"}`,
      `Time/Thời gian: ${item.timeFrom || "…"} – ${item.timeTo || "…"}   Date/Ngày: ${dmy(item.date) || "…"}   Số người: ${people || "…"}`, `Nội dung: ${agenda || "…"}`,
    ].join("\n");
    // Nội dung quá dài: rút gọn cho vừa khung (bản đủ có trong file Excel BC-04-F07)
    const area = { w: w - 0.2, h: 1.1 };
    let agenda = lines(item.agenda).join("; "), body = infoOf(agenda);
    while (agenda.length > 20 && textHeight(body, area.w, 6) > area.h) { agenda = agenda.slice(0, Math.floor(agenda.length * 0.9)).trimEnd(); body = infoOf(`${agenda}…`); }
    put(s, body, { x: x + 0.1, y: top + 0.48, w: w - 0.2, h: 1.1 }, { fontSize: sizeFor(body, area, 9, 6) });
    const each = (h - 1.7) / 2;
    pair(0, x, top + 1.62, each);
    pair(1, x, top + 1.66 + each, each);
    const rowH = 0.2;
    const table = (target: Slide, from: number, rows: readonly Training["people"][number][], box: { x: number; y: number; w: number }) => target.addTable([
      ["No.", "Full Name/Họ và tên", "Company/Công ty"].map((text) => cell(text, { bold: true, fill: { color: "D9E2F3" } })),
      ...rows.map((person, index) => [cell(String(from + index + 1)), cell(person.name, { align: "left" }), cell(person.contractor.trim() || "Thiên Nhật Minh")]),
    ], { ...box, colW: [0.45, box.w - 2.35, 1.9], rowH, fontFace: SANS, fontSize: 8, border: { type: "solid", pt: 0.5, color: "000000" }, margin: 0.01 });
    pair(2, xs[1], top + 0.08, 2.75);
    put(s, `TRAINEE LIST/DANH SÁCH NGƯỜI ĐƯỢC HUẤN LUYỆN${people ? ` (${people} người)` : ""}`, { x: xs[1] + 0.1, y: top + 2.92, w: w - 0.2, h: 0.2 }, { fontSize: 9, bold: true, valign: "middle" });
    if (!item.people.length) { put(s, people ? "(Không nhập danh sách tên)" : "(Chưa nhập danh sách)", { x: xs[1] + 0.1, y: top + 3.2, w: w - 0.2, h: 0.2 }, { fontSize: 9, color: GRAY }); return; }
    const first = Math.floor((h - 3.2) / rowH) - 2;
    table(s, 0, item.people.slice(0, first), { x: xs[1] + 0.1, y: top + 3.16, w: w - 0.2 });
    chunk(item.people.slice(first), 58).forEach((part, index) => {
      const more = open();
      chunk(part, 29).forEach((rows, side) => {
        more.addShape("rect", { x: xs[side]!, y: top, w, h: 0.2 + (rows.length + 1) * rowH, fill: { color: "FFFFFF" }, line: { color: "0000B0", width: 1.5 } });
        table(more, first + index * 58 + side * 29, rows, { x: xs[side]! + 0.1, y: top + 0.1, w: w - 0.2 });
      });
    });
  }

  for (const name of input.template.blocks) blocks[name]();
  return await pptx.write({ outputType: "uint8array" }) as Uint8Array;
}
