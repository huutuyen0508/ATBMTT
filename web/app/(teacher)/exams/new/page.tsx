import type { Metadata } from "next";
import CreateExamForm from "./create-exam-form";

export const metadata: Metadata = { title: "Tạo đề thi mới" };

export default function CreateExamPage() {
  return <CreateExamForm />;
}
