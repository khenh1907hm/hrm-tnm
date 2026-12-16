-- Dự án đã ẩn (lưu trữ): chỉ Admin và sếp thấy; PM, thành viên, người tạo cũng không thấy.
create or replace function private.can_view_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_director()) or (
    not exists (select 1 from public.projects a where a.id = pid and a.status::text = 'archived')
    and (
      (select private.is_project_pm(pid))
      or (select private.in_any_department())
      or (select private.is_project_approver(pid))
      or (select private.has_project_access(pid))
      or (select private.is_in_org_chart(pid))
      or exists (select 1 from public.projects p where p.id = pid and p.created_by = (select auth.uid()))
      or exists (
        select 1 from public.project_members m
        where m.project_id = pid and m.role <> 'worker' and m.employee_id = (select private.my_employee_id())
      )
    )
  );
$$;

alter policy "projects: đọc" on public.projects using (
  (select private.can_view_project(projects.id))
  or (status::text <> 'archived' and (pm_employee_id = (select private.my_employee_id()) or created_by = (select auth.uid())))
);

create or replace function public.my_project_ids()
returns setof uuid language sql stable security definer set search_path = ''
as $$
  select p.id from public.projects p
  where (select private.is_director())
    or (p.status::text <> 'archived' and (
      (select private.is_project_pm(p.id))
      or p.created_by = (select auth.uid())
      or (select private.is_project_approver(p.id))
      or (select private.has_project_access(p.id))
      or (select private.is_in_org_chart(p.id))
      or exists (select 1 from public.project_members m where m.project_id = p.id and m.employee_id = (select private.my_employee_id()))
    ));
$$;
