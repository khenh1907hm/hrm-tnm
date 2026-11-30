/**
 * Thông tin chung của Công ty TNHH Thiên Nhật Minh (TNM): dùng lại cho mọi biểu mẫu, phiếu xuất Excel / PDF.
 * Logo: public/tnm-emblem.png (PNG nền trong, 240 × 150). Sửa thông tin công ty thì sửa tại đây.
 */
export const TNM_COMPANY = {
  nameVi: "CÔNG TY TNHH THIÊN NHẬT MINH",
  nameEn: "THIEN NHAT MINH Co. Ltd",
  shortName: "TNM",
  addressVi: "75 Nguyễn Cửu Đàm, phường Tân Sơn Nhì, TP. Hồ Chí Minh",
  addressEn: "75 Nguyen Cuu Dam, Tan Son Nhi Ward, Tan Phu Dist., Ho Chi Minh City, Viet Nam",
  /** Địa chỉ giao hàng văn phòng in trên đơn mua. */
  deliveryAddress: "75 Nguyễn Cửu Đàm, phường Tân Sơn Nhì",
  tel: "(84-8) 38126 990",
  email: "ng.luan@thiennhatminh.com",
  website: "www.thiennhatminh.com",
  emailDomain: "thiennhatminh.com",
  taxCode: "0303590774",
  bankAccount: "007.100.210157.6",
  bankName: "Trading Joint Stock Bank for Foreign Trade of Vietnam, branch Tan Binh (Vietcombank)",
} as const;

/** Logo TNM (đường dẫn web) và kích thước gốc để chèn đúng tỉ lệ. */
export const TNM_LOGO = { path: "/tnm-emblem.png", width: 240, height: 150 } as const;

/** Dòng thông tin công ty ở đầu phiếu (tiếng Anh, như mẫu giấy của công ty). */
export const TNM_HEADER_LINES = [
  `Office : ${TNM_COMPANY.addressEn}`,
  `Tel.: ${TNM_COMPANY.tel}    Email: ${TNM_COMPANY.email}    Website: ${TNM_COMPANY.website}`,
  `Tax code: ${TNM_COMPANY.taxCode}    Account No.: ${TNM_COMPANY.bankAccount}`,
  `Bank name: ${TNM_COMPANY.bankName}`,
] as const;
