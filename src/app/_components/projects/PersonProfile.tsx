"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createHrApp } from "../../../app-core/createHrApp";
import { systemClock } from "../../../lib/clock";
import { randomIds } from "../../../lib/ids";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { can, type Actor } from "../../../modules/auth/permissions";
import type { CertificateChecklistRow, CertificateChecklistSummary } from "../../../modules/certificates/checklist";
import type { CertificateTypeRecord } from "../../../modules/certificate-types/types";
import type { Certificate, FileRef } from "../../../modules/certificates/types";
import type { Employee } from "../../../modules/employees/types";
import type { ProjectPerson } from "../../../modules/projects/projectPeople";
import { createSupabaseRepositories } from "../../../repositories/supabase/createSupabaseRepositories";
import { ExportExcelModal } from "../../ExportExcelModal";
import { CertificateFolderExportModal } from "../CertificateFolderExportModal";
import { EmployeeDetailView } from "../EmployeeDetailView";
import { FilePreviewModal, type PreviewFile } from "../FilePreviewModal";
import { createStorageFileStore, type FileFolder } from "../fileStore";
import { routePath } from "../routes";
import { SkeletonDetail } from "../Skeleton";
import type { Notify } from "../Toast";
import { useReportTemplates } from "../useReportTemplates";
import { certificateRefs, extraRefs } from "./ProjectDossierExport";
import type { EmployeeSource } from "./projectShared";

type Loaded = { employee: Employee; certificates: Certificate[]; rows: CertificateChecklistRow[]; summary: CertificateChecklistSummary; types: CertificateTypeRecord[] };
const nothing = () => undefined;

/**
 * Hồ sơ một người mở ngay trong dự án: đúng trang chi tiết và các nút xuất của mục Nhân sự, chỉ xem.
 * Có quyền xem nhân sự thì mở được mọi người; PM, kỹ sư, Chỉ huy trưởng thì máy chủ chỉ cho đọc người có trên sơ đồ tổ chức đã lưu.
 */
export function PersonProfile(props: { person: ProjectPerson; facts: readonly (readonly [string, string])[]; actor: Actor; isLead: boolean; employees: EmployeeSource; setNotice: Notify; onBack: () => void }) {
  const { person, setNotice } = props;
  const client = getSupabaseClient();
  const source = props.employees?.profileApp;
  const app = useMemo(() => source ?? (client && props.isLead ? createHrApp({ clock: systemClock, ids: randomIds(), repositories: createSupabaseRepositories(client) }) : null), [source, client, props.isLead]);
  // Trong dự án chỉ xem và xuất: bỏ mọi quyền sửa. Có mục Nhân sự thì quyền xuất theo tài khoản
  const exports = source ? can(props.actor, "export") : true;
  const actor = useMemo<Actor>(() => ({ id: props.actor.id, role: "employee", access: exports ? ["employees.view", "employees.export"] : ["employees.view"] }), [props.actor.id, exports]);
  const onError = useCallback((message: string) => setNotice(message, "error"), [setNotice]);
  const [templates] = useReportTemplates(client, onError);
  const fileStore = useMemo(() => client ? createStorageFileStore(client) : null, [client]);
  const files = useRef<Record<string, File>>({});
  const [loaded, setLoaded] = useState<Loaded | null | undefined>(undefined);
  const [dialog, setDialog] = useState<{ kind: "excel" | "pdf" | "certs"; files: Record<string, File> } | null>(null);
  const [preview, setPreview] = useState<PreviewFile | null>(null);
  const employeeId = person.employeeId;

  useEffect(() => {
    let active = true;
    const read = async (): Promise<Loaded | null> => {
      if (!app || !employeeId) return null;
      const found = await app.employees.get(actor, employeeId);
      if (!found.ok) return null;
      const [certificates, checklist, types] = await Promise.all([app.certificates.listByEmployee(actor, employeeId), app.certificates.checklist(actor, employeeId), app.certificateTypes.list(actor)]);
      return {
        employee: found.value, certificates: certificates.ok ? certificates.value : [], rows: checklist.ok ? checklist.value.rows : [],
        summary: checklist.ok ? checklist.value.summary : { missing: 0, expiring: 0, expired: 0 }, types: types.ok ? types.value : [],
      };
    };
    void read().then((value) => { if (active) setLoaded(value); }, () => { if (active) { setLoaded(null); setNotice("Không tải được hồ sơ nhân sự.", "error"); } });
    return () => { active = false; };
  }, [app, actor, employeeId, setNotice]);
  useEffect(() => () => { if (preview) URL.revokeObjectURL(preview.url); }, [preview]);

  const ensure = async (refs: readonly { id: string; name: string; folder: FileFolder }[]) => {
    const missing = fileStore ? refs.filter((ref) => !files.current[ref.id]) : [];
    const found = await Promise.all(missing.map(async (ref) => [ref.id, await fileStore!.get(ref.folder, ref.id, ref.name)] as const));
    for (const [id, file] of found) if (file) files.current[id] = file;
    return { ...files.current };
  };
  const fetchOne = async (file: FileRef, folder: FileFolder) => (await ensure([{ id: file.id, name: file.name, folder }]))[file.id] ?? null;
  const openExport = async (kind: "excel" | "pdf") => {
    if (!loaded) return;
    setDialog({ kind, files: await ensure([...certificateRefs(loaded.certificates), ...extraRefs(loaded.employee)]) });
  };
  const showFile = async (file: FileRef) => {
    const binary = await fetchOne(file, "certificates");
    if (!binary) { setNotice("Không tải được tệp này.", "error"); return; }
    setPreview({ name: file.name, mime: file.mime, url: URL.createObjectURL(binary) });
  };

  if (loaded === undefined) return <SkeletonDetail label="Đang tải hồ sơ…" />;
  const inProject = (
    <section className="panel detail-panel">
      <h2>Trong dự án này</h2>
      <dl>{props.facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {loaded && source && can(props.actor, "employeeWrite") && <a className="button" href={routePath("employees", loaded.employee.id)}>Sửa hồ sơ ở mục Nhân sự</a>}
    </section>
  );
  if (!loaded) return (
    <div>
      <button type="button" className="back-button" onClick={props.onBack}>← Quay lại danh sách</button>
      <div className="page-head"><div><h1>{person.name}</h1><p>{[person.code, person.title].filter(Boolean).join(" · ")}</p></div></div>
      {inProject}
      <p className="muted">{!employeeId ? "Ô này trên sơ đồ tổ chức chỉ ghi tên, chưa gắn hồ sơ nhân sự. Mở Sơ đồ & thành viên, bấm vào ô rồi chọn đúng người và lưu sơ đồ để xem và xuất được hồ sơ."
        : source ? "Không tìm thấy hồ sơ nhân sự của người này."
        : props.isLead ? "Chưa mở được hồ sơ chi tiết: người này cần có trên sơ đồ tổ chức đã lưu của dự án."
        : "Hồ sơ chi tiết và xuất hồ sơ chỉ dành cho PM, kỹ sư, Chỉ huy trưởng của dự án và người có quyền xem Nhân sự."}</p>
    </div>
  );
  return (
    <div>
      <EmployeeDetailView app={app!} actor={actor} employee={loaded.employee} checklistRows={loaded.rows} checklistSummary={loaded.summary} employeeCertificates={loaded.certificates} certificateTypes={loaded.types}
        hideReveal={!source} setNotice={setNotice} onBack={props.onBack} loadPhoto={(file) => fetchOne(file, "employees")} onShowFile={(file) => void showFile(file)}
        onExportCertificates={() => setDialog({ kind: "certs", files: {} })} onExportExcel={() => void openExport("excel")} onExportPdf={() => void openExport("pdf")}
        onEdit={nothing} onSetActive={async () => undefined} onArchive={nothing} onRestore={nothing} onCertificateForm={nothing} onRenewCertificate={nothing} onArchiveCertificate={nothing} onRestoreCertificate={nothing} />
      {inProject}
      {dialog?.kind === "certs" && <CertificateFolderExportModal app={app!} actor={actor} employees={[loaded.employee]} sessionFiles={{}} ensureFiles={(certificates) => ensure(certificateRefs(certificates))} setNotice={setNotice} onClose={() => setDialog(null)} />}
      {dialog && dialog.kind !== "certs" && <ExportExcelModal key={templates.length ? "ready" : "empty"} employee={loaded.employee} pdfOnly={dialog.kind === "pdf"} templates={templates} app={app!} actor={actor} certificates={loaded.certificates} sessionFiles={dialog.files}
        loadSignatureFile={(file) => fetchOne(file, "signatures")} setNotice={setNotice} onClose={() => setDialog(null)} onGoToTemplatesConfig={() => setDialog(null)} />}
      {preview && <FilePreviewModal file={preview} onClose={() => setPreview(null)} />}
    </div>
  );
}
