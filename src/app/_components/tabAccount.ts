/**
 * Mọi tab của một trình duyệt dùng chung một phiên đăng nhập. Đăng nhập tài khoản khác ở tab B thì tab A đang mở (vd Admin)
 * cũng thành tài khoản kia. Mỗi tab tự nhớ tài khoản của mình (sessionStorage, tải lại trang vẫn còn) để phát hiện và báo rõ.
 */
export type TabAccount = { id: string; email: string };
const KEY = "tnm.tabAccount";

export function readTabAccount(): TabAccount | null {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(KEY) ?? "null") as Partial<TabAccount> | null;
    return value && typeof value.id === "string" ? { id: value.id, email: typeof value.email === "string" ? value.email : "" } : null;
  } catch { return null; }
}
export function writeTabAccount(value: TabAccount | null) {
  try { if (value) window.sessionStorage.setItem(KEY, JSON.stringify(value)); else window.sessionStorage.removeItem(KEY); } catch { /* trình duyệt chặn lưu trữ */ }
}

/** Phiên vừa nhận có phải do tab khác đăng nhập tài khoản khác không. `local`: chính tab này đang đăng nhập. */
export function switchedFrom(tab: TabAccount | null, next: TabAccount, local: boolean): TabAccount | null {
  return !local && tab !== null && tab.id !== next.id ? tab : null;
}
