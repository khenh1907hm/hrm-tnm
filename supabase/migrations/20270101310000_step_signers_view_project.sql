-- Người được giao ký một phiếu (kể cả "một trong nhiều người") hoặc đã ký thì xem được dự án đó và thấy nó ở trang Dự án.
-- Dự án đã ẩn vẫn chỉ Admin, sếp thấy.
create or replace function private.signs_in_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select pid is not null and exists (
    select 1 from public.approval_steps s
    where s.project_id = pid and (
      s.signer_id = (select auth.uid())
      or s.assignee_employee_id = (select private.my_employee_id())
      or (s.assignee_employee_id like 'any:%' and (select private.my_employee_id()) = any (string_to_array(substr(s.assignee_employee_id, 5), ',')))
    )
  );
$$;
revoke all on function private.signs_in_project(uuid) from public, anon;
grant execute on function private.signs_in_project(uuid) to authenticated;

create or replace function public.i_sign_in_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select (select private.signs_in_project(pid)); $$;
revoke all on function public.i_sign_in_project(uuid) from public, anon;
grant execute on function public.i_sign_in_project(uuid) to authenticated;

-- Gộp vào "người duyệt của dự án": quyền xem dự án, ngân sách, hợp đồng và my_project_ids dùng chung
do $$
declare d text;
begin
  d := pg_get_functiondef('private.is_project_approver(uuid)'::regprocedure);
  if position('signs_in_project' in d) = 0 then
    d := regexp_replace(d, 'select pid is not null and \(select private\.my_employee_id\(\)\) is not null and \(', 'select (select private.signs_in_project(pid)) or pid is not null and (select private.my_employee_id()) is not null and (');
    if position('signs_in_project' in d) = 0 then raise exception 'Không sửa được is_project_approver'; end if;
    execute d;
  end if;
end;
$$;
