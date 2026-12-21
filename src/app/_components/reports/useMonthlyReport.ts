"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { applyDetails, type ManpowerDetail } from "../../../modules/projects/manpowerDetail";
import type { ManpowerChart, ManpowerSetup } from "../../../modules/projects/manpowerChart";
import {
  emptyReport, fillFromManpower, monthNo, projectPeriod, newToolsIn, partsDone, previousMonth, reportFromPrevious, reportWarnings,
  type InputPart, type MonthlyProfile, type MonthlyReport,
} from "../../../modules/projects/monthlyReport";
import type { Inspection } from "../../../modules/inspections/types";
import type { OrgChart } from "../../../modules/projects/orgChart";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import { type ToolCheck } from "../../../modules/projects/toolCheck";
import { orgChartPdfBytes, signatureOf } from "../projects/OrgChartTab";
import type { EmployeeSource } from "../projects/projectShared";
import { downloadBytes } from "../purchases/FormExport";
import type { Notify } from "../Toast";
import { listInspections, photoBytes } from "./inspectionApi";
import { burnMarks } from "./PhotoMarker";
import * as mp from "./manpowerApi";
import * as api from "./monthlyReportApi";
import { confirmDialog } from "../dialogs";

const PPTX = "application/vnd.openxmlformats-officedocument.presentationml.presentation";
const LAST_PROJECT = "tnm:monthly-report-project";
export const uid = () => crypto.randomUUID();
export const today = () => new Date().toLocaleDateString("sv-SE", { timeZone: "Asia/Ho_Chi_Minh" });
export const monthLabel = (month: string) => `${month.slice(5, 7)}/${month.slice(0, 4)}`;
const message = (error: unknown, fallback: string) => (error instanceof Error && error.message ? error.message : fallback);

export type Loaded = {
  key: string; canEdit: boolean; profileSaved: boolean; saved: boolean; previous: MonthlyReport | null;
  manpower: ManpowerChart | null; manpowerPrev: ManpowerChart | null; actual: Record<number, number>;
  orgChart: OrgChart | null; toolChecks: ToolCheck[]; inspections: Inspection[]; inspectionMonths: string[]; pmName: string;
};

/** Các mục của trang Báo cáo hằng tháng có trạng thái "đã có" theo dự án + tháng đang chọn. */
export type Part = "site" | "tools" | "manpower" | InputPart | "monthly";

/**
 * Dữ liệu Báo cáo họp tháng của một dự án + tháng, dùng chung cho mọi tab (Thông tin dự án, Xe nâng, Thiết bị pin, Huấn luyện,
 * Tiến độ, Kế hoạch, Báo cáo tháng) để chuyển tab không mất phần đang sửa.
 * Tháng báo cáo M: Manpower, xe nâng, kế hoạch, IWP của tháng M; tiến độ, đo thiết bị, BGĐ kiểm tra, huấn luyện của tháng M-1.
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
  const [urls, setUrls] = useState<Record<string, string>>({});
  const wanted = useRef("");
  const project = projects?.find((item) => item.id === projectId);
  const key = `${projectId}|${month}`;
  const ready = loaded?.key === key ? loaded : null;
  const canEdit = Boolean(ready?.canEdit);
  const P = previousMonth(month);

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
    const prev = previousMonth(value);
    try {
      const manpowerOf = async (m: string, setup: ManpowerSetup | null, details: ManpowerDetail[]) => {
        const chart = await mp.getChart(target.id, m);
        return chart && setup ? applyDetails(chart, setup, details) : chart;
      };
      const [setup, details] = await Promise.all([mp.getSetup(target.id), mp.getDetails(target.id)]);
      const [canEditValue, profileValue, saved, previous, manpower, manpowerPrev, actual, orgChart, checks, inspections, pm] = await Promise.all([
        api.canEdit(target.id), api.getProfile(target.id, target), api.getReport(target.id, value), api.previousReport(target.id, value),
        manpowerOf(value, setup, details), manpowerOf(prev, setup, details), mp.actualByDay(target.id, value),
        projectStore.getOrgChart(target.id).catch(() => null), api.toolChecks(target.id).catch(() => [] as ToolCheck[]),
        listInspections(target.id).catch(() => [] as Inspection[]),
        target.pmEmployeeId && employees?.get ? employees.get(target.pmEmployeeId).catch(() => null) : Promise.resolve(null),
      ]);
      if (wanted.current !== now) return;
      setLoaded({
        key: now, canEdit: canEditValue, profileSaved: profileValue.saved, saved: Boolean(saved), previous, manpower, manpowerPrev, actual, orgChart,
        toolChecks: checks, inspections: inspections.filter((item) => item.status !== "draft" && (item.checkDate.slice(0, 7) === prev || item.checkDate.slice(0, 7) === month)).sort((a, b) => a.checkDate.localeCompare(b.checkDate)),
        inspectionMonths: inspections.map((item) => item.checkDate.slice(0, 7)),
        pmName: pm?.name ?? "",
      });
      setProfile(profileValue.profile);
      const base = saved ?? (previous ? reportFromPrevious(value, previous, uid) : emptyReport(value, uid));
      const auto = canEditValue ? fillFromManpower(base, manpowerPrev, manpower, uid) : { report: base, filled: false };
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
  const paths = useMemo(() => [profile?.sitePlan ?? "", ...(report ? [...report.trainings, ...report.progress, ...report.plan].flatMap((item) => item.photos) : [])].filter(Boolean), [profile, report]);
  useEffect(() => {
    const missing = paths.filter((path) => !urls[path]);
    if (!missing.length) return;
    let active = true;
    void api.signedUrls(api.PHOTO_BUCKET, missing).then((found) => { if (active) setUrls((map) => ({ ...map, ...found })); });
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
  const upload = async (files: File[]) => {
    const out: string[] = [];
    for (const file of files) {
      try { out.push(await api.uploadPhoto(projectId, file)); } catch (error) { setNotice(message(error, "Chưa tải được ảnh."), "error"); }
    }
    return out;
  };

  const start = (copy: boolean) => {
    if (!ready) return;
    const base = copy && ready.previous ? reportFromPrevious(month, ready.previous, uid) : emptyReport(month, uid);
    setReport(fillFromManpower({ ...base, plan: [], progress: [] }, ready.manpowerPrev, ready.manpower, uid).report);
    setDirty((value) => ({ ...value, report: true }));
  };

  const persist = async (nextReport: MonthlyReport | null, reportChanged: boolean, done: string) => {
    if (!profile) return;
    setBusy("save");
    try {
      if (dirty.profile) await api.saveProfile(projectId, profile);
      if (reportChanged && nextReport) await api.saveReport(projectId, nextReport);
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

  const exportDeck = async () => {
    if (!ready || !profile || !report || !project) return;
    setBusy("Đang chuẩn bị…");
    try {
      const { buildMonthlyDeck, monthlyDeckFileName, toolPhotoItems } = await import("../../../modules/projects/monthlyDeck");
      const toolPaths = toolPhotoItems(ready.toolChecks, month).map((item) => item.path);
      const inspectionPaths = ready.inspections.flatMap((item) => item.items.flatMap((row) => [row.beforePhoto, row.afterPhoto])).filter((path): path is string => Boolean(path));
      const items = [
        ...paths.map((path) => ({ bucket: api.PHOTO_BUCKET, path })),
        ...inspectionPaths.map((path) => ({ bucket: api.INSPECTION_BUCKET, path })),
      ];
      const images = await api.loadImages(items, 1400, (done, total) => setBusy(`Đang tải ảnh ${done}/${total}…`));
      // Ảnh đo thiết bị nằm trong ô nhỏ của bảng ảnh IV.4: thu nhỏ hơn cho file nhẹ
      const toolImages = await api.loadImages(toolPaths.map((path) => ({ bucket: api.TOOL_BUCKET, path })), 600, (done, total) => setBusy(`Đang tải ảnh đo thiết bị ${done}/${total}…`));
      for (const [path, image] of toolImages) images.set(path, image);
      // Ảnh lỗi công trường: vẽ lại các nét khoanh của người kiểm tra
      for (const row of ready.inspections.flatMap((item) => item.items)) {
        for (const [path, marks] of [[row.beforePhoto, row.beforeMarks], [row.afterPhoto, row.afterMarks]] as const) {
          if (!path || !marks.length) continue;
          try {
            const burned = await burnMarks(await photoBytes(path), marks);
            images.set(path, await api.imageFromBlob(new Blob([burned.bytes as BlobPart], { type: "image/jpeg" })));
          } catch { /* không vẽ được: giữ ảnh gốc */ }
        }
      }
      setBusy("Đang vẽ sơ đồ tổ chức…");
      let orgChart = null;
      if (ready.orgChart) {
        try {
          const signature = ready.orgChart.header.stamped && ready.orgChart.header.signerName ? await signatureOf(ready.orgChart.header.signerName) : null;
          orgChart = await api.pdfToImage(await orgChartPdfBytes(ready.orgChart, signature));
        } catch { setNotice("Không vẽ được sơ đồ tổ chức; file vẫn xuất, trang sơ đồ để trống.", "info"); }
      }
      const [left, right] = await Promise.all([api.publicImage("/org-chart/taikisha.png"), api.publicImage("/org-chart/bsi.png")]);
      setBusy("Đang tạo file PowerPoint…");
      const bytes = await buildMonthlyDeck({
        project: { code: project.code, name: project.name, customerName: project.customerName, pmName: ready.pmName, ...projectPeriod(project) },
        profile, report, manpower: ready.manpower ? { chart: ready.manpower, actual: ready.actual } : null, orgChart,
        toolChecks: ready.toolChecks, inspections: ready.inspections, images, logos: { left, right }, today: today(),
      });
      downloadBytes(bytes, `${monthlyDeckFileName(month, project.code, project.name)}.pptx`, PPTX);
    } catch (error) { setNotice(message(error, "Chưa xuất được PowerPoint."), "error"); } finally { setBusy(""); }
  };

  const prevChecks = ready ? ready.toolChecks.filter((check) => check.date.slice(0, 7) === P || check.date.slice(0, 7) === month) : [];
  const freshTools = ready ? [...new Set([...newToolsIn(ready.toolChecks, P), ...newToolsIn(ready.toolChecks, month)])] : [];
  const parts = partsDone(report, profile, Boolean(ready?.profileSaved));
  const done: Record<Part, boolean> | null = ready ? {
    site: ready.inspections.length > 0, tools: prevChecks.length > 0, manpower: Boolean(ready.manpower?.areas.length),
    ...parts, monthly: Boolean(report?.confirmed) && !isDirty,
  } : null;
  // Màu tab: phần đã lưu dữ liệu (tháng báo cáo hoặc tháng trước) thì xanh; bảng tổng hợp vẫn dùng "done" để báo còn thiếu.
  const saved: Record<Part, boolean> | null = ready && done ? {
    ...done,
    profile: ready.profileSaved,
    site: ready.inspectionMonths.some((value) => value === month || value === P),
    tools: ready.toolChecks.some((check) => [month, P].includes(check.date.slice(0, 7))),
  } : null;
  const warnings = report && profile && canEdit ? reportWarnings(report, profile) : [];

  return {
    projects, project, projectId, month, P, mNo: monthNo(month), pNo: monthNo(P), ready, canEdit, profile, report, isDirty, busy, urls,
    prevChecks, freshTools, done, saved, autoFilled, warnings,
    pickProject, pickMonth, editProfile, edit, upload, start, save, confirm, unconfirm, exportDeck, refresh,
  };
}
export type MonthlyState = ReturnType<typeof useMonthlyReport>;
