/**
 * Nạp PDF.js bản "legacy" (có sẵn polyfill): bản thường của pdfjs-dist 6 dùng Promise.withResolvers,
 * Uint8Array.toHex / fromBase64… nên hỏng trên trình duyệt cũ (Chrome 109 là bản cuối chạy được Windows 7).
 * Worker tương ứng được chép ra public/pdfjs/legacy bởi scripts/setup-tesseract.mjs.
 */
export async function loadPdfjs() {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/legacy/pdf.worker.min.mjs";
  return pdfjs;
}
