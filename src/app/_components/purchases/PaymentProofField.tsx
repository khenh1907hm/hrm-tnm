"use client";
import { useCallback, useEffect, useState } from "react";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { formatVnd } from "../../../modules/projects/cost";
import { listAttachments, uploadAttachment, type Attachment } from "./purchaseFiles";

type Proof = { attachmentId: string; paymentId: string; amount: number | null };

/**
 * Chứng từ chi bắt buộc của một khoản chi: tải ảnh / PDF. Khi bật payment_amount_check() thì máy đọc thêm số tiền
 * trên tờ đó rồi đối chiếu với số phải trả; đang tắt thì chỉ cần có tệp.
 * Máy chủ kiểm tra lại đúng điều kiện này khi ghi nhận đã chi.
 */
export function PaymentProofField(props: { orderId: string; paymentId: string; due: number; onMatched: (matched: boolean) => void }) {
  const { orderId, paymentId, due, onMatched } = props;
  const [files, setFiles] = useState<Attachment[]>([]);
  const [proofs, setProofs] = useState<Proof[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [check, setCheck] = useState<boolean | null>(null);
  useEffect(() => { void getSupabaseClient()?.rpc("payment_amount_check").then(({ data }) => setCheck(data === true)); }, []);

  const load = useCallback(async () => {
    const client = getSupabaseClient();
    if (!client) return [];
    const all = (await listAttachments(orderId)).filter((file) => file.kind === "payment_proof");
    const { data } = all.length ? await client.from("purchase_payment_proofs").select("attachment_id, payment_id, amount_read").in("attachment_id", all.map((file) => file.id)) : { data: [] };
    const rows = (data ?? []).map((row) => ({ attachmentId: String(row.attachment_id), paymentId: String(row.payment_id), amount: row.amount_read === null ? null : Number(row.amount_read) }));
    setFiles(all);
    setProofs(rows);
    return all;
  }, [orderId]);
  useEffect(() => { void load().catch(() => setError("Không tải được danh sách chứng từ.")); }, [load]);

  const mine = proofs.filter((proof) => proof.paymentId === paymentId);
  const sum = mine.reduce((total, proof) => total + (proof.amount ?? 0), 0);
  const waiting = files.filter((file) => !proofs.some((proof) => proof.attachmentId === file.id));
  const attached = files.filter((file) => !proofs.some((proof) => proof.attachmentId === file.id && proof.paymentId !== paymentId));
  const matched = check === false ? attached.length > 0 : mine.some((proof) => proof.amount === due) || (mine.length > 0 && sum === due);
  useEffect(() => { onMatched(matched); }, [matched, onMatched]);

  const read = async (file: Attachment) => {
    setBusy(`Đang đọc số tiền trên ${file.fileName}…`);
    const session = await getSupabaseClient()?.auth.getSession();
    const response = await fetch("/api/purchases/payment-proof", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${session?.data.session?.access_token ?? ""}` }, body: JSON.stringify({ paymentId, attachmentId: file.id }) });
    const result = await response.json().catch(() => null) as { ok?: boolean; error?: string; duplicate?: boolean } | null;
    if (!result?.ok) throw new Error(result?.error ?? "Không đọc được chứng từ.");
    if (result.duplicate) setError("Giao dịch trên tệp này đã được ghi nhận ở tệp khác, không tính hai lần.");
    await load();
  };
  const run = async (work: () => Promise<void>) => {
    setError("");
    try { await work(); } catch (cause) { setError(cause instanceof Error ? cause.message : "Không đọc được chứng từ."); }
    finally { setBusy(""); }
  };
  const upload = (picked: File[]) => run(async () => {
    const before = new Set(files.map((file) => file.id));
    for (const file of picked) {
      setBusy(`Đang tải ${file.name}…`);
      await uploadAttachment(orderId, "payment_proof", file);
    }
    const added = (await load()).filter((item) => !before.has(item.id));
    if (check) for (const file of added) await read(file);
  });

  return (
    <div className="field po-inline-wide">
      <span>Chứng từ chi (UNC, biên lai chuyển khoản, phiếu chi) *</span>
      <input type="file" accept="image/*,application/pdf" multiple disabled={Boolean(busy)} onChange={(event) => { const picked = [...(event.target.files ?? [])]; event.target.value = ""; if (picked.length) void upload(picked); }} />
      {check === false ? attached.map((file) => <small key={file.id} className="field-hint">Đã gửi: {file.fileName}</small>) : <>
        {mine.map((proof) => <small key={proof.attachmentId} className="field-hint">
          {files.find((file) => file.id === proof.attachmentId)?.fileName ?? "Tệp"}: {proof.amount === null ? "không đọc được số tiền" : `đọc được ${formatVnd(proof.amount)}`}
        </small>)}
        {waiting.map((file) => <small key={file.id} className="field-hint">{file.fileName}: chưa đọc{" "}
          <button type="button" className="link-button" disabled={Boolean(busy)} onClick={() => void run(() => read(file))}>Đọc số tiền</button></small>)}
        {busy ? <small className="field-hint" role="status">{busy}</small>
          : matched ? <b role="status" style={{ color: "#15803d" }}>Khớp số tiền phải trả {formatVnd(due)}</b>
            : mine.length > 0 && <b role="alert" style={{ color: "#b91c1c" }}>Chưa khớp: phải trả {formatVnd(due)}, chứng từ đọc được {formatVnd(sum)}</b>}
      </>}
      {check === false && busy && <small className="field-hint" role="status">{busy}</small>}
      {error && <small role="alert" style={{ color: "#b91c1c" }}>{error}</small>}
    </div>
  );
}
