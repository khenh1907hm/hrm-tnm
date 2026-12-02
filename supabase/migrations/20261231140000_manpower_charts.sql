-- Manpower Chart hằng tháng của dự án (Báo cáo hằng tháng → Manpower Chart).
--  * manpower_setups: phần dùng lại mỗi tháng: tiêu đề (Main Contractor, Project Title, Work Item, Subcontractor) và danh sách khu vực (tên, số người mặc định).
--  * manpower_charts: mỗi dự án mỗi tháng một bảng: khu vực, số người từng ngày, công việc và khoảng ngày làm.
--  * Xem: người xem được dự án. Lập, sửa, xóa: PM / người phụ trách, chỉ huy trưởng, Admin.

create table public.manpower_setups (
  project_id uuid primary key references public.projects (id) on delete cascade,
  main_contractor text not null default '' check (length(main_contractor) <= 200),
  project_title text not null default '' check (length(project_title) <= 200),
  work_item text not null default '' check (length(work_item) <= 200),
  subcontractor text not null default '' check (length(subcontractor) <= 200),
  areas jsonb not null default '[]'::jsonb check (jsonb_typeof(areas) = 'array' and pg_column_size(areas) < 100000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.manpower_setups is 'Thiết lập Manpower Chart của dự án: tiêu đề và khu vực dùng lại mỗi tháng, areas = [{id, name, count}].';
create trigger manpower_setups_touch before update on public.manpower_setups for each row execute function public.touch_updated_at();

create table public.manpower_charts (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  issued_on date,
  rev text not null default '' check (length(rev) <= 20),
  areas jsonb not null default '[]'::jsonb check (jsonb_typeof(areas) = 'array' and pg_column_size(areas) < 500000),
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, month)
);
comment on table public.manpower_charts is 'Manpower Chart theo tháng: areas = [{id, name, count, days {"5": 3}, tasks [{id, name, from, to}]}] (from, to là ngày trong tháng).';
create trigger manpower_charts_touch before update on public.manpower_charts for each row execute function public.touch_updated_at();

-- Người được lập / sửa: PM (người phụ trách), chỉ huy trưởng của dự án, Admin (is_project_lead đã gồm Admin).
create or replace function public.manpower_can_edit(p_project uuid)
returns boolean
language sql stable security definer set search_path = ''
as $$
  select (select private.is_project_lead(p_project));
$$;
revoke all on function public.manpower_can_edit(uuid) from public, anon;
grant execute on function public.manpower_can_edit(uuid) to authenticated;

alter table public.manpower_setups enable row level security;
create policy "manpower_setups: đọc" on public.manpower_setups for select to authenticated using ((select private.can_view_project(project_id)));
create policy "manpower_setups: thêm" on public.manpower_setups for insert to authenticated with check ((select private.is_project_lead(project_id)));
create policy "manpower_setups: sửa" on public.manpower_setups for update to authenticated using ((select private.is_project_lead(project_id))) with check ((select private.is_project_lead(project_id)));

alter table public.manpower_charts enable row level security;
create policy "manpower_charts: đọc" on public.manpower_charts for select to authenticated using ((select private.can_view_project(project_id)));
create policy "manpower_charts: thêm" on public.manpower_charts for insert to authenticated with check ((select private.is_project_lead(project_id)));
create policy "manpower_charts: sửa" on public.manpower_charts for update to authenticated using ((select private.is_project_lead(project_id))) with check ((select private.is_project_lead(project_id)));
create policy "manpower_charts: xóa" on public.manpower_charts for delete to authenticated using ((select private.is_project_lead(project_id)));

grant select, insert, update on public.manpower_setups to authenticated;
grant select, insert, update, delete on public.manpower_charts to authenticated;
