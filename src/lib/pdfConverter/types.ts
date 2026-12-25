/**
 * Máy chuyển Excel → PDF. Mỗi nhà cung cấp (ComPDF, Gotenberg…) là một file trong thư mục này, cùng một giao diện,
 * để đổi gói / đổi bên chỉ cần đổi biến môi trường, không đụng tới route hay giao diện.
 */
export type PdfConverter = {
  /** Tên hiển thị trong thông báo lỗi, vd "ComPDF". */
  readonly name: string;
  /** Nhận file .xlsx, trả về PDF. Lỗi thì ném PdfConvertFailure. */
  convert(xlsx: Uint8Array): Promise<Uint8Array>;
};

export type PdfConvertFailureCode =
  /** Không kết nối được (mạng, máy chủ đang khởi động). */
  | "PDF_CONVERTER_DOWN"
  /** Khóa API sai hoặc bị thu hồi. */
  | "PDF_CONVERTER_KEY"
  /** Nhà cung cấp báo lỗi (hết lượt, file lỗi…) hoặc trả về thứ không phải PDF. */
  | "PDF_CONVERTER_FAILED";

export class PdfConvertFailure extends Error {
  constructor(readonly code: PdfConvertFailureCode, message: string) { super(message); }
}

export type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export const XLSX_TYPE = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46];

/** Dưới proxy_read_timeout 90 giây của nginx, để người dùng nhận được lý do thay vì trang lỗi 504. */
export const CONVERT_TIMEOUT_MS = 80_000;

/** Lỗi mạng khi gọi máy chuyển PDF: tách "quá lâu" (thường do file nặng) khỏi "không kết nối được". */
export const connectFailure = (error: unknown, provider: string, message: string) => (error instanceof Error && error.name === "TimeoutError"
  ? new PdfConvertFailure("PDF_CONVERTER_FAILED", `${provider} chuyển quá ${CONVERT_TIMEOUT_MS / 1000} giây chưa xong, file quá phức tạp. Hãy lưu file thành PDF rồi đính kèm bản PDF.`)
  : new PdfConvertFailure("PDF_CONVERTER_DOWN", message));

/** Kiểm tra kết quả đúng là PDF (%PDF) trước khi trả về, tránh tải về trang lỗi HTML đội lốt PDF. */
export function assertPdf(bytes: Uint8Array, provider: string): Uint8Array {
  if (!PDF_MAGIC.every((value, index) => bytes[index] === value)) throw new PdfConvertFailure("PDF_CONVERTER_FAILED", `${provider} trả về tệp không phải PDF.`);
  return bytes;
}
