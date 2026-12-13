"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { ClipboardList, FilePlus2, LogOut, Plus, ShieldAlert, ShieldCheck } from "lucide-react";
import { useState } from "react";
import { dashboardRequest } from "@/lib/client";

const pages = [
  { href: "/results", name: "Kết quả & Cảnh báo", Icon: ClipboardList },
  { href: "/exams/new", name: "Tạo đề thi mới", Icon: FilePlus2 },
  { href: "/security", name: "Bảo mật & Quyền riêng tư", Icon: ShieldAlert },
];

export default function TeacherShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function logout() {
    setPending(true);
    setError("");
    try {
      await dashboardRequest("logout", { method: "POST" });
      window.location.replace("/login");
    } catch {
      setError("Chưa thể đăng xuất. Hãy thử lại.");
      setPending(false);
    }
  }

  return (
    <div className="dashboard">
      <a className="skip-link" href="#main-content">Đến nội dung chính</a>
      <aside className="sidebar">
        <Link href="/results" className="sidebar-brand">
          <span className="brand-mark"><ShieldCheck size={21} aria-hidden /></span>
          <span><strong>Giảng viên ATBMTT</strong><small>Hệ thống giám sát thi</small></span>
        </Link>
        <nav aria-label="Điều hướng giảng viên">
          {pages.map(({ href, name, Icon }) =>
            <Link key={href} href={href} aria-current={pathname === href ? "page" : undefined}>
              <Icon size={18} aria-hidden />{name}
            </Link>
          )}
        </nav>
        <div className="sidebar-footer">
          <button type="button" className="button plain" onClick={logout} disabled={pending} aria-label="Đăng xuất">
            <LogOut size={18} aria-hidden /><span>{pending ? "Đang đăng xuất…" : "Đăng xuất"}</span>
          </button>
        </div>
      </aside>
      <div className="workspace">
        <header className="topbar">
          <Link className="wordmark" href="/results">ATBMTT Giảng viên</Link>
          {pathname !== "/exams/new" && <Link href="/exams/new" className="button primary desktop-create">
            <Plus size={17} aria-hidden />Tạo đề thi
          </Link>}
        </header>
        <main className="page-content" id="main-content" tabIndex={-1}>
          {error && <p className="notice error" role="alert">{error}</p>}
          {children}
        </main>
      </div>
    </div>
  );
}
