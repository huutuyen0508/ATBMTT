import type { Metadata } from "next";
import { Info, Shield } from "lucide-react";
import LoginForm from "./login-form";

export const metadata: Metadata = { title: "Đăng nhập giảng viên" };

export default async function LoginPage({ searchParams }: {
  searchParams: Promise<{ expired?: string }>;
}) {
  const expired = (await searchParams).expired === "1";
  return (
    <main className="login-layout">
      <div className="login-inner">
        <section className="panel login-panel" aria-labelledby="login-title">
          <header className="login-heading">
            <div className="login-mark"><Shield size={25} aria-hidden /></div>
            <h1 id="login-title">ATBMTT Giảng viên</h1>
            <p>Đăng nhập bảng điều khiển giám sát và rà soát kỳ thi</p>
          </header>
          <p className="notice"><Info size={18} aria-hidden />
            Chỉ dành cho tài khoản giảng viên được phân quyền.
          </p>
          {expired && <p className="notice warning" role="status">Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.</p>}
          <LoginForm />
        </section>
        <p className="login-caption">Hệ thống giám sát thi trắc nghiệm · UTC+7</p>
      </div>
    </main>
  );
}
