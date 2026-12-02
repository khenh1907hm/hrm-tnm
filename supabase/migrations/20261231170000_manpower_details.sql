-- Detail của Manpower Chart: Khu vực → Công việc → Detail (zone, hạng mục, số người từng ngày), mỗi dự án một bộ dùng cho mọi tháng.
-- areaId, taskId trỏ vào manpower_setups.areas (areas thêm tasks [{id, name}]). Xem / sửa như Manpower Chart.
create table public.manpower_details (
  project_id uuid primary key references public.projects (id) on delete cascade,
  items jsonb not null default '[]'::jsonb check (jsonb_typeof(items) = 'array' and jsonb_array_length(items) <= 1500 and pg_column_size(items) < 2000000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.manpower_details is 'items = [{id, areaId, taskId, zone, name, days {"2026-10-05": 3}}].';
create trigger manpower_details_touch before update on public.manpower_details for each row execute function public.touch_updated_at();

alter table public.manpower_details enable row level security;
create policy "manpower_details: đọc" on public.manpower_details for select to authenticated using ((select private.can_view_project(project_id)));
create policy "manpower_details: thêm" on public.manpower_details for insert to authenticated with check ((select private.is_project_lead(project_id)));
create policy "manpower_details: sửa" on public.manpower_details for update to authenticated using ((select private.is_project_lead(project_id))) with check ((select private.is_project_lead(project_id)));
grant select, insert, update on public.manpower_details to authenticated;
