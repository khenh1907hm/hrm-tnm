"use client";
import { Fragment, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { FileUp } from "lucide-react";
import { systemClock, todayVN } from "../../../lib/clock";
import { COVER_SECTION_LABELS, type CoverImport, type CoverItem, type CoverSection } from "../../../modules/procurement-forms/coverImport";
import type { ProjectStore } from "../../../modules/projects/store";
import { ADD_MEMBER_ROLES, DEFAULT_SITE_SETTINGS, MEMBER_ROLE_LABELS, type MemberRole, type Project, type ProjectInput } from "../../../modules/projects/types";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { coverInfo } from "../../../modules/procurement-forms/coverUpdate";
import { coverFiles } from "./coverFiles";
import { CoverUpdateModal } from "./CoverUpdateModal";
import { createFromCover, type CoverPm, type CoverStep } from "./coverCreate";
import { SubmitForSigning } from "./SubmitForSigning";
import type { Notify } from "../Toast";
import { projectCodeKey } from "../../../modules/projects/rules";
import { SiteFields } from "./SiteFields";
import type { OwnProjectCreator } from "./ownProjectCreator";
import { errorMessage } from "./projectShared";

const SECTIONS: readonly CoverSection[] = ["project", "contract", "budget", "boq"];
const STATUS_PILL = (item: CoverItem) => item.status === "ok" ? <span className="pill ok">Đã có</span> : item.status === "check" ? <span className="pill warn">Kiểm tra</span> : item.required ? <span className="pill bad">Phải nhập</span> : <span className="pill">Tùy chọn</span>;

/**
 * Nút "Import cover file" ở trang Dự án: một file Excel 3 sheet (báo giá, BoQ, Budget Sheet) → xem trước phần đọc được / phần phải nhập tay
 * → tạo dự án + Confirm Contract nháp (kèm chính file này ở ô đính kèm bắt buộc) + ngân sách nháp. Các nút "Nhập từ Excel" riêng của từng tab vẫn giữ nguyên.
 */
export function CoverImportModal(props: {
  store: ProjectStore; selfPm: OwnProjectCreator | null; canEditProject: boolean; setNotice: Notify; onClose: () => void; onOpenProject: (project: Project) => void;
  /** Ô chọn một nhân sự (dùng lại bộ chọn của form Tạo dự án). */
  employeePicker: (label: string, onPick: (person: CoverPm | null) => void, exclude?: ReadonlySet<string>) => ReactNode;
}) {
  const { store, selfPm } = props;
  const today = todayVN(systemClock);
  const purchase = useMemo(() => getPurchaseStore(store.mode), [store.mode]);
  const [coverFile, setCoverFile] = useState<File | null>(null);
  const [cover, setCover] = useState<CoverImport | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [pm, setPm] = useState<CoverPm | null>(null);
  // Phần file không có: người dùng nhập ngay trong modal
  const [owner, setOwner] = useState("");
  const [confirmation, setConfirmation] = useState<"confirmed" | "tentative">("tentative");
  const [members, setMembers] = useState<(CoverPm & { role: MemberRole })[]>([]);
  const [memberPicker, setMemberPicker] = useState(0);
  const [site, setSite] = useState<ProjectInput>(() => ({
    code: "", name: "", customerId: null, customerName: "", site: "", address: "", pmEmployeeId: null, plannedStart: today, plannedEnd: today, actualStart: null, actualEnd: null,
    stdHours: 8, weeklyOff: [0], status: "planning", note: "", ...DEFAULT_SITE_SETTINGS,
  }));
  const setSiteField = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]) => setSite((current) => ({ ...current, [key]: value }));
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ project: Project; steps: CoverStep[] } | null>(null);

  // Báo trùng mã ngay khi đọc file / gõ mã (máy chủ vẫn chặn lần cuối, kể cả dự án người này không nhìn thấy)
  const [taken, setTaken] = useState<Project[]>([]);
  const [updating, setUpdating] = useState<Project | null>(null);
  useEffect(() => {
    let active = true;
    void store.listProjects().then((list) => { if (active) setTaken(list); }, () => undefined);
    return () => { active = false; };
  }, [store]);
  const existing = code.trim() ? taken.find((project) => projectCodeKey(project.code) === projectCodeKey(code)) : undefined;
  const duplicate = Boolean(existing);

  const read = async (file: File) => {
    setBusy(true); setError("");
    try {
      const { parseCoverWorkbook } = await import("../../../modules/procurement-forms/coverImport");
      const result = await parseCoverWorkbook(await file.arrayBuffer(), await purchase.costCodes());
      setCover(result); setCoverFile(file); setCode(result.project.code); setName(result.project.name); setAddress(result.project.address);
    } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  const create = async () => {
    if (!cover || !coverFile) return;
    if (!code.trim() || !name.trim()) { setError("Nhập mã và tên dự án."); return; }
    if (duplicate) { setError("Mã dự án đã tồn tại."); return; }
    if (!address.trim()) { setError("Nhập địa chỉ công trình (dùng làm nơi giao hàng của đơn mua cho dự án)."); return; }
    if (selfPm && !pm) { setError("Chọn PM của dự án."); return; }
    setBusy(true); setError("");
    if ((site.siteLat === null) !== (site.siteLng === null)) { setError("Nhập đủ cả vĩ độ và kinh độ của công trường, hoặc để trống cả hai."); setBusy(false); return; }
    try {
      const { siteLat, siteLng, workStart, workEnd, lunchStart, lunchEnd } = site;
      setDone(await createFromCover({ store, purchase, cover, today, code, name, address, pm, selfPm, extras: { ownerName: owner, confirmation, site: { siteLat, siteLng, workStart, workEnd, lunchStart, lunchEnd }, members },
        storeCover: (projectId) => coverFiles.save(projectId, coverFile, coverInfo(cover)) }));
    } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  // Các mục này nhập ngay ở form bên dưới nên không liệt kê trong bảng
  const inForm = new Set(["Địa chỉ công trình", "Chủ đầu tư", "Thành viên tham gia", "Vị trí GPS công trường", "Trường hợp (Xác nhận / Xác nhận tạm)"]);
  const fileItems = cover ? cover.items.filter((item) => !inForm.has(item.label)) : [];
  const counts = cover ? {
    ok: fileItems.filter((item) => item.status === "ok").length,
    check: fileItems.filter((item) => item.status === "check").length,
    required: fileItems.filter((item) => item.status === "manual" && item.required).length,
    optional: fileItems.filter((item) => item.status === "manual" && !item.required).length,
  } : null;

  const table = (items: readonly CoverItem[]) => SECTIONS.map((section) => {
    const rows = items.filter((item) => item.section === section);
    if (!rows.length) return null;
    return (
      <div key={section} className="ci-box">
        <h3>{COVER_SECTION_LABELS[section]}</h3>
        <div className="table-scroll"><table className="pj-table ci-table"><tbody>
          {rows.map((item) => <tr key={item.label} style={{ cursor: "default" }}><td>{STATUS_PILL(item)}</td><td><b>{item.label}</b></td><td>{item.value}</td><td className="muted">{item.note}</td></tr>)}
        </tbody></table></div>
      </div>
    );
  });

  // Màn hình kết quả: việc còn phải làm tay (mục nhập ở form mà để trống cũng tính), phải nhập trước rồi tùy chọn
  const left = (label: string, note: string): CoverItem => ({ section: "project", label, status: "manual", value: "", note, required: false });
  const todo: CoverItem[] = cover ? [
    ...(pm ? [] : [left("PM của dự án", "Chọn ở Sửa dự án.")]),
    ...(members.length ? [] : [left("Thành viên tham gia", "Thêm ở tab Sơ đồ & thành viên.")]),
    ...(site.siteLat !== null ? [] : [left("Vị trí GPS công trường", "Chỉ cần khi cho chấm công GPS (Sửa dự án).")]),
    ...(owner.trim() ? [] : [{ ...left("Chủ đầu tư", "Nhập ở tab Confirm Contract."), section: "contract" as const }]),
    ...fileItems.filter((item) => item.status !== "ok").sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)) || (a.status === "manual" ? 0 : 1) - (b.status === "manual" ? 0 : 1)),
  ] : [];

  if (updating && cover && coverFile) return <CoverUpdateModal store={store} project={updating} canEditProject={props.canEditProject} setNotice={props.setNotice} initial={{ cover, file: coverFile }} onClose={props.onClose} onDone={() => props.onOpenProject(updating)} />;

  return (
    <div className="modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape" && !busy) props.onClose(); }}>
      <section className="modal-card ci-card" role="dialog" aria-modal="true" aria-labelledby="ci-title">
        <header><h2 id="ci-title"><FileUp className="ico" size={18} aria-hidden="true" /> Import cover file</h2><button type="button" className="close" aria-label="Đóng" disabled={busy} onClick={props.onClose}>×</button></header>
        <div className="ci-body">
          {!cover && (
            <>
              <p className="muted">Chọn hoặc kéo thả file Excel gồm 3 sheet: báo giá TNM gửi khách (cover), BoQ chi tiết và Budget Sheet (P-COST-03). Hệ thống đọc, cho bạn xem phần nào đã điền được và phần nào phải nhập tay, rồi mới tạo dự án, Confirm Contract nháp (tự đính kèm chính file này) và ngân sách nháp. Dự án đã có thì cập nhật theo cover mới. Chưa lưu gì khi chưa bấm nút xác nhận.</p>
              <label className="drop-box"><FileUp size={30} aria-hidden="true" /><b>{busy ? "Đang đọc…" : "Kéo thả file Excel vào đây"}</b><small>hoặc bấm để chọn file .xlsx từ máy</small>
                <input type="file" accept=".xlsx" hidden disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void read(file); }} />
              </label>
            </>
          )}
          {cover && counts && !done && (
            <>
              <p className="muted"><b>{coverFile?.name}</b>: báo giá <b>{cover.sheets.quote ?? "—"}</b> · BoQ <b>{cover.sheets.boq ?? "—"}</b> · budget <b>{cover.sheets.budget ?? "—"}</b></p>
              <div className="ci-counts">
                <span className="pill ok">{counts.ok} đã có</span><span className="pill warn">{counts.check} cần kiểm tra</span><span className="pill bad">{counts.required} phải nhập tay</span><span className="pill">{counts.optional} tùy chọn</span>
              </div>
              {existing && <div className="ci-existing" role="status">
                <p><b>{existing.code} · {existing.name}</b> đã có trên hệ thống. Cập nhật cover cho dự án này, không cần tạo dự án thứ hai.</p>
                <button type="button" className="button primary" disabled={busy} onClick={() => setUpdating(existing)}>Cập nhật dự án này</button>
              </div>}
              <div className="ci-box"><h3>Thông tin dự án</h3><div className="form-grid ci-form">
                <label className="field"><span>Mã dự án *</span><input value={code} maxLength={40} aria-invalid={duplicate} onChange={(event) => setCode(event.target.value)} />{duplicate && <small className="form-error" role="alert">Mã dự án đã tồn tại.</small>}</label>
                <label className="field"><span>Tên dự án *</span><input value={name} maxLength={300} onChange={(event) => setName(event.target.value)} /></label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Địa chỉ công trình *</span><input value={address} maxLength={300} placeholder="Số nhà / lô, đường, KCN, tỉnh / thành" onChange={(event) => setAddress(event.target.value)} />{address && !/[\d,]/.test(address) && <small className="field-hint">Chỉ có tên tỉnh / thành, nên nhập đủ số nhà / lô, đường, KCN.</small>}</label>
              </div></div>
              {table(fileItems)}
              <div className="ci-box"><h3>Nhập thêm (file không có)</h3><div className="form-grid ci-form">
                <label className="field"><span>Chủ đầu tư</span><input value={owner} maxLength={200} onChange={(event) => setOwner(event.target.value)} /></label>
                <label className="field"><span>Trường hợp Confirm Contract</span><select value={confirmation} onChange={(event) => setConfirmation(event.target.value as "confirmed" | "tentative")}><option value="tentative">Xác nhận tạm</option><option value="confirmed">Xác nhận</option></select></label>
                {props.employeePicker(selfPm ? "PM (quản lý dự án) *" : "PM (quản lý dự án)", setPm)}
              </div></div>
              <fieldset className="ci-box">
                <legend>Thành viên tham gia dự án</legend>
                <Fragment key={memberPicker}>{props.employeePicker("Thêm người", (person) => { if (!person) return; setMembers((list) => [...list, { ...person, role: "engineer" }]); setMemberPicker((value) => value + 1); }, new Set([...members.map((member) => member.id), ...(pm ? [pm.id] : [])]))}</Fragment>
                {members.length > 0 && <ul className="pj-create-list">{members.map((member) => (
                  <li key={member.id}>{member.code} · {member.name}
                    <select aria-label={`Vai trò của ${member.name}`} value={member.role} onChange={(event) => { const role = event.target.value as MemberRole; setMembers((list) => list.map((other) => other.id === member.id ? { ...other, role } : other)); }}>
                      {ADD_MEMBER_ROLES.map((role) => <option key={role} value={role}>{MEMBER_ROLE_LABELS[role]}</option>)}
                    </select>
                    <button type="button" className="link-button" onClick={() => setMembers((list) => list.filter((other) => other.id !== member.id))}>Bỏ</button></li>
                ))}</ul>}
              </fieldset>
              <fieldset className="ci-box"><legend>Vị trí công trường (chấm công GPS)</legend><SiteFields draft={site} set={setSiteField} /></fieldset>
            </>
          )}
          {done && cover && (
            <>
              <p><b>Đã tạo dự án {done.project.code}.</b> Kiểm tra rồi gửi ký từng việc bên dưới (mở dự án cũng gửi được).</p>
              <SubmitForSigning store={store} projectId={done.project.id} canContract canBudget setNotice={props.setNotice} always />
              <ul className="ci-steps">{done.steps.map((step) => <li key={step.label}><span className={`pill ${step.ok ? "ok" : "bad"}`}>{step.ok ? "Xong" : "Lỗi"}</span> {step.label}{step.detail ? <small className="muted"> · {step.detail}</small> : null}</li>)}</ul>
              <h3 className="ci-todo-title">Còn phải làm tay ({todo.length})</h3>
              {table(todo)}
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <footer>
          {done
            ? <><button type="button" className="button" onClick={props.onClose}>Đóng</button><button type="button" className="button primary" onClick={() => props.onOpenProject(done.project)}>Mở dự án</button></>
            : <><button type="button" className="button" disabled={busy} onClick={props.onClose}>Hủy</button>
              {cover && <><button type="button" className="button" disabled={busy} onClick={() => { setCover(null); setError(""); }}>Chọn file khác</button><button type="button" className="button primary" disabled={busy || duplicate} onClick={() => void create()}>{busy ? "Đang tạo…" : "Tạo dự án"}</button></>}</>}
        </footer>
      </section>
    </div>
  );
}
