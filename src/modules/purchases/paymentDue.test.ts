import { describe, expect, it } from "vitest";
import { allowedActions, paymentDueDate, paymentTermsLabel, termsIssue } from "./flow";
import { paymentTermsText } from "../procurement-forms/forms";

describe("hạn thanh toán phần sau nhận hàng (tính từ ngày đủ chứng từ)", () => {
  it("quy định TNM: đủ chứng từ trong tháng thì chi ngày 15 tháng sau, giữ nguyên ngày 15", () => {
    expect(paymentDueDate({ paymentDueMode: "tnm", docsCollectedAt: "2026-12-03T02:00:00Z" })).toBe("2027-01-15");
    // 31/12 giờ Việt Nam (UTC còn 30/12) vẫn thuộc tháng 12
    expect(paymentDueDate({ paymentDueMode: "tnm", docsCollectedAt: "2026-12-31T16:30:00Z" })).toBe("2027-01-15");
    expect(paymentDueDate({ paymentDueMode: "tnm", docsCollectedAt: "2026-12-31T17:30:00Z" })).toBe("2027-02-15");
    expect(paymentDueDate({ docsCollectedAt: "2027-01-02T03:00:00Z" })).toBe("2027-02-15"); // mặc định = quy định TNM
    expect(paymentDueDate({ paymentDueMode: "tnm", docsCollectedAt: null })).toBeNull();
  });
  it("sau n ngày kể từ ngày đủ chứng từ", () => {
    expect(paymentDueDate({ paymentDueMode: "days", paymentDueDays: 30, docsCollectedAt: "2026-12-10T03:00:00Z" })).toBe("2027-01-09");
    expect(termsIssue({ advanceRequired: false, prepayRequired: false, paymentDueMode: "days", paymentDueDays: null })).toBe("PO_DUE_DAYS");
    expect(termsIssue({ advanceRequired: false, prepayRequired: false, paymentDueMode: "days", paymentDueDays: 30 })).toBeNull();
  });
  it("chứng từ thu trước khi hàng về: tính từ ngày nhận hàng", () => {
    expect(paymentDueDate({ paymentDueMode: "tnm", docsCollectedAt: "2026-12-03T02:00:00Z", receivedAt: "2027-01-05T02:00:00Z" })).toBe("2027-02-15");
    expect(paymentDueDate({ paymentDueMode: "days", paymentDueDays: 10, docsCollectedAt: "2026-12-20T02:00:00Z", receivedAt: "2026-12-10T02:00:00Z" })).toBe("2026-12-30");
    expect(paymentDueDate({ docsCollectedAt: "2026-12-03T02:00:00Z", receivedAt: null })).toBeNull();
  });
  it("điều khoản ghi rõ hạn", () => {
    expect(paymentTermsLabel({ advanceRequired: true, advancePct: 30, prepayRequired: false })).toBe("Tạm ứng 30% · Sau nhận hàng 70% (chi ngày 15 tháng sau)");
    expect(paymentTermsText({ advanceRequired: false, advancePct: null, prepayRequired: false, paymentDueMode: "days", paymentDueDays: 45 })).toContain("trong vòng 45 ngày kể từ ngày nhận đủ chứng từ");
    expect(paymentTermsText({ advanceRequired: false, advancePct: null, prepayRequired: false })).toContain("chi vào ngày 15 tháng sau tháng nhận đủ chứng từ");
  });
  it("trả trước 100% thì không có nút đề nghị thanh toán sau nhận hàng", () => {
    const me = { userId: "u", isAdmin: true, isApprover: true, isPayer: true, seesAll: true, isPoIssuer: true };
    const base = { status: "received" as const, requesterId: "u", usesChain: false, docsCollectedAt: "2026-12-01T00:00:00Z", stockedAt: "x" };
    expect(allowedActions({ ...base, advanceRequired: false, prepayRequired: true, prepayPct: 100 }, me).has("requestFinal")).toBe(false);
    expect(allowedActions({ ...base, advanceRequired: true, advancePct: 30, prepayRequired: false }, me).has("requestFinal")).toBe(true);
  });
});
