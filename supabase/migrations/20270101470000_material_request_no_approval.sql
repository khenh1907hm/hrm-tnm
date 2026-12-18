-- Yêu cầu vật tư (P-COST-08) không cần ký duyệt: lập phiếu là dùng được ngay (nhập báo giá, làm POD).
-- Phiếu đang chờ ký từ trước vẫn giữ chuỗi ký cũ.

create or replace function public.material_request_submit(p_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare r public.material_requests;
begin
  select * into r from public.material_requests where id = p_id for update;
  if not found then raise exception 'MR_NOT_FOUND'; end if;
  if r.status not in ('draft', 'rejected') then raise exception 'MR_BAD_STATUS'; end if;
  if not (r.requester_id = auth.uid() or (select private.is_project_lead(r.project_id)) or (select private.in_department('material')) or (select private.is_admin())) then raise exception 'FORBIDDEN'; end if;
  if not exists (select 1 from public.material_request_items where request_id = p_id) then raise exception 'MR_NO_ITEMS'; end if;
  if exists (select 1 from public.material_request_items where request_id = p_id and btrim(unit) = '') then raise exception 'MR_UNIT_REQUIRED'; end if;
  update public.material_requests set status = 'approved', submitted_at = now(), approved_at = now() where id = p_id;
  -- Phiếu bị trả về trước đây còn chuỗi ký cũ: bỏ đi
  delete from public.approval_steps where doc_type = 'material' and doc_id = p_id;
end;
$$;

