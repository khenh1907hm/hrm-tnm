import JSZip from "jszip";
import { describe, expect, it } from "vitest";
import { buildMonthlyDeck, type DeckInput } from "./monthlyDeck";
import { emptyProfile, emptyReport } from "./monthlyReport";
import { REPORT_TEMPLATES, reportTemplate } from "./reportTemplates";

const project = { code: "P1", name: "Murata", customerName: "TVE", pmName: "A", start: "10/2026", end: "3/2027" };
let n = 0;
const input = (template: DeckInput["template"]): DeckInput => ({
  template, project, profile: emptyProfile(project), report: emptyReport("2026-12", () => `id${++n}`), manpower: null, orgChart: null,
  toolChecks: [], inspections: [], images: new Map(), logos: { left: null, right: null }, today: "2026-12-25",
});
const slides = async (template: DeckInput["template"]) => {
  const zip = await JSZip.loadAsync(await buildMonthlyDeck(input(template)));
  const count = Object.keys(zip.files).filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name)).length;
  return Promise.all(Array.from({ length: count }, (_, index) => zip.file(`ppt/slides/slide${index + 1}.xml`)!.async("string")));
};

describe("mẫu báo cáo tháng", () => {
  it("chưa chọn hoặc mã lạ thì dùng Report Mega; mã mẫu không trùng", () => {
    expect([reportTemplate(undefined).name, reportTemplate("khong-co").name, reportTemplate("mega").name]).toEqual(["Report Mega", "Report Mega", "Report Mega"]);
    expect(new Set(REPORT_TEMPLATES.map((item) => item.id)).size).toBe(REPORT_TEMPLATES.length);
  });

  it("file chỉ có các phần của mẫu, đúng thứ tự của mẫu", async () => {
    const out = await slides({ id: "thu", layout: "mega", name: "Thử", description: "", blocks: ["cover", "battery", "overview"] });
    expect(out).toHaveLength(3);
    expect(out[1]).toContain("IV.5. THỐNG KÊ THIẾT BỊ DÙNG PIN");
    expect(out[2]).toContain("I. TỔNG QUAN DỰ ÁN");
  });
});
