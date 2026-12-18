
/** So trùng mã dự án: không phân biệt hoa thường, khoảng trắng và dấu - _ . / (PR2026-147 trùng PR-2026-147). */
export const projectCodeKey = (code: string) => code.toLowerCase().replace(/[\s\-_./]/g, "");
