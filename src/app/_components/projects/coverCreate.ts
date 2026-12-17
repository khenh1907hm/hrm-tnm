import { contractDraftOf } from "../../../modules/purchases/contract";
import type { PurchaseStore } from "../../../modules/purchases/store";
import type { CoverImport } from "../../../modules/procurement-forms/coverImport";
import type { ProjectStore } from "../../../modules/projects/store";
import { DEFAULT_SITE_SETTINGS, SITE_RADIUS_M, type Project, type ProjectBudget } from "../../../modules/projects/types";
import type { OwnProjectCreator } from "./ownProjectCreator";
import { errorMessage } from "./projectShared";

export type CoverStep = { label: string; ok: boolean; detail?: string | undefined };
export type CoverPm = { id: string; code: string; name: string };

/**
 * Tạo dự án từ cover file đã phân tích: dự án (bắt buộc, lỗi thì dừng) → Confirm Contract nháp → ngân sách nháp.
 * Hai bước sau lỗi (thường do thiếu quyền) không làm mất dự án: ghi lại để người dùng làm tay ở tab tương ứng.
 */
export async function createFromCover(input: {
  store: ProjectStore; purchase: PurchaseStore; cover: CoverImport; today: string;
  code: string; name: string; address: string; pm: CoverPm | null; selfPm: OwnProjectCreator | null;
}): Promise<{ project: Project; steps: CoverStep[] }> {
  const { store, purchase, cover, today, selfPm } = input;
  const plannedStart = cover.project.plannedStart ?? today;
  const plannedEnd = cover.project.plannedEnd && cover.project.plannedEnd >= plannedStart ? cover.project.plannedEnd : plannedStart;
  const steps: CoverStep[] = [];

  const project = await store.saveProject({
    code: input.code.trim(), name: input.name.trim(), customerId: null, customerName: cover.project.customerName, site: "", address: input.address.trim(),
    pmEmployeeId: input.pm?.id ?? null, plannedStart, plannedEnd, actualStart: null, actualEnd: null, stdHours: 8, weeklyOff: [0], status: "planning", note: "",
    ...DEFAULT_SITE_SETTINGS, siteRadiusM: SITE_RADIUS_M, openingWorkdays: 0, openingHours: 0, openingAsOf: null,
  });
  steps.push({ label: "Tạo dự án", ok: true, detail: `${project.code} · ${project.name}` });

  const attempt = async (label: string, action: () => Promise<string | undefined>) => {
    try { steps.push({ label, ok: true, detail: await action() }); } catch (error) { steps.push({ label, ok: false, detail: errorMessage(error) }); }
  };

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

  let confirmation: "confirmed" | "tentative" | null = null;
  await attempt("Confirm Contract nháp (lần 1)", async () => {
    const id = await purchase.newContract(project.id);
    const created = (await purchase.listContracts(project.id)).find((item) => item.id === id);
    if (!created) throw new Error("CONTRACT_NOT_FOUND");
    await purchase.saveContract(id, { ...contractDraftOf(created), ...cover.contract });
    confirmation = created.confirmation;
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
