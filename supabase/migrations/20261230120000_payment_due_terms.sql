-- Hạn thanh toán phần sau nhận hàng, tính từ ngày thu đủ chứng từ (docs_collected_at):
--   'tnm'  (mặc định, quy định Thiên Nhật Minh): chứng từ đủ trong tháng (ngày 1 → cuối tháng) thì chi ngày 15 tháng sau
--          (giữ nguyên ngày 15 kể cả cuối tuần / ngày lễ);
--   'days' : sau n ngày (payment_due_days) kể từ ngày đủ chứng từ.
alter table public.purchase_orders
  add column if not exists payment_due_mode text not null default 'tnm' check (payment_due_mode in ('tnm', 'days')),
  add column if not exists payment_due_days integer check (payment_due_days is null or (payment_due_days > 0 and payment_due_days <= 365));
alter table public.purchase_orders drop constraint if exists purchase_orders_due_days_check;
alter table public.purchase_orders add constraint purchase_orders_due_days_check
  check (payment_due_mode <> 'days' or payment_due_days is not null);
comment on column public.purchase_orders.payment_due_mode is 'Hạn thanh toán sau nhận hàng: tnm = ngày 15 tháng sau tháng đủ chứng từ; days = sau payment_due_days ngày.';

create or replace function private.payment_due_date(p_mode text, p_days integer, p_docs timestamptz)
returns date
language sql
stable
set search_path = ''
as $$
  select case
    when p_docs is null then null
    when p_mode = 'days' and coalesce(p_days, 0) > 0 then (p_docs at time zone 'Asia/Ho_Chi_Minh')::date + p_days
    else (date_trunc('month', (p_docs at time zone 'Asia/Ho_Chi_Minh')::date) + interval '1 month' + interval '14 days')::date
  end;
$$;

-- Nhắc hạn thanh toán (còn 3 ngày, 1 ngày, đúng ngày, quá hạn) cho người lập đơn và Phòng Kế toán, mỗi người một lần mỗi ngày
create or replace function public.purchase_payment_due_reminders()
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  made integer := 0;
  rec record;
  days integer;
  head text;
  inserted integer;
begin
  for rec in
    select o.id, o.code, o.po_no, o.title, o.supplier, o.requester_id, o.project_id,
           private.payment_due_date(o.payment_due_mode, o.payment_due_days, o.docs_collected_at) as due,
           coalesce(o.total_actual, o.total_estimate)
             - (select coalesce(sum(p.amount), 0) from public.purchase_payments p where p.order_id = o.id and p.status = 'paid') as remaining
    from public.purchase_orders o
    where o.status = 'received' and o.docs_collected_at is not null
  loop
    if rec.due is null or rec.remaining <= 0 then continue; end if;
    days := rec.due - today;
    if days not in (3, 1, 0) and days >= 0 then continue; end if;
    head := case when days > 0 then format('Còn %s ngày tới hạn thanh toán %s', days, coalesce(nullif(rec.po_no, ''), rec.code))
                 when days = 0 then format('Hôm nay là hạn thanh toán %s', coalesce(nullif(rec.po_no, ''), rec.code))
                 else format('%s quá hạn thanh toán %s ngày', coalesce(nullif(rec.po_no, ''), rec.code), -days) end;
    insert into public.user_notifications (user_id, kind, doc_type, doc_id, project_id, title, body, link)
    select distinct u.id, 'payment_due', 'purchase', rec.id, rec.project_id, head,
      format('%s · NCC %s · còn phải trả %s đ · hạn %s.', rec.title, coalesce(nullif(rec.supplier, ''), '—'), to_char(rec.remaining, 'FM999G999G999G999'), to_char(rec.due, 'DD/MM/YYYY')),
      case when rec.project_id is not null then format('/du-an/%s?muc=dat-hang&don=%s', rec.project_id, rec.id) else format('/dat-hang/%s', rec.id) end
    from (
      select rec.requester_id as id
      union
      select pr.id from public.profiles pr
      where pr.employee_id is not null
        and coalesce((select s.departments -> 'accounting' from public.procurement_settings s where s.id = 1), '[]'::jsonb) ? pr.employee_id
    ) u
    where u.id is not null and not exists (
      select 1 from public.user_notifications n where n.kind = 'payment_due' and n.doc_id = rec.id and n.user_id = u.id
        and (n.created_at at time zone 'Asia/Ho_Chi_Minh')::date = today);
    get diagnostics inserted = row_count;
    made := made + inserted;
  end loop;
  return made;
end;
$$;
revoke all on function public.purchase_payment_due_reminders() from public, anon, authenticated;
grant execute on function public.purchase_payment_due_reminders() to service_role;
