"use client";
import "./purchases.css";
import { useCallback, useEffect, useState } from "react";
import { BellRing, Check, ClipboardSignature, Crown, Undo2 } from "lucide-react";
import { directorApprove, myAccount } from "../accountApi";
import { systemClock, todayVN } from "../../../lib/clock";
import { DOC_TYPE_LABELS, isOverdue, ROLE_LABELS, signerLabel, stepTitle, type ApprovalDocType, type ApprovalStep } from "../../../modules/purchases/approval";
import { formatVnd } from "../../../modules/projects/cost";
import { DOC_PROJECT_TAB, type PendingApproval, type PurchaseStore } from "../../../modules/purchases/store";
import type { Notify } from "../Toast";
import { errorMessage } from "../projects/projectShared";
import { promptDialog } from "../dialogs";

const dmy = (date: string) => date.split("-").reverse().join("/");
const RESULT: Record<ApprovalStep["result"], [string, string]> = { pending: ["Chờ ký", "warn"], signed: ["Đã ký", "ok"], returned: ["Trả về", "bad"], skipped: ["Bỏ qua", ""] };

/** Chuỗi ký theo bộ phận của một phiếu (PRC-04): ai ký, ngày mục tiêu, nút Ký / Trả về cho người đến lượt. */
export function ApprovalChain(props: { store: PurchaseStore; docType: ApprovalDocType; docId: string; refreshKey?: unknown; onChanged: () => void; setNotice: Notify; title?: string;
  /** Gọn cho khung bên phải (hẹp). */ compact?: boolean }) {
  const { store, docType, docId, setNotice } = props;
  const [steps, setSteps] = useState<(ApprovalStep & { canSign: boolean })[] | null>(null);
  const [attempt, setAttempt] = useState(0);
  const fetchSteps = useCallback(() => store.listSteps(docType, docId), [store, docType, docId]);
  const [isDirector, setIsDirector] = useState(false);
  useEffect(() => {
    if (store.mode !== "live") return;
    let active = true;
    void myAccount().then((account) => { if (active) setIsDirector(Boolean(account?.isDirector)); });
    return () => { active = false; };
  }, [store.mode]);
  useEffect(() => {
    let active = true;
    void fetchSteps().then((list) => { if (active) setSteps(list); }, () => { if (active) setSteps([]); });
    return () => { active = false; };
  }, [fetchSteps, attempt, props.refreshKey]);
  if (!steps || !steps.length) return null;
  const today = todayVN(systemClock);
  const sign = async (step: ApprovalStep, approve: boolean) => {
    const note = approve ? await promptDialog(`Ký ${stepTitle(step.role, step.assigneeName)}: ghi chú (có thể để trống)`) : await promptDialog("Lý do trả về (ít nhất 3 ký tự):");
    if (note === null) return;
    try {
      await store.sign(step.id, approve, note);
      setNotice(approve ? `Đã ký bước ${stepTitle(step.role, step.assigneeName)}.` : "Đã trả về cho người lập.", "success");
      setAttempt((value) => value + 1);
      props.onChanged();
    } catch (error) { setNotice(errorMessage(error), "error"); }
  };
  // Nhắc gấp người đang đến lượt ký (chuông + email), tối đa 1 lần / 30 phút mỗi bước
  const returned = steps.some((step) => step.result === "returned");
  const currentId = returned ? null : steps.find((step) => step.result === "pending")?.id ?? null;
  const remind = async (step: ApprovalStep) => {
    const note = await promptDialog(`Nhắc gấp ${stepTitle(step.role, step.assigneeName)} ký. Lời nhắn (có thể để trống):`, "Cần gấp, nhờ anh/chị ký sớm.");
    if (note === null) return;
    try {
      const sent = await store.remind(step.id, note);
      setNotice(`Đã nhắc ${sent} người (thông báo + email).`, "success");
    } catch (error) { setNotice(errorMessage(error), "error"); }
  };
  // Giám đốc duyệt ngay: nút nằm tại bước Lãnh đạo còn chờ (bước cuối nếu có nhiều), phiếu chưa bị trả về.
  // Đã đến lượt Giám đốc ký bước đó thì dùng nút Ký / Trả về bình thường.
  const leaderStep = returned ? undefined : steps.filter((step) => step.role === "leader" && step.result === "pending").at(-1);
  const directorStepId = isDirector && leaderStep && !leaderStep.canSign ? leaderStep.id : null;
  const approveNow = async () => {
    const note = await promptDialog("Giám đốc duyệt ngay (các bước trước chưa ký sẽ được bỏ qua). Ghi chú (có thể để trống):");
    if (note === null) return;
    try {
      await directorApprove(docType, docId, note);
      setNotice("Giám đốc đã duyệt phiếu.", "success");
      setAttempt((value) => value + 1);
      props.onChanged();
    } catch (error) { setNotice(errorMessage(error), "error"); }
  };
  return (
    <section className={`panel pj-section${props.compact ? " ap-chain-compact" : ""}`} aria-label={props.title ?? "Chuỗi ký duyệt"}>
      <h2 className="ap-chain-head"><span><ClipboardSignature className="ico" size={18} aria-hidden="true" /> {props.title ?? "Chuỗi ký duyệt"}</span></h2>
      <ol className="ap-chain">
        {steps.map((step) => {
          const [label, tone] = RESULT[step.result];
          const late = isOverdue(step, today);
          return (
            <li key={step.id} className={`ap-step ${step.result}${step.canSign ? " mine" : ""}`}>
              <span className="ap-seq">{step.seq}</span>
              <div className="ap-body">
                <b>{stepTitle(step.role, step.assigneeName)}</b>
                <small className={late ? "warn-text" : "muted"}>Mục tiêu {dmy(step.targetDate)}{late ? " · quá hạn" : ""}</small>
                {step.signerName && <small>{signerLabel(step.signerName)}{step.actedAt ? ` · ${new Date(step.actedAt).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" })}` : ""}</small>}
                {step.note && <small className="muted">“{step.note}”</small>}
              </div>
              <span className={`pill ${tone}`}>{label}</span>
              {step.id === currentId && !step.canSign && (
                <span className="ap-actions">
                  <button type="button" className="button ap-remind" onClick={() => void remind(step)} title="Đẩy thông báo gấp tới người cần ký"><BellRing className="ico" size={15} aria-hidden="true" /> Nhắc</button>
                </span>
              )}
              {step.id === directorStepId && (
                <span className="ap-actions">
                  <button type="button" className="button primary" onClick={() => void approveNow()} title="Duyệt phiếu ngay, các bước trước chưa ký sẽ được bỏ qua"><Crown className="ico" size={15} aria-hidden="true" /> Giám đốc duyệt ngay</button>
                </span>
              )}
              {step.canSign && (
                <span className="ap-actions">
                  <button type="button" className="button primary" onClick={() => void sign(step, true)}><Check className="ico" size={15} aria-hidden="true" /> Ký</button>
                  <button type="button" className="button danger" onClick={() => void sign(step, false)}><Undo2 className="ico" size={15} aria-hidden="true" /> Trả về</button>
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Việc chờ tôi ký (PRC-S9): đơn hàng và ngân sách đang đến lượt người đăng nhập, quá hạn tô đỏ. */
export function MyApprovals(props: { store: PurchaseStore; refreshKey?: unknown; onOpenOrder: (id: string) => void; projectHref: (projectId: string) => string }) {
  const [items, setItems] = useState<PendingApproval[] | null>(null);
  useEffect(() => {
    let active = true;
    void props.store.myApprovals().then((list) => { if (active) setItems(list); }, () => { if (active) setItems([]); });
    return () => { active = false; };
  }, [props.store, props.refreshKey]);
  if (!items || !items.length) return null;
  const today = todayVN(systemClock);
  return (
    <section className="panel pj-section" aria-labelledby="ap-mine-title">
      <h2 id="ap-mine-title"><ClipboardSignature className="ico" size={18} aria-hidden="true" /> Chờ tôi ký <span className="pill warn">{items.length}</span></h2>
      <div className="table-scroll">
        <table className="pj-table">
          <thead><tr><th>Phiếu</th><th>Dự án</th><th>Ký với vai trò</th><th className="pj-num">Số tiền</th><th>Mục tiêu</th><th /></tr></thead>
          <tbody>{items.map((item) => (
            <tr key={item.stepId}>
              <td>{DOC_TYPE_LABELS[item.docType]}<br /><small className="muted">{item.title}</small></td>
              <td>{item.projectCode || "—"}</td>
              <td>{ROLE_LABELS[item.role]}</td>
              <td className="pj-num">{formatVnd(item.amount)}</td>
              <td className={item.targetDate < today ? "warn-text" : undefined}>{dmy(item.targetDate)}{item.targetDate < today ? " · quá hạn" : ""}</td>
              <td>{item.docType === "purchase" || item.docType === "payment"
                ? <button type="button" className="button" onClick={() => props.onOpenOrder(item.docType === "payment" ? item.orderId ?? item.docId : item.docId)}>Mở đơn</button>
                : item.projectId ? <a className="button" href={`${props.projectHref(item.projectId)}?muc=${DOC_PROJECT_TAB[item.docType] ?? ""}`}>Mở phiếu</a> : null}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </section>
  );
}
