-- Chuỗi ký gọn: người duyệt đầu vào, PM của dự án (trưởng kỹ thuật được thêm vào dự án) và sếp.
--  * Confirm Contract, Budget sheet, Đơn đặt hàng nháp (POD) và phụ lục PO của dự án: Kiểm soát đầu vào -> PM dự án -> Lãnh đạo.
--    Không còn kéo cả "Trưởng kỹ sư" / P. Vật tư / Kế toán của công ty vào duyệt (trước đây 2 trưởng kỹ thuật cùng thấy phiếu).
--  * Khâu chi tiền (đề nghị tạm ứng / thanh toán): Kiểm soát đầu vào -> PM dự án -> Kế toán -> Lãnh đạo, để Kế toán biết trước khoản sẽ phải chi.
--  * Dự án chưa có PM thì giữ chuỗi cũ (cây duyệt riêng / mặc định công ty) để phiếu không bị kẹt.
--  * Người duyệt đầu vào ký MỌI phiếu: phiếu đi chuỗi cũ (giải thích, yêu cầu vật tư, dự án chưa có PM) được chèn thêm bước này.
-- Hàm cũ giữ nguyên dưới tên create_steps_default; hàm mới chỉ chen nhánh trên.

do $$
begin
  if to_regprocedure('private.create_steps_default(text,uuid,uuid)') is null then
    alter function private.create_steps(text, uuid, uuid) rename to create_steps_default;
  end if;
end;
$$;

-- Chèn bước người duyệt đầu vào trước bước đang chờ đầu tiên (nếu chuỗi chưa có bước riêng của người này)
create or replace function private.add_intake_step(p_type text, p_doc uuid, p_project uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $helper$
declare
  intake text[] := private.role_people('intake');
  at_seq int;
  target date;
begin
  if cardinality(intake) = 0 then return; end if;
  if exists (select 1 from public.approval_steps s where s.doc_type = p_type and s.doc_id = p_doc and s.result = 'pending'
    and s.assignee_employee_id is not null and string_to_array(regexp_replace(s.assignee_employee_id, '^any:', ''), ',') <@ intake) then return; end if;
  select s.seq, s.target_date into at_seq, target from public.approval_steps s
    where s.doc_type = p_type and s.doc_id = p_doc and s.result = 'pending' order by s.seq limit 1;
  if at_seq is null then return; end if;
  -- Dời hai nhịp để không đụng ràng buộc duy nhất (doc_type, doc_id, seq)
  update public.approval_steps set seq = seq + 1000 where doc_type = p_type and doc_id = p_doc and seq >= at_seq;
  update public.approval_steps set seq = seq - 999 where doc_type = p_type and doc_id = p_doc and seq >= 1000;
  insert into public.approval_steps (doc_type, doc_id, project_id, seq, role, target_date, result, assignee_employee_id, assignee_name)
  values (p_type, p_doc, p_project, at_seq, 'accounting', target, 'pending', 'any:' || array_to_string(intake, ','),
    'Kiểm soát đầu vào: ' || coalesce((select string_agg(coalesce(e.doc ->> 'name', e.code, u.x), ' / ' order by u.o)
      from unnest(intake) with ordinality u(x, o) left join public.employees e on e.id = u.x), ''));
end;
$helper$;

create or replace function private.create_steps(p_type text, p_doc uuid, p_project uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  today date := (now() at time zone 'Asia/Ho_Chi_Minh')::date;
  pms text[];
  acct text[];
  intake text[];
  pm_names text;
  n int := 0;
  target date;
begin
  if p_project is null or p_type not in ('contract', 'budget', 'purchase', 'amendment', 'payment') then
    perform private.create_steps_default(p_type, p_doc, p_project);
    perform private.add_intake_step(p_type, p_doc, p_project);
    return;
  end if;

  -- PM của dự án: người đứng tên PM và thành viên vai trò pm còn trong dự án
  pms := array(
    select x from (
      select p.pm_employee_id as x from public.projects p where p.id = p_project and p.pm_employee_id is not null
      union
      select m.employee_id from public.project_members m
      where m.project_id = p_project and m.role = 'pm' and (m.left_on is null or m.left_on >= today)
    ) q where x is not null and x <> '');
  if cardinality(pms) = 0 then
    perform private.create_steps_default(p_type, p_doc, p_project);
    perform private.add_intake_step(p_type, p_doc, p_project);
    return;
  end if;

  delete from public.approval_steps where doc_type = p_type and doc_id = p_doc;

  pm_names := (select string_agg(coalesce(e.doc ->> 'name', e.code, u.x), ' / ' order by u.o)
    from unnest(pms) with ordinality u(x, o) left join public.employees e on e.id = u.x);
  target := private.next_workday(today);

  -- Người duyệt đầu vào kiểm trước mọi phiếu; chưa ai giữ chức này thì bỏ qua bước.
  -- Tên bước mở đầu bằng "Kiểm soát đầu vào:" để biểu mẫu in chữ ký vào ô KT (approval_step_departments).
  intake := private.role_people('intake');
  if cardinality(intake) > 0 then
    n := n + 1;
    insert into public.approval_steps (doc_type, doc_id, project_id, seq, role, target_date, result, assignee_employee_id, assignee_name)
    values (p_type, p_doc, p_project, n, 'accounting', target, 'pending', 'any:' || array_to_string(intake, ','),
      'Kiểm soát đầu vào: ' || coalesce((select string_agg(coalesce(e.doc ->> 'name', e.code, u.x), ' / ' order by u.o)
        from unnest(intake) with ordinality u(x, o) left join public.employees e on e.id = u.x), ''));
  end if;

  n := n + 1;
  insert into public.approval_steps (doc_type, doc_id, project_id, seq, role, target_date, result, assignee_employee_id, assignee_name)
  values (p_type, p_doc, p_project, n, 'pic', target, 'pending', 'any:' || array_to_string(pms, ','), 'PM dự án: ' || coalesce(pm_names, ''));

  -- Khâu chi tiền: Kế toán vào chuỗi để biết trước (không có ai giữ chức Kế toán thì bỏ qua bước này)
  if p_type = 'payment' then
    acct := private.role_people('accounting');
    if cardinality(acct) > 0 then
      n := n + 1;
      target := private.next_workday(target);
      insert into public.approval_steps (doc_type, doc_id, project_id, seq, role, target_date, result, assignee_employee_id, assignee_name)
      values (p_type, p_doc, p_project, n, 'accounting', target, 'pending', 'any:' || array_to_string(acct, ','),
        'Kế toán: ' || coalesce((select string_agg(coalesce(e.doc ->> 'name', e.code, u.x), ' / ' order by u.o)
          from unnest(acct) with ordinality u(x, o) left join public.employees e on e.id = u.x), ''));
    end if;
  end if;

  -- Sếp duyệt cuối, ký xong là phiếu được duyệt
  n := n + 1;
  target := private.next_workday(target);
  insert into public.approval_steps (doc_type, doc_id, project_id, seq, role, target_date, result, assignee_name)
  values (p_type, p_doc, p_project, n, 'leader', target, 'pending', 'Lãnh đạo');
end;
$function$;

revoke all on function private.add_intake_step(text, uuid, uuid), private.create_steps(text, uuid, uuid), private.create_steps_default(text, uuid, uuid) from public, anon, authenticated;
