"use client";
import { useState } from "react";
import { FileDown, FileSpreadsheet, Files, Printer } from "lucide-react";
import { getSupabaseClient } from "../../../lib/supabase/client";
import type { ApprovalRole } from "../../../modules/purchases/approval";
import type { SignImage } from "../../../modules/procurement-forms/forms";
import { FORM_TITLES, type FormCode } from "../../../modules/procurement-forms/titles";
import type { Notify } from "../Toast";
import { errorMessage } from "../projects/projectShared";
import type { MergePart } from "../../../modules/exports/pdf/mergeProfilePdf";
import { purchaseFiles, type Attachment, type AttachmentApi } from "./purchaseFiles";

/** Cover file kèm vào cuối PDF (chỉ hai tờ Cover và Detail). */
export type CoverSource = { path: string; fileName: string; load: () => Promise<Uint8Array> };

export type FormsModule = typeof import("../../../modules/procurement-forms/forms");

/** Mẫu chỉ có một trang: ComPDF sinh thêm trang trắng (chỉ còn đầu / chân trang) khi in theo tỷ lệ, bỏ đi. */
async function firstPageOnly(bytes: Uint8Array): Promise<Uint8Array> {
  const { PDFDocument } = await import("pdf-lib");
  const document = await PDFDocument.load(bytes);
  while (document.getPageCount() > 1) document.removePage(document.getPageCount() - 1);
  return document.save();
}

/** Tải file mẫu Excel của công ty (public/templates/quy-trinh). */
async function loadTemplate(code: FormCode): Promise<ArrayBuffer | null> {
  const response = await fetch(`/templates/quy-trinh/${code}.xlsx`, { cache: "no-cache" });
  if (!response.ok) throw new Error("FORM_TEMPLATE_MISSING");
  return response.arrayBuffer();
}

export function downloadBytes(bytes: Uint8Array, fileName: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/** Ảnh chữ ký (data URL trong hồ sơ nhân sự) → bytes PNG/JPEG kèm kích thước để chèn vào Excel. */
async function signImage(dataUrl: string): Promise<SignImage | null> {
  try {
    const blob = await (await fetch(dataUrl)).blob();
    const bitmap = await createImageBitmap(blob);
    const { width, height } = bitmap;
    if (blob.type === "image/png" || blob.type === "image/jpeg") {
      bitmap.close();
      return { bytes: new Uint8Array(await blob.arrayBuffer()), width, height, extension: blob.type === "image/png" ? "png" : "jpeg" };
    }
    // Định dạng khác (webp…): vẽ lại thành PNG, giữ nền trong suốt
    const canvas = document.createElement("canvas");
    canvas.width = width; canvas.height = height;
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0);
    bitmap.close();
    const png = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    return png ? { bytes: new Uint8Array(await png.arrayBuffer()), width, height, extension: "png" } : null;
  } catch { return null; }
}
/** Chữ ký trong hồ sơ của người đã ký từng bước (chỉ bước đã ký của phiếu mình được xem). */
async function loadSignatures(stepIds: readonly string[]): Promise<Map<string, SignImage>> {
  const client = getSupabaseClient();
  const map = new Map<string, SignImage>();
  if (!client || !stepIds.length) return map;
  const { data, error } = await client.rpc("approval_step_signatures", { p_ids: [...stepIds] });
  if (error) return map;
  for (const row of (data ?? []) as { step_id: string; image: string }[]) {
    const image = row.image ? await signImage(row.image) : null;
    if (image) map.set(String(row.step_id), image);
  }
  return map;
}
/** Gắn ô ký theo phòng ban của người ký vào các bước. */
export async function withSignBoxes<T extends { id: string }>(steps: readonly T[]): Promise<(T & { box?: ApprovalRole | undefined })[]> {
  const client = getSupabaseClient();
  if (!client || !steps.length) return [...steps];
  const { data, error } = await client.rpc("approval_step_departments", { p_ids: steps.map((step) => step.id) });
  if (error) throw new Error("Không lấy được phòng ban của người ký, thử lại.");
  const boxes = new Map(((data ?? []) as { step_id: string; department: ApprovalRole | null }[]).map((row) => [String(row.step_id), row.department]));
  return steps.map((step) => ({ ...step, box: boxes.get(step.id) ?? undefined }));
}
/** Điền mẫu với ô ký theo cách xuất: bản điện tử có chữ ký (hoặc tên thay chữ ký), bản in để trống chỗ ký tay. */
async function withSigns<T>(forms: FormsModule, print: boolean, work: () => Promise<T>): Promise<T> {
  forms.setSignContext({ print, load: loadSignatures });
  try { return await work(); } finally { forms.setSignContext(null); }
}

const safeName = (text: string) => text.normalize("NFC").replace(/[\\/:*?"<>|]+/g, "-").replace(/\s+/g, " ").trim().slice(0, 120);

/**
 * Hai nút "Excel <tên biểu mẫu>" và "PDF": điền dữ liệu đang xem vào đúng mẫu công ty rồi tải về.
 * PDF chuyển từ chính file Excel đó trên máy chủ (cần máy chuyển PDF đã cài; chưa có thì báo rõ).
 */
export function FormExportButtons(props: { code: FormCode; fileBase: string; build: (forms: FormsModule, template: ArrayBuffer | null) => Promise<Uint8Array>; setNotice: Notify; compact?: boolean; attachments?: (() => Promise<{ api: AttachmentApi; items: Attachment[]; cover?: CoverSource | undefined }>) | undefined; /** Đang chọn kèm Cover & Detail: ghi rõ trên nút. */ withCover?: boolean; fileName?: (() => Promise<string | null>) | undefined }) {
  const [busy, setBusy] = useState<"xlsx" | "pdf" | "print" | null>(null);
  const run = async (format: "xlsx" | "pdf" | "print") => {
    setBusy(format);
    try {
      const [forms, template] = await Promise.all([import("../../../modules/procurement-forms/forms"), loadTemplate(props.code)]);
      const bytes = await withSigns(forms, format === "print", () => props.build(forms, template));
      // Tên file chỉ là mã phiếu (vd PO-<mã dự án>-<mã vật tư>-<lần đặt>, YCVT-…), không thêm tên biểu mẫu hay tên NCC / dự án.
      // fileName tính tên lúc bấm (cần đọc thêm dữ liệu); không có thì dùng fileBase.
      const custom = await props.fileName?.();
      const name = safeName(custom || props.fileBase);
      if (format === "xlsx") downloadBytes(bytes, `${name}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      else {
        const { convertXlsxToPdf } = await import("../profileExport");
        // Phiếu và tệp đính kèm chuyển cùng lúc: thời gian chờ bằng tệp lâu nhất chứ không cộng dồn
        const [form, attached] = await Promise.all([
          convertXlsxToPdf(bytes),
          props.attachments?.().then(async ({ api, items, cover }) => (items.length || cover ? attachmentParts(api, items, convertXlsxToPdf, props.code === "P-COST-01", cover) : null)),
        ]);
        let pdf = props.code === "P-CC-08" ? await firstPageOnly(form) : form;
        if (attached) {
          const { parts, skipped } = attached;
          const { mergeProfilePdf } = await import("../../../modules/exports/pdf/mergeProfilePdf");
          const merged = await mergeProfilePdf(pdf, parts);
          pdf = merged.bytes;
          const warnings = [...merged.warnings, ...skipped];
          if (warnings.length) props.setNotice(`Đã tạo PDF (${merged.pageCount} trang). ${warnings.join("; ")}.`, "warning");
        }
        downloadBytes(pdf, `${name}.pdf`, "application/pdf");
      }
    } catch (error) {
      props.setNotice(error instanceof Error && !/^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : errorMessage(error), "error");
    } finally { setBusy(null); }
  };
  return (
    <span className="button-row form-export">
      <button type="button" className="button" disabled={busy !== null} onClick={() => void run("xlsx")} title={`Tải ${FORM_TITLES[props.code]} (${props.code}) theo mẫu Excel của công ty`}>
        <FileSpreadsheet className="ico" size={16} aria-hidden="true" /> {busy === "xlsx" ? "Đang tạo…" : props.compact ? "Excel" : `Excel ${FORM_TITLES[props.code]}`}
      </button>
      <button type="button" className="button" disabled={busy !== null} onClick={() => void run("pdf")} title="Tải bản PDF (chuyển từ file Excel theo mẫu)">
        <FileDown className="ico" size={16} aria-hidden="true" /> {busy === "pdf" ? "Đang tạo…" : props.withCover ? "PDF kèm Cover & Detail" : "PDF"}
      </button>
      <button type="button" className="button" disabled={busy !== null} onClick={() => void run("print")} title="Bản in để ký tay: để trống chỗ ký, chỉ ghi họ tên người ký">
        <Printer className="ico" size={16} aria-hidden="true" /> {busy === "print" ? "Đang tạo…" : props.compact ? "In" : "Bản in"}
      </button>
    </span>
  );
}

const extOf = (name: string) => name.toLowerCase().split(".").pop() ?? "";

/** PDF của tệp Excel đính kèm đã chuyển trong phiên này (tệp đã lưu không đổi nội dung): xuất lại không phải chờ và không tốn lượt chuyển. */
const convertedAttachments = new Map<string, Promise<Uint8Array>>();
const MAX_CONVERTED = 10;
async function convertAttachment(path: string, load: () => Promise<Uint8Array>, toPdf: (bytes: Uint8Array) => Promise<Uint8Array>, coverOnly: boolean): Promise<Uint8Array> {
  const known = convertedAttachments.get(path);
  if (known) return known;
  const pending = (async () => {
    // Confirm Contract: cover file chỉ gộp Cover và Detail, không gộp lại tờ CFC và ngân sách nằm cùng file
    const [bytes, slim] = await Promise.all([load(), coverOnly ? import("../../../modules/procurement-forms/coverSheets").then((mod) => mod.coverForPdf) : import("../../../modules/exports/pdf/slimWorkbook").then((mod) => (file: Uint8Array) => mod.slimWorkbookForPdf(file))]);
    return toPdf(await slim(bytes));
  })();
  convertedAttachments.set(path, pending);
  if (convertedAttachments.size > MAX_CONVERTED) convertedAttachments.delete(convertedAttachments.keys().next().value!);
  // Lỗi thì quên đi để lần xuất sau thử lại
  pending.catch(() => convertedAttachments.delete(path));
  return pending;
}

/** Tệp đính kèm → phần ghép sau phiếu, giữ thứ tự: PDF, ảnh giữ nguyên; Excel chuyển sang PDF; loại khác báo lại. */
async function attachmentParts(api: AttachmentApi, items: readonly Attachment[], toPdf: (bytes: Uint8Array) => Promise<Uint8Array>, coverOnly: boolean, cover?: CoverSource): Promise<{ parts: MergePart[]; skipped: string[] }> {
  const failed = (title: string, error: unknown) => `${title}: chưa gộp được vì ${error instanceof Error ? error.message.replace(/\.$/, "") : "không tải hoặc chuyển được"}`;
  const last = cover && convertAttachment(cover.path, cover.load, toPdf, true).then((bytes): MergePart => ({ title: cover.fileName, kind: "pdf", bytes }), (error: unknown) => failed(cover.fileName, error));
  const results = await Promise.all([...items.map(async (item): Promise<MergePart | string> => {
    const ext = extOf(item.fileName), title = item.fileName;
    if (!["pdf", "jpg", "jpeg", "png", "xlsx"].includes(ext)) return `${title}: không phải PDF / ảnh / Excel, chưa gộp được`;
    try {
      if (ext === "xlsx") return { title, kind: "pdf", bytes: await convertAttachment(item.path, () => api.download(item), toPdf, coverOnly) };
      const bytes = await api.download(item);
      return ext === "pdf" ? { title, kind: "pdf", bytes } : { title, kind: "image", bytes, extension: ext === "png" ? "png" : "jpeg" };
    } catch (error) { return failed(title, error); }
  }), ...(last ? [last] : [])]);
  return { parts: results.filter((item) => typeof item !== "string"), skipped: results.filter((item) => typeof item === "string") };
}

/**
 * Một file PDF gửi NCC ở bước PO: trang PO (P-CC-08) + file PDF Điều khoản & Điều kiện của công ty (PO's condition, giữ nguyên trang)
 * + báo giá / hợp đồng NCC đã ký.
 * File so sánh giá là tài liệu nội bộ nên không gộp vào. Tệp không phải PDF / ảnh (Excel, Word…) được bỏ qua và báo lại.
 */
export function PoBundleButton(props: { orderId: string; fileBase: string; fileName?: (() => Promise<string | null>) | undefined; build: (forms: FormsModule, template: ArrayBuffer) => Promise<Uint8Array>; setNotice: Notify }) {
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const [forms, template, files, { convertXlsxToPdf }, { mergeProfilePdf }, conditions] = await Promise.all([
        import("../../../modules/procurement-forms/forms"), loadTemplate("P-CC-08"), purchaseFiles.list(props.orderId),
        import("../profileExport"), import("../../../modules/exports/pdf/mergeProfilePdf"),
        fetch("/templates/quy-trinh/P-CC-08-dieu-khoan.pdf", { cache: "no-cache" }).then((response) => { if (!response.ok) throw new Error("Thiếu file Điều khoản & Điều kiện PO."); return response.arrayBuffer(); }),
      ]);
      const cover = await firstPageOnly(await convertXlsxToPdf(await withSigns(forms, false, () => props.build(forms, template!))));
      const quotes = files.filter((item) => item.kind === "signed_quote");
      const skipped = quotes.filter((item) => !["pdf", "jpg", "jpeg", "png"].includes(extOf(item.fileName))).map((item) => item.fileName);
      const parts = await Promise.all(quotes.filter((item) => !skipped.includes(item.fileName)).map(async (item) => {
        const bytes = await purchaseFiles.download(item);
        const ext = extOf(item.fileName);
        return ext === "pdf" ? { title: item.fileName, kind: "pdf" as const, bytes } : { title: item.fileName, kind: "image" as const, bytes, extension: ext === "png" ? "png" as const : "jpeg" as const };
      }));
      const merged = await mergeProfilePdf(cover, [{ title: "Điều khoản & Điều kiện", kind: "pdf", bytes: new Uint8Array(conditions) }, ...parts]);
      downloadBytes(merged.bytes, `${safeName((await props.fileName?.()) || props.fileBase)}.pdf`, "application/pdf");
      const warnings = [...merged.warnings, ...skipped.map((name) => `${name}: không phải PDF / ảnh, chưa gộp được`)];
      props.setNotice(warnings.length ? `Đã tạo PDF gộp (${merged.pageCount} trang). ${warnings.join("; ")}.` : `Đã tạo PDF gộp: PO + điều khoản + ${parts.length} báo giá (${merged.pageCount} trang).`, warnings.length ? "warning" : "success");
    } catch (error) {
      props.setNotice(error instanceof Error && !/^[A-Z][A-Z0-9_]+$/.test(error.message) ? error.message : errorMessage(error), "error");
    } finally { setBusy(false); }
  };
  return (
    <button type="button" className="button primary" disabled={busy} onClick={() => void run()} title="PO + Điều khoản & Điều kiện + báo giá NCC đã ký, gộp thành một PDF gửi NCC">
      <Files className="ico" size={16} aria-hidden="true" /> {busy ? "Đang gộp…" : "PDF gộp gửi NCC"}
    </button>
  );
}
