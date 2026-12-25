import { contractDraftOf } from "../../../modules/purchases/contract";
import type { PurchaseStore } from "../../../modules/purchases/store";
import type { CoverImport } from "../../../modules/procurement-forms/coverImport";
import type { CoverPlan } from "../../../modules/procurement-forms/coverUpdate";
import type { ProjectStore } from "../../../modules/projects/store";
import { mapsOpenUrl } from "../../../lib/mapsLink";
import { DEFAULT_SITE_SETTINGS, SITE_RADIUS_M, type MemberRole, type Project, type ProjectBudget } from "../../../modules/projects/types";
import type { OwnProjectCreator } from "./ownProjectCreator";
import { errorMessage } from "./projectShared";

export type CoverStep = { label: string; ok: boolean; detail?: string | undefined };
export type CoverPm = { id: string; code: string; name: string };
/** Câu tiếng Việt do kho tệp ném ra thì giữ nguyên; mã lỗi thì dịch. */
const reasonOf = (error: unknown) => error instanceof Error && /\s/.test(error.message) && !/^[A-Z][A-Z0-9_]+(:|$)/.test(error.message) ? error.message : errorMessage(error);
const runner = (steps: CoverStep[]) => async (label: string, action: () => Promise<string | undefined>) => {
  try { steps.push({ label, ok: true, detail: await action() }); } catch (error) { steps.push({ label, ok: false, detail: reasonOf(error) }); }
};
/** Phần người dùng nhập thêm trong form của modal (những gì file không có). */
export type CoverExtras = {
  ownerName: string;
  confirmation: "confirmed" | "tentative";
  site: { siteLat: number | null; siteLng: number | null; workStart: string; workEnd: string; lunchStart: string; lunchEnd: string };
  members: (CoverPm & { role: MemberRole })[];
};

/**
 * Tạo dự án từ cover file đã phân tích: dự án (bắt buộc, lỗi thì dừng) → lưu file vào kho cover của dự án → Confirm Contract nháp (máy chủ tự gắn cover hiện hành) → ngân sách nháp.
 * Các bước sau lỗi (thường do thiếu quyền) không làm mất dự án: ghi lại để người dùng làm tay ở tab tương ứng.
 */
export async function createFromCover(input: {
  store: ProjectStore; purchase: PurchaseStore; cover: CoverImport; today: string;
  code: string; name: string; address: string; pm: CoverPm | null; selfPm: OwnProjectCreator | null; extras: CoverExtras;
  /** Lưu file vào kho cover của dự án vừa tạo. */
  storeCover: (projectId: string) => Promise<void>;
}): Promise<{ project: Project; steps: CoverStep[] }> {
  const { store, purchase, cover, today, selfPm, extras } = input;
  const { siteLat, siteLng } = extras.site;
  const plannedStart = cover.project.plannedStart ?? today;
  const plannedEnd = cover.project.plannedEnd && cover.project.plannedEnd >= plannedStart ? cover.project.plannedEnd : plannedStart;
  const steps: CoverStep[] = [];

  const project = await store.saveProject({
    code: input.code.trim(), name: input.name.trim(), customerId: null, customerName: cover.project.customerName, site: siteLat !== null && siteLng !== null ? mapsOpenUrl({ lat: siteLat, lng: siteLng }) : "", address: input.address.trim(),
    pmEmployeeId: input.pm?.id ?? null, plannedStart, plannedEnd, actualStart: null, actualEnd: null, stdHours: 8, weeklyOff: [0], status: "planning", note: "",
    ...DEFAULT_SITE_SETTINGS, ...extras.site, siteRadiusM: SITE_RADIUS_M, openingWorkdays: 0, openingHours: 0, openingAsOf: null,
  });
  steps.push({ label: "Tạo dự án", ok: true, detail: `${project.code} · ${project.name}` });

  const attempt = runner(steps);

  // Giống form Tạo dự án: 4 khoản ngân sách rỗng, PM và người tạo là thành viên
  await attempt("Ngân sách tổng quan (4 khoản, để 0)", async () => {
    if (selfPm && project.pmEmployeeId !== selfPm.id) return "Người tạo không phải PM nên PM lập sau.";
    const empty: ProjectBudget[] = (["labor", "subcontract", "material", "other"] as const).map((category) => ({ category, amount: 0, warnPct: 80, plannedHours: null }));
    await store.saveBudgets(project.id, empty, "Tạo dự án từ cover file");
    return undefined;
  });
  if (input.pm) {
    const pm = input.pm;
    await attempt("Thêm PM vào dự án", async () => {
      await store.saveMember({ projectId: project.id, employeeId: pm.id, displayName: pm.name, employeeCode: pm.code, role: "pm", parentId: null, team: "", subcontractId: null, joinedOn: plannedStart, leftOn: null });
      return `${pm.code} · ${pm.name}`;
    });
  }
  if (selfPm && selfPm.id !== input.pm?.id) {
    await attempt("Thêm người tạo vào dự án", async () => {
      await store.saveMember({ projectId: project.id, employeeId: selfPm.id, displayName: selfPm.name, employeeCode: selfPm.code, role: "engineer", parentId: null, team: "", subcontractId: null, joinedOn: plannedStart, leftOn: null });
      return undefined;
    });
  }

  for (const member of extras.members) {
    if (member.id === input.pm?.id || member.id === selfPm?.id) continue;
    await attempt(`Thêm thành viên ${member.code}`, async () => {
      await store.saveMember({ projectId: project.id, employeeId: member.id, displayName: member.name, employeeCode: member.code, role: member.role, parentId: null, team: "", subcontractId: null, joinedOn: plannedStart, leftOn: null });
      return member.name;
    });
  }

  let confirmation: "confirmed" | "tentative" | null = null;
  // Trước khi lập Confirm Contract: lập xong là máy chủ gắn cover vào ngay, cờ hồ sơ đọc lại đã đúng
  await attempt("Lưu cover file của dự án", async () => { await input.storeCover(project.id); return "Tự đính kèm vào Confirm Contract"; });
  await attempt("Confirm Contract nháp (lần 1)", async () => {
    const id = await purchase.newContract(project.id);
    const created = (await purchase.listContracts(project.id)).find((item) => item.id === id);
    if (!created) throw new Error("CONTRACT_NOT_FOUND");
    const owner = extras.ownerName.trim();
    await purchase.saveContract(id, { ...contractDraftOf(created), ...cover.contract, confirmation: extras.confirmation, ...(owner ? { ownerName: owner.slice(0, 200) } : {}) });
    confirmation = extras.confirmation;
    return `${Object.keys(cover.contract).length} mục đã điền`;
  });
  const budget = cover.budget;
  if (budget) {
    await attempt("Ngân sách theo mã nháp (lần 1)", async () => {
      const id = await purchase.newBudgetSheet(project.id);
      const created = (await purchase.listBudgetSheets(project.id)).find((sheet) => sheet.id === id);
      if (!created) throw new Error("BUDGET_NOT_FOUND");
      await purchase.saveBudgetSheet(id, {
        confirmation: confirmation ?? created.confirmation, exchangeRate: budget.exchangeRate, quoteNo: budget.quoteNo || cover.contract.quoteNo || "",
        offerPrice: budget.offerPrice, contractValue: budget.contractValue, note: "",
      }, budget.lines);
      return `${budget.lines.length} mã chi phí`;
    });
  }
  return { project, steps };
}

export type CoverParts = { project: boolean; contract: boolean; budget: boolean };
/**
 * Import cover lên dự án đã có: lưu file thành cover hiện hành (lỗi thì dừng, chưa đổi gì) rồi ghi các phần người dùng đã xem và chọn.
 * Lần còn nháp / bị trả về thì ghi thẳng vào; đã duyệt thì lập lần sửa mới; đang ký thì không đụng tới.
 */
export async function updateFromCover(input: {
  store: ProjectStore; purchase: PurchaseStore; cover: CoverImport; project: Project; plan: CoverPlan; parts: CoverParts; storeCover: (projectId: string) => Promise<void>;
}): Promise<CoverStep[]> {
  const { store, purchase, cover, project, plan, parts } = input;
  const steps: CoverStep[] = [];
  const attempt = runner(steps);
  await input.storeCover(project.id);
  steps.push({ label: "Lưu cover mới làm bản hiện hành", ok: true });

  if (parts.project) await attempt("Cập nhật thông tin dự án", async () => {
    await store.saveProject({ ...project, ...plan.project.patch });
    return `${plan.project.changes.length} mục`;
  });
  const { target } = plan.contract;
  if (parts.contract && target.mode !== "locked") await attempt(target.mode === "new" ? "Lập lần Confirm Contract mới theo cover" : `Cập nhật Confirm Contract lần ${target.item.revision}`, async () => {
    const id = target.mode === "new" ? await purchase.newContract(project.id) : target.item.id;
    // Đọc lại sau khi lưu cover: cờ hồ sơ đính kèm vừa đổi ở máy chủ
    const fresh = (await purchase.listContracts(project.id)).find((item) => item.id === id);
    if (!fresh) throw new Error("CONTRACT_NOT_FOUND");
    await purchase.saveContract(id, { ...contractDraftOf(fresh), ...plan.contract.patch });
    return `Lần ${fresh.revision}, ${plan.contract.changes.length} mục`;
  });
  const sheet = plan.budget.target, budget = cover.budget;
  if (parts.budget && budget && sheet.mode !== "locked") await attempt(sheet.mode === "new" ? "Lập lần ngân sách mới theo cover" : `Cập nhật ngân sách lần ${sheet.item.revision}`, async () => {
    const id = sheet.mode === "new" ? await purchase.newBudgetSheet(project.id) : sheet.item.id;
    const fresh = (await purchase.listBudgetSheets(project.id)).find((item) => item.id === id);
    if (!fresh) throw new Error("BUDGET_NOT_FOUND");
    await purchase.saveBudgetSheet(id, {
      confirmation: fresh.confirmation, exchangeRate: budget.exchangeRate, quoteNo: budget.quoteNo || cover.contract.quoteNo || fresh.quoteNo,
      offerPrice: budget.offerPrice || fresh.offerPrice, contractValue: budget.contractValue || fresh.contractValue, note: fresh.note,
    }, budget.lines);
    return `Lần ${fresh.revision}, ${budget.lines.length} mã chi phí`;
  });
  return steps;
}
