-- Ký đúng bước của mình: người có tài khoản gắn hồ sơ nhân viên (kể cả Giám đốc / Admin là người thật như sếp Luân)
-- chỉ ký được bước mình giữ (theo bộ phận, người được giao). Chỉ tài khoản Admin hệ thống (không gắn nhân viên) mới ký thay mọi bước.
-- "Duyệt ngay" của Giám đốc (approval_director_approve) giữ nguyên.
create or replace function private.can_sign_step(p_role text, p_project uuid, p_assignee text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select ((select private.is_admin()) and (select private.my_employee_id()) is null)
    or (select private.holds_step_strict(p_role, p_project, p_assignee));
$$;
