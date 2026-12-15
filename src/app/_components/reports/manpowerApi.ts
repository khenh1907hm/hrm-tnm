"use client";
import { getSupabaseClient } from "../../../lib/supabase/client";
import { parseDetails, type ManpowerDetail } from "../../../modules/projects/manpowerDetail";
import { monthDays, parseAreas, parseHolidays, parseSetupAreas, type ManpowerChart, type ManpowerSetup } from "../../../modules/projects/manpowerChart";

/** Gọi Supabase cho Manpower Chart (bảng manpower_setups, manpower_charts, manpower_details; người thực tế lấy từ project_daily_reports). */
type Row = Record<string, unknown>;
const str = (value: unknown) => (value === null || value === undefined ? "" : String(value));

function client() {
  const value = getSupabaseClient();
  if (!value) throw new Error("Manpower Chart cần đăng nhập (chế độ thật).");
  return value;
}
const fail = (error: { message: string } | null) => {
  if (!error) return;
  throw new Error(error.message.includes("row-level security") ? "Chỉ người phụ trách dự án, chỉ huy trưởng hoặc Admin được sửa Manpower Chart." : error.message);
};
const toChart = (row: Row): ManpowerChart => ({ month: str(row.month), issuedOn: str(row.issued_on), rev: str(row.rev), areas: parseAreas(row.areas, str(row.month)), holidays: parseHolidays(row.holidays, str(row.month)) });

export async function canEdit(projectId: string): Promise<boolean> {
  const { data } = await client().rpc("manpower_can_edit", { p_project: projectId });
  return data === true;
}

export async function getSetup(projectId: string): Promise<ManpowerSetup | null> {
  const { data, error } = await client().from("manpower_setups").select("*").eq("project_id", projectId).maybeSingle();
  fail(error);
  if (!data) return null;
  const row = data as Row;
  return { mainContractor: str(row.main_contractor), projectTitle: str(row.project_title), workItem: str(row.work_item), subcontractor: str(row.subcontractor), areas: parseSetupAreas(row.areas) };
}

export async function saveSetup(projectId: string, setup: ManpowerSetup): Promise<void> {
  const { data: auth } = await client().auth.getUser();
  const { error } = await client().from("manpower_setups").upsert({
    project_id: projectId, main_contractor: setup.mainContractor.trim(), project_title: setup.projectTitle.trim(), work_item: setup.workItem.trim(),
    subcontractor: setup.subcontractor.trim(), areas: setup.areas, updated_by: auth.user?.id ?? null,
  });
  fail(error);
}

export async function getDetails(projectId: string): Promise<ManpowerDetail[]> {
  const { data, error } = await client().from("manpower_details").select("items").eq("project_id", projectId).maybeSingle();
  fail(error);
  return parseDetails((data as Row | null)?.items);
}
export async function saveDetails(projectId: string, items: readonly ManpowerDetail[]): Promise<void> {
  const { data: auth } = await client().auth.getUser();
  const { error } = await client().from("manpower_details").upsert({ project_id: projectId, items, updated_by: auth.user?.id ?? null });
  fail(error);
}

export async function getChart(projectId: string, month: string): Promise<ManpowerChart | null> {
  const { data, error } = await client().from("manpower_charts").select("*").eq("project_id", projectId).eq("month", month).maybeSingle();
  fail(error);
  return data ? toChart(data as Row) : null;
}

/** Bảng gần nhất trước tháng này. */
export async function previousChart(projectId: string, month: string): Promise<ManpowerChart | null> {
  const { data, error } = await client().from("manpower_charts").select("*").eq("project_id", projectId).lt("month", month).order("month", { ascending: false }).limit(1).maybeSingle();
  fail(error);
  return data ? toChart(data as Row) : null;
}

export async function saveChart(projectId: string, chart: ManpowerChart): Promise<void> {
  const { data: auth } = await client().auth.getUser();
  const { error } = await client().from("manpower_charts").upsert({
    project_id: projectId, month: chart.month, issued_on: chart.issuedOn || null, rev: chart.rev.trim(), areas: chart.areas, ...(chart.holidays ? { holidays: chart.holidays } : {}), updated_by: auth.user?.id ?? null,
  }, { onConflict: "project_id,month" });
  fail(error);
}

/** Số người có mặt theo Báo cáo ngày: ngày → số người. */
export async function actualByDay(projectId: string, month: string): Promise<Record<number, number>> {
  const last = monthDays(month).at(-1)!.iso;
  const { data, error } = await client().from("project_daily_reports").select("report_date, present").eq("project_id", projectId).gte("report_date", `${month}-01`).lte("report_date", last);
  fail(error);
  const out: Record<number, number> = {};
  for (const row of (data ?? []) as Row[]) if (row.present !== null) out[Number(str(row.report_date).slice(8, 10))] = Number(row.present);
  return out;
}
