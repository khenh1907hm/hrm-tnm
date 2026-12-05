-- Chứng chỉ "An toàn làm việc trên cao" (CERT-15): đưa thẻ ATLĐ làm việc trên cao về đúng loại riêng.
--  * Trước đây thẻ được nhập vào loại ATLĐ chung (key atld, đang đặt tên "An toàn trong công trình xây dựng") với tên phân biệt
--    "Trên cao" / "Nhóm 3 - Làm việc trên cao", nên hiện "An toàn trong công trình xây dựng (Trên cao)" và loại
--    "An toàn làm việc trên cao" (bắt buộc với nhân viên kỹ thuật / hiện trường) luôn báo thiếu.
--  * 3 thẻ ATLĐ (số …/TATLĐ) bị nhập nhầm vào "Sức khỏe làm việc trên cao" cũng chuyển về.
--  * Mẫu xuất hồ sơ có nhóm gộp chứa atld thì thêm loại mới vào cùng nhóm để vẫn ra chung một tệp "An toàn".
-- Không có loại "An toàn làm việc trên cao" thì không làm gì.
do $$
declare
  target text;
  rec record;
  moved int := 0;
  archived int := 0;
begin
  select key into target from public.certificate_types
    where doc->>'name' = 'An toàn làm việc trên cao' and coalesce((doc->>'archived')::boolean, false) = false
    order by created_at limit 1;
  if target is null then
    raise notice 'Không có loại An toàn làm việc trên cao, bỏ qua';
    return;
  end if;

  -- 1) Thẻ ATLĐ trên cao trong loại ATLĐ chung (mọi trạng thái, giữ nguyên chuỗi thay thế)
  update public.certificates c set
    type = target,
    version = c.version + 1,
    doc = c.doc || jsonb_build_object(
      'type', target,
      'version', c.version + 1,
      'title', case when c.doc->>'title' = 'Nhóm 3 - Làm việc trên cao' then 'Nhóm 3' else '' end,
      'safetyGroup', null),
    updated_at = now()
  where c.type = 'atld' and c.doc->>'title' in ('Trên cao', 'Nhóm 3 - Làm việc trên cao');
  get diagnostics moved = row_count;

  -- 2) Thẻ ATLĐ nhập nhầm vào "Sức khỏe làm việc trên cao"
  for rec in select * from public.certificates c
    where c.type = 'custom-ctype-height-health' and c.doc->>'number' ilike '%/TATL%' loop
    if exists (select 1 from public.certificates o where o.employee_id = rec.employee_id and o.type = target and o.state = 'current'
               and upper(o.doc->>'number') = upper(rec.doc->>'number')) then
      -- Đã có đúng thẻ này ở loại mới: bản nhầm cho vào lưu trữ
      update public.certificates set
        state = 'archived', version = version + 1,
        doc = doc || jsonb_build_object('state', 'archived', 'version', version + 1, 'archiveReason', 'Trùng thẻ An toàn làm việc trên cao (nhập nhầm loại Sức khỏe làm việc trên cao)'),
        updated_at = now()
      where id = rec.id;
      archived := archived + 1;
    else
      update public.certificates c set
        type = target,
        version = c.version + 1,
        doc = c.doc || jsonb_build_object(
          'type', target, 'version', c.version + 1, 'safetyGroup', null,
          'title', case
            when exists (select 1 from public.certificates o where o.employee_id = c.employee_id and o.type = target and o.state = 'current' and o.id <> c.id and coalesce(o.doc->>'title', '') = 'Nhóm 3')
              then 'Nhóm 3 - 2'
            else 'Nhóm 3' end),
        updated_at = now()
      where c.id = rec.id;
      moved := moved + 1;
    end if;
  end loop;

  -- 3) Nhóm gộp trong mẫu xuất hồ sơ: nhóm nào có atld thì thêm loại mới
  update public.report_templates t set doc = jsonb_set(t.doc, '{certificateExport,groups}', (
      select jsonb_agg(case
        when g->'types' ? 'atld' and not (g->'types' ? target) then jsonb_set(g, '{types}', (g->'types') || to_jsonb(target))
        else g end)
      from jsonb_array_elements(t.doc->'certificateExport'->'groups') g))
  where jsonb_typeof(t.doc->'certificateExport'->'groups') = 'array'
    and exists (select 1 from jsonb_array_elements(t.doc->'certificateExport'->'groups') g where g->'types' ? 'atld' and not (g->'types' ? target));

  raise notice 'Đã chuyển % thẻ sang %, lưu trữ % bản trùng', moved, target, archived;
end $$;
