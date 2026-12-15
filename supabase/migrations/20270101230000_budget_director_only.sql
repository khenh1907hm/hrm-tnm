-- Tiền của dự án (vốn, ngân sách, chi phí, đơn giá ngày công của thành viên) chỉ Admin và Giám đốc xem.
-- Người lập chỉ xem bản nháp / bị trả về của mình; người ký chỉ xem phiếu đang chờ ký.

alter policy "project_finance: đọc ghi" on public.project_finance using ((select private.is_director())) with check ((select private.is_director()));
alter policy "project_budgets: đọc" on public.project_budgets using ((select private.is_director()));
alter policy "project_budgets: ghi" on public.project_budgets using ((select private.is_director())) with check ((select private.is_director()));
alter policy "project_budget_changes: đọc" on public.project_budget_changes using ((select private.is_director()));
alter policy "project_budget_changes: thêm" on public.project_budget_changes with check ((select private.is_director()));
alter policy "project_expenses: đọc ghi" on public.project_expenses using ((select private.is_director())) with check ((select private.is_director()));
alter policy "subcontracts: đọc" on public.subcontracts using ((select private.is_director()));
alter policy "subcontracts: ghi" on public.subcontracts using ((select private.is_director())) with check ((select private.is_director()));
alter policy "subcontract_payments: đọc ghi" on public.subcontract_payments using ((select private.is_director())) with check ((select private.is_director()));
alter policy "timesheet_costs: đọc" on public.timesheet_costs using ((select private.is_director()));
alter policy "project_member_rates: đọc ghi" on public.project_member_rates using ((select private.is_director())) with check ((select private.is_director()));

-- Người có tên trong chuỗi ký của phiếu
create or replace function private.in_sign_chain(p_doc uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.approval_steps s where s.doc_id = p_doc
    and ((s.signer_id)::text = (select auth.uid())::text
      or (s.assignee_employee_id)::text = (select private.my_employee_id())::text
      or (s.assignee_employee_id like 'any:%' and (select private.my_employee_id())::text = any (string_to_array(substr(s.assignee_employee_id, 5), ',')))));
$$;

create or replace function private.can_read_budget_sheet(pid uuid, p_doc uuid, p_status text) returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.is_director())
    or (p_status in ('draft', 'rejected') and private.can_edit_budget(pid))
    or (p_status = 'submitted' and (private.is_project_approver(pid) or private.in_sign_chain(p_doc)));
$$;

create or replace function private.can_read_explanatory(pid uuid, p_doc uuid, p_status text) returns boolean language sql stable security definer set search_path = '' as $$
  select private.can_read_budget_sheet(pid, p_doc, p_status)
    or (p_status in ('draft', 'rejected') and (private.is_project_pm(pid) or private.in_department('material')));
$$;

grant execute on function private.in_sign_chain(uuid), private.can_read_budget_sheet(uuid, uuid, text), private.can_read_explanatory(uuid, uuid, text) to authenticated;

alter policy "project_budget_sheets: đọc" on public.project_budget_sheets using (private.can_read_budget_sheet(project_id, id, status));
alter policy "project_budget_lines: đọc" on public.project_budget_lines
  using (exists (select 1 from public.project_budget_sheets s where s.id = project_budget_lines.sheet_id and private.can_read_budget_sheet(s.project_id, s.id, s.status)));
alter policy "explanatory_reports: đọc" on public.explanatory_reports using (private.can_read_explanatory(project_id, id, status));
alter policy "explanatory_report_lines: đọc" on public.explanatory_report_lines
  using (exists (select 1 from public.explanatory_reports r where r.id = explanatory_report_lines.report_id and private.can_read_explanatory(r.project_id, r.id, r.status)));
create or replace function private.can_view_explanatory(p_report uuid) returns boolean language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.explanatory_reports r where r.id = p_report and private.can_read_explanatory(r.project_id, r.id, r.status));
$$;

-- A, B của báo cáo giải thích do máy chủ điền (người lập không xem được ngân sách đã duyệt)
create or replace function private.explanatory_line_fill() returns trigger language plpgsql security definer set search_path = '' as $$
declare r public.explanatory_reports; sid uuid;
begin
  select * into r from public.explanatory_reports where id = new.report_id;
  select s.id into sid from public.project_budget_sheets s where s.project_id = r.project_id and s.status = 'approved' order by s.revision desc limit 1;
  if sid is not null then
    new.budget_a := coalesce((select l.budget from public.project_budget_lines l where l.sheet_id = sid and l.code = new.code), 0);
    new.ordered_b := coalesce((select sum(o.total_estimate) from public.purchase_orders o
      where o.project_id = r.project_id and o.budget_code = new.code and o.status in ('approved', 'ordered', 'received', 'completed')), 0);
  end if;
  return new;
end $$;
drop trigger if exists explanatory_line_fill on public.explanatory_report_lines;
create trigger explanatory_line_fill before insert on public.explanatory_report_lines for each row execute function private.explanatory_line_fill();

-- Kiểm tra vượt ngân sách khi gửi / ký đơn vẫn đọc được số (bản private); bản public chỉ Admin, Giám đốc
do $$
declare def text;
begin
  def := pg_get_functiondef('public.purchase_budget_check(uuid,text,uuid)'::regprocedure);
  execute replace(def, 'public.purchase_budget_check', 'private.purchase_budget_check');
  for def in select pg_get_functiondef(p) from unnest(array['public.purchase_submit'::regproc, 'public.approval_sign'::regproc]) p loop
    execute replace(def, 'public.purchase_budget_check', 'private.purchase_budget_check');
  end loop;
end $$;
revoke all on function private.purchase_budget_check(uuid, text, uuid) from public, anon;

create or replace function public.purchase_budget_check(p_project uuid, p_code text, p_order uuid default null)
returns table (sheet_id uuid, sheet_number text, budget_a bigint, ordered_b bigint) language sql stable security definer set search_path = '' as $$
  select * from private.purchase_budget_check(p_project, p_code, p_order) where (select private.is_director());
$$;

-- Cho người đặt hàng: số ngân sách, các mã được chọn, trong hay vượt ngân sách; A, B chỉ Admin, Giám đốc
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
    'a', case when (select private.is_director()) then (select f.budget_a from found f) end,
    'b', case when (select private.is_director()) then (select f.ordered_b from found f) end)
  from sheet;
$$;
revoke all on function public.purchase_budget_status(uuid, text, bigint, uuid) from public, anon;
grant execute on function public.purchase_budget_status(uuid, text, bigint, uuid) to authenticated;

-- Lập lần ngân sách mới chép lại số của lần đã duyệt: chỉ Admin, Giám đốc
do $$
declare def text := pg_get_functiondef('public.budget_sheet_new(uuid)'::regprocedure);
begin
  if position('if prev.id is not null then' in def) = 0 then raise exception 'budget_sheet_new: không tìm thấy chỗ chèn'; end if;
  execute replace(def, 'rev := coalesce(prev.revision, 0) + 1;',
    'if prev.status in (''approved'', ''superseded'') and not (select private.is_director()) then raise exception ''FORBIDDEN''; end if;
  rev := coalesce(prev.revision, 0) + 1;');
end $$;
