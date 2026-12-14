-- Ô ký trên phiếu xuất ra theo phòng ban của NGƯỜI KÝ (chuỗi ký theo cây gán vai trò theo vị trí bước, không theo người).
-- Kiểm soát đầu vào và Kế toán ký ô KT. Chỉ trả về bước đã ký của phiếu người xem được xem.
create or replace function public.approval_step_departments(p_ids uuid[])
returns table (step_id uuid, department text)
language sql
stable security definer
set search_path = ''
as $$
  select s.id, case
      when s.assignee_name like 'Kiểm soát đầu vào:%' then 'accounting'
      when c.departments -> 'intake' ? p.employee_id or c.departments -> 'accounting' ? p.employee_id then 'accounting'
      when c.departments -> 'technical' ? p.employee_id then 'technical'
      when c.departments -> 'warehouse' ? p.employee_id or c.departments -> 'material' ? p.employee_id then 'material'
      when c.departments -> 'hr' ? p.employee_id then 'admin_office'
    end
  from public.approval_steps s
  join public.profiles p on p.id = s.signer_id
  join public.procurement_settings c on c.id = 1
  where s.id = any (coalesce(p_ids, '{}'))
    and s.result = 'signed'
    and (select private.can_view_step_doc(s.doc_type, s.doc_id, s.project_id));
$$;
revoke all on function public.approval_step_departments(uuid[]) from public, anon;
grant execute on function public.approval_step_departments(uuid[]) to authenticated;
