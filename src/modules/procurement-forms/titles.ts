/** Mã và tên các biểu mẫu quy trình (nhẹ, dùng được ở nút / tên file mà không phải tải cả bộ điền mẫu Excel). */
export type FormCode = "P-COST-01" | "P-COST-03" | "P-COST-05" | "P-COST-08" | "P-CC-07" | "P-CC-08" | "P-CF-03";
export const FORM_TITLES: Record<FormCode, string> = {
  "P-COST-01": "Xác nhận dự án", "P-COST-03": "Ngân sách dự án", "P-COST-05": "Báo cáo giải thích", "P-COST-08": "Phiếu yêu cầu vật tư",
  "P-CC-07": "Đơn đặt hàng nháp", "P-CC-08": "Đơn đặt hàng", "P-CF-03": "Yêu cầu thanh toán",
};
