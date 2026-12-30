import type { Metadata } from "next";
import { SharedCalc } from "./SharedCalc";

export const metadata: Metadata = {
  title: "Bản tính được chia sẻ · Thiên Nhật Minh",
  description: "Bản tính kỹ thuật do Công ty TNHH Thiên Nhật Minh chia sẻ.",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

/** Trang công khai cho đối tác: không cần đăng nhập, quyền mở nằm ở mã trong đường dẫn (máy chủ kiểm tra). */
export default async function SharedCalcPage({ params }: PageProps<"/chia-se/[token]">) {
  const { token } = await params;
  return <SharedCalc token={token} />;
}
