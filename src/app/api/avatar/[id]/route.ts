import { createClient } from "@supabase/supabase-js";

/**
 * Ảnh đại diện (thu nhỏ từ ảnh thẻ 3x4 trong hồ sơ nhân sự) cho vòng tròn tên người: thanh trên, thành viên dự án, người ký…
 * Ai đăng nhập và đã được cấp quyền (không còn "pending") đều xem được ảnh đại diện của đồng nghiệp; chỉ trả ảnh nhỏ,
 * không trả hồ sơ hay giấy tờ. Không có ảnh thì 404 (giao diện hiện chữ cái đầu như cũ).
 */
const SIZE = 160;
/** ?portrait=1: ảnh thẻ 3x4 (sơ đồ tổ chức dự án) cho người không xem được hồ sơ nhân sự. */
const PORTRAIT = { width: 300, height: 400 };

async function viewer(request: Request) {
  const header = request.headers.get("authorization") ?? "";
  const token = header.startsWith("Bearer ") ? header.slice(7).trim() : "";
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;
  if (!url || !key || !token) return null;
  const { data, error } = await createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } }).auth.getUser(token);
  return error ? null : data.user;
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  if (!/^[\w-]{1,64}$/.test(id)) return new Response(null, { status: 400 });
  const user = await viewer(request);
  if (!user) return new Response(null, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const secret = process.env.SUPABASE_SECRET_KEY;
  if (!url || !secret) return new Response(null, { status: 503 });
  const admin = createClient(url, secret, { auth: { persistSession: false, autoRefreshToken: false } });
  const { data: profile } = await admin.from("profiles").select("role").eq("id", user.id).maybeSingle();
  if (!profile || profile.role === "pending") return new Response(null, { status: 403 });
  const { data: employee } = await admin.from("employees").select("doc").eq("id", id).maybeSingle();
  const photo = (employee?.doc as { photo?: unknown } | undefined)?.photo;
  const fileId = photo && typeof photo === "object" ? String((photo as { id?: unknown }).id ?? "") : "";
  if (!fileId) return new Response(null, { status: 404 });
  const { data: blob, error } = await admin.storage.from("hr-files").download(`employees/${fileId}`);
  if (error || !blob) return new Response(null, { status: 404 });
  let bytes: Uint8Array = new Uint8Array(await blob.arrayBuffer());
  let type = blob.type || "image/jpeg";
  try {
    // Thu nhỏ, cắt vuông lấy phần mặt (phía trên ảnh 3x4)
    const sharp = (await import("sharp")).default;
    const portrait = new URL(request.url).searchParams.get("portrait") === "1";
    bytes = new Uint8Array(await sharp(bytes).rotate().resize(portrait ? PORTRAIT.width : SIZE, portrait ? PORTRAIT.height : SIZE, { fit: "cover", position: portrait ? "centre" : "top" }).jpeg({ quality: portrait ? 85 : 80 }).toBuffer());
    type = "image/jpeg";
  } catch { /* không có sharp: trả ảnh gốc */ }
  return new Response(bytes as BodyInit, { headers: { "content-type": type, "cache-control": "private, max-age=86400" } });
}
