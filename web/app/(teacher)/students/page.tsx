import type { Metadata } from "next";
import StudentsScreen from "./students-screen";

export const metadata: Metadata = { title: "Quản lý thí sinh — ATBMTT Giảng viên" };

export default function StudentsPage() {
  return <StudentsScreen />;
}
