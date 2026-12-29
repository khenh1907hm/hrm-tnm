import { isMaintenanceError, MAINTENANCE } from "./systemStatus";

/** Câu báo lỗi đăng nhập: chỉ nói sai mật khẩu khi máy chủ thật sự trả lời như vậy. */
export function signInErrorMessage(error: unknown): string {
  const { message = "", status, code } = (error ?? {}) as { message?: string; status?: number; code?: string };
  if (code === "invalid_credentials" || /invalid login credentials/i.test(message)) return "Email (mã nhân viên) hoặc mật khẩu không đúng.";
  // Máy chủ dữ liệu tạm ngưng: không ai đăng nhập được, mật khẩu không liên quan
  if (isMaintenanceError(error)) return `${MAINTENANCE.title}. ${MAINTENANCE.body}`;
  if (code === "user_banned" || /banned/i.test(message)) return "Tài khoản đang bị khóa. Liên hệ Admin.";
  if (status === 429) return "Đăng nhập quá nhiều lần. Chờ vài phút rồi thử lại.";
  return "Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.";
}

export function isWrongPassword(error: unknown): boolean {
  const { message = "", code } = (error ?? {}) as { message?: string; code?: string };
  return code === "invalid_credentials" || /invalid login credentials/i.test(message);
}
