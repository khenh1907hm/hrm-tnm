-- Phòng ban có Trưởng phòng (danh sách cũ ở departments, vẫn là người ký duyệt) và Thành viên (department_members, không ký duyệt).
-- Chức năng của từng phòng ban cài riêng cho Trưởng phòng / Thành viên (department_features); chưa cài thì theo mặc định cũ.
-- Đặt mua dự án: chỉ người kỹ thuật thuộc dự án (vai trò Kỹ sư, hoặc thuộc P. Kỹ thuật và là thành viên dự án) còn tick Đặt mua,
-- cùng PM, Giám đốc và danh sách "được đặt mua mọi dự án" (project_buyers). Thêm người vào dự án: mặc định Xem (+ Đặt mua nếu là kỹ thuật).
-- Chọn người khi thêm (dự án, phòng ban, quyền) không cần quyền xem nhân sự: people_picker chỉ trả mã, tên, chức vụ.

alter table public.procurement_settings
  add column if not exists department_members jsonb not null default '{}'::jsonb,
  add column if not exists department_features jsonb not null default '{}'::jsonb,
  add column if not exists project_buyers jsonb not null default '[]'::jsonb;

alter table public.profiles add column if not exists dept_access text[] not null default '{}';

-- Mặc định của Thành viên phòng ban khi chưa cài chức năng riêng
create or replace function private.member_default_access(p_dept text)
returns text[] language sql immutable set search_path = '' as $$
  select case when p_dept in ('leader', 'technical', 'accounting', 'intake', 'warehouse') then array['tools', 'projects.view', 'purchases.view'] else array['tools'] end;
$$;

-- Quyền có được nhờ phòng ban (Trưởng phòng hoặc Thành viên) của một nhân sự
create or replace function private.dept_access_of(p_employee text)
returns text[] language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(distinct a order by a), '{}')
  from public.procurement_settings s,
    unnest(array['leader', 'technical', 'accounting', 'intake', 'sales', 'warehouse', 'hr', 'commander']) k,
    lateral unnest(case
      when p_employee is null then '{}'::text[]
      when coalesce(s.departments -> k, '[]'::jsonb) ? p_employee then
        case when jsonb_typeof(s.department_features -> k -> 'head') = 'array'
          then array(select jsonb_array_elements_text(s.department_features -> k -> 'head')) else private.position_access(array[k]) end
      when coalesce(s.department_members -> k, '[]'::jsonb) ? p_employee then
        case when jsonb_typeof(s.department_features -> k -> 'member') = 'array'
          then array(select jsonb_array_elements_text(s.department_features -> k -> 'member')) else private.member_default_access(k) end
      else '{}'::text[] end) a
  where s.id = 1;
$$;

-- Thành viên (không phải Trưởng phòng) của một phòng ban
create or replace function private.in_department_members(p_role text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select private.my_employee_id()) is not null
    and coalesce((select department_members -> p_role from public.procurement_settings where id = 1), '[]'::jsonb) ? (select private.my_employee_id()), false);
$$;

create or replace function private.sync_profile_positions()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  new.positions := private.positions_of(new.employee_id);
  new.dept_access := private.dept_access_of(new.employee_id);
  return new;
end;
$$;

create or replace function private.sync_positions_from_settings()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.profiles p set positions = private.positions_of(p.employee_id), dept_access = private.dept_access_of(p.employee_id)
    where p.positions is distinct from private.positions_of(p.employee_id) or p.dept_access is distinct from private.dept_access_of(p.employee_id);
  return null;
end;
$$;

drop trigger if exists procurement_settings_sync_positions on public.procurement_settings;
create trigger procurement_settings_sync_positions after update of departments, department_members, department_features on public.procurement_settings
  for each row execute function private.sync_positions_from_settings();

-- Quyền theo phòng ban thay cho bảng cứng theo chức danh (mặc định vẫn như cũ cho đến khi cài chức năng riêng)
create or replace function private.has_access(item text)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((
    select case
      when p.role = 'admin' then true
      when p.role not in ('hr', 'engineer', 'employee') then false
      when item = any (coalesce(p.dept_access, '{}')) then true
      when p.permissions is not null then item = any (p.permissions)
      when p.role = 'hr' then item not in ('projects.manage', 'projects.finance', 'projects.rates', 'purchases.approve')
      else item = 'tools'
    end
    from public.profiles p
    where p.id = (select auth.uid())
  ), false);
$$;

-- Được đặt mua mọi dự án (vd My, Khánh, Thảo): theo mã hồ sơ, hoặc theo tài khoản (user:<uuid>) khi tài khoản chưa liên kết hồ sơ
create or replace function private.is_project_buyer()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select project_buyers from public.procurement_settings where id = 1), '[]'::jsonb) ? coalesce((select private.my_employee_id()), '-')
    or coalesce((select project_buyers from public.procurement_settings where id = 1), '[]'::jsonb) ? ('user:' || coalesce((select auth.uid())::text, '-'));
$$;

-- Người kỹ thuật thuộc dự án: đang là thành viên dự án và (vai trò Kỹ sư, hoặc thuộc P. Kỹ thuật)
create or replace function private.is_project_technical(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (select private.my_employee_id()) is not null and exists (
    select 1 from public.project_members m
    where m.project_id = pid and m.employee_id = (select private.my_employee_id())
      and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
      and (m.role = 'engineer' or (select private.in_department('technical')) or (select private.in_department_members('technical'))));
$$;

create or replace function private.can_buy_project(pid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select pid is not null and (
    (select private.is_director())
    or (select private.is_project_pm(pid))
    or (select private.is_project_buyer())
    or ((select private.is_project_technical(pid)) and exists (
      select 1 from public.project_purchase_access a
      where a.project_id = pid and a.employee_id = (select private.my_employee_id()) and a.can_buy))
  );
$$;

-- Thêm người vào dự án: tự có quyền Xem; người kỹ thuật có thêm Đặt mua. Không đè quyền PM đã chỉnh tay.
create or replace function private.member_default_purchase_access()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  technical boolean;
begin
  if new.role in ('pm', 'worker') or (new.left_on is not null and new.left_on < (now() at time zone 'Asia/Ho_Chi_Minh')::date) then return new; end if;
  if tg_op = 'UPDATE' and old.role is not distinct from new.role and old.left_on is not distinct from new.left_on then return new; end if;
  technical := new.role = 'engineer'
    or coalesce((select departments -> 'technical' from public.procurement_settings where id = 1), '[]'::jsonb) ? new.employee_id
    or coalesce((select department_members -> 'technical' from public.procurement_settings where id = 1), '[]'::jsonb) ? new.employee_id;
  insert into public.project_purchase_access (project_id, employee_id, display_name, employee_code, can_view, can_buy, cc, updated_at, updated_by)
  values (new.project_id, new.employee_id, coalesce(new.display_name, ''), coalesce(new.employee_code, ''), true, technical, false, now(), auth.uid())
  on conflict (project_id, employee_id) do update
    set can_view = true,
        can_buy = public.project_purchase_access.can_buy or (excluded.can_buy and tg_op = 'INSERT') or (excluded.can_buy and new.role = 'engineer'),
        updated_at = now();
  return new;
end;
$$;

drop trigger if exists project_members_default_access on public.project_members;
create trigger project_members_default_access after insert or update of role, left_on on public.project_members
  for each row execute function private.member_default_purchase_access();

-- Người kỹ thuật đang ở dự án mà chưa có dòng quyền: cấp Xem + Đặt mua để không mất quyền khi đổi quy tắc
insert into public.project_purchase_access (project_id, employee_id, display_name, employee_code, can_view, can_buy, cc, updated_at)
select distinct on (m.project_id, m.employee_id) m.project_id, m.employee_id, coalesce(m.display_name, ''), coalesce(m.employee_code, ''), true, true, false, now()
from public.project_members m, public.procurement_settings s
where s.id = 1 and (m.left_on is null or m.left_on >= current_date)
  and (m.role = 'engineer' or coalesce(s.departments -> 'technical', '[]'::jsonb) ? m.employee_id)
on conflict (project_id, employee_id) do update set can_view = true, can_buy = true;

-- Chọn người (mã, tên, chức vụ) cho mọi người đã được cấp quyền: không trả số điện thoại, CCCD, ngày sinh, địa chỉ
create or replace function public.people_picker(p_query text default '', p_id text default null)
returns table(id text, code text, name text, "position" text)
language sql stable security definer set search_path = '' as $$
  select e.id, e.code, coalesce(e.doc ->> 'name', ''), coalesce(e.doc ->> 'position', '')
  from public.employees e
  where (select private.is_member())
    and (p_id is null or e.id = p_id)
    and coalesce(e.doc ->> 'archivedAt', '') = ''
    and coalesce(e.doc ->> 'status', 'active') <> 'resigned'
    and (coalesce(btrim(p_query), '') = '' or lower(e.code || ' ' || coalesce(e.doc ->> 'name', '')) like '%' || lower(btrim(p_query)) || '%')
  order by e.code
  limit 100;
$$;
revoke all on function public.people_picker(text, text) from public, anon;
grant execute on function public.people_picker(text, text) to authenticated;

-- Đọc / lưu cài đặt phòng ban (Admin, Giám đốc)
create or replace function public.department_settings()
returns jsonb language sql stable security definer set search_path = '' as $$
  select jsonb_build_object('members', s.department_members, 'features', s.department_features, 'buyers', s.project_buyers,
    'names', coalesce((select jsonb_object_agg(e.id::text, coalesce(e.doc ->> 'name', e.code)) from public.employees e
      where e.id::text in (select jsonb_array_elements_text(v) from jsonb_each(s.department_members) d(k, v) where jsonb_typeof(v) = 'array')
        or s.project_buyers ? e.id::text), '{}'::jsonb)
      || coalesce((select jsonb_object_agg('user:' || p.id::text, coalesce(nullif(p.full_name, ''), 'Tài khoản')) from public.profiles p
      where s.project_buyers ? ('user:' || p.id::text)), '{}'::jsonb))
  from public.procurement_settings s
  where s.id = 1 and ((select private.is_admin()) or (select private.is_director()));
$$;
revoke all on function public.department_settings() from public, anon;
grant execute on function public.department_settings() to authenticated;

create or replace function public.department_settings_save(p_members jsonb, p_features jsonb, p_buyers jsonb)
returns void language plpgsql security definer set search_path = '' as $$
declare
  depts text[] := array['leader', 'technical', 'accounting', 'intake', 'sales', 'warehouse', 'hr', 'commander'];
  keys text[] := array['employees.view', 'employees.edit', 'employees.import', 'employees.export', 'employees.archive', 'certificates.edit', 'certificateTypes.manage',
    'reminders.manage', 'signatures.manage', 'reports.manage', 'tools', 'projects.view', 'projects.manage', 'projects.finance', 'projects.rates',
    'purchases.view', 'purchases.approve', 'purchases.pay'];
  clean_members jsonb;
  clean_features jsonb;
  clean_buyers jsonb;
begin
  if not ((select private.is_admin()) or (select private.is_director())) then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_members) is distinct from 'object' or jsonb_typeof(p_features) is distinct from 'object' or jsonb_typeof(p_buyers) is distinct from 'array' then raise exception 'BAD_INPUT'; end if;
  clean_members := coalesce((select jsonb_object_agg(k, (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(v) x where btrim(x) <> ''))
    from jsonb_each(p_members) m(k, v) where k = any (depts) and jsonb_typeof(v) = 'array'), '{}'::jsonb);
  clean_features := coalesce((select jsonb_object_agg(k, (
      select coalesce(jsonb_object_agg(level, (select coalesce(jsonb_agg(distinct f), '[]'::jsonb) from jsonb_array_elements_text(lv) f where f = any (keys))), '{}'::jsonb)
      from jsonb_each(v) l(level, lv) where level in ('head', 'member') and jsonb_typeof(lv) = 'array'))
    from jsonb_each(p_features) d(k, v) where k = any (depts) and jsonb_typeof(v) = 'object'), '{}'::jsonb);
  clean_buyers := (select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from jsonb_array_elements_text(p_buyers) x where btrim(x) <> '');
  update public.procurement_settings set department_members = clean_members, department_features = clean_features, project_buyers = clean_buyers, updated_at = now() where id = 1;
  perform private.log_event('departments.settings', 'procurement_settings', '1', jsonb_build_object('members', clean_members, 'features', clean_features, 'buyers', clean_buyers));
end;
$$;
revoke all on function public.department_settings_save(jsonb, jsonb, jsonb) from public, anon;
grant execute on function public.department_settings_save(jsonb, jsonb, jsonb) to authenticated;

-- Người được đặt mua mọi dự án theo yêu cầu: Trần Ngọc My (TNM0139), Nguyễn Duy Khánh (TNM1633), tài khoản Thảo (chưa liên kết hồ sơ)
update public.procurement_settings s set project_buyers = (
  select coalesce(jsonb_agg(distinct x), '[]'::jsonb) from (
    select e.id::text x from public.employees e where e.code in ('TNM0139', 'TNM1633')
    union select 'user:' || p.id::text from public.profiles p where p.full_name = 'Thảo' and p.employee_id is null
  ) b)
where s.id = 1 and s.project_buyers = '[]'::jsonb;

-- Tính lại quyền phòng ban cho mọi tài khoản
update public.profiles p set dept_access = private.dept_access_of(p.employee_id);
