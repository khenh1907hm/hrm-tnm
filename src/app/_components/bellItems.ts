import { DOC_TYPE_LABELS, type ApprovalDocType } from "../../modules/purchases/approval";
import type { AppNotification, BoardCard } from "./accountApi";

/** Phiếu đang chờ chính tôi ký (my_approvals: máy chủ chỉ trả bước đang tới lượt, khâu đã qua tự mất). */
export type PendingApproval = { stepId: string; docType: ApprovalDocType; title: string; projectId: string; projectCode: string; targetDate: string; link: string };
/** Một lần tôi đã ký hoặc trả về. */
export type HandledStep = { docType: string; docId: string; result: "signed" | "returned"; actedAt: string };
/** Dự án theo id: mã và tên để ghi trên thông báo, làm bộ lọc. */
export type ProjectNames = Record<string, { code: string; name: string }>;

export type BellEntry = { key: string; title: string; projectId: string; projectCode: string; detail: string; note: string; link: string; noteIds: string[] };
export type BellGroups = { todo: BellEntry[]; news: BellEntry[]; done: BellEntry[] };

/** Trao đổi, giao việc trong dự án: nằm ở nút Tin nhắn, không lẫn vào chuông. */
const MESSAGE_KINDS = new Set<string>(["chat_mention", "chat_reply", "task_assigned", "task_update"]);
export const isMessageNote = (note: Pick<AppNotification, "kind">) => MESSAGE_KINDS.has(note.kind);
/** Lời nhắc ký đã có trong "Cần bạn duyệt", không lặp lại. */
const SIGN_KINDS = new Set<string>(["approval_pending", "approval_reminder"]);

export function projectIdOfLink(link: string): string {
  const id = /^\/du-an\/([^/?#]+)/.exec(link)?.[1];
  if (!id) return "";
  try { return decodeURIComponent(id); } catch { return ""; }
}

/** "Pr2026-144 - MURATA": mã và tên dự án; thiếu tên thì chỉ ghi mã. */
export function projectLabel(projectId: string, fallbackCode: string, names: ProjectNames): string {
  const project = names[projectId];
  return project ? [project.code, project.name].filter(Boolean).join(" - ") : fallbackCode;
}

const dmy = (iso: string) => iso.slice(0, 10).split("-").reverse().join("/");
const when = (iso: string) => new Date(iso).toLocaleString("vi-VN", { timeZone: "Asia/Ho_Chi_Minh", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });

/**
 * Chia chuông thành ba phần: cần tôi duyệt, thông báo mới, đã xử lý.
 * Đã xử lý = phiếu tôi đã ký / trả về mà phiếu CHƯA đi hết chuỗi ký, và thông báo đã đọc còn hiệu lực.
 * Phiếu đã duyệt xong (khâu đã qua) thì bỏ hẳn.
 */
export function bellGroups(input: { pending: readonly PendingApproval[]; notes: readonly AppNotification[]; handled: readonly HandledStep[]; board: readonly BoardCard[] }): BellGroups {
  const notes = input.notes.filter((note) => !isMessageNote(note));
  const todo = input.pending.map((item): BellEntry => ({
    key: `step:${item.stepId}`, title: DOC_TYPE_LABELS[item.docType], projectId: item.projectId, projectCode: item.projectCode, detail: item.title,
    note: `Đến lượt bạn ký${item.targetDate ? ` · hạn ${dmy(item.targetDate)}` : ""}`, link: item.link, noteIds: notes.filter((note) => !note.readAt && note.link === item.link).map((note) => note.id),
  }));
  const entry = (note: AppNotification): BellEntry => ({ key: `note:${note.id}`, title: note.title, projectId: projectIdOfLink(note.link), projectCode: "", detail: note.body, note: when(note.createdAt), link: note.link, noteIds: note.readAt ? [] : [note.id] });
  const info = notes.filter((note) => !SIGN_KINDS.has(note.kind));

  const cards = new Map(input.board.map((card) => [`${card.docType}:${card.docId}`, card]));
  const seen = new Set<string>();
  const signed: { at: string; entry: BellEntry }[] = [];
  for (const step of [...input.handled].sort((a, b) => b.actedAt.localeCompare(a.actedAt))) {
    const key = `${step.docType}:${step.docId}`;
    const card = cards.get(key);
    if (seen.has(key) || !card || (card.column !== "waiting" && card.column !== "returned")) continue;
    seen.add(key);
    const state = card.column === "returned" ? "phiếu đang bị trả về" : card.assignee ? `đang chờ ${card.assignee} ký` : "đang chờ người sau ký";
    signed.push({ at: step.actedAt, entry: {
      key: `doc:${key}`, title: DOC_TYPE_LABELS[card.docType as ApprovalDocType] ?? card.title, projectId: card.projectId ?? "", projectCode: card.projectCode, detail: card.title,
      note: `${step.result === "returned" ? "Bạn đã trả về" : "Bạn đã ký"} ${when(step.actedAt)}, ${state}`, link: card.link, noteIds: [],
    } });
  }
  const read = info.filter((note) => note.readAt && note.kind !== "approval_approved").map((note) => ({ at: note.createdAt, entry: entry(note) }));
  return {
    todo,
    news: info.filter((note) => !note.readAt).map(entry),
    done: [...signed, ...read].sort((a, b) => b.at.localeCompare(a.at)).map((item) => item.entry),
  };
}

/** Lọc theo dự án: "" = tất cả, NO_PROJECT = phiếu văn phòng và thông báo chung. */
export const NO_PROJECT = "-";
export const inProject = (entry: Pick<BellEntry, "projectId">, filter: string) => filter === "" || (filter === NO_PROJECT ? entry.projectId === "" : entry.projectId === filter);

/** Các dự án đang có trong chuông, kèm số mục, để chọn trong ô lọc. */
export function projectOptions(groups: BellGroups, names: ProjectNames): { id: string; label: string; count: number }[] {
  const found = new Map<string, { label: string; count: number }>();
  for (const item of [...groups.todo, ...groups.news, ...groups.done]) {
    const id = item.projectId || NO_PROJECT;
    const label = item.projectId ? projectLabel(item.projectId, item.projectCode, names) || "Dự án khác" : "Không thuộc dự án";
    const old = found.get(id);
    found.set(id, { label: old && old.label !== "Dự án khác" ? old.label : label, count: (old?.count ?? 0) + 1 });
  }
  return [...found].map(([id, value]) => ({ id, ...value })).sort((a, b) => Number(a.id === NO_PROJECT) - Number(b.id === NO_PROJECT) || a.label.localeCompare(b.label, "vi"));
}
