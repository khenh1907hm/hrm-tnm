-- Người tạo dự án chưa chắc là PM: kỹ sư / nhân viên kỹ thuật tạo và chọn PM bất kỳ.
-- Người tạo xem được dự án mình tạo (không thêm quyền sửa, không thấy tiền);
-- trong 1 giờ đầu được thêm PM và thành viên để hoàn tất việc tạo.
alter table public.projects add column if not exists created_by uuid;
alter table public.projects alter column created_by set default auth.uid();

-- Không cho giả mạo hay đổi người tạo từ máy khách
create or replace function private.project_creator_stamp()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if (select auth.uid()) is not null then
    if tg_op = 'INSERT' then new.created_by := (select auth.uid()); else new.created_by := old.created_by; end if;
  end if;
  return new;
end;
$$;
drop trigger if exists project_creator_stamp on public.projects;
create trigger project_creator_stamp before insert or update on public.projects for each row execute function private.project_creator_stamp();

create or replace function private.is_setting_up_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.projects p
    where p.id = pid and p.created_by = (select auth.uid()) and p.created_at > now() - interval '1 hour'
  ) and (select private.can_create_own_project());
$$;
revoke all on function private.is_setting_up_project(uuid) from public, anon;
grant execute on function private.is_setting_up_project(uuid) to authenticated;

create or replace function private.can_view_project(pid uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select (select private.has_access('projects.view'))
    or (select private.is_project_pm(pid))
    or (select private.is_director())
    or (select private.in_any_department())
    or (select private.is_project_approver(pid))
    or (select private.has_project_access(pid))
    or exists (select 1 from public.projects p where p.id = pid and p.created_by = (select auth.uid()))
    or exists (
      select 1 from public.project_members m
      where m.project_id = pid and m.role <> 'worker' and m.employee_id = (select private.my_employee_id())
    );
$$;

alter policy "projects: thêm" on public.projects with check (
  (select private.can_manage_projects()) or (select private.can_create_own_project())
);
alter policy "projects: đọc" on public.projects using (
  (select private.can_view_project(projects.id)) or pm_employee_id = (select private.my_employee_id()) or created_by = (select auth.uid())
);
alter policy "project_members: thêm" on public.project_members with check (
  (select private.is_project_lead(project_members.project_id)) or (select private.can_manage_projects())
  or (select private.is_setting_up_project(project_members.project_id))
);
