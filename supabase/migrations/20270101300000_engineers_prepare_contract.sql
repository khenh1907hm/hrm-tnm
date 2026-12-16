-- Confirm Contract: kỹ sư lập được. "Kỹ sư" = thành viên dự án vai trò Kỹ sư, hoặc tài khoản Kỹ sư / chức danh kỹ thuật
-- có tham gia dự án. PM, P. Kỹ thuật, người có quyền quản lý dự án vẫn như cũ. Không mở ngân sách hay chi phí.
create or replace function private.can_prepare_contract(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.can_edit_budget(pid)) or (
    (select private.can_view_project(pid)) and (
      (select private.can_create_own_project())
      or exists (
        select 1 from public.project_members m
        where m.project_id = pid and m.role = 'engineer' and m.employee_id = (select private.my_employee_id())
          and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
      )
    )
  );
$$;
revoke all on function private.can_prepare_contract(uuid) from public, anon;
grant execute on function private.can_prepare_contract(uuid) to authenticated;

create or replace function public.contract_can_prepare(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.can_prepare_contract(pid)); $$;
revoke all on function public.contract_can_prepare(uuid) from public, anon;
grant execute on function public.contract_can_prepare(uuid) to authenticated;

-- Lập / lưu / gửi / xóa dùng quyền mới
do $$
declare f text; d text;
begin
  foreach f in array array['public.contract_new(uuid)', 'public.contract_save(uuid,jsonb)', 'public.contract_submit(uuid)', 'public.contract_delete(uuid)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('private.can_edit_budget(' in d) = 0 then raise exception 'Không thấy kiểm tra quyền trong %', f; end if;
    execute replace(d, 'private.can_edit_budget(', 'private.can_prepare_contract(');
  end loop;
  -- Người lập được thì đọc được bản xác nhận, tệp đính kèm và các bước ký của nó
  d := pg_get_functiondef('private.can_view_step_doc(text,uuid,uuid)'::regprocedure);
  d := regexp_replace(d, $re$when 'contract' then p_project is not null and \(select private\.can_see_budget\(p_project\)\)$re$,
    $re$when 'contract' then p_project is not null and ((select private.can_see_budget(p_project)) or (select private.can_prepare_contract(p_project)))$re$);
  if position('can_prepare_contract' in d) = 0 then raise exception 'Không sửa được can_view_step_doc'; end if;
  execute d;
end;
$$;

create or replace function private.can_view_contract(p_contract uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.project_contracts c where c.id = p_contract
    and ((select private.can_see_budget(c.project_id)) or (select private.can_prepare_contract(c.project_id))));
$$;

alter policy "project_contracts: đọc" on public.project_contracts using (
  (select private.can_see_budget(project_contracts.project_id)) or (select private.can_prepare_contract(project_contracts.project_id))
);
