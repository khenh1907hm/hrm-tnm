-- 1) Chức danh công ty tự kèm quyền mặc định (cộng dồn khi một người giữ nhiều chức danh, vd Nhân sự + Kế toán);
--    quyền Admin tick riêng cho từng người cộng thêm vào. Cột profiles.positions luôn do máy chủ tính từ chức danh.
-- 2) Làm trước trong quy trình mua hàng: thu thập chứng từ (CO/CQ, QA/QC, hóa đơn) từ khi đã phát hành PO;
--    đề nghị thanh toán còn lại lập và ký trước khi hàng về (đã đủ chứng từ); chi tiền vẫn phải chờ nhận hàng.
-- 3) App điện thoại: chức năng và báo cáo theo chức danh (Admin chỉnh ở trang Quy trình duyệt).

-- ============ 1) Chức danh → quyền ============
alter table public.profiles add column if not exists positions text[] not null default '{}';
comment on column public.profiles.positions is 'Chức danh đang giữ (tính từ procurement_settings.departments theo hồ sơ liên kết, không sửa tay).';

create or replace function private.positions_of(p_employee text)
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(array_agg(k order by k), '{}')
  from unnest(array['leader', 'technical', 'accounting', 'intake', 'sales', 'warehouse', 'hr']) k
  where p_employee is not null
    and coalesce((select departments -> k from public.procurement_settings where id = 1), '[]'::jsonb) ? p_employee;
$$;

create or replace function private.sync_profile_positions()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  new.positions := private.positions_of(new.employee_id);
  return new;
end;
$$;
drop trigger if exists profiles_sync_positions on public.profiles;
create trigger profiles_sync_positions before insert or update on public.profiles
  for each row execute function private.sync_profile_positions();

create or replace function private.sync_positions_from_settings()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.profiles p set positions = private.positions_of(p.employee_id)
    where p.positions is distinct from private.positions_of(p.employee_id);
  return null;
end;
$$;
drop trigger if exists procurement_settings_sync_positions on public.procurement_settings;
create trigger procurement_settings_sync_positions after update of departments on public.procurement_settings
  for each row execute function private.sync_positions_from_settings();
revoke all on function private.positions_of(text), private.sync_profile_positions(), private.sync_positions_from_settings() from public, anon, authenticated;

-- Quyền mặc định của từng chức danh (khớp POSITION_ACCESS ở src/modules/auth/permissions.ts).
-- Nhân sự: theo vai trò tài khoản hr (tự gán khi giữ chức danh). Duyệt đơn (purchases.approve) không cấp theo chức danh.
create or replace function private.position_access(p_positions text[])
returns text[]
language sql
immutable
set search_path = ''
as $$
  select coalesce(array_agg(distinct a), '{}') from unnest(coalesce(p_positions, '{}')) pos,
    unnest(case pos
      when 'leader' then array['tools', 'projects.view', 'projects.finance', 'purchases.view']
      when 'technical' then array['tools', 'projects.view', 'projects.manage', 'projects.finance', 'purchases.view']
      when 'accounting' then array['tools', 'projects.view', 'projects.finance', 'purchases.view', 'purchases.pay']
      when 'intake' then array['tools', 'projects.view', 'purchases.view']
      when 'warehouse' then array['tools', 'projects.view', 'purchases.view']
      when 'sales' then array['tools']
      else '{}'::text[] end) a;
$$;
revoke all on function private.position_access(text[]) from public, anon;
grant execute on function private.position_access(text[]) to authenticated;

create or replace function private.has_access(item text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((
    select case
      when p.role = 'admin' then true
      when p.role not in ('hr', 'engineer', 'employee') then false
      when item = any (private.position_access(p.positions)) then true
      when p.permissions is not null then item = any (p.permissions)
      when p.role = 'hr' then item not in ('projects.manage', 'projects.finance', 'projects.rates', 'purchases.approve')
      else item = 'tools'
    end
    from public.profiles p
    where p.id = (select auth.uid())
  ), false);
$$;

update public.profiles p set positions = private.positions_of(p.employee_id)
  where p.positions is distinct from private.positions_of(p.employee_id);

-- Trưởng phòng Kỹ thuật: lập YCVT / PO cho mọi dự án (phòng kỹ thuật mua hàng)
create or replace function private.can_buy_project(pid uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select pid is not null and (
    (select private.is_director())
    or (select private.is_project_pm(pid))
    or (select private.in_department('technical'))
    or ((select private.my_employee_id()) is not null and exists (
      select 1 from public.project_purchase_access a
      where a.project_id = pid and a.employee_id = (select private.my_employee_id()) and a.can_buy))
  );
$$;

-- Xem đơn dự án: thêm Trưởng phòng Kỹ thuật (mua hàng) và Kiểm soát đầu vào (nhận hàng, nhập kho)
create or replace function private.can_view_purchase(oid uuid)
returns boolean
language sql
stable security definer
set search_path = ''
as $function$
  select exists (
    select 1 from public.purchase_orders o
    where o.id = oid and (
      o.requester_id = (select auth.uid())
      or (select private.is_admin())
      or (select private.is_director())
      or (o.project_id is null and (
        (select private.is_purchase_approver())
        or (select private.has_access('purchases.view'))
        or (select private.is_purchase_payer())
        or (select private.in_any_department())
      ))
      or (o.project_id is not null and (
        (select private.is_project_insider(o.project_id))
        or (select private.in_department('leader'))
        or (select private.in_department('technical'))
        or (select private.in_department('intake'))
        or (select private.in_department('material'))
        or (select private.in_department('warehouse'))
        or (select private.in_department('accounting'))
        or exists (
          select 1 from public.approval_steps s
          where (s.doc_id = o.id or s.doc_id in (select pp.id from public.purchase_payments pp where pp.order_id = o.id))
            and ((s.signer_id)::text = (select auth.uid())::text
              or (s.assignee_employee_id)::text = (select private.my_employee_id())::text
              or (s.assignee_employee_id like 'any:%'
                and (select private.my_employee_id()) = any (string_to_array(substr(s.assignee_employee_id, 5), ','))))
        )
      ))
    )
  );
$function$;

-- Thêm chức danh Kế toán cho hồ sơ TNM0135 (giữ chức danh Kiểm soát đầu vào); các chức danh khác đã đúng
update public.procurement_settings s
  set departments = jsonb_set(s.departments, '{accounting}', coalesce(s.departments -> 'accounting', '[]'::jsonb) || to_jsonb(e.id))
  from public.employees e
  where s.id = 1 and e.code = 'TNM0135' and not (coalesce(s.departments -> 'accounting', '[]'::jsonb) ? e.id);

-- ============ 2) Làm trước: chứng từ, đề nghị thanh toán ============
-- Loại tệp riêng cho CO/CQ, QA/QC, biên bản thử nghiệm (Kho xem trước khi nhập kho)
alter table public.purchase_attachments drop constraint if exists purchase_attachments_kind_check;
alter table public.purchase_attachments add constraint purchase_attachments_kind_check check (kind = any (array[
  'signed_quote', 'price_comparison', 'tnm_quote', 'master_schedule', 'drawing',
  'po_signed', 'tracking', 'delivery', 'stock', 'quality', 'docs', 'payment_proof', 'other'
]));

-- Đã thu đủ chứng từ: làm được ngay từ khi có PO (đơn dự án đã phát hành PO), không phải chờ nhận hàng / nhập kho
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
  update public.purchase_orders set docs_collected_at = now(), docs_note = btrim(coalesce(p_note, '')) where id = p_order;
  perform private.purchase_log(p_order, 'collect_docs', concat_ws(' · ', case when o.stocked_at is null then 'Làm trước khi nhập kho' end, nullif(btrim(coalesce(p_note, '')), '')));
end;
$$;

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
  if o.pending_amendment_id is not null then raise exception 'PO_AMEND_PENDING'; end if;
  if o.uses_chain and ((p_kind = 'advance' and not o.advance_required) or (p_kind = 'prepayment' and not o.prepay_required)) then raise exception 'PO_PAYMENT_NOT_NEEDED'; end if;
  if o.uses_chain and p_kind = 'advance' and o.po_issued_at is null then raise exception 'PO_NOT_ISSUED'; end if;
  if o.uses_chain and p_kind = 'advance' and o.supplier_accepted_at is null then raise exception 'PO_NOT_ACCEPTED'; end if;
  if p_kind = 'prepayment' and o.status = 'received' then raise exception 'PO_PREPAY_TOO_LATE'; end if;
  -- Thanh toán còn lại: lập, ký trước khi hàng về được (đã đặt hàng; đơn dự án đã đủ chứng từ). Chi thì chờ nhận hàng (purchase_pay)
  if p_kind = 'final' and (o.status not in ('ordered', 'received') or (o.uses_chain and o.docs_collected_at is null)) then raise exception 'PO_FINAL_TOO_EARLY'; end if;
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

-- Chi thanh toán còn lại: chỉ sau khi đã nhận hàng, kiểm đếm
create or replace function public.purchase_pay(p_payment uuid, p_method text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  pay public.purchase_payments;
  o public.purchase_orders;
begin
  select * into pay from public.purchase_payments where id = p_payment for update;
  if not found then raise exception 'PO_NOT_FOUND'; end if;
  o := private.purchase_lock(pay.order_id);
  if not (select private.is_purchase_payer()) then raise exception 'PO_NOT_PAYER'; end if;
  if pay.status <> 'approved' then raise exception 'PO_PAYMENT_NOT_APPROVED'; end if;
  if pay.kind = 'final' and o.status = 'ordered' then raise exception 'PO_FINAL_NOT_RECEIVED'; end if;
  update public.purchase_payments set status = 'paid', paid_by = auth.uid(), paid_at = now(), paid_method = btrim(coalesce(p_method, '')) where id = p_payment;
  perform private.purchase_log(pay.order_id, 'paid:' || pay.kind, pay.amount::text || ' đ' || coalesce(' · ' || nullif(btrim(p_method), ''), '') || coalesce(' · ' || nullif(btrim(p_note), ''), ''));
end;
$function$;

-- Nhận hàng: thực nhận ít hơn dự kiến làm tổng đề nghị vượt giá trị thực nhận thì đề nghị thanh toán còn lại lập trước (chưa chi)
-- bị trả về để lập lại theo số thực nhận
create or replace function public.purchase_receive(p_order uuid, p_items jsonb, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  o public.purchase_orders := private.purchase_lock(p_order);
  item jsonb;
  actual bigint;
  pay record;
begin
  if o.requester_id <> auth.uid() and not (select private.is_purchase_approver()) and not (select private.is_admin())
    and not (o.project_id is not null and (select private.is_project_lead(o.project_id)))
    and not (select private.can_do_stage('received', p_order)) then raise exception 'FORBIDDEN'; end if;
  if o.status not in ('ordered', 'received') then raise exception 'PO_BAD_STATUS'; end if;
  if o.stocked_at is not null then raise exception 'PO_ALREADY_STOCKED'; end if;
  -- Thanh toán trước khi nhận hàng: phải chi xong đề nghị thanh toán trước giao
  if o.status = 'ordered' and o.prepay_required
    and not exists (select 1 from public.purchase_payments where order_id = p_order and kind = 'prepayment' and status = 'paid') then
    raise exception 'PO_PREPAY_NOT_PAID';
  end if;
  for item in select * from jsonb_array_elements(coalesce(p_items, '[]'::jsonb)) loop
    update public.purchase_items set
      received_qty = greatest(0, (item ->> 'receivedQty')::numeric),
      accepted_qty = least(greatest(0, (item ->> 'acceptedQty')::numeric), greatest(0, (item ->> 'receivedQty')::numeric)),
      inspection_note = btrim(coalesce(item ->> 'note', ''))
      where id = (item ->> 'id')::uuid and order_id = p_order;
  end loop;
  actual := (select coalesce(sum(round(accepted_qty * unit_price)), 0)::bigint from public.purchase_items where order_id = p_order);
  update public.purchase_orders set status = 'received', received_at = coalesce(received_at, now()), total_actual = actual where id = p_order;
  perform private.purchase_log(p_order, 'receive', p_note);
  if (select coalesce(sum(amount), 0) from public.purchase_payments where order_id = p_order and status <> 'rejected') > actual then
    perform set_config('app.skip_notify', '1', true);
    for pay in select * from public.purchase_payments where order_id = p_order and kind = 'final' and status in ('requested', 'approved') loop
      update public.purchase_payments set status = 'rejected', decision_note = 'Thực nhận khác dự kiến, lập lại đề nghị theo số thực nhận' where id = pay.id;
      update public.approval_steps set result = 'skipped', note = 'Thực nhận khác dự kiến', acted_at = now()
        where doc_type = 'payment' and doc_id = pay.id and result = 'pending';
      perform private.purchase_log(p_order, 'payment_reject:final', concat_ws(' · ', nullif(pay.rfp_no, ''), 'Thực nhận khác dự kiến, lập lại đề nghị theo số thực nhận'));
    end loop;
    perform set_config('app.skip_notify', '', true);
  end if;
end;
$function$;

-- Hạn thanh toán: tính từ ngày muộn hơn giữa đủ chứng từ và nhận hàng (chứng từ làm trước không kéo hạn chi sớm lên)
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
           private.payment_due_date(o.payment_due_mode, o.payment_due_days, greatest(o.docs_collected_at, o.received_at)) as due,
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

-- ============ 3) App điện thoại theo chức danh ============
alter table public.procurement_settings add column if not exists mobile_features jsonb not null default '{}'::jsonb
  check (jsonb_typeof(mobile_features) = 'object');
comment on column public.procurement_settings.mobile_features is 'Chức năng / báo cáo trên app điện thoại của từng chức danh: {chức danh: [khóa]}; thiếu thì dùng mặc định.';

create or replace function private.mobile_feature_keys()
returns text[]
language sql
immutable
set search_path = ''
as $$
  select array['daily', 'monthly', 'inspection', 'tool_check', 'docs', 'receive', 'stock', 'pay',
    'rep_purchase', 'rep_payment', 'rep_stock', 'rep_project', 'rep_people'];
$$;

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
    when p_position = 'warehouse' then array['tool_check', 'docs', 'receive', 'stock', 'rep_stock']
    when p_position = 'sales' then array['monthly', 'docs', 'rep_project']
    when p_position = 'hr' then array['monthly', 'rep_people']
    else '{}'::text[] end;
$$;
revoke all on function private.mobile_feature_keys(), private.mobile_features_of(text) from public, anon, authenticated;

-- Bảng cấu hình cho trang Quy trình duyệt
create or replace function public.mobile_features_config()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select case when (select private.is_admin()) or (select private.is_director()) then
    (select jsonb_object_agg(k, to_jsonb(private.mobile_features_of(k)))
     from unnest(array['employee', 'leader', 'technical', 'accounting', 'intake', 'warehouse', 'sales', 'hr']) k) else '{}'::jsonb end;
$$;

create or replace function public.mobile_features_save(p_config jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare clean jsonb;
begin
  if not ((select private.is_admin()) or (select private.is_director())) then raise exception 'FORBIDDEN'; end if;
  if jsonb_typeof(p_config) is distinct from 'object' then raise exception 'BAD_INPUT'; end if;
  clean := coalesce((
    select jsonb_object_agg(x.k, (select coalesce(jsonb_agg(f), '[]'::jsonb) from jsonb_array_elements_text(x.v) f where f = any (private.mobile_feature_keys())))
    from jsonb_each(p_config) x(k, v)
    where x.k in ('employee', 'leader', 'technical', 'accounting', 'intake', 'warehouse', 'sales', 'hr') and jsonb_typeof(x.v) = 'array'), '{}'::jsonb);
  update public.procurement_settings set mobile_features = clean, updated_at = now() where id = 1;
  perform private.log_event('mobile.features', 'procurement_settings', '1', clean);
end;
$$;

-- Chức năng của người đăng nhập: gộp mọi chức danh; không có chức danh thì theo "Nhân viên";
-- người của công trường (PM, CHT, kỹ sư, tổ trưởng, người kiểm tra) luôn có báo cáo công trường
create or replace function private.my_feature_keys()
returns text[]
language sql
stable
security definer
set search_path = ''
as $$
  select case
    when p.id is null or p.role not in ('admin', 'hr', 'engineer', 'employee') then '{}'::text[]
    when p.role = 'admin' then private.mobile_feature_keys()
    else array(
      select f from unnest(private.mobile_feature_keys()) f
      where exists (
          select 1 from unnest(case when cardinality(p.positions) > 0 then p.positions when p.role = 'hr' then array['hr'] else array['employee'] end) pos
          where f = any (private.mobile_features_of(pos)))
        or (f in ('daily', 'monthly', 'inspection', 'tool_check') and p.employee_id is not null and (
          exists (select 1 from public.project_members m where m.employee_id = p.employee_id and m.role <> 'worker' and m.left_on is null)
          or exists (select 1 from public.projects j where j.pm_employee_id = p.employee_id)
          or exists (select 1 from public.site_inspectors i where i.employee_id = p.employee_id))))
  end
  from (select 1) one left join public.profiles p on p.id = (select auth.uid());
$$;
revoke all on function private.my_feature_keys() from public, anon, authenticated;

create or replace function public.my_mobile_features()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object('positions', coalesce((select to_jsonb(p.positions) from public.profiles p where p.id = (select auth.uid())), '[]'::jsonb),
    'features', to_jsonb(private.my_feature_keys()));
$$;

-- Việc mua hàng của tôi trên điện thoại (máy chủ kiểm tra quyền từng bước)
create or replace function public.my_purchase_tasks()
returns table (order_id uuid, code text, title text, supplier text, project_code text, status text, expected date, uses_chain boolean,
  docs_done boolean, quality_files integer, docs_files integer, tasks text[], payments jsonb, items jsonb)
language sql
stable
security definer
set search_path = ''
as $$
  with mine as (
    select o.*, array_remove(array[
      case when o.docs_collected_at is null and (o.status <> 'approved' or not o.uses_chain or o.po_issued_at is not null)
        and (select private.can_do_stage('final', o.id)) then 'docs' end,
      case when o.stocked_at is null and (o.status <> 'approved' or not o.uses_chain or o.po_issued_at is not null) then 'upload' end,
      case when o.status = 'ordered'
        and (not o.prepay_required or exists (select 1 from public.purchase_payments p where p.order_id = o.id and p.kind = 'prepayment' and p.status = 'paid'))
        and (o.requester_id = (select auth.uid()) or (o.project_id is not null and (select private.is_project_lead(o.project_id))) or (select private.can_do_stage('received', o.id))) then 'receive' end,
      case when o.status = 'received' and o.stocked_at is null and (select private.can_do_stage('stocked', o.id)) then 'stock' end,
      case when (select private.is_purchase_payer())
        and exists (select 1 from public.purchase_payments p where p.order_id = o.id and p.status = 'approved' and (p.kind <> 'final' or o.status = 'received')) then 'pay' end
    ], null) as my_tasks
    from public.purchase_orders o
    where o.status in ('approved', 'ordered', 'received') and (select private.can_view_purchase(o.id))
  )
  select m.id, coalesce(nullif(m.po_no, ''), m.code), m.title, m.supplier, coalesce(j.code, 'VP'), m.status, coalesce(m.expected_delivery, m.needed_by),
    m.uses_chain, m.docs_collected_at is not null,
    (select count(*)::int from public.purchase_attachments a where a.order_id = m.id and a.kind = 'quality'),
    (select count(*)::int from public.purchase_attachments a where a.order_id = m.id and a.kind = 'docs'),
    m.my_tasks,
    case when 'pay' = any (m.my_tasks) then coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'rfp', p.rfp_no, 'kind', p.kind, 'amount', p.amount + p.vat_amount, 'payee', p.payee) order by p.requested_at)
      from public.purchase_payments p where p.order_id = m.id and p.status = 'approved' and (p.kind <> 'final' or m.status = 'received')), '[]'::jsonb) else '[]'::jsonb end,
    coalesce((select jsonb_agg(jsonb_build_object('id', i.id, 'name', i.name, 'spec', i.spec, 'unit', i.unit, 'quantity', i.quantity) order by i.sort)
      from public.purchase_items i where i.order_id = m.id), '[]'::jsonb)
  from mine m left join public.projects j on j.id = m.project_id
  where cardinality(m.my_tasks) > 0
  order by coalesce(m.expected_delivery, m.needed_by) nulls last, m.created_at desc;
$$;

-- Báo cáo theo vai trò: chỉ trả các khối người này được bật và có quyền xem
create or replace function public.my_role_report()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  keys text[] := private.my_feature_keys();
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  month_start timestamptz := date_trunc('month', now() at time zone 'Asia/Ho_Chi_Minh') at time zone 'Asia/Ho_Chi_Minh';
  res jsonb := '[]'::jsonb;
begin
  if 'rep_purchase' = any (keys) then
    res := res || (select jsonb_build_object('key', 'rep_purchase', 'title', 'Mua hàng', 'tiles', jsonb_build_array(
        jsonb_build_object('label', 'Chờ duyệt', 'value', count(*) filter (where o.status = 'submitted')),
        jsonb_build_object('label', 'Đã duyệt, chưa đặt', 'value', count(*) filter (where o.status = 'approved')),
        jsonb_build_object('label', 'Đang giao', 'value', count(*) filter (where o.status = 'ordered')),
        jsonb_build_object('label', 'Quá hẹn giao', 'value', count(*) filter (where o.status in ('approved', 'ordered') and coalesce(o.expected_delivery, o.needed_by) < today), 'tone', 'bad'),
        jsonb_build_object('label', 'Thiếu chứng từ', 'value', count(*) filter (where o.status in ('ordered', 'received') and o.docs_collected_at is null), 'tone', 'warn'),
        jsonb_build_object('label', 'Hoàn tất tháng này', 'value', count(*) filter (where o.status = 'completed' and o.completed_at >= month_start))))
      from public.purchase_orders o where o.status <> 'draft' and (select private.can_view_purchase(o.id)));
  end if;
  if 'rep_payment' = any (keys) and ((select private.is_purchase_payer()) or (select private.is_director()) or (select private.in_department('leader'))) then
    res := res || (select jsonb_build_object('key', 'rep_payment', 'title', 'Thanh toán', 'tiles', jsonb_build_array(
        jsonb_build_object('label', 'Chờ ký duyệt', 'value', count(*) filter (where p.status = 'requested')),
        jsonb_build_object('label', 'Chờ chi', 'value', count(*) filter (where p.status = 'approved'), 'tone', 'warn'),
        jsonb_build_object('label', 'Tiền chờ chi', 'value', coalesce(sum(p.amount + p.vat_amount) filter (where p.status = 'approved'), 0), 'money', true),
        jsonb_build_object('label', 'Đã chi tháng này', 'value', coalesce(sum(p.amount + p.vat_amount) filter (where p.status = 'paid' and p.paid_at >= month_start), 0), 'money', true),
        jsonb_build_object('label', 'Quá hạn thanh toán', 'tone', 'bad', 'value', (select count(*) from public.purchase_orders o where o.status = 'received' and o.docs_collected_at is not null
          and (select private.can_view_purchase(o.id))
          and private.payment_due_date(o.payment_due_mode, o.payment_due_days, greatest(o.docs_collected_at, o.received_at)) < today
          and (select coalesce(sum(x.amount), 0) from public.purchase_payments x where x.order_id = o.id and x.status = 'paid') < coalesce(o.total_actual, o.total_estimate)))))
      from public.purchase_payments p where (select private.can_view_purchase(p.order_id)));
  end if;
  if 'rep_stock' = any (keys) then
    res := res || (select jsonb_build_object('key', 'rep_stock', 'title', 'Kho', 'tiles', jsonb_build_array(
        jsonb_build_object('label', 'Hàng về 7 ngày tới', 'value', count(*) filter (where o.status = 'ordered' and coalesce(o.expected_delivery, o.needed_by) between today and today + 7)),
        jsonb_build_object('label', 'Quá hẹn giao', 'value', count(*) filter (where o.status = 'ordered' and coalesce(o.expected_delivery, o.needed_by) < today), 'tone', 'bad'),
        jsonb_build_object('label', 'Chờ nhập kho', 'value', count(*) filter (where o.status = 'received' and o.stocked_at is null), 'tone', 'warn'),
        jsonb_build_object('label', 'Chưa có CO/CQ, QA/QC', 'value', count(*) filter (where o.status in ('ordered', 'received') and o.stocked_at is null
          and not exists (select 1 from public.purchase_attachments a where a.order_id = o.id and a.kind = 'quality')), 'tone', 'warn'),
        jsonb_build_object('label', 'Nhập kho tháng này', 'value', count(*) filter (where o.stocked_at >= month_start))))
      from public.purchase_orders o where (select private.can_view_purchase(o.id)));
  end if;
  if 'rep_project' = any (keys) then
    res := res || (select jsonb_build_object('key', 'rep_project', 'title', 'Dự án', 'tiles', jsonb_build_array(
        jsonb_build_object('label', 'Đang thi công', 'value', count(*) filter (where j.status = 'active')),
        jsonb_build_object('label', 'Đã gửi báo cáo ngày', 'value', count(*) filter (where j.status = 'active' and exists (select 1 from public.project_daily_reports r where r.project_id = j.id and r.report_date = today))),
        jsonb_build_object('label', 'Chưa gửi báo cáo ngày', 'tone', 'warn', 'value', count(*) filter (where j.status = 'active' and not exists (select 1 from public.project_daily_reports r where r.project_id = j.id and r.report_date = today))),
        jsonb_build_object('label', 'Quá hạn hoàn thành', 'tone', 'bad', 'value', count(*) filter (where j.status = 'active' and j.planned_end < today))))
      from public.projects j where (select private.can_view_project(j.id)));
  end if;
  if 'rep_people' = any (keys) and (select private.has_access('employees.view')) then
    res := res || jsonb_build_array(jsonb_build_object('key', 'rep_people', 'title', 'Nhân sự', 'tiles', jsonb_build_array(
        jsonb_build_object('label', 'Đang làm việc', 'value', (select count(*) from public.employees e where e.doc ->> 'archivedAt' is null and e.doc ->> 'status' in ('active', 'on_leave'))),
        jsonb_build_object('label', 'Điểm danh hôm nay', 'value', (select count(distinct c.employee_id) from public.attendance_checks c where c.work_date = today)),
        jsonb_build_object('label', 'Chứng chỉ hết hạn', 'tone', 'bad', 'value', (select count(*) from public.certificates c where c.state = 'current' and c.expiry_date < today)),
        jsonb_build_object('label', 'Hết hạn trong 30 ngày', 'tone', 'warn', 'value', (select count(*) from public.certificates c where c.state = 'current' and c.expiry_date between today and today + 30)))));
  end if;
  return res;
end;
$$;

revoke all on function public.mobile_features_config(), public.mobile_features_save(jsonb), public.my_mobile_features(), public.my_purchase_tasks(), public.my_role_report() from public, anon;
grant execute on function public.mobile_features_config(), public.mobile_features_save(jsonb), public.my_mobile_features(), public.my_purchase_tasks(), public.my_role_report() to authenticated;
