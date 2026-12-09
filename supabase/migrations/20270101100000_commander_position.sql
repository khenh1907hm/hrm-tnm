-- Chức danh công ty mới: Chỉ huy trưởng (commander) — người ở công trường nhận việc từ Trưởng phòng Kỹ thuật / PM.
--  * Giữ ở procurement_settings.departments.commander (Admin / Sếp đặt ở Quy trình duyệt, như các chức danh khác).
--  * Quyền: dụng cụ + xem dự án. Dự án cụ thể vẫn theo thành viên dự án (vai trò "Chỉ huy trưởng" trong dự án):
--    ở đó họ duyệt chấm công, xếp người, nhận báo cáo kiểm tra công trình… như trước.
--  * App điện thoại: báo cáo ngày, báo cáo tháng, kiểm tra công trường, checklist dụng cụ, chứng từ, báo cáo dự án.
--  * Báo cáo kiểm tra công trình: PM hoặc Trưởng phòng Kỹ thuật lập → giao Chỉ huy trưởng của dự án (kể cả khi họ cũng là
--    người kiểm tra được Sếp chỉ định). Trưởng phòng Kỹ thuật được lập báo cáo cho mọi dự án.
--  * Đặt sẵn Đặng Minh Hải (TNM0015) — đang là Chỉ huy trưởng ở các dự án — vào chức danh này.

create or replace function private.positions_of(p_employee text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(k order by k), '{}')
  from unnest(array['leader', 'technical', 'accounting', 'intake', 'sales', 'warehouse', 'hr', 'commander']) k
  where p_employee is not null
    and coalesce((select departments -> k from public.procurement_settings where id = 1), '[]'::jsonb) ? p_employee;
$$;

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
      when 'commander' then array['tools', 'projects.view']
      else '{}'::text[] end) a;
$$;

create or replace function private.mobile_features_of(p_position text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select jsonb_typeof(s.mobile_features -> p_position) from public.procurement_settings s where s.id = 1) = 'array'
      then array(select jsonb_array_elements_text(s.mobile_features -> p_position) from public.procurement_settings s where s.id = 1)
    when p_position = 'employee' then array['daily', 'monthly', 'inspection', 'tool_check', 'docs']
    when p_position = 'leader' then array['daily', 'monthly', 'inspection', 'rep_purchase', 'rep_payment', 'rep_stock', 'rep_project', 'rep_people']
    when p_position = 'technical' then array['daily', 'monthly', 'inspection', 'tool_check', 'docs', 'rep_purchase', 'rep_project']
    when p_position = 'accounting' then array['docs', 'pay', 'rep_purchase', 'rep_payment']
    when p_position = 'intake' then array['docs', 'receive', 'stock', 'rep_purchase', 'rep_stock']
    when p_position = 'warehouse' then array['docs', 'receive', 'stock', 'rep_stock']
    when p_position = 'sales' then array['monthly', 'docs', 'rep_project']
    when p_position = 'hr' then array['monthly', 'rep_people']
    when p_position = 'commander' then array['daily', 'monthly', 'inspection', 'tool_check', 'docs', 'rep_project']
    else '{}'::text[] end;
$$;
revoke all on function private.mobile_features_of(text) from public, anon, authenticated;

create or replace function public.mobile_features_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select private.is_admin()) or (select private.is_director()) then
    (select jsonb_object_agg(k, to_jsonb(private.mobile_features_of(k)))
     from unnest(array['employee', 'leader', 'technical', 'accounting', 'intake', 'warehouse', 'sales', 'hr', 'commander']) k) else '{}'::jsonb end;
$$;

create or replace function public.mobile_features_save(p_config jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare clean jsonb;
begin
  if not ((select private.is_admin()) or (select private.is_director())) then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_config) is distinct from 'object' then raise exception 'BAD_INPUT'; end if;
  clean := coalesce((
    select jsonb_object_agg(x.k, (select coalesce(jsonb_agg(f), '[]'::jsonb) from jsonb_array_elements_text(x.v) f where f = any (private.mobile_feature_keys())))
    from jsonb_each(p_config) x(k, v)
    where x.k in ('employee', 'leader', 'technical', 'accounting', 'intake', 'warehouse', 'sales', 'hr', 'commander') and jsonb_typeof(x.v) = 'array'), '{}'::jsonb);
  update public.procurement_settings set mobile_features = clean, updated_at = now() where id = 1;
  perform private.log_event('mobile.features', 'procurement_settings', '1', clean);
end;
$$;

-- Trưởng phòng Kỹ thuật được lập báo cáo kiểm tra công trình cho mọi dự án
create or replace function private.can_create_inspection(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$ select (select private.is_site_inspector()) or (select private.is_project_pm(pid)) or (select private.in_department('technical')); $$;

-- Người nhận báo cáo: PM / Trưởng phòng Kỹ thuật lập → Chỉ huy trưởng của dự án (dự án chưa có chỉ huy trưởng: PM; PM tự lập thì để trống, chọn tay).
-- Sếp và người kiểm tra khác lập → PM như cũ.
create or replace function public.site_inspection_projects()
returns table (project_id uuid, code text, name text, site text, status text, pm_employee_id text, pm_name text,
  commander_employee_id text, commander_name text, can_create boolean, assignee_employee_id text, assignee_name text)
language sql
stable
security definer
set search_path = ''
as $$
  with base as (
    select p.id, p.code, p.name, coalesce(p.site, '') site, p.status::text status, p.pm_employee_id, coalesce(e.doc ->> 'name', '') pm_name,
      c.employee_id commander_employee_id, coalesce(c.name, '') commander_name,
      (select private.can_create_inspection(p.id)) can_create,
      (p.pm_employee_id = (select private.my_employee_id()) or 'pm' = any (private.project_roles(p.id))) and not (select private.is_director()) is_pm,
      (select private.in_department('technical')) and not (select private.is_director()) is_tech
    from public.projects p
    left join public.employees e on e.id::text = p.pm_employee_id
    left join lateral (
      select m.employee_id, coalesce(nullif(m.display_name, ''), ce.doc ->> 'name', '') name
      from public.project_members m left join public.employees ce on ce.id::text = m.employee_id
      where m.project_id = p.id and m.role = 'commander' and m.left_on is null and m.employee_id is not null
      order by m.created_at limit 1
    ) c on true
    where p.status in ('active', 'paused') and ((select private.is_site_inspector()) or (select private.can_view_project(p.id)))
  )
  select id, code, name, site, status, pm_employee_id, pm_name, commander_employee_id, commander_name, can_create,
    case when (is_pm or is_tech) and commander_employee_id is not null then commander_employee_id when is_pm then null else pm_employee_id end,
    case when (is_pm or is_tech) and commander_employee_id is not null then commander_name when is_pm then '' else pm_name end
  from base order by code;
$$;

-- Đặt Đặng Minh Hải vào chức danh Chỉ huy trưởng (trigger đồng bộ positions của tài khoản)
update public.procurement_settings s
  set departments = s.departments || jsonb_build_object('commander',
    coalesce(s.departments -> 'commander', '[]'::jsonb)
      || coalesce((select jsonb_agg(e.id::text) from public.employees e where e.code = 'TNM0015'
                   and not coalesce(s.departments -> 'commander', '[]'::jsonb) ? e.id::text), '[]'::jsonb))
  where s.id = 1;

update public.profiles p set positions = private.positions_of(p.employee_id)
  where p.positions is distinct from private.positions_of(p.employee_id);
