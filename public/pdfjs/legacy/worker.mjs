// Worker PDF.js cho trình duyệt cũ: nạp polyfill trước (module con chạy theo đúng thứ tự import), rồi tới worker legacy.
import "./polyfills.mjs";
import "./pdf.worker.min.mjs";
