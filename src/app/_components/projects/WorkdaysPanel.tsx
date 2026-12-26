"use client";
import { useMemo, useState } from "react";
import { flattenTimesheets } from "../../../modules/projects/reports";
import { openingDaysOf } from "../../../modules/projects/openingHours";
import { cumulativeWorkdays, formatWorkdays, toWorkdays, type PersonWorkdays } from "../../../modules/projects/workdays";
import type { ProjectData } from "./ProjectDetail";
import { teamLabel } from "./TimesheetEntry";

/** Ngày công và tăng ca lũy kế từng người (SM / Chỉ huy trưởng, PM), tính bằng công thay vì giờ. */
export function WorkdaysPanel({ data }: { data: ProjectData }) {
  const [asOf, setAsOf] = useState(data.today);
  const [team, setTeam] = useState("*");
  const std = data.project.stdHours;
  const rows = useMemo(() => cumulativeWorkdays(flattenTimesheets(data.timesheets, []), data.members, asOf), [data.timesheets, data.members, asOf]);
  const teams = [...new Set(rows.map((row) => row.team))];
  const shown = team === "*" ? rows : rows.filter((row) => row.team === team);
  const days = (hours: number) => formatWorkdays(toWorkdays(hours, std));
  const sum = (pick: (row: PersonWorkdays) => number) => shown.reduce((total, row) => total + pick(row), 0);
  const opening = openingDaysOf(data.project);
  const pending = sum((row) => row.pendingHours);
  return (
    <section className="panel pj-section" aria-labelledby="wd-title">
      <div className="pj-section-head">
        <h2 id="wd-title">Ngày công lũy kế</h2>
        <div className="pj-toolbar">
          <label className="wd-date">Tính đến hết ngày <input type="date" value={asOf} max={data.today} onChange={(event) => event.target.value && setAsOf(event.target.value)} /></label>
          {teams.length > 1 && <select aria-label="Tổ" value={team} onChange={(event) => setTeam(event.target.value)}><option value="*">Tất cả tổ</option>{teams.map((item) => <option key={item} value={item}>{teamLabel(item)}</option>)}</select>}
        </div>
      </div>
      <div className="pj-kpis">
        <div className="pj-kpi"><span>Ngày công lũy kế</span><b>{days(sum((row) => row.totalHours))}</b><small>từ đầu dự án</small></div>
        <div className="pj-kpi"><span>Tăng ca lũy kế</span><b>{days(sum((row) => row.totalOt))}</b><small>công, chưa nhân hệ số</small></div>
        <div className="pj-kpi"><span>Tháng {Number(asOf.slice(5, 7))}</span><b>{days(sum((row) => row.monthHours))}</b><small>công · tăng ca {days(sum((row) => row.monthOt))} công</small></div>
      </div>
      {!shown.length ? <p className="muted">Chưa có ai trong dự án tính đến ngày này.</p> : (
        <div className="table-scroll">
          <table className="pj-table">
            <thead><tr><th>Mã</th><th>Họ tên</th><th>Tổ</th><th className="pj-num">Công tháng {Number(asOf.slice(5, 7))}</th><th className="pj-num">Tăng ca tháng {Number(asOf.slice(5, 7))}</th><th className="pj-num">Công lũy kế</th><th className="pj-num">Tăng ca lũy kế</th><th className="pj-num">Tổng công</th></tr></thead>
            <tbody>{shown.map((row) => (
              <tr key={row.employeeId}>
                <td>{row.code}</td><td>{row.name}</td><td>{row.team ? teamLabel(row.team) : ""}</td>
                <td className="pj-num">{days(row.monthHours)}</td><td className="pj-num">{days(row.monthOt)}</td>
                <td className="pj-num">{days(row.totalHours)}</td><td className="pj-num">{days(row.totalOt)}</td><td className="pj-num"><b>{days(row.totalHours + row.totalOt)}</b></td>
              </tr>
            ))}</tbody>
            <tfoot><tr><td /><td>Tổng ({shown.length} người)</td><td /><td className="pj-num">{days(sum((row) => row.monthHours))}</td><td className="pj-num">{days(sum((row) => row.monthOt))}</td><td className="pj-num">{days(sum((row) => row.totalHours))}</td><td className="pj-num">{days(sum((row) => row.totalOt))}</td><td className="pj-num">{days(sum((row) => row.totalHours + row.totalOt))}</td></tr></tfoot>
          </table>
        </div>
      )}
      <small className="muted">1 công = {std.toLocaleString("vi-VN")} giờ. Lấy từ phiếu công đã gửi và đã duyệt{pending > 0 ? `; trong đó ${days(pending)} công chưa duyệt` : ""}.{opening > 0 ? ` Chưa gồm ${formatWorkdays(opening)} công nhập trước của cả dự án (không chia được theo người).` : ""}</small>
    </section>
  );
}
