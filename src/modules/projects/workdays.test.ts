import { describe, expect, it } from "vitest";
import type { WorkRow } from "./reports";
import type { ProjectMember } from "./types";
import { cumulativeDays, openingDaysOf } from "./openingHours";
import { cumulativeWorkdays, formatWorkdays, toWorkdays } from "./workdays";

const row = (part: Partial<WorkRow>) => ({ employeeId: "e1", team: "A", workDate: "2026-12-01", status: "approved", regularHours: 8, otHours: 0, ...part }) as WorkRow;
const member = (part: Partial<ProjectMember>) => ({ employeeId: "e1", displayName: "An", employeeCode: "NV1", team: "A", joinedOn: "2026-10-01", leftOn: null, ...part }) as ProjectMember;

describe("ngày công lũy kế", () => {
  it("quy giờ ra công theo giờ chuẩn, giờ chuẩn 0 không gây lỗi", () => {
    expect(toWorkdays(4, 8)).toBe(0.5);
    expect(toWorkdays(8, 0)).toBe(0);
    expect(formatWorkdays(1250.5)).toBe("1.250,5");
  });
  it("cộng từ đầu dự án tới ngày chọn, tách tháng, bỏ nháp / bị trả về / ngày sau", () => {
    const rows = [row({ workDate: "2026-11-30", otHours: 4 }), row({}), row({ workDate: "2026-12-02", status: "submitted", regularHours: 4, otHours: 2 }), row({ workDate: "2026-12-03", status: "draft" }), row({ workDate: "2026-12-03", status: "rejected" }), row({ workDate: "2026-12-05" })];
    const [an] = cumulativeWorkdays(rows, [member({})], "2026-12-04");
    expect(an).toMatchObject({ name: "An", totalHours: 20, totalOt: 6, monthHours: 12, monthOt: 2, pendingHours: 6 });
  });
  it("người đang trong dự án chưa có công vẫn hiện 0; người đã rời chỉ hiện khi từng có công", () => {
    const members = [member({}), member({ employeeId: "e2", displayName: "Bình", leftOn: "2026-11-15" }), member({ employeeId: "e3", displayName: "Châu", leftOn: "2026-11-15" })];
    const result = cumulativeWorkdays([row({ employeeId: "e2", workDate: "2026-11-10" })], members, "2026-12-04");
    expect(result.map((item) => [item.name, item.totalHours])).toEqual([["An", 0], ["Bình", 8]]);
  });
  it("công nhập trước quy từ giờ đã lưu rồi cộng hiện diện", () => {
    expect(openingDaysOf({ stdHours: 8, openingHours: 10_000 })).toBe(1250);
    expect(cumulativeDays({ stdHours: 8, openingHours: 10_000 }, 109)).toBe(1359);
  });
});
