"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { FileSignature, Send, Wallet } from "lucide-react";
import { contractDraftOf, contractIssue, missingAttachments, CONTRACT_ATTACHMENT_LABELS, type ProjectContract } from "../../../modules/purchases/contract";
import type { BudgetSheet } from "../../../modules/purchases/budget";
import { formatVnd } from "../../../modules/projects/cost";
import type { ProjectStore } from "../../../modules/projects/store";
import { confirmDialog } from "../dialogs";
import type { Notify } from "../Toast";
import { getPurchaseStore } from "../purchases/usePurchaseStore";
import { sheetIssue } from "../../../modules/purchases/budget";
import { errorMessage } from "./projectShared";

type Card = { key: "contract" | "budget"; title: string; facts: string; warn: string; issue: string; status: ProjectContract["status"] | BudgetSheet["status"]; submit: () => Promise<void> };
const STATE: Record<string, [string, string]> = { draft: ["Chưa gửi ký", ""], rejected: ["Bị trả về", "bad"], submitted: ["Đang chờ ký", "warn"], approved: ["Đã duyệt", "ok"] };

/**
 * Hai việc ký sau khi tạo dự án, tách riêng: Confirm Contract và Ngân sách. Hiện ngay khi mở dự án (và ở màn kết quả Import cover file)
 * để gửi ký bằng một nút, không phải vào từng tab. Không còn bản nháp nào thì khung tự ẩn (trừ khi `always`).
 */
export function SubmitForSigning(props: { store: ProjectStore; projectId: string; canContract: boolean; canBudget: boolean; setNotice: Notify; always?: boolean; onOpen?: (tab: "contract" | "budget") => void; onSent?: () => void }) {
  const { store, projectId, setNotice } = props;
  const purchase = useMemo(() => getPurchaseStore(store.mode), [store.mode]);
  const [docs, setDocs] = useState<{ contract: ProjectContract | null; sheet: BudgetSheet | null; issue: string | null } | null>(null);
  const [busy, setBusy] = useState("");
  const [attempt, setAttempt] = useState(0);
  const load = useCallback(async () => {
    const [contracts, sheets, codes] = await Promise.all([purchase.listContracts(projectId).catch(() => []), purchase.listBudgetSheets(projectId).catch(() => []), purchase.costCodes()]);
    const sheet = sheets[0] ?? null;
    return { contract: contracts[0] ?? null, sheet, issue: sheet ? sheetIssue(sheet, true, codes) : null };
  }, [purchase, projectId]);
  useEffect(() => {
    let active = true;
    void load().then((value) => { if (active) setDocs(value); }, () => undefined);
    return () => { active = false; };
  }, [load, attempt]);
  if (!docs) return null;

  const cards: Card[] = [];
  const { contract, sheet } = docs;
  if (contract && contract.status !== "superseded") {
    const draft = contractDraftOf(contract);
    const missing = missingAttachments(draft);
    cards.push({
      key: "contract", title: "Confirm Contract", status: contract.status,
      facts: `${contract.customerName || "Chưa có khách hàng"} · ${formatVnd(contract.confirmedValue)}`,
      warn: missing.length ? `Chưa đính kèm: ${missing.map((key) => CONTRACT_ATTACHMENT_LABELS[key]).join("; ")} (vẫn gửi được).` : "",
      issue: contractIssue(draft, true) ?? "", submit: () => purchase.submitContract(contract.id),
    });
  }
  if (sheet && sheet.status !== "superseded") {
    cards.push({
      key: "budget", title: "Ngân sách dự án", status: sheet.status,
      facts: `${sheet.lines.length} mã chi phí · ${formatVnd(sheet.lines.reduce((sum, line) => sum + line.budget, 0))}`,
      warn: "", issue: docs.issue ?? "", submit: () => purchase.submitBudgetSheet(sheet.id),
    });
  }
  const waiting = cards.filter((card) => card.status === "draft" || card.status === "rejected");
  if (!cards.length || (!waiting.length && !props.always)) return null;

  const send = async (card: Card) => {
    if (!await confirmDialog(`Gửi ${card.title} đi ký duyệt?\n${card.facts}`)) return;
    setBusy(card.key);
    try { await card.submit(); setNotice(`Đã gửi ${card.title} đi ký duyệt.`, "success"); props.onSent?.(); }
    catch (error) { setNotice(errorMessage(error), "error"); }
    finally { setBusy(""); setAttempt((value) => value + 1); }
  };

  return (
    <section className="sfs" aria-label="Gửi ký duyệt">
      {cards.map((card) => {
        const open = card.status === "draft" || card.status === "rejected";
        const allowed = card.key === "contract" ? props.canContract : props.canBudget;
        const [label, tone] = STATE[card.status] ?? [card.status, ""];
        const Icon = card.key === "contract" ? FileSignature : Wallet;
        return (
          <div key={card.key} className="sfs-card">
            <div className="sfs-head"><Icon className="ico" size={18} aria-hidden="true" /><b>{card.title}</b><span className={`pill ${tone}`}>{label}</span></div>
            <p className="sfs-facts">{card.facts}</p>
            {open && card.issue && <p className="warn-text">{errorMessage(new Error(card.issue))}</p>}
            {open && !card.issue && card.warn && <p className="muted sfs-note">{card.warn}</p>}
            <div className="sfs-actions">
              {open && allowed && <button type="button" className="button primary" disabled={Boolean(busy) || Boolean(card.issue)} onClick={() => void send(card)}><Send className="ico" size={16} aria-hidden="true" /> {busy === card.key ? "Đang gửi…" : "Gửi ký duyệt"}</button>}
              {props.onOpen && <button type="button" className="button" onClick={() => props.onOpen!(card.key)}>{open ? "Xem / sửa" : "Xem"}</button>}
            </div>
          </div>
        );
      })}
    </section>
  );
}
