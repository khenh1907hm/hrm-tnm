"use client";

import { useEffect, useState } from "react";
import { getSupabaseClient } from "../../lib/supabase/client";

/** Ảnh đại diện đã tải (id nhân sự → URL ảnh, null = không có ảnh): dùng chung cả trang, mỗi người tải một lần. */
const cache = new Map<string, Promise<string | null>>();

function load(employeeId: string): Promise<string | null> {
  let hit = cache.get(employeeId);
  if (!hit) {
    hit = (async () => {
      const client = getSupabaseClient();
      if (!client) return null;
      const token = (await client.auth.getSession()).data.session?.access_token;
      if (!token) return null;
      const response = await fetch(`/api/avatar/${encodeURIComponent(employeeId)}`, { headers: { authorization: `Bearer ${token}` } });
      return response.ok ? URL.createObjectURL(await response.blob()) : null;
    })().catch(() => null);
    cache.set(employeeId, hit);
  }
  return hit;
}

/** Ảnh vừa đổi (sửa hồ sơ): bỏ ảnh cũ để lần sau tải lại. */
export function forgetAvatar(employeeId: string) { cache.delete(employeeId); }

/** Chữ cái đầu của tên ("Nguyễn Văn Bảy" → "VB"). */
export const initialsOf = (name: string, letters = 2) => name.trim().split(/\s+/).filter(Boolean).slice(-letters).map((part) => part[0] ?? "").join("").toUpperCase() || "?";

/**
 * Vòng tròn đại diện: ảnh thẻ của nhân sự (nếu hồ sơ có ảnh), không có thì chữ cái đầu trên nền màu như cũ.
 * className giữ kiểu dáng sẵn có của từng chỗ (kích thước, màu nền khi chưa có ảnh).
 */
export function Avatar(props: { employeeId: string | null | undefined; text: string; className: string; title?: string }) {
  const { employeeId } = props;
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!employeeId) return;
    let active = true;
    void load(employeeId).then((url) => { if (active) setSrc(url); });
    return () => { active = false; setSrc(null); };
  }, [employeeId]);
  return (
    <span className={`${props.className}${src ? " has-photo" : ""}`} title={props.title} aria-hidden="true">
      {/* eslint-disable-next-line @next/next/no-img-element -- ảnh blob tải kèm token */}
      {src ? <img src={src} alt="" className="avatar-photo" /> : props.text}
    </span>
  );
}
