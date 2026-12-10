import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { sessionCookie, teacherExpiry } from "@/lib/server";
import TeacherShell from "./teacher-shell";

export default async function TeacherLayout({ children }: { children: React.ReactNode }) {
  const session = (await cookies()).get(sessionCookie)?.value;
  if (!teacherExpiry(session)) redirect("/login");
  return <TeacherShell>{children}</TeacherShell>;
}
