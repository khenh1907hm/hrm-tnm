import { describe, expect, it } from "vitest";
import { chatDraftIssue, isOverdue, taskActions, type ChatDraft } from "./chat";

const draft = (part: Partial<ChatDraft> = {}): ChatDraft => ({ kind: "message", taskType: "general", body: "", dueOn: null, people: [], ...part });
describe("trao đổi và giao việc trong dự án", () => {
  it("tin cần nội dung hoặc tệp; việc cần nội dung và người nhận", () => {
    expect(chatDraftIssue(draft(), [])).toContain("Nhập nội dung");
    expect(chatDraftIssue(draft(), [{ name: "hd.pdf", size: 10 }])).toBeNull();
    expect(chatDraftIssue(draft({ kind: "task" }), [{ name: "hd.pdf", size: 10 }])).toContain("nội dung việc");
    expect(chatDraftIssue(draft({ kind: "task", body: "Mua cáp" }), [])).toContain("người nhận");
    expect(chatDraftIssue(draft({ kind: "task", body: "Mua cáp", people: ["a"] }), [])).toBeNull();
  });
  it("chặn tệp quá lớn, tệp trống, quá 10 tệp", () => {
    expect(chatDraftIssue(draft(), [{ name: "to.zip", size: 26 * 1024 * 1024 }])).toContain("25 MB");
    expect(chatDraftIssue(draft(), [{ name: "a", size: 0 }])).toContain("trống");
    expect(chatDraftIssue(draft(), Array.from({ length: 11 }, () => ({ name: "a", size: 1 })))).toContain("10");
  });
  it("nút theo vai trò", () => {
    const task = { status: "open" as const, authorId: "giao", people: [{ userId: "nhan", name: "" }] };
    expect(taskActions(task, "nhan", false)).toEqual(["doing", "done"]);
    expect(taskActions(task, "giao", false)).toEqual(["doing", "done", "cancelled"]);
    expect(taskActions(task, "khac", false)).toEqual([]);
    expect(taskActions({ ...task, status: "done" }, "nhan", false)).toEqual([]);
    expect(taskActions({ ...task, status: "done" }, "pm", true)).toEqual(["open"]);
  });
  it("quá hạn chỉ tính việc còn mở", () => {
    expect(isOverdue({ dueOn: "2026-12-01", status: "open" }, "2026-12-02")).toBe(true);
    expect(isOverdue({ dueOn: "2026-12-02", status: "open" }, "2026-12-02")).toBe(false);
    expect(isOverdue({ dueOn: "2026-12-01", status: "done" }, "2026-12-02")).toBe(false);
  });
});
