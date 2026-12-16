-- Duyệt báo cáo giải thích: giữ nguyên bản ngân sách cũ, tạo bản mới mang số điều chỉnh
create or replace function private.explanatory_approve(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  r public.explanatory_reports;
  prev public.project_budget_sheets;
  rev smallint;
  sid uuid;
begin
  select * into r from public.explanatory_reports where id = p_id for update;
  select * into prev from public.project_budget_sheets where project_id = r.project_id and status = 'approved' order by revision desc limit 1 for update;
  if prev.id is null then raise exception 'PO_NO_BUDGET'; end if;
  if exists (select 1 from public.explanatory_report_lines l where l.report_id = p_id and l.ordered_b + l.needed_c <> l.budget_a) then
    select max(revision) + 1 into rev from public.project_budget_sheets where project_id = r.project_id;
    insert into public.project_budget_sheets (project_id, revision, number, status, confirmation, exchange_rate, quote_no, offer_price, contract_value, note, created_by, submitted_at, approved_at)
    values (r.project_id, rev, (select code from public.projects where id = r.project_id) || '-' || lpad(rev::text, 2, '0'), 'superseded',
      prev.confirmation, prev.exchange_rate, prev.quote_no, prev.offer_price, prev.contract_value, 'Điều chỉnh theo ' || r.number, auth.uid(), now(), now())
    returning id into sid;
    insert into public.project_budget_lines (sheet_id, code, nett, budget, supplier, contingency, remark)
    select sid, code, nett, budget, supplier, contingency, remark from public.project_budget_lines where sheet_id = prev.id;
    insert into public.project_budget_lines (sheet_id, code, budget, remark)
    select sid, l.code, l.ordered_b + l.needed_c, 'Điều chỉnh theo ' || r.number
    from public.explanatory_report_lines l where l.report_id = p_id and l.ordered_b + l.needed_c <> l.budget_a
    on conflict (sheet_id, code) do update set budget = excluded.budget,
      remark = btrim(public.project_budget_lines.remark || ' ' || excluded.remark);
    perform private.budget_sheet_approve(sid);
  end if;
  update public.explanatory_reports set status = 'approved', approved_at = now() where id = p_id;
end;
$$;

-- Phiếu giải thích: tiêu đề là mã + tên dự án, nội dung dạng bảng
do $mig$
declare d text; a text; s int; e int;
begin
  a := $q$(select r.number || ' · ' || left(r.explanation, 60) from public.explanatory_reports r where r.id = $q$;
  d := pg_get_functiondef('private.step_doc_title(text,uuid)'::regprocedure);
  if position(a || 'p_doc)' in d) = 0 then raise exception 'unexpected step_doc_title'; end if;
  execute replace(d, a || 'p_doc)', '(select j.code || '' · '' || j.name from public.explanatory_reports r join public.projects j on j.id = r.project_id where r.id = p_doc)');
  d := pg_get_functiondef('public.my_approvals()'::regprocedure);
  if position(a || 'c.doc_id)' in d) = 0 then raise exception 'unexpected my_approvals'; end if;
  execute replace(d, a || 'c.doc_id)', '(select j.code || '' · '' || j.name from public.explanatory_reports r join public.projects j on j.id = r.project_id where r.id = c.doc_id)');

  d := pg_get_functiondef('public.approval_doc_detail(text,uuid)'::regprocedure);
  s := position($q$select coalesce(jsonb_agg(jsonb_build_object('title', 'Mã ' || l.code, 'sub', 'Ngân sách '$q$ in d);
  e := position('into items, totals from public.explanatory_report_lines l where l.report_id = x.id;' in d);
  if s = 0 or e = 0 then raise exception 'unexpected approval_doc_detail'; end if;
  e := e + length('into items, totals from public.explanatory_report_lines l where l.report_id = x.id;');
  d := substr(d, 1, s - 1) || 'tbl := private.explanatory_table(x.id);' || substr(d, e);
  d := replace(d, 'found_doc boolean := false;', 'found_doc boolean := false; tbl jsonb;');
  d := replace(d, $q$'items', items, 'totals', totals,$q$, $q$'items', items, 'table', tbl, 'totals', totals,$q$);
  execute d;
end $mig$;

create or replace function private.explanatory_table(p_id uuid)
returns jsonb language sql stable security definer set search_path = ''
as $$
  with seen as (
    select (select private.can_see_code_balance(r.project_id)) as ok from public.explanatory_reports r
    where r.id = p_id and (select private.can_view_explanatory(p_id))
  ),
  l as (select code, budget_a a, ordered_b b, needed_c c, ordered_b + needed_c d, ordered_b + needed_c - budget_a e from public.explanatory_report_lines where report_id = p_id),
  t as (select coalesce(sum(a), 0) a, coalesce(sum(b), 0) b, coalesce(sum(c), 0) c, coalesce(sum(d), 0) d, coalesce(sum(e), 0) e from l)
  select case when seen.ok then jsonb_build_object(
      'columns', jsonb_build_array('Mã', 'Ngân sách cũ', 'Đã đặt', 'Cần đặt', 'Ngân sách mới', 'Chênh lệch'),
      'rows', (select coalesce(jsonb_agg(jsonb_build_array(l.code, private.vnd(l.a), private.vnd(l.b), private.vnd(l.c), private.vnd(l.d),
        case when l.e < 0 then '(' || private.vnd(-l.e) || ')' else private.vnd(l.e) end) order by l.code), '[]') from l),
      'foot', (select jsonb_build_array('Tổng', private.vnd(t.a), private.vnd(t.b), private.vnd(t.c), private.vnd(t.d),
        case when t.e < 0 then '(' || private.vnd(-t.e) || ')' else private.vnd(t.e) end) from t))
    else jsonb_build_object(
      'columns', jsonb_build_array('Mã', 'Ngân sách cũ', 'Cần đặt'),
      'rows', (select coalesce(jsonb_agg(jsonb_build_array(l.code, private.vnd(l.a), private.vnd(l.c)) order by l.code), '[]') from l),
      'foot', (select jsonb_build_array('Tổng', private.vnd(t.a), private.vnd(t.c)) from t)) end
  from seen;
$$;
revoke all on function private.explanatory_table(uuid) from public, anon;
grant execute on function private.explanatory_table(uuid) to authenticated;
