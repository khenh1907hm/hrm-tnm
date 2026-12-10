"use client";
import { useEffect, useState } from "react";
import { ShoppingCart, Users } from "lucide-react";
import { ACCESS_ITEMS, memberDefaultAccess, POSITION_ACCESS, type AccessKey } from "../../modules/auth/permissions";
import { COMPANY_ROLES, type CompanyRole } from "../../modules/purchases/companyRoles";
import { departmentSettings, saveDepartmentSettings, type DepartmentSettings } from "./accountApi";
import { EmployeePicker } from "./projects/ProjectsPage";
import { errorMessage, type EmployeeSource } from "./projects/projectShared";
import type { Notify } from "./Toast";

type Level = "head" | "member";
type Draft = Pick<DepartmentSettings, "members" | "features" | "buyers">;
const LEVEL_LABELS: Record<Level, string> = { head: "Trưởng phòng", member: "Thành viên" };
/** Tên phòng ban ngắn gọn (chức danh "Trưởng phòng Kỹ thuật" → "P. Kỹ thuật"). */
const DEPT_NAMES: Record<CompanyRole, string> = {
  leader: "Ban Giám đốc", technical: "P. Kỹ thuật", accounting: "Kế toán", intake: "Kiểm soát đầu vào", sales: "Kinh doanh", warehouse: "Kho / Vật tư", hr: "Nhân sự", commander: "Chỉ huy trưởng",
};

/** Chức năng đang áp dụng (đã cài riêng, chưa thì theo mặc định). */
function featuresOf(draft: Draft, department: CompanyRole, level: Level): readonly string[] {
  const custom = draft.features[department]?.[level];
  if (custom) return custom;
  return level === "head" ? POSITION_ACCESS[department] ?? [] : memberDefaultAccess(department);
}

/**
 * Phòng ban: Trưởng phòng (người giữ chức danh ở trên, là người ký duyệt) và Thành viên (không ký duyệt);
 * tick chức năng cho Trưởng phòng / Thành viên của từng phòng; danh sách được đặt mua mọi dự án.
 */
export function DepartmentRolesEditor(props: { heads: Record<CompanyRole, string[]>; headNames: Record<string, string>; employees: EmployeeSource; setNotice: Notify }) {
  const [draft, setDraft] = useState<Draft | null>(null);
  const [names, setNames] = useState<Record<string, string>>({});
  const [saved, setSaved] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<CompanyRole | null>("technical");
  const [pickerKey, setPickerKey] = useState(0);
  const { setNotice } = props;
  useEffect(() => {
    let active = true;
    void departmentSettings().then((value) => {
      if (!active) return;
      const next = { members: value.members, features: value.features, buyers: value.buyers };
      setDraft(next); setNames(value.names); setSaved(JSON.stringify(next));
    }, (error: unknown) => { if (active) setNotice(`Chưa tải được cài đặt phòng ban: ${errorMessage(error)}`, "error"); });
    return () => { active = false; };
  }, [setNotice]);
  if (!draft) return null;
  const dirty = JSON.stringify(draft) !== saved;
  const nameOf = (id: string) => names[id] ?? props.headNames[id] ?? id;
  const remember = (id: string, name: string) => setNames((current) => ({ ...current, [id]: name }));
  const setMembers = (department: CompanyRole, ids: string[]) => setDraft({ ...draft, members: { ...draft.members, [department]: ids } });
  const toggleFeature = (department: CompanyRole, level: Level, key: AccessKey, on: boolean) => {
    const current = featuresOf(draft, department, level);
    const next = ACCESS_ITEMS.map((item) => item.key as string).filter((item) => item === key ? on : current.includes(item));
    setDraft({ ...draft, features: { ...draft.features, [department]: { ...draft.features[department], [level]: next } } });
  };
  const resetFeatures = (department: CompanyRole) => {
    const features = { ...draft.features };
    delete features[department];
    setDraft({ ...draft, features });
  };
  const save = async () => {
    setBusy(true);
    try {
      await saveDepartmentSettings(draft);
      setSaved(JSON.stringify(draft));
      setNotice("Đã lưu phòng ban. Mọi người tải lại trang là có quyền mới.", "success");
    } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };

  return (
    <section className="panel pj-section" aria-labelledby="dept-title">
      <div className="page-head" style={{ marginBottom: 0 }}>
        <h2 id="dept-title"><Users className="ico" size={18} aria-hidden="true" /> Phòng ban: Trưởng phòng, Thành viên và chức năng</h2>
        <div className="button-row">
          {dirty && <button type="button" className="button" disabled={busy} onClick={() => setDraft(JSON.parse(saved) as Draft)}>Hoàn tác</button>}
          <button type="button" className="button primary" disabled={busy || !dirty} onClick={() => void save()}>{busy ? "Đang lưu…" : "Lưu phòng ban"}</button>
        </div>
      </div>
      <p className="muted"><b>Trưởng phòng</b> là người giữ chức danh ở mục trên (ký duyệt phiếu). <b>Thành viên</b> thuộc phòng nhưng không ký duyệt. Tick chức năng mỗi cấp được dùng; chưa chỉnh thì theo mặc định. Quyền tick riêng ở trang Tài khoản vẫn cộng thêm.</p>
      <ol className="po-stage-editor">
        {COMPANY_ROLES.map((role) => {
          const department = role.key;
          const heads = props.heads[department] ?? [];
          const members = (draft.members[department] ?? []).filter((id) => !heads.includes(id));
          const isOpen = open === department;
          return (
            <li key={department} className={`has-tree${isOpen ? " is-open" : ""}`} style={{ gridTemplateColumns: "1fr" }}>
              <button type="button" className="po-stage-toggle" aria-expanded={isOpen} onClick={() => setOpen(isOpen ? null : department)}>
                {isOpen ? "▾" : "▸"} {DEPT_NAMES[department]} <small className="muted">{heads.length} trưởng phòng · {members.length} thành viên{draft.features[department] ? " · đã chỉnh chức năng" : ""}</small>
              </button>
              {isOpen && (
                <div className="po-stage-tree" style={{ display: "block" }}>
                  <p><b>Trưởng phòng:</b> {heads.length ? heads.map(nameOf).join(", ") : <span className="muted">chưa có (đặt ở mục Chức danh phía trên)</span>}</p>
                  <div><b>Thành viên:</b>
                    <ul className="file-chips">{members.map((id) => <li key={id} className="file-chip">{nameOf(id)} <button type="button" className="link-button" aria-label={`Bỏ ${nameOf(id)}`} onClick={() => setMembers(department, members.filter((item) => item !== id))}>×</button></li>)}</ul>
                    {!members.length && <small className="muted">Chưa có thành viên.</small>}
                    <EmployeePicker key={`${department}-${pickerKey}`} label="Thêm thành viên" source={props.employees} exclude={new Set([...heads, ...members])} onPick={(option) => {
                      if (!option) return;
                      remember(option.id, option.name);
                      setMembers(department, [...members, option.id]);
                      setPickerKey((value) => value + 1);
                    }} />
                  </div>
                  <div className="table-scroll">
                    <table>
                      <thead><tr><th>Chức năng</th>{(["head", "member"] as const).map((level) => <th key={level} style={{ textAlign: "center" }}>{LEVEL_LABELS[level]}</th>)}</tr></thead>
                      <tbody>
                        {ACCESS_ITEMS.map((item) => (
                          <tr key={item.key}>
                            <td title={item.hint}><small className="muted">{item.group}</small> · {item.label}</td>
                            {(["head", "member"] as const).map((level) => (
                              <td key={level} style={{ textAlign: "center" }}>
                                <input type="checkbox" aria-label={`${DEPT_NAMES[department]} – ${LEVEL_LABELS[level]}: ${item.label}`} checked={featuresOf(draft, department, level).includes(item.key)} onChange={(event) => toggleFeature(department, level, item.key, event.target.checked)} />
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                  {draft.features[department] && <button type="button" className="link-button" onClick={() => resetFeatures(department)}>Về chức năng mặc định</button>}
                </div>
              )}
            </li>
          );
        })}
      </ol>

      <h3><ShoppingCart className="ico" size={16} aria-hidden="true" /> Được đặt mua mọi dự án</h3>
      <p className="muted">Ngoài người kỹ thuật thuộc dự án (vai trò Kỹ sư, hoặc thuộc P. Kỹ thuật và có trong dự án), PM và Giám đốc, chỉ những người này được lập YCVT / PO cho mọi dự án.</p>
      <ul className="file-chips">{draft.buyers.map((id) => <li key={id} className="file-chip">{nameOf(id)} <button type="button" className="link-button" aria-label={`Bỏ ${nameOf(id)}`} onClick={() => setDraft({ ...draft, buyers: draft.buyers.filter((item) => item !== id) })}>×</button></li>)}</ul>
      {!draft.buyers.length && <small className="muted">Chưa có ai.</small>}
      <EmployeePicker key={`buyers-${pickerKey}`} label="Thêm người" source={props.employees} exclude={new Set(draft.buyers)} onPick={(option) => {
        if (!option) return;
        remember(option.id, option.name);
        setDraft({ ...draft, buyers: [...draft.buyers, option.id] });
        setPickerKey((value) => value + 1);
      }} />
    </section>
  );
}
