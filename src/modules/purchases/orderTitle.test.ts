import { describe, expect, it } from "vitest";
import { budgetFileName, contractFileName, nextPurchaseRound, orderTitle, paymentFileName, podNameOf, poFileName } from "./orderTitle";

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

const order = (id: string, createdAt: string, title = "YCVT-X-001 · cảm biến", budgetCode: string | null = "182") => ({ id, projectId: "p1", budgetCode, title, createdAt });

describe("podNameOf", () => {
  it("đặt tên POD-<mã dự án>-<mã vật tư>-<lần đặt> cho đơn mang tên phiếu vật tư", () => {
    const orders = [order("a", "2026-12-01"), order("b", "2026-12-02")];
    expect(podNameOf(orders[1]!, "Pr2026-149", orders)).toBe("POD-Pr2026-149-182-02");
  });
  it("giữ tên đã là POD; chưa có mã vật tư thì chưa đặt được", () => {
    expect(podNameOf(order("a", "2026-12-01", "POD-Pr2026-149-182-001"), "Pr2026-149", [])).toBe("POD-Pr2026-149-182-001");
    expect(podNameOf(order("a", "2026-12-01", "Mua hàng", null), "Pr2026-149", [])).toBeNull();
  });
});

describe("tên file phiếu xuất: chỉ mã phiếu", () => {
  it("PO theo POD của đơn: PO-<mã dự án>-<mã vật tư>-<lần đặt>; chưa có mã vật tư thì số PO", () => {
    expect(poFileName("POD-Pr2026-149-182-02", "PO-Pr2026-149-003")).toBe("PO-Pr2026-149-182-02");
    expect(poFileName(null, "PO-Pr2026-149-003")).toBe("PO-Pr2026-149-003");
  });
  it("đề nghị thanh toán, xác nhận dự án, ngân sách", () => {
    expect(paymentFileName("RFP-2612-0005", "DH-1", "182")).toBe("RFP-2612-0005-182");
    expect(paymentFileName("", "DH-1", null)).toBe("DH-1");
    expect(contractFileName("Pr2026-149", 1)).toBe("CFC-Pr2026-149-01");
    expect(budgetFileName("Pr2026-149-02")).toBe("NS-Pr2026-149-02");
  });
});
