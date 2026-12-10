"use client";

import { useState, type FormEvent } from "react";
import { Eye, EyeOff } from "lucide-react";
import { dashboardRequest, postJson } from "@/lib/client";

export default function LoginForm() {
  const [visible, setVisible] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function login(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (pending) return;
    setError("");
    setPending(true);
    const fields = new FormData(event.currentTarget);
    try {
      await dashboardRequest("login", postJson({
        username: fields.get("username"), password: fields.get("password"),
      }));
      window.location.replace("/results");
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Đăng nhập thất bại.");
      setPending(false);
    }
  }

  return (
    <form className="form-stack" onSubmit={login}>
      <label>Tên đăng nhập
        <input name="username" autoComplete="username" placeholder="Nhập tên đăng nhập" maxLength={128} required />
      </label>
      <label htmlFor="teacher-password">Mật khẩu</label>
      <div className="password-field">
        <input id="teacher-password" name="password" type={visible ? "text" : "password"}
          autoComplete="current-password" placeholder="Nhập mật khẩu" maxLength={256} required />
        <button className="icon-button" type="button" aria-label={visible ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
          onClick={() => setVisible(!visible)}>
          {visible ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
        </button>
      </div>
      {error && <p className="notice error" role="alert">{error}</p>}
      <button type="submit" className="button primary" disabled={pending}>
        {pending ? "Đang đăng nhập…" : "Đăng nhập"}
      </button>
    </form>
  );
}
