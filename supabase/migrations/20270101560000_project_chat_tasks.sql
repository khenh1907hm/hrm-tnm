-- Trao đổi và giao việc trong dự án; giải thích riêng cho từng mã ngân sách ở báo cáo giải thích.
--  * project_messages: tin nhắn chung (message), việc được giao (task) và dòng ghi nhận đổi trạng thái việc (event). Trả lời nằm dưới tin gốc (parent_id).
--  * project_message_people: người được giao việc / được nhắc tên. Chỉ chọn được người mở được dự án.
--  * project_message_files: tệp đính kèm, ở bucket riêng tư project-files, đường dẫn <id dự án>/chat-<id tin>-<tên>.
--  * Ai xem được dự án thì đọc và nhắn được (công nhân chỉ chấm công thì không). Ghi chỉ qua các hàm bên dưới.

create table public.project_messages (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects (id) on delete cascade,
  parent_id uuid references public.project_messages (id) on delete cascade,
  kind text not null check (kind in ('message', 'task', 'event')),
  task_type text check (task_type in ('general', 'purchase', 'invoice', 'project', 'document')),
  body text not null default '' check (char_length(body) <= 4000),
  due_on date,
  status text check (status in ('open', 'doing', 'done', 'cancelled')),
  done_at timestamptz,
  done_by_name text not null default '',
  created_by uuid references auth.users (id) on delete set null,
  created_by_name text not null default '',
  created_at timestamptz not null default clock_timestamp(),
  deleted_at timestamptz,
  constraint project_messages_task_shape check ((kind = 'task') = (status is not null) and (kind = 'task') = (task_type is not null)),
  constraint project_messages_task_is_root check (kind <> 'task' or parent_id is null)
);
create index project_messages_root_idx on public.project_messages (project_id, created_at desc) where parent_id is null;
create index project_messages_parent_idx on public.project_messages (parent_id, created_at) where parent_id is not null;

create table public.project_message_people (
  message_id uuid not null references public.project_messages (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  name text not null default '',
  primary key (message_id, user_id)
);
create index project_message_people_user_idx on public.project_message_people (user_id);

create table public.project_message_files (
  id uuid primary key default gen_random_uuid(),
  message_id uuid not null references public.project_messages (id) on delete cascade,
  path text not null unique,
  file_name text not null check (char_length(file_name) between 1 and 300),
  size_bytes bigint not null default 0
);
create index project_message_files_message_idx on public.project_message_files (message_id);

create table public.project_chat_reads (
  project_id uuid not null references public.projects (id) on delete cascade,
  user_id uuid not null references auth.users (id) on delete cascade,
  read_at timestamptz not null default clock_timestamp(),
  primary key (project_id, user_id)
);

alter table public.project_messages enable row level security;
alter table public.project_message_people enable row level security;
alter table public.project_message_files enable row level security;
alter table public.project_chat_reads enable row level security;
revoke all on table public.project_messages, public.project_message_people, public.project_message_files, public.project_chat_reads from anon, authenticated;
grant select on table public.project_messages, public.project_message_people, public.project_message_files to authenticated;

create policy "project_messages: đọc" on public.project_messages for select to authenticated using ((select private.can_view_project(project_id)));
create policy "project_message_people: đọc" on public.project_message_people for select to authenticated
  using (exists (select 1 from public.project_messages m where m.id = message_id));
create policy "project_message_files: đọc" on public.project_message_files for select to authenticated
  using (exists (select 1 from public.project_messages m where m.id = message_id and m.deleted_at is null));

-- Tệp: đọc khi xem được dự án và tin chưa thu hồi; tải lên trước khi gửi tin; người tải lên bỏ được tệp chưa gắn vào tin nào
create or replace function private.can_read_chat_file(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.can_view_project(private.purchase_file_order(p_name)))
    and exists (select 1 from public.project_message_files f join public.project_messages m on m.id = f.message_id where f.path = p_name and m.deleted_at is null);
$$;
create or replace function private.chat_file_attached(p_name text)
returns boolean language sql stable security definer set search_path = ''
as $$ select exists (select 1 from public.project_message_files f where f.path = p_name); $$;
revoke all on function private.can_read_chat_file(text), private.chat_file_attached(text) from public, anon;
grant execute on function private.can_read_chat_file(text), private.chat_file_attached(text) to authenticated;

create policy "project-files: đọc trao đổi" on storage.objects for select to authenticated
  using (bucket_id = 'project-files' and split_part(name, '/', 2) like 'chat-%'
    and ((select private.can_read_chat_file(name)) or (owner_id = (select auth.uid())::text and not (select private.chat_file_attached(name)))));
create policy "project-files: thêm trao đổi" on storage.objects for insert to authenticated
  with check (bucket_id = 'project-files' and split_part(name, '/', 2) like 'chat-%' and (select private.can_view_project(private.purchase_file_order(name))));
create policy "project-files: bỏ tệp trao đổi chưa gửi" on storage.objects for delete to authenticated
  using (bucket_id = 'project-files' and split_part(name, '/', 2) like 'chat-%' and owner_id = (select auth.uid())::text and not (select private.chat_file_attached(name)));

-- Tài khoản mở được dự án (cùng điều kiện với private.can_view_project, tính cho mọi tài khoản thay vì người đang đăng nhập)
create or replace function private.project_viewers(pid uuid)
returns table (user_id uuid, employee_id text, name text, note text)
language sql stable security definer set search_path = ''
as $$
  with settings as (select departments, trees from public.procurement_settings where id = 1),
  dept as (
    select e.id as emp, min(d.k) as k from settings s, jsonb_each(coalesce(s.departments, '{}'::jsonb)) d(k, v),
      jsonb_array_elements_text(case when jsonb_typeof(d.v) = 'array' then d.v else '[]'::jsonb end) e(id)
    where d.k in ('leader', 'technical', 'material', 'warehouse', 'accounting', 'intake', 'sales') group by e.id
  ),
  people as (
    select p.pm_employee_id as emp, 1 as rank, 'pm' as tag from public.projects p where p.id = pid
    union all select m.employee_id, 2, m.role from public.project_members m
      where m.project_id = pid and m.role <> 'worker' and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
    union all select x ->> 'employeeId', 3, 'member' from public.project_org_charts c, jsonb_array_elements(coalesce(c.doc -> 'people', '[]'::jsonb)) x where c.project_id = pid
    union all select dept.emp, 4, dept.k from dept
    union all select unnest(s.approver_employee_ids), 4, 'leader' from public.purchase_settings s where s.id = 1
    union all select a.employee_id, 5, 'approver' from public.project_approvers a where a.project_id = pid
    union all select e.id, 5, 'approver' from public.project_approval_trees t, jsonb_array_elements(t.blocks) b, jsonb_array_elements_text(coalesce(b -> 'people', '[]'::jsonb)) e(id) where t.project_id = pid
    union all select e.id, 5, 'approver' from settings s, jsonb_each(coalesce(s.trees, '{}'::jsonb)) t(k, v), jsonb_array_elements(t.v) b, jsonb_array_elements_text(coalesce(b -> 'people', '[]'::jsonb)) e(id)
    union all select a.employee_id, 6, 'member' from public.project_purchase_access a where a.project_id = pid and (a.can_view or a.can_buy or a.cc)
  ),
  picked as (
    select pr.id as uid, x.rank, x.tag from people x join public.profiles pr on pr.employee_id = x.emp where x.emp is not null
    union all select p.created_by, 6, 'member' from public.projects p where p.id = pid and p.created_by is not null
    union all select pr.id, 7, 'director' from public.profiles pr where pr.is_director or pr.role = 'admin'
  )
  select distinct on (pr.id) pr.id, pr.employee_id, coalesce(nullif(e.doc ->> 'name', ''), nullif(pr.full_name, ''), split_part(u.email, '@', 1)), k.tag
  from picked k
  join public.profiles pr on pr.id = k.uid
  join auth.users u on u.id = pr.id
  left join public.employees e on e.id = pr.employee_id
  where (u.banned_until is null or u.banned_until < now())
    and (e.id is null or (e.doc ->> 'archivedAt' is null and coalesce(e.doc ->> 'status', 'active') not in ('resigned', 'inactive')))
    and (pr.is_director or pr.role = 'admin' or not exists (select 1 from public.projects a where a.id = pid and a.status::text = 'archived'))
  order by pr.id, k.rank;
$$;
revoke all on function private.project_viewers(uuid) from public, anon, authenticated;

create or replace function public.project_chat_people(p_project uuid)
returns table (user_id uuid, name text, note text)
language plpgsql stable security definer set search_path = ''
as $$
begin
  if not (select private.can_view_project(p_project)) then raise exception 'FORBIDDEN'; end if;
  return query select v.user_id, v.name, v.note from private.project_viewers(p_project) v order by v.name;
end;
$$;

create or replace function private.my_display_name()
returns text language sql stable security definer set search_path = ''
as $$
  select coalesce((select coalesce(nullif(e.doc ->> 'name', ''), nullif(p.full_name, ''), split_part(u.email, '@', 1))
    from public.profiles p join auth.users u on u.id = p.id left join public.employees e on e.id = p.employee_id where p.id = (select auth.uid())), '');
$$;
revoke all on function private.my_display_name() from public, anon, authenticated;

alter table public.user_notifications drop constraint if exists user_notifications_kind_check;
alter table public.user_notifications add constraint user_notifications_kind_check check (kind = any (array[
  'approval_pending', 'approval_returned', 'approval_approved', 'approval_reminder', 'bug_report', 'delivery_due', 'inspection_assigned', 'inspection_fixed', 'inspection_closed',
  'task_assigned', 'task_update', 'chat_mention', 'chat_reply'
]));

-- Báo cho một nhóm người (trừ người đang thao tác và người không còn mở được dự án). p_email = false: chỉ hiện ở chuông, không gửi email.
create or replace function private.chat_notify(p_users uuid[], p_kind text, p_root uuid, p_project uuid, p_title text, p_text text, p_email boolean)
returns void language sql security definer set search_path = ''
as $$
  insert into public.user_notifications (user_id, kind, doc_type, doc_id, project_id, title, body, link, emailed_at)
  select distinct v.user_id, p_kind, 'project_message', p_root, p_project, p_title,
    concat_ws(' · ', (select p.code from public.projects p where p.id = p_project), nullif(left(regexp_replace(p_text, '\s+', ' ', 'g'), 200), '')),
    '/du-an/' || p_project || '?muc=trao-doi&tin=' || p_root, case when p_email then null else now() end
  from private.project_viewers(p_project) v
  where v.user_id = any (p_users) and v.user_id is distinct from (select auth.uid());
$$;
revoke all on function private.chat_notify(uuid[], text, uuid, uuid, text, text, boolean) from public, anon, authenticated;

-- Gửi tin, giao việc hoặc trả lời. p_id do máy người gửi tạo: bấm gửi lại sau khi mất mạng không tạo tin trùng.
create or replace function public.project_message_send(p_id uuid, p_project uuid, p_parent uuid, p_kind text, p_task_type text, p_body text, p_due date, p_people uuid[], p_files jsonb)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  root public.project_messages;
  old public.project_messages;
  who text := (select private.my_display_name());
  ids uuid[] := array(select distinct x from unnest(coalesce(p_people, '{}')) x where x is not null);
  files jsonb := coalesce(p_files, '[]'::jsonb);
  text_body text := btrim(coalesce(p_body, ''));
begin
  if p_id is null or not (select private.can_view_project(p_project)) then raise exception 'FORBIDDEN'; end if;
  select * into old from public.project_messages where id = p_id;
  if old.id is not null then
    if old.created_by = auth.uid() and old.project_id = p_project then return p_id; end if;
    raise exception 'FORBIDDEN';
  end if;
  if p_kind not in ('message', 'task') then raise exception 'CHAT_BAD_KIND'; end if;
  if jsonb_typeof(files) <> 'array' or jsonb_array_length(files) > 10 then raise exception 'CHAT_TOO_MANY_FILES'; end if;
  if char_length(text_body) > 4000 then raise exception 'CHAT_TOO_LONG'; end if;
  if text_body = '' and (p_kind = 'task' or jsonb_array_length(files) = 0) then raise exception 'CHAT_EMPTY'; end if;
  if p_kind = 'task' and cardinality(ids) = 0 then raise exception 'TASK_NEEDS_PERSON'; end if;
  if cardinality(ids) > 20 then raise exception 'CHAT_TOO_MANY_PEOPLE'; end if;
  if exists (select 1 from unnest(ids) x where not exists (select 1 from private.project_viewers(p_project) v where v.user_id = x)) then raise exception 'CHAT_BAD_PERSON'; end if;
  if exists (select 1 from jsonb_array_elements(files) f where coalesce(f ->> 'path', '') not like p_project::text || '/chat-' || p_id::text || '-%'
      or not exists (select 1 from storage.objects o where o.bucket_id = 'project-files' and o.name = f ->> 'path')) then raise exception 'CHAT_BAD_FILE'; end if;
  if p_parent is not null then
    select * into root from public.project_messages where id = p_parent and project_id = p_project and parent_id is null and deleted_at is null;
    if root.id is null then raise exception 'CHAT_NOT_FOUND'; end if;
    if p_kind <> 'message' then raise exception 'CHAT_BAD_KIND'; end if;
  end if;

  insert into public.project_messages (id, project_id, parent_id, kind, task_type, body, due_on, status, created_by, created_by_name)
  values (p_id, p_project, p_parent, p_kind, case when p_kind = 'task' then coalesce(nullif(p_task_type, ''), 'general') end, text_body,
    case when p_kind = 'task' then p_due end, case when p_kind = 'task' then 'open' end, auth.uid(), who);
  insert into public.project_message_people (message_id, user_id, name)
  select p_id, v.user_id, v.name from private.project_viewers(p_project) v where v.user_id = any (ids);
  insert into public.project_message_files (message_id, path, file_name, size_bytes)
  select p_id, f ->> 'path', left(coalesce(nullif(f ->> 'name', ''), 'tep'), 300), coalesce((f ->> 'size')::bigint, 0) from jsonb_array_elements(files) f;

  if p_kind = 'task' then
    perform private.chat_notify(ids, 'task_assigned', p_id, p_project, who || ' giao việc cho bạn' || case when p_due is null then '' else ', hạn ' || to_char(p_due, 'DD/MM/YYYY') end, text_body, true);
  elsif cardinality(ids) > 0 then
    perform private.chat_notify(ids, 'chat_mention', coalesce(p_parent, p_id), p_project, who || ' nhắc bạn trong trao đổi', text_body, true);
  end if;
  if p_parent is not null then
    -- Người gửi tin gốc, người được giao và người đã trả lời; ai vừa được nhắc tên thì không báo lần hai
    perform private.chat_notify(array(
        select x from (select root.created_by as x union select user_id from public.project_message_people where message_id = root.id
          union select created_by from public.project_messages where parent_id = root.id and deleted_at is null) t where x is not null and x <> all (ids)),
      'chat_reply', root.id, p_project, who || ' trả lời ' || case when root.kind = 'task' then 'trong việc' else 'tin nhắn' end, text_body, false);
  end if;
  return p_id;
end;
$$;

-- Đổi trạng thái việc. Người được giao: đang làm, xong. Người giao, PM: thêm mở lại, hủy. Mỗi lần đổi ghi một dòng dưới việc.
create or replace function public.project_task_set_status(p_id uuid, p_status text, p_note text default '')
returns void language plpgsql security definer set search_path = ''
as $$
declare
  t public.project_messages;
  who text := (select private.my_display_name());
  owner boolean;
  assigned boolean;
  label text;
  note text := btrim(coalesce(p_note, ''));
begin
  select * into t from public.project_messages where id = p_id and kind = 'task' and deleted_at is null for update;
  if t.id is null or not (select private.can_view_project(t.project_id)) then raise exception 'CHAT_NOT_FOUND'; end if;
  owner := t.created_by = auth.uid() or (select private.is_project_pm(t.project_id));
  assigned := exists (select 1 from public.project_message_people where message_id = p_id and user_id = auth.uid());
  if p_status not in ('open', 'doing', 'done', 'cancelled') then raise exception 'TASK_BAD_STATUS'; end if;
  if t.status = p_status then return; end if;
  if not coalesce(owner, false) and not (assigned and t.status in ('open', 'doing') and p_status in ('doing', 'done')) then raise exception 'FORBIDDEN'; end if;
  if char_length(note) > 1000 then raise exception 'CHAT_TOO_LONG'; end if;
  label := case p_status when 'open' then 'mở lại việc' when 'doing' then 'đang làm' when 'done' then 'đã làm xong' else 'hủy việc' end;
  update public.project_messages set status = p_status, done_at = case when p_status = 'done' then clock_timestamp() end, done_by_name = case when p_status = 'done' then who else '' end where id = p_id;
  insert into public.project_messages (project_id, parent_id, kind, body, created_by, created_by_name)
  values (t.project_id, p_id, 'event', label || case when note = '' then '' else ': ' || note end, auth.uid(), who);
  perform private.chat_notify(array(select t.created_by union select user_id from public.project_message_people where message_id = p_id),
    'task_update', p_id, t.project_id, who || ' ' || label, t.body, p_status = 'done');
end;
$$;

-- Thu hồi tin của mình (Admin thu hồi được mọi tin). Nội dung và tệp không ai đọc được nữa; việc đang mở thì thành đã hủy.
create or replace function public.project_message_delete(p_id uuid)
returns void language plpgsql security definer set search_path = ''
as $$
declare m public.project_messages;
begin
  select * into m from public.project_messages where id = p_id and deleted_at is null for update;
  if m.id is null or not (select private.can_view_project(m.project_id)) then raise exception 'CHAT_NOT_FOUND'; end if;
  if m.kind = 'event' or not (m.created_by is not distinct from auth.uid() or (select private.is_admin())) then raise exception 'FORBIDDEN'; end if;
  update public.project_messages set deleted_at = clock_timestamp(), body = '', status = case when kind = 'task' then 'cancelled' end where id = p_id;
  delete from public.user_notifications where doc_type = 'project_message' and doc_id = p_id and read_at is null;
end;
$$;

create or replace function public.project_chat_mark_read(p_project uuid)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if not (select private.can_view_project(p_project)) then raise exception 'FORBIDDEN'; end if;
  insert into public.project_chat_reads (project_id, user_id) values (p_project, auth.uid())
  on conflict (project_id, user_id) do update set read_at = clock_timestamp();
end;
$$;
-- Số tin mới của người khác kể từ lần mở gần nhất (chưa mở lần nào: tính 30 ngày gần đây)
create or replace function public.project_chat_unread(p_project uuid)
returns integer language sql stable security definer set search_path = ''
as $$
  select case when (select private.can_view_project(p_project)) then (
    select count(*)::int from public.project_messages m
    where m.project_id = p_project and m.deleted_at is null and m.created_by is distinct from (select auth.uid())
      and m.created_at > coalesce((select r.read_at from public.project_chat_reads r where r.project_id = p_project and r.user_id = (select auth.uid())), now() - interval '30 days')
  ) else 0 end;
$$;

-- "Việc của tôi": việc đang mở được giao cho tôi và việc tôi đã giao, ở mọi dự án tôi còn mở được
create or replace function public.my_project_tasks()
returns table (id uuid, project_id uuid, project_code text, project_name text, task_type text, body text, due_on date, status text, created_by_name text, created_at timestamptz, people text[], mine boolean)
language sql stable security definer set search_path = ''
as $$
  select m.id, p.id, p.code, p.name, m.task_type, m.body, m.due_on, m.status, m.created_by_name, m.created_at,
    array(select x.name from public.project_message_people x where x.message_id = m.id order by x.name),
    exists (select 1 from public.project_message_people x where x.message_id = m.id and x.user_id = (select auth.uid()))
  from public.project_messages m join public.projects p on p.id = m.project_id
  where m.kind = 'task' and m.deleted_at is null and m.status in ('open', 'doing') and p.status::text <> 'archived'
    and (m.created_by = (select auth.uid()) or exists (select 1 from public.project_message_people x where x.message_id = m.id and x.user_id = (select auth.uid())))
    and (select private.can_view_project(p.id))
  order by m.due_on nulls last, m.created_at;
$$;

revoke all on function public.project_chat_people(uuid), public.project_message_send(uuid, uuid, uuid, text, text, text, date, uuid[], jsonb), public.project_task_set_status(uuid, text, text),
  public.project_message_delete(uuid), public.project_chat_mark_read(uuid), public.project_chat_unread(uuid), public.my_project_tasks() from public, anon;
grant execute on function public.project_chat_people(uuid), public.project_message_send(uuid, uuid, uuid, text, text, text, date, uuid[], jsonb), public.project_task_set_status(uuid, text, text),
  public.project_message_delete(uuid), public.project_chat_mark_read(uuid), public.project_chat_unread(uuid), public.my_project_tasks() to authenticated;

-- Báo cáo giải thích: mỗi mã ngân sách có phần giải thích riêng
alter table public.explanatory_report_lines add column if not exists note text not null default '' check (char_length(note) <= 1000);
do $patch$
declare
  item record;
  def text;
begin
  for item in select * from (values
    ('public.explanatory_save(uuid, uuid, jsonb)', '(report_id, code, budget_a, ordered_b, needed_c)', '(report_id, code, budget_a, ordered_b, needed_c, note)'),
    ('public.explanatory_save(uuid, uuid, jsonb)', $a$coalesce((l ->> 'neededC')::bigint, 0)$a$, $b$coalesce((l ->> 'neededC')::bigint, 0), btrim(coalesce(l ->> 'note', ''))$b$),
    ('public.approval_doc_detail(text, uuid)', $a$jsonb_build_array('Giải thích', x.explanation)$a$,
      $b$jsonb_build_array('Giải thích', x.explanation || coalesce((select chr(10) || string_agg('Mã ' || l.code || ': ' || l.note, chr(10) order by l.code) from public.explanatory_report_lines l where l.report_id = x.id and l.note <> ''), ''))$b$),
    -- Mã vượt ngân sách (B + C > A) phải có giải thích riêng khi gửi ký
    ('public.explanatory_submit(uuid)', $a$raise exception 'EXP_EXPLANATION_REQUIRED'; end if;$a$,
      $b$raise exception 'EXP_EXPLANATION_REQUIRED'; end if;
  if exists (select 1 from public.explanatory_report_lines l where l.report_id = p_id and l.ordered_b + l.needed_c > l.budget_a and char_length(btrim(l.note)) < 5) then
    raise exception 'EXP_LINE_NOTE_REQUIRED:%', (select string_agg(l.code, ', ' order by l.code) from public.explanatory_report_lines l where l.report_id = p_id and l.ordered_b + l.needed_c > l.budget_a and char_length(btrim(l.note)) < 5);
  end if;$b$),
    -- Việc đã xong / đã hủy thì lời báo giao việc không còn hiện ở chuông
    ('public.my_notifications(integer)', $a$and (n.kind <> 'approval_returned'$a$,
      $b$and (n.kind <> 'task_assigned' or exists (
      select 1 from public.project_messages t where t.id = n.doc_id and t.deleted_at is null and t.status in ('open', 'doing')))
    and (n.kind <> 'approval_returned'$b$)
  ) as t(fn, old_text, new_text)
  loop
    def := pg_get_functiondef(item.fn::regprocedure);
    if position(item.old_text in def) = 0 then raise exception 'không thấy đoạn cần sửa trong %', item.fn; end if;
    execute replace(def, item.old_text, item.new_text);
  end loop;
end
$patch$;
