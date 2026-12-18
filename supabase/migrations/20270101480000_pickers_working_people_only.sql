-- Ô chọn thành viên chỉ liệt kê người còn làm: bỏ thêm trạng thái "Không hoạt động" (trước đây chỉ bỏ "Đã nghỉ việc" và hồ sơ lưu trữ).
-- Tra theo mã (p_id) vẫn trả người không hoạt động để màn hình cũ còn hiện được tên.
do $$
declare f text; d text; fixed text;
begin
  foreach f in array array['public.people_picker(text,text)', 'public.org_chart_people(text,text)'] loop
    d := pg_get_functiondef(f::regprocedure);
    if position('''inactive''' in d) = 0 then
      fixed := replace(d, 'coalesce(e.doc ->> ''status'', ''active'') <> ''resigned''',
        'coalesce(e.doc ->> ''status'', ''active'') <> ''resigned'' and (p_id is not null or coalesce(e.doc ->> ''status'', ''active'') <> ''inactive'')');
      if fixed = d then raise exception 'Không sửa được %', f; end if;
      execute fixed;
    end if;
  end loop;
  d := pg_get_functiondef('public.maintenance_member_candidates(uuid,text)'::regprocedure);
  if position('''inactive''' in d) = 0 then
    fixed := replace(d, 'coalesce(e.doc ->> ''status'', ''active'') <> ''resigned''', 'coalesce(e.doc ->> ''status'', ''active'') not in (''resigned'', ''inactive'')');
    if fixed = d then raise exception 'Không sửa được maintenance_member_candidates'; end if;
    execute fixed;
  end if;
end;
$$;
