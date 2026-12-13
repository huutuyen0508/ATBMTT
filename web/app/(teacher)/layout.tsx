import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { refreshCookie, sessionCookie, teacherExpiry } from "@/lib/server";
import TeacherShell from "./teacher-shell";

export default async function TeacherLayout({ children }: { children: React.ReactNode }) {
  const store = await cookies();
  const session = store.get(sessionCookie)?.value;
  const refresh = store.get(refreshCookie)?.value;
  if (!teacherExpiry(session) && !refresh) redirect("/login");
  return <TeacherShell>{children}</TeacherShell>;
}
