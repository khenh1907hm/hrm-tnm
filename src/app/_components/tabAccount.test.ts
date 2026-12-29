import { describe, expect, it } from "vitest";
import { switchedFrom } from "./tabAccount";

const admin = { id: "a", email: "admin@x.vn" };
const other = { id: "b", email: "nv@x.vn" };

describe("tài khoản của tab", () => {
  it("báo khi tab khác đăng nhập tài khoản khác", () => {
    expect(switchedFrom(admin, other, false)).toEqual(admin);
  });
  it("không báo khi chính tab này đăng nhập, cùng tài khoản, hoặc tab mới mở", () => {
    expect(switchedFrom(admin, other, true)).toBeNull();
    expect(switchedFrom(admin, admin, false)).toBeNull();
    expect(switchedFrom(null, other, false)).toBeNull();
  });
});
