"use client";
import { useMemo, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Copy, ImagePlus, Plus, Presentation, Save, ShieldCheck, Trash2, Undo2, Wand2, X } from "lucide-react";
import { addMonths } from "../../../lib/dates";
import { monthDays } from "../../../modules/projects/manpowerChart";
import {
  BATTERY_TARGET, EQUIPMENT_LABEL, MAX_PHOTOS, batteryRatio, overallRatio, equipmentOn, percentText, progressFromManpower, progressSource, monthNo, planFromManpower, projectPeriod, rowRatio,
  type EquipmentKind, type EquipmentRow, type InputPart,
} from "../../../modules/projects/monthlyReport";
import { SkeletonTable } from "../Skeleton";
import { monthLabel as label, uid, type MonthlyState, type Part } from "./useMonthlyReport";
import "./manpower.css";
import "./monthly.css";
import { confirmDialog } from "../dialogs";

const whole = (value: string) => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0; };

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

/** Các tab của trang Báo cáo hằng tháng theo thứ tự lập báo cáo họp tháng; tab cuối tổng hợp, xác nhận, xuất PowerPoint. */
/** Theo đúng thứ tự trong file PowerPoint: bìa + I. Tổng quan → III. Nhân sự → IV.1–7 → V. Tiến độ → VI–VII. Kế hoạch → xác nhận, xuất. */
export const STEPS: readonly { key: Part; label: string; sub: string }[] = [
  { key: "profile", label: "Thông tin bìa, dự án", sub: "Bìa, tổng quan · I–II" },
  { key: "manpower", label: "Manpower Chart", sub: "Nhân lực · III" },
  { key: "equipment", label: "Xe nâng, giàn giáo", sub: "Theo ngày · IV.1–2" },
  { key: "tools", label: "Báo cáo thiết bị", sub: "Đo thiết bị điện · IV.3–4" },
  { key: "battery", label: "Thiết bị pin", sub: `Tỷ lệ pin ≥ ${BATTERY_TARGET}% · IV.5` },
  { key: "training", label: "Huấn luyện", sub: "Kèm ảnh · IV.6" },
  { key: "site", label: "Báo cáo công trình", sub: "BGĐ kiểm tra · IV.7" },
  { key: "progress", label: "Tiến độ", sub: "Tháng trước · V" },
  { key: "plan", label: "Kế hoạch, IWP", sub: "Tháng này · VI–VII" },
  { key: "monthly", label: "Báo cáo tháng", sub: "Xác nhận, xuất PowerPoint" },
];

function Panel(props: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>{props.title}</h2></div>
      {props.hint && <p className="muted mr-note">{props.hint}</p>}
      <div className="mr-body">{props.children}</div>
    </section>
  );
}

/** Chọn dự án + tháng báo cáo, dùng chung cho mọi tab; nút Lưu khi đang ở tab nhập của báo cáo tháng. */
export function MonthlyPicker(props: { m: MonthlyState; showSave: boolean; /** Trong một dự án: không chọn dự án khác. */ lockProject?: boolean }) {
  const { m } = props;
  if (m.projects === null) return <SkeletonTable rows={1} />;
  if (!m.projects.length) return <p className="muted">Chưa có dự án nào bạn xem được.</p>;
  const step = (delta: number) => m.pickMonth(addMonths(`${m.month}-01`, delta).slice(0, 7));
  return (
    <div className="pj-toolbar mr-picker">
      <span className="muted">{props.lockProject ? "Tháng báo cáo" : "Báo cáo tháng của"}</span>
      {!props.lockProject && <select aria-label="Dự án" value={m.projectId} onChange={(event) => m.pickProject(event.target.value)}>{m.projects.map((item) => <option key={item.id} value={item.id}>{item.code} {item.name}</option>)}</select>}
      <span className="mp-month">
        <button type="button" className="button" aria-label="Tháng trước" onClick={() => step(-1)}><ChevronLeft size={15} aria-hidden="true" /></button>
        <input type="month" aria-label="Tháng báo cáo" value={m.month} onChange={(event) => m.pickMonth(event.target.value)} />
        <button type="button" className="button" aria-label="Tháng sau" onClick={() => step(1)}><ChevronRight size={15} aria-hidden="true" /></button>
      </span>
      {(m.isDirty || m.autoFilled) && <span className="pill warn">{m.isDirty ? "Chưa lưu" : "Tự điền từ Manpower Chart, chưa lưu"}</span>}
      {m.ready && !m.canEdit && <span className="pill">Chỉ xem</span>}
      {props.showSave && m.canEdit && <button type="button" className="button primary" disabled={(!m.isDirty && !m.autoFilled) || Boolean(m.busy)} onClick={() => void m.save()}><Save size={15} aria-hidden="true" /> {m.busy === "save" ? "Đang lưu…" : "Lưu"}</button>}
      <small className="muted mr-picker-note">Tab xanh: đã có dữ liệu cho tháng {m.mNo}. Tiến độ, đo thiết bị, huấn luyện, BGĐ kiểm tra lấy tháng {m.pNo}.</small>
    </div>
  );
}

function StartPanel(props: { m: MonthlyState }) {
  const { m } = props;
  const previous = m.ready?.previous;
  return (
    <section className="panel pj-section"><div className="mp-empty">
      <p>Chưa có báo cáo tháng <b>{label(m.month)}</b>.</p>
      {m.canEdit ? <div className="button-row">
        {previous && <button type="button" className="button primary" onClick={() => m.start(true)}><Copy size={15} aria-hidden="true" /> Lập từ tháng {label(previous.month)}</button>}
        <button type="button" className={`button${previous ? "" : " primary"}`} onClick={() => m.start(false)}><Plus size={15} aria-hidden="true" /> Lập báo cáo mới</button>
      </div> : <p className="muted">Người phụ trách dự án, chỉ huy trưởng hoặc Admin lập báo cáo.</p>}
      {m.canEdit && <small className="muted">Kế hoạch tháng {m.mNo} và tiến độ tháng {m.pNo} được điền sẵn từ Manpower Chart (nếu có); &ldquo;Lập từ tháng trước&rdquo; chép thêm danh sách xe nâng, giàn giáo, thiết bị pin.</small>}
    </div></section>
  );
}

/** Một tab nhập của báo cáo tháng. */
export function MonthlyPart(props: { m: MonthlyState; part: InputPart }) {
  const { m, part } = props;
  const { ready, profile, report, canEdit, urls, upload, edit, editProfile, mNo, pNo, P, month } = m;
  if (!ready || !profile) return <section className="panel pj-section"><SkeletonTable rows={5} /></section>;

  const period = m.project ? projectPeriod(m.project) : { start: "", end: "" };
  if (part === "profile") return (
    <Panel title="I. Thông tin chung của dự án" hint="Khai một lần, dùng cho mọi tháng: bìa, I. Tổng quan dự án. Thời gian công trình tự lấy từ ngày của dự án.">
      <div className="mrb-grid">
        <label className="field"><span>Tiêu đề bìa</span><input value={profile.coverTitle} maxLength={120} readOnly={!canEdit} onChange={(event) => editProfile({ coverTitle: event.target.value })} /></label>
        <label className="field"><span>Dòng dưới tiêu đề</span><input value={profile.coverSubtitle} maxLength={120} readOnly={!canEdit} onChange={(event) => editProfile({ coverSubtitle: event.target.value })} /></label>
        <label className="field"><span>Tên viết tắt nhà thầu chính</span><input value={profile.clientShort} maxLength={30} placeholder="TVE" readOnly={!canEdit} onChange={(event) => editProfile({ clientShort: event.target.value })} /></label>
        <div className="field"><span>Thời gian công trình (lấy từ dự án)</span>
          <p className="mr-period">{period.start || "—"} → {period.end || "—"} <small className="muted">Sửa ngày bắt đầu / kết thúc ở thông tin dự án.</small></p>
        </div>
      </div>
      <label className="field"><span>Phạm vi công việc của TNM (mỗi dòng một mục)</span>
        <textarea rows={4} value={profile.scope.join("\n")} readOnly={!canEdit} onChange={(event) => editProfile({ scope: event.target.value.split("\n").slice(0, 30) })} onBlur={() => editProfile({ scope: profile.scope.map((line) => line.trim()).filter(Boolean) })} />
      </label>
      <div className="field"><span>Ảnh mặt bằng tổng quan</span>
        <Photos label="Mặt bằng tổng quan" max={1} paths={profile.sitePlan ? [profile.sitePlan] : []} urls={urls} canEdit={canEdit} upload={upload} onChange={(list) => editProfile({ sitePlan: list[0] ?? null })} />
      </div>
    </Panel>
  );

  if (!report) return <StartPanel m={m} />;

  if (part === "equipment") return (
    <Panel title={`IV.1–2 Xe nâng, giàn giáo tháng ${mNo}`} hint="Số lượng mặc định cả tháng; sửa riêng ngày nào thì ô đó tô đậm.">
      <EquipmentGrid month={month} rows={report.equipment} canEdit={canEdit} onChange={(equipment) => edit({ equipment })} />
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ equipment: [...report.equipment, { id: uid(), kind: "other", label: "", count: 0, days: {}, remark: "" }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button></div>}
      <label className="field"><span>Kết quả thực hiện (để trống: tự viết theo bảng)</span><textarea rows={2} value={report.notes.equipment} readOnly={!canEdit} onChange={(event) => edit({ notes: { ...report.notes, equipment: event.target.value } })} /></label>
    </Panel>
  );

  if (part === "battery") {
    const ratio = overallRatio(report);
    const auto = batteryRatio(report.battery);
    const typed = (value: string) => (value === "" ? null : Math.min(100, Math.max(0, Number(value))));
    return (
      <Panel title={`IV.5 Thiết bị cầm tay dùng pin${ratio === null ? "" : ` · ${percentText(ratio)}`}`} hint={`Mục tiêu tỷ lệ máy pin ≥ ${BATTERY_TARGET}%. Cột tỷ lệ gõ tay được; để trống thì tự tính.`}>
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
                <td>{row.electric + row.battery}</td>
                <td><input type="number" min={0} max={100} step="any" inputMode="decimal" aria-label={`${row.name}: tỷ lệ pin (%)`} value={row.percent ?? ""} placeholder={percentText(rowRatio({ ...row, percent: null }))} readOnly={!canEdit} onChange={(event) => set({ percent: typed(event.target.value) })} /></td>
                <td>{canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${row.name}`} onClick={() => edit({ battery: report.battery.filter((item) => item.id !== row.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
              </tr>;
            })}
          </tbody>
          <tfoot><tr><td colSpan={5}>Tổng</td><td><input type="number" min={0} max={100} step="any" inputMode="decimal" aria-label="Tỷ lệ pin chung (%)" value={report.batteryPercent ?? ""} placeholder={percentText(auto)} readOnly={!canEdit} onChange={(event) => edit({ batteryPercent: typed(event.target.value) })} /></td><td>{ratio !== null && <span className={`pill ${ratio >= BATTERY_TARGET ? "ok" : "bad"}`}>{ratio >= BATTERY_TARGET ? "Đạt" : "Chưa đạt"}</span>}</td></tr></tfoot>
        </table></div>
        {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ battery: [...report.battery, { id: uid(), name: "", electric: 0, battery: 0, percent: null }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button></div>}
      </Panel>
    );
  }

  if (part === "training") return (
    <Panel title={`IV.6 Huấn luyện tháng ${pNo}`} hint="Mỗi buổi: ngày, nội dung, số người tham gia, ảnh.">
      {report.trainings.map((item) => {
        const set = (patch: Partial<typeof item>) => edit({ trainings: report.trainings.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) });
        return <div key={item.id} className="mrb-item">
          <div className="mrb-row">
            <label className="field"><span>Ngày</span><input type="date" value={item.date} readOnly={!canEdit} onChange={(event) => set({ date: event.target.value })} /></label>
            <label className="field mr-grow"><span>Nội dung</span><input value={item.topic} maxLength={500} readOnly={!canEdit} onChange={(event) => set({ topic: event.target.value })} /></label>
            <label className="field"><span>Số người</span><input type="number" min={0} value={item.attendees || ""} readOnly={!canEdit} onChange={(event) => set({ attendees: whole(event.target.value) })} /></label>
            {canEdit && <span className="mp-actions"><button type="button" aria-label="Xóa buổi huấn luyện" onClick={() => edit({ trainings: report.trainings.filter((row) => row.id !== item.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}
          </div>
          <Photos label={`Huấn luyện ${item.topic}`} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => set({ photos })} />
        </div>;
      })}
      {!report.trainings.length && <p className="muted">Chưa có buổi huấn luyện nào trong tháng {pNo}.</p>}
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ trainings: [...report.trainings, { id: uid(), date: `${P}-01`, topic: "", attendees: 0, photos: [] }] })}><Plus size={15} aria-hidden="true" /> Thêm buổi huấn luyện</button></div>}
    </Panel>
  );

  const source = progressSource(ready.manpowerPrev, ready.manpower);
  if (part === "progress") return (
    <Panel title={`V. Tiến độ công việc tháng ${pNo}`} hint={`Tự lấy từ Manpower Chart tháng ${pNo}; tháng đó chưa lập thì lấy tháng ${mNo}. Mỗi khu vực một trang trong file, kèm ảnh thực tế.`}>
      {canEdit && source?.areas.length ? <div className="button-row"><button type="button" className="button" onClick={async () => { if (!report.progress.length || await confirmDialog("Thay danh sách tiến độ bằng dữ liệu Manpower Chart?")) edit({ progress: progressFromManpower(source, uid) }); }}><Wand2 size={15} aria-hidden="true" /> Lấy lại từ Manpower Chart tháng {monthNo(source.month)}</button></div> : null}
      {report.progress.map((item) => {
        const set = (patch: Partial<typeof item>) => edit({ progress: report.progress.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) });
        return <div key={item.id} className="mrb-item">
          <div className="mrb-row">
            <label className="field mr-grow"><span>Khu vực</span><input value={item.area} maxLength={200} readOnly={!canEdit} onChange={(event) => set({ area: event.target.value })} /></label>
            {canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${item.area}`} onClick={() => edit({ progress: report.progress.filter((row) => row.id !== item.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}
          </div>
          <label className="field"><span>Đã làm (mỗi dòng một việc)</span><textarea rows={3} value={item.text} readOnly={!canEdit} onChange={(event) => set({ text: event.target.value })} /></label>
          <Photos label={`Tiến độ ${item.area}`} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => set({ photos })} />
        </div>;
      })}
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ progress: [...report.progress, { id: uid(), area: "", text: "", photos: [] }] })}><Plus size={15} aria-hidden="true" /> Thêm khu vực</button></div>}
    </Panel>
  );

  return (
    <>
      <Panel title={`VI. Kế hoạch thi công tháng ${mNo}`} hint="Mỗi công việc một trang trong file, kèm bản vẽ khu vực.">
        {canEdit && ready.manpower?.areas.length ? <div className="button-row"><button type="button" className="button" onClick={async () => { if (!report.plan.length || await confirmDialog("Thay kế hoạch bằng Manpower Chart tháng này? Ảnh bản vẽ đã thêm sẽ bỏ.")) edit({ plan: planFromManpower(ready.manpower!, uid) }); }}><Wand2 size={15} aria-hidden="true" /> Lấy lại từ Manpower Chart tháng {mNo}</button></div> : null}
        {report.plan.map((item, index) => {
          const set = (patch: Partial<typeof item>) => edit({ plan: report.plan.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) });
          return <div key={item.id} className="mrb-item">
            <div className="mrb-row">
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
      </Panel>
      <Panel title={`VII. IWP tháng ${mNo}`}>
        <label className="mr-check"><input type="checkbox" checked={report.iwp.needed} disabled={!canEdit} onChange={(event) => edit({ iwp: { ...report.iwp, needed: event.target.checked } })} /> Tháng này có lập biện pháp IWP</label>
        <label className="field"><span>Nội dung (để trống: câu mẫu)</span><textarea rows={2} value={report.iwp.note} readOnly={!canEdit} onChange={(event) => edit({ iwp: { ...report.iwp, note: event.target.value } })} /></label>
      </Panel>
    </>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Tab cuối: tổng hợp các mục (đủ / thiếu, bấm để mở tab), câu kết luận, xác nhận và xuất PowerPoint. */
export function MonthlySummary(props: { m: MonthlyState; viewerName: string; go: (part: Part) => void }) {
  const { m, go } = props;
  const { ready, profile, report, done, canEdit, mNo, pNo, busy } = m;
  if (!ready || !profile || !done) return <section className="panel pj-section"><SkeletonTable rows={6} /></section>;
  const ratio = report ? overallRatio(report) : null;
  const rows: { section: string; part: Part | null; ok: boolean; detail: string }[] = [
    { section: "I. Tổng quan dự án", part: "profile", ok: done.profile, detail: done.profile ? `${profile.scope.length} mục phạm vi${profile.sitePlan ? ", có ảnh mặt bằng" : ", chưa có ảnh mặt bằng"}` : "Chưa khai phạm vi công việc" },
    { section: "II. Sơ đồ tổ chức", part: null, ok: Boolean(ready.orgChart), detail: ready.orgChart ? "Lấy từ dự án (kèm chữ ký, mộc)" : "Chưa lưu: mục Sơ đồ & thành viên của dự án" },
    { section: `III. Manpower Chart tháng ${mNo}`, part: "manpower", ok: done.manpower, detail: ready.manpower?.areas.length ? `${ready.manpower.areas.length} khu vực` : "Chưa lập" },
    { section: `IV.1–2 Xe nâng, giàn giáo tháng ${mNo}`, part: "equipment", ok: done.equipment, detail: report ? report.equipment.filter((row) => row.count > 0 || Object.keys(row.days).length).map((row) => `${row.label} ${row.count}`).join(", ") || "Chưa nhập số lượng" : "Chưa lập báo cáo" },
    { section: `IV.3–4 Đo thiết bị điện tháng ${pNo}–${m.mNo}`, part: "tools", ok: done.tools, detail: m.prevChecks.length ? `${m.prevChecks.length} lần đo, ${m.prevChecks.reduce((sum, check) => sum + check.rows.length, 0)} thiết bị${m.freshTools.length ? ` · ${m.freshTools.length} thiết bị mới` : ""}` : "Chưa có Báo cáo thiết bị" },
    { section: "IV.5 Thiết bị cầm tay dùng pin", part: "battery", ok: done.battery, detail: ratio === null ? "Chưa nhập" : `${percentText(ratio)} · ${ratio >= BATTERY_TARGET ? "Đạt" : "Chưa đạt"}` },
    { section: `IV.6 Huấn luyện tháng ${pNo}`, part: "training", ok: done.training, detail: report?.trainings.length ? `${report.trainings.length} buổi` : "Chưa có buổi nào" },
    { section: `IV.7 Ban Giám đốc kiểm tra tháng ${pNo}–${m.mNo}`, part: "site", ok: done.site, detail: ready.inspections.length ? ready.inspections.map((item) => `${item.checkDate.slice(8, 10)}/${item.checkDate.slice(5, 7)} ${item.reporterName}`).join(" · ") : "Chưa có báo cáo công trình đã gửi" },
    { section: `V. Tiến độ tháng ${pNo}`, part: "progress", ok: done.progress, detail: report?.progress.length ? `${report.progress.length} khu vực, ${report.progress.reduce((sum, item) => sum + item.photos.length, 0)} ảnh` : "Chưa có" },
    { section: `VI–VII Kế hoạch, IWP tháng ${mNo}`, part: "plan", ok: done.plan, detail: report?.plan.length ? `${report.plan.length} công việc${report.iwp.needed ? " · có IWP" : ""}` : "Chưa có" },
  ];
  const missing = rows.filter((row) => !row.ok);
  const confirm = async () => {
    if (missing.length && !await confirmDialog(`Còn ${missing.length} mục chưa có:\n• ${missing.map((row) => row.section).join("\n• ")}\n\nVẫn xác nhận báo cáo?`)) return;
    void m.confirm(props.viewerName);
  };
  return (
    <>
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2>Báo cáo họp tháng {label(m.month)}</h2>
          <div className="button-row">
            <button type="button" className="button" disabled={!report || Boolean(busy)} onClick={() => void m.exportDeck()}><Presentation size={15} aria-hidden="true" /> {busy && busy !== "save" ? busy : "Xuất PowerPoint"}</button>
          </div>
        </div>
        <p className="muted mr-note">Tổng hợp các mục đã lập ở những tab trước. Bấm tên mục để mở và bổ sung; đủ rồi thì xác nhận và xuất file gửi nhà thầu chính.</p>
        <div className="table-scroll"><table className="pj-table mr-summary">
          <thead><tr><th>Phần trong file</th><th>Trạng thái</th><th>Nội dung</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.section} className={row.ok ? "is-ok" : "is-missing"}>
              <td>{row.part ? <button type="button" className="link-button" onClick={() => go(row.part!)}>{row.section}</button> : row.section}</td>
              <td>{row.ok ? <span className="pill ok"><CheckCircle2 size={13} aria-hidden="true" /> Đã có</span> : <span className="pill warn"><CircleAlert size={13} aria-hidden="true" /> Chưa có</span>}</td>
              <td>{row.detail}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {m.warnings.length > 0 && <ul className="mr-warnings">{m.warnings.map((text) => <li key={text}><CircleAlert size={13} aria-hidden="true" /> {text}</li>)}</ul>}
      </section>

      {!report ? <StartPanel m={m} /> : <>
        <Panel title="Câu kết quả, hành động tiếp theo" hint="Để trống thì file dùng câu mẫu theo dữ liệu.">
          <label className="field"><span>IV.3 Thiết bị mới: kết quả thực hiện</span><textarea rows={2} value={report.notes.newEquipment} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, newEquipment: event.target.value } })} /></label>
          <label className="field"><span>IV.4 Đo thiết bị điện: hành động tiếp theo</span><textarea rows={2} value={report.notes.measureNext} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, measureNext: event.target.value } })} /></label>
          <label className="field"><span>IV.7 Ban Giám đốc kiểm tra: hành động tiếp theo</span><textarea rows={2} value={report.notes.inspectionNext} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, inspectionNext: event.target.value } })} /></label>
        </Panel>

        <section className={`panel pj-section mr-confirm${report.confirmed && !m.isDirty ? " is-ok" : ""}`}>
          {report.confirmed && !m.isDirty ? <>
            <p><ShieldCheck size={18} aria-hidden="true" /> Đã xác nhận{report.confirmed.by ? ` bởi ${report.confirmed.by}` : ""} lúc {when(report.confirmed.at)}. Sửa bất kỳ mục nào sẽ bỏ xác nhận.</p>
            <div className="button-row">
              {canEdit && <button type="button" className="button" disabled={Boolean(busy)} onClick={() => void m.unconfirm()}><Undo2 size={15} aria-hidden="true" /> Bỏ xác nhận</button>}
              <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => void m.exportDeck()}><Presentation size={15} aria-hidden="true" /> {busy && busy !== "save" ? busy : "Xuất PowerPoint"}</button>
            </div>
          </> : <>
            <p>{missing.length ? `Còn ${missing.length}/${rows.length} mục chưa có.` : "Đủ các mục."} {canEdit ? "Kiểm tra lại rồi xác nhận báo cáo (lưu luôn các thay đổi)." : "Người phụ trách dự án, chỉ huy trưởng hoặc Admin xác nhận."}</p>
            {canEdit && <div className="button-row"><button type="button" className="button primary" disabled={Boolean(busy)} onClick={confirm}><ShieldCheck size={15} aria-hidden="true" /> {busy === "save" ? "Đang lưu…" : "Xác nhận báo cáo"}</button></div>}
          </>}
        </section>
      </>}
    </>
  );
}
