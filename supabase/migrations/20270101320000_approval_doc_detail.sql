-- Chi tiết một phiếu cho app điện thoại: nội dung, giai đoạn ký, tệp đính kèm trong một lượt.
-- security invoker: chỉ đọc được những gì RLS cho phép người gọi.
create or replace function private.vnd(x numeric) returns text language sql immutable set search_path = ''
as $$ select replace(to_char(round(coalesce(x, 0)), 'FM999,999,999,999,990'), ',', '.') || ' đ' $$;
create or replace function private.qty(x numeric) returns text language sql immutable set search_path = ''
as $$ select translate(regexp_replace(to_char(coalesce(x, 0), 'FM999,999,999,990.999'), '\.$', ''), ',.', '.,') $$;
create or replace function private.dmy(x date) returns text language sql immutable set search_path = ''
as $$ select coalesce(to_char(x, 'DD/MM/YYYY'), '') $$;
revoke all on function private.vnd(numeric), private.qty(numeric), private.dmy(date) from public, anon;
grant execute on function private.vnd(numeric), private.qty(numeric), private.dmy(date) to authenticated;

create or replace function public.approval_doc_detail(p_type text, p_doc uuid)
returns jsonb language plpgsql stable security invoker set search_path = ''
as $$
declare
  facts jsonb := '[]'; items jsonb := '[]'; totals jsonb := '[]'; files jsonb := '[]'; steps jsonb;
  o public.purchase_orders; pay public.purchase_payments; am public.purchase_amendments; m public.material_requests;
  c public.project_contracts; x public.explanatory_reports; b public.project_budget_sheets;
  oid uuid; vat numeric; sub numeric; found_doc boolean := false;
begin
  if p_type in ('purchase', 'payment', 'amendment') then
    if p_type = 'payment' then
      select * into pay from public.purchase_payments where id = p_doc;
      oid := pay.order_id;
      if pay.id is not null then
        found_doc := true;
        facts := jsonb_build_array(
          jsonb_build_array('Số đề nghị', pay.rfp_no),
          jsonb_build_array('Loại', case pay.kind when 'advance' then 'Tạm ứng' when 'prepayment' then 'Thanh toán trước' else 'Thanh toán còn lại' end),
          jsonb_build_array('Người nhận', pay.payee),
          jsonb_build_array('Số hóa đơn', concat_ws(' · ', nullif(pay.invoice_no, ''), nullif(private.dmy(pay.invoice_date), ''))),
          jsonb_build_array('Tiền trước thuế', private.vnd(pay.amount)), jsonb_build_array('Thuế GTGT', private.vnd(pay.vat_amount)),
          jsonb_build_array('Tổng đề nghị', private.vnd(pay.amount + coalesce(pay.vat_amount, 0))),
          jsonb_build_array('Ghi chú đề nghị', pay.note), jsonb_build_array('Ghi chú duyệt', pay.decision_note));
      end if;
    elsif p_type = 'amendment' then
      select * into am from public.purchase_amendments where id = p_doc;
      oid := am.order_id;
      if am.id is not null then
        found_doc := true;
        facts := jsonb_build_array(
          jsonb_build_array('Số phụ lục', am.number), jsonb_build_array('Người lập', am.requested_by_name),
          jsonb_build_array('Lý do', concat_ws(': ', case am.reason_kind when 'cash' then 'Công ty thiếu tiền / cần giãn thanh toán' when 'supplier' then 'Nhà cung cấp yêu cầu thay đổi' else 'Lý do khác' end, nullif(am.reason, ''))),
          jsonb_build_array('Điều kiện cũ', (select string_agg(case s->>'kind' when 'advance' then 'Tạm ứng' when 'prepayment' then 'Trước nhận hàng' else 'Sau nhận hàng' end || ' ' || (s->>'pct') || '%' || coalesce(' (hạn ' || private.dmy((s->>'due')::date) || ')', ''), '; ') from jsonb_array_elements(am.old_terms->'schedule') s)),
          jsonb_build_array('Điều kiện mới', (select string_agg(case s->>'kind' when 'advance' then 'Tạm ứng' when 'prepayment' then 'Trước nhận hàng' else 'Sau nhận hàng' end || ' ' || (s->>'pct') || '%' || coalesce(' (hạn ' || private.dmy((s->>'due')::date) || ')', ''), '; ') from jsonb_array_elements(am.new_terms->'schedule') s)),
          jsonb_build_array('Ghi chú duyệt', am.decision_note));
      end if;
    else
      oid := p_doc;
    end if;
    select * into o from public.purchase_orders where id = oid;
    if o.id is not null then
      found_doc := true;
      facts := facts || jsonb_build_array(
        jsonb_build_array('Số đơn', coalesce(nullif(o.po_no, ''), o.code)), jsonb_build_array('Nội dung', o.title), jsonb_build_array('Nhà cung cấp', o.supplier),
        jsonb_build_array('Liên hệ NCC', concat_ws(' · ', nullif(o.supplier_contact, ''), nullif(o.supplier_phone, ''), nullif(o.supplier_email, ''))),
        jsonb_build_array('Địa chỉ NCC', o.supplier_address),
        jsonb_build_array('Người đề nghị', concat_ws(' · ', nullif(o.requester_name, ''), nullif(o.department, ''))),
        jsonb_build_array('Cần ngày', private.dmy(o.needed_by)), jsonb_build_array('NCC hẹn giao', private.dmy(o.expected_delivery)),
        jsonb_build_array('Giao tới', o.delivery_address), jsonb_build_array('Mã ngân sách', o.budget_code),
        jsonb_build_array('Thanh toán', concat_ws(', ', case when o.advance_required then 'tạm ứng ' || coalesce(private.qty(o.advance_pct), '') || '%' end,
          case when o.prepay_required then 'trả trước khi giao ' || coalesce(private.qty(o.prepay_pct) || '%', 'phần còn lại') end,
          case when o.payment_due_mode = 'days' then 'sau nhận hàng trong ' || o.payment_due_days || ' ngày' else 'sau nhận hàng chi ngày 15 tháng sau' end)),
        jsonb_build_array('Trạng thái', case o.status when 'draft' then 'Nháp' when 'submitted' then 'Chờ duyệt' when 'approved' then 'Đã duyệt' when 'rejected' then 'Bị từ chối' when 'ordered' then 'Đang theo dõi' when 'received' then 'Đã nhận hàng' when 'completed' then 'Hoàn tất' else 'Đã hủy' end),
        jsonb_build_array('Ghi chú', o.note), jsonb_build_array('Ghi chú duyệt đơn', o.decision_note));
      select coalesce(jsonb_agg(jsonb_build_object('title', i.name, 'sub', i.spec, 'left', private.qty(i.quantity) || ' ' || i.unit || ' × ' || private.vnd(i.unit_price), 'right', private.vnd(i.quantity * i.unit_price)) order by i.sort), '[]'),
             coalesce(sum(i.quantity * i.unit_price), 0) into items, sub from public.purchase_items i where i.order_id = o.id;
      vat := coalesce(o.vat_rate, 8);
      totals := jsonb_build_array(jsonb_build_array('Cộng (chưa VAT)', private.vnd(sub)), jsonb_build_array('VAT ' || private.qty(vat) || '%', private.vnd(round(sub * vat / 100))), jsonb_build_array('Tổng cộng', private.vnd(sub + round(sub * vat / 100))));
      select coalesce(jsonb_agg(jsonb_build_object('bucket', 'purchase-files', 'path', f.path, 'name', f.file_name, 'size', f.size_bytes, 'by', f.uploaded_by_name) order by f.created_at), '[]') into files from public.purchase_attachments f where f.order_id = o.id;
    end if;

  elsif p_type = 'material' then
    select * into m from public.material_requests where id = p_doc;
    if m.id is not null then
      found_doc := true;
      facts := jsonb_build_array(jsonb_build_array('Số phiếu', m.number), jsonb_build_array('Người yêu cầu', m.requester_name), jsonb_build_array('Ngày yêu cầu', private.dmy(m.requested_on)), jsonb_build_array('Ghi chú', m.note));
      select coalesce(jsonb_agg(jsonb_build_object('title', i.name, 'sub', concat_ws(' · ', nullif(i.spec, ''), nullif(i.maker, ''), nullif(i.note, '')), 'left', coalesce('Cần ngày ' || nullif(private.dmy(i.needed_on), ''), ''), 'right', private.qty(i.quantity) || ' ' || i.unit) order by i.sort), '[]') into items from public.material_request_items i where i.request_id = m.id;
      select coalesce(jsonb_agg(jsonb_build_array(case when q.selected then '✓ ' else '' end || q.supplier,
          private.vnd((select sum(i.quantity * coalesce((q.prices->>(i.id::text))::numeric, 0)) from public.material_request_items i where i.request_id = m.id))) order by q.created_at), '[]')
        into totals from public.material_quotes q where q.request_id = m.id;
    end if;

  elsif p_type = 'contract' then
    select * into c from public.project_contracts where id = p_doc;
    if c.id is not null then
      found_doc := true;
      facts := jsonb_build_array(
        jsonb_build_array('Lần', c.revision::text), jsonb_build_array('Loại', case c.confirmation when 'confirmed' then 'Xác nhận' else 'Xác nhận tạm' end),
        jsonb_build_array('Nội dung', c.description), jsonb_build_array('Khách hàng', c.customer_name), jsonb_build_array('Chủ đầu tư', c.owner_name),
        jsonb_build_array('Số báo giá', concat_ws(' · ', nullif(c.quote_no, ''), nullif(private.dmy(c.quote_date), ''))),
        jsonb_build_array('PO / email khách', concat_ws(' · ', nullif(c.customer_doc_no, ''), nullif(private.dmy(c.customer_doc_date), ''))),
        jsonb_build_array('Thời gian', concat_ws(' – ', nullif(private.dmy(c.start_on), ''), nullif(private.dmy(c.end_on), ''))),
        jsonb_build_array('Thanh toán', c.payment_terms),
        jsonb_build_array('Hồ sơ kèm', (select string_agg(l.label, '; ') from (values ('signedQuoteOrPo', 'Báo giá có ký xác nhận hoặc PO / Hợp đồng'), ('stampedQuote', 'Báo giá TNM gửi có ký đóng dấu'), ('customerInstruction', 'Thông tin hướng dẫn từ khách hàng'), ('masterSchedule', 'Tiến độ tổng'), ('drawings', 'Bản vẽ')) l(key, label) where (c.attachments->>l.key)::boolean)),
        jsonb_build_array('Ghi chú', c.note));
      totals := jsonb_build_array(jsonb_build_array('Giá trị báo giá', private.vnd(c.quote_value)), jsonb_build_array('Giá trị xác nhận', private.vnd(c.confirmed_value)));
      select coalesce(jsonb_agg(jsonb_build_object('bucket', 'project-files', 'path', f.path, 'name', f.file_name, 'size', f.size_bytes, 'by', f.uploaded_by_name) order by f.created_at), '[]') into files from public.contract_attachments f where f.contract_id = c.id;
    end if;

  elsif p_type = 'explanatory' then
    select * into x from public.explanatory_reports where id = p_doc;
    if x.id is not null then
      found_doc := true;
      facts := jsonb_build_array(
        jsonb_build_array('Số báo cáo', x.number),
        jsonb_build_array('Loại', case x.kind when 'budget_change' then 'Thay đổi bảng ngân sách' when 'warranty' then 'Công việc bảo hành' else 'Khác' end),
        jsonb_build_array('Người lập', x.created_by_name), jsonb_build_array('Ngày hoàn thành', private.dmy(x.warranty_done_on)), jsonb_build_array('Giải thích', x.explanation));
      -- Số đã đặt chỉ Admin, sếp thấy (như bản web)
      select coalesce(jsonb_agg(jsonb_build_object('title', 'Mã ' || l.code, 'sub', 'Ngân sách ' || private.vnd(l.budget_a) || case when (select private.is_director()) then ' · đã đặt ' || private.vnd(l.ordered_b) else '' end, 'left', 'Cần thêm', 'right', private.vnd(l.needed_c)) order by l.code), '[]'),
             jsonb_build_array(jsonb_build_array('Tổng cần thêm', private.vnd(coalesce(sum(l.needed_c), 0)))) into items, totals from public.explanatory_lines l where l.report_id = x.id;
      select coalesce(jsonb_agg(jsonb_build_object('bucket', 'project-files', 'path', f.path, 'name', f.file_name, 'size', f.size_bytes, 'by', f.uploaded_by_name) order by f.created_at), '[]') into files from public.explanatory_attachments f where f.report_id = x.id;
    end if;

  elsif p_type = 'budget' then
    select * into b from public.project_budget_sheets where id = p_doc;
    if b.id is not null then
      found_doc := true;
      facts := jsonb_build_array(jsonb_build_array('Số ngân sách', b.number), jsonb_build_array('Loại', case b.confirmation when 'confirmed' then 'Xác nhận' else 'Xác nhận tạm' end), jsonb_build_array('Số báo giá', b.quote_no), jsonb_build_array('Ghi chú', b.note));
      select coalesce(jsonb_agg(jsonb_build_object('title', 'Mã ' || l.code, 'sub', concat_ws(' · ', nullif(l.supplier, ''), nullif(l.remark, '')), 'left', 'Ngân sách', 'right', private.vnd(l.budget)) order by l.code), '[]'),
             coalesce(sum(l.budget), 0) into items, sub from public.project_budget_lines l where l.sheet_id = b.id;
      totals := jsonb_build_array(jsonb_build_array('Giá báo khách', private.vnd(b.offer_price)), jsonb_build_array('Giá trị hợp đồng', private.vnd(b.contract_value)), jsonb_build_array('Tổng ngân sách', private.vnd(sub)));
    end if;
  end if;

  select coalesce(jsonb_agg(jsonb_build_object('id', s.id, 'role', s.role, 'assignee', s.assignee_name, 'result', s.result, 'signer', s.signer_name, 'note', s.note,
      'actedAt', private.dmy((s.acted_at at time zone 'Asia/Ho_Chi_Minh')::date), 'target', private.dmy(s.target_date)) order by s.seq, s.created_at), '[]')
    into steps from public.approval_steps s where s.doc_type = p_type and s.doc_id = p_doc;

  if not found_doc then return null; end if;
  return jsonb_build_object('facts', (select coalesce(jsonb_agg(f), '[]') from jsonb_array_elements(facts) f where coalesce(f->>1, '') <> ''),
    'items', items, 'totals', totals, 'files', files, 'steps', steps);
end;
$$;
revoke all on function public.approval_doc_detail(text, uuid) from public, anon;
grant execute on function public.approval_doc_detail(text, uuid) to authenticated;
