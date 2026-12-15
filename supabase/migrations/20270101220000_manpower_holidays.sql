-- Manpower Chart: ngày nghỉ trong tháng (từ ngày, đến ngày, ghi chú).
alter table public.manpower_charts add column if not exists holidays jsonb not null default '[]'::jsonb;
