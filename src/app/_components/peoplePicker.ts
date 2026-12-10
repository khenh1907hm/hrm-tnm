import { getSupabaseClient } from "../../lib/supabase/client";
import type { EmployeeOption, EmployeeSource } from "./projects/projectShared";

type Row = { id?: unknown; code?: unknown; name?: unknown; position?: unknown };
const toOption = (row: Row): EmployeeOption => ({ id: String(row.id ?? ""), code: String(row.code ?? ""), name: String(row.name ?? ""), position: String(row.position ?? "") });

/**
 * Chọn người cho người KHÔNG có quyền xem nhân sự (thêm thành viên dự án, cấp quyền mua, phòng ban…):
 * máy chủ (people_picker) chỉ trả mã, tên, chức vụ — không có số điện thoại, CCCD, ngày sinh, địa chỉ.
 */
export function peoplePickerSource(): EmployeeSource {
  const call = async (query: string, id: string | null): Promise<EmployeeOption[]> => {
    const client = getSupabaseClient();
    if (!client) return [];
    const { data, error } = await client.rpc("people_picker", { p_query: query, p_id: id });
    if (error) return [];
    return ((data ?? []) as Row[]).map(toOption);
  };
  return {
    search: (query) => call(query, null),
    get: async (employeeId) => (await call("", employeeId))[0] ?? null,
  };
}
