import ExcelJS from "exceljs";
import { lines, oneLine, same } from "./folderSet";
import { imagesOf, isoOf, open, plain } from "./folderSetFiles";
import { ORG_MAX_GROUPS, blankPerson, renumberGroups, type OrgChart, type OrgPerson } from "./orgChart";
import type { ImportedPhoto } from "./toolCheck";

/** Nhập, tải Excel của Sơ đồ tổ chức: mỗi người một dòng. Cột tìm theo tên nên thêm, đổi thứ tự cột vẫn đọc được. */
type Key = "section" | "branch" | "titleEn" | "titleVi" | "name" | "phone" | "email" | "workers" | "photo";
const COLUMNS: readonly { key: Key; label: string; width: number; test: RegExp }[] = [
  { key: "section", label: "Khối", width: 14, test: /^khối/i }, { key: "branch", label: "Vị trí trên sơ đồ", width: 18, test: /^(vị trí|nhánh)/i },
  { key: "titleEn", label: "Chức vụ (tiếng Anh)", width: 26, test: /^(chức vụ|chức danh).*anh|^(title|position)/i }, { key: "titleVi", label: "Chức vụ (tiếng Việt)", width: 26, test: /^(chức vụ|chức danh)(?!.*anh)/i },
  { key: "name", label: "Họ và tên", width: 28, test: /^(họ|tên|name)/i }, { key: "phone", label: "Điện thoại", width: 16, test: /^(số )?(điện thoại|đt|sđt|phone|tel)/i }, { key: "email", label: "Email", width: 32, test: /^e-?mail/i },
  { key: "workers", label: "Số công nhân", width: 14, test: /^số (công nhân|người)/i }, { key: "photo", label: "Ảnh 3x4", width: 14, test: /^ảnh/i },
];
const SECTION = { office: "Văn phòng", site: "Công trường" } as const;
const BRANCH = { main: "Trục chính", left: "Nhánh trái", right: "Nhánh phải", group: "Quản lý nhóm" } as const;
const INFO = [["client", "Nhà máy / khách hàng", /^(nhà máy|khách hàng)/i], ["item", "Hạng mục", /^hạng mục/i], ["signDate", "Ngày ký", /^ngày ký/i]] as const;
const thin = { style: "thin" as const, color: { argb: "FFBFBFBF" } }, box = { top: thin, left: thin, bottom: thin, right: thin };
const HEAD = 8, BLANK = 8;

export async function buildOrgChartWorkbook(chart: OrgChart): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook(), ws = wb.addWorksheet("So do to chuc", { views: [{ state: "frozen", ySplit: HEAD }], pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 } });
  Object.assign(ws.getCell(1, 1), { value: "Sơ đồ tổ chức dự án", font: { bold: true, size: 13 } });
  Object.assign(ws.getCell(2, 1), { value: "Mỗi người một dòng, thứ tự dòng là thứ tự trên sơ đồ. Ảnh: Insert > Pictures > Place over Cells, đặt vào đúng dòng; không thêm ảnh thì web giữ ảnh đang có.", font: { italic: true, color: { argb: "FF666666" } } });
  INFO.forEach(([key, label], index) => {
    Object.assign(ws.getCell(4 + index, 1), { value: label, font: { bold: true } });
    Object.assign(ws.getCell(4 + index, 3), { value: (key === "signDate" ? chart.header.signDate.split("-").reverse().join("/") : chart.header[key]) || null, numFmt: "@" });
  });
  COLUMNS.forEach(({ label, width }, index) => {
    ws.getColumn(index + 1).width = width;
    Object.assign(ws.getCell(HEAD, index + 1), { value: label, font: { bold: true }, border: box, fill: { type: "pattern", pattern: "solid", fgColor: { argb: "FFE2F0D9" } }, alignment: { vertical: "middle", horizontal: "center", wrapText: true } });
  });
  for (let at = 0; at < chart.people.length + BLANK; at += 1) {
    const person = chart.people[at], row = HEAD + 1 + at;
    const cells = person ? [SECTION[person.section], BRANCH[person.branch], person.titleEn, person.titleVi, person.name, person.phone, person.email, person.workerCount, null] : [];
    ws.getRow(row).height = 24;
    COLUMNS.forEach(({ key }, index) => Object.assign(ws.getCell(row, index + 1), { value: cells[index] === "" ? null : cells[index] ?? null, border: box, alignment: { vertical: "middle", wrapText: true }, ...(key === "phone" ? { numFmt: "@" } : {}) }));
    ws.getCell(row, 1).dataValidation = { type: "list", allowBlank: true, formulae: [`"${Object.values(SECTION).join(",")}"`] };
    ws.getCell(row, 2).dataValidation = { type: "list", allowBlank: true, formulae: [`"${Object.values(BRANCH).join(",")}"`] };
  }
  return new Uint8Array(await wb.xlsx.writeBuffer());
}

export type OrgFile = { header: Partial<Pick<OrgChart["header"], "client" | "item" | "signDate">>; people: (Omit<OrgPerson, "id" | "photo" | "color" | "employeeId" | "keyRole"> & { image: ImportedPhoto | null })[]; notes: string[] };
export async function readOrgChartFile(bytes: ArrayBuffer): Promise<OrgFile> {
  const wb = await open(bytes), notes: string[] = [];
  for (const ws of wb.worksheets) {
    if (ws.state !== "visible") continue;
    const text = (row: number, col: number | undefined) => { const cell = col ? ws.getCell(row, col) : null, value = cell && (!cell.isMerged || cell.master.address === cell.address) ? plain(cell.value) : null; return value === null || value instanceof Date ? "" : oneLine(lines(String(value).normalize("NFC"))); };
    let head = 0;
    const cols: Partial<Record<Key, number>> = {};
    for (let row = 1; row <= Math.min(ws.rowCount, 40) && !head; row += 1) {
      const found: Partial<Record<Key, number>> = {};
      for (let col = 1; col <= Math.min(ws.columnCount, 40); col += 1) { const key = COLUMNS.find((item) => !found[item.key] && item.test.test(text(row, col)))?.key; if (key) found[key] = col; }
      if (found.name && (found.titleVi || found.titleEn)) { head = row; Object.assign(cols, found); }
    }
    if (!head) continue;
    const header: OrgFile["header"] = {};
    for (let row = 1; row < head; row += 1) for (const [key, , test] of INFO) {
      if (!test.test(text(row, 1))) continue;
      const cell = [2, 3, 4].map((col) => ws.getCell(row, col)).find((item) => (!item.isMerged || item.master.address === item.address) && plain(item.value) !== null);
      const value = !cell ? "" : key === "signDate" ? isoOf(cell.value) : text(row, Number(cell.col));
      if (cell && key === "signDate" && !value) throw new Error(`Sheet ${ws.name}, ô ${cell.address}: không phải ngày (viết dạng 25/12/2026).`);
      if (value) header[key] = value;
    }
    const photos: ImportedPhoto[] = [];
    const images = (await imagesOf(wb, ws, async (photo) => String(photos.push(photo) - 1), notes)).filter((image) => image.row > head);
    const people: OrgFile["people"] = [];
    let groups = 0;
    for (let row = head + 1; row <= ws.rowCount; row += 1) {
      const titleEn = text(row, cols.titleEn), titleVi = text(row, cols.titleVi), name = text(row, cols.name);
      if (!titleEn && !titleVi && !name) continue;
      const wrong = (col: number, what: string): never => { throw new Error(`Sheet ${ws.name}, ô ${ws.getCell(row, col).address}: "${text(row, col)}" phải là ${what}.`); };
      const where = text(row, cols.section), at = text(row, cols.branch), title = `${titleEn} ${titleVi}`;
      const branch = !at ? (/quản lý nhóm|trưởng nhóm|tổ trưởng|group leader/i.test(title) ? "group" : "main") : /nhóm/i.test(at) ? "group" : /trái/i.test(at) ? "left" : /phải/i.test(at) ? "right" : /chính|giữa/i.test(at) ? "main" : wrong(cols.branch!, Object.values(BRANCH).join(", "));
      const section = branch === "group" ? "site" : !where ? (/^(director|giám đốc)/i.test(titleEn || titleVi) ? "office" : "site") : /văn phòng/i.test(where) ? "office" : /công trường/i.test(where) ? "site" : wrong(cols.section!, "Văn phòng hoặc Công trường");
      const typed = text(row, cols.workers);
      if (branch === "group" && typed && !/^\d{1,4}$/.test(typed)) wrong(cols.workers!, "số nguyên");
      if (branch === "group" && (groups += 1) > ORG_MAX_GROUPS) { notes.push(`Chỉ lấy ${ORG_MAX_GROUPS} quản lý nhóm đầu.`); continue; }
      const image = images.find((item) => item.row === row);
      // Số điện thoại gõ dạng số thì Excel bỏ mất số 0 đầu
      const phone = text(row, cols.phone);
      people.push({ section, branch, titleEn, titleVi, name, phone: /^[35789]\d{8}$/.test(phone) ? `0${phone}` : phone, email: text(row, cols.email), workerCount: branch === "group" ? Number(typed || 0) : null, image: image ? photos[Number(image.token)]! : null });
    }
    if (!people.length) throw new Error("File chưa có dòng nào được điền.");
    return { header, people, notes: [...new Set(notes)] };
  }
  throw new Error('Không thấy bảng có các cột "Họ và tên", "Chức vụ". Bấm Tải file Excel để lấy đúng mẫu.');
}

/** Thay danh sách người bằng danh sách trong file. Người trùng tên giữ ảnh, hồ sơ đã gắn; dòng chưa có tên thì ghép theo chức vụ. photos: ảnh mới theo thứ tự dòng. */
export function applyOrgChartFile(chart: OrgChart, file: OrgFile, photos: readonly (string | null)[], newId: () => string): OrgChart {
  const left = [...chart.people];
  const take = (test: (person: OrgPerson) => boolean) => { const at = left.findIndex(test); return at < 0 ? undefined : left.splice(at, 1)[0]; };
  const olds = file.people.map((row) => (row.name ? take((person) => same(person.name) === same(row.name)) : undefined));
  const people = file.people.map((item, index): OrgPerson => {
    const { section, branch, titleEn, titleVi, name, phone, email, workerCount } = item, row = { section, branch, titleEn, titleVi, name, phone, email, workerCount };
    const named = olds[index], slot = named ?? take((person) => !person.name.trim() && person.section === row.section && person.branch === row.branch && same(person.titleEn) === same(row.titleEn));
    const base = slot ?? blankPerson(newId(), row.section, row.branch);
    return { ...base, ...row, photo: photos[index] ?? named?.photo ?? null };
  });
  return { header: { ...chart.header, ...file.header }, people: renumberGroups(people) };
}
