-- Chỉ huy trưởng: chỉ thấy dự án mình có mặt (thành viên dự án), không thấy / không sửa tiền của dự án.
--  * Chức danh Chỉ huy trưởng không còn quyền "xem mọi dự án" (chỉ còn dụng cụ). Dự án hiện ra theo thành viên dự án như nhân viên thường.
--  * Tiền của dự án (vốn, ngân sách, đơn giá nhân công, chi phí, thầu phụ): PM của dự án và người có quyền Tài chính dự án.
--    Chỉ huy trưởng trong dự án không còn thấy, không còn sửa ngân sách. Người ký duyệt phiếu vẫn thấy phiếu mình ký như cũ (can_see_budget).
--  * Việc công trường của Chỉ huy trưởng giữ nguyên: thành viên, chấm công, báo cáo ngày, Manpower, báo cáo tháng, khắc phục lỗi.

create or replace function private.position_access(p_positions text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct a), '{}') from unnest(coalesce(p_positions, '{}')) pos,
    unnest(case pos
      when 'leader' then array['tools', 'projects.view', 'projects.finance', 'purchases.view']
      when 'technical' then array['tools', 'projects.view', 'projects.manage', 'projects.finance', 'purchases.view']
      when 'accounting' then array['tools', 'projects.view', 'projects.finance', 'purchases.view', 'purchases.pay']
      when 'intake' then array['tools', 'projects.view', 'purchases.view']
      when 'warehouse' then array['tools', 'projects.view', 'purchases.view']
      when 'sales' then array['tools']
      when 'commander' then array['tools']
      else '{}'::text[] end) a;
$$;

create or replace function private.can_see_money(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.is_project_pm(pid)) or (select private.has_access('projects.finance'));
$$;

create or replace function private.can_edit_budget(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.is_project_pm(pid)) or (select private.in_department('technical')) or (select private.can_manage_projects());
$$;
