import type { Project } from "./types";

/**
 * Giờ công đã làm trước khi đưa dự án lên hệ thống (cả dự án, gồm kỹ sư), tính đến hết ngày openingAsOf.
 * Dự án cũ chỉ có số công (người × ngày) thì quy ra giờ theo giờ chuẩn mỗi ngày.
 */
export function openingHoursOf(project: Pick<Project, "stdHours"> & Partial<Pick<Project, "openingHours" | "openingWorkdays">>): number {
  if (project.openingHours && project.openingHours > 0) return project.openingHours;
  return (project.openingWorkdays ?? 0) * project.stdHours;
}

/** Ngày đầu tiên tính công từ báo cáo ngày: sau mốc giờ nhập trước, chưa có mốc thì từ ngày bắt đầu dự án. */
export function cumulativeFrom(project: Pick<Project, "plannedStart" | "actualStart"> & Partial<Pick<Project, "openingAsOf">>, addDays: (date: string, days: number) => string): string {
  return project.openingAsOf ? addDays(project.openingAsOf, 1) : (project.actualStart ?? project.plannedStart);
}

/** Ngày công lũy kế = giờ công lũy kế ÷ giờ chuẩn mỗi ngày. */
export function cumulativeDays(project: Pick<Project, "stdHours"> & Partial<Pick<Project, "openingHours" | "openingWorkdays">>, presentAfterOpening: number): number {
  return Math.round((openingDaysOf(project) + presentAfterOpening) * 100) / 100;
}
/** Công đã làm trước khi đưa dự án lên hệ thống, quy từ giờ nhập trước. */
export const openingDaysOf = (project: Pick<Project, "stdHours"> & Partial<Pick<Project, "openingHours" | "openingWorkdays">>) => openingHoursOf(project) / (project.stdHours > 0 ? project.stdHours : 8);

/** Giờ công lũy kế = giờ nhập trước + (người hiện diện × giờ chuẩn) của các báo cáo ngày sau mốc. */
export function cumulativeHours(project: Pick<Project, "stdHours"> & Partial<Pick<Project, "openingHours" | "openingWorkdays">>, presentAfterOpening: number): number {
  return Math.round((openingHoursOf(project) + presentAfterOpening * project.stdHours) * 100) / 100;
}
