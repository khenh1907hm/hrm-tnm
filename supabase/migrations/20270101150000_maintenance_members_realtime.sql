-- Bảo trì M&E làm chung:
--  * Thành viên bảo trì theo dự án (như thêm thành viên dự án): người được thêm thấy dự án trong công cụ Bảo trì,
--    xem / lập / sửa báo cáo, chụp ảnh của dự án đó dù không có quyền xem dự án.
--  * Cập nhật trực tiếp: maintenance_reports vào kênh Realtime để nhiều người cùng làm thấy ngay thay đổi của nhau
--    (Realtime vẫn đi qua RLS: ai không xem được báo cáo thì không nhận được).
create table if not exists public.maintenance_members (
  project_id uuid not null references public.projects(id) on delete cascade,
  employee_id text not null references public.employees(id) on delete cascade,
  -- Tên, mã chụp lại lúc thêm (người thêm có thể không có quyền đọc bảng employees)
  display_name text not null default '',
  employee_code text not null default '',
  added_by_name text not null default '',
  created_at timestamptz not null default now(),
  primary key (project_id, employee_id)
);
create index if not exists maintenance_members_employee_idx on public.maintenance_members (employee_id);
alter table public.maintenance_members enable row level security;

create or replace function private.can_use_maintenance(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select pid is not null and (
    (select private.is_admin()) or (select private.is_director()) or (select private.can_view_project(pid))
    or exists (
      select 1 from public.maintenance_members m
      where m.project_id = pid and m.employee_id = (select private.my_employee_id())
    )
  );
$$;

drop policy if exists "maintenance_members: đọc" on public.maintenance_members;
create policy "maintenance_members: đọc" on public.maintenance_members for select to authenticated
  using ((select private.can_use_maintenance(project_id)));
-- Thêm / bỏ qua hàm bên dưới (chụp tên, mã); không cho ghi thẳng
revoke insert, update, delete on public.maintenance_members from authenticated, anon;

-- Danh sách thành viên bảo trì của dự án
create or replace function public.maintenance_members_of(pid uuid)
returns table (employee_id text, name text, code text, added_by_name text, is_me boolean)
language sql stable security definer set search_path = ''
as $$
  select m.employee_id, m.display_name, m.employee_code, m.added_by_name, m.employee_id = (select private.my_employee_id())
  from public.maintenance_members m
  where m.project_id = pid and (select private.can_use_maintenance(pid))
  order by m.created_at;
$$;

-- Nhân viên đang làm để chọn thêm (app lọc tại chỗ); chỉ người dùng được công cụ Bảo trì của dự án mới xem được
create or replace function public.maintenance_member_candidates(pid uuid, q text default '')
returns table (employee_id text, name text, code text)
language sql stable security definer set search_path = ''
as $$
  select e.id, coalesce(e.doc ->> 'name', ''), e.code
  from public.employees e
  where (select private.can_use_maintenance(pid))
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
  if not (select private.can_use_maintenance(pid)) then raise exception 'Không có quyền thêm người vào bảo trì dự án này.'; end if;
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
  if not (select private.can_use_maintenance(pid)) then raise exception 'Không có quyền bỏ người khỏi bảo trì dự án này.'; end if;
  delete from public.maintenance_members m where m.project_id = pid and m.employee_id = eid;
end;
$$;

revoke all on function public.maintenance_members_of(uuid), public.maintenance_member_candidates(uuid, text),
  public.maintenance_add_member(uuid, text), public.maintenance_remove_member(uuid, text) from public, anon;
grant execute on function public.maintenance_members_of(uuid), public.maintenance_member_candidates(uuid, text),
  public.maintenance_add_member(uuid, text), public.maintenance_remove_member(uuid, text) to authenticated;

-- Realtime cho báo cáo bảo trì
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'maintenance_reports') then
    alter publication supabase_realtime add table public.maintenance_reports;
  end if;
end;
$$;
