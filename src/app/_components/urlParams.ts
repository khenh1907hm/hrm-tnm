"use client";
import { useCallback, useEffect, useRef } from "react";
import { useSearchParams } from "next/navigation";

/** Ghi thêm một bước vào lịch sử trình duyệt (bỏ qua khi đang ở đúng đường dẫn đó). */
export function pushUrl(url: string) {
  if (url !== window.location.pathname + window.location.search) window.history.pushState(null, "", url);
}

/** Đường dẫn hiện tại với một tham số được đổi; null = bỏ tham số. */
export function withParam(pathname: string, search: string, name: string, value: string | null): string {
  const params = new URLSearchParams(search);
  if (value === null) params.delete(name); else params.set(name, value);
  const next = params.toString();
  return next ? `${pathname}?${next}` : pathname;
}

/** Tab đang mở nằm ở đường dẫn (?name=…): mỗi lần đổi là một bước, nút Back của trình duyệt lùi về tab trước. */
export function useUrlParam(name: string): [string | null, (value: string | null) => void] {
  const value = useSearchParams().get(name);
  const set = useCallback((next: string | null) => pushUrl(withParam(window.location.pathname, window.location.search, name, next)), [name]);
  return [value, set];
}

/** Danh sách nhớ tab đang mở: nút "Quay lại danh sách" trong trang chi tiết về đúng tab đó. */
export function useListReturn(onList: boolean): () => void {
  const search = useSearchParams().toString();
  const last = useRef("");
  useEffect(() => { if (onList) last.current = search; }, [onList, search]);
  return useCallback(() => { if (last.current) window.history.replaceState(null, "", `${window.location.pathname}?${last.current}`); }, []);
}
