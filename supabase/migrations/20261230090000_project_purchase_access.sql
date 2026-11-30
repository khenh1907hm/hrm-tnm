-- Quyền mua hàng theo từng dự án (tab Settings của dự án):
--   Xem    : xem dự án và toàn bộ quy trình mua của dự án (cộng thêm vào những người đang tự xem được);
--   Đặt mua: được lập YCVT / PO mới cho dự án (chỉ người có quyền này, PM, Admin, Giám đốc);
--   CC     : xem như quyền Xem, đơn hiện ở tab "Công việc cần theo dõi" và nhận thông báo khi đơn chuyển bước.
-- Chỉ PM (quản lý dự án), Admin, Giám đốc thêm / bỏ quyền. Admin và Giám đốc luôn đủ quyền.

create table if not exists public.project_purchase_access (
  project_id uuid not null references public.projects (id) on delete cascade,
  employee_id text not null,
  display_name text not null default '',
  employee_code text not null default '',
  can_view boolean not null default false,
  can_buy boolean not null default false,
  cc boolean not null default false,
  updated_at timestamptz not null default now(),
  updated_by uuid default auth.uid(),
  primary key (project_id, employee_id)
);
comment on table public.project_purchase_access is 'Quyền mua hàng theo dự án: xem, đặt mua (lập YCVT / PO), CC theo dõi quy trình.';
alter table public.project_purchase_access enable row level security;
revoke all on public.project_purchase_access from anon;
grant select on public.project_purchase_access to authenticated;

-- Người đăng nhập có dòng quyền (bất kỳ) trong dự án
create or replace function private.has_project_access(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pid is not null and (select private.my_employee_id()) is not null and exists (
    select 1 from public.project_purchase_access a
    where a.project_id = pid and a.employee_id = (select private.my_employee_id()) and (a.can_view or a.can_buy or a.cc));
$$;
revoke all on function private.has_project_access(uuid) from public, anon;

-- Được lập YCVT / PO mới cho dự án
create or replace function private.can_buy_project(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pid is not null and (
    (select private.is_director())
    or (select private.is_project_pm(pid))
    or ((select private.my_employee_id()) is not null and exists (
      select 1 from public.project_purchase_access a
      where a.project_id = pid and a.employee_id = (select private.my_employee_id()) and a.can_buy))
  );
$$;
revoke all on function private.can_buy_project(uuid) from public, anon;

-- Được thêm / bỏ quyền: PM của dự án, Admin, Giám đốc
create or replace function private.can_manage_project_access(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.is_director()) or (select private.is_project_pm(pid));
$$;
revoke all on function private.can_manage_project_access(uuid) from public, anon;

drop policy if exists "project_purchase_access: đọc" on public.project_purchase_access;
create policy "project_purchase_access: đọc" on public.project_purchase_access for select to authenticated
  using ((select private.can_view_project(project_id)));

-- Ghi một dòng quyền (bỏ hết ba quyền thì xóa dòng)
create or replace function public.project_access_set(p_project uuid, p_employee text, p_name text, p_code text, p_view boolean, p_buy boolean, p_cc boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not (select private.can_manage_project_access(p_project)) then raise exception 'FORBIDDEN'; end if;
  if coalesce(btrim(p_employee), '') = '' then raise exception 'EMPLOYEE_REQUIRED'; end if;
  if not (coalesce(p_view, false) or coalesce(p_buy, false) or coalesce(p_cc, false)) then
    delete from public.project_purchase_access where project_id = p_project and employee_id = p_employee;
    return;
  end if;
  insert into public.project_purchase_access (project_id, employee_id, display_name, employee_code, can_view, can_buy, cc, updated_at, updated_by)
  values (p_project, p_employee, btrim(coalesce(p_name, '')), btrim(coalesce(p_code, '')), coalesce(p_view, false), coalesce(p_buy, false), coalesce(p_cc, false), now(), auth.uid())
  on conflict (project_id, employee_id) do update
    set display_name = excluded.display_name, employee_code = excluded.employee_code, can_view = excluded.can_view, can_buy = excluded.can_buy, cc = excluded.cc, updated_at = now(), updated_by = auth.uid();
end;
$$;
revoke all on function public.project_access_set(uuid, text, text, text, boolean, boolean, boolean) from public, anon;
grant execute on function public.project_access_set(uuid, text, text, text, boolean, boolean, boolean) to authenticated;

-- Quyền của người đăng nhập trong một dự án (để web ẩn / hiện nút)
create or replace function public.my_project_access(p_project uuid)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('canBuy', (select private.can_buy_project(p_project)), 'canManage', (select private.can_manage_project_access(p_project)));
$$;
revoke all on function public.my_project_access(uuid) from public, anon;
grant execute on function public.my_project_access(uuid) to authenticated;

-- Các dự án người đăng nhập được CC
create or replace function public.my_cc_projects()
returns uuid[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(a.project_id), '{}') from public.project_purchase_access a
  where a.cc and (select private.my_employee_id()) is not null and a.employee_id = (select private.my_employee_id());
$$;
revoke all on function public.my_cc_projects() from public, anon;
grant execute on function public.my_cc_projects() to authenticated;

-- Người có quyền Xem / Đặt mua / CC xem được dự án và đơn mua của dự án
create or replace function private.can_view_project(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.has_access('projects.view'))
    or (select private.is_project_pm(pid))
    or (select private.is_director())
    or (select private.in_any_department())
    or (select private.is_project_approver(pid))
    or (select private.has_project_access(pid))
    or exists (
      select 1 from public.project_members m
      where m.project_id = pid and m.role <> 'worker' and m.employee_id = (select private.my_employee_id())
    );
$$;

create or replace function private.is_project_insider(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pid is not null and (
    (select private.is_project_pm(pid))
    or (select private.is_project_lead(pid))
    or (select private.has_project_access(pid))
    or ((select private.my_employee_id()) is not null and (
      exists (select 1 from public.project_members m
              where m.project_id = pid and m.role <> 'worker' and m.employee_id = (select private.my_employee_id()))
      or exists (select 1 from public.project_approvers a where a.project_id = pid and a.employee_id = (select private.my_employee_id()))
      or exists (select 1 from public.project_approval_trees t, jsonb_array_elements(t.blocks) b, jsonb_array_elements_text(coalesce(b -> 'people', '[]'::jsonb)) p(id)
                 where t.project_id = pid and p.id = (select private.my_employee_id()::text))
    ))
  );
$$;

-- Lập đơn nháp mới của dự án: phải có quyền Đặt mua (sửa nháp P. Vật tư đang xử lý giữ như cũ)
drop policy if exists "purchase_orders: thêm nháp" on public.purchase_orders;
create policy "purchase_orders: thêm nháp" on public.purchase_orders for insert to authenticated
  with check (status = 'draft' and requester_id = (select auth.uid())
    and (select private.can_request_purchase(kind, project_id))
    and (kind = 'office' or (select private.can_buy_project(project_id))));

-- Lập YCVT mới của dự án: phải có quyền Đặt mua
create or replace function public.material_request_save(p_id uuid, p_project uuid, p_data jsonb)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.material_requests;
  rid uuid := p_id;
  pid uuid := p_project;
begin
  if rid is not null then
    select * into r from public.material_requests where id = rid for update;
    if not found then raise exception 'MR_NOT_FOUND'; end if;
    if r.status not in ('draft', 'rejected') then raise exception 'MR_BAD_STATUS'; end if;
    pid := r.project_id;
    if not (r.requester_id = auth.uid() or (pid is not null and (select private.is_project_lead(pid))) or (select private.in_department('material')) or (select private.is_admin())) then raise exception 'FORBIDDEN'; end if;
  elsif auth.uid() is null then raise exception 'FORBIDDEN';
  elsif pid is not null and not (select private.can_buy_project(pid)) then raise exception 'NO_BUY_PERMISSION';
  end if;
  if rid is null then
    insert into public.material_requests (project_id, number, requester_name)
    values (pid,
      case when pid is null
        then 'YCVT-VP-' || lpad(((select count(*) from public.material_requests where project_id is null) + 1)::text, 3, '0')
        else 'YCVT-' || (select code from public.projects where id = pid) || '-' || lpad(((select count(*) from public.material_requests where project_id = pid) + 1)::text, 3, '0') end,
      coalesce((select full_name from public.profiles where id = auth.uid()), ''))
    returning id into rid;
  end if;
  update public.material_requests set requested_on = coalesce(nullif(p_data ->> 'requestedOn', '')::date, requested_on), note = btrim(coalesce(p_data ->> 'note', '')) where id = rid;
  delete from public.material_request_items where request_id = rid;
  insert into public.material_request_items (id, request_id, sort, name, spec, maker, unit, quantity, needed_on, note, budget_code)
  select coalesce(nullif(i ->> 'id', '')::uuid, gen_random_uuid()), rid, (ord - 1)::smallint, btrim(i ->> 'name'), btrim(coalesce(i ->> 'spec', '')), btrim(coalesce(i ->> 'maker', '')),
    btrim(coalesce(i ->> 'unit', '')), (i ->> 'quantity')::numeric, nullif(i ->> 'neededOn', '')::date, btrim(coalesce(i ->> 'note', '')),
    case when pid is null then null else nullif(i ->> 'budgetCode', '') end
  from jsonb_array_elements(coalesce(p_data -> 'items', '[]'::jsonb)) with ordinality as t(i, ord);
  return rid;
end;
$$;

-- Người được CC nhận thông báo (chuông + email) khi đơn của dự án chuyển bước
create or replace function private.notify_purchase_cc()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  label text;
begin
  if new.project_id is null or new.status = 'draft' or new.status is not distinct from old.status then return new; end if;
  label := case new.status
    when 'submitted' then 'Chờ duyệt' when 'approved' then 'Đã duyệt' when 'rejected' then 'Bị từ chối'
    when 'ordered' then 'Đã phát hành PO, đang theo dõi giao hàng' when 'received' then 'Đã nhận hàng'
    when 'completed' then 'Hoàn tất' when 'cancelled' then 'Đã hủy' else new.status end;
  insert into public.user_notifications (user_id, kind, doc_type, doc_id, project_id, title, body, link)
  select distinct pr.id, 'purchase_cc', 'purchase', new.id, new.project_id,
    format('[CC] %s: %s', coalesce(nullif(new.po_no, ''), new.code), label),
    format('%s · dự án %s', new.title, coalesce((select p.code from public.projects p where p.id = new.project_id), '')),
    format('/du-an/%s?muc=dat-hang&don=%s', new.project_id, new.id)
  from public.project_purchase_access a
  join public.profiles pr on pr.employee_id = a.employee_id
  where a.project_id = new.project_id and a.cc and pr.id is distinct from auth.uid();
  return new;
end;
$$;
revoke all on function private.notify_purchase_cc() from public, anon;
drop trigger if exists purchase_orders_notify_cc on public.purchase_orders;
create trigger purchase_orders_notify_cc after update of status on public.purchase_orders
  for each row execute function private.notify_purchase_cc();
