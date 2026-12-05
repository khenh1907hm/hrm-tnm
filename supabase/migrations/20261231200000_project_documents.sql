-- Danh mục bản vẽ / tài liệu dự án, đánh số theo 000 Project Document Name Protocol.xlsx (docs/rules.md DOC-01..04).
--  * project_document_settings: phần đầu số của dự án: Project Name (viết tắt, vd MUFG), Project Code (để trống thì bỏ).
--  * project_documents: mỗi dòng là một bản vẽ / tài liệu (mỗi phiên bản REV một dòng), số đầy đủ lưu ở cột number, không trùng trong dự án.
--  * File ở bucket riêng tư project-documents, đường dẫn <project_id>/<tên ngẫu nhiên>; tải về đặt tên theo số ở ứng dụng.
--  * Xem: người xem được dự án. Thêm, sửa, xóa: PM / chỉ huy trưởng / Admin, và phòng Kỹ thuật.

create or replace function private.can_edit_project_documents(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pid is not null and ((select private.is_project_lead(pid)) or (select private.in_department('technical')));
$$;
revoke all on function private.can_edit_project_documents(uuid) from public, anon;
grant execute on function private.can_edit_project_documents(uuid) to authenticated;

create or replace function public.project_documents_can_edit(p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select private.can_edit_project_documents(p_project));
$$;
revoke all on function public.project_documents_can_edit(uuid) from public, anon;
grant execute on function public.project_documents_can_edit(uuid) to authenticated;

create table public.project_document_settings (
  project_id uuid primary key references public.projects (id) on delete cascade,
  project_name text not null default '' check (project_name ~ '^[A-Z0-9-]{0,12}$'),
  project_code text not null default '' check (project_code ~ '^[A-Z0-9-]{0,12}$'),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.project_document_settings is 'Phần đầu số bản vẽ / tài liệu của dự án: Project Name, Project Code (000 Project Document Name Protocol).';
create trigger project_document_settings_touch before update on public.project_document_settings for each row execute function public.touch_updated_at();

create table public.project_documents (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  category text not null check (category in ('drawing', 'document')),
  project_name text not null check (project_name ~ '^[A-Z0-9-]{1,12}$'),
  project_code text not null default '' check (project_code ~ '^[A-Z0-9-]{0,12}$'),
  originator text not null check (originator ~ '^[A-Z0-9]{2,5}$'),
  doc_type text not null check (doc_type ~ '^[A-Z0-9-]{2,10}$'),
  system text not null check (system ~ '^[A-Z0-9]{2,5}$'),
  system_type text not null default '' check (system_type ~ '^[A-Z0-9]{0,6}$'),
  seq int not null check (seq between 1 and 999),
  revision int not null default 0 check (revision between 0 and 99),
  number text not null check (length(number) between 5 and 80),
  title text not null check (length(btrim(title)) between 2 and 300),
  note text not null default '' check (length(note) <= 2000),
  file_path text,
  file_name text,
  file_size bigint,
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, number)
);
comment on table public.project_documents is 'Danh mục bản vẽ / tài liệu dự án, số theo 000 Project Document Name Protocol (DOC-01).';
create index project_documents_project on public.project_documents (project_id, category, number);
create trigger project_documents_touch before update on public.project_documents for each row execute function public.touch_updated_at();

alter table public.project_document_settings enable row level security;
create policy "project_document_settings: đọc" on public.project_document_settings for select to authenticated using ((select private.can_view_project(project_id)));
create policy "project_document_settings: thêm" on public.project_document_settings for insert to authenticated with check ((select private.can_edit_project_documents(project_id)));
create policy "project_document_settings: sửa" on public.project_document_settings for update to authenticated
  using ((select private.can_edit_project_documents(project_id))) with check ((select private.can_edit_project_documents(project_id)));

alter table public.project_documents enable row level security;
create policy "project_documents: đọc" on public.project_documents for select to authenticated using ((select private.can_view_project(project_id)));
create policy "project_documents: thêm" on public.project_documents for insert to authenticated with check ((select private.can_edit_project_documents(project_id)));
create policy "project_documents: sửa" on public.project_documents for update to authenticated
  using ((select private.can_edit_project_documents(project_id))) with check ((select private.can_edit_project_documents(project_id)));
create policy "project_documents: xóa" on public.project_documents for delete to authenticated using ((select private.can_edit_project_documents(project_id)));

grant select, insert, update on public.project_document_settings to authenticated;
grant select, insert, update, delete on public.project_documents to authenticated;

insert into storage.buckets (id, name, public, file_size_limit)
values ('project-documents', 'project-documents', false, 52428800)
on conflict (id) do nothing;

create policy "project-documents: thêm" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-documents'
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.can_edit_project_documents(p.id))));
create policy "project-documents: đọc" on storage.objects for select to authenticated
  using (bucket_id = 'project-documents'
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.can_view_project(p.id))));
create policy "project-documents: xóa" on storage.objects for delete to authenticated
  using (bucket_id = 'project-documents'
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.can_edit_project_documents(p.id))));
