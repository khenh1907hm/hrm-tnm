"use client";
import { Fragment, useEffect, useRef, useState } from "react";
import { itemSpans, photoRows, printedPhotoGroups, reportHeading, type MaintenanceProject, type MaintenanceReport, type ReportHeading } from "../../../modules/maintenance/types";

/**
 * Xem trước bản Word ngay trên điện thoại: cùng bố cục với file xuất (trang A4, bảng tóm tắt, trang ảnh 2 cột).
 * Trang rộng cố định như giấy A4 rồi thu nhỏ vừa khung (zoom) để chữ xuống dòng giống bản in.
 */
const PAGE_PX = 794;

function Lines({ text }: { text: string }) {
  return <>{text.split(/\r?\n/).map((line, index) => <div key={index}>{line || " "}</div>)}</>;
}

function Heading({ h, title }: { h: ReportHeading; title: string }) {
  return (
    <div className="mp-heading">
      <div className="mp-company"><b>{h.left || "(Khách hàng)"}</b><b>{h.right || "(Dự án)"}</b></div>
      <h3>{title}</h3>
      <h3>{h.timeLine}</h3>
      <p className="mp-right">{h.numberLine}</p>
      <p className="mp-right">{h.dateLine}</p>
    </div>
  );
}

export function MaintenancePreview(props: { report: Pick<MaintenanceReport, "inspectionNo" | "reportDate" | "checklist" | "photoGroups">; project: MaintenanceProject | null; urls: Record<string, string> }) {
  const { report, project, urls } = props;
  const h = reportHeading(report, project);
  const photoGroups = printedPhotoGroups(report.photoGroups);
  const box = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState(1);
  useEffect(() => {
    const element = box.current;
    if (!element) return;
    const fit = () => setZoom(Math.min(1.25, Math.max(0.3, (element.clientWidth - 2) / PAGE_PX)));
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  return (
    <div className="mp-box" ref={box}>
      <div className="mp-zoom" style={{ zoom }}>
        <article className="mp-page" aria-label="Trang tóm tắt">
          <Heading h={h} title="SUMMARY OF RESULT OF M&E INSPECTION AND MAINTENANCE WORK" />
          <table className="mp-summary">
            <colgroup><col style={{ width: "17.9%" }} /><col style={{ width: "22.9%" }} /><col style={{ width: "8.3%" }} /><col style={{ width: "24.6%" }} /><col style={{ width: "13.8%" }} /><col style={{ width: "12.5%" }} /></colgroup>
            <thead><tr><th>Item</th><th>Specific Works to be Executed</th><th>Check</th><th>Result of Maintenance Inspection</th><th>Proposal</th><th>Remark</th></tr></thead>
            <tbody>
              {report.checklist.parts.map((part) => (
                <Fragment key={part.id}>
                  <tr className="mp-part"><td colSpan={6}>{part.title}</td></tr>
                  {part.groups.map((g) => {
                    const spans = itemSpans(g.rows);
                    return (
                      <Fragment key={g.id}>
                        <tr className="mp-group"><td colSpan={6}>{g.title}</td></tr>
                        {g.rows.map((r, index) => (
                          <tr key={r.id}>
                            {spans[index]! > 0 && <td rowSpan={spans[index]}><Lines text={r.item} /></td>}
                            <td><Lines text={r.work} /></td>
                            <td className="mp-check">{r.checked ? "✓" : ""}</td>
                            <td><Lines text={r.result} /></td>
                            <td><Lines text={r.proposal} /></td>
                            <td><Lines text={r.remark} /></td>
                          </tr>
                        ))}
                      </Fragment>
                    );
                  })}
                </Fragment>
              ))}
            </tbody>
          </table>
        </article>
        {photoGroups.length > 0 && (
          <article className="mp-page" aria-label="Trang ảnh">
            <Heading h={h} title="PHOTO REPORT OF M&E INSPECTION AND MAINTENANCE WORK" />
            <table className="mp-photos">
              <colgroup><col style={{ width: "9.7%" }} /><col style={{ width: "26.2%" }} /><col style={{ width: "32.2%" }} /><col style={{ width: "31.9%" }} /></colgroup>
              <thead><tr><th>Item</th><th>Description</th><th>Photo 1</th><th>Photo 2</th></tr></thead>
              <tbody>
                {photoGroups.map((g, index) => {
                  const pairs = photoRows(g.photos);
                  const lines = pairs.length ? pairs : [[null, null] as const];
                  return lines.map(([a, b], lineIndex) => (
                    <tr key={`${g.id}-${lineIndex}`}>
                      {lineIndex === 0 && <td rowSpan={lines.length} className="mp-no">{index + 1}</td>}
                      {lineIndex === 0 && <td rowSpan={lines.length} className="mp-desc"><Lines text={g.description} /></td>}
                      {[a, b].map((photo, side) => (
                        <td key={side} className="mp-photo">
                          {photo && (urls[photo.path]
                            // eslint-disable-next-line @next/next/no-img-element
                            ? <img src={urls[photo.path]} alt={`Ảnh ${index + 1}`} loading="lazy" decoding="async" />
                            : <span className="mp-loading">{urls[photo.path] === "" ? "Ảnh đã mất trên máy chủ, hãy chụp lại" : "Đang tải ảnh…"}</span>)}
                        </td>
                      ))}
                    </tr>
                  ));
                })}
              </tbody>
            </table>
          </article>
        )}
      </div>
    </div>
  );
}
