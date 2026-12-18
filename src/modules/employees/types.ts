import type { Gender } from "../../lib/vietnam/cccd";
import type { FileRef } from "../certificates/types";
export const POSITIONS = ["Giám đốc", "Nhân sự", "Trưởng phòng kỹ thuật", "Nhân viên kỹ thuật", "Nhân viên hiện trường"] as const;
export type Position = (typeof POSITIONS)[number];
/** inactive = Không hoạt động: vẫn hiện trong danh sách nhưng không nhắc hạn chứng chỉ. */
export type EmploymentStatus = "active" | "on_leave" | "inactive" | "resigned";
/**
 * CERT-14: chỉ nhân sự còn hoạt động (đang làm, tạm nghỉ) và chưa lưu trữ mới bắt buộc chứng chỉ và được báo thiếu / sắp hết hạn / hết hạn.
 * Không hoạt động, đã nghỉ việc, đã lưu trữ: chứng chỉ vẫn xem được nhưng không bắt buộc, không báo.
 */
export const needsCertificates = (employee: { status: EmploymentStatus; archivedAt?: string | null }) =>
  (employee.status === "active" || employee.status === "on_leave") && !employee.archivedAt;
export type EmployeeInput = {
  code: string; name: string; dob: string; gender: Gender; cccd: string; phone: string;
  /** Email cá nhân / công việc, không bắt buộc (dùng khi kéo dữ liệu, gửi thông báo). */
  email?: string;
  home: string; address: string; currentAddress?: string; position: Position; group: number | null;
  /** Ngày bắt đầu làm nghề — dùng để tính kinh nghiệm. */
  startDate: string;
  /** Ngày bắt đầu làm việc tại TNM. */
  companyStartDate?: string | null;
  emergencyContactId: string | null; status: EmploymentStatus; endDate: string | null;
  mismatchOverrideReason?: string;
  /** Ảnh chữ ký của chính nhân sự (PNG nền trong suốt, dạng data URL), có thể để trống. */
  signatureImage?: string | null;
  /** Ảnh chân dung 3×4 trong kho lưu trữ (thư mục employees). */
  photo?: FileRef | null;
};
export type Employee = Omit<EmployeeInput, "photo"> & {
  /** Như EmployeeInput; chuỗi data URL là dữ liệu cũ chưa chuyển sang kho, chỉ còn đọc. */
  photo?: FileRef | string | null;
  id: string; version: number; archivedAt: string | null; archivedBy: string | null;
  archiveReason: string | null; cccdMismatchOverrideReason: string | null;
  /** Giá trị trường tùy chỉnh của mẫu hồ sơ (phạm vi "theo nhân sự"): chữ, ngày ISO, "true"/"" cho ô đánh dấu. */
  extraFields?: Record<string, string>;
  /** Ảnh của trường tùy chỉnh kiểu ảnh, theo khóa trường. */
  extraFiles?: Record<string, FileRef>;
};

/** Còn đang làm: được chọn làm thành viên và đưa vào hồ sơ xuất (bỏ người nghỉ việc, không hoạt động, đã lưu trữ). */
export const isWorking = (employee: { status: EmploymentStatus; archivedAt?: string | null }) => !employee.archivedAt && employee.status !== "resigned" && employee.status !== "inactive";
