import { describe, expect, it } from "vitest";
import { chatDraftIssue, defaultMentions, isOverdue, mentionedIds, mentionQuery, splitMentions, taskActions, type ChatDraft } from "./chat";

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
  const people = [["thao", "Phạm Thu Thảo"], ["sep", "Võ Quốc Dũng"], ["kho", "Đỗ Kim My"], ["kt1", "Lê Lan"], ["kt2", "Trần Tùng"], ["hoa", "Hồ Đăng Hòa"], ["pm", "Nguyễn Văn An"], ["khoa", "Khoa"]].map(([userId, name]) => ({ userId: userId!, name: name!, note: "" }));
  const tags = [["pm", "pm"], ["accounting", "kt1"], ["accounting", "kt2"], ["warehouse", "kho"], ["leader", "sep"], ["intake", "hoa"], ["hr", "thao"], ["hr", "khong-mo-duoc"]].map(([tag, userId]) => ({ tag: tag!, userId: userId! }));
  const quick = defaultMentions(people, tags, "toi");
  const options = [...quick, { key: "khoa", label: "Khoa", hint: "", insert: "Khoa", userIds: ["khoa"] }];
  it("người mặc định: đúng thứ tự, bỏ chính mình và bộ phận chưa có ai", () => {
    expect(quick.map((item) => item.label)).toEqual(["Thảo", "Sếp", "Kho", "Kế toán", "Hòa", "PM"]);
    expect(quick[3]!.userIds).toEqual(["kt1", "kt2"]);
    expect(defaultMentions(people, tags, "pm").map((item) => item.label)).not.toContain("PM");
    expect(defaultMentions([], tags, null)).toEqual([]);
  });
  it("gắn tên bộ phận ra đủ người, không nhầm tên gần giống hay địa chỉ email", () => {
    expect(mentionedIds("@Kế toán và @Hồ Đăng Hòa xem giúp, @Kho.", options).sort()).toEqual(["hoa", "kho", "kt1", "kt2"]);
    expect(mentionedIds("@Khoa ơi", options)).toEqual(["khoa"]);
    expect(mentionedIds("gửi a@Kho hoặc Sếp", options)).toEqual([]);
  });
  it("tô màu đoạn gắn tên, chữ còn lại giữ nguyên", () => {
    const parts = splitMentions("Nhờ @Kho và @Hồ Đăng Hòa nhé", [{ name: "Hồ Đăng Hòa" }]);
    expect(parts.filter((part) => part.mention).map((part) => part.text)).toEqual(["@Kho", "@Hồ Đăng Hòa"]);
    expect(parts.map((part) => part.text).join("")).toBe("Nhờ @Kho và @Hồ Đăng Hòa nhé");
    expect(splitMentions("@Kho", [])).toEqual([{ text: "@Kho", mention: false }]);
  });
  it("gợi ý khi đang gõ @, thôi gợi ý khi đã chọn xong", () => {
    expect(mentionQuery("Nhờ @", options)).toEqual({ from: 4, query: "" });
    expect(mentionQuery("Nhờ @hồ đ", options)).toEqual({ from: 4, query: "hồ đ" });
    expect(mentionQuery("@Hồ Đăng Hòa xem", options)).toBeNull();
    expect(mentionQuery("a@b", options)).toBeNull();
  });
});
