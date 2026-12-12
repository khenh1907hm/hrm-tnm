// Chép từ web src/modules/maintenance/types.ts (sửa ở đây thì sửa cả bên web cho giống).
/**
 * Báo cáo bảo trì M&E theo mẫu khách hàng (vd "OVC M&E Maintenance"):
 * trang 1 "SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK" = bảng kiểm tra theo phần (I. Cơ, II. Điện)
 * → nhóm hệ thống (HVAC, PCCC…) → dòng (Item, Specific works, Check, Result, Proposal, Remark);
 * các trang sau "PHOTO REPORT" = mỗi nhóm ảnh một mô tả + ảnh xếp 2 cột: mỗi hàng một cặp Trước (Before) | Sau (After) của một máy / vị trí.
 */
export type ChecklistRow = { id: string; item: string; work: string; checked: boolean; result: string; proposal: string; remark: string };
export type ChecklistGroup = { id: string; title: string; rows: ChecklistRow[] };
export type ChecklistPart = { id: string; title: string; groups: ChecklistGroup[] };
export type Checklist = { parts: ChecklistPart[] };
export type MaintenancePhoto = { path: string; w: number; h: number };
/** Ô ảnh: ô chẵn = Trước (Before), ô lẻ = Sau (After) của cùng máy; null = ô chưa chụp. */
export type PhotoSlot = MaintenancePhoto | null;
/**
 * sourceGroupId: nhóm ảnh chụp từ một nhóm kiểm tra (nút "Chụp ảnh" trong nhóm đó).
 * refPhotos: ảnh kỳ trước của cùng mục, chỉ để người chụp xem lại vị trí / góc chụp; không in vào Word.
 */
export type PhotoGroup = { id: string; description: string; sourceGroupId: string | null; photos: PhotoSlot[]; refPhotos: MaintenancePhoto[] };

export type MaintenanceReport = {
  id: string; projectId: string; inspectionNo: number; reportDate: string;
  checklist: Checklist; photoGroups: PhotoGroup[];
  createdByName: string; updatedByName: string; createdAt: string; updatedAt: string;
};
export type MaintenanceProject = { projectId: string; code: string; name: string; customerName: string; status: string; kind?: string };

export const newId = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

const str = (value: unknown, max = 2000) => (typeof value === "string" ? value.slice(0, max) : "");
const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const rec = (value: unknown) => (value && typeof value === "object" ? value as Record<string, unknown> : {});
const id = (value: unknown) => (typeof value === "string" && value ? value.slice(0, 40) : newId());

export function parseChecklist(raw: unknown): Checklist {
  return {
    parts: arr(rec(raw).parts).slice(0, 10).map((p) => {
      const part = rec(p);
      return {
        id: id(part.id), title: str(part.title, 200),
        groups: arr(part.groups).slice(0, 60).map((g) => {
          const group = rec(g);
          return {
            id: id(group.id), title: str(group.title, 200),
            rows: arr(group.rows).slice(0, 80).map((r) => {
              const row = rec(r);
              return { id: id(row.id), item: str(row.item, 300), work: str(row.work, 600), checked: row.checked === true, result: str(row.result), proposal: str(row.proposal, 1000), remark: str(row.remark, 1000) };
            }),
          };
        }),
      };
    }),
  };
}
/** Mỗi mục ảnh tối đa 40 máy (mỗi máy một cặp Trước / Sau); quá số này ảnh sẽ bị bỏ khi đọc lại. */
export const MAX_PAIRS = 40;
export const MAX_SLOTS = MAX_PAIRS * 2;
export function parsePhotoGroups(raw: unknown): PhotoGroup[] {
  const one = (p: unknown): MaintenancePhoto | null => {
    const photo = rec(p);
    const w = Number(photo.w), h = Number(photo.h);
    return typeof photo.path === "string" && photo.path ? { path: photo.path, w: w > 0 ? w : 4, h: h > 0 ? h : 3 } : null;
  };
  const slots = (raw: unknown) => arr(raw).slice(0, MAX_SLOTS).map(one);
  const photos = (raw: unknown) => takenPhotos(slots(raw));
  return arr(raw).slice(0, 100).map((g) => {
    const group = rec(g);
    return {
      id: id(group.id), description: str(group.description), sourceGroupId: typeof group.sourceGroupId === "string" ? group.sourceGroupId : null,
      photos: slots(group.photos), refPhotos: photos(group.refPhotos),
    };
  });
}

const row = (item: string, work: string, result: string, remark = ""): ChecklistRow => ({ id: newId(), item, work, checked: true, result, proposal: "", remark });
const blank = (): ChecklistRow => ({ id: newId(), item: "", work: "", checked: false, result: "", proposal: "", remark: "" });
const group = (title: string, rows: ChecklistRow[]): ChecklistGroup => ({ id: newId(), title, rows });
const VISUAL = "Visual check of condition";
const LEAK = "Visual check for water leakage in exposed piping only";

/** Danh mục mặc định: chép từ mẫu OVC M&E Maintenance (lần đầu của dự án; kỳ sau chép từ báo cáo trước). */
export function defaultChecklist(): Checklist {
  return {
    parts: [
      {
        id: newId(), title: "I. MECHANICAL INSPECTION - CHECKLIST",
        groups: [
          group("HVAC SYSTEM", [
            row("Supply, return grilles", VISUAL, "Air grill is clean, working normally"),
            row("Ventilation fan", VISUAL, "The system is operating normally"),
            row("Chilled water piping", "Visual check for water leakage at FCU position only", "Chilled water piping is normally, no leak"),
            row("Drain Pan", VISUAL, "Drain pan is clean"),
            row("Air conditioners at server room", VISUAL, "Filter is dirty", "Cleaned filter"),
          ]),
          group("FIRE FIGHTING SYSTEM", [
            row("Sprinkler heads", VISUAL, "Sprinkler heads are normal, no leak"),
            row("Fire hydrant box", VISUAL, "Fire hydrant box is working normally"),
            row("Fire extinguisher", VISUAL, "Fire extinguisher is working normally"),
            row("GAS NOVEC 1230 at server room", VISUAL, "The system is operating normally"),
          ]),
          group("SMOKE EXHAUST SYSTEM", [row("Exhaust Grilles", VISUAL, "Air grill is clean, working normally")]),
          group("PLUMBING SYSTEM", [
            row("Pipe union (In pantry and canteen only)", LEAK, "Pipe union is working normally, no leak"),
            row("Water supply pipe (in pantry and canteen only)", LEAK, "Water supply pipe working normally, no leak"),
            row("Water discharge pipe (in pantry and canteen only)", LEAK, "Water discharge pipe working normally, no leak"),
            row("Pantry drain pump, grease trap", VISUAL, "Drain pump is working normally\nGrease trap is dirty", "Grease traps were cleaned"),
          ]),
          group("OTHERs", [blank()]),
        ],
      },
      {
        id: newId(), title: "II. ELECTRICAL INSPECTION - CHECKLIST",
        groups: [
          group("ELECTRICAL SYSTEM - GENERAL", [
            row("Distribution panel", "Check cable terminal, color change at breaker location and tighten if necessary", "The connection points are still tight, no signs of abnormality."),
            row("", "Check if CB & other electrical component", "CB and other electrical components in the control panel are normal"),
            row("", "Check voltage (220V/380V) of circuit breakers", "Check the voltage of the circuit breaker, still within the allowable range"),
          ]),
          group("LIGHTING SYSTEM", [
            row("Lighting fittings and bulbs", VISUAL, "Lighting fittings and bulbs is working normally"),
            row("Emergency and Exit", VISUAL, "Emergency and Exit is working normally"),
            row("Lighting circuits", VISUAL, "Lighting circuits are working normally, according to design drawings"),
          ]),
          group("SOCKET OUTLET SYSTEM", [
            row("Socket outlets", VISUAL, "Socket outlets are working normally"),
            row("Socket outlets circuits", "Voltage checks", "Socket circuits are working normally, according to design drawings"),
          ]),
          group("FIRE ALARM SYSTEM", [row("Smoke detector", "Clean all smoke detectors and re-check with technician staff", "Fire alarm system is working normally")]),
          group("PUBLIC ADDRESS SYSTEM", [row("Speakers", VISUAL, "Speakers are working normally")]),
          group("OTHERs", [blank()]),
        ],
      },
    ],
  };
}

/**
 * 6 mục ảnh của trang PHOTO REPORT trong mẫu OVC M&E (mô tả như mẫu), gắn với nhóm kiểm tra tương ứng để nút chụp ở nhóm đó ra đúng mục.
 * Dùng cho báo cáo đầu tiên của dự án và nút "Thêm 6 mục ảnh theo mẫu" ở báo cáo chưa có mục ảnh nào.
 */
const PHOTO_TEMPLATE: { match: RegExp; description: string }[] = [
  { match: /HVAC/i, description: "Clean and visually check for HVAC system\n-> The system is working normally" },
  { match: /FIRE\s*FIGHTING/i, description: "Visually check for Fire Fighting system\n-> The system is working normally" },
  { match: /PLUMBING/i, description: "Visually check for Plumbing system\n-> The system is working normally" },
  { match: /ELECTRICAL.*GENERAL|DISTRIBUTION/i, description: "Check distribution panel\n- The connection points are still tight, no signs of abnormality.\n- Check the voltage of the circuit breaker, still within the allowable range" },
  { match: /LIGHTING/i, description: "Visually check for Lighting system\n-> The system is working normally" },
  { match: /SOCKET/i, description: "Visual check and voltage test for Socket Outlet system\n-> The system is working normally" },
];
export function defaultPhotoGroups(checklist: Checklist): PhotoGroup[] {
  const groups = checklist.parts.flatMap((part) => part.groups);
  return PHOTO_TEMPLATE.map(({ match, description }) => ({ id: newId(), description, sourceGroupId: groups.find((g) => match.test(g.title))?.id ?? null, photos: [], refPhotos: [] }));
}

/** Kỳ sau: giữ danh mục và kết quả kỳ trước (thường giống nhau, chỉ sửa chỗ khác), đổi id, bỏ ảnh. */
export function checklistFromPrevious(previous: Checklist | null | undefined): Checklist {
  return nextFromPrevious(previous ? { checklist: previous, photoGroups: [] } : null).checklist;
}
/**
 * Báo cáo kỳ sau: chép danh mục + kết quả, giữ các mục ảnh (mô tả) nhưng chưa có ảnh (lần đầu: 6 mục ảnh theo mẫu);
 * ảnh kỳ trước thành ảnh tham chiếu (refPhotos) để người ra công trình chụp lại đúng vị trí.
 */
export function nextFromPrevious(previous: Pick<MaintenanceReport, "checklist" | "photoGroups"> | null | undefined): { checklist: Checklist; photoGroups: PhotoGroup[] } {
  const source = previous && previous.checklist.parts.length ? previous.checklist : defaultChecklist();
  const groupIds = new Map<string, string>();
  const checklist = {
    parts: source.parts.map((part) => ({
      id: newId(), title: part.title,
      groups: part.groups.map((g) => {
        const next = newId();
        groupIds.set(g.id, next);
        return { id: next, title: g.title, rows: g.rows.map((r) => ({ ...r, id: newId() })) };
      }),
    })),
  };
  const carried = (previous?.photoGroups ?? []).filter((g) => takenPhotos(g.photos).length || g.refPhotos.length).map((g) => ({
    id: newId(), description: g.description, sourceGroupId: g.sourceGroupId ? groupIds.get(g.sourceGroupId) ?? null : null,
    photos: [], refPhotos: takenPhotos(g.photos).length ? takenPhotos(g.photos) : g.refPhotos,
  }));
  // Chưa có mục ảnh nào để chép (báo cáo đầu tiên): dùng 6 mục ảnh theo mẫu
  const photoGroups = carried.length ? carried : defaultPhotoGroups(checklist);
  return { checklist, photoGroups };
}
/** Mục ảnh được in: chỉ mục đã có ảnh (mục mẫu / chép từ kỳ trước chưa chụp thì không in ô trống). */
export const printedPhotoGroups = (groups: readonly PhotoGroup[]) => groups.filter((g) => g.photos.some((p) => p !== null));

/** 1 → "1st", 2 → "2nd", 3 → "3rd", 11 → "11th". */
export function ordinal(n: number): string {
  const tail = n % 100;
  if (tail >= 11 && tail <= 13) return `${n}th`;
  return `${n}${({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th"}`;
}
/** "2026-10-17" → "17-10-2026". */
export const dmyDash = (iso: string) => (iso ? iso.slice(0, 10).split("-").reverse().join("-") : "");
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export type ReportHeading = { left: string; right: string; timeLine: string; numberLine: string; dateLine: string };
export function reportHeading(report: Pick<MaintenanceReport, "inspectionNo" | "reportDate">, project: Pick<MaintenanceProject, "name" | "customerName"> | null | undefined): ReportHeading {
  const year = report.reportDate.slice(0, 4);
  const projectName = (project?.name ?? "").trim().toUpperCase();
  return {
    left: (project?.customerName ?? "").trim().toUpperCase(),
    right: projectName && !/PROJECT$/.test(projectName) ? `${projectName} PROJECT` : projectName,
    timeLine: `(${ordinal(report.inspectionNo)} Time of The Year ${year})`,
    numberLine: `Inspection No.${report.inspectionNo}/${year}`,
    dateLine: `Date : ${dmyDash(report.reportDate)}`,
  };
}
/** Tên tệp Word: "<mã dự án> M&E Maintenance in Oct 2026.docx". */
export function reportFileName(report: Pick<MaintenanceReport, "reportDate">, project: Pick<MaintenanceProject, "code"> | null | undefined): string {
  const month = MONTHS[Number(report.reportDate.slice(5, 7)) - 1] ?? "";
  const base = `${project?.code ?? ""} M&E Maintenance in ${month} ${report.reportDate.slice(0, 4)}`.trim();
  return `${base.replace(/[\\/:*?"<>|]+/g, "-")}.docx`;
}

/** Dòng nối tiếp (Item trống) gộp ô Item với dòng trên, như "Distribution panel" trong mẫu: trả về số dòng gộp cho từng dòng (0 = bị gộp). */
export function itemSpans(rows: readonly Pick<ChecklistRow, "item">[]): number[] {
  const spans = rows.map(() => 1);
  let head = -1;
  rows.forEach((r, index) => {
    if (!r.item.trim() && head >= 0) { spans[head]! += 1; spans[index] = 0; }
    else head = r.item.trim() ? index : -1;
  });
  return spans;
}

const ACRONYMS = new Set(["HVAC", "CCTV", "PA", "MDB", "ATS", "UPS", "BMS", "LAN", "MEP", "M&E"]);
/** Mô tả gợi ý cho nhóm ảnh chụp từ một nhóm kiểm tra: "Visually check for HVAC system" + các kết quả khác bình thường. */
export function suggestDescription(g: ChecklistGroup): string {
  const name = g.title.replace(/\s+SYSTEM\b.*$/i, "").trim();
  const words = name.split(/\s+/).filter(Boolean).map((word) => (ACRONYMS.has(word.toUpperCase()) ? word.toUpperCase() : `${word.charAt(0).toUpperCase()}${word.slice(1).toLowerCase()}`));
  const system = words.length ? `${words.join(" ")} system` : "the system";
  // Dòng có Đề xuất / Ghi chú là dòng có việc phải xử lý (vd "Filter is dirty" → "Cleaned filter")
  const notes = g.rows.filter((r) => r.result.trim() && (r.remark.trim() || r.proposal.trim()))
    .map((r) => `- ${r.result.trim().split(/\n+/).filter((line) => !/normal/i.test(line)).join(" - ") || r.result.trim()} -> ${(r.remark.trim() || r.proposal.trim())}`);
  return [`Visually check for ${system}`, "-> The system is working normally", ...notes].join("\n");
}

/** Ảnh mỗi nhóm xếp 2 cột (Trước | Sau); trả về các cặp theo hàng, bỏ cặp chưa chụp ảnh nào. */
export function photoRows<T>(photos: readonly (T | null)[]): [T | null, T | null][] {
  const out: [T | null, T | null][] = [];
  for (let i = 0; i < photos.length; i += 2) {
    const pair: [T | null, T | null] = [photos[i] ?? null, photos[i + 1] ?? null];
    if (pair[0] !== null || pair[1] !== null) out.push(pair);
  }
  return out;
}

/* ── Cặp ảnh Trước / Sau ── */
export const SIDES = ["Trước (Before)", "Sau (After)"] as const;
export const takenPhotos = <T,>(slots: readonly (T | null)[]): T[] => slots.filter((p): p is T => p !== null);
/** Số cặp (máy) hiển thị: ít nhất 1 cặp để có chỗ chụp. */
export const pairCount = (slots: readonly unknown[]) => Math.max(1, Math.ceil(slots.length / 2));
/** Đặt ảnh vào ô index (thiếu ô thì thêm ô trống). */
export function putSlot<T>(slots: readonly (T | null)[], index: number, photo: T | null): (T | null)[] {
  const out = [...slots];
  while (out.length <= index) out.push(null);
  out[index] = photo;
  return out;
}
/** Ô trống đầu tiên; hết ô thì là ô kế tiếp (mở cặp mới). */
export function firstEmptySlot(slots: readonly unknown[]): number {
  const at = slots.indexOf(null);
  return at >= 0 ? at : slots.length;
}
/** Thêm một cặp Trước / Sau trống ở cuối (nút "+ Thêm máy"). */
export const addPair = <T,>(slots: readonly (T | null)[]): (T | null)[] => [...putSlot(slots, pairCount(slots) * 2 - 1, slots[pairCount(slots) * 2 - 1] ?? null), null, null];
/** Chuyển ảnh sang một ô trống (cùng mục hoặc mục khác). Ảnh chưa tải lên nhận theo uri; ô đích đã có ảnh: giữ nguyên. */
export function movePhoto<P extends object, G extends { id: string; photos: (P | null)[] }>(groups: G[], key: (photo: P) => string, moving: string, toGroupId: string, toSlot: number): G[] {
  const photo = groups.flatMap((g) => takenPhotos(g.photos)).find((p) => key(p) === moving);
  const target = groups.find((g) => g.id === toGroupId);
  if (!photo || !target || target.photos[toSlot] || toSlot >= MAX_SLOTS) return groups;
  return groups.map((g) => {
    const rest = g.photos.map((p) => (p && key(p) === moving ? null : p));
    return { ...g, photos: g.id === toGroupId ? putSlot(rest, toSlot, photo) : rest };
  });
}
/** Bỏ cặp thứ pair (cả ảnh Trước và Sau). */
export const removePair = <T,>(slots: readonly (T | null)[], pair: number): (T | null)[] => slots.filter((_, i) => Math.floor(i / 2) !== pair);

/* ── Gộp khi nhiều người cùng sửa một báo cáo ── */
const isObj = (value: unknown): value is Record<string, unknown> => value !== null && typeof value === "object" && !Array.isArray(value);
const isPhoto = (value: unknown) => isObj(value) && ("path" in value || "uri" in value);
function same(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (Array.isArray(a) && Array.isArray(b)) return a.length === b.length && a.every((x, i) => same(x, b[i]));
  if (isObj(a) && isObj(b)) {
    const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
    for (const key of keys) if (!same(a[key], b[key])) return false;
    return true;
  }
  return (a === undefined || a === null) && (b === undefined || b === null);
}
/** Hai bản dữ liệu giống nhau (so sâu; null và undefined coi như nhau). */
export const sameData = (a: unknown, b: unknown) => same(a, b);
const keyed = (list: unknown[]): list is { id: string }[] => list.every((x) => isObj(x) && typeof x.id === "string");
function mergeById(base: { id: string }[], mine: { id: string }[], theirs: { id: string }[]): { id: string }[] {
  const B = new Map(base.map((x) => [x.id, x])), M = new Map(mine.map((x) => [x.id, x])), T = new Set(theirs.map((x) => x.id));
  const out: { id: string }[] = [];
  for (const t of theirs) {
    const m = M.get(t.id), b = B.get(t.id);
    if (m) out.push(mergeEdits(b ?? m, m, t));
    else if (!b || !same(b, t)) out.push(t); // người kia thêm, hoặc mình xóa mà người kia vừa sửa: giữ
  }
  mine.forEach((m, i) => {
    if (T.has(m.id)) return;
    const b = B.get(m.id);
    if (b && same(b, m)) return; // người kia xóa, mình không sửa: xóa
    let at = 0;
    for (let j = i - 1; j >= 0; j--) { const k = out.findIndex((x) => x.id === mine[j]!.id); if (k >= 0) { at = k + 1; break; } }
    out.splice(at, 0, m);
  });
  return out;
}
/**
 * Gộp ba chiều: base = bản cả hai cùng bắt đầu, mine = bản trên máy này, theirs = bản người khác vừa lưu.
 * Chỗ nào chỉ một bên sửa thì lấy bên đó; danh sách có id (phần, nhóm, dòng, mục ảnh) gộp theo id;
 * ô ảnh gộp từng ô (hai người cùng chụp vào một ô trống thì ảnh của mình chuyển sang ô trống kế tiếp).
 * Hai người cùng sửa một ô chữ: giữ bản của mình.
 */
export function mergeEdits<T>(base: T, mine: T, theirs: T): T {
  if (same(mine, base)) return theirs;
  if (same(theirs, base) || same(mine, theirs)) return mine;
  if (Array.isArray(mine) && Array.isArray(theirs)) {
    const b: unknown[] = Array.isArray(base) ? base : [];
    if (keyed(mine) && keyed(theirs) && keyed(b) && (mine.length || theirs.length)) return mergeById(b, mine, theirs) as T;
    const out: unknown[] = [];
    const displaced: unknown[] = [];
    for (let i = 0; i < Math.max(mine.length, theirs.length); i++) {
      const bi = b[i] ?? null, mi = mine[i] ?? null, ti = theirs[i] ?? null;
      if (bi === null && mi !== null && ti !== null && !same(mi, ti)) { out.push(ti); displaced.push(mi); continue; }
      out.push(mergeEdits(bi, mi, ti));
    }
    for (const photo of displaced) { const at = out.indexOf(null); if (at >= 0) out[at] = photo; else out.push(photo); }
    return out as T;
  }
  if (isObj(mine) && isObj(theirs) && !isPhoto(mine) && !isPhoto(theirs)) {
    const b: Record<string, unknown> = isObj(base) ? base : {};
    const out: Record<string, unknown> = {};
    for (const key of new Set([...Object.keys(theirs), ...Object.keys(mine)])) out[key] = mergeEdits(b[key], mine[key], theirs[key]);
    return out as T;
  }
  return mine;
}

/**
 * Ảnh báo cáo luôn là khung ngang 4:3: ảnh dọc / gần vuông thì cắt phần giữa theo chiều cao.
 * Ảnh ngang rộng hơn 4:3 giữ nguyên (khi xuất sẽ lấp kín ô, cắt đều hai bên). Trả null nếu không cần cắt.
 */
export function landscapeCrop(w: number, h: number): { originX: number; originY: number; width: number; height: number } | null {
  if (!(w > 0 && h > 0) || w / h >= 4 / 3 - 0.01) return null;
  const height = Math.round((w * 3) / 4);
  return { originX: 0, originY: Math.round((h - height) / 2), width: w, height };
}
