import type { Metadata } from "next";
import SecurityScreen from "./security-screen";

export const metadata: Metadata = { title: "Bảo mật & Quyền riêng tư" };

export default function SecurityPage() {
  return <SecurityScreen />;
}
