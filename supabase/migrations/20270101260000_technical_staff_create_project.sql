-- Kỹ sư (vai trò tài khoản) và nhân viên chức danh kỹ thuật tạo được dự án, với điều kiện chính mình làm PM.
-- Không cấp "projects.manage": không sửa được dự án của người khác.
create or replace function private.can_create_own_project()
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles p
    left join public.employees e on e.id = p.employee_id
    where p.id = (select auth.uid()) and p.employee_id is not null
      and p.role in ('engineer', 'employee')
      and (p.role = 'engineer' or e.doc ->> 'position' in ('Nhân viên kỹ thuật', 'Trưởng phòng kỹ thuật'))
  );
$$;
revoke all on function private.can_create_own_project() from public, anon;
grant execute on function private.can_create_own_project() to authenticated;

-- Người đang đăng nhập (nếu được tạo dự án theo diện trên): id, mã, tên để điền sẵn làm PM
create or replace function public.own_project_creator()
returns table (employee_id text, code text, name text)
language sql stable security definer set search_path = ''
as $$
  select e.id, e.code, coalesce(e.doc ->> 'name', '')
  from public.employees e
  where e.id = (select private.my_employee_id()) and (select private.can_create_own_project());
$$;
revoke all on function public.own_project_creator() from public, anon;
grant execute on function public.own_project_creator() to authenticated;

alter policy "projects: thêm" on public.projects with check (
  (select private.can_manage_projects())
  or ((select private.can_create_own_project()) and pm_employee_id = (select private.my_employee_id()))
);
-- PM đọc được ngay dòng vừa tạo (insert ... returning chưa thấy dòng mới qua can_view_project)
alter policy "projects: đọc" on public.projects using (
  (select private.can_view_project(projects.id)) or pm_employee_id = (select private.my_employee_id())
);
