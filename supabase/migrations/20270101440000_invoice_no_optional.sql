-- Đề nghị thanh toán (P-CF-03): số hóa đơn không còn bắt buộc (có nhà cung cấp chỉ xuất hóa đơn sau khi nhận tiền).
-- Lấy định nghĩa purchase_request_rfp đang chạy rồi chỉ cắt đúng dòng kiểm tra, giữ nguyên mọi thay đổi của các migration trước.
do $$
declare d text;
begin
  d := pg_get_functiondef('public.purchase_request_rfp(uuid,text,bigint,bigint,text,date,text,text)'::regprocedure);
  d := regexp_replace(d, $re$\n[ \t]*if p_kind <> 'advance' and char_length\(btrim\(coalesce\(p_invoice_no, ''\)\)\) < 1 then raise exception 'PO_INVOICE_REQUIRED'; end if;$re$, '');
  if position('PO_INVOICE_REQUIRED' in d) > 0 then raise exception 'Không cắt được dòng kiểm tra số hóa đơn trong purchase_request_rfp'; end if;
  execute d;
end $$;
