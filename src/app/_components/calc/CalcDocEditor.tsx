"use client";
import { Eye, LogOut, Pencil, Share2 } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { HEARTBEAT_MS, WATCH_MS, calcToolTitle, type CalcAccess, type CalcData, type CalcDocState, type CalcTool } from "../../../modules/calc-docs/calcDocs";
import { confirmDialog, promptDialog } from "../dialogs";
import { leaveCalc, newCalcSession, renameCalcDoc, saveCalc, syncCalc } from "./calcDocApi";
import { calcFonts, calcToolHtml } from "./calcFrame";
import { ShareCalcModal } from "./ShareCalcModal";
import "./calc.css";

type Info = Omit<CalcDocState, "data">;
type SaveStatus = "saved" | "saving" | "failed";
const SAVE_DELAY = 800;

/**
 * Mở một bản tính: công cụ chạy trong iframe sandbox (origin rỗng) nên nội dung do đối tác nhập không chạm được
 * phiên đăng nhập của nhân viên. Vào là xin quyền sửa; người khác đang sửa thì chỉ xem và nội dung tự cập nhật.
 */
export function CalcDocEditor(props: { access: CalcAccess; onExit: (tool: CalcTool | null) => void }) {
  const { onExit } = props;
  const [access] = useState(props.access);
  const owner = "id" in access;
  const [info, setInfo] = useState<Info | null>(null);
  const [gone, setGone] = useState(false);
  const [status, setStatus] = useState<SaveStatus>("saved");
  const [notice, setNotice] = useState<string | null>(null);
  const [offline, setOffline] = useState(false);
  const [leaving, setLeaving] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [html, setHtml] = useState<string | null>(null);
  const tool = info?.tool;
  useEffect(() => {
    if (!tool) return;
    let active = true;
    calcToolHtml(tool).then((value) => { if (active) setHtml(value); }).catch(() => { if (active) setNotice("Không tải được công cụ. Hãy tải lại trang."); });
    return () => { active = false; };
  }, [tool]);

  const frame = useRef<HTMLIFrameElement>(null);
  const live = useRef({
    session: "", version: 0, editing: false, ready: false, closed: false, failed: false, load: null as { data: CalcData; name: string; readonly: boolean } | null,
    pending: null as CalcData | null, saving: null as Promise<boolean> | null, timer: 0, flushed: null as (() => void) | null,
  });

  const post = useCallback((message: Record<string, unknown>) => frame.current?.contentWindow?.postMessage({ calc: true, ...message }, "*"), []);
  const pushLoad = useCallback(() => {
    const state = live.current;
    if (state.ready && state.load) { post({ type: "load", owner, ...state.load }); state.load = null; }
  }, [owner, post]);

  const sync = useCallback(async (take: boolean) => {
    const state = live.current, session = state.session, wasEditing = state.editing;
    try {
      let next = await syncCalc(access, session, { take, knownVersion: take ? 0 : state.version });
      if (state.session !== session || state.closed) return;
      if (wasEditing && next && !next.editing) {
        // Mất quyền sửa (máy ngủ, mất mạng quá lâu, chủ đổi đường dẫn): bỏ phần chưa lưu, nạp bản trên máy chủ
        setNotice(state.pending ? "Bạn đã mất quyền sửa vì mất kết nối quá lâu. Phần sửa sau cùng chưa lưu được." : "Bạn đã mất quyền sửa vì mất kết nối quá lâu.");
        window.clearTimeout(state.timer); state.pending = null; setStatus("saved");
        next = await syncCalc(access, session, { take: false, knownVersion: 0 });
        if (state.session !== session || state.closed) return;
      }
      setOffline(false);
      if (!next) { state.editing = false; state.pending = null; setGone(true); return; }
      const { data, ...rest } = next;
      const modeChanged = wasEditing !== next.editing;
      state.editing = next.editing;
      // Đang sửa thì bản trong khung là mới nhất, không nạp đè
      if (data && (!next.editing || modeChanged)) { state.version = next.version; state.load = { data, name: next.name, readonly: !next.editing }; pushLoad(); }
      setInfo(rest);
    } catch { if (state.session === session) setOffline(true); }
  }, [access, pushLoad]);

  /** Ghi lần lượt tới khi hết phần chờ; false nếu chưa lưu được. */
  const save = useCallback((): Promise<boolean> => {
    const state = live.current;
    window.clearTimeout(state.timer);
    if (state.saving) return state.saving;
    const work = async () => {
      const session = state.session;
      while (state.pending) {
        const data = state.pending;
        try {
          const version = await saveCalc(access, session, data);
          if (version === null) { if (!state.closed) await sync(false); return false; }
          state.version = version; state.failed = false;
          if (state.pending === data) state.pending = null;
          setOffline(false);
        } catch {
          state.failed = true; // hẹn giờ bên dưới tự lưu lại
          setStatus("failed");
          return false;
        }
      }
      setStatus("saved");
      return true;
    };
    state.saving = work().finally(() => { state.saving = null; });
    return state.saving;
  }, [access, sync]);

  useEffect(() => {
    const state = live.current;
    const session = newCalcSession();
    Object.assign(state, { session, version: 0, editing: false, closed: false, failed: false, pending: null });
    void Promise.resolve().then(() => sync(true));
    let last = Date.now();
    const timer = window.setInterval(() => {
      if (state.failed && state.pending && !state.closed) void save();
      if (state.closed || (!state.editing && document.hidden) || Date.now() - last < (state.editing ? HEARTBEAT_MS : WATCH_MS) - 500) return;
      last = Date.now();
      void sync(false);
    }, WATCH_MS);
    const onMessage = (event: MessageEvent) => {
      const message = event.data as { calc?: boolean; type?: string; data?: CalcData } | null;
      if (event.source !== frame.current?.contentWindow || !message?.calc) return;
      if (message.type === "ready") {
        state.ready = true;
        pushLoad();
        void calcFonts().then((fonts) => post({ type: "fonts", fonts })).catch(() => undefined); // thiếu font thì dùng font hệ thống
      }
      else if (message.type === "flushed") state.flushed?.();
      else if (message.type === "invalid") setNotice("Không đọc được nội dung bản tính này nên chỉ mở để xem. Hãy báo Admin.");
      else if (message.type === "change" && message.data && state.editing) {
        state.pending = message.data;
        setStatus("saving"); setNotice(null);
        window.clearTimeout(state.timer);
        state.timer = window.setTimeout(() => void save(), SAVE_DELAY);
      }
    };
    const onVisible = () => { if (!document.hidden && !state.closed) void sync(false); };
    const onHide = () => { if (!state.closed) void leaveCalc(access, session); };
    const onShow = (event: PageTransitionEvent) => { if (event.persisted) void sync(false); };
    const onUnload = (event: BeforeUnloadEvent) => { if (state.pending) event.preventDefault(); };
    window.addEventListener("message", onMessage);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("pagehide", onHide);
    window.addEventListener("pageshow", onShow);
    window.addEventListener("beforeunload", onUnload);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("message", onMessage);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("pagehide", onHide);
      window.removeEventListener("pageshow", onShow);
      window.removeEventListener("beforeunload", onUnload);
      if (state.closed) return;
      // Chuyển sang mục khác mà không bấm Thoát: vẫn lưu nốt rồi nhả khóa
      state.closed = true;
      const rest = state.pending;
      window.clearTimeout(state.timer);
      void Promise.resolve(state.saving).then(() => (rest ? saveCalc(access, session, rest) : null)).catch(() => undefined).then(() => leaveCalc(access, session));
    };
  }, [access, post, pushLoad, save, sync]);

  const exit = async () => {
    const state = live.current;
    setLeaving(true);
    if (state.editing) {
      // Ô đang gõ dở: chờ công cụ tính xong và gửi bản cuối
      await new Promise<void>((resolve) => { state.flushed = resolve; window.setTimeout(resolve, 1500); post({ type: "flush" }); });
      state.flushed = null;
      if (state.saving) await state.saving;
      if (state.pending && !(await save()) && state.pending && !(await confirmDialog("Phần sửa sau cùng chưa lưu được do mất kết nối. Vẫn thoát và bỏ phần này?"))) { setLeaving(false); return; }
    }
    state.closed = true; state.pending = null;
    window.clearTimeout(state.timer);
    await leaveCalc(access, state.session);
    onExit(info?.tool ?? null);
  };
  const rename = async () => {
    if (!("id" in access) || !info) return;
    const next = await promptDialog("Tên bản tính:", info.name);
    if (next === null) return;
    try { const name = await renameCalcDoc(access.id, next); setInfo((current) => current && { ...current, name }); }
    catch (reason) { setNotice(reason instanceof Error ? reason.message : "Chưa đổi được tên."); }
  };

  if (gone) return (
    <section className="calc-editor"><div className="panel calc-message">
      <h1>Không mở được bản tính</h1>
      <p className="muted">{owner ? "Bản tính đã bị xóa hoặc không thuộc tài khoản này." : "Đường dẫn đã hết hiệu lực. Hãy xin người gửi đường dẫn mới."}</p>
      {owner && <button type="button" className="button primary" onClick={() => onExit(info?.tool ?? null)}>Về trang Công cụ</button>}
    </div></section>
  );
  if (!info) return <section className="calc-editor"><div className="panel calc-message"><p className="muted" role="status">{offline ? "Chưa kết nối được máy chủ, đang thử lại…" : "Đang mở bản tính…"}</p></div></section>;

  const who = info.busyPartner && !owner ? "Một người khác cùng đường dẫn này" : info.busyName;
  return (
    <section className="calc-editor">
      <header className="calc-bar">
        <div className="calc-title">
          <small>{calcToolTitle(info.tool)}</small>
          <h1>{info.name}{owner && <button type="button" className="calc-rename" title="Đổi tên" aria-label="Đổi tên bản tính" onClick={() => void rename()}><Pencil size={15} aria-hidden="true" /></button>}</h1>
        </div>
        <span className={`calc-status ${info.editing && (status === "failed" || offline) ? "bad" : ""}`} role="status">
          {offline ? "Mất kết nối, đang thử lại…" : !info.editing ? "Chỉ xem" : status === "saving" ? "Đang lưu…" : status === "failed" ? "Chưa lưu được, đang thử lại…" : "Đã lưu"}
        </span>
        {owner && <button type="button" className="button" onClick={() => setSharing(true)}><Share2 size={16} aria-hidden="true" /> Chia sẻ</button>}
        <button type="button" className="button primary" disabled={leaving} onClick={() => void exit()}><LogOut size={16} aria-hidden="true" /> {leaving ? "Đang lưu…" : "Thoát"}</button>
      </header>
      {!info.editing && (
        <div className="calc-banner" role="status">
          <Eye size={18} aria-hidden="true" />
          <span>{who ? <><b>{who}</b> đang thao tác. Bạn đang xem, nội dung tự cập nhật. Khi họ thoát, bạn sẽ vào sửa được.</> : "Không có ai đang sửa bản tính này."}</span>
          {!who && <button type="button" className="button primary" onClick={() => { setNotice(null); void sync(true); }}><Pencil size={16} aria-hidden="true" /> Vào chỉnh sửa</button>}
        </div>
      )}
      {notice && <div className="calc-banner bad" role="alert"><span>{notice}</span></div>}
      {html && <iframe ref={frame} className="calc-frame" srcDoc={html} title={calcToolTitle(info.tool)}
        sandbox="allow-scripts allow-downloads allow-modals allow-popups allow-popups-to-escape-sandbox" allow="clipboard-write" />}
      {sharing && "id" in access && <ShareCalcModal id={access.id} name={info.name} token={info.shareToken} onChange={(shareToken) => setInfo((current) => current && { ...current, shareToken })} onClose={() => setSharing(false)} />}
    </section>
  );
}
