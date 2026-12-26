"use client";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { Search, UserRound, X } from "lucide-react";
import { normalizeText } from "../../../lib/text";
import type { ChatPerson } from "../../../modules/projects/chat";
import { MEMBER_ROLE_LABELS, type MemberRole } from "../../../modules/projects/types";

type ChatMemberRole = { role: MemberRole; displayName: string };
const NOTE_LABELS: Record<string, string> = { leader: "Lãnh đạo", technical: "Kỹ thuật", material: "Vật tư", warehouse: "Kho", accounting: "Kế toán", intake: "Tiếp nhận", sales: "Kinh doanh", approver: "Người duyệt", director: "Giám đốc / Admin" };
export const noteLabel = (person: ChatPerson, members: readonly ChatMemberRole[]) => {
  // "leader" là Tổ trưởng trong dự án, hoặc phòng Lãnh đạo: xem người đó có trong tổ của dự án không
  if (person.note === "leader" && members.some((member) => member.role === "leader" && member.displayName === person.name)) return MEMBER_ROLE_LABELS.leader;
  return NOTE_LABELS[person.note] ?? MEMBER_ROLE_LABELS[person.note as MemberRole] ?? "";
};

/** Ô chọn người trong nhóm của dự án: gõ tên hoặc bộ phận. */
export function PeoplePicker(props: { label: string; people: ChatPerson[] | null; members: readonly ChatMemberRole[]; me: string | null; value: string[]; onChange: (next: string[]) => void }) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const listId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => { if (!box.current?.contains(event.target as Node)) setOpen(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [open]);
  const people = useMemo(() => props.people ?? [], [props.people]);
  const tokens = normalizeText(query).split(/\s+/).filter(Boolean);
  const matches = people.filter((person) => person.userId !== props.me && !props.value.includes(person.userId) && tokens.every((token) => normalizeText(`${person.name} ${noteLabel(person, props.members)}`).includes(token)));
  const pick = (person: ChatPerson) => { props.onChange([...props.value, person.userId]); setQuery(""); };
  return (
    <div className="field pc-people" ref={box}>
      <span>{props.label}</span>
      <div className="pc-people-box">
        {props.value.map((id) => { const name = people.find((person) => person.userId === id)?.name ?? "?"; return <span key={id} className="pc-chip">{name}<button type="button" className="pc-x" aria-label={`Bỏ ${name}`} onClick={() => props.onChange(props.value.filter((item) => item !== id))}><X size={13} aria-hidden="true" /></button></span>; })}
        <span className="pc-search"><Search size={14} aria-hidden="true" /><input type="text" role="combobox" aria-label={props.label} aria-expanded={open} aria-controls={listId} value={query} placeholder={props.people ? "Tìm tên hoặc bộ phận" : "Đang tải…"} onFocus={() => setOpen(true)} onChange={(event) => { setQuery(event.target.value); setOpen(true); }}
          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (open && matches[0] && query.trim()) pick(matches[0]); } else if (event.key === "Escape") setOpen(false); else if (event.key === "Backspace" && !query && props.value.length) props.onChange(props.value.slice(0, -1)); }} /></span>
      </div>
      {open && props.people && <ul className="pc-options" id={listId}>{matches.length ? matches.slice(0, 50).map((person) => <li key={person.userId}><button type="button" onClick={() => pick(person)}><UserRound size={15} aria-hidden="true" /> {person.name} <small className="muted">{noteLabel(person, props.members)}</small></button></li>) : <li className="muted">Không có ai khớp. Chỉ chọn được người có tài khoản và mở được dự án này.</li>}</ul>}
    </div>
  );
}
