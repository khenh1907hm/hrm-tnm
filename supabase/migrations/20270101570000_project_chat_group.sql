-- Trao đổi dự án kiểu nhóm chat: trả lời được bất kỳ tin nào (trích đúng tin đó) và danh sách người mặc định để gắn tên nhanh.
alter table public.project_messages add column if not exists quote_id uuid references public.project_messages (id) on delete set null;
create index if not exists project_messages_flat_idx on public.project_messages (project_id, created_at desc);

-- Người mặc định: hr (tài khoản Nhân sự), leader (Sếp), warehouse (Kho), accounting (Kế toán), intake (Kiểm soát đầu vào), pm.
-- Chỉ trả người mở được dự án, nên không ai nhận tin của dự án mình không xem được.
create or replace function public.project_chat_tags(p_project uuid)
returns table (tag text, user_id uuid)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select private.can_view_project(p_project)) then raise exception 'FORBIDDEN'; end if;
  return query
  with viewers as (select v.user_id as uid, v.employee_id as emp from private.project_viewers(p_project) v)
  select distinct t.tag, t.uid from (
    select d.k as tag, v.uid from public.procurement_settings s, jsonb_each(coalesce(s.departments, '{}'::jsonb)) d(k, val),
        jsonb_array_elements_text(case when jsonb_typeof(d.val) = 'array' then d.val else '[]'::jsonb end) e(id)
      join viewers v on v.emp = e.id
      where s.id = 1 and d.k in ('leader', 'warehouse', 'accounting', 'intake')
    union all select 'leader', v.uid from viewers v join public.profiles p on p.id = v.uid where p.is_director
    union all select 'hr', v.uid from viewers v join public.profiles p on p.id = v.uid where p.role::text = 'hr'
    union all select 'pm', v.uid from public.projects p join viewers v on v.emp = p.pm_employee_id where p.id = p_project
  ) t;
end;
$$;
revoke all on function public.project_chat_tags(uuid) from public, anon;
grant execute on function public.project_chat_tags(uuid) to authenticated;

do $patch$
declare
  item record;
  fn constant regprocedure := 'public.project_message_send(uuid, uuid, uuid, text, text, text, date, uuid[], jsonb)'::regprocedure;
  def text := pg_get_functiondef(fn);
begin
  for item in select * from (values
    ($a$  text_body text := btrim(coalesce(p_body, ''));$a$, $b$  text_body text := btrim(coalesce(p_body, ''));
  quoted uuid := p_parent;$b$),
    -- Trả lời một câu trả lời: vẫn nằm dưới tin gốc, nhưng nhớ đúng tin được trích
    ($a$    select * into root from public.project_messages where id = p_parent$a$,
      $b$    select coalesce(q.parent_id, q.id) into p_parent from public.project_messages q where q.id = quoted and q.project_id = p_project and q.deleted_at is null and q.kind <> 'event';
    select * into root from public.project_messages where id = p_parent$b$),
    ($a$(id, project_id, parent_id, kind,$a$, $b$(id, project_id, parent_id, quote_id, kind,$b$),
    ($a$values (p_id, p_project, p_parent, p_kind,$a$, $b$values (p_id, p_project, p_parent, quoted, p_kind,$b$),
    -- Bấm thông báo thì tới đúng tin đó
    ($a$'chat_mention', coalesce(p_parent, p_id),$a$, $b$'chat_mention', p_id,$b$),
    ($a$'chat_reply', root.id,$a$, $b$'chat_reply', p_id,$b$)
  ) as t(old_text, new_text)
  loop
    if position(item.old_text in def) = 0 then raise exception 'không thấy đoạn cần sửa: %', item.old_text; end if;
    def := replace(def, item.old_text, item.new_text);
  end loop;
  execute def;
end
$patch$;
