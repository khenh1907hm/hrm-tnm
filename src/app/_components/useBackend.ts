import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { clearAccountCache } from "./accountApi";
import { checkSession, claimSession, forgetSessionKey, kickLocal, safeSignOut } from "./singleSession";
import type { Session } from "@supabase/supabase-js";
import { createHrApp } from "../../app-core/createHrApp";
import { fixedClock, systemClock } from "../../lib/clock";
import { randomIds, sequentialIds } from "../../lib/ids";
import { getSupabaseClient } from "../../lib/supabase/client";
import { loginCandidates } from "../../lib/workerLogin";
import { isWrongPassword, signInErrorMessage } from "@/lib/signInError";
import { effectiveAccess, needsHrWorkspace, type AccessKey, type Actor, type ActorRole } from "../../modules/auth/permissions";
import { cacheRepositories, TAB_REFRESH_GAP_MS, type CacheStatus, type RepositoryCache } from "../../repositories/cached";
import { createDemoRepositories } from "../../repositories/memory/seedDemo";
import { createSupabaseRepositories } from "../../repositories/supabase/createSupabaseRepositories";
import { createStorageFileStore, type FileStore } from "./fileStore";
import { readyLive, reconcileLive, type LiveBinding } from "./liveSession";
import type { App } from "./shared";
import { readTabAccount, switchedFrom, writeTabAccount, type TabAccount } from "./tabAccount";
import { parseProfileRole, type ProfileRole } from "./workspaceRole";

const DEMO_NOW = "2026-10-12T09:00:00+07:00";
/** Dữ liệu cũ hơn mức này thì tải lại (ngầm nếu đã có dữ liệu). */
const CACHE_TTL_MS = 30_000;
const NO_STATUS: CacheStatus = { stale: false, revision: 0 };

export type Backend =
  | { status: "loading" }
  | { status: "signedOut"; signIn: (email: string, password: string) => Promise<string | null> }
  /** Đã đăng nhập nhưng chưa được admin cấp quyền (vai trò pending / không có hồ sơ). */
  | { status: "pending"; email: string | null; signOut: () => Promise<void> }
  /** Tab khác của trình duyệt vừa đăng nhập tài khoản khác: hỏi trước khi đổi tab này theo. */
  | { status: "switched"; previousEmail: string; email: string | null; keep: () => void; signOut: () => Promise<void> }
  /** Không có mục nhân sự nào: chỉ Kho Skill AI (và Công cụ nếu được cấp), không dựng app nhân sự. */
  | { status: "employee"; role: Exclude<ActorRole, "admin">; canUseTools: boolean; actor: Actor; mode: "demo" | "live"; email: string | null; signOut: () => Promise<void>; exitPreview?: () => void }
  | {
    status: "ready"; mode: "demo" | "live"; app: App; actor: Actor; setActor: (actor: Actor) => void; email: string | null; fileStore: FileStore | null; signOut: () => Promise<void>;
    /** stale: dữ liệu có thể chưa mới nhất (tải ngầm lỗi); revision tăng mỗi khi dữ liệu nền thật sự được thay. */
    dataStatus: CacheStatus;
    /** Chế độ demo: xem thử giao diện vai trò Nhân viên. */
    previewEmployee?: () => void;
  };

type Live = LiveBinding<App> & { cache: RepositoryCache };
/** deptAccess: quyền có được nhờ phòng ban (Trưởng phòng / Thành viên), máy chủ tính sẵn; null = máy chủ chưa có cột này. */
type Profile = { userId: string; role: ProfileRole; permissions: unknown; positions: string[]; deptAccess: string[] | null };
type SupabaseClientLike = NonNullable<ReturnType<typeof getSupabaseClient>>;

const PROFILE_RETRY_MS = [1_000, 3_000, 10_000];

/**
 * Vai trò và các mục quyền của người dùng; không có hồ sơ hoặc vai trò lạ → chờ cấp quyền.
 * Lỗi mạng / máy chủ → null (chưa biết), không được coi là mất quyền: trước đây Admin rớt mạng một nhịp là bị hiện "chờ cấp quyền".
 */
async function fetchProfile(client: SupabaseClientLike, id: string): Promise<Profile | null> {
  // "*" để vẫn chạy khi máy chủ chưa có cột dept_access (khi đó quyền chức danh tính như cũ)
  const { data, error } = await client.from("profiles").select("*").eq("id", id).maybeSingle();
  if (error) return null;
  const row = (data ?? {}) as Record<string, unknown>;
  return { userId: id, role: parseProfileRole(row.role), permissions: row.permissions ?? null, positions: Array.isArray(row.positions) ? row.positions as string[] : [], deptAccess: Array.isArray(row.dept_access) ? row.dept_access as string[] : null };
}
const sameProfile = (next: Profile) => (current: Profile | null): Profile | null => current?.userId === next.userId && current.role === next.role && JSON.stringify([current.permissions, current.positions, current.deptAccess]) === JSON.stringify([next.permissions, next.positions, next.deptAccess]) ? current : next;
/** Khóa của app chế độ thật: đổi vai trò hay đổi mục quyền đều phải xóa bộ nhớ tạm và dựng lại. */
const accessBindingKey = (role: string, access: readonly AccessKey[]) => `${role}:${access.join(",")}`;

/**
 * Chọn nguồn dữ liệu: có cấu hình Supabase → đăng nhập và dùng cơ sở dữ liệu thật (qua bộ nhớ tạm);
 * không có → chế độ demo với dữ liệu mẫu trong bộ nhớ, không qua bộ nhớ tạm.
 * Bộ nhớ tạm gắn với một người dùng và một vai trò: đổi phiên là xóa ngay, không bao giờ dùng lại cho người khác.
 */
export function useBackend(): Backend {
  const client = getSupabaseClient();
  const [session, setSession] = useState<Session | null | undefined>(client ? undefined : null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [demoApp, setDemoApp] = useState<App | null>(null);
  const [demoActor, setDemoActor] = useState<Actor>({ id: "demo-admin", role: "admin" });
  const [demoEmployee, setDemoEmployee] = useState(false);
  const [live, setLive] = useState<Live | null>(null);
  const liveRef = useRef<Live | null>(null);
  const [switched, setSwitched] = useState<TabAccount | null>(null);
  const localSignIn = useRef(false);
  const userId = session?.user.id ?? null;
  const ownProfile = profile && profile.userId === userId ? profile : null;
  const access = ownProfile ? effectiveAccess(ownProfile.role, ownProfile.permissions, ownProfile.positions, ownProfile.deptAccess) : [];
  const currentRole = ownProfile && needsHrWorkspace(access) ? accessBindingKey(ownProfile.role, access) : null;
  // Không còn mục nhân sự nào cũng phải xóa bộ nhớ tạm dữ liệu nhân sự như khi đăng xuất
  const revoked = ownProfile !== null && !needsHrWorkspace(access);

  // Chế độ demo: nạp dữ liệu mẫu
  useEffect(() => {
    if (client) return;
    let active = true;
    void createDemoRepositories(fixedClock(DEMO_NOW), sequentialIds("demo")).then((repositories) => {
      if (active) setDemoApp(createHrApp({ clock: systemClock, ids: sequentialIds("new"), repositories, mailer: { send: async () => undefined } }));
    });
    return () => { active = false; };
  }, [client]);

  // Chế độ thật: theo dõi phiên đăng nhập (kể cả hết hạn, đăng xuất ở tab khác)
  useEffect(() => {
    if (!client) return;
    const apply = (next: Session | null) => {
      if (next) {
        const account = { id: next.user.id, email: next.user.email ?? "" };
        const previous = switchedFrom(readTabAccount(), account, localSignIn.current);
        if (!previous) writeTabAccount(account);
        setSwitched(previous);
      }
      setSession(next);
    };
    void client.auth.getSession().then(({ data }) => apply(data.session));
    const { data } = client.auth.onAuthStateChange((_event, next) => apply(next));
    return () => data.subscription.unsubscribe();
  }, [client]);

  // Đọc vai trò của người đang đăng nhập
  useEffect(() => {
    if (!client || !userId) return;
    let active = true;
    let timer: number | undefined;
    // Chưa đọc được (mất mạng…) thì thử lại, trong lúc đó vẫn hiện "đang tải"
    const load = (attempt: number) => void fetchProfile(client, userId).catch(() => null).then((next) => {
      if (!active) return;
      if (next) setProfile(sameProfile(next));
      else timer = window.setTimeout(() => load(attempt + 1), PROFILE_RETRY_MS[Math.min(attempt, PROFILE_RETRY_MS.length - 1)]);
    });
    load(0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [client, userId]);

  // Đồng bộ app chế độ thật với phiên: khác người hoặc khác vai trò → xóa bộ nhớ tạm cũ, dựng lại
  useEffect(() => {
    if (!client) return;
    let next = reconcileLive(liveRef.current, userId && !revoked ? { userId, role: currentRole } : null);
    if (!next && userId && currentRole) {
      const cache = cacheRepositories(createSupabaseRepositories(client), { ttlMs: CACHE_TTL_MS });
      const app = createHrApp({ clock: systemClock, ids: randomIds(), repositories: cache.repositories });
      next = { userId, role: currentRole, app, cache, dispose: cache.dispose };
    }
    if (next !== liveRef.current) { liveRef.current = next; setLive(next); }
  }, [client, userId, currentRole, revoked]);

  // Quay lại tab: chỉ làm mới bảng đã quá hạn (chặn 5 giây giữa hai lần) và đọc lại vai trò, quyền (bắt việc Admin vừa đổi)
  useEffect(() => {
    if (!client) return;
    let lastRoleCheck = Number.NEGATIVE_INFINITY;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      const current = liveRef.current;
      current?.cache.refreshExpired();
      if (!current || Date.now() - lastRoleCheck < TAB_REFRESH_GAP_MS) return;
      lastRoleCheck = Date.now();
      void fetchProfile(client, current.userId).then((next) => { if (next) setProfile(sameProfile(next)); }, () => undefined);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [client]);

  // Một nơi đăng nhập, tối đa 24 giờ: kiểm tra lúc mở, mỗi phút và khi quay lại tab
  useEffect(() => {
    if (!client || !userId) return;
    let active = true;
    const check = () => {
      if (!active || document.visibilityState !== "visible") return;
      void checkSession(client).then((state) => {
        if (!active || state === "ok") return;
        liveRef.current?.dispose();
        liveRef.current = null;
        setLive(null);
        setProfile(null);
        void kickLocal(client, state);
      });
    };
    check();
    const timer = window.setInterval(check, 60_000);
    document.addEventListener("visibilitychange", check);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, [client, userId]);

  // Rời trang: dọn bộ nhớ tạm và hẹn giờ
  useEffect(() => () => { liveRef.current?.dispose(); liveRef.current = null; }, []);

  const cache = live?.cache ?? null;
  // Một kho tệp cho cả phiên (trước đây tạo mới mỗi lần vẽ lại, làm các hàm phụ thuộc đổi liên tục)
  const fileStore = useMemo(() => client ? createStorageFileStore(client) : null, [client]);
  const subscribe = useCallback((listener: () => void) => cache ? cache.subscribe(listener) : () => undefined, [cache]);
  const getStatus = useCallback(() => cache ? cache.status() : NO_STATUS, [cache]);
  const dataStatus = useSyncExternalStore(subscribe, getStatus, getStatus);

  const signIn = useCallback(async (email: string, password: string) => {
    if (!client) return "Chưa cấu hình Supabase.";
    // Mã nhân viên: thử đuôi email mới rồi đuôi cũ (tài khoản tạo trước khi đổi đuôi)
    let error: unknown = null;
    // Bỏ khóa phiên cũ của trình duyệt trước khi đăng nhập (kiểm tra định kỳ sẽ nhận phiên mới)
    forgetSessionKey();
    localSignIn.current = true;
    try {
      for (const candidate of loginCandidates(email)) {
        ({ error } = await client.auth.signInWithPassword({ email: candidate, password }));
        // Lỗi khác sai mật khẩu (mất mạng, máy chủ khóa): thử đuôi email khác cũng vô ích
        if (!error || !isWrongPassword(error)) break;
      }
    } finally { localSignIn.current = false; }
    // Một tài khoản một nơi: máy này thành phiên duy nhất, các nơi khác bị đăng xuất
    if (!error) await claimSession(client);
    return error ? signInErrorMessage(error) : null;
  }, [client]);

  const signOut = useCallback(async () => {
    // Xóa bộ nhớ tạm trước, kể cả khi lệnh đăng xuất lỗi mạng
    liveRef.current?.dispose();
    liveRef.current = null;
    setLive(null);
    setProfile(null);
    forgetSessionKey();
    clearAccountCache();
    writeTabAccount(null);
    setSwitched(null);
    if (client) await safeSignOut(client);
  }, [client]);

  if (!client && demoEmployee) return { status: "employee", role: "employee", canUseTools: true, actor: { id: "demo-employee", role: "employee", access: ["tools"] }, mode: "demo", email: null, signOut: async () => undefined, exitPreview: () => setDemoEmployee(false) };
  if (!client) return demoApp ? { status: "ready", mode: "demo", app: demoApp, actor: demoActor, setActor: setDemoActor, email: null, fileStore: null, signOut: async () => undefined, dataStatus: NO_STATUS, previewEmployee: () => setDemoEmployee(true) } : { status: "loading" };
  if (session === undefined) return { status: "loading" };
  if (session === null) return { status: "signedOut", signIn };
  if (switched) return { status: "switched", previousEmail: switched.email, email: session.user.email ?? null, keep: () => { writeTabAccount({ id: session.user.id, email: session.user.email ?? "" }); setSwitched(null); }, signOut };
  if (profile?.userId === session.user.id && profile.role === "pending") return { status: "pending", email: session.user.email ?? null, signOut };
  if (ownProfile && ownProfile.role !== "pending" && ownProfile.role !== "admin" && !needsHrWorkspace(access)) return { status: "employee", role: ownProfile.role, canUseTools: access.includes("tools"), actor: { id: session.user.id, role: ownProfile.role, access, positions: ownProfile.positions }, mode: "live", email: session.user.email ?? null, signOut };
  // Chỉ trả app dựng cho đúng người và đúng vai trò hiện tại; trong lúc dựng lại thì hiện "đang tải"
  const ready = readyLive(live, { userId: session.user.id, role: currentRole });
  if (!ready || !currentRole || !ownProfile || ownProfile.role === "pending") return { status: "loading" };
  return { status: "ready", mode: "live", app: ready.app, actor: { id: session.user.id, role: ownProfile.role, positions: ownProfile.positions, ...(ownProfile.role === "admin" ? {} : { access }) }, setActor: () => undefined, email: session.user.email ?? null, fileStore, signOut, dataStatus };
}
