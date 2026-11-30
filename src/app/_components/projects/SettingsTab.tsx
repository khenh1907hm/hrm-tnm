"use client";
import { useCallback, useEffect, useState } from "react";
import { HardHat, KeyRound, Pencil, Plus, Save, UserCog, X } from "lucide-react";
import { isLink } from "../../../lib/mapsLink";
import { MEMBER_ROLE_LABELS, PROJECT_STATUS_LABELS, type MemberRole, type MyProjectAccess, type ProjectMember, type PurchaseAccess } from "../../../modules/projects/types";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Notify } from "../Toast";
import type { TabProps } from "./ProjectDetail";
import { EmployeePicker, formatDateVn } from "./ProjectsPage";
import { errorMessage, type EmployeeOption, type EmployeeSource } from "./projectShared";

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];
const active = (member: ProjectMember, today: string) => !member.leftOn || member.leftOn >= today;

/**
 * Cài đặt riêng của một dự án: nhân sự chủ chốt (PM, Chỉ huy trưởng) và thông tin chung.
 * PM lưu ở dự án (pmEmployeeId) và là thành viên vai trò PM; Chỉ huy trưởng là thành viên vai trò "commander".
 * Dự án có thể có nhiều PM (cùng quyền); PM chính là người lưu ở dự án. Chỉ huy trưởng: một người.
 * Đổi / bỏ người: người cũ chuyển về vai trò Thành viên (không xóa, giữ lịch sử chấm công).
 */
export function SettingsTab(props: TabProps & { onEditInfo: () => void }) {
  const { store, data, viewer, setNotice } = props;
  const { project, members, today } = data;
  const canEdit = viewer.canEditProject;
  const holder = (role: MemberRole) => members.find((member) => member.role === role && active(member, today)) ?? null;
  const pm = members.find((member) => member.employeeId === project.pmEmployeeId && active(member, today)) ?? holder("pm");
  const commander = holder("commander");
  /** Mọi PM đang làm, PM chính đứng đầu. */
  const pms = [...(pm ? [pm] : []), ...members.filter((member) => member.role === "pm" && active(member, today) && member.id !== pm?.id && member.employeeId !== pm?.employeeId)];
  const [editing, setEditing] = useState<MemberRole | null>(null);
  const [picked, setPicked] = useState<EmployeeOption | null>(null);
  const [busy, setBusy] = useState(false);

  /** Gán một người vào vai trò: người đang giữ vai trò về Thành viên; người được chọn là thành viên thì đổi vai trò, chưa thì thêm mới. */
  const assign = async (role: "pm" | "commander", option: EmployeeOption) => {
    setBusy(true);
    try {
      for (const member of members.filter((item) => item.role === role && active(item, today) && item.employeeId !== option.id)) {
        await store.saveMember({ ...member, role: "member" });
      }
      const existing = members.find((member) => member.employeeId === option.id && active(member, today));
      if (existing) {
        if (existing.role !== role) await store.saveMember({ ...existing, role });
      } else {
        await store.saveMember({ projectId: project.id, employeeId: option.id, displayName: option.name, employeeCode: option.code, role, parentId: role === "pm" ? null : pm?.id ?? null, team: "", subcontractId: null, joinedOn: today, leftOn: null });
      }
      if (role === "pm") {
        const input: Partial<typeof project> = { ...project, pmEmployeeId: option.id };
        delete input.updatedAt;
        await store.saveProject(input as Parameters<typeof store.saveProject>[0]);
      }
      setEditing(null); setPicked(null);
      await props.reload();
      setNotice(`Đã đặt ${MEMBER_ROLE_LABELS[role]}: ${option.name}.`, "success");
    } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };

  const saveProjectPm = async (employeeId: string | null) => {
    const input: Partial<typeof project> = { ...project, pmEmployeeId: employeeId };
    delete input.updatedAt;
    await store.saveProject(input as Parameters<typeof store.saveProject>[0]);
  };
  /** Thêm một PM nữa (không bỏ PM đang có). Dự án chưa có PM chính thì người này là PM chính. */
  const addPm = async (option: EmployeeOption) => {
    setBusy(true);
    try {
      const existing = members.find((member) => member.employeeId === option.id && active(member, today));
      if (existing) { if (existing.role !== "pm") await store.saveMember({ ...existing, role: "pm" }); }
      else await store.saveMember({ projectId: project.id, employeeId: option.id, displayName: option.name, employeeCode: option.code, role: "pm", parentId: null, team: "", subcontractId: null, joinedOn: today, leftOn: null });
      if (!project.pmEmployeeId) await saveProjectPm(option.id);
      setEditing(null); setPicked(null);
      await props.reload();
      setNotice(`Đã thêm PM: ${option.name}.`, "success");
    } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  /** Bỏ một PM (về Thành viên). Bỏ PM chính thì PM còn lại đầu tiên thành PM chính. */
  const removePm = async (person: ProjectMember) => {
    if (!window.confirm(`Bỏ ${person.displayName} khỏi vai trò PM? (vẫn là thành viên dự án)`)) return;
    setBusy(true);
    try {
      await store.saveMember({ ...person, role: "member" });
      if (person.employeeId === project.pmEmployeeId) await saveProjectPm(pms.find((item) => item.id !== person.id)?.employeeId ?? null);
      await props.reload();
      setNotice(`Đã bỏ PM: ${person.displayName}.`, "success");
    } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  /** Đặt một PM làm PM chính (người nhận mặc định, hiện ở danh sách dự án). */
  const makePrimary = async (person: ProjectMember) => {
    setBusy(true);
    try { await saveProjectPm(person.employeeId); await props.reload(); setNotice(`${person.displayName} là PM chính.`, "success"); }
    catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };

  const pmCard = (
    <div className="ps-role">
      <div className="ps-role-head">
        <span className="ps-role-icon" aria-hidden="true"><UserCog size={18} /></span>
        <div><b>Quản lý dự án (PM)</b><small className="muted">Lập, duyệt việc của dự án; nhận báo cáo. Thêm được nhiều người, cùng quyền.</small></div>
      </div>
      {!pms.length && <span className="warn-text">Chưa đặt</span>}
      {pms.map((person) => (
        <div key={person.id} className="ps-role-value">
          <span><b>{person.displayName}</b> <small className="muted">{person.employeeCode}</small>{person.employeeId === project.pmEmployeeId && pms.length > 1 ? <small className="pill info" style={{ marginLeft: 6 }}>PM chính</small> : null}</span>
          {canEdit && <span className="button-row">
            {pms.length > 1 && person.employeeId !== project.pmEmployeeId && <button type="button" className="link-button" disabled={busy} onClick={() => void makePrimary(person)}>Đặt làm PM chính</button>}
            <button type="button" className="icon-link" disabled={busy} aria-label={`Bỏ PM ${person.displayName}`} title="Bỏ khỏi vai trò PM" onClick={() => void removePm(person)}><X size={15} aria-hidden="true" /></button>
          </span>}
        </div>
      ))}
      {canEdit && (editing === "pm" ? (
        <div className="ps-role-edit">
          <EmployeePicker label="Thêm quản lý dự án" source={props.employees} exclude={new Set(pms.map((item) => item.employeeId))} onPick={setPicked} />
          <div className="button-row">
            <button type="button" className="button primary" disabled={!picked || busy} onClick={() => picked && void addPm(picked)}><Save className="ico" size={15} aria-hidden="true" /> {busy ? "Đang lưu…" : "Thêm"}</button>
            <button type="button" className="button" disabled={busy} onClick={() => { setEditing(null); setPicked(null); }}>Hủy</button>
          </div>
        </div>
      ) : <div><button type="button" className="button" onClick={() => { setEditing("pm"); setPicked(null); }}><Plus className="ico" size={15} aria-hidden="true" /> Thêm PM</button></div>)}
    </div>
  );

  const roleCard = (role: "pm" | "commander", label: string, person: ProjectMember | null, hint: string) => (
    <div className="ps-role">
      <div className="ps-role-head">
        <span className="ps-role-icon" aria-hidden="true">{role === "pm" ? <UserCog size={18} /> : <HardHat size={18} />}</span>
        <div>
          <b>{label}</b>
          <small className="muted">{hint}</small>
        </div>
      </div>
      {editing === role ? (
        <div className="ps-role-edit">
          <EmployeePicker label={`Chọn ${label.toLowerCase()}`} source={props.employees} onPick={setPicked} />
          <div className="button-row">
            <button type="button" className="button primary" disabled={!picked || busy} onClick={() => picked && void assign(role, picked)}><Save className="ico" size={15} aria-hidden="true" /> {busy ? "Đang lưu…" : "Lưu"}</button>
            <button type="button" className="button" disabled={busy} onClick={() => { setEditing(null); setPicked(null); }}>Hủy</button>
          </div>
        </div>
      ) : (
        <div className="ps-role-value">
          {person ? <span><b>{person.displayName}</b> <small className="muted">{person.employeeCode}</small></span> : <span className="warn-text">Chưa đặt</span>}
          {canEdit && <button type="button" className="button" onClick={() => { setEditing(role); setPicked(null); }}>{person ? "Đổi" : "Chọn người"}</button>}
        </div>
      )}
    </div>
  );

  const info: [string, string][] = [
    ["Mã dự án", project.code],
    ["Tên dự án", project.name],
    ["Trạng thái", PROJECT_STATUS_LABELS[project.status]],
    ["Khách hàng", project.customerName || "—"],
    ["Địa chỉ công trình", project.address || (project.site && !isLink(project.site) ? project.site : "Chưa nhập (bấm Sửa dự án để nhập)")],
    ["Vị trí chấm công", project.siteLat !== null ? "Đã ghim trên bản đồ" : "—"],
    ["Thời gian dự kiến", `${formatDateVn(project.plannedStart)} – ${formatDateVn(project.plannedEnd)}`],
    ["Giờ làm", `${project.workStart}–${project.workEnd} · nghỉ trưa ${project.lunchStart}–${project.lunchEnd}`],
    ["Ngày nghỉ trong tuần", project.weeklyOff.length ? project.weeklyOff.map((day) => WEEKDAYS[day]).join(", ") : "Không"],
    ["Chấm công GPS", project.siteLat !== null ? `Bán kính ${project.siteRadiusM} m` : "Chưa đặt vị trí"],
  ];

  return (
    <div className="pj-page">
      <section className="panel pj-section" aria-labelledby="ps-people-title">
        <div className="pj-section-head"><h2 id="ps-people-title">Nhân sự chủ chốt</h2></div>
        <p className="muted">Người phụ trách dự án. Đổi người thì người cũ về vai trò Thành viên, không mất lịch sử chấm công. Các vai trò khác đặt ở tab Org Chart &amp; Members.</p>
        <div className="ps-roles">
          {pmCard}
          {roleCard("commander", "Chỉ huy trưởng", commander, "Phụ trách công trường: chấm công, báo cáo ngày, nhận hàng")}
        </div>
      </section>

      <PurchaseAccessPanel store={store} projectId={project.id} employees={props.employees} setNotice={setNotice} />

      <section className="panel pj-section" aria-labelledby="ps-info-title">
        <div className="pj-section-head">
          <h2 id="ps-info-title">Thông tin chung</h2>
          {canEdit && <button type="button" className="button" onClick={props.onEditInfo}><Pencil className="ico" size={15} aria-hidden="true" /> Sửa thông tin chung</button>}
        </div>
        <dl className="ps-info">
          {info.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        {project.note && <p className="muted">Ghi chú: {project.note}</p>}
      </section>
    </div>
  );
}

type Flag = "canView" | "canBuy" | "cc";
const FLAGS: readonly { key: Flag; label: string; hint: string }[] = [
  { key: "canView", label: "Xem", hint: "Xem dự án và toàn bộ quy trình mua của dự án" },
  { key: "canBuy", label: "Đặt mua", hint: "Được lập phiếu YCVT / PO mới cho dự án" },
  { key: "cc", label: "CC", hint: "Theo dõi quy trình: đơn hiện ở Việc của tôi → Công việc cần theo dõi, nhận thông báo khi đơn chuyển bước" },
];

/**
 * Quyền mua hàng của dự án: ai được xem, ai được đặt mua (lập YCVT / PO mới), ai được CC theo dõi quy trình.
 * Chỉ PM của dự án, Admin, Giám đốc thêm / bỏ quyền; ba người này luôn đủ quyền.
 */
function PurchaseAccessPanel(props: { store: ProjectStore; projectId: string; employees: EmployeeSource; setNotice: Notify }) {
  const { store, projectId, setNotice } = props;
  const [list, setList] = useState<PurchaseAccess[] | null>(null);
  const [mine, setMine] = useState<MyProjectAccess | null>(null);
  const [picked, setPicked] = useState<EmployeeOption | null>(null);
  const [draft, setDraft] = useState<Record<Flag, boolean>>({ canView: true, canBuy: false, cc: false });
  const [pickerKey, setPickerKey] = useState(0);
  const [busy, setBusy] = useState(false);
  const load = useCallback(() => Promise.all([store.listPurchaseAccess(projectId), store.myProjectAccess(projectId)]).then(([rows, access]) => { setList(rows); setMine(access); }), [store, projectId]);
  useEffect(() => { void load().catch((error: unknown) => { setList([]); setMine({ canBuy: false, canManage: false }); setNotice(errorMessage(error), "error"); }); }, [load, setNotice]);
  const canManage = Boolean(mine?.canManage);

  const save = async (access: PurchaseAccess, done: string) => {
    setBusy(true);
    try { await store.setPurchaseAccess(projectId, access); await load(); setNotice(done, "success"); }
    catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  const add = async () => {
    if (!picked) return;
    if (!draft.canView && !draft.canBuy && !draft.cc) { setNotice("Chọn ít nhất một quyền.", "error"); return; }
    await save({ employeeId: picked.id, displayName: picked.name, employeeCode: picked.code, ...draft }, `Đã cấp quyền cho ${picked.name}.`);
    setPicked(null); setDraft({ canView: true, canBuy: false, cc: false }); setPickerKey((value) => value + 1);
  };

  return (
    <section className="panel pj-section" aria-labelledby="ps-access-title">
      <div className="pj-section-head"><h2 id="ps-access-title"><KeyRound className="ico" size={18} aria-hidden="true" /> Quyền mua hàng</h2></div>
      <p className="muted">Ai được <b>xem</b> quy trình mua, ai được <b>đặt mua</b> (lập YCVT / PO mới), ai được <b>CC</b> theo dõi và nhận thông báo. PM của dự án, Admin và Giám đốc luôn đủ quyền{canManage ? "" : "; chỉ họ mới thêm / bỏ quyền được"}.</p>
      {!list ? <p className="muted">Đang tải…</p> : (
        <div className="table-scroll">
          <table className="pj-table">
            <thead><tr><th>Người</th>{FLAGS.map((flag) => <th key={flag.key} title={flag.hint} style={{ textAlign: "center" }}>{flag.label}</th>)}{canManage && <th aria-label="Bỏ" />}</tr></thead>
            <tbody>
              {!list.length && <tr><td colSpan={canManage ? 5 : 4} className="muted">Chưa cấp quyền cho ai. Hiện chỉ PM, Admin, Giám đốc được đặt mua.</td></tr>}
              {list.map((row) => (
                <tr key={row.employeeId}>
                  <td><b>{row.displayName || row.employeeCode || row.employeeId}</b> {row.employeeCode && <small className="muted">{row.employeeCode}</small>}</td>
                  {FLAGS.map((flag) => (
                    <td key={flag.key} style={{ textAlign: "center" }}>
                      <input type="checkbox" aria-label={`${flag.label}: ${row.displayName}`} title={flag.hint} checked={row[flag.key]} disabled={!canManage || busy}
                        onChange={(event) => void save({ ...row, [flag.key]: event.target.checked }, `Đã cập nhật quyền của ${row.displayName}.`)} />
                    </td>
                  ))}
                  {canManage && <td><button type="button" className="icon-link" disabled={busy} aria-label={`Bỏ quyền của ${row.displayName}`} title="Bỏ mọi quyền"
                    onClick={() => { if (window.confirm(`Bỏ mọi quyền mua hàng của ${row.displayName} trong dự án này?`)) void save({ ...row, canView: false, canBuy: false, cc: false }, `Đã bỏ quyền của ${row.displayName}.`); }}><X size={15} aria-hidden="true" /></button></td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {canManage && list && (
        <div className="ps-role-edit" style={{ marginTop: 12 }}>
          <EmployeePicker key={pickerKey} label="Thêm người" source={props.employees} exclude={new Set(list.map((row) => row.employeeId))} onPick={setPicked} />
          <div className="button-row">
            {FLAGS.map((flag) => (
              <label key={flag.key} className="toolbar-check" title={flag.hint}><input type="checkbox" checked={draft[flag.key]} onChange={(event) => setDraft((current) => ({ ...current, [flag.key]: event.target.checked }))} /> {flag.label}</label>
            ))}
            <button type="button" className="button primary" disabled={!picked || busy} onClick={() => void add()}><Plus className="ico" size={15} aria-hidden="true" /> Cấp quyền</button>
          </div>
        </div>
      )}
    </section>
  );
}
