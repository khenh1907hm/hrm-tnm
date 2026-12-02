/** Manpower Chart hằng tháng: khu vực, số người từng ngày, công việc và khoảng ngày làm. Phần thuần (không Excel, không mạng). */

export type ManpowerSetupArea = { id: string; name: string; count: number };
export type ManpowerSetup = { mainContractor: string; projectTitle: string; workItem: string; subcontractor: string; areas: ManpowerSetupArea[] };
/** from, to: ngày trong tháng (1–31); null = chưa chọn. */
export type ManpowerTask = { id: string; name: string; from: number | null; to: number | null };
/** days: số người của riêng từng ngày khác với count. */
export type ManpowerArea = ManpowerSetupArea & { days: Record<string, number>; tasks: ManpowerTask[] };
export type ManpowerChart = { month: string; issuedOn: string; rev: string; areas: ManpowerArea[] };
export type ManpowerDay = { day: number; iso: string; sunday: boolean };

export const DEFAULT_SUBCONTRACTOR = "THIEN NHAT MINH Co. Ltd";

/** Các ngày của tháng "2026-12" (28–31 ngày, đúng năm). */
export function monthDays(month: string): ManpowerDay[] {
  const [year, m] = month.split("-").map(Number) as [number, number];
  const total = new Date(Date.UTC(year, m, 0)).getUTCDate();
  return Array.from({ length: total }, (_, index) => ({
    day: index + 1,
    iso: `${month}-${String(index + 1).padStart(2, "0")}`,
    sunday: new Date(Date.UTC(year, m - 1, index + 1)).getUTCDay() === 0,
  }));
}

export function roman(value: number): string {
  let rest = value;
  let out = "";
  for (const [size, mark] of [[100, "C"], [90, "XC"], [50, "L"], [40, "XL"], [10, "X"], [9, "IX"], [5, "V"], [4, "IV"], [1, "I"]] as const) {
    while (rest >= size) { out += mark; rest -= size; }
  }
  return out;
}

/** Chỉ một công việc → "Công việc : …"; nhiều → "Công việc 1 : …", "Công việc 2 : …". */
export const taskPrefix = (index: number, total: number) => (total > 1 ? `Công việc ${index + 1} :` : "Công việc :");

export const countOn = (area: ManpowerArea, day: number) => area.days[String(day)] ?? area.count;
export const planTotal = (areas: readonly ManpowerArea[], day: number) => areas.reduce((sum, area) => sum + countOn(area, day), 0);
export const taskCovers = (task: ManpowerTask, day: number) => task.from !== null && task.to !== null && day >= task.from && day <= task.to;

/** Số người của một ngày; bằng số người của hàng thì bỏ phần riêng. */
export function withDay(area: ManpowerArea, day: number, count: number): ManpowerArea {
  const days = { ...area.days };
  if (count === area.count) delete days[String(day)]; else days[String(day)] = count;
  return { ...area, days };
}

/** Chọn khoảng ngày: chọn một đầu thì đầu kia theo cho khỏi ngược. */
export function withRange(task: ManpowerTask, part: "from" | "to", day: number | null): ManpowerTask {
  if (day === null) return { ...task, from: null, to: null };
  if (part === "from") return { ...task, from: day, to: task.to === null || task.to < day ? day : task.to };
  return { ...task, to: day, from: task.from === null || task.from > day ? day : task.from };
}

export function newArea(id: string, name = "", count = 0): ManpowerArea {
  return { id, name, count, days: {}, tasks: [] };
}

/** Bảng mới của tháng từ danh sách khu vực đã thiết lập. */
export function chartFromSetup(month: string, setup: ManpowerSetup, today: string): ManpowerChart {
  return { month, issuedOn: today, rev: "00", areas: setup.areas.map((area) => newArea(area.id, area.name, area.count)) };
}

/** Chép khu vực, số người và công việc của tháng trước; khoảng ngày để chọn lại. */
export function chartFromPrevious(month: string, previous: ManpowerChart, today: string): ManpowerChart {
  return { month, issuedOn: today, rev: "00", areas: previous.areas.map((area) => ({ ...area, days: {}, tasks: area.tasks.map((task) => ({ ...task, from: null, to: null })) })) };
}

/** Khu vực đã thiết lập mà bảng của tháng chưa có. */
export function missingAreas(setup: ManpowerSetup, areas: readonly ManpowerArea[]): ManpowerSetupArea[] {
  const have = new Set(areas.flatMap((area) => [area.id, area.name.trim().toLowerCase()]));
  return setup.areas.filter((area) => !have.has(area.id) && !have.has(area.name.trim().toLowerCase()));
}

/** Số người nhập vào: số nguyên 0–9999. */
export const wholeNumber = (value: unknown) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0;
};
const list = (value: unknown) => (Array.isArray(value) ? value as Record<string, unknown>[] : []);

export function parseSetupAreas(value: unknown): ManpowerSetupArea[] {
  return list(value).map((row) => ({ id: String(row.id ?? ""), name: String(row.name ?? ""), count: wholeNumber(row.count) })).filter((row) => row.id);
}

/** Đọc dữ liệu đã lưu, bỏ ngày ngoài tháng. */
export function parseAreas(value: unknown, month: string): ManpowerArea[] {
  const last = monthDays(month).length;
  const dayOf = (input: unknown) => { const n = Number(input); return Number.isInteger(n) && n >= 1 && n <= last ? n : null; };
  return list(value).filter((row) => row.id).map((row) => ({
    id: String(row.id), name: String(row.name ?? ""), count: wholeNumber(row.count),
    days: Object.fromEntries(Object.entries((row.days ?? {}) as Record<string, unknown>).filter(([day]) => dayOf(day) !== null).map(([day, count]) => [day, wholeNumber(count)])),
    tasks: list(row.tasks).map((task) => {
      const from = dayOf(task.from), to = dayOf(task.to);
      return { id: String(task.id ?? ""), name: String(task.name ?? ""), from: from && to ? from : null, to: from && to ? to : null };
    }).filter((task) => task.id),
  }));
}

/** Việc còn thiếu trước khi xuất file. */
export function chartWarnings(chart: ManpowerChart): string[] {
  const out: string[] = [];
  chart.areas.forEach((area, index) => {
    const label = area.name.trim() || `Khu vực ${roman(index + 1)}`;
    if (!area.name.trim()) out.push(`${label}: chưa có tên khu vực`);
    const open = area.tasks.filter((task) => task.from === null).length;
    if (open) out.push(`${label}: ${open} công việc chưa chọn ngày`);
    if (area.tasks.some((task) => !task.name.trim())) out.push(`${label}: có công việc chưa nhập tên`);
  });
  return out;
}
