-- Tạm tắt đọc và đối chiếu số tiền trên chứng từ chi (giai đoạn chạy thử). Vẫn bắt buộc gửi chứng từ.
-- Bật lại: cho hàm payment_amount_check() trả về true.
create or replace function public.payment_amount_check() returns boolean
language sql stable set search_path = '' as $$ select false $$;
revoke all on function public.payment_amount_check() from public, anon;
grant execute on function public.payment_amount_check() to authenticated, service_role;

create or replace function public.purchase_pay(p_payment uuid, p_method text, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  pay public.purchase_payments;
  o public.purchase_orders;
  proofs int;
  proven bigint;
begin
  select * into pay from public.purchase_payments where id = p_payment for update;
  if not found then raise exception 'PO_NOT_FOUND'; end if;
  o := private.purchase_lock(pay.order_id);
  if not (select private.is_purchase_payer()) then raise exception 'PO_NOT_PAYER'; end if;
  if pay.status <> 'approved' then raise exception 'PO_PAYMENT_NOT_APPROVED'; end if;
  if pay.kind = 'final' and o.status = 'ordered' then raise exception 'PO_FINAL_NOT_RECEIVED'; end if;
  if (select public.payment_amount_check()) then
    select count(*), coalesce(sum(amount_read), 0) into proofs, proven from public.purchase_payment_proofs where payment_id = p_payment;
    if proofs = 0 then raise exception 'PO_PROOF_REQUIRED'; end if;
    -- Một chứng từ đúng bằng số phải trả, hoặc nhiều lần chuyển cộng lại đúng bằng
    if proven <> pay.amount + pay.vat_amount and not exists (select 1 from public.purchase_payment_proofs where payment_id = p_payment and amount_read = pay.amount + pay.vat_amount) then raise exception 'PO_PROOF_MISMATCH'; end if;
  else
    -- Chưa đối chiếu số tiền: gắn các tệp chứng từ chưa dùng của đơn vào khoản này, phải có ít nhất một tệp
    insert into public.purchase_payment_proofs (attachment_id, payment_id, checked_by)
      select att.id, p_payment, auth.uid() from public.purchase_attachments att
      where att.order_id = pay.order_id and att.kind = 'payment_proof'
        and not exists (select 1 from public.purchase_payment_proofs x where x.attachment_id = att.id);
    if not exists (select 1 from public.purchase_payment_proofs where payment_id = p_payment) then raise exception 'PO_PROOF_REQUIRED'; end if;
  end if;
  update public.purchase_payments set status = 'paid', paid_by = auth.uid(), paid_at = now(), paid_method = btrim(coalesce(p_method, '')) where id = p_payment;
  perform private.purchase_log(pay.order_id, 'paid:' || pay.kind, pay.amount::text || ' đ' || coalesce(' · ' || nullif(btrim(p_method), ''), '') || coalesce(' · ' || nullif(btrim(p_note), ''), ''));
end;
$$;

