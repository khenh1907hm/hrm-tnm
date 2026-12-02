-- 1) TNM0135 chỉ duyệt đầu (Kiểm soát đầu vào), không giữ chức danh Kế toán nữa
update public.procurement_settings s
  set departments = jsonb_set(s.departments, '{accounting}', (s.departments -> 'accounting') - e.id)
  from public.employees e
  where s.id = 1 and e.code = 'TNM0135' and (s.departments -> 'accounting') ? e.id;

-- 2) Màn Mua hàng trên điện thoại cho mọi vai trò: đơn tôi lập, dự án tôi được đặt mua (kèm mã ngân sách đang dùng)
create or replace function public.my_purchase_home()
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'can_request', (select private.can_request_purchase('office', null)),
    'orders', coalesce((select jsonb_agg(to_jsonb(x) order by x.created_at desc) from (
      select o.id, coalesce(nullif(o.po_no, ''), o.code) as code, o.kind, o.title, o.supplier, coalesce(j.code, 'VP') as project_code, o.status,
        coalesce(o.total_actual, o.total_estimate, 0) as total, o.decision_note, o.needed_by, o.expected_delivery, o.created_at,
        o.uses_chain, o.po_issued_at is not null as issued, o.stocked_at is not null as stocked, o.docs_collected_at is not null as docs_done,
        (select s.role from public.approval_steps s where s.doc_type = 'purchase' and s.doc_id = o.id and s.result = 'pending' order by s.seq limit 1) as waiting_role
      from public.purchase_orders o left join public.projects j on j.id = o.project_id
      where o.requester_id = (select auth.uid())
      order by o.created_at desc limit 40) x), '[]'::jsonb),
    'projects', coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'code', p.code, 'name', p.name, 'site', p.site,
        'budgets', coalesce((select jsonb_agg(jsonb_build_object('code', l.code, 'name', c.name) order by l.code)
          from public.project_budget_lines l join public.cost_codes c on c.code = l.code
          where l.budget > 0 and l.sheet_id = (select s.id from public.project_budget_sheets s where s.project_id = p.id and s.status = 'approved' order by s.revision desc limit 1)), '[]'::jsonb)) order by p.code)
      from public.projects p
      where p.status not in ('done', 'archived') and (select private.can_buy_project(p.id)) and (select private.can_request_purchase('project', p.id))), '[]'::jsonb));
$$;
revoke all on function public.my_purchase_home() from public, anon;
grant execute on function public.my_purchase_home() to authenticated;

-- 3) Sửa lỗi: chính sách "thêm nháp" gọi private.can_buy_project nhưng người dùng chưa được chạy hàm này
--    (mọi lần lập đơn mới đều báo "permission denied for function can_buy_project")
grant execute on function private.can_buy_project(uuid) to authenticated;
