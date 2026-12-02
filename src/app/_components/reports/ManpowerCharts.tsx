"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, Copy, FileSpreadsheet, FileText, Plus, Save, Settings2, Trash2, X } from "lucide-react";
import { addMonths } from "../../../lib/dates";
import {
  DEFAULT_SUBCONTRACTOR, chartFromPrevious, chartFromSetup, chartWarnings, countOn, missingAreas, monthDays, newArea, planTotal, roman, taskCovers, taskPrefix, wholeNumber, withDay, withRange,
  type ManpowerArea, type ManpowerChart, type ManpowerSetup, type ManpowerTask,
} from "../../../modules/projects/manpowerChart";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import { downloadBytes } from "../purchases/FormExport";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import * as api from "./manpowerApi";
import "./manpower.css";

const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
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

type Loaded = { key: string; setup: ManpowerSetup; hasSetup: boolean; chart: ManpowerChart | null; previous: ManpowerChart | null; actual: Record<number, number>; canEdit: boolean };

/** Thiết lập dùng lại mỗi tháng: tiêu đề và danh sách khu vực. */
function SetupPanel(props: { setup: ManpowerSetup; onSave: (setup: ManpowerSetup) => Promise<void>; onClose: () => void }) {
  const [draft, setDraft] = useState(props.setup);
  const [busy, setBusy] = useState(false);
  const setArea = (id: string, patch: Partial<{ name: string; count: number }>) => setDraft((value) => ({ ...value, areas: value.areas.map((area) => (area.id === id ? { ...area, ...patch } : area)) }));
  const named = draft.areas.every((area) => area.name.trim());
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>Thiết lập dùng lại mỗi tháng</h2><button type="button" className="button" aria-label="Đóng thiết lập" onClick={props.onClose}><X size={15} aria-hidden="true" /></button></div>
      <div className="mp-head">
        {([["mainContractor", "Main Contractor"], ["projectTitle", "Project Title"], ["workItem", "Work Item"], ["subcontractor", "Subcontractor"]] as const).map(([key, label]) => (
          <label key={key} className="field"><span>{label}</span><input value={draft[key]} maxLength={200} onChange={(event) => setDraft({ ...draft, [key]: event.target.value })} /></label>
        ))}
      </div>
      <h3 className="mp-h3">Khu vực</h3>
      {!draft.areas.length && <p className="muted">Chưa có khu vực. Bấm “Thêm khu vực”.</p>}
      {draft.areas.map((area, index) => (
        <div key={area.id} className="mp-setup-row">
          <b>{roman(index + 1)}</b>
          <input aria-label={`Tên khu vực ${index + 1}`} placeholder="Vd: Khu vực ngoài nhà xưởng" value={area.name} maxLength={200} onChange={(event) => setArea(area.id, { name: event.target.value })} />
          <label>Số người <input type="number" min={0} inputMode="numeric" value={area.count || ""} placeholder="0" onChange={(event) => setArea(area.id, { count: wholeNumber(event.target.value) })} /></label>
          <span className="mp-actions">
            <button type="button" aria-label="Đưa lên" disabled={index === 0} onClick={() => setDraft({ ...draft, areas: move(draft.areas, index, -1) })}><ArrowUp size={14} aria-hidden="true" /></button>
            <button type="button" aria-label="Đưa xuống" disabled={index === draft.areas.length - 1} onClick={() => setDraft({ ...draft, areas: move(draft.areas, index, 1) })}><ArrowDown size={14} aria-hidden="true" /></button>
            <button type="button" aria-label={`Xóa khu vực ${area.name}`} onClick={() => setDraft({ ...draft, areas: draft.areas.filter((item) => item.id !== area.id) })}><Trash2 size={14} aria-hidden="true" /></button>
          </span>
        </div>
      ))}
      <div className="button-row">
        <button type="button" className="button" onClick={() => setDraft({ ...draft, areas: [...draft.areas, { id: uid(), name: "", count: 0 }] })}><Plus size={15} aria-hidden="true" /> Thêm khu vực</button>
        <button type="button" className="button primary" disabled={busy || !named} onClick={() => { setBusy(true); void props.onSave(draft).finally(() => setBusy(false)); }}><Save size={15} aria-hidden="true" /> {busy ? "Đang lưu…" : "Lưu thiết lập"}</button>
        {!named && <small className="muted">Điền tên cho mọi khu vực trước khi lưu.</small>}
      </div>
      <p className="muted">Sửa ở đây không đổi các bảng đã lập của tháng cũ; tiêu đề in trên file lấy theo thiết lập hiện tại.</p>
    </section>
  );
}

/** Bảng của tháng: khu vực, số người từng ngày, công việc và khoảng ngày (tô màu). */
function ChartGrid(props: { chart: ManpowerChart; actual: Record<number, number>; canEdit: boolean; onChange: (chart: ManpowerChart) => void }) {
  const { chart, actual, canEdit } = props;
  const days = useMemo(() => monthDays(chart.month), [chart.month]);
  const setAreas = (areas: ManpowerArea[]) => props.onChange({ ...chart, areas });
  const setArea = (id: string, next: (area: ManpowerArea) => ManpowerArea) => setAreas(chart.areas.map((area) => (area.id === id ? next(area) : area)));
  const setTask = (areaId: string, taskId: string, next: (task: ManpowerTask) => ManpowerTask) => setArea(areaId, (area) => ({ ...area, tasks: area.tasks.map((task) => (task.id === taskId ? next(task) : task)) }));
  const top = Math.max(1, ...days.map((day) => Math.max(planTotal(chart.areas, day.day), actual[day.day] ?? 0)));
  const daySelect = (label: string, value: number | null, onPick: (day: number | null) => void) => (
    <select aria-label={label} value={value ?? ""} disabled={!canEdit} onChange={(event) => onPick(event.target.value ? Number(event.target.value) : null)}>
      <option value="">—</option>
      {days.map((day) => <option key={day.day} value={day.day}>{day.day}</option>)}
    </select>
  );
  return (
    <div className="table-scroll mp-scroll"><table className="mp-grid">
      <thead><tr>
        <th className="mp-no">STT</th><th className="mp-name">Khu vực / Công việc</th>
        {days.map((day) => <th key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}`} title={day.sunday ? "Chủ nhật" : undefined}>{day.day}<small>{day.sunday ? "CN" : ""}</small></th>)}
      </tr></thead>
      {chart.areas.map((area, index) => (
        <tbody key={area.id}>
          <tr className="mp-area">
            <td className="mp-no">{roman(index + 1)}</td>
            <td className="mp-name"><div className="mp-cell">
              <input className="mp-text" aria-label={`Tên khu vực ${roman(index + 1)}`} value={area.name} maxLength={200} readOnly={!canEdit} onChange={(event) => setArea(area.id, (item) => ({ ...item, name: event.target.value }))} />
              <label className="mp-count" title="Nhập một lần, điền cho cả hàng">Số người <input type="number" min={0} inputMode="numeric" value={area.count || ""} placeholder="0" readOnly={!canEdit} onChange={(event) => { const count = wholeNumber(event.target.value); setArea(area.id, (item) => ({ ...item, count, days: {} })); }} /></label>
              {canEdit && <span className="mp-actions">
                <button type="button" title="Thêm công việc" aria-label={`Thêm công việc cho ${area.name}`} onClick={() => setArea(area.id, (item) => ({ ...item, tasks: [...item.tasks, { id: uid(), name: "", from: null, to: null }] }))}><Plus size={14} aria-hidden="true" /></button>
                <button type="button" aria-label="Đưa khu vực lên" disabled={index === 0} onClick={() => setAreas(move(chart.areas, index, -1))}><ArrowUp size={14} aria-hidden="true" /></button>
                <button type="button" aria-label="Đưa khu vực xuống" disabled={index === chart.areas.length - 1} onClick={() => setAreas(move(chart.areas, index, 1))}><ArrowDown size={14} aria-hidden="true" /></button>
                <button type="button" aria-label={`Bỏ khu vực ${area.name}`} onClick={() => { if (!area.tasks.length || window.confirm(`Bỏ khu vực “${area.name}” và ${area.tasks.length} công việc khỏi bảng tháng này?`)) setAreas(chart.areas.filter((item) => item.id !== area.id)); }}><Trash2 size={14} aria-hidden="true" /></button>
              </span>}
            </div></td>
            {days.map((day) => {
              const own = area.days[String(day.day)] !== undefined;
              return <td key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}${own ? " is-own" : ""}`}>
                <input type="number" min={0} inputMode="numeric" aria-label={`${area.name}, ngày ${day.day}`} title={own ? "Số người riêng của ngày này" : undefined} value={countOn(area, day.day)} readOnly={!canEdit} onFocus={(event) => event.target.select()} onChange={(event) => { const count = wholeNumber(event.target.value); setArea(area.id, (item) => withDay(item, day.day, count)); }} />
              </td>;
            })}
          </tr>
          {area.tasks.map((task, taskIndex) => (
            <tr key={task.id} className="mp-task">
              <td className="mp-no">{taskIndex + 1}</td>
              <td className="mp-name"><div className="mp-cell">
                <span className="mp-prefix">{taskPrefix(taskIndex, area.tasks.length)}</span>
                <input className="mp-text" aria-label={`Tên công việc ${taskIndex + 1} của ${area.name}`} placeholder="Nhập công việc" title={task.name || undefined} value={task.name} maxLength={300} readOnly={!canEdit} onChange={(event) => setTask(area.id, task.id, (item) => ({ ...item, name: event.target.value }))} />
                <span className="mp-range">từ {daySelect("Từ ngày", task.from, (day) => setTask(area.id, task.id, (item) => withRange(item, "from", day)))} đến {daySelect("Đến ngày", task.to, (day) => setTask(area.id, task.id, (item) => withRange(item, "to", day)))}</span>
                {canEdit && <span className="mp-actions">
                  <button type="button" title="Làm cả tháng" aria-label="Chọn cả tháng" onClick={() => setTask(area.id, task.id, (item) => ({ ...item, from: 1, to: days.length }))}>1–{days.length}</button>
                  <button type="button" aria-label="Đưa công việc lên" disabled={taskIndex === 0} onClick={() => setArea(area.id, (item) => ({ ...item, tasks: move(item.tasks, taskIndex, -1) }))}><ArrowUp size={14} aria-hidden="true" /></button>
                  <button type="button" aria-label="Xóa công việc" onClick={() => setArea(area.id, (item) => ({ ...item, tasks: item.tasks.filter((other) => other.id !== task.id) }))}><Trash2 size={14} aria-hidden="true" /></button>
                </span>}
              </div></td>
              {days.map((day) => <td key={day.day} className={`mp-day${taskCovers(task, day.day) ? " is-on" : day.sunday ? " is-sunday" : ""}`} aria-label={taskCovers(task, day.day) ? `Ngày ${day.day}: có làm` : undefined} />)}
            </tr>
          ))}
        </tbody>
      ))}
      <tfoot>
        <tr><td className="mp-no">A</td><td className="mp-name">TOTAL WORKER DAYS PLAN <small className="muted">(kế hoạch)</small></td>{days.map((day) => <td key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}`}>{planTotal(chart.areas, day.day)}</td>)}</tr>
        <tr className="mp-actual"><td className="mp-no">B</td><td className="mp-name">TOTAL WORKER DAYS ACTUAL <small>(theo Báo cáo ngày)</small></td>{days.map((day) => <td key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}`}>{actual[day.day] ?? ""}</td>)}</tr>
        <tr className="mp-bars"><td className="mp-no">C</td><td className="mp-name">MANPOWER CHART <small className="muted">(xanh: kế hoạch, đỏ: thực tế)</small></td>{days.map((day) => (
          <td key={day.day} className="mp-day"><span className="mp-bar-box">
            <i className="plan" style={{ height: `${(planTotal(chart.areas, day.day) / top) * 100}%` }} />
            {actual[day.day] !== undefined && <i className="actual" style={{ height: `${(actual[day.day]! / top) * 100}%` }} />}
          </span></td>
        ))}</tr>
      </tfoot>
    </table></div>
  );
}

/** MANPOWER CHART hằng tháng của từng dự án. */
export function ManpowerCharts(props: { projectStore: ProjectStore; setNotice: Notify }) {
  const { projectStore, setNotice } = props;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [month, setMonth] = useState(() => dateIn().slice(0, 7));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [chart, setChart] = useState<ManpowerChart | null>(null);
  const [dirty, setDirty] = useState(false);
  const [setupOpen, setSetupOpen] = useState(false);
  const [busy, setBusy] = useState<"save" | "xlsx" | "pdf" | null>(null);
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
      const [setup, saved, previous, actual, canEdit] = await Promise.all([api.getSetup(id), api.getChart(id, value), api.previousChart(id, value), api.actualByDay(id, value), api.canEdit(id)]);
      if (wanted.current !== now) return;
      setLoaded({ key: now, setup: setup ?? { mainContractor: "", projectTitle: "", workItem: "", subcontractor: DEFAULT_SUBCONTRACTOR, areas: [] }, hasSetup: setup !== null, chart: saved, previous, actual, canEdit });
      setChart(saved);
      setDirty(false);
    } catch (error) {
      if (wanted.current === now) setNotice(message(error, "Không tải được Manpower Chart."), "error");
    }
  }, [setNotice]);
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

  const leave = () => !dirty || window.confirm("Bảng đang sửa chưa lưu. Bỏ các thay đổi?");
  const pickProject = (id: string) => { if (!leave()) return; setDirty(false); setSetupOpen(false); setProjectId(id); try { window.localStorage.setItem(LAST_PROJECT, id); } catch { /* bỏ qua */ } };
  const pickMonth = (value: string) => { if (!/^\d{4}-\d{2}$/.test(value) || !leave()) return; setDirty(false); setMonth(value); };
  const change = (next: ManpowerChart) => { setChart(next); setDirty(true); };
  const ready = loaded?.key === key ? loaded : null;
  const canEdit = ready?.canEdit ?? false;
  const setup = ready ? (ready.hasSetup ? ready.setup : emptySetup(project)) : null;

  const saveSetup = async (next: ManpowerSetup) => {
    try {
      const areas = next.areas.map((area) => ({ ...area, name: area.name.trim() }));
      await api.saveSetup(projectId, { ...next, areas });
      setLoaded((value) => (value ? { ...value, setup: { ...next, areas }, hasSetup: true } : value));
      setSetupOpen(false);
      setNotice("Đã lưu thiết lập Manpower Chart.", "success");
    } catch (error) { setNotice(message(error, "Không lưu được thiết lập."), "error"); }
  };
  const save = async () => {
    if (!chart) return;
    setBusy("save");
    try {
      await api.saveChart(projectId, chart);
      setLoaded((value) => (value ? { ...value, chart } : value));
      setDirty(false);
      setNotice(`Đã lưu Manpower Chart tháng ${monthLabel(chart.month)}.`, "success");
    } catch (error) { setNotice(message(error, "Không lưu được Manpower Chart."), "error"); } finally { setBusy(null); }
  };
  const exportFile = async (format: "xlsx" | "pdf") => {
    if (!chart || !setup) return;
    setBusy(format);
    try {
      const { buildManpowerWorkbook } = await import("../../../modules/projects/manpowerWorkbook");
      const bytes = await buildManpowerWorkbook({ setup, chart, actual: ready?.actual ?? {} });
      const name = `${chart.month.replace("-", "")} - ${project?.code ?? ""} - Manpower Chart (T${Number(chart.month.slice(5, 7))})`.replace(/[\\/:*?"<>|]/g, "-");
      if (format === "xlsx") downloadBytes(bytes, `${name}.xlsx`, XLSX);
      else {
        const { convertXlsxToPdf } = await import("../profileExport");
        downloadBytes(await convertXlsxToPdf(bytes), `${name}.pdf`, "application/pdf");
      }
    } catch (error) { setNotice(message(error, "Không xuất được file."), "error"); } finally { setBusy(null); }
  };
  const copyPrevious = () => {
    if (!ready?.previous) return;
    if (chart?.areas.length && !window.confirm(`Thay bảng tháng ${monthLabel(month)} bằng khu vực và công việc của tháng ${monthLabel(ready.previous.month)}?`)) return;
    change(chartFromPrevious(month, ready.previous, dateIn()));
    setNotice(`Đã chép tháng ${monthLabel(ready.previous.month)}; chọn lại khoảng ngày của từng công việc rồi bấm Lưu.`, "info");
  };

  if (projects === null) return <SkeletonTable rows={4} />;
  if (!projects.length) return <p className="muted">Chưa có dự án nào bạn xem được.</p>;
  const missing = chart && setup ? missingAreas(setup, chart.areas) : [];
  const warnings = chart && canEdit ? chartWarnings(chart) : [];
  return (
    <>
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Manpower Chart</h2>
          <div className="button-row">
            {canEdit && <button type="button" className="button" aria-expanded={setupOpen} onClick={() => setSetupOpen((value) => !value)}><Settings2 size={15} aria-hidden="true" /> Thiết lập khu vực</button>}
            {canEdit && ready?.previous && <button type="button" className="button" onClick={copyPrevious}><Copy size={15} aria-hidden="true" /> Chép từ tháng trước ({monthLabel(ready.previous.month)})</button>}
            <button type="button" className="button" disabled={!chart?.areas.length || busy !== null} onClick={() => void exportFile("xlsx")}><FileSpreadsheet size={15} aria-hidden="true" /> {busy === "xlsx" ? "Đang xuất…" : "Excel"}</button>
            <button type="button" className="button" disabled={!chart?.areas.length || busy !== null} onClick={() => void exportFile("pdf")}><FileText size={15} aria-hidden="true" /> {busy === "pdf" ? "Đang xuất…" : "PDF"}</button>
            {canEdit && <button type="button" className="button primary" disabled={!dirty || busy !== null} onClick={() => void save()}><Save size={15} aria-hidden="true" /> {busy === "save" ? "Đang lưu…" : "Lưu"}</button>}
          </div>
        </div>
        <div className="pj-toolbar">
          <select aria-label="Dự án" value={projectId} onChange={(event) => pickProject(event.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.code} {item.name}</option>)}</select>
          <span className="mp-month">
            <button type="button" className="button" aria-label="Tháng trước" onClick={() => pickMonth(addMonths(`${month}-01`, -1).slice(0, 7))}><ChevronLeft size={15} aria-hidden="true" /></button>
            <input type="month" aria-label="Tháng" value={month} onChange={(event) => pickMonth(event.target.value)} />
            <button type="button" className="button" aria-label="Tháng sau" onClick={() => pickMonth(addMonths(`${month}-01`, 1).slice(0, 7))}><ChevronRight size={15} aria-hidden="true" /></button>
          </span>
          {chart && ready && <>
            <label className="mp-inline">Ngày lập <input type="date" value={chart.issuedOn} readOnly={!canEdit} onChange={(event) => change({ ...chart, issuedOn: event.target.value })} /></label>
            <label className="mp-inline">Rev. <input className="mp-rev" value={chart.rev} maxLength={20} readOnly={!canEdit} onChange={(event) => change({ ...chart, rev: event.target.value })} /></label>
          </>}
          {dirty && <span className="pill warn">Chưa lưu</span>}
          {ready && !canEdit && <span className="pill">Chỉ xem</span>}
        </div>
      </section>
      {setupOpen && setup && <SetupPanel key={projectId} setup={setup} onSave={saveSetup} onClose={() => setSetupOpen(false)} />}
      <section className="panel pj-section">
        {!ready || !setup ? <SkeletonTable rows={6} />
          : !chart ? (
            <div className="mp-empty">
              <p>Chưa có Manpower Chart tháng <b>{monthLabel(month)}</b>.</p>
              {canEdit && (setup.areas.length
                ? <button type="button" className="button primary" onClick={() => change(chartFromSetup(month, setup, dateIn()))}><Plus size={15} aria-hidden="true" /> Lập bảng từ {setup.areas.length} khu vực đã thiết lập</button>
                : <button type="button" className="button primary" onClick={() => setSetupOpen(true)}><Settings2 size={15} aria-hidden="true" /> Thiết lập khu vực trước</button>)}
            </div>
          ) : (
            <>
              <ChartGrid chart={chart} actual={ready.actual} canEdit={canEdit} onChange={change} />
              {canEdit && <div className="button-row">
                {missing.map((area) => <button key={area.id} type="button" className="button" onClick={() => change({ ...chart, areas: [...chart.areas, newArea(area.id, area.name, area.count)] })}><Plus size={15} aria-hidden="true" /> {area.name}</button>)}
                <button type="button" className="button" onClick={() => change({ ...chart, areas: [...chart.areas, newArea(uid())] })}><Plus size={15} aria-hidden="true" /> Khu vực khác</button>
              </div>}
              {warnings.length > 0 && <p className="warn-text">{warnings.join(" · ")}</p>}
            </>
          )}
      </section>
    </>
  );
}
