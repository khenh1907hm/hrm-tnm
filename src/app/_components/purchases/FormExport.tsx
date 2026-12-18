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
export function FormExportButtons(props: { code: FormCode; fileBase: string; build: (forms: FormsModule, template: ArrayBuffer | null) => Promise<Uint8Array>; setNotice: Notify; compact?: boolean; attachments?: (() => Promise<{ api: AttachmentApi; items: Attachment[] }>) | undefined; fileName?: (() => Promise<string | null>) | undefined }) {
  const [busy, setBusy] = useState<"xlsx" | "pdf" | "print" | null>(null);
  const run = async (format: "xlsx" | "pdf" | "print") => {
    setBusy(format);
    try {
      const [forms, template] = await Promise.all([import("../../../modules/procurement-forms/forms"), loadTemplate(props.code)]);
      const bytes = await withSigns(forms, format === "print", () => props.build(forms, template));
      // Tên file theo tên biểu mẫu (vd "Phiếu yêu cầu vật tư YCVT-PR-2612-002.xlsx"), không dùng mã P-COST-08
      // fileName đặt cả tên file (vd POD-<mã dự án>-<mã vật tư>-<lần đặt>); không có thì "<tên biểu mẫu> <mã phiếu>"
      const custom = await props.fileName?.();
      const name = safeName(`${custom || `${FORM_TITLES[props.code]} ${props.fileBase}`}${format === "print" ? " (bản in)" : ""}`);
      if (format === "xlsx") downloadBytes(bytes, `${name}.xlsx`, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
      else {
        const { convertXlsxToPdf } = await import("../profileExport");
        let pdf = await convertXlsxToPdf(bytes);
        if (props.code === "P-CC-08") pdf = await firstPageOnly(pdf);
        const attached = await props.attachments?.();
        if (attached?.items.length) {
          const { parts, skipped } = await attachmentParts(attached.api, attached.items, convertXlsxToPdf);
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
        <FileDown className="ico" size={16} aria-hidden="true" /> {busy === "pdf" ? "Đang tạo…" : "PDF"}
      </button>
      <button type="button" className="button" disabled={busy !== null} onClick={() => void run("print")} title="Bản in để ký tay: để trống chỗ ký, chỉ ghi họ tên người ký">
        <Printer className="ico" size={16} aria-hidden="true" /> {busy === "print" ? "Đang tạo…" : props.compact ? "In" : "Bản in"}
      </button>
    </span>
  );
}

const extOf = (name: string) => name.toLowerCase().split(".").pop() ?? "";

/** Tệp đính kèm → phần ghép sau phiếu: PDF, ảnh giữ nguyên; Excel chuyển sang PDF; loại khác báo lại. */
async function attachmentParts(api: AttachmentApi, items: readonly Attachment[], toPdf: (bytes: Uint8Array) => Promise<Uint8Array>): Promise<{ parts: MergePart[]; skipped: string[] }> {
  const parts: MergePart[] = [], skipped: string[] = [];
  for (const item of items) {
    const ext = extOf(item.fileName), title = item.fileName;
    if (!["pdf", "jpg", "jpeg", "png", "xlsx"].includes(ext)) { skipped.push(`${title}: không phải PDF / ảnh / Excel, chưa gộp được`); continue; }
    try {
      const bytes = await api.download(item);
      if (ext === "pdf") parts.push({ title, kind: "pdf", bytes });
      else if (ext === "xlsx") parts.push({ title, kind: "pdf", bytes: await toPdf(bytes) });
      else parts.push({ title, kind: "image", bytes, extension: ext === "png" ? "png" : "jpeg" });
    } catch { skipped.push(`${title}: không tải hoặc chuyển được, chưa gộp`); }
  }
  return { parts, skipped };
}

/**
 * Một file PDF gửi NCC ở bước PO: trang PO (P-CC-08) + file PDF Điều khoản & Điều kiện của công ty (PO's condition, giữ nguyên trang)
 * + báo giá / hợp đồng NCC đã ký.
 * File so sánh giá là tài liệu nội bộ nên không gộp vào. Tệp không phải PDF / ảnh (Excel, Word…) được bỏ qua và báo lại.
 */
export function PoBundleButton(props: { orderId: string; fileBase: string; build: (forms: FormsModule, template: ArrayBuffer) => Promise<Uint8Array>; setNotice: Notify }) {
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
      downloadBytes(merged.bytes, `${safeName(`${FORM_TITLES["P-CC-08"]} ${props.fileBase} (kèm điều khoản, báo giá)`)}.pdf`, "application/pdf");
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
