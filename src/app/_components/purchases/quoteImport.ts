"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { finalQuotePrice, parseQuoteRows, type QuoteData } from "../../../modules/purchases/quoteParse";
import { loadPdfjs } from "../../../lib/pdfjs";

/**
 * Đọc báo giá NCC: (1) PDF có chữ → dò ngay trên máy, không tốn gì; (2) không chắc / bản scan / ảnh → nhờ Gemini ở máy chủ.
 */
export type QuoteReadResult = { data: QuoteData; source: "text" | "ai"; problems: string[] };

const MAX_PAGES = 3;

type TextItem = { str: string; transform: number[] };

/** Chữ của PDF xếp thành dòng (cùng tung độ), mỗi dòng các ô theo hoành độ. */
async function pdfRows(file: Blob): Promise<{ rows: string[][]; images: string[] }> {
  const pdfjs = await loadPdfjs();
  const task = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const pdf = await task.promise;
  try {
    const rows: string[][] = [];
    const images: string[] = [];
    for (let number = 1; number <= Math.min(pdf.numPages, MAX_PAGES); number += 1) {
      const page = await pdf.getPage(number);
      const content = await page.getTextContent();
      const lines: { y: number; parts: { x: number; s: string }[] }[] = [];
      for (const raw of content.items) {
        const item = raw as unknown as TextItem;
        if (typeof item.str !== "string" || !item.str.trim()) continue;
        const y = Math.round(item.transform[5] ?? 0), x = item.transform[4] ?? 0;
        let line = lines.find((entry) => Math.abs(entry.y - y) <= 3);
        if (!line) { line = { y, parts: [] }; lines.push(line); }
        line.parts.push({ x, s: item.str.trim() });
      }
      lines.sort((a, b) => b.y - a.y);
      for (const line of lines) rows.push(line.parts.sort((a, b) => a.x - b.x).map((part) => part.s));
      // Trang gần như không có chữ (bản scan): vẽ ra ảnh để AI đọc
      if (lines.length < 5) {
        const base = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(2.5, 1600 / base.width) });
        const canvas = document.createElement("canvas");
        canvas.width = Math.round(viewport.width); canvas.height = Math.round(viewport.height);
        await page.render({ canvas, viewport, intent: "print" }).promise;
        images.push(canvas.toDataURL("image/jpeg", 0.85));
      }
    }
    return { rows, images };
  } finally {
    await task.destroy();
  }
}

/** Nguyên tệp PDF dạng data URL: dự phòng khi trình duyệt không chạy được PDF.js, gửi thẳng cho AI đọc. */
const MAX_PDF_BYTES = 4_000_000;
async function pdfData(file: Blob): Promise<string> {
  if (file.size > MAX_PDF_BYTES) throw new Error("Trình duyệt này không tự đọc được PDF và tệp lớn hơn 4 MB nên không gửi AI được. Dùng Chrome / Edge mới hơn hoặc chụp ảnh báo giá để tải lên.");
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^;]*;/, "data:application/pdf;"));
    reader.onerror = () => reject(new Error("Không đọc được tệp PDF."));
    reader.readAsDataURL(file);
  });
}

/** Chữ trong PDF; null khi trình duyệt (vd. Chrome cũ trên Windows 7) không chạy được PDF.js. */
async function pdfRowsSafe(file: Blob): Promise<{ rows: string[][]; images: string[] } | null> {
  try { return await pdfRows(file); } catch (error) { console.warn("PDF.js không chạy được, gửi nguyên PDF cho AI", error); return null; }
}

async function imageData(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1800 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale); canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.85);
}

const num = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : typeof value === "string" && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");

/** Chuẩn hóa JSON Gemini trả về thành QuoteData. */
export function normalizeAi(raw: unknown): QuoteData {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  const items = (Array.isArray(data.items) ? data.items : []).map((entry) => {
    const item = (entry && typeof entry === "object" ? entry : {}) as Record<string, unknown>;
    const quantity = num(item.quantity) ?? 0, unitPrice = num(item.unitPrice) ?? 0;
    return { name: text(item.name), spec: text(item.spec), unit: text(item.unit), quantity, unitPrice, amount: num(item.amount) ?? Math.round(quantity * unitPrice) };
  }).filter((item) => item.name || item.unitPrice > 0);
  const date = text(data.quoteDate);
  const pct = num(data.advancePct);
  return {
    supplier: text(data.supplier), taxCode: text(data.taxCode), contact: text(data.contact), address: text(data.address), phone: text(data.phone), email: text(data.email), quoteNo: text(data.quoteNo),
    quoteDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : null, items,
    subtotal: num(data.subtotal), vat: num(data.vat), total: num(data.total),
    vatIncluded: typeof data.vatIncluded === "boolean" ? data.vatIncluded : null,
    paymentTerms: text(data.paymentTerms), advancePct: pct !== null && pct > 0 && pct < 100 ? pct : null, prepay: data.prepay === true,
    prepayPct: (() => { const value = num(data.prepayPct); return value !== null && value > 0 && value <= 100 ? value : null; })(),
    paymentDays: (() => { const value = num(data.paymentDays); return value !== null && value > 0 && value <= 365 ? Math.round(value) : null; })(),
    deliveryText: text(data.deliveryText),
  };
}

async function askAiRaw(payload: { text?: string; images?: string[]; pdf?: string; purpose?: "contract" }): Promise<unknown> {
  const client = getSupabaseClient();
  const token = client ? (await client.auth.getSession()).data.session?.access_token : null;
  if (!token) throw new Error("Cần đăng nhập để nhờ AI đọc báo giá.");
  const response = await fetch("/api/purchases/read-quote", { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
  const result = await response.json().catch(() => null) as { ok?: boolean; data?: unknown; error?: string } | null;
  if (!response.ok || !result?.ok) throw new Error(result?.error ?? "AI chưa đọc được báo giá.");
  return result.data;
}
const askAi = async (payload: { text?: string; images?: string[]; pdf?: string }) => normalizeAi(await askAiRaw(payload));

/** Chứng từ khách hàng cho Confirm Contract: báo giá TNM gửi khách, hoặc PO / hợp đồng khách gửi TNM. */
export type CustomerDoc = {
  kind: "quote" | "po"; number: string; date: string | null; customerName: string; ownerName: string; description: string;
  total: number | null; vatIncluded: boolean | null; paymentTerms: string; startOn: string | null; endOn: string | null;
};
const isoOrNull = (value: unknown) => { const text = typeof value === "string" ? value.trim() : ""; return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null; };
function normalizeCustomer(raw: unknown): CustomerDoc {
  const data = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    kind: data.kind === "po" ? "po" : "quote", number: text(data.number), date: isoOrNull(data.date), customerName: text(data.customerName), ownerName: text(data.ownerName),
    description: text(data.description), total: num(data.total), vatIncluded: typeof data.vatIncluded === "boolean" ? data.vatIncluded : null,
    paymentTerms: text(data.paymentTerms), startOn: isoOrNull(data.startOn), endOn: isoOrNull(data.endOn),
  };
}

/** Đọc báo giá / PO của khách: PDF có chữ thì dò trên máy; không đủ (thiếu tên khách hoặc giá trị), bản scan, ảnh thì nhờ Gemini. */
export async function readCustomerDoc(file: File): Promise<{ data: CustomerDoc; source: "text" | "ai" }> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf) return { data: normalizeCustomer(await askAiRaw({ images: [await imageData(file)], purpose: "contract" })), source: "ai" };
  const read = await pdfRowsSafe(file);
  if (!read) return { data: normalizeCustomer(await askAiRaw({ pdf: await pdfData(file), purpose: "contract" })), source: "ai" };
  const { rows, images } = read;
  const all = rows.map((cells) => cells.join(" ")).join("\n");
  const parsed = parseQuoteRows(rows);
  const isQuote = /b[aá]o\s*gi[aá]|quotation/i.test(all);
  const isPo = /purchase\s*order|đơn\s*đặt\s*hàng|h[oợ]p\s*đ[oồ]ng/i.test(all) && !isQuote;
  if (parsed.supplier && (parsed.total || parsed.quoteNo)) {
    return {
      source: "text",
      data: {
        kind: isPo ? "po" : "quote", number: parsed.quoteNo, date: parsed.quoteDate, customerName: parsed.supplier, ownerName: "", description: parsed.items.map((item) => item.name).slice(0, 3).join("; "),
        total: parsed.total ?? (parsed.items.length ? parsed.items.reduce((sum, item) => sum + item.amount, 0) : null), vatIncluded: parsed.vatIncluded, paymentTerms: parsed.paymentTerms, startOn: null, endOn: null,
      },
    };
  }
  const textPayload = rows.map((cells) => cells.join(" | ")).join("\n");
  const raw =await askAiRaw(textPayload.trim().length > 200 ? { text: textPayload, ...(images.length ? { images } : {}), purpose: "contract" } : { images, purpose: "contract" });
  return { data: normalizeCustomer(raw), source: "ai" };
}

/** Đọc một báo giá (PDF hoặc ảnh). */
export async function readQuote(file: File): Promise<QuoteReadResult> {
  const isPdf = file.type === "application/pdf" || /\.pdf$/i.test(file.name);
  if (!isPdf) return { data: await askAi({ images: [await imageData(file)] }), source: "ai", problems: [] };
  const read = await pdfRowsSafe(file);
  if (!read) return { data: await askAi({ pdf: await pdfData(file) }), source: "ai", problems: [] };
  const { rows, images } = read;
  const parsed = parseQuoteRows(rows);
  // Chỉ cần giá cuối cùng: dò được tên NCC và tổng cộng / tổng trước thuế là đủ, không cần đọc từng dòng
  const final = finalQuotePrice(parsed);
  if (parsed.confident || (parsed.supplier && final && final.from !== "items")) return { data: parsed, source: "text", problems: [] };
  try {
    const textPayload = rows.map((cells) => cells.join(" | ")).join("\n");
    const data = await askAi(textPayload.trim().length > 200 ? { text: textPayload, ...(images.length ? { images } : {}) } : { images });
    return { data, source: "ai", problems: [] };
  } catch (error) {
    // AI không dùng được: trả phần dò được, kèm lý do để người dùng tự kiểm tra
    if (parsed.items.length || parsed.supplier) return { data: parsed, source: "text", problems: [...parsed.problems, error instanceof Error ? error.message : "AI chưa đọc được."] };
    throw error;
  }
}
