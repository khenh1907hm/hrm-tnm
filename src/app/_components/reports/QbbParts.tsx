"use client";
/** Các tab nhập riêng của Mẫu QBB: bìa + thông tin dự án, nhân sự, đáp ứng yêu cầu, ảnh BGĐ, bảng thiết bị pin, chia thiết bị cũ / mới. */
import { useMemo, useState } from "react";
import { Copy, Plus, Trash2, Wand2 } from "lucide-react";
import { monthDays } from "../../../modules/projects/manpowerChart";
import { olderTools, percentText, QBB_MACHINES, similarTool, type BatteryRow, type InputPart } from "../../../modules/projects/monthlyReport";
import {
  MAX_VISIT_PHOTOS, actualOnDay, blankDays, emptyStaffDays, machinePercent, machineRatio, planInMonth, planOnDay, qbbInfo, shortMonth, staffMonths, sumOf, toolKey,
  type QbbMonth, type QbbProfile, type Requirement, type StaffDays, type StaffRole, type ToolGroup,
} from "../../../modules/projects/qbbReport";
import { Panel, Photos, StartPanel, whole } from "./monthlyShared";
import { PartExcel } from "./PartExcel";
import { monthLabel, uid, type MonthlyState } from "./useMonthlyReport";

type QbbInput = "profile" | "staff" | "requirements" | "visit" | "battery";
const PARTS: readonly InputPart[] = ["profile", "staff", "requirements", "visit", "battery"] satisfies QbbInput[];
export const isQbbPart = (part: InputPart): part is QbbInput => PARTS.includes(part);

/** Ô số: để trống là null (chưa nhập), khác với 0. Đang gõ thì giữ đúng chữ đang gõ: xóa ô không bị số tự điền chen vào ngay. */
function Num(props: { label: string; value: number | null; canEdit: boolean; onChange: (value: number | null) => void; percent?: boolean; placeholder?: string }) {
  const [draft, setDraft] = useState<string | null>(null);
  return <input type="number" min={0} {...(props.percent ? { max: 100, step: "any" } : {})} inputMode={props.percent ? "decimal" : "numeric"} aria-label={props.label} title={props.label} value={draft ?? props.value ?? ""} placeholder={props.placeholder} readOnly={!props.canEdit}
    onBlur={() => setDraft(null)}
    onChange={(event) => { const { value } = event.target; setDraft(value); props.onChange(value === "" ? null : props.percent ? Math.min(100, Math.max(0, Number(value))) : whole(value)); }} />;
}
/** Ghi hoặc bỏ một ô riêng trong bảng số. */
function withKey(map: Record<string, number>, key: string, value: number | null, base: number | null): Record<string, number> {
  const next = { ...map };
  if (value === null || value === base) delete next[key]; else next[key] = value;
  return next;
}

export function QbbPart(props: { m: MonthlyState; part: QbbInput }) {
  const { m, part } = props;
  if (part === "profile") return <CoverPart m={m} />;
  if (part === "staff") return <StaffPart m={m} />;
  if (!m.report) return <StartPanel m={m} />;
  if (part === "requirements") return <RequirementPart m={m} />;
  if (part === "battery") return <MachinePart m={m} />;
  const { report } = m;
  return (
    <Panel title={`6. BGĐ nhà thầu đi check site tháng ${m.mNo}`} hint={`Tối đa ${MAX_VISIT_PHOTOS} ảnh, tự xếp thành lưới trên một trang; một ảnh thì hiện lớn hết trang. Nhập Excel thì lấy hết ảnh trong file.`} actions={<PartExcel m={m} part="visit" />}>
      <Photos label="BGĐ đi check site" large max={MAX_VISIT_PHOTOS} paths={report.qbb.visitPhotos} urls={m.urls} canEdit={m.canEdit} upload={m.upload} onChange={(visitPhotos) => m.edit({ qbb: { ...report.qbb, visitPhotos } })} />
    </Panel>
  );
}

function CoverPart({ m }: { m: MonthlyState }) {
  const { profile, report, canEdit, urls, upload, editProfile, project } = m;
  if (!profile || !project) return null;
  const { qbb } = profile;
  const set = (patch: Partial<QbbProfile>) => editProfile({ qbb: { ...qbb, ...patch } });
  const auto = qbbInfo({ ...qbb, customerName: "", projectName: "", location: "", schedule: "" }, project);
  const image = (key: "mainImage" | "productImage", name: string) => <div className="field"><span>{name}</span>
    <Photos label={name} large max={1} paths={qbb[key] ? [qbb[key]] : []} urls={urls} canEdit={canEdit} upload={upload} onChange={(list) => set({ [key]: list[0] ?? null })} />
  </div>;
  const text = (key: "customerName" | "projectName" | "location" | "schedule", name: string, max: number) => <label className="field"><span>{name}</span>
    <input value={qbb[key]} maxLength={max} placeholder={auto[key] || "Chưa có trong thông tin dự án"} readOnly={!canEdit} onChange={(event) => set({ [key]: event.target.value })} />
  </label>;
  const meeting = (patch: Partial<QbbMonth["meeting"]>) => { if (report) m.edit({ qbb: { ...report.qbb, meeting: { ...report.qbb.meeting, ...patch } } }); };
  return (
    <>
      <Panel title="Trang bìa" hint="Hai ảnh và tên công trình khai một lần, dùng cho mọi tháng. Ngày giờ họp nhập riêng từng tháng." actions={<PartExcel m={m} part="profile" />}>
        <div className="mrb-grid qbb-cover">{image("mainImage", "Main Image (ảnh lớn giữa bìa)")}{image("productImage", "Product (ảnh góc dưới bên phải)")}</div>
        <div className="mrb-grid">
          <label className="field"><span>Tên công trình trên bìa</span><input value={profile.coverSubtitle} maxLength={120} readOnly={!canEdit} onChange={(event) => editProfile({ coverSubtitle: event.target.value })} /></label>
          {report && <>
            <label className="field"><span>Ngày họp</span><input type="date" value={report.qbb.meeting.date} readOnly={!canEdit} onChange={(event) => meeting({ date: event.target.value })} /></label>
            <label className="field"><span>Từ giờ</span><input type="time" value={report.qbb.meeting.from} readOnly={!canEdit} onChange={(event) => meeting({ from: event.target.value })} /></label>
            <label className="field"><span>Đến giờ</span><input type="time" value={report.qbb.meeting.to} readOnly={!canEdit} onChange={(event) => meeting({ to: event.target.value })} /></label>
          </>}
        </div>
      </Panel>
      <Panel title="1. Thông tin dự án" hint="Ô để trống thì file lấy theo thông tin dự án (chữ mờ trong ô).">
        <div className="mrb-grid">
          {text("customerName", "Customer name", 200)}{text("projectName", "Project name", 200)}{text("location", "Location", 300)}{text("schedule", "Schedule Installation working", 100)}
          <label className="field"><span>Nhà thầu chính, viết đủ</span><input value={qbb.contractor} maxLength={80} placeholder="Taikisha" readOnly={!canEdit} onChange={(event) => set({ contractor: event.target.value })} /></label>
          <label className="field"><span>Nhà thầu chính, viết tắt</span><input value={profile.clientShort} maxLength={30} placeholder="TVE" readOnly={!canEdit} onChange={(event) => editProfile({ clientShort: event.target.value })} /></label>
        </div>
        <label className="field"><span>Phạm vi công việc (mỗi dòng một mục)</span>
          <textarea rows={5} value={profile.scope.join("\n")} readOnly={!canEdit} onChange={(event) => editProfile({ scope: event.target.value.split("\n").slice(0, 30) })} onBlur={() => { const clean = profile.scope.map((line) => line.trim()).filter(Boolean); if (clean.join("\n") !== profile.scope.join("\n")) editProfile({ scope: clean }); }} />
        </label>
      </Panel>
      {!report && <StartPanel m={m} />}
    </>
  );
}

function StaffPart({ m }: { m: MonthlyState }) {
  const { profile, report, canEdit, project, month, N } = m;
  const days = useMemo(() => monthDays(N), [N]);
  if (!profile || !project) return null;
  const { staff } = profile.qbb, { roles } = staff;
  const months = staffMonths(staff, project, N);
  const setStaff = (patch: Partial<QbbProfile["staff"]>) => m.editProfile({ qbb: { ...profile.qbb, staff: { ...staff, ...patch } } });
  const setRole = (id: string, patch: Partial<StaffRole>) => setStaff({ roles: roles.map((role) => (role.id === id ? { ...role, ...patch } : role)) });
  const off = blankDays(staff, project, N, m.ready?.manpowerNext);
  const daysOf = (id: string): StaffDays => report?.qbb.staffDays[id] ?? emptyStaffDays();
  const setDays = (id: string, patch: Partial<StaffDays>) => { if (report) m.edit({ qbb: { ...report.qbb, staffDays: { ...report.qbb.staffDays, [id]: { ...daysOf(id), ...patch } } } }); };
  const past = months.filter((value) => value <= month);
  return (
    <>
      <Panel title="3. Nhân sự của công trình" hint="Nhập số ở cột Mọi tháng thì cả hàng kế hoạch tự điền; tháng nào khác thì sửa riêng, ô đó tô đậm. Tổng nhân công tự cộng. File Excel có cả bảng theo tháng và bảng theo ngày." actions={<PartExcel m={m} part="staff" />}>
        <div className="mrb-row">
          <label className="field"><span>Từ tháng</span><input type="month" value={staff.from || months[0]} readOnly={!canEdit} onChange={(event) => setStaff({ from: event.target.value })} /></label>
          <label className="field"><span>Đến tháng</span><input type="month" value={staff.to || months.at(-1)} readOnly={!canEdit} onChange={(event) => setStaff({ to: event.target.value })} /></label>
        </div>
        <div className="mp-scroll mr-scroll"><table className="mp-grid mr-eq qbb-staff">
          <thead><tr><th className="mr-eq-name">Vị trí</th><th /><th>Mọi tháng</th>{months.map((value) => <th key={value}>{monthLabel(value)}</th>)}<th /></tr></thead>
          <tbody>
            {roles.flatMap((role) => [
              <tr key={`${role.id}-plan`}>
                <td className="mr-eq-name" rowSpan={2}><input aria-label="Tên vị trí" value={role.name} maxLength={80} readOnly={!canEdit} onChange={(event) => setRole(role.id, { name: event.target.value })} /></td>
                <td className="qbb-kind">Kế hoạch</td>
                <td className="mp-day qbb-all"><Num label={`${role.name}: kế hoạch mọi tháng`} value={role.plan} canEdit={canEdit} onChange={(plan) => setRole(role.id, { plan })} /></td>
                {months.map((value) => <td key={value} className={`mp-day${value in role.months ? " is-own" : ""}`}><Num label={`${role.name}: kế hoạch ${monthLabel(value)}`} value={planInMonth(role, value)} canEdit={canEdit} onChange={(next) => setRole(role.id, { months: withKey(role.months, value, next, role.plan) })} /></td>)}
                <td rowSpan={2}>{canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${role.name}`} onClick={() => setStaff({ roles: roles.filter((item) => item.id !== role.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
              </tr>,
              <tr key={`${role.id}-actual`}>
                <td className="qbb-kind">Thực tế</td>
                <td className="qbb-all">{canEdit && past.length > 0 && <span className="mp-actions"><button type="button" title={`Điền các tháng còn trống đến ${monthLabel(month)} bằng số kế hoạch`} aria-label={`${role.name}: thực tế bằng kế hoạch`} onClick={() => setRole(role.id, { actual: { ...Object.fromEntries(past.flatMap((value) => { const plan = planInMonth(role, value); return plan === null ? [] : [[value, plan]]; })), ...role.actual } })}><Copy size={13} aria-hidden="true" /></button></span>}</td>
                {months.map((value) => <td key={value} className="mp-day">{value <= month && <Num label={`${role.name}: thực tế ${monthLabel(value)}`} value={role.actual[value] ?? null} canEdit={canEdit} onChange={(next) => setRole(role.id, { actual: withKey(role.actual, value, next, null) })} />}</td>)}
              </tr>,
            ])}
          </tbody>
          <tfoot>
            <tr><td className="mr-eq-name" rowSpan={2}>Tổng nhân công</td><td className="qbb-kind">Kế hoạch</td><td>{sumOf(roles.map((role) => role.plan))}</td>{months.map((value) => <td key={value}>{sumOf(roles.map((role) => planInMonth(role, value)))}</td>)}<td rowSpan={2} /></tr>
            <tr><td className="qbb-kind">Thực tế</td><td />{months.map((value) => <td key={value}>{value <= month ? sumOf(roles.map((role) => role.actual[value] ?? null)) : null}</td>)}</tr>
          </tfoot>
        </table></div>
        {canEdit && roles.length < 12 && <div className="button-row"><button type="button" className="button" onClick={() => setStaff({ roles: [...roles, { id: uid(), name: "", plan: null, months: {}, actual: {} }] })}><Plus size={15} aria-hidden="true" /> Thêm vị trí</button></div>}
      </Panel>

      {!report ? <StartPanel m={m} /> : <Panel title={`3. Nhân sự của tháng ${m.nNo}`} hint={`Số ở cột Mỗi ngày tự điền cho mọi ngày làm việc, trừ Chủ nhật và ngày nghỉ đã khai ở Manpower Chart tháng ${m.nNo}. Ngày nào khác thì sửa riêng; xóa ô thì trở lại số tự điền.`}>
        {!months.includes(N) && <p className="warn-text">Tháng {monthLabel(N)} nằm ngoài khoảng tháng ở bảng trên nên không tự điền.</p>}
        <div className="mp-scroll mr-scroll"><table className="mp-grid mr-eq qbb-staff">
          <thead><tr><th className="mr-eq-name">Vị trí</th><th /><th>Mỗi ngày</th>{days.map((day) => <th key={day.day} className={`mp-day${off.has(day.day) ? " is-sunday" : ""}`}>{day.day}{day.sunday && <small>CN</small>}</th>)}</tr></thead>
          <tbody>
            {roles.flatMap((role) => {
              const own = daysOf(role.id), each = planInMonth(role, N);
              return [
                <tr key={`${role.id}-plan`}>
                  <td className="mr-eq-name" rowSpan={2}>{role.name || "—"}</td><td className="qbb-kind">Kế hoạch</td>
                  <td className="mp-day qbb-all"><Num label={`${role.name}: kế hoạch mỗi ngày tháng ${m.nNo}`} value={each} canEdit={canEdit} onChange={(next) => setRole(role.id, { months: withKey(role.months, N, next, role.plan) })} /></td>
                  {days.map(({ day }) => { const key = String(day), auto = off.has(day) ? null : each; return <td key={day} className={`mp-day${off.has(day) ? " is-sunday" : ""}${key in own.plan ? " is-own" : ""}`}><Num label={`${role.name}: kế hoạch ngày ${day}`} value={planOnDay(role, own, N, day, off)} canEdit={canEdit} onChange={(next) => setDays(role.id, { plan: withKey(own.plan, key, next, auto) })} /></td>; })}
                </tr>,
                <tr key={`${role.id}-actual`}>
                  <td className="qbb-kind">Thực tế</td>
                  <td className="mp-day qbb-all"><Num label={`${role.name}: thực tế mỗi ngày tháng ${m.nNo}`} value={own.actualCount} canEdit={canEdit} onChange={(actualCount) => setDays(role.id, { actualCount })} /></td>
                  {days.map(({ day }) => { const key = String(day), auto = off.has(day) ? null : own.actualCount; return <td key={day} className={`mp-day${off.has(day) ? " is-sunday" : ""}${key in own.actual ? " is-own" : ""}`}><Num label={`${role.name}: thực tế ngày ${day}`} value={actualOnDay(own, day, off)} canEdit={canEdit} onChange={(next) => setDays(role.id, { actual: withKey(own.actual, key, next, auto) })} /></td>; })}
                </tr>,
              ];
            })}
          </tbody>
          <tfoot>
            <tr><td className="mr-eq-name" rowSpan={2}>Tổng nhân công</td><td className="qbb-kind">Kế hoạch</td><td>{sumOf(roles.map((role) => planInMonth(role, N)))}</td>{days.map(({ day }) => <td key={day}>{sumOf(roles.map((role) => planOnDay(role, daysOf(role.id), N, day, off)))}</td>)}</tr>
            <tr><td className="qbb-kind">Thực tế</td><td>{sumOf(roles.map((role) => daysOf(role.id).actualCount))}</td>{days.map(({ day }) => <td key={day}>{sumOf(roles.map((role) => actualOnDay(daysOf(role.id), day, off)))}</td>)}</tr>
          </tfoot>
        </table></div>
      </Panel>}
    </>
  );
}

function RequirementPart({ m }: { m: MonthlyState }) {
  const { report, canEdit } = m;
  if (!report) return null;
  const rows = report.qbb.requirements;
  const save = (requirements: Requirement[]) => m.edit({ qbb: { ...report.qbb, requirements } });
  const set = (id: string, patch: Partial<Requirement>) => save(rows.map((row) => (row.id === id ? { ...row, ...patch } : row)));
  const make = (joined: boolean): Requirement => ({ id: uid(), name: "", timing: "", sub: "", joined, target: 100, actual: null, next: null, remark: "" });
  const fill = (key: "actual" | "next") => save(rows.map((row) => ({ ...row, [key]: row[key] ?? row.target })));
  const remove = (index: number) => {
    const row = rows[index]!, after = rows[index + 1];
    // Xóa dòng chính còn dòng phụ: dòng phụ đầu tiên thành dòng chính, giữ tên và thời điểm
    save(rows.filter((_, at) => at !== index).map((item) => (!row.joined && after?.joined && item === after ? { ...item, joined: false, name: row.name, timing: row.timing } : item)));
  };
  /** Yêu cầu có dòng phụ: STT, Yêu cầu, Thời điểm gộp ô xuống hết các dòng phụ. */
  const spanAt = (index: number) => { let end = index + 1; while (rows[end]?.joined) end += 1; return end - index; };
  const numbers = rows.map((_, index) => rows.slice(0, index + 1).filter((item) => !item.joined).length);
  return (
    <Panel title={`5. Báo cáo đáp ứng về yêu cầu của ${m.profile?.qbb.contractor || "nhà thầu chính"}`} hint="Nhập % từng ô, hoặc bấm nút ở đầu cột để điền các ô còn trống bằng chỉ tiêu rồi sửa chỗ khác. Thực tế thấp hơn chỉ tiêu thì chữ đỏ trong file." actions={<PartExcel m={m} part="requirements" />}>
      <div className="mp-scroll"><table className="mr-table qbb-table">
        <thead><tr><th>STT</th><th>Yêu cầu</th><th>Thời điểm</th><th>Dòng phụ</th><th>Chỉ tiêu (%)</th>
          {([["actual", `Tháng ${m.mNo} thực tế (%)`], ["next", `Tháng ${m.nNo} kế hoạch (%)`]] as const).map(([key, text]) => <th key={key}>{text}{canEdit && <button type="button" className="link-button" onClick={() => fill(key)}><Wand2 size={12} aria-hidden="true" /> = chỉ tiêu</button>}</th>)}
          <th>Remark</th><th /></tr></thead>
        <tbody>{rows.map((row, index) => (
          <tr key={row.id}>
            {!row.joined && <>
              <td rowSpan={spanAt(index)}>{numbers[index]}</td>
              <td rowSpan={spanAt(index)} className="qbb-name"><textarea rows={2} aria-label="Yêu cầu" value={row.name} maxLength={300} readOnly={!canEdit} onChange={(event) => set(row.id, { name: event.target.value })} /></td>
              <td rowSpan={spanAt(index)}><textarea rows={2} aria-label="Thời điểm" value={row.timing} maxLength={200} readOnly={!canEdit} onChange={(event) => set(row.id, { timing: event.target.value })} /></td>
            </>}
            <td className="qbb-sub">{(row.joined || rows[index + 1]?.joined || row.sub) && <input aria-label="Dòng phụ" value={row.sub} maxLength={80} placeholder="Khu vực mới" readOnly={!canEdit} onChange={(event) => set(row.id, { sub: event.target.value })} />}</td>
            {(["target", "actual", "next"] as const).map((key) => <td key={key} className="qbb-num"><Num percent label={`${row.name || row.sub}: ${key === "target" ? "chỉ tiêu" : key === "actual" ? "thực tế" : "kế hoạch"} (%)`} value={row[key]} canEdit={canEdit} onChange={(value) => set(row.id, { [key]: value })} /></td>)}
            <td><textarea rows={2} aria-label="Remark" value={row.remark} maxLength={300} readOnly={!canEdit} onChange={(event) => set(row.id, { remark: event.target.value })} /></td>
            <td>{canEdit && <span className="mp-actions">
              <button type="button" title="Thêm dòng phụ bên dưới" aria-label={`Thêm dòng phụ dưới ${row.name || row.sub}`} disabled={rows.length >= 60} onClick={() => save([...rows.slice(0, index + 1), make(true), ...rows.slice(index + 1)])}><Plus size={14} aria-hidden="true" /></button>
              <button type="button" aria-label={`Xóa ${row.name || row.sub}`} onClick={() => remove(index)}><Trash2 size={14} aria-hidden="true" /></button>
            </span>}</td>
          </tr>
        ))}</tbody>
      </table></div>
      {canEdit && rows.length < 60 && <div className="button-row"><button type="button" className="button" onClick={() => save([...rows, make(false)])}><Plus size={15} aria-hidden="true" /> Thêm yêu cầu</button></div>}
    </Panel>
  );
}

function MachinePart({ m }: { m: MonthlyState }) {
  const { report, profile, canEdit } = m;
  if (!report || !profile) return null;
  const rows = report.battery, ratio = machineRatio(rows), target = profile.qbb.batteryTarget;
  const set = (id: string, patch: Partial<BatteryRow>) => m.edit({ battery: rows.map((row) => (row.id === id ? { ...row, ...patch } : row)) });
  const text = (row: BatteryRow, key: "name" | "type" | "unit" | "contractor" | "remark", name: string, max: number, placeholder?: string) =>
    <input aria-label={`${row.name}: ${name}`} value={row[key] ?? ""} maxLength={max} placeholder={placeholder} readOnly={!canEdit} onChange={(event) => set(row.id, { [key]: event.target.value })} />;
  // Chưa nhập gì và khác danh sách của mẫu: cho đổi sang danh sách trên trang 8
  const untouched = rows.every((row) => !row.electric && !row.battery && row.percent === null && !row.type && !row.remark) && rows.map((row) => row.name).join("|") !== QBB_MACHINES.join("|");
  const total = (key: "electric" | "battery") => rows.reduce((sum, row) => sum + row[key], 0);
  return (
    <Panel title={`8. Bảng thiết bị pin${ratio === null ? "" : ` · ${percentText(ratio)}`}`} hint="Bảng này giống trang 8 của file báo cáo. Nhập số lượng dùng điện và dùng pin, web tự tính tổng và tỷ lệ; gõ ô Plan dùng pin khi muốn khác số tự tính. Dòng chưa có số thì không vào file." actions={<PartExcel m={m} part="battery" />}>
      <div className="mrb-row"><label className="field"><span>Tỷ lệ pin phải đạt (%)</span><input type="number" min={0} max={100} value={target} readOnly={!canEdit} onChange={(event) => m.editProfile({ qbb: { ...profile.qbb, batteryTarget: Math.min(100, Math.max(0, Number(event.target.value) || 0)) } })} /></label></div>
      <div className="mp-scroll"><table className="mr-table qbb-table qbb-machines">
        <thead>
          <tr><th rowSpan={2}>NO.</th><th rowSpan={2}>MACHINE / TOOL<small>Máy, thiết bị thi công</small></th><th rowSpan={2}>Type<small>Mã hiệu</small></th><th rowSpan={2}>Unit<small>Đơn vị</small></th>
            <th colSpan={2}>Equipment for strictly control<small>Thiết bị cần kiểm soát nghiêm ngặt</small></th><th colSpan={5}>{shortMonth(report.month)}</th><th rowSpan={2}>Nhà thầu</th><th rowSpan={2}>REMARKS<small>Ghi chú</small></th><th rowSpan={2} className="qbb-tool" aria-label="Xóa" /></tr>
          <tr><th>YES</th><th>NO</th><th>Q&apos;TY<small>Số lượng</small></th><th>Q&apos;TY<small>Số lượng dùng điện</small></th><th>Q&apos;TY<small>Số lượng dùng pin</small></th><th className="qbb-plug">Plan<small>dùng điện</small></th><th className="qbb-pin">Plan<small>dùng pin</small></th></tr>
        </thead>
        <tbody>{rows.map((row, index) => {
          const auto = machinePercent({ ...row, percent: null }), battery = machinePercent(row);
          return <tr key={row.id}>
            <td>{index + 1}</td><td className="qbb-name">{text(row, "name", "tên", 200)}</td><td>{text(row, "type", "mã hiệu", 80)}</td><td>{text(row, "unit", "đơn vị", 30, "Máy")}</td>
            {([true, false] as const).map((strict) => <td key={String(strict)} className="qbb-mark"><button type="button" aria-pressed={Boolean(row.strict) === strict} aria-label={`${row.name}: ${strict ? "cần" : "không cần"} kiểm soát nghiêm ngặt`} disabled={!canEdit} onClick={() => set(row.id, { strict })}>{Boolean(row.strict) === strict ? "O" : ""}</button></td>)}
            <td>{row.electric + row.battery || ""}</td>
            <td className="qbb-num"><Num label={`${row.name}: số máy điện`} value={row.electric || null} canEdit={canEdit} onChange={(value) => set(row.id, { electric: value ?? 0 })} /></td>
            <td className="qbb-num"><Num label={`${row.name}: số máy pin`} value={row.battery || null} canEdit={canEdit} onChange={(value) => set(row.id, { battery: value ?? 0 })} /></td>
            <td className="qbb-plug">{battery === null || battery === 100 ? "" : percentText(Math.round((100 - battery) * 100) / 100)}</td>
            <td className="qbb-num qbb-pin"><Num percent label={`${row.name}: tỷ lệ pin (%)`} value={row.percent} placeholder={auto ? percentText(auto) : ""} canEdit={canEdit} onChange={(percent) => set(row.id, { percent })} /></td>
            <td>{text(row, "contractor", "nhà thầu", 80, "TNM")}</td><td>{text(row, "remark", "ghi chú", 200)}</td>
            <td className="qbb-tool">{canEdit && <span className="mp-actions"><button type="button" aria-label={`Xóa ${row.name}`} onClick={() => m.edit({ battery: rows.filter((item) => item.id !== row.id) })}><Trash2 size={14} aria-hidden="true" /></button></span>}</td>
          </tr>;
        })}</tbody>
        <tfoot><tr><td colSpan={6}>Tỉ lệ</td><td>{total("electric") + total("battery")}</td><td>{total("electric")}</td><td>{total("battery")}</td><td className="qbb-plug">{ratio === null ? "" : percentText(Math.round((100 - ratio) * 100) / 100)}</td><td className="qbb-pin">{ratio === null ? "" : percentText(ratio)}</td><td /><td>{ratio !== null && <span className={`pill ${ratio >= target ? "ok" : "bad"}`}>{ratio >= target ? "Đạt" : "Chưa đạt"}</span>}</td><td className="qbb-tool" /></tr></tfoot>
      </table></div>
      {canEdit && <div className="button-row"><button type="button" className="button" onClick={() => m.edit({ battery: [...rows, { id: uid(), name: "", electric: 0, battery: 0, percent: null }] })}><Plus size={15} aria-hidden="true" /> Thêm thiết bị</button>
        {untouched && <button type="button" className="button" onClick={() => m.edit({ battery: QBB_MACHINES.map((name) => ({ id: uid(), name, electric: 0, battery: 0, percent: null })) })}><Wand2 size={15} aria-hidden="true" /> Dùng danh sách máy của mẫu QBB</button>}</div>}
    </Panel>
  );
}

/** Dưới tab Đo thiết bị điện: chia thiết bị đã đo trong tháng thành mới và cũ, mỗi nhóm một phần trong file. */
export function ToolGroups({ m }: { m: MonthlyState }) {
  const { report, canEdit, toolSplit } = m;
  const checks = m.ready?.toolChecks;
  const older = useMemo(() => olderTools(checks ?? [], m.month), [checks, m.month]);
  if (!m.ready) return null;
  const list = (["new", "old"] as const).flatMap((group) => toolSplit[group].map((item) => ({ ...item, group })));
  if (list.length && !report) return <StartPanel m={m} />;
  // Một mã đo nhiều lần trong tháng chỉ hiện một dòng, đổi nhóm thì mọi lần đo theo
  const shown = [...new Map(list.map((item) => [toolKey(item.row.serial), item])).values()].filter((item) => item.row.serial.trim());
  const waiting = new Set(m.unconfirmed.map(toolKey));
  const accept = () => { if (report) m.edit({ qbb: { ...report.qbb, toolGroup: { ...report.qbb.toolGroup, ...Object.fromEntries(shown.map((item) => [toolKey(item.row.serial), item.group])) } } }); };
  const move = (group: ToolGroup | null) => { if (report) m.edit({ qbb: { ...report.qbb, toolGroup: group ? Object.fromEntries(shown.map((item) => [toolKey(item.row.serial), group])) : {} } }); };
  return (
    <Panel title={`7. Thiết bị mới và cũ tháng ${m.mNo}`} hint="Tên chưa từng có ở các tháng trước thì web tạm tính là mới, nên thiết bị cũ đổi tên cũng bị tính là mới. Kiểm tra, đổi chỗ sai, bấm Xác nhận rồi bấm Lưu." actions={shown.length > 0 && <PartExcel m={m} part="toolGroups" />}>
      {!shown.length ? <p className="muted">Chưa có thiết bị nào được đo trong tháng {m.mNo}.</p> : <>
        {waiting.size > 0 && <p className="warn-text">{waiting.size} thiết bị có tên chưa từng thấy ở tháng trước: là thiết bị mới thật hay thiết bị cũ đổi tên?{older.length ? "" : " Web chưa có phiếu đo của tháng nào trước đó để so."}</p>}
        {canEdit && <div className="button-row">
          {waiting.size > 0 && <button type="button" className="button primary" onClick={accept}>Xác nhận như bảng dưới</button>}
          <button type="button" className="button" onClick={() => move("new")}>Tất cả là mới</button>
          <button type="button" className="button" onClick={() => move("old")}>Tất cả là cũ</button>
          <button type="button" className="button" disabled={!Object.keys(report?.qbb.toolGroup ?? {}).length} onClick={() => move(null)}>Chia tự động</button>
        </div>}
        <p className="mr-note">Mới: <b>{shown.filter((item) => item.group === "new").length}</b> · Cũ: <b>{shown.filter((item) => item.group === "old").length}</b></p>
        <div className="mp-scroll"><table className="mr-table qbb-groups">
          <thead><tr><th>STT</th><th>Mã thiết bị</th><th>Ngày đo</th><th>Nhóm</th></tr></thead>
          <tbody>{shown.map(({ check, row, group }, index) => (
            <tr key={toolKey(row.serial)}><td>{index + 1}</td><td>{row.serial}{row.typeName ? <small className="muted"> · {row.typeName}</small> : null}{waiting.has(toolKey(row.serial)) && <> <span className="pill warn">Cần xác nhận</span>{similarTool(row.serial, older) && <small className="muted"> giống {similarTool(row.serial, older)} đã đo trước đây</small>}</>}</td><td>{check.date.split("-").reverse().join("/")}</td>
              <td><select aria-label={`Nhóm của ${row.serial}`} value={group} disabled={!canEdit} onChange={(event) => { if (report) m.edit({ qbb: { ...report.qbb, toolGroup: { ...report.qbb.toolGroup, [toolKey(row.serial)]: event.target.value as ToolGroup } } }); }}><option value="new">Mới</option><option value="old">Cũ</option></select></td></tr>
          ))}</tbody>
        </table></div>
      </>}
    </Panel>
  );
}
