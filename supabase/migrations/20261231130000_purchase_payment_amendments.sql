-- Điều chỉnh thanh toán sau khi đơn đã duyệt (thiếu tiền, NCC đổi phương thức / số lần thanh toán):
--  1) Đổi hạn / chia đợt (purchase_reschedule): giữ % từng mốc (tạm ứng, trước nhận hàng, sau nhận hàng), tách một mốc thành nhiều đợt,
--     đặt hạn từng đợt, đổi cách tính hạn sau nhận hàng. Kế toán, người duyệt, phụ trách dự án, Admin làm ngay; ghi lý do vào nhật ký.
--  2) Phụ lục PO (purchase_amend_request): đổi % các mốc, thêm / bỏ tạm ứng, trước nhận hàng. Đơn dự án đi chuỗi ký như đơn
--     (doc_type 'amendment', cùng cây ký của đơn), đơn văn phòng chờ người duyệt. Chờ ký: không lập đề nghị thanh toán mới,
--     không đổi hạn, không hoàn tất. Duyệt: áp dụng lên đơn (advance_pct, prepay_pct… như cũ nên các bước, giới hạn không đổi),
--     terms_revision = số phụ lục (PL01, PL02…). Các khoản đã đề nghị / đã chi giữ nguyên; mỗi mốc mới không thấp hơn số đã đề nghị.
-- Lịch nhiều đợt lưu ở purchase_orders.payment_schedule: [{kind, pct, due, note}], tổng 100%.

alter table public.purchase_orders
  add column if not exists payment_schedule jsonb,
  add column if not exists terms_revision integer not null default 0;
comment on column public.purchase_orders.payment_schedule is 'Lịch thanh toán nhiều đợt [{kind: advance|prepayment|final, pct, due: yyyy-mm-dd|null, note}], tổng 100%; null: mỗi mốc một đợt theo advance_pct / prepay_pct.';
comment on column public.purchase_orders.terms_revision is 'Số phụ lục PO đổi điều kiện thanh toán đã duyệt (0: chưa có).';

create table if not exists public.purchase_amendments (
  id uuid primary key default gen_random_uuid(),
  order_id uuid not null references public.purchase_orders(id) on delete cascade,
  kind text not null check (kind in ('reschedule', 'amendment')),
  revision integer not null default 0,
  number text not null default '',
  reason_kind text not null default 'other' check (reason_kind in ('cash', 'supplier', 'other')),
  reason text not null default '',
  old_terms jsonb not null,
  new_terms jsonb not null,
  status text not null default 'submitted' check (status in ('submitted', 'approved', 'rejected', 'cancelled')),
  uses_chain boolean not null default false,
  requested_by uuid,
  requested_by_name text not null default '',
  requested_at timestamptz not null default now(),
  decided_at timestamptz,
  decision_note text not null default ''
);
create index if not exists purchase_amendments_order_idx on public.purchase_amendments (order_id, requested_at desc);
create unique index if not exists purchase_amendments_revision_key on public.purchase_amendments (order_id, revision) where kind = 'amendment';
alter table public.purchase_amendments enable row level security;
drop policy if exists "purchase_amendments: đọc" on public.purchase_amendments;
create policy "purchase_amendments: đọc" on public.purchase_amendments for select to authenticated using ((select private.can_view_purchase(order_id)));
grant select on public.purchase_amendments to authenticated;

alter table public.purchase_orders add column if not exists pending_amendment_id uuid references public.purchase_amendments(id) on delete set null;
comment on column public.purchase_orders.pending_amendment_id is 'Phụ lục PO đang chờ ký duyệt (chặn đề nghị thanh toán mới, đổi hạn, hoàn tất).';

alter table public.approval_steps drop constraint if exists approval_steps_doc_type_check;
alter table public.approval_steps add constraint approval_steps_doc_type_check
  check (doc_type in ('budget', 'purchase', 'payment', 'explanatory', 'material', 'contract', 'amendment'));

-- Lịch đang áp dụng của đơn: lịch đã lưu, hoặc mỗi mốc một đợt theo % trên đơn (như paymentSplit ở web)
create or replace function private.purchase_schedule_of(o public.purchase_orders)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  adv numeric := case when o.advance_required then greatest(coalesce(o.advance_pct, 0), 0) else 0 end;
  pre numeric := case when o.prepay_required then greatest(coalesce(o.prepay_pct, round(100 - adv, 2)), 0) else 0 end;
  fin numeric := greatest(round(100 - adv - pre, 2), 0);
  out jsonb := '[]'::jsonb;
begin
  if o.payment_schedule is not null and jsonb_typeof(o.payment_schedule) = 'array' and jsonb_array_length(o.payment_schedule) > 0 then return o.payment_schedule; end if;
  if adv > 0 then out := out || jsonb_build_array(jsonb_build_object('kind', 'advance', 'pct', adv, 'due', null, 'note', '')); end if;
  if pre > 0 then out := out || jsonb_build_array(jsonb_build_object('kind', 'prepayment', 'pct', pre, 'due', null, 'note', '')); end if;
  if fin > 0 then out := out || jsonb_build_array(jsonb_build_object('kind', 'final', 'pct', fin, 'due', null, 'note', '')); end if;
  return out;
end;
$$;
revoke all on function private.purchase_schedule_of(public.purchase_orders) from public, anon, authenticated;

create or replace function private.purchase_terms_of(o public.purchase_orders)
returns jsonb
language sql
stable
set search_path = ''
as $$
  select jsonb_build_object('schedule', private.purchase_schedule_of(o), 'paymentDueMode', coalesce(o.payment_due_mode, 'tnm'),
    'paymentDueDays', case when o.payment_due_mode = 'days' then o.payment_due_days end);
$$;
revoke all on function private.purchase_terms_of(public.purchase_orders) from public, anon, authenticated;

-- Tổng % của một mốc trong lịch
create or replace function private.purchase_schedule_pct(p_schedule jsonb, p_kind text)
returns numeric
language sql
immutable
set search_path = ''
as $$
  select coalesce(round(sum((x ->> 'pct')::numeric), 2), 0) from jsonb_array_elements(coalesce(p_schedule, '[]'::jsonb)) x where x ->> 'kind' = p_kind;
$$;
revoke all on function private.purchase_schedule_pct(jsonb, text) from public, anon, authenticated;

/*
 * Kiểm tra và chuẩn hóa điều kiện mới {schedule, paymentDueMode, paymentDueDays} (như scheduleIssue / rescheduleIssue / amendmentIssue ở web).
 * p_mode 'reschedule': % từng mốc giữ nguyên. 'amendment': mỗi mốc không thấp hơn số đã đề nghị; đã nhận hàng thì không tăng phần trước nhận hàng.
 */
create or replace function private.purchase_check_terms(o public.purchase_orders, p_terms jsonb, p_mode text)
returns jsonb
language plpgsql
stable
set search_path = ''
as $$
declare
  sched jsonb := p_terms -> 'schedule';
  normalized jsonb;
  mode text := coalesce(p_terms ->> 'paymentDueMode', 'tnm');
  days integer;
  item jsonb;
  pct numeric;
  due text;
  total numeric := 0;
  old_sched jsonb := private.purchase_schedule_of(o);
  basis bigint := coalesce(o.total_actual, o.total_estimate);
  k text;
  terms jsonb;
begin
  if o.status not in ('approved', 'ordered', 'received') then raise exception 'PO_BAD_STATUS'; end if;
  if o.pending_amendment_id is not null then raise exception 'PO_AMEND_PENDING'; end if;
  if sched is null or jsonb_typeof(sched) <> 'array' or jsonb_array_length(sched) < 1 or jsonb_array_length(sched) > 12 then raise exception 'PO_SCHEDULE_COUNT'; end if;
  for item in select x from jsonb_array_elements(sched) x loop
    if coalesce(item ->> 'kind', '') not in ('advance', 'prepayment', 'final') then raise exception 'PO_BAD_PAYMENT'; end if;
    begin pct := (item ->> 'pct')::numeric; exception when others then raise exception 'PO_SCHEDULE_PCT'; end;
    if pct is null or pct <= 0 or pct > 100 then raise exception 'PO_SCHEDULE_PCT'; end if;
    due := nullif(btrim(coalesce(item ->> 'due', '')), '');
    if due is not null and (due !~ '^\d{4}-\d{2}-\d{2}$') then raise exception 'PO_SCHEDULE_DUE'; end if;
    if due is not null then begin perform due::date; exception when others then raise exception 'PO_SCHEDULE_DUE'; end; end if;
    if char_length(coalesce(item ->> 'note', '')) > 200 then raise exception 'PO_SCHEDULE_NOTE'; end if;
    total := total + pct;
  end loop;
  if abs(total - 100) > 0.01 then raise exception 'PO_SCHEDULE_TOTAL'; end if;
  -- Xếp theo mốc, giữ thứ tự trong cùng mốc
  normalized := (select jsonb_agg(jsonb_build_object('kind', x ->> 'kind', 'pct', round((x ->> 'pct')::numeric, 2),
      'due', nullif(btrim(coalesce(x ->> 'due', '')), ''), 'note', btrim(coalesce(x ->> 'note', ''))) order by case x ->> 'kind' when 'advance' then 0 when 'prepayment' then 1 else 2 end, n)
    from jsonb_array_elements(sched) with ordinality t(x, n));
  if mode not in ('tnm', 'days') then raise exception 'PO_DUE_DAYS'; end if;
  if mode = 'days' then
    begin days := (p_terms ->> 'paymentDueDays')::integer; exception when others then raise exception 'PO_DUE_DAYS'; end;
    if days is null or days < 1 or days > 365 then
      if private.purchase_schedule_pct(normalized, 'final') > 0 then raise exception 'PO_DUE_DAYS'; end if;
      mode := 'tnm'; days := null;
    end if;
  end if;
  terms := jsonb_build_object('schedule', normalized, 'paymentDueMode', mode, 'paymentDueDays', days);
  if terms = private.purchase_terms_of(o) then raise exception 'PO_AMEND_NO_CHANGE'; end if;
  foreach k in array array['advance', 'prepayment', 'final'] loop
    if p_mode = 'reschedule' then
      if abs(private.purchase_schedule_pct(normalized, k) - private.purchase_schedule_pct(old_sched, k)) > 0.01 then raise exception 'PO_RESCHEDULE_CHANGES_TERMS'; end if;
    elsif round(basis * private.purchase_schedule_pct(normalized, k) / 100) <
      (select coalesce(sum(p.amount), 0) from public.purchase_payments p where p.order_id = o.id and p.kind = k and p.status <> 'rejected') then
      raise exception 'PO_AMEND_BELOW_PAID';
    end if;
  end loop;
  if p_mode <> 'reschedule' and o.status = 'received'
    and private.purchase_schedule_pct(normalized, 'prepayment') > private.purchase_schedule_pct(old_sched, 'prepayment') + 0.01 then raise exception 'PO_PREPAY_TOO_LATE'; end if;
  return terms;
end;
$$;
revoke all on function private.purchase_check_terms(public.purchase_orders, jsonb, text) from public, anon, authenticated;

-- Ghi điều kiện mới lên đơn (đơn đã khóa bằng purchase_lock)
create or replace function private.purchase_apply_terms(p_order uuid, p_terms jsonb)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  sched jsonb := p_terms -> 'schedule';
  adv numeric := private.purchase_schedule_pct(p_terms -> 'schedule', 'advance');
  pre numeric := private.purchase_schedule_pct(p_terms -> 'schedule', 'prepayment');
begin
  update public.purchase_orders set payment_schedule = sched,
    advance_required = adv > 0, advance_pct = nullif(adv, 0), prepay_required = pre > 0, prepay_pct = nullif(pre, 0),
    payment_due_mode = coalesce(p_terms ->> 'paymentDueMode', 'tnm'),
    payment_due_days = case when p_terms ->> 'paymentDueMode' = 'days' then (p_terms ->> 'paymentDueDays')::integer end
  where id = p_order;
end;
$$;
revoke all on function private.purchase_apply_terms(uuid, jsonb) from public, anon, authenticated;

create or replace function private.purchase_terms_text(p_terms jsonb)
returns text
language sql
immutable
set search_path = ''
as $$
  select coalesce(string_agg(case x ->> 'kind' when 'advance' then 'Tạm ứng' when 'prepayment' then 'Trước nhận hàng' else 'Sau nhận hàng' end
    || ' ' || (select case when position('.' in s) > 0 then rtrim(rtrim(s, '0'), '.') else s end from (select ((x ->> 'pct')::numeric)::text as s) v) || '%'
    || coalesce(' (hạn ' || to_char((x ->> 'due')::date, 'DD/MM/YYYY') || ')', ''), ' · ' order by n), '')
  from jsonb_array_elements(coalesce(p_terms -> 'schedule', '[]'::jsonb)) with ordinality t(x, n);
$$;
revoke all on function private.purchase_terms_text(jsonb) from public, anon, authenticated;

-- (1) Đổi hạn / chia đợt: Kế toán, người duyệt, phụ trách dự án, Admin; áp dụng ngay
create or replace function public.purchase_reschedule(p_order uuid, p_terms jsonb, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.purchase_orders := private.purchase_lock(p_order);
  terms jsonb;
  old_terms jsonb;
begin
  if not ((select private.is_purchase_payer()) or (select private.is_purchase_approver()) or (select private.is_admin())
    or (o.project_id is not null and (select private.is_project_lead(o.project_id)))) then raise exception 'FORBIDDEN'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'PO_REASON_REQUIRED'; end if;
  terms := private.purchase_check_terms(o, p_terms, 'reschedule');
  old_terms := private.purchase_terms_of(o);
  perform private.purchase_apply_terms(p_order, terms);
  insert into public.purchase_amendments (order_id, kind, revision, number, reason_kind, reason, old_terms, new_terms, status, uses_chain, requested_by, requested_by_name, decided_at)
  values (p_order, 'reschedule', 0, '', 'other', btrim(p_reason), old_terms, terms, 'approved', false, auth.uid(),
    coalesce((select full_name from public.profiles where id = auth.uid()), ''), now());
  perform private.purchase_log(p_order, 'reschedule', btrim(p_reason) || ' · ' || private.purchase_terms_text(terms));
end;
$$;
revoke all on function public.purchase_reschedule(uuid, jsonb, text) from public, anon;
grant execute on function public.purchase_reschedule(uuid, jsonb, text) to authenticated;

-- (2) Lập phụ lục PO: người lập đơn, người duyệt, Kế toán, phụ trách dự án, Admin
create or replace function public.purchase_amend_request(p_order uuid, p_terms jsonb, p_reason_kind text, p_reason text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  o public.purchase_orders := private.purchase_lock(p_order);
  terms jsonb;
  rev integer;
  no text;
  aid uuid;
begin
  if o.requester_id <> auth.uid() and not (select private.is_purchase_approver()) and not (select private.is_purchase_payer()) and not (select private.is_admin())
    and not (o.project_id is not null and (select private.is_project_lead(o.project_id))) then raise exception 'FORBIDDEN'; end if;
  if coalesce(p_reason_kind, '') not in ('cash', 'supplier', 'other') then raise exception 'BAD_INPUT'; end if;
  if char_length(btrim(coalesce(p_reason, ''))) < 3 then raise exception 'PO_REASON_REQUIRED'; end if;
  terms := private.purchase_check_terms(o, p_terms, 'amendment');
  rev := (select coalesce(max(a.revision), 0) + 1 from public.purchase_amendments a where a.order_id = p_order and a.kind = 'amendment');
  no := coalesce(nullif(btrim(o.po_no), ''), o.code) || '-PL' || lpad(rev::text, 2, '0');
  insert into public.purchase_amendments (order_id, kind, revision, number, reason_kind, reason, old_terms, new_terms, status, uses_chain, requested_by, requested_by_name)
  values (p_order, 'amendment', rev, no, p_reason_kind, btrim(p_reason), private.purchase_terms_of(o), terms, 'submitted', o.uses_chain, auth.uid(),
    coalesce((select full_name from public.profiles where id = auth.uid()), ''))
  returning id into aid;
  update public.purchase_orders set pending_amendment_id = aid where id = p_order;
  if o.uses_chain then perform private.create_steps('amendment', aid, o.project_id); end if;
  perform private.purchase_log(p_order, 'amend_request', no || ' · ' || btrim(p_reason) || ' · ' || private.purchase_terms_text(terms));
  return aid;
end;
$$;
revoke all on function public.purchase_amend_request(uuid, jsonb, text, text) from public, anon;
grant execute on function public.purchase_amend_request(uuid, jsonb, text, text) to authenticated;

-- Duyệt / trả về phụ lục (gọi từ approval_sign hoặc purchase_amend_decide; phụ lục đã khóa)
create or replace function private.purchase_amend_settle(p_amend uuid, p_approve boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  a public.purchase_amendments;
  o public.purchase_orders;
begin
  select * into a from public.purchase_amendments where id = p_amend for update;
  if not found or a.status <> 'submitted' then raise exception 'PO_BAD_STATUS'; end if;
  o := private.purchase_lock(a.order_id);
  if p_approve then
    if o.status not in ('approved', 'ordered', 'received') then raise exception 'PO_BAD_STATUS'; end if;
    perform private.purchase_apply_terms(a.order_id, a.new_terms);
    update public.purchase_orders set terms_revision = a.revision, pending_amendment_id = null where id = a.order_id;
    update public.purchase_amendments set status = 'approved', decided_at = now(), decision_note = btrim(coalesce(p_note, '')) where id = p_amend;
    perform private.purchase_log(a.order_id, 'amend_approve', concat_ws(' · ', a.number, nullif(btrim(coalesce(p_note, '')), ''), private.purchase_terms_text(a.new_terms)));
  else
    update public.purchase_amendments set status = 'rejected', decided_at = now(), decision_note = btrim(coalesce(p_note, '')) where id = p_amend;
    update public.purchase_orders set pending_amendment_id = null where id = a.order_id and pending_amendment_id = p_amend;
    perform private.purchase_log(a.order_id, 'amend_reject', a.number || ' · ' || btrim(coalesce(p_note, '')));
  end if;
end;
$$;
revoke all on function private.purchase_amend_settle(uuid, boolean, text) from public, anon, authenticated;

-- Phụ lục của đơn không đi chuỗi ký (đơn văn phòng): người duyệt đặt hàng quyết
create or replace function public.purchase_amend_decide(p_amend uuid, p_approve boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare a public.purchase_amendments;
begin
  select * into a from public.purchase_amendments where id = p_amend;
  if not found then raise exception 'PO_NOT_FOUND'; end if;
  if a.uses_chain then raise exception 'PO_USE_CHAIN'; end if;
  if not (select private.is_purchase_approver()) then raise exception 'PO_NOT_APPROVER'; end if;
  if not p_approve and char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'PO_REASON_REQUIRED'; end if;
  perform private.purchase_amend_settle(p_amend, p_approve, p_note);
end;
$$;
revoke all on function public.purchase_amend_decide(uuid, boolean, text) from public, anon;
grant execute on function public.purchase_amend_decide(uuid, boolean, text) to authenticated;

-- Rút phụ lục đang chờ ký: người lập phụ lục hoặc Admin
create or replace function public.purchase_amend_cancel(p_amend uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare a public.purchase_amendments;
begin
  select * into a from public.purchase_amendments where id = p_amend for update;
  if not found then raise exception 'PO_NOT_FOUND'; end if;
  if a.status <> 'submitted' then raise exception 'PO_BAD_STATUS'; end if;
  if a.requested_by is distinct from auth.uid() and not (select private.is_admin()) then raise exception 'FORBIDDEN'; end if;
  perform private.purchase_lock(a.order_id);
  update public.purchase_amendments set status = 'cancelled', decided_at = now(), decision_note = btrim(coalesce(p_note, '')) where id = p_amend;
  update public.purchase_orders set pending_amendment_id = null where id = a.order_id and pending_amendment_id = p_amend;
  perform set_config('app.skip_notify', '1', true);
  delete from public.approval_steps where doc_type = 'amendment' and doc_id = p_amend;
  perform set_config('app.skip_notify', '', true);
  perform private.purchase_log(a.order_id, 'amend_cancel', concat_ws(' · ', a.number, nullif(btrim(coalesce(p_note, '')), '')));
end;
$$;
revoke all on function public.purchase_amend_cancel(uuid, text) from public, anon;
grant execute on function public.purchase_amend_cancel(uuid, text) to authenticated;

-- Hủy đơn khi phụ lục đang chờ ký: rút luôn phụ lục, xóa các bước ký còn treo
create or replace function private.purchase_cancel_pending_amendment()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'cancelled' and old.status <> 'cancelled' and old.pending_amendment_id is not null then
    update public.purchase_amendments set status = 'cancelled', decided_at = now(), decision_note = 'Đơn bị hủy' where id = old.pending_amendment_id and status = 'submitted';
    perform set_config('app.skip_notify', '1', true);
    delete from public.approval_steps where doc_type = 'amendment' and doc_id = old.pending_amendment_id;
    perform set_config('app.skip_notify', '', true);
    new.pending_amendment_id := null;
  end if;
  return new;
end;
$$;
drop trigger if exists purchase_orders_cancel_amendment on public.purchase_orders;
create trigger purchase_orders_cancel_amendment before update of status on public.purchase_orders
  for each row execute function private.purchase_cancel_pending_amendment();

-- Hoàn tất: không khi phụ lục đang chờ ký
create or replace function private.purchase_block_complete_amending()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'completed' and old.status <> 'completed' and new.pending_amendment_id is not null then raise exception 'PO_AMEND_PENDING'; end if;
  return new;
end;
$$;
drop trigger if exists purchase_orders_complete_amending on public.purchase_orders;
create trigger purchase_orders_complete_amending before update of status on public.purchase_orders
  for each row execute function private.purchase_block_complete_amending();

-- Phiếu phụ lục trong các danh sách ký, thông báo, bảng duyệt
create or replace function private.can_view_step_doc(p_type text, p_doc uuid, p_project uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'budget' then p_project is not null and (select private.can_see_budget(p_project))
    when 'purchase' then (select private.can_view_purchase(p_doc))
    when 'payment' then exists (select 1 from public.purchase_payments p where p.id = p_doc and (select private.can_view_purchase(p.order_id)))
    when 'amendment' then exists (select 1 from public.purchase_amendments a where a.id = p_doc and (select private.can_view_purchase(a.order_id)))
    when 'explanatory' then p_project is not null and (select private.can_see_budget(p_project))
    when 'contract' then p_project is not null and (select private.can_see_budget(p_project))
    when 'material' then p_project is not null and (select private.can_view_material(p_project))
    else false end;
$$;

create or replace function private.step_doc_title(p_type text, p_doc uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(case p_type
    when 'purchase' then (select o.code || ' · ' || o.title from public.purchase_orders o where o.id = p_doc)
    when 'payment' then (select pp.rfp_no || ' · ' || o.code || ' · ' || o.title from public.purchase_payments pp join public.purchase_orders o on o.id = pp.order_id where pp.id = p_doc)
    when 'amendment' then (select a.number || ' · ' || o.title || ' · ' || private.purchase_terms_text(a.new_terms) from public.purchase_amendments a join public.purchase_orders o on o.id = a.order_id where a.id = p_doc)
    when 'explanatory' then (select r.number || ' · ' || left(r.explanation, 60) from public.explanatory_reports r where r.id = p_doc)
    when 'material' then (select m.number from public.material_requests m where m.id = p_doc)
    when 'contract' then (select 'Xác nhận dự án lần ' || k.revision from public.project_contracts k where k.id = p_doc)
    else (select 'Ngân sách ' || b.number from public.project_budget_sheets b where b.id = p_doc) end, '');
$$;

create or replace function private.step_doc_creator(p_type text, p_doc uuid)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'purchase' then (select o.requester_id from public.purchase_orders o where o.id = p_doc)
    when 'payment' then (select pp.requested_by from public.purchase_payments pp where pp.id = p_doc)
    when 'amendment' then (select a.requested_by from public.purchase_amendments a where a.id = p_doc)
    when 'explanatory' then (select r.created_by from public.explanatory_reports r where r.id = p_doc)
    when 'material' then (select m.requester_id from public.material_requests m where m.id = p_doc)
    when 'contract' then (select k.created_by from public.project_contracts k where k.id = p_doc)
    else (select b.created_by from public.project_budget_sheets b where b.id = p_doc) end;
$$;

create or replace function private.step_doc_link(p_type text, p_doc uuid, p_project uuid)
returns text
language sql
stable
security definer
set search_path = ''
as $$
  select case p_type
    when 'purchase' then '/dat-hang/' || p_doc::text
    when 'payment' then '/dat-hang/' || coalesce((select pp.order_id::text from public.purchase_payments pp where pp.id = p_doc), '')
    when 'amendment' then '/dat-hang/' || coalesce((select a.order_id::text from public.purchase_amendments a where a.id = p_doc), '')
    when 'material' then case when p_project is null then '/dat-hang?muc=yeu-cau-vat-tu' else '/du-an/' || p_project::text || '?muc=yeu-cau-vat-tu' end
    else case when p_project is null then '' else '/du-an/' || p_project::text || '?muc=' || case p_type
      when 'contract' then 'hop-dong' when 'explanatory' then 'bao-cao-giai-thich' else 'ngan-sach' end end
  end;
$$;

-- Ký phụ lục PO theo chuỗi: Lãnh đạo ký xong thì áp dụng điều kiện mới; trả về thì đơn giữ điều kiện cũ
create or replace function public.approval_sign(p_step uuid, p_approve boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  st public.approval_steps;
  cur uuid;
  o public.purchase_orders;
  pay public.purchase_payments;
  am public.purchase_amendments;
  chk record;
  decides boolean;
  who text := coalesce((select full_name from public.profiles where id = auth.uid()), '');
begin
  select * into st from public.approval_steps where id = p_step for update;
  if not found then raise exception 'STEP_NOT_FOUND'; end if;
  if exists (select 1 from public.approval_steps where doc_type = st.doc_type and doc_id = st.doc_id and result = 'returned') then raise exception 'STEP_NOT_CURRENT'; end if;
  select id into cur from public.approval_steps where doc_type = st.doc_type and doc_id = st.doc_id and result = 'pending' order by seq limit 1;
  if cur is distinct from st.id then raise exception 'STEP_NOT_CURRENT'; end if;
  if not (select private.can_sign_step(st.role, st.project_id, st.assignee_employee_id)) then raise exception 'STEP_NOT_YOURS'; end if;
  if not p_approve and char_length(btrim(coalesce(p_note, ''))) < 3 then raise exception 'PO_REASON_REQUIRED'; end if;
  decides := st.role = 'leader' and not exists (select 1 from public.approval_steps x where x.doc_type = st.doc_type and x.doc_id = st.doc_id
    and x.role = 'leader' and x.result = 'pending' and x.id <> st.id);

  if st.doc_type = 'purchase' then
    o := private.purchase_lock(st.doc_id);
    if o.status <> 'submitted' then raise exception 'PO_BAD_STATUS'; end if;
  elsif st.doc_type = 'payment' then
    select * into pay from public.purchase_payments where id = st.doc_id for update;
    if not found or pay.status <> 'requested' then raise exception 'PO_BAD_STATUS'; end if;
    perform private.purchase_lock(pay.order_id);
  elsif st.doc_type = 'amendment' then
    select * into am from public.purchase_amendments where id = st.doc_id;
    if not found or am.status <> 'submitted' then raise exception 'PO_BAD_STATUS'; end if;
  elsif st.doc_type = 'explanatory' then
    if not exists (select 1 from public.explanatory_reports where id = st.doc_id and status = 'submitted') then raise exception 'EXP_BAD_STATUS'; end if;
  elsif st.doc_type = 'material' then
    if not exists (select 1 from public.material_requests where id = st.doc_id and status = 'submitted') then raise exception 'MR_BAD_STATUS'; end if;
  elsif st.doc_type = 'contract' then
    if not exists (select 1 from public.project_contracts where id = st.doc_id and status in ('submitted', 'approved')) then raise exception 'CONTRACT_BAD_STATUS'; end if;
  elsif not exists (select 1 from public.project_budget_sheets where id = st.doc_id and status = 'submitted') then
    raise exception 'BUDGET_BAD_STATUS';
  end if;

  update public.approval_steps set result = case when p_approve then 'signed' else 'returned' end, signer_id = auth.uid(), signer_name = who,
    note = btrim(coalesce(p_note, '')), acted_at = now() where id = p_step;

  if not p_approve then
    if st.doc_type = 'purchase' then
      update public.purchase_orders set status = 'rejected', decision_note = btrim(p_note) where id = st.doc_id;
      perform private.purchase_log(st.doc_id, 'reject', btrim(p_note));
    elsif st.doc_type = 'payment' then
      update public.purchase_payments set status = 'rejected', decision_note = btrim(p_note) where id = st.doc_id;
      perform private.purchase_log(pay.order_id, 'payment_reject:' || pay.kind, pay.rfp_no || ' · ' || btrim(p_note));
    elsif st.doc_type = 'amendment' then
      perform private.purchase_amend_settle(st.doc_id, false, p_note);
    elsif st.doc_type = 'explanatory' then
      update public.explanatory_reports set status = 'rejected' where id = st.doc_id;
    elsif st.doc_type = 'material' then
      update public.material_requests set status = 'rejected' where id = st.doc_id;
    elsif st.doc_type = 'contract' then
      update public.project_contracts set status = 'rejected' where id = st.doc_id;
    else
      update public.project_budget_sheets set status = 'rejected' where id = st.doc_id;
    end if;
    return;
  end if;

  if st.doc_type = 'purchase' then
    perform private.purchase_log(st.doc_id, 'sign:' || st.role, btrim(coalesce(p_note, '')));
    if decides then
      select * into chk from public.purchase_budget_check(o.project_id, o.budget_code, o.id);
      if chk.sheet_id is null or chk.budget_a - (chk.ordered_b + o.total_estimate) < 0 then raise exception 'PO_OVER_BUDGET'; end if;
      update public.purchase_orders set status = 'approved', approved_by = auth.uid(), approved_at = now(), budget_a = chk.budget_a, budget_b = chk.ordered_b,
        budget_sheet_id = chk.sheet_id, decision_note = btrim(coalesce(p_note, '')) where id = st.doc_id;
      perform private.purchase_log(st.doc_id, 'approve', btrim(coalesce(p_note, '')));
    end if;
  elsif st.doc_type = 'payment' then
    if decides then
      update public.purchase_payments set status = 'approved', approved_by = auth.uid(), approved_at = now(), decision_note = btrim(coalesce(p_note, '')) where id = st.doc_id;
      perform private.purchase_log(pay.order_id, 'payment_approve:' || pay.kind, pay.rfp_no || ' · ' || pay.amount::text || ' đ');
    else
      perform private.purchase_log(pay.order_id, 'payment_sign:' || st.role, pay.rfp_no);
    end if;
  elsif st.doc_type = 'amendment' then
    if decides then perform private.purchase_amend_settle(st.doc_id, true, p_note);
    else perform private.purchase_log(am.order_id, 'amend_sign:' || st.role, am.number);
    end if;
  elsif st.doc_type = 'explanatory' then
    if decides then
      perform private.explanatory_approve(st.doc_id);
      perform private.log_event('explanatory.approve', 'explanatory_report', st.doc_id::text, '{}'::jsonb);
    end if;
  elsif st.doc_type = 'material' then
    if decides then update public.material_requests set status = 'approved', approved_at = now() where id = st.doc_id; end if;
  elsif st.doc_type = 'contract' then
    if decides then
      update public.project_contracts set status = 'superseded' where project_id = st.project_id and status = 'approved' and id <> st.doc_id;
      update public.project_contracts set status = 'approved', approved_at = now() where id = st.doc_id;
      perform private.log_event('contract.approve', 'project_contract', st.doc_id::text, '{}'::jsonb);
    end if;
  elsif decides then
    perform private.budget_sheet_approve(st.doc_id);
    perform private.log_event('budget.approve', 'project_budget_sheet', st.doc_id::text, '{}'::jsonb);
  end if;
end;
$$;

create or replace function public.my_approvals()
returns table (step_id uuid, doc_type text, doc_id uuid, project_id uuid, project_code text, title text, amount bigint, role text, target_date date, order_id uuid)
language sql
stable
security definer
set search_path = ''
as $$
  with cur as (
    select distinct on (s.doc_type, s.doc_id) s.*
    from public.approval_steps s
    where s.result = 'pending'
      and not exists (select 1 from public.approval_steps r where r.doc_type = s.doc_type and r.doc_id = s.doc_id and r.result = 'returned')
    order by s.doc_type, s.doc_id, s.seq
  )
  select c.id, c.doc_type, c.doc_id, c.project_id, p.code,
    case c.doc_type
      when 'purchase' then (select o.code || ' · ' || o.title from public.purchase_orders o where o.id = c.doc_id)
      when 'payment' then (select pp.rfp_no || ' · ' || o.code || ' · ' || o.title from public.purchase_payments pp join public.purchase_orders o on o.id = pp.order_id where pp.id = c.doc_id)
      when 'amendment' then private.step_doc_title('amendment', c.doc_id)
      when 'explanatory' then (select r.number || ' · ' || left(r.explanation, 60) from public.explanatory_reports r where r.id = c.doc_id)
      when 'material' then (select m.number || ' · ' || (select count(*) from public.material_request_items i where i.request_id = m.id) || ' dòng vật tư' from public.material_requests m where m.id = c.doc_id)
      when 'contract' then (select 'Xác nhận dự án lần ' || k.revision from public.project_contracts k where k.id = c.doc_id)
      else 'Ngân sách ' || (select b.number from public.project_budget_sheets b where b.id = c.doc_id) end,
    case c.doc_type
      when 'purchase' then (select o.total_estimate from public.purchase_orders o where o.id = c.doc_id)
      when 'payment' then (select pp.amount + pp.vat_amount from public.purchase_payments pp where pp.id = c.doc_id)
      when 'amendment' then (select coalesce(o.total_actual, o.total_estimate) from public.purchase_amendments a join public.purchase_orders o on o.id = a.order_id where a.id = c.doc_id)
      when 'explanatory' then (select greatest(coalesce(sum(l.ordered_b + l.needed_c - l.budget_a), 0), 0)::bigint from public.explanatory_report_lines l where l.report_id = c.doc_id)
      when 'material' then 0::bigint
      when 'contract' then (select k.confirmed_value from public.project_contracts k where k.id = c.doc_id)
      else (select coalesce(sum(l.budget), 0)::bigint from public.project_budget_lines l where l.sheet_id = c.doc_id) end,
    c.role, c.target_date,
    case c.doc_type when 'payment' then (select pp.order_id from public.purchase_payments pp where pp.id = c.doc_id)
      when 'amendment' then (select a.order_id from public.purchase_amendments a where a.id = c.doc_id) end
  from cur c left join public.projects p on p.id = c.project_id
  where (select private.can_sign_step(c.role, c.project_id, c.assignee_employee_id))
  order by c.target_date, c.doc_type;
$$;

create or replace function private.approval_steps_notify()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  cur public.approval_steps;
  label text := case new.doc_type
    when 'budget' then 'Ngân sách (P-COST-03)' when 'purchase' then 'Đơn đặt hàng (P-CC-07)' when 'payment' then 'Đề nghị thanh toán (P-CF-03)'
    when 'explanatory' then 'Báo cáo giải thích (P-COST-05)' when 'material' then 'Yêu cầu vật tư (P-COST-08)' when 'contract' then 'Xác nhận dự án (P-COST-01)' when 'amendment' then 'Phụ lục PO đổi điều kiện thanh toán' else new.doc_type end;
  role_label text;
  doc_title text;
  pcode text;
  link text;
  creator uuid;
begin
  if coalesce(current_setting('app.skip_notify', true), '') = '1' then return null; end if;
  doc_title := private.step_doc_title(new.doc_type, new.doc_id);
  pcode := coalesce((select p.code from public.projects p where p.id = new.project_id), '');
  link := private.step_doc_link(new.doc_type, new.doc_id, new.project_id);
  if tg_op = 'UPDATE' and new.result = 'returned' and old.result <> 'returned' then
    creator := private.step_doc_creator(new.doc_type, new.doc_id);
    if creator is not null then
      insert into public.user_notifications (user_id, kind, step_id, doc_type, doc_id, project_id, title, body, link)
      values (creator, 'approval_returned', new.id, new.doc_type, new.doc_id, new.project_id, 'Phiếu bị trả về: ' || label,
        concat_ws(' · ', nullif(pcode, ''), nullif(doc_title, ''), nullif(new.signer_name, ''), nullif(new.note, '')), link)
      on conflict do nothing;
    end if;
    return null;
  end if;
  if tg_op = 'UPDATE' and new.result = 'signed' and old.result <> 'signed' and new.role = 'leader'
     and not exists (select 1 from public.approval_steps x where x.doc_type = new.doc_type and x.doc_id = new.doc_id and x.role = 'leader' and x.result = 'pending') then
    creator := private.step_doc_creator(new.doc_type, new.doc_id);
    if creator is not null and creator is distinct from new.signer_id then
      insert into public.user_notifications (user_id, kind, step_id, doc_type, doc_id, project_id, title, body, link)
      values (creator, 'approval_approved', new.id, new.doc_type, new.doc_id, new.project_id, 'Đã duyệt: ' || label,
        concat_ws(' · ', nullif(pcode, ''), nullif(doc_title, ''), nullif(new.signer_name, '')), link)
      on conflict do nothing;
    end if;
  end if;

  if exists (select 1 from public.approval_steps r where r.doc_type = new.doc_type and r.doc_id = new.doc_id and r.result = 'returned') then return null; end if;
  select * into cur from public.approval_steps s where s.doc_type = new.doc_type and s.doc_id = new.doc_id and s.result = 'pending' order by s.seq limit 1;
  if not found then return null; end if;
  role_label := case cur.role when 'pic' then 'Phụ trách' when 'technical' then 'P. Kỹ thuật' when 'material' then 'P. Vật tư' when 'warehouse' then 'Kho' when 'accounting' then 'Kế toán'
    when 'leader' then 'Lãnh đạo' when 'admin_office' then 'Hành chánh' else cur.role end;
  insert into public.user_notifications (user_id, kind, step_id, doc_type, doc_id, project_id, title, body, link)
  select u, 'approval_pending', cur.id, cur.doc_type, cur.doc_id, cur.project_id, 'Cần bạn duyệt: ' || label,
    concat_ws(' · ', nullif(pcode, ''), nullif(doc_title, ''), 'ký với vai trò ' || role_label, 'hạn ' || to_char(cur.target_date, 'DD/MM/YYYY')), link
  from private.step_holder_users(cur.role, cur.project_id, cur.assignee_employee_id) u
  where u is distinct from auth.uid()
  on conflict do nothing;
  return null;
end;
$$;

create or replace function public.approval_remind(p_step uuid, p_note text default '')
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  cur public.approval_steps;
  first_pending uuid;
  label text;
  role_label text;
  pcode text;
  sender text;
  sent integer;
begin
  if auth.uid() is null then raise exception 'FORBIDDEN'; end if;
  select * into cur from public.approval_steps where id = p_step;
  if cur.id is null or cur.result <> 'pending' then raise exception 'REMIND_NOT_PENDING'; end if;
  if exists (select 1 from public.approval_steps r where r.doc_type = cur.doc_type and r.doc_id = cur.doc_id and r.result = 'returned') then raise exception 'REMIND_NOT_PENDING'; end if;
  select s.id into first_pending from public.approval_steps s where s.doc_type = cur.doc_type and s.doc_id = cur.doc_id and s.result = 'pending' order by s.seq limit 1;
  if first_pending is distinct from cur.id then raise exception 'REMIND_NOT_PENDING'; end if;
  if not (
    private.step_doc_creator(cur.doc_type, cur.doc_id) = auth.uid()
    or (select private.is_admin()) or (select private.is_director())
    or (cur.project_id is not null and (select private.is_project_insider(cur.project_id)))
  ) then raise exception 'FORBIDDEN'; end if;
  if exists (select 1 from public.user_notifications n where n.step_id = cur.id and n.kind = 'approval_reminder' and n.created_at > now() - interval '30 minutes') then
    raise exception 'REMIND_TOO_SOON';
  end if;

  label := case cur.doc_type
    when 'budget' then 'Ngân sách (P-COST-03)' when 'purchase' then 'Đơn đặt hàng (P-CC-07)' when 'payment' then 'Đề nghị thanh toán (P-CF-03)'
    when 'explanatory' then 'Báo cáo giải thích (P-COST-05)' when 'material' then 'Yêu cầu vật tư (P-COST-08)' when 'contract' then 'Xác nhận dự án (P-COST-01)' when 'amendment' then 'Phụ lục PO đổi điều kiện thanh toán' else cur.doc_type end;
  role_label := case cur.role when 'pic' then 'Phụ trách' when 'technical' then 'P. Kỹ thuật' when 'material' then 'P. Vật tư' when 'warehouse' then 'Kho' when 'accounting' then 'Kế toán'
    when 'leader' then 'Lãnh đạo' when 'admin_office' then 'Hành chánh' else cur.role end;
  pcode := coalesce((select p.code from public.projects p where p.id = cur.project_id), '');
  sender := coalesce((select nullif(pr.full_name, '') from public.profiles pr where pr.id = auth.uid()), '');

  -- Thay lời nhắc cũ (khóa duy nhất user_id + step_id + kind) để chuông hiện lại như mới
  delete from public.user_notifications n where n.step_id = cur.id and n.kind = 'approval_reminder';
  insert into public.user_notifications (user_id, kind, step_id, doc_type, doc_id, project_id, title, body, link)
  select u, 'approval_reminder', cur.id, cur.doc_type, cur.doc_id, cur.project_id, 'GẤP: nhắc ký ' || label,
    concat_ws(' · ', nullif(pcode, ''), nullif(private.step_doc_title(cur.doc_type, cur.doc_id), ''), 'ký với vai trò ' || role_label,
      'hạn ' || to_char(cur.target_date, 'DD/MM/YYYY'), nullif('người nhắc: ' || sender, 'người nhắc: '), nullif(left(trim(coalesce(p_note, '')), 300), '')),
    private.step_doc_link(cur.doc_type, cur.doc_id, cur.project_id)
  from private.step_holder_users(cur.role, cur.project_id, cur.assignee_employee_id) u
  where u is distinct from auth.uid()
  on conflict do nothing;
  get diagnostics sent = row_count;
  if sent = 0 then raise exception 'REMIND_NO_SIGNER'; end if;
  return sent;
end;
$$;

-- Đề nghị tạm ứng / thanh toán: chặn khi phụ lục PO đang chờ ký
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
