import { describe, expect, it } from "vitest";
import {
  consumablesUsed, groupLabel, groupsOf, issueProblem, issuesOfGroup, linesLikeBefore, mergeLines, parseCatalog, returnProblem, toolsToFlag, warehouseSection,
  type SiteIssue, type SiteIssueInput,
} from "./siteStore";

const report = {
  tasks: [
    { no: 1, task: "Lắp thiết bị MD-1FL", leader: "Đạt", members: ["Sửu", "Nam"] },
    { no: 2, task: "Kéo dây MD 1FL-2FL", leader: "Đạt", members: ["Nhật", "Trưởng", "D.Tuấn"] },
    { no: 3, task: "Kéo dây MD 1FL-2FL", leader: "Đạt", members: ["B.Tín", "P.An"] },
  ],
};

const issue = (over: Partial<SiteIssue> = {}): SiteIssue => ({
  id: "i1", projectId: "p1", date: "2026-12-02", no: "CP-PR26-159-261202-01", groupNo: 2, task: "Kéo dây MD 1FL-2FL", leader: "Đạt", members: ["Nhật", "Trưởng", "D.Tuấn"],
  receiver: "Đạt", signature: "data:image/png;base64,AAA", cancelled: false, createdByName: "Kho", createdAt: "2026-12-02T00:10:00Z",
  lines: [
    { id: "l1", itemId: "v", name: "Vít bắn tôn", unit: "con", kind: "consumable", qty: 200, returned: 30, result: "ok", note: "", returnedByName: "Kho", returnedAt: "x" },
    { id: "l2", itemId: "k", name: "Máy khoan pin", unit: "cái", kind: "returnable", qty: 1, returned: 0, result: "pending", note: "", returnedByName: "", returnedAt: null },
  ],
  ...over,
});

describe("Kho công trình: nhóm theo báo cáo ngày", () => {
  it("SI-G1: mỗi dòng công việc là một nhóm, kể cả hai dòng cùng tên công việc khác thành viên", () => {
    const groups = groupsOf(report, []);
    expect(groups.map((group) => group.groupNo)).toEqual([1, 2, 3]);
    expect(new Set(groups.map((group) => group.key)).size).toBe(3);
    expect(groupLabel(groups[1]!)).toBe("#2 Kéo dây MD 1FL-2FL · Đạt (Nhật, Trưởng, D.Tuấn)");
  });

  it("SI-G2: nhóm thêm tay và nhóm đã có phiếu nhưng không có trong báo cáo vẫn hiện, không trùng", () => {
    const extra = { key: "", groupNo: null, task: "Thầu phụ PCCC", leader: "Hùng", members: [] };
    const fromIssue = issue({ id: "i9", groupNo: null, task: "Nhóm sửa máy", leader: "Lợi", members: ["Phát"] });
    const groups = groupsOf(report, [issue(), fromIssue], [extra, extra]);
    expect(groups.map((group) => group.task)).toEqual(["Lắp thiết bị MD-1FL", "Kéo dây MD 1FL-2FL", "Kéo dây MD 1FL-2FL", "Nhóm sửa máy", "Thầu phụ PCCC"]);
    expect(issuesOfGroup(groups[1]!, [issue(), fromIssue]).map((item) => item.id)).toEqual(["i1"]);
    expect(issuesOfGroup(groups[2]!, [issue()])).toEqual([]);
  });

  it("SI-G3: không có báo cáo ngày thì chỉ còn nhóm từ phiếu / thêm tay; phiếu đã hủy không tạo nhóm", () => {
    expect(groupsOf(null, [issue({ cancelled: true })])).toEqual([]);
  });
});

describe("Kho công trình: phiếu cấp và thu hồi", () => {
  const input: SiteIssueInput = { date: "2026-12-02", groupNo: 2, task: "Kéo dây", leader: "Đạt", members: [], receiver: "Đạt", signature: "data:image/png;base64,A", lines: [{ itemId: null, name: "Vít", unit: "con", kind: "consumable", qty: 10 }] };

  it("SI-01: phiếu cần ngày, nhóm, người ký, chữ ký và ít nhất một món số lượng > 0", () => {
    expect(issueProblem(input)).toBeNull();
    expect(issueProblem({ ...input, signature: "" })).toBe("SI_SIGNATURE_REQUIRED");
    expect(issueProblem({ ...input, receiver: " " })).toBe("SI_RECEIVER_REQUIRED");
    expect(issueProblem({ ...input, lines: [] })).toBe("SI_LINES_REQUIRED");
    expect(issueProblem({ ...input, lines: [{ ...input.lines[0]!, qty: 0 }] })).toBe("SI_BAD_LINE");
    expect(issueProblem({ ...input, task: "", leader: "" })).toBe("SI_GROUP_REQUIRED");
  });

  it("SI-02: tiêu hao chỉ chốt số dư; thu hồi Đủ phải đủ số, Thiếu phải ít hơn và có lý do, Hỏng có lý do", () => {
    const tool = { kind: "returnable" as const, qty: 2 };
    expect(returnProblem({ kind: "consumable", qty: 200 }, { result: "ok", returned: 30, note: "" })).toBeNull();
    expect(returnProblem({ kind: "consumable", qty: 200 }, { result: "ok", returned: 201, note: "" })).toBe("SI_BAD_RETURN");
    expect(returnProblem({ kind: "consumable", qty: 200 }, { result: "missing", returned: 0, note: "mất" })).toBe("SI_BAD_RETURN");
    expect(returnProblem(tool, { result: "ok", returned: 2, note: "" })).toBeNull();
    expect(returnProblem(tool, { result: "ok", returned: 1, note: "" })).toBe("SI_BAD_RETURN");
    expect(returnProblem(tool, { result: "missing", returned: 1, note: "" })).toBe("SI_NOTE_REQUIRED");
    expect(returnProblem(tool, { result: "missing", returned: 1, note: "rơi ở tầng 2" })).toBeNull();
    expect(returnProblem(tool, { result: "missing", returned: 2, note: "rơi ở tầng 2" })).toBe("SI_BAD_RETURN");
    expect(returnProblem(tool, { result: "damaged", returned: 2, note: "gãy mũi" })).toBeNull();
    expect(returnProblem(tool, { result: "kept", returned: 0, note: "" })).toBeNull();
  });

  it("SI-03: gộp món trùng khi cấp, bỏ dòng số lượng 0", () => {
    expect(mergeLines([
      { itemId: "v", name: "Vít", unit: "con", kind: "consumable", qty: 100 },
      { itemId: "v", name: "Vít", unit: "con", kind: "consumable", qty: 50 },
      { itemId: null, name: " Băng keo ", unit: "cuộn", kind: "consumable", qty: 0 },
    ])).toEqual([{ itemId: "v", name: "Vít", unit: "con", kind: "consumable", qty: 150 }]);
  });

  it("SI-04: cấp giống lần trước lấy món của nhóm cùng công việc + nhóm trưởng ở ngày gần nhất", () => {
    const old = issue({ id: "o1", date: "2026-12-01" });
    const older = issue({ id: "o2", date: "2026-11-30", lines: [{ ...issue().lines[0]!, qty: 999 }] });
    const group = groupsOf(report, [])[1]!;
    expect(linesLikeBefore(group, [older, old]).map((line) => [line.name, line.qty])).toEqual([["Vít bắn tôn", 200], ["Máy khoan pin", 1]]);
    expect(linesLikeBefore(groupsOf(report, [])[0]!, [old])).toEqual([]);
  });
});

describe("Kho công trình: phần kho trong báo cáo ngày", () => {
  it("SI-R1: vật tư đã dùng = cấp − dư trả lại, gộp theo món; dụng cụ chưa trả bị đánh dấu", () => {
    const second = issue({ id: "i2", task: "Lắp thiết bị", leader: "Đạt", members: ["Sửu"], lines: [
      { ...issue().lines[0]!, id: "l3", qty: 50, returned: 0, result: "pending" },
      { ...issue().lines[1]!, id: "l4", name: "Máy cắt cầm tay", result: "missing", returned: 0, note: "chưa tìm thấy" },
      { ...issue().lines[1]!, id: "l5", name: "Búa", result: "ok", returned: 1 },
    ] });
    expect(consumablesUsed([issue(), second])).toEqual([{ name: "Vít bắn tôn", unit: "con", issued: 250, returned: 30, used: 220, open: true, groups: ["Kéo dây MD 1FL-2FL", "Lắp thiết bị"] }]);
    expect(toolsToFlag([issue(), second]).map((tool) => [tool.name, tool.result])).toEqual([["Máy khoan pin", "pending"], ["Máy cắt cầm tay", "missing"]]);
    const section = warehouseSection([issue(), second, issue({ id: "i3", cancelled: true })]);
    expect(section.issues).toBe(2);
    expect(section.tools.map((tool) => [tool.name, tool.resultLabel, tool.flag])).toEqual([["Máy khoan pin", "Chưa trả", true], ["Máy cắt cầm tay", "Thiếu", true], ["Búa", "Đủ", false]]);
    expect(section.signers.map((slip) => [slip.no, slip.time, slip.items, slip.status, slip.flag])).toEqual([
      ["CP-PR26-159-261202-01", "07:10", 2, "Chưa thu hồi 1", true],
      ["CP-PR26-159-261202-01", "07:10", 3, "Thiếu / hỏng 1 · Chưa chốt số dư 1", true],
    ]);
  });

  it("SI-C1: dán danh mục từ Excel (4 cột hoặc 3 cột không mã), bỏ dòng tiêu đề và dòng thiếu loại", () => {
    const { items, skipped } = parseCatalog("Mã\tTên\tĐVT\tLoại\nVT-1\tVít bắn tôn\tcon\tTiêu hao\nDC-1\tMáy khoan pin\tcái\tThu hồi giá trị cao\nThang 2m\tcái\tdụng cụ\nKhông loại\tcái\t\n");
    expect(items).toEqual([
      { code: "VT-1", name: "Vít bắn tôn", unit: "con", kind: "consumable", highValue: false },
      { code: "DC-1", name: "Máy khoan pin", unit: "cái", kind: "returnable", highValue: true },
      { code: "", name: "Thang 2m", unit: "cái", kind: "returnable", highValue: false },
    ]);
    expect(skipped).toBe(2);
  });
});
