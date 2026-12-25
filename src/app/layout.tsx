import type { Metadata } from "next";
import localFont from "next/font/local";
import { FileDropLayer } from "./_components/FileDropLayer";
import "./globals.css";

// Be Vietnam Pro tự lưu trữ từ public/fonts (dùng chung với bản xuất PDF)
const beVietnamPro = localFont({
  src: [
    { path: "../../public/fonts/BeVietnamPro-Regular.ttf", weight: "400", style: "normal" },
    { path: "../../public/fonts/Be_Vietnam_Pro/BeVietnamPro-Medium.ttf", weight: "500", style: "normal" },
    { path: "../../public/fonts/Be_Vietnam_Pro/BeVietnamPro-SemiBold.ttf", weight: "600", style: "normal" },
    { path: "../../public/fonts/BeVietnamPro-Bold.ttf", weight: "700", style: "normal" },
  ],
  variable: "--font-sans",
  display: "swap",
});

export const metadata: Metadata = {
  title: "Quản trị Online TNM",
  description: "Hệ thống quản lý hồ sơ nhân sự và chứng chỉ Thiên Nhật Minh.",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="vi" className={beVietnamPro.variable}>
      <body>{children}<FileDropLayer /></body>
    </html>
  );
}
