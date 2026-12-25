"use client";
import { useEffect, useState } from "react";
import { Download, FileSpreadsheet, FileUp } from "lucide-react";
import type { CoverImport } from "../../../modules/procurement-forms/coverImport";
import { formatVnd } from "../../../modules/projects/cost";
import type { ProjectStore } from "../../../modules/projects/store";
import type { Project } from "../../../modules/projects/types";
import type { Notify } from "../Toast";
import { downloadBytes } from "../purchases/FormExport";
import { formatSize } from "../purchases/purchaseFiles";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { CoverSheets } from "./CoverSheets";
import { CoverUpdateModal } from "./CoverUpdateModal";
import { coverFiles, type StoredCover } from "./coverFiles";
import { canPrepareContract } from "./ownProjectCreator";
import { errorMessage, type ProjectViewer } from "./projectShared";

const day = (date: string | null | undefined) => date ? `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}` : "";
const say = (error: unknown) => error instanceof Error && /\s/.test(error.message) ? error.message : errorMessage(error);

/** Cover & Detail của dự án, nằm dưới phần đính kèm ở Confirm Contract và Budget Sheet: cùng một bản lưu, thả cover mới ở đâu cũng được; chọn có kèm vào PDF hay không. */
export function CoverPanel(props: { store: ProjectStore; project: Project; viewer: ProjectViewer; include: boolean; onInclude: (next: boolean) => void; setNotice: Notify; onUpdated: () => void }) {
  const { project, setNotice } = props;
  const [covers, setCovers] = useState<StoredCover[] | null>(null);
  const [failed, setFailed] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [reading, setReading] = useState(false);
  const [picked, setPicked] = useState<{ cover: CoverImport; file: File } | null>(null);
  useEffect(() => {
    let active = true;
    void coverFiles.list(project.id).then((list) => { if (active) { setCovers(list); setFailed(""); } }, (error: unknown) => { if (active) setFailed(say(error)); });
    return () => { active = false; };
  }, [project.id, attempt]);

  // Chế độ thật: hỏi máy chủ (cùng quyền với lúc lưu cover); demo: PM, CHT hoặc người quản lý dự án
  const [allowed, setAllowed] = useState(false);
  useEffect(() => {
    if (props.store.mode !== "live") return;
    let active = true;
    void canPrepareContract(project.id).then((value) => { if (active) setAllowed(value === true); });
    return () => { active = false; };
  }, [props.store.mode, project.id]);
  const canImport = props.store.mode === "live" ? allowed : props.viewer.isLead || props.viewer.canEditProject;

  const read = async (file: File) => {
    setReading(true);
    try {
      const { parseCoverWorkbook } = await import("../../../modules/procurement-forms/coverImport");
      setPicked({ file, cover: await parseCoverWorkbook(await file.arrayBuffer(), await getPurchaseStore(props.store.mode).costCodes()) });
    } catch (error) { setNotice(say(error), "error"); } finally { setReading(false); }
  };
  const save = (item: StoredCover) => void coverFiles.download(item).then((bytes) => downloadBytes(bytes, item.fileName, "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"), (error: unknown) => setNotice(say(error), "error"));
  const [current, ...older] = covers ?? [];
  const info = current?.info;
  const facts: [string, string][] = info ? ([
    ["Báo giá số", [info.quoteNo, day(info.quoteDate)].filter(Boolean).join(" · ")], ["Khách hàng", info.customerName ?? ""], ["Giá trị báo giá", info.value ? formatVnd(info.value) : ""],
    ["Thời gian", info.plannedStart ? `${day(info.plannedStart)} – ${day(info.plannedEnd)}` : ""], ["Ngân sách", info.budgetTotal ? `${formatVnd(info.budgetTotal)} (${info.budgetCodes} mã)` : ""],
  ] as [string, string][]).filter(([, value]) => value) : [];
  const byline = (item: StoredCover) => `${formatSize(item.sizeBytes)} · ${item.uploadedByName} · ${new Date(item.createdAt).toLocaleString("vi-VN", { dateStyle: "short", timeStyle: "short" })}`;

  return (
    <section className="cv-panel" aria-labelledby="cover-title">
      <div className="cv-head">
        <h3 id="cover-title">Cover &amp; Detail</h3>
        {current && <label><input type="checkbox" checked={props.include} onChange={(event) => props.onInclude(event.target.checked)} /> Kèm Cover &amp; Detail khi xuất PDF</label>}
      </div>
      {failed ? <p className="warn-text">{failed}</p> : !covers ? <p className="muted" role="status">Đang tải…</p> : current ? (
        <div className="cv-current">
          <FileSpreadsheet size={28} aria-hidden="true" />
          <div>
            <p><button type="button" className="link-button" title="Tải về" onClick={() => save(current)}><b>{current.fileName}</b></button> <span className="pill ok">Đang dùng</span></p>
            <small className="muted">{byline(current)}</small>
            {facts.length > 0 && <dl className="cv-facts">{facts.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
          </div>
        </div>
      ) : <p className="muted">Chưa lưu cover file.{canImport ? " Thả file vào đây: hệ thống lưu lại, cập nhật thông tin và gắn vào Confirm Contract." : ""}</p>}
      {current && <CoverSheets key={current.id} cover={current} />}
      {canImport && !failed && covers && (
        <label className="drop-box cv-drop"><b><FileUp className="ico" size={18} aria-hidden="true" /> {reading ? "Đang đọc…" : current ? "Kéo thả cover mới vào đây để cập nhật" : "Kéo thả cover file vào đây"}</b><small>hoặc bấm để chọn file .xlsx; xem trước phần thay đổi rồi mới lưu</small>
          <input type="file" accept=".xlsx" hidden disabled={reading} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void read(file); }} />
        </label>
      )}
      {older.length > 0 && <details className="cv-older"><summary>Các bản trước ({older.length})</summary><ul>{older.map((item) => (
        <li key={item.id}><button type="button" className="link-button" onClick={() => save(item)}><Download className="ico" size={14} aria-hidden="true" /> {item.fileName}</button> <small className="muted">{byline(item)}</small></li>
      ))}</ul></details>}
      {picked && <CoverUpdateModal store={props.store} project={project} canEditProject={props.viewer.canEditProject} setNotice={setNotice} initial={picked} onClose={() => setPicked(null)} onDone={() => { setPicked(null); setAttempt((value) => value + 1); props.onUpdated(); }} />}
    </section>
  );
}
