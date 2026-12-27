"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyCheck, applySet, applyTraining, mapPhotos, setFrom, type SetCheck, type SetData, type SetInspection, type SetKind, type SetSection, type SetTraining } from "../../../modules/projects/folderSet";
import { applyDetails } from "../../../modules/projects/manpowerDetail";
import { DEFAULT_SUBCONTRACTOR, chartFromPrevious, newArea, type ManpowerChart, type ManpowerSetup } from "../../../modules/projects/manpowerChart";
import { monthFileName } from "../../../modules/projects/monthlyFolder";
import {
  takePrevious, emptyProfile, emptyReport, fillFromManpower, monthNo, projectPeriod, newToolsIn, nextMonth, partsDone, partsMissing, qbbWarnings, reportWarnings, splitTools, unconfirmedNew,
  type InputPart, type MonthlyProfile, type MonthlyReport, type Training,
} from "../../../modules/projects/monthlyReport";
import type { Inspection } from "../../../modules/inspections/types";
import type { OrgChart } from "../../../modules/projects/orgChart";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import type { ReportTemplate } from "../../../modules/projects/reportTemplates";
import type { ExcelPart, PartData } from "../../../modules/projects/partExcel";
import { staffMonths, toolKey } from "../../../modules/projects/qbbReport";
import { ITEM_KEYS, type ImportedPhoto, type LoadedImage, type ToolCheck } from "../../../modules/projects/toolCheck";
import { orgChartPdfBytes, signatureOf } from "../projects/OrgChartTab";
import type { EmployeeSource } from "../projects/projectShared";
import { downloadBytes } from "../purchases/FormExport";
import type { Notify } from "../Toast";
import { inspectionProjects, listInspections, photoBytes, photoUrls, saveFromFile, uploadPhoto as uploadSitePhoto } from "./inspectionApi";
import { burnMarks } from "./PhotoMarker";
import * as mp from "./manpowerApi";
import * as api from "./monthlyReportApi";
import { confirmDialog } from "../dialogs";
import { logoImage } from "../LogoPicker";
import type { DeckImage } from "../../../modules/projects/monthlyDeck";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const XLSX = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const LAST_PROJECT = "tnm:monthly-report-project";
export const uid = () => crypto.randomUUID();
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
export const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

/** Một file đã dựng xong, chờ tải về hoặc ghi vào folder. */
export type OutFile = { name: string; type: string; bytes: Uint8Array };
/** File của báo cáo tháng: loại (để đặt tên cố định trong folder dùng chung), phiếu Tool check nếu có. */
export type MonthFile = OutFile & { kind: SetKind; check?: ToolCheck; training?: Training; inspection?: Inspection; photos?: ReadonlyMap<string, LoadedImage> };
/** Chỗ sửa lấy từ bộ file trong folder. images: ảnh mới theo mã "new:…". */
export type SetTake = { data: Partial<SetData>; sections: SetSection[]; checks: SetCheck[]; trainings: { id?: string | undefined; training: SetTraining }[]; inspection: SetInspection | null; images: ReadonlyMap<string, ImportedPhoto> };
/** Phiếu Ban Giám đốc kiểm tra trống, để tạo file mẫu. */
function emptyInspection(projectId: string): Inspection {
  const item: Inspection["items"][number] = { id: "b", seq: 1, location: "", foundTime: "", problem: "", countermeasure: "", targetDate: null, beforePhoto: null, beforeMarks: [], afterPhoto: null, afterMarks: [], comment: "", finishDate: null, fixedByName: "", fixedAt: null };
  return { id: "", projectId, number: "", checkDate: "", reporterId: "", reporterName: "", attentionEmployeeId: null, attentionName: "", cc: "", status: "draft", note: "", submittedAt: null, fixedAt: null, closedAt: null, createdAt: "", leftLogoId: null, showCertLogo: true, items: [item] };
}
function uniqueNames(files: MonthFile[]): MonthFile[] {
  const used = new Set<string>();
  return files.map((file) => {
    let name = file.name;
    for (let index = 2; used.has(name.toLowerCase()); index += 1) name = file.name.replace(/(\.[^.]+)$/, ` (${index})$1`);
    used.add(name.toLowerCase());
    return { ...file, name };
  });
}
/** Ảnh data URL (JPEG) → bytes để chèn vào Excel. */
async function toBuffers(images: ReadonlyMap<string, DeckImage>): Promise<Map<string, LoadedImage>> {
  const { base64ToUint8Array } = await import("../../../modules/excel-template/templateStorage");
  return new Map([...images].map(([path, image]) => [path, { buffer: base64ToUint8Array(image.data.slice(image.data.indexOf(",") + 1)).buffer as ArrayBuffer, width: image.width, height: image.height }]));
}

export type Loaded = {
  /** Mẫu PowerPoint của dự án (chọn ở Settings). */
  template: ReportTemplate;
  key: string; canEdit: boolean; profileSaved: boolean; saved: boolean; previous: MonthlyReport | null;
  manpower: ManpowerChart | null; /** null: tháng sau chưa lập Manpower Chart. */ manpowerNext: ManpowerChart | null; manpowerSetup: ManpowerSetup | null; actual: Record<number, number>;
  /** Bảng tháng này chưa cộng detail (số nhập tay). lastChart: bảng của tháng gần nhất trước đó, chỉ dùng khi người dùng bấm lấy. */
  chart: ManpowerChart | null; lastChart: ManpowerChart | null;
  orgChart: OrgChart | null; toolChecks: ToolCheck[]; /** Báo cáo công trình của tháng này, kể cả phiếu nháp. */ inspections: Inspection[]; pmName: string;
};

/** Các mục của trang Báo cáo hằng tháng có trạng thái "đã có" theo dự án + tháng đang chọn. */
export type Part = "site" | "tools" | "manpower" | InputPart | "monthly";

/**
 * Dữ liệu Báo cáo họp tháng của một dự án + tháng, dùng chung cho mọi tab (Thông tin dự án, Xe nâng, Thiết bị pin, Huấn luyện,
 * Tiến độ, Kế hoạch, Báo cáo tháng) để chuyển tab không mất phần đang sửa.
 * Mọi phần là của tháng báo cáo M; riêng Manpower Chart, xe nâng, kế hoạch thi công có thêm tháng M+1 khi đã nhập.
 */
/** fixedProjectId: mở trong một dự án (tab Reports → Monthly Report), không chọn dự án khác. */
export function useMonthlyReport(projectStore: ProjectStore, employees: EmployeeSource, setNotice: Notify, enabled: boolean, fixedProjectId?: string) {
  const [projects, setProjects] = useState<Project[] | null>(null);
  const [projectId, setProjectId] = useState("");
  const [month, setMonth] = useState(() => today().slice(0, 7));
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const [profile, setProfile] = useState<MonthlyProfile | null>(null);
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [dirty, setDirty] = useState({ profile: false, report: false });
  const [busy, setBusy] = useState("");
  // Tiến độ / Kế hoạch vừa tự điền từ Manpower Chart, chưa lưu (tải lại vẫn lấy theo Manpower Chart mới nhất)
  const [autoFilled, setAutoFilled] = useState(false);
  // Manpower Chart đang sửa dở; revision tăng khi dữ liệu được cập nhật từ ngoài để bảng tải lại
  const [manpowerDirty, setManpowerDirty] = useState(false);
  const [revision, setRevision] = useState(0);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const wanted = useRef("");
  const project = projects?.find((item) => item.id === projectId);
  const key = `${projectId}|${month}`;
  const ready = loaded?.key === key ? loaded : null;
  const canEdit = Boolean(ready?.canEdit);
  const N = nextMonth(month);

  useEffect(() => {
    if (!enabled) return;
    let active = true;
    void projectStore.listProjects().then((list) => {
      if (!active) return;
      const open = list.filter((item) => item.status !== "archived").sort((a, b) => Number(b.status === "active") - Number(a.status === "active") || a.code.localeCompare(b.code));
      if (fixedProjectId) {
        const own = list.find((item) => item.id === fixedProjectId);
        setProjects(own ? [own] : []);
        setProjectId(own ? own.id : "");
        return;
      }
      let last = "";
      try { last = window.localStorage.getItem(LAST_PROJECT) ?? ""; } catch { /* bỏ qua */ }
      setProjects(open);
      setProjectId(open.some((item) => item.id === last) ? last : open[0]?.id ?? "");
    }, (error: unknown) => { if (active) { setProjects([]); setNotice(message(error, "Không tải được dự án."), "error"); } });
    return () => { active = false; };
  }, [projectStore, setNotice, enabled, fixedProjectId]);

  const load = useCallback(async (target: Project, value: string) => {
    const now = `${target.id}|${value}`;
    wanted.current = now;
    try {
      const [setup, details] = await Promise.all([mp.getSetup(target.id), mp.getDetails(target.id)]);
      const [canEditValue, profileValue, saved, previous, chart, chartNext, lastChart, actual, orgChart, checks, inspections, pm] = await Promise.all([
        api.canEdit(target.id), api.getProfile(target.id, target), api.getReport(target.id, value), api.previousReport(target.id, value),
        mp.getChart(target.id, value), mp.getChart(target.id, nextMonth(value)), mp.previousChart(target.id, value), mp.actualByDay(target.id, value),
        projectStore.getOrgChart(target.id).catch(() => null), api.toolChecks(target.id).catch(() => [] as ToolCheck[]),
        listInspections(target.id).catch(() => [] as Inspection[]),
        target.pmEmployeeId && employees?.get ? employees.get(target.pmEmployeeId).catch(() => null) : Promise.resolve(null),
      ]);
      if (wanted.current !== now) return;
      // Tháng chưa lập thì để trống: dữ liệu của tháng khác chỉ lấy khi người dùng bấm nút (pullPrevious)
      const shown = (chart: ManpowerChart | null) => (chart && setup ? applyDetails(chart, setup, details) : chart);
      const manpower = shown(chart);
      const manpowerNext = shown(chartNext);
      setLoaded({
        key: now, template: profileValue.template, canEdit: canEditValue, profileSaved: profileValue.saved, saved: Boolean(saved), previous, manpower, manpowerNext, manpowerSetup: setup, actual, chart, lastChart, orgChart,
        toolChecks: checks, inspections: inspections.filter((item) => item.checkDate.slice(0, 7) === value).sort((a, b) => a.checkDate.localeCompare(b.checkDate)),
        pmName: pm?.name ?? "",
      });
      setProfile(profileValue.profile);
      const auto = canEditValue ? fillFromManpower(saved ?? emptyReport(value, uid, profileValue.template.layout === "qbb"), manpower, uid) : { report: saved, filled: false };
      setReport(auto.filled ? auto.report : saved);
      setAutoFilled(auto.filled);
      setDirty({ profile: false, report: false });
    } catch (error) {
      if (wanted.current === now) setNotice(message(error, "Không tải được báo cáo tháng."), "error");
    }
  }, [projectStore, employees, setNotice]);
  useEffect(() => {
    if (!project || !enabled) return;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- tải dữ liệu theo dự án và tháng đang chọn
    void load(project, month);
  }, [project, month, load, enabled]);

  const isDirty = dirty.profile || dirty.report;
  useEffect(() => {
    if (!isDirty) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [isDirty]);

  // Link xem ảnh (ảnh báo cáo tháng) cho những ảnh chưa có link
  const paths = useMemo(() => [profile?.sitePlan ?? "", profile?.qbb.mainImage ?? "", profile?.qbb.productImage ?? "", ...(report?.qbb.visitPhotos ?? []), ...(report ? [...[...report.trainings, ...report.progress, ...report.plan, ...report.planNext].flatMap((item) => item.photos), ...report.iwp.photos] : [])].filter(Boolean), [profile, report]);
  useEffect(() => {
    const missing = paths.filter((path) => !urls[path]);
    if (!missing.length) return;
    let active = true;
    void api.signedUrls(api.PHOTO_BUCKET, missing).then((found) => { /* ảnh không còn trong kho: không xin lại mãi */ if (active && Object.keys(found).length) setUrls((map) => ({ ...map, ...found })); });
    return () => { active = false; };
  }, [paths, urls]);

  /** Tải lại (sau khi sửa Manpower Chart, Báo cáo thiết bị…); bỏ qua khi đang có phần chưa lưu. */
  const refresh = useCallback(() => { if (project && !isDirty) void load(project, month); }, [project, month, isDirty, load]);
  const leave = async () => !isDirty || await confirmDialog("Báo cáo tháng đang sửa chưa lưu. Bỏ các thay đổi?");
  const pickProject = async (id: string) => { if (id === projectId || !(await leave())) return false; setProjectId(id); try { window.localStorage.setItem(LAST_PROJECT, id); } catch { /* bỏ qua */ } return true; };
  const pickMonth = async (value: string) => { if (!/^\d{4}-\d{2}$/.test(value) || value === month || !(await leave())) return false; setMonth(value); return true; };
  const editProfile = (patch: Partial<MonthlyProfile>) => { setProfile((value) => (value ? { ...value, ...patch } : value)); setDirty((value) => ({ ...value, profile: true })); };
  // Sửa bất kỳ mục nào thì phải xác nhận lại
  const edit = (patch: Partial<MonthlyReport>) => { setReport((value) => (value ? { ...value, confirmed: null, ...patch } : value)); setDirty((value) => ({ ...value, report: true })); };
  /** Tải ảnh lên kho; file PDF (bản vẽ) thì mỗi trang thành một ảnh. max: chỉ lấy bấy nhiêu ảnh đầu. */
  const upload = async (files: File[], max = Infinity) => {
    const out: string[] = [];
    const images: Blob[] = [];
    for (const file of files) {
      if (!api.isPdf(file)) { images.push(file); continue; }
      try { images.push(...await api.pdfPages(file)); } catch (error) { setNotice(message(error, `Không đọc được ${file.name}.`), "error"); }
    }
    if (images.length > max) setNotice(`Có ${images.length} ảnh, chỉ lấy ${max} ảnh đầu.`, "info");
    for (const image of images.slice(0, max)) {
      try { out.push(await api.uploadPhoto(projectId, image)); } catch (error) { setNotice(message(error, "Chưa tải được ảnh."), "error"); }
    }
    return out;
  };

  const start = () => {
    if (!ready) return;
    setReport(fillFromManpower(emptyReport(month, uid, ready?.template.layout === "qbb"), ready.manpower, uid).report);
    setDirty((value) => ({ ...value, report: true }));
  };

  const latest = useRef({ profile, report });
  useEffect(() => { latest.current = { profile, report }; });
  /** Đưa dữ liệu vừa đọc từ Excel vào màn hình (chưa lưu). Trong lúc đọc file mà đổi tháng, đổi dự án thì dừng. */
  const change = (make: (now: { profile: MonthlyProfile; report: MonthlyReport }) => { profile: MonthlyProfile; report: MonthlyReport }) => {
    const now = latest.current;
    if (wanted.current !== key || !ready || !now.profile) throw new Error("Bạn đã chuyển sang tháng khác nên web chưa lấy file. Chọn lại đúng tháng rồi nhập lại.");
    const base = now.report ?? fillFromManpower(emptyReport(month, uid, ready?.template.layout === "qbb"), ready.manpower, uid).report;
    const next = make({ profile: now.profile, report: base });
    if (next.profile !== now.profile) setProfile(next.profile);
    if (next.report !== base) setReport(next.report);
    setDirty((value) => ({ profile: value.profile || next.profile !== now.profile, report: value.report || next.report !== base }));
  };
  const takePart = async (data: PartData) => { const { applyPart } = await import("../../../modules/projects/partExcel"); change((now) => applyPart(data, now, uid)); };
  const takeTraining = (id: string | undefined, training: SetTraining) => change((now) => ({ ...now, report: applyTraining(now.report, id, training, uid) }));

  /** Phần còn trống lấy được từ tháng trước. Không tự lấy: chỉ để hiện nút. */
  const pullable = useMemo(() => {
    if (!ready?.canEdit) return null;
    const { previous, lastChart } = ready;
    const chart = !ready.chart?.areas.length && lastChart?.areas.length ? lastChart : null;
    const parts = [...(chart ? ["Manpower Chart"] : []), ...(previous ? takePrevious(report ?? emptyReport(month, uid, ready?.template.layout === "qbb"), previous, uid).parts : [])];
    return parts.length ? { month: previous?.month ?? lastChart!.month, parts, chart } : null;
  }, [ready, report, month]);
  /** Người dùng bấm lấy dữ liệu tháng trước: điền phần còn trống rồi lưu luôn. */
  const pullPrevious = async () => {
    if (!ready || !project || !profile || !pullable) return;
    if (manpowerDirty) { setNotice("Manpower Chart đang sửa chưa lưu. Lưu lại rồi làm tiếp.", "error"); return; }
    if (!await confirmDialog(`Lấy dữ liệu tháng ${monthLabel(pullable.month)} vào tháng ${monthLabel(month)}? Lấy: ${pullable.parts.join(", ")}, kèm IWP và ghi chú nếu đang trống. Phần đã nhập giữ nguyên.`)) return;
    setBusy("save");
    try {
      const now = report ?? emptyReport(month, uid, ready?.template.layout === "qbb");
      if (dirty.profile) await api.saveProfile(projectId, profile);
      if (pullable.chart && !(await mp.getChart(projectId, month))?.areas.length) await mp.saveChart(projectId, chartFromPrevious(month, pullable.chart, today()));
      if (ready.previous || report) await api.saveReport(projectId, ready.previous ? takePrevious(now, ready.previous, uid).report : now);
      await load(project, month);
      setRevision((value) => value + 1);
      setNotice(`Đã lấy dữ liệu tháng ${monthLabel(pullable.month)}. Sửa chỗ thay đổi rồi bấm Lưu.`, "success");
    } catch (error) { setNotice(message(error, "Chưa lấy được dữ liệu tháng trước."), "error"); } finally { setBusy(""); }
  };

  const persist = async (nextReport: MonthlyReport | null, reportChanged: boolean, done: string) => {
    if (!profile) return;
    setBusy("save");
    try {
      if (dirty.profile) await api.saveProfile(projectId, profile);
      if (reportChanged && nextReport) {
        await api.saveReport(projectId, nextReport);
      }
      setReport(nextReport);
      setDirty({ profile: false, report: false });
      if (reportChanged) setAutoFilled(false);
      setLoaded((value) => (value ? { ...value, profileSaved: true, saved: value.saved || Boolean(nextReport) } : value));
      setNotice(done, "success");
    } catch (error) { setNotice(message(error, "Chưa lưu được."), "error"); } finally { setBusy(""); }
  };
  const save = () => persist(report, dirty.report || autoFilled, "Đã lưu báo cáo tháng.");
  const confirm = (by: string) => report ? persist({ ...report, confirmed: { by, at: new Date().toISOString() } }, true, "Đã xác nhận báo cáo tháng.") : Promise.resolve();
  const unconfirm = () => report ? persist({ ...report, confirmed: null }, true, "Đã bỏ xác nhận; sửa xong xác nhận lại.") : Promise.resolve();

  /** Dữ liệu tháng đang mở, cùng dạng với bộ file trong folder. */
  const setNow = (): SetData => {
    if (!ready || !profile) throw new Error("Chưa tải xong báo cáo tháng.");
    if (!canEdit) throw new Error("Bạn chỉ có quyền xem báo cáo của dự án này.");
    if (manpowerDirty) throw new Error("Manpower Chart đang sửa chưa lưu. Lưu lại rồi làm tiếp.");
    return setFrom(report ?? emptyReport(month, uid, ready?.template.layout === "qbb"), ready.manpower);
  };
  /** Phiếu Tool check cùng ngày, không có thì cùng tháng (mỗi tháng một phiếu). */
  const checkOf = (date: string): ToolCheck | null => ready?.toolChecks.find((check) => check.date === date) ?? ready?.toolChecks.find((check) => check.date.slice(0, 7) === date.slice(0, 7)) ?? null;
  /** Đưa chỗ sửa trong folder vào tháng đang mở và lưu (kèm phần đang sửa trên web); chỉ ghi dữ liệu của tháng này. false: không có gì để lưu. */
  const takeSet = async (take: SetTake): Promise<boolean> => {
    setNow();
    if (!project || !ready || !profile) return false;
    const { sections, checks, trainings, inspection } = take;
    const pendingWeb = Boolean(report) && (isDirty || autoFilled);
    if (!sections.length && !checks.length && !trainings.length && !inspection && !pendingWeb) return false;
    setBusy("save");
    try {
      // Tải hết ảnh mới lên kho trước, lỗi thì dừng khi chưa lưu gì
      const uploaded = async <T,>(value: T, send: (photo: ImportedPhoto) => Promise<string>): Promise<T> => {
        const tokens = new Set<string>();
        mapPhotos(value, (token) => { if (token.startsWith("new:")) tokens.add(token); return token; });
        const paths = new Map<string, string>();
        for (const token of tokens) { const photo = take.images.get(token); if (photo) paths.set(token, await send(photo)); }
        return mapPhotos(value, (token) => (token.startsWith("new:") ? paths.get(token) ?? "" : token));
      };
      const blob = (photo: ImportedPhoto) => new Blob([photo.buffer], { type: `image/${photo.extension === "jpg" ? "jpeg" : photo.extension}` });
      const own = (photo: ImportedPhoto) => api.uploadPhoto(projectId, blob(photo));
      const data = await uploaded(take.data, own), lessons = await uploaded(trainings, own);
      const phieu = await uploaded(checks, (photo) => api.uploadToolPhoto(projectId, photo));

      // Phần này có quyền riêng: không được phép thì dừng khi chưa lưu gì khác
      if (inspection) await saveFromFile(projectId, ready.inspections[0] ?? null, inspection, (value, id) => uploaded(value, (photo) => uploadSitePhoto(id, blob(photo))));
      if (dirty.profile) await api.saveProfile(projectId, profile);
      if (sections.length || lessons.length || pendingWeb) {
        const chart = ready.chart ?? { month, issuedOn: today(), rev: "00", areas: [] };
        const now = { report: report ?? emptyReport(month, uid, ready?.template.layout === "qbb"), chart, shown: ready.manpower ?? chart };
        const next = sections.length ? applySet(data, sections, now, uid) : now;
        if (sections.includes("people")) await mp.saveChart(projectId, next.chart);
        await api.saveReport(projectId, lessons.reduce((value, item) => applyTraining(value, item.id, item.training, uid), next.report));
      }
      for (const check of phieu) {
        const old = checkOf(check.date);
        await api.saveToolCheck(projectId, old?.id ?? null, { date: check.date, checkedBy: check.checkedBy, rows: applyCheck(old, check) });
      }
      await load(project, month);
      setRevision((value) => value + 1);
    } finally { setBusy(""); }
    return true;
  };
  /** Ảnh báo cáo tháng để chèn vào file Excel. */
  const loadPhotos = async (list: readonly string[]) => toBuffers(await api.loadImages(list.map((path) => ({ bucket: api.PHOTO_BUCKET, path })), 1200, (done, total) => setBusy(`Đang tải ảnh ${done}/${total}…`)).finally(() => setBusy("")));
  /** Link xem ảnh Tool check (popup so sánh). */
  const toolUrls = (list: readonly string[]) => api.signedUrls(api.TOOL_BUCKET, list);

  const siteUrls = (list: readonly string[]) => photoUrls(list);
  /** Vì sao không đưa được phiếu BGĐ từ file lên web; null = được (còn quyền sửa phiếu có sẵn thì máy chủ kiểm tra lúc lưu). */
  const inspectionBlock = async (): Promise<string | null> => {
    const old = ready?.inspections[0];
    if (old) return old.status === "closed" ? "báo cáo công trình tháng này trên web đã đóng nên không sửa theo file. Mở lại phiếu ở tab Báo cáo công trình nếu cần." : null;
    const mine = (await inspectionProjects().catch(() => [])).find((item) => item.projectId === projectId);
    return mine?.canCreate ? null : "tài khoản của bạn không được lập báo cáo công trình cho dự án này nên web không lấy file này. Nhờ trưởng dự án hoặc Sếp cập nhật.";
  };

  /** Phiếu BGĐ đưa vào file: phiếu nháp cũng lấy, miễn đã có lỗi. */
  const shownInspections = (ready?.inspections ?? []).filter((item) => item.items.length > 0 || item.status !== "draft");

  /** Ảnh sơ đồ tổ chức đã lưu của dự án; null: chưa có hoặc không vẽ được. */
  const drawOrgChart = async (): Promise<DeckImage | null> => {
    if (!ready?.orgChart) return null;
    setBusy("Đang vẽ sơ đồ tổ chức…");
    try {
      const signature = ready.orgChart.header.stamped && ready.orgChart.header.signerName ? await signatureOf(ready.orgChart.header.signerName) : null;
      return await api.pdfToImage(await orgChartPdfBytes(ready.orgChart, signature));
    } catch { setNotice("Không vẽ được sơ đồ tổ chức; file vẫn xuất, trang sơ đồ để trống.", "info"); return null; }
  };

  /** Dựng file PowerPoint. blank: file mẫu trống (không lấy dữ liệu, ảnh của dự án). */
  const makeDeck = async (blank = false): Promise<OutFile> => {
    if (!project || !ready || (!blank && (!profile || !report))) throw new Error("Chưa tải xong báo cáo tháng.");
    const { buildMonthlyDeck, monthlyDeckFileName, toolPhotoItems } = await import("../../../modules/projects/monthlyDeck");
    const [left, right] = await Promise.all([api.publicImage("/org-chart/taikisha.png"), api.publicImage("/org-chart/bsi.png")]);
    const name = `${monthlyDeckFileName(month, project.code, project.name)}.pptx`;
    const base = { code: project.code, name: project.name, customerName: project.customerName, pmName: ready.pmName, ...projectPeriod(project) };
    const { template } = ready;
    if (template.layout === "qbb") {
      const { buildQbbDeck } = await import("../../../modules/projects/qbbDeck");
      const common = { template, project, logos: { left, right } };
      if (blank) return { name, type: PPTX, bytes: await buildQbbDeck({ ...common, profile: emptyProfile(project), report: emptyReport(month, uid, ready?.template.layout === "qbb"), chartNext: null, orgChart: null, toolChecks: [], images: new Map() }) };
      const wantedPaths = [profile!.qbb.mainImage, profile!.qbb.productImage, ...report!.qbb.visitPhotos, ...[...report!.planNext, ...report!.trainings].flatMap((item) => item.photos)].filter((path): path is string => Boolean(path));
      const images = await api.loadImages(wantedPaths.map((path) => ({ bucket: api.PHOTO_BUCKET, path })), 1400, (done, total) => setBusy(`Đang tải ảnh ${done}/${total}…`));
      const small = ready.toolChecks.filter((check) => check.date.slice(0, 7) === month).flatMap((check) => check.rows.flatMap((row) => row.items.flatMap((key) => row.photos[key] ?? [])));
      for (const [path, image] of await api.loadImages(small.map((path) => ({ bucket: api.TOOL_BUCKET, path })), 480, (done, total) => setBusy(`Đang tải ảnh đo thiết bị ${done}/${total}…`))) images.set(path, image);
      const orgChart = await drawOrgChart();
      setBusy("Đang tạo file PowerPoint…");
      return { name, type: PPTX, bytes: await buildQbbDeck({ ...common, profile: profile!, report: report!, chartNext: ready.manpowerNext, orgChart, toolChecks: ready.toolChecks, images }) };
    }
    if (blank) {
      return { name, type: PPTX, bytes: await buildMonthlyDeck({ template, project: base, profile: emptyProfile(project), report: emptyReport(month, uid, ready?.template.layout === "qbb"), manpower: null, orgChart: null, toolChecks: [], inspections: [], images: new Map(), logos: { left, right }, today: today() }) };
    }
    const toolPaths = toolPhotoItems(ready.toolChecks, month).map((item) => item.path);
    const inspectionPaths = shownInspections.flatMap((item) => item.items.flatMap((row) => [row.beforePhoto, row.afterPhoto])).filter((path): path is string => Boolean(path));
    const items = [
      ...paths.map((path) => ({ bucket: api.PHOTO_BUCKET, path })),
      ...inspectionPaths.map((path) => ({ bucket: api.INSPECTION_BUCKET, path })),
    ];
    const images = await api.loadImages(items, 1400, (done, total) => setBusy(`Đang tải ảnh ${done}/${total}…`));
    // Ảnh đo thiết bị nằm trong ô nhỏ của bảng ảnh IV.4: thu nhỏ hơn cho file nhẹ
    const toolImages = await api.loadImages(toolPaths.map((path) => ({ bucket: api.TOOL_BUCKET, path })), 600, (done, total) => setBusy(`Đang tải ảnh đo thiết bị ${done}/${total}…`));
    for (const [path, image] of toolImages) images.set(path, image);
    // Ảnh lỗi công trường: vẽ lại các nét khoanh của người kiểm tra
    for (const row of shownInspections.flatMap((item) => item.items)) {
      for (const [path, marks] of [[row.beforePhoto, row.beforeMarks], [row.afterPhoto, row.afterMarks]] as const) {
        if (!path || !marks.length) continue;
        try {
          const burned = await burnMarks(await photoBytes(path), marks);
          images.set(path, await api.imageFromBlob(new Blob([burned.bytes as BlobPart], { type: "image/jpeg" })));
        } catch { /* không vẽ được: giữ ảnh gốc */ }
      }
    }
    const orgChart = await drawOrgChart();
    setBusy("Đang tạo file PowerPoint…");
    const bytes = await buildMonthlyDeck({
      template, project: base, profile: profile!, report: report!, manpower: ready.manpower ? { chart: ready.manpower, actual: ready.actual } : null,
      manpowerNext: ready.manpowerNext ? { chart: ready.manpowerNext, actual: {} } : null, manpowerSetup: ready.manpowerSetup, orgChart,
      toolChecks: ready.toolChecks, inspections: shownInspections, images, logos: { left, right }, today: today(),
    });
    return { name, type: PPTX, bytes };
  };

  /** Báo cáo huấn luyện BC-04-F07; item = null: file mẫu trống. Ngày sinh lấy từ hồ sơ nhân sự lúc xuất, theo quyền người xuất. */
  const makeTraining = async (item: Training | null): Promise<OutFile & Pick<MonthFile, "photos">> => {
    if (!project) throw new Error("Chưa chọn dự án.");
    const { buildTrainingWorkbook, TRAINING_TEMPLATE } = await import("../../../modules/projects/trainingWorkbook");
    const response = await fetch(TRAINING_TEMPLATE, { cache: "no-cache" });
    if (!response.ok) throw new Error("Thiếu file mẫu BC-04-F07 trên máy chủ.");
    const photos = await toBuffers(await api.loadImages((item?.photos ?? []).map((path) => ({ bucket: api.PHOTO_BUCKET, path })), 1200, (done, total) => setBusy(`Đang tải ảnh huấn luyện ${done}/${total}…`)));
    const people = item ? await Promise.all(item.people.map(async (person) => {
      if (person.dob || !person.employeeId || !employees?.get) return person;
      const found = await employees.get(person.employeeId).catch(() => null);
      return { ...person, dob: found?.dob ?? "" };
    })) : [];
    const bytes = await buildTrainingWorkbook(await response.arrayBuffer(), { project: { code: project.code, name: project.name }, training: item ? { ...item, people } : null, photos });
    return { name: monthFileName(item?.date.slice(0, 7) || month, project.code, item ? `BC-04-F07 Báo cáo huấn luyện ${item.date.split("-").reverse().join("-")}` : "BC-04-F07 Báo cáo huấn luyện", "xlsx"), type: XLSX, bytes, photos };
  };

  /** Mọi file của folder báo cáo tháng: PowerPoint và từng file Excel phụ lục. Phần chưa có dữ liệu (hoặc blank) là biểu mẫu trống. */
  const monthFiles = async (blank: boolean): Promise<MonthFile[]> => {
    if (!project || !ready) throw new Error("Chưa tải xong báo cáo tháng.");
    setBusy("Đang chuẩn bị…");
    try {
      const own = { code: project.code, name: project.name };
      const file = (kind: SetKind, value: string, label: string, bytes: Uint8Array): MonthFile => ({ kind, name: monthFileName(value, project.code, label, "xlsx"), type: XLSX, bytes });
      const [{ buildManpowerWorkbook }, folder, { buildToolCheckWorkbook }, { buildInspectionWorkbook }] = await Promise.all([
        import("../../../modules/projects/manpowerWorkbook"), import("../../../modules/projects/monthlyFolderWorkbooks"),
        import("../../../modules/projects/toolCheck"), import("../../../modules/inspections/export"),
      ]);
      const data = blank || !report ? emptyReport(month, uid, ready?.template.layout === "qbb") : report;
      const out: MonthFile[] = [{ ...await makeDeck(blank || !report), kind: "deck" }];

      setBusy("Đang tạo Manpower Chart…");
      const setup: ManpowerSetup = ready.manpowerSetup ?? { mainContractor: project.customerName, projectTitle: project.name, workItem: "", subcontractor: DEFAULT_SUBCONTRACTOR, areas: [] };
      for (const [value, chart, actual] of [[month, ready.manpower, ready.actual], [N, ready.manpowerNext, {}]] as const) {
        const empty: ManpowerChart = { month: value, issuedOn: today(), rev: "00", areas: [1, 2, 3].map((no) => ({ ...newArea(`a${no}`), tasks: [{ id: `t${no}`, name: "", from: null, to: null }] })) };
        const has = !blank && chart?.areas.length ? chart : null;
        out.push(file(value === month ? "manpower" : "manpowerNext", value, "Manpower Chart", await buildManpowerWorkbook({ setup, chart: has ?? empty, actual: has ? actual : {} })));
      }
      out.push(file("equipment", month, "Xe nâng, giàn giáo (Scissorlift Scaffolding)", await folder.buildEquipmentWorkbook(data)));
      out.push(file("battery", month, "Tỷ lệ thiết bị cầm tay pin", await folder.buildBatteryWorkbook(data, { name: project.name, pmName: ready.pmName }, today())));

      const checks = blank ? [] : ready.toolChecks.filter((check) => check.date.slice(0, 7) === month && check.rows.length);
      const blankCheck: ToolCheck = { id: "", date: "", checkedBy: "", updatedAt: "", rows: Array.from({ length: 10 }, () => ({ serial: "", subcon: "TNM", typeName: "", items: [...ITEM_KEYS], photos: {}, result: "OK" as const, note: "" })) };
      for (const check of checks.length ? checks : [blankCheck]) {
        const wanted = check.rows.flatMap((row) => row.items.flatMap((key) => row.photos[key] ? [{ bucket: api.TOOL_BUCKET, path: row.photos[key]! }] : []));
        const images = await toBuffers(await api.loadImages(wanted, 1000, (done, total) => setBusy(`Đang tải ảnh Tool check ${done}/${total}…`)));
        out.push({ ...file("tools", check.date.slice(0, 7) || month, `Tool check${check.date ? ` ${check.date.split("-").reverse().join("-")}` : ""}`, await buildToolCheckWorkbook(check, own, images)), photos: images, ...(check.date ? { check } : {}) });
      }

      const trainings = blank ? [] : data.trainings;
      for (const item of trainings.length ? trainings : [null]) out.push({ ...await makeTraining(item), kind: "training", ...(item ? { training: item } : {}) });

      const [leftLogo, certLogo] = await Promise.all([logoImage("/org-chart/taikisha.png").catch(() => undefined), logoImage("/report-logos/iso-certified.png").catch(() => undefined)]);
      const blankInspection = emptyInspection(project.id);
      const inspections = blank ? [] : shownInspections;
      for (const inspection of inspections.length ? inspections : [blankInspection]) {
        setBusy("Đang tạo báo cáo Ban Giám Đốc kiểm tra…");
        const photos: Record<string, { before?: Awaited<ReturnType<typeof burnMarks>>; after?: Awaited<ReturnType<typeof burnMarks>> }> = {};
        for (const item of inspection.items) {
          photos[item.id] = {
            ...(item.beforePhoto ? { before: await burnMarks(await photoBytes(item.beforePhoto), item.beforeMarks) } : {}),
            ...(item.afterPhoto ? { after: await burnMarks(await photoBytes(item.afterPhoto), item.afterMarks) } : {}),
          };
        }
        // Ảnh đã vẽ nét khoanh, đúng như ảnh nằm trong file
        const images = new Map<string, LoadedImage>();
        for (const item of inspection.items) for (const [path, image] of [[item.beforePhoto, photos[item.id]?.before], [item.afterPhoto, photos[item.id]?.after]] as const) if (path && image) images.set(path, { buffer: image.bytes.slice().buffer as ArrayBuffer, width: image.width, height: image.height });
        out.push({ ...file("inspection", inspection.checkDate.slice(0, 7) || month, `Báo cáo Ban Giám Đốc kiểm tra công trình${inspection.checkDate ? ` ${inspection.checkDate.split("-").reverse().join("-")}` : ""}`,
          await buildInspectionWorkbook({ inspection, project: own, photos, leftLogo, certLogo: inspection.showCertLogo ? certLogo : undefined })), photos: images, ...(inspection.id ? { inspection } : {}) });
      }
      return uniqueNames(out);
    } finally { setBusy(""); }
  };

  const download = async (make: () => Promise<OutFile>, failed: string) => {
    setBusy("Đang chuẩn bị…");
    try { const file = await make(); downloadBytes(file.bytes, file.name, file.type); } catch (error) { setNotice(message(error, failed), "error"); } finally { setBusy(""); }
  };
  const exportDeck = async () => {
    if (warnings.length && !await confirmDialog(`File sẽ còn thiếu:\n• ${warnings.join("\n• ")}\n\nVẫn xuất PowerPoint?`)) return;
    await download(() => makeDeck(), "Chưa xuất được PowerPoint.");
  };
  /** File Excel của một tab, kèm dữ liệu đang có, để sửa rồi nhập lại. */
  const exportPart = (part: ExcelPart, label: string) => download(async () => {
    if (!project || !ready || !profile) throw new Error("Chưa tải xong báo cáo tháng.");
    const now = report ?? emptyReport(month, uid, ready?.template.layout === "qbb");
    const make = async () => {
      if (part === "equipment") return (await import("../../../modules/projects/monthlyFolderWorkbooks")).buildEquipmentWorkbook(now);
      const { buildPartWorkbook } = await import("../../../modules/projects/partExcel");
      const tools = [...new Map((["new", "old"] as const).flatMap((group) => toolSplit[group].map(({ row }) => [toolKey(row.serial), { serial: row.serial, group }] as const))).values()].filter((item) => item.serial.trim());
      return buildPartWorkbook(part, { profile, report: now, staffMonths: staffMonths(profile.qbb.staff, project, N), tools, qbb: ready.template.layout === "qbb" });
    };
    return { name: monthFileName(month, project.code, label, "xlsx"), type: XLSX, bytes: await make() };
  }, "Chưa tạo được file Excel.");
  const exportBlankInspection = () => download(async () => {
    if (!project) throw new Error("Chưa chọn dự án.");
    const [{ buildInspectionWorkbook }, leftLogo, certLogo] = await Promise.all([import("../../../modules/inspections/export"), logoImage("/org-chart/taikisha.png").catch(() => undefined), logoImage("/report-logos/iso-certified.png").catch(() => undefined)]);
    return { name: monthFileName(month, project.code, "Báo cáo Ban Giám Đốc kiểm tra công trình (mẫu trống)", "xlsx"), type: XLSX, bytes: await buildInspectionWorkbook({ inspection: emptyInspection(project.id), project: { code: project.code, name: project.name }, photos: {}, leftLogo, certLogo }) };
  }, "Chưa tạo được file Excel.");
  const exportTraining = (item: Training | null) => download(() => makeTraining(item), "Chưa xuất được Báo cáo huấn luyện.");
  /** Thành viên đang ở dự án (để thêm nhanh vào danh sách huấn luyện). */
  const members = () => projectStore.listMembers(projectId).then((list) => [...new Map(list.filter((item) => !item.leftOn || item.leftOn >= today()).map((item) => [item.employeeId, item])).values()]);

  const monthChecks = ready ? ready.toolChecks.filter((check) => check.date.slice(0, 7) === month) : [];
  const freshTools = ready ? newToolsIn(ready.toolChecks, month) : [];
  const toolSplit = splitTools(ready?.toolChecks ?? [], month, report?.qbb.toolGroup ?? {});
  const parts = partsDone(report, profile, Boolean(ready?.profileSaved));
  const done: Record<Part, boolean> | null = ready ? {
    site: shownInspections.length > 0, tools: monthChecks.length > 0, manpower: Boolean(ready.manpower?.areas.length),
    ...parts, monthly: Boolean(report?.confirmed) && !isDirty,
  } : null;
  // Màu tab: phần đã lưu dữ liệu thì xanh; bảng tổng hợp vẫn dùng "done" để báo còn thiếu.
  const saved: Record<Part, boolean> | null = ready && done ? {
    ...done,
    profile: ready.profileSaved,
  } : null;
  // Tab vàng: phần đã có dữ liệu nhưng còn trường trống (chỉ nhắc, vẫn lưu và xuất được).
  const areas = ready?.manpower?.areas ?? [], issues = shownInspections.flatMap((item) => item.items), tools = monthChecks.flatMap((check) => check.rows);
  const count = (n: number, text: string) => (n ? [`${n} ${text}`] : []);
  const missing: Record<Part, string[]> = {
    ...partsMissing(report, profile), monthly: [],
    site: [...count(issues.filter((item) => !item.beforePhoto).length, "lỗi chưa có ảnh trước"), ...count(issues.filter((item) => !item.afterPhoto).length, "lỗi chưa có ảnh sau khi sửa")],
    tools: count(tools.filter((row) => !Object.keys(row.photos).length).length, "thiết bị chưa có ảnh"),
    manpower: [
      ...count(areas.filter((area) => !area.count && !Object.values(area.days).some((n) => n > 0)).length, "khu vực chưa có số người"),
      ...count(areas.filter((area) => !area.tasks.some((task) => task.name.trim())).length, "khu vực chưa có công việc"),
    ],
  };
  const unconfirmed = unconfirmedNew(ready?.toolChecks ?? [], month, report?.qbb.toolGroup ?? {});
  const warnings = !report || !profile || !canEdit ? [] : ready?.template.layout === "qbb" ? qbbWarnings(report, profile, { orgChart: Boolean(ready.orgChart), tools: tools.length, unconfirmed: unconfirmed.length }) : reportWarnings(report, profile);

  return {
    projects, project, projectId, month, mNo: monthNo(month), ready, canEdit, profile, report, isDirty, busy, urls, N, nNo: monthNo(N),
    monthChecks, shownInspections, freshTools, toolSplit, unconfirmed, done, saved, missing, autoFilled, pullable, pullPrevious, warnings, revision, setManpowerDirty, setNow, checkOf, takeSet, loadPhotos, toolUrls, siteUrls, inspectionBlock,
    pickProject, pickMonth, editProfile, edit, upload, start, save, confirm, unconfirm, exportDeck, exportTraining, exportPart, exportBlankInspection, takePart, takeTraining, setNotice, monthFiles, members, refresh,
  };
}
export type MonthlyState = ReturnType<typeof useMonthlyReport>;
