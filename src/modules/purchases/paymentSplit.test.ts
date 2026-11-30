import { describe, expect, it } from "vitest";
import { orderPath, paymentIssue, paymentSplit, paymentTermsLabel, termsIssue } from "./flow";
import { paymentTermsText } from "../procurement-forms/forms";

describe("chia % thanh toán: tạm ứng + trước nhận hàng, sau nhận hàng tự tính đủ 100%", () => {
  it("chọn cả tạm ứng và trước nhận hàng, phần sau nhận hàng = 100 − hai phần kia", () => {
    const order = { advanceRequired: true, advancePct: 30, prepayRequired: true, prepayPct: 40 };
    expect(paymentSplit(order)).toEqual({ advance: 30, prepay: 40, final: 30 });
    expect(paymentTermsLabel(order)).toBe("Tạm ứng 30% · Trước nhận hàng 40% · Sau nhận hàng 30% (chi ngày 15 tháng sau)");
    expect(paymentTermsText(order)).toBe("Tạm ứng 30% sau khi NCC ký xác nhận PO; thanh toán 40% trước khi giao hàng (theo đề nghị thanh toán được duyệt); thanh toán 30% sau khi nhận hàng, có biên bản giao nhận hai bên ký và hóa đơn GTGT, chi vào ngày 15 tháng sau tháng nhận đủ chứng từ (theo quy định thanh toán của Thiên Nhật Minh).");
    expect(termsIssue(order)).toBeNull();
  });
  it("tạm ứng + trước nhận hàng vượt 100% thì báo lỗi; % trước nhận hàng phải > 0", () => {
    expect(termsIssue({ advanceRequired: true, advancePct: 60, prepayRequired: true, prepayPct: 50 })).toBe("PO_TERMS_OVER_100");
    expect(termsIssue({ advanceRequired: false, advancePct: null, prepayRequired: true, prepayPct: 0 })).toBe("PO_PREPAY_PCT");
    expect(termsIssue({ advanceRequired: true, advancePct: 30, prepayRequired: true, prepayPct: 70 })).toBeNull();
  });
  it("đơn cũ chọn trước nhận hàng chưa có %: phần trước nhận hàng là toàn bộ phần còn lại", () => {
    expect(paymentSplit({ advanceRequired: true, advancePct: 30, prepayRequired: true })).toEqual({ advance: 30, prepay: 70, final: 0 });
  });
  it("còn % sau nhận hàng thì thanh tiến trình có bước thanh toán cuối, hết % thì không", () => {
    const keys = (prepayPct: number) => orderPath({ status: "approved", usesChain: true, advanceRequired: true, advancePct: 30, prepayRequired: true, prepayPct }, []).map((step) => step.key);
    expect(keys(40)).toEqual(expect.arrayContaining(["advance", "prepayment", "final"]));
    expect(keys(70)).not.toContain("final");
  });
  it("đề nghị thanh toán trước nhận hàng không vượt % đã chốt", () => {
    const order = { totalEstimate: 100_000_000, totalActual: null, advanceRequired: true, advancePct: 30, prepayRequired: true, prepayPct: 40 };
    const payments = [{ kind: "advance" as const, amount: 30_000_000, status: "paid" as const }];
    expect(paymentIssue(order, payments, { kind: "prepayment", amount: 40_000_000, vatAmount: 0, invoiceNo: "HD1" })).toBeNull();
    expect(paymentIssue(order, payments, { kind: "prepayment", amount: 40_000_001, vatAmount: 0, invoiceNo: "HD1" })).toBe("PO_PREPAY_OVER_PCT");
  });
});
