-- Bản tính kỹ thuật (Công cụ: sụt áp cáp điện, tải lạnh HVAC, điện mặt trời):
--  * Lưu theo tài khoản, đặt tên được; chỉ chủ bản tính thấy trong danh sách của mình.
--  * Chia sẻ bằng đường dẫn riêng (mã ngẫu nhiên 122 bit): đối tác không đăng nhập vẫn xem, sửa được.
--  * Mỗi lúc một người thao tác: ai giữ khóa mới lưu được, phải thoát thì người khác mới vào sửa.
--    Đóng tab / mất mạng thì khóa tự hết hạn sau 150 giây (trình duyệt giãn hẹn giờ của tab ẩn tới 60 giây).
-- Bảng không mở cho API; mọi thao tác đi qua các hàm bên dưới.

create table if not exists public.calc_docs (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete cascade,
  tool text not null check (tool in ('sut-ap', 'tai-lanh', 'dien-mat-troi')),
  name text not null check (char_length(btrim(name)) between 1 and 120),
  -- '{}' = bản mới, công cụ tự dựng nội dung trống
  data jsonb not null default '{}'::jsonb check (jsonb_typeof(data) = 'object' and octet_length(data::text) <= 1000000),
  version integer not null default 1,
  share_token text unique,
  lock_session text,
  lock_name text not null default '',
  lock_partner boolean not null default false,
  lock_until timestamptz,
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists calc_docs_owner_idx on public.calc_docs (owner_id, updated_at desc);
alter table public.calc_docs enable row level security;
revoke all on public.calc_docs from public, anon, authenticated;

create or replace function private.calc_actor_name()
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce(nullif(e.doc ->> 'name', ''), u.email, '')
  from auth.users u left join public.employees e on e.id = (select private.my_employee_id())
  where u.id = (select auth.uid());
$$;

-- Bản tính người gọi được mở: chủ (theo id) hoặc người có mã chia sẻ còn hiệu lực. Khóa dòng để tuần tự hóa việc giành quyền sửa.
create or replace function private.calc_doc_for(p_id uuid, p_token text)
returns public.calc_docs language plpgsql volatile security definer set search_path = ''
as $$
declare d public.calc_docs;
begin
  if p_token is not null then
    select * into d from public.calc_docs c where c.share_token = p_token for update;
  elsif (select auth.uid()) is not null and (select private.has_access('tools')) then
    select * into d from public.calc_docs c where c.id = p_id and c.owner_id = (select auth.uid()) for update;
  end if;
  return d;
end;
$$;

create or replace function public.calc_doc_list()
returns table (id uuid, tool text, name text, share_token text, busy_name text, updated_by_name text, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select d.id, d.tool, d.name, d.share_token,
    case when d.lock_session is not null and d.lock_until > now() then d.lock_name end,
    d.updated_by_name, d.updated_at
  from public.calc_docs d
  where d.owner_id = (select auth.uid()) and (select private.has_access('tools'))
  order by d.updated_at desc;
$$;

-- p_copy_of: nhân bản một bản tính của mình
create or replace function public.calc_doc_create(p_tool text, p_name text, p_copy_of uuid default null)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare new_id uuid; src public.calc_docs;
begin
  if (select auth.uid()) is null or not (select private.has_access('tools')) then raise exception 'Bạn không có quyền dùng mục Công cụ.'; end if;
  if p_copy_of is not null then
    select * into src from public.calc_docs c where c.id = p_copy_of and c.owner_id = (select auth.uid());
    if src.id is null then raise exception 'Không tìm thấy bản tính cần nhân bản.'; end if;
  end if;
  insert into public.calc_docs (owner_id, tool, name, data, updated_by_name)
  values ((select auth.uid()), coalesce(src.tool, p_tool), btrim(p_name), coalesce(src.data, '{}'::jsonb), coalesce((select private.calc_actor_name()), ''))
  returning calc_docs.id into new_id;
  return new_id;
end;
$$;

create or replace function public.calc_doc_rename(p_id uuid, p_name text)
returns void language plpgsql security definer set search_path = ''
as $$
declare d public.calc_docs := private.calc_doc_for(p_id, null);
begin
  if d.id is null then raise exception 'Không tìm thấy bản tính.'; end if;
  update public.calc_docs c set name = btrim(p_name) where c.id = d.id;
end;
$$;

create or replace function public.calc_doc_delete(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare d public.calc_docs := private.calc_doc_for(p_id, null);
begin
  if d.id is null then raise exception 'Không tìm thấy bản tính.'; end if;
  delete from public.calc_docs c where c.id = d.id;
end;
$$;

-- p_on = true: tạo đường dẫn mới (đường dẫn cũ hết hiệu lực); false: tắt chia sẻ. Cả hai đều đưa đối tác đang sửa ra ngoài.
create or replace function public.calc_doc_share(p_id uuid, p_on boolean)
returns text language plpgsql security definer set search_path = ''
as $$
declare d public.calc_docs := private.calc_doc_for(p_id, null); token text;
begin
  if d.id is null then raise exception 'Không tìm thấy bản tính.'; end if;
  if p_on then token := replace(gen_random_uuid()::text, '-', ''); end if;
  update public.calc_docs c set share_token = token,
    lock_session = case when c.lock_partner then null else c.lock_session end,
    lock_until = case when c.lock_partner then null else c.lock_until end
  where c.id = d.id;
  return token;
end;
$$;

-- Mở, theo dõi và giữ khóa. p_take: xin quyền sửa. Người đang giữ khóa gọi lại thì được gia hạn.
-- Đối tác không thấy tên nhân viên (tên có thể là email).
-- Trả về null khi không được mở (đường dẫn hết hiệu lực, bản tính đã xóa). data chỉ gửi khi khác p_known_version.
create or replace function public.calc_doc_sync(p_id uuid, p_token text, p_session text, p_take boolean default false, p_known_version integer default 0)
returns jsonb language plpgsql security definer set search_path = ''
as $$
declare d public.calc_docs := private.calc_doc_for(p_id, p_token); mine boolean; busy boolean;
begin
  if d.id is null then return null; end if;
  if p_session is null or char_length(p_session) not between 16 and 64 then raise exception 'Phiên làm việc không hợp lệ.'; end if;
  mine := d.lock_session is not distinct from p_session;
  busy := not mine and d.lock_session is not null and d.lock_until > now();
  if mine or (p_take and not busy) then
    mine := true;
    update public.calc_docs c set lock_session = p_session, lock_until = now() + interval '150 seconds', lock_partner = p_token is not null,
      lock_name = case when p_token is not null then 'Đối tác' else coalesce((select private.calc_actor_name()), '') end
    where c.id = d.id;
  end if;
  return jsonb_build_object('tool', d.tool, 'name', d.name, 'version', d.version, 'editing', mine,
    'busyName', case when busy then case when p_token is null or d.lock_partner then d.lock_name else 'Thiên Nhật Minh' end end, 'busyPartner', busy and d.lock_partner,
    'updatedAt', d.updated_at, 'updatedByName', case when p_token is null then d.updated_by_name else '' end,
    'shareToken', case when p_token is null then d.share_token end,
    'data', case when d.version is distinct from p_known_version then d.data end);
end;
$$;

-- Lưu: chỉ người đang giữ khóa. Trả về phiên bản mới, null nếu không còn giữ khóa.
create or replace function public.calc_doc_save(p_id uuid, p_token text, p_session text, p_data jsonb)
returns integer language plpgsql security definer set search_path = ''
as $$
declare d public.calc_docs := private.calc_doc_for(p_id, p_token); next_version integer;
begin
  if d.id is null or p_session is null or d.lock_session is distinct from p_session then return null; end if;
  update public.calc_docs c set data = p_data, version = c.version + 1, updated_at = now(), updated_by_name = c.lock_name,
    lock_until = now() + interval '150 seconds'
  where c.id = d.id returning c.version into next_version;
  return next_version;
end;
$$;

create or replace function public.calc_doc_leave(p_id uuid, p_token text, p_session text)
returns void language plpgsql security definer set search_path = ''
as $$
declare d public.calc_docs := private.calc_doc_for(p_id, p_token);
begin
  update public.calc_docs c set lock_session = null, lock_until = null where c.id = d.id and c.lock_session = p_session;
end;
$$;

revoke all on function private.calc_actor_name(), private.calc_doc_for(uuid, text) from public, anon, authenticated;
revoke all on function public.calc_doc_list(), public.calc_doc_create(text, text, uuid), public.calc_doc_rename(uuid, text), public.calc_doc_delete(uuid),
  public.calc_doc_share(uuid, boolean), public.calc_doc_sync(uuid, text, text, boolean, integer), public.calc_doc_save(uuid, text, text, jsonb),
  public.calc_doc_leave(uuid, text, text) from public, anon, authenticated;
grant execute on function public.calc_doc_list(), public.calc_doc_create(text, text, uuid), public.calc_doc_rename(uuid, text), public.calc_doc_delete(uuid),
  public.calc_doc_share(uuid, boolean) to authenticated;
-- Đối tác không đăng nhập (anon) chỉ dùng được ba hàm này, và phải có mã chia sẻ
grant execute on function public.calc_doc_sync(uuid, text, text, boolean, integer), public.calc_doc_save(uuid, text, text, jsonb),
  public.calc_doc_leave(uuid, text, text) to anon, authenticated;
