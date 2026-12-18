import { decode } from "base64-arraybuffer";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Platform } from "react-native";
import { dispatchEmails } from "./approvals";
import { apiFetch } from "./auth";
import { setBadge } from "./badges";
import { supabase } from "./supabase";

/** Việc mua hàng của người đăng nhập (RPC my_purchase_tasks): tải chứng từ, thu đủ chứng từ, nhận hàng, nhập kho, thực hiện chi. */
export type OrderTask = "upload" | "docs" | "receive" | "stock" | "pay";
export type TaskItem = { id: string; name: string; spec: string; unit: string; quantity: number };
export type TaskPayment = { id: string; rfp: string; kind: string; amount: number; payee: string };
export type TaskOrder = {
  id: string; code: string; title: string; supplier: string; projectCode: string; status: string; expected: string | null; usesChain: boolean;
  docsDone: boolean; qualityFiles: number; docsFiles: number; tasks: OrderTask[]; payments: TaskPayment[]; items: TaskItem[];
};
export const STATUS_LABEL: Record<string, string> = { draft: "Nháp", submitted: "Chờ duyệt", rejected: "Bị trả về", completed: "Hoàn tất", cancelled: "Đã hủy", approved: "Đã duyệt", ordered: "Đang giao", received: "Đã nhận hàng" };
export const PAY_LABEL: Record<string, string> = { advance: "Tạm ứng", prepayment: "TT trước nhận hàng", final: "TT còn lại" };
/** Loại tệp gửi từ điện thoại (khớp purchase_attachments.kind). */
export const FILE_KINDS = [
  { kind: "quality", label: "CO/CQ, QA/QC" }, { kind: "docs", label: "Hóa đơn, chứng từ" }, { kind: "delivery", label: "Biên bản giao nhận, ảnh hàng" }, { kind: "stock", label: "Phiếu nhập kho, ảnh kho" },
] as const;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const KNOWN: Record<string, string> = {
  FORBIDDEN: "Bạn không có quyền làm bước này.", PO_BAD_STATUS: "Đơn đã chuyển bước, kéo xuống để tải lại.", PO_NOT_ISSUED: "Đơn chưa phát hành PO.",
  PO_PROOF_REQUIRED: "Phải tải chứng từ chi trước khi ghi nhận đã chi.", PO_PROOF_MISMATCH: "Số tiền trên chứng từ không khớp số tiền phải trả.",
  PO_NOT_PAYER: "Chỉ kế toán được thực hiện chi.", PO_PAYMENT_NOT_APPROVED: "Khoản này chưa được duyệt xong.", PO_FINAL_NOT_RECEIVED: "Thanh toán còn lại chỉ chi sau khi đã nhận hàng.",
  PO_PREPAY_NOT_PAID: "Chưa chi thanh toán trước giao nên chưa nhận hàng được.", PO_ALREADY_STOCKED: "Hàng đã nhập kho.",
  PO_NO_ITEMS: "Đơn chưa có món hàng nào.", PO_BUDGET_CODE_REQUIRED: "Chọn mã ngân sách.", PO_NO_BUDGET: "Dự án chưa có ngân sách được duyệt.",
  PO_OVER_BUDGET: "Đơn vượt ngân sách còn lại của mã này. Giảm số lượng / đơn giá hoặc chọn mã khác.", PO_SUPPLIER_REQUIRED: "Nhập nhà cung cấp.",
  PO_ATTACH_REQUIRED: "Đính kèm báo giá (ảnh hoặc PDF).", "row-level security": "Bạn không được đặt mua cho nơi này.",
  PO_RECEIPT_RECORD_REQUIRED: "Xác nhận biên bản giao nhận đã có chữ ký của cả hai bên.", PO_NOT_FOUND: "Không tìm thấy đơn hàng.",
};
const fail = (error: { message: string } | null) => {
  if (!error) return;
  throw new Error(Object.entries(KNOWN).find(([code]) => error.message.includes(code))?.[1] ?? error.message);
};

export async function loadTasks(): Promise<TaskOrder[]> {
  const { data, error } = await supabase.rpc("my_purchase_tasks");
  fail(error);
  const list = ((data ?? []) as Row[]).map((row) => ({
    id: str(row.order_id), code: str(row.code), title: str(row.title), supplier: str(row.supplier), projectCode: str(row.project_code), status: str(row.status),
    expected: row.expected ? str(row.expected) : null, usesChain: Boolean(row.uses_chain), docsDone: Boolean(row.docs_done),
    qualityFiles: Number(row.quality_files ?? 0), docsFiles: Number(row.docs_files ?? 0), tasks: (row.tasks ?? []) as OrderTask[],
    payments: (row.payments ?? []) as TaskPayment[],
    items: ((row.items ?? []) as Row[]).map((i) => ({ id: str(i.id), name: str(i.name), spec: str(i.spec), unit: str(i.unit), quantity: Number(i.quantity ?? 0) })),
  }));
  // Số trên tab Mua hàng: đơn có việc thật sự phải làm (tải chứng từ là việc làm thêm, không tính)
  setBadge("orders", list.filter((order) => order.tasks.some((task) => task !== "upload")).length);
  return list;
}

// ───────── Đơn của tôi, lập đơn (mọi vai trò)
export type MyOrder = {
  id: string; code: string; kind: "office" | "project"; title: string; supplier: string; projectCode: string; status: string; total: number; decisionNote: string;
  neededBy: string | null; expected: string | null; usesChain: boolean; issued: boolean; stocked: boolean; docsDone: boolean; waitingRole: string | null;
};
export type BuyProject = { id: string; code: string; name: string; site: string; budgets: { code: string; name: string }[] };
export type PurchaseHome = { canRequest: boolean; orders: MyOrder[]; projects: BuyProject[] };
export async function loadHome(): Promise<PurchaseHome> {
  const { data, error } = await supabase.rpc("my_purchase_home");
  fail(error);
  const value = (data ?? {}) as Row;
  return {
    canRequest: Boolean(value.can_request),
    orders: ((value.orders ?? []) as Row[]).map((row) => ({
      id: str(row.id), code: str(row.code), kind: row.kind === "project" ? "project" : "office", title: str(row.title), supplier: str(row.supplier), projectCode: str(row.project_code),
      status: str(row.status), total: Number(row.total ?? 0), decisionNote: str(row.decision_note), neededBy: row.needed_by ? str(row.needed_by) : null,
      expected: row.expected_delivery ? str(row.expected_delivery) : null, usesChain: Boolean(row.uses_chain), issued: Boolean(row.issued), stocked: Boolean(row.stocked),
      docsDone: Boolean(row.docs_done), waitingRole: row.waiting_role ? str(row.waiting_role) : null,
    })),
    projects: ((value.projects ?? []) as Row[]).map((row) => ({ id: str(row.id), code: str(row.code), name: str(row.name), site: str(row.site), budgets: (row.budgets ?? []) as BuyProject["budgets"] })),
  };
}

export type DraftItem = { name: string; spec: string; unit: string; quantity: number | null; price: number | null };
export type OrderDraft = {
  id: string | null; kind: "office" | "project"; projectId: string | null; budgetCode: string | null; title: string; supplier: string; neededBy: string | null; address: string;
  note: string; items: DraftItem[];
};
const clean = (items: readonly DraftItem[]) => items.filter((item) => item.name.trim());
export const draftTotal = (items: readonly DraftItem[]) => items.reduce((sum, item) => sum + Math.round((item.quantity ?? 0) * (item.price ?? 0)), 0);
/** Lỗi nhập đầu tiên (null = gửi được); `files` = số tệp báo giá đã có. */
export function draftIssue(draft: OrderDraft, files: number): string | null {
  const items = clean(draft.items);
  if (!draft.title.trim()) return "Nhập nội dung mua.";
  if (draft.kind === "project" && !draft.projectId) return "Chọn dự án.";
  if (draft.kind === "project" && !draft.budgetCode) return "Chọn mã ngân sách.";
  if (!items.length) return "Thêm ít nhất một món hàng.";
  if (items.some((item) => !item.quantity || item.quantity <= 0)) return "Số lượng từng món phải lớn hơn 0.";
  if (draft.kind === "project" && draft.supplier.trim().length < 2) return "Nhập nhà cung cấp.";
  if (draft.kind === "project" && !files) return "Đính kèm báo giá (ảnh hoặc PDF).";
  return null;
}
/** Lưu nháp. `onId` báo id ngay khi có để lần gửi lại không lập trùng đơn. */
export async function saveDraft(draft: OrderDraft, onId: (id: string) => void): Promise<string> {
  const project = draft.kind === "project";
  // Chỉ ghi các ô có trên điện thoại: đơn nháp lập ở web giữ nguyên VAT, tạm ứng, địa chỉ NCC, hạn thanh toán…
  const payload = {
    kind: draft.kind, project_id: project ? draft.projectId : null, budget_code: project ? draft.budgetCode : null, title: draft.title.trim(), supplier: draft.supplier.trim(),
    needed_by: draft.neededBy, delivery_address: draft.address.trim(), note: draft.note.trim(),
  };
  let id = draft.id;
  if (id) { const { error } = await supabase.from("purchase_orders").update(payload).eq("id", id); fail(error); }
  else {
    const { data, error } = await supabase.from("purchase_orders").insert({ ...payload, code: "tam", status: "draft" }).select("id").single();
    fail(error);
    id = str((data as Row).id);
    onId(id);
  }
  const removed = await supabase.from("purchase_items").delete().eq("order_id", id);
  fail(removed.error);
  const rows = clean(draft.items).map((item, index) => ({ order_id: id, sort: index, name: item.name.trim(), spec: item.spec, unit: item.unit.trim(), quantity: item.quantity || 1, unit_price: Math.round(item.price ?? 0) }));
  if (rows.length) { const { error } = await supabase.from("purchase_items").insert(rows); fail(error); }
  return id;
}
export async function submitOrder(id: string) {
  const { error } = await supabase.rpc("purchase_submit", { p_order: id });
  fail(error);
  dispatchEmails();
}
export async function loadDraft(id: string): Promise<OrderDraft> {
  const { data, error } = await supabase.from("purchase_orders")
    .select("id, kind, project_id, budget_code, title, supplier, needed_by, delivery_address, note, purchase_items(sort, name, spec, unit, quantity, unit_price)").eq("id", id).single();
  fail(error);
  const row = data as unknown as Row;
  const items = [...((row.purchase_items ?? []) as Row[])].sort((a, b) => Number(a.sort) - Number(b.sort));
  return {
    id, kind: row.kind === "project" ? "project" : "office", projectId: row.project_id ? str(row.project_id) : null, budgetCode: row.budget_code ? str(row.budget_code) : null,
    title: str(row.title), supplier: str(row.supplier), neededBy: row.needed_by ? str(row.needed_by) : null, address: str(row.delivery_address), note: str(row.note),
    items: items.map((i) => ({ name: str(i.name), spec: str(i.spec), unit: str(i.unit), quantity: Number(i.quantity), price: Number(i.unit_price) })),
  };
}

export async function collectDocs(orderId: string, note: string) {
  const { error } = await supabase.rpc("purchase_collect_docs", { p_order: orderId, p_note: note });
  fail(error);
}
export async function receive(orderId: string, lines: readonly { id: string; qty: number; accepted: number }[], note: string, recordNo: string, signed: boolean) {
  const { error } = await supabase.rpc("purchase_receive_record", {
    p_order: orderId, p_items: lines.map((l) => ({ id: l.id, receivedQty: l.qty, acceptedQty: l.accepted, note: "" })), p_note: note, p_record_no: recordNo, p_signed_both: signed,
  });
  fail(error);
}
export async function stockIn(orderId: string, receiptNo: string, location: string, note: string) {
  const { error } = await supabase.rpc("purchase_stock_in", { p_order: orderId, p_receipt_no: receiptNo, p_location: location, p_note: note });
  fail(error);
}
export type PaymentProofs = { check: boolean; mine: { id: string; name: string; amount: number | null }[]; waiting: { id: string; name: string }[] };
/** Chứng từ chi của một khoản: tệp đã đọc số tiền cho khoản này, và tệp của đơn chưa đọc. */
export async function loadProofs(orderId: string, paymentId: string): Promise<PaymentProofs> {
  const [files, flag] = await Promise.all([loadFiles(orderId, ["payment_proof"]), supabase.rpc("payment_amount_check")]);
  fail(flag.error);
  // Tắt đối chiếu số tiền thì chỉ cần có tệp chứng từ
  const check = flag.data === true;
  if (!files.length) return { check, mine: [], waiting: [] };
  const { data, error } = await supabase.from("purchase_payment_proofs").select("attachment_id, payment_id, amount_read").in("attachment_id", files.map((f) => f.id));
  fail(error);
  const rows = (data ?? []) as Row[];
  return {
    check,
    mine: rows.filter((r) => str(r.payment_id) === paymentId).map((r) => ({ id: str(r.attachment_id), name: files.find((f) => f.id === str(r.attachment_id))?.name ?? "Tệp", amount: r.amount_read === null ? null : Number(r.amount_read) })),
    waiting: files.filter((f) => !rows.some((r) => str(r.attachment_id) === f.id)),
  };
}
/** Máy chủ đọc số tiền trên tệp. Trả true nếu giao dịch này đã ghi ở tệp khác. */
export async function checkProof(paymentId: string, attachmentId: string): Promise<boolean> {
  const response = await apiFetch("/api/purchases/payment-proof", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ paymentId, attachmentId }) });
  const result = (await response.json().catch(() => null)) as { ok?: boolean; error?: string; duplicate?: boolean } | null;
  if (!result?.ok) throw new Error(result?.error ?? "Không đọc được chứng từ.");
  return Boolean(result.duplicate);
}
export async function pay(paymentId: string, method: string) {
  const { error } = await supabase.rpc("purchase_pay", { p_payment: paymentId, p_method: method, p_note: "" });
  fail(error);
}

export type OrderFile = { id: string; kind: string; name: string; url: string };
/** Tệp CO/CQ, chứng từ của đơn (đường dẫn xem tạm 1 giờ). */
export async function loadFiles(orderId: string, kinds: readonly string[] = FILE_KINDS.map((k) => k.kind)): Promise<OrderFile[]> {
  const { data, error } = await supabase.from("purchase_attachments").select("id, kind, path, file_name").eq("order_id", orderId).in("kind", [...kinds]).order("created_at");
  fail(error);
  const rows = (data ?? []) as Row[];
  if (!rows.length) return [];
  const signed = await supabase.storage.from("purchase-files").createSignedUrls(rows.map((r) => str(r.path)), 3600);
  const urls = new Map((signed.data ?? []).map((item) => [item.path, item.signedUrl]));
  return rows.map((r) => ({ id: str(r.id), kind: str(r.kind), name: str(r.file_name), url: urls.get(str(r.path)) ?? "" }));
}

const storageName = (name: string) => name.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/g, "d").replace(/Đ/g, "D").replace(/[^A-Za-z0-9._-]+/g, "_").slice(-80) || "tep";
async function save(orderId: string, kind: string, name: string, body: ArrayBuffer | File, size: number, type: string) {
  const { data: auth } = await supabase.auth.getUser();
  if (!auth.user) throw new Error("Cần đăng nhập.");
  if (size > 25 * 1024 * 1024) throw new Error(`Tệp ${name} lớn hơn 25 MB.`);
  const path = `${orderId}/${kind}-${Date.now()}-${storageName(name)}`;
  const up = await supabase.storage.from("purchase-files").upload(path, body, { contentType: type, upsert: false });
  if (up.error) throw new Error(`Không tải được tệp: ${up.error.message}`);
  const { error } = await supabase.from("purchase_attachments").insert({
    order_id: orderId, kind, path, file_name: name, size_bytes: size, uploaded_by: auth.user.id, uploaded_by_name: str(auth.user.user_metadata?.full_name) || str(auth.user.email),
  });
  if (error) { await supabase.storage.from("purchase-files").remove([path]); fail(error); }
}
/** Ảnh chụp / chọn từ máy: thu nhỏ cạnh dài 2000 px (đủ đọc chữ) rồi tải lên. */
export async function uploadPhoto(orderId: string, kind: string, photo: { uri: string; width: number; height: number }, index = 0) {
  const context = ImageManipulator.manipulate(photo.uri);
  if (Math.max(photo.width, photo.height) > 2000) context.resize(photo.width >= photo.height ? { width: 2000 } : { height: 2000 });
  const image = await context.renderAsync();
  const saved = await image.saveAsync({ format: SaveFormat.JPEG, compress: 0.8, base64: true });
  if (!saved.base64) throw new Error("Không đọc được ảnh.");
  const bytes = decode(saved.base64);
  await save(orderId, kind, `anh-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, "-")}-${index + 1}.jpg`, bytes, bytes.byteLength, "image/jpeg");
}
/** Bản web của app (điện thoại mở tnm.com.vn/app): chọn được cả PDF. */
export const canPickFiles = Platform.OS === "web";
export function pickFiles(): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.multiple = true;
    input.accept = "image/*,application/pdf";
    input.onchange = () => resolve([...(input.files ?? [])]);
    input.oncancel = () => resolve([]);
    input.click();
  });
}
export const uploadFile = (orderId: string, kind: string, file: File) => save(orderId, kind, file.name, file, file.size, file.type || "application/octet-stream");
