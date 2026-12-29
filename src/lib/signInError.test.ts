import { describe, expect, it } from "vitest";
import { isWrongPassword, signInErrorMessage } from "./signInError";

describe("signInErrorMessage", () => {
  it("chỉ báo sai mật khẩu khi máy chủ nói vậy", () => {
    expect(signInErrorMessage({ status: 400, code: "invalid_credentials", message: "Invalid login credentials" })).toMatch(/mật khẩu không đúng/);
    expect(isWrongPassword({ message: "Invalid login credentials" })).toBe(true);
  });
  it("máy chủ tạm ngưng (402): báo bảo trì, không đổ lỗi cho mật khẩu, không lộ chi tiết kỹ thuật", () => {
    const error = { status: 402, message: "Service for this project is restricted due to the following violations: exceed_storage_size_quota." };
    expect(signInErrorMessage(error)).toMatch(/đang được bảo trì/);
    expect(signInErrorMessage(error)).not.toMatch(/Supabase|hạn mức/i);
    expect(isWrongPassword(error)).toBe(false);
  });
  it("tài khoản khóa, thử quá nhiều, mất mạng", () => {
    expect(signInErrorMessage({ status: 400, code: "user_banned", message: "User is banned" })).toMatch(/bị khóa/);
    expect(signInErrorMessage({ status: 429, message: "" })).toMatch(/quá nhiều/);
    expect(signInErrorMessage(new TypeError("Failed to fetch"))).toMatch(/Không kết nối/);
  });
});
