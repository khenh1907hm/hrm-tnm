"use client";
import { useMemo, useState } from "react";
import type { ReactNode } from "react";
import { FileUp } from "lucide-react";
import { systemClock, todayVN } from "../../../lib/clock";
import { COVER_SECTION_LABELS, type CoverImport, type CoverItem, type CoverSection } from "../../../modules/procurement-forms/coverImport";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { createFromCover, type CoverPm, type CoverStep } from "./coverCreate";
import type { OwnProjectCreator } from "./ownProjectCreator";
import { errorMessage } from "./projectShared";

const SECTIONS: readonly CoverSection[] = ["project", "contract", "budget", "boq"];
const STATUS_PILL = (item: CoverItem) => item.status === "ok" ? <span className="pill ok">Đã có</span> : item.status === "check" ? <span className="pill warn">Kiểm tra</span> : item.required ? <span className="pill bad">Phải nhập</span> : <span className="pill">Tùy chọn</span>;

/**
 * Nút "Import cover file" ở trang Dự án: một file Excel 3 sheet (báo giá, BoQ, Budget Sheet) → xem trước phần đọc được / phần phải nhập tay
 * → tạo dự án + Confirm Contract nháp + ngân sách nháp. Các nút "Nhập từ Excel" riêng của từng tab vẫn giữ nguyên.
 */
export function CoverImportModal(props: {
  store: ProjectStore; selfPm: OwnProjectCreator | null; onClose: () => void; onOpenProject: (project: Project) => void;
  /** Ô chọn PM (dùng lại bộ chọn nhân sự của form Tạo dự án). */
  pmPicker: (onPick: (pm: CoverPm | null) => void, required: boolean) => ReactNode;
}) {
  const { store, selfPm } = props;
  const today = todayVN(systemClock);
  const purchase = useMemo(() => getPurchaseStore(store.mode), [store.mode]);
  const [fileName, setFileName] = useState("");
  const [cover, setCover] = useState<CoverImport | null>(null);
  const [code, setCode] = useState("");
  const [name, setName] = useState("");
  const [address, setAddress] = useState("");
  const [pm, setPm] = useState<CoverPm | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ project: Project; steps: CoverStep[] } | null>(null);

  const read = async (file: File) => {
    setBusy(true); setError("");
    try {
      const { parseCoverWorkbook } = await import("../../../modules/procurement-forms/coverImport");
      const result = await parseCoverWorkbook(await file.arrayBuffer(), await purchase.costCodes());
      setCover(result); setFileName(file.name); setCode(result.project.code); setName(result.project.name); setAddress(result.project.address);
    } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  const create = async () => {
    if (!cover) return;
    if (!code.trim() || !name.trim()) { setError("Nhập mã và tên dự án."); return; }
    if (!address.trim()) { setError("Nhập địa chỉ công trình (dùng làm nơi giao hàng của đơn mua cho dự án)."); return; }
    if (selfPm && !pm) { setError("Chọn PM của dự án."); return; }
    setBusy(true); setError("");
    try { setDone(await createFromCover({ store, purchase, cover, today, code, name, address, pm, selfPm })); } catch (caught) { setError(errorMessage(caught)); } finally { setBusy(false); }
  };

  const counts = cover ? {
    ok: cover.items.filter((item) => item.status === "ok").length,
    check: cover.items.filter((item) => item.status === "check").length,
    required: cover.items.filter((item) => item.status === "manual" && item.required).length,
    optional: cover.items.filter((item) => item.status === "manual" && !item.required).length,
  } : null;

  const table = (items: readonly CoverItem[]) => SECTIONS.map((section) => {
    const rows = items.filter((item) => item.section === section);
    if (!rows.length) return null;
    return (
      <div key={section} className="ci-group">
        <h3>{COVER_SECTION_LABELS[section]}</h3>
        <div className="table-scroll"><table className="pj-table ci-table"><tbody>
          {rows.map((item) => <tr key={item.label} style={{ cursor: "default" }}><td>{STATUS_PILL(item)}</td><td><b>{item.label}</b></td><td>{item.value}</td><td className="muted">{item.note}</td></tr>)}
        </tbody></table></div>
      </div>
    );
  });

  // Màn hình kết quả: việc còn phải làm tay, phải nhập trước rồi tùy chọn
  const todo = cover ? [
    ...(pm ? [] : [{ section: "project", label: "PM của dự án", status: "manual", value: "", note: "Chọn ở Sửa dự án (hoặc tab Settings).", required: false } satisfies CoverItem]),
    ...cover.items.filter((item) => item.status !== "ok").sort((a, b) => Number(Boolean(b.required)) - Number(Boolean(a.required)) || (a.status === "manual" ? 0 : 1) - (b.status === "manual" ? 0 : 1)),
  ] : [];

  return (
    <div className="modal-backdrop" role="presentation" onKeyDown={(event) => { if (event.key === "Escape" && !busy) props.onClose(); }}>
      <section className="modal-card ci-card" role="dialog" aria-modal="true" aria-labelledby="ci-title">
        <header><h2 id="ci-title"><FileUp className="ico" size={18} aria-hidden="true" /> Import cover file</h2><button type="button" className="close" aria-label="Đóng" disabled={busy} onClick={props.onClose}>×</button></header>
        <div className="ci-body">
          {!cover && (
            <>
              <p className="muted">Chọn file Excel gồm 3 sheet: báo giá TNM gửi khách (cover), BoQ chi tiết và Budget Sheet (P-COST-03). Hệ thống đọc, cho bạn xem phần nào đã điền được và phần nào phải nhập tay, rồi mới tạo dự án, Confirm Contract nháp và ngân sách nháp. Chưa lưu gì khi chưa bấm Tạo.</p>
              <label className="button primary"><FileUp className="ico" size={16} aria-hidden="true" /> {busy ? "Đang đọc…" : "Chọn file .xlsx"}
                <input type="file" accept=".xlsx" hidden disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void read(file); }} />
              </label>
            </>
          )}
          {cover && counts && !done && (
            <>
              <p className="muted"><b>{fileName}</b>: báo giá <b>{cover.sheets.quote ?? "—"}</b> · BoQ <b>{cover.sheets.boq ?? "—"}</b> · budget <b>{cover.sheets.budget ?? "—"}</b></p>
              <div className="ci-counts">
                <span className="pill ok">{counts.ok} đã có</span><span className="pill warn">{counts.check} cần kiểm tra</span><span className="pill bad">{counts.required} phải nhập tay</span><span className="pill">{counts.optional} tùy chọn</span>
              </div>
              <div className="form-grid ci-form">
                <label className="field"><span>Mã dự án *</span><input value={code} maxLength={40} onChange={(event) => setCode(event.target.value)} /></label>
                <label className="field"><span>Tên dự án *</span><input value={name} maxLength={300} onChange={(event) => setName(event.target.value)} /></label>
                <label className="field" style={{ gridColumn: "1 / -1" }}><span>Địa chỉ công trình *</span><input value={address} maxLength={300} placeholder="Số nhà / lô, đường, KCN, tỉnh / thành" onChange={(event) => setAddress(event.target.value)} /></label>
                {props.pmPicker(setPm, Boolean(selfPm))}
              </div>
              {table(cover.items)}
            </>
          )}
          {done && cover && (
            <>
              <p><b>Đã tạo dự án {done.project.code}.</b> Dự án đang ở trạng thái Lập kế hoạch, Confirm Contract và ngân sách là bản nháp chưa gửi ký.</p>
              <ul className="ci-steps">{done.steps.map((step) => <li key={step.label}><span className={`pill ${step.ok ? "ok" : "bad"}`}>{step.ok ? "Xong" : "Lỗi"}</span> {step.label}{step.detail ? <small className="muted"> · {step.detail}</small> : null}</li>)}</ul>
              <h3 className="ci-todo-title">Còn phải làm tay ({todo.length})</h3>
              {table(todo)}
            </>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <footer>
          {done
            ? <><button type="button" className="button" onClick={props.onClose}>Đóng</button><button type="button" className="button primary" onClick={() => props.onOpenProject(done.project)}>Mở dự án</button></>
            : <><button type="button" className="button" disabled={busy} onClick={props.onClose}>Hủy</button>
              {cover && <><button type="button" className="button" disabled={busy} onClick={() => { setCover(null); setError(""); }}>Chọn file khác</button><button type="button" className="button primary" disabled={busy} onClick={() => void create()}>{busy ? "Đang tạo…" : "Tạo dự án"}</button></>}</>}
        </footer>
      </section>
    </div>
  );
}
