import type { Metadata } from "next";
import { Suspense } from "react";
import ResultsScreen from "./results-screen";

export const metadata: Metadata = { title: "Kết quả & Cảnh báo" };

export default function ResultsPage() {
  return (
    <Suspense fallback={<p className="panel empty" role="status">Đang tải danh sách đề thi…</p>}>
      <ResultsScreen />
    </Suspense>
  );
}
