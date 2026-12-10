import type { Metadata } from "next";
import "@fontsource-variable/inter";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "ATBMTT Giảng viên", template: "%s · ATBMTT" },
  description: "Bảng điều khiển kỳ thi ATBMTT dành cho giảng viên.",
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return <html lang="vi"><body>{children}</body></html>;
}
