import JSZip from "jszip";

/** Trên số tên vùng này thì coi là rác tích lũy qua nhiều lần chép sheet (file thật có tới 36.000 tên). */
const MAX_NAMES = 200;
const PRINT_NAME = /name="_xlnm\.(Print_Area|Print_Titles)"/;
const FORMULA = /<f(?=[\s>/])[^>]*?(?:\/>|>[\s\S]*?<\/f>)/g;
const CELL = /<c(?=\s)(?:[^>]*\/>|[^>]*>[\s\S]*?<\/c>)/g;

const unescape = (text: string) => text.replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'" })[name] ?? "&");
const attr = (tag: string, name: string) => new RegExp(`\\s${name}="([^"]*)"`).exec(tag)?.[1] ?? "";

/** Gỡ các sheet không cần khỏi file (công thức đã thành số nên không hỏng sheet còn lại); vùng in đánh số lại theo sheet mới. */
function keepSheets(zip: JSZip, workbook: string, rels: string, types: string, keep: ReadonlySet<string>) {
  const position = new Map<number, number>();
  let index = -1;
  const next = workbook
    .replace(/<sheet\s[^>]*?\/>/g, (tag) => {
      index += 1;
      if (keep.has(unescape(attr(tag, "name")))) { position.set(index, position.size); return tag; }
      const relation = (rels.match(/<Relationship\s[^>]*?\/>/g) ?? []).find((item) => attr(item, "Id") === attr(tag, "r:id"));
      const path = `xl/${attr(relation ?? "", "Target").replace(/^\/?xl\//, "")}`;
      if (relation) rels = rels.replace(relation, "");
      types = types.replace(new RegExp(`<Override\\s[^>]*?PartName="/${path.replace(/[.]/g, "\\.")}"[^>]*?/>`), "");
      zip.remove(path).remove(path.replace(/([^/]+)$/, "_rels/$1.rels"));
      return "";
    })
    .replace(/\s(?:activeTab|firstSheet)="\d+"/g, "")
    .replace(/<definedName\s[^>]*?localSheetId="(\d+)"[^>]*?(?:\/>|>[^<]*<\/definedName>)/g, (tag, sheet: string) => {
      const to = position.get(Number(sheet));
      return to === undefined ? "" : tag.replace(/localSheetId="\d+"/, `localSheetId="${to}"`);
    });
  if (!position.size) throw new Error("NO_SHEET");
  return { workbook: next, rels, types };
}

/**
 * Bỏ phần không in ra giấy nhưng làm máy chuyển PDF chạy vài phút: liên kết tới file Excel khác và tên vùng rác.
 * Công thức được thay bằng kết quả Excel đã lưu, nên số trên PDF đúng như lúc lưu file. Chỉ dùng cho bản gửi đi chuyển PDF,
 * tệp đính kèm gốc không đổi. File gọn sẵn, hoặc không đọc được, thì trả lại nguyên vẹn.
 * Có `keep` thì chỉ giữ các sheet đó (vd Cover và Detail, bỏ CFC và ngân sách nội bộ trong cùng file).
 */
export async function slimWorkbookForPdf(bytes: Uint8Array, keep?: readonly string[]): Promise<Uint8Array> {
  try {
    const zip = await JSZip.loadAsync(bytes);
    const workbook = await zip.file("xl/workbook.xml")?.async("string");
    const rels = await zip.file("xl/_rels/workbook.xml.rels")?.async("string");
    const types = await zip.file("[Content_Types].xml")?.async("string");
    if (!workbook || !rels || !types) return bytes;
    const names = workbook.match(/<definedName\s/g)?.length ?? 0;
    if (!keep && !workbook.includes("<externalReferences>") && names <= MAX_NAMES) return bytes;

    const sheets = await Promise.all(zip.file(/^xl\/worksheets\/[^/]+\.xml$/).map(async (file) => ({ name: file.name, xml: await file.async("string") })));
    // Có ô công thức chưa từng được tính thì phải giữ công thức, nếu không ô đó sẽ trống
    const calculated = sheets.every(({ xml }) => (xml.match(CELL) ?? []).every((cell) => !/<f[\s>/]/.test(cell) || /<v[\s>/]/.test(cell)));
    if (!calculated) return bytes;

    const used = new Set<string>();
    const collect = (xml: string) => { for (const [, formula = ""] of xml.matchAll(/<(?:\w+:)?(?:formula[12]?|f)(?:\s[^>]*)?>([^<]*)</g)) for (const token of formula.match(/[\p{L}_\\][\p{L}\p{N}_.\\]*/gu) ?? []) used.add(token); };
    for (const sheet of sheets) {
      const xml = sheet.xml.replace(FORMULA, "");
      collect(xml);
      zip.file(sheet.name, xml);
    }
    for (const chart of zip.file(/^xl\/charts\/[^/]+\.xml$/)) collect(await chart.async("string"));

    const kept = keep ? keepSheets(zip, workbook, rels, types, new Set(keep)) : { workbook, rels, types };
    zip.file("xl/workbook.xml", kept.workbook
      .replace(/<externalReferences>[\s\S]*?<\/externalReferences>/, "")
      .replace(/<definedName\s[^>]*?(?:\/>|>([^<]*)<\/definedName>)/g, (tag: string, target?: string) => {
        if (!target || /\[|#(REF|N\/A|NAME)/.test(target)) return "";
        return PRINT_NAME.test(tag) || used.has(/\sname="([^"]*)"/.exec(tag)?.[1] ?? "") ? tag : "";
      })
      .replace(/<definedNames>\s*<\/definedNames>/, ""));
    zip.file("xl/_rels/workbook.xml.rels", kept.rels.replace(/<Relationship\s[^>]*?(?:externalLink|calcChain)[^>]*?\/>/g, ""));
    zip.file("[Content_Types].xml", kept.types.replace(/<Override\s[^>]*?(?:externalLink|calcChain)[^>]*?\/>/g, ""));
    zip.remove("xl/externalLinks").remove("xl/calcChain.xml");
    return await zip.generateAsync({ type: "uint8array", compression: "DEFLATE" });
  } catch {
    return bytes;
  }
}
