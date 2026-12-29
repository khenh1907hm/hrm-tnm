-- Thêm người vào dự án là hệ thống tự tạo dòng "được xem mua hàng" (member_default_purchase_access), nên dòng này
-- không phải quyền cố ý cấp: Chỉ huy trưởng / An toàn không được tính là ngoại lệ nhờ nó.
create or replace function private.is_site_only(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select (select private.has_site_role(pid))
    and not (select private.in_any_department())
    and not (select private.has_access('purchases.view'))
    and not (select private.has_access('projects.finance'))
    and not (select private.is_project_buyer())
    and not (select private.is_project_approver(pid));
$$;

-- Từ nay không tự cấp quyền xem mua hàng cho Chỉ huy trưởng / An toàn
do $$
declare def text; next text;
begin
  def := pg_get_functiondef('private.member_default_purchase_access()'::regprocedure);
  next := replace(def, $q$new.role in ('pm', 'worker')$q$, $q$new.role in ('pm', 'worker', 'commander', 'safety')$q$);
  if next = def then raise exception 'Không sửa được member_default_purchase_access'; end if;
  execute next;
end $$;
