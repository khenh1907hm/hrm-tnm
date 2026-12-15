import JSZip from "jszip";
import { itemSpans, photoRows, printedPhotoGroups, reportHeading, type MaintenanceProject, type MaintenanceReport, type ReportHeading } from "./types";

/**
 * Xuất Word theo mẫu "OVC M&E Maintenance": khổ A4, chữ Arial 10, tiêu đề Times New Roman đậm;
 * trang tóm tắt (bảng 6 cột, viền ngoài đậm, dưới hàng tiêu đề kẻ đôi) rồi sang trang PHOTO REPORT
 * (bảng Item | Description | Photo 1 | Photo 2, hàng tiêu đề lặp lại mỗi trang, mô tả gộp dọc theo số hàng ảnh).
 * Chạy được ở trình duyệt (jszip), không cần máy chủ.
 */
export type DocxImage = { bytes: Uint8Array; ext: "jpeg" | "png"; w: number; h: number };
export type MaintenanceDocxInput = {
  report: Pick<MaintenanceReport, "inspectionNo" | "reportDate" | "checklist" | "photoGroups">;
  project: Pick<MaintenanceProject, "name" | "customerName" | "code"> | null;
  /** Ảnh theo đường dẫn trong kho; thiếu ảnh nào thì để ô trống. */
  images: Record<string, DocxImage>;
  /** Trang tài liệu đính kèm (ảnh scan / trang PDF đã vẽ thành ảnh): mỗi ảnh một trang cuối file. */
  attachmentPages?: DocxImage[] | undefined;
};

const PAGE_W = 11906, PAGE_H = 16838, MARGIN_X = 720, MARGIN_Y = 1080;
const TEXT_W = PAGE_W - 2 * MARGIN_X;
const scale = (cols: number[]) => {
  const sum = cols.reduce((a, b) => a + b, 0);
  const out = cols.map((c) => Math.floor((c * TEXT_W) / sum));
  out[out.length - 1]! += TEXT_W - out.reduce((a, b) => a + b, 0);
  return out;
};
/** Tỉ lệ cột như mẫu (Item, Specific works, Check, Result, Proposal, Remark). */
export const SUMMARY_COLS = scale([1961, 2504, 905, 2693, 1517, 1376]);
/** Item, Description, Photo 1, Photo 2. */
export const PHOTO_COLS = scale([1038, 2805, 3440, 3416]);
const EMU_PER_DXA = 635;
const EMU_PER_PT = 12700;
/** Dòng ảnh cao 117pt, khung ảnh 111pt, ô không chừa lề trên/dưới: 6 dòng + hàng tiêu đề (~724pt) vừa vùng in 734pt của trang A4. */
export const PHOTO_ROW_PT = 117, PHOTO_BOX_H_PT = 111;
const PHOTO_ROW_H = PHOTO_ROW_PT * 20;

export const xmlEscape = (text: string) => text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")
  // Bỏ ký tự điều khiển XML không cho phép
  .replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, "");

type RunOpts = { bold?: boolean; size?: number; font?: string };
const run = (text: string, o: RunOpts = {}) => {
  const font = o.font ?? "Arial";
  return `<w:r><w:rPr><w:rFonts w:ascii="${font}" w:eastAsia="${font}" w:hAnsi="${font}" w:cs="${font}"/>${o.bold ? "<w:b/>" : ""}<w:sz w:val="${o.size ?? 20}"/><w:szCs w:val="${o.size ?? 20}"/></w:rPr><w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
};
type ParaOpts = RunOpts & { align?: "left" | "center" | "right" | "both"; after?: number; indent?: number; keepNext?: boolean; pageBreak?: boolean; extra?: string };
const para = (content: string, o: ParaOpts = {}) =>
  `<w:p><w:pPr>${o.keepNext ? "<w:keepNext/>" : ""}${o.pageBreak ? "<w:pageBreakBefore/>" : ""}<w:spacing w:before="0" w:after="${o.after ?? 0}" w:line="240" w:lineRule="auto"/>${o.indent ? `<w:ind w:left="${o.indent}" w:right="${o.indent}"/>` : ""}${o.extra ?? ""}<w:jc w:val="${o.align ?? "left"}"/></w:pPr>${content}</w:p>`;
/** Đoạn chữ, xuống dòng (\n) thành đoạn riêng như Word. */
const paras = (text: string, o: ParaOpts = {}) => {
  const lines = text.split(/\r?\n/);
  return lines.map((line) => para(line ? run(line, o) : "", o)).join("");
};

type Border = "single" | "double" | "nil";
type Edge = [Border, number];
const edge = (name: string, [kind, size]: Edge) => (kind === "nil" ? `<w:${name} w:val="nil"/>` : `<w:${name} w:val="${kind}" w:sz="${size}" w:space="0" w:color="000000"/>`);
type CellOpts = { width: number; span?: number; vMerge?: "restart" | "continue" | undefined; top?: Edge; left?: Edge; bottom?: Edge; right?: Edge; vAlign?: "top" | "center" | "bottom"; shade?: string | undefined };
const cell = (body: string, o: CellOpts) =>
  `<w:tc><w:tcPr><w:tcW w:w="${o.width}" w:type="dxa"/>${o.span && o.span > 1 ? `<w:gridSpan w:val="${o.span}"/>` : ""}${o.vMerge === "restart" ? '<w:vMerge w:val="restart"/>' : o.vMerge === "continue" ? "<w:vMerge/>" : ""}`
  + `<w:tcBorders>${edge("top", o.top ?? ["single", 2])}${edge("left", o.left ?? ["single", 6])}${edge("bottom", o.bottom ?? ["single", 2])}${edge("right", o.right ?? ["single", 6])}</w:tcBorders>`
  + `${o.shade ? `<w:shd w:val="clear" w:color="auto" w:fill="${o.shade}"/>` : ""}<w:vAlign w:val="${o.vAlign ?? "center"}"/></w:tcPr>${body || "<w:p/>"}</w:tc>`;
const tr = (cells: string, o: { height?: number; header?: boolean; cantSplit?: boolean } = {}) =>
  `<w:tr><w:trPr>${o.cantSplit ? "<w:cantSplit/>" : ""}${o.height ? `<w:trHeight w:val="${o.height}"/>` : ""}${o.header ? "<w:tblHeader/>" : ""}</w:trPr>${cells}</w:tr>`;
const table = (cols: number[], rows: string, margins = '<w:top w:w="45" w:type="dxa"/><w:left w:w="70" w:type="dxa"/><w:bottom w:w="30" w:type="dxa"/><w:right w:w="70" w:type="dxa"/>') =>
  `<w:tbl><w:tblPr><w:tblW w:w="${TEXT_W}" w:type="dxa"/><w:jc w:val="center"/><w:tblLayout w:type="fixed"/><w:tblCellMar>${margins}</w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="1" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>`
  + `<w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c}"/>`).join("")}</w:tblGrid>${rows}</w:tbl>`;

/** Khối đầu trang: khách hàng (trái) — dự án (phải), tiêu đề, lần trong năm, số, ngày. */
function headingBlock(h: ReportHeading, title: string, pageBreakBefore: boolean) {
  const tabs = `<w:tabs><w:tab w:val="right" w:pos="${TEXT_W}"/></w:tabs>`;
  const company = `<w:p><w:pPr>${pageBreakBefore ? "<w:pageBreakBefore/>" : ""}${tabs}<w:spacing w:before="0" w:after="200"/></w:pPr>${run(h.left, { bold: true })}<w:r><w:tab/></w:r>${run(h.right, { bold: true })}</w:p>`;
  const heading = (text: string) => para(run(text, { bold: true, size: 21, font: "Times New Roman" }), { align: "center", after: 25, keepNext: true });
  return company + heading(title) + heading(h.timeLine)
    + para(run(h.numberLine), { align: "right", after: 36 }) + para(run(h.dateLine), { align: "right", after: 120 });
}

function summaryTable(report: MaintenanceDocxInput["report"]) {
  const c = SUMMARY_COLS;
  const outer: Edge = ["single", 12];
  const head = tr([
    ["Item", 0], ["Specific Works to be Executed", 1], ["Check", 2], ["Result of Maintenance Inspection", 3], ["Proposal", 4], ["Remark", 5],
  ].map(([label, i]) => cell(para(run(String(label), { bold: true }), { align: "center" }), {
    width: c[i as number]!, top: outer, bottom: ["double", 6], left: i === 0 ? outer : ["single", 6], right: i === 5 ? outer : ["single", 6],
  })).join(""), { height: 629, header: true, cantSplit: true });
  const fullRow = (text: string, height: number, topEdge: Edge, shade?: string) => tr(cell(para(run(text, { bold: true }), { indent: 50 }), { width: TEXT_W, span: 6, left: outer, right: outer, top: topEdge, shade }), { height, cantSplit: true });

  let rows = head;
  report.checklist.parts.forEach((part, partIndex) => {
    rows += fullRow(part.title, 330, partIndex === 0 ? ["double", 6] : ["single", 12], "F2F2F2");
    part.groups.forEach((g) => {
      rows += fullRow(g.title, 288, ["single", 2]);
      const spans = itemSpans(g.rows);
      g.rows.forEach((r, index) => {
        const span = spans[index]!;
        const itemCell = cell(span === 0 ? "" : paras(r.item), { width: c[0]!, left: outer, vMerge: span === 0 ? "continue" : span > 1 ? "restart" : undefined });
        rows += tr(
          itemCell
          + cell(paras(r.work), { width: c[1]! })
          + cell(r.checked ? para(run("✓", { font: "Segoe UI Symbol", size: 26 }), { align: "center" }) : "", { width: c[2]! })
          + cell(paras(r.result), { width: c[3]! })
          + cell(paras(r.proposal), { width: c[4]! })
          + cell(paras(r.remark), { width: c[5]!, right: outer }),
          { height: 420, cantSplit: true },
        );
      });
    });
  });
  // Viền dưới đậm cho cả bảng: thêm hàng mỏng khép bảng
  rows += tr(cell("", { width: TEXT_W, span: 6, left: outer, right: outer, top: outer, bottom: outer }), { height: 20 });
  return table(c, rows);
}

type Placed = { rid: string; cx: number; cy: number; docId: number; crop?: Crop | undefined };
const drawing = (p: Placed) =>
  `<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${p.cx}" cy="${p.cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:docPr id="${p.docId}" name="Picture ${p.docId}"/>`
  + `<wp:cNvGraphicFramePr><a:graphicFrameLocks xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" noChangeAspect="1"/></wp:cNvGraphicFramePr>`
  + `<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">`
  + `<pic:nvPicPr><pic:cNvPr id="${p.docId}" name="Picture ${p.docId}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${p.rid}"/>${p.crop ? `<a:srcRect l="${p.crop.l}" t="${p.crop.t}" r="${p.crop.r}" b="${p.crop.b}"/>` : ""}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>`
  + `<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${p.cx}" cy="${p.cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>`;

/** Phần cắt bớt mỗi cạnh ảnh, đơn vị 1/1000 phần trăm như Word (100000 = cả ảnh). */
export type Crop = { l: number; t: number; r: number; b: number };
/**
 * Khung ảnh ngang như mẫu (~5,7 × 4,3 cm, 4:3): mọi ảnh lấp kín khung, căn giữa
 * (lệch tỉ lệ thì cắt đều hai bên hoặc trên dưới, như "cover"); ảnh dọc cũng thành khung ngang.
 */
export function fitPhoto(w: number, h: number, boxW: number, boxH: number): { cx: number; cy: number; crop?: Crop } {
  const ratio = w > 0 && h > 0 ? w / h : 4 / 3;
  const box = boxW / boxH;
  if (Math.abs(ratio - box) < 0.005) return { cx: boxW, cy: boxH };
  if (ratio > box) {
    const side = Math.round(((1 - box / ratio) / 2) * 100000);
    return { cx: boxW, cy: boxH, crop: { l: side, t: 0, r: side, b: 0 } };
  }
  const edge = Math.round(((1 - ratio / box) / 2) * 100000);
  return { cx: boxW, cy: boxH, crop: { l: 0, t: edge, r: 0, b: edge } };
}

function photoTable(report: MaintenanceDocxInput["report"], place: (path: string) => Placed | null) {
  const c = PHOTO_COLS;
  const line: Edge = ["single", 8];
  const all = { top: line, left: line, bottom: line, right: line };
  const head = () => tr(["Item", "Description", "Photo 1", "Photo 2"].map((label, i) => cell(para(run(label, { bold: true }), { align: "center" }), { width: c[i]!, ...all })).join(""), { height: 400, header: true, cantSplit: true });
  const margins = '<w:top w:w="0" w:type="dxa"/><w:left w:w="60" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="60" w:type="dxa"/>';
  // Mỗi Item (nhóm ảnh) là một bảng riêng, ngăn bởi đoạn ngắt trang cao 1pt: Item mới luôn bắt đầu ở trang mới (Word lẫn LibreOffice)
  const breakPara = '<w:p><w:pPr><w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/><w:rPr><w:sz w:val="2"/></w:rPr></w:pPr></w:p>';
  return printedPhotoGroups(report.photoGroups).map((g, index) => {
    let rows = head();
    const pairs = photoRows(g.photos);
    const lines = pairs.length ? pairs : [[null, null] as const];
    lines.forEach(([a, b], lineIndex) => {
      const vMerge = lines.length > 1 ? (lineIndex === 0 ? "restart" : "continue") : undefined;
      const photoCell = (photo: { path: string } | null, width: number) => {
        const placed = photo ? place(photo.path) : null;
        // Dấu đoạn cỡ 1pt để dòng không cao hơn ảnh (không bị chừa chỗ cho phần chân chữ)
        return cell(placed ? para(drawing(placed), { align: "center" }).replace("</w:pPr>", '<w:rPr><w:sz w:val="2"/></w:rPr></w:pPr>') : "", { width, ...all });
      };
      rows += tr(
        cell(lineIndex === 0 ? para(run(String(index + 1), { size: 19 }), { align: "center" }) : "", { width: c[0]!, ...all, vMerge })
        + cell(lineIndex === 0 ? paras(g.description, { size: 19, after: 20 }) : "", { width: c[1]!, ...all, vMerge, vAlign: "center" })
        + photoCell(a, c[2]!) + photoCell(b, c[3]!),
        { height: PHOTO_ROW_H, cantSplit: true },
      );
    });
    return table(c, rows, margins);
  }).join(breakPara);
}

const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"';

/** Dựng document.xml và danh sách ảnh cần nhúng (tách riêng để kiểm thử không cần nén). */
export function buildDocumentXml(input: MaintenanceDocxInput): { xml: string; media: { rid: string; file: string; bytes: Uint8Array }[] } {
  const h = reportHeading(input.report, input.project);
  const media: { rid: string; file: string; bytes: Uint8Array }[] = [];
  const byPath = new Map<string, { rid: string; file: string }>();
  let docId = 1;
  const boxH = PHOTO_BOX_H_PT * EMU_PER_PT, boxW = Math.round(boxH * 4 / 3);
  const place = (path: string): Placed | null => {
    const image = input.images[path];
    if (!image) return null;
    let entry = byPath.get(path);
    if (!entry) {
      entry = { rid: `rIdImg${media.length + 1}`, file: `image${media.length + 1}.${image.ext === "png" ? "png" : "jpeg"}` };
      byPath.set(path, entry);
      media.push({ ...entry, bytes: image.bytes });
    }
    return { rid: entry.rid, ...fitPhoto(image.w, image.h, boxW, boxH), docId: docId++ };
  };
  // Trang đính kèm: mỗi tệp/trang một trang, ảnh vừa vùng in, căn giữa
  const maxW = TEXT_W * EMU_PER_DXA, maxH = (PAGE_H - 2 * MARGIN_Y - 400) * EMU_PER_DXA;
  const attachmentXml = (input.attachmentPages ?? []).map((image, i) => {
    const entry = { rid: `rIdAtt${i + 1}`, file: `att${i + 1}.${image.ext === "png" ? "png" : "jpeg"}` };
    media.push({ ...entry, bytes: image.bytes });
    const k = Math.min(maxW / image.w, maxH / image.h);
    return para(drawing({ rid: entry.rid, cx: Math.round(image.w * k), cy: Math.round(image.h * k), docId: docId++ }), { align: "center", pageBreak: true });
  }).join("");
  const body = headingBlock(h, "SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK", false)
    + summaryTable(input.report)
    + para("")
    + (printedPhotoGroups(input.report.photoGroups).length ? headingBlock(h, "PHOTO REPORT OF M&E INSPECTION AND MAINTENANCE WORK", true) + photoTable(input.report, place) + para("") : "")
    + attachmentXml;
  const sect = `<w:sectPr><w:pgSz w:w="${PAGE_W}" w:h="${PAGE_H}"/><w:pgMar w:top="${MARGIN_Y}" w:right="${MARGIN_X}" w:bottom="${MARGIN_Y}" w:left="${MARGIN_X}" w:header="567" w:footer="567" w:gutter="0"/></w:sectPr>`;
  return { xml: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ${NS}><w:body>${body}${sect}</w:body></w:document>`, media };
}

const STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:eastAsia="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:color w:val="000000"/><w:sz w:val="20"/><w:szCs w:val="20"/><w:lang w:val="en-US" w:eastAsia="en-US" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults><w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style><w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>`;

/** Gói .docx hoàn chỉnh. */
export async function buildMaintenanceDocx(input: MaintenanceDocxInput): Promise<Uint8Array> {
  const { xml, media } = buildDocumentXml(input);
  const zip = new JSZip();
  // Không tạo mục thư mục trong zip: Word qua dịch vụ đồng soạn thảo từng từ chối tệp có mục thư mục
  const put = (name: string, data: string | Uint8Array) => zip.file(name, data, { createFolders: false });
  put("[Content_Types].xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`);
  put("_rels/.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`);
  put("docProps/core.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>M&amp;E Inspection and Maintenance Work</dc:title><dc:creator>Thiên Nhật Minh</dc:creator></cp:coreProperties>`);
  put("word/styles.xml", STYLES);
  put("word/settings.xml", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:defaultTabStop w:val="720"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`);
  put("word/_rels/document.xml.rels", `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/><Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>${media.map((m) => `<Relationship Id="${m.rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${m.file}"/>`).join("")}</Relationships>`);
  put("word/document.xml", xml);
  for (const m of media) put(`word/media/${m.file}`, m.bytes);
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
}
