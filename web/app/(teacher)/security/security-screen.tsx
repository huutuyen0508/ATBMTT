"use client";

import { Activity, AlertCircle, CheckCircle2, FileCheck2, RefreshCw, ShieldAlert, ShieldCheck, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { dashboardRequest, postJson } from "@/lib/client";
import { formatTime, type Exam } from "@/lib/results";
import { useToast } from "../toast-provider";

type AuditEntry = {
  id: number;
  occurred_at: string;
  actor_id: string | null;
  actor_role: string | null;
  action: string;
  target_type: string | null;
  target_id: string | null;
  status_code: number;
  client_ip: string | null;
};

type VerifyState = { valid: boolean; checked_entries: number; first_broken_id: number | null };

type TimingOutlier = { session_id?: string; student_id: string; elapsed_ms: number; z_score: number };

type TimingZScoreEntry = {
  question_id: string;
  sample_size?: number;
  mean_ms: number;
  std_ms: number;
  fast_outliers?: TimingOutlier[];
  outliers?: TimingOutlier[];
};

function timingOutliersFor(entry: TimingZScoreEntry): TimingOutlier[] {
  return entry.fast_outliers ?? entry.outliers ?? [];
}

type ExamAnalytics = {
  exam_id: string;
  session_count: number;
  similar_pairs: {
    student_a: string;
    student_b: string;
    shared_questions: number;
    matching_choices: number;
    similarity_ratio: number;
  }[];
  question_timing_zscores?: TimingZScoreEntry[];
  session_entropy: {
    session_id: string;
    student_id: string;
    answered_count: number;
    position_entropy_bits: number;
  }[];
  note: string;
};

type ReceiptCheckResult = {
  valid: boolean;
  studentId?: string;
  examId?: string;
  scoreLabel?: string;
  answersHash?: string;
};

type RetentionSummary = {
  deleted_events: number;
  deleted_sessions: number;
  deleted_revoked_tokens: number;
  deleted_refresh_tokens: number;
  deleted_login_attempts: number;
  deleted_nonces: number;
};

export default function SecurityScreen() {
  const toast = useToast();
  const [entries, setEntries] = useState<AuditEntry[]>([]);
  const [verify, setVerify] = useState<VerifyState | null>(null);
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState("");
  const [analytics, setAnalytics] = useState<ExamAnalytics | null>(null);
  const [students, setStudents] = useState<string[]>([]);
  const [eraseTarget, setEraseTarget] = useState("");
  const [confirmErase, setConfirmErase] = useState(false);
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [verifiedAt, setVerifiedAt] = useState("");
  const [receiptInput, setReceiptInput] = useState("");
  const [receiptBusy, setReceiptBusy] = useState(false);
  const [receiptError, setReceiptError] = useState("");
  const [receiptResult, setReceiptResult] = useState<ReceiptCheckResult | null>(null);

  const loadAll = useCallback(async (showFeedback = false) => {
    setLoading(true);
    setLoadError("");
    try {
      const [auditRes, verifyRes, examRes, studentRes] = await Promise.all([
        dashboardRequest<{ entries: AuditEntry[] }>("audit-logs?limit=50"),
        dashboardRequest<VerifyState>("audit-logs/verify"),
        dashboardRequest<{ exams: Exam[] }>("exams"),
        dashboardRequest<{ students: string[] }>("students"),
      ]);
      setEntries(auditRes.entries);
      setVerify(verifyRes);
      setExams(examRes.exams);
      setStudents(studentRes.students);
      setSelectedExam((cur) => (examRes.exams.some((e) => e.id === cur) ? cur : (examRes.exams[0]?.id ?? "")));
      setEraseTarget((cur) => (studentRes.students.includes(cur) ? cur : (studentRes.students[0] ?? "")));
      const nowIso = new Date().toISOString();
      setVerifiedAt(nowIso);
      if (showFeedback) {
        if (verifyRes.valid) {
          toast.success(`Chuỗi Audit Log HMAC-SHA256 hợp lệ (${verifyRes.checked_entries} bản ghi) lúc ${formatTime(nowIso).slice(11)}.`);
        } else {
          toast.error(`Cảnh báo toàn vẹn: chuỗi Audit Log gãy tại bản ghi #${verifyRes.first_broken_id}!`);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Không thể tải dữ liệu bảo mật.";
      setLoadError(msg);
      if (showFeedback) toast.error(msg);
    } finally {
      setLoading(false);
    }
  }, [toast]);

  useEffect(() => {
    void loadAll(false);
  }, [loadAll]);

  useEffect(() => {
    if (!selectedExam) {
      setAnalytics(null);
      return;
    }
    let cancelled = false;
    void dashboardRequest<ExamAnalytics>(`exams/${encodeURIComponent(selectedExam)}/analytics`)
      .then((data) => {
        if (!cancelled) setAnalytics(data);
      })
      .catch(() => {
        if (!cancelled) setAnalytics(null);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedExam]);

  async function runRetention() {
    setBusyAction(true);
    try {
      const summary = await dashboardRequest<RetentionSummary>("privacy/retention/run", { method: "POST" });
      toast.success(
        `Đã dọn dữ liệu quá hạn: ${summary.deleted_events} sự kiện (>14 ngày), ${summary.deleted_sessions} phiên (>30 ngày), ${summary.deleted_nonces} nonce hết hạn.`,
      );
      await loadAll(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không thể chạy dọn dữ liệu quá hạn.");
    } finally {
      setBusyAction(false);
    }
  }

  async function eraseStudent() {
    if (!eraseTarget || !confirmErase) return;
    setBusyAction(true);
    try {
      const res = await dashboardRequest<{ student_id: string; deleted_sessions: number; revoked_tokens: number }>(
        `privacy/students/${encodeURIComponent(eraseTarget)}`,
        { method: "DELETE" },
      );
      setConfirmErase(false);
      toast.success(
        `Đã xóa dữ liệu thi của ${res.student_id} theo GDPR Điều 17 (${res.deleted_sessions} phiên, thu hồi ${res.revoked_tokens} token).`,
      );
      await loadAll(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không thể xóa dữ liệu thí sinh.");
    } finally {
      setBusyAction(false);
    }
  }

  async function verifyReceipt() {
    setReceiptError("");
    setReceiptResult(null);
    const trimmed = receiptInput.trim();
    if (!trimmed) {
      setReceiptError("Hãy dán nội dung JSON biên lai điểm từ ứng dụng thí sinh.");
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      setReceiptError("Nội dung dán vào không phải JSON hợp lệ.");
      return;
    }
    const obj = parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null;
    const receipt = obj?.receipt;
    const signature = obj?.receipt_signature;
    if (
      !receipt ||
      typeof receipt !== "object" ||
      Array.isArray(receipt) ||
      typeof signature !== "string" ||
      signature.trim().length < 32
    ) {
      setReceiptError("JSON phải có đủ hai trường \"receipt\" (đối tượng) và \"receipt_signature\" (chữ ký Ed25519).");
      return;
    }
    setReceiptBusy(true);
    try {
      const res = await dashboardRequest<{ valid: boolean }>(
        "receipts/verify",
        postJson({ receipt, receipt_signature: signature.trim() }),
      );
      const rec = receipt as Record<string, unknown>;
      const score = typeof rec.score === "number" ? rec.score : undefined;
      const total = typeof rec.total_questions === "number" ? rec.total_questions : undefined;
      setReceiptResult({
        valid: Boolean(res.valid),
        studentId: typeof rec.student_id === "string" ? rec.student_id : undefined,
        examId: typeof rec.exam_id === "string" ? rec.exam_id : undefined,
        scoreLabel: score !== undefined && total !== undefined ? `${score}/${total}` : undefined,
        answersHash: typeof rec.answers_sha256 === "string" ? rec.answers_sha256 : undefined,
      });
      if (res.valid) {
        toast.success("Chữ ký số Ed25519 của biên lai điểm hợp lệ.");
      } else {
        toast.error("Cảnh báo: Chữ ký Ed25519 không khớp — biên lai điểm đã bị chỉnh sửa hoặc giả mạo.");
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Không thể xác minh biên lai điểm.";
      setReceiptError(msg);
      toast.error(msg);
    } finally {
      setReceiptBusy(false);
    }
  }

  return (
    <div className="section-stack">
      <header className="page-heading">
        <div>
          <h1>Bảo mật &amp; Quyền riêng tư</h1>
          <p>Giám sát nhật ký chống sửa đổi (Hash-Chain), phân tích hành vi M7–M8 và thực thi GDPR Điều 5 &amp; 17.</p>
        </div>
        <div className="page-heading-meta">
          {verifiedAt && <span className="pill">Kiểm chứng: {formatTime(verifiedAt).slice(11)}</span>}
          <button className="button secondary" disabled={loading || busyAction} onClick={() => void loadAll(true)}>
            <RefreshCw size={16} className={loading ? "spin" : undefined} aria-hidden />
            {loading ? "Đang kiểm chứng…" : "Kiểm chứng lại"}
          </button>
        </div>
      </header>

      {loadError && !verify && <p className="notice error" role="alert"><AlertCircle size={18} aria-hidden /> {loadError}</p>}

      {verify && (
        <dl className="kpi-grid" aria-label="Tóm tắt toàn vẹn bảo mật">
          <div className="panel kpi">
            <dt>Toàn vẹn chuỗi Audit Log</dt>
            <dd className={verify.valid ? "success-text" : "review-text"}>
              {verify.valid ? "Hợp lệ" : `Gãy tại #${verify.first_broken_id}`}
            </dd>
          </div>
          <div className="panel kpi">
            <dt>Bản ghi đã xác minh</dt>
            <dd>{verify.checked_entries}</dd>
          </div>
          <div className="panel kpi">
            <dt>Lưu giữ sự kiện (GDPR)</dt>
            <dd>14 ngày</dd>
          </div>
          <div className="panel kpi">
            <dt>Lưu giữ bài làm (GDPR)</dt>
            <dd>30 ngày</dd>
          </div>
        </dl>
      )}

      <section className="panel table-panel" aria-labelledby="audit-heading">
        <header className="panel-heading">
          <h2 id="audit-heading"><ShieldCheck size={18} aria-hidden /> Nhật ký bảo mật gần đây (Append-Only Hash-Chain)</h2>
          <span className={`pill ${verify?.valid ? "active" : "review"}`}>
            {verify?.valid ? "HMAC-SHA256 hợp lệ" : "Cần kiểm tra"}
          </span>
        </header>
        {entries.length === 0 ? (
          <p className="empty">Chưa có bản ghi nhật ký bảo mật.</p>
        ) : (
          <div className="table-scroll compact-table" tabIndex={0} aria-label="Bảng nhật ký bảo mật">
            <table>
              <thead>
                <tr>
                  <th scope="col">ID</th>
                  <th scope="col">Thời điểm (UTC+7)</th>
                  <th scope="col">Sự kiện</th>
                  <th scope="col">Tài khoản</th>
                  <th scope="col">Mã HTTP</th>
                  <th scope="col">IP nguồn</th>
                </tr>
              </thead>
              <tbody>
                {entries.map((entry) => (
                  <tr key={entry.id}>
                    <td>#{entry.id}</td>
                    <td>{formatTime(entry.occurred_at)}</td>
                    <th scope="row">{entry.action}</th>
                    <td>{entry.actor_id ?? "—"}</td>
                    <td>
                      <span className={`pill ${entry.status_code >= 400 ? "review" : "active"}`}>
                        {entry.status_code}
                      </span>
                    </td>
                    <td>{entry.client_ip ?? "—"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section className="panel form-panel" aria-labelledby="analytics-heading">
        <header className="form-section-head">
          <Activity size={19} aria-hidden />
          <h2 id="analytics-heading">Phân tích thống kê tham khảo (M7–M8)</h2>
          {exams.length > 0 && (
            <label style={{ minWidth: 220 }}>
              <select aria-label="Chọn đề phân tích" value={selectedExam} onChange={(e) => setSelectedExam(e.target.value)}>
                {exams.map((ex) => <option key={ex.id} value={ex.id}>{ex.title}</option>)}
              </select>
            </label>
          )}
        </header>
        {!analytics ? (
          <p className="muted">Chọn đề thi để xem phân tích tương đồng đáp án và Shannon entropy (chỉ phục vụ rà soát, không ảnh hưởng điểm).</p>
        ) : (
          <div className="section-stack">
            <p className="muted">
              Tổng số phiên phân tích: <strong>{analytics.session_count}</strong> · Cặp trùng đáp án ≥85% (≥5 câu chung): <strong>{analytics.similar_pairs.length}</strong>.
            </p>
            {analytics.similar_pairs.length > 0 && (
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr><th scope="col">Thí sinh A</th><th scope="col">Thí sinh B</th><th scope="col">Câu chung</th><th scope="col">Tỷ lệ trùng</th></tr>
                  </thead>
                  <tbody>
                    {analytics.similar_pairs.map((p, idx) => (
                      <tr key={idx}>
                        <td>{p.student_a}</td><td>{p.student_b}</td><td>{p.matching_choices}/{p.shared_questions}</td>
                        <td><span className="pill review">{Math.round(p.similarity_ratio * 100)}%</span></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {analytics.question_timing_zscores && analytics.question_timing_zscores.some((q) => timingOutliersFor(q).length > 0) && (
              <div className="table-scroll compact-table">
                <table>
                  <thead>
                    <tr><th scope="col">Câu hỏi</th><th scope="col">Thí sinh bất thường thời gian</th><th scope="col">Thời gian chọn</th><th scope="col">Trung bình đề</th><th scope="col">Z-score</th></tr>
                  </thead>
                  <tbody>
                    {analytics.question_timing_zscores.flatMap((q) =>
                      timingOutliersFor(q).map((o, idx) => (
                        <tr key={`${q.question_id}-${o.student_id}-${idx}`}>
                          <th scope="row">{q.question_id}</th>
                          <td>{o.student_id}</td>
                          <td>{(o.elapsed_ms / 1000).toFixed(1)}s</td>
                          <td>{(q.mean_ms / 1000).toFixed(1)}s</td>
                          <td><span className="pill review">{o.z_score.toFixed(2)}</span></td>
                        </tr>
                      )),
                    )}
                  </tbody>
                </table>
              </div>
            )}
            {analytics.session_entropy.length > 0 && (
              <div className="table-scroll compact-table">
                <table>
                  <thead>
                    <tr><th scope="col">Thí sinh</th><th scope="col">Số câu đã chọn</th><th scope="col">Shannon Entropy vị trí (bit)</th></tr>
                  </thead>
                  <tbody>
                    {analytics.session_entropy.map((item) => (
                      <tr key={item.session_id}>
                        <th scope="row">{item.student_id}</th>
                        <td>{item.answered_count}</td>
                        <td>
                          <span className={`pill ${item.position_entropy_bits < 0.5 ? "review" : ""}`}>
                            {item.position_entropy_bits.toFixed(2)}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      <section className="panel form-panel" aria-labelledby="receipt-heading">
        <header className="form-section-head">
          <FileCheck2 size={19} aria-hidden />
          <h2 id="receipt-heading">Xác minh biên lai điểm ký số (Ed25519)</h2>
        </header>
        <p className="muted">
          Dán tệp/chuỗi JSON biên lai điểm thí sinh sao chép từ ứng dụng Android để xác minh chữ ký số <code>Ed25519</code> chống chối bỏ và phát hiện sửa điểm trái phép.
        </p>
        <label>Nội dung biên lai JSON (gồm <code>receipt</code> và <code>receipt_signature</code>)
          <textarea
            rows={5}
            value={receiptInput}
            onChange={(e) => {
              setReceiptInput(e.target.value);
              setReceiptError("");
              setReceiptResult(null);
            }}
            placeholder='{"receipt": {"session_id": "...", "student_id": "sv01", "score": 18, ...}, "receipt_signature": "..."}'
            disabled={receiptBusy}
          />
        </label>
        <div className="filter-actions" style={{ justifyContent: "flex-start" }}>
          <button type="button" className="button primary" disabled={receiptBusy || !receiptInput.trim()} onClick={() => void verifyReceipt()}>
            <FileCheck2 size={16} aria-hidden /> {receiptBusy ? "Đang xác minh…" : "Xác minh chữ ký Ed25519"}
          </button>
          {receiptInput && (
            <button
              type="button"
              className="button secondary"
              disabled={receiptBusy}
              onClick={() => {
                setReceiptInput("");
                setReceiptError("");
                setReceiptResult(null);
              }}
            >
              Xóa nội dung
            </button>
          )}
        </div>
        {receiptError && (
          <p className="notice error" role="alert"><AlertCircle size={18} aria-hidden /> {receiptError}</p>
        )}
        {receiptResult && (
          <div className={`notice ${receiptResult.valid ? "success" : "error"}`} role="status">
            {receiptResult.valid ? <CheckCircle2 size={18} aria-hidden /> : <ShieldAlert size={18} aria-hidden />}
            <div>
              <strong>
                {receiptResult.valid
                  ? "Chữ ký Ed25519 hợp lệ — Điểm số và mã băm bài làm nguyên vẹn."
                  : "Chữ ký Ed25519 không hợp lệ — Biên lai đã bị sửa đổi hoặc giả mạo."}
              </strong>
              {(receiptResult.studentId || receiptResult.scoreLabel || receiptResult.answersHash) && (
                <p className="muted" style={{ margin: "4px 0 0" }}>
                  {[
                    receiptResult.studentId ? `Thí sinh: ${receiptResult.studentId}` : null,
                    receiptResult.examId ? `Đề: ${receiptResult.examId}` : null,
                    receiptResult.scoreLabel ? `Điểm: ${receiptResult.scoreLabel}` : null,
                    receiptResult.answersHash ? `SHA-256 đáp án: ${receiptResult.answersHash.slice(0, 16)}…` : null,
                  ].filter(Boolean).join(" · ")}
                </p>
              )}
            </div>
          </div>
        )}
      </section>

      <section className="panel form-panel" aria-labelledby="gdpr-heading">
        <header className="form-section-head">
          <Trash2 size={19} aria-hidden />
          <h2 id="gdpr-heading">Quản trị Quyền riêng tư (GDPR Điều 5 &amp; 17)</h2>
        </header>
        <div className="creation-columns">
          <div className="section-stack">
            <p className="muted">
              Chính sách lưu giữ tối thiểu hóa dữ liệu: xóa tự động sự kiện chống gian lận quá <strong>14 ngày</strong> và phiên thi đã đóng quá <strong>30 ngày</strong> cùng token/nonce hết hạn.
            </p>
            <div>
              <button type="button" className="button secondary" disabled={busyAction} onClick={() => void runRetention()}>
                <RefreshCw size={16} aria-hidden /> Chạy dọn dữ liệu quá hạn ngay
              </button>
            </div>
          </div>
          <div className="section-stack">
            <label>Xóa dữ liệu thi theo yêu cầu thí sinh (GDPR Điều 17)
              <select value={eraseTarget} onChange={(e) => setEraseTarget(e.target.value)} disabled={busyAction || !students.length}>
                {students.map((id) => <option key={id} value={id}>{id}</option>)}
              </select>
            </label>
            <label className="checkbox-row">
              <input type="checkbox" checked={confirmErase} onChange={(e) => setConfirmErase(e.target.checked)} disabled={busyAction} />
              Tôi xác nhận xóa toàn bộ phiên thi, bài làm và thu hồi token của thí sinh này
            </label>
            <div>
              <button type="button" className="button primary" disabled={busyAction || !confirmErase || !eraseTarget} onClick={() => void eraseStudent()}>
                <Trash2 size={16} aria-hidden /> Xóa dữ liệu thí sinh
              </button>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
