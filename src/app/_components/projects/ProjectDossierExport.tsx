"use client";
import { isWorking } from "../../../modules/employees/types";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createHrApp } from "../../../app-core/createHrApp";
import { systemClock } from "../../../lib/clock";
import { randomIds } from "../../../lib/ids";
import { getSupabaseClient } from "../../../lib/supabase/client";
import type { Actor } from "../../../modules/auth/permissions";
import type { Certificate } from "../../../modules/certificates/types";
import type { Employee } from "../../../modules/employees/types";
import { photoRef } from "../../../modules/employees/photo";
import { createSupabaseRepositories } from "../../../repositories/supabase/createSupabaseRepositories";
import { BatchExportModal } from "../BatchExportModal";
import { CertificateFolderExportModal } from "../CertificateFolderExportModal";
import { createStorageFileStore, type FileFolder } from "../fileStore";
import type { Notify } from "../Toast";
import { useReportTemplates } from "../useReportTemplates";
import type { EmployeeSource } from "./projectShared";

export type DossierRequest = { employeeIds: readonly string[]; withProfile: boolean };

/** Tệp cần có trước khi xuất: tệp của chứng chỉ, ảnh và tệp kèm hồ sơ. */
export const certificateRefs = (certificates: readonly Certificate[]) => certificates
  .flatMap((certificate) => [...(certificate.document ? [certificate.document] : []), ...certificate.supplementaryFiles.map((item) => item.file)])
  .map((file) => ({ id: file.id, name: file.name, folder: "certificates" as const }));
export const extraRefs = (employee: Employee) => [...Object.values(employee.extraFiles ?? {}), ...[photoRef(employee.photo)].filter((file) => file !== null)]
  .map((file) => ({ id: file.id, name: file.name, folder: "employees" as const }));

/**
 * Xuất hồ sơ / chứng chỉ cho kỹ sư, PM, Chỉ huy trưởng của dự án không có mục Nhân sự: dùng đúng hộp xuất bên Nhân sự,
 * máy chủ chỉ cho đọc hồ sơ của người có trên sơ đồ tổ chức các dự án mình làm (không sửa được).
 */
export function ProjectDossierExport(props: { request: DossierRequest; actor: Actor; setNotice: Notify; onClose: () => void }) {
  const { request, setNotice, onClose } = props;
  const client = getSupabaseClient()!;
  const app = useMemo(() => createHrApp({ clock: systemClock, ids: randomIds(), repositories: createSupabaseRepositories(client) }), [client]);
  const actor = useMemo<Actor>(() => ({ id: props.actor.id, role: "employee", access: ["employees.view", "employees.export"] }), [props.actor.id]);
  const onError = useCallback((message: string) => setNotice(message, "error"), [setNotice]);
  const [templates] = useReportTemplates(client, onError);
  const [employees, setEmployees] = useState<Employee[] | null>(null);
  const files = useRef<Record<string, File>>({});
  const fileStore = useMemo(() => createStorageFileStore(client), [client]);

  useEffect(() => {
    let active = true;
    void Promise.all(request.employeeIds.map((id) => app.employees.get(actor, id))).then((results) => {
      if (!active) return;
      const found = results.flatMap((result) => result.ok && isWorking(result.value) ? [result.value] : []);
      if (!found.length) { setNotice("Chưa đọc được hồ sơ. Hãy lưu sơ đồ tổ chức trước rồi xuất lại.", "error"); onClose(); return; }
      if (found.length < request.employeeIds.length) setNotice(`${request.employeeIds.length - found.length} người bị bỏ qua: không còn làm, hồ sơ đã lưu trữ, hoặc sơ đồ chưa lưu.`);
      setEmployees(found);
    }, () => { if (active) { setNotice("Không mở được hộp xuất hồ sơ.", "error"); onClose(); } });
    return () => { active = false; };
  }, [app, actor, request, setNotice, onClose]);

  /** Tải các tệp còn thiếu (chứng chỉ, ảnh, tệp kèm hồ sơ) trước khi xuất. */
  const ensure = async (refs: readonly { id: string; name: string; folder: FileFolder }[]) => {
    const missing = refs.filter((ref) => !files.current[ref.id]);
    const loaded = await Promise.all(missing.map(async (ref) => [ref.id, await fileStore.get(ref.folder, ref.id, ref.name)] as const));
    for (const [id, file] of loaded) if (file) files.current[id] = file;
    return { ...files.current };
  };
  if (!employees || (request.withProfile && !templates.length)) return null;
  return request.withProfile
    ? <BatchExportModal app={app} actor={actor} employees={employees} templates={templates} sessionFiles={{}} ensureFiles={(certificates, employee) => ensure([...certificateRefs(certificates), ...extraRefs(employee)])} setNotice={setNotice} onClose={onClose} onGoToTemplates={onClose} />
    : <CertificateFolderExportModal app={app} actor={actor} employees={employees} sessionFiles={{}} ensureFiles={(certificates) => ensure(certificateRefs(certificates))} setNotice={setNotice} onClose={onClose} />;
}

/** Xuất cho nhiều người trong dự án: có mục Nhân sự thì dùng hộp xuất ở đó; PM, kỹ sư, Chỉ huy trưởng dùng hộp xuất riêng của dự án. Đặt `dialog` vào trang. */
export function useProjectPeopleExport(props: { employees: EmployeeSource; isLead: boolean; actor: Actor; setNotice: Notify }): { source: EmployeeSource; dialog: ReactNode } {
  const { employees, isLead } = props;
  const [request, setRequest] = useState<DossierRequest | null>(null);
  const close = useCallback(() => setRequest(null), []);
  const source: EmployeeSource = !employees?.exportPeople && isLead && getSupabaseClient()
    ? { search: async () => [], exportPeople: async (ids, withProfile) => { setRequest({ employeeIds: ids, withProfile }); return ids.length; } }
    : employees;
  return { source, dialog: request && <ProjectDossierExport request={request} actor={props.actor} setNotice={props.setNotice} onClose={close} /> };
}
