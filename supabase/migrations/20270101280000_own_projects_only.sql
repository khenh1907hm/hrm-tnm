-- Mỗi người chỉ thấy dự án của mình: PM, thành viên, có trong sơ đồ tổ chức, người duyệt, được cấp quyền mua hàng hoặc người tạo.
-- Admin, sếp thấy tất cả. Quyền "Xem dự án" (projects.view) không còn mở mọi dự án.
-- Phòng ban xử lý mua hàng, kế toán, kho vẫn đọc được ở cơ sở dữ liệu (đơn mua cần tên dự án); trang Dự án lọc theo my_project_ids().
create or replace function private.is_in_org_chart(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.project_org_charts c, jsonb_array_elements(c.doc -> 'people') p
    where c.project_id = pid and p ->> 'employeeId' = (select private.my_employee_id())
  );
$$;
revoke all on function private.is_in_org_chart(uuid) from public, anon;
grant execute on function private.is_in_org_chart(uuid) to authenticated;

create or replace function private.can_view_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_project_pm(pid))
    or (select private.is_director())
    or (select private.in_any_department())
    or (select private.is_project_approver(pid))
    or (select private.has_project_access(pid))
    or (select private.is_in_org_chart(pid))
    or exists (select 1 from public.projects p where p.id = pid and p.created_by = (select auth.uid()))
    or exists (
      select 1 from public.project_members m
      where m.project_id = pid and m.role <> 'worker' and m.employee_id = (select private.my_employee_id())
    );
$$;

-- Dự án hiện ở trang Dự án của người đang đăng nhập
create or replace function public.my_project_ids()
returns setof uuid language sql stable security definer set search_path = ''
as $$
  select p.id from public.projects p
  where (select private.is_director())
    or (select private.is_project_pm(p.id))
    or p.created_by = (select auth.uid())
    or (select private.is_project_approver(p.id))
    or (select private.has_project_access(p.id))
    or (select private.is_in_org_chart(p.id))
    or exists (select 1 from public.project_members m where m.project_id = p.id and m.employee_id = (select private.my_employee_id()));
$$;
revoke all on function public.my_project_ids() from public, anon;
grant execute on function public.my_project_ids() to authenticated;
