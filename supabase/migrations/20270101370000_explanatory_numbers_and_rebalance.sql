-- Số đã đặt / số dư theo mã (lúc đặt hàng và lập báo cáo giải thích): Admin, Giám đốc, PM và kỹ sư của dự án; Chỉ huy trưởng không.
create or replace function private.can_see_code_balance(pid uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select private.is_director()) or (select private.is_project_pm(pid)) or (
    (select private.is_project_engineer(pid)) and not exists (
      select 1 from public.project_members m where m.project_id = pid and m.employee_id = (select private.my_employee_id()) and m.role = 'commander'
        and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)));
$$;
create or replace function public.i_can_see_code_balance(pid uuid) returns boolean
language sql stable security definer set search_path = '' as $$ select private.can_see_code_balance(pid) $$;
revoke all on function private.can_see_code_balance(uuid), public.i_can_see_code_balance(uuid) from public, anon;
grant execute on function private.can_see_code_balance(uuid), public.i_can_see_code_balance(uuid) to authenticated;

do $$
declare def text := pg_get_functiondef('public.purchase_budget_status(uuid,text,bigint,uuid)'::regprocedure);
begin
  if position('''b'', case when (select private.is_director())' in def) = 0 then raise exception 'unexpected definition'; end if;
  execute replace(def, '''b'', case when (select private.is_director())', '''b'', case when (select private.can_see_code_balance(p_project))');
end $$;

-- Duyệt P-COST-05: ngân sách mỗi mã trong báo cáo = D (đã đặt + cần đặt), tăng hoặc giảm
create or replace function private.explanatory_approve(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r public.explanatory_reports;
  sid uuid;
begin
  select * into r from public.explanatory_reports where id = p_id for update;
  select id into sid from public.project_budget_sheets where project_id = r.project_id and status = 'approved' order by revision desc limit 1;
  if sid is null then raise exception 'PO_NO_BUDGET'; end if;
  insert into public.project_budget_lines (sheet_id, code, budget, remark)
  select sid, l.code, l.ordered_b + l.needed_c, 'Điều chỉnh theo ' || r.number
  from public.explanatory_report_lines l where l.report_id = p_id and l.ordered_b + l.needed_c <> l.budget_a
  on conflict (sheet_id, code) do update set budget = excluded.budget,
    remark = btrim(public.project_budget_lines.remark || ' ' || excluded.remark);
  insert into public.project_budgets (project_id, category, amount)
  select r.project_id, c.category, coalesce(sum(l.budget), 0)
  from (values ('1', 'material'), ('2', 'labor'), ('3', 'subcontract'), ('4', 'other')) as c(head, category)
  left join public.project_budget_lines l on l.sheet_id = sid and left(l.code, 1) = c.head
  group by c.category
  on conflict (project_id, category) do update set amount = excluded.amount;
  update public.explanatory_reports set status = 'approved', approved_at = now() where id = p_id;
end;
$$;

do $$
declare def text := pg_get_functiondef('public.approval_doc_detail(text,uuid)'::regprocedure);
begin
  execute replace(replace(def, '''Cần thêm''', '''Cần đặt hàng'''), '''Tổng cần thêm''', '''Tổng cần đặt hàng''');
end $$;
