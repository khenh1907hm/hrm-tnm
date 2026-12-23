"use client";
import { useState } from "react";
import { FileUp, X } from "lucide-react";
import { diffShared, readShared, sharedFileName, sharedForMonth, writeShared, type SharedDiff, type SharedFile, type SharedSection } from "../../../modules/projects/sharedWorkbook";
import type { Notify } from "../Toast";
import * as folder from "./folderAccess";
import type { MonthlyState } from "./useMonthlyReport";

type Side = "excel" | "web";
export type SharedCompare = { month: string; file: SharedFile; rolled: boolean; diffs: SharedDiff[] };
const CHANGED: Record<SharedDiff["changed"], string> = { excel: "Vừa sửa trong Excel", web: "Vừa sửa trên web", both: "Hai bên khác nhau, chọn một bên" };

/**
 * File Excel dữ liệu dùng chung của folder đã liên kết: chưa có thì tạo từ dữ liệu trên web; có rồi thì so với web.
 * Trả null khi không còn gì để chọn.
 */
export async function openShared(handle: folder.FolderHandle, m: MonthlyState, setNotice: Notify): Promise<SharedCompare | null> {
  if (!(await folder.allow(handle, "readwrite"))) throw new Error("Chưa cho phép đọc, ghi folder.");
  const name = sharedFileName(m.project!.code);
  const web = m.sharedNow();
  const bytes = await folder.readOwnFile(handle, name);
  if (!bytes) {
    await folder.writeOwnFile(handle, name, await writeShared(null, m.month, web));
    setNotice(`Đã tạo "${name}" trong folder. Tháng nào thay đổi thì sửa trong file đó, lưu, rồi bấm lại "Cập nhật từ Excel".`, "success");
    return null;
  }
  const { file, rolled } = sharedForMonth(await readShared(bytes), m.month);
  const diffs = diffShared(web, file);
  if (diffs.length) return { month: m.month, file, rolled, diffs };
  if (rolled) await folder.writeOwnFile(handle, name, await writeShared(bytes, m.month, web));
  setNotice("File Excel và web đang giống nhau.", "success");
  return null;
}

/** Bảng chỗ khác nhau giữa Excel và web, mỗi phần chọn lấy bên nào rồi cập nhật cả hai. */
export function SharedPanel(props: { compare: SharedCompare; handle: folder.FolderHandle; m: MonthlyState; busy: boolean; run: (label: string, work: () => Promise<void>) => Promise<void>; setNotice: Notify; onClose: () => void }) {
  const { compare, m } = props;
  const [side, setSide] = useState<Partial<Record<SharedSection, Side>>>(() => Object.fromEntries(compare.diffs.map((item) => [item.section, item.changed === "web" ? "web" : "excel"])));
  const apply = () => props.run("Đang cập nhật…", async () => {
    const chosen = (want: Side) => compare.diffs.filter((item) => side[item.section] === want).map((item) => item.section);
    const name = sharedFileName(m.project!.code);
    const before = m.sharedNow();
    const fromExcel = chosen("excel");
    const now = fromExcel.length ? await m.takeShared(compare.file.data, fromExcel) : before;
    props.onClose();
    // Phần giữ theo web được ghi lại vào Excel; phần lấy từ Excel giữ nguyên trong file
    await folder.writeOwnFile(props.handle, name, await writeShared(await folder.readOwnFile(props.handle, name), compare.month, now, compare.rolled ? undefined : chosen("web")));
    props.setNotice(fromExcel.length ? "Đã cập nhật báo cáo từ file Excel và lưu." : "Đã ghi dữ liệu trên web vào file Excel.", "success");
  });
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>Chỗ khác nhau giữa Excel và web</h2><button type="button" className="button" aria-label="Đóng" disabled={props.busy} onClick={props.onClose}><X size={15} aria-hidden="true" /></button></div>
      <div className="mr-body">
        {compare.diffs.map((item) => (
          <fieldset key={item.section} className="mf-diff">
            <legend>{item.label} <span className={`pill${item.changed === "both" ? " warn" : ""}`}>{CHANGED[item.changed]}</span></legend>
            <div className="table-scroll"><table className="pj-table">
              <thead><tr><th>Mục</th>{(["excel", "web"] as const).map((value) => <th key={value}><label><input type="radio" name={`mf-${item.section}`} checked={side[item.section] === value} onChange={() => setSide({ ...side, [item.section]: value })} /> {value === "excel" ? "Lấy theo Excel" : "Giữ theo web"}</label></th>)}</tr></thead>
              <tbody>{item.lines.map((line) => <tr key={line.what}><td>{line.what}</td><td className={side[item.section] === "excel" ? "is-picked" : ""}>{line.excel || "(không có)"}</td><td className={side[item.section] === "web" ? "is-picked" : ""}>{line.web || "(không có)"}</td></tr>)}</tbody>
            </table></div>
          </fieldset>
        ))}
        <div className="button-row"><button type="button" className="button primary" disabled={props.busy} onClick={() => void apply()}><FileUp size={15} aria-hidden="true" /> Cập nhật</button></div>
      </div>
    </section>
  );
}
