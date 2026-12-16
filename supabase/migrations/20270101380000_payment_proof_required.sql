-- Ghi nhận đã chi bắt buộc có chứng từ; số tiền máy đọc trên chứng từ phải khớp số phải trả.
create table public.purchase_payment_proofs (
  attachment_id uuid primary key references public.purchase_attachments(id) on delete cascade,
  payment_id uuid not null references public.purchase_payments(id) on delete cascade,
  amount_read bigint check (amount_read > 0),
  doc_date text not null default '',
  reference text not null default '',
  checked_by uuid,
  checked_at timestamptz not null default now()
);
create index purchase_payment_proofs_payment_idx on public.purchase_payment_proofs (payment_id);
alter table public.purchase_payment_proofs enable row level security;
-- Chỉ máy chủ (khóa dịch vụ) ghi được: số tiền là do máy đọc từ chứng từ, người dùng không tự điền
revoke all on public.purchase_payment_proofs from anon, authenticated;
grant select on public.purchase_payment_proofs to authenticated;
grant all on public.purchase_payment_proofs to service_role;
create policy "purchase_payment_proofs: đọc" on public.purchase_payment_proofs for select to authenticated
  using (exists (select 1 from public.purchase_payments p where p.id = payment_id and private.can_view_purchase(p.order_id)));

create or replace function public.i_am_purchase_payer() returns boolean
language sql stable security definer set search_path = '' as $$ select private.is_purchase_payer() $$;
revoke all on function public.i_am_purchase_payer() from public, anon;
grant execute on function public.i_am_purchase_payer() to authenticated;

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
  select count(*), coalesce(sum(amount_read), 0) into proofs, proven from public.purchase_payment_proofs where payment_id = p_payment;
  if proofs = 0 then raise exception 'PO_PROOF_REQUIRED'; end if;
  -- Một chứng từ đúng bằng số phải trả, hoặc nhiều lần chuyển cộng lại đúng bằng
  if proven <> pay.amount + pay.vat_amount and not exists (select 1 from public.purchase_payment_proofs where payment_id = p_payment and amount_read = pay.amount + pay.vat_amount) then raise exception 'PO_PROOF_MISMATCH'; end if;
  update public.purchase_payments set status = 'paid', paid_by = auth.uid(), paid_at = now(), paid_method = btrim(coalesce(p_method, '')) where id = p_payment;
  perform private.purchase_log(pay.order_id, 'paid:' || pay.kind, pay.amount::text || ' đ' || coalesce(' · ' || nullif(btrim(p_method), ''), '') || coalesce(' · ' || nullif(btrim(p_note), ''), ''));
end;
$$;

-- Chứng từ của khoản đã chi là bằng chứng kế toán: không xóa được nữa
create or replace function private.keep_paid_proof() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.purchase_payment_proofs x join public.purchase_payments p on p.id = x.payment_id
             where x.attachment_id = old.id and p.status = 'paid')
     and exists (select 1 from public.purchase_orders o where o.id = old.order_id) then
    raise exception 'PO_PROOF_LOCKED';
  end if;
  return old;
end;
$$;
create trigger purchase_attachments_keep_paid_proof before delete on public.purchase_attachments
  for each row execute function private.keep_paid_proof();
