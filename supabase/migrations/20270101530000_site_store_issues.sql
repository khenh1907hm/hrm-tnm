-- Kho công trình (Cách 1: phiếu cấp phát ngày theo nhóm của báo cáo ngày).
-- Danh mục chung (Tiêu hao / Thu hồi), phiếu cấp có chữ ký nhóm trưởng, thu hồi cuối ngày (Đủ / Thiếu / Hỏng / Để lại).
-- Thêm vai trò thành viên dự án "storekeeper" (Thủ kho công trình).

alter table public.project_members drop constraint if exists project_members_role_check;
alter table public.project_members add constraint project_members_role_check
  check (role in ('pm', 'commander', 'supervisor', 'engineer', 'leader', 'worker', 'member', 'storekeeper'));

-- Người làm kho của dự án: PM, CHT, kỹ sư, thủ kho công trình, hoặc người quản lý dự án.
create or replace function private.can_site_store(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_project_lead(pid)) or 'storekeeper' = any (private.project_roles(pid)) or (select private.can_manage_projects());
$$;

-- Sửa danh mục chung: Admin, quản lý dự án, phòng Kho (vật tư).
create or replace function private.can_edit_site_items()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_admin()) or (select private.can_manage_projects()) or (select private.in_department('warehouse'));
$$;

create table public.site_items (
  id uuid primary key default gen_random_uuid(),
  code text not null default '' check (char_length(code) <= 60),
  name text not null check (char_length(btrim(name)) between 2 and 200),
  unit text not null default '' check (char_length(unit) <= 30),
  kind text not null check (kind in ('consumable', 'returnable')),
  high_value boolean not null default false,
  archived boolean not null default false,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index site_items_name_unit_key on public.site_items (lower(btrim(name)), lower(btrim(unit)));
create trigger site_items_touch before update on public.site_items for each row execute function public.touch_updated_at();
comment on table public.site_items is 'Danh mục vật tư / dụng cụ cấp ở công trình, chung mọi dự án: consumable = tiêu hao, returnable = cuối ngày thu hồi.';

create table public.site_issues (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  issue_date date not null,
  issue_no text not null unique,
  group_no smallint,
  task text not null default '' check (char_length(task) <= 300),
  leader text not null default '' check (char_length(leader) <= 120),
  members text[] not null default '{}',
  receiver text not null check (char_length(btrim(receiver)) between 1 and 120),
  signature text not null check (signature like 'data:image/%' and char_length(signature) < 300000),
  cancelled boolean not null default false,
  cancel_reason text not null default '',
  created_by uuid default auth.uid(),
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index site_issues_project_date_idx on public.site_issues (project_id, issue_date desc);
comment on table public.site_issues is 'Phiếu cấp phát ngày cho một nhóm (dòng công việc của báo cáo ngày, hoặc nhóm thêm tay); chữ ký người nhận là ảnh PNG.';

create table public.site_issue_lines (
  id uuid primary key default gen_random_uuid(),
  issue_id uuid not null references public.site_issues (id) on delete cascade,
  sort smallint not null default 0,
  item_id uuid references public.site_items (id) on delete set null,
  name text not null check (char_length(btrim(name)) between 2 and 200),
  unit text not null default '',
  kind text not null check (kind in ('consumable', 'returnable')),
  qty numeric(14, 3) not null check (qty > 0),
  returned numeric(14, 3) not null default 0 check (returned >= 0),
  result text not null default 'pending' check (result in ('pending', 'ok', 'missing', 'damaged', 'kept')),
  note text not null default '' check (char_length(note) <= 500),
  returned_by_name text not null default '',
  returned_at timestamptz,
  check (returned <= qty)
);
create index site_issue_lines_issue_idx on public.site_issue_lines (issue_id);
comment on table public.site_issue_lines is 'Dòng phiếu cấp: returned = số dư trả lại (tiêu hao) hoặc số trả về (thu hồi); result = kết quả thu hồi cuối ngày.';

alter table public.site_items enable row level security;
alter table public.site_issues enable row level security;
alter table public.site_issue_lines enable row level security;

create policy site_items_select on public.site_items for select to authenticated using (true);
create policy site_issues_select on public.site_issues for select to authenticated using ((select private.can_view_project(project_id)));
create policy site_issue_lines_select on public.site_issue_lines for select to authenticated
  using (exists (select 1 from public.site_issues i where i.id = issue_id and (select private.can_view_project(i.project_id))));
-- Ghi chỉ qua các hàm bên dưới.

-- Thêm / sửa một món. Người làm kho của bất kỳ dự án nào được thêm món mới; sửa món có sẵn cần quyền danh mục.
create or replace function public.site_item_save(p_id uuid, p_code text, p_name text, p_unit text, p_kind text, p_high_value boolean, p_archived boolean default false)
returns uuid language plpgsql security definer set search_path = '' as $$
declare rid uuid;
begin
  if p_id is null then
    if not ((select private.can_edit_site_items()) or exists (select 1 from public.projects p where (select private.can_site_store(p.id)))) then raise exception 'FORBIDDEN'; end if;
    insert into public.site_items (code, name, unit, kind, high_value)
    values (btrim(coalesce(p_code, '')), btrim(p_name), btrim(coalesce(p_unit, '')), p_kind, coalesce(p_high_value, false))
    on conflict (lower(btrim(name)), lower(btrim(unit))) do update set archived = false
    returning id into rid;
  else
    if not (select private.can_edit_site_items()) then raise exception 'FORBIDDEN'; end if;
    update public.site_items set code = btrim(coalesce(p_code, '')), name = btrim(p_name), unit = btrim(coalesce(p_unit, '')), kind = p_kind,
      high_value = coalesce(p_high_value, false), archived = coalesce(p_archived, false)
    where id = p_id returning id into rid;
    if rid is null then raise exception 'SI_ITEM_NOT_FOUND'; end if;
  end if;
  perform private.log_event('site_item.save', 'site_items', rid::text, jsonb_build_object('name', p_name, 'kind', p_kind, 'archived', p_archived));
  return rid;
end;
$$;

-- Nhập danh mục từ Excel (dán): trùng tên + ĐVT thì cập nhật mã / loại.
create or replace function public.site_items_import(p_rows jsonb)
returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if not (select private.can_edit_site_items()) then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) > 2000 then raise exception 'SI_BAD_IMPORT'; end if;
  insert into public.site_items (code, name, unit, kind, high_value)
  select btrim(coalesce(r->>'code', '')), btrim(r->>'name'), btrim(coalesce(r->>'unit', '')), r->>'kind', coalesce((r->>'highValue')::boolean, false)
  from jsonb_array_elements(p_rows) r
  where char_length(btrim(coalesce(r->>'name', ''))) >= 2 and r->>'kind' in ('consumable', 'returnable')
  on conflict (lower(btrim(name)), lower(btrim(unit))) do update set code = excluded.code, kind = excluded.kind, high_value = excluded.high_value, archived = false;
  get diagnostics n = row_count;
  perform private.log_event('site_item.import', 'site_items', '', jsonb_build_object('rows', n));
  return n;
end;
$$;

-- Lập phiếu cấp (đã ký). p_lines = [{itemId, name, unit, kind, qty}]. Trả id và số phiếu.
create or replace function public.site_issue_create(p_project uuid, p_date date, p_group_no integer, p_task text, p_leader text, p_members text[],
  p_receiver text, p_signature text, p_lines jsonb)
returns table (id uuid, issue_no text) language plpgsql security definer set search_path = '' as $$
declare
  rid uuid;
  v_code text;
  seq integer;
  v_no text;
begin
  if not (select private.can_site_store(p_project)) then raise exception 'FORBIDDEN'; end if;
  if p_date is null then raise exception 'SI_DATE_REQUIRED'; end if;
  if p_date > (now() at time zone 'Asia/Ho_Chi_Minh')::date + 1 then raise exception 'TS_FUTURE_DATE'; end if;
  if btrim(coalesce(p_task, '')) = '' and btrim(coalesce(p_leader, '')) = '' then raise exception 'SI_GROUP_REQUIRED'; end if;
  if btrim(coalesce(p_receiver, '')) = '' then raise exception 'SI_RECEIVER_REQUIRED'; end if;
  if coalesce(p_signature, '') not like 'data:image/%' then raise exception 'SI_SIGNATURE_REQUIRED'; end if;
  if jsonb_typeof(coalesce(p_lines, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_lines, '[]'::jsonb)) = 0 then raise exception 'SI_LINES_REQUIRED'; end if;
  if jsonb_array_length(p_lines) > 100 then raise exception 'SI_BAD_LINE'; end if;
  if exists (select 1 from jsonb_array_elements(p_lines) l
    where char_length(btrim(coalesce(l->>'name', ''))) < 2 or coalesce(l->>'kind', '') not in ('consumable', 'returnable')
      or coalesce((l->>'qty')::numeric, 0) <= 0) then raise exception 'SI_BAD_LINE'; end if;
  select p.code into v_code from public.projects p where p.id = p_project;
  perform pg_advisory_xact_lock(hashtext('site_issue:' || p_project::text || p_date::text));
  select count(*) + 1 into seq from public.site_issues s where s.project_id = p_project and s.issue_date = p_date;
  v_no := 'CP-' || coalesce(v_code, 'DA') || '-' || to_char(p_date, 'YYMMDD') || '-' || lpad(seq::text, 2, '0');
  insert into public.site_issues (project_id, issue_date, issue_no, group_no, task, leader, members, receiver, signature, created_by_name)
  values (p_project, p_date, v_no, p_group_no, btrim(coalesce(p_task, '')), btrim(coalesce(p_leader, '')), coalesce(p_members, '{}'), btrim(p_receiver), p_signature,
    coalesce((select pr.full_name from public.profiles pr where pr.id = auth.uid()), ''))
  returning site_issues.id into rid;
  insert into public.site_issue_lines (issue_id, sort, item_id, name, unit, kind, qty)
  select rid, (o - 1)::smallint, nullif(l->>'itemId', '')::uuid, btrim(l->>'name'), btrim(coalesce(l->>'unit', '')), l->>'kind', (l->>'qty')::numeric
  from jsonb_array_elements(p_lines) with ordinality as x(l, o);
  perform private.log_event('site_issue.create', 'site_issues', rid::text, jsonb_build_object('no', v_no, 'project', p_project, 'date', p_date, 'lines', jsonb_array_length(p_lines)));
  return query select rid, v_no;
end;
$$;

-- Thu hồi / chốt số dư một dòng. Tiêu hao: result 'ok', returned = số dư trả lại. Thu hồi: ok (đủ) / missing (thiếu) / damaged (hỏng) / kept (để lại).
create or replace function public.site_issue_return(p_line uuid, p_result text, p_returned numeric, p_note text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  ln public.site_issue_lines;
  pid uuid;
begin
  select * into ln from public.site_issue_lines where id = p_line for update;
  if not found then raise exception 'SI_LINE_NOT_FOUND'; end if;
  select project_id into pid from public.site_issues where id = ln.issue_id and not cancelled;
  if pid is null then raise exception 'SI_LINE_NOT_FOUND'; end if;
  if not (select private.can_site_store(pid)) then raise exception 'FORBIDDEN'; end if;
  if p_returned is null or p_returned < 0 or p_returned > ln.qty then raise exception 'SI_BAD_RETURN'; end if;
  if ln.kind = 'consumable' and p_result not in ('ok', 'pending') then raise exception 'SI_BAD_RETURN'; end if;
  if ln.kind = 'returnable' then
    if p_result not in ('pending', 'ok', 'missing', 'damaged', 'kept') then raise exception 'SI_BAD_RETURN'; end if;
    if p_result = 'ok' and p_returned <> ln.qty then raise exception 'SI_BAD_RETURN'; end if;
    if p_result = 'missing' and p_returned >= ln.qty then raise exception 'SI_BAD_RETURN'; end if;
    if p_result in ('missing', 'damaged') and char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'SI_NOTE_REQUIRED'; end if;
    -- Để lại công trình qua đêm: chỉ PM / CHT / kỹ sư (không phải thủ kho) cho phép
    if p_result = 'kept' and not ((select private.is_project_lead(pid)) or (select private.can_manage_projects())) then raise exception 'SI_KEEP_NEEDS_LEAD'; end if;
  end if;
  update public.site_issue_lines set result = p_result, returned = case when p_result = 'pending' then 0 else p_returned end, note = btrim(coalesce(p_note, '')),
    returned_at = case when p_result = 'pending' then null else now() end,
    returned_by_name = case when p_result = 'pending' then '' else coalesce((select pr.full_name from public.profiles pr where pr.id = auth.uid()), '') end
  where id = p_line;
  perform private.log_event('site_issue.return', 'site_issue_lines', p_line::text, jsonb_build_object('result', p_result, 'returned', p_returned, 'note', p_note));
end;
$$;

-- Hủy phiếu (lập sai): phiếu đã ký không sửa được, chỉ hủy rồi lập lại. Phải có lý do.
create or replace function public.site_issue_cancel(p_issue uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare pid uuid;
begin
  select project_id into pid from public.site_issues where id = p_issue and not cancelled;
  if pid is null then raise exception 'SI_NOT_FOUND'; end if;
  if not (select private.can_site_store(pid)) then raise exception 'FORBIDDEN'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'SI_NOTE_REQUIRED'; end if;
  update public.site_issues set cancelled = true, cancel_reason = btrim(p_reason) where id = p_issue;
  perform private.log_event('site_issue.cancel', 'site_issues', p_issue::text, jsonb_build_object('reason', p_reason));
end;
$$;

create or replace function public.site_store_can(p_project uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.can_site_store(p_project)); $$;
create or replace function public.site_items_can_edit()
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.can_edit_site_items()); $$;

-- Báo cáo ngày cuối ngày: thủ kho công trình cũng tải được file (không gửi lại dữ liệu báo cáo).
create or replace function public.daily_report_can_export(p_project uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select public.daily_report_can_send(p_project)) or (select private.can_site_store(p_project)); $$;

revoke all on function public.site_item_save(uuid, text, text, text, text, boolean, boolean) from public, anon;
revoke all on function public.site_items_import(jsonb) from public, anon;
revoke all on function public.site_issue_create(uuid, date, integer, text, text, text[], text, text, jsonb) from public, anon;
revoke all on function public.site_issue_return(uuid, text, numeric, text) from public, anon;
revoke all on function public.site_issue_cancel(uuid, text) from public, anon;
revoke all on function public.site_store_can(uuid) from public, anon;
revoke all on function public.site_items_can_edit() from public, anon;
revoke all on function public.daily_report_can_export(uuid) from public, anon;
grant execute on function public.site_item_save(uuid, text, text, text, text, boolean, boolean) to authenticated;
grant execute on function public.site_items_import(jsonb) to authenticated;
grant execute on function public.site_issue_create(uuid, date, integer, text, text, text[], text, text, jsonb) to authenticated;
grant execute on function public.site_issue_return(uuid, text, numeric, text) to authenticated;
grant execute on function public.site_issue_cancel(uuid, text) to authenticated;
grant execute on function public.site_store_can(uuid) to authenticated;
grant execute on function public.site_items_can_edit() to authenticated;
grant execute on function public.daily_report_can_export(uuid) to authenticated;
