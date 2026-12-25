import { CONTRACT_ATTACHMENT_LABELS, contractDraftOf } from "../../../modules/purchases/contract";
import type { PurchaseStore } from "../../../modules/purchases/store";
import type { CoverImport } from "../../../modules/procurement-forms/coverImport";
import type { ProjectStore } from "../../../modules/projects/store";
import { mapsOpenUrl } from "../../../lib/mapsLink";
import { DEFAULT_SITE_SETTINGS, SITE_RADIUS_M, type MemberRole, type Project, type ProjectBudget } from "../../../modules/projects/types";
import type { OwnProjectCreator } from "./ownProjectCreator";
import { errorMessage } from "./projectShared";

export type CoverStep = { label: string; ok: boolean; detail?: string | undefined };
export type CoverPm = { id: string; code: string; name: string };
/** Ô đính kèm bắt buộc của Confirm Contract: cover file vừa import được lưu thẳng vào đây. */
export const COVER_ATTACHMENT_KIND = "signedQuoteOrPo" as const;
/** Phần người dùng nhập thêm trong form của modal (những gì file không có). */
export type CoverExtras = {
  ownerName: string;
  confirmation: "confirmed" | "tentative";
  site: { siteLat: number | null; siteLng: number | null; workStart: string; workEnd: string; lunchStart: string; lunchEnd: string };
  members: (CoverPm & { role: MemberRole })[];
};

/**
 * Tạo dự án từ cover file đã phân tích: dự án (bắt buộc, lỗi thì dừng) → Confirm Contract nháp, kèm chính cover file ở ô đính kèm bắt buộc → ngân sách nháp.
 * Các bước sau lỗi (thường do thiếu quyền) không làm mất dự án: ghi lại để người dùng làm tay ở tab tương ứng.
 */
export async function createFromCover(input: {
  store: ProjectStore; purchase: PurchaseStore; cover: CoverImport; today: string;
  code: string; name: string; address: string; pm: CoverPm | null; selfPm: OwnProjectCreator | null; extras: CoverExtras;
  /** Tải cover file lên ô đính kèm của Confirm Contract vừa lập; bỏ trống khi không có kho tệp (demo). */
  attachCover?: ((contractId: string, kind: typeof COVER_ATTACHMENT_KIND) => Promise<void>) | undefined;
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

  for (const member of extras.members) {
    if (member.id === input.pm?.id || member.id === selfPm?.id) continue;
    await attempt(`Thêm thành viên ${member.code}`, async () => {
      await store.saveMember({ projectId: project.id, employeeId: member.id, displayName: member.name, employeeCode: member.code, role: member.role, parentId: null, team: "", subcontractId: null, joinedOn: plannedStart, leftOn: null });
      return member.name;
    });
  }

  let confirmation: "confirmed" | "tentative" | null = null;
  let contractId: string | null = null;
  await attempt("Confirm Contract nháp (lần 1)", async () => {
    const id = await purchase.newContract(project.id);
    contractId = id;
    const created = (await purchase.listContracts(project.id)).find((item) => item.id === id);
    if (!created) throw new Error("CONTRACT_NOT_FOUND");
    const owner = extras.ownerName.trim();
    await purchase.saveContract(id, { ...contractDraftOf(created), ...cover.contract, confirmation: extras.confirmation, ...(owner ? { ownerName: owner.slice(0, 200) } : {}) });
    confirmation = extras.confirmation;
    return `${Object.keys(cover.contract).length} mục đã điền`;
  });
  // Sau bước lưu: lưu Confirm Contract ghi lại cả cờ hồ sơ, tải tệp trước thì cờ "đã đính kèm" bị ghi đè
  const { attachCover } = input;
  if (attachCover && contractId) {
    const id: string = contractId;
    await attempt("Đính kèm cover file vào Confirm Contract", async () => {
      await attachCover(id, COVER_ATTACHMENT_KIND);
      return `Ô "${CONTRACT_ATTACHMENT_LABELS[COVER_ATTACHMENT_KIND]}"`;
    });
  }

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
