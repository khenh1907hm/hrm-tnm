-- Việc đã xử lý xong thì không còn hiện lời nhắc ở chuông thông báo (bản ghi vẫn giữ).
create or replace function public.my_notifications(p_limit integer default 30)
returns table (id uuid, kind text, title text, body text, link text, created_at timestamptz, read_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select n.id, n.kind, n.title, n.body, n.link, n.created_at, n.read_at
  from public.user_notifications n
  where n.user_id = (select auth.uid())
    and (n.kind not in ('approval_pending', 'approval_reminder') or exists (
      select 1 from public.approval_steps s
      where s.id = n.step_id and s.result = 'pending'
        and not exists (select 1 from public.approval_steps r where r.doc_type = s.doc_type and r.doc_id = s.doc_id and r.result = 'returned')))
    and (n.kind <> 'approval_returned' or exists (
      select 1 from public.approval_steps s where s.id = n.step_id and s.result = 'returned'))
    and (n.kind <> 'delivery_due' or exists (
      select 1 from public.purchase_orders o where o.id = n.doc_id and o.status not in ('received', 'completed', 'cancelled', 'rejected')))
  order by n.created_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 100);
$$;
