"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Copy, ImagePlus, Plus, Presentation, Save, Trash2, Wand2, X } from "lucide-react";
import { addMonths } from "../../../lib/dates";
import { applyDetails, type ManpowerDetail } from "../../../modules/projects/manpowerDetail";
import { monthDays, type ManpowerChart, type ManpowerSetup } from "../../../modules/projects/manpowerChart";
import {
  BATTERY_TARGET, EQUIPMENT_LABEL, MAX_PHOTOS, batteryRatio, emptyReport, equipmentOn, monthNo, newToolsIn, percentText,
  planFromManpower, previousMonth, progressFromManpower, reportFromPrevious, reportWarnings, rowRatio,
  type EquipmentKind, type EquipmentRow, type MonthlyProfile, type MonthlyReport,
} from "../../../modules/projects/monthlyReport";
import type { Inspection } from "../../../modules/inspections/types";
import type { OrgChart } from "../../../modules/projects/orgChart";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import { ITEM_KEYS, type ToolCheck } from "../../../modules/projects/toolCheck";
import { orgChartPdfBytes, signatureOf } from "../projects/OrgChartTab";
import type { EmployeeSource } from "../projects/projectShared";
import { downloadBytes } from "../purchases/FormExport";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import { listInspections } from "./inspectionApi";
import * as mp from "./manpowerApi";
import * as api from "./monthlyReportApi";
import "./manpower.css";
import "./monthly.css";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const LAST_PROJECT = "tnm:monthly-report-project";
const uid = () => crypto.randomUUID();
const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
const thisMonth = () => today().slice(0, 7);
const label = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);
const whole = (value: string) => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0; };

type Loaded = {
  key: string; canEdit: boolean; profileSaved: boolean; saved: boolean; previous: MonthlyReport | null;
  manpower: ManpowerChart | null; manpowerPrev: ManpowerChart | null; actual: Record<number, number>;
  orgChart: OrgChart | null; toolChecks: ToolCheck[]; inspections: Inspection[]; pmName: string;
};

/** Ảnh của một mục: xem nhỏ, thêm (tối đa MAX_PHOTOS), xóa. */
function Photos(props: { paths: readonly string[]; urls: Record<string, string>; canEdit: boolean; max?: number; upload: (files: File[]) => Promise<string[]>; onChange: (paths: string[]) => void; label: string }) {
  const max = props.max ?? MAX_PHOTOS;
  const [busy, setBusy] = useState(false);
  return (
    <div className="mr-photos">
      {props.paths.map((path) => (
        <figure key={path} className="mr-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {props.urls[path] ? <img src={props.urls[path]} alt={props.label} /> : <span className="muted">Đang tải…</span>}
          {props.canEdit && <button type="button" aria-label={`Bỏ ảnh của ${props.label}`} onClick={() => props.onChange(props.paths.filter((item) => item !== path))}><X size={13} aria-hidden="true" /></button>}
        </figure>
      ))}
      {props.canEdit && props.paths.length < max && (
        <label className="mr-photo mr-add" aria-disabled={busy}>
          <ImagePlus size={18} aria-hidden="true" /><span>{busy ? "Đang tải…" : "Thêm ảnh"}</span>
          <input type="file" accept="image/*" multiple={max > 1} disabled={busy} onChange={(event) => {
            const files = Array.from(event.target.files ?? []).slice(0, max - props.paths.length);
            event.target.value = "";
            if (!files.length) return;
            setBusy(true);
            void props.upload(files).then((added) => props.onChange([...props.paths, ...added])).finally(() => setBusy(false));
          }} />
        </label>
      )}
    </div>
  );
}

function Section(props: { title: string; hint?: string; children: React.ReactNode; open?: boolean }) {
  return (
    <details className="panel pj-section mr-section" open={props.open}>
      <summary><h2>{props.title}</h2>{props.hint && <small className="muted">{props.hint}</small>}</summary>
      <div className="mr-body">{props.children}</div>
    </details>
  );
}

/** Xe nâng / giàn giáo: số mặc định cả tháng, sửa riêng từng ngày. */
function EquipmentGrid(props: { month: string; rows: EquipmentRow[]; canEdit: boolean; onChange: (rows: EquipmentRow[]) => void }) {
  const days = useMemo(() => monthDays(props.month), [props.month]);
  const set = (id: string, patch: Partial<EquipmentRow>) => props.onChange(props.rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const setDay = (row: EquipmentRow, day: number, value: number) => {
    const next = { ...row.days };
    if (value === row.count) delete next[String(day)]; else next[String(day)] = value;
    set(row.id, { days: next });
  };
  return (
    <div className="mp-scroll mr-scroll">
      <table className="mp-grid mr-eq">
        <thead><tr><th className="mr-eq-name">Thiết bị</th><th>Số lượng</th>{days.map((day) => <th key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}`}>{day.day}{day.sunday && <small>CN</small>}</th>)}<th>Ghi chú</th><th /></tr></thead>
        <tbody>
          {props.rows.map((row) => (
            <tr key={row.id}>
              <td className="mr-eq-name">
                <select aria-label="Loại thiết bị" value={row.kind} disabled={!props.canEdit} onChange={(event) => { const kind = event.target.value as EquipmentKind; set(row.id, { kind, label: EQUIPMENT_LABEL[kind] }); }}>
                  {Object.entries(EQUIPMENT_LABEL).map(([key, text]) => <option key={key} value={key}>{text}</option>)}
                </select>
                {row.kind === "other" && <input aria-label="Tên thiết bị" value={row.label} maxLength={100} readOnly={!props.canEdit} onChange={(event) => set(row.id, { label: event.target.value })} />}
              </td>
              <td className="mp-day"><input type="number" min={0} aria-label={`Số ${row.label} mỗi ngày`} value={row.count || ""} placeholder="0" readOnly={!props.canEdit} onChange={(event) => set(row.id, { count: whole(event.target.value) })} /></td>
              {days.map((day) => {
                const value = equipmentOn(row, day.day);
                return <td key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}${String(day.day) in row.days ? " is-own" : ""}`}>
                  <input type="number" min={0} aria-label={`${row.label} ngày ${day.day}`} value={value || ""} readOnly={!props.canEdit} onChange={(event) => setDay(row, day.day, whole(event.target.value))} />
                </td>;
              })}
              <td><input className="mr-remark" aria-label="Ghi chú" value={row.remark} maxLength={200} readOnly={!props.canEdit} onChange={(event) => set(row.id, { remark: event.target.value })} /></td>
              <td>{props.canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${row.label}`} onClick={() => props.onChange(props.rows.filter((item) => item.id !== row.id))}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Báo cáo họp tháng: gộp Sơ đồ tổ chức, Manpower Chart, Báo cáo thiết bị, Báo cáo công trình đã có với phần nhập thêm
 * (xe nâng / giàn giáo, tỷ lệ thiết bị pin, huấn luyện, tiến độ, kế hoạch, IWP) rồi xuất PowerPoint theo mẫu gửi nhà thầu chính.
 * Tháng báo cáo M: Manpower, xe nâng, kế hoạch, IWP của tháng M; tiến độ, đo thiết bị, BGĐ kiểm tra, huấn luyện của tháng M-1.
 */
export function MonthlyReportBuilder(props: { projectStore: ProjectStore; employees: EmployeeSource; setNotice: Notify }) {
  const { projectStore, employees, setNotice } = props;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [month, setMonth] = useState(thisMonth);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [profile, setProfile] = useState<MonthlyProfile | null>(null);
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [dirty, setDirty] = useState({ profile: false, report: false });
  const [busy, setBusy] = useState<string>("");
  const [urls, setUrls] = useState<Record<string, string>>({});
  const wanted = useRef("");
  const project = projects?.find((item) => item.id === projectId);
  const key = `${projectId}|${month}`;
  const ready = loaded?.key === key ? loaded : null;
  const canEdit = Boolean(ready?.canEdit);
  const P = previousMonth(month);

  useEffect(() => {
    let active = true;
    void projectStore.listProjects().then((list) => {
      if (!active) return;
      const open = list.filter((item) => item.status !== "archived").sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.code.localeCompare(b.code));
      let last = "";
      try { last = window.localStorage.getItem(LAST_PROJECT) ?? ""; } catch { /* bỏ qua */ }
      setProjects(open);
      setProjectId(open.some((item) => item.id === last) ? last : open[0]?.id ?? "");
    }, (error: unknown) => { if (active) { setProjects([]); setNotice(message(error, "Không tải được dự án."), "error"); } });
    return () => { active = false; };
  }, [projectStore, setNotice]);

  const load = useCallback(async (target: Project, value: string) => {
    const now = `${target.id}|${value}`;
    wanted.current = now;
    const prev = previousMonth(value);
    try {
      const manpowerOf = async (m: string, setup: ManpowerSetup | null, details: ManpowerDetail[]) => {
        const chart = await mp.getChart(target.id, m);
        return chart && setup ? applyDetails(chart, setup, details) : chart;
      };
      const [setup, details] = await Promise.all([mp.getSetup(target.id), mp.getDetails(target.id)]);
      const [canEditValue, profileValue, saved, previous, manpower, manpowerPrev, actual, orgChart, checks, inspections, pm] = await Promise.all([
        api.canEdit(target.id), api.getProfile(target.id, target), api.getReport(target.id, value), api.previousReport(target.id, value),
        manpowerOf(value, setup, details), manpowerOf(prev, setup, details), mp.actualByDay(target.id, value),
        projectStore.getOrgChart(target.id).catch(() => null), api.toolChecks(target.id).catch(() => [] as ToolCheck[]),
        listInspections(target.id).catch(() => [] as Inspection[]),
        target.pmEmployeeId && employees?.get ? employees.get(target.pmEmployeeId).catch(() => null) : Promise.resolve(null),
      ]);
      if (wanted.current !== now) return;
      setLoaded({
        key: now, canEdit: canEditValue, profileSaved: profileValue.saved, saved: Boolean(saved), previous, manpower, manpowerPrev, actual, orgChart,
        toolChecks: checks, inspections: inspections.filter((item) => item.status !== "draft" && item.checkDate.slice(0, 7) === prev).sort((a, b) => a.checkDate.localeCompare(b.checkDate)),
        pmName: pm?.name ?? "",
      });
      setProfile(profileValue.profile);
      setReport(saved);
      setDirty({ profile: false, report: false });
    } catch (error) {
      if (wanted.current === now) setNotice(message(error, "Không tải được báo cáo tháng."), "error");
    }
  }, [projectStore, employees, setNotice]);
  useEffect(() => {
    if (!project) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu theo dự án và tháng đang chọn
    void load(project, month);
  }, [project, month, load]);

  const isDirty = dirty.profile || dirty.report;
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  // Link xem ảnh (ảnh báo cáo tháng) cho những ảnh chưa có link
  const paths = useMemo(() => [profile?.sitePlan ?? "", ...(report ? [...report.trainings, ...report.progress, ...report.plan].flatMap((item) => item.photos) : [])].filter(Boolean), [profile, report]);
  useEffect(() => {
    const missing = paths.filter((path) => !urls[path]);
    if (!missing.length) return;
    let active = true;
    void api.signedUrls(api.PHOTO_BUCKET, missing).then((found) => { if (active) setUrls((map) => ({ ...map, ...found })); });
    return () => { active = false; };
  }, [paths, urls]);

  const leave = () => !isDirty || window.confirm("Báo cáo đang sửa chưa lưu. Bỏ các thay đổi?");
  const pickProject = (id: string) => { if (!leave()) return; setProjectId(id); try { window.localStorage.setItem(LAST_PROJECT, id); } catch { /* bỏ qua */ } };
  const pickMonth = (value: string) => { if (!/^\d{4}-\d{2}$/.test(value) || value === month || !leave()) return; setMonth(value); };
  const editProfile = (patch: Partial<MonthlyProfile>) => { setProfile((value) => (value ? { ...value, ...patch } : value)); setDirty((value) => ({ ...value, profile: true })); };
  const edit = (patch: Partial<MonthlyReport>) => { setReport((value) => (value ? { ...value, ...patch } : value)); setDirty((value) => ({ ...value, report: true })); };
  const upload = async (files: File[]) => {
    const out: string[] = [];
    for (const file of files) {
      try { out.push(await api.uploadPhoto(projectId, file)); } catch (error) { setNotice(message(error, "Chưa tải được ảnh."), "error"); }
    }
    return out;
  };

  const start = (copy: boolean) => {
    if (!ready) return;
    const base = copy && ready.previous ? reportFromPrevious(month, ready.previous, uid) : emptyReport(month, uid);
    const next = {
      ...base,
      plan: ready.manpower ? planFromManpower(ready.manpower, uid) : [],
      progress: ready.manpowerPrev ? progressFromManpower(ready.manpowerPrev, uid) : [],
    };
    setReport(next);
    setDirty((value) => ({ ...value, report: true }));
  };

  const save = async () => {
    if (!profile || !report && !dirty.profile) return;
    setBusy("save");
    try {
      if (dirty.profile) await api.saveProfile(projectId, profile);
      if (dirty.report && report) await api.saveReport(projectId, report);
      setDirty({ profile: false, report: false });
      setLoaded((value) => (value ? { ...value, profileSaved: true, saved: value.saved || Boolean(report) } : value));
      setNotice("Đã lưu báo cáo tháng.", "success");
    } catch (error) { setNotice(message(error, "Chưa lưu được."), "error"); } finally { setBusy(""); }
  };

  const exportDeck = async () => {
    if (!ready || !profile || !report || !project) return;
    setBusy("Đang chuẩn bị…");
    try {
      const prevChecks = ready.toolChecks.filter((check) => check.date.slice(0, 7) === P);
      const toolPaths = prevChecks.flatMap((check) => check.rows.map((row) => ITEM_KEYS.map((k) => row.photos[k]).find(Boolean) ?? "")).filter(Boolean).slice(0, 8);
      const inspectionPaths = ready.inspections.flatMap((item) => item.items.flatMap((row) => [row.beforePhoto, row.afterPhoto])).filter((path): path is string => Boolean(path)).slice(0, 4);
      const items = [
        ...paths.map((path) => ({ bucket: api.PHOTO_BUCKET, path })),
        ...toolPaths.map((path) => ({ bucket: api.TOOL_BUCKET, path })),
        ...inspectionPaths.map((path) => ({ bucket: api.INSPECTION_BUCKET, path })),
      ];
      const images = await api.loadImages(items, 1400, (done, total) => setBusy(`Đang tải ảnh ${done}/${total}…`));
      setBusy("Đang vẽ sơ đồ tổ chức…");
      let orgChart = null;
      if (ready.orgChart) {
        try {
          const signature = ready.orgChart.header.stamped && ready.orgChart.header.signerName ? await signatureOf(ready.orgChart.header.signerName) : null;
          orgChart = await api.pdfToImage(await orgChartPdfBytes(ready.orgChart, signature));
        } catch { setNotice("Không vẽ được sơ đồ tổ chức; file vẫn xuất, trang sơ đồ để trống.", "info"); }
      }
      const [left, right] = await Promise.all([api.publicImage("/org-chart/taikisha.png"), api.publicImage("/org-chart/bsi.png")]);
      setBusy("Đang tạo file PowerPoint…");
      const { buildMonthlyDeck, monthlyDeckFileName } = await import("../../../modules/projects/monthlyDeck");
      const bytes = await buildMonthlyDeck({
        project: { code: project.code, name: project.name, customerName: project.customerName, pmName: ready.pmName },
        profile, report, manpower: ready.manpower ? { chart: ready.manpower, actual: ready.actual } : null, orgChart,
        toolChecks: ready.toolChecks, inspections: ready.inspections, images, logos: { left, right }, today: today(),
      });
      downloadBytes(bytes, `${monthlyDeckFileName(month, project.code, project.name)}.pptx`, PPTX);
    } catch (error) { setNotice(message(error, "Chưa xuất được PowerPoint."), "error"); } finally { setBusy(""); }
  };

  if (projects === null) return <SkeletonTable rows={4} />;
  if (!projects.length) return <p className="muted">Chưa có dự án nào bạn xem được.</p>;
  const ratio = report ? batteryRatio(report.battery) : null;
  const warnings = report && profile && canEdit ? reportWarnings(report, profile) : [];
  const prevChecks = ready ? ready.toolChecks.filter((check) => check.date.slice(0, 7) === P) : [];
  const freshTools = ready ? [...new Set([...newToolsIn(ready.toolChecks, P), ...newToolsIn(ready.toolChecks, month)])] : [];
  const mNo = monthNo(month);
  const pNo = monthNo(P);

  return (
    <>
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Báo cáo họp tháng {label(month)}</h2>
          <div className="button-row">
            {canEdit && <button type="button" className="button primary" disabled={!isDirty || Boolean(busy)} onClick={() => void save()}><Save size={15} aria-hidden="true" /> {busy === "save" ? "Đang lưu…" : "Lưu"}</button>}
            <button type="button" className="button" disabled={!report || !profile || Boolean(busy)} onClick={() => void exportDeck()}><Presentation size={15} aria-hidden="true" /> {busy && busy !== "save" ? busy : "Xuất PowerPoint"}</button>
          </div>
        </div>
        <div className="pj-toolbar">
          <select aria-label="Dự án" value={projectId} onChange={(event) => pickProject(event.target.value)}>{projects.map((item) => <option key={item.id} value={item.id}>{item.code} {item.name}</option>)}</select>
          <span className="mp-month">
            <button type="button" className="button" aria-label="Tháng trước" onClick={() => pickMonth(addMonths(`${month}-01`, -1).slice(0, 7))}><ChevronLeft size={15} aria-hidden="true" /></button>
            <input type="month" aria-label="Tháng báo cáo" value={month} onChange={(event) => pickMonth(event.target.value)} />
            <button type="button" className="button" aria-label="Tháng sau" onClick={() => pickMonth(addMonths(`${month}-01`, 1).slice(0, 7))}><ChevronRight size={15} aria-hidden="true" /></button>
          </span>
          {isDirty && <span className="pill warn">Chưa lưu</span>}
          {ready && !canEdit && <span className="pill">Chỉ xem</span>}
        </div>
        <p className="muted mr-note">Tháng báo cáo {mNo}: Manpower Chart, xe nâng / giàn giáo, kế hoạch thi công, IWP của tháng {mNo}; tiến độ, đo thiết bị điện, huấn luyện, Ban Giám đốc kiểm tra của tháng {pNo}.</p>
        {ready && <ul className="mr-status">
          <li className={ready.orgChart ? "ok" : "bad"}>{ready.orgChart ? <CheckCircle2 size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />} Sơ đồ tổ chức {ready.orgChart ? "đã lưu" : "chưa lưu (mục Sơ đồ & thành viên của dự án)"}</li>
          <li className={ready.manpower?.areas.length ? "ok" : "bad"}>{ready.manpower?.areas.length ? <CheckCircle2 size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />} Manpower Chart tháng {mNo} {ready.manpower?.areas.length ? `(${ready.manpower.areas.length} khu vực)` : "chưa lập"}</li>
          <li className={prevChecks.length ? "ok" : "bad"}>{prevChecks.length ? <CheckCircle2 size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />} Báo cáo thiết bị tháng {pNo}: {prevChecks.length ? `${prevChecks.length} lần đo, ${prevChecks.reduce((sum, check) => sum + check.rows.length, 0)} thiết bị` : "chưa có"}{freshTools.length ? ` · ${freshTools.length} thiết bị mới` : ""}</li>
          <li className={ready.inspections.length ? "ok" : "bad"}>{ready.inspections.length ? <CheckCircle2 size={14} aria-hidden="true" /> : <CircleAlert size={14} aria-hidden="true" />} Ban Giám đốc kiểm tra tháng {pNo}: {ready.inspections.length ? `${ready.inspections.length} báo cáo` : "chưa có"}</li>
        </ul>}
        {warnings.length > 0 && <ul className="mr-warnings">{warnings.map((text) => <li key={text}><CircleAlert size={13} aria-hidden="true" /> {text}</li>)}</ul>}
      </section>

      {!ready || !profile ? <section className="panel pj-section"><SkeletonTable rows={5} /></section> : <>
        <Section title="Thông tin chung của dự án" hint="Khai một lần, dùng cho mọi tháng: bìa, I. Tổng quan, thời gian công trình" open={!ready.profileSaved}>
          <div className="mr-grid">
            <label className="field"><span>Tiêu đề bìa</span><input value={profile.coverTitle} maxLength={120} readOnly={!canEdit} onChange={(event) => editProfile({ coverTitle: event.target.value })} /></label>
            <label className="field"><span>Dòng dưới tiêu đề</span><input value={profile.coverSubtitle} maxLength={120} readOnly={!canEdit} onChange={(event) => editProfile({ coverSubtitle: event.target.value })} /></label>
            <label className="field"><span>Tên viết tắt nhà thầu chính</span><input value={profile.clientShort} maxLength={30} placeholder="TVE" readOnly={!canEdit} onChange={(event) => editProfile({ clientShort: event.target.value })} /></label>
            <label className="field"><span>Công trình bắt đầu từ</span><input value={profile.startText} maxLength={30} placeholder="10/2026" readOnly={!canEdit} onChange={(event) => editProfile({ startText: event.target.value })} /></label>
            <label className="field"><span>Dự kiến kết thúc</span><input value={profile.endText} maxLength={30} placeholder="4/2027" readOnly={!canEdit} onChange={(event) => editProfile({ endText: event.target.value })} /></label>
          </div>
          <label className="field"><span>Phạm vi công việc của TNM (mỗi dòng một mục)</span>
            <textarea rows={4} value={profile.scope.join("\n")} readOnly={!canEdit} onChange={(event) => editProfile({ scope: event.target.value.split("\n").slice(0, 30) })} onBlur={() => editProfile({ scope: profile.scope.map((line) => line.trim()).filter(Boolean) })} />
          </label>
          <div className="field"><span>Ảnh mặt bằng tổng quan</span>
            <Photos label="Mặt bằng tổng quan" max={1} paths={profile.sitePlan ? [profile.sitePlan] : []} urls={urls} canEdit={canEdit} upload={upload} onChange={(list) => editProfile({ sitePlan: list[0] ?? null })} />
          </div>
        </Section>

        {!report ? (
          <section className="panel pj-section"><div className="mp-empty">
            <p>Chưa có báo cáo tháng <b>{label(month)}</b>.</p>
            {canEdit ? <div className="button-row">
              {ready.previous && <button type="button" className="button primary" onClick={() => start(true)}><Copy size={15} aria-hidden="true" /> Lập từ tháng {label(ready.previous.month)}</button>}
              <button type="button" className={`button${ready.previous ? "" : " primary"}`} onClick={() => start(false)}><Plus size={15} aria-hidden="true" /> Lập báo cáo mới</button>
            </div> : <p className="muted">Người phụ trách dự án, chỉ huy trưởng hoặc Admin lập báo cáo.</p>}
            {canEdit && <small className="muted">Kế hoạch tháng {mNo} và tiến độ tháng {pNo} được điền sẵn từ Manpower Chart (nếu có); sửa lại cho đúng rồi thêm ảnh.</small>}
          </div></section>
        ) : <>
          <Section title="IV.1–2 Xe nâng, giàn giáo" hint={`Số lượng dùng từng ngày của tháng ${mNo}`} open>
            <EquipmentGrid month={month} rows={report.equipment} canEdit={canEdit} onChange={(equipment) => edit({ equipment })} />
            {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ equipment: [...report.equipment, { id: uid(), kind: "other", label: "", count: 0, days: {}, remark: "" }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button></div>}
            <label className="field"><span>Kết quả thực hiện (để trống: tự viết theo bảng)</span><textarea rows={2} value={report.notes.equipment} readOnly={!canEdit} onChange={(event) => edit({ notes: { ...report.notes, equipment: event.target.value } })} /></label>
          </Section>

          <Section title="IV.3–4 Thiết bị mới, đo thiết bị điện" hint={`Lấy từ Báo cáo thiết bị tháng ${pNo}`}>
            <p className="muted">{freshTools.length ? `Thiết bị mới (lần đầu đo): ${freshTools.join(", ")}.` : "Không có thiết bị mới trong Báo cáo thiết bị."} {prevChecks.length ? `Tháng ${pNo}: ${prevChecks.length} lần đo (${prevChecks.map((check) => check.date.slice(8, 10) + "/" + check.date.slice(5, 7)).join(", ")}).` : ""}</p>
            <label className="field"><span>IV.3 Kết quả thực hiện (để trống: câu mẫu theo dữ liệu)</span><textarea rows={2} value={report.notes.newEquipment} readOnly={!canEdit} onChange={(event) => edit({ notes: { ...report.notes, newEquipment: event.target.value } })} /></label>
            <label className="field"><span>IV.4 Hành động tiếp theo (để trống: câu mẫu)</span><textarea rows={2} value={report.notes.measureNext} readOnly={!canEdit} onChange={(event) => edit({ notes: { ...report.notes, measureNext: event.target.value } })} /></label>
          </Section>

          <Section title={`IV.5 Thiết bị cầm tay dùng pin${ratio === null ? "" : ` · ${percentText(ratio)}`}`} hint={`Mục tiêu ≥ ${BATTERY_TARGET}%`}>
            <div className="mp-scroll"><table className="mr-table">
              <thead><tr><th>STT</th><th>Tên thiết bị</th><th>Cầm tay điện</th><th>Cầm tay pin</th><th>Tổng</th><th>Tỷ lệ pin</th><th /></tr></thead>
              <tbody>
                {report.battery.map((row, index) => {
                  const set = (patch: Partial<typeof row>) => edit({ battery: report.battery.map((item) => (item.id === row.id ? { ...item, ...patch } : item)) });
                  return <tr key={row.id}>
                    <td>{index + 1}</td>
                    <td><input aria-label="Tên thiết bị" value={row.name} maxLength={200} readOnly={!canEdit} onChange={(event) => set({ name: event.target.value })} /></td>
                    <td><input type="number" min={0} aria-label={`${row.name}: số máy điện`} value={row.electric || ""} placeholder="0" readOnly={!canEdit} onChange={(event) => set({ electric: whole(event.target.value) })} /></td>
                    <td><input type="number" min={0} aria-label={`${row.name}: số máy pin`} value={row.battery || ""} placeholder="0" readOnly={!canEdit} onChange={(event) => set({ battery: whole(event.target.value) })} /></td>
                    <td>{row.electric + row.battery}</td><td>{percentText(rowRatio(row))}</td>
                    <td>{canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${row.name}`} onClick={() => edit({ battery: report.battery.filter((item) => item.id !== row.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
                  </tr>;
                })}
              </tbody>
              <tfoot><tr><td colSpan={5}>Tổng</td><td colSpan={2}>{ratio === null ? "—" : <span className={`pill ${ratio >= BATTERY_TARGET ? "ok" : "bad"}`}>{percentText(ratio)} · {ratio >= BATTERY_TARGET ? "Đạt" : "Chưa đạt"}</span>}</td></tr></tfoot>
            </table></div>
            {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ battery: [...report.battery, { id: uid(), name: "", electric: 0, battery: 0 }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button></div>}
          </Section>

          <Section title={`IV.6 Huấn luyện tháng ${pNo}`} hint="Ngày, nội dung, số người, ảnh">
            {report.trainings.map((item) => {
              const set = (patch: Partial<typeof item>) => edit({ trainings: report.trainings.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) });
              return <div key={item.id} className="mr-item">
                <div className="mr-row">
                  <label className="field"><span>Ngày</span><input type="date" value={item.date} readOnly={!canEdit} onChange={(event) => set({ date: event.target.value })} /></label>
                  <label className="field mr-grow"><span>Nội dung</span><input value={item.topic} maxLength={500} readOnly={!canEdit} onChange={(event) => set({ topic: event.target.value })} /></label>
                  <label className="field"><span>Số người</span><input type="number" min={0} value={item.attendees || ""} readOnly={!canEdit} onChange={(event) => set({ attendees: whole(event.target.value) })} /></label>
                  {canEdit && <span className="mp-actions"><button type="button" aria-label="Xóa buổi huấn luyện" onClick={() => edit({ trainings: report.trainings.filter((row) => row.id !== item.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}
                </div>
                <Photos label={`Huấn luyện ${item.topic}`} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => set({ photos })} />
              </div>;
            })}
            {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ trainings: [...report.trainings, { id: uid(), date: `${P}-01`, topic: "", attendees: 0, photos: [] }] })}><Plus size={15} aria-hidden="true" /> Thêm buổi huấn luyện</button></div>}
          </Section>

          <Section title={`IV.7 Ban Giám đốc kiểm tra tháng ${pNo}`} hint="Lấy từ Báo cáo công trình">
            <p className="muted">{ready.inspections.length ? ready.inspections.map((item) => `${item.checkDate.slice(8, 10)}/${item.checkDate.slice(5, 7)} ${item.reporterName} (${item.items.length} vấn đề)`).join(" · ") : `Tháng ${pNo} chưa có báo cáo công trình đã gửi.`}</p>
            <label className="field"><span>Hành động tiếp theo (để trống: câu mẫu)</span><textarea rows={2} value={report.notes.inspectionNext} readOnly={!canEdit} onChange={(event) => edit({ notes: { ...report.notes, inspectionNext: event.target.value } })} /></label>
          </Section>

          <Section title={`V. Tiến độ công việc tháng ${pNo}`} hint="Mỗi khu vực một trang, kèm ảnh thực tế" open>
            {canEdit && ready.manpowerPrev?.areas.length ? <div className="button-row"><button type="button" className="button" onClick={() => { if (!report.progress.length || window.confirm("Thay danh sách tiến độ bằng Manpower Chart tháng trước?")) edit({ progress: progressFromManpower(ready.manpowerPrev!, uid) }); }}><Wand2 size={15} aria-hidden="true" /> Lấy từ Manpower Chart tháng {pNo}</button></div> : null}
            {report.progress.map((item) => {
              const set = (patch: Partial<typeof item>) => edit({ progress: report.progress.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) });
              return <div key={item.id} className="mr-item">
                <div className="mr-row">
                  <label className="field mr-grow"><span>Khu vực</span><input value={item.area} maxLength={200} readOnly={!canEdit} onChange={(event) => set({ area: event.target.value })} /></label>
                  {canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${item.area}`} onClick={() => edit({ progress: report.progress.filter((row) => row.id !== item.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}
                </div>
                <label className="field"><span>Đã làm (mỗi dòng một việc)</span><textarea rows={3} value={item.text} readOnly={!canEdit} onChange={(event) => set({ text: event.target.value })} /></label>
                <Photos label={`Tiến độ ${item.area}`} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => set({ photos })} />
              </div>;
            })}
            {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ progress: [...report.progress, { id: uid(), area: "", text: "", photos: [] }] })}><Plus size={15} aria-hidden="true" /> Thêm khu vực</button></div>}
          </Section>

          <Section title={`VI. Kế hoạch thi công tháng ${mNo}`} hint="Mỗi công việc một trang, kèm bản vẽ khu vực" open>
            {canEdit && ready.manpower?.areas.length ? <div className="button-row"><button type="button" className="button" onClick={() => { if (!report.plan.length || window.confirm("Thay kế hoạch bằng Manpower Chart tháng này? Ảnh bản vẽ đã thêm sẽ bỏ.")) edit({ plan: planFromManpower(ready.manpower!, uid) }); }}><Wand2 size={15} aria-hidden="true" /> Lấy từ Manpower Chart tháng {mNo}</button></div> : null}
            {report.plan.map((item, index) => {
              const set = (patch: Partial<typeof item>) => edit({ plan: report.plan.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) });
              return <div key={item.id} className="mr-item">
                <div className="mr-row">
                  <b className="mr-no">{index + 1}</b>
                  <label className="field mr-grow"><span>Khu vực / công việc</span><input value={item.area} maxLength={200} readOnly={!canEdit} onChange={(event) => set({ area: event.target.value })} /></label>
                  <label className="field"><span>Nhân lực</span><input type="number" min={0} value={item.workers || ""} readOnly={!canEdit} onChange={(event) => set({ workers: whole(event.target.value) })} /></label>
                  {canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${item.area}`} onClick={() => edit({ plan: report.plan.filter((row) => row.id !== item.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}
                </div>
                <label className="field"><span>Việc sẽ làm (mỗi dòng một việc)</span><textarea rows={3} value={item.text} readOnly={!canEdit} onChange={(event) => set({ text: event.target.value })} /></label>
                <Photos label={`Bản vẽ ${item.area}`} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => set({ photos })} />
              </div>;
            })}
            {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ plan: [...report.plan, { id: uid(), area: "", workers: 0, text: "", photos: [] }] })}><Plus size={15} aria-hidden="true" /> Thêm công việc</button></div>}
          </Section>

          <Section title={`VII. IWP tháng ${mNo}`}>
            <label className="mr-check"><input type="checkbox" checked={report.iwp.needed} disabled={!canEdit} onChange={(event) => edit({ iwp: { ...report.iwp, needed: event.target.checked } })} /> Tháng này có lập biện pháp IWP</label>
            <label className="field"><span>Nội dung (để trống: câu mẫu)</span><textarea rows={2} value={report.iwp.note} readOnly={!canEdit} onChange={(event) => edit({ iwp: { ...report.iwp, note: event.target.value } })} /></label>
          </Section>
        </>}
      </>}
    </>
  );
}
