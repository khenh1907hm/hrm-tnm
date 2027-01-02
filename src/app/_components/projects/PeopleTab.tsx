"use client";
import { useEffect, useMemo, useState } from "react";
import { ChevronRight, FileArchive, FileDown, FileSpreadsheet, Users } from "lucide-react";
import { normalizeText } from "../../../lib/text";
import { defaultOrgChart, keyRoleHolders, linkKeyRoles, matchByName, type OrgChart } from "../../../modules/projects/orgChart";
import { isPersonIn, projectPeople, type ProjectPerson } from "../../../modules/projects/projectPeople";
import { MEMBER_ROLE_LABELS } from "../../../modules/projects/types";
import { formatWorkdays, toWorkdays } from "../../../modules/projects/workdays";
import { Avatar, initialsOf } from "../Avatar";
import { SkeletonDetail } from "../Skeleton";
import { useUrlParam } from "../urlParams";
import { PersonProfile } from "./PersonProfile";
import { useProjectPeopleExport } from "./ProjectDossierExport";
import { formatDateVn } from "./ProjectsPage";
import type { TabProps } from "./ProjectDetail";
import { errorMessage, type EmployeeOption } from "./projectShared";
import { teamLabel } from "./TimesheetEntry";

const newId = () => crypto.randomUUID();

/** Nhân sự → Danh sách: thành viên dự án và mọi người trên sơ đồ tổ chức; bấm một người để xem và xuất hồ sơ. */
export function PeopleTab({ store, data, viewer, actor, employees, setNotice }: TabProps) {
  const { members, project, today } = data;
  const [query, setQuery] = useState("");
  const [title, setTitle] = useState("");
  const [team, setTeam] = useState("*");
  const [state, setState] = useState<"" | "in" | "out">("");
  const [opened, setOpened] = useUrlParam("nguoi");
  const [ready, setReady] = useState(false);
  // Xuất nhiều người: mặc định tất cả người đang hiện; "Tự chọn" thì tick từng người
  const [picking, setPicking] = useState(false);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [exporting, setExporting] = useState(false);
  const { source: exportSource, dialog: exportDialog } = useProjectPeopleExport({ employees, isLead: viewer.isLead, actor, setNotice });
  const [chart, setChart] = useState<OrgChart | null>(null);

  useEffect(() => {
    let active = true;
    const load = async () => {
      const [saved, template] = await Promise.all([store.getOrgChart(project.id), store.getOrgTemplate().catch(() => null)]);
      // Chưa lưu sơ đồ: lấy đúng sơ đồ mẫu đang hiện ở mục Sơ đồ & thành viên
      const shown = saved ?? linkKeyRoles(defaultOrgChart(newId, project, today, template), keyRoleHolders(members, project.pmEmployeeId, today), newId);
      if (active) setChart(shown);
      // Ô chỉ ghi tên: tìm hồ sơ cùng tên (như khi mở sơ đồ) để xem và xuất được
      const search = (text: string): Promise<EmployeeOption[]> => employees ? employees.search(text) : store.orgChartPeople(text);
      const links = new Map(await Promise.all(shown.people.filter((box) => !box.employeeId && box.name.trim()).map(async (box) => [box.id, matchByName(box.name, await search(box.name).catch(() => []))?.id ?? null] as const)));
      if (active && [...links.values()].some(Boolean)) setChart({ ...shown, people: shown.people.map((box) => ({ ...box, employeeId: box.employeeId ?? links.get(box.id) ?? null })) });
    };
    void load().catch((error: unknown) => { if (active) setNotice(errorMessage(error), "error"); }).finally(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, [store, project, members, today, employees, setNotice]);

  const people = useMemo(() => projectPeople(members, chart, today), [members, chart, today]);
  const days = useMemo(() => {
    const sum = new Map<string, number>();
    for (const sheet of data.timesheets) if (sheet.status === "approved") for (const line of sheet.lines) sum.set(line.employeeId, (sum.get(line.employeeId) ?? 0) + line.regularHours + line.otHours);
    return sum;
  }, [data.timesheets]);
  const workdays = (person: ProjectPerson) => person.member ? formatWorkdays(toWorkdays(days.get(person.member.employeeId) ?? 0, project.stdHours)) : "—";

  const person = opened ? people.find((item) => item.key === opened) ?? people.find((item) => `o:${item.name.toLocaleUpperCase("vi")}` === opened) : undefined;
  // Mở thẳng bằng đường dẫn: chờ sơ đồ tải xong mới biết có người này không
  if (opened && !person && !ready) return <SkeletonDetail label="Đang tải hồ sơ…" />;
  if (person) {
    const facts: [string, string][] = [
      ["Chức vụ", person.title],
      ["Sơ đồ tổ chức", person.onChart ? "Có trên sơ đồ" : "Chưa có trên sơ đồ"],
      ...(person.phone ? [["Điện thoại", person.phone] as [string, string]] : []),
      ...(person.email ? [["Email", person.email] as [string, string]] : []),
      ...(person.member ? [
        ["Vai trò", MEMBER_ROLE_LABELS[person.member.role]], ["Tổ", teamLabel(person.member.team)], ["Ngày vào", formatDateVn(person.member.joinedOn)], ["Ngày rời", formatDateVn(person.member.leftOn)],
        ...(viewer.seesWorkdays ? [["Công đã duyệt", workdays(person)]] : []),
      ] as [string, string][] : []),
    ];
    return <PersonProfile key={person.key} person={person} facts={facts} actor={actor} isLead={viewer.isLead} employees={employees} setNotice={setNotice} onBack={() => setOpened(null)} />;
  }

  const titles = [...new Set(people.map((item) => item.title))].sort((a, b) => a.localeCompare(b, "vi"));
  const teams = [...new Set(members.map((member) => member.team))].sort((a, b) => a.localeCompare(b, "vi"));
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const inNow = (item: ProjectPerson) => isPersonIn(item, today);
  const shown = people.filter((item) => (!title || item.title === title) && (team === "*" || item.member?.team === team) && (!state || (state === "in") === inNow(item))
    && tokens.every((token) => normalizeText(`${item.code} ${item.name}`).includes(token)));
  const filtered = Boolean(tokens.length || title || team !== "*" || state);
  const gone = people.filter((item) => !inNow(item)).length;
  // Chỉ người đã gắn hồ sơ mới xuất được; đã tick thì vẫn giữ khi đổi bộ lọc
  const canExport = Boolean(exportSource?.exportPeople) && people.length > 0;
  const selectable = shown.filter((item) => item.employeeId);
  const chosen = picking ? people.filter((item) => item.employeeId && ticked.has(item.key)) : selectable;
  const noProfile = picking ? 0 : shown.length - selectable.length;
  const allTicked = selectable.length > 0 && selectable.every((item) => ticked.has(item.key));
  const tick = (items: readonly ProjectPerson[], on: boolean) => setTicked((current) => { const next = new Set(current); for (const item of items) if (on) next.add(item.key); else next.delete(item.key); return next; });
  const runExport = async (kind: "roster" | "profile" | "certs") => {
    const ids = [...new Set(chosen.map((item) => item.employeeId!))];
    setExporting(true);
    try {
      if (kind === "roster") { await exportSource!.exportRoster!(ids); return; }
      const count = await exportSource!.exportPeople!(ids, kind === "profile");
      if (!count) setNotice("Không có hồ sơ nào xuất được: những người này đã nghỉ việc hoặc hồ sơ đã lưu trữ.", "error");
      else if (count < ids.length) setNotice(`${ids.length - count} người bị bỏ qua: đã nghỉ việc hoặc hồ sơ đã lưu trữ.`);
    } catch (error) { setNotice(errorMessage(error), "error"); } finally { setExporting(false); }
  };

  return (
    <section className="panel pj-section pj-people" aria-labelledby="pj-people-title">
      <div className="pj-section-head">
        <h2 id="pj-people-title"><Users className="ico" size={18} aria-hidden="true" /> Nhân sự của dự án</h2>
        <small className="muted" role="status">{filtered ? `Tìm thấy ${shown.length} trong ${people.length} người` : `${people.length - gone} người đang làm${gone ? `, ${gone} người đã rời` : ""}`}</small>
      </div>
      <div className="pj-toolbar">
        <input type="search" placeholder="Tìm theo tên hoặc mã nhân viên" aria-label="Tìm theo tên hoặc mã nhân viên" value={query} onChange={(event) => setQuery(event.target.value)} />
        <select aria-label="Chức vụ" value={title} onChange={(event) => setTitle(event.target.value)}><option value="">Mọi chức vụ</option>{titles.map((item) => <option key={item}>{item}</option>)}</select>
        {teams.length > 1 && <select aria-label="Tổ" value={team} onChange={(event) => setTeam(event.target.value)}><option value="*">Mọi tổ</option>{teams.map((item) => <option key={item} value={item}>{teamLabel(item)}</option>)}</select>}
        <select aria-label="Trạng thái" value={state} onChange={(event) => setState(event.target.value as typeof state)}><option value="">Mọi trạng thái</option><option value="in">Đang làm</option><option value="out">Đã rời</option></select>
      </div>
      {canExport && (
        <div className="pj-people-export" role="group" aria-label="Xuất hồ sơ nhân sự">
          <div className="pj-people-scope" role="radiogroup" aria-label="Người cần xuất">
            <label><input type="radio" name="people-scope" checked={!picking} onChange={() => setPicking(false)} /> {filtered ? "Tất cả người đang lọc" : "Chọn hết"} ({selectable.length})</label>
            <label><input type="radio" name="people-scope" checked={picking} onChange={() => setPicking(true)} /> Tự chọn người{picking ? ` (${chosen.length})` : ""}</label>
          </div>
          <div className="pj-people-actions">
            {exportSource?.exportRoster && <button type="button" className="button" disabled={exporting || !chosen.length} onClick={() => void runExport("roster")}><FileSpreadsheet className="ico" size={16} aria-hidden="true" /> Xuất Excel thông tin</button>}
            <button type="button" className="button" disabled={exporting || !chosen.length} onClick={() => void runExport("certs")}><FileArchive className="ico" size={16} aria-hidden="true" /> Tải thư mục chứng chỉ</button>
            <button type="button" className="button primary" disabled={exporting || !chosen.length} onClick={() => void runExport("profile")}><FileDown className="ico" size={16} aria-hidden="true" /> Xuất hồ sơ theo mẫu</button>
          </div>
          {picking && !chosen.length ? <small className="muted">Tick ô ở đầu dòng để chọn người cần xuất.</small>
            : noProfile > 0 && <small className="muted">{noProfile} người chưa gắn hồ sơ nên không xuất được.</small>}
        </div>
      )}
      {!shown.length ? <p className="muted">{people.length ? "Không có ai khớp bộ lọc. Thử bỏ bớt bộ lọc hoặc gõ ít chữ hơn." : "Dự án chưa có người. Thêm người ở mục Sơ đồ & thành viên."}</p> : (
        <div className="table-scroll">
          <table className="pj-table">
            <thead><tr>{canExport && picking && <th className="select-col"><input type="checkbox" aria-label="Chọn tất cả người đang hiện" checked={allTicked} disabled={!selectable.length} ref={(element) => { if (element) element.indeterminate = !allTicked && selectable.some((item) => ticked.has(item.key)); }} onChange={(event) => tick(selectable, event.target.checked)} /></th>}<th>Nhân sự</th><th>Chức vụ, tổ</th><th>Sơ đồ tổ chức</th><th>Ngày vào</th><th>Ngày rời</th>{viewer.seesWorkdays && <th className="pj-num">Công đã duyệt</th>}<th>Trạng thái</th><th><span className="sr-only">Mở hồ sơ</span></th></tr></thead>
            <tbody>{shown.map((item) => (
              <tr key={item.key} className={canExport && picking && ticked.has(item.key) ? "row-selected" : undefined} onClick={() => setOpened(item.key)}>
                {canExport && picking && <td className="select-col" onClick={(event) => event.stopPropagation()}><input type="checkbox" aria-label={`Chọn ${item.name}`} title={item.employeeId ? undefined : "Chưa gắn hồ sơ nên không xuất được"} disabled={!item.employeeId} checked={Boolean(item.employeeId) && ticked.has(item.key)} onChange={(event) => tick([item], event.target.checked)} /></td>}
                {/* Bấm đâu trên dòng cũng mở hồ sơ; nút để dùng được bằng bàn phím */}
                <td><button type="button" className="pj-person" title={`Xem hồ sơ ${item.name}`}>
                  <Avatar employeeId={store.mode === "live" ? item.employeeId : null} text={initialsOf(item.name)} className="pj-person-face" />
                  <span><b>{item.name}</b><small className="muted">{item.code || (item.employeeId ? "" : "Chưa gắn hồ sơ")}</small></span>
                </button></td>
                <td>{item.title}{item.member && <small className="muted">{teamLabel(item.member.team)}</small>}</td>
                <td>{item.onChart ? "Có" : "—"}</td>
                <td>{item.member ? formatDateVn(item.member.joinedOn) : "—"}</td><td>{item.member ? formatDateVn(item.member.leftOn) : "—"}</td>
                {viewer.seesWorkdays && <td className="pj-num">{workdays(item)}</td>}
                <td><span className={`pill ${inNow(item) ? "ok" : ""}`}>{inNow(item) ? "Đang làm" : "Đã rời"}</span></td>
                <td><ChevronRight size={16} aria-hidden="true" /></td>
              </tr>
            ))}</tbody>
          </table>
        </div>
      )}
      {exportDialog}
    </section>
  );
}
