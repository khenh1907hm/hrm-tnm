"use client";
import { useMemo, useState } from "react";
import { CheckCircle2, ChevronLeft, ChevronRight, CircleAlert, Copy, FileSpreadsheet, FileUp, Plus, Presentation, Save, ShieldCheck, Trash2, Undo2, UserPlus, Wand2 } from "lucide-react";
import { addMonths } from "../../../lib/dates";
import { monthDays, type ManpowerChart } from "../../../modules/projects/manpowerChart";
import {
  BATTERY_TARGET, EQUIPMENT_LABEL, MAX_IWP_PHOTOS, MAX_TRAINING_PHOTOS, attendeeCount, newTraining, subjectOf, overallRatio, equipmentOn, percentText, progressFromManpower, planFromManpower, progressFromPlan, blank, projectPeriod, planMissing, iwpMissing,
  type EquipmentKind, type EquipmentRow, type InputPart, type PlanItem, type Training,
} from "../../../modules/projects/monthlyReport";
import { machineRatio } from "../../../modules/projects/qbbReport";
import type { DeckBlock, QbbBlock, ReportTemplate } from "../../../modules/projects/reportTemplates";
import { SkeletonTable } from "../Skeleton";
import { Panel, Photos, StartPanel, whole } from "./monthlyShared";
import { PartExcel, TrainingExcel } from "./PartExcel";
import { pdfPages } from "./monthlyReportApi";
import { isQbbPart, QbbPart } from "./QbbParts";
import { monthLabel as label, uid, type MonthlyState, type Part } from "./useMonthlyReport";
import "./manpower.css";
import "./monthly.css";
import { confirmDialog } from "../dialogs";
import { EmployeePicker } from "../projects/ProjectsPage";
import type { EmployeeSource } from "../projects/projectShared";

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
        <thead><tr><th className="mr-eq-name">Thiết bị</th><th>Số lượng</th>{days.map((day) => <th key={day.day} className={`mp-day${day.sunday ? " is-sunday" : ""}`}>{day.day}{day.sunday && <small>CN</small>}</th>)}<th title="Số lượng dự kiến mỗi ngày của tháng sau; để trống nếu chưa có kế hoạch">Tháng sau</th><th>Ghi chú</th><th /></tr></thead>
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
              <td className="mp-day"><input type="number" min={0} aria-label={`Số ${row.label} dự kiến tháng sau`} value={row.nextCount ?? ""} readOnly={!props.canEdit} onChange={(event) => set(row.id, { nextCount: event.target.value === "" ? null : whole(event.target.value) })} /></td>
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
/** Theo đúng thứ tự trong file PowerPoint: bìa + I. Tổng quan → III. Nhân sự → IV.1–7 → V.1 Việc đã làm → V.2, VI. Kế hoạch, IWP → xác nhận, xuất. */
type Step = { key: Part; label: string; sub: string };
const STEPS: readonly Step[] = [
  { key: "profile", label: "Thông tin bìa, dự án", sub: "Bìa, tổng quan · I–II" },
  { key: "manpower", label: "Manpower Chart", sub: "Nhân lực · III" },
  { key: "equipment", label: "Xe nâng, giàn giáo", sub: "Theo ngày · IV.1–2" },
  { key: "tools", label: "Báo cáo thiết bị", sub: "Đo thiết bị điện · IV.3–4" },
  { key: "battery", label: "Thiết bị pin", sub: `Tỷ lệ pin ≥ ${BATTERY_TARGET}% · IV.5` },
  { key: "training", label: "Huấn luyện", sub: "Kèm ảnh · IV.6" },
  { key: "site", label: "Báo cáo công trình", sub: "BGĐ kiểm tra · IV.7" },
  { key: "progress", label: "Tiến độ", sub: "Việc đã làm · V.1" },
  { key: "plan", label: "Kế hoạch, IWP", sub: "Tháng sau · V.2, VI" },
  { key: "monthly", label: "Báo cáo tháng", sub: "Xác nhận, xuất PowerPoint" },
];
/** Các tab của Mẫu QBB theo thứ tự trong file; Manpower Chart và Báo cáo công trình vẫn lập được nhưng không có trang riêng. */
const QBB_STEPS: readonly Step[] = [
  { key: "profile", label: "Bìa, thông tin dự án", sub: "Main Image, Product · bìa, 1" },
  { key: "staff", label: "Nhân sự", sub: "Theo tháng, theo ngày · 3" },
  { key: "plan", label: "Tiến độ tháng sau", sub: "Kèm bản vẽ · 4" },
  { key: "requirements", label: "Đáp ứng yêu cầu", sub: "Bảng % · 5" },
  { key: "visit", label: "BGĐ đi check", sub: "Nhiều ảnh · 6" },
  { key: "tools", label: "Đo thiết bị điện", sub: "Thiết bị mới, cũ · 7" },
  { key: "battery", label: "Thiết bị pin", sub: "Bảng máy thi công · 8" },
  { key: "training", label: "Huấn luyện", sub: "Kèm ảnh · 8" },
  { key: "manpower", label: "Manpower Chart", sub: "Lấy việc, ngày nghỉ" },
  { key: "site", label: "Báo cáo công trình", sub: "Không có trang trong mẫu này" },
  { key: "monthly", label: "Báo cáo tháng", sub: "Xác nhận, xuất PowerPoint" },
];
export const stepsOf = (template: ReportTemplate | undefined): readonly Step[] => (template?.layout === "qbb" ? QBB_STEPS : STEPS);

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
      {m.pullable && <button type="button" className="button" disabled={Boolean(m.busy)} title={`Lấy: ${m.pullable.parts.join(", ")}. Phần đã nhập giữ nguyên.`} onClick={() => void m.pullPrevious()}><Copy size={15} aria-hidden="true" /> Lấy dữ liệu tháng {label(m.pullable.month)}</button>}
      <small className="muted mr-picker-note">Tab xanh: đã đủ dữ liệu cho tháng {m.mNo}; tab vàng: đã có nhưng còn thiếu (vẫn xuất được). File là báo cáo tháng {m.mNo}; chỉ phần kế hoạch có thêm tháng {m.nNo}, khi bạn đã nhập.</small>
    </div>
  );
}

/** Một tab nhập của báo cáo tháng. */
export function MonthlyPart(props: { m: MonthlyState; part: InputPart; employees: EmployeeSource }) {
  const { m, part } = props;
  const { ready, profile, report, canEdit, urls, upload, edit, editProfile, mNo, month } = m;
  if (!ready || !profile) return <section className="panel pj-section"><SkeletonTable rows={5} /></section>;

  const qbb = ready.template.layout === "qbb";
  if (qbb && isQbbPart(part)) return <QbbPart m={m} part={part} />;

  const period = m.project ? projectPeriod(m.project) : { start: "", end: "" };
  if (part === "profile") return (
    <Panel title="I. Thông tin chung của dự án" hint="Khai một lần, dùng cho mọi tháng: bìa, I. Tổng quan dự án. Thời gian công trình tự lấy từ ngày của dự án." actions={<PartExcel m={m} part="profile" />}>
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
    <Panel title={`IV.1–2 Xe nâng, giàn giáo tháng ${mNo}`} hint={`Số lượng mặc định cả tháng; sửa riêng ngày nào thì ô đó tô đậm. Cột Tháng sau là số dự kiến tháng ${m.nNo}; để trống thì file không có bảng tháng ${m.nNo}.`} actions={<PartExcel m={m} part="equipment" />}>
      <EquipmentGrid month={month} rows={report.equipment} canEdit={canEdit} onChange={(equipment) => edit({ equipment })} />
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ equipment: [...report.equipment, { id: uid(), kind: "other", label: "", count: 0, days: {}, remark: "", nextCount: null }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button></div>}
      <label className="field"><span>Kết quả thực hiện (để trống: tự viết theo bảng)</span><textarea rows={2} value={report.notes.equipment} readOnly={!canEdit} onChange={(event) => edit({ notes: { ...report.notes, equipment: event.target.value } })} /></label>
    </Panel>
  );

  if (part === "battery") {
    const ratio = overallRatio(report);
    const typed = (value: string) => (value === "" ? null : Math.min(100, Math.max(0, Number(value))));
    return (
      <Panel title={`IV.5 Thiết bị cầm tay dùng pin${ratio === null ? "" : ` · ${percentText(ratio)}`}`} hint={`Mục tiêu tỷ lệ máy pin ≥ ${BATTERY_TARGET}%. Bạn nhập tỷ lệ từng thiết bị; ô Tổng là trung bình các ô đã nhập.`} actions={<PartExcel m={m} part="battery" />}>
        <div className="mp-scroll"><table className="mr-table">
          <thead><tr><th>STT</th><th>Tên thiết bị</th><th>Cầm tay điện</th><th>Cầm tay pin</th><th>Tổng</th><th>Tỷ lệ pin (%)</th><th /></tr></thead>
          <tbody>
            {report.battery.map((row, index) => {
              const set = (patch: Partial<typeof row>) => edit({ battery: report.battery.map((item) => (item.id === row.id ? { ...item, ...patch } : item)) });
              return <tr key={row.id}>
                <td>{index + 1}</td>
                <td><input aria-label="Tên thiết bị" value={row.name} maxLength={200} readOnly={!canEdit} onChange={(event) => set({ name: event.target.value })} /></td>
                <td><input type="number" min={0} aria-label={`${row.name}: số máy điện`} value={row.electric || ""} placeholder="0" readOnly={!canEdit} onChange={(event) => set({ electric: whole(event.target.value) })} /></td>
                <td><input type="number" min={0} aria-label={`${row.name}: số máy pin`} value={row.battery || ""} placeholder="0" readOnly={!canEdit} onChange={(event) => set({ battery: whole(event.target.value) })} /></td>
                <td>{row.electric + row.battery}</td>
                <td><input type="number" min={0} max={100} step="any" inputMode="decimal" aria-label={`${row.name}: tỷ lệ pin (%)`} value={row.percent ?? ""} placeholder="Nhập %" readOnly={!canEdit} onChange={(event) => set({ percent: typed(event.target.value) })} /></td>
                <td>{canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${row.name}`} onClick={() => edit({ battery: report.battery.filter((item) => item.id !== row.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
              </tr>;
            })}
          </tbody>
          <tfoot><tr><td colSpan={5}>Tổng</td><td aria-label="Tỷ lệ pin trung bình" style={{ textAlign: "center" }}><b>{percentText(ratio)}</b></td><td>{ratio !== null && <span className={`pill ${ratio >= BATTERY_TARGET ? "ok" : "bad"}`}>{ratio >= BATTERY_TARGET ? "Đạt" : "Chưa đạt"}</span>}</td></tr></tfoot>
        </table></div>
        {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ battery: [...report.battery, { id: uid(), name: "", electric: 0, battery: 0, percent: null }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button></div>}
      </Panel>
    );
  }

  if (part === "training") return (
    <Panel title={`${qbb ? "8." : "IV.6"} Huấn luyện tháng ${mNo}`} hint="Mỗi buổi thành một trang PowerPoint và một file Báo cáo huấn luyện BC-04-F07 (Excel). Ảnh 1–2 thuộc đề mục 1, 3–4 đề mục 2, 5–8 đề mục 3." actions={<TrainingExcel m={m} />}>
      {report.trainings.map((item) => <TrainingItem key={item.id} m={m} item={item} employees={props.employees} onChange={(patch) => edit({ trainings: report.trainings.map((row) => (row.id === item.id ? { ...row, ...patch } : row)) })} onRemove={() => edit({ trainings: report.trainings.filter((row) => row.id !== item.id) })} />)}
      {!report.trainings.length && <p className="muted">Chưa có buổi huấn luyện nào trong tháng {mNo}.</p>}
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => edit({ trainings: [...report.trainings, newTraining(uid(), `${month}-01`)] })}><Plus size={15} aria-hidden="true" /> Thêm buổi huấn luyện</button></div>}
    </Panel>
  );

  const source = ready.manpower;
  if (part === "progress") return (
    <Panel title={`V.1 Công việc đã thực hiện tháng ${mNo}`} hint={`Tự lấy từ Manpower Chart tháng ${mNo}, sửa lại cho đúng thực tế. Khu vực nào có ảnh thì có một trang ảnh riêng trong file.`} actions={<PartExcel m={m} part="progress" />}>
      {canEdit && source?.areas.length ? <div className="button-row"><button type="button" className="button" onClick={async () => { if (!report.progress.length || await confirmDialog("Thay danh sách việc đã làm bằng dữ liệu Manpower Chart? Ảnh đã thêm sẽ bỏ.")) edit({ progress: progressFromManpower(source, uid) }); }}><Wand2 size={15} aria-hidden="true" /> Lấy lại từ Manpower Chart tháng {mNo}</button></div> : canEdit && blank(report.progress) && !blank(report.plan) ? <div className="button-row"><button type="button" className="button" onClick={() => edit({ progress: progressFromPlan(report.plan, uid) })}><Wand2 size={15} aria-hidden="true" /> Lấy từ kế hoạch đã đặt cho tháng {mNo}</button></div> : null}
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
      <PlanPanel m={m} title={qbb ? `4. Tiến độ trong tháng ${m.nNo}` : `V.2 Kế hoạch thi công tháng ${m.nNo}`} month={m.nNo} items={report.planNext} earlier={report.plan} earlierMonth={mNo} chart={ready.manpowerNext} onChange={(planNext) => edit({ planNext })} />
      {!qbb && <Panel title={`VI. IWP tháng ${mNo}`} hint="Mỗi ảnh (mặt bằng vị trí làm việc, chi tiết biện pháp) một trang, ảnh to hết trang. Có nội dung thì chữ nằm cạnh ảnh đầu tiên.">
        <label className="mr-check"><input type="checkbox" checked={report.iwp.needed} disabled={!canEdit} onChange={(event) => edit({ iwp: { ...report.iwp, needed: event.target.checked } })} /> Có lập biện pháp IWP</label>
        <label className="field"><span>Nội dung (để trống: chỉ có ảnh)</span><textarea rows={2} value={report.iwp.note} readOnly={!canEdit} onChange={(event) => edit({ iwp: { ...report.iwp, note: event.target.value } })} /></label>
        <Photos label="IWP" large max={MAX_IWP_PHOTOS} paths={report.iwp.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => edit({ iwp: { ...report.iwp, photos } })} />
      </Panel>}
    </>
  );
}

/** V. Kế hoạch thi công của một tháng: mỗi bản vẽ một trang trong file. */
function PlanPanel(props: { m: MonthlyState; title: string; month: number; items: PlanItem[]; /** Kế hoạch đã nhập cho tháng báo cáo: chép sang được khi tháng sau còn trống. */ earlier: PlanItem[]; earlierMonth: number; chart: ManpowerChart | null; onChange: (items: PlanItem[]) => void }) {
  const { m, items, chart, onChange } = props;
  const { canEdit, urls, upload } = m;
  const [reading, setReading] = useState(false);
  /** Bộ bản vẽ PDF, mỗi trang một khu vực: điền lần lượt vào khu vực chưa có bản vẽ, dư trang thì thêm khu vực mới. */
  const takePdf = async (file: File) => {
    setReading(true);
    try {
      const pages = await pdfPages(file), waiting = items.filter((item) => !item.photos.length);
      const names = pages.map((_, index) => `Trang ${index + 1} → ${waiting[index] ? waiting[index].area.trim() || `công việc ${items.indexOf(waiting[index]) + 1}` : "khu vực mới"}`);
      if (!await confirmDialog(`${file.name} có ${pages.length} trang. Mỗi trang thành bản vẽ của một khu vực:\n• ${names.join("\n• ")}\n\nThêm vào kế hoạch?`)) return;
      const paths = await upload(pages.map((page, index) => new File([page], `ban-ve-${index + 1}.jpg`, { type: "image/jpeg" })));
      if (paths.length !== pages.length) { m.setNotice("Có trang chưa tải lên được nên web chưa thêm bản vẽ nào. Thử lại.", "error"); return; }
      const own = new Map(waiting.flatMap((item, index) => (paths[index] ? [[item.id, paths[index]] as const] : [])));
      onChange([...items.map((item) => (own.has(item.id) ? { ...item, photos: [own.get(item.id)!] } : item)), ...paths.slice(waiting.length).map((path) => ({ id: uid(), area: "", workers: 0, text: "", photos: [path] }))]);
      m.setNotice(`Đã thêm ${paths.length} bản vẽ. Kiểm tra đúng khu vực rồi bấm Lưu.`, "success");
    } catch (error) { m.setNotice(error instanceof Error && error.message ? error.message : "Không đọc được file PDF.", "error"); } finally { setReading(false); }
  };
  return (
    <Panel title={props.title} hint="Mỗi công việc kèm bản vẽ khu vực; mỗi bản vẽ một trang trong file. Bộ bản vẽ PDF thì mỗi trang thành bản vẽ của một khu vực." actions={<div className="mr-excel">
      {canEdit && <label className="button mp-file" aria-disabled={reading || Boolean(m.busy)}><FileUp size={15} aria-hidden="true" /> {reading ? "Đang đọc…" : "Nhập bản vẽ PDF"}
        <input type="file" accept="application/pdf,.pdf" aria-label="Nhập bản vẽ PDF" disabled={reading || Boolean(m.busy)} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void takePdf(file); }} />
      </label>}
      <PartExcel m={m} part="plan" />
    </div>}>
      {canEdit && chart?.areas.length ? <div className="button-row"><button type="button" className="button" onClick={async () => { if (!items.length || await confirmDialog(`Thay kế hoạch tháng ${props.month} bằng Manpower Chart? Ảnh bản vẽ đã thêm sẽ bỏ.`)) onChange(planFromManpower(chart, uid)); }}><Wand2 size={15} aria-hidden="true" /> Lấy từ Manpower Chart tháng {props.month}</button></div> : null}
      {items.map((item, index) => {
        const set = (patch: Partial<PlanItem>) => onChange(items.map((row) => (row.id === item.id ? { ...row, ...patch } : row)));
        return <div key={item.id} className="mrb-item">
          <div className="mrb-row">
            <b className="mr-no">{index + 1}</b>
            <label className="field mr-grow"><span>Khu vực / công việc</span><input value={item.area} maxLength={200} readOnly={!canEdit} onChange={(event) => set({ area: event.target.value })} /></label>
            <label className="field"><span>Nhân lực</span><input type="number" min={0} value={item.workers || ""} readOnly={!canEdit} onChange={(event) => set({ workers: whole(event.target.value) })} /></label>
            {canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${item.area}`} onClick={() => onChange(items.filter((row) => row.id !== item.id))}><Trash2 size={14} aria-hidden="true" /></button></span>}
          </div>
          <label className="field"><span>Việc sẽ làm (mỗi dòng một việc)</span><textarea rows={3} value={item.text} readOnly={!canEdit} onChange={(event) => set({ text: event.target.value })} /></label>
          <Photos pdf label={`Bản vẽ ${item.area}`} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => set({ photos })} />
        </div>;
      })}
      {!items.length && <p className="muted">Chưa có kế hoạch tháng {props.month}.</p>}
      {canEdit && blank(items) && !blank(props.earlier) && <div className="button-row"><button type="button" className="button" onClick={() => onChange(props.earlier.map((item) => ({ ...item, id: uid() })))}><Wand2 size={15} aria-hidden="true" /> Chép {props.earlier.length} công việc đã nhập ở kế hoạch tháng {props.earlierMonth}</button></div>}
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => onChange([...items, { id: uid(), area: "", workers: 0, text: "", photos: [] }])}><Plus size={15} aria-hidden="true" /> Thêm công việc</button></div>}
    </Panel>
  );
}

/** Một buổi huấn luyện: đủ các mục của Báo cáo huấn luyện BC-04-F07, xuất Excel ngay tại đây. */
function TrainingItem(props: { m: MonthlyState; item: Training; employees: EmployeeSource; onChange: (patch: Partial<Training>) => void; onRemove: () => void }) {
  const { m, item, onChange } = props;
  const { canEdit, urls, upload, busy } = m;
  const [pickerKey, setPickerKey] = useState(0);
  const [name, setName] = useState("");
  const [loading, setLoading] = useState(false);
  const have = new Set(item.people.flatMap((person) => (person.employeeId ? [person.employeeId] : [])));
  const add = (people: Training["people"]) => onChange({ people: [...item.people, ...people].slice(0, 70) });
  const setPerson = (at: number, patch: Partial<Training["people"][number]>) => onChange({ people: item.people.map((person, index) => (index === at ? { ...person, ...patch } : person)) });
  const addTyped = () => { if (!name.trim()) return; add([{ employeeId: null, code: "", name: name.trim(), dob: "", contractor: "" }]); setName(""); };
  return (
    <div className="mrb-item">
      <div className="mrb-row">
        <label className="field"><span>Ngày</span><input type="date" value={item.date} readOnly={!canEdit} onChange={(event) => onChange({ date: event.target.value })} /></label>
        <label className="field"><span>Từ</span><input type="time" value={item.timeFrom} readOnly={!canEdit} onChange={(event) => onChange({ timeFrom: event.target.value })} /></label>
        <label className="field"><span>Đến</span><input type="time" value={item.timeTo} readOnly={!canEdit} onChange={(event) => onChange({ timeTo: event.target.value })} /></label>
        <label className="field mr-grow"><span>Tên khóa huấn luyện</span><input value={item.topic} maxLength={500} readOnly={!canEdit} onChange={(event) => onChange({ topic: event.target.value })} /></label>
        {canEdit && <span className="mp-actions"><button type="button" aria-label="Xóa buổi huấn luyện" onClick={props.onRemove}><Trash2 size={14} aria-hidden="true" /></button></span>}
      </div>
      <div className="mrb-row">
        <label className="field mr-grow"><span>Người hướng dẫn (họ tên - chức danh - bộ phận)</span><input value={item.presenter} maxLength={200} readOnly={!canEdit} onChange={(event) => onChange({ presenter: event.target.value })} /></label>
        {!item.people.length && <label className="field"><span>Số người</span><input type="number" min={0} value={item.attendees || ""} readOnly={!canEdit} onChange={(event) => onChange({ attendees: whole(event.target.value) })} /></label>}
      </div>
      <label className="field"><span>Nội dung đào tạo chính (mỗi dòng một ý)</span><textarea rows={3} value={item.agenda} readOnly={!canEdit} onChange={(event) => onChange({ agenda: event.target.value })} /></label>
      <div className="mrb-grid">
        {[0, 1, 2].map((index) => <label key={index} className="field"><span>Đề mục {index + 1}</span><input value={item.subjects[index] ?? ""} maxLength={200} readOnly={!canEdit} onChange={(event) => onChange({ subjects: [0, 1, 2].map((at) => (at === index ? event.target.value : item.subjects[at] ?? "")) })} /></label>)}
      </div>
      <Photos label={`Huấn luyện ${item.topic}`} max={MAX_TRAINING_PHOTOS} paths={item.photos} urls={urls} canEdit={canEdit} upload={upload} onChange={(photos) => onChange({ photos, captions: Object.fromEntries(Object.entries(item.captions).filter(([path]) => photos.includes(path))) })}
        caption={(path, index) => <label className="field"><span>Chú giải ảnh {index + 1} (đề mục {subjectOf(index) + 1})</span><input value={item.captions[path] ?? ""} maxLength={300} readOnly={!canEdit} onChange={(event) => onChange({ captions: { ...item.captions, [path]: event.target.value } })} /></label>} />
      <details className="mr-people">
        <summary>Danh sách người được huấn luyện ({attendeeCount(item)})</summary>
        {item.people.length > 0 && <div className="mp-scroll"><table className="mr-table">
          <thead><tr><th>STT</th><th>Họ và tên</th><th>Ngày sinh</th><th>Nhà thầu</th><th /></tr></thead>
          <tbody>{item.people.map((person, index) => <tr key={`${person.employeeId ?? "x"}-${index}`}>
            <td>{index + 1}</td>
            <td>{person.name}{person.code ? <small className="muted"> · {person.code}</small> : null}</td>
            <td>{person.employeeId ? <small className="muted">Lấy từ hồ sơ khi xuất</small> : <input type="date" aria-label={`Ngày sinh ${person.name}`} value={person.dob} readOnly={!canEdit} onChange={(event) => setPerson(index, { dob: event.target.value })} />}</td>
            <td><input aria-label={`Nhà thầu của ${person.name}`} value={person.contractor} placeholder="THIÊN NHẬT MINH" maxLength={120} readOnly={!canEdit} onChange={(event) => setPerson(index, { contractor: event.target.value })} /></td>
            <td>{canEdit && <span className="mp-actions"><button type="button" aria-label={`Bỏ ${person.name}`} onClick={() => onChange({ people: item.people.filter((_, at) => at !== index) })}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
          </tr>)}</tbody>
        </table></div>}
        {canEdit && <div className="mrb-row">
          <button type="button" className="button" disabled={loading} onClick={() => { setLoading(true); void m.members().then((list) => add(list.filter((member) => !have.has(member.employeeId)).map((member) => ({ employeeId: member.employeeId, code: member.employeeCode, name: member.displayName, dob: "", contractor: "" })))).catch(() => undefined).finally(() => setLoading(false)); }}><UserPlus size={15} aria-hidden="true" /> {loading ? "Đang tải…" : "Thêm thành viên dự án"}</button>
          {props.employees && <EmployeePicker key={pickerKey} label="Thêm từ nhân sự" source={props.employees} exclude={have} onPick={(option) => { if (!option) return; add([{ employeeId: option.id, code: option.code, name: option.name, dob: "", contractor: "" }]); setPickerKey((value) => value + 1); }} />}
          <label className="field"><span>Người ngoài danh sách</span><input value={name} maxLength={120} placeholder="Họ và tên, Enter để thêm" onChange={(event) => setName(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); addTyped(); } }} /></label>
          <button type="button" className="button" disabled={!name.trim()} onClick={addTyped}><Plus size={15} aria-hidden="true" /> Thêm</button>
        </div>}
      </details>
      <div className="button-row"><button type="button" className="button" disabled={Boolean(busy)} onClick={() => void m.exportTraining(item)}><FileSpreadsheet size={15} aria-hidden="true" /> {busy && busy !== "save" ? busy : "Xuất Báo cáo huấn luyện (Excel)"}</button></div>
    </div>
  );
}

const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Tab cuối: tổng hợp các mục (đủ / thiếu, bấm để mở tab), câu kết luận, xác nhận và xuất PowerPoint. */
export function MonthlySummary(props: { m: MonthlyState; viewerName: string; go: (part: Part) => void }) {
  const { m, go } = props;
  const { ready, profile, report, done, canEdit, mNo, busy } = m;
  if (!ready || !profile || !done) return <section className="panel pj-section"><SkeletonTable rows={6} /></section>;
  const ratio = report ? overallRatio(report) : null;
  type Row<B> = { block: B; section: string; part: Part | null; ok: boolean; detail: string; lack?: string[] };
  const all: Row<DeckBlock>[] = [
    { block: "overview", section: "I. Tổng quan dự án", part: "profile", ok: done.profile, detail: done.profile ? `${profile.scope.length} mục phạm vi${profile.sitePlan ? ", có ảnh mặt bằng" : ", chưa có ảnh mặt bằng"}` : "Chưa khai phạm vi công việc", lack: m.missing.profile },
    { block: "orgChart", section: "II. Sơ đồ tổ chức", part: null, ok: Boolean(ready.orgChart), detail: ready.orgChart ? "Lấy từ dự án (kèm chữ ký, mộc)" : "Chưa lưu: mục Sơ đồ & thành viên của dự án" },
    { block: "manpower", section: `III.1 Manpower Chart tháng ${mNo}`, part: "manpower", ok: done.manpower, detail: ready.manpower?.areas.length ? `${ready.manpower.areas.length} khu vực` : "Chưa lập", lack: m.missing.manpower },
    { block: "manpowerNext", section: `III.2 Manpower Chart tháng ${m.nNo}`, part: "manpower", ok: Boolean(ready.manpowerNext?.areas.length), detail: ready.manpowerNext?.areas.length ? `${ready.manpowerNext.areas.length} khu vực` : `Chưa lập nên file không có trang này (chọn tháng ${m.nNo} ở tab Manpower Chart để lập)` },
    { block: "equipmentTable", section: `IV.1–2 Xe nâng, giàn giáo tháng ${mNo}`, part: "equipment", ok: done.equipment, detail: report ? report.equipment.filter((row) => row.count > 0 || Object.keys(row.days).length).map((row) => `${row.label} ${row.count}`).join(", ") || "Chưa nhập số lượng" : "Chưa lập báo cáo" },
    { block: "toolChecks", section: `IV.3–4 Đo thiết bị điện tháng ${mNo}`, part: "tools", ok: done.tools, detail: m.monthChecks.length ? `${m.monthChecks.length} lần đo, ${m.monthChecks.reduce((sum, check) => sum + check.rows.length, 0)} thiết bị${m.freshTools.length ? ` · ${m.freshTools.length} thiết bị mới` : ""}` : "Chưa có Báo cáo thiết bị", lack: m.missing.tools },
    { block: "battery", section: "IV.5 Thiết bị cầm tay dùng pin", part: "battery", ok: done.battery, detail: ratio === null ? "Chưa nhập" : `${percentText(ratio)} · ${ratio >= BATTERY_TARGET ? "Đạt" : "Chưa đạt"}`, lack: m.missing.battery },
    { block: "training", section: `IV.6 Huấn luyện tháng ${mNo}`, part: "training", ok: done.training, detail: report?.trainings.length ? `${report.trainings.length} buổi` : "Chưa có buổi nào", lack: m.missing.training },
    { block: "inspections", section: `IV.7 Ban Giám đốc kiểm tra tháng ${mNo}`, part: "site", ok: done.site, detail: m.shownInspections.length ? m.shownInspections.map((item) => `${item.checkDate.slice(8, 10)}/${item.checkDate.slice(5, 7)} ${item.reporterName}, ${item.items.length} lỗi`).join(" · ") : "Chưa có báo cáo công trình", lack: m.missing.site },
    { block: "progress", section: `V.1 Công việc đã thực hiện tháng ${mNo}`, part: "progress", ok: done.progress, detail: report?.progress.length ? `${report.progress.length} khu vực, ${report.progress.reduce((sum, item) => sum + item.photos.length, 0)} ảnh` : "Chưa có", lack: m.missing.progress },
    { block: "planNext", section: `V.2 Kế hoạch tháng ${m.nNo}`, part: "plan", ok: Boolean(report?.planNext.some((item) => item.text.trim() || item.area.trim())), detail: report?.planNext.length ? `${report.planNext.length} công việc` : "Chưa có nên file không có trang này", lack: planMissing(report?.planNext ?? []) },
    { block: "iwp", section: `VI. IWP tháng ${mNo}`, part: "plan", ok: Boolean(report && (!report.iwp.needed || report.iwp.photos.length || report.iwp.note.trim())), detail: report?.iwp.needed || report?.iwp.photos.length ? `Có lập IWP, ${report.iwp.photos.length} ảnh` : "Không lập IWP", lack: report ? iwpMissing(report.iwp) : [] },
  ];
  const { template } = ready;
  const no = (mega: string, qbb: string) => (template.layout === "qbb" ? qbb : mega);
  const people = profile.qbb.staff.roles.filter((role) => role.plan !== null || Object.keys(role.months).length).length;
  const machines = report ? machineRatio(report.battery) : null, target = profile.qbb.batteryTarget;
  const answered = report?.qbb.requirements.filter((row) => row.actual !== null).length ?? 0;
  const photos = [profile.qbb.mainImage ? "" : "Main Image", profile.qbb.productImage ? "" : "ảnh Product", report?.qbb.meeting.date ? "" : "ngày họp"].filter(Boolean);
  const qbbRows = (): Row<QbbBlock>[] => [
    { block: "cover", section: "Bìa", part: "profile", ok: photos.length < 3, detail: photos.length ? "Main Image, Product, ngày giờ họp" : "Đủ ảnh và ngày giờ họp", lack: photos },
    { block: "info", section: "1. Thông tin dự án", part: "profile", ok: done.profile, detail: done.profile ? `${profile.scope.length} mục phạm vi` : "Chưa khai phạm vi công việc" },
    { block: "orgChart", section: "2. Sơ đồ tổ chức", part: null, ok: Boolean(ready.orgChart), detail: ready.orgChart ? "Lấy từ dự án (kèm chữ ký, mộc)" : "Chưa lưu: mục Sơ đồ & thành viên của dự án (nhập được bằng Excel)" },
    { block: "staffMonths", section: `3. Nhân sự công trình và tháng ${m.nNo}`, part: "staff", ok: done.staff, detail: people ? `${people} vị trí có số người` : "Chưa nhập số người", lack: m.missing.staff },
    { block: "plan", section: `4. Tiến độ trong tháng ${m.nNo}`, part: "plan", ok: Boolean(report && !blank(report.planNext)), detail: report && !blank(report.planNext) ? `${report.planNext.length} khu vực` : "Chưa có", lack: planMissing(report?.planNext ?? []) },
    { block: "requirements", section: "5. Đáp ứng yêu cầu", part: "requirements", ok: done.requirements, detail: answered ? `${answered}/${report!.qbb.requirements.length} dòng có % thực tế` : "Chưa nhập %", lack: m.missing.requirements },
    { block: "visit", section: `6. BGĐ đi check site tháng ${mNo}`, part: "visit", ok: done.visit, detail: done.visit ? `${report!.qbb.visitPhotos.length} ảnh` : "Chưa có ảnh" },
    { block: "newTools", section: `7. Thiết bị điện mới tháng ${mNo}`, part: "tools", ok: done.tools, detail: m.toolSplit.new.length ? `${m.toolSplit.new.length} thiết bị` : "Không có thiết bị mới" },
    { block: "oldTools", section: `7. Đo thiết bị điện cũ tháng ${mNo}`, part: "tools", ok: m.toolSplit.old.length > 0, detail: m.toolSplit.old.length ? `${m.toolSplit.old.length} thiết bị` : "Chưa có thiết bị cũ nào được đo", lack: m.missing.tools },
    { block: "machines", section: "8. Bảng thiết bị pin", part: "battery", ok: done.battery, detail: machines === null ? "Chưa nhập" : `${percentText(machines)} · ${machines >= target ? "Đạt" : "Chưa đạt"}` },
    { block: "training", section: `8. Huấn luyện tháng ${mNo}`, part: "training", ok: done.training, detail: report?.trainings.length ? `${report.trainings.length} buổi` : "Chưa có buổi nào", lack: m.missing.training },
  ];
  // Chỉ các phần có trong mẫu báo cáo của dự án
  const rows = template.layout === "qbb" ? qbbRows().filter((row) => template.blocks.includes(row.block)) : all.filter((row) => template.blocks.includes(row.block));
  const missing = rows.filter((row) => !row.ok), partial = rows.filter((row) => row.ok && row.lack?.length);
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
        <p className="muted mr-note">Mẫu file: <b>{ready.template.name}</b> (đổi ở Settings của dự án). Tổng hợp các mục đã lập ở những tab trước. Bấm tên mục để mở và bổ sung; đủ rồi thì xác nhận và xuất file gửi nhà thầu chính.</p>
        <div className="table-scroll"><table className="pj-table mr-summary">
          <thead><tr><th>Phần trong file</th><th>Trạng thái</th><th>Nội dung</th></tr></thead>
          <tbody>{rows.map((row) => (
            <tr key={row.section} className={row.ok && row.lack?.length ? "is-partial" : row.ok ? "is-ok" : "is-missing"}>
              <td>{row.part ? <button type="button" className="link-button" onClick={() => go(row.part!)}>{row.section}</button> : row.section}</td>
              <td>{row.ok && row.lack?.length ? <span className="pill mr-partial"><CircleAlert size={13} aria-hidden="true" /> Còn thiếu</span> : row.ok ? <span className="pill ok"><CheckCircle2 size={13} aria-hidden="true" /> Đã có</span> : <span className="pill warn"><CircleAlert size={13} aria-hidden="true" /> Chưa có</span>}</td>
              <td>{row.detail}{row.ok && row.lack?.length ? <small className="mr-lack">Thiếu: {row.lack.join("; ")}</small> : null}</td>
            </tr>
          ))}</tbody>
        </table></div>
        {m.warnings.length > 0 && <ul className="mr-warnings">{m.warnings.map((text) => <li key={text}><CircleAlert size={13} aria-hidden="true" /> {text}</li>)}</ul>}
      </section>

      {!report ? <StartPanel m={m} /> : <>
        <Panel title="Câu kết quả, hành động tiếp theo" hint="Để trống thì file dùng câu mẫu theo dữ liệu.">
          <label className="field"><span>{no("IV.3", "7.")} Thiết bị mới: kết quả thực hiện</span><textarea rows={2} value={report.notes.newEquipment} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, newEquipment: event.target.value } })} /></label>
          <label className="field"><span>{no("IV.4", "7.")} Đo thiết bị điện: hành động tiếp theo</span><textarea rows={2} value={report.notes.measureNext} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, measureNext: event.target.value } })} /></label>
          {template.layout === "mega" && <><label className="field"><span>IV.6 Huấn luyện: hành động tiếp theo</span><textarea rows={2} value={report.notes.trainingNext} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, trainingNext: event.target.value } })} /></label>
          <label className="field"><span>IV.7 Ban Giám đốc kiểm tra: hành động tiếp theo</span><textarea rows={2} value={report.notes.inspectionNext} readOnly={!canEdit} onChange={(event) => m.edit({ notes: { ...report.notes, inspectionNext: event.target.value } })} /></label></>}
        </Panel>

        <section className={`panel pj-section mr-confirm${report.confirmed && !m.isDirty ? " is-ok" : ""}`}>
          {report.confirmed && !m.isDirty ? <>
            <p><ShieldCheck size={18} aria-hidden="true" /> Đã xác nhận{report.confirmed.by ? ` bởi ${report.confirmed.by}` : ""} lúc {when(report.confirmed.at)}. Sửa bất kỳ mục nào sẽ bỏ xác nhận.</p>
            <div className="button-row">
              {canEdit && <button type="button" className="button" disabled={Boolean(busy)} onClick={() => void m.unconfirm()}><Undo2 size={15} aria-hidden="true" /> Bỏ xác nhận</button>}
              <button type="button" className="button primary" disabled={Boolean(busy)} onClick={() => void m.exportDeck()}><Presentation size={15} aria-hidden="true" /> {busy && busy !== "save" ? busy : "Xuất PowerPoint"}</button>
            </div>
          </> : <>
            <p>{missing.length ? `Còn ${missing.length}/${rows.length} mục chưa có.` : partial.length ? "" : "Đủ các mục."}{partial.length ? ` ${partial.length} mục đã có nhưng còn thiếu thông tin.` : ""} {canEdit ? "Kiểm tra lại rồi xác nhận báo cáo (lưu luôn các thay đổi)." : "Người phụ trách dự án, chỉ huy trưởng hoặc Admin xác nhận."}</p>
            {canEdit && <div className="button-row"><button type="button" className="button primary" disabled={Boolean(busy)} onClick={confirm}><ShieldCheck size={15} aria-hidden="true" /> {busy === "save" ? "Đang lưu…" : "Xác nhận báo cáo"}</button></div>}
          </>}
        </section>
      </>}
    </>
  );
}
