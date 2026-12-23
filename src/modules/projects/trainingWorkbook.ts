import ExcelJS from "exceljs";
import { subjectOf, type Training } from "./monthlyReport";

/**
 * Báo cáo huấn luyện BC-04-F07: điền vào chính file mẫu của nhà thầu chính (public/templates/bao-cao-thang/BC-04-F07.xlsx).
 * Sheet "Training report": thông tin chung, nội dung, 3 đề mục kèm ảnh và chú giải, danh sách người được huấn luyện (ký tên).
 * Sheet "Attendance list": danh sách tham dự. Không có buổi huấn luyện (training = null) thì trả file mẫu trống.
 */
export const TRAINING_TEMPLATE = "/templates/bao-cao-thang/BC-04-F07.xlsx";
export type TrainingPhoto = { buffer: ArrayBuffer; width: number; height: number };

/** Khung ảnh của mẫu: ô đầu ảnh (dòng, cột 1-based), số dòng, ô chú giải. */
export const FRAMES = [
  { row: 24, col: 2, rows: 12, note: "B36" }, { row: 24, col: 27, rows: 12, note: "AA36" },
  { row: 43, col: 2, rows: 12, note: "B55" }, { row: 43, col: 27, rows: 12, note: "AA55" },
  { row: 61, col: 2, rows: 14, note: "B75" }, { row: 61, col: 27, rows: 14, note: "AA75" },
  { row: 79, col: 2, rows: 14, note: "B93" }, { row: 79, col: 27, rows: 14, note: "AA93" },
] as const;
const SUBJECT_CELL = ["A21", "A40", "A58"] as const;
const FRAME_COLS = 22;
const ROW_PX = 15; // 11,25 pt
export const FIRST_PERSON = 112;
const TEMPLATE_PEOPLE = 25;
const LIST_TITLE = 105; // dòng "DANH SÁCH NGƯỜI ĐƯỢC HUẤN LUYỆN"
const PERSON_COLS = ["A", "D", "S", "Z", "AN"] as const;
const PERSON_END = ["C", "R", "Y", "AM", "AV"] as const;
const dmy = (iso: string) => (/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso.split("-").reverse().join("/") : iso);
const colPx = (width: number) => Math.floor(width * 7 + 5);

export async function buildTrainingWorkbook(template: ArrayBuffer, input: { project: { code: string; name: string }; training: Training | null; photos: ReadonlyMap<string, TrainingPhoto> }): Promise<Uint8Array> {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(template);
  const ws = wb.getWorksheet("Training report");
  const list = wb.getWorksheet("Attendance list");
  if (!ws || !list) throw new Error("File mẫu BC-04-F07 thiếu sheet Training report hoặc Attendance list.");
  // Ký tự trang trí của mẫu nằm lấp ló cạnh khung ảnh
  for (let row = 20; row < 97; row += 1) if (ws.getCell(row, 1).value === "○") ws.getCell(row, 1).value = null;

  const project = [input.project.code, input.project.name].filter(Boolean).join(" - ");
  if (project) ws.getCell("N4").value = project.toUpperCase();
  const { training } = input;
  if (!training) {
    ws.getCell("M107").value = null;
    ws.getCell("AN107").value = null;
    return new Uint8Array(await wb.xlsx.writeBuffer());
  }

  ws.getCell("C9").value = `Presenter/Người hướng dẫn: ${training.presenter || "…"}`;
  ws.getCell("C11").value = `Time/Thời gian tổ chức: From/Từ ${training.timeFrom || "……"} To/Đến ${training.timeTo || "……"}   Date/Ngày: ${dmy(training.date)}`;
  const agenda = training.agenda.trim() || training.topic;
  const agendaCell = ws.getCell("C17");
  agendaCell.value = agenda;
  agendaCell.alignment = { ...agendaCell.alignment, wrapText: true, vertical: "top" };
  const agendaLines = agenda.split(/\r?\n/).reduce((sum, line) => sum + Math.max(1, Math.ceil(line.length / 95)), 0);
  ws.getRow(17).height = Math.max(12.75, agendaLines * 14.5 + 4);

  // Ảnh theo khung; dòng của đề mục không dùng thì ẩn (mẫu ẩn sẵn đề mục 3)
  const count = training.photos.length;
  const showRows = (from: number, to: number, show: boolean) => { for (let row = from; row <= to; row += 1) ws.getRow(row).hidden = !show; };
  const subjectUsed = (index: number) => Boolean(training.subjects[index]?.trim());
  showRows(40, 57, count > 2 || subjectUsed(1));
  showRows(58, 78, count > 4 || subjectUsed(2));
  showRows(79, 95, count > 6);
  SUBJECT_CELL.forEach((address, index) => { ws.getCell(address).value = `${index + 1}. ${training.subjects[index]?.trim() || (index === 0 ? training.topic : `Subject ${index + 1}/Đề mục ${index + 1}`)}`; });
  FRAMES.forEach((frame, index) => {
    const path = training.photos[index];
    const photo = path ? input.photos.get(path) : undefined;
    ws.getCell(frame.row, frame.col).value = path && !photo ? "(Không tải được ảnh)" : null;
    ws.getCell(frame.note).value = path ? training.captions[path]?.trim() || training.subjects[subjectOf(index)]?.trim() || training.topic : null;
    // Chú giải gộp 3 dòng; dài hơn thì xuống dòng và nới dòng đầu (hai khung cùng hàng dùng chung chiều cao)
    const note = ws.getCell(frame.note);
    note.alignment = { ...note.alignment, wrapText: true };
    const noteRow = ws.getRow(Number(note.row));
    noteRow.height = Math.max(noteRow.height ?? 0, Math.ceil(String(note.value ?? "").length / 34) * 13.5 - 18);
    if (!photo) return;
    const widths = Array.from({ length: FRAME_COLS }, (_, offset) => colPx(ws.getColumn(frame.col + offset).width ?? 1.9));
    const boxW = widths.reduce((sum, width) => sum + width, 0);
    const boxH = frame.rows * ROW_PX;
    const scale = Math.min((boxW - 6) / photo.width, (boxH - 6) / photo.height);
    const width = Math.round(photo.width * scale), height = Math.round(photo.height * scale);
    let left = (boxW - width) / 2;
    let offset = 0;
    while (offset < FRAME_COLS - 1 && left >= widths[offset]!) { left -= widths[offset]!; offset += 1; }
    const id = wb.addImage({ buffer: photo.buffer as ExcelJS.Buffer, extension: "jpeg" });
    ws.addImage(id, { tl: { col: frame.col - 1 + offset + left / widths[offset]!, row: frame.row - 1 + (boxH - height) / 2 / ROW_PX } as ExcelJS.Anchor, ext: { width, height }, editAs: "oneCell" });
  });

  // Danh sách người được huấn luyện: mỗi người 2 dòng; quá 25 người thì nối thêm khung cùng kiểu
  ws.getCell("M107").value = training.topic;
  ws.getCell("AN107").value = dmy(training.date);
  const total = Math.max(TEMPLATE_PEOPLE, training.people.length);
  for (let index = TEMPLATE_PEOPLE; index < total; index += 1) {
    const row = FIRST_PERSON + index * 2;
    for (const line of [0, 1]) {
      ws.getRow(row + line).height = ws.getRow(FIRST_PERSON + line).height ?? 13.2;
      for (let col = 1; col <= 48; col += 1) ws.getCell(row + line, col).style = { ...ws.getCell(FIRST_PERSON + line, col).style };
    }
    PERSON_COLS.forEach((start, part) => ws.mergeCells(`${start}${row}:${PERSON_END[part]}${row + 1}`));
    ws.getCell(`A${row}`).value = index + 1;
  }
  training.people.forEach((person, index) => {
    const row = FIRST_PERSON + index * 2;
    ws.getCell(`D${row}`).value = person.name;
    ws.getCell(`S${row}`).value = dmy(person.dob);
    ws.getCell(`Z${row}`).value = person.contractor || "THIÊN NHẬT MINH";
    list.getCell(4 + index, 1).value = index + 1;
    list.getCell(4 + index, 2).value = person.code;
    list.getCell(4 + index, 3).value = person.name;
    list.getCell(4 + index, 4).value = person.contractor || "TNM";
    list.getCell(4 + index, 5).value = "O";
  });
  // Kết quả thống kê ghi sẵn để bản xem trước (không tính lại công thức) không hiện #DIV/0!; Excel tự tính lại khi mở
  const joined = training.people.length;
  if (joined) for (const [address, result] of [["I16", joined], ["J16", 1], ["I17", 0], ["J17", 0], ["J18", 0], ["I19", 0], ["J19", 0], ["I22", 0]] as const) {
    const { formula } = list.getCell(address);
    if (formula) list.getCell(address).value = { formula, result };
  }
  // Danh sách ký tên sang trang riêng, không cắt đôi dòng của một người
  ws.getRow(LIST_TITLE - 1).addPageBreak();
  for (let index = 30; index < total; index += 34) ws.getRow(FIRST_PERSON + index * 2 - 1).addPageBreak();
  for (const sheet of [ws, list]) Object.assign(sheet.pageSetup, { fitToPage: true, fitToWidth: 1, fitToHeight: 0 });
  ws.pageSetup.printArea = `A1:AW${Math.max(163, FIRST_PERSON + total * 2 + 1)}`;
  return new Uint8Array(await wb.xlsx.writeBuffer());
}
