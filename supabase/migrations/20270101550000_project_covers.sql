-- Kho cover file của dự án. Import cover lên dự án có sẵn là thêm một bản mới, bản mới nhất là bản hiện hành; bản cũ giữ để xem lại.
--  * project_covers: mỗi dòng một bản cover (tệp ở bucket project-files, đường dẫn <id dự án>/cover-<thời điểm>-<tên>) và thông tin đọc được.
--    Không sửa, không xóa từ app: đó là hồ sơ của dự án.
--  * contract_attachments.cover_id: mỗi Confirm Contract gắn nhiều nhất MỘT cover (chỉ mục duy nhất), trỏ thẳng vào tệp trong kho, không chép thêm bản.
--  * Confirm Contract nháp / bị trả về luôn theo cover mới nhất; đang ký, đã duyệt, đã thay thì giữ cover lúc gửi ký.
-- Tệp đính kèm có từ trước không bị đụng tới (cover_id để trống).

create table if not exists public.project_covers (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  path text not null unique,
  file_name text not null,
  size_bytes bigint not null default 0,
  info jsonb not null default '{}'::jsonb,
  uploaded_by uuid default auth.uid(),
  uploaded_by_name text not null default '',
  created_at timestamptz not null default now(),
  constraint project_covers_path_in_project check (path like project_id::text || '/cover-%')
);
create index if not exists project_covers_project_idx on public.project_covers (project_id, created_at desc);
alter table public.project_covers enable row level security;

create or replace function private.can_view_project_cover(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select pid is not null and ((select private.can_see_budget(pid)) or (select private.can_prepare_contract(pid))); $$;
revoke all on function private.can_view_project_cover(uuid) from public, anon;
grant execute on function private.can_view_project_cover(uuid) to authenticated;

revoke all on table public.project_covers from anon, authenticated;
grant select, insert on table public.project_covers to authenticated;
drop policy if exists "project_covers: đọc" on public.project_covers;
create policy "project_covers: đọc" on public.project_covers for select to authenticated using ((select private.can_view_project_cover(project_id)));
drop policy if exists "project_covers: thêm" on public.project_covers;
create policy "project_covers: thêm" on public.project_covers for insert to authenticated
  with check ((select private.can_prepare_contract(project_id)) and uploaded_by = (select auth.uid()));

-- Giờ lưu do máy chủ đặt: bản hiện hành tính theo giờ này
create or replace function private.project_cover_stamp()
returns trigger language plpgsql set search_path = ''
as $$ begin new.created_at := clock_timestamp(); return new; end; $$;
drop trigger if exists project_cover_stamp on public.project_covers;
create trigger project_cover_stamp before insert on public.project_covers for each row execute function private.project_cover_stamp();

-- Kho tệp: đọc theo quyền xem ngân sách / lập Confirm Contract, thêm theo quyền lập; không có quyền xóa
drop policy if exists "project-files: đọc cover" on storage.objects;
create policy "project-files: đọc cover" on storage.objects for select to authenticated
  using (bucket_id = 'project-files' and split_part(name, '/', 2) like 'cover-%' and (select private.can_view_project_cover(private.purchase_file_order(name))));
drop policy if exists "project-files: thêm cover" on storage.objects;
create policy "project-files: thêm cover" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files' and split_part(name, '/', 2) like 'cover-%' and (select private.can_prepare_contract(private.purchase_file_order(name))));

alter table public.contract_attachments add column if not exists cover_id uuid references public.project_covers (id) on delete cascade;
create unique index if not exists contract_attachments_one_cover on public.contract_attachments (contract_id) where cover_id is not null;

-- Gắn cover hiện hành vào một Confirm Contract còn sửa được (thay cover cũ, không cộng thêm)
create or replace function private.sync_contract_cover(p_contract uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  c public.project_contracts;
  v public.project_covers;
begin
  select * into c from public.project_contracts where id = p_contract;
  if c.id is null or c.status not in ('draft', 'rejected') then return; end if;
  select * into v from public.project_covers where project_id = c.project_id order by created_at desc limit 1;
  if v.id is null or exists (select 1 from public.contract_attachments where contract_id = c.id and cover_id = v.id) then return; end if;
  delete from public.contract_attachments where contract_id = c.id and cover_id is not null;
  insert into public.contract_attachments (contract_id, kind, path, file_name, size_bytes, uploaded_by, uploaded_by_name, cover_id)
  values (c.id, 'signedQuoteOrPo', v.path, v.file_name, v.size_bytes, v.uploaded_by, v.uploaded_by_name, v.id);
end;
$$;
revoke all on function private.sync_contract_cover(uuid) from public, anon, authenticated;

create or replace function private.project_cover_added()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  perform private.sync_contract_cover(c.id) from public.project_contracts c where c.project_id = new.project_id and c.status in ('draft', 'rejected');
  return null;
end;
$$;
drop trigger if exists project_cover_added on public.project_covers;
create trigger project_cover_added after insert on public.project_covers for each row execute function private.project_cover_added();

-- Lập lần mới, hoặc bị trả về để sửa: tự gắn cover hiện hành
create or replace function private.contract_cover_follow()
returns trigger language plpgsql security definer set search_path = ''
as $$ begin perform private.sync_contract_cover(new.id); return null; end; $$;
drop trigger if exists contract_cover_new on public.project_contracts;
create trigger contract_cover_new after insert on public.project_contracts for each row execute function private.contract_cover_follow();
drop trigger if exists contract_cover_rejected on public.project_contracts;
create trigger contract_cover_rejected after update of status on public.project_contracts
  for each row when (new.status = 'rejected' and old.status is distinct from 'rejected') execute function private.contract_cover_follow();
revoke all on function private.project_cover_stamp(), private.project_cover_added(), private.contract_cover_follow() from public, anon, authenticated;
