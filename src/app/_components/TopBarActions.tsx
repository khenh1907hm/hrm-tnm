"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Bell, Bug, Crown, KeyRound, LogOut, MessageSquare, UserRound } from "lucide-react";
import { BugReportModal } from "./BugReports";
import { ChangePasswordModal } from "./ChangePasswordModal";
import { getSupabaseClient } from "../../lib/supabase/client";
import { approvalBoard, markNotificationsRead, myAccount, myNotifications, openAppLink, saveNotifySettings, type AppNotification, type BoardCard, type MyAccount } from "./accountApi";
import { CHAT_READ_EVENT, forgetUnread, myConversations, myHandledSteps, myPendingApprovals, projectNames, type Conversation } from "./bellApi";
import { bellGroups, isMessageNote, type HandledStep, type PendingApproval, type ProjectNames } from "./bellItems";
import { BellPanel, MessagePanel } from "./BellPanels";
import "./topbar.css";
import { Avatar } from "./Avatar";
import { alertDialog } from "./dialogs";

const ROLE_NAMES: Record<string, string> = { admin: "Quản trị", hr: "Nhân sự", engineer: "Kỹ sư", employee: "Nhân viên", pending: "Chờ cấp quyền" };
/**
 * Góc phải trên cùng: tin nhắn dự án, chuông thông báo (phiếu chờ tôi duyệt + thông báo trả về / đã duyệt) và hồ sơ
 * (tên, vai trò, Giám đốc, email nhận thông báo). Chỉ hiện ở chế độ thật (có Supabase).
 */
export function TopBarActions(props: { compact?: boolean; email?: string | null; onSignOut?: () => void; onNotice?: (message: string) => void }) {
  const live = getSupabaseClient() !== null;
  const [open, setOpen] = useState<"messages" | "bell" | "profile" | null>(null);
  const [pending, setPending] = useState<PendingApproval[]>([]);
  const [items, setItems] = useState<AppNotification[]>([]);
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [names, setNames] = useState<ProjectNames>({});
  // Phần "Đã xử lý" chỉ tải khi mở chuông
  const [history, setHistory] = useState<{ handled: HandledStep[]; board: BoardCard[] } | null>(null);
  const [account, setAccount] = useState<MyAccount | null>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const [dialog, setDialog] = useState<"password" | "bug" | null>(null);

  const refresh = useCallback(async () => {
    const [nextPending, nextItems, nextTalks] = await Promise.all([myPendingApprovals(), myNotifications(100).catch(() => []), myConversations().catch(() => [])]);
    setPending(nextPending);
    setItems(nextItems);
    setConversations(nextTalks);
  }, []);
  const loadHistory = useCallback(async () => {
    const [handled, board, projects] = await Promise.all([myHandledSteps().catch(() => []), approvalBoard().catch(() => []), projectNames().catch(() => ({}))]);
    setHistory({ handled, board });
    setNames(projects);
  }, []);

  useEffect(() => {
    if (!live) return;
    let active = true;
    // Tải lại hồ sơ theo tài khoản đang đăng nhập mỗi khi đổi tài khoản (email phiên thay đổi)
    void myAccount(true).then((value) => { if (active) setAccount(value); });
    const tick = () => { if (active && document.visibilityState === "visible") void refresh(); };
    tick();
    const timer = window.setInterval(tick, 60_000);
    window.addEventListener("focus", tick);
    // Vừa đọc trao đổi của một dự án: đếm lại tin chưa đọc
    const chatRead = () => { forgetUnread(); tick(); };
    window.addEventListener(CHAT_READ_EVENT, chatRead);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", tick); window.removeEventListener(CHAT_READ_EVENT, chatRead); };
  }, [live, refresh, props.email]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (boxRef.current && !boxRef.current.contains(event.target as Node)) setOpen(null); };
    const esc = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(null); };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc);
    return () => { document.removeEventListener("mousedown", close); document.removeEventListener("keydown", esc); };
  }, [open]);

  if (!live) return null;
  // Tin nhắn dự án tách riêng; chuông chỉ đếm phiếu chờ ký + thông báo khác chưa đọc
  const groups = bellGroups({ pending, notes: items, handled: history?.handled ?? [], board: history?.board ?? [] });
  const count = groups.todo.length + groups.news.length;
  const mentions = items.filter((item) => isMessageNote(item) && !item.readAt);
  // Lời nhắc, giao việc cũng là một tin trong trao đổi: lấy số lớn hơn để không đếm hai lần
  const messageCount = Math.max((conversations ?? []).reduce((sum, talk) => sum + talk.unread, 0), mentions.length);
  const badge = (value: number) => value > 0 && <span className="top-badge">{value > 99 ? "99+" : value}</span>;
  const toggle = (key: "messages" | "bell") => {
    const opening = open !== key;
    setOpen(opening ? key : null);
    if (opening) { void refresh(); void loadHistory(); }
  };
  const initials = (account?.fullName || account?.loginEmail || "?").split(/\s+/).filter(Boolean).slice(-2).map((part) => part[0]).join("").toUpperCase();

  const go = (link: string, ids: string[] = []) => {
    setOpen(null);
    if (ids.length) void markNotificationsRead(ids).then(refresh);
    openAppLink(link);
  };

  return (
    <div className={`top-actions${props.compact ? " compact" : ""}`} ref={boxRef}>
      <button type="button" className="top-icon" title="Tin nhắn dự án" aria-label={messageCount ? `Tin nhắn: ${messageCount} tin mới` : "Tin nhắn"} aria-expanded={open === "messages"} onClick={() => toggle("messages")}>
        <MessageSquare size={19} aria-hidden="true" />
        {badge(messageCount)}
      </button>
      <button type="button" className="top-icon" title="Thông báo" aria-label={count ? `Thông báo: ${count} mục mới` : "Thông báo"} aria-expanded={open === "bell"} onClick={() => toggle("bell")}>
        <Bell size={20} aria-hidden="true" />
        {badge(count)}
      </button>
      <button type="button" className="top-icon top-avatar" aria-label="Hồ sơ và email nhận thông báo" aria-expanded={open === "profile"} onClick={() => setOpen(open === "profile" ? null : "profile")}>
        {account ? <Avatar employeeId={account.employeeId} text={initials} className="top-avatar-face" /> : <UserRound size={20} aria-hidden="true" />}
        {account?.isDirector && <Crown className="top-crown" size={12} aria-hidden="true" />}
      </button>

      {open === "messages" && <MessagePanel conversations={conversations} mentions={mentions} names={names} onGo={go} />}
      {open === "bell" && <BellPanel groups={groups} names={names} loadingDone={history === null} onGo={go} onBoard={() => go("/don-can-duyet")}
        onReadAll={(ids) => void markNotificationsRead(ids).then(refresh)} emailHint={Boolean(account && !account.notifyEmail)} onSetEmail={() => setOpen("profile")} />}

      {open === "profile" && <ProfilePop key={account ? "ready" : "loading"} account={account} onSaved={(next) => setAccount(next)}
        actions={<div className="top-menu">
          {props.email && <button type="button" className="button" onClick={() => { setOpen(null); setDialog("password"); }}><KeyRound size={16} aria-hidden="true" /> Đổi mật khẩu</button>}
          <button type="button" className="button" onClick={() => { setOpen(null); setDialog("bug"); }}><Bug size={16} aria-hidden="true" /> Báo lỗi / góp ý</button>
          {props.onSignOut && <button type="button" className="button danger" onClick={() => { setOpen(null); props.onSignOut?.(); }}><LogOut size={16} aria-hidden="true" /> Đăng xuất</button>}
        </div>} />}
      {dialog === "password" && props.email && <ChangePasswordModal email={props.email} onClose={() => setDialog(null)} />}
      {dialog === "bug" && <BugReportModal onClose={() => setDialog(null)} onSent={async (message) => { setDialog(null); if (props.onNotice) props.onNotice(message); else await alertDialog(message); }} />}
    </div>
  );
}

function ProfilePop(props: { account: MyAccount | null; onSaved: (account: MyAccount | null) => void; actions?: React.ReactNode }) {
  const { account } = props;
  const [email, setEmail] = useState(account?.notifyEmail ?? "");
  const [enabled, setEnabled] = useState(account?.notifyEnabled ?? true);
  const [state, setState] = useState<{ busy: boolean; message: string; error: boolean }>({ busy: false, message: "", error: false });
  if (!account) return <div className="top-pop" role="dialog" aria-label="Hồ sơ"><p className="muted top-empty">Đang tải hồ sơ…</p>{props.actions}</div>;
  const save = async () => {
    const value = email.trim();
    if (value && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(value)) { setState({ busy: false, message: "Email chưa đúng dạng (vd ten@congty.com).", error: true }); return; }
    setState({ busy: true, message: "", error: false });
    try {
      await saveNotifySettings(value, enabled);
      props.onSaved(await myAccount());
      setState({ busy: false, message: value ? `Đã lưu. Thông báo duyệt sẽ gửi tới ${value}.` : "Đã lưu. Bạn chỉ nhận thông báo trên chuông.", error: false });
    } catch (error) {
      setState({ busy: false, message: error instanceof Error && /NOTIFY_EMAIL_INVALID/.test(error.message) ? "Email chưa đúng dạng." : "Không lưu được, thử lại.", error: true });
    }
  };
  return (
    <div className="top-pop" role="dialog" aria-label="Hồ sơ">
      <div className="top-profile-head">
        <Avatar employeeId={account.employeeId} className="top-avatar-lg" text={(account.fullName || "?").split(/\s+/).filter(Boolean).slice(-2).map((part) => part[0]).join("").toUpperCase()} />
        <span>
          <b>{account.fullName || account.loginEmail}</b>
          <small className="muted">{account.loginEmail}</small>
          <span className="button-row">
            {account.isDirector && <span className="pill ok"><Crown size={12} aria-hidden="true" /> Giám đốc</span>}
            <span className="pill">{ROLE_NAMES[account.role] ?? account.role}</span>
          </span>
        </span>
      </div>
      {account.isDirector && <p className="top-hint">Quyền Giám đốc: ký bước của mình và bấm “Duyệt ngay” để duyệt phiếu không cần chờ các bước trước. Chỉ tài khoản Admin hệ thống mới ký thay bước của người khác.</p>}
      <form className="top-form" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <label className="field"><span>Email nhận thông báo duyệt</span>
          <input type="email" value={email} placeholder="ten@congty.com" autoComplete="email" onChange={(event) => setEmail(event.target.value)} />
          <small className="field-hint">Để trống thì chỉ nhận thông báo trên chuông.</small>
        </label>
        <label className="toolbar-check"><input type="checkbox" checked={enabled} onChange={(event) => setEnabled(event.target.checked)} /> Gửi email khi có phiếu cần tôi duyệt, bị trả về hoặc đã duyệt</label>
        {state.message && <p className={state.error ? "form-error" : "muted"} role="status">{state.message}</p>}
        <button type="submit" className="button primary" disabled={state.busy}>{state.busy ? "Đang lưu…" : "Lưu"}</button>
      </form>
      {props.actions}
    </div>
  );
}
