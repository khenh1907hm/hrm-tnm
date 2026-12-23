"use client";
import { useCallback, useEffect, useState } from "react";
import { Trash2, UserCheck } from "lucide-react";
import { EmployeePicker } from "../projects/ProjectsPage";
import type { EmployeeSource } from "../projects/projectShared";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import * as api from "./inspectionApi";

/** Người được lập Báo cáo công trình (chung cho mọi dự án): Sếp (Giám đốc) hoặc Admin chỉ định. Đặt ở tab Settings của dự án. */
export function InspectorSettings(props: { employees: EmployeeSource; setNotice: Notify }) {
  const [list, setList] = useState<{ employeeId: string; code: string; name: string }[] | null>(null);
  const [pickerKey, setPickerKey] = useState(0);
  const load = useCallback(() => api.listInspectors().then(setList, () => setList([])), []);
  useEffect(() => {
    let active = true;
    void api.listInspectors().then((value) => { if (active) setList(value); }, () => { if (active) setList([]); });
    return () => { active = false; };
  }, []);
  return (
    <section className="panel pj-section">
      <h2><UserCheck className="ico" size={18} aria-hidden="true" /> Người lập Báo cáo công trình</h2>
      <p className="muted">Những người này (và Giám đốc, Admin) được đi công trường lập báo cáo lỗi, áp dụng cho mọi dự án. Chỉ Giám đốc hoặc Admin chỉnh được danh sách.</p>
      {!list ? <SkeletonTable rows={2} /> : <ul className="file-chips">{list.map((item) => <li key={item.employeeId} className="file-chip">{item.name || item.employeeId}{item.code ? ` · ${item.code}` : ""} <button type="button" className="link-button" aria-label={`Bỏ ${item.name}`} onClick={() => void api.removeInspector(item.employeeId).then(load, (error: unknown) => props.setNotice(error instanceof Error ? error.message : "Không bỏ được.", "error"))}><Trash2 size={13} aria-hidden="true" /></button></li>)}
        {!list.length && <li><small className="muted">Chưa có ai (chỉ Giám đốc, Admin lập được).</small></li>}</ul>}
      <EmployeePicker key={pickerKey} label="Thêm người lập báo cáo" source={props.employees} exclude={new Set((list ?? []).map((item) => item.employeeId))} onPick={(option) => {
        if (!option) return;
        void api.addInspector(option.id).then(() => { setPickerKey((value) => value + 1); void load(); props.setNotice(`Đã thêm ${option.name}.`, "success"); }, (error: unknown) => props.setNotice(error instanceof Error ? error.message : "Không thêm được.", "error"));
      }} />
    </section>
  );
}
