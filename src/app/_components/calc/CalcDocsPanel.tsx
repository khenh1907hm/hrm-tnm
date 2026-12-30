"use client";
import { Copy, Pencil, Plus, Share2, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import type { CalcDocItem, CalcTool } from "../../../modules/calc-docs/calcDocs";
import { confirmDialog, promptDialog } from "../dialogs";
import { useToast } from "../Toast";
import { createCalcDoc, deleteCalcDoc, listCalcDocs, renameCalcDoc } from "./calcDocApi";
import { ShareCalcModal } from "./ShareCalcModal";
import "./calc.css";

const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric", hour: "2-digit", minute: "2-digit" });

/** Danh sách bản tính của tôi cho một công cụ: tạo có đặt tên, mở, chia sẻ, đổi tên, nhân bản, xóa. */
export function CalcDocsPanel(props: { tool: CalcTool; onOpen: (id: string) => void }) {
  const { tool, onOpen } = props;
  const notify = useToast();
  const [docs, setDocs] = useState<CalcDocItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [sharing, setSharing] = useState<string | null>(null);

  const load = useCallback(() => listCalcDocs().then((list) => { setDocs(list.filter((doc) => doc.tool === tool)); setError(null); })
    .catch((reason: unknown) => setError(reason instanceof Error ? reason.message : "Không tải được danh sách.")), [tool]);
  useEffect(() => { void load(); }, [load]);

  const run = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try { await work(); await load(); }
    catch (reason) { notify(reason instanceof Error ? reason.message : "Chưa thực hiện được.", "error"); }
    finally { setBusy(false); }
  };
  const create = () => run(async () => { const id = await createCalcDoc(tool, name); setName(""); onOpen(id); });
  const rename = async (doc: CalcDocItem) => { const next = await promptDialog("Tên mới của bản tính:", doc.name); if (next !== null) await run(() => renameCalcDoc(doc.id, next)); };
  const duplicate = async (doc: CalcDocItem) => { const next = await promptDialog("Tên bản nhân bản:", `${doc.name} (bản sao)`.slice(0, 120)); if (next !== null) await run(() => createCalcDoc(tool, next, doc.id)); };
  const remove = async (doc: CalcDocItem) => { if (await confirmDialog(`Xóa bản tính "${doc.name}"? Không khôi phục được${doc.shareToken ? ", đường dẫn chia sẻ cũng hết hiệu lực" : ""}.`)) await run(() => deleteCalcDoc(doc.id)); };
  const shared = docs?.find((doc) => doc.id === sharing);

  return (
    <div className="calc-docs">
      <form className="calc-new" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label className="field"><span>Tên bản tính mới</span><input value={name} maxLength={120} placeholder="Ví dụ: Nhà máy ABC, tầng 1" onChange={(event) => setName(event.target.value)} /></label>
        <button type="submit" className="button primary" disabled={busy || !name.trim()}><Plus size={16} aria-hidden="true" /> Tạo bản tính</button>
      </form>
      {error && <p className="form-error" role="alert">{error}</p>}
      {!docs && !error && <p className="muted">Đang tải…</p>}
      {docs?.length === 0 && <p className="muted">Chưa có bản tính nào. Đặt tên rồi bấm Tạo bản tính để bắt đầu.</p>}
      {docs && docs.length > 0 && (
        <ul className="calc-list">
          {docs.map((doc) => (
            <li key={doc.id}>
              <button type="button" className="calc-open" onClick={() => onOpen(doc.id)}>
                <b>{doc.name}</b>
                <small>Sửa lúc {when(doc.updatedAt)}{doc.updatedByName ? `, ${doc.updatedByName}` : ""}</small>
              </button>
              <span className="calc-tags">
                {doc.busyName && <span className="calc-tag busy">{doc.busyName} đang sửa</span>}
                {doc.shareToken && <span className="calc-tag">Đang chia sẻ</span>}
              </span>
              <span className="calc-actions">
                <button type="button" className="button" onClick={() => setSharing(doc.id)}><Share2 size={16} aria-hidden="true" /> Chia sẻ</button>
                <button type="button" className="button" disabled={busy} title="Đổi tên" aria-label={`Đổi tên ${doc.name}`} onClick={() => void rename(doc)}><Pencil size={16} aria-hidden="true" /></button>
                <button type="button" className="button" disabled={busy} title="Nhân bản" aria-label={`Nhân bản ${doc.name}`} onClick={() => void duplicate(doc)}><Copy size={16} aria-hidden="true" /></button>
                <button type="button" className="button danger" disabled={busy} title="Xóa" aria-label={`Xóa ${doc.name}`} onClick={() => void remove(doc)}><Trash2 size={16} aria-hidden="true" /></button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {shared && <ShareCalcModal id={shared.id} name={shared.name} token={shared.shareToken} onChange={() => void load()} onClose={() => setSharing(null)} />}
    </div>
  );
}
