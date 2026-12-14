"use client";

import { Eye, EyeOff, Lock, Trash2, Unlock, UserPlus, Users } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { dashboardRequest, patchJson, postJson } from "@/lib/client";
import { useToast } from "../toast-provider";

type StudentAccount = {
  id: string;
  is_active: boolean;
  session_count?: number;
};

type StudentsResponse = {
  students: string[];
  accounts?: StudentAccount[];
};

type StatusFilter = "all" | "active" | "locked";

export default function StudentsScreen() {
  const toast = useToast();
  const [accounts, setAccounts] = useState<StudentAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all");

  const [newId, setNewId] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [creating, setCreating] = useState(false);
  const [togglingId, setTogglingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadStudents = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const data = await dashboardRequest<StudentsResponse>("students");
      const list = data.accounts ?? data.students.map((id) => ({ id, is_active: true, session_count: 0 }));
      setAccounts(list);
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Không thể tải danh sách tài khoản thí sinh.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadStudents();
  }, [loadStudents]);

  async function handleCreate(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (creating) return;
    const id = newId.trim().toLowerCase();
    if (!/^[a-z0-9][a-z0-9_.-]{2,63}$/.test(id)) {
      toast.error("Mã thí sinh phải dài 3–64 ký tự, chỉ gồm chữ thường, số, dấu chấm, gạch dưới hoặc gạch ngang.");
      return;
    }
    setCreating(true);
    try {
      const created = await dashboardRequest<{ id: string; is_active: boolean }>(
        "students",
        postJson({ id, password: newPassword }),
      );
      setAccounts((prev) =>
        [...prev, { id: created.id, is_active: created.is_active, session_count: 0 }].sort((a, b) => a.id.localeCompare(b.id)),
      );
      setNewId("");
      setNewPassword("");
      toast.success(`Đã tạo tài khoản thí sinh "${created.id}" và ghi nhật ký bảo mật (Audit Log).`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể tạo tài khoản thí sinh.");
    } finally {
      setCreating(false);
    }
  }

  async function toggleStatus(account: StudentAccount) {
    setTogglingId(account.id);
    const nextActive = !account.is_active;
    try {
      const updated = await dashboardRequest<{ id: string; is_active: boolean }>(
        `students/${encodeURIComponent(account.id)}/status`,
        patchJson({ is_active: nextActive }),
      );
      setAccounts((prev) =>
        prev.map((item) => (item.id === updated.id ? { ...item, is_active: updated.is_active } : item)),
      );
      toast.success(
        updated.is_active
          ? `Đã mở khóa tài khoản "${updated.id}".`
          : `Đã khóa tài khoản "${updated.id}" và thu hồi toàn bộ JWT / Refresh Token đang hoạt động.`,
      );
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể cập nhật trạng thái tài khoản.");
    } finally {
      setTogglingId(null);
    }
  }

  function requestDelete(account: StudentAccount) {
    const count = account.session_count ?? 0;
    if (count > 0) {
      setConfirmDeleteId(null);
      toast.error(
        `Không thể xóa tài khoản "${account.id}" vì đã có ${count} phiên thi — hệ thống khóa xóa để bảo toàn toàn vẹn bảng điểm & chống tái sử dụng danh tính. Hãy dùng chức năng Khóa tài khoản (hoặc xóa dữ liệu GDPR tại trang Bảo mật).`,
      );
      return;
    }
    setConfirmDeleteId(account.id);
  }

  async function confirmDelete(account: StudentAccount) {
    setDeletingId(account.id);
    try {
      await dashboardRequest<{ deleted: boolean }>(`students/${encodeURIComponent(account.id)}`, { method: "DELETE" });
      setAccounts((prev) => prev.filter((item) => item.id !== account.id));
      setConfirmDeleteId(null);
      toast.success(`Đã xóa tài khoản thí sinh "${account.id}" (0 phiên thi) và ghi nhận vào Audit Log.`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể xóa tài khoản thí sinh.");
    } finally {
      setDeletingId(null);
    }
  }

  const activeCount = accounts.filter((a) => a.is_active).length;
  const lockedCount = accounts.length - activeCount;
  const query = search.trim().toLowerCase();
  const visibleAccounts = accounts.filter((acc) => {
    if (query && !acc.id.toLowerCase().includes(query)) return false;
    if (statusFilter === "active") return acc.is_active;
    if (statusFilter === "locked") return !acc.is_active;
    return true;
  });

  return (
    <div className="section-stack">
      <header className="page-heading">
        <div>
          <h1>Quản lý tài khoản thí sinh</h1>
          <p>Tạo tài khoản thí sinh mới theo chính sách mật khẩu mạnh và khóa/mở khóa tài khoản tức thì (tự thu hồi toàn bộ token đang sống).</p>
        </div>
        <div className="page-heading-meta">
          <span className="pill published">{activeCount} đang hoạt động</span>
          {lockedCount > 0 && <span className="pill locked">{lockedCount} đã khóa</span>}
        </div>
      </header>

      {loadError && !accounts.length && (
        <div className="notice error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="button secondary" onClick={() => void loadStudents()}>Thử lại</button>
        </div>
      )}

      <section className="panel form-panel" aria-labelledby="create-student-heading">
        <header className="form-section-head">
          <UserPlus size={18} aria-hidden />
          <h2 id="create-student-heading">Tạo tài khoản thí sinh mới</h2>
        </header>
        <form onSubmit={handleCreate}>
          <fieldset disabled={creating} className="student-create-grid">
            <label>Mã thí sinh
              <input
                type="text"
                value={newId}
                onChange={(e) => setNewId(e.target.value)}
                pattern="[a-z0-9][a-z0-9_.\-]{2,63}"
                placeholder="VD: sv2026_01"
                required
              />
            </label>
            <div>
              <label htmlFor="new-student-password">Mật khẩu khởi tạo</label>
              <div className="password-field" style={{ marginTop: 6 }}>
                <input
                  id="new-student-password"
                  type={showPassword ? "text" : "password"}
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  minLength={10}
                  maxLength={256}
                  placeholder="≥10 ký tự: chữ hoa, thường, số, ký tự đặc biệt"
                  required
                />
                <button
                  type="button"
                  className="icon-button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? "Ẩn mật khẩu" : "Hiện mật khẩu"}
                >
                  {showPassword ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
                </button>
              </div>
            </div>
            <button type="submit" className="button primary">
              <UserPlus size={16} aria-hidden /> {creating ? "Đang tạo…" : "Tạo thí sinh"}
            </button>
          </fieldset>
        </form>
        <p className="muted" style={{ fontSize: 12, marginTop: 10 }}>
          Chính sách mật khẩu bảo mật (Backend): tối thiểu 10 ký tự, gồm ít nhất 1 chữ hoa, 1 chữ thường, 1 chữ số và 1 ký tự đặc biệt (VD: <code>Atbmtt@2026!</code>).
        </p>
      </section>

      <section className="panel filter-bar-2" aria-label="Tìm kiếm và lọc tài khoản thí sinh">
        <label>Tìm theo mã thí sinh
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="VD: student1, sv01…"
          />
        </label>
        <label>Lọc theo trạng thái
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StatusFilter)}>
            <option value="all">Tất cả ({accounts.length})</option>
            <option value="active">Đang hoạt động ({activeCount})</option>
            <option value="locked">Đã khóa ({lockedCount})</option>
          </select>
        </label>
      </section>

      <section className="panel table-panel" aria-labelledby="students-table-heading">
        <header className="panel-heading">
          <h2 id="students-table-heading"><Users size={18} aria-hidden /> Danh sách tài khoản thí sinh</h2>
          <div className="panel-heading-actions">
            <span className="pill">{visibleAccounts.length}/{accounts.length} tài khoản</span>
          </div>
        </header>
        {loading && !accounts.length ? (
          <p className="empty" role="status">Đang tải danh sách thí sinh…</p>
        ) : visibleAccounts.length ? (
          <div className="table-scroll compact-table" tabIndex={0} aria-label="Bảng tài khoản thí sinh">
            <table>
              <thead>
                <tr>
                  <th scope="col">STT</th>
                  <th scope="col">Mã thí sinh</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Phiên thi</th>
                  <th scope="col">Thao tác bảo mật</th>
                </tr>
              </thead>
              <tbody>
                {visibleAccounts.map((acc, idx) => {
                  const hasSessions = (acc.session_count ?? 0) > 0;
                  const isConfirming = confirmDeleteId === acc.id;
                  return (
                    <tr key={acc.id}>
                      <td className="cell-nowrap">{idx + 1}</td>
                      <th scope="row" className="cell-nowrap">{acc.id}</th>
                      <td className="cell-nowrap">
                        <span className={`pill ${acc.is_active ? "active" : "locked"}`}>
                          {acc.is_active ? "Đang hoạt động" : "Đã khóa"}
                        </span>
                      </td>
                      <td className="cell-nowrap">
                        <span className={`pill ${hasSessions ? "active" : ""}`}>
                          {acc.session_count ?? 0} phiên
                        </span>
                      </td>
                      <td className="cell-actions">
                        <div className="row-actions">
                          <button
                            type="button"
                            className={`button table-button action-slot-lock ${acc.is_active ? "review-text" : ""}`}
                            disabled={togglingId === acc.id || deletingId === acc.id}
                            onClick={() => void toggleStatus(acc)}
                            aria-label={acc.is_active ? `Khóa tài khoản ${acc.id}` : `Mở khóa tài khoản ${acc.id}`}
                          >
                            {acc.is_active ? <Lock size={14} aria-hidden /> : <Unlock size={14} aria-hidden />}
                            {togglingId === acc.id
                              ? "Đang cập nhật…"
                              : acc.is_active
                                ? "Khóa tài khoản"
                                : "Mở khóa"}
                          </button>
                          {isConfirming ? (
                            <>
                              <button
                                type="button"
                                className="button primary table-confirm"
                                disabled={deletingId === acc.id}
                                onClick={() => void confirmDelete(acc)}
                                aria-label={`Xác nhận xóa thí sinh ${acc.id}`}
                              >
                                {deletingId === acc.id ? "Đang xóa…" : "Xác nhận xóa"}
                              </button>
                              <button
                                type="button"
                                className="button table-button"
                                disabled={deletingId === acc.id}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className={`button table-button action-slot-delete ${hasSessions ? "muted" : "review-text"}`}
                              disabled={deletingId === acc.id}
                              title={hasSessions ? "Tài khoản đã có phiên thi nên bị khóa xóa (bấm để xem giải thích)" : "Xóa tài khoản chưa có phiên thi"}
                              onClick={() => requestDelete(acc)}
                              aria-label={`Xóa thí sinh ${acc.id}`}
                            >
                              {hasSessions ? <Lock size={14} aria-hidden /> : <Trash2 size={14} aria-hidden />}
                              {hasSessions ? "Khóa xóa" : "Xóa"}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="empty">
            {accounts.length ? "Không có tài khoản nào khớp bộ lọc." : "Chưa có tài khoản thí sinh nào."}
          </p>
        )}
      </section>
    </div>
  );
}
