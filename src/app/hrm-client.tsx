"use client";
import { isWorking } from "../modules/employees/types";
import { SkeletonPage, SkeletonShell, SkeletonTiles } from "./_components/Skeleton";

import { TopBarActions } from "./_components/TopBarActions";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import { can, type Actor } from "../modules/auth/permissions";
import type { CertificateChecklistRow, CertificateChecklistSummary } from "../modules/certificates/checklist";
import type { Certificate, FileRef } from "../modules/certificates/types";
import type { CertificateTypeRecord } from "../modules/certificate-types/types";
import type { Employee } from "../modules/employees/types";
import type { ProfileTemplateConfig } from "../modules/excel-template/types";
import type { CertificateFormMode } from "./_components/CertificateFormModal";
import type { EmployeeFormInitial } from "./_components/EmployeeFormModal";
import { DEFAULT_EMPLOYEE_FILTERS, EMPTY_PAGE_INFO, EmployeeListView, toListInput, type EmployeeFilters, type EmployeePageInfo } from "./_components/EmployeeListView";
import type { ExportDialogInit } from "./_components/ExportPdfDialog";
import type { PreviewFile } from "./_components/FilePreviewModal";
import { SideNav } from "./_components/SideNav";
import { SectionTabs } from "./_components/SectionTabs";
import { emptyEmployee, issueText, type App, type ExpiringCertificateRow, type PageView, type SignatureRow } from "./_components/shared";
import { useReportTemplates } from "./_components/useReportTemplates";
import { usePartners } from "./_components/usePartners";
import { useToast } from "./_components/Toast";
import { ReasonDialog } from "./_components/ReasonDialog";
import { AccountSwitchedScreen } from "./_components/AccountSwitchedScreen";
import { useBackend, type Backend } from "./_components/useBackend";
import { filtersFromSearch, filtersToSearch } from "./_components/listQuery";
import { getSupabaseClient } from "../lib/supabase/client";
import { LoginScreen, PendingAccessScreen } from "./_components/LoginScreen";
import { MaintenanceScreen, useMaintenance } from "./_components/MaintenanceNotice";
import type { FileFolder } from "./_components/fileStore";
import { photoRef } from "../modules/employees/photo";
import { canOpenView, firstOpenView, mobileAppPath, parseRoute, PREFER_DESKTOP_KEY, projectPath, purchasePath, routePath, shouldUseMobileApp, VIEW_TITLES } from "./_components/routes";
import { getPurchaseStore } from "./_components/purchases/usePurchaseStore";
import { useProjectStore } from "./_components/projects/useProjectStore";
import { projectsByEmployee, type EmployeeProject } from "../modules/projects/employeeProjects";
import { systemClock, todayVN } from "../lib/clock";
import type { EmployeeSource } from "./_components/projects/projectShared";
import { peoplePickerSource } from "./_components/peoplePicker";

import dynamic from "next/dynamic";

/**
 * Trang / hộp ít dùng tải khi mở (không nằm trong lần tải đầu): thư viện Excel, PDF, OCR… chỉ tải khi cần.
 * Trong lúc tải hiện khung xương của trang.
 */
const Lazy = () => <SkeletonPage />;
const NoLoader = () => null;
// Khung xương cùng dáng với trang sắp hiện (thẻ dự án, ô tổng quan, trang chi tiết) để không bị nhảy hình
const LazyCards = () => <SkeletonPage kind="cards" />;
const LazyDetail = () => <SkeletonPage kind="detail" />;
const LazyTiles = () => <SkeletonTiles />;
const MonthlyReportsPage = dynamic(() => import("./_components/reports/MonthlyReportsPage").then((m) => m.MonthlyReportsPage), { loading: Lazy });
const ApprovalSettingsPage = dynamic(() => import("./_components/ApprovalSettingsPage").then((m) => m.ApprovalSettingsPage), { loading: LazyDetail });
const BugReportsPage = dynamic(() => import("./_components/BugReports").then((m) => m.BugReportsPage), { loading: Lazy });
const ExportExcelModal = dynamic(() => import("./ExportExcelModal").then((m) => m.ExportExcelModal), { loading: NoLoader });
const ReportTemplatesPanel = dynamic(() => import("./ReportTemplatesPanel").then((m) => m.ReportTemplatesPanel), { loading: Lazy });
const AlertsView = dynamic(() => import("./_components/AlertsView").then((m) => m.AlertsView), { loading: Lazy });
const AccountsView = dynamic(() => import("./_components/AccountsView").then((m) => m.AccountsView), { loading: Lazy });
const AuditLogView = dynamic(() => import("./_components/AuditLogView").then((m) => m.AuditLogView), { loading: Lazy });
const BatchExportModal = dynamic(() => import("./_components/BatchExportModal").then((m) => m.BatchExportModal), { loading: NoLoader });
const CertificateFolderExportModal = dynamic(() => import("./_components/CertificateFolderExportModal").then((m) => m.CertificateFolderExportModal), { loading: NoLoader });
const FilePreviewModal = dynamic(() => import("./_components/FilePreviewModal").then((m) => m.FilePreviewModal), { loading: NoLoader });
const SettingsPanel = dynamic(() => import("./_components/SettingsPanel").then((m) => m.SettingsPanel), { loading: LazyDetail });
const MyWorkPage = dynamic(() => import("./_components/MyWorkPage").then((m) => m.MyWorkPage), { loading: LazyTiles });
const SignaturesView = dynamic(() => import("./_components/SignaturesView").then((m) => m.SignaturesView), { loading: Lazy });
const EmployeeExtraPanel = dynamic(() => import("./_components/EmployeeExtraPanel").then((m) => m.EmployeeExtraPanel), { loading: Lazy });
const ImportEmployeesModal = dynamic(() => import("./_components/ImportEmployeesModal").then((m) => m.ImportEmployeesModal), { loading: NoLoader });
const ClaudeHoSoImportModal = dynamic(() => import("./_components/ClaudeHoSoImportModal").then((m) => m.ClaudeHoSoImportModal), { loading: NoLoader });
const PurchasesPage = dynamic(() => import("./_components/purchases/PurchasesPage").then((m) => m.PurchasesPage), { loading: Lazy });
const ProjectsPage = dynamic(() => import("./_components/projects/ProjectsPage").then((m) => m.ProjectsPage), { loading: LazyCards });
const TimesheetPage = dynamic(() => import("./_components/projects/TimesheetPage").then((m) => m.TimesheetPage), { loading: LazyDetail });
const LaborRatesPage = dynamic(() => import("./_components/projects/LaborRatesPage").then((m) => m.LaborRatesPage), { loading: Lazy });
const EmployeeDetailView = dynamic(() => import("./_components/EmployeeDetailView").then((m) => m.EmployeeDetailView), { loading: LazyDetail });
const CertificateFormModal = dynamic(() => import("./_components/CertificateFormModal").then((m) => m.CertificateFormModal), { loading: NoLoader });
const EmployeeFormModal = dynamic(() => import("./_components/EmployeeFormModal").then((m) => m.EmployeeFormModal), { loading: NoLoader });
const ExportPdfDialog = dynamic(() => import("./_components/ExportPdfDialog").then((m) => m.ExportPdfDialog), { loading: NoLoader });
const SkillsClient = dynamic(() => import("./skills/SkillsClient"), { loading: Lazy });
const EmployeeWorkspace = dynamic(() => import("./_components/EmployeeWorkspace").then((m) => m.EmployeeWorkspace), { loading: () => <SkeletonShell /> });
const ToolsPage = dynamic(() => import("./_components/EmployeeWorkspace").then((m) => m.ToolsPage), { loading: Lazy });

/** Chọn màn hình theo trạng thái: đang tải, đăng nhập (chế độ thật) hoặc vào app. */
export default function HrmClient() {
  const backend = useBackend();
  const pathname = usePathname();
  // Mở trên điện thoại: chuyển sang giao diện app (tnm.com.vn/app, cùng phiên đăng nhập) cho đồng bộ với app
  useEffect(() => {
    if (!getSupabaseClient()) return;
    let preferDesktop = false;
    try {
      if (new URLSearchParams(window.location.search).get("desktop") === "1") window.localStorage.setItem(PREFER_DESKTOP_KEY, "1");
      if (new URLSearchParams(window.location.search).get("desktop") === "0") window.localStorage.removeItem(PREFER_DESKTOP_KEY);
      preferDesktop = window.localStorage.getItem(PREFER_DESKTOP_KEY) === "1";
    } catch { /* trình duyệt chặn lưu trữ */ }
    const coarse = window.matchMedia?.("(pointer: coarse)").matches ?? false;
    if (shouldUseMobileApp({ width: window.innerWidth, coarse, pathname: window.location.pathname, search: window.location.search, preferDesktop })) {
      window.location.replace(mobileAppPath(window.location.pathname, window.location.search));
    }
  }, []);
  const maintenance = useMaintenance(backend.status === "loading");
  if (backend.status === "loading") return maintenance ? <MaintenanceScreen /> : <SkeletonShell />;
  // Kho Skill xem công khai được, không bắt đăng nhập
  if (backend.status === "signedOut") return parseRoute(pathname)?.view === "skills" ? <SkillsClient /> : <LoginScreen onSignIn={backend.signIn} />;
  if (backend.status === "switched") return <AccountSwitchedScreen previousEmail={backend.previousEmail} email={backend.email} onKeep={backend.keep} onSignOut={() => void backend.signOut()} />;
  if (backend.status === "pending") return <PendingAccessScreen email={backend.email} onSignOut={() => void backend.signOut()} />;
  if (backend.status === "employee") return <EmployeeWorkspace role={backend.role} canUseTools={backend.canUseTools} actor={backend.actor} mode={backend.mode} email={backend.email} onSignOut={() => void backend.signOut()} onExitPreview={backend.exitPreview} />;
  return <HrmWorkspace backend={backend} />;
}

function HrmWorkspace({ backend }: { backend: Extract<Backend, { status: "ready" }> }) {
  const { app, actor, setActor, fileStore } = backend;
  // Màn hình đang mở lấy từ URL: mỗi mục có đường dẫn riêng, tải lại trang hay mở link vẫn đúng chỗ
  const route = parseRoute(usePathname()) ?? { view: "employees" as const, employeeId: null };
  // Mở trang không có quyền (gõ URL, link cũ, vừa bị thu quyền) thì về trang đầu tiên được vào
  const viewAllowed = canOpenView(actor, route.view);
  const view: PageView = viewAllowed ? route.view : firstOpenView(actor);
  // Bộ lọc danh sách đọc từ URL (/nhan-su?page=3&q=…) để Back, F5, chia sẻ link về đúng chỗ
  const [filters, setFilters] = useState<EmployeeFilters>(() => typeof window === "undefined" ? DEFAULT_EMPLOYEE_FILTERS : filtersFromSearch(window.location.search));
  const filtersRef = useRef(filters);
  useEffect(() => { filtersRef.current = filters; }, [filters]);
  const navigate = useCallback((next: PageView, employeeId: string | null = null) => {
    // Về danh sách thì mang theo bộ lọc đang dùng
    const path = routePath(next, employeeId) + (next === "employees" && !employeeId ? filtersToSearch(filtersRef.current) : "");
    if (path !== window.location.pathname + window.location.search) window.history.pushState(null, "", path);
  }, []);
  const [rows, setRows] = useState<Employee[]>([]);
  const [employeeCertificateHealth, setEmployeeCertificateHealth] = useState<Record<string, CertificateChecklistSummary>>({});
  const [pageInfo, setPageInfo] = useState<EmployeePageInfo>(EMPTY_PAGE_INFO);
  const [loadedListKey, setLoadedListKey] = useState("");
  const [listError, setListError] = useState(false);
  const [listAttempt, setListAttempt] = useState(0);
  // Tăng khi dữ liệu nền được thay (tải ngầm xong): tải lại nội dung nhưng giữ trang, bộ lọc, vị trí cuộn
  const { revision, stale } = backend.dataStatus;
  const [rosterBusy, setRosterBusy] = useState(false);
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [batchEmployees, setBatchEmployees] = useState<Employee[] | null>(null);
  /** Tải thư mục chứng chỉ (không cần mẫu Excel) cho một hoặc nhiều nhân sự. */
  const [certFolderEmployees, setCertFolderEmployees] = useState<Employee[] | null>(null);
  const [listTypes, setListTypes] = useState<{ key: string; name: string }[]>([]);
  const [selected, setSelected] = useState<Employee | null>(null);
  const setNotice = useToast();
  const [certRows, setCertRows] = useState<ExpiringCertificateRow[]>([]);
  const [signatureRows, setSignatureRows] = useState<SignatureRow[]>([]);
  const [employeeCertificates, setEmployeeCertificates] = useState<Certificate[]>([]);
  const [checklistRows, setChecklistRows] = useState<CertificateChecklistRow[]>([]);
  const [checklistSummary, setChecklistSummary] = useState<CertificateChecklistSummary>({ missing: 0, expiring: 0, expired: 0 });
  const [certificateTypes, setCertificateTypes] = useState<CertificateTypeRecord[]>([]);
  const [sessionFiles, setSessionFiles] = useState<Record<string, File>>({});
  const [previewFile, setPreviewFile] = useState<PreviewFile | null>(null);
  const [employeeForm, setEmployeeForm] = useState<{ editing: Employee | null; initial: EmployeeFormInitial } | null>(null);
  const [certificateForm, setCertificateForm] = useState<CertificateFormMode | null>(null);
  const [exportInit, setExportInit] = useState<ExportDialogInit | null>(null);
  const [reasonDialog, setReasonDialog] = useState<{ kind: "employee" } | { kind: "certificate"; certificate: Certificate } | null>(null);
  const [showExcelModal, setShowExcelModal] = useState(false);
  // Mở cửa sổ xuất theo mẫu ở chế độ chỉ PDF gộp (nút "Xuất hồ sơ PDF")
  const [pdfOnlyExport, setPdfOnlyExport] = useState(false);
  const [showImport, setShowImport] = useState(false);
  const [showClaudeImport, setShowClaudeImport] = useState(false);
  const templateError = useCallback((message: string) => setNotice(message, "error"), [setNotice]);
  const [templates, setTemplates] = useReportTemplates(backend.mode === "live" ? getSupabaseClient() : null, templateError);
  /** Quy tắc đặt tên đổi ở hộp thoại xuất (Admin) → lưu vào mẫu cho lần xuất sau. */
  const saveProfileNaming = (templateId: string, patch: Pick<ProfileTemplateConfig, "fileNamePattern" | "certificateExport">) => setTemplates(templates.map((template) => template.id === templateId && template.profile
    ? { ...template, profile: { ...template.profile, ...patch }, updatedAt: new Date().toISOString() }
    : template));
  const partnerStore = usePartners(backend.mode === "live" ? getSupabaseClient() : null, templateError);
  const listInput = useMemo(() => toListInput(filters), [filters]);
  // Nhân sự để chọn vào dự án (chỉ khi được xem nhân sự); dự án dùng store riêng (Supabase hoặc demo)
  // Ảnh chân dung tải qua ensureFiles (khai báo phía dưới) nên giữ tham chiếu
  const photoLoaderRef = useRef<(employeeId: string) => Promise<Blob | null>>(async () => null);
  // Xuất Excel thông tin khai báo phía dưới (cần danh sách dự án) nên cũng giữ tham chiếu
  const rosterRef = useRef<(employeeIds: readonly string[]) => Promise<void>>(async () => undefined);
  const employeeSource = useMemo<EmployeeSource>(() => app && can(actor, "employeeRead") ? {
    search: async (query: string) => {
      const result = await app.employees.list(actor, { query, page: 1, pageSize: 100 });
      return result.ok ? result.value.items.filter(isWorking).map((employee) => ({ id: employee.id, code: employee.code, name: employee.name, position: employee.position, phone: employee.phone, email: employee.email ?? "", hasPhoto: Boolean(employee.photo) })) : [];
    },
    get: async (employeeId: string) => {
      const found = await app.employees.get(actor, employeeId);
      return found.ok ? { id: found.value.id, code: found.value.code, name: found.value.name, position: found.value.position, phone: found.value.phone, email: found.value.email ?? "", hasPhoto: Boolean(found.value.photo), dob: found.value.dob } : null;
    },
    photo: (employeeId: string) => photoLoaderRef.current(employeeId),
    profileApp: app,
    // Sơ đồ tổ chức dự án: xuất hồ sơ / chứng chỉ của người trên sơ đồ bằng đúng hộp xuất bên Nhân sự
    ...(can(actor, "export") ? {
      exportPeople: async (employeeIds: readonly string[], withProfile: boolean) => {
        const found = (await Promise.all(employeeIds.map((id) => app.employees.get(actor, id)))).flatMap((result) => result.ok && isWorking(result.value) ? [result.value] : []);
        if (found.length) (withProfile ? setBatchEmployees : setCertFolderEmployees)(found);
        return found.length;
      },
      exportRoster: (employeeIds: readonly string[]) => rosterRef.current(employeeIds),
    } : {}),
  } : backend.mode === "live" ? peoplePickerSource() : null, [app, actor, backend.mode]);
  const projectStore = useProjectStore(backend.mode, employeeSource);
  const purchaseStore = getPurchaseStore(backend.mode);
  // Cột "Dự án" ở danh sách nhân sự: dự án mỗi người đang tham gia (một lượt cho cả trang)
  const [employeeProjects, setEmployeeProjects] = useState<Record<string, EmployeeProject[]> | null>(null);
  useEffect(() => {
    if (view !== "employees" || !projectStore.ready || !rows.length) return;
    let active = true;
    const ids = rows.map((employee) => employee.id);
    void Promise.all([projectStore.store.listMembershipsFor(ids), projectStore.store.listProjects()]).then(([members, projects]) => {
      if (active) setEmployeeProjects(projectsByEmployee(members, projects, todayVN(systemClock)));
    }, () => { if (active) setEmployeeProjects({}); });
    return () => { active = false; };
  }, [view, rows, projectStore.ready, projectStore.store]);
  const openPurchase = useCallback((orderId: string | null) => {
    const path = orderId ? purchasePath(orderId) : routePath("purchases");
    if (path !== window.location.pathname) window.history.pushState(null, "", path);
  }, []);
  const openProject = useCallback((projectId: string | null) => {
    const path = projectId ? projectPath(projectId) : routePath("projects");
    if (path !== window.location.pathname) window.history.pushState(null, "", path);
  }, []);

  /** Chế độ thật: đẩy tệp vừa chọn lên kho lưu trữ (lỗi thì báo, tệp vẫn dùng được trong phiên). */
  const storeFiles = useCallback(async (folder: FileFolder, files: Record<string, File>) => {
    if (!fileStore) return;
    try { await Promise.all(Object.entries(files).map(([id, file]) => fileStore.put(folder, id, file))); }
    catch (error) { setNotice(error instanceof Error ? error.message : "Không tải được tệp lên kho lưu trữ.", "error"); }
  }, [fileStore, setNotice]);

  /** Đẩy tệp lên kho trước khi lưu bản ghi trỏ tới nó; lỗi thì báo và trả false để không lưu bản ghi. */
  const uploadFiles = useCallback(async (folder: FileFolder, files: Record<string, File>) => {
    if (fileStore) {
      try { await Promise.all(Object.entries(files).map(([id, file]) => fileStore.put(folder, id, file))); }
      catch (error) { setNotice(error instanceof Error ? error.message : "Không tải được tệp lên kho lưu trữ.", "error"); return false; }
    }
    setSessionFiles((current) => ({ ...current, ...files }));
    return true;
  }, [fileStore, setNotice]);

  /** Tải về những tệp chưa có trong phiên; trả về bộ tệp đầy đủ để dùng ngay. */
  const ensureFiles = useCallback(async (refs: readonly { id: string; name: string; folder: FileFolder }[]) => {
    const missing = refs.filter((ref) => !sessionFiles[ref.id]);
    if (!fileStore || !missing.length) return sessionFiles;
    const loaded = await Promise.all(missing.map(async (ref) => [ref.id, await fileStore.get(ref.folder, ref.id, ref.name)] as const));
    const found = Object.fromEntries(loaded.filter((entry): entry is readonly [string, File] => entry[1] !== null));
    // Gộp theo state mới nhất: nhiều lượt tải chạy song song (ảnh chân dung, ảnh trường tùy chỉnh) không ghi đè nhau
    setSessionFiles((current) => ({ ...current, ...found }));
    return { ...sessionFiles, ...found };
  }, [fileStore, sessionFiles]);

  const certificateFileRefs = (certificates: readonly Certificate[]) => certificates.flatMap((certificate) => [...(certificate.document ? [certificate.document] : []), ...certificate.supplementaryFiles.map((item) => item.file)]).map((file) => ({ id: file.id, name: file.name, folder: "certificates" as const }));
  /** Ảnh chữ ký của người ký khi xuất mẫu hồ sơ (vùng IMG_signature). */
  const loadSignatureFile = useCallback(async (file: FileRef) => (await ensureFiles([{ id: file.id, name: file.name, folder: "signatures" }]))[file.id] ?? null, [ensureFiles]);
  /** Tệp theo nhân sự (ảnh chân dung + ảnh trường tùy chỉnh), cần có trong phiên trước khi xuất hồ sơ. */
  const extraFileRefs = (employee: Employee) => [...Object.values(employee.extraFiles ?? {}), ...[photoRef(employee.photo)].filter((file) => file !== null)].map((file) => ({ id: file.id, name: file.name, folder: "employees" as const }));
  const loadPhoto = async (file: FileRef) => (await ensureFiles([{ id: file.id, name: file.name, folder: "employees" }]))[file.id] ?? null;
  useEffect(() => {
    photoLoaderRef.current = async (employeeId: string) => {
      if (!app) return null;
      const found = await app.employees.get(actor, employeeId);
      const photo = found.ok ? found.value.photo : null;
      if (!photo) return null;
      if (typeof photo === "string") return await (await fetch(photo)).blob();
      const ref = photoRef(photo);
      return ref ? await loadPhoto(ref) : null;
    };
  });
  /** Nhân sự đang chọn ở danh sách (bỏ người đã lưu trữ), sắp theo mã. */
  const loadSelectedEmployees = async () => (await Promise.all(selectedIds.map((id) => app.employees.get(actor, id)))).flatMap((result) => result.ok && !result.value.archivedAt ? [result.value] : []).sort((a, b) => a.code.localeCompare(b.code, "en", { numeric: true }));
  const signatureFileRefs = async () => { const listed = await app.signatures.list(actor); return listed.ok ? listed.value.map((signature) => ({ id: signature.file.id, name: signature.file.name, folder: "signatures" as const })) : []; };

  const refresh = useCallback(async (instance: App, currentActor: Actor) => {
    const [listed, certs, signatures] = await Promise.all([instance.employees.list(currentActor, listInput), instance.certificates.listExpiring(currentActor), instance.signatures.list(currentActor)]);
    if (listed.ok) { setRows(listed.value.items); setPageInfo(listed.value); setEmployeeCertificateHealth(listed.value.certificateSummaries); }
    if (certs.ok) setCertRows(certs.value);
    if (signatures.ok) setSignatureRows(signatures.value);
  }, [listInput]);


  // Danh sách nhân sự chỉ dùng ở trang Nhân sự và FORM báo cáo: trang khác không tải (trước đây trang nào cũng tải cả danh sách)
  const needsEmployeeList = view === "employees" || view === "reports";
  useEffect(() => {
    if (!app || !needsEmployeeList) return;
    let current = true;
    const key = JSON.stringify(listInput);
    // Một lượt gọi trả cả danh sách lẫn tình trạng chứng chỉ của từng người trên trang
    void app.employees.list(actor, listInput).then((result) => {
      if (!current) return;
      setLoadedListKey(key);
      setListError(false);
      if (!result.ok) return;
      setRows(result.value.items);
      setPageInfo(result.value);
      setEmployeeCertificateHealth(result.value.certificateSummaries);
    }, () => {
      // Lỗi mạng: giữ nguyên dữ liệu đang hiện, báo lỗi kèm nút "Thử lại" (không treo "Đang tải…")
      if (!current) return;
      setLoadedListKey(key);
      setListError(true);
    });
    return () => { current = false; };
  }, [app, actor, listInput, revision, listAttempt, needsEmployeeList]);

  // Giữ bộ lọc trên URL của màn danh sách (thay mục lịch sử hiện tại, không tạo thêm mục)
  useEffect(() => {
    if (view !== "employees" || route.employeeId) return;
    const target = routePath("employees") + filtersToSearch(filters);
    if (target !== window.location.pathname + window.location.search) window.history.replaceState(window.history.state, "", target);
  }, [filters, view, route.employeeId]);
  // Back/Forward giữa các URL danh sách: đọc lại bộ lọc từ URL
  useEffect(() => {
    const onPop = () => { if (parseRoute(window.location.pathname)?.view === "employees" && !parseRoute(window.location.pathname)?.employeeId) setFilters(filtersFromSearch(window.location.search)); };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);

  // Cảnh báo hạn và chữ ký không phụ thuộc bộ lọc: chỉ tải khi vào app (sau đó cập nhật qua refresh)
  useEffect(() => {
    if (!app) return;
    let current = true;
    void app.certificates.listExpiring(actor).then((result) => { if (current && result.ok) setCertRows(result.value); });
    void app.signatures.list(actor).then((result) => { if (current && result.ok) setSignatureRows(result.value); });
    return () => { current = false; };
  }, [app, actor, revision]);

  useEffect(() => {
    if (!app) return;
    let current = true;
    void app.certificateTypes.list(actor).then((result) => { if (current && result.ok) setListTypes(result.value.map((type) => ({ key: type.key, name: type.name }))); });
    return () => { current = false; };
  }, [app, actor]);

  useEffect(() => () => { if (previewFile) URL.revokeObjectURL(previewFile.url); }, [previewFile]);

  const reloadEmployeeCertificates = async (instance: App, employeeId: string) => {
    const certificates = await instance.certificates.listByEmployee(actor, employeeId);
    if (certificates.ok) setEmployeeCertificates(certificates.value);
    const checklist = await instance.certificates.checklist(actor, employeeId);
    if (checklist.ok) { setChecklistRows(checklist.value.rows); setChecklistSummary(checklist.value.summary); }
  };

  const openCreate = () => { setSelected(null); setEmployeeForm({ editing: null, initial: emptyEmployee }); };

  /** Tải hồ sơ + chứng chỉ của một người (chưa đụng tới state). */
  const fetchDetail = async (employeeId: string) => {
    const full = await app.employees.get(actor, employeeId);
    if (!full.ok) return null;
    const [certificates, checklist, types] = await Promise.all([app.certificates.listByEmployee(actor, employeeId), app.certificates.checklist(actor, employeeId), app.certificateTypes.list(actor, can(actor, "certificateTypeWrite"))]);
    return { employee: full.value, certificates, checklist, types };
  };
  /** Đưa dữ liệu vào state cùng lúc, để không hiện chứng chỉ của người trước. */
  const applyDetail = (data: Awaited<ReturnType<typeof fetchDetail>>) => {
    if (!data) { setNotice("Không tìm thấy hồ sơ nhân sự này.", "error"); navigate("employees"); return; }
    const { employee, certificates, checklist, types } = data;
    if (certificates.ok) setEmployeeCertificates(certificates.value);
    if (checklist.ok) { setChecklistRows(checklist.value.rows); setChecklistSummary(checklist.value.summary); }
    if (types.ok) setCertificateTypes(types.value);
    setSelected(employee);
  };
  const loadDetail = async (employeeId: string) => applyDetail(await fetchDetail(employeeId));

  /** Mở hồ sơ: đổi URL sang /nhan-su/<id>; đang ở đúng hồ sơ đó thì chỉ tải lại dữ liệu. */
  const openDetail = (employee: Employee) => {
    if (route.employeeId === employee.id) void loadDetail(employee.id);
    else navigate("employees", employee.id);
  };

  useEffect(() => {
    if (!viewAllowed) window.history.replaceState(window.history.state, "", routePath(view));
  }, [viewAllowed, view, route.view]);

  const routeEmployeeId = viewAllowed ? route.employeeId : null;
  const selectedId = selected?.id ?? null;
  useEffect(() => {
    if (!routeEmployeeId || routeEmployeeId === selectedId) return;
    let current = true;
    // Bấm qua lại nhanh giữa các hồ sơ: bỏ kết quả của lần tải cũ
    void fetchDetail(routeEmployeeId).then((data) => { if (current) applyDetail(data); }, () => {
      if (!current) return;
      setNotice(issueText("LIST_LOAD_FAILED"), "error");
      navigate("employees");
    });
    return () => { current = false; };
    // Chỉ chạy khi URL đổi sang hồ sơ khác
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeEmployeeId]);
  /** Hồ sơ đang hiển thị: chỉ khi URL trỏ đúng người đã tải xong. */
  const detail = view === "employees" && routeEmployeeId && selected?.id === routeEmployeeId ? selected : null;
  const pageTitle = `${detail ? detail.name : VIEW_TITLES[view]} · Quản trị Online TNM`;
  useEffect(() => { document.title = pageTitle; }, [pageTitle]);

  const editInitial = (selected: Employee, cccd: string): EmployeeFormInitial => ({
    code: selected.code,
    name: selected.name,
    dob: selected.dob,
    gender: selected.gender,
    cccd,
    phone: selected.phone,
    email: selected.email ?? "",
    home: selected.home,
    address: selected.address,
    currentAddress: selected.currentAddress ?? "",
    position: selected.position,
    group: selected.group,
    startDate: selected.startDate,
    companyStartDate: selected.companyStartDate ?? null,
    emergencyContactId: selected.emergencyContactId,
    status: selected.status,
    endDate: selected.endDate,
    photo: selected.photo ?? null,
    signatureImage: selected.signatureImage ?? null,
    mismatchOverrideReason: selected.cccdMismatchOverrideReason ?? "",
  });
  const openEdit = async () => {
    if (!selected || !app) return;
    const revealed = await app.employees.revealCccd(actor, selected.id);
    if (!revealed.ok) { setNotice(issueText(revealed.errors[0]?.code ?? "FORBIDDEN")); return; }
    setEmployeeForm({ editing: selected, initial: editInitial(selected, revealed.value) });
  };
  /** Cần gạt ở trang chi tiết: Đang làm việc ↔ Không hoạt động (không hoạt động thì không nhắc hạn chứng chỉ). */
  const setActive = async (active: boolean) => {
    if (!selected || !app) return;
    const next = active ? "active" : "inactive";
    if (selected.status === next) return;
    const result = await app.employees.setStatus(actor, { id: selected.id, expectedVersion: selected.version, status: next });
    if (!result.ok) { setNotice(issueText(result.errors[0]?.code ?? "FORBIDDEN"), "error"); return; }
    setSelected(result.value);
    setNotice(active ? "Đã chuyển hồ sơ sang Đang làm việc." : "Đã chuyển hồ sơ sang Không hoạt động: vẫn hiện trong danh sách, không nhắc hạn chứng chỉ.");
    await refresh(app, actor);
  };

  const archiveCertificate = (certificate: Certificate) => setReasonDialog({ kind: "certificate", certificate });
  const confirmArchiveCertificate = async (certificate: Certificate, reason: string): Promise<string | null> => {
    if (!selected) return null;
    const result = await app.certificates.archive(actor, { id: certificate.id, expectedVersion: certificate.version, reason });
    if (!result.ok) return issueText(result.errors[0]?.code ?? "CERT_ARCHIVE_REASON");
    setReasonDialog(null);
    setNotice("Đã ẩn chứng chỉ.");
    await reloadEmployeeCertificates(app, selected.id);
    await refresh(app, actor);
    return null;
  };

  const restoreCertificate = async (certificate: Certificate) => {
    if (!app || !selected) return;
    const result = await app.certificates.restore(actor, { id: certificate.id, expectedVersion: certificate.version });
    setNotice(result.ok ? "Đã khôi phục chứng chỉ." : issueText(result.errors[0]?.code ?? "CERT_RESTORE_CONFLICT"));
    await reloadEmployeeCertificates(app, selected.id);
    await refresh(app, actor);
  };

  const showFile = async (file: FileRef) => {
    const binary = (await ensureFiles([{ id: file.id, name: file.name, folder: "certificates" }]))[file.id];
    if (!binary) { setNotice("Tệp mẫu không có dữ liệu xem trước trong phiên này."); return; }
    if (previewFile) URL.revokeObjectURL(previewFile.url);
    setPreviewFile({ name: file.name, mime: file.mime, url: URL.createObjectURL(binary) });
  };

  const archiveSelected = () => setReasonDialog({ kind: "employee" });
  const confirmArchiveSelected = async (reason: string): Promise<string | null> => {
    if (!selected) return null;
    const result = await app.employees.archive(actor, { id: selected.id, expectedVersion: selected.version, reason });
    if (!result.ok) return issueText(result.errors[0]?.code ?? "EMP_ARCHIVE_REASON");
    setReasonDialog(null);
    setSelectedIds((current) => current.filter((id) => id !== selected.id));
    setSelected(null); navigate("employees"); await refresh(app, actor); setNotice("Đã lưu trữ hồ sơ. Admin có thể khôi phục bằng cách tích ô “Đã lưu trữ” ở danh sách nhân sự.");
    return null;
  };

  const restoreSelected = async () => {
    if (!app || !selected) return;
    const result = await app.employees.restore(actor, { id: selected.id, expectedVersion: selected.version });
    if (!result.ok) { setNotice(issueText(result.errors[0]?.code ?? "EMP_NOT_FOUND")); return; }
    setSelected(result.value); setNotice("Đã khôi phục hồ sơ."); await refresh(app, actor);
  };

  const restoreEmployee = async (employee: Employee) => {
    if (!app) return;
    const result = await app.employees.restore(actor, { id: employee.id, expectedVersion: employee.version });
    setNotice(result.ok ? "Đã khôi phục hồ sơ." : issueText(result.errors[0]?.code ?? "EMP_NOT_FOUND"));
    await refresh(app, actor);
  };

  const openExportDialog = async () => {
    if (!app || !selected) return;
    await ensureFiles([...certificateFileRefs(employeeCertificates), ...await signatureFileRefs()]);
    const { prepareExportDialog } = await import("./_components/ExportPdfDialog");
    const prepared = await prepareExportDialog(app, actor, selected, employeeCertificates);
    if (!prepared.ok) { setNotice(prepared.message); return; }
    setCertificateTypes(prepared.init.certificateTypes);
    setExportInit(prepared.init);
  };

  /** Cột "Dự án" của file xuất; không đọc được dự án thì để trống. */
  const rosterProjects = async (ids: readonly string[]): Promise<Record<string, string>> => {
    if (!projectStore.ready) return {};
    try {
      const [members, projects] = await Promise.all([projectStore.store.listMembershipsFor(ids), projectStore.store.listProjects()]);
      return Object.fromEntries(Object.entries(projectsByEmployee(members, projects, todayVN(systemClock))).map(([id, list]) => [id, list.map((project) => project.name).join(", ")]));
    } catch { return {}; }
  };

  /** Xuất Excel các nhân sự đã chọn theo mẫu "Danh sách công nhân" của công ty. */
  const exportRoster = async (employeeIds: readonly string[]) => {
    setRosterBusy(true);
    try {
      const result = await app.exports.employeeRoster(actor, { employeeIds });
      if (!result.ok) { setNotice(issueText(result.errors[0]?.code ?? "EXPORT_SELECTION_INVALID"), "error"); return; }
      const [{ buildEmployeeRosterWorkbook, ROSTER_TEMPLATE_URL }, { downloadXlsx }] = await Promise.all([import("../modules/exports/employeeRoster"), import("./_components/profileExport")]);
      const response = await fetch(ROSTER_TEMPLATE_URL);
      if (!response.ok) throw new Error("Không tải được mẫu danh sách nhân sự.");
      const bytes = await buildEmployeeRosterWorkbook({ ...result.value, projects: await rosterProjects(employeeIds) }, new Uint8Array(await response.arrayBuffer()));
      downloadXlsx(bytes, `DanhSachNhanSu_${result.value.employees.length}nguoi_${result.value.today.replaceAll("-", "")}.xlsx`);
      setNotice(`Đã xuất Excel thông tin ${result.value.employees.length} nhân sự.`, "success");
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Không tạo được file Excel.", "error");
    } finally { setRosterBusy(false); }
  };
  useEffect(() => { rosterRef.current = exportRoster; });

  /** Chọn mọi nhân sự khớp bộ lọc (qua tất cả các trang). */
  const selectAllMatching = async () => {
    const ids: string[] = [];
    for (let page = 1; ; page++) {
      const result = await app.employees.list(actor, { ...listInput, page, pageSize: 100 });
      if (!result.ok) break;
      ids.push(...result.value.items.filter((employee) => !employee.archivedAt).map((employee) => employee.id));
      if (page >= result.value.totalPages) break;
    }
    setSelectedIds((current) => Array.from(new Set([...current, ...ids])));
  };
  if (!app) return <SkeletonShell />;

  return (
    <div className="app-shell">
      <SideNav mode={backend.mode} email={backend.email} onSignOut={() => void backend.signOut()} view={view} onNavigate={(key) => navigate(key)} alertCount={certRows.length} actor={actor} onActorChange={setActor} onPreviewEmployee={backend.previewEmployee} />
      <main className="main-content">
        {backend.mode === "live" && <TopBarActions email={backend.email} onSignOut={() => void backend.signOut()} onNotice={(message) => setNotice(message, "success")} />}
        {!detail && !(view === "purchases" && route.purchaseId) && <SectionTabs actor={actor} view={view} onNavigate={(key) => navigate(key)} />}
        {view === "employees" && !routeEmployeeId && <EmployeeListView actor={actor} rows={rows} pageInfo={pageInfo} loading={loadedListKey !== JSON.stringify(listInput)} error={listError} onRetry={() => setListAttempt((value) => value + 1)} stale={stale} onSelectAllMatching={() => void selectAllMatching()} onExportRoster={() => void exportRoster(selectedIds)} rosterBusy={rosterBusy} certificateHealth={employeeCertificateHealth} employeeProjects={employeeProjects} onOpenProject={openProject} alertCount={certRows.length} signatureCount={signatureRows.length} filters={filters} onFiltersChange={setFilters} certificateTypes={listTypes} selectedIds={selectedIds} onSelectedIdsChange={setSelectedIds} onExportSelected={() => void loadSelectedEmployees().then(setBatchEmployees)} onExportCertificates={() => void loadSelectedEmployees().then(setCertFolderEmployees)} onCreate={openCreate} onImport={() => setShowImport(true)} {...(backend.mode === "live" ? { onImportClaude: () => setShowClaudeImport(true) } : {})} onOpen={openDetail} onRestore={(employee) => void restoreEmployee(employee)} />}
        {view === "employees" && routeEmployeeId && !detail && <SkeletonPage kind="detail" label="Đang tải hồ sơ…" />}
        {detail && <EmployeeDetailView
          app={app}
          actor={actor}
          employee={detail}
          checklistRows={checklistRows}
          checklistSummary={checklistSummary}
          employeeCertificates={employeeCertificates}
          certificateTypes={certificateTypes}
          setNotice={setNotice}
          onBack={() => navigate("employees")}
          onEdit={() => void openEdit()}
          onSetActive={setActive}
          onArchive={archiveSelected}
          onRestore={() => void restoreSelected()}
          onExportCertificates={() => setCertFolderEmployees([detail])}
          onExportExcel={() => void ensureFiles([...certificateFileRefs(employeeCertificates), ...extraFileRefs(detail)]).then(() => { setPdfOnlyExport(false); setShowExcelModal(true); })}
          onExportPdf={() => templates.some((template) => template.profile)
            // Có mẫu hồ sơ: tải ZIP gồm phiếu Excel + PDF gộp chứng chỉ; chưa có mẫu thì dùng phiếu PDF dựng sẵn
            ? void ensureFiles([...certificateFileRefs(employeeCertificates), ...extraFileRefs(detail)]).then(() => { setPdfOnlyExport(true); setShowExcelModal(true); })
            : void openExportDialog()}
          loadPhoto={loadPhoto}
          onShowFile={(file) => void showFile(file)}
          onCertificateForm={(type, certificate) => setCertificateForm({ type, editing: certificate ?? null, renewing: null })}
          onRenewCertificate={(certificate) => setCertificateForm({ type: certificate.type, editing: null, renewing: certificate })}
          onArchiveCertificate={archiveCertificate}
          onRestoreCertificate={(certificate) => void restoreCertificate(certificate)}
        />}
        {detail && <EmployeeExtraPanel
          key={`${detail.id}:${detail.version}`}
          app={app}
          actor={actor}
          employee={detail}
          templates={templates}
          sessionFiles={sessionFiles}
          ensureFiles={(refs) => ensureFiles(refs.map((ref) => ({ ...ref, folder: "employees" as const })))}
          setNotice={setNotice}
          onSaved={(employee, files) => { setSelected(employee); setSessionFiles((current) => ({ ...current, ...files })); void storeFiles("employees", files); setNotice("Đã lưu thông tin bổ sung."); }}
        />}
        {view === "alerts" && <AlertsView app={app} actor={actor} certRows={certRows} onCertRowsChange={setCertRows} onOpenEmployee={(employeeId) => navigate("employees", employeeId)} setNotice={setNotice} />}
        {view === "signatures" && <SignaturesView app={app} actor={actor} signatureRows={signatureRows} onSignatureRowsChange={setSignatureRows} sessionFiles={sessionFiles} ensureFiles={(refs) => ensureFiles(refs.map((ref) => ({ ...ref, folder: "signatures" as const })))} onFilesAdded={(files) => { setSessionFiles((current) => ({ ...current, ...files })); void storeFiles("signatures", files); }} setNotice={setNotice} />}
        {view === "reports" && <ReportTemplatesPanel templates={templates} onTemplatesChange={setTemplates} employees={rows} setNotice={setNotice} app={app} actor={actor} partners={partnerStore} loadSignatureFile={loadSignatureFile} />}
        {view === "skills" && <SkillsClient embedded />}
        {view === "monthlyReports" && <MonthlyReportsPage actor={actor} projectStore={projectStore.store} employees={employeeSource} setNotice={setNotice} />}
        {view === "tools" && <ToolsPage orgChart={{ store: projectStore.store, ready: projectStore.ready, actor, employees: employeeSource, setNotice }} />}
        {view === "audit" && <AuditLogView app={app} actor={actor} onOpenEmployee={(employeeId) => navigate("employees", employeeId)} />}
        {view === "projects" && <ProjectsPage store={projectStore.store} ready={projectStore.ready} actor={actor} employees={employeeSource} projectId={route.projectId ?? null} onOpen={openProject} setNotice={setNotice} />}
        {view === "timesheet" && <TimesheetPage store={projectStore.store} ready={projectStore.ready} actor={actor} setNotice={setNotice} onOpenProject={openProject} />}
        {(view === "purchases" || view === "projectPurchases") && <PurchasesPage key={view} scope={view === "projectPurchases" ? "project" : "office"} store={purchaseStore} projectStore={projectStore.store} ready={projectStore.ready} actor={actor} employees={employeeSource} orderId={route.purchaseId ?? null} onOpen={openPurchase} setNotice={setNotice} />}
        {view === "bugReports" && actor.role === "admin" && <BugReportsPage setNotice={setNotice} />}
        {view === "approvals" && <MyWorkPage live={backend.mode === "live"} actor={actor} store={purchaseStore} projectStore={projectStore.ready ? projectStore.store : null} certCount={certRows.length} onNavigate={(key) => navigate(key)} onOpenOrder={(id) => openPurchase(id)} setNotice={setNotice} />}
        {view === "approvalSettings" && actor.role === "admin" && <ApprovalSettingsPage live={backend.mode === "live"} employees={employeeSource} setNotice={setNotice} />}
        {view === "laborRates" && <LaborRatesPage store={projectStore.store} ready={projectStore.ready} employees={employeeSource} setNotice={setNotice} />}
        {view === "accounts" && actor.role === "admin" && <AccountsView employees={employeeSource} actor={actor} mode={backend.mode} setNotice={setNotice} onPreviewActor={setActor} />}
        {(view === "settings" || view === "certTypes") && <SettingsPanel key={view} section={view === "certTypes" ? "types" : "emails"} app={app} actor={actor} setNotice={setNotice} onAddSignature={() => navigate("signatures")} sessionFiles={sessionFiles} />}
      </main>
      {employeeForm && <EmployeeFormModal
        app={app}
        actor={actor}
        editing={employeeForm.editing}
        initial={employeeForm.initial}
        loadPhoto={loadPhoto}
        uploadPhoto={(files) => uploadFiles("employees", files)}
        setNotice={setNotice}
        onClose={() => setEmployeeForm(null)}
        onSaved={(employee) => { setEmployeeForm(null); setNotice("Đã lưu hồ sơ nhân sự."); void openDetail(employee); void refresh(app, actor); }}
      />}
      {certificateForm && selected && <CertificateFormModal
        app={app}
        actor={actor}
        employee={selected}
        certificateTypes={certificateTypes}
        existingCertificates={employeeCertificates}
        mode={certificateForm}
        setNotice={setNotice}
        onClose={() => setCertificateForm(null)}
        onSaved={(files, message) => {
          setSessionFiles((current) => ({ ...current, ...files }));
          void storeFiles("certificates", files);
          setCertificateForm(null); setNotice(message);
          void reloadEmployeeCertificates(app, selected.id).then(() => refresh(app, actor));
        }}
      />}
      {exportInit && selected && <ExportPdfDialog
        app={app}
        actor={actor}
        employee={selected}
        employeeCertificates={employeeCertificates}
        certificateTypes={certificateTypes}
        sessionFiles={sessionFiles}
        init={exportInit}
        setNotice={setNotice}
        onClose={() => setExportInit(null)}
        onEditProfile={() => { setExportInit(null); void openEdit(); }}
      />}
      {reasonDialog?.kind === "employee" && selected && <ReasonDialog
        title={`Lưu trữ hồ sơ ${selected.name}`}
        description="Hồ sơ sẽ bị ẩn khỏi danh sách và không xuất được nữa. Dữ liệu vẫn được giữ lại, admin có thể khôi phục bất cứ lúc nào."
        confirmLabel="Lưu trữ hồ sơ"
        onConfirm={confirmArchiveSelected}
        onClose={() => setReasonDialog(null)}
      />}
      {reasonDialog?.kind === "certificate" && <ReasonDialog
        title="Ẩn chứng chỉ"
        description={`Chứng chỉ số ${reasonDialog.certificate.number} sẽ không còn tính là hiện hành. Có thể khôi phục sau.`}
        confirmLabel="Ẩn chứng chỉ"
        onConfirm={(reason) => confirmArchiveCertificate(reasonDialog.certificate, reason)}
        onClose={() => setReasonDialog(null)}
      />}

      {showClaudeImport && <ClaudeHoSoImportModal setNotice={setNotice} onClose={() => setShowClaudeImport(false)} onSaved={() => void refresh(app, actor)} />}
      {showImport && <ImportEmployeesModal app={app} actor={actor} setNotice={setNotice} onClose={() => setShowImport(false)} onImported={() => void refresh(app, actor)} />}
      {previewFile && <FilePreviewModal file={previewFile} onClose={() => { URL.revokeObjectURL(previewFile.url); setPreviewFile(null); }} />}
      {batchEmployees && <BatchExportModal app={app} actor={actor} employees={batchEmployees} ensureFiles={(certificates, employee) => ensureFiles([...certificateFileRefs(certificates), ...extraFileRefs(employee)])} templates={templates} sessionFiles={sessionFiles} loadSignatureFile={loadSignatureFile} setNotice={setNotice} onSaveNaming={saveProfileNaming} onClose={() => setBatchEmployees(null)} onGoToTemplates={() => { setBatchEmployees(null); navigate("reports"); }} />}
      {certFolderEmployees && <CertificateFolderExportModal app={app} actor={actor} employees={certFolderEmployees} ensureFiles={(certificates) => ensureFiles(certificateFileRefs(certificates))} sessionFiles={sessionFiles} setNotice={setNotice} onClose={() => setCertFolderEmployees(null)} />}
      {showExcelModal && selected && (
        <ExportExcelModal
          employee={selected}
          pdfOnly={pdfOnlyExport}
          templates={templates}
          app={app}
          actor={actor}
          certificates={employeeCertificates}
          sessionFiles={sessionFiles}
          loadSignatureFile={loadSignatureFile}
          onClose={() => setShowExcelModal(false)}
          setNotice={setNotice}
          onGoToTemplatesConfig={() => {
            setShowExcelModal(false);
            navigate("reports");
          }}
          onSaveNaming={saveProfileNaming}
        />
      )}
    </div>
  );
}
