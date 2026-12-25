"use client";
import { useEffect, useMemo, useState } from "react";
import { FileUp } from "lucide-react";
import type { CoverImport } from "../../../modules/procurement-forms/coverImport";
import { coverInfo, planCoverUpdate, type CoverChange, type CoverPlan, type CoverTarget } from "../../../modules/procurement-forms/coverUpdate";
import { projectCodeKey } from "../../../modules/projects/rules";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import type { Notify } from "../Toast";
import { contractFiles, filesAvailable, type Attachment } from "../purchases/purchaseFiles";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { updateFromCover, type CoverParts, type CoverStep } from "./coverCreate";
import { coverFiles } from "./coverFiles";
import { errorMessage } from "./projectShared";

const say = (error: unknown) => error instanceof Error && /\s/.test(error.message) ? error.message : errorMessage(error);
/** Tệp Excel đính kèm kiểu cũ (tải rời vào lần nháp) mà thật ra là cover: để lại thì PDF gộp hai cover. */
async function oldCoversIn(contractId: string, projectId: string): Promise<Attachment[]> {
  const items = (await contractFiles.list(contractId)).filter((item) => /\.xlsx$/i.test(item.fileName) && !item.path.startsWith(`${projectId}/`));
  const { parseCoverWorkbook } = await import("../../../modules/procurement-forms/coverImport");
  const found = await Promise.all(items.map((item) => contractFiles.download(item).then(parseCoverWorkbook).then((cover) => cover.sheets.quote !== null, () => false)));
  return items.filter((_, index) => found[index]);
}

/** Import cover lên dự án đã có: xem cái gì đổi, chọn phần cần cập nhật, rồi mới lưu. */
export function CoverUpdateModal(props: {
  store: ProjectStore; project: Project; canEditProject: boolean; setNotice: Notify; onClose: () => void; onDone: () => void;
  /** File đã đọc ở nơi chọn file. */
  initial: { cover: CoverImport; file: File };
}) {
  const { store, project } = props;
  const { cover, file } = props.initial;
  const purchase = useMemo(() => getPurchaseStore(store.mode), [store.mode]);
  const [plan, setPlan] = useState<CoverPlan | null>(null);
  const [old, setOld] = useState<Attachment[]>([]);
  const [dropOld, setDropOld] = useState(true);
  const [parts, setParts] = useState<CoverParts>({ project: true, contract: true, budget: true });
  const [steps, setSteps] = useState<CoverStep[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    void (async () => {
      const [contracts, sheets] = await Promise.all([purchase.listContracts(project.id), purchase.listBudgetSheets(project.id)]);
      const next = planCoverUpdate(cover, { project, contracts, sheets });
      const { target } = next.contract;
      const found = target.mode === "edit" && filesAvailable() ? await oldCoversIn(target.item.id, project.id) : [];
      if (active) { setOld(found); setPlan(next); }
    })().catch((caught: unknown) => { if (active) setError(say(caught)); });
    return () => { active = false; };
  }, [purchase, project, cover]);

  const apply = async () => {
    if (!plan) return;
    setBusy(true); setError("");
    try {
      const done = await updateFromCover({
        store, purchase, cover, project, plan, storeCover: (id) => coverFiles.save(id, file, coverInfo(cover)),
        parts: { project: parts.project && props.canEditProject && plan.project.changes.length > 0, contract: parts.contract && plan.contract.changes.length > 0, budget: parts.budget && plan.budget.changes.length > 0 },
      });
      if (dropOld) for (const item of old) {
        try { await contractFiles.remove(item); done.push({ label: `Gỡ cover cũ ${item.fileName}`, ok: true }); } catch (caught) { done.push({ label: `Gỡ cover cũ ${item.fileName}`, ok: false, detail: say(caught) }); }
      }
      setSteps(done);
    } catch (caught) { setError(say(caught)); } finally { setBusy(false); }
  };
  const close = steps ? props.onDone : props.onClose;
  const otherCode = cover.project.code && projectCodeKey(cover.project.code) !== projectCodeKey(project.code);

  const where = (target: CoverTarget<{ revision: number }>) => target.mode === "edit" ? `ghi vào lần ${target.item.revision} đang soạn` : target.mode === "new" ? (target.item ? `lần ${target.item.revision} đã duyệt, sẽ lập lần ${target.item.revision + 1} nháp` : "sẽ lập lần 1 nháp") : "";
  const group = (key: keyof CoverParts, title: string, changes: readonly CoverChange[], note: string, blocked = "") => (
    <div className="ci-box">
      <h3>{changes.length > 0 && !blocked ? <label className="ci-pick"><input type="checkbox" disabled={busy} checked={parts[key]} onChange={(event) => setParts({ ...parts, [key]: event.target.checked })} /> {title} <small className="muted">{note}</small></label> : title}</h3>
      {!changes.length ? <p className="muted">Không có gì thay đổi.</p> : <>
        {blocked && <p className="warn-text">{blocked}</p>}
        <div className="table-scroll"><table className="pj-table ci-table"><thead><tr><th>Mục</th><th>Đang lưu</th><th>Theo cover mới</th></tr></thead><tbody>
          {changes.map((change, index) => <tr key={`${change.label}-${index}`} style={{ cursor: "default" }}><td>{change.label}</td><td className="muted">{change.from || "—"}</td><td><b>{change.to}</b></td></tr>)}
        </tbody></table></div></>}
    </div>
  );

  return (
    <div className="modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape" && !busy) close(); }}>
      <section className="modal-card ci-card" role="dialog" aria-modal="true" aria-labelledby="cu-title">
        <header><h2 id="cu-title"><FileUp className="ico" size={18} aria-hidden="true" /> Cập nhật cover {project.code}</h2><button type="button" className="close" aria-label="Đóng" disabled={busy} onClick={close}>×</button></header>
        <div className="ci-body">
          {!steps && <p className="muted"><b>{file.name}</b> sẽ thành cover hiện hành của dự án. Bản cũ vẫn giữ trong danh sách để xem lại.</p>}
          {otherCode && !steps && <p className="warn-text">File ghi số dự án {cover.project.code}, khác dự án {project.code}. Kiểm tra lại trước khi cập nhật.</p>}
          {(!cover.sheets.quote || !cover.sheets.boq) && !steps && <p className="warn-text">File thiếu tờ {[!cover.sheets.quote && "Cover (báo giá)", !cover.sheets.boq && "Detail (BoQ)"].filter(Boolean).join(" và ")}. Cover và Detail phải nằm cùng một file.</p>}
          {!plan && !error && <p className="muted" role="status">Đang so với dữ liệu đang lưu…</p>}
          {plan && !steps && <>
            {group("project", "Thông tin dự án", plan.project.changes, "", props.canEditProject ? "" : "Bạn không sửa được thông tin dự án, phần này không đổi.")}
            {group("contract", "Confirm Contract", plan.contract.changes, where(plan.contract.target), plan.contract.target.mode === "locked" ? `Lần ${plan.contract.target.item.revision} đang ký duyệt nên giữ nguyên nội dung và cover lúc gửi. Bị trả về thì import lại để cập nhật.` : "")}
            {group("budget", "Ngân sách theo mã", plan.budget.changes, where(plan.budget.target), plan.budget.target.mode === "locked" ? `Lần ${plan.budget.target.item.revision} đang ký duyệt nên giữ nguyên.` : "")}
            {old.length > 0 && <label className="ci-pick"><input type="checkbox" disabled={busy} checked={dropOld} onChange={(event) => setDropOld(event.target.checked)} /> <span>Xóa cover cũ đang đính kèm rời ở lần nháp để PDF không bị trùng: <b>{old.map((item) => item.fileName).join(", ")}</b></span></label>}
          </>}
          {steps && <ul className="ci-steps">{steps.map((step) => <li key={step.label}><span className={`pill ${step.ok ? "ok" : "bad"}`}>{step.ok ? "Xong" : "Lỗi"}</span> {step.label}{step.detail ? <small className="muted"> · {step.detail}</small> : null}</li>)}</ul>}
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <footer>{steps ? <button type="button" className="button primary" onClick={close}>Xong</button> : <><button type="button" className="button" disabled={busy} onClick={close}>Hủy</button><button type="button" className="button primary" disabled={busy || !plan} onClick={() => void apply()}>{busy ? "Đang cập nhật…" : "Cập nhật theo cover"}</button></>}</footer>
      </section>
    </div>
  );
}
