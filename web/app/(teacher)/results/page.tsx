import type { Metadata } from "next";
import ResultsScreen from "./results-screen";

export const metadata: Metadata = { title: "Kết quả & Cảnh báo" };

export default function ResultsPage() {
  return <ResultsScreen />;
}
