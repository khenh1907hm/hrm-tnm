-- Mọi người được xem ngân sách như trước; chỉ số dư còn lại là của Admin, Giám đốc.
-- Trả quyền đọc về như trước 20270101230000. purchase_budget_check (trả A và B, tính ra số dư) vẫn chỉ Admin, Giám đốc.

alter policy "project_finance: đọc ghi" on public.project_finance using ((select private.can_see_money(project_id))) with check ((select private.can_see_money(project_id)));
alter policy "project_budgets: đọc" on public.project_budgets using ((select private.can_see_money(project_id)));
alter policy "project_budgets: ghi" on public.project_budgets using ((select private.can_see_money(project_id)) or (select private.can_manage_projects())) with check ((select private.can_see_money(project_id)) or (select private.can_manage_projects()));
alter policy "project_budget_changes: đọc" on public.project_budget_changes using ((select private.can_see_money(project_id)));
alter policy "project_budget_changes: thêm" on public.project_budget_changes with check ((select private.can_see_money(project_id)) or (select private.can_manage_projects()));
alter policy "project_expenses: đọc ghi" on public.project_expenses using ((select private.can_see_money(project_id))) with check ((select private.can_see_money(project_id)));
alter policy "subcontracts: đọc" on public.subcontracts using ((select private.can_see_money(project_id)));
alter policy "subcontracts: ghi" on public.subcontracts using ((select private.can_see_money(project_id))) with check ((select private.can_see_money(project_id)));
alter policy "subcontract_payments: đọc ghi" on public.subcontract_payments
  using (exists (select 1 from public.subcontracts s where s.id = subcontract_payments.subcontract_id and (select private.can_see_money(s.project_id))))
  with check (exists (select 1 from public.subcontracts s where s.id = subcontract_payments.subcontract_id and (select private.can_see_money(s.project_id))));
alter policy "timesheet_costs: đọc" on public.timesheet_costs using ((select private.can_see_money(project_id)));
alter policy "project_member_rates: đọc ghi" on public.project_member_rates
  using (exists (select 1 from public.project_members m where m.id = project_member_rates.member_id and (select private.can_see_money(m.project_id))))
  with check (exists (select 1 from public.project_members m where m.id = project_member_rates.member_id and (select private.can_see_money(m.project_id))));
alter policy "project_budget_sheets: đọc" on public.project_budget_sheets using ((select private.can_see_budget(project_id)));
alter policy "project_budget_lines: đọc" on public.project_budget_lines
  using (exists (select 1 from public.project_budget_sheets s where s.id = project_budget_lines.sheet_id and (select private.can_see_budget(s.project_id))));
alter policy "explanatory_reports: đọc" on public.explanatory_reports using ((select private.can_see_budget(project_id)));
alter policy "explanatory_report_lines: đọc" on public.explanatory_report_lines
  using (exists (select 1 from public.explanatory_reports r where r.id = explanatory_report_lines.report_id and (select private.can_see_budget(r.project_id))));
create or replace function private.can_view_explanatory(p_report uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.explanatory_reports r where r.id = p_report and (select private.can_see_budget(r.project_id)));
$$;
drop function private.can_read_explanatory(uuid, uuid, text);
drop function private.can_read_budget_sheet(uuid, uuid, text);
drop function private.in_sign_chain(uuid);

-- Người đặt hàng thấy ngân sách của mã (A), không thấy đã đặt (B) nên không ra số dư
create or replace function public.purchase_budget_status(p_project uuid, p_code text default null, p_amount bigint default 0, p_order uuid default null)
returns jsonb language sql stable security definer set search_path = '' as $$
  with sheet as (
    select s.id, s.number from public.project_budget_sheets s
    where s.project_id = p_project and s.status = 'approved'
      and ((select private.can_view_project(p_project)) or (select private.in_any_department()) or (select private.can_see_budget(p_project)))
    order by s.revision desc limit 1
  ), found as (
    select c.budget_a, c.ordered_b from private.purchase_budget_check(p_project, p_code, p_order) c where p_code is not null
  )
  select jsonb_build_object(
    'sheetNumber', sheet.number,
    'codes', coalesce((select jsonb_agg(l.code order by l.code) from public.project_budget_lines l where l.sheet_id = sheet.id and l.budget > 0), '[]'::jsonb),
    'over', coalesce((select f.budget_a - f.ordered_b - coalesce(p_amount, 0) < 0 from found f), false),
    'a', (select f.budget_a from found f),
    'b', case when (select private.is_director()) then (select f.ordered_b from found f) end)
  from sheet;
$$;

do $$
declare def text := pg_get_functiondef('public.budget_sheet_new(uuid)'::regprocedure);
begin
  if position('if prev.status in (''approved'', ''superseded'')' in def) = 0 then raise exception 'budget_sheet_new: không thấy điều kiện cần bỏ'; end if;
  execute regexp_replace(def, 'if prev\.status in \(''approved'', ''superseded''\)[^\n]*end if;\s*', '');
end $$;
