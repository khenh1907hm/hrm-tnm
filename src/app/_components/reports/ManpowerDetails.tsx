"use client";
import { Fragment, memo, useMemo, useState } from "react";
import { CalendarRange, Copy, Plus, Trash2 } from "lucide-react";
import { monthDays, roman, wholeNumber, type ManpowerSetup } from "../../../modules/projects/manpowerChart";
import { copyDetails, detailRuns, isSunday, monthsBetween, totalOn, withDetailDay, withRun, type DetailRun, type ManpowerDetail } from "../../../modules/projects/manpowerDetail";
import { confirmDialog } from "../dialogs";

/** Sửa một detail; null = xóa. */
export type EditDetail = (id: string, next: ((detail: ManpowerDetail) => ManpowerDetail) | null) => void;
const uid = () => crypto.randomUUID();
const shortDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** Các đợt làm của một detail: thêm, sửa, xóa; bỏ Chủ nhật. */
function RunEditor(props: { detail: ManpowerDetail; firstDay: string; edit: EditDetail }) {
  const { detail, edit } = props;
  const runs = detailRuns(detail.days);
  const [from, setFrom] = useState(runs.at(-1)?.to ?? props.firstDay);
  const [to, setTo] = useState("");
  const [count, setCount] = useState("");
  const [skip, setSkip] = useState(true);
  const [old, setOld] = useState<DetailRun | null>(null);
  const bad = !from || !to || to < from || (Date.parse(to) - Date.parse(from)) / 86_400_000 > 400 || !wholeNumber(count);
  const apply = () => {
    edit(detail.id, (item) => withRun(old ? withRun(item, { ...old, count: 0 }, false) : item, { from, to, count: wholeNumber(count) }, skip));
    setOld(null); setTo(""); setCount("");
  };
  return (
    <div className="mp-runs">
      {runs.map((run) => (
        <span key={`${run.from}${run.to}`} className="mp-run">
          {shortDate(run.from)}{run.to === run.from ? "" : ` – ${shortDate(run.to)}`}: <b>{run.count} người</b>
          <button type="button" onClick={() => { setOld(run); setFrom(run.from); setTo(run.to); setCount(String(run.count)); setSkip(!Object.keys(detail.days).some((iso) => iso >= run.from && iso <= run.to && isSunday(iso))); }}>Sửa</button>
          <button type="button" onClick={() => { setOld(null); edit(detail.id, (item) => withRun(item, { ...run, count: 0 }, false)); }}>Xóa</button>
        </span>
      ))}
      <span className="mp-run-form">
        <label>Từ <input type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></label>
        <label>đến <input type="date" min={from || undefined} value={to} onChange={(event) => setTo(event.target.value)} /></label>
        <label>Số người/ngày <input className="mp-rev" type="number" min={1} inputMode="numeric" value={count} onChange={(event) => setCount(event.target.value)} /></label>
        <label><input type="checkbox" checked={skip} onChange={(event) => setSkip(event.target.checked)} /> Bỏ Chủ nhật</label>
        <button type="button" className="button" disabled={bad} onClick={apply}>{old ? "Sửa đợt" : "Thêm đợt"}</button>
        {old && <button type="button" className="button" onClick={() => { setOld(null); setTo(""); setCount(""); }}>Thôi sửa</button>}
      </span>
    </div>
  );
}

/** Một dòng detail: zone, hạng mục, số người từng ngày (bấm vào ô để sửa). */
export const DetailRow = memo(function DetailRow(props: { detail: ManpowerDetail; days: readonly { iso: string; sunday: boolean }[]; canEdit: boolean; edit: EditDetail; onCopy: (detail: ManpowerDetail) => void }) {
  const { detail, days, canEdit, edit } = props;
  const [cell, setCell] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const step = (iso: string, by: number) => { const at = days.findIndex((day) => day.iso === iso) + by; setCell(days[at]?.iso ?? null); };
  return (
    <>
      <tr className="mp-detail">
        <td className="mp-no" />
        <td className="mp-name"><div className="mp-cell">
          <input className="mp-text mp-zone" aria-label="Zone" placeholder="Zone" title={detail.zone || undefined} value={detail.zone} maxLength={120} readOnly={!canEdit} onChange={(event) => { const zone = event.target.value; edit(detail.id, (item) => ({ ...item, zone })); }} />
          <input className="mp-text" aria-label="Hạng mục" placeholder="Hạng mục" title={detail.name || undefined} value={detail.name} maxLength={200} readOnly={!canEdit} onChange={(event) => { const name = event.target.value; edit(detail.id, (item) => ({ ...item, name })); }} />
          {canEdit && <span className="mp-actions">
            <button type="button" aria-expanded={open} title="Nhập số người theo từ ngày, đến ngày" onClick={() => setOpen((value) => !value)}><span className="mp-run-button"><CalendarRange size={14} aria-hidden="true" /> Đợt làm</span></button>
            <button type="button" title="Nhân đôi dòng này" aria-label="Nhân đôi detail" onClick={() => props.onCopy(detail)}><Copy size={14} aria-hidden="true" /></button>
            <button type="button" aria-label="Xóa detail" onClick={async () => { if (!Object.keys(detail.days).length || await confirmDialog(`Xóa detail “${detail.name || detail.zone}” (mọi tháng)?`)) edit(detail.id, null); }}><Trash2 size={14} aria-hidden="true" /></button>
          </span>}
        </div></td>
        {days.map((day) => {
          const count = detail.days[day.iso];
          const tone = count ? " is-on-soft" : day.sunday ? " is-sunday" : "";
          if (cell === day.iso) return <td key={day.iso} className={`mp-day${tone}`}>
            <input type="number" min={0} inputMode="numeric" autoFocus aria-label={`${detail.name}, ${shortDate(day.iso)}`} value={count ?? ""} onFocus={(event) => event.target.select()}
              onChange={(event) => { const value = wholeNumber(event.target.value); edit(detail.id, (item) => withDetailDay(item, day.iso, value)); }}
              onBlur={() => setCell((value) => (value === day.iso ? null : value))}
              onKeyDown={(event) => { if (event.key === "Escape") setCell(null); else if (event.key === "Enter" || event.key === "Tab") { event.preventDefault(); step(day.iso, event.shiftKey ? -1 : 1); } }} />
          </td>;
          return <td key={day.iso} className={`mp-day${tone}${canEdit ? " is-click" : ""}`} onClick={canEdit ? () => setCell(day.iso) : undefined}>{count ?? ""}</td>;
        })}
      </tr>
      {open && canEdit && <tr className="mp-detail"><td className="mp-no" /><td className="mp-runs-cell" colSpan={days.length + 1}><RunEditor detail={detail} firstDay={days[0]?.iso ?? ""} edit={edit} /></td></tr>}
    </>
  );
});

/** Chép công việc và detail từ khu vực (zone) khác. */
function CopyForm(props: { setup: ManpowerSetup; details: readonly ManpowerDetail[]; targetId: string; onApply: (setup: ManpowerSetup, details: ManpowerDetail[], count: number) => void; onClose: () => void }) {
  const { setup, details, targetId } = props;
  const sources = setup.areas.filter((area) => details.some((item) => item.areaId === area.id));
  const [areaId, setAreaId] = useState((sources.find((area) => area.id !== targetId) ?? sources[0])?.id ?? "");
  const [zone, setZone] = useState("*");
  const [newZone, setNewZone] = useState("");
  const [withDays, setWithDays] = useState(false);
  const zones = [...new Set(details.filter((item) => item.areaId === areaId).map((item) => item.zone))];
  const apply = () => {
    const done = copyDetails(setup, details, { areaId, zone: zone === "*" ? null : zones[Number(zone)] ?? null }, { areaId: targetId, zone: newZone.trim() || null }, withDays, uid);
    props.onApply(done.setup, done.details, done.count);
  };
  return (
    <span className="mp-run-form">
      <label>Chép từ <select value={areaId} onChange={(event) => { setAreaId(event.target.value); setZone("*"); }}>{sources.map((area) => <option key={area.id} value={area.id}>{area.name}</option>)}</select></label>
      <select aria-label="Zone chép" value={zone} onChange={(event) => setZone(event.target.value)}><option value="*">Mọi zone</option>{zones.map((item, index) => <option key={item} value={index}>{item || "(không zone)"}</option>)}</select>
      <label>Đổi thành zone <input value={newZone} placeholder="giữ nguyên" maxLength={120} onChange={(event) => setNewZone(event.target.value)} /></label>
      <label><input type="checkbox" checked={withDays} onChange={(event) => setWithDays(event.target.checked)} /> Kèm ngày và số người</label>
      <button type="button" className="button" disabled={!areaId} onClick={apply}>Chép</button>
      <button type="button" className="button" onClick={props.onClose}>Đóng</button>
    </span>
  );
}

/** Chế độ Chi tiết (mẫu 2): mọi khu vực, công việc, detail trong các tháng đã chọn. */
export function DetailView(props: {
  setup: ManpowerSetup; details: readonly ManpowerDetail[]; from: string; to: string; canEdit: boolean;
  edit: EditDetail; onAdd: (areaId: string, taskId: string) => void; onCopy: (detail: ManpowerDetail) => void;
  onSetup: (setup: ManpowerSetup) => void; onCopied: (setup: ManpowerSetup, details: ManpowerDetail[], count: number) => void;
}) {
  const { setup, details, canEdit } = props;
  const months = useMemo(() => monthsBetween(props.from, props.to).map((month) => ({ month, days: monthDays(month) })), [props.from, props.to]);
  const days = useMemo(() => months.flatMap((item) => item.days), [months]);
  const [copyTo, setCopyTo] = useState("");
  const setTasks = (areaId: string, next: (tasks: ManpowerSetup["areas"][number]["tasks"]) => ManpowerSetup["areas"][number]["tasks"]) => props.onSetup({ ...setup, areas: setup.areas.map((area) => (area.id === areaId ? { ...area, tasks: next(area.tasks) } : area)) });
  return (
    <div className="table-scroll mp-scroll"><table className="mp-grid">
      <thead>
        <tr><th className="mp-no" rowSpan={2}>STT</th><th className="mp-name" rowSpan={2}>Khu vực / Công việc / Detail</th>{months.map((item) => <th key={item.month} colSpan={item.days.length}>{item.month.slice(5)}/{item.month.slice(0, 4)}</th>)}</tr>
        <tr>{days.map((day) => <th key={day.iso} className={`mp-day${day.sunday ? " is-sunday" : ""}`} title={shortDate(day.iso)}>{day.day}<small>{day.sunday ? "CN" : ""}</small></th>)}</tr>
      </thead>
      {setup.areas.map((area, index) => {
        const mine = details.filter((item) => item.areaId === area.id);
        return (
          <tbody key={area.id}>
            <tr className="mp-area">
              <td className="mp-no">{roman(index + 1)}</td>
              <td className="mp-name"><div className="mp-cell"><b className="mp-area-name">{area.name}</b>{canEdit && <span className="mp-actions"><button type="button" onClick={() => setCopyTo(copyTo === area.id ? "" : area.id)}>Chép detail…</button></span>}</div></td>
              {days.map((day) => <td key={day.iso} className={`mp-day${day.sunday ? " is-sunday" : ""}`}>{totalOn(mine, day.iso) || ""}</td>)}
            </tr>
            {copyTo === area.id && <tr className="mp-detail"><td className="mp-no" /><td className="mp-runs-cell" colSpan={days.length + 1}><CopyForm setup={setup} details={details} targetId={area.id} onApply={(next, list, count) => { setCopyTo(""); props.onCopied(next, list, count); }} onClose={() => setCopyTo("")} /></td></tr>}
            {area.tasks.map((task, taskIndex) => (
              <Fragment key={task.id}>
                <tr className="mp-task">
                  <td className="mp-no">{taskIndex + 1}</td>
                  <td className="mp-name"><div className="mp-cell">
                    <input className="mp-text" aria-label={`Công việc ${taskIndex + 1} của ${area.name}`} placeholder="Nhập công việc" title={task.name || undefined} value={task.name} maxLength={300} readOnly={!canEdit} onChange={(event) => { const name = event.target.value; setTasks(area.id, (tasks) => tasks.map((item) => (item.id === task.id ? { ...item, name } : item))); }} />
                    {canEdit && <button type="button" className="mp-add" disabled={!task.name.trim()} onClick={() => props.onAdd(area.id, task.id)}><Plus size={13} aria-hidden="true" /> Thêm detail</button>}
                  </div></td>
                  {days.map((day) => <td key={day.iso} className={`mp-day${day.sunday ? " is-sunday" : ""}`} />)}
                </tr>
                {mine.filter((item) => item.taskId === task.id).map((detail) => <DetailRow key={detail.id} detail={detail} days={days} canEdit={canEdit} edit={props.edit} onCopy={props.onCopy} />)}
              </Fragment>
            ))}
            {canEdit && <tr className="mp-detail"><td className="mp-no" /><td className="mp-name"><button type="button" className="mp-add" onClick={() => setTasks(area.id, (tasks) => [...tasks, { id: uid(), name: "" }])}><Plus size={13} aria-hidden="true" /> Thêm công việc</button></td><td colSpan={days.length} /></tr>}
          </tbody>
        );
      })}
      <tfoot><tr><td className="mp-no" /><td className="mp-name">TOTAL MAN POWER</td>{days.map((day) => <td key={day.iso} className={`mp-day${day.sunday ? " is-sunday" : ""}`}>{totalOn(details, day.iso) || ""}</td>)}</tr></tfoot>
    </table></div>
  );
}
