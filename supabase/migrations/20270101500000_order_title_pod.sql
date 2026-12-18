-- Đơn hàng dự án đặt tên POD-<mã dự án>-<mã vật tư>-<lần đặt>. Đơn lập từ phiếu vật tư đang mang tên "YCVT-… · tên hàng":
-- đổi ngay khi tạo, hoặc khi đơn được lưu kèm mã vật tư. Tên người dùng tự gõ thì giữ nguyên.
create or replace function private.purchase_order_pod_title()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  project_code text;
  n int;
begin
  if new.kind <> 'project' or new.project_id is null or nullif(btrim(new.budget_code), '') is null or new.title !~ '^YCVT-' then
    return new;
  end if;
  select btrim(p.code) into project_code from public.projects p where p.id = new.project_id;
  select count(*) + 1 into n from public.purchase_orders o
  where o.project_id = new.project_id and o.budget_code = new.budget_code and o.id <> new.id;
  loop
    new.title := 'POD-' || project_code || '-' || btrim(new.budget_code) || '-' || case when n < 10 then '0' || n else n::text end;
    exit when not exists (select 1 from public.purchase_orders o where o.title = new.title and o.id <> new.id);
    n := n + 1;
  end loop;
  return new;
end;
$$;
revoke all on function private.purchase_order_pod_title() from public, anon, authenticated;
drop trigger if exists purchase_order_pod_title on public.purchase_orders;
create trigger purchase_order_pod_title before insert or update of title, budget_code on public.purchase_orders
  for each row execute function private.purchase_order_pod_title();
