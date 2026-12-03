export type Signature = { id: string; name: string; role: string; file: { id: string; name: string; mime: string; size: number; hasTransparency: boolean }; isDefault: boolean; version: number;
  /** Chữ ký (kèm mộc) in vào chỗ Giám đốc ký trên Sơ đồ tổ chức dự án; chỉ một mục được chọn. */
  orgChart?: boolean };
