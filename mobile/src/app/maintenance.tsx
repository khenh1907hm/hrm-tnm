import AsyncStorage from "@react-native-async-storage/async-storage";
import { CameraView, useCameraPermissions } from "expo-camera";
import { Image } from "expo-image";
import * as ImagePicker from "expo-image-picker";
import { router } from "expo-router";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppIcon, Glyph } from "@/components/AppIcon";
import { GradientButton, SecondaryButton } from "@/components/GradientButton";
import { LogoLoader } from "@/components/LogoLoader";
import { MaintenanceAttachments } from "@/components/MaintenanceAttachments";
import { MaintenanceSummary, SUMMARY_WIDTH } from "@/components/MaintenanceSummary";
import { PickerSheet, type PickerItem } from "@/components/PickerSheet";
import { Card, FadeSlide, Screen, SectionTitle } from "@/components/Screen";
import { useToast } from "@/components/Toast";
import { addDays, dmy, todayISO } from "@/lib/dates";
import { errorText } from "@/lib/errors";
import { MODAL_ORIENTATIONS } from "@/lib/layout";
import { colors, fonts, radius, space, text } from "@/lib/theme";
import { MAINTENANCE_TOOL_PATH, openWebTool } from "@/lib/webTool";
import {
  addMember, canExportWord, canManage, createReport, deleteReport, exportWord, getReport, inputOf, listMembers, listReports, maintenanceProjects, memberCandidates,
  photoUrls, readDraft, removeDropped, removeMember, uploadPending, watchReports, withUploads, writeDraft, writeReport,
  type AppPhoto, type AppPhotoGroup, type AppReport, type Member, type SaveInput,
} from "@/lib/maintenance/api";
import {
  addPair, defaultPhotoGroups, firstEmptySlot, mergeEdits, newId, pairCount, putSlot, removePair, sameData, SIDES, suggestDescription, takenPhotos,
  type Checklist, type ChecklistGroup, type ChecklistRow, type MaintenanceProject,
} from "@/lib/maintenance/types";

const LAST_PROJECT = "tnm.lastMaintenanceProject";
/** Mức thu phóng bảng kiểm tra; mức 0 = tự co vừa màn hình (tính theo bề ngang). */
const ZOOMS = [0, 0.75, 1, 1.25] as const;
const NEW_REPORT = "__new__";
/** Sửa xong bao lâu thì tự lưu; lỗi mạng thì bao lâu thử lại. */
const SAVE_DELAY = 1200;
const RETRY_DELAY = 10000;
/**
 * Luồng chụp (như Báo cáo thiết bị):
 *  - intro: báo trước ô sắp chụp (mục, máy, Trước / Sau), kèm ảnh kỳ trước để đứng đúng chỗ, đúng góc.
 *  - camera: camera ngay trong app (không qua bước "Dùng ảnh / Chụp lại" của iPhone), bấm chụp là sang xem lại.
 *  - preview: xem ảnh vừa chụp to → Chụp lại hoặc Lưu.
 * slot: ô ảnh cụ thể (chụp lại / chụp vào ô trống được bấm); không có = ô trống đầu tiên của mục.
 */
type Flow = { queue: string[]; index: number; phase: "intro" | "camera" | "preview"; photo: AppPhoto | null; source: "camera" | "library"; slot?: number };
type SlotRef = { groupId: string; slot: number };

const label = (r: Pick<AppReport, "inspectionNo" | "reportDate">) => `Lần ${r.inspectionNo}/${r.reportDate.slice(0, 4)} · ${dmy(r.reportDate)}`;
const firstLine = (textValue: string) => textValue.split("\n")[0]?.trim() || "Mục ảnh";
const slotName = (slot: number) => `Máy ${Math.floor(slot / 2) + 1} · ${SIDES[slot % 2]}`;
const countPhotos = (groups: readonly AppPhotoGroup[]) => groups.reduce((n, g) => n + takenPhotos(g.photos).length, 0);

export default function MaintenanceScreen() {
  const toast = useToast();
  const today = todayISO();
  const [projects, setProjects] = useState<MaintenanceProject[] | null>(null);
  const [projectId, setProjectId] = useState<string | null>(null);
  const [reports, setReports] = useState<AppReport[] | null>(null);
  const [reportId, setReportId] = useState<string | null>(null);
  // base = bản trên máy chủ đã đồng bộ; local = bản đang sửa trên máy (tự lưu, gộp với thay đổi của người khác)
  const [base, setBase] = useState<AppReport | null>(null);
  const [local, setLocal] = useState<SaveInput | null>(null);
  const baseRef = useRef<AppReport | null>(null);
  const localRef = useRef<SaveInput | null>(null);
  const [saving, setSaving] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  const syncing = useRef(false);
  const again = useRef(false);
  const remotePending = useRef(false);
  const [urls, setUrls] = useState<Record<string, string>>({});
  // Ảnh mình vừa chụp: giữ uri trên máy để xem ngay, khỏi chờ link từ kho
  const [localUris, setLocalUris] = useState<Record<string, string>>({});
  const [members, setMembers] = useState<Member[]>([]);
  // PM của dự án (hoặc Admin): thấy, thêm, bỏ người làm bảo trì và xóa được báo cáo
  const [manager, setManager] = useState(false);
  const [candidates, setCandidates] = useState<PickerItem[] | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const [pickingReport, setPickingReport] = useState(false);
  const [flow, setFlow] = useState<Flow | null>(null);
  const [menu, setMenu] = useState<SlotRef | null>(null);
  const [viewer, setViewer] = useState<{ groupId: string; index: number } | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const [askMissing, setAskMissing] = useState(false);
  const [askDelete, setAskDelete] = useState(false);
  const [askRemoveMember, setAskRemoveMember] = useState<Member | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  // Bảng kiểm tra: mức thu phóng (0 = vừa màn hình) và dòng đang mở để sửa
  const [zoomLevel, setZoomLevel] = useState(0);
  const [formWidth, setFormWidth] = useState(0);
  const [editing, setEditing] = useState<{ groupId: string; rowId: string } | null>(null);

  const commitBase = (value: AppReport | null) => { baseRef.current = value; setBase(value); };
  const commitLocal = (fn: (value: SaveInput) => SaveInput) => {
    if (!localRef.current) return;
    const next = fn(localRef.current);
    localRef.current = next;
    setLocal(next);
  };

  const loadBase = useCallback(async () => {
    try {
      const [list, last] = await Promise.all([maintenanceProjects(), AsyncStorage.getItem(LAST_PROJECT).catch(() => null)]);
      setProjects(list); setLoadError(null);
      setProjectId((current) => (current && list.some((p) => p.projectId === current) ? current : last && list.some((p) => p.projectId === last) ? last : list[0]?.projectId ?? null));
    } catch (error) {
      setProjects((current) => current ?? []);
      setLoadError(errorText(error));
    }
  }, []);
  useEffect(() => { void loadBase(); }, [loadBase]);

  // Đổi dự án: tải danh sách báo cáo (mở báo cáo mới nhất) và người làm cùng
  useEffect(() => {
    if (!projectId) return;
    let active = true;
    setReports(null); setReportId(null); setMembers([]); setManager(false);
    listReports(projectId).then((list) => {
      if (!active) return;
      setReports(list);
      setReportId(list[0]?.id ?? null);
    }, (error: unknown) => { if (active) { setReports([]); toast(errorText(error), "err"); } });
    canManage(projectId).then((ok) => {
      if (!active) return;
      setManager(ok);
      if (ok) listMembers(projectId).then((list) => { if (active) setMembers(list); }, () => undefined);
    }, () => undefined);
    return () => { active = false; };
  }, [projectId, toast]);

  // Mở một báo cáo: lấy bản mới nhất trên máy chủ, gộp với phần chưa lưu được trên máy (nếu có)
  useEffect(() => {
    let active = true;
    commitBase(null); localRef.current = null; setLocal(null); setShowMissing(false); setSaveError(null);
    if (!reportId) return;
    void (async () => {
      try {
        const [fresh, draft] = await Promise.all([getReport(reportId), readDraft(reportId)]);
        if (!active) return;
        if (!fresh) { toast("Báo cáo đã bị xóa.", "warn"); return; }
        const server = inputOf(fresh);
        const input = draft ? mergeEdits(draft.base ?? server, draft.input, server) : server;
        commitBase(fresh); localRef.current = input; setLocal(input);
        if (draft && !sameData(input, server)) toast("Có phần sửa trên máy chưa lưu, đang lưu tiếp.", "warn");
      } catch (error) { if (active) toast(errorText(error), "err"); }
    })();
    return () => { active = false; };
  }, [reportId, toast]);

  const dirty = Boolean(base && local && !sameData(local, inputOf(base)));

  /** Lấy bản mới nhất trên máy chủ, gộp với phần đang sửa trên máy. */
  const pull = useCallback(async () => {
    const start = baseRef.current;
    if (!start || !localRef.current) return;
    const fresh = await getReport(start.id).catch(() => undefined);
    if (fresh === undefined || baseRef.current?.id !== start.id) return;
    if (!fresh) { toast("Báo cáo vừa bị xóa ở máy khác.", "warn"); setReports((list) => (list ?? []).filter((r) => r.id !== start.id)); setReportId(null); return; }
    if (fresh.updatedAt === start.updatedAt) return;
    const merged = mergeEdits(inputOf(start), localRef.current, inputOf(fresh));
    commitBase(fresh); localRef.current = merged; setLocal(merged);
    setReports((list) => (list ?? []).map((r) => (r.id === fresh.id ? fresh : r)));
  }, [toast]);

  /**
   * Tự lưu: tải ảnh mới lên, ghi báo cáo nếu bản trên máy chủ chưa đổi; người khác vừa lưu thì gộp rồi ghi lại.
   * Đang lưu mà lại sửa thêm thì lưu tiếp lượt sau.
   */
  const sync = useCallback(async () => {
    if (syncing.current) { again.current = true; return; }
    if (!baseRef.current || !localRef.current) return;
    syncing.current = true;
    again.current = false;
    setSaving("Đang lưu…");
    try {
      for (let attempt = 0; attempt < 4; attempt++) {
        const known: AppReport | null = baseRef.current;
        const sent: SaveInput | null = localRef.current;
        if (!known || !sent || sameData(sent, inputOf(known))) break;
        const uploaded = await uploadPending(known.id, sent.photoGroups, (done, total) => setSaving(`Đang tải ảnh ${done}/${total}…`));
        if (uploaded.size) {
          setLocalUris((current) => ({ ...current, ...Object.fromEntries([...uploaded.values()].map((p) => [p.path!, p.uri!])) }));
          commitLocal((value) => ({ ...value, photoGroups: withUploads(value.photoGroups, uploaded) }));
        }
        const ready: SaveInput = { ...sent, photoGroups: withUploads(sent.photoGroups, uploaded) };
        setSaving("Đang lưu…");
        const saved = await writeReport(known.id, known.updatedAt, ready);
        const theirs = saved ?? await getReport(known.id);
        if (baseRef.current?.id !== known.id) break;
        if (!theirs) { toast("Báo cáo vừa bị xóa ở máy khác.", "warn"); setReportId(null); break; }
        if (saved) removeDropped(known.photoGroups, saved.photoGroups);
        const merged: SaveInput = mergeEdits(saved ? ready : inputOf(known), localRef.current!, inputOf(theirs));
        commitBase(theirs); localRef.current = merged; setLocal(merged);
        setReports((list) => (list ?? []).map((r) => (r.id === theirs.id ? theirs : r)));
        if (saved) break;
      }
      setSaveError(null);
      if (baseRef.current && localRef.current && sameData(localRef.current, inputOf(baseRef.current))) void writeDraft(baseRef.current.id, null);
    } catch (error) {
      setSaveError(errorText(error));
      setTimeout(() => setRetry((n) => n + 1), RETRY_DELAY);
    } finally {
      syncing.current = false;
      setSaving(null);
      if (remotePending.current) { remotePending.current = false; void pull(); }
      if (again.current) { again.current = false; void sync(); }
    }
  }, [pull, toast]);

  // Sửa xong một lúc thì tự lưu; giữ nháp trên máy phòng mất sóng / thoát app
  useEffect(() => {
    if (!base || !local || !dirty) return;
    const draft = setTimeout(() => { void writeDraft(base.id, { updatedAt: base.updatedAt, input: local, base: inputOf(base) }); }, 300);
    const timer = setTimeout(() => { void sync(); }, SAVE_DELAY);
    return () => { clearTimeout(draft); clearTimeout(timer); };
  }, [base, local, dirty, sync, retry]);

  // Cập nhật trực tiếp: người khác sửa báo cáo đang mở thì gộp ngay; lập / xóa báo cáo thì cập nhật danh sách
  useEffect(() => {
    if (!projectId) return;
    return watchReports(projectId, (event) => {
      const open = baseRef.current;
      if (open && event.id === open.id) {
        if (event.type === "DELETE") { toast("Báo cáo vừa bị xóa ở máy khác.", "warn"); setReports((list) => (list ?? []).filter((r) => r.id !== event.id)); setReportId(null); return; }
        if (event.updatedAt && event.updatedAt === open.updatedAt) return;
        if (syncing.current) remotePending.current = true; else void pull();
        return;
      }
      void listReports(projectId).then((list) => setReports(list)).catch(() => undefined);
    });
  }, [projectId, pull, toast]);

  // Link xem ảnh (ký hạn 1 giờ) cho ảnh chưa có link, kể cả ảnh người khác vừa chụp
  const paths = useMemo(() => (local?.photoGroups ?? []).flatMap((g) => [...takenPhotos(g.photos), ...g.refPhotos].map((p) => p.path).filter((p): p is string => Boolean(p))), [local]);
  useEffect(() => {
    const missingUrls = paths.filter((path) => !urls[path] && !localUris[path]);
    if (!missingUrls.length) return;
    let active = true;
    photoUrls(missingUrls).then((found) => { if (active) setUrls((current) => ({ ...current, ...found })); }).catch(() => undefined);
    return () => { active = false; };
  }, [paths, urls, localUris]);
  const srcOf = (photo: AppPhoto | { path: string } | null | undefined) => (photo ? ("uri" in photo && photo.uri) || (photo.path ? localUris[photo.path] ?? urls[photo.path] : undefined) : undefined);

  const project = projects?.find((p) => p.projectId === projectId) ?? null;
  const projectItems: PickerItem[] = useMemo(() => (projects ?? []).map((p) => ({ id: p.projectId, title: p.name, subtitle: [p.kind === "maintenance" ? "Bảo trì" : "", p.code, p.customerName].filter(Boolean).join(" · "), badge: p.code, icon: "check", tone: p.kind === "maintenance" ? "orange" : p.status === "active" ? "sky" : "navy" })), [projects]);
  const reportItems: PickerItem[] = useMemo(() => [
    { id: NEW_REPORT, title: "Lập báo cáo mới", subtitle: `Ngày ${dmy(today)} · chép danh mục, kết quả kỳ trước`, icon: "add", tone: "orange" },
    ...(reports ?? []).map((r) => ({ id: r.id, title: label(r), subtitle: [r.updatedByName || r.createdByName, `${countPhotos(r.photoGroups)} ảnh`].filter(Boolean).join(" · "), icon: "report" as const, tone: "sky" as const })),
  ], [reports, today]);

  const inspectionNo = local?.inspectionNo ?? 1;
  const reportDate = local?.reportDate ?? today;
  const checklist: Checklist = local?.checklist ?? { parts: [] };
  const photoGroups: AppPhotoGroup[] = local?.photoGroups ?? [];
  const editChecklist = (fn: (value: Checklist) => Checklist) => commitLocal((value) => ({ ...value, checklist: fn(value.checklist) }));
  const editGroups = (fn: (value: AppPhotoGroup[]) => AppPhotoGroup[]) => commitLocal((value) => ({ ...value, photoGroups: fn(value.photoGroups) }));
  const mapGroup = (groupId: string, fn: (g: ChecklistGroup) => ChecklistGroup) => editChecklist((c) => ({ parts: c.parts.map((p) => ({ ...p, groups: p.groups.map((g) => (g.id === groupId ? fn(g) : g)) })) }));
  const patchRow = (groupId: string, rowId: string, patch: Partial<ChecklistRow>) => mapGroup(groupId, (g) => ({ ...g, rows: g.rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)) }));
  const mapPhotoGroup = (groupId: string, fn: (g: AppPhotoGroup) => AppPhotoGroup) => editGroups((list) => list.map((g) => (g.id === groupId ? fn(g) : g)));
  const setSlot = (groupId: string, slot: number, photo: AppPhoto | null) => mapPhotoGroup(groupId, (g) => ({ ...g, photos: putSlot(g.photos, slot, photo) }));

  const missing = photoGroups.filter((g) => g.refPhotos.length > 0 && takenPhotos(g.photos).length === 0);
  const photoCount = countPhotos(photoGroups);
  const unsent = photoGroups.reduce((n, g) => n + takenPhotos(g.photos).filter((p) => !p.path).length, 0);

  const newReport = async () => {
    if (!project) return;
    setPickingReport(false);
    setBusy("Đang lập báo cáo…");
    try {
      const created = await createReport(project.projectId, today, reports?.[0] ?? null);
      setReports((list) => [created, ...(list ?? []).filter((r) => r.id !== created.id)]);
      setReportId(created.id);
      const refs = created.photoGroups.reduce((n, g) => n + g.refPhotos.length, 0);
      toast(reports?.length ? `Đã lập ${label(created)}: chép danh mục, kết quả kỳ trước${refs ? `, ${refs} ảnh kỳ trước để chụp lại đúng góc` : ""}.` : "Đã lập báo cáo đầu tiên theo danh mục mẫu M&E.", "ok");
    } catch (error) { toast(errorText(error), "err"); } finally { setBusy(null); }
  };

  /** Chụp hoặc chọn ảnh, trả về ảnh hoặc null nếu hủy. */
  const capture = async (source: "camera" | "library"): Promise<AppPhoto | null> => {
    const permission = source === "camera" ? await ImagePicker.requestCameraPermissionsAsync() : await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) { toast("Hãy cho phép app dùng camera / thư viện ảnh.", "warn"); return null; }
    const result = source === "camera"
      ? await ImagePicker.launchCameraAsync({ mediaTypes: ["images"], quality: 0.85 })
      : await ImagePicker.launchImageLibraryAsync({ mediaTypes: ["images"], quality: 0.85 });
    if (result.canceled || !result.assets[0]) return null;
    const asset = result.assets[0];
    return { uri: asset.uri, w: asset.width || 4, h: asset.height || 3 };
  };
  /** Chụp / chọn ngay vào một ô (Trước / Sau của một máy), xem lại rồi lưu. */
  const single = async (groupId: string, source: "camera" | "library", slot?: number) => {
    setMenu(null); setViewer(null);
    const target = slot === undefined ? {} : { slot };
    if (source === "camera") { setFlow({ queue: [groupId], index: 0, phase: "camera", photo: null, source, ...target }); return; }
    const photo = await capture(source);
    if (photo) setFlow({ queue: [groupId], index: 0, phase: "preview", photo, source, ...target });
  };
  /** Nút chụp của một nhóm kiểm tra: dùng mục ảnh của nhóm đó (chưa có thì tạo, mô tả gợi ý sẵn). */
  const shootForCheckGroup = (group: ChecklistGroup) => {
    const existing = photoGroups.find((g) => g.sourceGroupId === group.id);
    const id = existing?.id ?? newId();
    if (!existing) editGroups((list) => [...list, { id, description: suggestDescription(group), sourceGroupId: group.id, photos: [], refPhotos: [] }]);
    setFlow({ queue: [id], index: 0, phase: "intro", photo: null, source: "camera" });
  };
  const startSequence = (ids: string[]) => {
    if (!ids.length) { toast("Không còn mục nào thiếu ảnh.", "ok"); return; }
    setFlow({ queue: ids, index: 0, phase: "intro", photo: null, source: "camera" });
  };
  const flowSlot = (f: Flow) => f.slot ?? firstEmptySlot(photoGroups.find((g) => g.id === f.queue[f.index])?.photos ?? []);
  const flowShoot = async () => {
    if (!flow) return;
    if (flow.source === "camera") { setFlow({ ...flow, phase: "camera", photo: null }); return; }
    const photo = await capture(flow.source);
    if (photo) setFlow({ ...flow, phase: "preview", photo });
  };
  const flowNext = (keep: boolean) => {
    if (!flow) return;
    if (keep && flow.photo) setSlot(flow.queue[flow.index]!, flowSlot(flow), flow.photo);
    const next = flow.index + 1;
    if (next >= flow.queue.length) { setFlow(null); if (flow.queue.length > 1) toast("Đã chụp xong lượt này, ảnh đang tự lưu.", "ok"); return; }
    setFlow({ queue: flow.queue, index: next, phase: "intro", photo: null, source: flow.source });
  };
  /** Camera trong app không mở được (máy chặn quyền, trình duyệt cũ): dùng camera của máy. */
  const flowSystemCamera = async () => {
    if (!flow) return;
    const photo = await capture("camera");
    setFlow(photo ? { ...flow, phase: "preview", photo } : { ...flow, phase: "intro", photo: null });
  };
  /** Lưu ảnh vừa chụp rồi chụp tiếp ô kế (Trước xong thì Sau, Sau xong thì máy tiếp theo). */
  const flowMore = () => {
    if (!flow?.photo) return;
    const groupId = flow.queue[flow.index]!;
    const slot = flowSlot(flow);
    setSlot(groupId, slot, flow.photo);
    // Chụp tiếp ngay ô kế (Trước xong sang Sau), không cần bấm thêm
    setFlow({ queue: flow.queue, index: flow.index, phase: flow.source === "camera" ? "camera" : "intro", photo: null, source: flow.source, slot: slot + 1 });
  };

  /** Bấm Lưu: mục có ảnh kỳ trước mà chưa chụp lại thì báo (tô đỏ) và hỏi chụp bổ sung hay vẫn lưu. */
  const trySave = () => {
    if (!base) return;
    if (missing.length) { setShowMissing(true); setAskMissing(true); return; }
    void saveNow();
  };
  const saveNow = async () => {
    setAskMissing(false);
    await sync();
    if (!syncing.current && baseRef.current && localRef.current && sameData(localRef.current, inputOf(baseRef.current))) toast(`Đã lưu ${label(baseRef.current)}: ${countPhotos(baseRef.current.photoGroups)} ảnh.`, "ok");
  };
  const doExport = async () => {
    if (!canExportWord) { openWebTool(MAINTENANCE_TOOL_PATH); return; }
    if (!baseRef.current) return;
    setBusy("Đang lưu…");
    try {
      await sync();
      const report = baseRef.current;
      if (!report) return;
      setBusy("Đang tạo file Word…");
      const name = await exportWord(report, project, (done, total) => setBusy(total ? `Đang lấy ảnh ${done}/${total}…` : "Đang tạo file Word…"));
      toast(`Đã tải ${name}.`, "ok");
    } catch (error) { toast(errorText(error), "err"); } finally { setBusy(null); }
  };
  const removeReport = async () => {
    if (!base) return;
    setAskDelete(false);
    try {
      await deleteReport(base.id);
      await writeDraft(base.id, null);
      const next = (reports ?? []).filter((r) => r.id !== base.id);
      setReports(next);
      setReportId(next[0]?.id ?? null);
      toast("Đã xóa báo cáo.", "ok");
    } catch (error) { toast(errorText(error), "err"); }
  };

  const openCandidates = async () => {
    if (!project) return;
    setCandidates([]);
    try {
      const list = await memberCandidates(project.projectId);
      setCandidates(list.map((c) => ({ id: c.employeeId, title: c.name || c.code, subtitle: c.code, badge: c.code, icon: "user", tone: "sky" })));
    } catch (error) { setCandidates(null); toast(errorText(error), "err"); }
  };
  const pickMember = async (item: PickerItem) => {
    if (!project) return;
    setCandidates(null);
    try {
      await addMember(project.projectId, item.id);
      setMembers(await listMembers(project.projectId));
      toast(`Đã thêm ${item.title}: mở app là thấy dự án này trong Bảo trì M&E, làm chung báo cáo.`, "ok");
    } catch (error) { toast(errorText(error), "err"); }
  };
  const dropMember = async (member: Member) => {
    if (!project) return;
    setAskRemoveMember(null);
    try {
      await removeMember(project.projectId, member.employeeId);
      setMembers((list) => list.filter((m) => m.employeeId !== member.employeeId));
      toast(`Đã bỏ ${member.name}.`, "ok");
    } catch (error) { toast(errorText(error), "err"); }
  };

  if (projects === null) {
    return <Screen title="Bảo trì M&E" onBack={() => router.back()}><View style={styles.loadingBox}><LogoLoader size={64} stroke={4} variant="light" /></View></Screen>;
  }
  if (!projects.length) {
    return (
      <Screen title="Bảo trì M&E" onBack={() => router.back()} onRefresh={() => void loadBase()}>
        <Card style={styles.empty}>
          <AppIcon name="check" tone="navy" size={48} />
          <Text style={styles.emptyTitle}>Chưa có dự án để lập báo cáo</Text>
          <Text style={styles.emptyText}>{loadError ?? "Chỉ dự án bạn được xem, hoặc được thêm vào làm bảo trì, mới hiện ở đây."}</Text>
        </Card>
      </Screen>
    );
  }

  const flowGroup = flow ? photoGroups.find((g) => g.id === flow.queue[flow.index]) ?? null : null;
  const menuGroup = menu ? photoGroups.find((g) => g.id === menu.groupId) ?? null : null;
  const menuPhoto = menu && menuGroup ? menuGroup.photos[menu.slot] ?? null : null;
  const viewGroup = viewer ? photoGroups.find((g) => g.id === viewer.groupId) ?? null : null;
  const viewPhoto = viewer && viewGroup ? viewGroup.refPhotos[viewer.index] : undefined;
  const highlight = showMissing && missing.length > 0;
  const allRows = checklist.parts.flatMap((p) => p.groups.flatMap((g) => g.rows.map((r) => ({ groupId: g.id, rowId: r.id }))));
  const editIndex = editing ? allRows.findIndex((x) => x.rowId === editing.rowId) : -1;
  const editGroup = editing ? checklist.parts.flatMap((p) => p.groups).find((g) => g.id === editing.groupId) ?? null : null;
  const editRow = editGroup?.rows.find((r) => r.id === editing?.rowId) ?? null;
  const editLinked = editGroup ? photoGroups.find((g) => g.sourceGroupId === editGroup.id) : undefined;
  const editShot = editLinked ? takenPhotos(editLinked.photos).length : 0;
  const statusPill = saving ? <Text style={styles.draftPill}>{saving}</Text>
    : saveError ? <Text style={styles.errPill}>Chưa lưu được · thử lại</Text>
    : dirty ? <Text style={styles.draftPill}>Sắp lưu…</Text>
    : <Text style={styles.savedPill}>Đã lưu</Text>;

  return (
    <Screen wide title="Bảo trì M&E" subtitle="Kiểm tra định kỳ · M&E inspection & maintenance" onBack={() => router.back()}>
      <FadeSlide delay={20}>
        <Pressable onPress={() => setPicking(true)} accessibilityRole="button" accessibilityLabel="Chọn dự án">
          <Card style={styles.projectCard}>
            <AppIcon name="check" tone="navy" size={40} />
            <View style={styles.flex}>
              <Text style={styles.small}>Dự án</Text>
              <Text style={styles.projectName} numberOfLines={2}>{project?.name ?? "Chọn dự án"}</Text>
              {project ? <Text style={styles.muted} numberOfLines={1}>{[project.code, project.customerName].filter(Boolean).join(" · ")}</Text> : null}
            </View>
            <Text style={styles.link}>Đổi</Text>
          </Card>
        </Pressable>
      </FadeSlide>

      {project && manager ? (
        <Card style={styles.memberCard}>
          <View style={styles.memberHead}>
            <Glyph name="users" size={20} color={colors.skyDeep} fillOpacity={0.15} />
            <Text style={[styles.memberTitle, styles.flex]}>Người làm bảo trì ({members.length})</Text>
            <Pressable onPress={() => void openCandidates()} style={styles.addPerson} accessibilityRole="button" accessibilityLabel="Thêm người làm bảo trì">
              <Text style={styles.addPersonText}>+ Thêm người</Text>
            </Pressable>
          </View>
          {members.length ? (
            <View style={styles.chips}>
              {members.map((m) => (
                <Pressable key={m.employeeId} onPress={() => setAskRemoveMember(m)} style={styles.chip} accessibilityRole="button" accessibilityLabel={`${m.name}, bấm để bỏ`}>
                  <Text style={styles.chipText} numberOfLines={1}>{m.name || m.code}{m.isMe ? " (bạn)" : ""}</Text>
                  <Text style={styles.chipX}>×</Text>
                </Pressable>
              ))}
            </View>
          ) : <Text style={styles.hint}>Thêm người để họ thấy dự án này trong app và làm chung báo cáo. Ai mở cùng báo cáo đều thấy thay đổi của nhau ngay.</Text>}
        </Card>
      ) : null}

      {reports === null || (reportId && !local) ? <View style={styles.loadingBox}><LogoLoader size={48} stroke={4} variant="light" /></View> : !base || !local ? (
        <Card style={styles.startCard}>
          <Text style={styles.startTitle}>Chưa có báo cáo bảo trì</Text>
          <Text style={styles.muted}>Lần đầu: danh mục kiểm tra theo mẫu M&E (I. Cơ, II. Điện) và 6 mục ảnh Trước / Sau. Các lần sau tự chép danh mục, kết quả lần trước và có nút xem ảnh lần trước để chụp lại đúng chỗ.</Text>
          <GradientButton label="Lập báo cáo đầu tiên" busy={Boolean(busy)} busyLabel={busy ?? undefined} onPress={() => void newReport()} />
        </Card>
      ) : (
        <>
          <Card style={styles.headCard}>
            <Pressable onPress={() => setPickingReport(true)} style={styles.reportRow} accessibilityRole="button" accessibilityLabel="Chọn báo cáo hoặc lập báo cáo mới">
              <View style={styles.flex}>
                <Text style={styles.small}>Báo cáo · bấm để chọn hoặc lập mới</Text>
                <Text style={styles.dateText}>Inspection No.{inspectionNo}/{reportDate.slice(0, 4)} ▾</Text>
              </View>
              {statusPill}
            </Pressable>
            <Text style={styles.hint}>Tự lưu, ai đang mở báo cáo này cũng thấy ngay.{base.updatedByName ? ` Sửa gần nhất: ${base.updatedByName}.` : ""}</Text>
            <View style={styles.dayRow}>
              <Text style={[styles.label, styles.flex]}>Ngày kiểm tra</Text>
              <Pressable onPress={() => commitLocal((v) => ({ ...v, reportDate: addDays(v.reportDate, -1) }))} style={styles.dayBtn} accessibilityLabel="Lùi một ngày"><Text style={styles.dayArrow}>−</Text></Pressable>
              <Text style={styles.dayText}>{dmy(reportDate)}</Text>
              <Pressable onPress={() => { if (reportDate < today) commitLocal((v) => ({ ...v, reportDate: addDays(v.reportDate, 1) })); }} style={[styles.dayBtn, reportDate >= today && styles.dim]} accessibilityLabel="Thêm một ngày"><Text style={styles.dayArrow}>+</Text></Pressable>
            </View>
            <View style={styles.dayRow}>
              <Text style={[styles.label, styles.flex]}>Lần kiểm tra trong năm</Text>
              <Pressable onPress={() => { if (inspectionNo > 1) commitLocal((v) => ({ ...v, inspectionNo: v.inspectionNo - 1 })); }} style={[styles.dayBtn, inspectionNo <= 1 && styles.dim]} accessibilityLabel="Giảm số lần"><Text style={styles.dayArrow}>−</Text></Pressable>
              <Text style={styles.dayText}>Lần {inspectionNo}</Text>
              <Pressable onPress={() => commitLocal((v) => ({ ...v, inspectionNo: v.inspectionNo + 1 }))} style={styles.dayBtn} accessibilityLabel="Tăng số lần"><Text style={styles.dayArrow}>+</Text></Pressable>
            </View>
          </Card>

          <SectionTitle right={<Text style={styles.muted}>{checklist.parts.reduce((n, p) => n + p.groups.reduce((m, g) => m + g.rows.filter((r) => r.checked).length, 0), 0)} mục đã kiểm</Text>}>Bảng kiểm tra</SectionTitle>
          <View style={styles.zoomBar}>
            <Text style={[styles.hint, styles.flex]}>Bảng như trang 1 file Word. Bấm <Text style={styles.bold}>vào dòng</Text> để mở to ra sửa, đánh ✓, chụp ảnh.</Text>
            <Pressable onPress={() => setZoomLevel((n) => Math.max(0, n - 1))} style={[styles.dayBtn, zoomLevel === 0 && styles.dim]} accessibilityLabel="Thu nhỏ bảng"><Text style={styles.dayArrow}>−</Text></Pressable>
            <Text style={styles.zoomText}>{zoomLevel === 0 ? "Vừa màn" : `${Math.round(ZOOMS[zoomLevel]! * 100)}%`}</Text>
            <Pressable onPress={() => setZoomLevel((n) => Math.min(ZOOMS.length - 1, n + 1))} style={[styles.dayBtn, zoomLevel === ZOOMS.length - 1 && styles.dim]} accessibilityLabel="Phóng to bảng"><Text style={styles.dayArrow}>+</Text></Pressable>
          </View>
          <View style={styles.partBox} onLayout={(event) => setFormWidth(event.nativeEvent.layout.width)}>
            {formWidth > 0 && (
              <MaintenanceSummary checklist={checklist} inspectionNo={inspectionNo} reportDate={reportDate} project={project}
                zoom={zoomLevel === 0 ? Math.min(1, (formWidth - 2) / (SUMMARY_WIDTH + 40)) : ZOOMS[zoomLevel]!} selected={editing?.rowId ?? null}
                missingGroups={new Set(highlight ? missing.map((g) => g.sourceGroupId).filter((id): id is string => Boolean(id)) : [])}
                onOpen={(groupId, rowId) => setEditing({ groupId, rowId })} />
            )}
          </View>

          <SectionTitle right={<Text style={styles.muted}>{photoCount} ảnh{unsent ? ` · ${unsent} đang tải` : ""}</Text>}>Ảnh báo cáo (Photo report)</SectionTitle>
          <Text style={styles.hint}>Mỗi máy một cặp ảnh: <Text style={styles.bold}>bên trái TRƯỚC (Before)</Text>, <Text style={styles.bold}>bên phải SAU (After)</Text>. Bấm <Text style={styles.bold}>+ Thêm máy</Text> để thêm cặp mới.</Text>
          {missing.length > 0 && (
            <View style={[styles.refBox, highlight && styles.missingBox]} accessibilityRole={highlight ? "alert" : undefined}>
              <Text style={[styles.refText, highlight && styles.missingText]}>{missing.length} mục lần trước có ảnh nhưng chưa chụp lại{highlight ? " (tô đỏ bên dưới)" : ""}.</Text>
              <SecondaryButton label={`Chụp lần lượt ${missing.length} mục, xem ảnh lần trước`} icon={<Glyph name="camera" size={18} color={colors.skyDeep} fillOpacity={0.15} />} onPress={() => startSequence(missing.map((g) => g.id))} />
            </View>
          )}
          {photoGroups.map((group, index) => {
            const need = highlight && group.refPhotos.length > 0 && !takenPhotos(group.photos).length;
            const pairs = pairCount(group.photos);
            return (
              <Card key={group.id} style={need ? [styles.photoCard, styles.photoCardNeed] : styles.photoCard}>
                <View style={styles.photoHead}>
                  <View style={styles.num}><Text style={styles.numText}>{index + 1}</Text></View>
                  <TextInput style={[styles.input, styles.flex, styles.descInput]} value={group.description} multiline placeholder="Mô tả, vd Visually check for HVAC system"
                    onChangeText={(description) => mapPhotoGroup(group.id, (g) => ({ ...g, description }))} />
                  <Pressable onPress={() => editGroups((list) => list.filter((g) => g.id !== group.id))} hitSlop={6} style={styles.iconBtn} accessibilityRole="button" accessibilityLabel={`Bỏ mục ảnh ${index + 1}`}><Glyph name="trash" size={18} color={colors.rose} fillOpacity={0.12} /></Pressable>
                </View>
                {group.refPhotos.length > 0 && (
                  <Pressable onPress={() => setViewer({ groupId: group.id, index: 0 })} style={styles.refBtn} accessibilityRole="button" accessibilityLabel={`Xem ${group.refPhotos.length} ảnh lần trước`}>
                    <Glyph name="clock" size={18} color={colors.warn} fillOpacity={0.15} />
                    <Text style={styles.refBtnText}>Xem ảnh lần trước ({group.refPhotos.length})</Text>
                  </Pressable>
                )}
                {Array.from({ length: pairs }, (_, pair) => (
                  <View key={pair} style={styles.pair}>
                    <View style={styles.pairHead}>
                      <Text style={styles.pairTitle}>Máy {pair + 1}</Text>
                      {pairs > 1 ? (
                        <Pressable onPress={() => mapPhotoGroup(group.id, (g) => ({ ...g, photos: removePair(g.photos, pair) }))} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Bỏ máy ${pair + 1}`}>
                          <Text style={styles.pairRemove}>Bỏ máy này</Text>
                        </Pressable>
                      ) : null}
                    </View>
                    <View style={styles.pairTiles}>
                      {[0, 1].map((side) => {
                        const slot = pair * 2 + side;
                        const photo = group.photos[slot] ?? null;
                        return (
                          <View key={side} style={styles.tileCol}>
                            <Text style={[styles.sideLabel, side === 1 && styles.sideAfter]}>{side === 0 ? "TRƯỚC · Before" : "SAU · After"}</Text>
                            {photo ? (
                              <Pressable onPress={() => setMenu({ groupId: group.id, slot })} accessibilityRole="button" accessibilityLabel={`Ảnh ${slotName(slot)}`}>
                                <Image source={{ uri: srcOf(photo) }} style={styles.tile} contentFit="cover" />
                                {!photo.path ? <Text style={styles.newTag}>Đang tải</Text> : null}
                              </Pressable>
                            ) : (
                              <Pressable onPress={() => void single(group.id, "camera", slot)} style={[styles.tile, styles.tileEmpty, need && styles.thumbNeed]} accessibilityRole="button" accessibilityLabel={`Chụp ${slotName(slot)}`}>
                                <Glyph name="camera" size={22} color={need ? "#fff" : colors.skyDeep} fillOpacity={0.12} />
                                <Text style={[styles.addText, need && styles.needText]}>{side === 0 ? "Chụp ảnh trước" : "Chụp ảnh sau"}</Text>
                              </Pressable>
                            )}
                            {!photo ? (
                              <Pressable onPress={() => void single(group.id, "library", slot)} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Chọn ảnh thư viện cho ${slotName(slot)}`}>
                                <Text style={styles.libLink}>Chọn từ thư viện</Text>
                              </Pressable>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  </View>
                ))}
                <Pressable onPress={() => mapPhotoGroup(group.id, (g) => ({ ...g, photos: addPair(g.photos) }))} style={styles.addPair} accessibilityRole="button" accessibilityLabel="Thêm máy, cặp ảnh trước sau">
                  <Text style={styles.addPairText}>+ Thêm máy (cặp Trước / Sau)</Text>
                </Pressable>
              </Card>
            );
          })}
          {photoGroups.length === 0 && (
            <Card style={styles.photoCard}>
              <Text style={styles.muted}>Báo cáo chưa có mục ảnh. Mẫu có 6 mục: HVAC, Fire Fighting, Plumbing, Distribution panel, Lighting, Socket Outlet.</Text>
              <GradientButton label="Thêm 6 mục ảnh theo mẫu" onPress={() => editGroups(() => defaultPhotoGroups(checklist))} />
            </Card>
          )}
          <SecondaryButton label="Thêm mục ảnh" icon={<Glyph name="add" size={18} color={colors.skyDeep} fillOpacity={0} />}
            onPress={() => editGroups((list) => [...list, { id: newId(), description: "", sourceGroupId: null, photos: [], refPhotos: [] }])} />

          <GradientButton label={dirty || unsent ? "Lưu ngay" : "Đã lưu · kiểm tra thiếu ảnh"} busy={Boolean(busy) || Boolean(saving)} busyLabel={busy ?? saving ?? "Đang lưu…"} onPress={trySave} />
          <MaintenanceAttachments reportId={base.id} manager={manager} />
          <SecondaryButton label={canExportWord ? "Xuất Word (đúng mẫu)" : "Xuất Word: mở trang web"} icon={<Glyph name="report" size={18} color={colors.skyDeep} fillOpacity={0.15} />} onPress={() => void doExport()} />
          {manager ? <SecondaryButton danger label="Xóa báo cáo này" onPress={() => setAskDelete(true)} /> : null}
        </>
      )}

      <PickerSheet visible={picking} title="Chọn dự án" placeholder="Tìm mã, tên dự án" items={projectItems} selectedId={projectId} emptyText="Không có dự án"
        onSelect={(item) => { setPicking(false); setProjectId(item.id); void AsyncStorage.setItem(LAST_PROJECT, item.id).catch(() => undefined); }} onClose={() => setPicking(false)} />
      <PickerSheet visible={pickingReport} title="Báo cáo bảo trì" placeholder="Tìm lần, ngày" items={reportItems} selectedId={reportId} emptyText="Chưa có báo cáo"
        onSelect={(item) => { if (item.id === NEW_REPORT) void newReport(); else { setPickingReport(false); setReportId(item.id); } }} onClose={() => setPickingReport(false)} />
      <PickerSheet visible={candidates !== null} title="Thêm người làm bảo trì" placeholder="Tìm tên, mã nhân viên" items={candidates ?? []} selectedId={null} emptyText="Đang tải danh sách…"
        onSelect={(item) => void pickMember(item)} onClose={() => setCandidates(null)} />

      <RowEditor group={editGroup} row={editRow} position={editIndex + 1} total={allRows.length}
        shotLabel={editShot ? `Chụp ảnh ${editGroup?.title ?? ""} (đã có ${editShot} ảnh)` : `Chụp ảnh ${editGroup?.title ?? "hệ thống này"}`}
        onShoot={() => { if (editGroup) { setEditing(null); shootForCheckGroup(editGroup); } }}
        onChange={(patch) => editing && patchRow(editing.groupId, editing.rowId, patch)}
        onPrev={() => { const prev = allRows[editIndex - 1]; if (prev) setEditing(prev); }}
        onNext={() => { const next = allRows[editIndex + 1]; if (next) setEditing(next); else setEditing(null); }}
        onAddBelow={() => {
          if (!editing) return;
          const id = newId();
          mapGroup(editing.groupId, (g) => { const at = g.rows.findIndex((r) => r.id === editing.rowId); const rows = [...g.rows]; rows.splice(at + 1, 0, { id, item: "", work: "", checked: false, result: "", proposal: "", remark: "" }); return { ...g, rows }; });
          setEditing({ groupId: editing.groupId, rowId: id });
        }}
        onRemove={() => { if (editing) mapGroup(editing.groupId, (g) => ({ ...g, rows: g.rows.filter((r) => r.id !== editing.rowId) })); setEditing(null); }}
        onClose={() => setEditing(null)} />

      <Sheet visible={menu !== null} onClose={() => setMenu(null)} title={menuGroup && menu ? `${firstLine(menuGroup.description)} · ${slotName(menu.slot)}` : ""}>
        {menuPhoto ? <Image source={{ uri: srcOf(menuPhoto) }} style={styles.menuImg} contentFit="contain" /> : null}
        <GradientButton label="Chụp lại" onPress={() => menu && void single(menu.groupId, "camera", menu.slot)} />
        <SecondaryButton label="Chọn ảnh khác từ thư viện" onPress={() => menu && void single(menu.groupId, "library", menu.slot)} />
        <SecondaryButton label={menu && menu.slot % 2 === 0 ? "Đổi sang ảnh SAU (After)" : "Đổi sang ảnh TRƯỚC (Before)"} onPress={() => {
          if (!menu) return;
          const other = menu.slot % 2 === 0 ? menu.slot + 1 : menu.slot - 1;
          mapPhotoGroup(menu.groupId, (g) => { const a = g.photos[menu.slot] ?? null, b = g.photos[other] ?? null; return { ...g, photos: putSlot(putSlot(g.photos, menu.slot, b), other, a) }; });
          setMenu(null);
        }} />
        <SecondaryButton danger label="Xóa ảnh này" onPress={() => { if (menu) setSlot(menu.groupId, menu.slot, null); setMenu(null); }} />
      </Sheet>

      <Sheet visible={viewer !== null} onClose={() => setViewer(null)} title={viewGroup ? `Ảnh lần trước ${(viewer?.index ?? 0) + 1}/${viewGroup.refPhotos.length}` : ""}>
        {viewPhoto ? <Image source={{ uri: srcOf(viewPhoto) }} style={styles.viewImg} contentFit="contain" /> : null}
        {viewGroup ? <Text style={styles.muted}>{viewGroup.description}</Text> : null}
        <Text style={styles.hint}>Ảnh lần trước chỉ để xem, không in vào báo cáo. Đứng đúng chỗ, đúng góc này rồi chụp.</Text>
        <GradientButton label="Chụp ảnh mục này" onPress={() => viewer && void single(viewer.groupId, "camera")} />
        {viewGroup && viewGroup.refPhotos.length > 1 ? (
          <View style={styles.navRow}>
            <View style={styles.flex}><SecondaryButton label="‹ Ảnh trước" onPress={() => setViewer((v) => (v && viewGroup ? { ...v, index: (v.index - 1 + viewGroup.refPhotos.length) % viewGroup.refPhotos.length } : v))} /></View>
            <View style={styles.flex}><SecondaryButton label="Ảnh sau ›" onPress={() => setViewer((v) => (v && viewGroup ? { ...v, index: (v.index + 1) % viewGroup.refPhotos.length } : v))} /></View>
          </View>
        ) : null}
      </Sheet>

      <Modal supportedOrientations={MODAL_ORIENTATIONS} visible={flow !== null} animationType="fade" onRequestClose={() => setFlow(null)} statusBarTranslucent>
        {flow && flowGroup && (
          <FlowView flow={flow} group={flowGroup} slot={flowSlot(flow)} srcOf={srcOf}
            onShoot={() => void flowShoot()} onTaken={(photo) => setFlow({ ...flow, phase: "preview", photo })} onSystemCamera={() => void flowSystemCamera()} onSkip={() => flowNext(false)} onSave={() => flowNext(true)} onMore={flowMore} onStop={() => setFlow(null)} />
        )}
      </Modal>

      <Sheet visible={askMissing} onClose={() => setAskMissing(false)} title={`Còn ${missing.length} mục chưa chụp lại`}>
        <Text style={styles.muted}>Các mục này lần trước có ảnh (tô đỏ). Mục không có ảnh mới sẽ không in vào báo cáo.</Text>
        <GradientButton label={`Chụp lần lượt ${missing.length} mục`} onPress={() => { setAskMissing(false); startSequence(missing.map((g) => g.id)); }} />
        <SecondaryButton label="Vẫn lưu, bổ sung sau" onPress={() => void saveNow()} />
        <SecondaryButton label="Để tôi xem lại" onPress={() => setAskMissing(false)} />
      </Sheet>

      <Sheet visible={askDelete} onClose={() => setAskDelete(false)} title="Xóa báo cáo này?">
        <Text style={styles.muted}>{base ? `${label(base)} sẽ bị xóa cùng danh mục và kết quả. Không khôi phục được.` : ""}</Text>
        <SecondaryButton danger label="Xóa báo cáo" onPress={() => void removeReport()} />
        <SecondaryButton label="Thôi" onPress={() => setAskDelete(false)} />
      </Sheet>

      <Sheet visible={askRemoveMember !== null} onClose={() => setAskRemoveMember(null)} title={`Bỏ ${askRemoveMember?.name ?? ""} khỏi bảo trì?`}>
        <Text style={styles.muted}>Người này sẽ không thấy dự án trong Bảo trì M&E nữa (trừ khi họ vốn được xem dự án). Ảnh, kết quả họ đã làm vẫn giữ.{askRemoveMember?.addedBy ? ` Người thêm: ${askRemoveMember.addedBy}.` : ""}</Text>
        <SecondaryButton danger label="Bỏ khỏi bảo trì" onPress={() => askRemoveMember && void dropMember(askRemoveMember)} />
        <SecondaryButton label="Thôi" onPress={() => setAskRemoveMember(null)} />
      </Sheet>
    </Screen>
  );
}

/** Một dòng mở to để sửa: Check, Result, Proposal, Remark (và Item / Specific works); Trước / Sau để đi lần lượt. */
function RowEditor({ group, row, position, total, shotLabel, onChange, onPrev, onNext, onShoot, onAddBelow, onRemove, onClose }: {
  group: ChecklistGroup | null; row: ChecklistRow | null; position: number; total: number; shotLabel: string; onShoot: () => void;
  onChange: (patch: Partial<ChecklistRow>) => void; onPrev: () => void; onNext: () => void; onAddBelow: () => void; onRemove: () => void; onClose: () => void;
}) {
  return (
    <Sheet visible={row !== null} onClose={onClose} title={group ? `${group.title} · dòng ${position}/${total}` : ""}>
      {row ? (
        <>
          <Pressable onPress={() => onChange({ checked: !row.checked })} style={[styles.bigCheck, row.checked && styles.bigCheckOn]} accessibilityRole="checkbox" accessibilityState={{ checked: row.checked }}>
            <Text style={[styles.bigCheckBox, row.checked && styles.bigCheckBoxOn]}>{row.checked ? "✓" : ""}</Text>
            <Text style={styles.bigCheckText}>{row.checked ? "Đã kiểm tra (Check ✓)" : "Chưa kiểm tra · bấm để đánh ✓"}</Text>
          </Pressable>
          <Text style={styles.label}>Item</Text>
          <TextInput style={[styles.input, styles.areaInput]} value={row.item} onChangeText={(item) => onChange({ item })} placeholder="Để trống = nối dòng trên" multiline />
          <Text style={styles.label}>Specific works</Text>
          <TextInput style={[styles.input, styles.areaInput]} value={row.work} onChangeText={(work) => onChange({ work })} multiline />
          <Text style={styles.label}>Result (kết quả)</Text>
          <TextInput style={[styles.input, styles.areaInput, styles.resultInput]} value={row.result} onChangeText={(result) => onChange({ result })} placeholder="vd The system is operating normally" multiline />
          <Text style={styles.label}>Proposal (đề xuất)</Text>
          <TextInput style={[styles.input, styles.areaInput]} value={row.proposal} onChangeText={(proposal) => onChange({ proposal })} multiline />
          <Text style={styles.label}>Remark (ghi chú, vd việc đã xử lý)</Text>
          <TextInput style={[styles.input, styles.areaInput]} value={row.remark} onChangeText={(remark) => onChange({ remark })} multiline />
          <View style={styles.navRow}>
            <View style={styles.flex}><SecondaryButton label="‹ Dòng trước" onPress={onPrev} /></View>
            <View style={styles.flex}><GradientButton label="Dòng sau ›" onPress={onNext} /></View>
          </View>
          <SecondaryButton label={shotLabel} icon={<Glyph name="camera" size={18} color={colors.orange} fillOpacity={0.2} />} onPress={onShoot} />
          <SecondaryButton label="Thêm dòng bên dưới" icon={<Glyph name="add" size={18} color={colors.skyDeep} fillOpacity={0} />} onPress={onAddBelow} />
          <SecondaryButton danger label="Bỏ dòng này" onPress={onRemove} />
        </>
      ) : null}
    </Sheet>
  );
}

/** Màn chụp toàn màn hình: intro (ô sắp chụp + ảnh lần trước) → preview (xem ảnh to, Chụp lại / Lưu). */
function FlowView({ flow, group, slot, srcOf, onShoot, onTaken, onSystemCamera, onSkip, onSave, onMore, onStop }: {
  flow: Flow; group: AppPhotoGroup; slot: number; srcOf: (photo: AppPhoto | { path: string } | null | undefined) => string | undefined;
  onShoot: () => void; onTaken: (photo: AppPhoto) => void; onSystemCamera: () => void; onSkip: () => void; onSave: () => void; onMore: () => void; onStop: () => void;
}) {
  const insets = useSafeAreaInsets();
  const many = flow.queue.length > 1;
  const step = many ? `Bước ${flow.index + 1}/${flow.queue.length}` : flow.phase === "intro" ? "Chụp ảnh" : "Xem lại ảnh";
  const ref = group.refPhotos[slot] ?? group.refPhotos[0];
  const after = slot % 2 === 1;
  if (flow.phase === "camera") {
    return <ShootView title={`${firstLine(group.description)} · ${slotName(slot)}`} after={after} refUri={ref ? srcOf(ref) : undefined}
      onTaken={onTaken} onSystemCamera={onSystemCamera} onClose={onStop} />;
  }
  return (
    <View style={[styles.flow, { paddingTop: insets.top + space.md, paddingBottom: insets.bottom + space.md }]}>
      <View style={styles.flowTop}>
        <Text style={styles.flowStep}>{step}</Text>
        <Pressable onPress={onStop} hitSlop={10} accessibilityLabel="Dừng"><Text style={styles.flowStop}>Dừng</Text></Pressable>
      </View>
      {flow.phase === "intro" ? (
        <View style={styles.flowIntro}>
          <Text style={styles.flowNext}>Tiếp theo</Text>
          <Text style={styles.flowTitle}>{firstLine(group.description)}</Text>
          <Text style={[styles.flowSide, after && styles.flowSideAfter]}>{slotName(slot)}</Text>
          {ref ? (
            <>
              <Text style={styles.flowHint}>Ảnh lần trước: đứng đúng chỗ, đúng góc này rồi chụp</Text>
              <Image source={{ uri: srcOf(ref) }} style={styles.flowRef} contentFit="contain" />
            </>
          ) : <Text style={styles.flowHint}>{after ? "Chụp sau khi làm xong (vệ sinh, sửa…), cùng góc với ảnh trước." : "Chụp trước khi làm. Chụp xong sẽ xem lại ảnh trước khi lưu."}</Text>}
          {takenPhotos(group.photos).length ? <Text style={styles.flowSub}>Mục này đã có {takenPhotos(group.photos).length} ảnh</Text> : null}
        </View>
      ) : (
        <View style={styles.flowPreview}>
          <Text style={styles.flowSmallTitle} numberOfLines={1}>{firstLine(group.description)} · {slotName(slot)}</Text>
          {flow.photo?.uri ? <Image source={{ uri: flow.photo.uri }} style={styles.flowImg} contentFit="contain" /> : null}
          <Text style={styles.flowHint}>Ảnh mờ, lệch góc thì Chụp lại.</Text>
        </View>
      )}
      <View style={styles.flowActions}>
        {flow.phase === "intro" ? (
          <>
            <GradientButton label={after ? "Chụp ảnh SAU" : "Chụp ảnh TRƯỚC"} onPress={onShoot} />
            {many ? <SecondaryButton label="Bỏ qua mục này" onPress={onSkip} /> : null}
          </>
        ) : (
          <>
            <GradientButton label={many && flow.index + 1 < flow.queue.length ? "Lưu ảnh, sang mục tiếp" : "Lưu ảnh"} onPress={onSave} />
            <SecondaryButton label={after ? "Lưu, chụp máy tiếp theo" : "Lưu, chụp tiếp ảnh SAU"} onPress={onMore} />
            <SecondaryButton label="Chụp lại" onPress={onShoot} />
          </>
        )}
      </View>
    </View>
  );
}

/** Camera sau ngay trong app: bấm nút tròn là chụp, sang luôn bước xem lại của app; góc trên có ảnh lần trước để canh đúng góc. */
function ShootView({ title, after, refUri, onTaken, onSystemCamera, onClose }: {
  title: string; after: boolean; refUri?: string; onTaken: (photo: AppPhoto) => void; onSystemCamera: () => void; onClose: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [permission, requestPermission] = useCameraPermissions();
  const [ready, setReady] = useState(false);
  const [shooting, setShooting] = useState(false);
  const [failed, setFailed] = useState(false);
  const [bigRef, setBigRef] = useState(false);
  const camera = useRef<CameraView>(null);
  useEffect(() => {
    if (permission && !permission.granted && permission.canAskAgain) void requestPermission();
  }, [permission, requestPermission]);
  const denied = failed || (permission !== null && !permission.granted && !permission.canAskAgain);
  const shoot = async () => {
    if (!camera.current || shooting) return;
    setShooting(true);
    try {
      const picture = await camera.current.takePictureAsync({ quality: 0.85, shutterSound: false });
      if (!picture?.uri) throw new Error("no photo");
      onTaken({ uri: picture.uri, w: picture.width || 4, h: picture.height || 3 });
    } catch { setFailed(true); } finally { setShooting(false); }
  };
  return (
    <View style={styles.camRoot}>
      {permission?.granted && !failed ? (
        <CameraView ref={camera} style={StyleSheet.absoluteFill} facing="back" mode="picture" onCameraReady={() => setReady(true)} onMountError={() => setFailed(true)} />
      ) : (
        <View style={styles.camCenter}>
          {denied ? (
            <>
              <Text style={styles.flowHint}>Không mở được camera trong app (chưa cho phép camera, hoặc máy không hỗ trợ).</Text>
              <GradientButton label="Dùng camera của máy" onPress={onSystemCamera} />
            </>
          ) : <LogoLoader size={56} stroke={4} variant="light" />}
        </View>
      )}
      <View style={[styles.camTop, { paddingTop: insets.top + space.xs }]}>
        <Pressable onPress={onClose} style={styles.camRound} accessibilityRole="button" accessibilityLabel="Đóng camera"><Glyph name="close" size={20} color="#fff" fillOpacity={0} /></Pressable>
        <View style={styles.flex}>
          <Text style={styles.camTitle} numberOfLines={1}>{title}</Text>
          <Text style={[styles.flowSide, after && styles.flowSideAfter, styles.camSide]}>{after ? "SAU · After" : "TRƯỚC · Before"}</Text>
        </View>
        {refUri ? (
          <Pressable onPress={() => setBigRef((v) => !v)} accessibilityRole="button" accessibilityLabel="Ảnh lần trước, bấm để phóng to">
            <Image source={{ uri: refUri }} style={bigRef ? styles.camRefBig : styles.camRef} contentFit="cover" />
            <Text style={styles.camRefText}>Lần trước</Text>
          </Pressable>
        ) : null}
      </View>
      <View style={[styles.camBottom, { paddingBottom: insets.bottom + space.lg }]}>
        <Pressable onPress={() => void shoot()} disabled={!ready || shooting} style={({ pressed }) => [styles.shutter, (pressed || shooting) && styles.shutterPressed, !ready && styles.dim]} accessibilityRole="button" accessibilityLabel="Chụp ảnh">
          <View style={[styles.shutterInner, after && styles.shutterAfter]} />
        </Pressable>
        <Pressable onPress={onSystemCamera} hitSlop={8} accessibilityRole="button"><Text style={styles.camAlt}>Dùng camera của máy</Text></Pressable>
      </View>
    </View>
  );
}

/** Hộp trượt từ dưới lên đơn giản. */
function Sheet({ visible, onClose, title, children }: { visible: boolean; onClose: () => void; title: string; children: React.ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <Modal supportedOrientations={MODAL_ORIENTATIONS} visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <Pressable style={styles.backdrop} onPress={onClose} accessibilityLabel="Đóng" />
      <View style={[styles.sheet, { paddingBottom: insets.bottom + space.md }]}>
        <View style={styles.handle} />
        <Text style={styles.sheetTitle}>{title}</Text>
        <ScrollView contentContainerStyle={styles.sheetBody} keyboardShouldPersistTaps="handled">{children}</ScrollView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  loadingBox: { paddingVertical: space.xl, alignItems: "center" },
  empty: { alignItems: "center", gap: space.xs, padding: space.lg },
  emptyTitle: { fontSize: text.body, fontFamily: fonts.bold, color: colors.navy, textAlign: "center" },
  emptyText: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.regular, color: colors.muted, textAlign: "center" },
  projectCard: { flexDirection: "row", alignItems: "center", gap: space.sm },
  flex: { flex: 1, minWidth: 0 },
  small: { fontSize: text.caption, lineHeight: 16, fontFamily: fonts.semibold, color: colors.faint },
  projectName: { fontSize: text.body, lineHeight: 22, fontFamily: fonts.bold, color: colors.navy },
  muted: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.regular, color: colors.muted },
  link: { fontSize: text.small, fontFamily: fonts.bold, color: colors.skyDeep },
  headCard: { gap: space.xs },
  reportRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  dateText: { fontSize: text.body, fontFamily: fonts.bold, color: colors.navy },
  draftPill: { fontSize: text.caption, fontFamily: fonts.bold, color: colors.warn, backgroundColor: colors.warnBg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, overflow: "hidden" },
  savedPill: { fontSize: text.caption, fontFamily: fonts.bold, color: "#0E7A4F", backgroundColor: "#E3F7EE", borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, overflow: "hidden" },
  dim: { opacity: 0.4 },
  label: { fontSize: text.caption, lineHeight: 16, fontFamily: fonts.semibold, color: colors.muted },
  input: { minHeight: 44, borderRadius: radius.control, borderWidth: 1, borderColor: colors.fieldLine, backgroundColor: colors.field, paddingHorizontal: space.sm, fontSize: text.body, fontFamily: fonts.medium, color: colors.ink },
  descInput: { fontSize: text.small, lineHeight: 18, paddingVertical: 8, minHeight: 56 },
  startCard: { gap: space.sm },
  startTitle: { fontSize: text.body, fontFamily: fonts.bold, color: colors.navy },
  hint: { fontSize: text.caption, lineHeight: 18, fontFamily: fonts.regular, color: colors.muted },
  bold: { fontFamily: fonts.bold, color: colors.navy },
  dayRow: { flexDirection: "row", alignItems: "center", gap: space.xs },
  dayBtn: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.skyTint, alignItems: "center", justifyContent: "center" },
  dayArrow: { fontSize: 18, lineHeight: 22, fontFamily: fonts.bold, color: colors.skyDeep },
  dayText: { fontSize: text.body, fontFamily: fonts.bold, color: colors.navy, minWidth: 96, textAlign: "center" },
  partBox: { gap: space.xs },
  refBox: { gap: space.xs, borderRadius: radius.control, borderWidth: 1, borderColor: "#F5C26B", backgroundColor: "#FFF7E6", padding: space.sm },
  refText: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.bold, color: colors.warn },
  missingBox: { borderColor: colors.badLine, backgroundColor: colors.badBg },
  missingText: { color: colors.bad },
  photoCard: { gap: space.xs },
  photoCardNeed: { borderWidth: 1.5, borderColor: "#D7263D", backgroundColor: "#FFF5F5" },
  photoHead: { flexDirection: "row", alignItems: "flex-start", gap: space.xs },
  num: { width: 32, height: 32, borderRadius: 16, backgroundColor: colors.skyDeep, alignItems: "center", justifyContent: "center", marginTop: 8 },
  numText: { fontSize: 15, lineHeight: 20, fontFamily: fonts.black, color: "#fff" },
  iconBtn: { width: 32, height: 32, borderRadius: 8, backgroundColor: colors.bg, alignItems: "center", justifyContent: "center", marginTop: 8 },
  newTag: { position: "absolute", left: 4, top: 4, fontSize: 10, fontFamily: fonts.bold, color: "#fff", backgroundColor: colors.orange, borderRadius: 6, paddingHorizontal: 5, overflow: "hidden" },
  thumbNeed: { borderStyle: "solid", borderColor: "#B3001B", backgroundColor: "#D7263D" },
  addText: { fontSize: 11, lineHeight: 14, fontFamily: fonts.bold, color: colors.skyDeep },
  needText: { color: "#fff" },
  backdrop: { ...StyleSheet.absoluteFill, backgroundColor: "rgba(11,31,102,0.45)" },
  sheet: { position: "absolute", left: 0, right: 0, bottom: 0, maxHeight: "88%", backgroundColor: "#fff", borderTopLeftRadius: radius.sheet, borderTopRightRadius: radius.sheet, paddingHorizontal: space.md, paddingTop: space.xs, alignSelf: "center", width: "100%", maxWidth: 560 },
  handle: { alignSelf: "center", width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: space.xs },
  sheetTitle: { fontSize: text.title, lineHeight: 28, fontFamily: fonts.bold, color: colors.navy, marginBottom: space.xs },
  sheetBody: { gap: space.sm, paddingBottom: space.sm },
  menuImg: { width: "100%", height: 240, borderRadius: radius.control, backgroundColor: colors.black },
  viewImg: { width: "100%", height: 320, borderRadius: radius.control, backgroundColor: colors.black },
  flow: { flex: 1, backgroundColor: colors.black, paddingHorizontal: space.md, gap: space.md },
  flowTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  flowStep: { fontSize: text.small, fontFamily: fonts.bold, color: colors.sky },
  flowStop: { fontSize: text.small, fontFamily: fonts.bold, color: "#fff" },
  flowIntro: { flex: 1, justifyContent: "center", alignItems: "center", gap: space.sm },
  flowNext: { fontSize: text.small, fontFamily: fonts.semibold, color: colors.faint, textTransform: "uppercase", letterSpacing: 1 },
  flowTitle: { fontSize: text.title, lineHeight: 30, fontFamily: fonts.black, color: "#fff", textAlign: "center" },
  flowSub: { fontSize: text.small, fontFamily: fonts.medium, color: colors.faint },
  flowRef: { width: "100%", flex: 1, maxHeight: 360, borderRadius: radius.control, borderWidth: 2, borderColor: "#F5A623" },
  flowHint: { fontSize: text.small, lineHeight: 20, fontFamily: fonts.regular, color: colors.faint, textAlign: "center" },
  flowPreview: { flex: 1, gap: space.xs },
  flowSmallTitle: { fontSize: text.small, fontFamily: fonts.bold, color: "#fff" },
  flowImg: { flex: 1, width: "100%", borderRadius: radius.control },
  flowActions: { gap: space.xs },
  zoomBar: { flexDirection: "row", alignItems: "center", gap: space.xs },
  zoomText: { minWidth: 64, textAlign: "center", fontSize: text.small, fontFamily: fonts.bold, color: colors.navy },
  bigCheck: { flexDirection: "row", alignItems: "center", gap: space.sm, borderRadius: radius.control, borderWidth: 1.5, borderColor: colors.fieldLine, backgroundColor: colors.field, padding: space.sm },
  bigCheckOn: { borderColor: "#0E9F6E", backgroundColor: "#E3F7EE" },
  bigCheckBox: { width: 36, height: 36, borderRadius: 8, borderWidth: 1.5, borderColor: colors.fieldLine, backgroundColor: "#fff", textAlign: "center", lineHeight: 34, fontSize: 20, fontFamily: fonts.bold, color: "#fff", overflow: "hidden" },
  bigCheckBoxOn: { backgroundColor: "#0E9F6E", borderColor: "#0E9F6E" },
  bigCheckText: { flex: 1, fontSize: text.body, fontFamily: fonts.bold, color: colors.navy },
  areaInput: { minHeight: 48, paddingVertical: 10, textAlignVertical: "top" },
  resultInput: { minHeight: 72 },
  navRow: { flexDirection: "row", gap: space.xs },
  memberCard: { gap: space.xs },
  memberHead: { flexDirection: "row", alignItems: "center", gap: space.xs },
  memberTitle: { fontSize: text.small, fontFamily: fonts.bold, color: colors.navy },
  addPerson: { borderRadius: radius.pill, backgroundColor: colors.skyTint, paddingHorizontal: 12, paddingVertical: 6 },
  addPersonText: { fontSize: text.small, fontFamily: fonts.bold, color: colors.skyDeep },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%", borderRadius: radius.pill, borderWidth: 1, borderColor: colors.fieldLine, backgroundColor: colors.field, paddingLeft: 12, paddingRight: 8, paddingVertical: 5 },
  chipText: { flexShrink: 1, fontSize: text.small, fontFamily: fonts.semibold, color: colors.ink },
  chipX: { fontSize: 16, lineHeight: 18, fontFamily: fonts.bold, color: colors.faint },
  errPill: { fontSize: text.caption, fontFamily: fonts.bold, color: colors.bad, backgroundColor: colors.badBg, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4, overflow: "hidden" },
  refBtn: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8, minHeight: 44, borderRadius: radius.control, borderWidth: 1, borderColor: "#F5C26B", backgroundColor: "#FFF7E6" },
  refBtnText: { fontSize: text.small, fontFamily: fonts.bold, color: colors.warn },
  pair: { gap: 6, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: 8 },
  pairHead: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  pairTitle: { fontSize: text.small, fontFamily: fonts.bold, color: colors.navy },
  pairRemove: { fontSize: text.caption, fontFamily: fonts.bold, color: colors.rose },
  pairTiles: { flexDirection: "row", gap: 8 },
  tileCol: { flex: 1, minWidth: 0, gap: 4, alignItems: "stretch" },
  sideLabel: { alignSelf: "flex-start", fontSize: 11, lineHeight: 14, fontFamily: fonts.black, color: "#fff", backgroundColor: "#64748B", borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2, overflow: "hidden", letterSpacing: 0.3 },
  sideAfter: { backgroundColor: "#0E9F6E" },
  tile: { width: "100%", aspectRatio: 4 / 3, borderRadius: 8, backgroundColor: colors.skyTint },
  tileEmpty: { borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.sky, alignItems: "center", justifyContent: "center", gap: 4 },
  libLink: { fontSize: 11, lineHeight: 16, fontFamily: fonts.semibold, color: colors.skyDeep, textAlign: "center" },
  addPair: { minHeight: 44, borderRadius: radius.control, borderWidth: 1.5, borderStyle: "dashed", borderColor: colors.sky, alignItems: "center", justifyContent: "center" },
  addPairText: { fontSize: text.small, fontFamily: fonts.bold, color: colors.skyDeep },
  flowSide: { fontSize: text.body, fontFamily: fonts.black, color: "#fff", backgroundColor: "#64748B", borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 4, overflow: "hidden" },
  flowSideAfter: { backgroundColor: "#0E9F6E" },
  camRoot: { flex: 1, backgroundColor: "#000" },
  camCenter: { flex: 1, alignItems: "center", justifyContent: "center", gap: space.md, padding: space.lg },
  camTop: { position: "absolute", top: 0, left: 0, right: 0, flexDirection: "row", alignItems: "flex-start", gap: space.sm, paddingHorizontal: space.md, paddingBottom: space.xs, backgroundColor: "rgba(0,0,0,0.35)" },
  camRound: { width: 40, height: 40, borderRadius: 20, backgroundColor: "rgba(0,0,0,0.45)", alignItems: "center", justifyContent: "center" },
  camTitle: { color: "#fff", fontSize: text.small, lineHeight: 20, fontFamily: fonts.bold },
  camSide: { alignSelf: "flex-start", marginTop: 4, fontSize: text.small, paddingVertical: 2 },
  camRef: { width: 72, height: 54, borderRadius: 6, borderWidth: 2, borderColor: "#F5A623" },
  camRefBig: { width: 200, height: 150, borderRadius: 8, borderWidth: 2, borderColor: "#F5A623" },
  camRefText: { color: "#F5A623", fontSize: 10, fontFamily: fonts.bold, textAlign: "center" },
  camBottom: { position: "absolute", left: 0, right: 0, bottom: 0, alignItems: "center", gap: space.sm, paddingTop: space.lg, backgroundColor: "rgba(0,0,0,0.35)" },
  shutter: { width: 76, height: 76, borderRadius: 38, borderWidth: 4, borderColor: "#fff", alignItems: "center", justifyContent: "center" },
  shutterInner: { width: 60, height: 60, borderRadius: 30, backgroundColor: "#64748B" },
  shutterAfter: { backgroundColor: "#0E9F6E" },
  shutterPressed: { transform: [{ scale: 0.92 }] },
  camAlt: { color: "#fff", fontSize: text.caption, fontFamily: fonts.semibold, textDecorationLine: "underline" },
});
