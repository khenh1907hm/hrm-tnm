-- Cột "Nhà cung cấp / thầu phụ" là giá báo: phiếu ký ngân sách ghi rõ
do $mig$
declare d text := pg_get_functiondef('public.approval_doc_detail(text,uuid)'::regprocedure);
  a text := $q$nullif(l.supplier, ''), nullif(l.remark, '')$q$;
begin
  if position(a in d) = 0 then raise exception 'unexpected definition'; end if;
  execute replace(d, a, $q$case when l.supplier ~ '^[0-9][0-9.]*$' then 'NCC / thầu phụ báo ' || l.supplier || ' đ' else nullif(l.supplier, '') end, nullif(l.remark, '')$q$);
end $mig$;
