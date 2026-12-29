"use client";

/** Tab khác vừa đăng nhập tài khoản khác trên cùng trình duyệt: báo rõ thay vì lặng lẽ đổi quyền của tab này. */
export function AccountSwitchedScreen(props: { previousEmail: string; email: string | null; onKeep: () => void; onSignOut: () => void }) {
  return (
    <main className="login-page">
      <section className="panel login-card" role="alert">
        <h1>Trình duyệt đã đổi tài khoản</h1>
        <p>Tab này trước đó dùng <b>{props.previousEmail || "tài khoản khác"}</b>. Trình duyệt hiện đang đăng nhập <b>{props.email ?? "tài khoản khác"}</b> (từ một tab khác), nên quyền xem cũng đổi theo.</p>
        <p className="muted">Tài khoản {props.previousEmail || "cũ"} không bị sửa quyền. Muốn dùng hai tài khoản cùng lúc, hãy mở cửa sổ ẩn danh hoặc một hồ sơ Chrome khác.</p>
        <div className="button-row">
          <button type="button" className="button primary" onClick={props.onSignOut}>Đăng nhập lại {props.previousEmail}</button>
          <button type="button" className="button" onClick={props.onKeep}>Tiếp tục với {props.email ?? "tài khoản này"}</button>
        </div>
      </section>
    </main>
  );
}
