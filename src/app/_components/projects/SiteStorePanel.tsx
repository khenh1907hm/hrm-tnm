"use client";
import { useCallback, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { BookOpen, Check, Copy, Download, PackageCheck, PackageOpen, Plus, Send, Trash2, Undo2, Users, X } from "lucide-react";
import { addDays } from "../../../lib/dates";
import type { DailyReport } from "../../../modules/projects/dailyReport";
import {
  SITE_KIND_LABELS, SITE_RESULT_LABELS, consumablesUsed, groupLabel, groupsOf, isOpen, issueProblem, issuesOfGroup, linesLikeBefore, mergeLines, parseCatalog, toolsToFlag,
  type SiteGroup, type SiteIssue, type SiteIssueLine, type SiteIssueLineInput, type SiteItem, type SiteItemKind, type SiteReturnResult,
} from "../../../modules/projects/siteStore";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import { confirmDialog, promptDialog } from "../dialogs";
import { errorMessage, projectText } from "./projectShared";
import "./siteStore.css";

const dmy = (iso: string) => iso.split("-").reverse().join("/");
const fmt = (value: number) => value.toLocaleString("vi-VN", { maximumFractionDigits: 3 });

type Props = {
  store: ProjectStore;
  project: Project;
  today: string;
  reports: DailyReport[] | null;
  /** Bảng phân công đang nhập ở trên (đọc từ ảnh / tự nhập, chưa gửi): chia nhóm ngay theo bảng này. */
  draft: Pick<DailyReport, "date" | "tasks"> | null;
  isLead: boolean;
  setNotice: (message: string, tone?: "success" | "error" | "info") => void;
  /** Xuất file báo cáo ngày cuối ngày (kèm phần kho); telegram = gửi luôn vào nhóm. */
  onExport: (date: string, issues: SiteIssue[], telegram: boolean) => Promise<void>;
};

/**
 * Kho công trình trong tab Báo cáo ngày: mỗi dòng công việc của báo cáo ngày là một nhóm. Sáng cấp đồ cho nhóm
 * (nhóm trưởng ký trên máy), cuối ngày thu hồi đồ phải trả và chốt số dư vật tư tiêu hao, rồi xuất báo cáo ngày kèm phần kho.
 */
export function SiteStorePanel({ store, project, today, reports, draft, isLead, setNotice, onExport }: Props) {
  // Ngày theo bảng đang nhập ở trên, tới khi người dùng tự chọn ngày khác
  const [picked, setDate] = useState<string | null>(null);
  const date = picked ?? draft?.date ?? today;
  const [items, setItems] = useState<SiteItem[]>([]);
  const [loaded, setLoaded] = useState<{ key: string; issues: SiteIssue[]; earlier: SiteIssue[] } | null>(null);
  const [access, setAccess] = useState({ canStore: false, canEditItems: false, canExport: false });
  const [extraByDate, setExtra] = useState<{ date: string; groups: SiteGroup[] }>({ date: today, groups: [] });
  const [issuing, setIssuing] = useState<SiteGroup | null>(null);
  const [catalog, setCatalog] = useState(false);
  const [adding, setAdding] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const reload = useCallback(() => setAttempt((value) => value + 1), []);

  useEffect(() => {
    let active = true;
    void store.siteStoreAccess(project.id).then((value) => { if (active) setAccess(value); }, () => undefined);
    void store.listSiteItems().then((list) => { if (active) setItems(list); }, () => undefined);
    return () => { active = false; };
  }, [store, project.id, attempt]);
  const loadKey = `${date}#${attempt}`;
  useEffect(() => {
    let active = true;
    void store.listSiteIssues(project.id, { from: addDays(date, -14), to: date }).then((list) => {
      if (active) setLoaded({ key: loadKey, issues: list.filter((issue) => issue.date === date), earlier: list.filter((issue) => issue.date < date) });
    }, (error: unknown) => { if (active) { setLoaded({ key: loadKey, issues: [], earlier: [] }); setNotice(errorMessage(error), "error"); } });
    return () => { active = false; };
  }, [store, project.id, date, loadKey, setNotice]);
  // Đang tải ngày khác: giữ danh sách cũ khi chỉ tải lại cùng ngày (sau khi cấp / thu hồi), tránh nhấp nháy
  const issues = loaded && (loaded.key === loadKey || loaded.key.startsWith(`${date}#`)) ? loaded.issues : null;
  const earlier = loaded?.earlier ?? [];
  const extra = useMemo(() => extraByDate.date === date ? extraByDate.groups : [], [extraByDate, date]);

  const saved = useMemo(() => reports?.find((item) => item.date === date) ?? null, [reports, date]);
  // Bảng đang nhập cùng ngày được ưu tiên (mới hơn bản đã gửi); chưa có thì lấy báo cáo đã gửi
  const fromDraft = Boolean(draft && draft.date === date && draft.tasks.length);
  const report = fromDraft ? draft : saved;
  const groups = useMemo(() => groupsOf(report, issues ?? [], extra), [report, issues, extra]);
  const live = useMemo(() => (issues ?? []).filter((issue) => !issue.cancelled), [issues]);
  const flagged = useMemo(() => toolsToFlag(live), [live]);
  const openConsumables = useMemo(() => consumablesUsed(live).filter((row) => row.open).length, [live]);

  const doReturn = async (line: SiteIssueLine, result: SiteReturnResult, returned: number, note = "") => {
    setBusy(line.id);
    try { await store.returnSiteLine(line.id, { result, returned, note }); reload(); }
    catch (error) { setNotice(errorMessage(error), "error"); }
    finally { setBusy(null); }
  };
  const cancel = async (issue: SiteIssue) => {
    const reason = await promptDialog(`Hủy phiếu ${issue.no}? Ghi lý do (phiếu đã ký không sửa được, hủy rồi lập lại):`);
    if (reason === null) return;
    try { await store.cancelSiteIssue(issue.id, reason); setNotice(`Đã hủy phiếu ${issue.no}.`, "success"); reload(); }
    catch (error) { setNotice(errorMessage(error), "error"); }
  };
  const exportReport = async (telegram: boolean) => {
    if (!report) { setNotice(projectText("DR_NO_REPORT"), "error"); return; }
    if (flagged.length && !await confirmDialog(`Còn ${flagged.length} dụng cụ chưa trả / thiếu / hỏng: vẫn xuất? Các dòng này sẽ tô đỏ trong báo cáo.`)) return;
    setBusy(telegram ? "send" : "download");
    try { await onExport(date, issues ?? [], telegram); } finally { setBusy(null); }
  };

  if (!access.canStore && !(issues ?? []).length) return null;
  return (
    <section className="panel pj-section ss-panel" aria-label="Kho công trình">
      <div className="pj-section-head">
        <h2><PackageOpen className="ico" size={18} aria-hidden="true" /> Kho công trình</h2>
        <button type="button" className="button" onClick={() => setCatalog(true)}><BookOpen className="ico" size={16} aria-hidden="true" /> Danh mục</button>
      </div>
      <div className="ss-top">
        <label className="field"><span>Ngày</span><input type="date" value={date} max={addDays(today, 1)} onChange={(event) => event.target.value && setDate(event.target.value)} /></label>
        <div className="ss-stats">
          <span className="pill">{live.length} phiếu cấp</span>
          {flagged.length > 0 ? <span className="pill bad">{flagged.length} dụng cụ chưa trả / thiếu / hỏng</span> : live.length > 0 && <span className="pill ok">Đã thu hồi đủ dụng cụ</span>}
          {openConsumables > 0 && <span className="pill warn">{openConsumables} vật tư chưa chốt số dư</span>}
        </div>
      </div>
      {fromDraft && <p className="muted ss-hint">Nhóm lấy từ bảng phân công đang nhập ở trên (chưa gửi báo cáo). Sửa bảng ở trên thì danh sách nhóm đổi theo.</p>}
      {!report && <p className="muted ss-hint">Chưa có báo cáo ngày {dmy(date)}: các nhóm lấy từ bảng phân công của báo cáo ngày. Lập báo cáo ở trên, hoặc thêm nhóm tay.</p>}

      {issues === null ? <p className="muted">Đang tải…</p> : (
        <div className="ss-groups">
          {groups.map((group) => (
            <GroupCard key={group.key} group={group} issues={issuesOfGroup(group, issues)} canStore={access.canStore} isLead={isLead} busy={busy}
              onIssue={() => setIssuing(group)} onReturn={doReturn} onCancel={cancel} />
          ))}
          {!groups.length && <p className="muted">Chưa có nhóm nào trong ngày.</p>}
        </div>
      )}
      {access.canStore && (adding
        ? <AddGroupForm onCancel={() => setAdding(false)} onAdd={(group) => { setExtra({ date, groups: [...extra, group] }); setAdding(false); }} />
        : <button type="button" className="button dr-wide" onClick={() => setAdding(true)}><Users className="ico" size={16} aria-hidden="true" /> Thêm nhóm khác (ngoài bảng phân công)</button>)}

      {access.canExport && (
        <div className="ss-export">
          <p className="muted">Cuối ngày: xuất báo cáo ngày kèm phần kho (vật tư đã dùng, dụng cụ chưa thu hồi tô đỏ).</p>
          <div className="dr-action-buttons">
            <button type="button" className="button" disabled={busy !== null || !report} onClick={() => void exportReport(false)}><Download className="ico" size={16} aria-hidden="true" /> {busy === "download" ? "Đang tạo file…" : "Tải Excel cuối ngày"}</button>
            <button type="button" className="button primary" disabled={busy !== null || !report} onClick={() => void exportReport(true)}><Send className="ico" size={16} aria-hidden="true" /> {busy === "send" ? "Đang gửi…" : "Gửi báo cáo cuối ngày"}</button>
          </div>
        </div>
      )}

      {issuing && <IssueDialog store={store} projectId={project.id} date={date} group={issuing} items={items} earlier={earlier}
        onClose={() => setIssuing(null)} onItemsChanged={reload} setNotice={setNotice}
        onSaved={(no) => { setIssuing(null); setNotice(`Đã lập phiếu ${no}.`, "success"); reload(); }} />}
      {catalog && <CatalogDialog store={store} items={items} canEdit={access.canEditItems} onClose={() => setCatalog(false)} onChanged={reload} setNotice={setNotice} />}
    </section>
  );
}

function GroupCard(props: {
  group: SiteGroup; issues: SiteIssue[]; canStore: boolean; isLead: boolean; busy: string | null;
  onIssue: () => void; onReturn: (line: SiteIssueLine, result: SiteReturnResult, returned: number, note?: string) => Promise<void>; onCancel: (issue: SiteIssue) => void;
}) {
  const { group, issues } = props;
  const lines = issues.flatMap((issue) => issue.lines);
  const pending = lines.filter(isOpen).length;
  const bad = lines.some((line) => line.result === "missing" || line.result === "damaged");
  return (
    <article className={`ss-group${bad ? " has-bad" : pending ? " has-open" : lines.length ? " done" : ""}`}>
      <header>
        <div>
          <b>{group.groupNo ? `#${group.groupNo} ` : ""}{group.task || "Nhóm khác"}</b>
          <small>{[group.leader && `Nhóm trưởng: ${group.leader}`, group.members.length ? group.members.join(", ") : ""].filter(Boolean).join(" · ")}</small>
        </div>
        {props.canStore && <button type="button" className="button primary" onClick={props.onIssue}><Plus className="ico" size={16} aria-hidden="true" /> {issues.length ? "Cấp thêm" : "Cấp đồ"}</button>}
      </header>
      {issues.map((issue) => (
        <div key={issue.id} className="ss-issue">
          <div className="ss-issue-head">
            <span className="ss-no">{issue.no}</span>
            <span className="muted">Ký nhận: {issue.receiver}</span>
            {/* eslint-disable-next-line @next/next/no-img-element -- chữ ký là ảnh data URL nhỏ */}
            {issue.signature && <img className="ss-sig" src={issue.signature} alt={`Chữ ký ${issue.receiver}`} />}
            {props.canStore && <button type="button" className="link-button ss-cancel" onClick={() => props.onCancel(issue)}>Hủy phiếu</button>}
          </div>
          <ul className="ss-lines">{issue.lines.map((line) => <LineRow key={line.id} line={line} canStore={props.canStore} isLead={props.isLead} busy={props.busy === line.id} onReturn={props.onReturn} />)}</ul>
        </div>
      ))}
    </article>
  );
}

function LineRow(props: { line: SiteIssueLine; canStore: boolean; isLead: boolean; busy: boolean; onReturn: (line: SiteIssueLine, result: SiteReturnResult, returned: number, note?: string) => Promise<void> }) {
  const { line } = props;
  const [left, setLeft] = useState("0");
  const done = line.result !== "pending";
  const tone = line.result === "ok" ? "ok" : line.result === "pending" ? "" : line.result === "kept" ? "warn" : "bad";
  const missing = async () => {
    const count = await promptDialog(`Thiếu: số ${line.unit || "cái"} đã trả về (cấp ${fmt(line.qty)})?`, "0");
    if (count === null) return;
    const note = await promptDialog("Lý do thiếu (ai giữ, mất ở đâu…):");
    if (note === null) return;
    await props.onReturn(line, "missing", Number(count.replace(",", ".")) || 0, note);
  };
  const damaged = async () => {
    const note = await promptDialog("Hỏng thế nào?");
    if (note !== null) await props.onReturn(line, "damaged", line.qty, note);
  };
  return (
    <li className={`ss-line ${tone}`}>
      <span className={`ss-kind ${line.kind}`}>{SITE_KIND_LABELS[line.kind]}</span>
      <span className="ss-name">{line.name}</span>
      <span className="ss-qty">{fmt(line.qty)} {line.unit}</span>
      <span className="ss-state">
        {line.kind === "consumable" ? (done
          ? <><span className="pill ok">Đã dùng {fmt(line.qty - line.returned)}{line.returned ? ` · dư ${fmt(line.returned)}` : ""}</span>{props.canStore && <UndoButton {...props} />}</>
          : props.canStore ? <span className="ss-left">
              <label>Dư trả lại <input type="number" min={0} max={line.qty} step="any" inputMode="decimal" value={left} onChange={(event) => setLeft(event.target.value)} /></label>
              <button type="button" className="button" disabled={props.busy} onClick={() => void props.onReturn(line, "ok", Math.min(line.qty, Math.max(0, Number(left) || 0)))}><Check className="ico" size={14} aria-hidden="true" /> Chốt</button>
            </span> : <span className="pill">Chưa chốt</span>)
        : done
          ? <><span className={`pill ${tone}`} title={line.note}>{SITE_RESULT_LABELS[line.result]}{line.result === "missing" ? ` (trả ${fmt(line.returned)}/${fmt(line.qty)})` : ""}{line.note ? `: ${line.note}` : ""}</span>{props.canStore && <UndoButton {...props} />}</>
          : props.canStore ? <span className="ss-btns">
              <button type="button" className="ss-ok" disabled={props.busy} onClick={() => void props.onReturn(line, "ok", line.qty)}>Đủ</button>
              <button type="button" disabled={props.busy} onClick={() => void missing()}>Thiếu</button>
              <button type="button" disabled={props.busy} onClick={() => void damaged()}>Hỏng</button>
              {props.isLead && <button type="button" disabled={props.busy} title="Để lại công trình qua đêm (CHT cho phép)" onClick={() => void props.onReturn(line, "kept", 0, "Để lại công trình")}>Để lại</button>}
            </span> : <span className="pill bad">Chưa trả</span>}
      </span>
    </li>
  );
}

function UndoButton(props: { line: SiteIssueLine; busy: boolean; onReturn: (line: SiteIssueLine, result: SiteReturnResult, returned: number, note?: string) => Promise<void> }) {
  return <button type="button" className="ss-undo" aria-label={`Sửa lại ${props.line.name}`} title="Sửa lại" disabled={props.busy} onClick={() => void props.onReturn(props.line, "pending", 0)}><Undo2 size={14} aria-hidden="true" /></button>;
}

function AddGroupForm(props: { onAdd: (group: SiteGroup) => void; onCancel: () => void }) {
  const [task, setTask] = useState("");
  const [leader, setLeader] = useState("");
  const [members, setMembers] = useState("");
  const ok = task.trim() || leader.trim();
  return (
    <form className="ss-add-group" onSubmit={(event) => {
      event.preventDefault();
      if (!ok) return;
      props.onAdd({ key: "", groupNo: null, task: task.trim(), leader: leader.trim(), members: members.split(/[,+\-–]/).map((name) => name.trim()).filter(Boolean) });
    }}>
      <label className="field"><span>Công việc / tên nhóm</span><input value={task} onChange={(event) => setTask(event.target.value)} placeholder="Ví dụ: Thầu phụ PCCC" /></label>
      <label className="field"><span>Nhóm trưởng</span><input value={leader} onChange={(event) => setLeader(event.target.value)} /></label>
      <label className="field"><span>Thành viên (cách nhau bằng dấu phẩy)</span><input value={members} onChange={(event) => setMembers(event.target.value)} /></label>
      <div className="dr-action-buttons">
        <button type="button" className="button" onClick={props.onCancel}>Hủy</button>
        <button type="submit" className="button primary" disabled={!ok}>Thêm nhóm</button>
      </div>
    </form>
  );
}

function IssueDialog(props: {
  store: ProjectStore; projectId: string; date: string; group: SiteGroup; items: SiteItem[]; earlier: SiteIssue[];
  onClose: () => void; onSaved: (no: string) => void; onItemsChanged: () => void; setNotice: Props["setNotice"];
}) {
  const { group } = props;
  const [receiver, setReceiver] = useState(group.leader || group.members[0] || "");
  const [lines, setLines] = useState<SiteIssueLineInput[]>([]);
  const [query, setQuery] = useState("");
  const [qty, setQty] = useState("1");
  const [signature, setSignature] = useState("");
  const [saving, setSaving] = useState(false);
  const usable = useMemo(() => props.items.filter((item) => !item.archived), [props.items]);
  const before = useMemo(() => linesLikeBefore(group, props.earlier), [group, props.earlier]);
  const found = usable.find((item) => `${item.name} (${item.unit})`.toLowerCase() === query.trim().toLowerCase() || item.name.toLowerCase() === query.trim().toLowerCase());

  const add = async () => {
    const count = Number(qty.replace(",", "."));
    if (!query.trim() || !(count > 0)) return;
    let item = found;
    if (!item) {
      const answer = await promptDialog(`"${query.trim()}" chưa có trong danh mục. Loại? Gõ 1 = Tiêu hao (dùng là hết), 2 = Thu hồi (cuối ngày phải trả). Có thể thêm đơn vị sau dấu phẩy, ví dụ "2, cái".`, "1");
      if (answer === null) return;
      const [kindText = "1", unit = ""] = answer.split(",").map((part) => part.trim());
      const kind: SiteItemKind = kindText.startsWith("2") ? "returnable" : "consumable";
      try {
        const id = await props.store.saveSiteItem({ code: "", name: query.trim(), unit, kind, highValue: false });
        item = { id, code: "", name: query.trim(), unit, kind, highValue: false, archived: false };
        props.onItemsChanged();
      } catch (error) { props.setNotice(errorMessage(error), "error"); return; }
    }
    setLines((list) => mergeLines([...list, { itemId: item.id, name: item.name, unit: item.unit, kind: item.kind, qty: count }]));
    setQuery(""); setQty("1");
  };
  const input = { date: props.date, groupNo: group.groupNo, task: group.task, leader: group.leader, members: group.members, receiver, signature, lines };
  const problem = issueProblem(input);
  const save = async () => {
    if (problem) { props.setNotice(projectText(problem), "error"); return; }
    setSaving(true);
    try { const saved = await props.store.createSiteIssue(props.projectId, input); props.onSaved(saved.no); }
    catch (error) { props.setNotice(errorMessage(error), "error"); }
    finally { setSaving(false); }
  };
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal-card ss-dialog" role="dialog" aria-modal="true" aria-labelledby="ss-issue-title">
        <header>
          <h2 id="ss-issue-title"><PackageCheck className="ico" size={18} aria-hidden="true" /> Cấp đồ · {dmy(props.date)}</h2>
          <button type="button" className="close" aria-label="Đóng" onClick={props.onClose}><X size={20} aria-hidden="true" /></button>
        </header>
        <div className="ss-dialog-body">
          <p className="ss-group-label">{groupLabel(group)}</p>
          {before.length > 0 && !lines.length && (
            <button type="button" className="button dr-wide" onClick={() => setLines(before)}><Copy className="ico" size={16} aria-hidden="true" /> Cấp giống lần trước ({before.length} món)</button>
          )}
          <div className="ss-pick">
            <label className="field ss-pick-name"><span>Vật tư / dụng cụ</span>
              <input list="ss-items" value={query} placeholder="Gõ để tìm trong danh mục" onChange={(event) => setQuery(event.target.value)}
                onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void add(); } }} />
            </label>
            <datalist id="ss-items">{usable.map((item) => <option key={item.id} value={`${item.name} (${item.unit})`}>{SITE_KIND_LABELS[item.kind]}</option>)}</datalist>
            <label className="field ss-pick-qty"><span>Số lượng{found?.unit ? ` (${found.unit})` : ""}</span><input type="number" min={0} step="any" inputMode="decimal" value={qty} onChange={(event) => setQty(event.target.value)}
              onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void add(); } }} /></label>
            <button type="button" className="button" disabled={!query.trim()} onClick={() => void add()}><Plus className="ico" size={16} aria-hidden="true" /> Thêm</button>
          </div>
          {found && <small className="muted">{SITE_KIND_LABELS[found.kind]}{found.kind === "returnable" ? ": cuối ngày phải trả" : ": dùng là hết, cuối ngày nhập số dư"}{found.highValue ? " · giá trị cao" : ""}</small>}
          <ul className="ss-lines ss-draft">
            {lines.map((line, index) => (
              <li key={`${line.name}-${index}`} className="ss-line">
                <span className={`ss-kind ${line.kind}`}>{SITE_KIND_LABELS[line.kind]}</span>
                <span className="ss-name">{line.name}</span>
                <input className="ss-qty-input" type="number" min={0} step="any" aria-label={`Số lượng ${line.name}`} value={line.qty}
                  onChange={(event) => setLines(lines.map((item, at) => at === index ? { ...item, qty: Number(event.target.value) } : item))} />
                <span className="muted">{line.unit}</span>
                <button type="button" className="ss-undo" aria-label={`Bỏ ${line.name}`} onClick={() => setLines(lines.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden="true" /></button>
              </li>
            ))}
            {!lines.length && <li className="muted">Chưa có món nào.</li>}
          </ul>
          <label className="field"><span>Người ký nhận</span><input value={receiver} onChange={(event) => setReceiver(event.target.value)} /></label>
          <SignaturePad onChange={setSignature} />
        </div>
        <footer className="ss-dialog-foot">
          {problem && lines.length > 0 && <small className="muted">{projectText(problem)}</small>}
          <button type="button" className="button" onClick={props.onClose}>Hủy</button>
          <button type="button" className="button primary" disabled={saving || Boolean(problem)} onClick={() => void save()}><Check className="ico" size={16} aria-hidden="true" /> {saving ? "Đang lưu…" : "Lưu phiếu cấp"}</button>
        </footer>
      </section>
    </div>
  );
}

/** Khung ký: vẽ bằng ngón tay / chuột, xuất PNG nền trắng thu nhỏ. */
function SignaturePad(props: { onChange: (dataUrl: string) => void }) {
  const canvas = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);
  const [empty, setEmpty] = useState(true);
  const point = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    return { x: (event.clientX - box.left) * (event.currentTarget.width / box.width), y: (event.clientY - box.top) * (event.currentTarget.height / box.height) };
  };
  const start = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    const ctx = event.currentTarget.getContext("2d");
    if (!ctx) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    const { x, y } = point(event);
    ctx.lineWidth = 4; ctx.lineCap = "round"; ctx.lineJoin = "round"; ctx.strokeStyle = "#14203a";
    ctx.beginPath(); ctx.moveTo(x, y);
  };
  const move = (event: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drawing.current) return;
    const ctx = event.currentTarget.getContext("2d");
    const { x, y } = point(event);
    ctx?.lineTo(x, y); ctx?.stroke();
  };
  const end = () => {
    if (!drawing.current || !canvas.current) return;
    drawing.current = false;
    setEmpty(false);
    // Thu về 400 px rộng, nền trắng để in ra Excel / giấy
    const out = document.createElement("canvas");
    out.width = 400; out.height = Math.round(400 * canvas.current.height / canvas.current.width);
    const ctx = out.getContext("2d");
    if (!ctx) return;
    ctx.fillStyle = "#fff"; ctx.fillRect(0, 0, out.width, out.height);
    ctx.drawImage(canvas.current, 0, 0, out.width, out.height);
    props.onChange(out.toDataURL("image/png"));
  };
  const clear = () => {
    const ctx = canvas.current?.getContext("2d");
    if (canvas.current && ctx) ctx.clearRect(0, 0, canvas.current.width, canvas.current.height);
    setEmpty(true);
    props.onChange("");
  };
  return (
    <div className="ss-sign">
      <div className="ss-sign-head"><span>Chữ ký người nhận</span>{!empty && <button type="button" className="link-button" onClick={clear}>Ký lại</button>}</div>
      <canvas ref={canvas} width={800} height={260} className="ss-sign-pad" aria-label="Khung ký tên" onPointerDown={start} onPointerMove={move} onPointerUp={end} onPointerCancel={end} onPointerLeave={end} />
      {empty && <small className="muted">Đưa máy cho người nhận ký bằng ngón tay.</small>}
    </div>
  );
}

function CatalogDialog(props: { store: ProjectStore; items: SiteItem[]; canEdit: boolean; onClose: () => void; onChanged: () => void; setNotice: Props["setNotice"] }) {
  const [filter, setFilter] = useState("");
  const [paste, setPaste] = useState("");
  const [showArchived, setShowArchived] = useState(false);
  const parsed = useMemo(() => paste.trim() ? parseCatalog(paste) : null, [paste]);
  const shown = props.items.filter((item) => (showArchived || !item.archived) && `${item.code} ${item.name}`.toLowerCase().includes(filter.trim().toLowerCase()));
  const save = async (item: SiteItem, patch: Partial<SiteItem>) => {
    try { await props.store.saveSiteItem({ ...item, ...patch }); props.onChanged(); }
    catch (error) { props.setNotice(errorMessage(error), "error"); }
  };
  const importRows = async () => {
    if (!parsed?.items.length) return;
    try {
      const count = await props.store.importSiteItems(parsed.items);
      props.setNotice(`Đã nhập ${count} món vào danh mục${parsed.skipped ? `, bỏ qua ${parsed.skipped} dòng không đọc được` : ""}.`, "success");
      setPaste(""); props.onChanged();
    } catch (error) { props.setNotice(errorMessage(error), "error"); }
  };
  return (
    <div className="modal-backdrop" role="presentation">
      <section className="modal-card ss-dialog ss-catalog" role="dialog" aria-modal="true" aria-labelledby="ss-cat-title">
        <header>
          <h2 id="ss-cat-title"><BookOpen className="ico" size={18} aria-hidden="true" /> Danh mục vật tư công trình</h2>
          <button type="button" className="close" aria-label="Đóng" onClick={props.onClose}><X size={20} aria-hidden="true" /></button>
        </header>
        <div className="ss-dialog-body">
          <p className="muted">Dùng chung mọi dự án. <b>Tiêu hao</b>: dùng là hết, cuối ngày chỉ nhập số dư. <b>Thu hồi</b>: cuối ngày phải trả kho.</p>
          <div className="ss-pick">
            <label className="field ss-pick-name"><span>Tìm</span><input value={filter} onChange={(event) => setFilter(event.target.value)} placeholder="Mã hoặc tên" /></label>
            {props.canEdit && <label className="ss-check"><input type="checkbox" checked={showArchived} onChange={(event) => setShowArchived(event.target.checked)} /> Hiện món đã ẩn</label>}
          </div>
          <div className="table-scroll">
            <table className="ss-cat-table">
              <thead><tr><th>Mã</th><th>Tên</th><th>ĐVT</th><th>Loại</th><th>Giá trị cao</th>{props.canEdit && <th aria-label="Ẩn" />}</tr></thead>
              <tbody>{shown.map((item) => (
                <tr key={item.id} className={item.archived ? "muted" : ""}>
                  <td>{item.code}</td><td>{item.name}</td><td>{item.unit}</td>
                  <td>{props.canEdit
                    ? <select value={item.kind} aria-label={`Loại ${item.name}`} onChange={(event) => void save(item, { kind: event.target.value as SiteItemKind })}><option value="consumable">Tiêu hao</option><option value="returnable">Thu hồi</option></select>
                    : SITE_KIND_LABELS[item.kind]}</td>
                  <td>{props.canEdit ? <input type="checkbox" aria-label={`Giá trị cao ${item.name}`} checked={item.highValue} onChange={(event) => void save(item, { highValue: event.target.checked })} /> : item.highValue ? "Có" : ""}</td>
                  {props.canEdit && <td><button type="button" className="link-button" onClick={() => void save(item, { archived: !item.archived })}>{item.archived ? "Hiện lại" : "Ẩn"}</button></td>}
                </tr>
              ))}</tbody>
            </table>
          </div>
          {props.canEdit && (
            <div className="ss-import">
              <label className="field"><span>Nhập từ Excel: copy 4 cột Mã · Tên · ĐVT · Loại (Tiêu hao / Thu hồi, thêm “giá trị cao” nếu cần) rồi dán vào đây</span>
                <textarea rows={5} value={paste} onChange={(event) => setPaste(event.target.value)} placeholder={"VT-VIT-01\tVít bắn tôn\tcon\tTiêu hao\nDC-KHOAN-01\tMáy khoan pin\tcái\tThu hồi giá trị cao"} />
              </label>
              {parsed && <small className="muted">Đọc được {parsed.items.length} món{parsed.skipped ? `, bỏ qua ${parsed.skipped} dòng` : ""}.</small>}
              <button type="button" className="button primary" disabled={!parsed?.items.length} onClick={() => void importRows()}>Nhập vào danh mục</button>
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
