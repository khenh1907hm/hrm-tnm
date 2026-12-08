import { useEffect, useId, useMemo, useState } from "react";
import { HardHat } from "lucide-react";
import type { Actor } from "../../modules/auth/permissions";
import { contactFromEmployee, DEFAULT_CONTACT_RELATION } from "../../modules/commanders/fromEmployee";
import type { Commander } from "../../modules/commanders/types";
import type { Employee } from "../../modules/employees/types";
import type { App } from "./shared";

/** Chỉ huy trưởng nhập tay: họ tên, số điện thoại, địa chỉ, quan hệ ghi trên hồ sơ. */
export type ContactChoice = { name: string; phone: string; address: string; relation: string };
export const EMPTY_CONTACT: ContactChoice = { name: "", phone: "", address: "", relation: DEFAULT_CONTACT_RELATION };

/** Tải toàn bộ nhân sự đang hoạt động (qua các trang) để chọn chỉ huy trưởng. */
export function useActiveEmployees(app: App, actor: Actor): Employee[] {
  const [employees, setEmployees] = useState<Employee[]>([]);
  useEffect(() => {
    let active = true;
    void (async () => {
      const all: Employee[] = [];
      for (let page = 1; ; page++) {
        const result = await app.employees.list(actor, { page, pageSize: 100, statuses: ["active", "on_leave"] });
        if (!result.ok) break;
        all.push(...result.value.items);
        if (page >= result.value.totalPages) break;
      }
      if (active) setEmployees(all);
    })();
    return () => { active = false; };
  }, [app, actor]);
  return employees;
}

/** Đổi thông tin đã nhập thành "người liên hệ khẩn cấp" dùng khi điền hồ sơ; chưa nhập họ tên thì để trống phần liên hệ. */
export function contactOf(choice: ContactChoice): Commander | null {
  const name = choice.name.trim();
  if (!name) return null;
  return { id: "typed", name, role: choice.relation.trim() || DEFAULT_CONTACT_RELATION, phone: choice.phone.trim(), address: choice.address.trim(), archived: false, version: 1 };
}

/**
 * Nhập Chỉ huy trưởng công trường (người liên hệ khẩn cấp của cả lô hồ sơ).
 * Gõ họ tên: gợi ý theo nhân sự (người trong danh sách xuất đứng đầu); chọn đúng tên gợi ý thì điền sẵn SĐT, địa chỉ nếu còn trống.
 */
export function ContactPicker(props: { app: App; actor: Actor; value: ContactChoice; onChange: (value: ContactChoice, contact: Commander | null) => void; preferredIds?: readonly string[] }) {
  const employees = useActiveEmployees(props.app, props.actor);
  const suggestions = useMemo(() => [...employees].sort((a, b) => Number(Boolean(props.preferredIds?.includes(b.id))) - Number(Boolean(props.preferredIds?.includes(a.id)))), [employees, props.preferredIds]);
  const change = (patch: Partial<ContactChoice>) => { const next = { ...props.value, ...patch }; props.onChange(next, contactOf(next)); };
  const changeName = (name: string) => {
    const match = employees.find((employee) => employee.name.trim().toLowerCase() === name.trim().toLowerCase());
    if (!match) return change({ name });
    const filled = contactFromEmployee(match);
    change({ name, phone: props.value.phone.trim() ? props.value.phone : filled.phone, address: props.value.address.trim() ? props.value.address : filled.address });
  };
  const listId = useId();

  return (
    <section className="contact-picker">
      <h3><HardHat size={16} aria-hidden="true" /> Chỉ huy trưởng công trường (người liên hệ khẩn cấp)</h3>
      <div className="contact-grid">
        <label className="field">
          <span>Họ và tên</span>
          <input value={props.value.name} list={listId} autoComplete="off" placeholder="Để trống: bỏ trống phần liên hệ" onChange={(event) => changeName(event.target.value)} />
          <datalist id={listId}>{suggestions.map((employee) => <option key={employee.id} value={employee.name}>{employee.code} · {employee.position}</option>)}</datalist>
        </label>
        <label className="field">
          <span>Số điện thoại</span>
          <input value={props.value.phone} inputMode="tel" placeholder="vd: 0902 000 111" onChange={(event) => change({ phone: event.target.value })} />
        </label>
        <label className="field contact-wide">
          <span>Địa chỉ</span>
          <input value={props.value.address} placeholder="Số nhà, đường, phường/xã, tỉnh/thành" onChange={(event) => change({ address: event.target.value })} />
        </label>
        <label className="field">
          <span>Quan hệ ghi trên hồ sơ</span>
          <input value={props.value.relation} onChange={(event) => change({ relation: event.target.value })} onBlur={() => { if (!props.value.relation.trim()) change({ relation: DEFAULT_CONTACT_RELATION }); }} />
        </label>
      </div>
      <p className="muted">Nhập một lần, áp dụng cho mọi hồ sơ trong lần xuất này (kể cả hồ sơ của chính người đó). Gõ tên nhân sự sẽ có gợi ý và tự điền SĐT, địa chỉ.</p>
    </section>
  );
}
