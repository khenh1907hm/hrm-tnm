import { monthDays, type ManpowerArea, type ManpowerChart, type ManpowerSetup, type ManpowerSetupArea, type ManpowerTask } from "./manpowerChart";

/**
 * Detail của Manpower Chart: Khu vực → Công việc → Detail (zone, hạng mục, số người từng ngày thật), dùng chung cho mọi tháng của dự án.
 * areaId, taskId trỏ vào thiết lập của dự án. Bảng từng tháng lấy phần ngày của tháng đó.
 */
export type ManpowerDetail = { id: string; areaId: string; taskId: string; zone: string; name: string; /** "2026-10-05" → số người. */ days: Record<string, number> };
export type DetailRun = { from: string; to: string; count: number };

export const MAX_DETAILS = 1500;
const DAY = 86_400_000;
const stamp = (iso: string) => Date.parse(`${iso}T00:00:00Z`);
const isoOf = (time: number) => new Date(time).toISOString().slice(0, 10);
export const isSunday = (iso: string) => new Date(stamp(iso)).getUTCDay() === 0;
/** So tên không phân biệt hoa thường, dấu cách thừa. */
export const sameName = (a: string, b: string) => a.trim().replace(/\s+/g, " ").toLowerCase() === b.trim().replace(/\s+/g, " ").toLowerCase();

/** Các ngày từ from đến to (kể cả hai đầu). */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let time = stamp(from); time <= stamp(to); time += DAY) out.push(isoOf(time));
  return out;
}

/** Các đợt làm liền nhau, cùng số người (Chủ nhật nghỉ giữa hai ngày cùng số người thì vẫn là một đợt). */
export function detailRuns(days: Record<string, number>): DetailRun[] {
  const out: DetailRun[] = [];
  for (const iso of Object.keys(days).sort()) {
    const count = days[iso]!;
    if (!count) continue;
    const last = out.at(-1);
    const gap = last ? (stamp(iso) - stamp(last.to)) / DAY : 0;
    const joined = last && last.count === count && (gap === 1 || (gap === 2 && isSunday(isoOf(stamp(iso) - DAY))));
    if (joined) last.to = iso; else out.push({ from: iso, to: iso, count });
  }
  return out;
}

/** Ghi số người cho một khoảng ngày; 0 = xóa khoảng đó. */
export function withRun(detail: ManpowerDetail, run: DetailRun, skipSunday: boolean): ManpowerDetail {
  const days = { ...detail.days };
  for (const iso of daysBetween(run.from, run.to)) {
    if (skipSunday && isSunday(iso)) { delete days[iso]; continue; }
    if (run.count > 0) days[iso] = run.count; else delete days[iso];
  }
  return { ...detail, days };
}
export function withDetailDay(detail: ManpowerDetail, iso: string, count: number): ManpowerDetail {
  const days = { ...detail.days };
  if (count > 0) days[iso] = count; else delete days[iso];
  return { ...detail, days };
}

/** Khu vực của bảng tháng ứng với khu vực nào trong thiết lập (cùng id, không thì cùng tên). */
export const setupAreaOf = (setup: ManpowerSetup, area: Pick<ManpowerSetupArea, "id" | "name">) => setup.areas.find((item) => item.id === area.id) ?? setup.areas.find((item) => sameName(item.name, area.name)) ?? null;
export const setupTaskOf = (setupArea: ManpowerSetupArea | null, task: Pick<ManpowerTask, "id" | "name">) => setupArea?.tasks.find((item) => item.id === task.id) ?? setupArea?.tasks.find((item) => sameName(item.name, task.name)) ?? null;

export function detailsOfTask(setup: ManpowerSetup, details: readonly ManpowerDetail[], area: Pick<ManpowerSetupArea, "id" | "name">, task: Pick<ManpowerTask, "id" | "name">): ManpowerDetail[] {
  const own = setupAreaOf(setup, area);
  const match = setupTaskOf(own, task);
  return own && match ? details.filter((item) => item.areaId === own.id && item.taskId === match.id) : [];
}
export const totalOn = (details: readonly ManpowerDetail[], iso: string) => details.reduce((sum, item) => sum + (item.days[iso] ?? 0), 0);

/**
 * Bảng tháng sau khi lấy số từ detail: khu vực có detail trong tháng thì số người mỗi ngày = tổng detail (auto);
 * công việc có detail trong tháng thì ngày làm = các ngày có người. Phần không có detail giữ như nhập tay.
 */
export function applyDetails(chart: ManpowerChart, setup: ManpowerSetup, details: readonly ManpowerDetail[]): ManpowerChart {
  if (!details.length) return chart;
  const days = monthDays(chart.month);
  const inMonth = details.filter((item) => days.some((day) => item.days[day.iso]));
  return {
    ...chart,
    areas: chart.areas.map((area): ManpowerArea => {
      const own = setupAreaOf(setup, area);
      const mine = own ? inMonth.filter((item) => item.areaId === own.id) : [];
      const tasks = area.tasks.map((task) => {
        const rows = detailsOfTask(setup, details, area, task);
        if (!rows.length) return task;
        const on = days.filter((day) => totalOn(rows, day.iso) > 0).map((day) => day.day);
        // Detail làm ở tháng khác: giữ ngày chọn tay, chưa chọn thì tháng này không làm
        if (!on.length) return task.from === null ? { ...task, on } : task;
        return { ...task, from: on[0]!, to: on.at(-1)!, on };
      });
      return mine.length ? { ...area, auto: true, days: Object.fromEntries(days.map((day) => [String(day.day), totalOn(mine, day.iso)])), tasks } : { ...area, tasks };
    }),
  };
}

/** Công việc đã thiết lập cho khu vực mà bảng tháng chưa có. */
export function missingTasks(setup: ManpowerSetup, area: ManpowerArea): ManpowerTask[] {
  const own = setupAreaOf(setup, area);
  if (!own) return [];
  return own.tasks.filter((task) => task.name.trim() && !area.tasks.some((item) => item.id === task.id || sameName(item.name, task.name))).map((task) => ({ id: task.id, name: task.name, from: null, to: null }));
}

/** Đưa khu vực, công việc của bảng tháng vào thiết lập nếu chưa có (để gắn detail). Trả về id trong thiết lập. */
export function ensureTask(setup: ManpowerSetup, area: Pick<ManpowerArea, "id" | "name" | "count">, task: Pick<ManpowerTask, "id" | "name">): { setup: ManpowerSetup; areaId: string; taskId: string } {
  const own = setupAreaOf(setup, area);
  const match = setupTaskOf(own, task);
  if (own && match) return { setup, areaId: own.id, taskId: match.id };
  const added = { id: task.id, name: task.name };
  if (own) return { setup: { ...setup, areas: setup.areas.map((item) => (item.id === own.id ? { ...item, tasks: [...item.tasks, added] } : item)) }, areaId: own.id, taskId: task.id };
  return { setup: { ...setup, areas: [...setup.areas, { id: area.id, name: area.name, count: area.count, tasks: [added] }] }, areaId: area.id, taskId: task.id };
}

/** Bỏ detail của khu vực / công việc không còn trong thiết lập. */
export function pruneDetails(setup: ManpowerSetup, details: readonly ManpowerDetail[]): ManpowerDetail[] {
  const keep = new Set(setup.areas.flatMap((area) => area.tasks.map((task) => `${area.id}|${task.id}`)));
  return details.filter((item) => keep.has(`${item.areaId}|${item.taskId}`));
}

/** Chép công việc và detail của khu vực khác (zone = null: mọi zone; withDays: kèm ngày và số người). */
export function copyDetails(setup: ManpowerSetup, details: readonly ManpowerDetail[], source: { areaId: string; zone: string | null }, target: { areaId: string; /** null = giữ zone của dòng gốc */ zone: string | null }, withDays: boolean, uid: () => string): { setup: ManpowerSetup; details: ManpowerDetail[]; count: number } {
  const from = setup.areas.find((area) => area.id === source.areaId);
  const to = setup.areas.find((area) => area.id === target.areaId);
  const rows = details.filter((item) => item.areaId === source.areaId && (source.zone === null || item.zone === source.zone));
  if (!from || !to || !rows.length) return { setup, details: [...details], count: 0 };
  const tasks = [...to.tasks];
  const idOf = new Map<string, string>();
  const added = rows.map((row): ManpowerDetail => {
    let taskId = idOf.get(row.taskId);
    if (!taskId) {
      const name = from.tasks.find((task) => task.id === row.taskId)?.name ?? row.name;
      const found = tasks.find((task) => sameName(task.name, name));
      taskId = found?.id ?? uid();
      if (!found) tasks.push({ id: taskId, name });
      idOf.set(row.taskId, taskId);
    }
    return { ...row, id: uid(), areaId: target.areaId, zone: target.zone ?? row.zone, taskId, days: withDays ? { ...row.days } : {} };
  });
  return { setup: { ...setup, areas: setup.areas.map((area) => (area.id === target.areaId ? { ...area, tasks } : area)) }, details: [...details, ...added], count: added.length };
}

/** Đọc dữ liệu đã lưu. */
export function parseDetails(value: unknown): ManpowerDetail[] {
  if (!Array.isArray(value)) return [];
  return (value as Record<string, unknown>[]).filter((row) => row.id && row.areaId && row.taskId).map((row) => ({
    id: String(row.id), areaId: String(row.areaId), taskId: String(row.taskId), zone: String(row.zone ?? ""), name: String(row.name ?? ""),
    days: Object.fromEntries(Object.entries((row.days ?? {}) as Record<string, unknown>).filter(([iso, count]) => /^\d{4}-\d{2}-\d{2}$/.test(iso) && Number(count) > 0).map(([iso, count]) => [iso, Math.min(9999, Math.trunc(Number(count)))])),
  }));
}

/** Tháng đầu và tháng cuối có người của các detail. */
export function detailMonths(details: readonly ManpowerDetail[]): { from: string; to: string } | null {
  const all = details.flatMap((item) => Object.keys(item.days)).sort();
  return all.length ? { from: all[0]!.slice(0, 7), to: all.at(-1)!.slice(0, 7) } : null;
}

/** "2026-11" → "2027-01": các tháng từ from đến to. */
export function monthsBetween(from: string, to: string): string[] {
  const out: string[] = [];
  let [year, month] = from.split("-").map(Number) as [number, number];
  for (let key = from; key <= to;) {
    out.push(key);
    month += 1;
    if (month > 12) { month = 1; year += 1; }
    key = `${year}-${String(month).padStart(2, "0")}`;
  }
  return out;
}
