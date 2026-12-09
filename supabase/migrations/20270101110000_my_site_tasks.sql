-- "Việc của tôi" → Công trường của tôi: mỗi dự án người đăng nhập là PM hoặc Chỉ huy trưởng, gom việc phải làm:
-- báo cáo ngày hôm nay, chấm công chờ duyệt / bị trả về, lỗi kiểm tra công trình cần khắc phục, báo cáo tháng đã xác nhận chưa, số thành viên.
create or replace function public.my_site_tasks()
returns table (project_id uuid, code text, name text, my_role text, members integer, daily_today boolean, last_daily date,
  timesheets_waiting integer, timesheets_rejected integer, inspections_todo integer, monthly_month text, monthly_confirmed boolean)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (select private.my_employee_id() as emp, (now() at time zone 'Asia/Ho_Chi_Minh')::date as today),
  mine as (
    select p.id, p.code, p.name,
      case when p.pm_employee_id = me.emp or 'pm' = any (private.project_roles(p.id)) then 'pm' else 'commander' end as my_role
    from public.projects p, me
    where me.emp is not null and p.status = 'active'
      and (p.pm_employee_id = me.emp or private.project_roles(p.id) && array['pm', 'commander'])
  )
  select m.id, m.code, m.name, m.my_role,
    (select count(*)::int from public.project_members x where x.project_id = m.id and (x.left_on is null or x.left_on >= me.today)),
    exists (select 1 from public.project_daily_reports d where d.project_id = m.id and d.report_date = me.today),
    (select max(d.report_date) from public.project_daily_reports d where d.project_id = m.id),
    (select count(*)::int from public.timesheets t where t.project_id = m.id and t.status = 'submitted'),
    (select count(*)::int from public.timesheets t where t.project_id = m.id and t.status = 'rejected'),
    (select count(*)::int from public.site_inspections i where i.project_id = m.id and i.status = 'open'),
    to_char(me.today, 'YYYY-MM'),
    coalesce((select jsonb_typeof(r.doc -> 'confirmed') = 'object' from public.monthly_reports r where r.project_id = m.id and r.month = to_char(me.today, 'YYYY-MM')), false)
  from mine m, me
  order by m.code;
$$;
revoke all on function public.my_site_tasks() from public, anon;
grant execute on function public.my_site_tasks() to authenticated;
