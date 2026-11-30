-- Hủy đơn chỉ trước khi nhận hàng: đã nhận hàng, nhập kho, hoàn tất (hoặc đã hủy) thì không hủy được nữa.
-- Người lập: tới khi duyệt; người duyệt / Admin: tới khi đang giao.
create or replace function public.purchase_cancel(p_order uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare o public.purchase_orders := private.purchase_lock(p_order);
begin
  if char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'PO_REASON_REQUIRED'; end if;
  if o.status not in ('draft', 'submitted', 'rejected', 'approved', 'ordered') then raise exception 'PO_CANCEL_TOO_LATE'; end if;
  if not ((o.requester_id = auth.uid() and o.status in ('draft', 'submitted', 'rejected', 'approved')) or (select private.is_purchase_approver()) or (select private.is_admin())) then raise exception 'FORBIDDEN'; end if;
  update public.purchase_payments set status = 'rejected', decision_note = 'Đơn bị hủy' where order_id = p_order and status in ('requested', 'approved');
  update public.purchase_orders set status = 'cancelled', decision_note = btrim(p_note) where id = p_order;
  perform private.purchase_log(p_order, 'cancel', p_note);
end;
$function$;
