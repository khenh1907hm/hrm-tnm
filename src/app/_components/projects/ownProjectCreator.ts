"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";

/** Kỹ sư / nhân viên kỹ thuật được tạo dự án do chính mình làm PM (hàm own_project_creator ở Supabase); người khác trả về null. */
export type OwnProjectCreator = { id: string; code: string; name: string };
export async function ownProjectCreator(): Promise<OwnProjectCreator | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client.rpc("own_project_creator");
  if (error) return null;
  const row = (data as { employee_id: string; code: string; name: string }[] | null)?.[0];
  return row ? { id: row.employee_id, code: row.code, name: row.name } : null;
}
