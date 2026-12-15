import fontkit from "@pdf-lib/fontkit";
import { clip, endPath, PDFDocument, popGraphicsState, pushGraphicsState, rectangle, rgb, StandardFonts, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import { fitPhoto, PHOTO_BOX_H_PT, PHOTO_COLS, PHOTO_ROW_PT, SUMMARY_COLS, type MaintenanceDocxInput } from "./docx";
import { itemSpans, photoRows, printedPhotoGroups, reportHeading } from "./types";

/**
 * Bản PDF của báo cáo bảo trì, cùng bố cục với file Word (A4, bảng tóm tắt rồi PHOTO REPORT),
 * dựng ngay trên máy người dùng (pdf-lib) để gom với bản scan / tài liệu đính kèm thành một bộ hồ sơ.
 */
export type PdfFonts = { regular: Uint8Array | null; bold: Uint8Array | null };

const A4 = { w: 595.28, h: 841.89 };
const MX = 36, MY = 54;
const TEXT_W = A4.w - 2 * MX;
const pt = (dxa: number) => dxa / 20;
const SUM_W = SUMMARY_COLS.map(pt);
const PHO_W = PHOTO_COLS.map(pt);
const PAD_X = 3.5, PAD_Y = 2.5;
const SIZE = 9, SIZE_PHOTO = 8.6, LINE = 1.2;
const THIN = 0.5, OUTER = 1.3;
const BLACK = rgb(0, 0, 0), SHADE = rgb(0.949, 0.949, 0.949);
/** Khung ảnh như file Word: cột ảnh trừ lề ô, tỉ lệ 4:3. */
const BOX_H = PHOTO_BOX_H_PT, BOX_W = BOX_H * 4 / 3;

type Ctx = { doc: PDFDocument; regular: PDFFont; bold: PDFFont; page: PDFPage; y: number; unicode: boolean };

/** Font chuẩn của PDF không có dấu tiếng Việt: bỏ dấu khi thiếu font nhúng. */
const safe = (ctx: Ctx, text: string) => (ctx.unicode ? text : text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[đĐ]/g, (c) => (c === "đ" ? "d" : "D")).replace(/[^\x20-\x7e\n]/g, "?"));

function wrap(ctx: Ctx, text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const raw of safe(ctx, text).split(/\r?\n/)) {
    const words = raw.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); continue; }
    let line = "";
    for (let word of words) {
      // Từ dài hơn cả ô: cắt theo ký tự
      while (font.widthOfTextAtSize(word, size) > width && word.length > 1) {
        let cut = word.length - 1;
        while (cut > 1 && font.widthOfTextAtSize(word.slice(0, cut), size) > width) cut -= 1;
        if (line) { out.push(line); line = ""; }
        out.push(word.slice(0, cut));
        word = word.slice(cut);
      }
      const next = line ? `${line} ${word}` : word;
      if (font.widthOfTextAtSize(next, size) <= width) line = next;
      else { out.push(line); line = word; }
    }
    out.push(line);
  }
  while (out.length > 1 && out.at(-1) === "") out.pop();
  return out;
}
const blockH = (lines: number, size: number) => lines * size * LINE;

function newPage(ctx: Ctx) {
  ctx.page = ctx.doc.addPage([A4.w, A4.h]);
  ctx.y = A4.h - MY;
}
const line = (ctx: Ctx, x1: number, y1: number, x2: number, y2: number, t = THIN) => ctx.page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: t, color: BLACK });
function rect(ctx: Ctx, x: number, top: number, w: number, h: number, t = THIN) {
  line(ctx, x, top, x + w, top, t); line(ctx, x, top - h, x + w, top - h, t);
  line(ctx, x, top, x, top - h, t); line(ctx, x + w, top, x + w, top - h, t);
}
/** Chữ nhiều dòng trong ô, căn giữa theo chiều dọc. */
function textIn(ctx: Ctx, lines: string[], font: PDFFont, size: number, x: number, top: number, w: number, h: number, align: "left" | "center" = "left") {
  const total = blockH(lines.length, size);
  let y = top - (h - total) / 2 - size * 0.95;
  for (const l of lines) {
    const tw = font.widthOfTextAtSize(l, size);
    ctx.page.drawText(l, { x: align === "center" ? x + (w - tw) / 2 : x + PAD_X, y, size, font, color: BLACK });
    y -= size * LINE;
  }
}
function check(ctx: Ctx, x: number, top: number, w: number, h: number) {
  const cx = x + w / 2, cy = top - h / 2;
  line(ctx, cx - 4, cy + 0.5, cx - 1.3, cy - 2.8, 1); line(ctx, cx - 1.3, cy - 2.8, cx + 4.5, cy + 4.5, 1);
}

function heading(ctx: Ctx, input: MaintenanceDocxInput, title: string) {
  const h = reportHeading(input.report, input.project);
  const top = ctx.y - 10;
  ctx.page.drawText(safe(ctx, h.left), { x: MX, y: top, size: SIZE, font: ctx.bold });
  const rw = ctx.bold.widthOfTextAtSize(safe(ctx, h.right), SIZE);
  ctx.page.drawText(safe(ctx, h.right), { x: MX + TEXT_W - rw, y: top, size: SIZE, font: ctx.bold });
  let y = top - 22;
  for (const t of [title, h.timeLine]) {
    const tw = ctx.bold.widthOfTextAtSize(safe(ctx, t), 10);
    ctx.page.drawText(safe(ctx, t), { x: MX + (TEXT_W - tw) / 2, y, size: 10, font: ctx.bold });
    y -= 13;
  }
  for (const t of [h.numberLine, h.dateLine]) {
    const tw = ctx.regular.widthOfTextAtSize(safe(ctx, t), SIZE);
    ctx.page.drawText(safe(ctx, t), { x: MX + TEXT_W - tw, y, size: SIZE, font: ctx.regular });
    y -= 12;
  }
  ctx.y = y - 4;
}

function summary(ctx: Ctx, input: MaintenanceDocxInput) {
  const xs = SUM_W.reduce<number[]>((acc, w, i) => [...acc, (acc[i] ?? MX) + w], [MX]);
  const labels = ["Item", "Specific Works to be Executed", "Check", "Result of Maintenance Inspection", "Proposal", "Remark"];
  const header = () => {
    const cells = labels.map((l, i) => wrap(ctx, l, ctx.bold, SIZE, SUM_W[i]! - 2 * PAD_X));
    const h = Math.max(31, ...cells.map((c) => blockH(c.length, SIZE) + 2 * PAD_Y));
    cells.forEach((c, i) => { textIn(ctx, c, ctx.bold, SIZE, xs[i]!, ctx.y, SUM_W[i]!, h, "center"); if (i) line(ctx, xs[i]!, ctx.y, xs[i]!, ctx.y - h); });
    line(ctx, MX, ctx.y, MX + TEXT_W, ctx.y, OUTER);
    line(ctx, MX, ctx.y, MX, ctx.y - h, OUTER); line(ctx, MX + TEXT_W, ctx.y, MX + TEXT_W, ctx.y - h, OUTER);
    // Kẻ đôi dưới hàng tiêu đề
    line(ctx, MX, ctx.y - h, MX + TEXT_W, ctx.y - h); line(ctx, MX, ctx.y - h - 1.6, MX + TEXT_W, ctx.y - h - 1.6);
    ctx.y -= h + 1.6;
  };
  const closeTable = () => line(ctx, MX, ctx.y, MX + TEXT_W, ctx.y, OUTER);
  const ensure = (h: number) => {
    if (ctx.y - h >= MY) return;
    closeTable(); newPage(ctx); header();
  };
  const fullRow = (text: string, minH: number, shade: boolean) => {
    const lines = wrap(ctx, text, ctx.bold, SIZE, TEXT_W - 2 * PAD_X - 2.5);
    const h = Math.max(minH, blockH(lines.length, SIZE) + 2 * PAD_Y);
    ensure(h);
    if (shade) ctx.page.drawRectangle({ x: MX, y: ctx.y - h, width: TEXT_W, height: h, color: SHADE });
    textIn(ctx, lines, ctx.bold, SIZE, MX + 2.5, ctx.y, TEXT_W, h);
    line(ctx, MX, ctx.y, MX + TEXT_W, ctx.y); line(ctx, MX, ctx.y - h, MX + TEXT_W, ctx.y - h);
    line(ctx, MX, ctx.y, MX, ctx.y - h, OUTER); line(ctx, MX + TEXT_W, ctx.y, MX + TEXT_W, ctx.y - h, OUTER);
    ctx.y -= h;
  };

  header();
  for (const part of input.report.checklist.parts) {
    fullRow(part.title, 16.5, true);
    for (const g of part.groups) {
      fullRow(g.title, 14.4, false);
      const spans = itemSpans(g.rows);
      // Các dòng cùng "Item" (ô gộp dọc) đi chung một khối, không tách trang
      for (let i = 0; i < g.rows.length; i += Math.max(1, spans[i]!)) {
        const rows = g.rows.slice(i, i + Math.max(1, spans[i]!));
        const cellLines = rows.map((r) => [r.work, r.result, r.proposal, r.remark].map((t, k) => wrap(ctx, t, ctx.regular, SIZE, SUM_W[[1, 3, 4, 5][k]!]! - 2 * PAD_X)));
        const heights = cellLines.map((cells) => Math.max(21, ...cells.map((c) => blockH(c.length, SIZE) + 2 * PAD_Y)));
        const itemLines = wrap(ctx, rows[0]!.item, ctx.regular, SIZE, SUM_W[0]! - 2 * PAD_X);
        const total = Math.max(heights.reduce((a, b) => a + b, 0), blockH(itemLines.length, SIZE) + 2 * PAD_Y);
        heights[heights.length - 1]! += total - heights.reduce((a, b) => a + b, 0);
        ensure(total);
        const top = ctx.y;
        textIn(ctx, itemLines, ctx.regular, SIZE, xs[0]!, top, SUM_W[0]!, total);
        let y = top;
        rows.forEach((r, k) => {
          const h = heights[k]!;
          const [work, result, proposal, remark] = cellLines[k]!;
          textIn(ctx, work!, ctx.regular, SIZE, xs[1]!, y, SUM_W[1]!, h);
          if (r.checked) check(ctx, xs[2]!, y, SUM_W[2]!, h);
          textIn(ctx, result!, ctx.regular, SIZE, xs[3]!, y, SUM_W[3]!, h);
          textIn(ctx, proposal!, ctx.regular, SIZE, xs[4]!, y, SUM_W[4]!, h);
          textIn(ctx, remark!, ctx.regular, SIZE, xs[5]!, y, SUM_W[5]!, h);
          if (k) line(ctx, xs[1]!, y, MX + TEXT_W, y);
          y -= h;
        });
        line(ctx, MX, top, MX + TEXT_W, top); line(ctx, MX, y, MX + TEXT_W, y);
        for (let c = 1; c < 6; c++) line(ctx, xs[c]!, top, xs[c]!, y);
        line(ctx, MX, top, MX, y, OUTER); line(ctx, MX + TEXT_W, top, MX + TEXT_W, y, OUTER);
        ctx.y = y;
      }
    }
  }
  closeTable();
}

/** Ảnh trong khung: ảnh ngang lấp kín khung (cắt đều như file Word), ảnh dọc giữ nguyên; luôn căn giữa ô. */
function photo(ctx: Ctx, image: PDFImage, w: number, h: number, x: number, top: number, cw: number, ch: number) {
  const fit = fitPhoto(w, h, BOX_W, BOX_H);
  const bx = x + (cw - fit.cx) / 2, by = top - (ch - fit.cy) / 2 - fit.cy;
  if (!fit.crop) { ctx.page.drawImage(image, { x: bx, y: by, width: fit.cx, height: fit.cy }); return; }
  const c = fit.crop;
  const fullW = fit.cx / (1 - (c.l + c.r) / 100000), fullH = fit.cy / (1 - (c.t + c.b) / 100000);
  ctx.page.pushOperators(pushGraphicsState(), rectangle(bx, by, fit.cx, fit.cy), clip(), endPath());
  ctx.page.drawImage(image, { x: bx - (fullW * c.l) / 100000, y: by - (fullH * c.b) / 100000, width: fullW, height: fullH });
  ctx.page.pushOperators(popGraphicsState());
}

async function photos(ctx: Ctx, input: MaintenanceDocxInput) {
  const groups = printedPhotoGroups(input.report.photoGroups);
  if (!groups.length) return;
  newPage(ctx);
  heading(ctx, input, "PHOTO REPORT OF M&E INSPECTION AND MAINTENANCE WORK");
  const xs = PHO_W.reduce<number[]>((acc, w, i) => [...acc, (acc[i] ?? MX) + w], [MX]);
  const header = () => {
    const h = 20;
    ["Item", "Description", "Photo 1", "Photo 2"].forEach((l, i) => { textIn(ctx, [l], ctx.bold, SIZE, xs[i]!, ctx.y, PHO_W[i]!, h, "center"); rect(ctx, xs[i]!, ctx.y, PHO_W[i]!, h, 0.8); });
    ctx.y -= h;
  };
  const cache = new Map<string, PDFImage | null>();
  const embed = async (path: string) => {
    if (!cache.has(path)) {
      const img = input.images[path];
      let out: PDFImage | null = null;
      try { out = img ? (img.ext === "png" ? await ctx.doc.embedPng(img.bytes) : await ctx.doc.embedJpg(img.bytes)) : null; } catch { out = null; }
      cache.set(path, out);
    }
    return cache.get(path) ?? null;
  };
  header();
  const ROW_H = PHOTO_ROW_PT;
  for (const [index, g] of groups.entries()) {
    const pairs = photoRows(g.photos);
    const lines = pairs.length ? pairs : [[null, null] as [null, null]];
    const desc = wrap(ctx, g.description, ctx.regular, SIZE_PHOTO, PHO_W[1]! - 2 * PAD_X);
    // Mô tả dài hơn các hàng ảnh: kéo cao hàng cuối
    const extra = Math.max(0, blockH(desc.length, SIZE_PHOTO) + 2 * PAD_Y - ROW_H * lines.length);
    // Item mới sang trang mới (trừ nhóm đầu, đã ở ngay dưới hàng tiêu đề)
    if (index > 0) { newPage(ctx); header(); }
    let segTop = ctx.y, first = true;
    const flush = (bottom: number) => {
      if (first) {
        textIn(ctx, [String(index + 1)], ctx.regular, SIZE_PHOTO, xs[0]!, segTop, PHO_W[0]!, segTop - bottom, "center");
        textIn(ctx, desc, ctx.regular, SIZE_PHOTO, xs[1]!, segTop, PHO_W[1]!, segTop - bottom);
        first = false;
      }
      rect(ctx, xs[0]!, segTop, PHO_W[0]!, segTop - bottom, 0.8);
      rect(ctx, xs[1]!, segTop, PHO_W[1]!, segTop - bottom, 0.8);
    };
    for (const [k, [a, b]] of lines.entries()) {
      const h = ROW_H + (k === lines.length - 1 ? extra : 0);
      if (ctx.y - h < MY) {
        if (ctx.y !== segTop) flush(ctx.y);
        newPage(ctx); header(); segTop = ctx.y;
      }
      for (const [side, p] of [a, b].entries()) {
        const x = xs[2 + side]!, w = PHO_W[2 + side]!;
        rect(ctx, x, ctx.y, w, h, 0.8);
        const img = p ? await embed(p.path) : null;
        if (p && img) photo(ctx, img, p.w || img.width, p.h || img.height, x, ctx.y, w, h);
      }
      ctx.y -= h;
    }
    flush(ctx.y);
  }
}

export async function buildMaintenancePdf(input: MaintenanceDocxInput, fonts: PdfFonts): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.registerFontkit(fontkit);
  doc.setTitle("M&E Inspection and Maintenance Work");
  doc.setCreator("Thiên Nhật Minh");
  let regular: PDFFont, bold: PDFFont, unicode = true;
  try {
    if (!fonts.regular || !fonts.bold) throw new Error("no font");
    regular = await doc.embedFont(fonts.regular, { subset: true });
    bold = await doc.embedFont(fonts.bold, { subset: true });
  } catch {
    regular = await doc.embedFont(StandardFonts.Helvetica);
    bold = await doc.embedFont(StandardFonts.HelveticaBold);
    unicode = false;
  }
  const ctx: Ctx = { doc, regular, bold, page: doc.addPage([A4.w, A4.h]), y: A4.h - MY, unicode };
  heading(ctx, input, "SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK");
  summary(ctx, input);
  await photos(ctx, input);
  return doc.save();
}

/** Một tài liệu ghép sau báo cáo: PDF giữ nguyên trang, ảnh (scan / chụp) thành một trang A4 vừa khít. */
export type BundlePart = { name: string; mime: string; bytes: Uint8Array };

export async function buildMaintenanceBundle(reportPdf: Uint8Array | null, parts: readonly BundlePart[]): Promise<{ bytes: Uint8Array; pageCount: number; warnings: string[] }> {
  const out = await PDFDocument.create();
  if (reportPdf) {
    const src = await PDFDocument.load(reportPdf, { ignoreEncryption: true });
    for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
  }
  const warnings: string[] = [];
  for (const part of parts) {
    try {
      if (part.mime === "application/pdf") {
        const src = await PDFDocument.load(part.bytes, { ignoreEncryption: true });
        for (const p of await out.copyPages(src, src.getPageIndices())) out.addPage(p);
        continue;
      }
      if (part.mime !== "image/jpeg" && part.mime !== "image/png") { warnings.push(`${part.name}: định dạng ảnh chưa ghép được vào PDF, đã bỏ qua`); continue; }
      const img = part.mime === "image/png" ? await out.embedPng(part.bytes) : await out.embedJpg(part.bytes);
      const [w, h] = img.width > img.height ? [A4.h, A4.w] : [A4.w, A4.h];
      const s = Math.min((w - 40) / img.width, (h - 40) / img.height);
      out.addPage([w, h]).drawImage(img, { x: (w - img.width * s) / 2, y: (h - img.height * s) / 2, width: img.width * s, height: img.height * s });
    } catch {
      warnings.push(`${part.name}: tệp hỏng hoặc không đọc được, đã bỏ qua`);
    }
  }
  return { bytes: await out.save(), pageCount: out.getPageCount(), warnings };
}
