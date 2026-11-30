-- NCC ký xác nhận (bản sao PO hoặc báo giá có ô "Xác nhận đơn hàng") chỉ bắt buộc khi TNM chi tiền trước khi có hàng
-- (tạm ứng / thanh toán trước nhận hàng). Đơn trả sau nhận hàng: phát hành PO xong là đặt hàng được.
create or replace function public.purchase_mark_ordered(p_order uuid, p_supplier text, p_contact text, p_expected date, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare o public.purchase_orders := private.purchase_lock(p_order);
begin
  if o.requester_id <> auth.uid() and not (select private.is_purchase_approver()) and not (select private.is_admin()) then raise exception 'FORBIDDEN'; end if;
  if o.status <> 'approved' then raise exception 'PO_BAD_STATUS'; end if;
  if char_length(btrim(coalesce(p_supplier, ''))) < 2 then raise exception 'PO_SUPPLIER_REQUIRED'; end if;
  if o.uses_chain and o.po_issued_at is null then raise exception 'PO_NOT_ISSUED'; end if;
  if o.uses_chain and o.supplier_accepted_at is null and (o.advance_required or o.prepay_required) then raise exception 'PO_NOT_ACCEPTED'; end if;
  if o.advance_required and not exists (select 1 from public.purchase_payments where order_id = p_order and kind = 'advance' and status = 'paid') then raise exception 'PO_ADVANCE_NOT_PAID'; end if;
  update public.purchase_orders set status = 'ordered', ordered_at = now(), supplier = btrim(p_supplier), supplier_contact = btrim(coalesce(p_contact, '')), expected_delivery = p_expected
    where id = p_order;
  perform private.purchase_log(p_order, 'order', concat_ws(' · ', btrim(p_supplier), case when p_expected is not null then 'giao dự kiến ' || to_char(p_expected, 'DD/MM/YYYY') end, nullif(btrim(coalesce(p_note, '')), '')));
end;
$function$;
