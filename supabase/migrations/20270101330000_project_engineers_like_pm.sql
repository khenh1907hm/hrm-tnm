-- Kỹ sư / nhân viên kỹ thuật có trong dự án làm được như PM (sơ đồ tổ chức, thành viên, ngân sách, giải thích, mua hàng,
-- chấm công, báo cáo, tài liệu). Riêng thiết lập dự án, quyền mua hàng, người duyệt, chỉ định PM và đơn giá công: chỉ Admin / PM.
create or replace function private.is_project_engineer(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select pid is not null and (select private.my_employee_id()) is not null and (select private.can_view_project(pid)) and (
    exists (select 1 from public.project_members m
            where m.project_id = pid and m.employee_id = (select private.my_employee_id())
              and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
              and (m.role = 'engineer' or (select private.can_create_own_project())))
    or ((select private.can_create_own_project()) and (select private.is_in_org_chart(pid)))
  );
$$;
revoke all on function private.is_project_engineer(uuid) from public, anon;
grant execute on function private.is_project_engineer(uuid) to authenticated;

create or replace function public.i_am_project_engineer(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_project_engineer(pid)); $$;
revoke all on function public.i_am_project_engineer(uuid) from public, anon;
grant execute on function public.i_am_project_engineer(uuid) to authenticated;

create or replace function private.is_project_lead(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_project_pm(pid)) or 'commander' = any (private.project_roles(pid)) or (select private.is_project_engineer(pid)); $$;

create or replace function private.can_edit_budget(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_project_pm(pid)) or (select private.in_department('technical')) or (select private.can_manage_projects()) or (select private.is_project_engineer(pid)); $$;

create or replace function private.can_see_money(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_project_pm(pid)) or (select private.has_access('projects.finance')) or (select private.is_project_engineer(pid)); $$;

create or replace function private.can_create_inspection(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_site_inspector()) or (select private.is_project_pm(pid)) or (select private.in_department('technical')) or (select private.is_project_engineer(pid)); $$;

create or replace function public.site_inspection_can_create()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_site_inspector())
    or exists (select 1 from public.projects p where p.status in ('active', 'paused') and ((select private.is_project_pm(p.id)) or (select private.is_project_engineer(p.id))));
$$;

do $$
declare d text;
begin
  d := pg_get_functiondef('private.can_buy_project(uuid)'::regprocedure);
  if position('is_project_engineer' in d) = 0 then
    d := replace(d, 'or (select private.is_project_buyer())', 'or (select private.is_project_buyer()) or (select private.is_project_engineer(pid))');
    if position('is_project_engineer' in d) = 0 then raise exception 'Không sửa được can_buy_project'; end if;
    execute d;
  end if;
  -- Bảng dòng giải thích tên đúng là explanatory_report_lines
  d := pg_get_functiondef('public.approval_doc_detail(text,uuid)'::regprocedure);
  execute replace(d, 'public.explanatory_lines', 'public.explanatory_report_lines');
end;
$$;

-- Đơn giá công từng người: giữ như cũ (PM, quyền Tài chính dự án)
alter policy "project_member_rates: đọc ghi" on public.project_member_rates
  using (exists (select 1 from public.project_members m where m.id = project_member_rates.member_id and ((select private.is_project_pm(m.project_id)) or (select private.has_access('projects.finance')))))
  with check (exists (select 1 from public.project_members m where m.id = project_member_rates.member_id and ((select private.is_project_pm(m.project_id)) or (select private.has_access('projects.finance')))));

-- Vai trò PM: chỉ Admin, PM, người quản lý dự án (hoặc người đang tạo dự án) thêm / đổi / gỡ, để không ai tự nâng quyền
create or replace function private.project_member_pm_guard()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare pid uuid := case when tg_op = 'DELETE' then old.project_id else new.project_id end;
  touches boolean := (tg_op <> 'INSERT' and old.role = 'pm') or (tg_op <> 'DELETE' and new.role = 'pm');
begin
  if touches and (select auth.uid()) is not null and pg_trigger_depth() = 1
     and exists (select 1 from public.projects p where p.id = pid)
     and not ((select private.is_project_pm(pid)) or (select private.can_manage_projects()) or (select private.is_setting_up_project(pid))) then
    raise exception 'Chỉ Admin hoặc PM mới thêm, đổi hoặc gỡ được vai trò PM.' using errcode = '42501';
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end;
$$;
drop trigger if exists project_member_pm_guard on public.project_members;
create trigger project_member_pm_guard before insert or update or delete on public.project_members
  for each row execute function private.project_member_pm_guard();
