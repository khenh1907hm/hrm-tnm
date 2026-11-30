-- Nơi giao hàng của PO lập từ YCVT: Văn phòng in đúng "75 Nguyễn Cửu Đàm, phường Tân Sơn Nhì";
-- Dự án in địa chỉ công trình (ô mới projects.address, bắt buộc khi tạo dự án) thay cho projects.site
-- (site đã thành link Google Maps của điểm ghim chấm công GPS nên trước đây PO ra link tọa độ).

alter table public.projects add column if not exists address text not null default '';
comment on column public.projects.address is 'Địa chỉ công trình: in làm nơi giao hàng của đơn mua cho dự án.';
-- Dự án cũ: địa điểm gõ tay (không phải link bản đồ) dùng làm địa chỉ công trình
update public.projects set address = btrim(site)
where address = '' and coalesce(btrim(site), '') <> '' and site !~* '^https?://';

create or replace function private.delivery_address_for(p_project uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case when p_project is null then '75 Nguyễn Cửu Đàm, phường Tân Sơn Nhì'
    else coalesce((select nullif(btrim(p.address), '') from public.projects p where p.id = p_project), '') end;
$$;
revoke all on function private.delivery_address_for(uuid) from public, anon;

create or replace function private.material_make_order(p_request uuid, p_code text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.material_requests;
  office boolean;
  n int;
  first_name text;
  needed date;
  new_order uuid;
begin
  select * into r from public.material_requests where id = p_request;
  office := r.project_id is null;
  select count(*), (array_agg(i.name order by i.sort))[1], min(i.needed_on) into n, first_name, needed
  from public.material_request_items i
  where i.request_id = p_request and (office or i.budget_code is not distinct from p_code);
  if n = 0 then raise exception 'MR_GROUP_EMPTY'; end if;
  if exists (select 1 from public.purchase_orders o where o.material_request_id = p_request and o.status <> 'cancelled' and (office or o.budget_code is not distinct from p_code)) then
    raise exception 'MR_GROUP_HAS_ORDER';
  end if;
  insert into public.purchase_orders (code, kind, project_id, budget_code, title, needed_by, delivery_address, note, status, material_request_id)
  values ('tam', case when office then 'office' else 'project' end, r.project_id, case when office then null else p_code end,
    left(r.number || ' · ' || case when n = 1 then first_name else first_name || ' và ' || (n - 1) || ' mục khác' end, 200),
    needed, private.delivery_address_for(r.project_id),
    'Theo phiếu ' || r.number, 'draft', p_request)
  returning id into new_order;
  insert into public.purchase_items (order_id, sort, name, spec, unit, quantity, unit_price)
  select new_order, i.sort, i.name, btrim(concat_ws(' · ', nullif(i.spec, ''), nullif(i.maker, ''))), i.unit, i.quantity, 0
  from public.material_request_items i
  where i.request_id = p_request and (office or i.budget_code is not distinct from p_code);
  perform private.purchase_log(new_order, 'create', 'Lập PO nháp từ ' || r.number || coalesce(' · hạng mục ' || p_code, ''));
  return new_order;
end;
$$;
revoke all on function private.material_make_order(uuid, text) from public, anon;

create or replace function public.material_quote_to_orders(p_request uuid, p_quote uuid)
returns uuid[]
language plpgsql
security definer
set search_path = ''
as $$
declare
  r public.material_requests;
  q public.material_quotes;
  office boolean;
  code text;
  codes int;
  n int;
  first_name text;
  needed date;
  target uuid;
begin
  select * into r from public.material_requests where id = p_request for update;
  if not found then raise exception 'MR_NOT_FOUND'; end if;
  if r.status not in ('approved', 'ordered') then raise exception 'MR_NOT_APPROVED'; end if;
  if not (select private.can_quote(r.project_id)) then raise exception 'FORBIDDEN'; end if;
  office := r.project_id is null;
  select * into q from public.material_quotes where id = p_quote and request_id = p_request for update;
  if not found then raise exception 'MR_QUOTE_NOT_FOUND'; end if;
  if q.selected then raise exception 'MR_QUOTE_USED'; end if;
  code := case when office then null else q.budget_code end;

  -- Báo giá cũ chưa gắn hạng mục: lấy hạng mục của các dòng có giá, phải đúng một hạng mục
  if not office and code is null then
    select count(distinct i.budget_code), min(i.budget_code) into codes, code
    from public.material_request_items i
    where i.request_id = p_request and coalesce((q.prices ->> i.id::text)::numeric, 0) > 0;
    if codes > 1 then raise exception 'MR_QUOTE_MULTI_GROUP'; end if;
  end if;

  select count(*), (array_agg(i.name order by i.sort))[1], min(i.needed_on) into n, first_name, needed
  from public.material_request_items i
  where i.request_id = p_request and coalesce((q.prices ->> i.id::text)::numeric, 0) > 0
    and (office or q.budget_code is null or i.budget_code is not distinct from code);
  if n = 0 then raise exception 'MR_QUOTE_EMPTY'; end if;

  insert into public.purchase_orders (code, kind, project_id, budget_code, title, needed_by, delivery_address, supplier, supplier_contact, note, status, material_request_id)
  values ('tam', case when office then 'office' else 'project' end, r.project_id, code,
    left(r.number || ' · ' || case when n = 1 then first_name else first_name || ' và ' || (n - 1) || ' mục khác' end, 200),
    needed, private.delivery_address_for(r.project_id),
    q.supplier, q.supplier_contact,
    btrim(concat_ws(' · ', 'Theo phiếu ' || r.number, nullif('báo giá ' || q.quote_ref, 'báo giá '), nullif('ĐK thanh toán: ' || q.payment_terms, 'ĐK thanh toán: '))),
    'draft', p_request)
  returning id into target;
  insert into public.purchase_items (order_id, sort, name, spec, unit, quantity, unit_price)
  select target, i.sort, i.name, btrim(concat_ws(' · ', nullif(i.spec, ''), nullif(i.maker, ''))), i.unit, i.quantity, (q.prices ->> i.id::text)::numeric
  from public.material_request_items i
  where i.request_id = p_request and coalesce((q.prices ->> i.id::text)::numeric, 0) > 0
    and (office or q.budget_code is null or i.budget_code is not distinct from code);
  update public.purchase_orders set total_estimate = (select coalesce(sum(round(quantity * unit_price)), 0)::bigint from public.purchase_items where order_id = target) where id = target;
  perform private.purchase_log(target, 'create', 'Lập từ ' || r.number || ' · báo giá ' || q.supplier);
  update public.material_quotes set selected = true where id = p_quote;
  update public.material_requests set status = 'ordered' where id = p_request;
  return array[target];
end;
$$;
