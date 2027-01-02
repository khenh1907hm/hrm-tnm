import { messagesVi } from "../../../messages.vi";
import type { Issue } from "../../../lib/result";
import type { Actor } from "../../../modules/auth/permissions";
import { hasAccess } from "../../../modules/auth/permissions";
import { errorCode, type ProjectStore } from "../../../modules/projects/store";
import type { App } from "../shared";
import type { Project, ProjectMember } from "../../../modules/projects/types";

/** Thông báo tiếng Việt cho mã lỗi, thay {name}, {hours}… bằng tham số. */
export function projectText(code: string, params: Record<string, string | number> = {}): string {
  const template = messagesVi[code] ?? "Thao tác không thành công.";
  return template.replace(/\{(\w+)\}/g, (_, key: string) => {
    const value = params[key];
    return value === undefined ? "" : typeof value === "number" ? value.toLocaleString("vi-VN") : value;
  });
}

export const issueMessage = (item: Issue) => projectText(item.code, item.params ?? {});

/** Lỗi do store ném ra → câu tiếng Việt ("TS_DAY_OVER_24:Nguyễn A" → "Nguyễn A bị chấm quá 24 giờ…"). */
export function errorMessage(error: unknown): string {
  const { code, detail } = errorCode(error);
  if (code === "PROJECT_SAVE_FAILED" && detail) return `${projectText(code)} (${detail})`;
  return projectText(code, { name: detail, days: detail });
}

/** Người đang xem là ai đối với dự án này (spec mục 2.2). */
export type ProjectViewer = {
  isAdmin: boolean;
  /** Admin hoặc PM: sửa thông tin dự án. */
  isPm: boolean;
  /** PM hoặc Chỉ huy trưởng: duyệt chấm công, xếp thành viên. */
  isLead: boolean;
  /** Các tổ mà người này là tổ trưởng. */
  leaderTeams: string[];
  /** Thủ kho công trình của dự án: cấp / thu hồi đồ ở tab Báo cáo ngày. */
  isStorekeeper?: boolean;
  /** An toàn dự án: lập báo cáo ngày, Manpower, báo cáo tháng, biên bản kiểm tra (không thấy tiền, không duyệt chấm công). */
  isSafety?: boolean;
  canSeeMoney: boolean;
  /** Xem các khâu mua hàng (YCVT, PO Draft, PO, đề nghị thanh toán). Chỉ huy trưởng và An toàn không xem. */
  seesPurchasing: boolean;
  /** Xem ngày công (chấm công, GPS, báo cáo công). An toàn không xem. */
  seesWorkdays: boolean;
  canEditProject: boolean;
};

export function viewerFor(actor: Actor, myEmployeeId: string | null, project: Project, members: readonly ProjectMember[]): ProjectViewer {
  const isAdmin = actor.role === "admin";
  const mine = myEmployeeId ? members.filter((member) => member.projectId === project.id && member.employeeId === myEmployeeId) : [];
  const isPm = isAdmin || (myEmployeeId !== null && project.pmEmployeeId === myEmployeeId) || mine.some((member) => member.role === "pm");
  // Kỹ sư của dự án làm được như PM (trừ thiết lập dự án); máy chủ còn tính thêm nhân viên kỹ thuật
  const isEngineer = mine.some((member) => member.role === "engineer");
  const isCommander = mine.some((member) => member.role === "commander");
  const isLead = isPm || isEngineer || isCommander;
  const leaderTeams = mine.filter((member) => member.role === "leader" && member.team).map((member) => member.team);
  // Tiền (vốn, ngân sách, đơn giá, chi phí): Admin, PM của dự án và người có quyền Tài chính dự án. Chỉ huy trưởng không thấy tiền.
  const isStorekeeper = mine.some((member) => member.role === "storekeeper");
  const isSafety = mine.some((member) => member.role === "safety");
  // Vai trò công trường: người có quyền mua hàng / tài chính toàn công ty vẫn xem được (máy chủ tính thêm phòng ban, người ký)
  const siteOnly = !isPm && (isCommander || isSafety) && !hasAccess(actor, "purchases.view") && !hasAccess(actor, "projects.finance");
  return {
    isAdmin, isPm, isLead, leaderTeams, isStorekeeper, isSafety, canSeeMoney: isPm || isEngineer || hasAccess(actor, "projects.finance"),
    seesPurchasing: !siteOnly, seesWorkdays: isPm || !isSafety || hasAccess(actor, "projects.view"), canEditProject: isPm || hasAccess(actor, "projects.manage"),
  };
}

/** Các tab của dự án mà người này được mở (dùng cho cả thanh tab và đường dẫn ?muc=). */
export function projectTabAllowed(tab: string, viewer: ProjectViewer, extra: { seesOverview: boolean; signsHere: boolean; preparesContract: boolean }): boolean {
  if (tab === "overview") return extra.seesOverview;
  if (tab === "budget" || tab === "explanatory") return viewer.isAdmin || viewer.canSeeMoney || extra.signsHere;
  if (tab === "contract") return viewer.isAdmin || viewer.canSeeMoney || extra.signsHere || extra.preparesContract;
  if (tab === "materials" || tab === "podraft" || tab === "purchases" || tab === "payments") return viewer.seesPurchasing || extra.signsHere;
  if (tab === "timesheets" || tab === "checks") return viewer.seesWorkdays;
  return true;
}

export const canCreateProject = (actor: Actor) => actor.role === "admin" || hasAccess(actor, "projects.manage");

/** Nhân sự để chọn khi thêm thành viên; null khi người xem không đọc được danh sách nhân sự. */
export type EmployeeOption = { id: string; code: string; name: string; position: string; phone?: string; email?: string; hasPhoto?: boolean;
  /** Chỉ có khi người xem được đọc hồ sơ nhân sự. */
  dob?: string };
export type EmployeeSource = {
  search(query: string): Promise<EmployeeOption[]>;
  /** Một nhân sự theo id (tên, số điện thoại, email) để điền sơ đồ tổ chức từ hồ sơ. */
  get?(employeeId: string): Promise<EmployeeOption | null>;
  /** Ảnh chân dung của nhân sự (để điền sơ đồ tổ chức); không có thì null. */
  photo?(employeeId: string): Promise<Blob | null>;
  /** Ứng dụng nhân sự đang chạy: có = người xem có mục Nhân sự, mở được hồ sơ chi tiết ngay trong dự án. */
  profileApp?: App;
  /** Mở hộp xuất của Nhân sự cho các nhân sự này: kèm hồ sơ chung (mẫu hồ sơ) hoặc chỉ thư mục chứng chỉ (.zip). Không có = không được xuất. */
  exportPeople?(employeeIds: readonly string[], withProfile: boolean): Promise<number>;
  /** "Xuất Excel thông tin" của mục Nhân sự cho các nhân sự này. */
  exportRoster?(employeeIds: readonly string[]): Promise<void>;
} | null;

/** Nhập số tiền có dấu chấm ngăn cách: "1.250.000" → 1250000. */
export const parseMoney = (text: string) => Number(text.replace(/[^\d]/g, "")) || 0;
export const moneyInput = (value: number) => value ? value.toLocaleString("vi-VN") : "";

/** Ngày kết thúc của dự án (thực tế, nếu chưa có thì dự kiến). */
export const projectEnd = (project: Pick<Project, "plannedEnd" | "actualEnd">) => project.actualEnd ?? project.plannedEnd;

/**
 * Ngày vào dự án mặc định cho người mới thêm: hôm nay nếu dự án đang trong thời gian thi công,
 * còn dự án đã làm xong từ trước (nhập lại để quản lý) hoặc chưa bắt đầu thì lấy ngày bắt đầu dự án.
 */
export function defaultJoinDate(project: Pick<Project, "plannedStart" | "plannedEnd" | "actualEnd">, today: string): string {
  return today > project.plannedStart && today <= projectEnd(project) ? today : project.plannedStart;
}

/** Ngày rời dự án khi bỏ người đã có chấm công: hôm nay, nhưng không quá ngày kết thúc dự án và không trước ngày vào. */
export function defaultLeaveDate(project: Pick<Project, "plannedEnd" | "actualEnd">, joinedOn: string, today: string): string {
  const end = projectEnd(project);
  const day = today < end ? today : end;
  return day < joinedOn ? joinedOn : day;
}

/**
 * Đặt một người làm PM chính / Chỉ huy trưởng (dùng chung cho tab Settings và ô PM / CHT trên sơ đồ tổ chức):
 * người đang giữ vai trò về Thành viên; người được chọn là thành viên thì đổi vai trò, chưa thì thêm mới; PM thì lưu luôn ở dự án.
 */
export async function assignKeyRole(store: ProjectStore, project: Project, members: readonly ProjectMember[], today: string, role: "pm" | "commander", option: EmployeeOption): Promise<void> {
  const active = (member: ProjectMember) => !member.leftOn || member.leftOn >= today;
  for (const member of members.filter((item) => item.role === role && active(item) && item.employeeId !== option.id)) {
    await store.saveMember({ ...member, role: "member" });
  }
  const pm = members.find((member) => member.employeeId === project.pmEmployeeId && active(member)) ?? members.find((member) => member.role === "pm" && active(member));
  const existing = members.find((member) => member.employeeId === option.id && active(member));
  if (existing) {
    if (existing.role !== role) await store.saveMember({ ...existing, role });
  } else {
    await store.saveMember({ projectId: project.id, employeeId: option.id, displayName: option.name, employeeCode: option.code, role, parentId: role === "pm" ? null : pm?.id ?? null, team: "", subcontractId: null, joinedOn: today, leftOn: null });
  }
  if (role === "pm") {
    const input: Partial<Project> = { ...project, pmEmployeeId: option.id };
    delete input.updatedAt;
    await store.saveProject(input as Parameters<ProjectStore["saveProject"]>[0]);
  }
}
