// Bù các hàm mà cả bản PDF.js legacy vẫn gọi thẳng, nhưng Chrome < 119 (vd. Chrome 109 trên Windows 7) chưa có.
// Dùng cho worker (worker.mjs); trên trang thì src/lib/pdfjs.ts tự bù.
if (typeof Promise.withResolvers !== "function") {
  Promise.withResolvers = function withResolvers() {
    let resolve, reject;
    const promise = new this((res, rej) => { resolve = res; reject = rej; });
    return { promise, resolve, reject };
  };
}
if (typeof AbortSignal !== "undefined" && typeof AbortSignal.any !== "function") {
  AbortSignal.any = function any(signals) {
    const controller = new AbortController();
    for (const signal of signals) {
      if (signal.aborted) { controller.abort(signal.reason); break; }
      signal.addEventListener("abort", () => controller.abort(signal.reason), { once: true });
    }
    return controller.signal;
  };
}
