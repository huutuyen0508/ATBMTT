import type { Metadata } from "next";
import ExamsScreen from "./exams-screen";

export const metadata: Metadata = { title: "Quản lý đề thi — ATBMTT Giảng viên" };

export default function ExamsPage() {
  return <ExamsScreen />;
}
