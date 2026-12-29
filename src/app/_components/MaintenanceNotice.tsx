"use client";

import { useEffect, useState } from "react";
import Image from "next/image";
import { Wrench } from "lucide-react";
import { checkMaintenance, MAINTENANCE, MAINTENANCE_POLL_MS } from "@/lib/maintenance";

/** Máy chủ dữ liệu có đang tạm ngưng không; hỏi lại mỗi phút để tự gỡ thông báo khi chạy lại. */
export function useMaintenance(active: boolean): boolean {
  const [down, setDown] = useState(false);
  useEffect(() => {
    if (!active) return;
    let alive = true;
    const check = () => void checkMaintenance(process.env.NEXT_PUBLIC_SUPABASE_URL, process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY)
      .then((next) => { if (alive && next !== null) setDown(next); });
    check();
    const timer = window.setInterval(check, MAINTENANCE_POLL_MS);
    return () => { alive = false; window.clearInterval(timer); };
  }, [active]);
  return active && down;
}

export function MaintenanceNotice() {
  return (
    <div className="maintenance-notice" role="status">
      <b><Wrench className="ico" size={16} aria-hidden="true" /> {MAINTENANCE.title}</b>
      <p>{MAINTENANCE.body}</p>
      <p>{MAINTENANCE.thanks}</p>
    </div>
  );
}

/** Người đã đăng nhập từ trước: thay cho màn hình tải mãi không xong. */
export function MaintenanceScreen() {
  return (
    <main className="login-page">
      <section className="login-card panel">
        <div className="brand login-brand">
          <Image className="login-logo" src="/tnm-emblem.png" alt="Logo Thiên Nhật Minh" width={240} height={150} loading="eager" />
          <div><b>Thiên Nhật Minh</b><span>Quản trị Online</span></div>
        </div>
        <MaintenanceNotice />
      </section>
    </main>
  );
}
