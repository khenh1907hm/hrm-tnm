/** Manpower Chart hằng tháng: khu vực, số người từng ngày, công việc và khoảng ngày làm. Phần thuần (không Excel, không mạng). */

export type ManpowerSetupTask = { id: string; name: string };
/** tasks: công việc của khu vực, dùng lại mỗi tháng. */
export type ManpowerSetupArea = { id: string; name: string; count: number; tasks: ManpowerSetupTask[] };
export type ManpowerSetup = { mainContractor: string; projectTitle: string; workItem: string; subcontractor: string; areas: ManpowerSetupArea[] };
/** from, to: ngày trong tháng (1–31); null = chưa chọn. on: ngày làm lấy từ detail (không lưu). */
export type ManpowerTask = { id: string; name: string; from: number | null; to: number | null; on?: number[] };
/** days: số người của riêng từng ngày khác với count. auto: số người cộng từ detail (không lưu). */
export type ManpowerArea = { id: string; name: string; count: number; days: Record<string, number>; tasks: ManpowerTask[]; auto?: boolean };
/** Đợt nghỉ trong tháng (lễ, Tết, công trường tạm ngưng): ngày từ–đến và ghi chú hiện dọc trên bảng. */
export type ManpowerHoliday = { from: number; to: number; note: string };
export type ManpowerChart = { month: string; issuedOn: string; rev: string; areas: ManpowerArea[]; holidays?: ManpowerHoliday[] | undefined };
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
export const taskCovers = (task: ManpowerTask, day: number) => task.on ? task.on.includes(day) : task.from !== null && task.to !== null && day >= task.from && day <= task.to;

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

export const areaFromSetup = (area: ManpowerSetupArea): ManpowerArea => ({ ...newArea(area.id, area.name, area.count), tasks: area.tasks.filter((task) => task.name.trim()).map((task) => ({ id: task.id, name: task.name, from: null, to: null })) });

/** Bảng mới của tháng từ khu vực và công việc đã thiết lập. */
export function chartFromSetup(month: string, setup: ManpowerSetup, today: string): ManpowerChart {
  return { month, issuedOn: today, rev: "00", areas: setup.areas.map((area) => areaFromSetup(area)) };
}

/**
 * Chép khu vực, số người, công việc và khoảng ngày của tháng trước (làm đến cuối tháng thì tháng mới cũng đến cuối tháng).
 * Số riêng từng ngày và ngày nghỉ không chép; riêng khu vực nghỉ mọi Chủ nhật thì tháng mới cũng nghỉ Chủ nhật.
 */
export function chartFromPrevious(month: string, previous: ManpowerChart, today: string): ManpowerChart {
  const last = monthDays(month).length, before = monthDays(previous.month).length;
  const sundays = (value: string) => monthDays(value).filter((day) => day.sunday).map((day) => day.day);
  return { month, issuedOn: today, rev: "00", holidays: [], areas: previous.areas.map((area) => ({
    id: area.id, name: area.name, count: area.count,
    days: area.count > 0 && sundays(previous.month).every((day) => countOn(area, day) === 0) ? Object.fromEntries(sundays(month).map((day) => [String(day), 0])) : {},
    tasks: area.tasks.map(({ id, name, from, to }) => from === null || to === null ? { id, name, from: null, to: null } : { id, name, from: Math.min(from, last), to: to === before ? last : Math.min(to, last) }),
  })) };
}

/** Khu vực đã thiết lập mà bảng của tháng chưa có. */
export function missingAreas(setup: ManpowerSetup, areas: readonly ManpowerArea[]): ManpowerSetupArea[] {
  const have = new Set(areas.flatMap((area) => [area.id, area.name.trim().toLowerCase()]));
  return setup.areas.filter((area) => !have.has(area.id) && !have.has(area.name.trim().toLowerCase()));
}

export const DEFAULT_HOLIDAY_NOTE = "NGHỈ";

/** Các đợt nghỉ đã gộp (đợt chồng hoặc liền nhau thành một), theo thứ tự ngày. */
export function holidaySpans(chart: Pick<ManpowerChart, "holidays">): ManpowerHoliday[] {
  const out: ManpowerHoliday[] = [];
  for (const item of [...(chart.holidays ?? [])].sort((a, b) => a.from - b.from || a.to - b.to)) {
    const note = item.note.trim();
    const last = out.at(-1);
    if (last && item.from <= last.to + 1 && (item.from <= last.to || !note || note === last.note || last.note === DEFAULT_HOLIDAY_NOTE)) {
      last.to = Math.max(last.to, item.to);
      if (note && note !== last.note) last.note = last.note === DEFAULT_HOLIDAY_NOTE ? note : `${last.note}, ${note}`;
    } else out.push({ from: item.from, to: item.to, note: note || DEFAULT_HOLIDAY_NOTE });
  }
  return out;
}
export const holidayOn = (spans: readonly ManpowerHoliday[], day: number) => spans.find((item) => day >= item.from && day <= item.to);

/** Bảng dùng để xuất file: ngày nghỉ không có người, không tô công việc. */
export function withHolidays(chart: ManpowerChart): ManpowerChart {
  const spans = holidaySpans(chart);
  if (!spans.length) return chart;
  const days = monthDays(chart.month).map((item) => item.day);
  const off = days.filter((day) => holidayOn(spans, day));
  return {
    ...chart,
    areas: chart.areas.map((area) => ({
      ...area,
      days: { ...area.days, ...Object.fromEntries(off.map((day) => [String(day), 0])) },
      tasks: area.tasks.map((task) => ({ ...task, on: days.filter((day) => taskCovers(task, day) && !holidayOn(spans, day)) })),
    })),
  };
}

/** Đọc ngày nghỉ đã lưu, bỏ đợt ngoài tháng. */
export function parseHolidays(value: unknown, month: string): ManpowerHoliday[] {
  const last = monthDays(month).length;
  return list(value).map((row) => ({ from: Math.trunc(Number(row.from)), to: Math.trunc(Number(row.to)), note: String(row.note ?? "").slice(0, 60) }))
    .filter((row) => row.from >= 1 && row.to >= row.from && row.to <= last);
}

/** Số người nhập vào: số nguyên 0–9999. */
export const wholeNumber = (value: unknown) => {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0;
};
const list = (value: unknown) => (Array.isArray(value) ? value as Record<string, unknown>[] : []);

export function parseSetupAreas(value: unknown): ManpowerSetupArea[] {
  return list(value).map((row) => ({ id: String(row.id ?? ""), name: String(row.name ?? ""), count: wholeNumber(row.count),
    tasks: list(row.tasks).map((task) => ({ id: String(task.id ?? ""), name: String(task.name ?? "") })).filter((task) => task.id) })).filter((row) => row.id);
}

/** Công việc dán từ Excel: mỗi dòng một công việc, bỏ cột số thứ tự và tiền tố "Công việc 1 :". */
export function pastedTasks(text: string): string[] {
  return text.split(/\r?\n/).map((line) => line.split("\t").map((cell) => cell.trim()).filter((cell, index, cells) => cell && !(cells.length > 1 && /^([\d.]+|[IVXLC]+)$/.test(cell))).join(" ")
    .replace(/^"|"$/g, "").replace(/^công việc\s*\d*\s*:\s*/i, "").trim().slice(0, 300)).filter(Boolean);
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
    const open = area.tasks.filter((task) => task.from === null && !task.on).length;
    if (open) out.push(`${label}: ${open} công việc chưa chọn ngày`);
    if (area.tasks.some((task) => !task.name.trim())) out.push(`${label}: có công việc chưa nhập tên`);
  });
  return out;
}
