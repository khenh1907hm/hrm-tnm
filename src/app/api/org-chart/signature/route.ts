import { createClient } from "@supabase/supabase-js";

/**
 * Chữ ký kèm mộc của người ký trên Sơ đồ tổ chức dự án (chỗ Giám đốc ký, đóng dấu), lấy từ Thư viện chữ ký.
 * Ai đăng nhập và đã được cấp quyền (không còn "pending") đều nhận được ảnh để xem, in, tải PDF sơ đồ:
 * PM, Chỉ huy trưởng không có quyền Thư viện chữ ký vẫn in được sơ đồ có ký tên, đóng dấu. Chỉ trả đúng một ảnh PNG,
 * không trả danh sách thư viện. Ưu tiên mục Admin chọn "Dùng cho sơ đồ tổ chức"; ?name=<tên người ký> để chọn chữ ký cùng tên khi chưa chọn.
 */
type SignatureDoc = { name?: string; isDefault?: boolean; orgChart?: boolean; file?: { id?: string } };

const plain = (text: string) => text.normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/đ/gi, "d").replace(/\s+/g, " ").trim().toLowerCase();

async function viewer(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || !token) return null;
  const { data, error } = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(token);
  return error ? null : data.user;
}

/** Mục đã chọn "Dùng cho sơ đồ tổ chức"; chưa chọn thì chữ ký cùng tên người ký, rồi chữ ký mặc định của thư viện. */
function pickSignature(docs: readonly SignatureDoc[], name: string): SignatureDoc | null {
  const wanted = plain(name);
  const usable = docs.filter((doc) => doc.file?.id);
  return usable.find((doc) => doc.orgChart) || (wanted && usable.find((doc) => plain(doc.name ?? "") === wanted)) || usable.find((doc) => doc.isDefault) || usable[0] || null;
}

export async function GET(request: Request) {
  const user = await viewer(request);
  if (!user) return new Response(null, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return new Response(null, { status: 503 });
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!profile || profile.role === "pending") return new Response(null, { status: 403 });
  const { data: rows } = await admin.from("signatures").select("doc");
  const name = new URL(request.url).searchParams.get("name")?.slice(0, 120) ?? "";
  const picked = pickSignature((rows ?? []).map((row) => row.doc as SignatureDoc), name);
  const fileId = String(picked?.file?.id ?? "");
  if (!/^[\w-]{1,64}$/.test(fileId)) return new Response(null, { status: 404 });
  const { data: blob, error } = await admin.storage.from("hr-files").download(`signatures/${fileId}`);
  if (error || !blob) return new Response(null, { status: 404 });
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
  try {
    // Cắt sát phần trong suốt quanh mộc và nét ký để đặt đúng chỗ ký
    const sharp = (await import("sharp")).default;
    bytes = new Uint8Array(await sharp(bytes).trim({ threshold: 1 }).png().toBuffer());
  } catch { /* không có sharp: trả ảnh gốc */ }
  return new Response(bytes as BodyInit, { headers: { "content-type": "image/png", "cache-control": "no-store" } }); // Đổi chữ ký trong thư viện là sơ đồ đổi ngay: không cho trình duyệt giữ ảnh cũ
}
