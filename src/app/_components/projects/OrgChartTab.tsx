"use client";
import { SkeletonDetail, SkeletonLines } from "../Skeleton";
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronRight, Download, FileText, Eye, EyeOff, ImagePlus, Printer, RefreshCw, RotateCcw, Save, Trash2, Users, X } from "lucide-react";
import {
  applyEmployeeFacts, companyAddressLines, matchByName, DEFAULT_ORG_HEADER, blankPerson, buildFromProject, defaultOrgChart, ghostSlots, isGhost, KEY_ROLE_LABELS, keyRoleHolders, layoutOrgChart, linkKeyRoles, mergeMembers,
  orgChartIssue, ORG_CANVAS, ORG_MAX_GROUPS, renumberGroups, signDateText, suggestEmail, toCompanyTemplate, type KeyRole, type OrgBox, type OrgChart, type OrgChartHeader, type OrgPerson, type OrgSection,
} from "../../../modules/projects/orgChart";
import type { ProjectStore } from "../../../modules/projects/store";
import { MEMBER_ROLE_LABELS, type Project, type ProjectMember } from "../../../modules/projects/types";
import { systemClock, todayVN } from "../../../lib/clock";
import { hasAccess, type Actor } from "../../../modules/auth/permissions";
import type { TabProps } from "./ProjectDetail";
import { BchDecisionDialog } from "./BchDecisionDialog";
import { OrgPeopleExport } from "./OrgPeopleExport";
import { EmployeePicker } from "./ProjectsPage";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { assignKeyRole, errorMessage, viewerFor, type EmployeeOption, type EmployeeSource } from "./projectShared";
import "./orgchart.css";
import { ProjectDossierExport, type DossierRequest } from "./ProjectDossierExport";
import { confirmDialog } from "../dialogs";

type Notify = TabProps["setNotice"];
const newId = () => crypto.randomUUID();
/** Ngoài khách hàng, hạng mục, ngày ký thì mọi thông tin đầu trang luôn theo mặc định công ty. */
const withFixedHeader = (header: OrgChartHeader): OrgChartHeader => ({ ...DEFAULT_ORG_HEADER, client: header.client, item: header.item, signDate: header.signDate, stamped: header.stamped ?? true });

/** Khổ in theo mẫu Excel BH-02-F02:2026.0: A3 ngang, một trang. */
const PRINT_CSS = "@page { size: A3 landscape; margin: 6mm; } html, body { margin: 0; background: #fff; }"
  + " .oc-frame { border: 0 !important; border-radius: 0 !important; width: 400mm !important; margin: 0 auto; }";

/** Trang in riêng chỉ có sơ đồ: chép kiểu (các lớp oc-) và nội dung trang sơ đồ đang hiện. */
export function printDocumentHtml(frameHtml: string, css: string, origin: string): string {
  return `<!doctype html><html><head><meta charset="utf-8"><base href="${origin}/"><title>Sơ đồ tổ chức dự án</title><style>${css}\n${PRINT_CSS}</style></head><body>${frameHtml}</body></html>`;
}

/** In qua khung ẩn để khổ giấy luôn đúng A3 ngang và không lẫn phần khác của trang. */
function printSheet(frame: Element): HTMLIFrameElement {
  const css: string[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const rule of Array.from(rules)) if (rule instanceof CSSStyleRule && rule.selectorText.includes(".oc-")) css.push(rule.cssText);
  }
  const iframe = document.createElement("iframe");
  iframe.className = "oc-print-frame";
  iframe.setAttribute("aria-hidden", "true");
  iframe.style.cssText = "position:fixed;left:-10000px;top:0;width:420mm;height:297mm;border:0;";
  document.body.append(iframe);
  const doc = iframe.contentDocument;
  if (!doc) return iframe;
  doc.open();
  // Bỏ nút × và ô "+ Thêm" khỏi bản in
  const clone = frame.cloneNode(true) as Element;
  clone.querySelectorAll(".oc-remove, .oc-ghost").forEach((node) => node.remove());
  doc.write(printDocumentHtml(clone.outerHTML, css.join("\n"), window.location.origin));
  doc.close();
  const images = Array.from(doc.images);
  void Promise.all(images.map((image) => image.complete ? null : new Promise((resolve) => { image.onload = resolve; image.onerror = resolve; }))).then(() => {
    iframe.contentWindow?.focus();
    iframe.contentWindow?.print();
  });
  return iframe;
}

/** PDF A3 của sơ đồ (vẽ vector bằng pdf-lib, phông Be Vietnam Pro); Báo cáo họp tháng dùng lại để chèn sơ đồ. */
export async function orgChartPdfBytes(chart: OrgChart, signature: string | null): Promise<Uint8Array> {
  const load = async (path: string, required: boolean) => {
    const response = await fetch(path);
    if (!response.ok) { if (required) throw new Error(`Không tải được ${path}.`); return null; }
    return new Uint8Array(await response.arrayBuffer());
  };
  const [{ renderOrgChartPdf }, regular, bold, italic, boldItalic, logoLeft, logoRight] = await Promise.all([
    import("../../../modules/projects/orgChartPdf"),
    load("/fonts/BeVietnamPro-Regular.ttf", true), load("/fonts/BeVietnamPro-Bold.ttf", true),
    load("/fonts/Be_Vietnam_Pro/BeVietnamPro-Italic.ttf", true), load("/fonts/Be_Vietnam_Pro/BeVietnamPro-BoldItalic.ttf", true),
    load("/org-chart/taikisha.png", false), load("/org-chart/bsi.png", false),
  ]);
  return renderOrgChartPdf(chart, { regular: regular!, bold: bold!, italic: italic!, boldItalic: boldItalic!, logoLeft, logoRight, signature }, new Date());
}

/** Tải tệp PDF A3 của sơ đồ. */
async function downloadPdf(chart: OrgChart, fileBase: string, signature: string | null) {
  const bytes = await orgChartPdfBytes(chart, signature);
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/pdf" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `${fileBase}.pdf`;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

/** Tên tệp không dấu: So-do-to-chuc-<mã dự án>-<ngày ký>. */
export function orgChartFileName(projectCode: string | null, signDate: string): string {
  const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").replace(/[^A-Za-z0-9-]+/g, "-").replace(/-+/g, "-").replace(/^-|-$/g, "");
  return ["So-do-to-chuc", projectCode ? plain(projectCode) : "", signDate].filter(Boolean).join("-");
}

/** Thu ảnh về khung 3×4 (180 × 240) JPEG để lưu gọn trong sơ đồ. */
async function toPortrait(blob: Blob): Promise<string> {
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas");
  canvas.width = 180; canvas.height = 240;
  const context = canvas.getContext("2d");
  if (!context) throw new Error("Trình duyệt không xử lý được ảnh.");
  const target = 3 / 4;
  const ratio = bitmap.width / bitmap.height;
  const sw = ratio > target ? bitmap.height * target : bitmap.width;
  const sh = ratio > target ? bitmap.height : bitmap.width / target;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, 180, 240);
  context.drawImage(bitmap, (bitmap.width - sw) / 2, 0, sw, sh, 0, 0, 180, 240);
  bitmap.close();
  return canvas.toDataURL("image/jpeg", 0.82);
}

/** Tên chức vụ mặc định khi thêm ô vào từng vị trí. */
const SLOT_TITLES: Record<string, { label: string; titleEn: string; titleVi: string }> = {
  "office:main": { label: "Thêm người văn phòng", titleEn: "Manager", titleVi: "Quản lý" },
  "office:right": { label: "Thêm nhánh phải", titleEn: "Technical Support", titleVi: "Kỹ thuật" },
  "site:main": { label: "Thêm quản lý công trường", titleEn: "Site Manager", titleVi: "Quản lý công trường" },
  "site:left": { label: "Thêm nhánh trái", titleEn: "Safety Staff", titleVi: "Nhân viên an toàn" },
  "site:right": { label: "Thêm nhánh phải", titleEn: "Supervisor", titleVi: "Giám sát" },
  "site:group": { label: "Thêm quản lý nhóm", titleEn: "", titleVi: "" },
};
const POSITIONS: [string, string][] = [
  ["office:main", "Văn phòng · trục giữa"], ["office:right", "Văn phòng · nhánh phải"], ["site:main", "Công trường · trục giữa"],
  ["site:left", "Công trường · nhánh trái"], ["site:right", "Công trường · nhánh phải"], ["site:group", "Quản lý nhóm (hàng dưới)"],
];

/**
 * Không xem được hồ sơ nhân sự: chọn qua hàm máy chủ org_chart_people (mã, tên, chức vụ, số điện thoại, email của nhân sự đang làm);
 * máy chủ chưa có hoặc trả rỗng thì chọn trong thành viên dự án.
 */
function serverSource(store: ProjectStore, members: readonly ProjectMember[]): EmployeeSource {
  const fallback = membersSource(members);
  return {
    search: async (query: string) => {
      const people = await store.orgChartPeople(query).catch(() => []);
      return people.length ? people : fallback?.search(query) ?? [];
    },
    get: async (employeeId: string) => (await store.orgChartPeople("", employeeId).catch(() => []))[0] ?? await fallback?.get?.(employeeId) ?? null,
    photo: portraitOf,
  };
}

/** Ảnh chân dung 3x4 cho người không xem được hồ sơ nhân sự (PM, Chỉ huy trưởng): máy chủ chỉ trả ảnh, không trả hồ sơ. */
async function portraitOf(employeeId: string): Promise<Blob | null> {
  const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
  if (!token) return null;
  const response = await fetch(`/api/avatar/${encodeURIComponent(employeeId)}?portrait=1`, { headers: { authorization: `Bearer ${token}` } });
  return response.ok ? response.blob() : null;
}

/** Chữ ký kèm mộc của người ký (Thư viện chữ ký) dạng data URL, để in và tải PDF cùng trang; không có thì null. */
export async function signatureOf(signerName: string): Promise<string | null> {
  const token = (await getSupabaseClient()?.auth.getSession())?.data.session?.access_token;
  if (!token) return null;
  const response = await fetch(`/api/org-chart/signature?name=${encodeURIComponent(signerName)}`, { headers: { authorization: `Bearer ${token}` }, cache: "no-store" }).catch(() => null);
  if (!response?.ok) return null;
  const blob = await response.blob();
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = () => resolve(typeof reader.result === "string" ? reader.result : null);
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(blob);
  });
}

/** Nguồn chọn người từ danh sách thành viên dự án (chỉ có mã, tên, vai trò). */
function membersSource(members: readonly ProjectMember[]): EmployeeSource {
  if (!members.length) return null;
  const seen = new Map<string, ProjectMember>();
  for (const member of members) if (!seen.has(member.employeeId)) seen.set(member.employeeId, member);
  const options = [...seen.values()].map((member) => ({ id: member.employeeId, code: member.employeeCode, name: member.displayName, position: MEMBER_ROLE_LABELS[member.role] }));
  const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/đ/gi, "d").toLowerCase();
  return {
    search: async (query: string) => options.filter((option) => !query.trim() || plain(`${option.code} ${option.name}`).includes(plain(query.trim()))),
    get: async (employeeId: string) => options.find((option) => option.id === employeeId) ?? null,
  };
}

/** Điền tên, số điện thoại, email, ảnh từ hồ sơ nhân sự cho các ô đã gắn nhân sự. */
async function factsFor(employees: EmployeeSource, employeeId: string) {
  if (!employees) return null;
  const [option, blob] = await Promise.all([employees.get?.(employeeId).catch(() => null) ?? null, employees.photo?.(employeeId).catch(() => null) ?? null]);
  const photo = blob ? await toPortrait(blob).catch(() => null) : null;
  return option || photo ? { name: option?.name, phone: option?.phone, email: option?.email, photo } : null;
}

export type OrgChartEditorProps = {
  store: ProjectStore;
  /** null = không theo dự án (chỉ lập và in, không lưu). */
  project: Project | null;
  members: readonly ProjectMember[];
  today: string;
  canEdit: boolean;
  canSetTemplate: boolean;
  employees: EmployeeSource;
  setNotice: Notify;
  /** Báo sơ đồ đang hiển thị (kể cả chưa lưu) cho phần dùng chung (vd xuất quyết định BCH). */
  onChartChange?: (chart: OrgChart | null) => void;
  /** Chọn người cho ô PM / Chỉ huy trưởng thì đặt luôn ở Cài đặt dự án (người có quyền sửa dự án). Không có = ô đó chỉ đổi được ở Cài đặt. */
  onKeyRole?: ((role: KeyRole, option: EmployeeOption) => Promise<void>) | undefined;
  /** Ô nhân sự chủ chốt người đang xem được đổi người. */
  assignableRoles?: readonly KeyRole[] | undefined;
};

/**
 * Sơ đồ tổ chức nhà thầu phụ (BH-02-F02), sửa trực tiếp trên sơ đồ: bấm ô để sửa người đó, bấm ô "+" để thêm,
 * nút × để bỏ ô. Lần đầu dựng từ dữ liệu (mẫu chung của công ty + thành viên dự án + hồ sơ nhân sự).
 */
export function OrgChartEditor(props: OrgChartEditorProps) {
  const { store, project, members, today, canEdit, setNotice } = props;
  // Không có quyền xem hồ sơ nhân sự (PM, CHT dùng giao diện nhân viên): chọn trong thành viên của dự án
  const employees = useMemo<EmployeeSource>(() => props.employees ?? serverSource(store, members), [props.employees, store, members]);
  const [saved, setSaved] = useState<OrgChart | null | undefined>(undefined);
  const [chart, setChart] = useState<OrgChart | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [ghosts, setGhosts] = useState(true);
  const [printing, setPrinting] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const [unavailable, setUnavailable] = useState(false);
  // Chữ ký + mộc của Giám đốc từ Thư viện chữ ký (tải một lần theo tên người ký)
  const [signature, setSignature] = useState<{ name: string; image: string | null } | null>(null);
  const signerName = chart?.header.signerName ?? "";
  useEffect(() => {
    if (!signerName) return;
    let active = true;
    void signatureOf(signerName).then((image) => { if (active) setSignature({ name: signerName, image }); });
    return () => { active = false; };
  }, [signerName]);
  const stampImage = chart?.header.stamped && signature?.name === signerName ? signature.image : null;
  const { onChartChange } = props;
  useEffect(() => { onChartChange?.(chart); }, [chart, onChartChange]);

  /** Bổ sung số điện thoại, email, ảnh (và tên khi overwrite) từ hồ sơ nhân sự. */
  const enrich = useCallback(async (base: OrgChart, overwrite: boolean) => {
    // Ô chỉ có tên (chép từ mẫu chung, gõ tay): gắn với hồ sơ cùng tên để lấy ảnh, số điện thoại, email
    const named = base.people.filter((person) => !person.employeeId && !person.keyRole && person.name.trim());
    const found = employees ? await Promise.all(named.map(async (person) => [person.id, matchByName(person.name, await employees.search(person.name).catch(() => []))?.id ?? null] as const)) : [];
    const linkedIds = new Map(found.filter((item): item is readonly [string, string] => item[1] !== null));
    const people = base.people.map((person) => linkedIds.has(person.id) ? { ...person, employeeId: linkedIds.get(person.id)! } : person);
    const linked = people.filter((person) => person.employeeId && (overwrite || linkedIds.has(person.id) || !person.phone.trim() || !person.email.trim() || !person.photo));
    const facts = await Promise.all(linked.map(async (person) => [person.id, await factsFor(employees, person.employeeId!)] as const));
    const byId = new Map(facts.filter(([, value]) => value));
    if (!byId.size && !linkedIds.size) return;
    setChart((current) => current && { ...current, people: current.people.map((person) => {
      const employeeId = linkedIds.get(person.id);
      const next = employeeId && !person.employeeId && person.name === base.people.find((item) => item.id === person.id)?.name ? { ...person, employeeId } : person;
      return byId.has(person.id) && next.employeeId ? applyEmployeeFacts(next, byId.get(person.id)!, overwrite) : next;
    }) });
  }, [employees]);

  // Thành viên, hàm bổ sung hồ sơ: đọc bản mới nhất khi tải, không làm tải lại (mất phần đang sửa) mỗi lần Cài đặt đổi PM / CHT
  const membersRef = useRef(members);
  const enrichRef = useRef(enrich);
  useEffect(() => { membersRef.current = members; enrichRef.current = enrich; }, [members, enrich]);
  const projectId = project?.id ?? null;
  const pmEmployeeId = project?.pmEmployeeId ?? null;
  const customerName = project?.customerName ?? "";
  const projectName = project?.name ?? "";
  // PM / Chỉ huy trưởng trên sơ đồ luôn theo Cài đặt dự án: áp khi mở và mỗi khi Cài đặt đổi
  const link = useCallback((base: OrgChart, list: readonly ProjectMember[]) => projectId ? linkKeyRoles(base, keyRoleHolders(list, pmEmployeeId, today), newId) : base, [projectId, pmEmployeeId, today]);
  // Cài đặt đổi PM / CHT (thành viên tải lại): áp ngay vào sơ đồ đang mở, giữ phần đang sửa
  const [linkedFor, setLinkedFor] = useState(members);
  if (linkedFor !== members) {
    setLinkedFor(members);
    if (chart) {
      const next = link(chart, members);
      if (JSON.stringify(next) !== JSON.stringify(chart)) setChart(next);
    }
  }
  // Ô PM / CHT vừa đổi người: lấy số điện thoại, ảnh từ hồ sơ người mới
  const keyIds = chart?.people.filter((person) => person.keyRole).map((person) => `${person.id}:${person.employeeId ?? ""}`).join("|") ?? "";
  useEffect(() => {
    if (!chart || !keyIds) return;
    const base = { ...chart, people: chart.people.filter((person) => person.keyRole) };
    // enrich chỉ đổi sơ đồ sau khi tải xong hồ sơ (bất đồng bộ)
    void Promise.resolve().then(() => enrich(base, false));
    // Chỉ chạy lại khi người trong ô PM / CHT đổi, không chạy mỗi lần sửa sơ đồ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyIds, enrich]);

  useEffect(() => {
    let active = true;
    const members = membersRef.current;
    const shell = { customerName, name: projectName };
    // Chưa có sơ đồ: dựng từ dữ liệu (mẫu chung + thành viên dự án), rồi lấy số điện thoại, ảnh từ hồ sơ
    void Promise.all([projectId ? store.getOrgChart(projectId) : Promise.resolve(null), store.getOrgTemplate().catch(() => null)]).then(([found, template]) => {
      if (!active) return;
      const fixed = found ? { ...found, header: withFixedHeader(found.header) } : null;
      setSaved(fixed);
      const built = fixed ?? (projectId ? buildFromProject(newId, shell, today, template, members) : defaultOrgChart(newId, shell, today, template));
      const base = { ...built, header: withFixedHeader(built.header) };
      const next = link(base, membersRef.current);
      setChart(next);
      // Sơ đồ đã lưu cũng bổ sung ảnh, số điện thoại còn thiếu từ hồ sơ (bấm Lưu để giữ)
      void enrichRef.current(next, false);
    }, () => {
      if (!active) return;
      setUnavailable(true); setSaved(null);
      const next = link(buildFromProject(newId, shell, today, null, members), membersRef.current);
      setChart(next); void enrichRef.current(next, false);
    });
    return () => { active = false; };
  }, [store, projectId, customerName, projectName, today, link]);

  // In: khi ô "+ Thêm" đã ẩn, chép trang sơ đồ sang khung in riêng (A3 ngang như mẫu Excel) rồi in khung đó
  useEffect(() => {
    if (!printing) return;
    const timer = window.setTimeout(() => {
      const frame = sheetRef.current?.querySelector(".oc-frame");
      if (!frame) { setPrinting(false); return; }
      const iframe = printSheet(frame);
      const finish = () => { iframe.remove(); setPrinting(false); };
      iframe.contentWindow?.addEventListener("afterprint", finish);
      // Trình duyệt không báo afterprint: dọn sau một phút
      window.setTimeout(() => { if (iframe.isConnected) finish(); }, 60_000);
    }, 80);
    return () => window.clearTimeout(timer);
  }, [printing]);

  const dirty = useMemo(() => chart !== null && JSON.stringify(chart) !== JSON.stringify(saved ?? null), [chart, saved]);
  if (!chart) return <SkeletonLines label="Đang dựng sơ đồ từ dữ liệu…" />;

  const setHeader = (patch: Partial<OrgChartHeader>) => setChart({ ...chart, header: { ...chart.header, ...patch } });
  // Cập nhật theo bản sơ đồ mới nhất: ảnh hồ sơ tải xong (bất đồng bộ) sau khi chọn người không được đè mất tên / SĐT vừa điền
  const setPerson = (id: string, patch: Partial<OrgPerson>) => setChart((current) => current && { ...current, people: current.people.map((person) => person.id === id ? { ...person, ...patch } : person) });
  const addAt = (ghost: OrgPerson) => {
    const key = `${ghost.section}:${ghost.branch}`;
    if (ghost.branch === "group" && chart.people.filter((person) => person.branch === "group").length >= ORG_MAX_GROUPS) { setNotice(`Tối đa ${ORG_MAX_GROUPS} quản lý nhóm trên một trang.`, "error"); return; }
    const titles = SLOT_TITLES[key] ?? { titleEn: "", titleVi: "" };
    const person = blankPerson(newId(), ghost.section, ghost.branch, titles.titleEn, titles.titleVi);
    setChart({ ...chart, people: renumberGroups([...chart.people, person]) });
    setEditing(person.id);
  };
  const remove = (id: string) => {
    const keyRole = chart.people.find((person) => person.id === id)?.keyRole;
    if (keyRole) { setNotice(`Ô ${KEY_ROLE_LABELS[keyRole]} theo Cài đặt dự án nên không bỏ được; đổi người ở tab Settings hoặc chọn người khác trong ô.`, "error"); return; }
    setChart({ ...chart, people: renumberGroups(chart.people.filter((person) => person.id !== id)) }); setEditing(null); };
  const move = (id: string, step: -1 | 1) => {
    const person = chart.people.find((item) => item.id === id);
    if (!person) return;
    const same = chart.people.filter((item) => item.section === person.section && item.branch === person.branch);
    const other = same[same.indexOf(person) + step];
    if (!other) return;
    const people = [...chart.people];
    const a = people.indexOf(person); const b = people.indexOf(other);
    [people[a], people[b]] = [other, person];
    setChart({ ...chart, people: renumberGroups(people) });
  };
  const save = async () => {
    if (!project) return;
    const issue = orgChartIssue(chart);
    if (issue) { setNotice(issue, "error"); return; }
    setBusy(true);
    try { await store.saveOrgChart(project.id, chart); setSaved(structuredClone(chart)); setNotice("Đã lưu sơ đồ tổ chức.", "success"); }
    catch (error) { setNotice(errorMessage(error), "error"); }
    finally { setBusy(false); }
  };
  const saveTemplate = async () => {
    if (!await confirmDialog("Lưu tiêu đề (tên nhà thầu, công ty, người ký…) và khối Văn phòng làm MẪU CHUNG? Sơ đồ mới của mọi dự án sẽ bắt đầu từ mẫu này.")) return;
    setBusy(true);
    try { await store.saveOrgTemplate(toCompanyTemplate(chart)); setNotice("Đã lưu mẫu chung, mọi người lập sơ đồ mới sẽ dùng mẫu này.", "success"); }
    catch (error) { setNotice(errorMessage(error), "error"); }
    finally { setBusy(false); }
  };
  const sync = () => {
    const next = link(mergeMembers(chart, members, newId, today), members);
    setChart(next);
    void enrich(next, false);
    setNotice("Đã cập nhật theo thành viên dự án và hồ sơ nhân sự.", "success");
  };
  const current = chart.people.find((person) => person.id === editing) ?? null;
  const showGhosts = canEdit && ghosts && !printing;

  return (
    <div className="oc-page">
      {canEdit && (
        <section className="panel pj-section oc-header">
          <h2 className="oc-header-title">Thông tin chung <small className="muted">Nhà thầu, công ty, người ký… luôn theo mặc định.</small></h2>
          <HeaderForm header={chart.header} onChange={setHeader} signatureMissing={signature?.name === signerName && !signature.image} />
        </section>
      )}
      <section className="panel pj-section">
        <div className="pj-section-head">
          <h2><Users className="ico" size={18} aria-hidden="true" /> Sơ đồ tổ chức dự án <small className="muted">(mẫu BH-02-F02)</small></h2>
          <div className="button-row">
            {canEdit && <button type="button" className="button" onClick={() => setGhosts(!ghosts)} title="Bật / tắt các ô + Thêm trên sơ đồ">{ghosts ? <EyeOff className="ico" size={16} aria-hidden="true" /> : <Eye className="ico" size={16} aria-hidden="true" />} {ghosts ? "Ẩn ô thêm" : "Hiện ô thêm"}</button>}
            {canEdit && project && <button type="button" className="button" onClick={sync} title="Thêm thành viên mới, cập nhật số công nhân, lấy số điện thoại và ảnh từ hồ sơ"><RefreshCw className="ico" size={16} aria-hidden="true" /> Cập nhật từ dữ liệu</button>}
            {canEdit && dirty && saved && <button type="button" className="button" onClick={() => setChart(structuredClone(saved))}><RotateCcw className="ico" size={16} aria-hidden="true" /> Bỏ thay đổi</button>}
            {props.canSetTemplate && <button type="button" className="button" disabled={busy} onClick={() => void saveTemplate()} title="Tiêu đề và khối Văn phòng dùng cho sơ đồ mới của mọi dự án"><Save className="ico" size={16} aria-hidden="true" /> Lưu làm mẫu chung</button>}
            <button type="button" className="button" disabled={downloading} onClick={() => {
              setDownloading(true);
              void downloadPdf(chart, orgChartFileName(project?.code ?? null, chart.header.signDate), stampImage).then(() => setNotice("Đã tải tệp PDF sơ đồ tổ chức (A3 ngang).", "success"), (error: unknown) => setNotice(errorMessage(error), "error")).finally(() => setDownloading(false));
            }}><Download className="ico" size={16} aria-hidden="true" /> {downloading ? "Đang tạo PDF…" : "Tải PDF"}</button>
            <button type="button" className="button" onClick={() => setPrinting(true)}><Printer className="ico" size={16} aria-hidden="true" /> In</button>
            {canEdit && project && <button type="button" className="button primary" disabled={busy || !dirty || unavailable} onClick={() => void save()}><Save className="ico" size={16} aria-hidden="true" /> {busy ? "Đang lưu…" : dirty ? "Lưu sơ đồ" : "Đã lưu"}</button>}
          </div>
        </div>
        <p className="muted oc-tip">
          {canEdit ? "Bấm vào ô để sửa người đó, bấm ô “+” để thêm, nút × để bỏ ô. Thông tin lấy sẵn từ dữ liệu, sửa lại tùy ý." : "Bạn chỉ xem và in được sơ đồ; PM, Kỹ sư hoặc Chỉ huy trưởng của dự án mới sửa được."}
          {project && saved === null && canEdit && !unavailable ? " Sơ đồ đang dựng từ dữ liệu, chưa lưu." : ""}
          {!project ? " Bản này không gắn dự án: lập và in, không lưu lại." : ""}
        </p>
        {unavailable && <p className="oc-alert">Máy chủ chưa bật chức năng lưu sơ đồ. Bạn vẫn lập và in PDF được, nhưng chưa lưu lại được.</p>}
        <div ref={sheetRef}>
          <OrgSheet chart={chart} signature={stampImage} ghosts={showGhosts} selected={editing}
            onSelect={canEdit ? setEditing : undefined} onAdd={canEdit ? addAt : undefined} onRemove={canEdit ? async (id) => { if (await confirmDialog("Bỏ ô này khỏi sơ đồ?")) remove(id); } : undefined} />
        </div>
      </section>
      {current && canEdit && (
        <PersonModal key={current.id} person={current} header={chart.header} employees={employees} setNotice={setNotice} onKeyRole={current.keyRole && props.assignableRoles?.includes(current.keyRole) ? props.onKeyRole : undefined}
          onChange={(patch) => setPerson(current.id, patch)} onRemove={() => remove(current.id)} onMove={(step) => move(current.id, step)} onClose={() => setEditing(null)} />
      )}
    </div>
  );
}

/** Tab "Sơ đồ & thành viên" của dự án: sơ đồ tổ chức ở trên, danh sách thành viên (dùng cho chấm công) ở dưới. */
export function OrgChartTab(props: TabProps) {
  const { store, data, viewer, actor, employees, setNotice } = props;
  const [bchOpen, setBchOpen] = useState(false);
  const [chart, setChart] = useState<OrgChart | null>(null);
  // Kỹ sư / PM / CHT không có mục Nhân sự vẫn xuất được hồ sơ người trên sơ đồ (máy chủ chỉ cho đọc những người đó)
  const [dossier, setDossier] = useState<DossierRequest | null>(null);
  const closeDossier = useCallback(() => setDossier(null), []);
  const exportSource: EmployeeSource = !employees?.exportPeople && viewer.isLead && getSupabaseClient()
    ? { search: async () => [], exportPeople: async (ids, withProfile) => { setDossier({ employeeIds: ids, withProfile }); return ids.length; } }
    : employees;
  return (
    <div className="pj-page">
      <OrgChartEditor store={store} project={data.project} members={data.members} today={data.today} canEdit={viewer.isLead || viewer.canEditProject}
        canSetTemplate={actor.role === "admin" || hasAccess(actor, "projects.manage")} employees={employees} setNotice={setNotice} onChartChange={setChart}
        assignableRoles={viewer.canEditProject ? ["pm", "commander"] : viewer.isLead ? ["commander"] : []}
        onKeyRole={async (role, option) => { await assignKeyRole(store, data.project, data.members, data.today, role, option); await props.reload(); }} />
      <OrgPeopleExport chart={chart} employees={exportSource} setNotice={setNotice} />
      {dossier && <ProjectDossierExport request={dossier} actor={actor} setNotice={setNotice} onClose={closeDossier} />}
      <section className="panel pj-section bch-bar">
        <div><b>Quyết định thành lập Ban chỉ huy công trường</b><br /><small className="muted">Theo mẫu công ty: chỉ lấy người trên sơ đồ tổ chức ở trên (kể cả chưa lưu) và thông tin dự án. Xuất Excel hoặc PDF.</small></div>
        <button type="button" className="button primary" onClick={() => setBchOpen(true)}><FileText className="ico" size={16} aria-hidden="true" /> Xuất quyết định BCH</button>
      </section>
      {bchOpen && <BchDecisionDialog store={store} project={data.project} members={data.members} chart={chart} today={data.today} employees={employees} setNotice={setNotice} onClose={() => setBchOpen(false)} />}
    </div>
  );
}

/** Bản trong mục Công cụ: chọn dự án để lấy dữ liệu (hoặc không theo dự án) rồi in. */
export function OrgChartTool(props: { store: ProjectStore; ready: boolean; actor: Actor; employees: EmployeeSource; setNotice: Notify; /** Nằm trong thẻ thu gọn (ToolFold): mở sẵn, không có tiêu đề / nút Đóng riêng. */ inline?: boolean }) {
  const { store, ready, actor, employees, setNotice } = props;
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState<string>("");
  const [loaded, setLoaded] = useState<{ project: Project; members: ProjectMember[]; canEdit: boolean } | null>(null);
  const [today] = useState(() => todayVN(systemClock));
  const noMembers = useMemo<ProjectMember[]>(() => [], []);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    void store.listProjects().then((list) => { if (active) setProjects(list.filter((item) => item.status !== "archived")); }, () => { if (active) setProjects([]); });
    return () => { active = false; };
  }, [store, ready]);
  useEffect(() => {
    const project = projects?.find((item) => item.id === projectId);
    if (!project) return;
    let active = true;
    void Promise.all([store.listMembers(project.id).catch(() => []), store.myEmployeeId().catch(() => null)]).then(([members, me]) => {
      if (!active) return;
      const viewer = viewerFor(actor, me, project, members);
      setLoaded({ project, members, canEdit: viewer.isLead || viewer.canEditProject });
    });
    return () => { active = false; };
  }, [store, projects, projectId, actor]);
  const [open, setOpen] = useState(props.inline ?? false);
  const current = projectId ? (loaded?.project.id === projectId ? loaded : null) : { project: null, members: noMembers, canEdit: true };
  // Ngoài trang Công cụ chỉ hiện tên; bấm vào mới mở form
  if (!open) return (
    <button type="button" className="panel tool-card oc-tool-card" onClick={() => setOpen(true)}>
      <Users className="ico" size={20} aria-hidden="true" /> <b>Sơ đồ tổ chức dự án</b> <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
  return (
    <section className={props.inline ? "oc-tool" : "panel tool-card oc-tool"}>
      {!props.inline && <div className="pj-section-head">
        <h2><Users className="ico" size={18} aria-hidden="true" /> Sơ đồ tổ chức dự án</h2>
        <button type="button" className="button" onClick={() => setOpen(false)}><X className="ico" size={16} aria-hidden="true" /> Đóng</button>
      </div>}
      <label className="field oc-project-pick"><span>Lấy dữ liệu từ dự án</span>
        <select value={projectId} onChange={(event) => setProjectId(event.target.value)}>
          <option value="">Không theo dự án (chỉ lập và in)</option>
          {(projects ?? []).map((item) => <option key={item.id} value={item.id}>{item.code} · {item.name}</option>)}
        </select>
      </label>
      {!current ? <SkeletonDetail label="Đang tải dữ liệu dự án…" /> : (
        <OrgChartEditor key={current.project?.id ?? "free"} store={store} project={current.project} members={current.members} today={today} canEdit={current.canEdit}
          canSetTemplate={actor.role === "admin" || hasAccess(actor, "projects.manage")} employees={employees} setNotice={setNotice} />
      )}
    </section>
  );
}

/** Chỉ 3 ô cần nhập: dòng chữ xanh ở giữa (nhà máy / khách hàng, hạng mục) và ngày ký. Phần còn lại luôn theo mặc định. */
function HeaderForm(props: { header: OrgChartHeader; onChange: (patch: Partial<OrgChartHeader>) => void; signatureMissing: boolean }) {
  const { header, onChange } = props;
  return (
    <div className="oc-grid oc-header-grid">
      <label className="field"><span>Nhà máy / Khách hàng</span><input placeholder="QBB ASIA CO.,LTD. FACTORY" value={header.client} onChange={(event) => onChange({ client: event.target.value.toUpperCase() })} /></label>
      <label className="field"><span>Hạng mục (ITEM)</span><input placeholder="HVAC CONTROL SYSTEM" value={header.item} onChange={(event) => onChange({ item: event.target.value.toUpperCase() })} /></label>
      <label className="field"><span>Ngày ký</span><input type="date" value={header.signDate} onChange={(event) => onChange({ signDate: event.target.value })} /></label>
      <fieldset className="oc-stamp-choice">
        <legend>Chữ ký, mộc của {header.signerTitle} {header.signerName}</legend>
        <label title="Chữ ký kèm mộc công ty lấy từ Thư viện chữ ký (mục chọn cho sơ đồ tổ chức, không có thì cùng tên người ký)">
          <input type="radio" name="oc-stamped" checked={header.stamped} onChange={() => onChange({ stamped: true })} />
          <span>Có chữ ký, mộc <small className="muted">(in sẵn từ Thư viện chữ ký)</small></span>
        </label>
        <label>
          <input type="radio" name="oc-stamped" checked={!header.stamped} onChange={() => onChange({ stamped: false })} />
          <span>Không có <small className="muted">(in ra để Giám đốc ký, đóng mộc tay; chừa chỗ ký rộng)</small></span>
        </label>
        {header.stamped && props.signatureMissing && <small className="muted">Chưa lấy được chữ ký trong Thư viện chữ ký.</small>}
      </fieldset>
    </div>
  );
}

function PersonModal(props: { person: OrgPerson; header: OrgChartHeader; employees: EmployeeSource; onChange: (patch: Partial<OrgPerson>) => void; onRemove: () => void; onMove: (step: -1 | 1) => void; onClose: () => void; setNotice: Notify; onKeyRole?: ((role: KeyRole, option: EmployeeOption) => Promise<void>) | undefined }) {
  const { person, onChange } = props;
  const [loading, setLoading] = useState(false);
  const [assigning, setAssigning] = useState(false);
  const keyRole = person.keyRole ?? null;
  const pickPhoto = async (blob: Blob) => {
    try { onChange({ photo: await toPortrait(blob) }); } catch (error) { props.setNotice(errorMessage(error), "error"); }
  };
  const isGroup = person.branch === "group";
  return (
    <div className="modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape") props.onClose(); }}>
      <section className="modal-card oc-modal" role="dialog" aria-modal="true" aria-labelledby="oc-person-title">
        <header><h2 id="oc-person-title">{person.titleEn || "Ô sơ đồ"}{person.name ? ` · ${person.name}` : ""}</h2><button type="button" className="close" aria-label="Đóng" onClick={props.onClose}>×</button></header>
        <div className="oc-modal-body">
        {keyRole && <p className="oc-key-note">Ô này là <b>{KEY_ROLE_LABELS[keyRole]}</b> theo Cài đặt dự án (tab Settings). {props.onKeyRole ? "Chọn người khác ở đây sẽ đổi luôn trong Cài đặt." : "Chỉ PM / Admin đổi được người."}</p>}
        {(!keyRole || props.onKeyRole) && <EmployeePicker label={keyRole ? `Đổi ${KEY_ROLE_LABELS[keyRole]} (lấy tên, số điện thoại, email, ảnh từ hồ sơ)` : "Chọn nhân viên (lấy tên, số điện thoại, email, ảnh từ hồ sơ)"} source={props.employees} onPick={async (option) => {
          if (!option || assigning) return;
          if (keyRole && props.onKeyRole) {
            if (option.id === person.employeeId) return;
            if (!await confirmDialog(`Đặt ${option.name} làm ${KEY_ROLE_LABELS[keyRole]} của dự án? Cài đặt dự án (tab Settings) sẽ đổi theo.`)) return;
            setAssigning(true);
            void props.onKeyRole(keyRole, option).then(() => props.setNotice(`Đã đặt ${KEY_ROLE_LABELS[keyRole]}: ${option.name}. Sơ đồ và Cài đặt đã khớp.`, "success"), (error: unknown) => props.setNotice(errorMessage(error), "error")).finally(() => setAssigning(false));
            return;
          }
          onChange({ employeeId: option.id, name: option.name.toUpperCase(), phone: option.phone ?? "", email: option.email ?? "", photo: null });
          if (option.hasPhoto !== false && props.employees?.photo) {
            setLoading(true);
            void props.employees.photo(option.id).then((blob) => blob ? pickPhoto(blob) : undefined).catch(() => props.setNotice("Không tải được ảnh của nhân viên, hãy chọn ảnh thủ công.", "error")).finally(() => setLoading(false));
          }
        }} />}
        <div className="oc-person">
          <div className="oc-photo-edit">
            {/* eslint-disable-next-line @next/next/no-img-element -- ảnh data URL trong sơ đồ */}
            {person.photo ? <img src={person.photo} alt="" /> : <span className="oc-photo-empty">Chưa có ảnh</span>}
            <label className="button"><ImagePlus className="ico" size={16} aria-hidden="true" /> {loading ? "Đang tải…" : "Chọn ảnh"}
              <input type="file" accept="image/*" hidden onChange={(event) => { const file = event.target.files?.[0]; if (file) void pickPhoto(file); event.target.value = ""; }} />
            </label>
            {person.photo && <button type="button" className="link-button" onClick={() => onChange({ photo: null })}>Bỏ ảnh</button>}
          </div>
          <div className="oc-grid">
            <label className="field"><span>Họ tên{keyRole ? " (theo Cài đặt)" : ""}</span><input value={person.name} autoFocus={!keyRole} readOnly={Boolean(keyRole)} onChange={(event) => onChange({ name: event.target.value.toUpperCase() })} /></label>
            <label className="field"><span>Số điện thoại</span><input inputMode="tel" value={person.phone} onChange={(event) => onChange({ phone: event.target.value })} /></label>
            <label className="field"><span>Chức vụ (tiếng Anh)</span><input value={person.titleEn} placeholder="Site Manager" onChange={(event) => onChange({ titleEn: event.target.value })} /></label>
            <label className="field"><span>Chức vụ (tiếng Việt)</span><input value={person.titleVi} placeholder="Quản lý công trường" onChange={(event) => onChange({ titleVi: event.target.value })} /></label>
            <label className="field"><span>Email</span>
              <div className="oc-inline"><input type="email" value={person.email} onChange={(event) => onChange({ email: event.target.value.trim() })} />
                <button type="button" className="button" disabled={!person.name.trim()} onClick={() => onChange({ email: suggestEmail(person.name, props.header.emailDomain) })}>Gợi ý</button></div>
            </label>
            {isGroup && <label className="field"><span>Số lượng công nhân</span><input type="number" min={0} step={1} value={person.workerCount ?? 0} onChange={(event) => onChange({ workerCount: Math.max(0, Math.floor(Number(event.target.value) || 0)) })} /></label>}
            <label className="field"><span>Vị trí trên sơ đồ</span>
              <select value={`${person.section}:${person.branch}`} onChange={(event) => { const [section, branch] = event.target.value.split(":") as [OrgSection, OrgPerson["branch"]]; onChange({ section, branch, workerCount: branch === "group" ? person.workerCount ?? 0 : null }); }}>
                {POSITIONS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </label>
          </div>
        </div>
        </div>
        <footer>
          {!keyRole && <button type="button" className="button danger" onClick={async () => { if (await confirmDialog("Bỏ ô này khỏi sơ đồ?")) props.onRemove(); }}><Trash2 className="ico" size={16} aria-hidden="true" /> Bỏ ô</button>}
          <button type="button" className="button" onClick={() => props.onMove(-1)}>{person.branch === "group" ? "← Sang trái" : "↑ Lên trên"}</button>
          <button type="button" className="button" onClick={() => props.onMove(1)}>{person.branch === "group" ? "Sang phải →" : "↓ Xuống dưới"}</button>
          <button type="button" className="button primary" onClick={props.onClose}><X className="ico" size={16} aria-hidden="true" /> Xong</button>
        </footer>
      </section>
    </div>
  );
}

const pct = (value: number, of: number) => `${(value / of) * 100}%`;

/** Trang sơ đồ đúng tỷ lệ A4 ngang, dùng chung cho màn hình và bản in. */
export function OrgSheet(props: { chart: OrgChart; signature?: string | null; ghosts?: boolean; selected?: string | null; onSelect?: ((id: string) => void) | undefined; onAdd?: ((ghost: OrgPerson) => void) | undefined; onRemove?: ((id: string) => void) | undefined; children?: ReactNode }) {
  const { header, people } = props.chart;
  const withGhosts = useMemo(() => props.ghosts ? [...people, ...ghostSlots(people)] : people, [people, props.ghosts]);
  const layout = useMemo(() => layoutOrgChart(withGhosts), [withGhosts]);
  const [printedAt] = useState(() => new Date());
  const s = layout.scale;
  const cx = 505;
  const top = 132;
  const tx = (x: number) => cx + (x - cx) * s;
  const ty = (y: number) => top + (y - top) * s;
  const { width: W, height: H } = ORG_CANVAS;
  const box = (item: OrgBox) => {
    const { person } = item;
    const style = { left: pct(tx(item.x), W), top: pct(ty(item.y), H), width: pct(item.w * s, W), height: pct(item.h * s, H), "--s": s } as CSSProperties;
    if (isGhost(person)) {
      const label = SLOT_TITLES[`${person.section}:${person.branch}`]?.label ?? "Thêm";
      return <button key={person.id} type="button" className="oc-ghost" style={style} onClick={() => props.onAdd?.(person)}>+ {label}</button>;
    }
    // Mọi ô cùng màu xanh dương như mẫu
    const className = `oc-box blue${props.selected === person.id ? " on" : ""}${props.onSelect ? " editable" : ""}`;
    const open = () => props.onSelect?.(person.id);
    return (
      <div key={person.id} className={className} style={style} role={props.onSelect ? "button" : undefined} tabIndex={props.onSelect ? 0 : undefined}
        aria-label={props.onSelect ? `Sửa ${person.titleEn} ${person.name}` : undefined} onClick={open}
        onKeyDown={(event) => { if (props.onSelect && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); open(); } }}>
        {/* eslint-disable-next-line @next/next/no-img-element -- ảnh data URL / ảnh mẫu, in kèm trang */}
        {person.photo ? <img className="oc-face" src={person.photo} alt="" /> : <span className="oc-face empty" aria-hidden="true" />}
        <div className="oc-text">
          <span className="oc-en">{person.titleEn}</span>
          {person.titleVi && <i className="oc-vi">{person.titleVi}</i>}
          <b className="oc-name">{person.name || " "}</b>
          <span>Phone: {person.phone}</span>
          {person.workerCount === null || person.email ? <span className="oc-mail">Email: {person.email}</span> : null}
          {person.workerCount !== null && <span>Số lượng công nhân: <b>{person.workerCount}</b></span>}
        </div>
        {props.onRemove && !person.keyRole && <button type="button" className="oc-remove" aria-label={`Bỏ ô ${person.titleEn}`} onClick={(event) => { event.stopPropagation(); props.onRemove!(person.id); }}>×</button>}
      </div>
    );
  };
  const hoY = ty(layout.headOfficeY);
  return (
    <div className="oc-frame">
      <div className="oc-sheet">
        {/* eslint-disable @next/next/no-img-element -- logo in kèm trang */}
        {header.showLogos && <img className="oc-logo-left" src="/org-chart/taikisha.png" alt="Taikisha" />}
        {header.showLogos && <img className="oc-logo-right" src="/org-chart/bsi.png" alt="BSI ISO 9001, 14001, 45001" />}
        {/* eslint-enable @next/next/no-img-element */}
        <div className="oc-title">
          <span>SUBCONTRACTOR ORGANIZATION CHART</span>
          <b className="oc-contractor">{header.contractor}</b>
          {header.client && <i className="oc-client">{header.client}</i>}
          {header.item && <i className="oc-client">ITEM: {header.item}</i>}
        </div>
        {/* Khung thông tin công ty theo mẫu Excel BH-02-F02:2026.0, thêm chỗ Giám đốc ký, ghi rõ họ tên, đóng dấu, ghi ngày */}
        <div className="oc-company">
          <b className="oc-company-name">{header.companyName}</b>
          {companyAddressLines(header.companyAddress).map((line) => <span key={line}>{line}</span>)}
          <span>Điện thoại: {header.companyPhone}</span>
          <div className={`oc-sign-area${header.stamped ? "" : " is-blank"}`}>
            <span className="oc-sign">{signDateText(header.signDate)}<br />{header.signerTitle}</span>
            {/* Chữ ký kèm mộc (ảnh nền trong suốt) nằm TRÊN chữ in như ký, đóng dấu thật: mộc trùm một phần chữ "Giám đốc" */}
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL, in kèm trang */}
            {props.signature && <img className="oc-stamp" src={props.signature} alt={`Chữ ký, đóng dấu ${header.signerName}`} />}
            <b className="oc-signer">{header.signerName}</b>
          </div>
        </div>
        <svg className="oc-lines" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" aria-hidden="true">
          {layout.lines.map((line, index) => <line key={index} className={line.ghost ? "ghost" : undefined} x1={tx(line.x1)} y1={ty(line.y1)} x2={tx(line.x2)} y2={ty(line.y2)} />)}
          <line className="oc-ho" x1={24} y1={hoY} x2={W - 24} y2={hoY} />
        </svg>
        <span className="oc-ho-label" style={{ top: pct(hoY - 15, H) }}>Head Office</span>
        {layout.boxes.map(box)}
        <footer className="oc-foot">
          <span>{header.formCode}</span>
          <span>{printedAt.toLocaleTimeString("en-GB", { hour12: false })} {printedAt.toLocaleDateString("en-GB")}</span>
          <span>Page: 1/1</span>
        </footer>
      </div>
    </div>
  );
}
