"use client";
import { useEffect, useRef, useState } from "react";
import { Eye, EyeOff, Pencil, Search, Settings, Trash2 } from "lucide-react";
import { normalizeText } from "../../../lib/text";
import type { ProjectNavGroup, ProjectTab } from "./projectNav";

/** Góc phải đầu dự án: ô tìm mục và nút bánh răng gom Cài đặt, Sửa, Ẩn, Xóa. */
export function ProjectHeaderTools(props: {
  groups: readonly ProjectNavGroup[]; onTab: (tab: ProjectTab) => void; busy: boolean; archived: boolean;
  onSettings?: (() => void) | undefined; onEdit?: (() => void) | undefined; onToggleHidden?: (() => void) | undefined; onRemove?: (() => void) | undefined;
}) {
  const [query, setQuery] = useState("");
  const [menu, setMenu] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const gear = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!menu && !query) return;
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) { setMenu(false); setQuery(""); } };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu, query]);
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const found = tokens.length ? props.groups.flatMap((group) => group.items.filter((item) => { const text = normalizeText(`${group.label} ${item.label} ${item.find}`); return tokens.every((token) => text.includes(token)); }).map((item) => ({ group, item }))) : [];
  const open = (tab: ProjectTab) => { setQuery(""); props.onTab(tab); };
  const run = (action: () => void) => { setMenu(false); action(); };
  const hasMenu = props.onSettings || props.onEdit || props.onToggleHidden || props.onRemove;
  return (
    <div className="pj-head-tools" ref={box} onKeyDown={(event) => { if (event.key === "Escape") { if (menu) gear.current?.focus(); setMenu(false); setQuery(""); } }}>
      {props.groups.length > 0 && <div className="pj-find">
        <Search size={16} aria-hidden="true" />
        <input type="search" placeholder="Tìm mục trong dự án" aria-label="Tìm mục trong dự án" autoComplete="off" value={query} onChange={(event) => { setMenu(false); setQuery(event.target.value); }}
          onKeyDown={(event) => { if (event.key === "Enter" && found[0]) open(found[0].item.tab); }} />
        {tokens.length > 0 && <div className="pj-head-pop">
          {found.map(({ group, item }) => <button key={item.tab} type="button" onClick={() => open(item.tab)}><span>{item.label}{item.label !== group.label && <small className="muted">trong {group.label}</small>}</span></button>)}
          {!found.length && <p className="muted">Không có mục này. Thử “hợp đồng”, “chấm công”, “thanh toán”.</p>}
        </div>}
      </div>}
      {hasMenu && <div className="pj-gear">
        <button ref={gear} type="button" className="button icon-button" aria-label="Cài đặt và thao tác với dự án" title="Cài đặt, sửa, ẩn, xóa dự án" aria-expanded={menu} disabled={props.busy} onClick={() => { setQuery(""); setMenu(!menu); }}><Settings size={18} aria-hidden="true" /></button>
        {menu && <div className="pj-head-pop">
          {props.onSettings && <button type="button" onClick={() => run(props.onSettings!)}><Settings size={16} aria-hidden="true" /> Cài đặt dự án</button>}
          {props.onEdit && <button type="button" onClick={() => run(props.onEdit!)}><Pencil size={16} aria-hidden="true" /> Sửa dự án</button>}
          {props.onToggleHidden && <button type="button" onClick={() => run(props.onToggleHidden!)}>{props.archived ? <><Eye size={16} aria-hidden="true" /> Hiện lại dự án</> : <><EyeOff size={16} aria-hidden="true" /> Ẩn dự án</>}</button>}
          {props.onRemove && <button type="button" className="danger" onClick={() => run(props.onRemove!)}><Trash2 size={16} aria-hidden="true" /> Xóa dự án</button>}
        </div>}
      </div>}
    </div>
  );
}
