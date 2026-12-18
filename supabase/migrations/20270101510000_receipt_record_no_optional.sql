-- Nhận hàng, kiểm đếm: số biên bản giao nhận không còn bắt buộc. Vẫn cần xác nhận hai bên đã ký và tệp bằng chứng.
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
  if o.uses_chain and not coalesce(p_signed_both, false) then raise exception 'PO_RECEIPT_RECORD_REQUIRED'; end if;
  if not private.purchase_has_file(p_order, 'delivery') then raise exception 'PO_RECEIVE_PROOF_REQUIRED'; end if;
  perform public.purchase_receive(p_order, p_items,
    concat_ws(' · ', case when btrim(coalesce(p_record_no, '')) <> '' then 'Biên bản giao nhận ' || btrim(p_record_no) || case when p_signed_both then ' (hai bên đã ký)' else '' end end, nullif(btrim(coalesce(p_note, '')), '')));
  if btrim(coalesce(p_record_no, '')) <> '' then
    perform set_config('tnm.purchase_rpc', 'on', true);
    update public.purchase_orders set receipt_record_no = btrim(p_record_no) where id = p_order;
  end if;
end;
$$;
