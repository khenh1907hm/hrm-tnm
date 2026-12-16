-- Bảo trì M&E: mọi người trong dự án đều vào được, không cần thêm riêng vào "người làm bảo trì":
--  * thành viên dự án ở mọi vai trò (kể cả thợ), còn đang tham gia;
--  * nhân viên đã gắn vào sơ đồ tổ chức (org chart) của dự án.
-- Chỉ mở phần bảo trì; quyền xem các phần khác của dự án (can_view_project) giữ nguyên.
create or replace function private.can_use_maintenance(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select pid is not null and (
    (select private.is_admin()) or (select private.is_director()) or (select private.can_view_project(pid))
    or exists (
      select 1 from public.maintenance_members m
      where m.project_id = pid and m.employee_id = (select private.my_employee_id())
    )
    or exists (
      select 1 from public.project_members m
      where m.project_id = pid and m.employee_id = (select private.my_employee_id())
        and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
    )
    or exists (
      select 1 from public.project_org_charts c, jsonb_array_elements(c.doc -> 'people') p
      where c.project_id = pid and p ->> 'employeeId' = (select private.my_employee_id())
    )
  );
$$;
