-- Điều kiện thanh toán chia 3 phần, cộng đủ 100% giá trị đơn:
--   tạm ứng (advance_pct) + thanh toán trước khi nhận hàng (prepay_pct, mới) + thanh toán sau khi nhận hàng (tự tính = phần còn lại).
-- Chọn được cả tạm ứng lẫn trước nhận hàng. Đơn cũ "trước khi nhận hàng" chưa có % giữ nghĩa cũ (trả hết phần còn lại trước giao).

alter table public.purchase_orders
  add column if not exists prepay_pct numeric(5, 2) check (prepay_pct is null or (prepay_pct > 0 and prepay_pct <= 100));
alter table public.purchase_orders drop constraint if exists purchase_orders_terms_total_check;
alter table public.purchase_orders add constraint purchase_orders_terms_total_check
  check (coalesce(advance_pct, 0) + coalesce(prepay_pct, 0) <= 100);
comment on column public.purchase_orders.prepay_pct is '% giá trị đơn thanh toán trước khi nhận hàng; phần sau nhận hàng = 100 - advance_pct - prepay_pct.';

create or replace function public.purchase_request_rfp(p_order uuid, p_kind text, p_amount bigint, p_vat bigint, p_invoice_no text, p_invoice_date date, p_payee text, p_note text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $function$
declare
  o public.purchase_orders := private.purchase_lock(p_order);
  pid uuid;
  rfp text;
  basis bigint;
  advanced bigint;
begin
  if o.requester_id <> auth.uid() and not (select private.is_purchase_approver()) and not (select private.is_purchase_payer()) and not (select private.is_admin())
    and not (o.project_id is not null and (select private.is_project_lead(o.project_id))) then raise exception 'FORBIDDEN'; end if;
  if p_kind not in ('advance', 'prepayment', 'final') then raise exception 'PO_BAD_PAYMENT'; end if;
  if o.status not in ('approved', 'ordered', 'received') then raise exception 'PO_BAD_STATUS'; end if;
  if o.uses_chain and ((p_kind = 'advance' and not o.advance_required) or (p_kind = 'prepayment' and not o.prepay_required)) then raise exception 'PO_PAYMENT_NOT_NEEDED'; end if;
  if o.uses_chain and p_kind = 'advance' and o.po_issued_at is null then raise exception 'PO_NOT_ISSUED'; end if;
  if o.uses_chain and p_kind = 'advance' and o.supplier_accepted_at is null then raise exception 'PO_NOT_ACCEPTED'; end if;
  if p_kind = 'prepayment' and o.status = 'received' then raise exception 'PO_PREPAY_TOO_LATE'; end if;
  if p_kind = 'final' and (o.status <> 'received' or (o.uses_chain and o.docs_collected_at is null)) then raise exception 'PO_FINAL_TOO_EARLY'; end if;
  if coalesce(p_amount, 0) <= 0 or coalesce(p_vat, 0) < 0 then raise exception 'PO_BAD_AMOUNT'; end if;
  if p_kind <> 'advance' and char_length(btrim(coalesce(p_invoice_no, ''))) < 1 then raise exception 'PO_INVOICE_REQUIRED'; end if;
  basis := coalesce(o.total_actual, o.total_estimate);
  if (select coalesce(sum(amount), 0) from public.purchase_payments where order_id = p_order and status <> 'rejected') + p_amount > basis then
    raise exception 'PO_PAY_OVER';
  end if;
  if p_kind = 'advance' and coalesce(o.advance_pct, 0) > 0 then
    advanced := (select coalesce(sum(amount), 0) from public.purchase_payments where order_id = p_order and kind = 'advance' and status <> 'rejected');
    if advanced + p_amount > round(basis * o.advance_pct / 100) then raise exception 'PO_ADVANCE_OVER_PCT'; end if;
  end if;
  -- Thanh toán trước nhận hàng không vượt % đã chốt trên PO
  if p_kind = 'prepayment' and coalesce(o.prepay_pct, 0) > 0 then
    advanced := (select coalesce(sum(amount), 0) from public.purchase_payments where order_id = p_order and kind = 'prepayment' and status <> 'rejected');
    if advanced + p_amount > round(basis * o.prepay_pct / 100) then raise exception 'PO_PREPAY_OVER_PCT'; end if;
  end if;
  rfp := 'RFP-' || to_char(now() at time zone 'Asia/Ho_Chi_Minh', 'YYMM') || '-' || lpad(nextval('public.purchase_rfp_seq')::text, 4, '0');
  insert into public.purchase_payments (order_id, kind, amount, payee, note, rfp_no, invoice_no, invoice_date, vat_amount, uses_chain)
  values (p_order, p_kind, p_amount, btrim(coalesce(p_payee, '')), btrim(coalesce(p_note, '')), rfp,
    case when p_kind = 'advance' then 'tạm ứng' else btrim(p_invoice_no) end, p_invoice_date, coalesce(p_vat, 0), o.uses_chain)
  returning id into pid;
  if o.uses_chain then perform private.create_steps('payment', pid, o.project_id); end if;
  perform private.purchase_log(p_order, 'payment_request:' || p_kind, rfp || ' · ' || p_amount::text || ' đ' || coalesce(' · ' || nullif(btrim(p_note), ''), ''));
  return pid;
end;
$function$;
