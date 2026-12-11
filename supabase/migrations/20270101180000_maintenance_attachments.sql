-- Tài liệu đính kèm báo cáo bảo trì: bản scan báo cáo đã ký, biên bản đo điện áp… (PDF hoặc ảnh).
-- Web gom báo cáo + các tài liệu này thành một bộ PDF. Tệp nằm trong kho maintenance-photos: <báo cáo>/<người tải>/att-…
-- Ai dùng được báo cáo thì xem / thêm; xóa: người tải lên hoặc PM của dự án (và Admin).

update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'], file_size_limit = 26214400
where id = 'maintenance-photos';

create table if not exists public.maintenance_attachments (
  id uuid primary key default gen_random_uuid(),
  report_id uuid not null references public.maintenance_reports(id) on delete cascade,
  path text not null check (length(path) between 3 and 400),
  name text not null default '' check (length(name) <= 300),
  mime text not null default '' check (mime in ('application/pdf', 'image/jpeg', 'image/png', 'image/webp')),
  size_bytes integer not null default 0 check (size_bytes >= 0),
  sort integer not null default 0,
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists maintenance_attachments_report_idx on public.maintenance_attachments (report_id, sort, created_at);
alter table public.maintenance_attachments enable row level security;

create or replace function private.maintenance_attachments_stamp()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  new.created_by := (select auth.uid());
  select coalesce(nullif(e.doc ->> 'name', ''), u.email, '') into new.created_by_name
  from auth.users u left join public.employees e on e.id::text = (select private.my_employee_id())::text
  where u.id = (select auth.uid());
  new.created_by_name := coalesce(new.created_by_name, '');
  new.created_at := now();
  -- Tệp phải nằm trong thư mục của chính báo cáo này
  if split_part(new.path, '/', 1) <> new.report_id::text then raise exception 'Đường dẫn tệp không thuộc báo cáo này.'; end if;
  return new;
end;
$$;
drop trigger if exists maintenance_attachments_stamp on public.maintenance_attachments;
create trigger maintenance_attachments_stamp before insert on public.maintenance_attachments for each row execute function private.maintenance_attachments_stamp();

drop policy if exists "maintenance_attachments: đọc" on public.maintenance_attachments;
create policy "maintenance_attachments: đọc" on public.maintenance_attachments for select to authenticated
  using ((select private.can_use_maintenance_report(report_id)));
drop policy if exists "maintenance_attachments: thêm" on public.maintenance_attachments;
create policy "maintenance_attachments: thêm" on public.maintenance_attachments for insert to authenticated
  with check ((select private.can_use_maintenance_report(report_id)));
drop policy if exists "maintenance_attachments: xóa" on public.maintenance_attachments;
create policy "maintenance_attachments: xóa" on public.maintenance_attachments for delete to authenticated
  using (created_by = (select auth.uid()) or exists (
    select 1 from public.maintenance_reports r where r.id = report_id and (select private.is_project_pm(r.project_id))
  ));
