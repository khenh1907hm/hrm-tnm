-- Sơ đồ tổ chức dự án: lấy thêm email trong hồ sơ nhân sự khi chọn người (người không xem được hồ sơ nhân sự).
drop function if exists public.org_chart_people(text, text);
create function public.org_chart_people(p_query text default '', p_id text default null)
returns table (id text, code text, name text, "position" text, phone text, email text)
language sql
stable
security definer
set search_path = ''
as $$
  select e.id, e.code, e.doc ->> 'name', coalesce(e.doc ->> 'position', ''), coalesce(e.doc ->> 'phone', ''), coalesce(e.doc ->> 'email', '')
  from public.employees e
  where (select private.can_pick_org_people())
    and (p_id is null or e.id = p_id)
    and coalesce(e.doc ->> 'archivedAt', '') = ''
    and coalesce(e.doc ->> 'status', 'active') <> 'resigned'
    and (coalesce(btrim(p_query), '') = '' or lower(e.code || ' ' || coalesce(e.doc ->> 'name', '')) like '%' || lower(btrim(p_query)) || '%')
  order by e.code
  limit 100;
$$;
revoke all on function public.org_chart_people(text, text) from public, anon;
grant execute on function public.org_chart_people(text, text) to authenticated;
