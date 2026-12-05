import { describe, expect, it } from "vitest";
import { docFileName, docIssue, docNumber, nextSeq, systemTypesOf, type DocNumberParts } from "./documentNumber";

const drawing: DocNumberParts = { category: "drawing", projectName: "MUFG", projectCode: "", originator: "TNM", type: "SD", system: "AC", systemType: "", seq: 1, revision: 0 };
const document: DocNumberParts = { category: "document", projectName: "MUFG", projectCode: "", originator: "TNM", type: "ITP-MAT", system: "AC", systemType: "CHI", seq: 1, revision: 0 };

describe("đánh số bản vẽ / tài liệu dự án", () => {
  it("DOC_01 ghép số theo đúng mẫu trong quy tắc, bỏ phần trống", () => {
    expect(docNumber(drawing)).toBe("MUFG/TNM/SD/AC/001");
    expect(docNumber(document)).toBe("MUFG/TNM/ITP-MAT/AC/CHI/001/REV.00");
    expect(docNumber({ ...document, projectCode: "p01", seq: 12, revision: 3 })).toBe("MUFG/P01/TNM/ITP-MAT/AC/CHI/012/REV.03");
    // Hệ thống không có System Type: bỏ phần đó
    expect(docNumber({ ...document, type: "MOM", system: "GE", systemType: "" })).toBe("MUFG/TNM/MOM/GE/001/REV.00");
    // Bản vẽ không có System Type và REV dù có nhập
    expect(docNumber({ ...drawing, systemType: "CHI", revision: 2 })).toBe("MUFG/TNM/SD/AC/001");
    expect(systemTypesOf("drawing", "AC")).toEqual([]);
    expect(systemTypesOf("document", "ELC").map((item) => item.code)).toContain("FAS");
  });

  it("DOC_02 số thứ tự kế tiếp tính riêng từng loạt, phiên bản dùng chung số thứ tự", () => {
    const existing = [{ ...document, seq: 1 }, { ...document, seq: 1, revision: 1 }, { ...document, seq: 2 }, { ...document, systemType: "PAC", seq: 7 }, { ...drawing, seq: 4 }];
    expect(nextSeq(existing, document)).toBe(3);
    expect(nextSeq(existing, { ...document, systemType: "PAC" })).toBe(8);
    expect(nextSeq(existing, drawing)).toBe(5);
    expect(nextSeq(existing, { ...drawing, type: "DD" })).toBe(1);
  });

  it("DOC_03 kiểm tra dữ liệu trước khi lưu", () => {
    expect(docIssue({ ...document, title: "ITP chiller" })).toBeNull();
    expect(docIssue({ ...document, projectName: " ", title: "x y" })).toBe("DOC_PROJECT_NAME_REQUIRED");
    expect(docIssue({ ...document, originator: "T", title: "x y" })).toBe("DOC_ORIGINATOR_INVALID");
    expect(docIssue({ ...document, type: "SD", title: "x y" })).toBe("DOC_TYPE_INVALID");
    expect(docIssue({ ...drawing, system: "GE", title: "x y" })).toBe("DOC_SYSTEM_INVALID");
    expect(docIssue({ ...document, systemType: "FAS", title: "x y" })).toBe("DOC_SYSTEM_TYPE_INVALID");
    expect(docIssue({ ...document, seq: 0, title: "x y" })).toBe("DOC_SEQ_INVALID");
    expect(docIssue({ ...document, seq: 1000, title: "x y" })).toBe("DOC_SEQ_INVALID");
    expect(docIssue({ ...document, revision: -1, title: "x y" })).toBe("DOC_REVISION_INVALID");
    expect(docIssue({ ...document, title: " " })).toBe("DOC_TITLE_REQUIRED");
  });

  it("DOC_04 tên file tải về theo số tài liệu", () => {
    expect(docFileName("MUFG/TNM/SD/AC/001", "Chiller plant: layout", "ban ve.DWG")).toBe("MUFG_TNM_SD_AC_001 - Chiller plant layout.dwg");
    expect(docFileName("MUFG/TNM/MOM/GE/001/REV.00", "", "noext")).toBe("MUFG_TNM_MOM_GE_001_REV.00");
  });
});
