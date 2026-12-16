-- Đơn, phiếu của dự án đã ẩn (lưu trữ) không còn nằm trong việc cần làm: dự án ẩn thì không mở được.
do $patch$
declare
  item record;
  def text;
begin
  for item in select * from (values
    ('public.my_purchase_tasks()', $a$where o.status in ('approved', 'ordered', 'received') and $a$,
      $b$where o.status in ('approved', 'ordered', 'received') and not exists (select 1 from public.projects a where a.id = o.project_id and a.status::text = 'archived') and $b$),
    ('public.my_purchase_home()', $a$where o.requester_id = (select auth.uid())$a$,
      $b$where o.requester_id = (select auth.uid()) and j.status::text is distinct from 'archived'$b$),
    ('public.my_approvals()', $a$where (select private.can_sign_step($a$,
      $b$where p.status::text is distinct from 'archived' and (select private.can_sign_step($b$)
  ) as t(fn, old_text, new_text)
  loop
    def := pg_get_functiondef(item.fn::regprocedure);
    if position(item.old_text in def) = 0 then raise exception 'không thấy đoạn cần sửa trong %', item.fn; end if;
    execute replace(def, item.old_text, item.new_text);
  end loop;
end
$patch$;
