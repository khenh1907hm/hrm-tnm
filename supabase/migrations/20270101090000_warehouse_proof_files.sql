-- Kho: mỗi bước nhận hàng, nhập kho, thu chứng từ phải có ít nhất một tệp bằng chứng đính kèm (ảnh chụp, PDF, bản scan).
--  * Nhận hàng, kiểm đếm  → tệp loại "delivery" (biên bản giao nhận, ảnh hàng nhận)      PO_RECEIVE_PROOF_REQUIRED
--  * Nhập kho             → tệp loại "stock"    (phiếu nhập kho, ảnh hàng trong kho)      PO_STOCK_PROOF_REQUIRED
--  * Đã thu đủ chứng từ   → tệp loại "docs"     (hóa đơn GTGT, chứng từ giao hàng)        PO_DOCS_PROOF_REQUIRED
-- App điện thoại của Kho bỏ "Checklist dụng cụ" (không phải việc của Kho). Cấu hình Admin đã lưu riêng cho Kho thì cũng bỏ mục này.

create or replace function private.purchase_has_file(p_order uuid, p_kind text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.purchase_attachments a where a.order_id = p_order and a.kind = p_kind);
$$;
revoke all on function private.purchase_has_file(uuid, text) from public, anon, authenticated;

create or replace function public.purchase_receive_record(p_order uuid, p_items jsonb, p_note text, p_record_no text, p_signed_both boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare o public.purchase_orders;
begin
  select * into o from public.purchase_orders where id = p_order;
  if not found or not (select private.can_view_purchase(p_order)) then raise exception 'PO_NOT_FOUND'; end if;
  if o.uses_chain and (char_length(btrim(coalesce(p_record_no, ''))) < 1 or not coalesce(p_signed_both, false)) then raise exception 'PO_RECEIPT_RECORD_REQUIRED'; end if;
  if not private.purchase_has_file(p_order, 'delivery') then raise exception 'PO_RECEIVE_PROOF_REQUIRED'; end if;
  perform public.purchase_receive(p_order, p_items,
    concat_ws(' · ', case when btrim(coalesce(p_record_no, '')) <> '' then 'Biên bản giao nhận ' || btrim(p_record_no) || case when p_signed_both then ' (hai bên đã ký)' else '' end end, nullif(btrim(coalesce(p_note, '')), '')));
  if btrim(coalesce(p_record_no, '')) <> '' then
    perform set_config('tnm.purchase_rpc', 'on', true);
    update public.purchase_orders set receipt_record_no = btrim(p_record_no) where id = p_order;
  end if;
end;
$$;

create or replace function public.purchase_stock_in(p_order uuid, p_receipt_no text, p_location text, p_note text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.purchase_orders := private.purchase_lock(p_order);
  no text;
begin
  if not (select private.can_do_stage('stocked', p_order)) then raise exception 'FORBIDDEN'; end if;
  if o.status <> 'received' or o.stocked_at is not null then raise exception 'PO_BAD_STATUS'; end if;
  if not private.purchase_has_file(p_order, 'stock') then raise exception 'PO_STOCK_PROOF_REQUIRED'; end if;
  no := coalesce(nullif(btrim(coalesce(p_receipt_no, '')), ''), 'PNK-' || o.code);
  update public.purchase_orders set stocked_at = now(), stock_receipt_no = no, stock_location = btrim(coalesce(p_location, '')),
    stock_note = btrim(coalesce(p_note, '')),
    stocked_by_name = coalesce((select full_name from public.profiles where id = auth.uid()), '')
  where id = p_order;
  perform private.purchase_log(p_order, 'stock_in', concat_ws(' · ', no, nullif(btrim(coalesce(p_location, '')), ''), nullif(btrim(coalesce(p_note, '')), '')));
  return no;
end;
$$;

create or replace function public.purchase_collect_docs(p_order uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare o public.purchase_orders := private.purchase_lock(p_order);
begin
  if not (select private.can_do_stage('final', p_order)) then raise exception 'FORBIDDEN'; end if;
  if o.status not in ('approved', 'ordered', 'received') or o.docs_collected_at is not null then raise exception 'PO_BAD_STATUS'; end if;
  if o.uses_chain and o.status = 'approved' and o.po_issued_at is null then raise exception 'PO_NOT_ISSUED'; end if;
  if not private.purchase_has_file(p_order, 'docs') then raise exception 'PO_DOCS_PROOF_REQUIRED'; end if;
  update public.purchase_orders set docs_collected_at = now(), docs_note = btrim(coalesce(p_note, '')) where id = p_order;
  perform private.purchase_log(p_order, 'collect_docs', concat_ws(' · ', case when o.stocked_at is null then 'Làm trước khi nhập kho' end, nullif(btrim(coalesce(p_note, '')), '')));
end;
$$;

-- App điện thoại: Kho không còn Checklist dụng cụ
create or replace function private.mobile_features_of(p_position text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when (select jsonb_typeof(s.mobile_features -> p_position) from public.procurement_settings s where s.id = 1) = 'array'
      then array(select jsonb_array_elements_text(s.mobile_features -> p_position) from public.procurement_settings s where s.id = 1)
    when p_position = 'employee' then array['daily', 'monthly', 'inspection', 'tool_check', 'docs']
    when p_position = 'leader' then array['daily', 'monthly', 'inspection', 'rep_purchase', 'rep_payment', 'rep_stock', 'rep_project', 'rep_people']
    when p_position = 'technical' then array['daily', 'monthly', 'inspection', 'tool_check', 'docs', 'rep_purchase', 'rep_project']
    when p_position = 'accounting' then array['docs', 'pay', 'rep_purchase', 'rep_payment']
    when p_position = 'intake' then array['docs', 'receive', 'stock', 'rep_purchase', 'rep_stock']
    when p_position = 'warehouse' then array['docs', 'receive', 'stock', 'rep_stock']
    when p_position = 'sales' then array['monthly', 'docs', 'rep_project']
    when p_position = 'hr' then array['monthly', 'rep_people']
    else '{}'::text[] end;
$$;
revoke all on function private.mobile_features_of(text) from public, anon, authenticated;

update public.procurement_settings s
  set mobile_features = jsonb_set(s.mobile_features, '{warehouse}', (s.mobile_features -> 'warehouse') - 'tool_check')
  where s.id = 1 and jsonb_typeof(s.mobile_features -> 'warehouse') = 'array' and (s.mobile_features -> 'warehouse') ? 'tool_check';
