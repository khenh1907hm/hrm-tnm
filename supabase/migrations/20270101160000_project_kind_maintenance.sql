-- Loại dự án: Thi công (mặc định, đủ quy trình) hoặc Bảo trì (chỉ báo cáo bảo trì M&E: không Confirm Contract, không ngân sách).
-- Công cụ / app Bảo trì M&E đưa dự án loại Bảo trì lên đầu danh sách.
alter table public.projects add column if not exists kind text not null default 'construction';
do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'projects_kind_check') then
    alter table public.projects add constraint projects_kind_check check (kind in ('construction', 'maintenance'));
  end if;
end;
$$;

drop function if exists public.maintenance_report_projects();
create or replace function public.maintenance_report_projects()
returns table (project_id uuid, code text, name text, customer_name text, status text, kind text)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.code, p.name, coalesce(nullif(btrim(p.customer_name), ''), pt.name, ''), p.status::text, p.kind
  from public.projects p left join public.partners pt on pt.id = p.customer_id
  where p.status not in ('archived') and (select private.can_use_maintenance(p.id))
  order by (p.kind = 'maintenance') desc, (p.status in ('active', 'paused')) desc, p.code;
$$;
revoke all on function public.maintenance_report_projects() from public, anon;
grant execute on function public.maintenance_report_projects() to authenticated;
