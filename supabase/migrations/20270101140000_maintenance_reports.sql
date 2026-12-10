-- Báo cáo bảo trì M&E (mẫu "SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK" + "PHOTO REPORT"):
-- kỹ sư ra công trình mở trang Công cụ, nhập kết quả theo danh mục kiểm tra, chụp ảnh thẳng vào từng nhóm,
-- xem trước bản in và xuất Word. Danh mục và ảnh lưu dạng JSON trong một dòng (bản thử cho 1–2 dự án).
-- Ai thấy dự án (can_view_project) thì xem / lập / sửa được báo cáo bảo trì của dự án đó.

create table if not exists public.maintenance_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  inspection_no integer not null default 1 check (inspection_no between 1 and 999),
  report_date date not null default ((now() at time zone 'Asia/Ho_Chi_Minh')::date),
  checklist jsonb not null default '{"parts": []}'::jsonb check (jsonb_typeof(checklist) = 'object' and pg_column_size(checklist) <= 400000),
  photo_groups jsonb not null default '[]'::jsonb check (jsonb_typeof(photo_groups) = 'array' and pg_column_size(photo_groups) <= 400000),
  created_by uuid default auth.uid() references auth.users(id) on delete set null,
  created_by_name text not null default '',
  updated_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists maintenance_reports_project_idx on public.maintenance_reports (project_id, report_date desc);
alter table public.maintenance_reports enable row level security;

create or replace function private.can_use_maintenance(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select pid is not null and ((select private.is_admin()) or (select private.is_director()) or (select private.can_view_project(pid)));
$$;
create or replace function private.can_use_maintenance_report(rid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.maintenance_reports r where r.id = rid and (select private.can_use_maintenance(r.project_id)));
$$;
revoke all on function private.can_use_maintenance(uuid), private.can_use_maintenance_report(uuid) from public, anon;
grant execute on function private.can_use_maintenance(uuid), private.can_use_maintenance_report(uuid) to authenticated;

-- Người sửa sau cùng + giờ sửa (để phát hiện hai người cùng sửa)
create or replace function private.maintenance_reports_touch()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare who text;
begin
  select coalesce(nullif(e.doc ->> 'name', ''), u.email, '') into who
  from auth.users u left join public.employees e on e.id::text = (select private.my_employee_id())::text
  where u.id = (select auth.uid());
  new.updated_at := now();
  new.updated_by_name := coalesce(who, '');
  if tg_op = 'INSERT' then new.created_by := (select auth.uid()); new.created_by_name := coalesce(who, ''); end if;
  return new;
end;
$$;
drop trigger if exists maintenance_reports_touch on public.maintenance_reports;
create trigger maintenance_reports_touch before insert or update on public.maintenance_reports for each row execute function private.maintenance_reports_touch();

drop policy if exists "maintenance_reports: đọc" on public.maintenance_reports;
create policy "maintenance_reports: đọc" on public.maintenance_reports for select to authenticated using ((select private.can_use_maintenance(project_id)));
drop policy if exists "maintenance_reports: thêm" on public.maintenance_reports;
create policy "maintenance_reports: thêm" on public.maintenance_reports for insert to authenticated with check ((select private.can_use_maintenance(project_id)));
drop policy if exists "maintenance_reports: sửa" on public.maintenance_reports;
create policy "maintenance_reports: sửa" on public.maintenance_reports for update to authenticated
  using ((select private.can_use_maintenance(project_id))) with check ((select private.can_use_maintenance(project_id)));
drop policy if exists "maintenance_reports: xóa" on public.maintenance_reports;
create policy "maintenance_reports: xóa" on public.maintenance_reports for delete to authenticated
  using (created_by = (select auth.uid()) or (select private.is_admin()));

-- Dự án chọn được khi lập báo cáo (tiêu đề Word lấy tên khách hàng + tên dự án)
create or replace function public.maintenance_report_projects()
returns table (project_id uuid, code text, name text, customer_name text, status text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.code, p.name, coalesce(nullif(btrim(p.customer_name), ''), pt.name, ''), p.status::text
  from public.projects p left join public.partners pt on pt.id = p.customer_id
  where p.status not in ('archived') and (select private.can_use_maintenance(p.id))
  order by (p.status in ('active', 'paused')) desc, p.code;
$$;
revoke all on function public.maintenance_report_projects() from public, anon;
grant execute on function public.maintenance_report_projects() to authenticated;

-- Kho ảnh: <báo cáo>/<người tải>/<tệp>.jpg
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('maintenance-photos', 'maintenance-photos', false, 10485760, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;
drop policy if exists "maintenance-photos: đọc" on storage.objects;
create policy "maintenance-photos: đọc" on storage.objects for select to authenticated
  using (bucket_id = 'maintenance-photos' and (select private.can_use_maintenance_report(((storage.foldername(name))[1])::uuid)));
drop policy if exists "maintenance-photos: thêm" on storage.objects;
create policy "maintenance-photos: thêm" on storage.objects for insert to authenticated
  with check (bucket_id = 'maintenance-photos' and (storage.foldername(name))[2] = (select auth.uid())::text
    and (select private.can_use_maintenance_report(((storage.foldername(name))[1])::uuid)));
drop policy if exists "maintenance-photos: xóa" on storage.objects;
create policy "maintenance-photos: xóa" on storage.objects for delete to authenticated
  using (bucket_id = 'maintenance-photos' and (select private.can_use_maintenance_report(((storage.foldername(name))[1])::uuid)));
