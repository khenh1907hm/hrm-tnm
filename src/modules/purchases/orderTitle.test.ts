import { describe, expect, it } from "vitest";
import { nextPurchaseRound, orderTitle } from "./orderTitle";

describe("tên đơn hàng nháp POD-<mã dự án>-<mã vật tư>-<lần mua>", () => {
  const orders = [
    { id: "1", projectId: "p1", budgetCode: "182" }, { id: "2", projectId: "p1", budgetCode: "182" },
    { id: "3", projectId: "p1", budgetCode: "177" }, { id: "4", projectId: "p2", budgetCode: "182" }, { id: "5", projectId: null, budgetCode: null },
  ];
  it("đếm theo cùng dự án và cùng mã vật tư", () => {
    expect(nextPurchaseRound(orders, "p1", "182")).toBe(3);
    expect(nextPurchaseRound(orders, "p1", "177")).toBe(2);
    expect(nextPurchaseRound(orders, "p3", "182")).toBe(1);
  });
  it("không tính chính đơn đang sửa", () => {
    expect(nextPurchaseRound(orders, "p1", "182", "2")).toBe(2);
  });
  it("ghép tên, lần mua 2 chữ số", () => {
    expect(orderTitle("Pr2026-147", "182", 1)).toBe("POD-Pr2026-147-182-01");
    expect(orderTitle(" DA-1 ", "177", 12)).toBe("POD-DA-1-177-12");
  });
});
