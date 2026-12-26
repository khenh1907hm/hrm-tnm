"use client";
import { useEffect, useState } from "react";
import { Presentation } from "lucide-react";
import { REPORT_TEMPLATES, reportTemplate } from "../../../modules/projects/reportTemplates";
import { errorMessage } from "../projects/projectShared";
import { SkeletonTable } from "../Skeleton";
import type { Notify } from "../Toast";
import * as api from "./monthlyReportApi";

/** Chọn mẫu PowerPoint của Báo cáo họp tháng cho dự án. Đặt ở tab Settings của dự án. */
export function ReportTemplateSettings(props: { projectId: string; setNotice: Notify }) {
  const { projectId, setNotice } = props;
  const [state, setState] = useState<{ id: string; canEdit: boolean } | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([api.getTemplate(projectId), api.canEdit(projectId)]).then(
      ([template, canEdit]) => { if (active) setState({ id: template.id, canEdit }); },
      (error: unknown) => { if (active) { setFailed(true); setNotice(errorMessage(error), "error"); } },
    );
    return () => { active = false; };
  }, [projectId, setNotice]);
  const pick = async (id: string) => {
    setBusy(true);
    try {
      await api.saveTemplate(projectId, id);
      setState((value) => (value ? { ...value, id } : value));
      setNotice(`Dự án dùng mẫu ${reportTemplate(id).name}.`, "success");
    } catch (error) { setNotice(errorMessage(error), "error"); } finally { setBusy(false); }
  };
  return (
    <section className="panel pj-section" aria-labelledby="ps-report-title">
      <div className="pj-section-head"><h2 id="ps-report-title"><Presentation className="ico" size={18} aria-hidden="true" /> Mẫu báo cáo tháng</h2></div>
      <p className="muted">Mẫu file PowerPoint khi xuất Monthly Report của dự án này. Dữ liệu nhập và file trong folder giống nhau cho mọi mẫu, đổi mẫu không mất dữ liệu.</p>
      {failed ? <p className="warn-text">Không tải được mẫu đang chọn.</p> : !state ? <SkeletonTable rows={1} /> : (
        <>
          <label className="field rt-select"><span>Mẫu đang dùng</span>
            <select value={state.id} disabled={!state.canEdit || busy} aria-describedby="ps-report-about" onChange={(event) => void pick(event.target.value)}>
              {REPORT_TEMPLATES.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
          <p id="ps-report-about" className="muted">{reportTemplate(state.id).description}</p>
        </>
      )}
    </section>
  );
}
