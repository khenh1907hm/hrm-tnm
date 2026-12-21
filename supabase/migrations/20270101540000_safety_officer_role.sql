-- Vai trò thành viên dự án "safety" (An toàn dự án / HSE): người trực tiếp lập các báo cáo của dự án.
--  * Được lập / gửi báo cáo ngày, lập Manpower và báo cáo tháng (kể cả ảnh), lập biên bản kiểm tra công trường.
--  * Không thấy tiền, không duyệt chấm công, không xếp thành viên, không làm kho (giữ như cũ, theo is_project_lead / can_site_store).

alter table public.project_members drop constraint if exists project_members_role_check;
alter table public.project_members add constraint project_members_role_check
  check (role in ('pm', 'commander', 'supervisor', 'engineer', 'leader', 'worker', 'member', 'storekeeper', 'safety'));

-- Người lập báo cáo của dự án: PM, CHT, kỹ sư (is_project_lead, đã gồm Admin) hoặc An toàn dự án.
create or replace function private.can_project_report(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_project_lead(pid)) or 'safety' = any (private.project_roles(pid)); $$;
revoke all on function private.can_project_report(uuid) from public, anon;
grant execute on function private.can_project_report(uuid) to authenticated;

-- Báo cáo ngày
create or replace function public.daily_report_can_send(p_project uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.can_project_report(p_project)) or (select private.can_manage_projects()); $$;

-- Manpower + báo cáo tháng (nút sửa trên web dùng hàm này)
create or replace function public.manpower_can_edit(p_project uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.can_project_report(p_project)); $$;

drop policy if exists "manpower_setups: thêm" on public.manpower_setups;
drop policy if exists "manpower_setups: sửa" on public.manpower_setups;
create policy "manpower_setups: thêm" on public.manpower_setups for insert to authenticated with check ((select private.can_project_report(project_id)));
create policy "manpower_setups: sửa" on public.manpower_setups for update to authenticated using ((select private.can_project_report(project_id))) with check ((select private.can_project_report(project_id)));

drop policy if exists "manpower_charts: thêm" on public.manpower_charts;
drop policy if exists "manpower_charts: sửa" on public.manpower_charts;
drop policy if exists "manpower_charts: xóa" on public.manpower_charts;
create policy "manpower_charts: thêm" on public.manpower_charts for insert to authenticated with check ((select private.can_project_report(project_id)));
create policy "manpower_charts: sửa" on public.manpower_charts for update to authenticated using ((select private.can_project_report(project_id))) with check ((select private.can_project_report(project_id)));
create policy "manpower_charts: xóa" on public.manpower_charts for delete to authenticated using ((select private.can_project_report(project_id)));

drop policy if exists "manpower_details: thêm" on public.manpower_details;
drop policy if exists "manpower_details: sửa" on public.manpower_details;
create policy "manpower_details: thêm" on public.manpower_details for insert to authenticated with check ((select private.can_project_report(project_id)));
create policy "manpower_details: sửa" on public.manpower_details for update to authenticated using ((select private.can_project_report(project_id))) with check ((select private.can_project_report(project_id)));

drop policy if exists "monthly_report_profiles: thêm" on public.monthly_report_profiles;
drop policy if exists "monthly_report_profiles: sửa" on public.monthly_report_profiles;
create policy "monthly_report_profiles: thêm" on public.monthly_report_profiles for insert to authenticated with check ((select private.can_project_report(project_id)));
create policy "monthly_report_profiles: sửa" on public.monthly_report_profiles for update to authenticated using ((select private.can_project_report(project_id))) with check ((select private.can_project_report(project_id)));

drop policy if exists "monthly_reports: thêm" on public.monthly_reports;
drop policy if exists "monthly_reports: sửa" on public.monthly_reports;
drop policy if exists "monthly_reports: xóa" on public.monthly_reports;
create policy "monthly_reports: thêm" on public.monthly_reports for insert to authenticated with check ((select private.can_project_report(project_id)));
create policy "monthly_reports: sửa" on public.monthly_reports for update to authenticated using ((select private.can_project_report(project_id))) with check ((select private.can_project_report(project_id)));
create policy "monthly_reports: xóa" on public.monthly_reports for delete to authenticated using ((select private.can_project_report(project_id)));

drop policy if exists "monthly-report-photos: thêm" on storage.objects;
drop policy if exists "monthly-report-photos: xóa" on storage.objects;
create policy "monthly-report-photos: thêm" on storage.objects for insert to authenticated
  with check (bucket_id = 'monthly-report-photos' and (storage.foldername(objects.name))[2] = (select auth.uid())::text
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.can_project_report(p.id))));
create policy "monthly-report-photos: xóa" on storage.objects for delete to authenticated
  using (bucket_id = 'monthly-report-photos'
    and exists (select 1 from public.projects p where p.id::text = (storage.foldername(objects.name))[1] and (select private.can_project_report(p.id))));

-- Biên bản kiểm tra công trường
create or replace function private.can_create_inspection(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.is_site_inspector()) or (select private.is_project_pm(pid)) or (select private.in_department('technical'))
  or (select private.is_project_engineer(pid)) or 'safety' = any (private.project_roles(pid)); $$;

create or replace function public.site_inspection_can_create()
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.is_site_inspector())
    or exists (select 1 from public.projects p where p.status in ('active', 'paused')
      and ((select private.is_project_pm(p.id)) or (select private.is_project_engineer(p.id)) or 'safety' = any (private.project_roles(p.id))));
$$;
