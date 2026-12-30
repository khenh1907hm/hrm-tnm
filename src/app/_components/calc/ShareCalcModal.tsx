"use client";
import { Check, Copy, X } from "lucide-react";
import { useState } from "react";
import { createPortal } from "react-dom";
import { sharePath } from "../../../modules/calc-docs/calcDocs";
import { confirmDialog } from "../dialogs";
import { setCalcDocShare } from "./calcDocApi";
import "./calc.css";

/** Bật / tắt đường dẫn chia sẻ của một bản tính. */
export function ShareCalcModal(props: { id: string; name: string; token: string | null; onChange: (token: string | null) => void; onClose: () => void }) {
  const [busy, setBusy] = useState(false);
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const link = props.token ? `${window.location.origin}${sharePath(props.token)}` : "";
  const change = async (on: boolean) => {
    if (props.token && !(await confirmDialog(on
      ? "Đổi đường dẫn? Đường dẫn cũ hết hiệu lực ngay, đối tác đang sửa sẽ bị đưa ra."
      : "Tắt chia sẻ? Đường dẫn hết hiệu lực ngay, đối tác đang sửa sẽ bị đưa ra."))) return;
    setBusy(true); setError(null); setCopied(false);
    try { props.onChange(await setCalcDocShare(props.id, on)); }
    catch (reason) { setError(reason instanceof Error ? reason.message : "Chưa đổi được chia sẻ."); }
    finally { setBusy(false); }
  };
  const copy = () => navigator.clipboard.writeText(link).then(() => setCopied(true)).catch(() => setError("Trình duyệt không cho chép, hãy chọn đường dẫn rồi chép tay."));
  return createPortal(
    <div className="modal-backdrop" role="presentation">
      <section className="modal-card accounts-modal" role="dialog" aria-modal="true" aria-labelledby="calc-share-title">
        <header>
          <h2 id="calc-share-title">Chia sẻ cho đối tác</h2>
          <button type="button" className="close" aria-label="Đóng" onClick={props.onClose}><X size={20} aria-hidden="true" /></button>
        </header>
        <div className="accounts-modal-body calc-share">
          <p><b>{props.name}</b></p>
          <p className="muted">Ai có đường dẫn đều xem, sửa và xuất Excel được bản tính này mà không cần đăng nhập. Mỗi lúc chỉ một người sửa, phải bấm Thoát thì người khác mới vào sửa được.</p>
          {props.token && (
            <div className="calc-share-link">
              <input readOnly value={link} aria-label="Đường dẫn chia sẻ" onFocus={(event) => event.target.select()} />
              <button type="button" className="button primary" onClick={() => void copy()}>{copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}{copied ? "Đã chép" : "Chép"}</button>
            </div>
          )}
          {error && <p className="form-error" role="alert">{error}</p>}
        </div>
        <footer>
          {props.token
            ? <><button type="button" className="button danger" disabled={busy} onClick={() => void change(false)}>Tắt chia sẻ</button><button type="button" className="button" disabled={busy} onClick={() => void change(true)}>Đổi đường dẫn</button><button type="button" className="button" onClick={props.onClose}>Đóng</button></>
            : <><button type="button" className="button" onClick={props.onClose}>Đóng</button><button type="button" className="button primary" disabled={busy} onClick={() => void change(true)}>{busy ? "Đang tạo…" : "Tạo đường dẫn"}</button></>}
        </footer>
      </section>
    </div>,
    document.body,
  );
}
