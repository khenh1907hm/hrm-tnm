"use client";
import { Download, Eye, IdCard, KeyRound, ListChecks, Lock, LockOpen, UserPlus, Users, X } from "lucide-react";
import type { BulkWorkerResult } from "../../lib/accountAdmin";
import { useEffect, useState } from "react";
import { ACCOUNT_ROLES, ACCOUNT_ROLE_LABELS, MIN_PASSWORD_LENGTH, type Account, type AccountRole } from "../../lib/accountAdmin";
import { getSupabaseClient } from "../../lib/supabase/client";
import { ACCESS_ITEMS, ACCESS_KEYS, defaultAccess, effectiveAccess, normalizeAccess, positionAccess, toggleAccess, type AccessKey, type Actor, type ActorRole } from "../../modules/auth/permissions";
import { COMPANY_ROLES, COMPANY_ROLE_LABELS, type CompanyRole } from "../../modules/purchases/companyRoles";
import { approvalSettings, saveApprovalSettings, type ApprovalSettings } from "./accountApi";
import { normalizeText } from "../../lib/text";
import type { SetNotice } from "./shared";
import { EmployeePicker } from "./projects/ProjectsPage";
import type { EmployeeOption, EmployeeSource } from "./projects/projectShared";
import { confirmDialog } from "./dialogs";

const ROLE_HINTS: Record<AccountRole, string> = {
  admin: "Toàn quyền, kể cả quản trị tài khoản và xem nhật ký.",
  hr: "Mặc định làm được mọi việc nhân sự, hành chính; trừ quản trị tài khoản và xem nhật ký.",
  engineer: "Mặc định chỉ dùng trang Công cụ và Kho Skill AI; Admin có thể tick thêm việc khác.",
  employee: "Mặc định chỉ dùng Kho Skill AI và trang Công cụ; Admin có thể tick thêm việc khác.",
  pending: "Đăng nhập được nhưng chưa xem được gì.",
};
const TIME_FORMAT = new Intl.DateTimeFormat("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

const ACCESS_GROUPS = [...new Set(ACCESS_ITEMS.map((item) => item.group))];
const sameAccess = (a: readonly AccessKey[], b: readonly AccessKey[]) => a.length === b.length && a.every((key) => b.includes(key));

/** Tóm tắt quyền hiện ở bảng tài khoản. */
function accessSummary(account: Account): string {
  if (account.role === "admin") return "Toàn quyền";
  if (account.role === "pending") return "Chưa có quyền";
  const total = `${effectiveAccess(account.role, account.permissions, account.positions).length}/${ACCESS_KEYS.length} mục`;
  if (!account.permissions) return account.positions?.length ? `Theo chức danh · ${total}` : "Theo vai trò";
  return `Tùy chỉnh · ${total}`;
}

const DEMO_ACCOUNT_BASE = { createdAt: "2026-10-01T02:00:00Z", lastSignInAt: null, locked: false, employeeId: null, employeeLabel: null };
/** Tài khoản mẫu của bản demo: chỉ sống trong phiên, để xem thử cách phân quyền. */
const DEMO_ACCOUNTS: Account[] = [
  { ...DEMO_ACCOUNT_BASE, id: "demo-admin", email: "admin@demo.local", fullName: "Admin mẫu", role: "admin", permissions: null },
  { ...DEMO_ACCOUNT_BASE, id: "demo-hr", email: "nhansu@demo.local", fullName: "Nhân sự mẫu", role: "hr", permissions: null },
  { ...DEMO_ACCOUNT_BASE, id: "demo-engineer", email: "kysu@demo.local", fullName: "Kỹ sư học thêm nhân sự", role: "engineer", permissions: null },
  { ...DEMO_ACCOUNT_BASE, id: "demo-employee", email: "nhanvien@demo.local", fullName: "Nhân viên mẫu", role: "employee", permissions: null },
];

type ApiBody = { ok?: boolean; message?: string; accounts?: Account[]; account?: Account };

async function callApi(method: "GET" | "POST" | "PATCH", body?: unknown): Promise<ApiBody> {
  const session = await getSupabaseClient()?.auth.getSession();
  const token = session?.data.session?.access_token;
  const response = await fetch("/api/admin/accounts", { method, headers: { "content-type": "application/json", ...(token ? { authorization: `Bearer ${token}` } : {}) }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  const parsed = await response.json().catch(() => null) as ApiBody | null;
  if (!response.ok || !parsed?.ok) throw new Error(parsed?.message ?? "Không kết nối được máy chủ.");
  return parsed;
}

/** Quản trị tài khoản (chỉ admin): thêm tài khoản, đổi vai trò, đặt lại mật khẩu, khóa / mở khóa. */
export function AccountsView(props: { actor: Actor; mode: "demo" | "live"; setNotice: SetNotice; onPreviewActor?: (actor: Actor) => void; employees?: EmployeeSource }) {
  const { actor, setNotice } = props;
  const demo = props.mode === "demo";
  const [accounts, setAccounts] = useState<Account[] | null>(demo ? DEMO_ACCOUNTS : null);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [resetting, setResetting] = useState<Account | null>(null);
  const [granting, setGranting] = useState<Account | null>(null);
  const [linking, setLinking] = useState<Account | null>(null);
  const [bulk, setBulk] = useState(false);

  const [attempt, setAttempt] = useState(0);
  const [query, setQuery] = useState("");
  const [roleFilter, setRoleFilter] = useState<AccountRole | "*" | "linked" | "unlinked">("*");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(20);

  useEffect(() => {
    if (props.mode !== "live") return;
    let current = true;
    callApi("GET").then((body) => { if (current) { setAccounts(body.accounts ?? []); setError(null); } })
      .catch((failure: unknown) => { if (current) setError(failure instanceof Error ? failure.message : "Không tải được danh sách tài khoản."); });
    return () => { current = false; };
  }, [props.mode, attempt]);

  const change = async (account: Account, patch: { role?: AccountRole; locked?: boolean; password?: string; permissions?: AccessKey[] | null; employeeId?: string | null; employeeLabel?: string | null }, done: string) => {
    if (demo && patch.employeeId !== undefined) {
      setAccounts((current) => current?.map((item) => item.id === account.id ? { ...item, employeeId: patch.employeeId ?? null, employeeLabel: patch.employeeLabel ?? null } : item) ?? null);
      setNotice(done);
      return true;
    }
    if (demo) {
      setAccounts((current) => current?.map((item) => item.id === account.id ? { ...item, ...(patch.role ? { role: patch.role } : {}), ...(patch.locked === undefined ? {} : { locked: patch.locked }), ...(patch.permissions === undefined ? {} : { permissions: patch.permissions }) } : item) ?? null);
      setNotice(done);
      return true;
    }
    setBusyId(account.id);
    try {
      const { employeeLabel: _label, ...body } = patch;
      void _label;
      const updated = (await callApi("PATCH", { id: account.id, ...body })).account;
      if (updated) setAccounts((current) => current?.map((item) => item.id === updated.id ? updated : item) ?? null);
      setNotice(done);
      return true;
    } catch (failure) { setNotice(failure instanceof Error ? failure.message : "Không lưu được."); return false; }
    finally { setBusyId(null); }
  };

  const pending = accounts?.filter((item) => item.role === "pending" && !item.locked).length ?? 0;
  const paged = pageAccounts(accounts ?? [], { query, role: roleFilter, page, pageSize });
  return <>
    <div className="page-head">
      <div><h1>Tài khoản &amp; phân quyền</h1><p>{demo ? "Bản demo: tài khoản mẫu, thay đổi chỉ lưu trong phiên này. Dùng nút Xem thử để xem người đó thấy gì." : "Thêm tài khoản, cấp vai trò, chọn quyền từng người, đặt lại mật khẩu hoặc khóa người đã nghỉ. Mọi thay đổi ghi vào Nhật ký."}</p></div>
      <div className="button-row">
        <button type="button" className="button" disabled={demo || !props.employees} title={demo ? "Bản demo không tạo tài khoản thật" : "Tạo tài khoản đăng nhập bằng mã nhân viên cho công nhân, để tự chấm công GPS"} onClick={() => setBulk(true)}><Users className="ico" size={16} aria-hidden="true" /> Tạo tài khoản chấm công</button>
        <button type="button" className="button primary" disabled={demo} onClick={() => setCreating(true)}><UserPlus className="ico" size={16} aria-hidden="true" /> Thêm tài khoản</button>
      </div>
    </div>
    {pending > 0 && <p className="list-notice is-warn">{pending} tài khoản đang chờ cấp quyền: chọn vai trò ở cột Vai trò.</p>}
    <div className="pj-toolbar" style={{ marginBottom: 12 }}>
      <label className="sr-only" htmlFor="acc-search">Tìm tài khoản</label>
      <input id="acc-search" type="search" placeholder="Tìm theo email, họ tên, mã nhân viên" value={query} onChange={(event) => { setQuery(event.target.value); setPage(1); }} style={{ flex: 1, minWidth: 220 }} />
      <select aria-label="Lọc theo vai trò" value={roleFilter} onChange={(event) => { setRoleFilter(event.target.value as typeof roleFilter); setPage(1); }}>
        <option value="*">Mọi vai trò</option>
        {ACCOUNT_ROLES.map((role) => <option key={role} value={role}>{ACCOUNT_ROLE_LABELS[role]}</option>)}
        <option value="linked">Đã liên kết hồ sơ</option>
        <option value="unlinked">Chưa liên kết hồ sơ</option>
      </select>
      <select aria-label="Số dòng mỗi trang" value={pageSize} onChange={(event) => { setPageSize(Number(event.target.value)); setPage(1); }}>{[20, 50, 100].map((size) => <option key={size} value={size}>{size} / trang</option>)}</select>
    </div>
    <section className="panel">
      {error && <p className="empty">{error} <button type="button" className="button" onClick={() => setAttempt((value) => value + 1)}>Thử lại</button></p>}
      {!error && <div className="table-scroll">
        <table className="accounts-table" aria-busy={accounts === null}>
          <thead><tr><th>Email</th><th>Họ tên</th><th>Vai trò</th><th>Quyền</th><th>Hồ sơ nhân sự</th><th>Đăng nhập gần nhất</th><th>Trạng thái</th><th aria-label="Thao tác" /></tr></thead>
          <tbody>
            {accounts === null && <tr><td colSpan={8} className="empty">Đang tải tài khoản…</td></tr>}
            {accounts !== null && !paged.items.length && <tr><td colSpan={8} className="empty">Không có tài khoản khớp bộ lọc.</td></tr>}
            {paged.items.map((account) => {
              const self = account.id === actor.id;
              const busy = busyId === account.id;
              return <tr key={account.id} className={account.locked ? "is-locked" : undefined}>
                <td>{account.email}{self && <span className="pill info">Bạn</span>}</td>
                <td>{account.fullName || <span className="muted">—</span>}</td>
                <td>
                  <select aria-label={`Vai trò của ${account.email}`} value={account.role} disabled={self || busy} title={self ? "Không tự đổi vai trò của mình" : ROLE_HINTS[account.role]}
                    onChange={(event) => { const role = event.target.value as AccountRole; void change(account, { role }, `${account.email}: vai trò mới là ${ACCOUNT_ROLE_LABELS[role]}.`); }}>
                    {ACCOUNT_ROLES.map((role) => <option key={role} value={role}>{ACCOUNT_ROLE_LABELS[role]}</option>)}
                  </select>
                  {account.positions?.length ? <small className="muted" style={{ display: "block" }}>{account.positions.map((key) => COMPANY_ROLE_LABELS[key as CompanyRole] ?? key).join(" + ")}</small> : null}
                </td>
                <td className="nowrap">
                  {account.role === "admin" || account.role === "pending"
                    ? <span className="muted">{accessSummary(account)}</span>
                    : <button type="button" className="button account-access" disabled={busy} aria-label={`Chọn quyền cho ${account.email}`} onClick={() => setGranting(account)}><ListChecks className="ico" size={15} aria-hidden="true" /> {accessSummary(account)}</button>}
                </td>
                <td className="nowrap">
                  <button type="button" className="button account-access" disabled={busy} aria-label={`Liên kết hồ sơ nhân sự cho ${account.email}`} title="Tài khoản dùng hồ sơ này để biết vai trò trong từng dự án (tổ trưởng, chỉ huy trưởng, PM)" onClick={() => setLinking(account)}>
                    <IdCard className="ico" size={15} aria-hidden="true" /> {account.employeeLabel ?? (account.employeeId ? "Đã liên kết" : "Chưa liên kết")}
                  </button>
                </td>
                <td className="nowrap">{account.lastSignInAt ? TIME_FORMAT.format(new Date(account.lastSignInAt)) : <span className="muted">Chưa đăng nhập</span>}</td>
                <td>{account.locked ? <span className="pill bad">Đã khóa</span> : <span className="pill ok">Hoạt động</span>}</td>
                <td className="accounts-actions">
                  {demo && !self && account.role !== "admin" && props.onPreviewActor && <button type="button" className="button" onClick={() => props.onPreviewActor?.({ id: account.id, role: account.role as ActorRole, access: effectiveAccess(account.role, account.permissions, account.positions) })}><Eye className="ico" size={15} aria-hidden="true" /> Xem thử</button>}
                  <button type="button" className="button" disabled={busy} onClick={() => setResetting(account)}><KeyRound className="ico" size={15} aria-hidden="true" /> Đặt lại mật khẩu</button>
                  {!self && (account.locked
                    ? <button type="button" className="button" disabled={busy} onClick={() => void change(account, { locked: false }, `Đã mở khóa ${account.email}.`)}><LockOpen className="ico" size={15} aria-hidden="true" /> Mở khóa</button>
                    : <button type="button" className="button danger" disabled={busy} onClick={async () => { if (await confirmDialog(`Khóa ${account.email}? Người này sẽ không đăng nhập được cho tới khi mở khóa.`)) void change(account, { locked: true }, `Đã khóa ${account.email}.`); }}><Lock className="ico" size={15} aria-hidden="true" /> Khóa</button>)}
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div>}
      {accounts !== null && paged.total > 0 && <div className="pager" style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between", padding: "10px 14px" }}>
        <span className="muted">Hiện {(paged.page - 1) * pageSize + 1}–{Math.min(paged.page * pageSize, paged.total)} / {paged.total} tài khoản</span>
        <div className="button-row">
          <button type="button" className="button" disabled={paged.page <= 1} onClick={() => setPage(1)}>« Đầu</button>
          <button type="button" className="button" disabled={paged.page <= 1} onClick={() => setPage(paged.page - 1)}>‹ Trước</button>
          <span style={{ alignSelf: "center" }}>Trang {paged.page} / {paged.pages}</span>
          <button type="button" className="button" disabled={paged.page >= paged.pages} onClick={() => setPage(paged.page + 1)}>Sau ›</button>
          <button type="button" className="button" disabled={paged.page >= paged.pages} onClick={() => setPage(paged.pages)}>Cuối »</button>
        </div>
      </div>}
    </section>
    <section className="panel accounts-roles">
      <h2>Các vai trò</h2>
      <dl>{ACCOUNT_ROLES.map((role) => <div key={role}><dt>{ACCOUNT_ROLE_LABELS[role]}</dt><dd>{ROLE_HINTS[role]}</dd></div>)}</dl>
    </section>
    {creating && <CreateAccountModal onClose={() => setCreating(false)} onCreated={(account) => { setAccounts((current) => [...(current ?? []), account].sort((a, b) => a.email.localeCompare(b.email))); setCreating(false); setNotice(`Đã tạo tài khoản ${account.email}. Gửi email và mật khẩu cho người dùng.`); }} />}
    {granting && <AccessModal account={granting} live={!demo} onPositions={() => setAttempt((value) => value + 1)} onError={setNotice} onClose={() => setGranting(null)} onSave={async (permissions) => { if (await change(granting, { permissions }, `Đã cập nhật quyền của ${granting.email}. Người này tải lại trang hoặc quay lại tab là có hiệu lực.`)) setGranting(null); }} />}
    {bulk && <BulkWorkersModal employees={props.employees ?? null} linkedIds={new Set((accounts ?? []).map((item) => item.employeeId).filter((id): id is string => Boolean(id)))} onClose={() => setBulk(false)} onDone={() => setAttempt((value) => value + 1)} />}
    {linking && <LinkEmployeeModal account={linking} employees={props.employees ?? null} onClose={() => setLinking(null)} onSave={async (option) => {
      if (await change(linking, { employeeId: option?.id ?? null, employeeLabel: option ? `${option.code} · ${option.name}` : null }, option ? `Đã liên kết ${linking.email} với ${option.code} · ${option.name}.` : `Đã gỡ liên kết hồ sơ của ${linking.email}.`)) setLinking(null);
    }} />}
    {resetting && <ResetPasswordModal account={resetting} onClose={() => setResetting(null)} onSave={async (password) => { if (await change(resetting, { password }, `Đã đặt mật khẩu mới cho ${resetting.email}.`)) setResetting(null); }} />}
  </>;
}

function ModalShell(props: { title: string; wide?: boolean; onClose: () => void; children: React.ReactNode; footer: React.ReactNode }) {
  return (
    <div className="modal-backdrop" role="presentation">
      <section className={props.wide ? "modal-card accounts-modal is-wide" : "modal-card accounts-modal"} role="dialog" aria-modal="true" aria-labelledby="accounts-modal-title">
        <header>
          <h2 id="accounts-modal-title">{props.title}</h2>
          <button type="button" className="close" aria-label="Đóng" onClick={props.onClose}><X size={20} aria-hidden="true" /></button>
        </header>
        <div className="accounts-modal-body">{props.children}</div>
        <footer>{props.footer}</footer>
      </section>
    </div>
  );
}

function CreateAccountModal(props: { onClose: () => void; onCreated: (account: Account) => void }) {
  const [form, setForm] = useState({ email: "", fullName: "", password: "", role: "hr" as AccountRole });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    setBusy(true); setError(null);
    try { const account = (await callApi("POST", form)).account; if (account) props.onCreated(account); }
    catch (failure) { setError(failure instanceof Error ? failure.message : "Không tạo được tài khoản."); }
    finally { setBusy(false); }
  };
  return <ModalShell title="Thêm tài khoản" onClose={props.onClose} footer={<>
    <button type="button" className="button" onClick={props.onClose}>Hủy</button>
    <button type="button" className="button primary" disabled={busy || !form.email.trim() || form.password.length < MIN_PASSWORD_LENGTH} onClick={() => void submit()}>{busy ? "Đang tạo…" : "Tạo tài khoản"}</button>
  </>}>
    <label className="field"><span>Email đăng nhập</span><input type="email" autoComplete="off" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
    <label className="field"><span>Họ tên</span><input type="text" maxLength={100} value={form.fullName} onChange={(event) => setForm({ ...form, fullName: event.target.value })} /></label>
    <label className="field"><span>Mật khẩu ban đầu <small>(tối thiểu {MIN_PASSWORD_LENGTH} ký tự)</small></span><input type="text" autoComplete="new-password" value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
    <label className="field"><span>Vai trò</span>
      <select value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as AccountRole })}>
        {ACCOUNT_ROLES.map((role) => <option key={role} value={role}>{ACCOUNT_ROLE_LABELS[role]}</option>)}
      </select>
      <small className="field-hint">{ROLE_HINTS[form.role]}</small>
    </label>
    {error && <p className="form-error" role="alert">{error}</p>}
  </ModalShell>;
}

/** ACC-07: lọc tài khoản theo chữ (email, họ tên, hồ sơ), vai trò hoặc liên kết hồ sơ, rồi cắt trang (trang ngoài phạm vi thì kẹp lại). */
export function pageAccounts(accounts: readonly Account[], options: { query: string; role: AccountRole | "*" | "linked" | "unlinked"; page: number; pageSize: number }) {
  const tokens = normalizeText(options.query).split(/\s+/).filter(Boolean);
  const matched = accounts.filter((account) => (options.role === "*" || (options.role === "linked" ? account.employeeId !== null : options.role === "unlinked" ? account.employeeId === null : account.role === options.role))
    && tokens.every((token) => normalizeText(`${account.email} ${account.fullName} ${account.employeeLabel ?? ""}`).includes(token)));
  const pages = Math.max(1, Math.ceil(matched.length / options.pageSize));
  const page = Math.min(Math.max(1, options.page), pages);
  return { items: matched.slice((page - 1) * options.pageSize, page * options.pageSize), total: matched.length, pages, page };
}

/** Mẫu quyền nhanh theo công việc (tick sẵn các mục, vẫn chỉnh tay được). */
const ACCESS_PRESETS: readonly { label: string; hint: string; keys: readonly AccessKey[] }[] = [
  { label: "Nhân sự (HR)", hint: "Hồ sơ, chứng chỉ, nhắc hạn, chữ ký, mẫu báo cáo", keys: ["employees.view", "employees.edit", "employees.import", "employees.export", "employees.archive", "certificates.edit", "certificateTypes.manage", "reminders.manage", "signatures.manage", "reports.manage", "tools"] },
  { label: "Kế toán", hint: "Xem mọi đơn hàng, thực hiện chi, xem vốn và chi phí dự án", keys: ["projects.view", "projects.finance", "purchases.view", "purchases.pay", "tools"] },
  { label: "Sếp duyệt", hint: "Duyệt đơn hàng, khoản chi; xem vốn, chi phí mọi dự án", keys: ["projects.view", "projects.finance", "purchases.view", "purchases.approve", "tools"] },
  { label: "Quản lý dự án", hint: "Tạo, sửa mọi dự án, xem vốn, đơn giá và lịch làm việc", keys: ["projects.view", "projects.manage", "projects.finance", "projects.rates", "purchases.view", "tools"] },
  { label: "Chỉ công cụ", hint: "Mặc định của Kỹ sư, Nhân viên", keys: ["tools"] },
];

/** Chọn từng mục quyền cho một người; khớp đúng mặc định của vai trò thì lưu là "Theo vai trò". */
function AccessModal(props: { account: Account; live: boolean; onClose: () => void; onSave: (permissions: AccessKey[] | null) => Promise<void>; onPositions: () => void; onError: (message: string) => void }) {
  const { account } = props;
  const [settings, setSettings] = useState<ApprovalSettings | null>(null);
  const [positions, setPositions] = useState<string[]>(account.positions ?? []);
  const employeeId = account.employeeId;
  useEffect(() => {
    if (!props.live || !employeeId) return;
    let active = true;
    void approvalSettings().then((value) => { if (active) { setSettings(value); setPositions(COMPANY_ROLES.filter((role) => value.departments[role.key]?.includes(employeeId)).map((role) => role.key)); } }, () => undefined);
    return () => { active = false; };
  }, [props.live, employeeId]);
  const locked = positionAccess(positions);
  /** Lưu chức danh: đọc lại danh sách mới nhất rồi chỉ thêm / bớt đúng người này. */
  const savePositions = async () => {
    if (!settings || !employeeId) return;
    const current = await approvalSettings();
    const departments = { ...current.departments };
    let changed = false;
    for (const role of COMPANY_ROLES) {
      const list = departments[role.key] ?? [];
      const want = positions.includes(role.key);
      if (want === list.includes(employeeId)) continue;
      departments[role.key] = want ? [...list, employeeId] : list.filter((id) => id !== employeeId);
      changed = true;
    }
    if (changed) { await saveApprovalSettings(departments, current.modes); props.onPositions(); }
  };
  const roleDefault = defaultAccess(account.role);
  const [selected, setSelected] = useState<AccessKey[]>(() => [...effectiveAccess(account.role, account.permissions)]);
  const [busy, setBusy] = useState(false);
  const followsRole = sameAccess(selected, roleDefault);
  return <ModalShell title={`Chọn quyền · ${account.fullName || account.email}`} wide onClose={props.onClose} footer={<>
    <button type="button" className="button access-reset" disabled={followsRole} onClick={() => setSelected([...roleDefault])}>Về mặc định của vai trò</button>
    <button type="button" className="button" onClick={props.onClose}>Hủy</button>
    <button type="button" className="button primary" disabled={busy} onClick={() => { setBusy(true); void savePositions().then(() => props.onSave(followsRole ? null : selected), (failure: unknown) => props.onError(failure instanceof Error ? failure.message : "Không lưu được chức danh.")).finally(() => setBusy(false)); }}>{busy ? "Đang lưu…" : "Lưu quyền"}</button>
  </>}>
    <p className="muted">Vai trò <b>{ACCOUNT_ROLE_LABELS[account.role]}</b> giữ nguyên. Tick thêm để người này làm được việc của bộ phận khác, bỏ tick để thu lại. Quản trị tài khoản và Nhật ký luôn chỉ dành cho Admin; Kho Skill AI luôn mở cho mọi người.</p>
    <fieldset className="access-group">
      <legend>Chức danh công ty <small className="muted">(một người giữ nhiều chức danh được, quyền cộng dồn)</small></legend>
      {!employeeId ? <p className="muted">Liên kết hồ sơ nhân sự trước rồi mới gán chức danh.</p> : !settings ? <p className="muted">{props.live ? "Đang tải chức danh…" : "Bản demo không gán chức danh."}</p>
        : COMPANY_ROLES.map((role) => {
          const full = Boolean(role.max && (settings.departments[role.key] ?? []).filter((id) => id !== employeeId).length >= role.max);
          return <label className="access-item" key={role.key}>
            <input type="checkbox" checked={positions.includes(role.key)} disabled={full} onChange={(event) => setPositions((current) => event.target.checked ? [...current, role.key] : current.filter((key) => key !== role.key))} />
            <span><b>{role.label}</b><small>{role.hint}{full ? " (đã có người giữ)" : ""}</small></span>
          </label>;
        })}
    </fieldset>
    <div className="access-presets">
      <b>Mẫu nhanh theo công việc:</b>
      <div className="button-row">{ACCESS_PRESETS.map((preset) => <button key={preset.label} type="button" className="button" title={preset.hint} onClick={() => setSelected(normalizeAccess([...preset.keys]))}>{preset.label}</button>)}</div>
    </div>
    {ACCESS_GROUPS.map((group) => {
      const keys = ACCESS_ITEMS.filter((item) => item.group === group).map((item) => item.key);
      const on = keys.filter((key) => selected.includes(key) || locked.includes(key)).length;
      return <fieldset className="access-group" key={group}>
      <legend>{group} <small className="muted">({on}/{keys.length})</small>
        <button type="button" className="link-button" style={{ marginLeft: 8 }} onClick={() => setSelected((current) => on === keys.length ? keys.reduce((list, key) => toggleAccess(list, key, false), current) : normalizeAccess([...current, ...keys]))}>{on === keys.length ? "Bỏ cả nhóm" : "Chọn cả nhóm"}</button>
      </legend>
      {ACCESS_ITEMS.filter((item) => item.group === group).map((item) => <label className="access-item" key={item.key}>
        <input type="checkbox" checked={selected.includes(item.key) || locked.includes(item.key)} disabled={locked.includes(item.key)} onChange={(event) => setSelected((current) => toggleAccess(current, item.key, event.target.checked))} />
        <span><b>{item.label}</b><small>{item.hint}{locked.includes(item.key) ? " · Có sẵn theo chức danh" : ""}</small></span>
      </label>)}
    </fieldset>;
    })}
  </ModalShell>;
}

const BULK_STATUS: Record<BulkWorkerResult["status"], string> = { created: "Đã tạo", created_unlinked: "Đã tạo, chưa liên kết (hồ sơ đã có tài khoản khác)", exists: "Mã này đã có tài khoản" };

/** In / tải danh sách tài khoản vừa tạo (mật khẩu chỉ hiện một lần). */
async function downloadWorkerSheet(results: readonly BulkWorkerResult[]) {
  const ExcelJS = (await import("exceljs")).default;
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Tai khoan cham cong");
  sheet.addRow(["Mã NV (tên đăng nhập)", "Họ tên", "Mật khẩu ban đầu", "Trạng thái"]).font = { bold: true };
  for (const item of results) sheet.addRow([item.login, item.name, item.password ?? "", BULK_STATUS[item.status]]);
  sheet.addRow([]);
  sheet.addRow(["Đăng nhập tại tnm.com.vn bằng mã NV và mật khẩu trên, rồi đổi mật khẩu."]);
  [18, 28, 18, 40].forEach((width, index) => { sheet.getColumn(index + 1).width = width; });
  const bytes = new Uint8Array(await workbook.xlsx.writeBuffer());
  const url = URL.createObjectURL(new Blob([bytes], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
  const link = document.createElement("a");
  link.href = url; link.download = `TaiKhoanChamCong_${new Date().toISOString().slice(0, 10)}.xlsx`; link.click();
  URL.revokeObjectURL(url);
}

/** Tạo hàng loạt tài khoản chấm công (ACC-06): chọn nhân sự, máy chủ tạo tài khoản đăng nhập bằng mã NV, liên kết hồ sơ. */
function BulkWorkersModal(props: { employees: EmployeeSource; linkedIds: ReadonlySet<string>; onClose: () => void; onDone: () => void }) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<EmployeeOption[]>([]);
  const [picked, setPicked] = useState<Map<string, EmployeeOption>>(new Map());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [results, setResults] = useState<BulkWorkerResult[] | null>(null);
  useEffect(() => {
    if (!props.employees) return;
    let active = true;
    const timer = window.setTimeout(() => void props.employees!.search(query).then((list) => { if (active) setOptions(list.filter((item) => !props.linkedIds.has(item.id))); }), 200);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, props.employees, props.linkedIds]);
  const toggle = (option: EmployeeOption, on: boolean) => setPicked((current) => { const next = new Map(current); if (on) next.set(option.id, option); else next.delete(option.id); return next; });
  const submit = async () => {
    setBusy(true); setError(null);
    try {
      const body = await callApi("POST", { action: "bulkWorkers", employees: [...picked.values()].map((item) => ({ employeeId: item.id, code: item.code, name: item.name })) }) as { results?: BulkWorkerResult[] };
      setResults(body.results ?? []);
      props.onDone();
    } catch (failure) { setError(failure instanceof Error ? failure.message : "Không tạo được tài khoản."); }
    finally { setBusy(false); }
  };
  if (results) return <ModalShell title={`Đã xử lý ${results.length} người`} wide onClose={props.onClose} footer={<>
    <button type="button" className="button" onClick={() => void downloadWorkerSheet(results)}><Download className="ico" size={16} aria-hidden="true" /> Tải danh sách (Excel)</button>
    <button type="button" className="button primary" onClick={props.onClose}>Xong</button>
  </>}>
    <p className="list-notice is-warn">Mật khẩu ban đầu chỉ hiện lần này. Hãy tải danh sách hoặc ghi lại để phát cho từng người; quên thì dùng “Đặt lại mật khẩu”.</p>
    <div className="table-scroll"><table className="accounts-table">
      <thead><tr><th>Tên đăng nhập</th><th>Họ tên</th><th>Mật khẩu ban đầu</th><th>Trạng thái</th></tr></thead>
      <tbody>{results.map((item) => <tr key={item.employeeId}><td><b>{item.login}</b></td><td>{item.name}</td><td><code>{item.password ?? "—"}</code></td><td>{BULK_STATUS[item.status]}</td></tr>)}</tbody>
    </table></div>
  </ModalShell>;
  return <ModalShell title="Tạo tài khoản chấm công" wide onClose={props.onClose} footer={<>
    <button type="button" className="button" onClick={props.onClose}>Hủy</button>
    <button type="button" className="button primary" disabled={busy || !picked.size} onClick={() => void submit()}>{busy ? "Đang tạo…" : `Tạo ${picked.size} tài khoản`}</button>
  </>}>
    <p className="muted">Mỗi người đăng nhập bằng <b>mã nhân viên</b> (vd TNM001) và một mật khẩu ban đầu do hệ thống tạo. Tài khoản có vai trò Nhân viên, tự liên kết với hồ sơ: khi được thêm vào dự án, người đó thấy mục Chấm công để tự chấm bằng GPS và ảnh. Chỉ hiện những người chưa có tài khoản liên kết.</p>
    <label className="field"><span>Tìm nhân sự</span><input type="search" value={query} placeholder="Gõ mã hoặc tên" onChange={(event) => setQuery(event.target.value)} /></label>
    <div className="button-row"><button type="button" className="button" onClick={() => setPicked((current) => new Map([...current, ...options.map((item) => [item.id, item] as const)]))}>Chọn tất cả {options.length} người đang hiện</button>{picked.size > 0 && <button type="button" className="button" onClick={() => setPicked(new Map())}>Bỏ chọn hết ({picked.size})</button>}</div>
    <div style={{ maxHeight: 320, overflow: "auto", border: "1px solid var(--line)", borderRadius: 6 }}>
      {options.map((option) => <label key={option.id} className="access-item" style={{ padding: "6px 10px" }}><input type="checkbox" checked={picked.has(option.id)} onChange={(event) => toggle(option, event.target.checked)} /><span><b>{option.code} · {option.name}</b><small>{option.position}</small></span></label>)}
      {!options.length && <p className="muted" style={{ padding: 10 }}>Không có ai (hoặc mọi người đã có tài khoản).</p>}
    </div>
    {error && <p className="form-error" role="alert">{error}</p>}
  </ModalShell>;
}

/** Gắn tài khoản với một hồ sơ nhân sự (một hồ sơ chỉ gắn một tài khoản). */
function LinkEmployeeModal(props: { account: Account; employees: EmployeeSource; onClose: () => void; onSave: (option: EmployeeOption | null) => Promise<void> }) {
  const [picked, setPicked] = useState<EmployeeOption | null>(null);
  const [busy, setBusy] = useState(false);
  const save = (option: EmployeeOption | null) => { setBusy(true); void props.onSave(option).finally(() => setBusy(false)); };
  return <ModalShell title={`Hồ sơ nhân sự · ${props.account.email}`} onClose={props.onClose} footer={<>
    {props.account.employeeId && <button type="button" className="button danger" disabled={busy} onClick={() => save(null)}>Gỡ liên kết</button>}
    <button type="button" className="button" onClick={props.onClose}>Hủy</button>
    <button type="button" className="button primary" disabled={busy || !picked} onClick={() => save(picked)}>{busy ? "Đang lưu…" : "Lưu liên kết"}</button>
  </>}>
    <p className="muted">Hiện tại: <b>{props.account.employeeLabel ?? (props.account.employeeId ? "Đã liên kết" : "Chưa liên kết")}</b>. Khi được thêm vào dự án với vai trò Tổ trưởng, Chỉ huy trưởng hoặc PM, người này sẽ thấy mục Dự án và Chấm công của mình.</p>
    <EmployeePicker label="Chọn hồ sơ nhân sự" source={props.employees} onPick={setPicked} />
  </ModalShell>;
}

function ResetPasswordModal(props: { account: Account; onClose: () => void; onSave: (password: string) => Promise<void> }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  return <ModalShell title={`Đặt lại mật khẩu · ${props.account.email}`} onClose={props.onClose} footer={<>
    <button type="button" className="button" onClick={props.onClose}>Hủy</button>
    <button type="button" className="button primary" disabled={busy || password.length < MIN_PASSWORD_LENGTH} onClick={() => { setBusy(true); void props.onSave(password).finally(() => setBusy(false)); }}>{busy ? "Đang lưu…" : "Lưu mật khẩu mới"}</button>
  </>}>
    <label className="field"><span>Mật khẩu mới <small>(tối thiểu {MIN_PASSWORD_LENGTH} ký tự)</small></span><input type="text" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
    <p className="muted">Người dùng đăng nhập lại bằng mật khẩu này; mật khẩu cũ hết hiệu lực ngay.</p>
  </ModalShell>;
}
