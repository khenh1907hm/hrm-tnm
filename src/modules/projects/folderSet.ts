import { monthDays, countOn, withHolidays, taskCovers, type ManpowerArea, type ManpowerChart } from "./manpowerChart";
import { EQUIPMENT_LABEL, equipmentOn, type EquipmentKind, type MonthlyReport, type PlanItem } from "./monthlyReport";
import type { ImportedCheck, ToolCheck, ToolCheckRow } from "./toolCheck";

/**
 * Folder đã liên kết chứa MỘT bộ file dùng cho mọi tháng. Người dùng sửa thẳng trong các file đó; web so file với bản đã ghi lần trước
 * để biết file nào đã sửa, đưa chỗ sửa vào báo cáo của THÁNG ĐANG CHỌN (tháng khác không đổi), rồi ghi đè cả bộ.
 * Phần này là dữ liệu của từng file và cách so sánh; đọc Excel ở folderSetFiles.ts.
 */
/** Tên cố định của các file trong bộ (nhiều phiếu cùng loại thêm (2), (3)). */
export const SET_FILES = {
  deck: "Bao cao thang.pptx", manpower: "Manpower Chart - Thang nay.xlsx", manpowerNext: "Manpower Chart - Thang sau.xlsx",
  equipment: "Xe nang, gian giao.xlsx", battery: "Thiet bi pin.xlsx", content: "Ke hoach, IWP, ghi chu.xlsx",
  tools: "Tool check.xlsx", training: "Huan luyen BC-04-F07.xlsx", inspection: "Ban Giam doc kiem tra.xlsx",
} as const;
export type SetKind = keyof typeof SET_FILES;
export const MANIFEST = "_tnm-dong-bo.json";

export type SetTask = { name: string; from: number | null; to: number | "end" | null; auto?: boolean };
/** count: số hay gặp nhất trong tháng; days: ngày khác số đó (không có = không biết, của tháng khác). auto: số lấy từ detail. */
export type SetArea = { name: string; count: number; days?: Record<string, number>; tasks: SetTask[]; auto?: boolean };
export type SetEquipment = { label: string; count: number; days?: Record<string, number>; next: number; remark: string };
export type SetBattery = { rows: { name: string; electric: number; battery: number; percent: number | null }[]; percent: number | null };
/** workers = null: tháng đó không có mục này. */
export type SetPlan = { area: string; workers: number | null; text: string; nextWorkers: number | null; nextText: string };
export type SetOther = { iwpNeeded: boolean; iwpNote: string; equipment: string; newEquipment: string; measureNext: string; trainingNext: string; inspectionNext: string };
export type SetData = { people: SetArea[]; equipment: SetEquipment[]; battery: SetBattery; plan: SetPlan[]; other: SetOther };
export type SetSection = keyof SetData;
export type SetTools = { date: string; checkedBy: string; rows: { serial: string; subcon: string; result: "OK" | "NG"; note: string; photos: number }[] };
export const SECTION_LABEL: Record<SetSection, string> = { people: "Nhân lực", equipment: "Xe nâng, giàn giáo", battery: "Thiết bị pin", plan: "Kế hoạch thi công", other: "IWP, ghi chú" };
export const FILE_SECTIONS: Partial<Record<SetKind, readonly SetSection[]>> = { manpower: ["people"], manpowerNext: ["people"], equipment: ["equipment"], battery: ["battery"], content: ["plan", "other"] };

/** Bản nhớ của lần ghi trước: dấu nhận dạng (hash), tháng và dữ liệu của từng file. */
export type SetEntry = { kind: SetKind; month: string; hash: string; data?: Partial<SetData>; tools?: SetTools };
export type Manifest = { version: 1; files: Record<string, SetEntry> };
export function parseManifest(json: string | null): Manifest {
  try {
    const value = JSON.parse(json ?? "") as Manifest;
    if (value.version === 1 && value.files && typeof value.files === "object") return value;
  } catch { /* chưa có hoặc hỏng: coi như chưa biết gì về các file */ }
  return { version: 1, files: {} };
}

export const lines = (value: string) => value.replace(/\r\n?/g, "\n").split("\n").map((line) => line.trimEnd()).join("\n").trim();
export const oneLine = (value: string) => value.replace(/\s+/g, " ").trim();
export const same = (value: string) => oneLine(value).toLowerCase();
const lastDay = (month: string) => monthDays(month).length;

/** Số hay gặp nhất và các ngày khác số đó. */
export function commonOf(counts: readonly number[]): { count: number; days: Record<string, number> } {
  const tally = new Map<number, number>();
  for (const value of counts) tally.set(value, (tally.get(value) ?? 0) + 1);
  const count = [...tally].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? 0;
  return { count, days: Object.fromEntries(counts.flatMap((value, index) => value === count ? [] : [[String(index + 1), value]])) };
}

/** chart: đã tính số từ detail (applyDetails). */
export function peopleOf(chart: ManpowerChart | null): SetArea[] {
  if (!chart) return [];
  const days = monthDays(chart.month).map((day) => day.day);
  return withHolidays(chart).areas.filter((area) => area.name.trim()).map((area, _, all) => {
    const source = chart.areas.find((item) => item.id === area.id) ?? all[0]!;
    return {
      name: oneLine(area.name), ...commonOf(days.map((day) => countOn(area, day))), ...(source.auto ? { auto: true } : {}),
      tasks: area.tasks.filter((task) => task.name.trim()).map((task): SetTask => {
        const on = days.filter((day) => taskCovers(task, day));
        const auto = Boolean(source.tasks.find((item) => item.id === task.id)?.on);
        return { name: oneLine(task.name), from: on[0] ?? null, to: on.length ? (on.at(-1) === days.length ? "end" : on.at(-1)!) : null, ...(auto ? { auto } : {}) };
      }),
    };
  });
}
/** Dữ liệu trên web của tháng đang chọn, cùng dạng với dữ liệu đọc từ file. */
export function setFrom(report: MonthlyReport, chart: ManpowerChart | null): SetData {
  const days = monthDays(report.month);
  const left = [...report.planNext];
  const plan: SetPlan[] = report.plan.map((item) => {
    const at = left.findIndex((other) => same(other.area) === same(item.area));
    const next = at >= 0 ? left.splice(at, 1)[0]! : null;
    return { area: oneLine(item.area), workers: item.workers, text: lines(item.text), nextWorkers: next?.workers ?? null, nextText: lines(next?.text ?? "") };
  });
  for (const item of left) plan.push({ area: oneLine(item.area), workers: null, text: "", nextWorkers: item.workers, nextText: lines(item.text) });
  const { notes } = report;
  return {
    people: peopleOf(chart),
    equipment: report.equipment.filter((row) => row.label.trim()).map((row) => ({ label: oneLine(row.label), ...commonOf(days.map((day) => equipmentOn(row, day.day))), next: row.nextCount ?? row.count, remark: oneLine(row.remark) })),
    battery: { rows: report.battery.filter((row) => row.name.trim()).map((row) => ({ name: oneLine(row.name), electric: row.electric, battery: row.battery, percent: row.percent })), percent: report.batteryPercent },
    plan: plan.filter((row) => row.area || row.text || row.nextText),
    other: { iwpNeeded: report.iwp.needed, iwpNote: lines(report.iwp.note), equipment: lines(notes.equipment), newEquipment: lines(notes.newEquipment), measureNext: lines(notes.measureNext), trainingNext: lines(notes.trainingNext), inspectionNext: lines(notes.inspectionNext) },
  };
}
/** Tên dụng cụ trùng nhau được đánh số như khi đọc file. */
export function toolsOf(check: Pick<ToolCheck, "date" | "checkedBy" | "rows">): SetTools {
  const names = uniqueSerials(check.rows);
  return { date: check.date, checkedBy: oneLine(check.checkedBy), rows: check.rows.map((row, index) => ({ serial: names[index]!, subcon: oneLine(row.subcon), result: row.result, note: oneLine(row.note), photos: row.items.filter((key) => row.photos[key]).length })).filter((row) => row.serial) };
}
function uniqueSerials(rows: readonly { serial: string }[]): string[] {
  const seen = new Map<string, number>();
  return rows.map((row) => { const name = oneLine(row.serial); const count = (seen.get(name.toLowerCase()) ?? 0) + 1; seen.set(name.toLowerCase(), count); return count > 1 ? `${name} (${count})` : name; });
}

// ---------- Đưa về tháng đang chọn ----------
/**
 * File được ghi cho tháng khác tháng đang chọn: bỏ số riêng từng ngày (ngày của tháng kia). Bộ file tháng trước thì lấy cột "tháng sau",
 * trừ chỗ người dùng chỉ sửa ở cột "tháng này". Không động tới dữ liệu của tháng kia trên web.
 */
export function moveTo<T extends Partial<SetData>>(data: T, base: Partial<SetData> | undefined, from: string, to: string): T {
  if (from === to) return data;
  const later = to > from;
  const last = lastDay(to), before = lastDay(from);
  const out: Partial<SetData> = { ...data };
  if (data.people) out.people = data.people.map(({ days: _days, ...area }) => { void _days; return { ...area, tasks: area.tasks.map((task) => ({ ...task, from: task.from === null ? null : Math.min(task.from, last), to: typeof task.to === "number" && (task.to >= last || task.to >= before) ? "end" as const : task.to })) }; });
  if (data.equipment) out.equipment = data.equipment.map((row) => {
    const old = base?.equipment?.find((item) => same(item.label) === same(row.label));
    const now = later && !(old && old.count !== row.count && old.next === row.next) ? row.next : row.count;
    return { label: row.label, count: now, next: now, remark: row.remark };
  });
  if (data.plan) {
    const now = (rows: readonly SetPlan[]) => rows.filter((row) => row.workers !== null || row.text).map((row) => ({ area: row.area, workers: row.workers ?? 0, text: row.text }));
    const next = (rows: readonly SetPlan[]) => rows.filter((row) => row.nextWorkers !== null || row.nextText).map((row) => ({ area: row.area, workers: row.nextWorkers ?? 0, text: row.nextText }));
    const equal = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const onlyNow = base?.plan && !equal(now(base.plan), now(data.plan)) && equal(next(base.plan), next(data.plan));
    const rows = later && !onlyNow && next(data.plan).length ? next(data.plan) : now(data.plan);
    out.plan = rows.map((row) => ({ ...row, nextWorkers: row.workers, nextText: row.text }));
  }
  return out as T;
}

// ---------- So sánh ----------
export type SetLine = { what: string; web: string; file: string };
/** both: web cũng đã đổi từ lần ghi trước (hoặc không biết); file: chỉ file đổi. */
export type SetDiff = { section: SetSection; lines: SetLine[]; changed: "file" | "both" };

const range = (task: SetTask) => (task.from === null ? "chưa có ngày" : `ngày ${task.from}–${task.to === "end" ? "cuối tháng" : task.to}`);
const byDay = (days: Record<string, number>) => {
  const groups = new Map<number, string[]>();
  for (const [day, count] of Object.entries(days)) groups.set(count, [...(groups.get(count) ?? []), day]);
  return [...groups].map(([count, list]) => `ngày ${list.join(", ")}: ${count}`).join("; ");
};
function flatten(section: SetSection, data: Partial<SetData>): Map<string, string> {
  const out = new Map<string, string>();
  const names = new Map<string, number>();
  const unique = (name: string) => { const count = (names.get(same(name)) ?? 0) + 1; names.set(same(name), count); return count > 1 ? `${name} (${count})` : name; };
  if (section === "people") for (const area of data.people ?? []) {
    const name = unique(area.name);
    out.set(`${name} · số người`, String(area.count));
    if (area.days && Object.keys(area.days).length) out.set(`${name} · ngày khác`, byDay(area.days));
    for (const task of area.tasks) out.set(unique(`${name} · ${task.name}`), range(task));
  }
  if (section === "equipment") for (const row of data.equipment ?? []) {
    const name = unique(row.label);
    out.set(`${name} · số lượng`, String(row.count));
    if (row.days && Object.keys(row.days).length) out.set(`${name} · ngày khác`, byDay(row.days));
    out.set(`${name} · tháng sau`, String(row.next));
    if (row.remark) out.set(`${name} · ghi chú`, row.remark);
  }
  if (section === "battery" && data.battery) {
    for (const row of data.battery.rows) out.set(unique(row.name), `điện ${row.electric}, pin ${row.battery}${row.percent === null ? "" : `, ${row.percent}%`}`);
    if (data.battery.percent !== null) out.set("Tỷ lệ chung", `${data.battery.percent}%`);
  }
  if (section === "plan") for (const row of data.plan ?? []) {
    const name = unique(row.area || "(chưa có khu vực)");
    if (row.workers !== null || row.text) { out.set(`${name} · tháng này, số người`, String(row.workers ?? 0)); if (row.text) out.set(`${name} · tháng này, công việc`, row.text); }
    if (row.nextWorkers !== null || row.nextText) { out.set(`${name} · tháng sau, số người`, String(row.nextWorkers ?? 0)); if (row.nextText) out.set(`${name} · tháng sau, công việc`, row.nextText); }
  }
  if (section === "other" && data.other) for (const { key, label } of OTHER_FIELDS) {
    const value = data.other[key];
    const text = typeof value === "boolean" ? (value ? "Có" : "Không") : value;
    if (text) out.set(label, text);
  }
  return out;
}
export const OTHER_FIELDS: readonly { key: keyof SetOther; label: string }[] = [
  { key: "iwpNeeded", label: "Cần làm IWP (Có / Không)" }, { key: "iwpNote", label: "Ghi chú IWP" }, { key: "equipment", label: "Ghi chú xe nâng, giàn giáo" },
  { key: "newEquipment", label: "Thiết bị mới nhập" }, { key: "measureNext", label: "Đo thiết bị điện: hành động tiếp theo" },
  { key: "trainingNext", label: "Huấn luyện: hành động tiếp theo" }, { key: "inspectionNext", label: "Ban Giám đốc kiểm tra: hành động tiếp theo" },
];
function compare(web: Map<string, string>, file: Map<string, string>): SetLine[] {
  const keys = new Map<string, string>();
  for (const key of [...file.keys(), ...web.keys()]) if (!keys.has(same(key))) keys.set(same(key), key);
  const pick = (map: Map<string, string>) => new Map([...map].map(([key, value]) => [same(key), value]));
  const a = pick(web), b = pick(file);
  return [...keys].map(([key, what]) => ({ what, web: a.get(key) ?? "", file: b.get(key) ?? "" })).filter((line) => line.web !== line.file);
}
/** Số lấy từ detail và số riêng từng ngày không có trong file thì theo web, không tính là khác. */
function align(data: Partial<SetData>, web: SetData): Partial<SetData> {
  return {
    ...data,
    ...(data.people ? { people: data.people.map((area): SetArea => {
      const own = web.people.find((item) => same(item.name) === same(area.name));
      if (!own) return area;
      const days = own.auto ? own.days : area.days ?? own.days;
      return { ...area, ...(own.auto ? { count: own.count, auto: true } : {}), ...(days ? { days } : {}), tasks: area.tasks.map((task) => { const mine = own.tasks.find((item) => same(item.name) === same(task.name)); return mine?.auto ? { ...task, from: mine.from, to: mine.to, auto: true } : task; }) };
    }) } : {}),
    ...(data.equipment ? { equipment: data.equipment.map((row) => { const days = row.days ?? web.equipment.find((item) => same(item.label) === same(row.label))?.days; return { ...row, ...(days ? { days } : {}) }; }) } : {}),
  };
}
/** File đọc lại giống hệt bản đã ghi (chỉ mở ra lưu lại). */
export const equalSet = (a: Partial<SetData>, b: Partial<SetData>) => (Object.keys(SECTION_LABEL) as SetSection[]).every((section) => !compare(flatten(section, a), flatten(section, b)).length);
/** Chỗ người dùng đã sửa trong file mà web chưa có. File không đổi so với bản ghi trước thì không có gì. */
export function diffSet(web: SetData, file: Partial<SetData>, base: Partial<SetData> | undefined): SetDiff[] {
  const now = align(file, web), old = base && align(base, web);
  return (Object.keys(SECTION_LABEL) as SetSection[]).flatMap((section): SetDiff[] => {
    if (!now[section]) return [];
    const flat = flatten(section, now), mine = flatten(section, web);
    if (old?.[section] && !compare(flatten(section, old), flat).length) return [];
    const found = compare(mine, flat);
    if (!found.length) return [];
    return [{ section, lines: found, changed: old?.[section] && !compare(mine, flatten(section, old)).length ? "file" : "both" }];
  });
}
/** Tool check: so với phiếu cùng ngày trên web; web chỉ biết có thêm ảnh hay không. */
export function diffTools(web: ToolCheck | null, file: SetTools, base: SetTools | undefined): { lines: SetLine[]; changed: "file" | "both" } | null {
  const flat = (tools: SetTools | null) => new Map<string, string>(tools ? [...(tools.checkedBy ? [["Người kiểm tra", tools.checkedBy] as const] : []), ...tools.rows.map((row) => [row.serial, [row.result, row.subcon, row.note, `${row.photos} ảnh`].filter(Boolean).join(", ")] as const)] : []);
  const mine = flat(web && toolsOf(web));
  if (base && base.date === file.date && !compare(flat(base), flat(file)).length) return null;
  const found = compare(mine, flat(file));
  return found.length ? { lines: found, changed: base && !compare(mine, flat(base)).length ? "file" : "both" } : null;
}

// ---------- Đưa vào báo cáo ----------
/** Ghép dòng mới với dòng cũ để giữ ảnh, mã: cùng tên trước; số dòng còn lại bằng nhau thì coi là đổi tên. */
function pair<A, B>(olds: readonly A[], news: readonly B[], oldName: (item: A) => string, newName: (item: B) => string): (A | null)[] {
  const left = new Set(olds.map((_, index) => index));
  const found: (A | null)[] = news.map((item) => { for (const index of left) if (same(oldName(olds[index]!)) === same(newName(item))) { left.delete(index); return olds[index]!; } return null; });
  const rest = [...left];
  if (rest.length === found.filter((item) => item === null).length) return found.map((item) => item ?? olds[rest.shift()!]!);
  return found;
}
const kindOf = (text: string): EquipmentKind => (Object.keys(EQUIPMENT_LABEL) as EquipmentKind[]).find((kind) => same(EQUIPMENT_LABEL[kind]) === same(text)) ?? "other";

/** chart: bảng gốc (số nhập tay); shown: bảng đã tính từ detail. Dòng không đổi giữ nguyên cách nhập trên web. */
export function applySet(data: Partial<SetData>, sections: readonly SetSection[], now: { report: MonthlyReport; chart: ManpowerChart; shown: ManpowerChart }, newId: () => string): { report: MonthlyReport; chart: ManpowerChart } {
  let { report, chart } = now;
  const web = setFrom(report, now.shown);
  const file = align(data, web);
  const wanted = (key: SetSection) => sections.includes(key);
  if (wanted("people") && file.people) {
    const last = lastDay(chart.month);
    const old = pair(chart.areas, file.people, (item) => item.name, (item) => item.name);
    chart = { ...chart, areas: file.people.map((area, index): ManpowerArea => {
      const own = old[index] ?? null;
      const mine = own && web.people.find((item) => same(item.name) === same(own.name));
      const shown = own ? now.shown.areas.find((item) => item.id === own.id) : undefined;
      const tasks = pair(own?.tasks ?? [], area.tasks, (item) => item.name, (item) => item.name);
      const kept = own && (shown?.auto || (mine && mine.count === area.count && byDay(mine.days ?? {}) === byDay(area.days ?? {})));
      return {
        id: own?.id ?? newId(), name: area.name, count: kept ? own.count : area.count, days: kept ? own.days : area.days ?? {},
        tasks: area.tasks.map((task, at) => {
          const item = tasks[at] ?? null;
          const seen = item && mine?.tasks.find((other) => same(other.name) === same(item.name));
          if (item && (shown?.tasks.find((other) => other.id === item.id)?.on || (seen && range(seen) === range(task)))) return { ...item, name: task.name };
          const from = task.from === null ? null : Math.min(task.from, last);
          return { id: item?.id ?? newId(), name: task.name, from, to: from === null ? null : task.to === "end" || task.to === null ? last : Math.max(from, Math.min(task.to, last)) };
        }),
      };
    }) };
  }
  if (wanted("equipment") && file.equipment) {
    const old = pair(report.equipment, file.equipment, (item) => item.label, (item) => item.label);
    report = { ...report, equipment: file.equipment.map((row, index) => ({ id: old[index]?.id ?? newId(), kind: kindOf(row.label), label: row.label, count: row.count, days: row.days ?? {}, remark: row.remark, nextCount: row.next === row.count ? null : row.next })) };
  }
  if (wanted("battery") && file.battery) {
    const old = pair(report.battery, file.battery.rows, (item) => item.name, (item) => item.name);
    report = { ...report, battery: file.battery.rows.map((row, index) => ({ id: old[index]?.id ?? newId(), ...row })), batteryPercent: file.battery.percent };
  }
  if (wanted("plan") && file.plan) {
    const build = (items: readonly PlanItem[], rows: { area: string; workers: number; text: string }[]) => {
      const old = pair(items, rows, (item) => item.area, (item) => item.area);
      return rows.map((row, index): PlanItem => ({ id: old[index]?.id ?? newId(), ...row, photos: old[index]?.photos ?? [] }));
    };
    const plan = build(report.plan, file.plan.filter((row) => row.workers !== null || row.text).map((row) => ({ area: row.area, workers: row.workers ?? 0, text: row.text })));
    const planNext = build(report.planNext, file.plan.filter((row) => row.nextWorkers !== null || row.nextText).map((row) => ({ area: row.area, workers: row.nextWorkers ?? 0, text: row.nextText })));
    report = { ...report, plan, planNext };
  }
  if (wanted("other") && file.other) {
    const { iwpNeeded, iwpNote, ...notes } = file.other;
    report = { ...report, iwp: { ...report.iwp, needed: iwpNeeded, note: iwpNote }, notes: { ...report.notes, ...notes } };
  }
  return { report: { ...report, confirmed: null }, chart };
}
/** Dòng của file Tool check ghép với phiếu trên web: giữ loại dụng cụ và ảnh đã có; ảnh chỉ có trong file thì trả ở `images` để tải lên. */
export function mergeTools(web: ToolCheck | null, file: ImportedCheck): { row: ToolCheckRow; images: ImportedCheck["rows"][number]["images"] }[] {
  const names = uniqueSerials(web?.rows ?? []);
  return file.rows.map(({ images, ...row }) => {
    const at = names.findIndex((name) => same(name) === same(row.serial));
    const old = at >= 0 ? web!.rows[at]! : null;
    const photos = { ...old?.photos };
    return { row: { ...row, serial: old?.serial ?? row.serial, typeName: row.typeName || old?.typeName || "", photos }, images: Object.fromEntries(Object.entries(images).filter(([key]) => !photos[key as keyof typeof photos])) };
  });
}
