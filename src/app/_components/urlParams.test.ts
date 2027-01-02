import { describe, expect, it } from "vitest";
import { tabOfSlug, TAB_SLUGS } from "./projects/projectNav";
import { withParam } from "./urlParams";

describe("mỗi tab một đường dẫn", () => {
  it("đổi, bỏ một tham số và giữ tham số khác", () => {
    expect(withParam("/dat-hang", "?muc=dat-hang", "loc", "tat-ca")).toBe("/dat-hang?muc=dat-hang&loc=tat-ca");
    expect(withParam("/dat-hang", "?muc=dat-hang", "muc", null)).toBe("/dat-hang");
  });
  it("mọi mục của dự án có đường dẫn riêng và đọc ngược lại đúng mục", () => {
    const slugs = Object.values(TAB_SLUGS);
    expect(new Set(slugs).size).toBe(slugs.length);
    for (const [tab, slug] of Object.entries(TAB_SLUGS)) expect(tabOfSlug(slug)).toBe(tab);
    expect([tabOfSlug(null), tabOfSlug("khong-co")]).toEqual([null, null]);
  });
});
