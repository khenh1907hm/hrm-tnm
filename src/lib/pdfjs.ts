/**
 * Nạp PDF.js: mặc định bản mới nhất (pdfjs-dist/build). Trình duyệt thiếu các hàm bản mới cần
 * (vd. Chrome 109 – bản cuối chạy được Windows 7) thì mới dùng bản "legacy" có sẵn polyfill.
 * Worker hai bản được chép ra public/pdfjs và public/pdfjs/legacy bởi scripts/setup-tesseract.mjs;
 * bản legacy chạy qua public/pdfjs/legacy/worker.mjs để nạp polyfill trước.
 */
type Loose = Record<string, unknown>;

/** Các hàm JS mà bản PDF.js thường gọi thẳng, không tự kiểm tra trước (đối chiếu pdf.mjs / pdf.worker.mjs bản 6.x). */
export function supportsModernPdfjs(): boolean {
  try {
    const promise = Promise as unknown as Loose, math = Math as unknown as Loose;
    const map = Map.prototype as unknown as Loose, bytes = Uint8Array as unknown as Loose, bytesProto = Uint8Array.prototype as unknown as Loose;
    return typeof promise.withResolvers === "function" && typeof promise.try === "function"
      && typeof math.sumPrecise === "function" && typeof map.getOrInsertComputed === "function"
      && typeof bytes.fromBase64 === "function" && typeof bytesProto.toHex === "function";
  } catch {
    return false;
  }
}

/** Bản legacy vẫn gọi thẳng Promise.withResolvers (Chrome 119+), AbortSignal.any (Chrome 116+): tự bù trên trang. Worker bù ở public/pdfjs/legacy/polyfills.mjs. */
export function installLegacyPolyfills() {
  const promise = Promise as unknown as Loose;
  if (typeof promise.withResolvers !== "function") {
    promise.withResolvers = function withResolvers<T>(this: PromiseConstructor) {
      let resolve!: (value: T) => void, reject!: (reason?: unknown) => void;
      const created = new this<T>((res, rej) => { resolve = res; reject = rej; });
      return { promise: created, resolve, reject };
    };
  }
  const signal = (typeof AbortSignal === "undefined" ? null : AbortSignal) as unknown as Loose | null;
  if (signal && typeof signal.any !== "function") {
    signal.any = (signals: AbortSignal[]) => {
      const controller = new AbortController();
      for (const item of signals) {
        if (item.aborted) { controller.abort(item.reason); break; }
        item.addEventListener("abort", () => controller.abort(item.reason), { once: true });
      }
      return controller.signal;
    };
  }
}

export async function loadPdfjs() {
  if (supportsModernPdfjs()) {
    const pdfjs = await import("pdfjs-dist");
    pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/pdf.worker.min.mjs";
    return pdfjs;
  }
  installLegacyPolyfills();
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  pdfjs.GlobalWorkerOptions.workerSrc = "/pdfjs/legacy/worker.mjs";
  return pdfjs;
}
