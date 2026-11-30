-- Giờ công đã làm trước khi đưa dự án lên hệ thống (cả dự án, gồm kỹ sư), nhập theo GIỜ thay cho số công (người × ngày).
-- Giờ công lũy kế ở báo cáo ngày / tuần / tháng = số giờ này + (hiện diện × giờ chuẩn) các báo cáo sau ngày opening_as_of.
alter table public.projects add column if not exists opening_hours numeric(12, 2) not null default 0 check (opening_hours >= 0);
comment on column public.projects.opening_hours is 'Giờ công đã làm trước khi dùng hệ thống (cả dự án), tính đến hết ngày opening_as_of.';
-- Dự án đã nhập số công: quy ra giờ theo giờ chuẩn mỗi ngày
update public.projects set opening_hours = round(opening_workdays * std_hours, 2)
where opening_hours = 0 and coalesce(opening_workdays, 0) > 0;
