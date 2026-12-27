import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";
import { blankPerson, defaultOrgChart } from "./orgChart";
import { applyOrgChartFile, buildOrgChartWorkbook, readOrgChartFile } from "./orgChartExcel";

let no = 0;
const id = () => `n${(no += 1)}`;
const buf = (bytes: Uint8Array) => bytes.slice().buffer as ArrayBuffer;
const chart = () => {
  const base = defaultOrgChart(id, { customerName: "QBB", name: "HVAC" }, "2026-12-01");
  const people = base.people.map((person) => (person.branch === "group" ? { ...person, name: "Lê B", workerCount: 5, employeeId: "e9", photo: "data:x" } : person));
  return { ...base, people: [...people, { ...blankPerson(id(), "site", "right", "Engineer", "Kỹ sư"), name: "Trần C", phone: "0901234567", email: "c@x.vn" }] };
};
async function edit(bytes: Uint8Array, change: (ws: ExcelJS.Worksheet) => void) { const wb = new ExcelJS.Workbook(); await wb.xlsx.load(buf(bytes)); change(wb.worksheets[0]!); return buf(new Uint8Array(await wb.xlsx.writeBuffer())); }

describe("Excel sơ đồ tổ chức", () => {
  it("tải ra rồi nhập lại y nguyên, giữ ảnh và hồ sơ đã gắn", async () => {
    const now = chart(), file = await readOrgChartFile(buf(await buildOrgChartWorkbook(now)));
    expect(applyOrgChartFile(now, file, file.people.map(() => null), id)).toEqual(now);
  });
  it("sửa, thêm, bớt người trong file; số điện thoại mất số 0; tự đoán vị trí khi để trống", async () => {
    const now = chart(), bytes = await buildOrgChartWorkbook(now);
    const file = await readOrgChartFile(await edit(bytes, (ws) => {
      ws.getCell("C6").value = new Date(Date.UTC(2027, 0, 5));
      ws.getRow(13).values = [null, null, "Group Leader #2", "Quản lý nhóm 2", "Phạm D", 912345678, null, 3];
    }));
    expect(file.header.signDate).toBe("2027-01-05");
    const next = applyOrgChartFile(now, file, file.people.map(() => null), id);
    expect(next.people.at(-1)).toMatchObject({ section: "site", branch: "group", name: "Phạm D", phone: "0912345678", workerCount: 3, employeeId: null, photo: null });
    expect(next.people.find((person) => person.name === "Lê B")).toMatchObject({ photo: "data:x", employeeId: "e9" });
    expect(next.people.some((person) => person.name === "Trần C")).toBe(false);
  });
  it("ô sai thì báo đúng địa chỉ, nhầm file thì báo thiếu cột", async () => {
    const bytes = await buildOrgChartWorkbook(chart());
    await expect(edit(bytes, (ws) => { ws.getCell("B10").value = "Trên"; }).then(readOrgChartFile)).rejects.toThrow("ô B10");
    await expect(edit(bytes, (ws) => { ws.getCell("E8").value = "x"; }).then(readOrgChartFile)).rejects.toThrow("Họ và tên");
  });
});
