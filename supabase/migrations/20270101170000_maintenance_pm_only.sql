-- Bảo trì: chỉ PM của dự án (và Admin, is_project_pm đã gồm Admin) mới
--  - thấy / thêm / bỏ người làm bảo trì,
--  - xóa báo cáo bảo trì.
-- Người làm vẫn lập, sửa, chụp ảnh như cũ.

create or replace function public.maintenance_can_manage(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select pid is not null and (select private.is_project_pm(pid)); $$;

drop policy if exists "maintenance_reports: xóa" on public.maintenance_reports;
create policy "maintenance_reports: xóa" on public.maintenance_reports for delete to authenticated
  using ((select private.is_project_pm(project_id)));

drop policy if exists "maintenance_members: đọc" on public.maintenance_members;
create policy "maintenance_members: đọc" on public.maintenance_members for select to authenticated
  using ((select private.is_project_pm(project_id)));

create or replace function public.maintenance_members_of(pid uuid)
returns table (employee_id text, name text, code text, added_by_name text, is_me boolean)
language sql stable security definer set search_path = ''
as $$
  select m.employee_id, m.display_name, m.employee_code, m.added_by_name, m.employee_id = (select private.my_employee_id())
  from public.maintenance_members m
  where m.project_id = pid and (select private.is_project_pm(pid))
  order by m.created_at;
$$;

create or replace function public.maintenance_member_candidates(pid uuid, q text default '')
returns table (employee_id text, name text, code text)
language sql stable security definer set search_path = ''
as $$
  select e.id, coalesce(e.doc ->> 'name', ''), e.code
  from public.employees e
  where (select private.is_project_pm(pid))
    and e.doc ->> 'archivedAt' is null
    and coalesce(e.doc ->> 'status', 'active') <> 'resigned'
    and not exists (select 1 from public.maintenance_members m where m.project_id = pid and m.employee_id = e.id)
    and (coalesce(btrim(q), '') = '' or e.code ilike '%' || btrim(q) || '%' or (e.doc ->> 'name') ilike '%' || btrim(q) || '%')
  order by e.doc ->> 'name'
  limit 2000;
$$;

create or replace function public.maintenance_add_member(pid uuid, eid text)
returns void language plpgsql security definer set search_path = ''
as $$
declare who text;
begin
  if not (select private.is_project_pm(pid)) then raise exception 'Chỉ PM của dự án mới thêm được người làm bảo trì.'; end if;
  select coalesce(nullif(e.doc ->> 'name', ''), u.email, '') into who
  from auth.users u left join public.employees e on e.id = (select private.my_employee_id())
  where u.id = (select auth.uid());
  insert into public.maintenance_members (project_id, employee_id, display_name, employee_code, added_by_name)
  select pid, e.id, coalesce(e.doc ->> 'name', ''), e.code, coalesce(who, '')
  from public.employees e
  where e.id = eid and e.doc ->> 'archivedAt' is null and coalesce(e.doc ->> 'status', 'active') <> 'resigned'
  on conflict (project_id, employee_id) do nothing;
  if not found and not exists (select 1 from public.maintenance_members m where m.project_id = pid and m.employee_id = eid) then
    raise exception 'Không tìm thấy nhân viên.';
  end if;
end;
$$;

create or replace function public.maintenance_remove_member(pid uuid, eid text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.is_project_pm(pid)) then raise exception 'Chỉ PM của dự án mới bỏ được người làm bảo trì.'; end if;
  delete from public.maintenance_members m where m.project_id = pid and m.employee_id = eid;
end;
$$;

revoke all on function public.maintenance_can_manage(uuid) from public, anon;
grant execute on function public.maintenance_can_manage(uuid) to authenticated;
