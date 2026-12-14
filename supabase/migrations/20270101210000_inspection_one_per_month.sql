-- Báo cáo công trình: mỗi dự án mỗi tháng chỉ một phiếu (thêm / sửa trong phiếu đó).
create unique index if not exists site_inspections_project_month_key
  on public.site_inspections (project_id, (extract(year from check_date)), (extract(month from check_date)));
