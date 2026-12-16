-- Người tạo dự án là kỹ sư / nhân viên kỹ thuật cũng làm được như PM, dù chưa tự thêm mình vào thành viên.
create or replace function private.is_project_engineer(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select pid is not null and (select private.my_employee_id()) is not null and (select private.can_view_project(pid)) and (
    exists (select 1 from public.project_members m
            where m.project_id = pid and m.employee_id = (select private.my_employee_id())
              and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
              and (m.role = 'engineer' or (select private.can_create_own_project())))
    or ((select private.can_create_own_project()) and (
          (select private.is_in_org_chart(pid))
          or exists (select 1 from public.projects p where p.id = pid and p.created_by = (select auth.uid()))))
  );
$$;
