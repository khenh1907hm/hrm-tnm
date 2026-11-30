"use client";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Bone } from "./Skeleton";

/** Số dòng / thẻ hiện thêm mỗi lần lướt tới cuối. */
export const STEP = 30;

/**
 * Hiện dần một danh sách dài: lúc đầu `step` mục, lướt gần cuối thì hiện khung xương (skeleton) rồi thêm `step` mục nữa.
 * `resetKey` đổi (đổi bộ lọc, tab…) thì quay về `step` mục đầu. Dữ liệu tải lại (cùng bộ lọc) giữ số mục đang hiện.
 */
export function useIncremental<T>(items: readonly T[], options: { step?: number; resetKey?: string | undefined } = {}) {
  const step = options.step ?? STEP;
  const [count, setCount] = useState(step);
  const [loading, setLoading] = useState(false);
  const [lastKey, setLastKey] = useState(options.resetKey);
  if (lastKey !== options.resetKey) { setLastKey(options.resetKey); setCount(step); }
  const total = items.length;
  const shown = Math.min(count, total);
  const hasMore = shown < total;

  const busy = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const more = useCallback(() => {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    // Hiện khung xương một nhịp rồi mới dựng phần tiếp theo, để danh sách rất dài không làm khựng trang
    timer.current = setTimeout(() => { setCount((value) => value + step); setLoading(false); busy.current = false; }, 150);
  }, [step]);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const moreRef = useRef(more);
  const hasMoreRef = useRef(hasMore);
  useEffect(() => { moreRef.current = more; hasMoreRef.current = hasMore; });
  const observer = useRef<IntersectionObserver | null>(null);
  /** Gắn vào phần tử cuối danh sách: lướt tới gần thì tự hiện thêm. */
  const sentinel = useCallback((node: Element | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!node || typeof IntersectionObserver === "undefined") return;
    observer.current = new IntersectionObserver((entries) => {
      if (entries.some((entry) => entry.isIntersecting) && hasMoreRef.current) moreRef.current();
    }, { rootMargin: "320px 0px" });
    observer.current.observe(node);
  }, []);
  useEffect(() => () => observer.current?.disconnect(), []);

  return { visible: items.slice(0, shown), shown, total, hasMore, loading, more, sentinel };
}

/** Phần cuối danh sách cần biết: còn nữa không, đang hiện thêm, đã hiện / tổng, hàm hiện thêm và chỗ gắn theo dõi lướt. */
type Footer = { hasMore: boolean; loading: boolean; shown: number; total: number; more: () => void; sentinel: (node: Element | null) => void };

/** Phần cuối bảng (trong <tbody>): khung xương khi đang hiện thêm, nút "Xem thêm" dự phòng, hoặc "Đã hiện hết". */
export function MoreRows({ list: { hasMore, loading, shown, total, more, sentinel }, cols, rows }: { list: Footer; cols: number; rows?: number }) {
  if (!hasMore) return total > STEP ? <tr className="inc-end"><td colSpan={cols} className="muted">Đã hiện hết {total} dòng.</td></tr> : null;
  return (
    <>
      {loading && Array.from({ length: rows ?? 4 }, (_, row) => (
        <tr key={`sk-${row}`} className="inc-skeleton" aria-hidden="true">
          {Array.from({ length: cols }, (_, col) => <td key={col}><Bone width={col === 1 ? "80%" : "60%"} /></td>)}
        </tr>
      ))}
      <tr ref={sentinel} className="inc-more">
        <td colSpan={cols}>
          <button type="button" className="link-button" disabled={loading} onClick={more}>
            {loading ? "Đang tải thêm…" : `Xem thêm (${shown}/${total})`}
          </button>
        </td>
      </tr>
    </>
  );
}

/** Phần cuối một cột thẻ (bảng kéo thả): khung xương thẻ khi đang hiện thêm, nút "Xem thêm" dự phòng. */
export function MoreCards({ list: { hasMore, loading, shown, total, more, sentinel } }: { list: Footer }) {
  if (!hasMore) return null;
  return (
    <div ref={sentinel} className="inc-more-cards">
      {loading && Array.from({ length: 2 }, (_, index) => (
        <div key={index} className="ab-card inc-skeleton" aria-hidden="true"><Bone width="40%" /><Bone width="90%" height={16} /><Bone width="70%" /></div>
      ))}
      <button type="button" className="link-button" disabled={loading} onClick={more}>
        {loading ? "Đang tải thêm…" : `Xem thêm (${shown}/${total})`}
      </button>
    </div>
  );
}

/** Danh sách thẻ hiện dần (dùng trong cột của bảng kéo thả): `render` trả về thẻ có sẵn `key`. */
export function IncrementalCards<T>(props: { items: readonly T[]; resetKey?: string | undefined; render: (item: T) => ReactNode }) {
  const list = useIncremental(props.items, { resetKey: props.resetKey });
  return <>{list.visible.map(props.render)}<MoreCards list={list} /></>;
}
