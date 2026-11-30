import { describe, expect, it } from "vitest";
import { deliveryAddressFor, deliveryKindOf, deliveryText, OFFICE_ADDRESS, projectAddress } from "./delivery";

const site = { code: "Pr25001-01", address: "Lô C2, KCN Hòa Khánh, Đà Nẵng", site: "https://www.google.com/maps?q=16.07,108.15" };

describe("Giao tới: Văn phòng / Dự án / Khác", () => {
  it("Văn phòng in đúng địa chỉ công ty", () => {
    expect(OFFICE_ADDRESS).toBe("75 Nguyễn Cửu Đàm, phường Tân Sơn Nhì");
    const office = deliveryAddressFor("office", site);
    expect(office).toBe(OFFICE_ADDRESS);
    expect(deliveryKindOf(office, site)).toBe("office");
  });
  it("Dự án lấy địa chỉ công trình, không lấy link tọa độ", () => {
    expect(deliveryAddressFor("project", site)).toBe("Lô C2, KCN Hòa Khánh, Đà Nẵng");
    expect(deliveryKindOf("Lô C2, KCN Hòa Khánh, Đà Nẵng", site)).toBe("project");
    expect(projectAddress({ site: "https://maps.app.goo.gl/x" })).toBe("");
    expect(projectAddress({ site: "KCN Đà Nẵng" })).toBe("KCN Đà Nẵng");
    expect(deliveryAddressFor("project", null)).toBe("");
  });
  it("Khác in thẳng địa chỉ gõ tay", () => {
    expect(deliveryKindOf("Kho ông Ba, Q.7", site)).toBe("other");
    expect(deliveryAddressFor("other", site, "Kho ông Ba")).toBe("Kho ông Ba");
    expect(deliveryAddressFor("other", site, OFFICE_ADDRESS)).toBe("");
    expect(deliveryKindOf("", null, "project")).toBe("project");
  });
  it("đơn cũ còn tiền tố vẫn đọc được loại và in bỏ tiền tố", () => {
    expect(deliveryKindOf("Văn phòng: 75 Nguyễn Cửu Đàm, P. Tân Sơn Nhì, Tp. Hồ Chí Minh")).toBe("office");
    expect(deliveryText("Văn phòng: 75 Nguyễn Cửu Đàm, P. Tân Sơn Nhì, Tp. Hồ Chí Minh")).toBe(OFFICE_ADDRESS);
    expect(deliveryKindOf("Dự án Pr25001-01: KCN Đà Nẵng")).toBe("project");
    expect(deliveryText("Dự án Pr25001-01: KCN Đà Nẵng")).toBe("KCN Đà Nẵng");
    expect(deliveryText("Kho ông Ba")).toBe("Kho ông Ba");
  });
});
