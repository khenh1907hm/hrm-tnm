"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import {
  calcBusyName, calcDocName, canOpenCalcDoc, leaveCalcDoc, saveCalcDoc, shareCalcDoc, syncCalcDoc,
  type CalcAccess, type CalcData, type CalcDocItem, type CalcDocRecord, type CalcDocState, type CalcTool,
} from "../../../modules/calc-docs/calcDocs";

/** Bản tính kỹ thuật: mọi thao tác qua hàm calc_doc_* ở máy chủ (đối tác không đăng nhập chỉ gọi được khi có mã chia sẻ). */
type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));

/** Chế độ demo: lưu trong trình duyệt, các tab cùng máy thấy chung nên thử được khóa và chia sẻ. */
const DEMO_KEY = "tnm.demo.calcDocs";
const demoRead = (): CalcDocRecord[] => { try { return JSON.parse(localStorage.getItem(DEMO_KEY) ?? "[]") as CalcDocRecord[]; } catch { return []; } };
const demoWrite = (docs: CalcDocRecord[]) => localStorage.setItem(DEMO_KEY, JSON.stringify(docs));
function demoUpdate<T>(access: CalcAccess, change: (doc: CalcDocRecord) => { doc: CalcDocRecord; result: T }): T | null {
  const docs = demoRead(), index = docs.findIndex((doc) => canOpenCalcDoc(doc, access));
  if (index < 0) return null;
  const { doc, result } = change(docs[index]!);
  docs[index] = doc;
  demoWrite(docs);
  return result;
}

export const newCalcSession = () => Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, "0")).join("");

async function rpc(name: string, args: Row = {}): Promise<unknown> {
  const { data, error } = await getSupabaseClient()!.rpc(name, args);
  if (error) throw new Error(error.message);
  return data;
}
const isDemo = () => getSupabaseClient() === null;
const target = (access: CalcAccess) => ({ p_id: "id" in access ? access.id : null, p_token: "token" in access ? access.token : null });

export async function listCalcDocs(): Promise<CalcDocItem[]> {
  if (isDemo()) return demoRead().map((doc) => ({ ...doc, busyName: calcBusyName(doc, Date.now()) })).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  return ((await rpc("calc_doc_list")) as Row[]).map((row) => ({
    id: str(row.id), tool: str(row.tool) as CalcTool, name: str(row.name), shareToken: (row.share_token as string | null) ?? null,
    busyName: (row.busy_name as string | null) ?? null, updatedByName: str(row.updated_by_name), updatedAt: str(row.updated_at),
  }));
}
export async function createCalcDoc(tool: CalcTool, rawName: string, copyOf: string | null = null): Promise<string> {
  const name = calcDocName(rawName);
  if (isDemo()) {
    const docs = demoRead(), id = newCalcSession();
    demoWrite([...docs, { id, tool, name, data: docs.find((doc) => doc.id === copyOf)?.data ?? {}, version: 1, shareToken: null, lock: null, updatedByName: "Demo", updatedAt: new Date().toISOString() }]);
    return id;
  }
  return str(await rpc("calc_doc_create", { p_tool: tool, p_name: name, p_copy_of: copyOf }));
}
export async function renameCalcDoc(id: string, rawName: string): Promise<string> {
  const name = calcDocName(rawName);
  if (isDemo()) demoUpdate({ id }, (doc) => ({ doc: { ...doc, name }, result: null }));
  else await rpc("calc_doc_rename", { p_id: id, p_name: name });
  return name;
}
export async function deleteCalcDoc(id: string): Promise<void> {
  if (isDemo()) demoWrite(demoRead().filter((doc) => doc.id !== id));
  else await rpc("calc_doc_delete", { p_id: id });
}
/** Bật (tạo đường dẫn mới, đường dẫn cũ hết hiệu lực) hoặc tắt chia sẻ. */
export async function setCalcDocShare(id: string, on: boolean): Promise<string | null> {
  if (isDemo()) { const token = on ? newCalcSession() : null; demoUpdate({ id }, (doc) => ({ doc: shareCalcDoc(doc, token), result: null })); return token; }
  return ((await rpc("calc_doc_share", { p_id: id, p_on: on })) as string | null) ?? null;
}

let bearer: string | null = null;
/** null: đường dẫn hết hiệu lực hoặc bản tính đã xóa. */
export async function syncCalc(access: CalcAccess, session: string, options: { take: boolean; knownVersion: number }): Promise<CalcDocState | null> {
  if (isDemo()) return demoUpdate(access, (doc) => { const next = syncCalcDoc(doc, access, session, options, Date.now()); return { doc: next.doc, result: next.state }; });
  // Nhớ sẵn phiên đăng nhập để nhả khóa lúc đóng tab (khi đó không kịp chờ hàm bất đồng bộ)
  bearer = (await getSupabaseClient()!.auth.getSession()).data.session?.access_token ?? null;
  return (await rpc("calc_doc_sync", { ...target(access), p_session: session, p_take: options.take, p_known_version: options.knownVersion })) as CalcDocState | null;
}
/** Phiên bản mới; null nếu không còn giữ quyền sửa. */
export async function saveCalc(access: CalcAccess, session: string, data: CalcData): Promise<number | null> {
  if (isDemo()) return demoUpdate(access, (doc) => { const next = saveCalcDoc(doc, session, data, Date.now()); return { doc: next ?? doc, result: next?.version ?? null }; });
  return (await rpc("calc_doc_save", { ...target(access), p_session: session, p_data: data })) as number | null;
}
/** Nhả khóa; dùng được cả lúc đóng tab (keepalive). */
export async function leaveCalc(access: CalcAccess, session: string): Promise<void> {
  if (isDemo()) { demoUpdate(access, (doc) => ({ doc: leaveCalcDoc(doc, session), result: null })); return; }
  await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/rpc/calc_doc_leave`, {
    method: "POST", keepalive: true,
    headers: { "Content-Type": "application/json", apikey: process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "", ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}) },
    body: JSON.stringify({ ...target(access), p_session: session }),
  }).catch(() => undefined); // không gọi được thì khóa tự hết hạn
}
