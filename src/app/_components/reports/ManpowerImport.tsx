"use client";
import { useState } from "react";
import { X } from "lucide-react";
import type { ManpowerSetup } from "../../../modules/projects/manpowerChart";
import { sameName, type ManpowerDetail } from "../../../modules/projects/manpowerDetail";
import { suggestArea, worksOf, type DetailMapping, type ParsedDetails, type ParsedFile } from "../../../modules/projects/manpowerImport";

const NEW = "";
const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;

/** Ghép sẵn: khu vực theo tên / số tầng, công việc theo tên. */
function firstMapping(parsed: ParsedDetails, setup: ManpowerSetup): DetailMapping {
  const used = new Set<string>();
  const areas = parsed.areas.map((area) => {
    const id = suggestArea(area.name, setup.areas);
    if (!id || used.has(id)) return null;
    used.add(id);
    return id;
  });
  return { areas, tasks: parsed.areas.map((area, index) => tasksFor(area, setup, areas[index] ?? null)) };
}
function tasksFor(area: ParsedDetails["areas"][number], setup: ManpowerSetup, areaId: string | null): Record<string, string> {
  const own = setup.areas.find((item) => item.id === areaId);
  return Object.fromEntries(worksOf(area).flatMap((work) => { const task = own?.tasks.find((item) => sameName(item.name, work)); return task ? [[work, task.id]] : []; }));
}

/** Xem trước file Excel đọc được; người dùng bấm "Đưa vào bảng" rồi mới Lưu. */
export function ManpowerImport(props: { parsed: ParsedFile; fileName: string; setup: ManpowerSetup; details: readonly ManpowerDetail[]; onApply: (mapping: DetailMapping | null) => void; onClose: () => void }) {
  const { parsed, setup, details } = props;
  const [mapping, setMapping] = useState<DetailMapping | null>(() => (parsed.kind === "details" ? firstMapping(parsed, setup) : null));
  const replaced = mapping ? details.filter((item) => mapping.areas.includes(item.areaId)).length : 0;
  const chosen = mapping?.areas.filter((id) => id !== null) ?? [];
  const twice = new Set(chosen).size !== chosen.length;
  const dates = parsed.kind === "details" ? parsed.areas.flatMap((area) => area.rows.flatMap((row) => Object.keys(row.days))).sort() : [];
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>Nhập từ Excel: {props.fileName}</h2><button type="button" className="button" aria-label="Đóng phần nhập" onClick={props.onClose}><X size={15} aria-hidden="true" /></button></div>
      {parsed.kind === "chart" ? (
        <>
          <p>Mẫu Manpower Chart tháng <b>{monthLabel(parsed.month)}</b> (sheet {parsed.sheet}): {parsed.areas.length} khu vực, {parsed.areas.reduce((sum, area) => sum + area.tasks.length, 0)} công việc. Khu vực, công việc mới được thêm vào thiết lập; bảng tháng {monthLabel(parsed.month)} được thay bằng nội dung file.</p>
          <ul className="mp-list">{parsed.areas.map((area, index) => (
            <li key={index}><b>{area.name}</b>: {Object.keys(area.counts).length} ngày có số người{area.tasks.length > 0 && <ul>{area.tasks.map((task, at) => <li key={at}>{task.name} <span className="muted">{task.from === null ? "(chưa có ngày)" : `(ngày ${task.from}–${task.to})`}</span></li>)}</ul>}</li>
          ))}</ul>
        </>
      ) : mapping && (
        <>
          <p>Mẫu chi tiết (sheet {parsed.sheet}): {parsed.areas.length} khu vực, {parsed.areas.reduce((sum, area) => sum + area.rows.length, 0)} detail{dates.length > 0 && <>, từ tháng <b>{monthLabel(dates[0]!)}</b> đến <b>{monthLabel(dates.at(-1)!)}</b></>}. Chọn khu vực và công việc của dự án ứng với từng dòng.</p>
          <div className="table-scroll"><table>
            <thead><tr><th>Trong file</th><th>Khu vực của dự án</th><th>Hạng mục → Công việc</th></tr></thead>
            <tbody>{parsed.areas.map((area, index) => {
              const own = setup.areas.find((item) => item.id === mapping.areas[index]);
              return (
                <tr key={index} className="mp-map">
                  <td><b>{area.name}</b><br /><span className="muted">{area.rows.length} detail</span></td>
                  <td><select aria-label={`Khu vực cho ${area.name}`} value={mapping.areas[index] ?? NEW} onChange={(event) => { const id = event.target.value || null; setMapping({ areas: mapping.areas.map((item, at) => (at === index ? id : item)), tasks: mapping.tasks.map((item, at) => (at === index ? tasksFor(area, setup, id) : item)) }); }}>
                    <option value={NEW}>Tạo khu vực mới “{area.name}”</option>
                    {setup.areas.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                  </select></td>
                  <td>{worksOf(area).map((work) => (
                    <label key={work} className="mp-map-work"><span>{work}</span>
                      {own?.tasks.length ? <select value={mapping.tasks[index]?.[work] ?? NEW} onChange={(event) => { const id = event.target.value; setMapping({ ...mapping, tasks: mapping.tasks.map((item, at) => { if (at !== index) return item; const next = { ...item }; if (id) next[work] = id; else delete next[work]; return next; }) }); }}>
                        <option value={NEW}>Tạo công việc cùng tên</option>
                        {own.tasks.map((task) => <option key={task.id} value={task.id}>{task.name}</option>)}
                      </select> : <span className="muted">tạo công việc cùng tên</span>}
                    </label>
                  ))}</td>
                </tr>
              );
            })}</tbody>
          </table></div>
          {replaced > 0 && <p className="warn-text">{replaced} detail đang có của các khu vực được ghép sẽ được thay bằng file.</p>}
          {twice && <p className="warn-text">Hai khu vực trong file đang ghép vào cùng một khu vực của dự án: detail của cả hai được gộp lại.</p>}
        </>
      )}
      {parsed.notes.length > 0 && <ul className="mp-list warn-text">{parsed.notes.map((note) => <li key={note}>{note}</li>)}</ul>}
      <div className="button-row">
        <button type="button" className="button primary" onClick={() => props.onApply(mapping)}>Đưa vào bảng</button>
        <button type="button" className="button" onClick={props.onClose}>Bỏ</button>
        <small className="muted">Chưa lưu cho tới khi bấm Lưu.</small>
      </div>
    </section>
  );
}
