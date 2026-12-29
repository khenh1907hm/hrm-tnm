/** Thông báo khi máy chủ dữ liệu tạm ngưng (Supabase trả 402 cho mọi yêu cầu): không ai đăng nhập được, không phải lỗi của người dùng. */
export const MAINTENANCE = {
  title: "Hệ thống đang được bảo trì",
  body: "Chúng tôi đang khắc phục sự cố kỹ thuật và sẽ mở lại trong thời gian sớm nhất. Tài khoản và mật khẩu của bạn không bị ảnh hưởng.",
  thanks: "Mong Anh/Chị thông cảm và quay lại sau. Trang sẽ tự cập nhật khi hệ thống hoạt động trở lại.",
} as const;

export const MAINTENANCE_POLL_MS = 60_000;

export function isMaintenanceError(error: unknown): boolean {
  const { message = "", status } = (error ?? {}) as { message?: string; status?: number };
  return status === 402 || /project is restricted/i.test(message);
}

/** Hỏi máy chủ dữ liệu có đang tạm ngưng không. Mất mạng → null (chưa biết), không báo nhầm là bảo trì. */
export async function checkMaintenance(url: string | undefined, key: string | undefined, fetcher: typeof fetch = fetch): Promise<boolean | null> {
  if (!url || !key) return null;
  try { return (await fetcher(`${url}/auth/v1/health`, { headers: { apikey: key }, cache: "no-store" })).status === 402; }
  catch { return null; }
}
