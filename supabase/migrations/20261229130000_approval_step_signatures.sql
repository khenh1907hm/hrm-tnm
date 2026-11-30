-- Chữ ký trên phiếu xuất ra (P-COST-01/03/05/08, P-CC-07, P-CF-03): lấy ảnh chữ ký trong hồ sơ nhân sự của người đã ký từng bước.
-- Chỉ trả về bước ĐÃ KÝ của phiếu mà người xem được xem; hồ sơ chưa có chữ ký thì không có dòng (phiếu ghi tên thay chữ ký).
create or replace function public.approval_step_signatures(p_ids uuid[])
returns table (step_id uuid, image text)
language sql
stable security definer
set search_path = ''
as $$
  select s.id, e.doc ->> 'signatureImage'
  from public.approval_steps s
  join public.profiles p on p.id = s.signer_id
  join public.employees e on e.id::text = p.employee_id
  where s.id = any (coalesce(p_ids, '{}'))
    and s.result = 'signed'
    and coalesce(e.doc ->> 'signatureImage', '') like 'data:image/%'
    and (select private.can_view_step_doc(s.doc_type, s.doc_id, s.project_id));
$$;
revoke all on function public.approval_step_signatures(uuid[]) from public, anon;
grant execute on function public.approval_step_signatures(uuid[]) to authenticated;
