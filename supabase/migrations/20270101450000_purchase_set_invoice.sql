-- Bổ sung / sửa số và ngày hóa đơn của đề nghị thanh toán sau khi đã lập (số hóa đơn không còn bắt buộc khi lập;
-- NCC có thể xuất hóa đơn sau khi nhận tiền). Cùng nhóm người được lập đề nghị: người đặt đơn, người duyệt, kế toán, Admin, phụ trách dự án.
create or replace function public.purchase_set_invoice(p_payment uuid, p_invoice_no text, p_invoice_date date)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  pay public.purchase_payments;
  o public.purchase_orders;
begin
  select * into pay from public.purchase_payments where id = p_payment;
  if not found then raise exception 'PO_NOT_FOUND'; end if;
  o := private.purchase_lock(pay.order_id);
  if o.requester_id <> auth.uid() and not (select private.is_purchase_approver()) and not (select private.is_purchase_payer()) and not (select private.is_admin())
    and not (o.project_id is not null and (select private.is_project_lead(o.project_id))) then raise exception 'FORBIDDEN'; end if;
  if pay.kind = 'advance' or pay.status = 'rejected' then raise exception 'PO_BAD_PAYMENT'; end if;
  update public.purchase_payments set invoice_no = btrim(coalesce(p_invoice_no, '')), invoice_date = p_invoice_date where id = p_payment;
  perform private.purchase_log(pay.order_id, 'invoice:' || pay.kind, pay.rfp_no || ' · ' || coalesce(nullif(btrim(p_invoice_no), ''), 'xóa số hóa đơn'));
end;
$function$;

revoke all on function public.purchase_set_invoice(uuid, text, date) from public, anon;
grant execute on function public.purchase_set_invoice(uuid, text, date) to authenticated;
