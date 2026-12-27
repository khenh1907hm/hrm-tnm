"use client";
/** Phần dùng chung của các tab nhập Báo cáo họp tháng. */
import { useState } from "react";
import { ImagePlus, Plus, X } from "lucide-react";
import { MAX_PHOTOS } from "../../../modules/projects/monthlyReport";
import { monthLabel as label, type MonthlyState } from "./useMonthlyReport";

export const whole = (value: string) => { const n = Math.floor(Number(value)); return Number.isFinite(n) && n > 0 ? Math.min(n, 9999) : 0; };

/** Ảnh của một mục: xem nhỏ, thêm (tối đa MAX_PHOTOS), xóa. caption: ô ghi chú riêng dưới từng ảnh, xếp 2 cột. */
export function Photos(props: { paths: readonly string[]; urls: Record<string, string>; canEdit: boolean; max?: number; upload: (files: File[], max?: number) => Promise<string[]>; /** Nhận cả bản vẽ PDF, mỗi trang một ảnh. */ pdf?: boolean; onChange: (paths: string[]) => void; label: string; /** Ảnh lớn, 2 cột. */ large?: boolean; caption?: (path: string, index: number) => React.ReactNode }) {
  const max = props.max ?? MAX_PHOTOS;
  const [busy, setBusy] = useState(false);
  return (
    <div className={props.caption || props.large ? "mr-photos mr-cards" : "mr-photos"}>
      {props.paths.map((path, index) => (<div key={path} className="mr-card">
        <figure className="mr-photo">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {props.urls[path] ? <img src={props.urls[path]} alt={props.label} /> : <span className="muted">Đang tải…</span>}
          {props.canEdit && <button type="button" aria-label={`Bỏ ảnh của ${props.label}`} onClick={() => props.onChange(props.paths.filter((item) => item !== path))}><X size={13} aria-hidden="true" /></button>}
        </figure>
        {props.caption?.(path, index)}
      </div>))}
      {props.canEdit && props.paths.length < max && (
        <label className="mr-photo mr-add" aria-disabled={busy}>
          <ImagePlus size={18} aria-hidden="true" /><span>{busy ? "Đang tải…" : props.pdf ? "Thêm ảnh, PDF" : "Thêm ảnh"}</span>
          <input type="file" accept={props.pdf ? "image/*,application/pdf,.pdf" : "image/*"} multiple={max > 1} disabled={busy} onChange={(event) => {
            const files = Array.from(event.target.files ?? []).slice(0, max - props.paths.length);
            event.target.value = "";
            if (!files.length) return;
            setBusy(true);
            void props.upload(files, max - props.paths.length).then((added) => props.onChange([...props.paths, ...added])).finally(() => setBusy(false));
          }} />
        </label>
      )}
    </div>
  );
}

export function Panel(props: { title: string; hint?: string; /** Nút ở góc phải tiêu đề. */ actions?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section className="panel pj-section">
      <div className="pj-section-head"><h2>{props.title}</h2>{props.actions}</div>
      {props.hint && <p className="muted mr-note">{props.hint}</p>}
      <div className="mr-body">{props.children}</div>
    </section>
  );
}

export function StartPanel(props: { m: MonthlyState }) {
  const { m } = props;
  return (
    <section className="panel pj-section"><div className="mp-empty">
      <p>Chưa có báo cáo tháng <b>{label(m.month)}</b>.</p>
      {m.canEdit ? <div className="button-row">
        <button type="button" className="button primary" onClick={() => m.start()}><Plus size={15} aria-hidden="true" /> Lập báo cáo mới</button>
      </div> : <p className="muted">Người phụ trách dự án, chỉ huy trưởng hoặc Admin lập báo cáo.</p>}
      {m.canEdit && <small className="muted">Mỗi tháng bắt đầu trống. Muốn dùng lại dữ liệu tháng trước thì bấm nút Lấy dữ liệu tháng trước ở trên.</small>}
    </div></section>
  );
}
