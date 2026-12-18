-- Mã dự án trùng nếu chỉ khác hoa thường, khoảng trắng hoặc dấu - _ . / (PR2026-147 = PR-2026-147).
-- Chỉ kiểm khi tạo mới hoặc đổi mã, không đụng dự án đang có.
create or replace function private.project_code_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.code = old.code then return new; end if;
  if exists (select 1 from public.projects p where p.id <> new.id
    and regexp_replace(lower(p.code), '[[:space:]_./-]', '', 'g') = regexp_replace(lower(new.code), '[[:space:]_./-]', '', 'g')) then
    raise exception 'PROJECT_CODE_DUPLICATE' using errcode = '23505';
  end if;
  return new;
end;
$$;
revoke all on function private.project_code_guard() from public, anon, authenticated;
drop trigger if exists project_code_guard on public.projects;
create trigger project_code_guard before insert or update of code on public.projects
  for each row execute function private.project_code_guard();
