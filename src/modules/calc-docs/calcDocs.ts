/** Bản tính kỹ thuật: ba công cụ tĩnh trong public/tools/calc, lưu theo tài khoản, chia sẻ bằng đường dẫn, mỗi lúc một người sửa. */
export type CalcTool = "sut-ap" | "tai-lanh" | "dien-mat-troi";
export const CALC_TOOLS: readonly { key: CalcTool; title: string; summary: string }[] = [
  { key: "sut-ap", title: "Tính sụt áp cáp điện", summary: "Kiểm tra sụt áp, dòng cho phép và aptomat từng tuyến cáp, gợi ý tiết diện, xuất Excel." },
  { key: "tai-lanh", title: "Tính tải lạnh HVAC", summary: "Tải lạnh, gió tươi, chọn máy từng phòng, chiller và bơm, xuất Excel." },
  { key: "dien-mat-troi", title: "Thiết kế điện mặt trời", summary: "Cấu hình tấm pin, biến tần, lưu trữ, dây điện, giá và thời gian hoàn vốn, xuất Excel." },
];
export const calcToolTitle = (tool: CalcTool) => CALC_TOOLS.find((item) => item.key === tool)!.title;
export const calcToolSrc = (tool: CalcTool) => `/tools/calc/${tool}.html`;
export const sharePath = (token: string) => `/chia-se/${token}`;

/** Khóa tự hết hạn nếu người sửa đóng máy, mất mạng (trùng với migration calc_docs). */
export const LOCK_MS = 150_000;
/** Người đang sửa gia hạn khóa; người xem hỏi lại để thấy nội dung mới và biết lúc khóa được nhả. */
export const HEARTBEAT_MS = 10_000;
export const WATCH_MS = 5_000;

/** Tên bản tính: gộp khoảng trắng, 1–120 ký tự. */
export function calcDocName(raw: string): string {
  const name = raw.replace(/\s+/g, " ").trim();
  if (!name) throw new Error("Nhập tên bản tính.");
  if (name.length > 120) throw new Error("Tên bản tính tối đa 120 ký tự.");
  return name;
}

export type CalcData = Record<string, unknown>;
export type CalcAccess = { id: string } | { token: string };
export type CalcDocItem = { id: string; tool: CalcTool; name: string; shareToken: string | null; busyName: string | null; updatedByName: string; updatedAt: string };
export type CalcDocState = {
  tool: CalcTool; name: string; version: number; editing: boolean; busyName: string | null; busyPartner: boolean;
  updatedAt: string; updatedByName: string; shareToken: string | null; data: CalcData | null;
};

/* ---------- Bản sao luật của máy chủ cho chế độ demo (chưa cấu hình Supabase) ---------- */
export type CalcLock = { session: string; name: string; partner: boolean; until: number };
export type CalcDocRecord = { id: string; tool: CalcTool; name: string; data: CalcData; version: number; shareToken: string | null; lock: CalcLock | null; updatedByName: string; updatedAt: string };

const OWNER_NAME = "Demo";
export const canOpenCalcDoc = (doc: CalcDocRecord, access: CalcAccess) => ("id" in access ? doc.id === access.id : doc.shareToken === access.token);
export const calcBusyName = (doc: CalcDocRecord, now: number) => (doc.lock && doc.lock.until > now ? doc.lock.name : null);

export function syncCalcDoc(doc: CalcDocRecord, access: CalcAccess, session: string, options: { take: boolean; knownVersion: number }, now: number): { doc: CalcDocRecord; state: CalcDocState } {
  const partner = "token" in access;
  const mine = doc.lock?.session === session;
  const busy = !mine && calcBusyName(doc, now) !== null;
  const editing = mine || (options.take && !busy);
  const next = editing ? { ...doc, lock: { session, partner, name: partner ? "Đối tác" : OWNER_NAME, until: now + LOCK_MS } } : doc;
  return {
    doc: next,
    state: {
      tool: doc.tool, name: doc.name, version: doc.version, editing,
      busyName: busy ? (partner && !doc.lock!.partner ? "Thiên Nhật Minh" : doc.lock!.name) : null, busyPartner: busy && doc.lock!.partner,
      updatedAt: doc.updatedAt, updatedByName: partner ? "" : doc.updatedByName, shareToken: partner ? null : doc.shareToken,
      data: doc.version === options.knownVersion ? null : doc.data,
    },
  };
}
/** null: không còn giữ khóa, không được ghi. */
export function saveCalcDoc(doc: CalcDocRecord, session: string, data: CalcData, now: number): CalcDocRecord | null {
  if (doc.lock?.session !== session) return null;
  return { ...doc, data, version: doc.version + 1, updatedByName: doc.lock.name, updatedAt: new Date(now).toISOString(), lock: { ...doc.lock, until: now + LOCK_MS } };
}
export const leaveCalcDoc = (doc: CalcDocRecord, session: string): CalcDocRecord => (doc.lock?.session === session ? { ...doc, lock: null } : doc);
export const shareCalcDoc = (doc: CalcDocRecord, token: string | null): CalcDocRecord => ({ ...doc, shareToken: token, lock: doc.lock?.partner ? null : doc.lock });
