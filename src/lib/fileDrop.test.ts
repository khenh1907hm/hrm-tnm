import { describe, expect, it } from "vitest";
import { acceptText, acceptsFile, pickDropped } from "./fileDrop";

const file = (name: string, type = "") => ({ name, type });

describe("kéo thả file", () => {
  it("nhận theo đuôi file, loại MIME và nhóm image/*", () => {
    expect(acceptsFile("", file("a.dwg"))).toBe(true);
    expect(acceptsFile(".xlsx", file("Báo giá.XLSX"))).toBe(true);
    expect(acceptsFile(".xlsx", file("a.xls"))).toBe(false);
    expect(acceptsFile("application/pdf", file("a.pdf", "application/pdf"))).toBe(true);
    expect(acceptsFile("image/*", file("a.png", "image/png"))).toBe(true);
    expect(acceptsFile("image/*", file("a.heic"))).toBe(true);
    expect(acceptsFile("image/*", file("a.pdf", "application/pdf"))).toBe(false);
    expect(acceptsFile("video/*", file("a.heic"))).toBe(false);
  });

  it("ghi loại file dễ đọc, bỏ trùng và bỏ loại MIME khó hiểu", () => {
    expect(acceptText("application/pdf,.pdf,image/*")).toBe(".pdf, ảnh");
    expect(acceptText(".docx,application/vnd.openxmlformats-officedocument.wordprocessingml.document")).toBe(".docx");
    expect(acceptText("")).toBe("");
  });

  it("bỏ file sai loại, ô một file chỉ lấy file đầu, và nói rõ lý do", () => {
    const xlsx = file("a.xlsx"), second = file("b.xlsx"), pdf = file("c.pdf", "application/pdf");
    expect(pickDropped([xlsx, second], ".xlsx", true)).toEqual({ files: [xlsx, second], warning: "" });
    expect(pickDropped([pdf, xlsx], ".xlsx", false)).toEqual({ files: [xlsx], warning: "Không nhận c.pdf. Chỗ này chỉ nhận: .xlsx." });
    expect(pickDropped([xlsx, second], ".xlsx", false)).toEqual({ files: [xlsx], warning: "Chỗ này chỉ nhận 1 file, đã lấy a.xlsx." });
    expect(pickDropped([pdf], "text/x-la", true)).toEqual({ files: [], warning: "Không nhận c.pdf." });
  });
});
