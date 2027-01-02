"use client";
import { myAccount } from "../accountApi";
import { openingHoursOf } from "../../../modules/projects/openingHours";
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { FileUp, FolderKanban, Plus, Search } from "lucide-react";
import { systemClock, todayVN } from "../../../lib/clock";
import { addDays } from "../../../lib/dates";
import { normalizeText } from "../../../lib/text";
import type { Actor } from "../../../modules/auth/permissions";
import { budgetSummary, formatPct } from "../../../modules/projects/budget";
import { formatVnd } from "../../../modules/projects/cost";
import type { ProjectStore } from "../../../modules/projects/store";
import { DEFAULT_SITE_SETTINGS, SITE_RADIUS_M, ADD_MEMBER_ROLES, MEMBER_ROLE_LABELS, PROJECT_KIND_LABELS, PROJECT_STATUS_LABELS, type MemberRole, type Project, type ProjectMember, type ProjectBudget, type ProjectInput, type ProjectStatus } from "../../../modules/projects/types";
import { isLink, mapsOpenUrl } from "../../../lib/mapsLink";
import { CONTRACT_STATE_UI, projectContractStates, type ContractState } from "../accountApi";
import type { Participant } from "./ProjectApproversPanel";
import type { Notify } from "../Toast";
import { CoverImportModal } from "./CoverImportModal";
import { ProjectDetail } from "./ProjectDetail";
import { useListReturn, useUrlParam } from "../urlParams";
import { onlyMyProjects, ownProjectCreator, type OwnProjectCreator } from "./ownProjectCreator";
import { canCreateProject, defaultJoinDate, defaultLeaveDate, errorMessage, type EmployeeOption, type EmployeeSource } from "./projectShared";
import "./projects.css";
import { SiteFields } from "./SiteFields";
import { SkeletonCards, SkeletonPage } from "../Skeleton";

type Props = {
  store: ProjectStore;
  ready: boolean;
  actor: Actor;
  employees: EmployeeSource;
  projectId: string | null;
  onOpen: (projectId: string | null) => void;
  setNotice: Notify;
};

const STATUS_TONE: Record<ProjectStatus, string> = { planning: "", active: "ok", paused: "warn", done: "", archived: "" };

/** Trang Dự án: danh sách (thẻ) hoặc chi tiết một dự án theo URL /du-an/<id>. */
/** Mỗi tab lọc danh sách dự án một đường dẫn: /du-an?loc=… */
type ListFilter = ProjectStatus | "open" | "all";
const LIST_SLUGS: Record<ListFilter, string> = { open: "dang-mo", planning: "lap-ke-hoach", active: "dang-thi-cong", paused: "tam-dung", done: "hoan-thanh", archived: "da-an", all: "tat-ca" };

export function ProjectsPage(props: Props) {
  const { store, ready, actor, setNotice } = props;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [usage, setUsage] = useState<Record<string, { used: number; budget: number }>>({});
  const [query, setQuery] = useState("");
  const [loc, setLoc] = useUrlParam("loc");
  const status = (Object.keys(LIST_SLUGS) as ListFilter[]).find((key) => LIST_SLUGS[key] === loc) ?? "open";
  const setStatus = (next: ListFilter) => setLoc(LIST_SLUGS[next]);
  const returnToList = useListReturn(!props.projectId);
  const closeProject = () => { props.onOpen(null); returnToList(); };
  const [form, setForm] = useState<Project | "new" | null>(null);
  const [coverOpen, setCoverOpen] = useState(false);
  // Dự án chỉ "tạo thành công" khi Confirm Contract được duyệt: xanh lá = đã duyệt, đỏ = bị từ chối, xanh dương = chờ duyệt
  const [states, setStates] = useState<Record<string, ContractState>>({});
  useEffect(() => {
    if (store.mode !== "live" || !projects) return;
    let active = true;
    void projectContractStates().then((value) => { if (active) setStates(value); }, () => undefined);
    return () => { active = false; };
  }, [store.mode, projects]);

  const fail = useCallback((error: unknown) => { setNotice(errorMessage(error), "error"); setProjects([]); }, [setNotice]);
  // Chỉ dự án của mình (chế độ demo giữ nguyên)
  const listMine = useCallback(async () => { const list = await store.listProjects(); return store.mode === "live" ? onlyMyProjects(list) : list; }, [store]);
  const load = useCallback(async () => { try { setProjects(await listMine()); } catch (error) { fail(error); } }, [listMine, fail]);

  // Danh sách dự án hiện ngay khi có (một truy vấn); mở /du-an/<id> không phải chờ tính ngân sách của mọi dự án
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void listMine().then((list) => { if (active) setProjects(list); }, (error: unknown) => { if (active) fail(error); });
    return () => { active = false; };
  }, [ready, listMine, fail]);

  const shown = useMemo(() => {
    const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
    return (projects ?? []).filter((project) => (status === "all" || (status === "open" ? project.status !== "archived" && project.status !== "done" : project.status === status))
      && tokens.every((token) => normalizeText(`${project.code} ${project.name} ${project.customerName} ${project.site}`).includes(token)));
  }, [projects, query, status]);

  // Số đã dùng so với ngân sách trên thẻ chỉ Admin và Giám đốc thấy (từ đó tính ra số dư)
  const [isDirector, setIsDirector] = useState(false);
  useEffect(() => {
    let active = true;
    void myAccount().then((account) => { if (active) setIsDirector(Boolean(account?.isDirector)); });
    return () => { active = false; };
  }, []);
  const showBudget = actor.role === "admin" || isDirector;
  // % ngân sách trên thẻ tải sau, chỉ cho thẻ đang hiện và chưa tải (mỗi dự án vài truy vấn); mở /du-an/<id> thì không tải
  const fetchedUsage = useRef(new Set<string>());
  const [usageRound, setUsageRound] = useState(0);
  const usageIds = props.projectId ? "" : shown.filter((project) => project.status !== "archived").map((project) => project.id).join(",");
  useEffect(() => {
    if (!usageIds || !projects) return;
    const wanted = new Set(usageIds.split(",").filter((id) => !fetchedUsage.current.has(id)));
    if (!wanted.size) return;
    for (const id of wanted) fetchedUsage.current.add(id);
    void fetchUsage(store, projects.filter((project) => wanted.has(project.id))).then((value) => setUsage((current) => ({ ...current, ...value })), () => { for (const id of wanted) fetchedUsage.current.delete(id); });
    // Chỉ chạy khi tập thẻ đang hiện đổi hoặc tải lại
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store, usageIds, usageRound]);
  // Tải lại sau khi sửa / tạo dự án: tính lại ngân sách
  const reloadAll = useCallback(async () => { fetchedUsage.current.clear(); setUsage({}); await load(); setUsageRound((value) => value + 1); }, [load]);

  // Kỹ sư / nhân viên kỹ thuật không có quyền quản lý mọi dự án: tạo được dự án và chọn PM; không sửa được dự án của người khác
  const [selfPm, setSelfPm] = useState<OwnProjectCreator | null>(null);
  const manages = canCreateProject(actor);
  useEffect(() => {
    if (manages || store.mode !== "live") return;
    let active = true;
    void ownProjectCreator().then((value) => { if (active) setSelfPm(value); });
    return () => { active = false; };
  }, [manages, store.mode]);
  const mayCreate = manages || selfPm !== null;
  const coverPmSource = useMemo<EmployeeSource>(() => props.employees ?? (selfPm ? { search: async (query: string) => (await store.orgChartPeople(query)).map((person) => ({ id: person.id, code: person.code, name: person.name, position: person.position })) } : null), [props.employees, selfPm, store]);

  const current = props.projectId ? projects?.find((project) => project.id === props.projectId) ?? null : null;
  if (props.projectId) {
    if (!projects) return <SkeletonPage kind="detail" label="Đang tải dự án…" />;
    if (!current) return <section className="pj-page"><div className="panel empty-state"><p>Không tìm thấy dự án, hoặc bạn không có quyền xem dự án này.</p><button type="button" className="button" onClick={() => props.onOpen(null)}>Về danh sách dự án</button></div></section>;
    return <ProjectDetail key={current.id} {...props} project={current} onBack={closeProject} onEdit={() => setForm(current)} onChanged={() => void reloadAll()}>
      {form && <ProjectFormModal store={store} employees={props.employees} selfPm={form === "new" ? selfPm : null} initial={form === "new" ? null : form} onClose={() => setForm(null)} onSaved={(saved) => { setForm(null); setNotice("Đã lưu dự án.", "success"); void reloadAll(); if (form === "new") props.onOpen(saved.id); }} />}
    </ProjectDetail>;
  }

  return (
    <section className="pj-page">
      <div className="page-head">
        <div><h1>Dự án</h1><p>Ngày bắt đầu, kết thúc, sơ đồ nhân sự, chấm công và ngân sách của từng dự án.</p></div>
        {mayCreate && <div className="button-row">
          <button type="button" className="button" onClick={() => setCoverOpen(true)} title="Tạo dự án, hoặc cập nhật dự án đã có, từ file Excel 3 sheet: báo giá, BoQ, Budget Sheet"><FileUp className="ico" size={16} aria-hidden="true" /> Import cover file</button>
          <button type="button" className="button primary" onClick={() => setForm("new")}><Plus className="ico" size={16} aria-hidden="true" /> Tạo dự án</button>
        </div>}
      </div>
      <div className="pj-toolbar">
        <label className="sr-only" htmlFor="pj-search">Tìm dự án</label>
        <input id="pj-search" type="search" placeholder="Tìm theo mã, tên, khách hàng, địa điểm" value={query} onChange={(event) => setQuery(event.target.value)} />
      </div>
      {/* Thanh lọc theo trạng thái. Dự án đã ẩn (lưu trữ) chỉ Admin và sếp thấy (cơ sở dữ liệu không trả về cho người khác) */}
      {projects && <nav className="section-tabs employee-status-tabs" aria-label="Lọc dự án theo trạng thái">
        {([
          ["open", "Đang mở", (project: Project) => project.status !== "archived" && project.status !== "done"],
          ["planning", PROJECT_STATUS_LABELS.planning, (project: Project) => project.status === "planning"],
          ["active", PROJECT_STATUS_LABELS.active, (project: Project) => project.status === "active"],
          ["paused", PROJECT_STATUS_LABELS.paused, (project: Project) => project.status === "paused"],
          ["done", PROJECT_STATUS_LABELS.done, (project: Project) => project.status === "done"],
          ["archived", "Đã ẩn (lưu trữ)", (project: Project) => project.status === "archived"],
          ["all", "Tất cả", () => true],
        ] as const).filter(([key]) => key !== "archived" || showBudget).map(([key, label, match]) => (
          <a key={key} href="#" role="tab" aria-selected={status === key} className={status === key ? "is-active" : undefined}
            onClick={(event) => { event.preventDefault(); setStatus(key); }}>{label} <span className="pill">{projects.filter(match).length}</span></a>
        ))}
      </nav>}
      {!projects ? <SkeletonCards label="Đang tải dự án…" /> : !shown.length ? (
        <div className="panel empty-state">
          <Search size={28} aria-hidden="true" />
          <p>{projects.length ? "Không có dự án khớp bộ lọc." : mayCreate ? "Chưa có dự án nào. Bấm “Tạo dự án” để bắt đầu." : "Bạn chưa được giao dự án nào."}</p>
        </div>
      ) : (
        <div className="pj-cards">
          {shown.map((project) => {
            const money = usage[project.id];
            const pct = money ? money.used / money.budget : 0;
            const level = pct >= 1 ? "over" : pct >= 0.8 ? "warn" : "";
            return (
              <button type="button" key={project.id} className={`pj-card${store.mode === "live" && project.kind !== "maintenance" ? ` cc-${CONTRACT_STATE_UI[states[project.id] ?? "none"].tone}` : ""}`} onClick={() => props.onOpen(project.id)}>
                <span className="pj-code">{project.code}</span>
                {project.kind === "maintenance" && <span className="pill">Bảo trì</span>}
                {store.mode === "live" && project.kind !== "maintenance" && <span className={`cc-pill cc-${CONTRACT_STATE_UI[states[project.id] ?? "none"].tone}`}>{CONTRACT_STATE_UI[states[project.id] ?? "none"].label}</span>}
                <h3>{project.name}</h3>
                <div className="pj-meta">
                  <span className={`pill ${STATUS_TONE[project.status]}`}>{PROJECT_STATUS_LABELS[project.status]}</span>
                  {project.customerName && <span>{project.customerName}</span>}
                  <span>{formatDateVn(project.plannedStart)} – {formatDateVn(project.plannedEnd)}</span>
                </div>
                {money && !showBudget && <small className="muted">Ngân sách {formatVnd(money.budget)}</small>}
                {money && showBudget && <>
                  <div className={`pj-bar ${level}`} role="img" aria-label={`Đã dùng ${formatPct(pct)} ngân sách`}><span style={{ width: `${Math.min(100, pct * 100)}%` }} /></div>
                  <small className="muted">Đã dùng {formatVnd(money.used)} / {formatVnd(money.budget)} ({formatPct(pct)})</small>
                </>}
              </button>
            );
          })}
        </div>
      )}
      {form && <ProjectFormModal store={store} employees={props.employees} selfPm={form === "new" ? selfPm : null} initial={form === "new" ? null : form} onClose={() => setForm(null)} onSaved={(saved) => { setForm(null); setNotice("Đã tạo dự án.", "success"); void reloadAll(); props.onOpen(saved.id); }} />}
      {coverOpen && <CoverImportModal store={store} selfPm={selfPm} canEditProject={manages} setNotice={setNotice}
        onClose={() => { setCoverOpen(false); void reloadAll(); }}
        onOpenProject={(saved) => { setCoverOpen(false); void reloadAll(); props.onOpen(saved.id); }}
        employeePicker={(label, onPick, exclude) => <EmployeePicker label={label} source={coverPmSource} {...(exclude ? { exclude } : {})} onPick={(option) => onPick(option ? { id: option.id, code: option.code, name: option.name } : null)} />} />}
    </section>
  );
}

/** % ngân sách cho thẻ dự án (chỉ dự án người xem được xem tiền: RLS trả rỗng với người khác). */
async function fetchUsage(store: ProjectStore, list: readonly Project[]) {
  const today = todayVN(systemClock);
  const entries = await Promise.all(list.map(async (project) => {
    const [budgets, costs, expenses, subcontracts, payments] = await Promise.all([store.getBudgets(project.id), store.listCosts(project.id, "0001-01-01", "9999-12-31"), store.listExpenses(project.id), store.listSubcontracts(project.id), store.listPayments(project.id)]);
    // Cùng công thức với trang chi tiết (PRJ-09) để số trên thẻ khớp số ở Tổng quan
    const { total } = budgetSummary({ budgets: budgets ?? [], costs: costs ?? [], expenses: expenses ?? [], subcontracts, payments: payments ?? [], today, remainingWorkdays: 0 });
    return [project.id, { used: total.used, budget: total.budget }] as const;
  }));
  return Object.fromEntries(entries.filter(([, value]) => value.budget > 0)) as Record<string, { used: number; budget: number }>;
}

export const formatDateVn = (date: string | null) => date ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : "—";

const WEEKDAYS = ["CN", "T2", "T3", "T4", "T5", "T6", "T7"];

/** Tạo, sửa dự án (spec 3.1) kèm ngân sách 4 khoản khi tạo mới. */
export function ProjectFormModal(props: { store: ProjectStore; employees: EmployeeSource; selfPm?: OwnProjectCreator | null | undefined; initial: Project | null; onClose: () => void; onSaved: (project: Project) => void }) {
  const today = todayVN(systemClock);
  const [draft, setDraft] = useState<ProjectInput>(() => props.initial ?? {
    code: "", name: "", customerId: null, customerName: "", site: "", address: "", pmEmployeeId: null, plannedStart: today, plannedEnd: today, actualStart: null, actualEnd: null,
    stdHours: 8, weeklyOff: [0], status: "planning", note: "", ...DEFAULT_SITE_SETTINGS, openingWorkdays: 0, openingHours: 0, openingAsOf: null,
  });
  const [pmName, setPmName] = useState("");
  // Kỹ sư / nhân viên kỹ thuật tạo dự án không có quyền xem nhân sự: chọn PM, thành viên từ danh bạ sơ đồ tổ chức
  const { store, employees, selfPm } = props;
  const source = useMemo<EmployeeSource>(() => employees ?? (selfPm ? { search: async (query: string) => (await store.orgChartPeople(query)).map((person) => ({ id: person.id, code: person.code, name: person.name, position: person.position })) } : null), [employees, selfPm, store]);
  // Khi tạo: thành viên tham gia (người duyệt cài ở tab Quy trình duyệt của dự án)
  const [members, setMembers] = useState<(Participant & { role: MemberRole })[]>([]);
  const [memberPicker, setMemberPicker] = useState(0);
  // Ngày vào dự án của người mới thêm (null = tự lấy: tạo mới thì ngày bắt đầu, sửa thì hôm nay hoặc ngày bắt đầu nếu dự án đã qua)
  const [joinDate, setJoinDate] = useState<string | null>(null);
  const [error, setError] = useState("");
  // Khi sửa: thành viên đang có trong dự án và những người đánh dấu bỏ (áp dụng khi bấm Lưu)
  const [existing, setExisting] = useState<ProjectMember[] | null>(props.initial ? null : []);
  const [dropped, setDropped] = useState<Set<string>>(new Set());
  useEffect(() => {
    if (!props.initial) return;
    let active = true;
    void props.store.listMembers(props.initial.id).then((list) => { if (active) setExisting(list); }, (caught: unknown) => { if (active) { setExisting([]); setError(errorMessage(caught)); } });
    return () => { active = false; };
  }, [props.initial, props.store]);
  const isCurrent = (member: ProjectMember) => member.leftOn === null || member.leftOn >= today;
  const kept = (existing ?? []).filter((member) => !dropped.has(member.id));
  const hasReports = (member: ProjectMember) => kept.some((other) => other.parentId === member.id && isCurrent(other));
  const [busy, setBusy] = useState(false);
  const memberJoinedOn = joinDate ?? (props.initial ? defaultJoinDate(draft, today) : draft.plannedStart);
  const maintenance = draft.kind === "maintenance";
  const set = <K extends keyof ProjectInput>(key: K, value: ProjectInput[K]) => setDraft((current) => ({ ...current, [key]: value }));

  // Chữ đang gõ ở ô số công (dữ liệu lưu bằng giờ)
  const [openingText, setOpeningText] = useState<string | null>(null);
  const submit = async () => {
    if (!draft.code.trim() || !draft.name.trim()) { setError("Nhập mã và tên dự án."); return; }
    if (!maintenance && !draft.address?.trim()) { setError("Nhập địa chỉ công trình (dùng làm nơi giao hàng của đơn mua cho dự án)."); return; }
    if (draft.plannedEnd < draft.plannedStart) { setError("Ngày kết thúc dự kiến phải sau hoặc bằng ngày bắt đầu."); return; }
    if (draft.actualStart && draft.actualEnd && draft.actualEnd < draft.actualStart) { setError("Ngày kết thúc thực tế phải sau ngày bắt đầu thực tế."); return; }
    if (!(draft.workEnd > draft.workStart) || draft.lunchEnd < draft.lunchStart) { setError("Giờ kết thúc phải sau giờ bắt đầu; giờ hết nghỉ trưa không trước giờ bắt đầu nghỉ."); return; }
    if (members.length && memberJoinedOn < draft.plannedStart) { setError("Ngày vào dự án của người mới thêm không được trước ngày bắt đầu dự án."); return; }
    // Giờ công đã làm trước khi dùng hệ thống (cả dự án, gồm kỹ sư); dự án cũ chỉ có số công thì quy ra giờ
    const opening = draft.openingHours ?? openingHoursOf(draft);
    if (!Number.isFinite(opening) || opening < 0) { setError("Số công đã thực hiện phải là số không âm."); return; }
    if (opening > 0 && !draft.openingAsOf) { setError("Chọn ngày tính đến của số công đã thực hiện."); return; }
    if (opening > 0 && draft.openingAsOf! > today) { setError("Ngày tính đến của số công đã thực hiện không được sau hôm nay."); return; }
    if ((draft.siteLat === null) !== (draft.siteLng === null)) { setError("Nhập đủ cả vĩ độ và kinh độ của công trường, hoặc để trống cả hai."); return; }
    if (!props.initial && props.selfPm && !draft.pmEmployeeId) { setError("Chọn PM của dự án."); return; }
    setBusy(true); setError("");
    try {
      // Địa điểm công trường = link Google Maps của điểm ghim (đặt ở mục Vị trí công trường bên dưới)
      const site = draft.siteLat !== null && draft.siteLng !== null ? mapsOpenUrl({ lat: draft.siteLat, lng: draft.siteLng }) : isLink(draft.site) ? "" : draft.site;
      const saved = await props.store.saveProject({ ...draft, site, siteRadiusM: SITE_RADIUS_M, openingWorkdays: 0, openingHours: opening, openingAsOf: opening > 0 ? draft.openingAsOf ?? null : null, ...(props.initial ? { id: props.initial.id } : {}) });
      if (!props.initial) {
        // Dự án Bảo trì không lập ngân sách
        const empty: ProjectBudget[] = (["labor", "subcontract", "material", "other"] as const).map((category) => ({ category, amount: 0, warnPct: 80, plannedHours: null }));
        // Người tạo không phải PM thì không có quyền ghi ngân sách: để PM lập sau
        if (!maintenance && (!props.selfPm || saved.pmEmployeeId === props.selfPm.id)) await props.store.saveBudgets(saved.id, empty, "Tạo dự án");
        if (saved.pmEmployeeId && pmName) {
          await props.store.saveMember({ projectId: saved.id, employeeId: saved.pmEmployeeId, displayName: pmName.split(" · ")[1] ?? pmName, employeeCode: pmName.split(" · ")[0] ?? "", role: "pm", parentId: null, team: "", subcontractId: null, joinedOn: saved.plannedStart, leftOn: null });
        }
        // Người tạo (kỹ sư / kỹ thuật) luôn là thành viên, để đủ quyền làm dự án; đã là PM hoặc đã chọn ở dưới thì thôi
        const creator = props.selfPm;
        if (creator && creator.id !== saved.pmEmployeeId && !members.some((member) => member.id === creator.id)) {
          await props.store.saveMember({ projectId: saved.id, employeeId: creator.id, displayName: creator.name, employeeCode: creator.code, role: "engineer", parentId: null, team: "", subcontractId: null, joinedOn: saved.plannedStart, leftOn: null });
        }
        // Thành viên tham gia với vai trò Kỹ sư / Chỉ huy trưởng / Công nhân; máy chủ cấp quyền mặc định (Xem, kỹ thuật có thêm Đặt mua)
        for (const member of members) {
          if (member.id === saved.pmEmployeeId) continue;
          await props.store.saveMember({ projectId: saved.id, employeeId: member.id, displayName: member.name, employeeCode: member.code, role: member.role, parentId: null, team: "", subcontractId: null, joinedOn: memberJoinedOn, leftOn: null });
        }
      } else if (existing) {
        await applyMemberChanges(saved);
      }
      props.onSaved(saved);
    } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  /**
   * Sửa dự án: bỏ người đã đánh dấu (người đã có chấm công thì ghi ngày rời = hôm nay thay vì xóa, giữ lịch sử),
   * thêm người mới với vai trò Thành viên, đứng dưới PM. Xong bước nào cập nhật danh sách bước đó, nên lỗi giữa chừng rồi bấm Lưu lại không bị trùng.
   */
  const applyMemberChanges = async (saved: Project) => {
    let current = [...(existing ?? [])];
    const sync = () => setExisting([...current]);
    try {
      for (const target of current.filter((member) => dropped.has(member.id))) {
        const leaf = current.find((member) => member.id === target.id)!;
        // Người đứng dưới (đã rời, hoặc cũng đang bị bỏ) chuyển lên quản lý của người này để xóa được
        for (const child of current.filter((member) => member.parentId === leaf.id)) {
          const moved = await props.store.saveMember({ ...child, parentId: leaf.parentId });
          current = current.map((member) => member.id === moved.id ? moved : member);
        }
        try {
          await props.store.removeMember(leaf.id);
          current = current.filter((member) => member.id !== leaf.id);
        } catch (caught) {
          if (!(caught instanceof Error) || !caught.message.includes("MEMBER_HAS_TIMESHEETS")) throw caught;
          const leaveOn = defaultLeaveDate(saved, leaf.joinedOn, today);
          const left = await props.store.saveMember({ ...leaf, leftOn: leaf.leftOn !== null && leaf.leftOn < leaveOn ? leaf.leftOn : leaveOn });
          current = current.map((member) => member.id === left.id ? left : member);
        }
        setDropped((set) => { const next = new Set(set); next.delete(leaf.id); return next; });
        sync();
      }
      const pm = current.find((member) => member.role === "pm" && isCurrent(member)) ?? null;
      const joinedOn = memberJoinedOn;
      for (const person of members) {
        const before = current.find((member) => member.employeeId === person.id);
        // Người từng rời dự án được thêm lại thì chỉ xóa ngày rời
        const next = before
          ? await props.store.saveMember({ ...before, leftOn: null })
          : await props.store.saveMember({ projectId: saved.id, employeeId: person.id, displayName: person.name, employeeCode: person.code, role: person.role, parentId: pm?.id ?? null, team: "", subcontractId: null, joinedOn, leftOn: null });
        current = before ? current.map((member) => member.id === next.id ? next : member) : [...current, next];
        setMembers((list) => list.filter((item) => item.id !== person.id));
        sync();
      }
    } catch (caught) { sync(); throw caught; }
  };

  return (
    <div className="modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") props.onClose(); }}>
      <section className="modal-card" role="dialog" aria-modal="true" aria-labelledby="pj-form-title">
        <header><h2 id="pj-form-title"><FolderKanban className="ico" size={18} aria-hidden="true" /> {props.initial ? "Sửa dự án" : "Tạo dự án"}</h2><button type="button" className="close" aria-label="Đóng" onClick={props.onClose}>×</button></header>
        <div className="form-grid">
          <label className="field"><span>Mã dự án *</span><input value={draft.code} maxLength={40} placeholder="DA-2026-001" onChange={(event) => set("code", event.target.value)} autoFocus /></label>
          <div className="field"><span>Loại dự án</span>
            <div className="pj-kind" role="radiogroup" aria-label="Loại dự án">
              {(["construction", "maintenance"] as const).map((kind) => (
                <button key={kind} type="button" role="radio" aria-checked={(draft.kind ?? "construction") === kind} onClick={() => set("kind", kind)}>{PROJECT_KIND_LABELS[kind]}</button>
              ))}
            </div>
          </div>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Tên dự án *</span><input value={draft.name} maxLength={300} onChange={(event) => set("name", event.target.value)} /></label>
          <label className="field"><span>Khách hàng</span><input value={draft.customerName} maxLength={200} onChange={(event) => set("customerName", event.target.value)} /></label>
          <label className="field"><span>Trạng thái</span><select value={draft.status} onChange={(event) => set("status", event.target.value as ProjectStatus)}>{(Object.keys(PROJECT_STATUS_LABELS) as ProjectStatus[]).map((key) => <option key={key} value={key}>{PROJECT_STATUS_LABELS[key]}</option>)}</select></label>
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Địa chỉ công trình{maintenance ? "" : " *"}</span><input value={draft.address ?? ""} maxLength={300} placeholder="Số nhà / lô, đường, phường / KCN, tỉnh / thành" onChange={(event) => set("address", event.target.value)} />
            {!maintenance && <small className="field-hint">In làm nơi giao hàng khi đơn mua chọn Giao tới: Dự án. Vị trí ghim bản đồ bên dưới chỉ dùng để chấm công GPS.</small>}</label>
          {!props.initial && <EmployeePicker label={props.selfPm ? "PM (quản lý dự án) *" : "PM (quản lý dự án)"} source={source} onPick={(option) => { set("pmEmployeeId", option?.id ?? null); setPmName(option ? `${option.code} · ${option.name}` : ""); }} />}
          {!maintenance && <>
          <label className="field"><span>Giờ chuẩn mỗi ngày</span><input type="number" min={1} max={12} step={0.5} value={draft.stdHours} onChange={(event) => { setOpeningText(null); set("stdHours", Number(event.target.value) || 8); }} /></label>
          <label className="field"><span>Bắt đầu dự kiến *</span><input type="date" value={draft.plannedStart} onChange={(event) => set("plannedStart", event.target.value)} /></label>
          <label className="field"><span>Kết thúc dự kiến *</span><input type="date" value={draft.plannedEnd} onChange={(event) => set("plannedEnd", event.target.value)} /></label>
          <label className="field"><span>Bắt đầu thực tế</span><input type="date" value={draft.actualStart ?? ""} onChange={(event) => set("actualStart", event.target.value || null)} /></label>
          <label className="field"><span>Kết thúc thực tế</span><input type="date" value={draft.actualEnd ?? ""} onChange={(event) => set("actualEnd", event.target.value || null)} /></label>
          <fieldset className="pj-create-block">
            <legend>Số công đã làm trước khi đưa lên hệ thống</legend>
            <p className="muted"><small>Dự án đã đi được một thời gian: nhập <b>tổng số công cả dự án</b> (gồm cả kỹ sư) đã làm tính đến một ngày, theo sổ ghi chép trước đây. Ngày công lũy kế ở báo cáo ngày / tuần / tháng cộng tiếp từ sau ngày này. Dự án mới thì để 0.</small></p>
            <div className="form-grid" style={{ padding: 0 }}>
              <label className="field"><span>Số công đã thực hiện (công)</span><input type="number" min={0} step="any" value={openingText ?? ((draft.openingHours ?? openingHoursOf(draft)) ? String(Math.round((draft.openingHours ?? openingHoursOf(draft)) / draft.stdHours * 100) / 100) : "")} placeholder="0"
                onChange={(event) => { const value = Number(event.target.value.replace(",", ".")); setOpeningText(event.target.value); set("openingHours", event.target.value.trim() === "" || !Number.isFinite(value) ? 0 : Math.round(value * draft.stdHours * 100) / 100); if (!draft.openingAsOf && value > 0) set("openingAsOf", today > draft.plannedStart ? addDays(today, -1) : draft.plannedStart); }} /></label>
              <label className="field"><span>Tính đến hết ngày</span><input type="date" value={draft.openingAsOf ?? ""} max={today} disabled={!(draft.openingHours ?? openingHoursOf(draft))} onChange={(event) => set("openingAsOf", event.target.value || null)} /></label>
            </div>
            {(draft.openingHours ?? 0) > 0 && <p className="muted" style={{ margin: 0 }}><small>= {(draft.openingHours ?? 0).toLocaleString("vi-VN")} giờ ({draft.stdHours} giờ chuẩn mỗi ngày).</small></p>}
          </fieldset>
          <p className="muted" style={{ gridColumn: "1 / -1", margin: 0 }}><small>Dự án đã làm từ trước: chọn ngày bắt đầu, kết thúc trong quá khứ. Muốn nhập bù chấm công những ngày cũ thì để trạng thái <b>Đang thi công</b>, nhập xong mới chuyển <b>Hoàn thành</b>.</small></p>
          <fieldset className="field" style={{ gridColumn: "1 / -1", border: 0, padding: 0 }}>
            <span>Ngày nghỉ trong tuần</span>
            <div className="button-row">
              {WEEKDAYS.map((label, day) => (
                <label key={label} className="toolbar-check"><input type="checkbox" checked={draft.weeklyOff.includes(day)} onChange={(event) => set("weeklyOff", event.target.checked ? [...draft.weeklyOff, day].sort() : draft.weeklyOff.filter((item) => item !== day))} /> {label}</label>
              ))}
            </div>
          </fieldset>
          <SiteFields draft={draft} set={set} />
          </>}
          <label className="field" style={{ gridColumn: "1 / -1" }}><span>Ghi chú</span><input value={draft.note} onChange={(event) => set("note", event.target.value)} /></label>
          <fieldset className="pj-create-block">
            <legend>Thành viên tham gia dự án</legend>
            <p className="muted"><small>{props.initial
              ? "Thêm hoặc bỏ người tham gia, thay đổi áp dụng khi bấm Lưu dự án. Người mới đứng dưới PM, từ ngày vào dự án chọn ở dưới; người đã có chấm công thì không xóa mà ghi ngày rời dự án là hôm nay (dự án đã kết thúc thì là ngày kết thúc)."
              : "Chọn vai trò cho từng người: Kỹ sư, Chỉ huy trưởng, Công nhân."} Mặc định khi thêm: <b>Xem</b> dự án; <b>Kỹ sư</b> (kỹ thuật) có thêm <b>Đặt mua</b>. PM chỉnh lại ở tab Settings → Quyền mua hàng.</small></p>
            {existing === null ? <p className="muted">Đang tải thành viên…</p> : <>
              <EmployeePicker key={memberPicker} label="Thêm người" source={source}
                exclude={new Set([...members.map((member) => member.id), ...(draft.pmEmployeeId && !props.initial ? [draft.pmEmployeeId] : []), ...(existing ?? []).filter((member) => dropped.has(member.id) || (isCurrent(member) && member.leftOn === null)).map((member) => member.employeeId)])}
                onPick={(option) => { if (!option) return; setMembers((list) => [...list, { id: option.id, code: option.code, name: option.name, role: "engineer" }]); setMemberPicker((value) => value + 1); }} />
              {(existing.some(isCurrent) || members.length > 0) && <ul className="pj-create-list">
                {existing.filter(isCurrent).map((member) => {
                  const out = dropped.has(member.id);
                  const blocked = !out && hasReports(member);
                  return (
                    <li key={member.id} style={out ? { opacity: 0.55 } : undefined}><span className="pill">{MEMBER_ROLE_LABELS[member.role]}</span> {out ? <s>{member.employeeCode} · {member.displayName}</s> : <>{member.employeeCode} · {member.displayName}</>}
                      {out ? <><small className="muted">sẽ bỏ khi lưu</small><button type="button" className="link-button" onClick={() => setDropped((set) => { const next = new Set(set); next.delete(member.id); return next; })}>Giữ lại</button></>
                        : member.leftOn !== null ? <small className="muted">rời dự án {formatDateVn(member.leftOn)}</small>
                        : blocked ? <small className="muted" title="Chuyển những người đứng dưới sang quản lý khác ở mục Sơ đồ & thành viên trước">đang quản lý người khác</small>
                        : <button type="button" className="link-button" onClick={() => setDropped((set) => new Set(set).add(member.id))}>Bỏ</button>}
                    </li>
                  );
                })}
                {members.length > 0 && <li><label className="field" style={{ margin: 0 }}><span>Ngày vào dự án của người mới thêm</span>
                  <input type="date" value={memberJoinedOn} min={draft.plannedStart} onChange={(event) => setJoinDate(event.target.value || null)} /></label></li>}
                {members.map((member) => (
                  <li key={member.id}>{props.initial && <span className="pill">Mới</span>} {member.code} · {member.name}
                    <select aria-label={`Vai trò của ${member.name}`} value={member.role} onChange={(event) => { const role = event.target.value as MemberRole; setMembers((list) => list.map((other) => other.id === member.id ? { ...other, role } : other)); }}>
                      {ADD_MEMBER_ROLES.map((role) => <option key={role} value={role}>{MEMBER_ROLE_LABELS[role]}</option>)}
                    </select>
                    <button type="button" className="link-button" onClick={() => { setMembers((list) => list.filter((other) => other.id !== member.id)); }}>Bỏ</button></li>
                ))}
              </ul>}
            </>}
          </fieldset>
          {error && <p className="form-error" role="alert" style={{ gridColumn: "1 / -1" }}>{error}</p>}
        </div>
        <footer><button type="button" className="button" onClick={props.onClose}>Hủy</button><button type="button" className="button primary" disabled={busy} onClick={() => void submit()}>{busy ? "Đang lưu…" : "Lưu dự án"}</button></footer>
      </section>
    </div>
  );
}

/** Ô chọn một nhân sự: bấm vào là xổ danh sách từ dữ liệu nhân sự, gõ mã hoặc tên để lọc. */
export function EmployeePicker(props: { label: string; source: EmployeeSource; onPick: (option: EmployeeOption | null) => void; exclude?: ReadonlySet<string> }) {
  const [query, setQuery] = useState("");
  const [options, setOptions] = useState<EmployeeOption[] | null>(null);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<EmployeeOption | null>(null);
  const listId = useId();
  useEffect(() => {
    if (!props.source || picked || !open) return;
    let active = true;
    const timer = window.setTimeout(() => void props.source!.search(query).then((list) => { if (active) setOptions(list.filter((item) => !props.exclude?.has(item.id)).slice(0, 50)); }, () => { if (active) setOptions([]); }), query ? 200 : 0);
    return () => { active = false; window.clearTimeout(timer); };
  }, [query, props.source, picked, props.exclude, open]);
  if (!props.source) return <p className="field"><span>{props.label}</span><small className="field-hint">Cần quyền xem nhân sự để chọn người.</small></p>;
  const choose = (option: EmployeeOption) => { setPicked(option); setOpen(false); props.onPick(option); };
  return (
    <div className="field emp-picker">
      <span>{props.label}</span>
      {picked ? (
        <div className="button-row"><span className="pill">{picked.code} · {picked.name}</span><button type="button" className="link-button" onClick={() => { setPicked(null); setQuery(""); setOpen(true); props.onPick(null); }}>Đổi</button></div>
      ) : (
        <div className="emp-picker-box" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false); }}>
          <input type="search" role="combobox" aria-expanded={open} aria-controls={listId} placeholder="Bấm để chọn, hoặc gõ mã / tên" value={query}
            onFocus={() => setOpen(true)} onClick={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
            onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); if (event.key === "Enter" && options?.[0]) { event.preventDefault(); choose(options[0]); } }} />
          {open && <ul id={listId} className="filter-dd-menu emp-picker-menu" role="listbox">
            {options === null ? <li className="muted emp-picker-note">Đang tải danh sách…</li>
              : !options.length ? <li className="muted emp-picker-note">{query ? "Không tìm thấy nhân sự." : "Chưa có nhân sự."}</li>
              : options.map((option) => <li key={option.id}><button type="button" role="option" aria-selected={false} className="filter-dd-item" style={{ width: "100%", textAlign: "left" }} onClick={() => choose(option)}>{option.code} · {option.name} <small className="muted">{option.position}</small></button></li>)}
          </ul>}
        </div>
      )}
    </div>
  );
}
