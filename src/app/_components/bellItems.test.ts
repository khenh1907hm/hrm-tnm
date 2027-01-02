import { describe, expect, it } from "vitest";
import type { AppNotification, BoardCard } from "./accountApi";
import { bellGroups, inProject, NO_PROJECT, projectIdOfLink, projectLabel, projectOptions, type HandledStep, type PendingApproval } from "./bellItems";
import { groupOfDoc, groupOfTab, PROJECT_GROUPS, resolveReportTab, visibleGroups } from "./projects/projectNav";

const names = { p1: { code: "Pr2026-144", name: "MEGA" }, p2: { code: "Pr2026-147", name: "MURATA" } };
const pending: PendingApproval = { stepId: "s1", docType: "material", title: "YCVT-001 · 4 dòng vật tư", projectId: "p1", projectCode: "Pr2026-144", targetDate: "2026-12-15", link: "/du-an/p1?muc=yeu-cau-vat-tu" };
const note = (id: string, kind: string, extra: Partial<AppNotification> = {}) => ({ id, kind, title: id, body: "", link: "/du-an/p2?muc=hop-dong", createdAt: "2027-01-01T02:00:00Z", readAt: null, ...extra }) as AppNotification;
const card = (docId: string, column: BoardCard["column"]) => ({ docType: "budget", docId, projectId: "p2", projectCode: "Pr2026-147", title: docId, column, assignee: "Giám đốc", link: "/du-an/p2?muc=ngan-sach" }) as BoardCard;
const step = (docId: string, actedAt = "2027-01-01T03:00:00Z"): HandledStep => ({ docType: "budget", docId, result: "signed", actedAt });
const none = { pending: [], notes: [], handled: [], board: [] };

describe("chuông thông báo", () => {
  it("phiếu chờ ký giữ tên khâu làm tiêu đề, gắn lời nhắc chưa đọc và không lặp lại ở thông báo mới", () => {
    const groups = bellGroups({ ...none, pending: [pending], notes: [note("n1", "approval_pending", { link: pending.link }), note("n2", "approval_reminder")] });
    expect(groups.todo).toMatchObject([{ title: "Yêu cầu vật tư (P-COST-08)", note: "Đến lượt bạn ký · hạn 15/12/2026", noteIds: ["n1"] }]);
    expect(groups.news).toEqual([]);
  });
  it("tin nhắn, giao việc không nằm trong chuông", () => {
    const groups = bellGroups({ ...none, notes: ["chat_mention", "chat_reply", "task_assigned", "task_update"].map((kind) => note(kind, kind)) });
    expect([...groups.news, ...groups.done]).toEqual([]);
  });
  it("đã xử lý: chỉ giữ phiếu tôi đã ký mà chưa đi hết chuỗi; duyệt xong, quay lại lượt tôi thì bỏ", () => {
    const groups = bellGroups({ ...none, handled: ["a", "b", "c", "d", "a"].map((id) => step(id)), board: [card("a", "waiting"), card("b", "approved"), card("c", "returned"), card("d", "todo")] });
    expect(groups.done.map((item) => item.detail).sort()).toEqual(["a", "c"]);
  });
  it("thông báo đã đọc xuống phần đã xử lý, riêng báo duyệt xong đã đọc thì bỏ", () => {
    const readAt = "2027-01-01T04:00:00Z";
    const groups = bellGroups({ ...none, notes: [note("new", "approval_returned"), note("read", "delivery_due", { readAt }), note("passed", "approval_approved", { readAt })] });
    expect(groups.news.map((item) => item.title)).toEqual(["new"]);
    expect(groups.done.map((item) => item.title)).toEqual(["read"]);
  });
  it("lọc theo dự án, gom phiếu văn phòng vào mục riêng ở cuối", () => {
    const groups = bellGroups({ ...none, pending: [pending], notes: [note("n", "approval_returned"), note("office", "approval_returned", { link: "/dat-hang/x" })] });
    expect(projectOptions(groups, names)).toEqual([{ id: "p1", label: "Pr2026-144 - MEGA", count: 1 }, { id: "p2", label: "Pr2026-147 - MURATA", count: 1 }, { id: NO_PROJECT, label: "Không thuộc dự án", count: 1 }]);
    expect(groups.news.filter((item) => inProject(item, NO_PROJECT)).map((item) => item.title)).toEqual(["office"]);
    expect(groups.news.filter((item) => inProject(item, "p2")).map((item) => item.title)).toEqual(["n"]);
  });
  it("đọc dự án từ đường dẫn; thiếu tên thì ghi mã", () => {
    expect([projectIdOfLink("/du-an/p1?muc=x"), projectIdOfLink("/dat-hang/p1"), projectIdOfLink("/du-an/%E0")]).toEqual(["p1", "", ""]);
    expect([projectLabel("p1", "", names), projectLabel("p9", "Pr-9", names)]).toEqual(["Pr2026-144 - MEGA", "Pr-9"]);
  });
});

describe("thanh 4 nhóm của dự án", () => {
  it("đủ 4 nhóm, không còn Tài liệu, Chấm công; mục cũ vẫn thuộc đúng nhóm", () => {
    expect(PROJECT_GROUPS.map((group) => group.label)).toEqual(["Tổng quan", "Báo cáo", "Mua hàng", "Nhân sự"]);
    expect([groupOfTab("documents"), groupOfTab("timesheets")]).toEqual([null, null]);
    expect([groupOfTab("payments")?.key, groupOfTab("tools")?.key, groupOfTab("checks")?.key]).toEqual(["purchasing", "reports", "people"]);
    expect([groupOfDoc("budget"), groupOfDoc("amendment")]).toEqual(["overview", "purchasing"]);
  });
  it("nhóm không có mục nào được xem thì ẩn", () => {
    expect(visibleGroups((tab) => tab === "monthly" || tab === "people").map((group) => [group.key, group.items.length])).toEqual([["reports", 1], ["people", 1]]);
  });
  it("mục báo cáo không được xem thì về mục gần nhất xem được", () => {
    expect(resolveReportTab("reports", { daily: true, workdays: false })).toBe("daily");
    expect(resolveReportTab("weekly", { daily: false, workdays: true })).toBe("reports");
    expect(resolveReportTab("daily", { daily: false, workdays: false })).toBe("monthly");
    expect(resolveReportTab("budget", { daily: false, workdays: false })).toBe("budget");
  });
});
