"use client";
import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronDown, ChevronLeft, ChevronRight, Copy, FileSpreadsheet, FileText, FileUp, Plus, Save, Settings2, Trash2, X } from "lucide-react";
import { addMonths } from "../../../lib/dates";
import {
  DEFAULT_SUBCONTRACTOR, areaFromSetup, chartFromPrevious, chartFromSetup, chartWarnings, countOn, holidayOn, holidaySpans, withHolidays, missingAreas, monthDays, newArea, pastedTasks, planTotal, roman, taskCovers, taskPrefix, wholeNumber, withDay, withRange,
  type ManpowerArea, type ManpowerChart, type ManpowerHoliday, type ManpowerSetup, type ManpowerSetupTask, type ManpowerTask,
} from "../../../modules/projects/manpowerChart";
import { MAX_DETAILS, applyDetails, detailMonths, detailsOfTask, ensureTask, missingTasks, monthsBetween, pruneDetails, type ManpowerDetail } from "../../../modules/projects/manpowerDetail";
import type { DetailMapping, ParsedFile } from "../../../modules/projects/manpowerImport";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import { downloadBytes } from "../purchases/FormExport";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import * as api from "./manpowerApi";
import { DetailRow, DetailView, type EditDetail } from "./ManpowerDetails";
import { ManpowerImport } from "./ManpowerImport";
import "./manpower.css";
import { confirmDialog } from "../dialogs";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const MAX_MONTHS = 6;
const LAST_PROJECT = "tnm:manpower-project";
const dateIn = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const uid = () => crypto.randomUUID();
const emptySetup = (project: Project | undefined): ManpowerSetup => ({ mainContractor: project?.customerName ?? "", projectTitle: project?.name ?? "", workItem: "", subcontractor: DEFAULT_SUBCONTRACTOR, areas: [] });
function move<T>(items: readonly T[], index: number, step: -1 | 1): T[] {
  const next = [...items];
  const target = index + step;
  if (target < 0 || target >= next.length) return next;
  [next[index], next[target]] = [next[target]!, next[index]!];
  return next;
}

type Loaded = { key: string; setup: ManpowerSetup; hasSetup: boolean; details: ManpowerDetail[]; chart: ManpowerChart | null; previous: ManpowerChart | null; actual: Record<number, number>; canEdit: boolean };

/** Công việc của một khu vực, dùng lại mỗi tháng. Dán nhiều dòng từ Excel: mỗi dòng thành một công việc. */
function SetupTasks(props: { areaName: string; tasks: ManpowerSetupTask[]; onChange: (tasks: ManpowerSetupTask[]) => void }) {
  const { tasks, onChange } = props;
  const paste = (index: number, text: string) => {
    const lines = pastedTasks(text);
    const rest = lines.map((name) => ({ id: uid(), name }));
    const current = tasks[index];
    if (current && !current.name.trim()) { rest[0] = { ...rest[0]!, id: current.id }; onChange([...tasks.slice(0, index), ...rest, ...tasks.slice(index + 1)]); }
    else onChange([...tasks.slice(0, index + 1), ...rest, ...tasks.slice(index + 1)]);
  };
  return (
    <div className="mp-setup-tasks">
      {tasks.map((task, index) => (
        <div key={task.id} className="mp-setup-row">
          <span className="mp-prefix">{taskPrefix(index, tasks.length)}</span>
          <input aria-label={`Công việc ${index + 1} của ${props.areaName}`} placeholder="Nhập công việc, hoặc dán nhiều dòng từ Excel" value={task.name} maxLength={300}
            onChange={(event) => onChange(tasks.map((item) => (item.id === task.id ? { ...item, name: event.target.value } : item)))}
            onPaste={(event) => { const text = event.clipboardData.getData("text"); if (pastedTasks(text).length > 1) { event.preventDefault(); paste(index, text); } }} />
          <span className="mp-actions">
            <button type="button" aria-label="Đưa công việc lên" disabled={index === 0} onClick={() => onChange(move(tasks, index, -1))}><ArrowUp size={14} aria-hidden="true" /></button>
            <button type="button" aria-label="Đưa công việc xuống" disabled={index === tasks.length - 1} onClick={() => onChange(move(tasks, index, 1))}><ArrowDown size={14} aria-hidden="true" /></button>
            <button type="button" aria-label={`Xóa công việc ${task.name}`} onClick={() => onChange(tasks.filter((item) => item.id !== task.id))}><Trash2 size={14} aria-hidden="true" /></button>
          </span>
        </div>
      ))}
      <button type="button" className="mp-add" onClick={() => onChange([...tasks, { id: uid(), name: "" }])}><Plus size={13} aria-hidden="true" /> Thêm công việc</button>
    </div>
  );
}

/** Thiết lập dùng lại mỗi tháng: tiêu đề, khu vực và công việc của khu vực. */
function SetupPanel(props: { setup: ManpowerSetup; onSave: (setup: ManpowerSetup) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(props.setup);
  const [busy, setBusy] = useState(false);
  const setArea = (id: string, patch: Partial<{ name: string; count: number; tasks: ManpowerSetupTask[] }>) => setDraft((value) => ({ ...value, areas: value.areas.map((area) => (area.id === id ? { ...area, ...patch } : area)) }));
  const named = draft.areas.every((area) => area.name.trim());
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>Thiết lập dùng lại mỗi tháng</h2><button type="button" className="button" aria-label="Đóng thiết lập" onClick={props.onClose}><X size={15} aria-hidden="true" /></button></div>
      <div className="mp-head">
        {([["mainContractor", "Main Contractor"], ["projectTitle", "Project Title"], ["workItem", "Work Item"], ["subcontractor", "Subcontractor"]] as const).map(([key, label]) => (
          <label key={key} className="field"><span>{label}</span><input value={draft[key]} maxLength={200} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>
        ))}
      </div>
      <h3 className="mp-h3">Khu vực và công việc</h3>
      {!draft.areas.length && <p className="muted">Chưa có khu vực. Bấm “Thêm khu vực”.</p>}
      {draft.areas.map((area, index) => (
        <div key={area.id} className="mp-setup-area"><div className="mp-setup-row">
          <b>{roman(index + 1)}</b>
          <input aria-label={`Tên khu vực ${index + 1}`} placeholder="Vd: Khu vực ngoài nhà xưởng" value={area.name} maxLength={200} onChange={(event) => setArea(area.id, { name: event.target.value })} />
          <label>Số người <input type="number" min={0} inputMode="numeric" value={area.count || ""} placeholder="0" onChange={(event) => setArea(area.id, { count: wholeNumber(event.target.value) })} /></label>
          <span className="mp-actions">
            <button type="button" aria-label="Đưa lên" disabled={index === 0} onClick={() => setDraft({ ...draft, areas: move(draft.areas, index, -1) })}><ArrowUp size={14} aria-hidden="true" /></button>
            <button type="button" aria-label="Đưa xuống" disabled={index === draft.areas.length - 1} onClick={() => setDraft({ ...draft, areas: move(draft.areas, index, 1) })}><ArrowDown size={14} aria-hidden="true" /></button>
            <button type="button" aria-label={`Xóa khu vực ${area.name}`} onClick={() => setDraft({ ...draft, areas: draft.areas.filter((item) => item.id !== area.id) })}><Trash2 size={14} aria-hidden="true" /></button>
          </span>
        </div><SetupTasks areaName={area.name} tasks={area.tasks} onChange={(tasks) => setArea(area.id, { tasks })} /></div>
      ))}
      <div className="button-row">
        <button type="button" className="button" onClick={() => setDraft({ ...draft, areas: [...draft.areas, { id: uid(), name: "", count: 0, tasks: [] }] })}><Plus size={15} aria-hidden="true" /> Thêm khu vực</button>
        <button type="button" className="button primary" disabled={busy || !named} onClick={() => { setBusy(true); void props.onSave(draft).finally(() => setBusy(false)); }}><Save size={15} aria-hidden="true" /> {busy ? "Đang lưu…" : "Lưu thiết lập"}</button>
        {!named && <small className="muted">Điền tên cho mọi khu vực trước khi lưu.</small>}
      </div>
      <p className="muted">Sửa ở đây không đổi các bảng đã lập của tháng cũ; tiêu đề in trên file lấy theo thiết lập hiện tại.</p>
    </section>
  );
}

/** Bảng của tháng: khu vực, số người từng ngày, công việc và khoảng ngày (tô màu). */
function ChartGrid(props: {
  chart: ManpowerChart; setup: ManpowerSetup; details: readonly ManpowerDetail[]; actual: Record<number, number>; canEdit: boolean;
  onChange: (chart: ManpowerChart) => void; editDetail: EditDetail; onAddDetail: (area: ManpowerArea, task: ManpowerTask) => void; onCopyDetail: (detail: ManpowerDetail) => void;
}) {
  const { chart, setup, details, actual, canEdit } = props;
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const toggle = (id: string, on?: boolean) => setOpen((value) => { const next = new Set(value); if (on ?? !next.has(id)) next.add(id); else next.delete(id); return next; });
  // Số người, ngày làm hiện ra: lấy từ detail nếu có; phần nhập tay giữ nguyên trong chart
  const shown = useMemo(() => applyDetails(chart, setup, details), [chart, setup, details]);
  const days = useMemo(() => monthDays(chart.month), [chart.month]);
  const spans = holidaySpans(chart);
  const off = (day: number) => holidayOn(spans, day);
  const total = (day: number) => (off(day) ? 0 : planTotal(shown.areas, day));
  const dayClass = (day: { day: number; sunday: boolean }) => (off(day.day) ? " is-holiday" : day.sunday ? " is-sunday" : "");
  const holidays = chart.holidays ?? [];
  const setHolidays = (next: ManpowerHoliday[]) => props.onChange({ ...chart, holidays: next });
  const setAreas = (areas: ManpowerArea[]) => props.onChange({ ...chart, areas });
  const setArea = (id: string, next: (area: ManpowerArea) => ManpowerArea) => setAreas(chart.areas.map((area) => (area.id === id ? next(area) : area)));
  const setTask = (areaId: string, taskId: string, next: (task: ManpowerTask) => ManpowerTask) => setArea(areaId, (area) => ({ ...area, tasks: area.tasks.map((task) => (task.id === taskId ? next(task) : task)) }));
  const top = Math.max(1, ...days.map((day) => Math.max(total(day.day), actual[day.day] ?? 0)));
  const daySelect = (label: string, value: number | null, onPick: (day: number | null) => void) => (
    <select aria-label={label} value={value ?? ""} disabled={!canEdit} onChange={(event) => onPick(event.target.value ? Number(event.target.value) : null)}>
      <option value="">—</option>
      {days.map((day) => <option key={day.day} value={day.day}>{day.day}</option>)}
    </select>
  );
  const holidayDay = (label: string, value: number, onPick: (day: number) => void) => (
    <select aria-label={label} value={value} disabled={!canEdit} onChange={(event) => onPick(Number(event.target.value))}>
      {days.map((day) => <option key={day.day} value={day.day}>{day.day}</option>)}
    </select>
  );
  return (
    <>
    {(canEdit || holidays.length > 0) && <div className="mp-holidays">
      <b>Ngày nghỉ trong tháng</b>
      {holidays.map((item, index) => {
        const set = (patch: Partial<ManpowerHoliday>) => setHolidays(holidays.map((row, at) => (at === index ? { ...row, ...patch } : row)));
        return <div key={index} className="mp-holiday">
          <span className="mp-range">từ {holidayDay("Nghỉ từ ngày", item.from, (from) => set({ from, to: Math.max(from, item.to) }))} đến {holidayDay("Nghỉ đến ngày", item.to, (to) => set({ to, from: Math.min(to, item.from) }))}</span>
          <input aria-label="Ghi chú ngày nghỉ" placeholder="Ghi chú, vd TET HOLIDAY, Nghỉ lễ 2/9" value={item.note} maxLength={60} readOnly={!canEdit} onChange={(event) => set({ note: event.target.value })} />
          {canEdit && <span className="mp-actions"><button type="button" aria-label="Bỏ đợt nghỉ" onClick={() => setHolidays(holidays.filter((_, at) => at !== index))}><Trash2 size={14} aria-hidden="true" /></button></span>}
        </div>;
      })}
      {canEdit && <button type="button" className="mp-add" onClick={() => setHolidays([...holidays, { from: 1, to: 1, note: "" }])}><Plus size={13} aria-hidden="true" /> Thêm ngày nghỉ</button>}
    </div>}
    <div className="table-scroll mp-scroll"><table className="mp-grid">
      <thead><tr>
        <th className="mp-no">STT</th><th className="mp-name">Khu vực / Công việc</th>
        {days.map((day) => <th key={day.day} className={`mp-day${dayClass(day)}`} title={off(day.day)?.note ?? (day.sunday ? "Chủ nhật" : undefined)}>{day.day}<small>{off(day.day) ? "Nghỉ" : day.sunday ? "CN" : ""}</small></th>)}
      </tr></thead>
      {shown.areas.map((area, index) => {
        const more = canEdit ? missingTasks(setup, area) : [];
        return (
        <tbody key={area.id}>
          <tr className="mp-area">
            <td className="mp-no">{roman(index + 1)}</td>
            <td className="mp-name"><div className="mp-cell">
              <input className="mp-text" aria-label={`Tên khu vực ${roman(index + 1)}`} value={area.name} maxLength={200} readOnly={!canEdit} onChange={(event) => setArea(area.id, (item) => ({ ...item, name: event.target.value }))} />
              {area.auto ? <span className="mp-count">Số người theo detail</span> : <label className="mp-count" title="Nhập một lần, điền cho cả hàng">Số người <input type="number" min={0} inputMode="numeric" value={area.count || ""} placeholder="0" readOnly={!canEdit} onChange={(event) => { const count = wholeNumber(event.target.value); setArea(area.id, (item) => ({ ...item, count, days: {} })); }} /></label>}
              {canEdit && <span className="mp-actions">
                <button type="button" aria-label="Đưa khu vực lên" disabled={index === 0} onClick={() => setAreas(move(chart.areas, index, -1))}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" aria-label="Đưa khu vực xuống" disabled={index === chart.areas.length - 1} onClick={() => setAreas(move(chart.areas, index, 1))}><ArrowDown size={14} aria-hidden="true" /></button>
                <button type="button" aria-label={`Bỏ khu vực ${area.name}`} onClick={async () => { if (!area.tasks.length || await confirmDialog(`Bỏ khu vực “${area.name}” và ${area.tasks.length} công việc khỏi bảng tháng này?`)) setAreas(chart.areas.filter((item) => item.id !== area.id)); }}><Trash2 size={14} aria-hidden="true" /></button>
              </span>}
            </div></td>
            {days.map((day) => {
              if (off(day.day)) return <td key={day.day} className="mp-day is-holiday" title={off(day.day)!.note} />;
              const own = !area.auto && area.days[String(day.day)] !== undefined;
              return <td key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}${own ? " is-own" : ""}`}>
                <input type="number" min={0} inputMode="numeric" aria-label={`${area.name}, ngày ${day.day}`} title={own ? "Số người riêng của ngày này" : area.auto ? "Cộng từ detail" : undefined} value={countOn(area, day.day)} readOnly={!canEdit || area.auto} onFocus={(event) => event.target.select()} onChange={(event) => { const count = wholeNumber(event.target.value); setArea(area.id, (item) => withDay(item, day.day, count)); }} />
              </td>;
            })}
          </tr>
          {area.tasks.map((task, taskIndex) => {
            const rows = detailsOfTask(setup, details, area, task);
            const expanded = open.has(task.id);
            return (<Fragment key={task.id}>
            <tr className="mp-task">
              <td className="mp-no">{taskIndex + 1}</td>
              <td className="mp-name"><div className="mp-cell">
                <button type="button" className="mp-toggle" aria-expanded={expanded} aria-label={`Detail của ${task.name || "công việc"}`} title="Xem, nhập detail" onClick={() => toggle(task.id)}>{expanded ? <ChevronDown size={15} aria-hidden="true" /> : <ChevronRight size={15} aria-hidden="true" />}{rows.length > 0 && <small>{rows.length}</small>}</button>
                <span className="mp-prefix">{taskPrefix(taskIndex, area.tasks.length)}</span>
                <input className="mp-text" aria-label={`Tên công việc ${taskIndex + 1} của ${area.name}`} placeholder="Nhập công việc" title={task.name || undefined} value={task.name} maxLength={300} readOnly={!canEdit} onChange={(event) => setTask(area.id, task.id, (item) => ({ ...item, name: event.target.value }))} />
                {task.on ? <span className="mp-range">ngày làm theo detail</span> : <span className="mp-range">từ {daySelect("Từ ngày", task.from, (day) => setTask(area.id, task.id, (item) => withRange(item, "from", day)))} đến {daySelect("Đến ngày", task.to, (day) => setTask(area.id, task.id, (item) => withRange(item, "to", day)))}</span>}
                {canEdit && <span className="mp-actions">
                  {!task.on && <button type="button" title="Làm cả tháng" aria-label="Chọn cả tháng" onClick={() => setTask(area.id, task.id, (item) => ({ ...item, from: 1, to: days.length }))}>1–{days.length}</button>}
                  <button type="button" aria-label="Đưa công việc lên" disabled={taskIndex === 0} onClick={() => setArea(area.id, (item) => ({ ...item, tasks: move(item.tasks, taskIndex, -1) }))}><ArrowUp size={14} aria-hidden="true" /></button>
                  <button type="button" aria-label="Xóa công việc" onClick={() => setArea(area.id, (item) => ({ ...item, tasks: item.tasks.filter((other) => other.id !== task.id) }))}><Trash2 size={14} aria-hidden="true" /></button>
                </span>}
              </div></td>
              {days.map((day) => { const on = !off(day.day) && taskCovers(task, day.day); return <td key={day.day} className={`mp-day${on ? " is-on" : dayClass(day)}`} aria-label={on ? `Ngày ${day.day}: có làm` : undefined} />; })}
            </tr>
            {expanded && rows.map((detail) => <DetailRow key={detail.id} detail={detail} days={days} canEdit={canEdit} edit={props.editDetail} onCopy={props.onCopyDetail} />)}
            {expanded && (canEdit || !rows.length) && <tr className="mp-detail"><td className="mp-no" /><td className="mp-name">{canEdit
              ? <button type="button" className="mp-add" disabled={!task.name.trim() || !area.name.trim()} onClick={() => props.onAddDetail(area, task)}><Plus size={13} aria-hidden="true" /> Thêm detail</button>
              : <span className="muted">Chưa có detail.</span>}</td><td colSpan={days.length} /></tr>}
            </Fragment>);
          })}
          {canEdit && <tr className="mp-detail"><td className="mp-no" /><td className="mp-name"><div className="mp-cell">
            <button type="button" className="mp-add" onClick={() => setArea(area.id, (item) => ({ ...item, tasks: [...item.tasks, { id: uid(), name: "", from: null, to: null }] }))}><Plus size={13} aria-hidden="true" /> Thêm công việc</button>
            {more.length > 0 && <button type="button" className="mp-add" title={more.map((task) => task.name).join("\n")} onClick={() => setArea(area.id, (item) => ({ ...item, tasks: [...item.tasks, ...missingTasks(setup, item)] }))}><Plus size={13} aria-hidden="true" /> Thêm {more.length} công việc đã thiết lập</button>}
          </div></td><td colSpan={days.length} /></tr>}
        </tbody>
      ); })}
      <tfoot>
        <tr><td className="mp-no">A</td><td className="mp-name">TOTAL WORKER DAYS PLAN <small className="muted">(kế hoạch)</small></td>{days.map((day) => <td key={day.day} className={`mp-day${dayClass(day)}`}>{off(day.day) ? "" : total(day.day)}</td>)}</tr>
        <tr className="mp-actual"><td className="mp-no">B</td><td className="mp-name">TOTAL WORKER DAYS ACTUAL <small>(theo Báo cáo ngày)</small></td>{days.map((day) => <td key={day.day} className={`mp-day${dayClass(day)}`}>{actual[day.day] ?? ""}</td>)}</tr>
        <tr className="mp-bars"><td className="mp-no">C</td><td className="mp-name">MANPOWER CHART <small className="muted">(xanh: kế hoạch, đỏ: thực tế)</small></td>{days.map((day) => {
          const span = off(day.day);
          if (span) return day.day === span.from ? <td key={day.day} className="mp-day is-holiday mp-holiday-note" colSpan={span.to - span.from + 1}><span>{span.note}</span></td> : null;
          return <td key={day.day} className="mp-day"><span className="mp-bar-box">
            <i className="plan" style={{ height: `${(total(day.day) / top) * 100}%` }} />
            {actual[day.day] !== undefined && <i className="actual" style={{ height: `${(actual[day.day]! / top) * 100}%` }} />}
          </span></td>;
        })}</tr>
      </tfoot>
    </table></div>
    </>
  );
}

/** MANPOWER CHART hằng tháng của từng dự án. */
/** Khi nằm trong trang Báo cáo hằng tháng: dự án + tháng dùng chung với các tab báo cáo tháng; `pick*` trả false nếu người dùng hủy. */
export type SharedSelection = { projectId: string; month: string; pickProject: (id: string) => Promise<boolean>; pickMonth: (month: string) => Promise<boolean>; onSaved: () => void;
  /** Tháng báo cáo và tháng sau: chọn bằng hai nút thay cho ô chọn tháng. */ months: readonly [string, string]; onDirty: (dirty: boolean) => void };

export function ManpowerCharts(props: { projectStore: ProjectStore; setNotice: Notify; selection?: SharedSelection }) {
  const { projectStore, setNotice } = props;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [ownProjectId, setProjectId] = useState("");
  const [ownMonth, setOwnMonth] = useState(() => dateIn().slice(0, 7));
  const shared = props.selection;
  const projectId = shared?.projectId ?? ownProjectId;
  const month = shared?.month ?? ownMonth;
  const setMonth = async (value: string) => (shared ? shared.pickMonth(value) : (setOwnMonth(value), true));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [chart, setChart] = useState<ManpowerChart | null>(null);
  const [draftSetup, setDraftSetup] = useState<ManpowerSetup | null>(null);
  const [draftDetails, setDraftDetails] = useState<ManpowerDetail[] | null>(null);
  const [chartDirty, setDirty] = useState(false);
  const [view, setView] = useState<"month" | "detail">("month");
  const [range, setRange] = useState<{ from: string; to: string } | null>(null);
  const [imported, setImported] = useState<{ parsed: ParsedFile; name: string } | null>(null);
  // Bảng tháng vừa nhập từ Excel, đặt vào khi tháng đó tải xong
  const pending = useRef<{ key: string; setup: ManpowerSetup; chart: ManpowerChart } | null>(null);
  const dirty = chartDirty || draftSetup !== null || draftDetails !== null;
  const clearDrafts = useCallback(() => { setDirty(false); setDraftSetup(null); setDraftDetails(null); }, []);
  const [setupOpen, setSetupOpen] = useState(false);
  const [busy, setBusy] = useState<"save" | "xlsx" | "pdf" | "import" | null>(null);
  const wanted = useRef("");
  const project = projects?.find((item) => item.id === projectId);

  useEffect(() => {
    let active = true;
    void projectStore.listProjects().then((list) => {
      if (!active) return;
      const open = list.filter((item) => item.status !== "archived").sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.code.localeCompare(b.code));
      let last = "";
      try { last = window.localStorage.getItem(LAST_PROJECT) ?? ""; } catch { /* không có localStorage thì thôi */ }
      setProjects(open);
      setProjectId(open.some((item) => item.id === last) ? last : open[0]?.id ?? "");
    }, (error: unknown) => { if (active) { setProjects([]); setNotice(message(error, "Không tải được dự án."), "error"); } });
    return () => { active = false; };
  }, [projectStore, setNotice]);

  const key = `${projectId}|${month}`;
  const load = useCallback(async (id: string, value: string) => {
    const now = `${id}|${value}`;
    wanted.current = now;
    try {
      const [setup, details, saved, previous, actual, canEdit] = await Promise.all([api.getSetup(id), api.getDetails(id), api.getChart(id, value), api.previousChart(id, value), api.actualByDay(id, value), api.canEdit(id)]);
      if (wanted.current !== now) return;
      setLoaded({ key: now, setup: setup ?? { mainContractor: "", projectTitle: "", workItem: "", subcontractor: DEFAULT_SUBCONTRACTOR, areas: [] }, hasSetup: setup !== null, details, chart: saved, previous, actual, canEdit });
      const waiting = pending.current?.key === now ? pending.current : null;
      pending.current = null;
      clearDrafts();
      setChart(waiting ? { ...waiting.chart, holidays: saved?.holidays } : saved);
      if (waiting) { setDirty(true); setDraftSetup(waiting.setup); }
    } catch (error) {
      if (wanted.current === now) setNotice(message(error, "Không tải được Manpower Chart."), "error");
    }
  }, [setNotice, clearDrafts]);
  useEffect(() => {
    if (!projectId) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu theo dự án và tháng đang chọn
    void load(projectId, month);
  }, [projectId, month, load]);

  useEffect(() => {
    if (!dirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  const onDirty = shared?.onDirty;
  useEffect(() => { onDirty?.(dirty); return () => onDirty?.(false); }, [dirty, onDirty]);

  const leave = async () => !dirty || await confirmDialog("Bảng đang sửa chưa lưu. Bỏ các thay đổi?");
  const pickProject = async (id: string) => {
    if (!(await leave())) return;
    if (shared) { if (!(await shared.pickProject(id))) return; } else { setProjectId(id); try { window.localStorage.setItem(LAST_PROJECT, id); } catch { /* bỏ qua */ } }
    clearDrafts(); setSetupOpen(false); setImported(null); setRange(null);
  };
  const pickMonth = async (value: string) => { if (!/^\d{4}-\d{2}$/.test(value) || value === month || !(await leave())) return; if (await setMonth(value)) clearDrafts(); };
  const change = (next: ManpowerChart) => { setChart(next); setDirty(true); };
  const ready = loaded?.key === key ? loaded : null;
  const canEdit = ready?.canEdit ?? false;
  const setup = ready ? draftSetup ?? (ready.hasSetup ? ready.setup : emptySetup(project)) : null;
  const details = useMemo(() => draftDetails ?? ready?.details ?? [], [draftDetails, ready]);

  const editDetail = useCallback<EditDetail>((id, next) => {
    setDraftDetails((value) => (value ?? ready?.details ?? []).flatMap((item) => (item.id !== id ? [item] : next ? [next(item)] : [])));
  }, [ready]);
  const addDetail = useCallback((areaId: string, taskId: string) => {
    setDraftDetails((value) => [...(value ?? ready?.details ?? []), { id: uid(), areaId, taskId, zone: "", name: "", days: {} }]);
  }, [ready]);
  const duplicate = useCallback((detail: ManpowerDetail) => {
    setDraftDetails((value) => (value ?? ready?.details ?? []).flatMap((item) => (item.id === detail.id ? [item, { ...item, id: uid(), days: { ...item.days } }] : [item])));
  }, [ready]);
  const addDetailToTask = (area: ManpowerArea, task: ManpowerTask) => {
    if (!setup) return;
    const target = ensureTask(setup, area, task);
    if (target.setup !== setup) setDraftSetup(target.setup);
    addDetail(target.areaId, target.taskId);
  };

  const saveSetup = async (next: ManpowerSetup) => {
    const clean: ManpowerSetup = { ...next, areas: next.areas.map((area) => ({ ...area, name: area.name.trim(), tasks: area.tasks.map((task) => ({ ...task, name: task.name.trim() })).filter((task) => task.name) })) };
    const kept = pruneDetails(clean, details);
    const lost = details.length - kept.length;
    if (lost && !await confirmDialog(`${lost} detail thuộc khu vực / công việc vừa xóa trong thiết lập sẽ bị xóa theo (mọi tháng). Vẫn lưu?`)) return;
    try {
      await api.saveSetup(projectId, clean);
      if (lost) await api.saveDetails(projectId, kept);
      setLoaded((value) => (value ? { ...value, setup: clean, hasSetup: true, details: lost ? kept : value.details } : value));
      setDraftSetup(null);
      if (lost) setDraftDetails(null);
      setSetupOpen(false);
      setNotice("Đã lưu thiết lập Manpower Chart.", "success"); shared?.onSaved();
    } catch (error) { setNotice(message(error, "Không lưu được thiết lập."), "error"); }
  };
  const save = async () => {
    if (!ready || !setup) return;
    if (details.length > MAX_DETAILS) { setNotice(`Tối đa ${MAX_DETAILS} detail cho một dự án.`, "error"); return; }
    setBusy("save");
    try {
      if (draftSetup) {
        const used = new Set(details.map((item) => item.taskId));
        const clean = { ...draftSetup, areas: draftSetup.areas.map((area) => ({ ...area, tasks: area.tasks.filter((task) => task.name.trim() || used.has(task.id)).map((task) => ({ ...task, name: task.name.trim() || "Công việc" })) })) };
        await api.saveSetup(projectId, clean);
        setLoaded((value) => (value ? { ...value, setup: clean, hasSetup: true } : value));
        setDraftSetup(null);
      }
      if (draftDetails) {
        const clean = draftDetails.map((item) => ({ ...item, zone: item.zone.trim(), name: item.name.trim() }));
        await api.saveDetails(projectId, clean);
        setLoaded((value) => (value ? { ...value, details: clean } : value));
        setDraftDetails(null);
      }
      if (chart && chartDirty) {
        await api.saveChart(projectId, chart);
        setLoaded((value) => (value ? { ...value, chart } : value));
        setDirty(false);
      }
      setNotice("Đã lưu Manpower Chart.", "success"); shared?.onSaved();
    } catch (error) { setNotice(message(error, "Không lưu được Manpower Chart."), "error"); } finally { setBusy(null); }
  };

  const readExcel = async (file: File) => {
    setBusy("import");
    try {
      const { parseManpowerFile } = await import("../../../modules/projects/manpowerImport");
      setImported({ parsed: await parseManpowerFile(await file.arrayBuffer()), name: file.name });
      setSetupOpen(false);
    } catch (error) { setNotice(message(error, "Không đọc được file Excel."), "error"); } finally { setBusy(null); }
  };
  const applyImport = async (mapping: DetailMapping | null) => {
    if (!imported || !setup || !ready) return;
    const { parsed } = imported;
    const { applyChartImport, applyDetailImport } = await import("../../../modules/projects/manpowerImport");
    if (parsed.kind === "details") {
      const done = applyDetailImport(parsed, mapping!, setup, details, uid);
      setDraftSetup(done.setup);
      setDraftDetails(done.details);
      const span = detailMonths(done.details);
      if (span) setRange({ from: span.from, to: monthsBetween(span.from, span.to).slice(0, MAX_MONTHS).at(-1)! });
      setView("detail");
    } else {
      const done = applyChartImport(parsed, setup, uid);
      const next = { ...done.chart, issuedOn: done.chart.issuedOn || dateIn(), rev: done.chart.rev || "00" };
      if (parsed.month !== month) {
        if (!(await leave())) return;
        pending.current = { key: `${projectId}|${parsed.month}`, setup: done.setup, chart: next };
        if (!(await setMonth(parsed.month))) { pending.current = null; return; }
        clearDrafts();
      } else { setDraftSetup(done.setup); change({ ...next, holidays: chart?.holidays }); }
      setView("month");
    }
    setImported(null);
    setNotice("Đã đưa dữ liệu Excel vào bảng. Kiểm tra rồi bấm Lưu.", "info");
  };
  const exportFile = async (format: "xlsx" | "pdf") => {
    if (!setup) return;
    setBusy(format);
    try {
      let bytes: Uint8Array;
      let name: string;
      if (view === "detail") {
        const { buildDetailWorkbook } = await import("../../../modules/projects/manpowerDetailWorkbook");
        bytes = await buildDetailWorkbook({ setup, details, from: span.from, to: span.to });
        name = `${project?.code ?? ""} - Month Schedule & Manpower (${span.from} - ${span.to})`;
      } else {
        if (!chart) return;
        const { buildManpowerWorkbook } = await import("../../../modules/projects/manpowerWorkbook");
        bytes = await buildManpowerWorkbook({ setup, chart: applyDetails(chart, setup, details), actual: ready?.actual ?? {} });
        name = `${chart.month.replace("-", "")} - ${project?.code ?? ""} - Manpower Chart (T${Number(chart.month.slice(5, 7))})`;
      }
      name = name.replace(/[\\/:*?"<>|]/g, "-");
      if (format === "xlsx") downloadBytes(bytes, `${name}.xlsx`, XLSX);
      else {
        const { convertXlsxToPdf } = await import("../profileExport");
        downloadBytes(await convertXlsxToPdf(bytes), `${name}.pdf`, "application/pdf");
      }
    } catch (error) { setNotice(message(error, "Không xuất được file."), "error"); } finally { setBusy(null); }
  };
  const copyPrevious = async () => {
    if (!ready?.previous) return;
    if (chart?.areas.length && !await confirmDialog(`Thay bảng tháng ${monthLabel(month)} bằng khu vực và công việc của tháng ${monthLabel(ready.previous.month)}?`)) return;
    change({ ...chartFromPrevious(month, ready.previous, dateIn()), holidays: chart?.holidays ?? [] });
    setNotice(`Đã chép tháng ${monthLabel(ready.previous.month)}; chọn lại khoảng ngày của từng công việc rồi bấm Lưu.`, "info");
  };

  const span = range ?? (() => {
    const all = detailMonths(details);
    return all ? { from: all.from, to: monthsBetween(all.from, all.to).slice(0, MAX_MONTHS).at(-1)! } : { from: month, to: month };
  })();
  const pickSpan = (part: "from" | "to", value: string) => {
    if (!/^\d{4}-\d{2}$/.test(value)) return;
    const next = part === "from" ? { from: value, to: span.to < value ? value : span.to } : { from: span.from > value ? value : span.from, to: value };
    if (monthsBetween(next.from, next.to).length > MAX_MONTHS) { setNotice(`Xem tối đa ${MAX_MONTHS} tháng một lần.`, "info"); return; }
    setRange(next);
  };

  if (projects === null) return <SkeletonTable rows={4} />;
  if (!projects.length) return <p className="muted">Chưa có dự án nào bạn xem được.</p>;
  const missing = chart && setup ? missingAreas(setup, chart.areas) : [];
  const warnings = chart && setup && canEdit ? chartWarnings(applyDetails(chart, setup, details)) : [];
  const canExport = view === "detail" ? details.length > 0 : Boolean(chart?.areas.length);
  return (
    <>
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Manpower Chart</h2>
          <div className="button-row">
            {canEdit && <button type="button" className="button" aria-expanded={setupOpen} onClick={() => setSetupOpen((value) => !value)}><Settings2 size={15} aria-hidden="true" /> Thiết lập khu vực</button>}
            {canEdit && <label className="button mp-file" aria-disabled={busy !== null}><FileUp size={15} aria-hidden="true" /> {busy === "import" ? "Đang đọc…" : "Nhập Excel"}<input type="file" accept=".xlsx" disabled={busy !== null} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void readExcel(file); }} /></label>}
            {canEdit && view === "month" && ready?.previous && <button type="button" className="button" onClick={copyPrevious}><Copy size={15} aria-hidden="true" /> Chép từ tháng trước ({monthLabel(ready.previous.month)})</button>}
            <button type="button" className="button" disabled={!canExport || busy !== null} onClick={() => void exportFile("xlsx")}><FileSpreadsheet size={15} aria-hidden="true" /> {busy === "xlsx" ? "Đang xuất…" : "Excel"}</button>
            <button type="button" className="button" disabled={!canExport || busy !== null} onClick={() => void exportFile("pdf")}><FileText size={15} aria-hidden="true" /> {busy === "pdf" ? "Đang xuất…" : "PDF"}</button>
            {canEdit && <button type="button" className="button primary" disabled={!dirty || busy !== null} onClick={() => void save()}><Save size={15} aria-hidden="true" /> {busy === "save" ? "Đang lưu…" : "Lưu"}</button>}
          </div>
        </div>
        <div className="pj-toolbar">
          {!shared && <select aria-label="Dự án" value={projectId} onChange={(event) => pickProject(event.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.code} {item.name}</option>)}</select>}
          <span className="mp-month" role="group" aria-label="Chế độ xem">
            <button type="button" className={`button${view === "month" ? " primary" : ""}`} aria-pressed={view === "month"} onClick={() => setView("month")}>Theo tháng</button>
            <button type="button" className={`button${view === "detail" ? " primary" : ""}`} aria-pressed={view === "detail"} onClick={() => setView("detail")}>Chi tiết</button>
          </span>
          {view === "detail" ? <>
            <label className="mp-inline">Từ tháng <input type="month" value={span.from} onChange={(event) => pickSpan("from", event.target.value)} /></label>
            <label className="mp-inline">đến <input type="month" value={span.to} onChange={(event) => pickSpan("to", event.target.value)} /></label>
          </> : shared ? <span className="mp-month" role="group" aria-label="Tháng của bảng">
            {shared.months.map((value) => <button key={value} type="button" className={`button${value === month ? " primary" : ""}`} aria-pressed={value === month} onClick={() => pickMonth(value)}>Tháng {monthLabel(value)}</button>)}
          </span> : <span className="mp-month">
            <button type="button" className="button" aria-label="Tháng trước" onClick={() => pickMonth(addMonths(`${month}-01`, -1).slice(0, 7))}><ChevronLeft size={15} aria-hidden="true" /></button>
            <input type="month" aria-label="Tháng" value={month} onChange={(event) => pickMonth(event.target.value)} />
            <button type="button" className="button" aria-label="Tháng sau" onClick={() => pickMonth(addMonths(`${month}-01`, 1).slice(0, 7))}><ChevronRight size={15} aria-hidden="true" /></button>
          </span>}
          {view === "month" && chart && ready && <>
            <label className="mp-inline">Ngày lập <input type="date" value={chart.issuedOn} readOnly={!canEdit} onChange={(event) => change({ ...chart, issuedOn: event.target.value })} /></label>
            <label className="mp-inline">Rev. <input className="mp-rev" value={chart.rev} maxLength={20} readOnly={!canEdit} onChange={(event) => change({ ...chart, rev: event.target.value })} /></label>
          </>}
          {dirty && <span className="pill warn">Chưa lưu</span>}
          {ready && !canEdit && <span className="pill">Chỉ xem</span>}
        </div>
      </section>
      {setupOpen && setup && <SetupPanel key={projectId} setup={setup} onSave={saveSetup} onClose={() => setSetupOpen(false)} />}
      {imported && setup && ready && <ManpowerImport key={imported.name} parsed={imported.parsed} fileName={imported.name} setup={setup} details={details} onApply={(mapping) => void applyImport(mapping)} onClose={() => setImported(null)} />}
      {!setupOpen && !imported && <section className="panel pj-section">
        {!ready || !setup ? <SkeletonTable rows={6} />
          : view === "detail" ? (setup.areas.length
            ? <DetailView setup={setup} details={details} from={span.from} to={span.to} canEdit={canEdit} edit={editDetail} onAdd={addDetail} onCopy={duplicate} onSetup={setDraftSetup} onCopied={(next, list, count) => { setDraftSetup(next); setDraftDetails(list); setNotice(`Đã chép ${count} detail. Kiểm tra rồi bấm Lưu.`, "info"); }} />
            : <div className="mp-empty"><p>Chưa có khu vực.</p>{canEdit && <button type="button" className="button primary" onClick={() => setSetupOpen(true)}><Settings2 size={15} aria-hidden="true" /> Thiết lập khu vực trước</button>}</div>
          ) : !chart ? (
            <div className="mp-empty">
              <p>Chưa có Manpower Chart tháng <b>{monthLabel(month)}</b>.</p>
              {canEdit && (setup.areas.length
                ? <button type="button" className="button primary" onClick={() => change(chartFromSetup(month, setup, dateIn()))}><Plus size={15} aria-hidden="true" /> Lập bảng từ {setup.areas.length} khu vực đã thiết lập</button>
                : <button type="button" className="button primary" onClick={() => setSetupOpen(true)}><Settings2 size={15} aria-hidden="true" /> Thiết lập khu vực trước</button>)}
            </div>
          ) : (
            <>
              <ChartGrid key={key} chart={chart} setup={setup} details={details} actual={ready.actual} canEdit={canEdit} onChange={change} editDetail={editDetail} onAddDetail={addDetailToTask} onCopyDetail={duplicate} />
              {canEdit && <div className="button-row">
                {missing.map((area) => <button key={area.id} type="button" className="button" onClick={() => change({ ...chart, areas: [...chart.areas, areaFromSetup(area)] })}><Plus size={15} aria-hidden="true" /> {area.name}</button>)}
                <button type="button" className="button" onClick={() => change({ ...chart, areas: [...chart.areas, newArea(uid())] })}><Plus size={15} aria-hidden="true" /> Khu vực khác</button>
              </div>}
              {warnings.length > 0 && <p className="warn-text">{warnings.join(" · ")}</p>}
            </>
          )}
      </section>}
    </>
  );
}
