import { describe, expect, it } from "vitest";
import { addDays } from "../../lib/dates";
import { cumulativeFrom, cumulativeHours, openingHoursOf } from "./openingHours";

describe("giờ công nhập trước và giờ công lũy kế cả dự án", () => {
  it("nhập theo giờ; dự án cũ chỉ có số công thì quy ra giờ theo giờ chuẩn", () => {
    expect(openingHoursOf({ stdHours: 8, openingHours: 10_000 })).toBe(10_000);
    expect(openingHoursOf({ stdHours: 8, openingWorkdays: 125 })).toBe(1_000);
    expect(openingHoursOf({ stdHours: 8 })).toBe(0);
  });
  it("lũy kế = giờ nhập trước + hiện diện × giờ chuẩn của các báo cáo sau mốc", () => {
    expect(cumulativeHours({ stdHours: 8, openingHours: 10_000 }, 109)).toBe(10_872);
    expect(cumulativeFrom({ plannedStart: "2026-01-01", actualStart: null, openingAsOf: "2026-11-15" }, addDays)).toBe("2026-11-16");
    expect(cumulativeFrom({ plannedStart: "2026-01-01", actualStart: "2026-02-01", openingAsOf: null }, addDays)).toBe("2026-02-01");
  });
});
