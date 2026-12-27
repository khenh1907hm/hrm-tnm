"use client";
/** Nút Nhập Excel, Tải file Excel ở đầu từng mục của Báo cáo họp tháng. Dữ liệu đọc được đưa lên màn hình để xem lại, bấm Lưu mới ghi. */
import { useState } from "react";
import { Download, FileUp } from "lucide-react";
import { mapPhotos, same, sameProject, type SetInspection } from "../../../modules/projects/folderSet";
import type { ExcelPart } from "../../../modules/projects/partExcel";
import type { ImportedPhoto } from "../../../modules/projects/toolCheck";
import { chooseDialog, confirmDialog } from "../dialogs";
import { monthLabel, type MonthlyState } from "./useMonthlyReport";

const MAX_SIZE = 60 * 1024 * 1024;
const LABEL: Record<ExcelPart, string> = {
  profile: "Thông tin bìa, dự án", staff: "Nhân sự", requirements: "Đáp ứng yêu cầu", visit: "BGĐ đi check", battery: "Thiết bị pin", plan: "Kế hoạch tháng sau", progress: "Tiến độ", equipment: "Xe nâng, giàn giáo", toolGroups: "Thiết bị mới, cũ",
};
const dmy = (iso: string) => iso.split("-").reverse().join("/");
const mime = (extension: string) => { const value = extension.toLowerCase(); return `image/${value === "jpg" ? "jpeg" : value}`; };

/** Gom ảnh trong file, chỉ tải lên kho khi người dùng đã đồng ý lấy file. */
function photoBox() {
  const images = new Map<string, ImportedPhoto>();
  const token = async (photo: ImportedPhoto) => {
    const hash = [...new Uint8Array(await crypto.subtle.digest("SHA-256", photo.buffer))].map((value) => value.toString(16).padStart(2, "0")).join("");
    images.set(`new:${hash}`, photo);
    return `new:${hash}`;
  };
  const send = async <T,>(m: MonthlyState, value: T): Promise<T> => {
    const wanted = new Set<string>(), paths = new Map<string, string>();
    mapPhotos(value, (item) => { if (item.startsWith("new:")) wanted.add(item); return item; });
    for (const item of wanted) {
      const photo = images.get(item)!;
      const [path] = await m.upload([new File([photo.buffer], `anh.${photo.extension}`, { type: mime(photo.extension) })]);
      if (!path) throw new Error("Có ảnh trong file chưa tải lên được nên web chưa lấy gì. Thử lại, hoặc đổi ảnh sang JPG, PNG.");
      paths.set(item, path);
    }
    return mapPhotos(value, (item) => paths.get(item) ?? item);
  };
  return { images, token, send };
}

function ExcelButtons(props: { m: MonthlyState; label: string; read: (file: File) => Promise<void>; onDownload: () => void; download?: string }) {
  const { m } = props;
  const [reading, setReading] = useState(false);
  const busy = reading || Boolean(m.busy);
  const pick = async (file: File) => {
    setReading(true);
    try {
      if (/\.xls$/i.test(file.name)) throw new Error("File .xls đời cũ web không đọc được. Mở bằng Excel, chọn Save As dạng .xlsx rồi nhập lại.");
      if (file.size > MAX_SIZE) throw new Error("File lớn hơn 60 MB. Nén ảnh trong Excel (Compress Pictures) rồi nhập lại.");
      await props.read(file);
    } catch (error) { m.setNotice(`${file.name}: ${error instanceof Error && error.message ? error.message : "không đọc được file."}`, "error"); } finally { setReading(false); }
  };
  return (
    <div className="mr-excel">
      <button type="button" className="button" disabled={busy} title="File Excel đúng mẫu, kèm dữ liệu đang có. Sửa xong thì nhập lại." onClick={props.onDownload}><Download size={15} aria-hidden="true" /> {props.download ?? "Tải file Excel"}</button>
      {m.canEdit && <label className="button mp-file" aria-disabled={busy}><FileUp size={15} aria-hidden="true" /> {reading ? "Đang đọc…" : "Nhập Excel"}
        <input type="file" accept=".xlsx,.xlsm,.xls" aria-label={`Nhập Excel: ${props.label}`} disabled={busy} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; if (file) void pick(file); }} />
      </label>}
    </div>
  );
}

export function PartExcel({ m, part }: { m: MonthlyState; part: ExcelPart }) {
  const read = async (file: File) => {
    const { readPartFile } = await import("../../../modules/projects/partExcel");
    const photos = photoBox();
    const found = await readPartFile(part, await file.arrayBuffer(), m.month, photos.token, (sheets, best) => chooseDialog(`${file.name} có ${sheets.length} sheet cùng loại bảng. Lấy sheet nào cho tháng ${monthLabel(m.month)}?`, sheets, best));
    const other = found.month && found.month !== m.month ? `File này là của báo cáo tháng ${monthLabel(found.month)}, bạn đang mở tháng ${monthLabel(m.month)}. ` : "";
    const how = part === "profile" || part === "toolGroups" ? "Sửa theo file?" : "Thay phần đang có trên web bằng dữ liệu trong file?";
    if (!await confirmDialog(`${other}${file.name} có ${found.summary}. ${found.notes.length ? `Lưu ý: ${found.notes.join(" ")} ` : ""}${how}`)) return;
    await m.takePart(await photos.send(m, found.data));
    m.setNotice(`Đã lấy ${found.summary} từ file. Xem lại rồi bấm Lưu.`, "success");
  };
  return <ExcelButtons m={m} label={LABEL[part]} read={read} onDownload={() => void m.exportPart(part, LABEL[part])} />;
}

/** Huấn luyện: mỗi file Báo cáo huấn luyện BC-04-F07 là một buổi. Trùng ngày và chủ đề thì cập nhật buổi đó. */
export function TrainingExcel({ m }: { m: MonthlyState }) {
  const read = async (file: File) => {
    const { readTrainingFile } = await import("../../../modules/projects/folderSetFiles");
    const photos = photoBox();
    const { training, notes } = await readTrainingFile(await file.arrayBuffer(), photos.token);
    if (!training.topic.trim() && !training.agenda.trim() && !training.people.length && !training.photos.some(Boolean)) throw new Error("file huấn luyện chưa được điền.");
    const old = m.report?.trainings.find((item) => item.date === training.date && same(item.topic) === same(training.topic));
    const other = !training.date ? "File chưa ghi ngày huấn luyện. " : training.date.slice(0, 7) !== m.month ? `File ghi ngày ${dmy(training.date)}, bạn đang mở tháng ${monthLabel(m.month)}. ` : "";
    if (!await confirmDialog(`${other}${training.topic || "Buổi huấn luyện"}: ${training.people.length} người, ${training.photos.filter(Boolean).length} ảnh. ${notes.length ? `Lưu ý: ${notes.join(" ")} ` : ""}${old ? "Web đã có buổi này. Cập nhật theo file?" : "Thêm buổi này vào báo cáo?"}`)) return;
    // File không có ảnh thì giữ ảnh và chú giải đang có của buổi đó
    const next = !training.photos.some(Boolean) && old ? { ...training, photos: old.photos, captions: old.photos.map((path) => old.captions[path] ?? "") } : training;
    m.takeTraining(old?.id, await photos.send(m, next));
    m.setNotice("Đã lấy buổi huấn luyện từ file. Xem lại rồi bấm Lưu.", "success");
  };
  return <ExcelButtons m={m} label="Huấn luyện BC-04-F07" read={read} download="Tải mẫu BC-04-F07" onDownload={() => void m.exportTraining(null)} />;
}

/** Báo cáo công trình (QHSE PHOTO REPORT): phiếu lưu riêng nên nhập là lưu luôn. */
export function SiteExcel({ m }: { m: MonthlyState }) {
  if (!m.ready) return null;
  const read = async (file: File) => {
    const { readInspectionFile } = await import("../../../modules/projects/folderSetFiles");
    const photos = photoBox();
    const { inspection, project, notes } = await readInspectionFile(await file.arrayBuffer(), photos.token);
    if (!inspection.items.length) throw new Error("phiếu trong file chưa có lỗi nào.");
    if (!inspection.date) throw new Error("phiếu chưa ghi ngày kiểm tra (Check date).");
    if (inspection.date.slice(0, 7) !== m.month) throw new Error(`phiếu ghi ngày ${dmy(inspection.date)}. Chọn tháng ${monthLabel(inspection.date.slice(0, 7))} ở trên rồi nhập lại, hoặc sửa ngày trong file.`);
    const blocked = await m.inspectionBlock();
    if (blocked) throw new Error(blocked);
    const old = m.ready!.inspections[0], foreign = project && !sameProject(project, m.project!) ? `File ghi dự án ${project}. ` : "";
    if (!await confirmDialog(`${foreign}Phiếu ngày ${dmy(inspection.date)} có ${inspection.items.length} lỗi. ${notes.length ? `Lưu ý: ${notes.join(" ")} ` : ""}${old?.items.length ? `Thay phiếu đang có trên web (${old.items.length} lỗi) bằng phiếu này và lưu luôn?` : "Đưa lên web và lưu luôn?"}`)) return;
    // Lỗi cùng thứ tự, cùng nội dung mà file thiếu ảnh thì giữ ảnh trên web
    const wanted: SetInspection = { ...inspection, items: inspection.items.map((item, index) => { const own = old?.items[index]; return own && same(own.problem) === same(item.problem) ? { ...item, photos: { before: item.photos.before || own.beforePhoto || "", after: item.photos.after || own.afterPhoto || "" } } : item; }) };
    await m.takeSet({ data: {}, sections: [], checks: [], trainings: [], inspection: wanted, images: photos.images });
    m.setNotice(`Đã lưu báo cáo công trình ngày ${dmy(inspection.date)} (${inspection.items.length} lỗi) từ file.`, "success");
  };
  return <div className="mr-site-excel"><ExcelButtons m={m} label="Báo cáo công trình" read={read} download="Tải mẫu Excel trống" onDownload={() => void m.exportBlankInspection()} /></div>;
}
