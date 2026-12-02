-- Chạy thử mua hàng với nhiều vai trò cùng lúc (tự hoàn tác: kết thúc bằng lỗi SMOKE_RESULT nên không lưu gì).
-- Đăng nhập giả từng người theo mã nhân viên đang giữ chức danh; người chưa có tài khoản được tạo tạm trong lần chạy.
do $$
declare
  r text := '';
  who jsonb := '{}'::jsonb;
  c text; uid uuid; emp text; rec record; st record; signed text;
  pid uuid; bcode text; oid uuid; pay uuid;
  order_of text[] := array['TNM0135', 'TNM0138', 'TNM0255', 'TNM0002', 'TNM0139', 'TNM0613'];
  bad int := 0;
begin
  perform set_config('app.skip_notify', '1', true);
  foreach c in array array['TNM0374', 'TNM0138', 'TNM0255', 'TNM0002', 'TNM0135', 'TNM0139', 'TNM0613'] loop
    select e.id into emp from public.employees e where e.code = c;
    select p.id into uid from public.profiles p where p.employee_id = emp;
    if uid is null then
      uid := gen_random_uuid();
      insert into auth.users (id, instance_id, aud, role, email) values (uid, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated', lower(c) || '@smoke.invalid');
      insert into public.profiles (id, role, full_name) values (uid, 'employee', c) on conflict (id) do nothing;
      update public.profiles set role = 'employee', permissions = null, employee_id = emp, full_name = c where id = uid;
      r := r || chr(10) || '(tạo tạm tài khoản ' || c || ')';
    end if;
    who := who || jsonb_build_object(c, uid);
  end loop;

  -- 1) Quyền và màn hình điện thoại của từng người
  for rec in select x.key as k, x.value #>> '{}' as u from jsonb_each(who) x loop
    perform set_config('request.jwt.claims', jsonb_build_object('sub', rec.u, 'role', 'authenticated')::text, true);
    r := r || chr(10) || rec.k || ' ' || (select p.role || ' ' || p.positions::text from public.profiles p where p.id = rec.u::uuid)
      || ' | quyền: ' || coalesce((select string_agg(a, ',') from unnest(array['employees.view', 'projects.view', 'projects.manage', 'projects.finance', 'purchases.view', 'purchases.pay', 'purchases.approve', 'tools']) a where private.has_access(a)), '')
      || ' | app: ' || coalesce((select string_agg(x, ',') from jsonb_array_elements_text(public.my_mobile_features() -> 'features') x), '-')
      || ' | báo cáo: ' || coalesce((select string_agg(x ->> 'key', ',') from jsonb_array_elements(public.my_role_report()) x), '-');
  end loop;

  -- 2) Phòng Kỹ thuật lập đơn dự án
  select s.project_id, l.code into pid, bcode from public.project_budget_sheets s join public.project_budget_lines l on l.sheet_id = s.id
    join public.projects j on j.id = s.project_id
    where s.status = 'approved' and j.code = 'TEST001' and l.budget > 1000000 order by l.budget desc limit 1;
  if pid is null then raise exception 'SMOKE_RESULT không có ngân sách thử'; end if;
  perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0374', 'role', 'authenticated')::text, true);
  r := r || chr(10) || 'Kỹ thuật mua cho dự án: ' || private.can_buy_project(pid)::text;
  insert into public.purchase_orders (code, kind, project_id, title, requester_id, requester_name, supplier, budget_code, needed_by)
    values ('SMOKE-' || substr(gen_random_uuid()::text, 1, 8), 'project', pid, 'Chạy thử vai trò', (who ->> 'TNM0374')::uuid, 'x', 'NCC thử', bcode, current_date + 7) returning id into oid;
  insert into public.purchase_items (order_id, name, unit, quantity, unit_price) values (oid, 'Vật tư A', 'cái', 10, 1000);
  insert into public.purchase_attachments (order_id, kind, path, file_name, size_bytes, uploaded_by, uploaded_by_name)
    values (oid, 'signed_quote', oid || '/q.pdf', 'q.pdf', 1, (who ->> 'TNM0374')::uuid, 'x');
  perform public.purchase_submit(oid);
  begin
    perform public.purchase_collect_docs(oid, ''); r := r || chr(10) || 'SAI: thu chứng từ khi chưa duyệt'; bad := bad + 1;
  exception when others then r := r || chr(10) || 'Thu chứng từ khi chưa duyệt: ' || sqlerrm; end;

  -- Ký đơn: mỗi bước thử lần lượt từng người
  for i in 1..12 loop
    select * into st from public.approval_steps where doc_type = 'purchase' and doc_id = oid and result = 'pending' order by seq limit 1;
    exit when not found;
    signed := null;
    foreach c in array order_of loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> c, 'role', 'authenticated')::text, true);
      begin
        perform public.approval_sign(st.id, true, ''); signed := c;
      exception when others then null; end;
      exit when signed is not null;
    end loop;
    r := r || chr(10) || 'Ký đơn bước ' || st.role || ': ' || coalesce(signed, 'KHÔNG AI KÝ ĐƯỢC');
    exit when signed is null;
  end loop;
  r := r || chr(10) || 'Trạng thái đơn: ' || (select status from public.purchase_orders where id = oid);

  perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0374', 'role', 'authenticated')::text, true);
  begin
    perform public.purchase_collect_docs(oid, ''); r := r || chr(10) || 'SAI: thu chứng từ khi chưa phát hành PO'; bad := bad + 1;
  exception when others then r := r || chr(10) || 'Thu chứng từ chưa có PO: ' || sqlerrm; end;
  r := r || chr(10) || 'PO: ' || public.purchase_issue_po(oid, 'NCC thử', '');
  insert into public.purchase_attachments (order_id, kind, path, file_name, size_bytes, uploaded_by, uploaded_by_name)
    values (oid, 'quality', oid || '/cocq.pdf', 'cocq.pdf', 1, (who ->> 'TNM0374')::uuid, 'x');
  perform public.purchase_collect_docs(oid, 'NCC gửi CO/CQ trước');
  r := r || chr(10) || 'Thu chứng từ trước khi nhận hàng: OK';
  begin
    perform public.purchase_request_rfp(oid, 'final', 10000, 800, 'HD1', current_date, 'NCC', ''); r := r || chr(10) || 'SAI: đề nghị khi chưa đặt'; bad := bad + 1;
  exception when others then r := r || chr(10) || 'Đề nghị TT còn lại khi chưa đặt hàng: ' || sqlerrm; end;
  perform public.purchase_mark_ordered(oid, 'NCC thử', '', current_date + 3, '');
  pay := public.purchase_request_rfp(oid, 'final', 10000, 800, 'HD1', current_date, 'NCC', '');
  r := r || chr(10) || 'Đề nghị TT còn lại trước khi nhận hàng: OK';

  for k in 1..2 loop
    for i in 1..12 loop
      select * into st from public.approval_steps where doc_type = 'payment' and doc_id = pay and result = 'pending' order by seq limit 1;
      exit when not found;
      signed := null;
      foreach c in array order_of loop
        perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> c, 'role', 'authenticated')::text, true);
        begin
          perform public.approval_sign(st.id, true, ''); signed := c;
        exception when others then null; end;
        exit when signed is not null;
      end loop;
      r := r || chr(10) || 'Ký thanh toán lần ' || k || ' bước ' || st.role || ': ' || coalesce(signed, 'KHÔNG AI KÝ ĐƯỢC');
      exit when signed is null;
    end loop;
    r := r || chr(10) || 'Đề nghị thanh toán: ' || (select status from public.purchase_payments where id = pay);
    exit when k = 2;

    perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0255', 'role', 'authenticated')::text, true);
    begin
      perform public.purchase_pay(pay, 'CK', ''); r := r || chr(10) || 'SAI: chi trước nhận hàng'; bad := bad + 1;
    exception when others then r := r || chr(10) || 'Kế toán chi trước khi nhận hàng: ' || sqlerrm; end;
    begin
      perform public.purchase_receive_record(oid, '[]', '', 'BB1', true); r := r || chr(10) || 'SAI: kế toán nhận hàng'; bad := bad + 1;
    exception when others then r := r || chr(10) || 'Kế toán bấm nhận hàng: ' || sqlerrm; end;

    for rec in select x.key as k, x.value #>> '{}' as u from jsonb_each(who) x loop
      perform set_config('request.jwt.claims', jsonb_build_object('sub', rec.u, 'role', 'authenticated')::text, true);
      r := r || chr(10) || '  việc trên app của ' || rec.k || ': ' || coalesce((select array_to_string(t.tasks, ',') from public.my_purchase_tasks() t where t.order_id = oid), '-');
    end loop;

    -- Kho nhận 8/10: đề nghị 10.000 bị trả về, lập lại 8.000
    perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0139', 'role', 'authenticated')::text, true);
    begin
      perform public.purchase_pay(pay, 'CK', ''); r := r || chr(10) || 'SAI: kho chi tiền'; bad := bad + 1;
    exception when others then r := r || chr(10) || 'Kho bấm chi: ' || sqlerrm; end;
    perform public.purchase_receive_record(oid, (select jsonb_agg(jsonb_build_object('id', id, 'receivedQty', 8, 'acceptedQty', 8, 'note', '')) from public.purchase_items where order_id = oid), '', 'BB1', true);
    r := r || chr(10) || 'Kho nhận 8/10, đề nghị cũ: ' || (select status || ' / ' || decision_note from public.purchase_payments where id = pay);
    perform public.purchase_stock_in(oid, '', 'Kho chính', '');
    r := r || chr(10) || 'Kho nhập kho: OK';
    perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0374', 'role', 'authenticated')::text, true);
    pay := public.purchase_request_rfp(oid, 'final', 8000, 640, 'HD1', current_date, 'NCC', '');
  end loop;

  perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0002', 'role', 'authenticated')::text, true);
  perform public.purchase_pay(pay, 'CK', '');
  r := r || chr(10) || 'Kế toán kiêm Nhân sự chi: OK';
  perform set_config('request.jwt.claims', jsonb_build_object('sub', who ->> 'TNM0374', 'role', 'authenticated')::text, true);
  perform public.purchase_complete(oid, '');
  r := r || chr(10) || 'Hoàn tất: ' || (select status from public.purchase_orders where id = oid);
  raise exception 'SMOKE_RESULT sai=% %', bad, r;
end $$;
