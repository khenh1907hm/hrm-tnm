-- Gửi ký Confirm Contract không còn bắt buộc số PO / HĐ hay báo giá có ký đính kèm (thiếu hồ sơ chỉ cảnh báo cho người ký).
-- Lấy định nghĩa contract_submit đang chạy (đã đổi sang quyền can_prepare_contract ở migration 20270101300000) rồi chỉ cắt đúng dòng kiểm tra chứng từ.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.contract_submit(uuid)'::regprocedure);
  d := regexp_replace(d, $re$\n[ \t]*if c\.confirmation = 'confirmed' and c\.customer_doc_no = ''[^\n]*CONTRACT_CUSTOMER_DOC_REQUIRED[^\n]*$re$, '');
  if position('CONTRACT_CUSTOMER_DOC_REQUIRED' in d) > 0 then raise exception 'Không cắt được dòng kiểm tra chứng từ trong contract_submit'; end if;
  execute d;
end $$;

-- Trigger không còn chặn đổi sang 'submitted' khi chưa có tệp báo giá có ký / PO
create or replace function private.contract_status_guard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  return new;
end;
$$;
