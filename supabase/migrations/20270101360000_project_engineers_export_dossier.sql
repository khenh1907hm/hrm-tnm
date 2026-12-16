-- Kỹ sư / PM / Chỉ huy trưởng của dự án được ĐỌC hồ sơ, chứng chỉ của người có trên sơ đồ tổ chức dự án đó (để xuất hồ sơ). Không sửa được.
create or replace function private.dossier_people() returns setof text
language sql stable security definer set search_path = ''
as $$
  select distinct p ->> 'employeeId'
  from (select c.doc from public.project_org_charts c where private.is_project_lead(c.project_id)) mine,
       lateral jsonb_array_elements(case when jsonb_typeof(mine.doc -> 'people') = 'array' then mine.doc -> 'people' else '[]'::jsonb end) p
  where coalesce(p ->> 'employeeId', '') <> '';
$$;

create or replace function private.dossier_files() returns setof text
language sql stable security definer set search_path = ''
as $$
  with people as (select id from private.dossier_people() id),
  emp as (select e.doc from public.employees e where e.id in (select id from people)),
  cert as (select c.doc from public.certificates c where c.employee_id in (select id from people))
  select 'employees/' || (doc -> 'photo' ->> 'id') from emp where doc -> 'photo' ->> 'id' is not null
  union all
  select 'employees/' || (f.value ->> 'id') from emp, lateral jsonb_each(case when jsonb_typeof(emp.doc -> 'extraFiles') = 'object' then emp.doc -> 'extraFiles' else '{}'::jsonb end) f where f.value ->> 'id' is not null
  union all
  select 'certificates/' || (doc -> 'document' ->> 'id') from cert where doc -> 'document' ->> 'id' is not null
  union all
  select 'certificates/' || (s -> 'file' ->> 'id') from cert, lateral jsonb_array_elements(case when jsonb_typeof(cert.doc -> 'supplementaryFiles') = 'array' then cert.doc -> 'supplementaryFiles' else '[]'::jsonb end) s where s -> 'file' ->> 'id' is not null;
$$;

revoke all on function private.dossier_people(), private.dossier_files() from public, anon;
grant execute on function private.dossier_people(), private.dossier_files() to authenticated;

create policy "employees: đọc để xuất hồ sơ dự án" on public.employees for select to authenticated
  using (id in (select private.dossier_people()));
create policy "certificates: đọc để xuất hồ sơ dự án" on public.certificates for select to authenticated
  using (employee_id in (select private.dossier_people()));
create policy "certificate_types: đọc để xuất hồ sơ dự án" on public.certificate_types for select to authenticated
  using (exists (select 1 from private.dossier_people()));
create policy "report_templates: đọc để xuất hồ sơ dự án" on public.report_templates for select to authenticated
  using (exists (select 1 from private.dossier_people()));
create policy "partners: đọc để xuất hồ sơ dự án" on public.partners for select to authenticated
  using (exists (select 1 from private.dossier_people()));
create policy "hr-files: đọc để xuất hồ sơ dự án" on storage.objects for select to authenticated
  using (bucket_id = 'hr-files' and (
    name in (select private.dossier_files())
    or ((storage.foldername(name))[1] = 'templates' and exists (select 1 from private.dossier_people()))));
