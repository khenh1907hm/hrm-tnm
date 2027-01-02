"use client";
import { useEffect, useMemo, useState } from "react";
import { Users } from "lucide-react";
import { normalizeText } from "../../../lib/text";
import { MEMBER_ROLE_LABELS, type Project, type ProjectMember } from "../../../modules/projects/types";
import { formatWorkdays, toWorkdays } from "../../../modules/projects/workdays";
import { Avatar, initialsOf } from "../Avatar";
import { routePath } from "../routes";
import { formatDateVn } from "./ProjectsPage";
import type { TabProps } from "./ProjectDetail";
import { errorMessage } from "./projectShared";
import { teamLabel } from "./TimesheetEntry";

/** Nhân sự → Danh sách: tìm, lọc người của dự án (gồm người đã rời) và xem các dự án họ đã qua. */
export function PeopleTab({ store, data, viewer, employees, setNotice }: TabProps) {
  const { members, project, today } = data;
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("");
  const [team, setTeam] = useState("*");
  const [state, setState] = useState<"" | "in" | "out">("");
  const [picked, setPicked] = useState<string | null>(null);
  const [history, setHistory] = useState<{ memberships: ProjectMember[]; projects: Map<string, Project> } | null>(null);
  const ids = useMemo(() => [...new Set(members.map((member) => member.employeeId))].sort().join(","), [members]);

  useEffect(() => {
    let active = true;
    void Promise.all([store.listMembershipsFor(ids ? ids.split(",") : []), store.listProjects()]).then(
      ([memberships, projects]) => { if (active) setHistory({ memberships, projects: new Map(projects.map((item) => [item.id, item])) }); },
      (error: unknown) => { if (active) { setHistory({ memberships: [], projects: new Map() }); setNotice(errorMessage(error), "error"); } },
    );
    return () => { active = false; };
  }, [store, ids, setNotice]);

  const inNow = (member: ProjectMember) => !member.leftOn || member.leftOn >= today;
  const roles = [...new Set(members.map((member) => member.role))];
  const teams = [...new Set(members.map((member) => member.team))].sort((a, b) => a.localeCompare(b, "vi"));
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const shown = members
    .filter((member) => (!role || member.role === role) && (team === "*" || member.team === team) && (!state || (state === "in") === inNow(member))
      && tokens.every((token) => normalizeText(`${member.employeeCode} ${member.displayName}`).includes(token)))
    .sort((a, b) => Number(inNow(b)) - Number(inNow(a)) || a.displayName.localeCompare(b.displayName, "vi"));
  const days = useMemo(() => {
    const sum = new Map<string, number>();
    for (const sheet of data.timesheets) if (sheet.status === "approved") for (const line of sheet.lines) sum.set(line.employeeId, (sum.get(line.employeeId) ?? 0) + line.regularHours + line.otHours);
    return sum;
  }, [data.timesheets]);

  const person = shown.find((member) => member.id === picked) ?? shown[0] ?? null;
  const passed = person && history ? history.memberships.filter((item) => item.employeeId === person.employeeId).sort((a, b) => b.joinedOn.localeCompare(a.joinedOn)) : null;
  const elsewhere = (employeeId: string) => new Set((history?.memberships ?? []).filter((item) => item.employeeId === employeeId && item.projectId !== project.id).map((item) => item.projectId)).size;
  const filtered = Boolean(tokens.length || role || team !== "*" || state);

  return (
    <div className="pj-people">
      <section className="panel pj-section" aria-labelledby="pj-people-title">
        <div className="pj-section-head">
          <h2 id="pj-people-title"><Users className="ico" size={18} aria-hidden="true" /> Nhân sự của dự án</h2>
          <small className="muted" role="status">{filtered ? `Tìm thấy ${shown.length} trong ${members.length} người` : `${members.filter(inNow).length} người đang làm, ${members.filter((member) => !inNow(member)).length} người đã rời`}</small>
        </div>
        <div className="pj-toolbar">
          <input type="search" placeholder="Tìm theo tên hoặc mã nhân viên" aria-label="Tìm theo tên hoặc mã nhân viên" value={query} onChange={(event) => setQuery(event.target.value)} />
          <select aria-label="Vai trò" value={role} onChange={(event) => setRole(event.target.value)}><option value="">Mọi vai trò</option>{roles.map((item) => <option key={item} value={item}>{MEMBER_ROLE_LABELS[item]}</option>)}</select>
          {teams.length > 1 && <select aria-label="Tổ" value={team} onChange={(event) => setTeam(event.target.value)}><option value="*">Mọi tổ</option>{teams.map((item) => <option key={item} value={item}>{teamLabel(item)}</option>)}</select>}
          <select aria-label="Trạng thái" value={state} onChange={(event) => setState(event.target.value as typeof state)}><option value="">Mọi trạng thái</option><option value="in">Đang làm</option><option value="out">Đã rời</option></select>
        </div>
        {!shown.length ? <p className="muted">{members.length ? "Không có ai khớp bộ lọc. Thử bỏ bớt bộ lọc hoặc gõ ít chữ hơn." : "Dự án chưa có người. Thêm người ở mục Sơ đồ & thành viên."}</p> : (
          <div className="table-scroll">
            <table className="pj-table">
              <thead><tr><th>Nhân sự</th><th>Vai trò, tổ</th><th>Ngày vào</th><th>Ngày rời</th>{viewer.seesWorkdays && <th className="pj-num">Công đã duyệt</th>}<th className="pj-num">Dự án khác</th><th>Trạng thái</th></tr></thead>
              <tbody>{shown.map((member) => (
                <tr key={member.id} className={person?.id === member.id ? "is-picked" : undefined}>
                  <td><button type="button" className="pj-person" aria-pressed={person?.id === member.id} onClick={() => setPicked(member.id)}>
                    <Avatar employeeId={store.mode === "live" ? member.employeeId : null} text={initialsOf(member.displayName)} className="pj-person-face" />
                    <span><b>{member.displayName}</b><small className="muted">{member.employeeCode}</small></span>
                  </button></td>
                  <td>{MEMBER_ROLE_LABELS[member.role]}<small className="muted">{teamLabel(member.team)}</small></td><td>{formatDateVn(member.joinedOn)}</td><td>{formatDateVn(member.leftOn)}</td>
                  {viewer.seesWorkdays && <td className="pj-num">{formatWorkdays(toWorkdays(days.get(member.employeeId) ?? 0, project.stdHours))}</td>}
                  <td className="pj-num">{history ? elsewhere(member.employeeId) : "…"}</td>
                  <td><span className={`pill ${inNow(member) ? "ok" : ""}`}>{inNow(member) ? "Đang làm" : "Đã rời"}</span></td>
                </tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      {person && (
        <section className="panel pj-section" aria-label={`Các dự án ${person.displayName} đã qua`}>
          <div className="pj-person">
            <Avatar employeeId={store.mode === "live" ? person.employeeId : null} text={initialsOf(person.displayName)} className="pj-person-face" />
            <span><b>{person.displayName}</b><small className="muted">{person.employeeCode}</small></span>
          </div>
          <h2>Các dự án đã qua</h2>
          {!passed ? <p className="muted">Đang tải…</p> : (
            <ol className="pj-passed">{passed.map((item) => {
              const place = history?.projects.get(item.projectId);
              const now = inNow(item);
              return <li key={item.id} className={now ? "is-now" : undefined}><b>{place ? `${place.code} - ${place.name}` : "Dự án khác"}</b>
                <small>{MEMBER_ROLE_LABELS[item.role]}{item.team ? `, ${teamLabel(item.team)}` : ""}</small><small>{formatDateVn(item.joinedOn)} đến {item.leftOn ? formatDateVn(item.leftOn) : "nay"}</small></li>;
            })}</ol>
          )}
          <small className="muted">Chỉ gồm các dự án bạn được xem.</small>
          {employees && <a className="button" href={routePath("employees", person.employeeId)}>Mở hồ sơ nhân sự</a>}
        </section>
      )}
    </div>
  );
}
