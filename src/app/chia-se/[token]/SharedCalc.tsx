"use client";
import Image from "next/image";
import { useState } from "react";
import { CalcDocEditor } from "../../_components/calc/CalcDocEditor";

export function SharedCalc({ token }: { token: string }) {
  const [left, setLeft] = useState(false);
  return (
    <main className="calc-public">
      <div className="calc-public-brand"><Image src="/tnm-emblem.png" alt="" width={240} height={150} priority /><span>Công ty TNHH Thiên Nhật Minh</span></div>
      {left ? (
        <div className="panel calc-message">
          <h1>Đã lưu và thoát</h1>
          <p className="muted">Người khác có thể vào sửa. Bạn mở lại bằng chính đường dẫn này bất cứ lúc nào.</p>
          <button type="button" className="button primary" onClick={() => setLeft(false)}>Mở lại bản tính</button>
        </div>
      ) : <CalcDocEditor access={{ token }} onExit={() => setLeft(true)} />}
    </main>
  );
}
