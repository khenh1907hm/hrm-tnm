/**
 * Xuất "Báo cáo họp tháng" thành PowerPoint 16:10. Mỗi phần là một khối trong `blocks`; mẫu của dự án (reportTemplates.ts) chọn khối nào, theo thứ tự nào.
 * Mẫu Report Mega (bản Thiên Nhật Minh gửi nhà thầu chính, công trình Murata) dùng đủ các khối. Số liệu là của tháng báo cáo M;
 * các trang của tháng M+1 (III.2, IV.2, V.2) chỉ có khi đã nhập kế hoạch tháng đó:
 * bìa, I. Tổng quan, II. Sơ đồ tổ chức, III.1–2 Kế hoạch nhân sự tháng M và M+1 (Manpower Chart), IV. Vật tư thiết bị
 * (IV.1–2 xe nâng / giàn giáo tháng M và M+1, IV.3 thiết bị mới, IV.4 đo thiết bị điện, IV.5 thiết bị pin, IV.6 huấn luyện,
 * IV.7 Ban Giám đốc kiểm tra), V. Kế hoạch công việc tháng M và M+1, VI. Lập IWP. VII. Tiến độ chỉ có khi người lập bật.
 */
import PptxGenJS from "pptxgenjs";
import type { Inspection } from "../inspections/types";
import { countOn, holidayOn, holidaySpans, monthDays, planTotal, roman, taskCovers, withHolidays, type ManpowerChart, type ManpowerSetup } from "./manpowerChart";
import {
  attendeeCount, BATTERY_TARGET, blank, overallRatio, equipmentIn, monthNo, newToolsIn, nextMonth, percentText, subjectOf,
  type EquipmentRow, type MonthlyProfile, type MonthlyReport, type PlanItem, type Training,
} from "./monthlyReport";
import type { DeckBlock, MegaTemplate } from "./reportTemplates";
import { ITEM_KEYS, ITEM_LABEL, type ToolCheck, type ToolCheckRow } from "./toolCheck";

/** Đo thiết bị, BGĐ kiểm tra: chỉ lấy của tháng báo cáo. */
export const inDeckMonth = (date: string, month: string) => date.slice(0, 7) === month;
/** Mọi ảnh đo thiết bị (mỗi thiết bị tối đa 4 ảnh theo hạng mục) để dựng bảng ảnh IV.4. */
export function toolPhotoItems(checks: readonly ToolCheck[], month: string): { path: string; caption: string }[] {
  return checks.filter((check) => inDeckMonth(check.date, month)).sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((check) => check.rows.flatMap((row) => ITEM_KEYS.flatMap((key) => row.photos[key] ? [{ path: row.photos[key]!, caption: `${row.serial || row.typeName} · ${ITEM_LABEL[key].vi}` }] : [])));
}

/** Ảnh đã tải: data URL và kích thước (để giữ tỷ lệ). */
export type DeckImage = { data: string; width: number; height: number };
export type DeckInput = {
  template: MegaTemplate;
  /** start / end: thời gian công trình "10/2026" lấy từ ngày của dự án (projectPeriod). */
  project: { code: string; name: string; customerName: string; pmName: string; start: string; end: string };
  profile: MonthlyProfile;
  report: MonthlyReport;
  /** Manpower Chart tháng báo cáo (đã gộp detail) và số người thực tế theo Báo cáo ngày. */
  manpower: { chart: ManpowerChart; actual: Record<number, number> } | null;
  /** Manpower Chart tháng sau (M+1). */
  manpowerNext?: { chart: ManpowerChart; actual: Record<number, number> } | null;
  /** Đầu bảng Manpower Chart (nhà thầu chính, tên dự án, hạng mục). */
  manpowerSetup?: ManpowerSetup | null;
  orgChart: DeckImage | null;
  /** Mọi lần kiểm tra dụng cụ của dự án (để tìm thiết bị mới); slide đo thiết bị lấy các lần trong tháng báo cáo. */
  toolChecks: readonly ToolCheck[];
  /** Báo cáo Ban Giám đốc kiểm tra công trình của tháng báo cáo. */
  inspections: readonly Inspection[];
  /** Ảnh theo đường dẫn kho (ảnh báo cáo tháng, ảnh dụng cụ, ảnh kiểm tra công trình). */
  images: ReadonlyMap<string, DeckImage>;
  logos: { left: DeckImage | null; right: DeckImage | null };
  today: string;
};

const W = 10;
const H = 6.25;
/** Đáy vùng nội dung (dưới là dải xanh chân trang). */
const B = 5.7;
const BAR = "2580C3";
const BAR_LINE = "33AADD";
const BLUE = "0000FF";
const RED = "FF0000";
const FONT = "Arial";
const HEAD_FONT = "Calibri";
/** Màu bảng xe nâng / giàn giáo như mẫu. */
const EQ = { month: "C4D79B", sunday: "8DB4E2", holiday: "FFFF00" } as const;
const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

const pad2 = (n: number) => String(n).padStart(2, "0");
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : iso);
const dm = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${Number(iso.slice(8, 10))}/${Number(iso.slice(5, 7))}` : iso);
const raw = (image: DeckImage) => image.data.replace(/^data:/, "");
const lines = (value: string) => value.split(/\r?\n/).map((line) => line.trimEnd()).filter((line) => line.trim());

/** Khung chứa ảnh giữ đúng tỷ lệ, căn giữa. */
function fit(image: DeckImage, box: { x: number; y: number; w: number; h: number }) {
  const ratio = image.width / image.height;
  let w = box.w;
  let h = w / ratio;
  if (h > box.h) { h = box.h; w = h * ratio; }
  return { x: box.x + (box.w - w) / 2, y: box.y + (box.h - h) / 2, w, h };
}

export async function buildMonthlyDeck(input: DeckInput): Promise<Uint8Array> {
  const { project, profile, report } = input;
  const M = report.month;
  const N = nextMonth(M);
  const mm = pad2(monthNo(M));
  const nn = pad2(monthNo(N));
  // Tháng sau chỉ nhắc tới khi đã có kế hoạch thật của tháng đó
  const next = { people: Boolean(input.manpowerNext?.chart.areas.length), equipment: report.equipment.some((row) => row.nextCount !== null), plan: !blank(report.planNext) };
  const span = (has: boolean) => `THÁNG ${mm}${has ? ` & ${nn}` : ""}`;
  const both = next.people || next.equipment || next.plan;
  const year = M.slice(0, 4);
  const client = profile.clientShort || "nhà thầu chính";
  const pptx = new PptxGenJS();
  pptx.defineLayout({ name: "TNM_16x10", width: W, height: H });
  pptx.layout = "TNM_16x10";
  pptx.title = `Báo cáo họp tháng ${mm}/${year} - ${project.name}`;
  pptx.company = "Thiên Nhật Minh";
  let page = 0;

  const footer = (s: PptxGenJS.Slide) => {
    s.addShape(pptx.ShapeType.rect, { x: 0, y: B + 0.07, w: W, h: H - B - 0.07, fill: { color: BAR }, line: { color: BAR } });
    s.addShape(pptx.ShapeType.rect, { x: 0, y: B + 0.03, w: W, h: 0.05, fill: { color: BAR_LINE }, line: { color: BAR_LINE } });
  };
  /** Trang có thanh tiêu đề xanh chữ đen như mẫu; phần đỏ (nếu có) là chú thích trong ngoặc. */
  const slide: SlideFn = (title, red = "") => {
    const s = pptx.addSlide();
    page += 1;
    s.background = { color: "FFFFFF" };
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.4, fill: { color: BAR }, line: { color: BAR } });
    s.addText([
      { text: title, options: { color: "000000", bold: true } },
      ...(red ? [{ text: ` ${red}`, options: { color: RED, bold: true, fontSize: 13 } }] : []),
    ], { x: 0.2, y: 0, w: W - 0.3, h: 0.4, fontFace: HEAD_FONT, fontSize: 17, valign: "middle", margin: 0, fit: "shrink" });
    footer(s);
    s.addText(String(page), { x: W - 1.2, y: B + 0.15, w: 0.45, h: 0.3, fontFace: FONT, fontSize: 9, color: "D9E6F2", align: "right" });
    return s;
  };
  const para: ParaFn = (s, value, box, size = 12, color = "000000") =>
    s.addText(value, { ...box, fontFace: FONT, fontSize: size, color, valign: "top", margin: 2, paraSpaceAfter: 2, fit: "shrink" });
  const head = (text: string): PptxGenJS.TextProps => ({ text, options: { bold: true, color: BLUE } });
  const line = (text: string): PptxGenJS.TextProps => ({ text, options: { breakLine: true } });

  const ratio = overallRatio(report);
  const blocks: Record<DeckBlock, () => void> = {
    // ── Bìa ──
    cover: () => {
      const s = pptx.addSlide();
      page += 1;
      if (input.logos.left) s.addImage({ data: raw(input.logos.left), ...fit(input.logos.left, { x: 0.15, y: 0.12, w: 1.6, h: 0.55 }) });
      if (input.logos.right) s.addImage({ data: raw(input.logos.right), ...fit(input.logos.right, { x: W - 1.5, y: 0.18, w: 1.3, h: 0.45 }) });
      s.addText([{ text: profile.coverTitle, options: { breakLine: true } }, { text: profile.coverSubtitle }], { x: 0.5, y: 1, w: W - 1, h: 1.1, fontFace: HEAD_FONT, fontSize: 30, color: BLUE, align: "center", valign: "middle", fit: "shrink" });
      const toc = ["TỔNG QUAN VỀ DỰ ÁN", "SƠ ĐỒ TỔ CHỨC", `KẾ HOẠCH NHÂN SỰ ${span(next.people)}`, "KẾ HOẠCH DỰ KIẾN VẬT TƯ THIẾT BỊ VỀ DỰ ÁN", `CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG ${mm}${next.plan ? ` & KẾ HOẠCH THÁNG ${nn}` : ""}`, `LẬP IWP ${span(both)}`];
      s.addText(toc.map((item, index) => ({ text: `${roman(index + 1)}. ${item}`, options: { breakLine: true } })), { x: 0.8, y: 2.25, w: W - 1.6, h: 3.2, fontFace: HEAD_FONT, fontSize: 16, color: BLUE, italic: true, valign: "top", paraSpaceAfter: 10 });
      footer(s);
    },

    // ── I. Tổng quan: phạm vi bên trái, mặt bằng bên phải ──
    overview: () => {
      const s = slide("I. TỔNG QUAN DỰ ÁN");
      const plan = profile.sitePlan ? input.images.get(profile.sitePlan) : undefined;
      const scope = profile.scope.length ? profile.scope : ["(Chưa khai phạm vi công việc)"];
      para(s, [
        { text: "-  Phạm vi công việc của TNM:", options: { bold: true, breakLine: true, color: BLUE } },
        ...scope.map((text, index) => line(`${index + 1}. ${text}`)),
      ], { x: 0.2, y: 0.5, w: plan ? 3.4 : 9.4, h: B - 0.55 }, scope.length > 14 ? 9 : 11);
      if (plan) s.addImage({ data: raw(plan), ...fit(plan, { x: 3.7, y: 0.55, w: 6.15, h: B - 0.65 }) });
    },

    // ── II. Sơ đồ tổ chức ──
    orgChart: () => {
      const period = project.start || project.end ? `(Công trình bắt đầu từ: ${project.start || "…"} dự kiến đến ${project.end || "…"} là kết thúc công trình).` : "";
      const s = slide("II. SƠ ĐỒ TỔ CHỨC", period);
      if (input.orgChart) s.addImage({ data: raw(input.orgChart), ...fit(input.orgChart, { x: 0.3, y: 0.45, w: W - 0.6, h: B - 0.5 }) });
      else para(s, "Chưa có sơ đồ tổ chức đã lưu của dự án (mục Sơ đồ & thành viên).", { x: 0.6, y: 1, w: 8.8, h: 1 }, 14, "7F7F7F");
    },

    // ── III. Kế hoạch nhân sự ──
    manpower: () => manpowerSlides(input, input.manpower, slide, para, `III.1. KẾ HOẠCH NHÂN SỰ THÁNG ${mm}`, mm),
    manpowerNext: () => { if (next.people) manpowerSlides(input, input.manpowerNext ?? null, slide, para, `III.2. KẾ HOẠCH NHÂN SỰ THÁNG ${nn}`, nn); },

    // ── IV. Mục lục phần thiết bị ──
    equipmentIndex: () => {
      const s = slide("IV. KẾ HOẠCH DỰ KIẾN VẬT TƯ THIẾT BỊ VỀ DỰ ÁN");
      const items = [
        "IV1. Kế hoạch dự kiến thiết bị, dụng cụ và vật tư lắp đặt cho dự án.",
        "IV2. Kiểm tra thiết bị vật tư trước khi nhập vào dự án.",
        "IV3. Kiểm tra thiết bị điện trước khi nhập vào dự án.",
        "IV4. Đo thiết bị điện định kỳ hàng tháng.",
        `IV5. Thống kê thiết bị dùng pin hàng tháng${ratio === null ? "" : ` ${percentText(ratio)}`}.`,
        "IV6. Huấn luyện định kỳ hàng tháng cho công nhân.",
        "IV7. BGĐ kiểm tra định kỳ 1-2 lần hàng tháng.",
      ];
      s.addText(items.map(line), { x: 0.7, y: 0.75, w: 8.8, h: 3.4, fontFace: FONT, fontSize: 14, bold: true, color: BLUE, valign: "top", paraSpaceAfter: 7 });
    },

    // ── IV.1 Xe nâng, giàn giáo ──
    equipmentPlan: () => {
      const s = slide("IV.1. KẾ HOẠCH DỰ KIẾN THIẾT BỊ, DỤNG CỤ & VẬT TƯ LẮP ĐẶT CHO DỰ ÁN");
      const note = report.notes.equipment.trim();
      const usage = (scaffold: boolean) => {
        const used = report.equipment.filter((row) => (row.kind === "scaffold" || row.kind === "mobile") === scaffold && (row.count || Object.values(row.days).some(Boolean))).map((row) => `${Math.max(row.count, ...Object.values(row.days))} ${row.label.toLowerCase()}`);
        return used.length ? `Tháng ${mm}, nhà thầu TNM sử dụng ${used.join(", ")} tại dự án.` : `Tháng ${mm}, nhà thầu TNM chưa sử dụng ${scaffold ? "giàn giáo" : "xe nâng"} tại dự án.`;
      };
      para(s, [
        head("Mục tiêu: "), line(`Nhà thầu kiểm tra xe nâng và giàn giáo hàng tháng và gửi báo cáo cho ${client}.`),
        line(" "),
        { ...head("1. Đối với xe nâng người:"), options: { bold: true, color: BLUE, breakLine: true } },
        line(`Kết quả thực hiện: ${note || usage(false)}`),
        line(" "), line(" "),
        { ...head("2. Đối với giàn giáo."), options: { bold: true, color: BLUE, breakLine: true } },
        ...(note ? [] : [line(`Kết quả thực hiện: ${usage(true)}`)]),
        line("+ Đối với giàn giáo, nhân viên lắp dựng giàn giáo phải có chứng chỉ lắp dựng giàn giáo do bộ phận an toàn AZ cấp mới được tham gia lắp dựng giàn giáo."),
        line(`+ Trước khi thao tác trên giàn giáo công nhân phải kiểm tra giàn giáo bằng check list hằng ngày, kiểm tra giàn giáo lắp dựng đúng tiêu chuẩn ${client} mới được phép thi công.`),
      ], { x: 0.3, y: 0.55, w: 9.4, h: B - 0.7 }, 12);
    },
    // ── IV.2 Bảng xe nâng / giàn giáo theo ngày ──
    equipmentTable: () => {
      equipmentSlides(input, M, slide);
      if (next.equipment) equipmentSlides(input, N, slide);
    },

    // ── IV.3 Thiết bị mới ──
    newTools: () => {
      const s = slide("IV.3. KIỂM TRA THIẾT BỊ TRƯỚC KHI NHẬP VÀO DỰ ÁN, KIỂM SOÁT THIẾT BỊ TẠI DỰ ÁN");
      const fresh = newToolsIn(input.toolChecks, M);
      const result = report.notes.newEquipment.trim()
        || (fresh.length ? `Tháng ${mm}/${year}, nhà thầu TNM nhập thêm ${fresh.length} thiết bị vào dự án: ${fresh.join(", ")}. Các thiết bị đã được kiểm tra, đo và dán tem trước khi đưa vào sử dụng.` : `Tháng ${mm}/${year}, nhà thầu TNM không có thiết bị mới nhập vào dự án.`);
      para(s, [head("1. KẾT QUẢ THỰC HIỆN: "), line(result)], { x: 0.4, y: 0.75, w: 9.2, h: 2.4 }, 13);
      para(s, [
        line("Nếu có thiết bị mới chuyển xuống công trình, Thiên Nhật Minh sẽ:"),
        line(`+ Lập danh sách gửi ${client} trước 1 ngày trước khi đến công trường.`),
        line("+ Được kiểm tra, dán tem TNM trước khi tới công trường."),
        line(`+ Phải được AT TNM kiểm tra đo thiết bị, duyệt bởi ${client} và dán tem trước khi đưa vào công trường sử dụng.`),
      ], { x: 1, y: 3.4, w: 8.6, h: 2.1 }, 13);
    },

    // ── IV.4 Đo thiết bị điện định kỳ ──
    toolChecks: () => toolSlides(input, slide, para, { month: `${mm}/${year}`, next: `${nn}/${N.slice(0, 4)}`, client }),

    // ── IV.5 Tỷ lệ thiết bị pin ──
    battery: () => {
      const s = slide(`IV.5. THỐNG KÊ THIẾT BỊ DÙNG PIN HÀNG THÁNG${ratio === null ? "" : ` (${percentText(ratio)})`}`);
      para(s, `Dưới đây là bảng liệt kê thiết bị dùng pin của nhà thầu Thiên Nhật Minh trong tháng ${mm}.`, { x: 0.1, y: 0.45, w: 9.6, h: 0.3 }, 12);
      const info = [`Project: ${project.name}`, `PM: ${project.pmName || "…"}`, "Nội dung: Thống kê tỷ lệ dùng thiết bị pin cầm tay", `Date: ${dmy(input.today)}`, "Nhà thầu: THIÊN NHẬT MINH"];
      s.addText(info.map(line), { x: 3.4, y: 0.76, w: 5.8, h: 0.95, fontFace: HEAD_FONT, fontSize: 10, valign: "top", margin: 1 });
      const orange = { color: "FFC000" };
      const columns = ["STT", "Tên thiết bị", "Tổng số thiết bị cầm tay điện", "Tổng số thiết bị cầm tay pin", "Tổng số thiết bị", "Tỷ lệ thiết bị cầm tay dùng pin (%)"]
        .map((text) => ({ text, options: { bold: true, fill: orange, align: "center" as const, valign: "middle" as const } }));
      const body = report.battery.map((row, index) => [String(index + 1), row.name, String(row.electric), String(row.battery), String(row.electric + row.battery), percentText(row.percent)]
        .map((text, col) => ({ text, options: { align: (col === 1 ? "left" : "center") as "left" | "center", valign: "middle" as const } })));
      const electric = report.battery.reduce((sum, row) => sum + row.electric, 0);
      const battery = report.battery.reduce((sum, row) => sum + row.battery, 0);
      const verdict = ratio === null ? "—" : `${percentText(ratio)}${ratio >= BATTERY_TARGET ? " (Đạt)" : " (Chưa đạt)"}`;
      const total = [{ text: "TỔNG", options: { colspan: 2, bold: true, align: "center" as const, fill: orange } }, ...[String(electric), String(battery), String(electric + battery), verdict].map((text, index) => ({ text, options: { bold: true, align: "center" as const, fill: orange, color: index === 3 ? RED : "000000" } }))];
      const rowH = Math.min(0.36, (B - 1.85) / (body.length + 2));
      s.addTable([columns, ...body, total], { x: 0.8, y: 1.75, w: 8.4, colW: [0.45, 2.75, 1.4, 1.4, 1.1, 1.3], fontFace: HEAD_FONT, fontSize: rowH < 0.25 ? 8 : 10, border: { type: "solid", pt: 0.5, color: "000000" }, rowH, margin: 0.03 });
    },

    // ── IV.6 Huấn luyện ──
    training: () => trainingSlides(input, slide, para, { client, month: `${mm}/${year}` }),

    // ── IV.7 Ban Giám đốc kiểm tra ──
    inspections: () => inspectionSlides(input, slide, para, { client, month: `${mm}/${year}` }),

    // ── V. Công việc đã thực hiện trong tháng báo cáo, rồi kế hoạch tháng sau ──
    progress: () => progressSlides(input, slide, para, mm),
    planNext: () => { if (next.plan) planSlides(input, slide, para, report.planNext, nn, { list: "V.2. KẾ HOẠCH THI CÔNG THÁNG", detail: "V.2. KẾ HOẠCH CÔNG VIỆC THÁNG" }); },

    // ── VI. IWP: mỗi ảnh (mặt bằng, chi tiết biện pháp) một trang, ảnh to hết mức ──
    iwp: () => {
      const title = `VI. LẬP IWP ${span(both)}`;
      const note = report.iwp.note.trim();
      const value = note || (report.iwp.needed ? `${span(both).replace("THÁNG", "Tháng")} TNM lập biện pháp IWP theo danh sách kỹ sư ${client} đề ra.` : `Theo danh sách làm IWP kỹ sư ${client} đề ra, thì ${span(both).replace("THÁNG", "tháng")} TNM không có lập biện pháp IWP.`);
      const shown = report.iwp.photos.map((path) => input.images.get(path)).filter((image): image is DeckImage => Boolean(image));
      const first = shown[0] && note ? besideText(shown[0], note, 12) : null;
      let count = 0;
      const page = () => slide(count++ ? `${title} (TT)` : title);
      // Không có ảnh, hoặc chữ dài tới mức ảnh bị nhỏ: chữ một trang riêng
      if (!shown.length || (note && !first)) para(page(), value, { x: 0.5, y: 0.7, w: 9, h: B - 0.9 }, 14);
      shown.forEach((image, index) => {
        const s = page();
        if (index || !first) { s.addImage({ data: raw(image), ...fit(image, FULL) }); return; }
        para(s, value, first.text, 12);
        s.addImage({ data: raw(image), ...first.image });
      });
    },
  };
  for (const name of input.template.blocks) blocks[name]();

  const out = await pptx.write({ outputType: "uint8array" });
  return out as Uint8Array;
}

type Box = { x: number; y: number; w: number; h: number };
type SlideFn = (title: string, red?: string) => PptxGenJS.Slide;
type ParaFn = (s: PptxGenJS.Slide, value: string | PptxGenJS.TextProps[], box: Box, size?: number, color?: string) => PptxGenJS.Slide;

/** Vùng dưới thanh tiêu đề, dùng gần hết trang cho một ảnh. */
const FULL: Box = { x: 0.08, y: 0.45, w: W - 0.16, h: B - 0.47 };
/** Chiều cao cần cho đoạn chữ trong khung rộng w (inch), ước theo bề rộng trung bình của chữ Arial. */
const textHeight = (value: string, w: number, size: number) => value.split("\n").reduce((sum, item) => sum + Math.max(1, Math.ceil(item.length * size * 0.54 / 72 / (w - 0.1))), 0) * size * 1.25 / 72 + 0.1;
/** Đặt chữ phía trên hoặc bên trái ảnh, chọn cách nào ảnh to hơn; null: cách nào ảnh cũng nhỏ hơn một nửa khi đứng riêng. */
export function besideText(image: DeckImage, value: string, size: number): { text: Box; image: Box } | null {
  const area = (box: Box) => box.w * box.h;
  const found: { text: Box; image: Box }[] = [];
  const top = textHeight(value, FULL.w, size);
  if (top < FULL.h - 1) found.push({ text: { ...FULL, h: top }, image: fit(image, { ...FULL, y: FULL.y + top + 0.04, h: FULL.h - top - 0.04 }) });
  for (const w of [2, 2.6, 3.2]) if (textHeight(value, w, size) <= FULL.h) found.push({ text: { ...FULL, w }, image: fit(image, { ...FULL, x: FULL.x + w + 0.08, w: FULL.w - w - 0.08 }) });
  const best = found.sort((a, b) => area(b.image) - area(a.image))[0];
  return best && area(best.image) >= area(fit(image, FULL)) / 2 ? best : null;
}
/** Xếp ảnh theo số cột nào cho ảnh to nhất. */
function bigPhotos(s: PptxGenJS.Slide, images: readonly DeckImage[], box: Box) {
  const gap = 0.08;
  const place = (cols: number) => {
    const rows = Math.ceil(images.length / cols), wide = (box.w - gap * (cols - 1)) / cols, h = (box.h - gap * (rows - 1)) / rows;
    // Cột vừa bằng ảnh rộng nhất, cả khối nằm giữa trang
    const w = Math.max(...images.map((image) => fit(image, { x: 0, y: 0, w: wide, h }).w)), left = box.x + (box.w - w * cols - gap * (cols - 1)) / 2;
    return images.map((image, index) => {
      const row = Math.floor(index / cols), alone = row === rows - 1 ? images.length - row * cols : cols;
      return fit(image, { x: left + (index % cols) * (w + gap) + (cols - alone) * (w + gap) / 2, y: box.y + row * (h + gap), w, h });
    });
  };
  const size = (boxes: readonly Box[]) => boxes.reduce((sum, item) => sum + item.w * item.h, 0);
  const best = images.map((_, index) => place(index + 1)).sort((a, b) => size(b) - size(a))[0] ?? [];
  images.forEach((image, index) => s.addImage({ data: raw(image), ...best[index]! }));
}

/** V.1 Công việc đã thực hiện: một trang liệt kê khu vực và việc đã làm, rồi khu vực nào có ảnh thì thêm một trang ảnh lớn. */
function progressSlides(input: DeckInput, slide: SlideFn, para: ParaFn, month: string) {
  const items = input.report.progress.filter((item) => item.area.trim() || item.text.trim() || item.photos.length);
  const s = slide(`V. CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG ${month}`);
  if (!items.length) { para(s, `Chưa nhập công việc đã thực hiện tháng ${month}.`, { x: 0.4, y: 0.6, w: 9.2, h: 0.5 }, 13, "7F7F7F"); return; }
  const work = (index: number): PptxGenJS.TextProps => ({ text: `Công việc ${index + 1}:`, options: { bold: true, underline: { style: "sng" }, color: BLUE } });
  const done = (text: string) => lines(text).map((item, at) => item.replace(/^-\s*/, "").replace(/^Đã /, at ? "đã " : "Đã ")).join(", ");
  const rows = items.reduce((sum, item) => sum + 1 + Math.ceil(done(item.text).length / 105), 0);
  s.addText(items.flatMap((item, index) => [work(index), { text: ` ${item.area}`, options: { bold: true, color: BLUE, breakLine: true } }, ...(done(item.text) ? [{ text: `- ${done(item.text)}`, options: { breakLine: true } }] : [])]), { x: 0.1, y: 0.5, w: 9.7, h: B - 0.6, fontFace: FONT, fontSize: rows > 28 ? 8 : rows > 20 ? 10 : 12, color: "000000", valign: "top", paraSpaceAfter: rows > 14 ? 2 : 5, fit: "shrink" });
  let count = 0;
  items.forEach((item, index) => {
    const shown = item.photos.map((path) => input.images.get(path)).filter((image): image is DeckImage => Boolean(image));
    if (!shown.length) return;
    const d = slide(`V.1. CÔNG VIỆC ĐÃ THỰC HIỆN THÁNG ${month}${count++ ? " (TT)" : ""}`);
    const body = done(item.text), h = 0.3 + (body ? textHeight(`- ${body}`, 9.7, 12) : 0);
    para(d, [work(index), { text: ` ${item.area}`, options: { bold: true, color: BLUE, breakLine: true } }, ...(body ? [{ text: `- ${body}` }] : [])], { x: 0.1, y: 0.43, w: 9.7, h }, 12);
    bigPhotos(d, shown, { x: 0.1, y: 0.46 + h, w: W - 0.2, h: B - 0.48 - h });
  });
}

/** Lưới ảnh (1–2 ảnh một hàng, nhiều hơn thì 2 cột), chú giải nền vàng dưới ảnh nếu có. */
function photoGrid(s: PptxGenJS.Slide, items: readonly { image: DeckImage; caption: string }[], box: Box) {
  if (!items.length) return;
  const gap = 0.12;
  const cols = items.length === 1 ? 1 : 2;
  const rows = Math.ceil(items.length / cols);
  const captionH = items.some((item) => item.caption) ? 0.26 : 0;
  const cw = (box.w - gap * (cols - 1)) / cols;
  const ch = (box.h - gap * (rows - 1)) / rows - captionH;
  items.forEach(({ image, caption }, index) => {
    const x = box.x + (index % cols) * (cw + gap);
    const y = box.y + Math.floor(index / cols) * (ch + captionH + gap);
    s.addImage({ data: raw(image), ...fit(image, { x, y, w: cw, h: ch }) });
    if (caption) s.addText(caption, { x, y: y + ch, w: cw, h: captionH, fontFace: HEAD_FONT, fontSize: 8, align: "center", valign: "middle", margin: 1, fill: { color: "FFFFCC" }, fit: "shrink" });
  });
}

/** V. Kế hoạch: một trang liệt kê các công việc, rồi mỗi công việc một trang cho từng bản vẽ (không có bản vẽ vẫn có một trang). */
function planSlides(input: DeckInput, slide: SlideFn, para: ParaFn, items: readonly PlanItem[], month: string, titles: { list: string; detail: string }) {
  const s = slide(`${titles.list} ${month}`);
  if (!items.length) { para(s, `Chưa nhập kế hoạch thi công tháng ${month}.`, { x: 0.4, y: 0.6, w: 9.2, h: 0.5 }, 13, "7F7F7F"); return; }
  const work = (index: number): PptxGenJS.TextProps => ({ text: `Công việc ${index + 1}:`, options: { bold: true, underline: { style: "sng" }, color: BLUE } });
  s.addText(items.flatMap((item, index) => [work(index), { text: ` ${item.area}`, options: { bold: true, color: BLUE, breakLine: true } }]), { x: 0.1, y: 0.5, w: 9.7, h: B - 0.6, fontFace: FONT, fontSize: items.length > 14 ? 9 : 12, valign: "top", paraSpaceAfter: items.length > 10 ? 3 : 10, fit: "shrink" });
  let count = 0;
  items.forEach((item, index) => {
    const shown = item.photos.map((path) => input.images.get(path)).filter((image): image is DeckImage => Boolean(image));
    const body = lines(item.text).map((text) => text.replace(/^-\s*/, "")).join(", ");
    (shown.length ? shown : [null]).forEach((image) => {
      const d = slide(`${titles.detail} ${month}${count++ ? " (TT)" : ""}`);
      para(d, [
        work(index), { text: ` ${item.area}`, options: { bold: true, color: BLUE, breakLine: true } },
        { text: `- Nhân lực: ${item.workers || "…"} (người)${body ? `. ${body}` : "."}` },
      ], { x: 0.1, y: 0.43, w: 9.7, h: image ? 0.75 : 4 }, 12);
      if (image) d.addImage({ data: raw(image), ...fit(image, { x: 0.3, y: 1.22, w: W - 0.6, h: B - 1.27 }) });
    });
  });
}

/** III. Manpower Chart: đầu bảng, khu vực / công việc theo ngày (tô xanh ngày làm), tổng kế hoạch / thực tế và biểu đồ cột. */
function manpowerSlides(input: DeckInput, source: DeckInput["manpower"], slide: SlideFn, para: ParaFn, title: string, month: string) {
  if (!source || !source.chart.areas.length) { para(slide(title), `Chưa có Manpower Chart tháng ${month}.`, { x: 0.5, y: 0.7, w: 9, h: 0.5 }, 13, "7F7F7F"); return; }
  const spans = holidaySpans(source.chart);
  const chart = withHolidays(source.chart);
  const actual = source.actual;
  const days = monthDays(chart.month);
  const dayW = (W - 0.4 - 2.6) / days.length;
  const sunday = (day: number) => days[day - 1]?.sunday;
  const cell = (text: string, opts: Record<string, unknown> = {}) => ({ text, options: { align: "center" as const, valign: "middle" as const, ...opts } });
  const green = { color: "EBF1DE" };
  const gray = { color: "E7E6E6" };
  const headRow = [cell("No.", { bold: true, fill: green }), cell("Description", { bold: true, fill: green }), ...days.map((day) => cell(String(day.day), { bold: true, fill: day.sunday ? gray : green }))];
  const body: ReturnType<typeof cell>[][] = [];
  chart.areas.forEach((area, index) => {
    body.push([cell(roman(index + 1), { bold: true, color: BLUE }), cell(area.name, { bold: true, align: "left", color: BLUE }), ...days.map((day) => cell(String(countOn(area, day.day) || ""), { bold: true, ...(sunday(day.day) ? { fill: gray } : {}) }))]);
    area.tasks.forEach((task, t) => body.push([cell(String(t + 1)), cell(task.name, { align: "left" }), ...days.map((day) => cell("", { fill: { color: taskCovers(task, day.day) ? "0070C0" : sunday(day.day) ? gray.color : "FFFFFF" } }))]));
  });
  const hasActual = Object.keys(actual).length > 0;
  const totals = [
    [cell("A"), cell("TOTAL WORKER DAYS PLAN", { align: "left" }), ...days.map((day) => cell(String(planTotal(chart.areas, day.day) || "")))],
    [cell("B", { color: RED }), cell("TOTAL WORKER DAYS ACTUAL", { align: "left", color: RED }), ...days.map((day) => cell(String(actual[day.day] || ""), { color: RED }))],
  ];
  const top = 1.0;
  // Chỉ dư vài dòng thì ép dòng thấp lại cho vừa một trang, khỏi có trang chỉ còn một dòng tổng
  const tight = (B - top - 0.05) / (body.length + totals.length + 1) - 0.012;
  const rowH = tight >= 0.17 ? 0.17 : tight >= 0.125 ? tight : 0.17;
  const table = { x: 0.2, w: W - 0.4, colW: [0.3, 2.3, ...days.map(() => dayW)], rowH, fontFace: FONT, fontSize: 5.5, border: { type: "solid" as const, pt: 0.3, color: "A6A6A6" }, margin: 0.01 };
  const setup = input.manpowerSetup;
  const banner = (s: PptxGenJS.Slide) => {
    const left = [`Main Contractor: ${setup?.mainContractor || input.project.customerName}`, `Project Title: ${setup?.projectTitle || input.project.name}`, `Work Item: ${setup?.workItem || ""}`];
    const right = [`Subcontractor: ${setup?.subcontractor || "THIEN NHAT MINH Co. Ltd"}`, `Date: ${dmy(chart.issuedOn)}`, `Rev.: ${chart.rev}`];
    s.addText(left.map((text) => ({ text, options: { breakLine: true } })), { x: 0.2, y: 0.48, w: 3, h: 0.48, fontFace: FONT, fontSize: 7, bold: true, valign: "middle", margin: 0, fit: "shrink" });
    s.addText("MANPOWER CHART", { x: 3.2, y: 0.48, w: 3.8, h: 0.48, fontFace: FONT, fontSize: 20, bold: true, color: "0000D4", align: "center", valign: "middle", margin: 0 });
    s.addText(right.map((text) => ({ text, options: { breakLine: true } })), { x: 7.1, y: 0.48, w: 2.7, h: 0.48, fontFace: FONT, fontSize: 7, bold: true, valign: "middle", margin: 0, fit: "shrink" });
  };
  // Tự chia trang: mỗi trang có đầu bảng và (nếu có ngày nghỉ) một khối gộp dọc ghi chú; hai dòng tổng ở trang cuối
  const perSlide = Math.floor((B - top - 0.05) / (rowH + 0.012) + 1e-6) - 1;
  const together = body.length + totals.length + 1 <= 15;
  const all = [...body, ...totals];
  let s = slide(title);
  let used = 0;
  for (let at = 0, page = 0; at < all.length; at += perSlide, page += 1) {
    if (page) s = slide(`${title} (TT)`);
    banner(s);
    const part = all.slice(at, at + perSlide);
    const bodyRows = Math.max(0, Math.min(part.length, body.length - at));
    const rows = part.map((row, index) => index >= bodyRows ? row : row.flatMap((value, col) => {
      const span = col >= 2 ? holidayOn(spans, col - 1) : undefined;
      if (!span) return [value];
      if (index || col - 1 !== span.from) return [];
      return [cell(span.note, { bold: true, fontSize: 9, color: "0070C0", fill: { color: "E4DFEC" }, textDirection: "vert270", colspan: span.to - span.from + 1, rowspan: bodyRows })];
    }));
    s.addTable([headRow, ...rows], { ...table, y: top });
    used = part.length + 1;
  }
  if (!together) { s = slide(`${title} (TT)`); banner(s); }
  const chartTop = together ? top + used * (rowH + 0.012) + 0.05 : top;
  const labels = days.map((day) => String(day.day));
  const series = [{ name: "PLAN", labels, values: days.map((day) => planTotal(chart.areas, day.day)) }];
  if (hasActual) series.push({ name: "ACTUAL", labels, values: days.map((day) => actual[day.day] ?? 0) });
  s.addChart("bar", series, {
    // Cùng trang với bảng thì vùng vẽ thẳng với các cột ngày; đứng một mình thì nằm giữa trang
    x: 0.2, y: chartTop, w: W - 0.4, h: B - chartTop, barDir: "col", barGrouping: "clustered", barGapWidthPct: 80, chartColors: hasActual ? ["0000A8", "DD0806"] : ["0000A8"],
    layout: together ? { x: 2.6 / (W - 0.4), y: 0.05, w: 1 - 2.6 / (W - 0.4), h: 0.75 } : { x: 0.05, y: 0.05, w: 0.9, h: 0.8 },
    showLegend: hasActual, legendPos: "b", legendFontSize: 8, catAxisLabelFontSize: 7, valAxisLabelFontSize: 7, showValue: false,
  });
}

/** IV.2 Bảng xe nâng / giàn giáo theo ngày của một tháng, tối đa 3 bảng một trang như mẫu; ngày nghỉ lấy từ Manpower Chart. */
function equipmentSlides(input: DeckInput, month: string, slide: SlideFn) {
  const days = monthDays(month);
  const [y, m] = month.split("-").map(Number) as [number, number];
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const chart = [input.manpower?.chart, input.manpowerNext?.chart].find((item) => item?.month === month);
  const spans = chart ? holidaySpans(chart) : [];
  // Tháng sau: chỉ các thiết bị đã nhập số dự kiến
  const rows = input.report.equipment.filter((row) => month === input.report.month || row.nextCount !== null);
  const groups: (readonly EquipmentRow[])[] = rows.length ? Array.from({ length: Math.ceil(rows.length / 3) }, (_, index) => rows.slice(index * 3, index * 3 + 3)) : [[]];
  groups.forEach((group, groupIndex) => {
    const s = slide("IV.2. KẾ HOẠCH DỰ KIẾN THIẾT BỊ, DỤNG CỤ & VẬT TƯ LẮP ĐẶT CHO DỰ ÁN (TT)");
    if (!group.length) { s.addText(`Tháng ${pad2(m)} TNM không sử dụng xe nâng, giàn giáo.`, { x: 0.5, y: 0.7, w: 9, h: 0.5, fontFace: FONT, fontSize: 13 }); return; }
    s.addText(`Dưới đây là bảng thống kê số lượng xe nâng và giàn giáo sử dụng trong tháng ${pad2(m)}`, { x: 0.1, y: 0.5, w: 9.8, h: 0.4, fontFace: FONT, fontSize: 14, bold: true, align: "center", margin: 0 });
    const dayW = (W - 0.3 - 0.65 - 0.75) / days.length;
    group.forEach((row, index) => {
      const top = 1.0 + index * 1.56;
      const none = days.every((day) => !equipmentIn(row, input.report.month, month, day.day));
      s.addText(`${groupIndex * 3 + index + 1}. Danh sách sử dụng ${row.label}${none ? ` (Tháng ${pad2(m)} nhà thầu TNM chưa sử dụng)` : ""}`, { x: 0.25, y: top, w: 9.5, h: 0.25, fontFace: HEAD_FONT, fontSize: 12, color: BLUE, bold: true, margin: 0 });
      const c = (text: string, opts: Record<string, unknown> = {}) => ({ text, options: { align: "center" as const, valign: "middle" as const, ...opts } });
      const shade = (day: { sunday: boolean }) => ({ fill: { color: day.sunday ? EQ.sunday : "FFFFFF" } });
      const table = [
        [c(`${monthName}-${String(y).slice(2)}`, { colspan: days.length + 1, bold: true, fontSize: 9, fill: { color: EQ.month } }), c("REMARK", { rowspan: 3 })],
        [c("Subcon", { rowspan: 2 }), ...days.map((day) => c(String(day.day), shade(day)))],
        days.map((day) => c(WEEK[new Date(`${day.iso}T00:00:00Z`).getUTCDay()]!, shade(day))),
        [c("TNM"), ...days.map((day) => holidayOn(spans, day.day) ? c("", { fill: { color: EQ.holiday } }) : c(String(equipmentIn(row, input.report.month, month, day.day) ?? ""))), c(row.remark || "")],
      ];
      s.addTable(table, { x: 0.15, y: top + 0.3, w: W - 0.3, colW: [0.65, ...days.map(() => dayW), 0.75], rowH: [0.22, 0.22, 0.22, 0.32], fontFace: FONT, fontSize: 6, border: { type: "solid", pt: 0.4, color: "595959" }, margin: 0.01 });
    });
  });
}

/** IV.6 Huấn luyện: mỗi buổi một trang — trang đầu Báo cáo huấn luyện (BC-04-F07) thu gọn bên trái, ảnh theo đề mục bên phải; ảnh thứ 5 trở đi sang trang (TT). */
function trainingSlides(input: DeckInput, slide: SlideFn, para: ParaFn, ctx: { client: string; month: string }) {
  const title = "IV.6. HUẤN LUYỆN THIẾT BỊ ĐỊNH KỲ HÀNG THÁNG CHO CÔNG NHÂN";
  const head = (text: string): PptxGenJS.TextProps => ({ text, options: { bold: true, color: BLUE } });
  const goal = [head("1. MỤC TIÊU: "), { text: `Nhà thầu sẽ tổ chức đào tạo định kỳ hàng tháng cho công nhân của mình tại dự án. Giáo trình theo yêu cầu ${ctx.client} và người đào tạo do chính nhà thầu tự sắp xếp.` }];
  const next = input.report.notes.trainingNext.trim() || `Dự kiến tháng tới, nhà thầu TNM sẽ huấn luyện thiết bị điện, loại thiết bị điện được huấn luyện theo đề xuất ${ctx.client}.`;
  const action = (s: PptxGenJS.Slide) => para(s, [head("3. HÀNH ĐỘNG TIẾP THEO: "), { text: next }], { x: 0.1, y: B - 0.45, w: 9.8, h: 0.42 }, 10);
  const list = input.report.trainings;
  if (!list.length) {
    const s = slide(title);
    para(s, goal, { x: 0.1, y: 0.45, w: 9.8, h: 0.45 }, 10);
    para(s, [head("2. KẾT QUẢ THỰC HIỆN: "), { text: `Tháng ${ctx.month} chưa ghi nhận buổi huấn luyện định kỳ.` }], { x: 0.1, y: 0.95, w: 9.8, h: 0.4 }, 11);
    action(s);
    return;
  }
  let shownPages = 0;
  for (const item of list) {
    const photos = item.photos.flatMap((path, index) => {
      const image = input.images.get(path);
      return image ? [{ image, caption: item.captions[path]?.trim() || item.subjects[subjectOf(index)]?.trim() || "" }] : [];
    });
    const s = slide(shownPages++ ? `${title} (TT)` : title);
    para(s, goal, { x: 0.1, y: 0.43, w: 9.8, h: 0.42 }, 9);
    const count = attendeeCount(item);
    para(s, [head("2. KẾT QUẢ THỰC HIỆN: "), { text: `- Ngày ${dmy(item.date)} nhà thầu TNM tiến hành huấn luyện ${item.topic.trim().replace(/^huấn luyện\s+/i, "") || "…"}${count ? ` (${count} người tham gia)` : ""}. Dưới đây là 1 số hình ảnh đã báo cáo qua ${ctx.client}.` }], { x: 0.1, y: 0.86, w: 9.8, h: 0.42 }, 10);
    const top = 1.33;
    const height = B - 0.5 - top;
    trainingForm(s, input, item, { x: 0.12, y: top, w: 4.75, h: height });
    if (photos.length) photoGrid(s, photos.slice(0, 4), { x: 5.05, y: top, w: 4.8, h: height });
    else para(s, "(Chưa có ảnh huấn luyện)", { x: 5.05, y: top, w: 4.8, h: 0.4 }, 10, "7F7F7F");
    action(s);
    if (photos.length > 4) { shownPages += 1; photoGrid(slide(`${title} (TT)`), photos.slice(4), { x: 0.4, y: 0.55, w: 9.2, h: B - 0.65 }); }
  }
}

/** Trang đầu Báo cáo huấn luyện thu gọn, cùng bố cục file Excel BC-04-F07. */
function trainingForm(s: PptxGenJS.Slide, input: DeckInput, item: Training, box: Box) {
  const text = (value: string, y: number, h: number, opts: PptxGenJS.TextPropsOptions = {}) => s.addText(value, { x: box.x, y: box.y + y, w: box.w, h, fontFace: "Tahoma", fontSize: 7.5, valign: "middle", margin: [0, 3, 0, 3], fit: "shrink", ...opts });
  if (input.logos.left) s.addImage({ data: raw(input.logos.left), ...fit(input.logos.left, { x: box.x, y: box.y, w: 0.9, h: 0.34 }) });
  if (input.logos.right) s.addImage({ data: raw(input.logos.right), ...fit(input.logos.right, { x: box.x + box.w - 0.9, y: box.y, w: 0.9, h: 0.3 }) });
  text("TRAINING REPORT", 0, 0.18, { bold: true, fontSize: 9, align: "center" });
  text("BÁO CÁO HUẤN LUYỆN", 0.17, 0.17, { fontSize: 9, align: "center" });
  s.addText(input.project.name.toUpperCase(), { x: box.x + 1.1, y: box.y + 0.36, w: box.w - 2.2, h: 0.2, fontFace: "Tahoma", fontSize: 7, align: "center", valign: "middle", margin: 0, fill: { color: "FFFFCC" }, fit: "shrink" });
  const band = { bold: true, fill: { color: "BFBFBF" } };
  const pale = { fill: { color: "FFFFCC" } };
  text("I. GENERAL INFORMATION/THÔNG TIN CHUNG", 0.66, 0.2, band);
  text(`1   Presenter/Người hướng dẫn: ${item.presenter || "…"}`, 0.88, 0.24, pale);
  text(`2   Time/Thời gian tổ chức: From/Từ ${item.timeFrom || "…"} To/Đến ${item.timeTo || "…"}   Date: ${dmy(item.date)}`, 1.12, 0.24, pale);
  text("II. AGENDA/ NỘI DUNG ĐÀO TẠO CHÍNH", 1.44, 0.2, band);
  text(item.agenda.trim() || item.topic || "…", 1.67, 1.05, { valign: "top" });
  text("III. BÁO CÁO ĐÀO TẠO", 2.78, 0.2, band);
  const subjects = item.subjects.flatMap((subject, index) => subject.trim() ? [`${index + 1}. ${subject.trim()}`] : []);
  text(subjects.join("\n") || "Hình ảnh huấn luyện bên cạnh.", 3.0, Math.max(0.3, box.h - 3.0), { valign: "top" });
}

/** Bảng ảnh đo thiết bị (mẫu TOOL & MACHINE CHECK PHOTO REPORT) cắt dọc thành 3 cột một trang. */
const STRIP = { gap: 0.12, head: 0.26, row: 0.37, block: 0.42 } as const;
const STRIP_W = (W - 0.2 - 2 * STRIP.gap) / 3;
const STRIP_COLS = (() => {
  const photo = (STRIP_W - 0.62 - 0.32 - 0.36) / 4;
  return [0.62, 0.32, photo, photo, photo, photo, 0.36];
})();

type ToolStrip = { check: ToolCheck; rows: ToolCheckRow[]; block: boolean };

/** Chia các thiết bị thành từng cột dọc: mỗi lần đo bắt đầu một cột mới có đầu phiếu (logo, người kiểm tra, ngày đo). */
function packToolStrips(checks: readonly ToolCheck[], top: number, bottom: number, from: { check: number; row: number }) {
  const strips: ToolStrip[] = [];
  let { check, row } = from;
  while (strips.length < 3 && check < checks.length) {
    const current = checks[check]!;
    if (row >= current.rows.length) { check += 1; row = 0; continue; }
    const block = row === 0;
    const room = Math.max(1, Math.floor((bottom - top - STRIP.head - (block ? STRIP.block : 0)) / STRIP.row));
    const rows = current.rows.slice(row, row + room);
    strips.push({ check: current, rows, block });
    row += rows.length;
    if (row >= current.rows.length) { check += 1; row = 0; }
  }
  return { strips, next: { check, row } };
}

/** Vẽ một cột dọc của bảng: đầu phiếu (nếu có), tiêu đề cột, mỗi thiết bị một dòng với 4 ô ảnh; hạng mục không đo thì gạch chéo. */
function drawToolStrip(s: PptxGenJS.Slide, strip: ToolStrip, x: number, top: number, input: DeckInput) {
  let y = top;
  if (strip.block) {
    const logo = input.logos.left;
    if (logo) s.addImage({ data: raw(logo), ...fit(logo, { x, y, w: 0.62, h: 0.2 }) });
    s.addText("TOOL & MACHINE CHECK PHOTO REPORT", { x: x + 0.66, y, w: STRIP_W - 0.66, h: 0.2, fontFace: FONT, fontSize: 6.5, bold: true, align: "center", valign: "middle", margin: 0 });
    const label = (text: string, value: string, at: number, w: number) => {
      s.addText(text, { x: x + at, y: y + 0.23, w: w * 0.42, h: 0.12, fontFace: FONT, fontSize: 4.5, bold: true, align: "center", valign: "middle", margin: 0, line: { color: "000000", width: 0.5 } });
      s.addText(value, { x: x + at + w * 0.42, y: y + 0.23, w: w * 0.58, h: 0.12, fontFace: FONT, fontSize: 4.5, align: "center", valign: "middle", margin: 0, line: { color: "000000", width: 0.5 } });
    };
    label("Checked by:", strip.check.checkedBy || "—", 0, STRIP_W * 0.52);
    label("Checking date:", dmy(strip.check.date), STRIP_W * 0.56, STRIP_W * 0.44);
    y += STRIP.block;
  }
  const c = (text: string, opts: Record<string, unknown> = {}) => ({ text, options: { align: "center" as const, valign: "middle" as const, ...opts } });
  const table = [
    [c("Serial/\nCode", { rowspan: 2 }), c("Sub con.", { rowspan: 2 }), c("Photo", { colspan: 4 }), c("Result\n(OK/NG)", { rowspan: 2 })],
    ITEM_KEYS.map((key) => c(ITEM_LABEL[key].en, key === "earthing" ? { fill: { color: "FFFF00" } } : {})),
    ...strip.rows.map((row) => [
      c((row.serial || row.typeName).toUpperCase()), c(row.subcon || "TNM", { bold: true }), c(""), c(""), c(""), c(""),
      c(row.result, { bold: true, color: row.result === "NG" ? RED : "000000" }),
    ]),
  ];
  s.addTable(table, {
    x, y, w: STRIP_W, colW: [...STRIP_COLS], rowH: [STRIP.head / 2, STRIP.head / 2, ...strip.rows.map(() => STRIP.row)],
    fontFace: FONT, fontSize: 4, border: { type: "solid", pt: 0.5, color: "000000" }, margin: 0, fill: { color: "FFFFFF" },
  });
  strip.rows.forEach((row, index) => {
    const cy = y + STRIP.head + index * STRIP.row;
    ITEM_KEYS.forEach((key, k) => {
      const cx = x + STRIP_COLS.slice(0, 2 + k).reduce((sum, w) => sum + w, 0);
      const cw = STRIP_COLS[2 + k]!;
      if (!row.items.includes(key)) {
        s.addShape("line", { x: cx, y: cy, w: cw, h: STRIP.row, flipV: true, line: { color: "000000", width: 0.5 } });
        return;
      }
      const image = row.photos[key] ? input.images.get(row.photos[key]!) : undefined;
      if (!image) return;
      const inset = 0.012;
      const box = { w: cw - inset * 2, h: STRIP.row - inset * 2 };
      // Ảnh phủ kín ô (cắt bớt phần thừa) như mẫu
      s.addImage({ data: raw(image), x: cx + inset, y: cy + inset, w: box.w, h: (box.w * image.height) / image.width, sizing: { type: "cover", w: box.w, h: box.h } });
    });
  });
}

/**
 * IV.4 Đo thiết bị điện: như mẫu, bảng TOOL & MACHINE CHECK PHOTO REPORT (mỗi thiết bị một dòng, ảnh từng hạng mục đo)
 * được cắt thành các cột dọc, 3 cột một trang; thiết bị nhiều thì sang các trang (TT). Hành động tiếp theo ở cuối trang cuối.
 */
function toolSlides(input: DeckInput, slide: SlideFn, para: ParaFn, ctx: { month: string; next: string; client: string }) {
  const checks = input.toolChecks.filter((check) => inDeckMonth(check.date, input.report.month) && check.rows.length).sort((a, b) => a.date.localeCompare(b.date));
  const rows = checks.flatMap((check) => check.rows.map((row) => ({ check, row })));
  const title = "IV.4. ĐO THIẾT BỊ ĐIỆN ĐỊNH KỲ HÀNG THÁNG";
  const intro = checks.length
    ? `Trong tháng ${ctx.month}, TNM đã tiến hành đo kiểm tra ${rows.length} thiết bị điện định kỳ theo yêu cầu của ${ctx.client} tại dự án. Kết quả: ${rows.filter(({ row }) => row.result === "OK").length} đạt, ${rows.filter(({ row }) => row.result === "NG").length} không đạt.`
    : `Trong tháng ${ctx.month}, chưa có báo cáo đo kiểm tra thiết bị điện trên hệ thống.`;
  const next = input.report.notes.measureNext.trim() || `Dự kiến tháng ${ctx.next} TNM sẽ đo thiết bị định kỳ theo yêu cầu của giám sát ${ctx.client} tại dự án & sẽ mời ban quản lý dự án ${ctx.client} cùng tham gia, đánh giá thiết bị điện của nhà thầu TNM.`;
  const action: PptxGenJS.TextProps[] = [{ text: "2. HÀNH ĐỘNG TIẾP THEO: ", options: { bold: true, color: BLUE } }, { text: next }];
  const bottom = B - 0.05;
  const withAction = B - 0.55;

  let at = { check: 0, row: 0 };
  let first = true;
  const done = (pos: { check: number; row: number }) => pos.check >= checks.length;
  do {
    const s = slide(first ? title : `${title} ( TT )`);
    let top = 0.5;
    if (first) {
      para(s, [{ text: "1. KẾT QUẢ THỰC HIỆN: ", options: { bold: true, color: BLUE } }, { text: intro }], { x: 0.2, y: 0.46, w: W - 0.4, h: 0.42 }, 10);
      if (checks.length) s.addText(`Dưới đây là 1 số hình ảnh, báo cáo chi tiết TNM đã gửi cho ban chỉ huy ${ctx.client}.`, { x: 0.2, y: 0.86, w: W - 0.4, h: 0.22, fontFace: FONT, fontSize: 10, color: "404040", align: "center", margin: 0 });
      top = 1.12;
    }
    // Trang chứa hết phần còn lại thì chừa chỗ cho Hành động tiếp theo (không đủ thì phần dư sang trang sau)
    let packed = packToolStrips(checks, top, bottom, at);
    if (done(packed.next)) packed = packToolStrips(checks, top, withAction, at);
    packed.strips.forEach((strip, index) => drawToolStrip(s, strip, 0.1 + index * (STRIP_W + STRIP.gap), top, input));
    at = packed.next;
    first = false;
    if (done(at)) para(s, action, checks.length ? { x: 0.2, y: withAction + 0.05, w: W - 0.4, h: 0.5 } : { x: 0.2, y: 0.95, w: W - 0.4, h: 0.6 }, 10);
  } while (!done(at));
}

/** IV.7 Ban Giám đốc kiểm tra: mục tiêu, kết quả, 2 vấn đề đầu (Before | After như phiếu QHSE) và hành động tiếp theo; vấn đề còn lại sang trang (TT), 2 vấn đề một trang. */
function inspectionSlides(input: DeckInput, slide: SlideFn, para: ParaFn, ctx: { client: string; month: string }) {
  const title = "IV.7. BAN GIÁM ĐỐC KIỂM TRA THỰC TẾ VẤN ĐỀ AN TOÀN VÀ THI CÔNG TẠI DỰ ÁN";
  const head = (text: string): PptxGenJS.TextProps => ({ text, options: { bold: true, color: BLUE } });
  const line = (text: string): PptxGenJS.TextProps => ({ text, options: { breakLine: true } });
  const issues = input.inspections.flatMap((report) => report.items.map((item) => ({ report, item })));
  const done = input.inspections.map((item) => `Ngày ${dm(item.checkDate)} ${item.reporterName || "Ban Giám đốc"} có đi kiểm tra dự án và gửi báo cáo qua ${ctx.client}.`);
  const s = slide(title);
  para(s, [
    head("1. MỤC TIÊU: "), line("BGĐ nhà thầu kiểm tra công trường."),
    line("- Giám đốc của nhà thầu phụ phải thực hiện việc tuần tra, kiểm tra tình hình thực thi an toàn và chất lượng của nhà thầu mình tại dự án mỗi tháng 1 - 2 lần."),
    line("- Sau đó, gửi báo cáo cho nhân viên quản lý của mình tại dự án để thực hiện khắc phục."),
    head("2. KẾT QUẢ THỰC HIỆN: "), line(done.length ? done.join(" ") : `Tháng ${ctx.month} chưa có báo cáo Ban Giám đốc kiểm tra.`),
    ...(issues.length ? [line("Dưới đây là hình ảnh đại diện ban giám đốc công ty thực hiện kiểm tra tình hình thi công, thực hiện các vấn đề an toàn và chất lượng tại dự án.")] : []),
  ], { x: 0.1, y: 0.43, w: 9.8, h: 1.55 }, 10);
  issues.slice(0, 2).forEach((issue, index) => issueBlock(s, input, issue, { x: 0.12 + index * 4.93, y: 2.02, w: 4.83, h: B - 0.5 - 2.02 }));
  const next = input.report.notes.inspectionNext.trim() || `Dự kiến trong tháng tới, BGĐ công ty TNM sẽ lên kế hoạch đi kiểm soát chất lượng an toàn tại dự án và thông báo lịch trình với giám sát ${ctx.client}.`;
  para(s, [head("3. HÀNH ĐỘNG TIẾP THEO: "), { text: next }], { x: 0.1, y: B - 0.45, w: 9.8, h: 0.42 }, 10);
  for (let at = 2; at < issues.length; at += 2) {
    const more = slide(`${title} (TT)`);
    issues.slice(at, at + 2).forEach((issue, index) => issueBlock(more, input, issue, { x: 0.12 + index * 4.93, y: 0.55, w: 4.83, h: B - 0.65 }));
  }
}

/** Một vấn đề: hàng Before | After, ảnh, rồi các dòng vị trí, vấn đề, biện pháp, thời hạn như phiếu QHSE PHOTO REPORT. */
function issueBlock(s: PptxGenJS.Slide, input: DeckInput, { report, item }: { report: Inspection; item: Inspection["items"][number] }, box: Box) {
  const half = box.w / 2;
  const HEADER = 0.18, LINE = 0.2;
  // Chữ dài thì hàng cao lên và ảnh nhỏ lại; vẫn không đủ chỗ thì giảm cỡ chữ, để phiếu không tràn khỏi khung
  const rowsAt = (size: number) => {
    const need = (label: string, value: string | null | undefined) => {
      const filled = value?.trim() ?? "";
      const rows = Math.ceil((label.length + 1 + filled.length) * size * 0.56 / 72 / (half - 0.12)) + filled.split("\n").length - 1;
      return rows * size * 1.22 / 72 + 0.08;
    };
    const place = Math.max(LINE, need("Location:", [item.location, item.foundTime].filter(Boolean).join(" · ")), need("Person in charge:", item.fixedByName || report.attentionName));
    return [place, Math.max(0.42, need("Problem:", item.problem), need("Comment:", item.comment)), Math.max(0.42, need("Countermeasure:", item.countermeasure)), LINE];
  };
  const photoAt = (size: number) => box.h - HEADER - rowsAt(size).reduce((sum, h) => sum + h, 0);
  const least = Math.min(1.3, box.h * 0.4);
  let size = 7;
  while (size > 4 && photoAt(size) < least) size -= 0.5;
  const photoH = Math.max(0.5, photoAt(size));
  const cell = (label: string, value: string | null | undefined) => ({ text: [{ text: `${label} `, options: { bold: true } }, { text: value?.trim() || "" }], options: { valign: "middle" as const } });
  const c = (text: string) => ({ text, options: { bold: true, valign: "middle" as const } });
  s.addTable([
    [c("Before"), c("After")],
    [c(""), c("")],
    [cell("Location:", [item.location, item.foundTime].filter(Boolean).join(" · ")), cell("Person in charge:", item.fixedByName || report.attentionName)],
    [cell("Problem:", item.problem), cell("Comment:", item.comment)],
    [cell("Countermeasure:", item.countermeasure), c("")],
    [cell("Target time:", item.targetDate ? dmy(item.targetDate) : ""), cell("Finish time:", item.finishDate ? dmy(item.finishDate) : "")],
  ], { x: box.x, y: box.y, w: box.w, colW: [half, half], rowH: [HEADER, photoH, ...rowsAt(size)], fontFace: FONT, fontSize: size, border: { type: "solid", pt: 0.5, color: "000000" }, margin: 0.03 });
  [item.beforePhoto, item.afterPhoto].forEach((path, side) => {
    const image = path ? input.images.get(path) : undefined;
    if (image) s.addImage({ data: raw(image), ...fit(image, { x: box.x + side * half + 0.04, y: box.y + 0.21, w: half - 0.08, h: photoH - 0.06 }) });
  });
}

export const monthlyDeckFileName = (month: string, projectCode: string, projectName: string) =>
  `${month.replace("-", "")}${pad2(1)} - ${projectCode || projectName} - Báo cáo họp tháng Thiên Nhật Minh (T ${monthNo(month)})`.replace(/[\\/:*?"<>|]/g, "-");
