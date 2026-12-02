import { decode } from "base64-arraybuffer";
import { ImageManipulator, SaveFormat } from "expo-image-manipulator";
import { Platform } from "react-native";
import { supabase } from "./supabase";

/** Việc mua hàng của người đăng nhập (RPC my_purchase_tasks): tải chứng từ, thu đủ chứng từ, nhận hàng, nhập kho, thực hiện chi. */
export type OrderTask = "upload" | "docs" | "receive" | "stock" | "pay";
export type TaskItem = { id: string; name: string; spec: string; unit: string; quantity: number };
export type TaskPayment = { id: string; rfp: string; kind: string; amount: number; payee: string };
export type TaskOrder = {
  id: string; code: string; title: string; supplier: string; projectCode: string; status: string; expected: string | null; usesChain: boolean;
  docsDone: boolean; qualityFiles: number; docsFiles: number; tasks: OrderTask[]; payments: TaskPayment[]; items: TaskItem[];
};
export const STATUS_LABEL: Record<string, string> = { approved: "Đã duyệt", ordered: "Đang giao", received: "Đã nhận hàng" };
export const PAY_LABEL: Record<string, string> = { advance: "Tạm ứng", prepayment: "TT trước nhận hàng", final: "TT còn lại" };
/** Loại tệp gửi từ điện thoại (khớp purchase_attachments.kind). */
export const FILE_KINDS = [
  { kind: "quality", label: "CO/CQ, QA/QC" }, { kind: "docs", label: "Hóa đơn, chứng từ" }, { kind: "delivery", label: "Biên bản giao nhận, ảnh hàng" }, { kind: "stock", label: "Phiếu nhập kho, ảnh kho" },
] as const;

type Row = Record<string, unknown>;
const str = (v: unknown) => (v === null || v === undefined ? "" : String(v));
const KNOWN: Record<string, string> = {
  FORBIDDEN: "Bạn không có quyền làm bước này.", PO_BAD_STATUS: "Đơn đã chuyển bước, kéo xuống để tải lại.", PO_NOT_ISSUED: "Đơn chưa phát hành PO.",
  PO_NOT_PAYER: "Chỉ kế toán được thực hiện chi.", PO_PAYMENT_NOT_APPROVED: "Khoản này chưa được duyệt xong.", PO_FINAL_NOT_RECEIVED: "Thanh toán còn lại chỉ chi sau khi đã nhận hàng.",
  PO_PREPAY_NOT_PAID: "Chưa chi thanh toán trước giao nên chưa nhận hàng được.", PO_ALREADY_STOCKED: "Hàng đã nhập kho.",
  PO_RECEIPT_RECORD_REQUIRED: "Nhập số biên bản giao nhận và xác nhận hai bên đã ký.", PO_NOT_FOUND: "Không tìm thấy đơn hàng.",
};
const fail = (error: { message: string } | null) => {
  if (!error) return;
  throw new Error(Object.entries(KNOWN).find(([code]) => error.message.includes(code))?.[1] ?? error.message);
};

export async function loadTasks(): Promise<TaskOrder[]> {
  const { data, error } = await supabase.rpc("my_purchase_tasks");
  fail(error);
  return ((data ?? []) as Row[]).map((row) => ({
    id: str(row.order_id), code: str(row.code), title: str(row.title), supplier: str(row.supplier), projectCode: str(row.project_code), status: str(row.status),
    expected: row.expected ? str(row.expected) : null, usesChain: Boolean(row.uses_chain), docsDone: Boolean(row.docs_done),
    qualityFiles: Number(row.quality_files ?? 0), docsFiles: Number(row.docs_files ?? 0), tasks: (row.tasks ?? []) as OrderTask[],
    payments: (row.payments ?? []) as TaskPayment[],
    items: ((row.items ?? []) as Row[]).map((i) => ({ id: str(i.id), name: str(i.name), spec: str(i.spec), unit: str(i.unit), quantity: Number(i.quantity ?? 0) })),
  }));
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
export async function pay(paymentId: string, method: string) {
  const { error } = await supabase.rpc("purchase_pay", { p_payment: paymentId, p_method: method, p_note: "" });
  fail(error);
}

export type OrderFile = { id: string; kind: string; name: string; url: string };
/** Tệp CO/CQ, chứng từ của đơn (đường dẫn xem tạm 1 giờ). */
export async function loadFiles(orderId: string): Promise<OrderFile[]> {
  const { data, error } = await supabase.from("purchase_attachments").select("id, kind, path, file_name").eq("order_id", orderId).in("kind", FILE_KINDS.map((k) => k.kind)).order("created_at");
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
