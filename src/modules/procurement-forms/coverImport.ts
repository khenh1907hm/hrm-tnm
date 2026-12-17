/**
 * Nhập "cover file" tạo dự án: một file Excel có 3 sheet (báo giá TNM gửi khách, BoQ chi tiết, Budget Sheet P-COST-03).
 * Chỉ đọc và phân tích, không ghi gì: trả về dữ liệu để tạo dự án + Confirm Contract nháp + ngân sách nháp,
 * kèm bảng "đã điền được / cần kiểm tra / phải nhập tay". Các hàm nhập riêng từng tab (forms.ts) giữ nguyên, ở đây chỉ dùng lại parseBudgetWorkbook.
 * Tìm ô theo nhãn chữ (To, Ref No., Project, SUB-TOTAL, SỐ DỰ ÁN…) chứ không theo địa chỉ ô cố định.
 */
import ExcelJS from "exceljs";
import JSZip from "jszip";
import { normalizeText } from "../../lib/text";
import { DEFAULT_COST_CODES, budgetNumber, sheetTotals, type CostCode } from "../purchases/budget";
import type { ContractDraft } from "../purchases/contract";
import { parseBudgetWorkbook, type ImportedBudget } from "./forms";

export type CoverStatus = "ok" | "check" | "manual";
export type CoverSection = "project" | "contract" | "budget" | "boq";
export const COVER_SECTION_LABELS: Record<CoverSection, string> = { project: "Dự án", contract: "Confirm Contract", budget: "Ngân sách (Budget Sheet)", boq: "BoQ chi tiết" };
export type CoverItem = {
  section: CoverSection;
  label: string;
  status: CoverStatus;
  /** Giá trị đọc được (rỗng nếu chưa có). */
  value: string;
  note?: string;
  /** Chỉ có ý nghĩa khi status = manual: bắt buộc nhập (chặn gửi ký / tạo) hay tùy chọn. */
  required?: boolean;
};
export type CoverImport = {
  project: { code: string; name: string; customerName: string; address: string; plannedStart: string | null; plannedEnd: string | null };
  contract: Partial<ContractDraft>;
  budget: ImportedBudget | null;
  items: CoverItem[];
  sheets: { quote: string | null; boq: string | null; budget: string | null };
};

type Cell = ExcelJS.CellValue;
const plain = (value: Cell): Cell => (value && typeof value === "object" && !(value instanceof Date) && "result" in value ? (value.result as Cell) : value);
const textOf = (value: Cell): string => {
  const raw = plain(value);
  if (raw === null || raw === undefined || raw instanceof Date) return "";
  if (typeof raw === "object") return "richText" in raw ? raw.richText.map((part) => part.text).join("") : "text" in raw ? String(raw.text) : "";
  return String(raw).replace(/\s+/g, " ").trim();
};
const numberOf = (value: Cell): number | null => {
  const raw = plain(value);
  if (typeof raw === "number") return Number.isFinite(raw) ? raw : null;
  if (typeof raw === "string" && /^[\d.,\s]+$/.test(raw.trim()) && /\d/.test(raw)) { const parsed = Number(raw.replace(/[.,\s]/g, "")); return Number.isFinite(parsed) ? parsed : null; }
  return null;
};
const dateOf = (value: Cell): string | null => {
  const raw = plain(value);
  if (raw instanceof Date) return Number.isNaN(raw.getTime()) ? null : raw.toISOString().slice(0, 10);
  if (typeof raw === "number" && raw > 20000 && raw < 80000) return new Date(Date.UTC(1899, 11, 30) + raw * 86_400_000).toISOString().slice(0, 10);
  const match = typeof raw === "string" ? raw.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) : null;
  return match ? `${match[3]}-${match[2]!.padStart(2, "0")}-${match[1]!.padStart(2, "0")}` : null;
};
const blank = (value: Cell) => value === null || value === undefined || (typeof plain(value) === "string" && !textOf(value)) || (typeof plain(value) === "object" && plain(value) !== null && !(plain(value) instanceof Date) && !textOf(value));

/** Chuẩn hóa nhãn để so sánh: bỏ dấu, chữ thường, bỏ dấu : cuối, "SUB - TOTAL" = "SUB-TOTAL". */
const norm = (value: string) => normalizeText(value).replace(/\s*-\s*/g, "-").replace(/[\s:]+$/, "");
type Hit = { row: number; col: number };
function findAll(ws: ExcelJS.Worksheet, label: string, mode: "eq" | "starts" = "eq"): Hit[] {
  const want = norm(label);
  const hits: Hit[] = [];
  ws.eachRow((row, rowNumber) => row.eachCell({ includeEmpty: false }, (cell, col) => {
    const text = norm(textOf(cell.value));
    if (mode === "eq" ? text === want : text.startsWith(want)) hits.push({ row: rowNumber, col });
  }));
  return hits;
}
const find = (ws: ExcelJS.Worksheet, label: string, mode: "eq" | "starts" = "eq"): Hit | null => findAll(ws, label, mode)[0] ?? null;
/** Ô đầu tiên bên phải nhãn (cùng hàng) thỏa điều kiện. */
function rightOf(ws: ExcelJS.Worksheet, hit: Hit | null, accept: (value: Cell) => boolean = () => true, span = 12): Cell {
  if (!hit) return null;
  const own = textOf(ws.getCell(hit.row, hit.col).value);
  for (let col = hit.col + 1; col <= hit.col + span; col += 1) {
    const value = ws.getCell(hit.row, col).value;
    // Ô gộp (merged) trả lại đúng chữ của nhãn: bỏ qua
    if (!blank(value) && textOf(value) !== own && accept(value)) return value;
  }
  return null;
}
const isText = (value: Cell) => Boolean(textOf(value)) && numberOf(value) === null && dateOf(value) === null;
const money = (value: number) => `${Math.round(value).toLocaleString("vi-VN")} đ`;

const sheetWith = (workbook: ExcelJS.Workbook, label: string, mode: "eq" | "starts" = "eq") => workbook.worksheets.find((ws) => find(ws, label, mode)) ?? null;

/**
 * File Budget Sheet cũ thường mang theo hàng MB "tên định nghĩa" rác (mẫu cũ nhiều lần sao chép): ExcelJS đọc vào là tràn bộ nhớ.
 * Bỏ phần definedNames khỏi workbook.xml trước khi đọc (không ảnh hưởng ô, công thức, định dạng).
 */
async function withoutDefinedNames(bytes: Uint8Array): Promise<Uint8Array> {
  const zip = await JSZip.loadAsync(bytes);
  const entry = zip.file("xl/workbook.xml");
  if (!entry) return bytes;
  const xml = await entry.async("string");
  if (!xml.includes("<definedNames>")) return bytes;
  zip.file("xl/workbook.xml", xml.replace(/<definedNames>[\s\S]*?<\/definedNames>/, ""));
  return zip.generateAsync({ type: "uint8array" });
}

export async function parseCoverWorkbook(bytes: ArrayBuffer | Uint8Array, catalog: readonly CostCode[] = DEFAULT_COST_CODES): Promise<CoverImport> {
  const workbook = new ExcelJS.Workbook();
  const input = await withoutDefinedNames(bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes));
  await workbook.xlsx.load(input.slice().buffer);

  const quote = workbook.worksheets.find((ws) => find(ws, "quotation") && find(ws, "ref no.")) ?? null;
  const boq = sheetWith(workbook, "bill of quantity", "starts");
  const budgetSheet = sheetWith(workbook, "so du an");
  let budget: ImportedBudget | null = null;
  try { budget = await parseBudgetWorkbook(input, catalog); } catch { budget = null; }
  if (!quote && !budgetSheet && !budget) throw new Error("COVER_IMPORT_EMPTY");

  // ── Báo giá TNM gửi khách (cover) ──
  const q = (label: string, accept?: (value: Cell) => boolean, mode: "eq" | "starts" = "eq") => (quote ? rightOf(quote, find(quote, label, mode), accept) : null);
  const customerName = textOf(q("to", isText));
  const quoteNo = textOf(q("ref no.", isText));
  const quoteDate = dateOf(q("date", (value) => dateOf(value) !== null));
  const quoteName = textOf(q("project", isText));
  const scope = textOf(q("scope of works", isText));
  const delivery = textOf(q("place of delivery / complete", isText));
  const completion = textOf(q("completion date", isText));
  const warranty = textOf(q("warranty period", isText));
  const attention = textOf(q("att", isText));
  const subTotal = numberOf(q("sub-total", (value) => numberOf(value) !== null));
  const grandTotal = numberOf(q("grand-total", (value) => numberOf(value) !== null));
  let terms = textOf(q("terms of payment", isText));
  if (quote) {
    // Dòng ghi chú tạm ứng / thanh toán tiến độ ở cuối báo giá
    let extra = "";
    quote.eachRow((row) => row.eachCell({ includeEmpty: false }, (cell) => {
      const text = textOf(cell.value);
      if (!extra && text.length > 20 && /advance|progress payment|tạm ứng|tam ung/i.test(text) && text !== terms) extra = text;
    }));
    terms = [terms, extra].filter(Boolean).join(". ");
  }

  // ── Budget Sheet (P-COST-03) ──
  const b = (label: string, accept?: (value: Cell) => boolean, mode: "eq" | "starts" = "eq") => (budgetSheet ? rightOf(budgetSheet, find(budgetSheet, label, mode), accept) : null);
  const code = textOf(b("so du an", isText)) || textOf(b("so du an", (value) => numberOf(value) !== null));
  const budgetName = textOf(b("ten du an", isText));
  const dates: string[] = [];
  if (budgetSheet) {
    const hit = find(budgetSheet, "thoi gian du an");
    if (hit) for (let col = hit.col + 1; col <= hit.col + 12; col += 1) { const date = dateOf(budgetSheet.getCell(hit.row, col).value); if (date) dates.push(date); }
  }
  const excelProfit = numberOf(b("loi nhuan bao gia", (value) => numberOf(value) !== null, "starts"));
  const excelPct = numberOf(b("profit (%)", (value) => typeof plain(value) === "number"));

  // ── BoQ chi tiết ──
  const boqName = boq ? textOf(boq.getCell("A1").value).replace(/^project\s*:?\s*/i, "").trim() : "";
  const boqLocation = boq ? textOf(boq.getCell("A2").value).replace(/^location\s*:?\s*/i, "").trim() : "";
  const boqOwner = boq ? textOf(boq.getCell("A3").value).replace(/^owner\s*:?\s*/i, "").trim() : "";
  const boqTotal = boq ? (findAll(boq, "total").map((hit) => numberOf(rightOf(boq, hit, (value) => numberOf(value) !== null))).find((value) => value !== null) ?? null) : null;

  // ── Gộp ──
  const name = quoteName || budgetName || boqName;
  const address = delivery || boqLocation;
  const contractValue = subTotal ?? 0;
  const contract: Partial<ContractDraft> = {};
  if (scope || name) contract.description = (scope || name).slice(0, 500);
  if (quoteNo || budget?.quoteNo) contract.quoteNo = (quoteNo || budget?.quoteNo || "").slice(0, 200);
  if (quoteDate) contract.quoteDate = quoteDate;
  if (contractValue) { contract.quoteValue = Math.round(contractValue); contract.confirmedValue = Math.round(contractValue); }
  else if (budget?.contractValue) { contract.quoteValue = budget.offerPrice || budget.contractValue; contract.confirmedValue = budget.contractValue; }
  if (customerName) contract.customerName = customerName.slice(0, 200);
  if (terms) contract.paymentTerms = terms.slice(0, 2000);
  if (boqOwner) contract.ownerName = boqOwner.slice(0, 200);
  if (dates[0]) contract.startOn = dates[0];
  if (dates[1] && dates[0] && dates[1] >= dates[0]) contract.endOn = dates[1];
  const note = [delivery && `Giao hàng: ${delivery}`, completion && `Tiến độ: ${completion}`, warranty && `Bảo hành: ${warranty}`, attention && `Người nhận báo giá: ${attention}`].filter(Boolean).join(". ");
  if (note) contract.note = note.slice(0, 500);

  // ── Bảng đánh giá ──
  const items: CoverItem[] = [];
  const add = (section: CoverSection, label: string, status: CoverStatus, value: string, noteText?: string, required?: boolean) => { items.push({ section, label, status, value, ...(noteText ? { note: noteText } : {}), ...(required === undefined ? {} : { required }) }); };
  const have = (section: CoverSection, label: string, value: string, required: boolean, missingNote?: string) => value ? add(section, label, "ok", value) : add(section, label, "manual", "", missingNote, required);

  have("project", "Mã dự án", code, true, "Không thấy ô SỐ DỰ ÁN ở Budget Sheet.");
  have("project", "Tên dự án", name, true);
  have("project", "Khách hàng", customerName, true);
  if (!address) add("project", "Địa chỉ công trình", "manual", "", "Bắt buộc khi tạo dự án (in làm nơi giao hàng).", true);
  else if (!/[\d,]/.test(address)) add("project", "Địa chỉ công trình", "check", address, "Chỉ có tên tỉnh / thành, nên nhập đủ số nhà / lô, đường, KCN.");
  else add("project", "Địa chỉ công trình", "ok", address);
  if (dates[0]) add("project", "Thời gian dự án (dự kiến)", "ok", `${dates[0]} → ${dates[1] ?? dates[0]}`, "Lấy từ Budget Sheet.");
  else add("project", "Thời gian dự án (dự kiến)", "manual", "", "Không có trong file, hệ thống tạm lấy hôm nay.", true);
  add("project", "Thành viên tham gia", "manual", "", "Chọn ở tab Sơ đồ & thành viên sau khi tạo.", false);
  add("project", "Vị trí GPS công trường", "manual", "", "Chỉ cần khi cho chấm công GPS.", false);

  have("contract", "Miêu tả công việc", contract.description ?? "", false);
  have("contract", "Báo giá số", contract.quoteNo ?? "", false);
  have("contract", "Ngày báo giá", quoteDate ?? "", false);
  if (contract.confirmedValue) add("contract", "Giá trị báo giá / Giá trị hợp đồng", "ok", money(contract.confirmedValue), grandTotal && grandTotal !== contract.confirmedValue ? `Trước VAT. Tổng gồm VAT là ${money(grandTotal)}.` : "Trước VAT.");
  else add("contract", "Giá trị báo giá / Giá trị hợp đồng", "manual", "", "Không đọc được SUB-TOTAL.", true);
  have("contract", "Điều khoản thanh toán", terms, false);
  add("contract", "Trường hợp (Xác nhận / Xác nhận tạm)", "check", "Xác nhận tạm", "File không ghi rõ, hệ thống để mặc định. Chọn lại ở tab Confirm Contract nếu đã xác nhận chính thức.");
  add("contract", "Số chứng từ khách (PO / HĐ) và ngày", "manual", "", "Không có trong file. Bắt buộc nếu loại Xác nhận mà không đính kèm Báo giá có ký / PO.", true);
  if (boqOwner) add("contract", "Chủ đầu tư", "ok", boqOwner); else add("contract", "Chủ đầu tư", "manual", "", "Ô OWNER ở BoQ trống.", false);
  add("contract", "File đính kèm: Báo giá có ký xác nhận hoặc PO / HĐ", "manual", "", "Bắt buộc trước khi gửi ký.", true);
  add("contract", "File đính kèm: Báo giá TNM có ký đóng dấu, Tiến độ tổng, Bản vẽ", "manual", "", "Tùy loại xác nhận; thiếu vẫn gửi ký được.", false);

  if (budget) {
    const totals = sheetTotals({ lines: budget.lines, offerPrice: budget.offerPrice, contractValue: budget.contractValue });
    add("budget", "Số ngân sách", "ok", code ? budgetNumber(code, 1) : "", "Hệ thống tự đặt = mã dự án + lần lập.");
    add("budget", "Mã chi phí và số tiền", "ok", `${budget.lines.length} mã; giá gốc ${money(totals.nett)}; ngân sách ${money(totals.total)}`, budget.lines.map((line) => line.code).join(", "));
    const noSupplier = budget.lines.filter((line) => line.budget > 0 && !line.supplier);
    if (noSupplier.length) add("budget", "Giá NCC / thầu phụ", "check", "", `Mã chưa có giá NCC: ${noSupplier.map((line) => line.code).join(", ")}.`);
    else add("budget", "Giá NCC / thầu phụ", "ok", `${budget.lines.length} / ${budget.lines.length} mã có giá`);
    if (budget.lines.some((line) => line.contingency > 0)) add("budget", "Dự phòng", "ok", money(budget.lines.reduce((sum, line) => sum + line.contingency, 0)));
    else add("budget", "Dự phòng", "manual", "", "Tùy dự án; để trống nếu không để dự phòng.", false);
    add("budget", "Tỷ giá VND/USD", "ok", budget.exchangeRate.toLocaleString("vi-VN"), "Web mặc định 26.500; lấy theo file.");
    if (contract.confirmedValue && budget.contractValue && budget.contractValue !== contract.confirmedValue) add("budget", "Giá trị HĐ ở Budget Sheet", "check", money(budget.contractValue), `Khác giá trị báo giá ${money(contract.confirmedValue)}. Khi Confirm Contract được duyệt, ngân sách lấy theo Confirm Contract.`);
    else add("budget", "Giá báo khách / Giá trị HĐ", "ok", money(budget.contractValue), "Khớp báo giá. Bị khóa theo Confirm Contract sau khi duyệt.");
    const pctText = (value: number | null) => value === null ? "—" : `${(value * 100).toLocaleString("vi-VN", { maximumFractionDigits: 1 })}%`;
    const fileProfit = excelProfit;
    if (fileProfit !== null && Math.round(fileProfit) !== Math.round(totals.quoteProfit)) add("budget", "Lợi nhuận báo giá", "check", `Web ${money(totals.quoteProfit)} (${pctText(totals.quoteProfitPct)})`, `Sheet Excel ghi ${money(fileProfit)}${excelPct !== null ? ` (${pctText(excelPct)})` : ""}. Web lấy giá báo trừ tổng giá gốc của mọi mã (kể cả #300 như 399), nên có thể thấp hơn.`);
    else add("budget", "Lợi nhuận báo giá", "ok", `${money(totals.quoteProfit)} (${pctText(totals.quoteProfitPct)})`);
  } else add("budget", "Ngân sách theo mã", "manual", "", "Không tìm thấy mã chi phí nào trong file, lập ở tab Ngân sách.", true);

  if (boq) {
    if (boqTotal !== null && contract.confirmedValue && Math.round(boqTotal) === Math.round(contract.confirmedValue)) add("boq", "Tổng BoQ", "ok", money(boqTotal), "Khớp giá trị báo giá. Web chỉ lưu giá trị tổng, chưa lưu từng dòng BoQ.");
    else if (boqTotal !== null) add("boq", "Tổng BoQ", "check", money(boqTotal), contract.confirmedValue ? `Khác giá trị báo giá ${money(contract.confirmedValue)}.` : "Không so được với báo giá.");
    else add("boq", "Tổng BoQ", "check", "", "Không đọc được dòng TOTAL.");
  } else add("boq", "BoQ chi tiết", "check", "", "File không có sheet BoQ; web cũng chưa lưu từng dòng BoQ.");

  return {
    project: { code, name, customerName, address, plannedStart: dates[0] ?? null, plannedEnd: dates[1] && dates[0] && dates[1] >= dates[0] ? dates[1] : dates[0] ?? null },
    contract, budget, items,
    sheets: { quote: quote?.name ?? null, boq: boq?.name ?? null, budget: budgetSheet?.name ?? null },
  };
}
