/**
 * Xuất "Báo cáo họp tháng" thành PowerPoint 16:9 theo mẫu Thiên Nhật Minh gửi nhà thầu chính:
 * bìa, I. Tổng quan, II. Sơ đồ tổ chức, III. Kế hoạch nhân sự (Manpower Chart), IV. Vật tư thiết bị (xe nâng / giàn giáo,
 * thiết bị mới, đo thiết bị điện, tỷ lệ thiết bị pin, huấn luyện, Ban Giám đốc kiểm tra), V. Tiến độ tháng trước,
 * VI. Kế hoạch thi công tháng này, VII. IWP.
 */
import PptxGenJS from "pptxgenjs";
import type { Inspection } from "../inspections/types";
import { countOn, holidayOn, holidaySpans, monthDays, planTotal, roman, taskCovers, withHolidays, type ManpowerChart } from "./manpowerChart";
import {
  BATTERY_TARGET, overallRatio, equipmentOn, monthNo, newToolsIn, percentText, previousMonth, rowRatio,
  type MonthlyProfile, type MonthlyReport,
} from "./monthlyReport";
import { ITEM_KEYS, ITEM_LABEL, type ToolCheck, type ToolCheckRow } from "./toolCheck";

/** Đo thiết bị và BGĐ kiểm tra: lấy cả tháng trước lẫn tháng báo cáo (dữ liệu ghi ngay trong tháng không bị bỏ sót). */
export const inDeckMonths = (date: string, month: string) => date.slice(0, 7) === month || date.slice(0, 7) === previousMonth(month);
/** Mọi ảnh đo thiết bị (mỗi thiết bị tối đa 4 ảnh theo hạng mục) để dựng bảng ảnh IV.4. */
export function toolPhotoItems(checks: readonly ToolCheck[], month: string): { path: string; caption: string }[] {
  return checks.filter((check) => inDeckMonths(check.date, month)).sort((a, b) => a.date.localeCompare(b.date))
    .flatMap((check) => check.rows.flatMap((row) => ITEM_KEYS.flatMap((key) => row.photos[key] ? [{ path: row.photos[key]!, caption: `${row.serial || row.typeName} · ${ITEM_LABEL[key].vi}` }] : [])));
}

/** Ảnh đã tải: data URL và kích thước (để giữ tỷ lệ). */
export type DeckImage = { data: string; width: number; height: number };
export type DeckInput = {
  /** start / end: thời gian công trình "10/2026" lấy từ ngày của dự án (projectPeriod). */
  project: { code: string; name: string; customerName: string; pmName: string; start: string; end: string };
  profile: MonthlyProfile;
  report: MonthlyReport;
  /** Manpower Chart tháng báo cáo (đã gộp detail) và số người thực tế theo Báo cáo ngày. */
  manpower: { chart: ManpowerChart; actual: Record<number, number> } | null;
  orgChart: DeckImage | null;
  /** Mọi lần kiểm tra dụng cụ của dự án (để tìm thiết bị mới); slide đo thiết bị lấy các lần trong tháng trước. */
  toolChecks: readonly ToolCheck[];
  /** Báo cáo Ban Giám đốc kiểm tra công trình của tháng trước. */
  inspections: readonly Inspection[];
  /** Ảnh theo đường dẫn kho (ảnh báo cáo tháng, ảnh dụng cụ, ảnh kiểm tra công trình). */
  images: ReadonlyMap<string, DeckImage>;
  logos: { left: DeckImage | null; right: DeckImage | null };
  today: string;
};

const W = 10;
const H = 5.625;
const BAR = "2E75B6";
const BLUE = "0070C0";
const RED = "E00000";
const FONT = "Arial";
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
  const P = previousMonth(M);
  const mNo = monthNo(M);
  const pNo = monthNo(P);
  const year = M.slice(0, 4);
  const client = profile.clientShort || "nhà thầu chính";
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_16x9";
  pptx.title = `Báo cáo họp tháng ${mNo}/${year} - ${project.name}`;
  pptx.company = "Thiên Nhật Minh";
  let page = 0;

  /** Trang có thanh tiêu đề xanh như mẫu; phần đỏ trong ngoặc (nếu có) in màu đỏ. */
  const slide = (title: string, red = "") => {
    const s = pptx.addSlide();
    page += 1;
    s.background = { color: "FFFFFF" };
    s.addShape(pptx.ShapeType.rect, { x: 0, y: 0, w: W, h: 0.42, fill: { color: BAR }, line: { color: BAR } });
    s.addText([
      { text: title, options: { color: "FFFFFF", bold: true, italic: true } },
      ...(red ? [{ text: ` ${red}`, options: { color: "FF4040", bold: true, italic: true } }] : []),
    ], { x: 0.15, y: 0, w: W - 0.3, h: 0.42, fontFace: FONT, fontSize: 15, valign: "middle", margin: 0 });
    s.addShape(pptx.ShapeType.rect, { x: 0, y: H - 0.12, w: W, h: 0.12, fill: { color: BAR }, line: { color: BAR } });
    s.addText(String(page), { x: W - 0.6, y: H - 0.42, w: 0.45, h: 0.28, fontFace: FONT, fontSize: 9, color: "7F7F7F", align: "right" });
    return s;
  };
  const para = (s: PptxGenJS.Slide, value: string | PptxGenJS.TextProps[], box: { x: number; y: number; w: number; h: number }, size = 12, color = "000000") =>
    s.addText(value, { ...box, fontFace: FONT, fontSize: size, color, valign: "top", margin: 2, paraSpaceAfter: 2 });
  const photosRow = (s: PptxGenJS.Slide, paths: readonly string[], box: { x: number; y: number; w: number; h: number }, captions: readonly string[] = []) => {
    const shown = paths.map((path) => input.images.get(path)).filter((image): image is DeckImage => Boolean(image));
    if (!shown.length) return false;
    const gap = 0.15;
    const cols = shown.length <= 2 ? shown.length : shown.length <= 4 ? 2 : 4;
    const rowsN = Math.ceil(shown.length / cols);
    const cw = (box.w - gap * (cols - 1)) / cols;
    const caption = captions.length ? 0.22 : 0;
    const ch = (box.h - gap * (rowsN - 1)) / rowsN - caption;
    shown.forEach((image, index) => {
      const cx = box.x + (index % cols) * (cw + gap);
      const cy = box.y + Math.floor(index / cols) * (ch + caption + gap);
      s.addImage({ data: raw(image), ...fit(image, { x: cx, y: cy, w: cw, h: ch }) });
      if (captions[index]) s.addText(captions[index]!, { x: cx, y: cy + ch, w: cw, h: caption, fontFace: FONT, fontSize: 8, align: "center", color: "404040", margin: 0 });
    });
    return true;
  };

  // ── Bìa ──
  {
    const s = pptx.addSlide();
    page += 1;
    if (input.logos.left) s.addImage({ data: raw(input.logos.left), ...fit(input.logos.left, { x: 0.3, y: 0.25, w: 1.9, h: 0.6 }) });
    if (input.logos.right) s.addImage({ data: raw(input.logos.right), ...fit(input.logos.right, { x: W - 1.7, y: 0.25, w: 1.4, h: 0.6 }) });
    s.addText(profile.coverTitle, { x: 0.5, y: 1.05, w: W - 1, h: 0.6, fontFace: FONT, fontSize: 32, color: BLUE, align: "center" });
    s.addText(profile.coverSubtitle, { x: 0.5, y: 1.6, w: W - 1, h: 0.5, fontFace: FONT, fontSize: 24, color: BLUE, align: "center" });
    s.addText(`Báo cáo họp tháng ${mNo}/${year} · Nhà thầu: CÔNG TY TNHH THIÊN NHẬT MINH`, { x: 0.5, y: 2.1, w: W - 1, h: 0.35, fontFace: FONT, fontSize: 12, color: "595959", align: "center", italic: true });
    const toc = ["TỔNG QUAN VỀ DỰ ÁN", "SƠ ĐỒ TỔ CHỨC", "KẾ HOẠCH NHÂN SỰ", "KẾ HOẠCH DỰ KIẾN VẬT TƯ THIẾT BỊ VỀ DỰ ÁN", `TIẾN ĐỘ CÔNG VIỆC THÁNG ${pNo}`, `KẾ HOẠCH THI CÔNG THÁNG ${mNo}`, `LÀM IWP THÁNG ${mNo}`];
    s.addText(toc.map((item, index) => ({ text: `${roman(index + 1)}. ${item}`, options: { breakLine: true } })), { x: 1.2, y: 2.6, w: W - 2.4, h: 2.7, fontFace: FONT, fontSize: 13, color: BLUE, italic: true, valign: "top", paraSpaceAfter: 4 });
  }

  // ── I. Tổng quan ──
  {
    const s = slide("I. TỔNG QUAN DỰ ÁN");
    const plan = profile.sitePlan ? input.images.get(profile.sitePlan) : undefined;
    if (plan) s.addImage({ data: raw(plan), ...fit(plan, { x: 0.25, y: 0.55, w: 5.9, h: 4.8 }) });
    const scope = profile.scope.length ? profile.scope : ["(Chưa khai phạm vi công việc)"];
    para(s, [
      { text: "- Phạm vi công việc của TNM:", options: { bold: true, breakLine: true, color: BLUE } },
      ...scope.map((line, index) => ({ text: `${index + 1}. ${line}`, options: { breakLine: true } })),
    ], plan ? { x: 6.3, y: 0.7, w: 3.5, h: 4.6 } : { x: 0.6, y: 0.7, w: 8.8, h: 4.6 }, 12);
  }

  // ── II. Sơ đồ tổ chức ──
  {
    const period = input.project.start || input.project.end ? `(Công trình bắt đầu từ: ${input.project.start || "…"} dự kiến đến ${input.project.end || "…"} là kết thúc công trình).` : "";
    const s = slide("II. SƠ ĐỒ TỔ CHỨC", period);
    if (input.orgChart) s.addImage({ data: raw(input.orgChart), ...fit(input.orgChart, { x: 0.3, y: 0.5, w: W - 0.6, h: H - 0.7 }) });
    else para(s, "Chưa có sơ đồ tổ chức đã lưu của dự án (mục Sơ đồ & thành viên).", { x: 0.6, y: 1, w: 8.8, h: 1 }, 14, "7F7F7F");
  }

  // ── III. Kế hoạch nhân sự ──
  manpowerSlides(input, slide, para, mNo);

  // ── IV. Mục lục phần thiết bị ──
  const ratio = overallRatio(report);
  {
    const s = slide("IV. KẾ HOẠCH DỰ KIẾN VẬT TƯ THIẾT BỊ VỀ DỰ ÁN");
    const items = [
      "IV.1. Kế hoạch dự kiến thiết bị, dụng cụ và vật tư lắp đặt cho dự án.",
      "IV.2. Kiểm tra thiết bị vật tư trước khi nhập vào dự án.",
      "IV.3. Kiểm tra thiết bị điện trước khi nhập vào dự án.",
      "IV.4. Đo thiết bị điện định kỳ hàng tháng.",
      `IV.5. Thống kê thiết bị dùng pin hàng tháng${ratio === null ? "" : ` ${percentText(ratio)}`}.`,
      "IV.6. Huấn luyện định kỳ hàng tháng cho công nhân.",
      "IV.7. BGĐ kiểm tra định kỳ 1-2 lần hàng tháng.",
    ];
    para(s, items.map((text) => ({ text, options: { breakLine: true } })), { x: 0.8, y: 0.9, w: 8.4, h: 4 }, 15, BLUE);
  }

  // ── IV.1 Xe nâng, giàn giáo ──
  {
    const s = slide("IV.1. KẾ HOẠCH DỰ KIẾN THIẾT BỊ, DỤNG CỤ & VẬT TƯ LẮP ĐẶT CHO DỰ ÁN");
    const result = report.notes.equipment.trim() || `Tháng ${mNo}, TNM sử dụng ${report.equipment.filter((row) => row.count || Object.values(row.days).some(Boolean)).map((row) => `${Math.max(row.count, ...Object.values(row.days))} ${row.label.toLowerCase()}`).join(", ") || "không có xe nâng, giàn giáo"} tại dự án.`;
    para(s, [
      { text: "Mục tiêu: ", options: { bold: true, color: BLUE } }, { text: `Nhà thầu kiểm tra xe nâng và giàn giáo hàng tháng và gửi báo cáo cho ${client}.`, options: { breakLine: true } },
      { text: "1. Đối với xe nâng người:", options: { bold: true, color: BLUE, breakLine: true } },
      { text: `Kết quả thực hiện: ${result}`, options: { breakLine: true } },
      { text: " ", options: { breakLine: true } },
      { text: "2. Đối với giàn giáo:", options: { bold: true, color: BLUE, breakLine: true } },
      { text: "+ Nhân viên lắp dựng giàn giáo phải có chứng chỉ lắp dựng giàn giáo do bộ phận an toàn cấp mới được tham gia lắp dựng giàn giáo.", options: { breakLine: true } },
      { text: `+ Trước khi thao tác trên giàn giáo công nhân phải kiểm tra giàn giáo bằng check list hằng ngày, kiểm tra giàn giáo lắp dựng đúng tiêu chuẩn ${client} mới được phép thi công.`, options: { breakLine: true } },
    ], { x: 0.5, y: 0.6, w: 9, h: 4.7 }, 12);
  }
  // ── IV.2 Bảng xe nâng / giàn giáo theo ngày ──
  equipmentSlides(input, slide);

  // ── IV.3 Thiết bị mới ──
  {
    const s = slide("IV.3. KIỂM TRA THIẾT BỊ TRƯỚC KHI NHẬP VÀO DỰ ÁN, KIỂM SOÁT THIẾT BỊ TẠI DỰ ÁN");
    const fresh = [...new Set([...newToolsIn(input.toolChecks, P), ...newToolsIn(input.toolChecks, M)])];
    const result = report.notes.newEquipment.trim()
      || (fresh.length ? `Tháng ${pNo}-${mNo}/${year}, nhà thầu TNM nhập thêm ${fresh.length} thiết bị vào dự án: ${fresh.join(", ")}. Các thiết bị đã được kiểm tra, đo và dán tem trước khi đưa vào sử dụng.` : `Tháng ${mNo}/${year}, nhà thầu TNM không có thiết bị mới nhập vào dự án.`);
    para(s, [
      { text: "1. KẾT QUẢ THỰC HIỆN: ", options: { bold: true, color: BLUE } }, { text: result, options: { breakLine: true } },
      { text: " ", options: { breakLine: true } },
      { text: "Nếu có thiết bị mới chuyển xuống công trình, Thiên Nhật Minh sẽ:", options: { breakLine: true } },
      { text: `+ Lập danh sách gửi ${client} trước 1 ngày trước khi đến công trường.`, options: { breakLine: true } },
      { text: "+ Được kiểm tra, dán tem TNM trước khi tới công trường.", options: { breakLine: true } },
      { text: `+ Phải được AT TNM kiểm tra đo thiết bị, duyệt bởi ${client} và dán tem trước khi đưa vào công trường sử dụng.`, options: { breakLine: true } },
    ], { x: 0.5, y: 0.7, w: 9, h: 4.5 }, 13);
  }

  // ── IV.4 Đo thiết bị điện định kỳ ──
  toolSlides(input, slide, para, { pNo, mNo, year, client });

  // ── IV.5 Tỷ lệ thiết bị pin ──
  {
    const s = slide(`IV.5. THỐNG KÊ THIẾT BỊ DÙNG PIN HÀNG THÁNG${ratio === null ? "" : ` (${percentText(ratio)})`}`);
    para(s, [
      { text: `Project: ${project.name}`, options: { breakLine: true } },
      { text: `PM: ${project.pmName || "…"}`, options: { breakLine: true } },
      { text: "Nội dung: Thống kê tỷ lệ dùng thiết bị pin cầm tay", options: { breakLine: true } },
      { text: `Date: ${dmy(input.today)}`, options: { breakLine: true } },
      { text: "Nhà thầu: THIÊN NHẬT MINH", options: { breakLine: true } },
    ], { x: 0.6, y: 0.55, w: 5, h: 1.1 }, 10);
    const head = ["STT", "Tên thiết bị", "Tổng số thiết bị cầm tay điện", "Tổng số thiết bị cầm tay pin", "Tổng số thiết bị", "Tỷ lệ thiết bị cầm tay dùng pin (%)"]
      .map((text) => ({ text, options: { bold: true, fill: { color: "D9E2F3" }, align: "center" as const, valign: "middle" as const } }));
    const body = report.battery.map((row, index) => [String(index + 1), row.name, String(row.electric), String(row.battery), String(row.electric + row.battery), percentText(rowRatio(row))]
      .map((text, col) => ({ text, options: { align: (col === 1 ? "left" : "center") as "left" | "center" } })));
    const electric = report.battery.reduce((sum, row) => sum + row.electric, 0);
    const battery = report.battery.reduce((sum, row) => sum + row.battery, 0);
    const verdict = ratio === null ? "—" : `${percentText(ratio)} ${ratio >= BATTERY_TARGET ? `>${BATTERY_TARGET}% ==> Đạt` : `<${BATTERY_TARGET}% ==> Chưa đạt`}`;
    const total = [{ text: "TỔNG", options: { colspan: 2, bold: true, align: "center" as const } }, ...[String(electric), String(battery), String(electric + battery), verdict].map((text) => ({ text, options: { bold: true, align: "center" as const, color: ratio !== null && ratio < BATTERY_TARGET ? RED : "000000" } }))];
    s.addTable([head, ...body, total], { x: 0.6, y: 1.75, w: 8.8, colW: [0.5, 3.1, 1.3, 1.3, 1.1, 1.5], fontFace: FONT, fontSize: 9, border: { type: "solid", pt: 0.5, color: "808080" }, rowH: 0.27 });
    para(s, `Tháng ${mNo} TNM ${report.battery.length ? "duy trì" : "chưa nhập"} danh sách thiết bị dùng pin; mục tiêu ≥${BATTERY_TARGET}%.`, { x: 0.6, y: H - 0.55, w: 8.8, h: 0.3 }, 9, "595959");
  }

  // ── IV.6 Huấn luyện ──
  {
    const s = slide("IV.6. HUẤN LUYỆN ĐỊNH KỲ HÀNG THÁNG CHO CÔNG NHÂN");
    if (!report.trainings.length) para(s, `Tháng ${pNo}/${year}: chưa ghi nhận buổi huấn luyện định kỳ.`, { x: 0.5, y: 0.7, w: 9, h: 0.5 }, 13);
    else {
      para(s, report.trainings.map((item) => ({ text: `- Ngày ${dm(item.date)}: ${item.topic}${item.attendees ? ` (${item.attendees} người tham gia)` : ""}`, options: { breakLine: true } })), { x: 0.5, y: 0.6, w: 9, h: 1.2 }, 12);
      photosRow(s, report.trainings.flatMap((item) => item.photos).slice(0, 4), { x: 0.5, y: 1.85, w: 9, h: 3.5 });
    }
  }

  // ── IV.7 Ban Giám đốc kiểm tra ──
  {
    const s = slide("IV.7. BAN GIÁM ĐỐC KIỂM TRA THỰC TẾ VẤN ĐỀ AN TOÀN VÀ THI CÔNG TẠI DỰ ÁN");
    const done = input.inspections.map((item) => `Ngày ${dm(item.checkDate)} ${item.reporterName || "Ban Giám đốc"} đi kiểm tra dự án${item.items.length ? ` (${item.items.length} vấn đề)` : ""} và gửi báo cáo qua ${client}.`);
    para(s, [
      { text: "1. MỤC TIÊU: ", options: { bold: true, color: BLUE } }, { text: "BGĐ nhà thầu kiểm tra công trường.", options: { breakLine: true } },
      { text: "- Giám đốc của nhà thầu phụ phải thực hiện việc tuần tra, kiểm tra tình hình thực thi an toàn và chất lượng của nhà thầu mình tại dự án mỗi tháng 1 - 2 lần.", options: { breakLine: true } },
      { text: "- Sau đó, gửi báo cáo cho nhân viên quản lý của mình tại dự án để thực hiện khắc phục.", options: { breakLine: true } },
      { text: "2. KẾT QUẢ THỰC HIỆN: ", options: { bold: true, color: BLUE } }, { text: done.length ? done.join(" ") : `Tháng ${pNo}-${mNo} chưa có báo cáo Ban Giám đốc kiểm tra.`, options: { breakLine: true } },
    ], { x: 0.4, y: 0.5, w: 9.2, h: 1.65 }, 10);
    const next = report.notes.inspectionNext.trim() || `Dự kiến trong tháng ${mNo}, BGĐ công ty TNM sẽ lên kế hoạch đi kiểm soát chất lượng an toàn tại dự án và thông báo lịch trình với giám sát ${client}.`;
    para(s, [{ text: "3. HÀNH ĐỘNG TIẾP THEO: ", options: { bold: true, color: BLUE } }, { text: next }], { x: 0.4, y: H - 1.6, w: 9.2, h: 1.2 }, 10);
  }
  inspectionSlides(input, slide, para, photosRow);

  // ── V. Tiến độ tháng trước ──
  if (!report.progress.length) para(slide(`V. TIẾN ĐỘ CÔNG VIỆC THÁNG ${pNo}`), "Chưa nhập tiến độ.", { x: 0.5, y: 0.7, w: 9, h: 0.5 }, 13, "7F7F7F");
  for (const item of report.progress) {
    const s = slide(`V. TIẾN ĐỘ CÔNG VIỆC THÁNG ${pNo}`);
    para(s, [{ text: `${item.area} : `, options: { bold: true, color: BLUE } }, { text: lines(item.text).join("  "), options: { color: RED } }], { x: 0.3, y: 0.48, w: 9.4, h: 0.45 }, 11);
    if (!photosRow(s, item.photos, { x: 0.4, y: 0.98, w: 9.2, h: 4.4 })) para(s, lines(item.text).join("\n"), { x: 0.6, y: 1.1, w: 8.8, h: 4 }, 13);
  }

  // ── VI. Kế hoạch thi công tháng này ──
  {
    const s = slide(`VI. KẾ HOẠCH THI CÔNG THÁNG ${mNo}`);
    const out: PptxGenJS.TextProps[] = [];
    report.plan.forEach((item, index) => {
      out.push({ text: `Công việc ${index + 1} : ${item.area}`, options: { bold: true, underline: { style: "sng" }, color: BLUE, breakLine: true } });
      for (const line of lines(item.text)) out.push({ text: `     ${line}`, options: { breakLine: true } });
    });
    para(s, out.length ? out : "Chưa nhập kế hoạch thi công.", { x: 0.4, y: 0.55, w: 9.2, h: 4.8 }, report.plan.length > 4 ? 9 : 11);
  }
  report.plan.forEach((item, index) => {
    const s = slide(`VI.2 KẾ HOẠCH CÔNG VIỆC THÁNG ${mNo}${index ? " (TT)" : ""}`);
    para(s, [
      { text: `Công việc ${index + 1}: ${item.area}`, options: { bold: true, underline: { style: "sng" }, color: BLUE } },
      { text: item.workers ? ` - Nhân lực: ${item.workers} (người)` : "", options: { breakLine: true } },
      { text: lines(item.text).map((line) => line.replace(/^-\s*/, "")).join(", ").replace(/^/, "- "), options: { color: RED } },
    ], { x: 0.3, y: 0.48, w: 9.4, h: 0.6 }, 11);
    photosRow(s, item.photos, { x: 0.4, y: 1.12, w: 9.2, h: 4.25 });
  });

  // ── VII. IWP ──
  {
    const s = slide(`VII. LÀM IWP THÁNG ${mNo}`);
    const value = report.iwp.note.trim() || (report.iwp.needed ? `Tháng ${mNo} TNM lập biện pháp IWP theo danh sách kỹ sư ${client} đề ra.` : `Theo danh sách làm IWP kỹ sư ${client} đề ra, thì tháng ${mNo} TNM không có lập biện pháp IWP.`);
    para(s, value, { x: 0.5, y: 0.7, w: 9, h: 2 }, 13);
  }

  const out = await pptx.write({ outputType: "uint8array" });
  return out as Uint8Array;
}

type SlideFn = (title: string, red?: string) => PptxGenJS.Slide;
type ParaFn = (s: PptxGenJS.Slide, value: string | PptxGenJS.TextProps[], box: { x: number; y: number; w: number; h: number }, size?: number, color?: string) => PptxGenJS.Slide;
type PhotosFn = (s: PptxGenJS.Slide, paths: readonly string[], box: { x: number; y: number; w: number; h: number }, captions?: readonly string[]) => boolean;

/** III. Manpower Chart: bảng khu vực / công việc theo ngày (tô màu ngày làm) và biểu đồ cột kế hoạch / thực tế. */
function manpowerSlides(input: DeckInput, slide: SlideFn, para: ParaFn, mNo: number) {
  const title = `III. KẾ HOẠCH NHÂN SỰ THÁNG ${mNo}`;
  const spans = input.manpower ? holidaySpans(input.manpower.chart) : [];
  const data = input.manpower ? { ...input.manpower, chart: withHolidays(input.manpower.chart) } : null;
  if (!data || !data.chart.areas.length) { para(slide(title), `Chưa có Manpower Chart tháng ${mNo}.`, { x: 0.5, y: 0.7, w: 9, h: 0.5 }, 13, "7F7F7F"); return; }
  const days = monthDays(data.chart.month);
  const dayW = (W - 0.4 - 2.6) / days.length;
  const sunday = (day: number) => days[day - 1]?.sunday;
  const cell = (text: string, opts: Record<string, unknown> = {}) => ({ text, options: { align: "center" as const, valign: "middle" as const, ...opts } });
  const head = [cell("STT", { bold: true, fill: { color: "D9E2F3" } }), cell("Khu vực / Công việc", { bold: true, fill: { color: "D9E2F3" } }), ...days.map((day) => cell(String(day.day), { bold: true, fill: { color: day.sunday ? "F4B183" : "D9E2F3" } }))];
  const rows: ReturnType<typeof cell>[][] = [head];
  data.chart.areas.forEach((area, index) => {
    rows.push([cell(roman(index + 1), { bold: true }), cell(area.name, { bold: true, align: "left" }), ...days.map((day) => cell(String(countOn(area, day.day) || ""), { bold: true, fill: sunday(day.day) ? { color: "FBE5D6" } : undefined }))]);
    area.tasks.forEach((task, t) => rows.push([cell(String(t + 1)), cell(task.name, { align: "left" }), ...days.map((day) => cell("", { fill: { color: taskCovers(task, day.day) ? "92D050" : sunday(day.day) ? "FBE5D6" : "FFFFFF" } }))]));
  });
  rows.push([cell("", {}), cell("TOTAL MAN POWER (Kế hoạch)", { bold: true, align: "left", color: "0070C0" }), ...days.map((day) => cell(String(planTotal(data.chart.areas, day.day) || ""), { bold: true, color: "0070C0" }))]);
  const rowH = 0.17;
  const together = rows.length * rowH <= 2.5;
  const table = { x: 0.2, y: 0.5, w: W - 0.4, colW: [0.3, 2.3, ...days.map(() => dayW)], rowH, fontFace: FONT, fontSize: 5.5, border: { type: "solid" as const, pt: 0.3, color: "A6A6A6" }, margin: 0.01 };
  let s: PptxGenJS.Slide;
  if (!spans.length) {
    s = slide(title);
    s.addTable(rows, { ...table, autoPage: !together, autoPageRepeatHeader: true });
  } else {
    // Có ngày nghỉ: tự chia trang để mỗi trang có một khối gộp dọc ghi chú ngày nghỉ (tự chia trang của thư viện làm vỡ ô gộp)
    const perSlide = Math.max(1, Math.floor((H - 0.8) / (rowH + 0.01)) - 1);
    const body = rows.slice(1);
    s = slide(title);
    for (let at = 0, page = 0; at < body.length; at += perSlide, page += 1) {
      if (page) s = slide(`${title} (TT)`);
      const chunk = body.slice(at, at + perSlide).map((row, line) => row.flatMap((value, col) => {
        const span = col >= 2 ? holidayOn(spans, col - 1) : undefined;
        if (!span) return [value];
        if (line || col - 1 !== span.from) return [];
        return [cell(span.note, { bold: true, fontSize: 9, color: "0070C0", fill: { color: "F8CBAD" }, textDirection: "vert270", colspan: span.to - span.from + 1, rowspan: Math.min(perSlide, body.length - at) })];
      }));
      s.addTable([rows[0]!, ...chunk], table);
    }
  }
  const chartSlide = together ? s : slide(`${title} (TT)`);
  const top = together ? 0.6 + rows.length * rowH : 0.55;
  const labels = days.map((day) => String(day.day));
  const series = [{ name: "Kế hoạch", labels, values: days.map((day) => planTotal(data.chart.areas, day.day)) }];
  if (Object.keys(data.actual).length) series.push({ name: "Thực tế", labels, values: days.map((day) => data.actual[day.day] ?? 0) });
  chartSlide.addChart("bar", series, {
    x: 0.3, y: top, w: W - 0.6, h: H - top - 0.2, barDir: "col", barGrouping: "clustered", chartColors: series.length > 1 ? ["92D050", "2E75B6"] : ["92D050"],
    showLegend: true, legendPos: "b", legendFontSize: 8, catAxisLabelFontSize: 7, valAxisLabelFontSize: 7, showValue: false,
    showTitle: true, title: "MANPOWER CHART", titleFontSize: 10,
  });
}

/** IV.2 Bảng dự kiến xe nâng / giàn giáo theo ngày, tối đa 3 bảng một trang như mẫu. */
function equipmentSlides(input: DeckInput, slide: SlideFn) {
  const M = input.report.month;
  const days = monthDays(M);
  const [y, m] = M.split("-").map(Number) as [number, number];
  const monthName = new Date(Date.UTC(y, m - 1, 1)).toLocaleString("en-US", { month: "short", timeZone: "UTC" });
  const rows = input.report.equipment;
  const groups = rows.length ? Array.from({ length: Math.ceil(rows.length / 3) }, (_, index) => rows.slice(index * 3, index * 3 + 3)) : [[]];
  groups.forEach((group, groupIndex) => {
    const s = slide(`IV.2. KẾ HOẠCH DỰ KIẾN THIẾT BỊ, DỤNG CỤ & VẬT TƯ LẮP ĐẶT CHO DỰ ÁN (TT)`);
    if (!group.length) { s.addText("Tháng này TNM không sử dụng xe nâng, giàn giáo.", { x: 0.5, y: 0.7, w: 9, h: 0.5, fontFace: FONT, fontSize: 13 }); return; }
    s.addText(`Dưới đây là bảng thống kê số lượng xe nâng và giàn giáo sử dụng trong tháng ${m}`, { x: 0.3, y: 0.45, w: 9.4, h: 0.3, fontFace: FONT, fontSize: 12, bold: true, color: "000000" });
    const dayW = (W - 0.6 - 0.55 - 0.75) / days.length;
    group.forEach((row, index) => {
      const top = 0.8 + index * 1.55;
      s.addText(`${groupIndex * 3 + index + 1}. Danh sách dự kiến sử dụng ${row.label.toLowerCase()} trong tháng ${m}`, { x: 0.3, y: top, w: 9.4, h: 0.25, fontFace: FONT, fontSize: 10, color: "0070C0", bold: true });
      const c = (text: string, opts: Record<string, unknown> = {}) => ({ text, options: { align: "center" as const, valign: "middle" as const, ...opts } });
      const table = [
        [c("", {}), c(`${monthName}-${String(y).slice(2)}`, { colspan: days.length, bold: true }), c("", {})],
        [c("Subcon", { rowspan: 2, bold: true }), ...days.map((day) => c(String(day.day), { fill: { color: day.sunday ? "BFBFBF" : "FFFFFF" } })), c("Remark", { rowspan: 2 })],
        [...days.map((day) => c(WEEK[new Date(`${day.iso}T00:00:00Z`).getUTCDay()]!, { fill: { color: day.sunday ? "BFBFBF" : "FFFFFF" } }))],
        [c("TNM", { bold: true }), ...days.map((day) => c(String(equipmentOn(row, day.day) || ""), { fill: { color: day.sunday ? "BFBFBF" : "FFFFFF" } })), c(row.remark || "")],
      ];
      s.addTable(table, { x: 0.3, y: top + 0.27, w: W - 0.6, colW: [0.55, ...days.map(() => dayW), 0.75], rowH: 0.24, fontFace: FONT, fontSize: 6, border: { type: "solid", pt: 0.4, color: "7F7F7F" }, margin: 0.01 });
    });
  });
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
function toolSlides(input: DeckInput, slide: SlideFn, para: ParaFn, ctx: { pNo: number; mNo: number; year: string; client: string }) {
  const checks = input.toolChecks.filter((check) => inDeckMonths(check.date, input.report.month) && check.rows.length).sort((a, b) => a.date.localeCompare(b.date));
  const rows = checks.flatMap((check) => check.rows.map((row) => ({ check, row })));
  const title = "IV.4. ĐO THIẾT BỊ ĐIỆN ĐỊNH KỲ HÀNG THÁNG";
  const intro = checks.length
    ? `Trong tháng ${[...new Set(checks.map((check) => monthNo(check.date.slice(0, 7))))].join(", ")}/${ctx.year}, TNM đã tiến hành đo kiểm tra ${rows.length} thiết bị điện định kỳ theo yêu cầu của ${ctx.client} tại dự án. Kết quả: ${rows.filter(({ row }) => row.result === "OK").length} đạt, ${rows.filter(({ row }) => row.result === "NG").length} không đạt.`
    : `Trong tháng ${ctx.pNo}/${ctx.year}, chưa có báo cáo đo kiểm tra thiết bị điện trên hệ thống.`;
  const next = input.report.notes.measureNext.trim() || `Dự kiến tháng ${ctx.mNo}/${ctx.year} TNM sẽ đo thiết bị định kỳ theo yêu cầu của giám sát ${ctx.client} tại dự án & sẽ mời ban quản lý dự án ${ctx.client} cùng tham gia, đánh giá thiết bị điện của nhà thầu TNM.`;
  const action: PptxGenJS.TextProps[] = [{ text: "2. HÀNH ĐỘNG TIẾP THEO: ", options: { bold: true, color: BLUE } }, { text: next }];
  const bottom = H - 0.2;
  const withAction = H - 0.75;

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

/** IV.7 (TT): báo cáo công trường của BGĐ, mỗi vấn đề một khối (nội dung bên trái, ảnh trước / sau khi sửa bên phải), 2 khối một trang. */
function inspectionSlides(input: DeckInput, slide: SlideFn, para: ParaFn, photosRow: PhotosFn) {
  const rows = input.inspections.flatMap((report) => report.items.map((item) => ({ report, item })));
  for (let at = 0; at < rows.length; at += 2) {
    const s = slide("IV.7. BÁO CÁO KIỂM TRA CÔNG TRƯỜNG (TT)");
    rows.slice(at, at + 2).forEach(({ report, item }, index) => {
      const top = 0.55 + index * 2.4;
      const info: [string, string][] = [
        ["Ngày kiểm tra", `${dmy(report.checkDate)}${report.reporterName ? ` · ${report.reporterName}` : ""}`],
        ["Vị trí", item.location], ["Vấn đề", item.problem], ["Biện pháp", item.countermeasure],
        ["Hoàn thành", item.finishDate ? dmy(item.finishDate) : ""], ["Nhận xét", item.comment],
      ];
      para(s, info.filter(([, value]) => value?.trim()).flatMap(([label, value]) => [{ text: `${label}: `, options: { bold: true, color: BLUE } }, { text: value, options: { breakLine: true } }]), { x: 0.3, y: top, w: 3.9, h: 2.25 }, 10);
      ([[item.beforePhoto, "Trước khi sửa"], [item.afterPhoto, "Sau khi sửa"]] as const).forEach(([path, caption], side) => {
        if (path) photosRow(s, [path], { x: 4.35 + side * 2.75, y: top, w: 2.65, h: 2.25 }, [caption]);
      });
    });
  }
}

export const monthlyDeckFileName = (month: string, projectCode: string, projectName: string) =>
  `${month.replace("-", "")}${pad2(1)} - ${projectCode || projectName} - Báo cáo họp tháng Thiên Nhật Minh (T ${monthNo(month)})`.replace(/[\\/:*?"<>|]/g, "-");
