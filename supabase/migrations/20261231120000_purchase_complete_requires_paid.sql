-- Hoàn tất đơn chỉ khi đã chi đủ giá trị đơn (trước thuế). Trước đây đơn tạm ứng 30% · sau nhận hàng 70%
-- hoàn tất được khi mới chi tạm ứng, bỏ qua bước đề nghị / chi thanh toán còn lại.
create or replace function public.purchase_complete(p_order uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.purchase_orders := private.purchase_lock(p_order);
  eid uuid;
begin
  if o.requester_id <> auth.uid() and not (select private.is_purchase_approver()) and not (select private.is_admin())
    and not (select private.can_do_stage('final', p_order)) then raise exception 'FORBIDDEN'; end if;
  if o.status <> 'received' then raise exception 'PO_BAD_STATUS'; end if;
  if o.stocked_at is null then raise exception 'PO_NOT_STOCKED'; end if;
  if o.docs_collected_at is null then raise exception 'PO_DOCS_NOT_COLLECTED'; end if;
  if exists (select 1 from public.purchase_payments where order_id = p_order and status in ('requested', 'approved')) then raise exception 'PO_PAYMENTS_PENDING'; end if;
  -- Chi đủ giá trị đơn (trước thuế) mới hoàn tất: vd tạm ứng 30% + sau nhận hàng 70% thì phải chi xong cả phần 70%
  if coalesce(o.total_actual, o.total_estimate, 0) > 0
     and (select coalesce(sum(p.amount), 0) from public.purchase_payments p where p.order_id = p_order and p.status = 'paid') < coalesce(o.total_actual, o.total_estimate) then
    raise exception 'PO_UNPAID';
  end if;
  if o.kind = 'project' and coalesce(o.total_actual, 0) > 0 then
    insert into public.project_expenses (project_id, spent_on, category, description, supplier, amount, status, created_by)
    values (o.project_id, (now() at time zone 'Asia/Ho_Chi_Minh')::date, 'material', left('Đơn hàng ' || o.code || ': ' || o.title, 500), o.supplier, o.total_actual, 'approved', auth.uid())
    returning id into eid;
  end if;
  update public.purchase_orders set status = 'completed', completed_at = now(), expense_id = eid where id = p_order;
  perform private.purchase_log(p_order, 'complete', p_note);
end;
$$;
