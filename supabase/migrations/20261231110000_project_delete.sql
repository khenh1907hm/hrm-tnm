-- Xóa hẳn dự án: chỉ Admin. Dự án đã có chấm công hoặc đơn đặt hàng thì không xóa (dùng Lưu trữ để ẩn).
-- Thành viên, ngân sách, báo cáo… (khóa ngoại on delete cascade) bị xóa theo.
create or replace function public.project_delete(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.is_admin()) then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.projects where id = p_id) then raise exception 'PROJECT_NOT_FOUND'; end if;
  if exists (select 1 from public.timesheets where project_id = p_id)
     or exists (select 1 from public.purchase_orders where project_id = p_id) then
    raise exception 'PROJECT_HAS_DATA';
  end if;
  delete from public.projects where id = p_id;
end;
$$;
revoke all on function public.project_delete(uuid) from public, anon;
grant execute on function public.project_delete(uuid) to authenticated;
