"use client";
import { useEffect, useState } from "react";
import type { SheetView } from "../../../modules/procurement-forms/coverSheets";
import { coverFiles, type StoredCover } from "./coverFiles";

type Tabs = { cover: SheetView | null; detail: SheetView | null };
const TABS = [["cover", "Cover"], ["detail", "Detail"]] as const;
const line = "1px solid #94a3b8";

/** Xem Cover và Detail của cover đang dùng thành 2 tab, như trong file Excel. */
export function CoverSheets({ cover }: { cover: StoredCover }) {
  const [tabs, setTabs] = useState<Tabs | null>(null);
  const [tab, setTab] = useState<keyof Tabs | null>("cover");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void Promise.all([coverFiles.download(cover), import("../../../modules/procurement-forms/coverSheets")]).then(([bytes, { coverTabs }]) => coverTabs(bytes))
      .then((value) => { if (active) setTabs(value); }, () => { if (active) setFailed(true); });
    return () => { active = false; };
  }, [cover]);
  const sheet = tab && tabs?.[tab];
  return (
    <div className="cv-sheets">
      <div className="pj-tabs" role="tablist" aria-label="Các tờ của cover file">
        {TABS.map(([key, label]) => <button key={key} type="button" role="tab" aria-selected={tab === key} onClick={() => setTab(tab === key ? null : key)} title={tab === key ? "Bấm lần nữa để thu gọn" : undefined}>{label}</button>)}
      </div>
      {tab && (failed ? <p className="warn-text">Chưa xem được file này, bấm tên file ở trên để tải về.</p>
        : !tabs ? <p className="muted" role="status">Đang mở {tab === "cover" ? "Cover" : "Detail"}…</p>
          : !sheet ? <p className="warn-text">File này không có tờ {tab === "cover" ? "Cover (báo giá)" : "Detail (BoQ)"}. Thả lại file có đủ Cover và Detail.</p>
            : <div className="cv-paper" role="tabpanel" tabIndex={0} aria-label={`Tờ ${sheet.name}`}>
              <table style={{ width: sheet.widths.reduce((sum, width) => sum + width, 0) }}>
                <colgroup>{sheet.widths.map((width, index) => <col key={index} style={{ width }} />)}</colgroup>
                <tbody>{sheet.rows.map((row, index) => <tr key={index}>{row.map((cell, place) => (
                  <td key={place} className={cell.flow} colSpan={cell.colSpan} rowSpan={cell.rowSpan} style={{
                    textAlign: cell.align, fontWeight: cell.bold ? 700 : undefined, fontStyle: cell.italic ? "italic" : undefined, color: cell.color || undefined, background: cell.fill || undefined,
                    borderTop: cell.borders[0] === "1" ? line : undefined, borderRight: cell.borders[1] === "1" ? line : undefined, borderBottom: cell.borders[2] === "1" ? line : undefined, borderLeft: cell.borders[3] === "1" ? line : undefined,
                  }}>{cell.text}</td>
                ))}</tr>)}</tbody>
              </table>
            </div>)}
    </div>
  );
}
