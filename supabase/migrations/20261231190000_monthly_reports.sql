-- Báo cáo họp tháng (Báo cáo hằng tháng → Báo cáo tháng, gộp PowerPoint).
--  * monthly_report_profiles: phần khai một lần của dự án: tiêu đề bìa, phạm vi công việc, ảnh mặt bằng, thời gian công trình, tên viết tắt nhà thầu chính.
--  * monthly_reports: mỗi dự án mỗi tháng một bản: xe nâng / giàn giáo theo ngày, tỷ lệ thiết bị dùng pin, huấn luyện,
--    tiến độ tháng trước, kế hoạch tháng này, IWP, các đoạn ghi chú. Sơ đồ tổ chức, Manpower Chart, Báo cáo thiết bị,
--    Báo cáo công trình lấy từ các mục sẵn có khi xuất file.
--  * Ảnh ở bucket riêng tư monthly-report-photos, đường dẫn <project_id>/<auth uid>/<tên>.jpg.
--  * Xem: người xem được dự án. Lập, sửa: PM / người phụ trách, chỉ huy trưởng, Admin.

create table public.monthly_report_profiles (
  project_id uuid primary key references public.projects (id) on delete cascade,
  doc jsonb not null default '{}'::jsonb check (jsonb_typeof(doc) = 'object' and pg_column_size(doc) < 100000),
  updated_by uuid default auth.uid(),
  updated_at timestamptz not null default now()
);
comment on table public.monthly_report_profiles is 'Báo cáo họp tháng: phần khai một lần của dự án (doc: coverTitle, coverSubtitle, scope[], sitePlan, period, clientShort).';
create trigger monthly_report_profiles_touch before update on public.monthly_report_profiles for each row execute function public.touch_updated_at();

create table public.monthly_reports (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  month text not null check (month ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  doc jsonb not null default '{}'::jsonb check (jsonb_typeof(doc) = 'object' and pg_column_size(doc) < 500000),
  created_by uuid default auth.uid(),
  updated_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, month)
);
comment on table public.monthly_reports is 'Báo cáo họp tháng theo tháng (doc: equipment, battery, trainings, progress, plan, iwp, notes).';
create trigger monthly_reports_touch before update on public.monthly_reports for each row execute function public.touch_updated_at();

alter table public.monthly_report_profiles enable row level security;
create policy "monthly_report_profiles: đọc" on public.monthly_report_profiles for select to authenticated using ((select private.can_view_project(project_id)));
create policy "monthly_report_profiles: thêm" on public.monthly_report_profiles for insert to authenticated with check ((select private.is_project_lead(project_id)));
create policy "monthly_report_profiles: sửa" on public.monthly_report_profiles for update to authenticated using ((select private.is_project_lead(project_id))) with check ((select private.is_project_lead(project_id)));

alter table public.monthly_reports enable row level security;
create policy "monthly_reports: đọc" on public.monthly_reports for select to authenticated using ((select private.can_view_project(project_id)));
create policy "monthly_reports: thêm" on public.monthly_reports for insert to authenticated with check ((select private.is_project_lead(project_id)));
create policy "monthly_reports: sửa" on public.monthly_reports for update to authenticated using ((select private.is_project_lead(project_id))) with check ((select private.is_project_lead(project_id)));
create policy "monthly_reports: xóa" on public.monthly_reports for delete to authenticated using ((select private.is_project_lead(project_id)));

grant select, insert, update on public.monthly_report_profiles to authenticated;
grant select, insert, update, delete on public.monthly_reports to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('monthly-report-photos', 'monthly-report-photos', false, 2097152, array['image/jpeg', 'image/png'])
on conflict (id) do nothing;

create policy "monthly-report-photos: thêm" on storage.objects for insert to authenticated
  with check (bucket_id = 'monthly-report-photos' and (storage.foldername(objects.name))[2] = (select auth.uid())::text
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.is_project_lead(p.id))));
create policy "monthly-report-photos: đọc" on storage.objects for select to authenticated
  using (bucket_id = 'monthly-report-photos'
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.can_view_project(p.id))));
create policy "monthly-report-photos: xóa" on storage.objects for delete to authenticated
  using (bucket_id = 'monthly-report-photos'
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.is_project_lead(p.id))));
