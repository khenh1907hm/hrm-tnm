"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";

/** Kỹ sư / nhân viên kỹ thuật được tạo dự án (chọn PM bất kỳ) (hàm own_project_creator ở Supabase); người khác trả về null. */
export type OwnProjectCreator = { id: string; code: string; name: string };
export async function ownProjectCreator(): Promise<OwnProjectCreator | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc("own_project_creator");
  if (error) return null;
  const row = (data as { employee_id: string; code: string; name: string }[] | null)?.[0];
  return row ? { id: row.employee_id, code: row.code, name: row.name } : null;
}

/** Trang Dự án chỉ hiện dự án của người đang đăng nhập (hàm my_project_ids); Admin, sếp thấy tất cả. */
export async function onlyMyProjects<T extends { id: string }>(projects: T[]): Promise<T[]> {
  const client = getSupabaseClient();
  if (!client) return projects;
  const { data, error } = await client.rpc("my_project_ids");
  if (error) throw new Error("Chưa tải được danh sách dự án của bạn.");
  const mine = new Set((data ?? []) as string[]);
  return projects.filter((project) => mine.has(project.id));
}

/** Người đang đăng nhập có lập được Confirm Contract của dự án không (kỹ sư, PM, P. Kỹ thuật…). Null: chế độ demo / chưa đăng nhập. */
export async function canPrepareContract(projectId: string): Promise<boolean | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc("contract_can_prepare", { pid: projectId });
  return error ? false : data === true;
}

/** Được thấy số đã đặt / số tiền còn lại theo mã (chỉ Admin, Giám đốc; PM và kỹ sư không thấy). Null: chế độ demo / chưa đăng nhập. */
export async function canSeeCodeBalance(projectId: string): Promise<boolean | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc("i_can_see_code_balance", { pid: projectId });
  return error ? false : data === true;
}

/** Người đang đăng nhập có phiếu phải ký (hoặc đã ký) trong dự án không. */
export async function signsInProject(projectId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data } = await client.rpc("i_sign_in_project", { pid: projectId });
  return data === true;
}

/** Xem được các khâu mua hàng của dự án (Chỉ huy trưởng, An toàn không xem, trừ người thuộc phòng ban / ký duyệt). Null: demo hoặc chưa hỏi được. */
export async function seesProjectPurchases(projectId: string): Promise<boolean | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc("i_see_project_purchases", { pid: projectId });
  return error ? null : data === true;
}

/** Kỹ sư / nhân viên kỹ thuật có trong dự án (làm được như PM, trừ thiết lập dự án). */
export async function isProjectEngineer(projectId: string): Promise<boolean> {
  const client = getSupabaseClient();
  if (!client) return false;
  const { data } = await client.rpc("i_am_project_engineer", { pid: projectId });
  return data === true;
}
