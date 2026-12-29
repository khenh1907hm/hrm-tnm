-- 1) Vai trò trong dự án:
--    Chỉ huy trưởng: xem ngày công, thành viên; không xem tiền và các khâu mua hàng.
--    An toàn: lập báo cáo; không xem ngày công, không xem mua hàng.
--    PM, Kỹ sư của dự án: xem toàn bộ dự án, trừ số tiền còn lại (chỉ Admin, Giám đốc thấy).
-- 2) Báo cáo giải thích P-COST-05: mỗi mã ngân sách có tệp đính kèm riêng (kind = 'line-<mã>').

-- Đang giữ vai trò công trường (Chỉ huy trưởng / An toàn) trong dự án. Vai trò trong dự án thắng vai trò tài khoản:
-- tài khoản Kỹ sư mà vào dự án làm Chỉ huy trưởng thì không được tính như PM.
create or replace function private.has_site_role(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select pid is not null and not (select private.is_project_pm(pid)) and not (select private.is_director())
    and private.project_roles(pid) && array['commander', 'safety'];
$$;

-- Chỉ có vai trò công trường, không được giao việc nào khác liên quan mua hàng:
-- phòng ban (Kỹ thuật, Vật tư, Kế toán…), quyền Admin tick, quyền mua hàng PM cấp, người ký duyệt vẫn làm được việc của mình.
create or replace function private.is_site_only(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select (select private.has_site_role(pid))
    and not (select private.in_any_department())
    and not (select private.has_access('purchases.view'))
    and not (select private.has_access('projects.finance'))
    and not (select private.has_project_access(pid))
    and not (select private.is_project_buyer())
    and not (select private.is_project_approver(pid));
$$;

-- Phụ trách dự án trong các khâu mua hàng (PM, Kỹ sư); Chỉ huy trưởng không còn.
create or replace function private.is_purchase_lead(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$ select (select private.is_project_lead(pid)) and not (select private.has_site_role(pid)); $$;

revoke all on function private.has_site_role(uuid), private.is_site_only(uuid), private.is_purchase_lead(uuid) from public, anon;
grant execute on function private.has_site_role(uuid), private.is_site_only(uuid), private.is_purchase_lead(uuid) to authenticated;

create or replace function public.i_see_project_purchases(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$ select (select private.can_view_project(pid)) and not (select private.is_site_only(pid)); $$;
revoke all on function public.i_see_project_purchases(uuid) from public, anon;
grant execute on function public.i_see_project_purchases(uuid) to authenticated, service_role;

create or replace function private.is_project_engineer(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select pid is not null and (select private.my_employee_id()) is not null and (select private.can_view_project(pid))
    and not (select private.has_site_role(pid)) and (
    exists (select 1 from public.project_members m
            where m.project_id = pid and m.employee_id = (select private.my_employee_id())
              and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
              and (m.role = 'engineer' or (select private.can_create_own_project())))
    or ((select private.can_create_own_project()) and (
          (select private.is_in_org_chart(pid))
          -- Người tạo dự án (kỹ sư / kỹ thuật) cũng là người làm dự án, dù chưa tự thêm mình vào thành viên
          or exists (select 1 from public.projects p where p.id = pid and p.created_by = (select auth.uid()))))
  );
$$;

-- Số đã đặt / số tiền còn lại theo mã: chỉ Admin, Giám đốc
create or replace function private.can_see_code_balance(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$ select (select private.is_director()); $$;

create or replace function private.can_prepare_contract(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select (select private.can_edit_budget(pid)) or (
    (select private.can_view_project(pid)) and not (select private.has_site_role(pid)) and (
      (select private.can_create_own_project())
      or exists (
        select 1 from public.project_members m
        where m.project_id = pid and m.role = 'engineer' and m.employee_id = (select private.my_employee_id())
          and (m.left_on is null or m.left_on >= (now() at time zone 'Asia/Ho_Chi_Minh')::date)
      )
    )
  );
$$;

create or replace function private.can_view_material(pid uuid)
returns boolean language sql stable security definer set search_path to ''
as $$
  select ((select private.can_view_project(pid)) and not (select private.is_site_only(pid)))
    or (select private.in_any_department()) or (select private.has_access('purchases.view'));
$$;

-- Sửa đúng chỗ trong các hàm dài, giữ nguyên phần còn lại; không tìm thấy đoạn cần sửa thì dừng cả migration.
do $$
declare f regprocedure; def text; next text; name text;
begin
  foreach name in array array['my_purchase_tasks', 'purchase_supplier_accept', 'purchase_issue_po', 'can_quote', 'material_request_submit', 'can_do_stage',
    'purchase_receive', 'material_request_save', 'material_group_to_order', 'purchase_request_rfp', 'purchase_set_invoice', 'purchase_reschedule', 'purchase_amend_request'] loop
    for f in select p.oid::regprocedure from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private') and p.proname = name and p.prokind = 'f' loop
      def := pg_get_functiondef(f);
      next := replace(def, 'private.is_project_lead(', 'private.is_purchase_lead(');
      if next = def and position('private.is_purchase_lead(' in def) = 0 then raise exception 'Không thấy is_project_lead trong %', f; end if;
      execute next;
    end loop;
  end loop;

  def := pg_get_functiondef('private.can_view_purchase(uuid)'::regprocedure);
  next := replace(def, '(select private.is_project_insider(o.project_id))', '((select private.is_project_insider(o.project_id)) and not (select private.is_site_only(o.project_id)))');
  if next = def then raise exception 'Không sửa được can_view_purchase'; end if;
  execute next;

  -- Ngân sách của mã (A) và "vượt ngân sách" cũng là tiền
  def := pg_get_functiondef('public.purchase_budget_status(uuid, text, bigint, uuid)'::regprocedure);
  next := replace(def, '((select private.can_view_project(p_project)) or', '(((select private.can_view_project(p_project)) and not (select private.is_site_only(p_project))) or');
  if next = def then raise exception 'Không sửa được purchase_budget_status'; end if;
  execute next;

  -- Gửi ký: mã có giải thích (hoặc vượt ngân sách) phải kèm tệp của chính mã đó
  def := pg_get_functiondef('public.explanatory_submit(uuid)'::regprocedure);
  next := replace(def, $q$  if r.kind = 'warranty' and r.warranty_done_on is null$q$, $q$  if exists (select 1 from public.explanatory_report_lines l where l.report_id = p_id and (l.ordered_b + l.needed_c > l.budget_a or btrim(l.note) <> '')
      and not exists (select 1 from public.explanatory_attachments a where a.report_id = p_id and a.kind = 'line-' || l.code)) then
    raise exception 'EXP_LINE_FILE_REQUIRED:%', (select string_agg(l.code, ', ' order by l.code) from public.explanatory_report_lines l where l.report_id = p_id and (l.ordered_b + l.needed_c > l.budget_a or btrim(l.note) <> '')
      and not exists (select 1 from public.explanatory_attachments a where a.report_id = p_id and a.kind = 'line-' || l.code));
  end if;
  if r.kind = 'warranty' and r.warranty_done_on is null$q$);
  if next = def then raise exception 'Không sửa được explanatory_submit'; end if;
  execute next;

  -- Người ký xem trên điện thoại: ghi rõ tệp thuộc mã nào
  def := pg_get_functiondef('public.approval_doc_detail(text, uuid)'::regprocedure);
  next := replace(def, $q$'path', f.path, 'name', f.file_name, 'size', f.size_bytes, 'by', f.uploaded_by_name) order by f.created_at), '[]') into files from public.explanatory_attachments f$q$,
    $q$'path', f.path, 'name', case when f.kind like 'line-%' then 'Mã ' || substr(f.kind, 6) || ' · ' else '' end || f.file_name, 'size', f.size_bytes, 'by', f.uploaded_by_name) order by (f.kind not like 'line-%'), f.kind, f.created_at), '[]') into files from public.explanatory_attachments f$q$);
  if next = def then raise exception 'Không sửa được approval_doc_detail'; end if;
  execute next;
end $$;

-- Tệp theo mã: kind = 'line-<mã>'
do $$
declare c text;
begin
  for c in select conname from pg_constraint where conrelid = 'public.explanatory_attachments'::regclass and contype = 'c' and pg_get_constraintdef(oid) like '%customerRequest%' loop
    execute format('alter table public.explanatory_attachments drop constraint %I', c);
  end loop;
end $$;
alter table public.explanatory_attachments add constraint explanatory_attachments_kind_check
  check (kind in ('customerRequest', 'overQuote', 'incident', 'drawing') or kind ~ '^line-[0-9A-Za-z._]{1,20}$');

create or replace function private.explanatory_attachment_flags()
returns trigger language plpgsql security definer set search_path to ''
as $$
declare
  rid uuid := coalesce(new.report_id, old.report_id);
  k text := coalesce(new.kind, old.kind);
begin
  -- Tệp của từng mã không phải ô "Hồ sơ kèm" trên mẫu P-COST-05
  if k like 'line-%' then return null; end if;
  update public.explanatory_reports
  set attachments = coalesce(attachments, '{}'::jsonb) || jsonb_build_object(k, exists (select 1 from public.explanatory_attachments a where a.report_id = rid and a.kind = k))
  where id = rid;
  return null;
end;
$$;

-- Đã gửi ký thì không gỡ tệp của mã nữa (trừ Admin)
drop policy if exists "explanatory_attachments: xóa" on public.explanatory_attachments;
create policy "explanatory_attachments: xóa" on public.explanatory_attachments for delete to authenticated using (
  (select private.can_view_explanatory(report_id)) and ((select private.is_admin()) or (
    uploaded_by = (select auth.uid())
    and (kind not like 'line-%' or exists (select 1 from public.explanatory_reports r where r.id = report_id and r.status in ('draft', 'rejected')))))
);
