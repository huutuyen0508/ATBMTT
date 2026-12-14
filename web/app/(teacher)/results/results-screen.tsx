"use client";

import { AlertCircle, Download, RefreshCw, ShieldOff, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { dashboardRequest, downloadFile, postJson } from "@/lib/client";
import { buildResultsCsv, filterResults, formatTime, ruleLabels, scoreLabel, statusLabel,
  type Attempt, type Exam, type ResultFilter } from "@/lib/results";
import { useToast } from "../toast-provider";

export default function ResultsScreen() {
  const searchParams = useSearchParams();
  const requestedExam = searchParams.get("exam") ?? "";
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedExam, setSelectedExam] = useState("");
  const [listState, setListState] = useState("loading");

  const loadExams = useCallback(async (signal?: AbortSignal) => {
    setListState("loading");
    try {
      const { exams } = await dashboardRequest<{ exams: Exam[] }>("exams", { signal });
      if (signal?.aborted) return;
      setExams(exams);
      setSelectedExam((id) => {
        if (requestedExam && exams.some((exam) => exam.id === requestedExam)) return requestedExam;
        return exams.some((exam) => exam.id === id) ? id : (exams[0]?.id ?? "");
      });
      setListState("ready");
    } catch (error) {
      if (!signal?.aborted) setListState(error instanceof Error ? error.message : "Không thể tải danh sách đề.");
    }
  }, [requestedExam]);

  useEffect(() => {
    const controller = new AbortController();
    void loadExams(controller.signal);
    return () => controller.abort();
  }, [loadExams]);

  return (
    <div className="section-stack">
      <header className="page-heading">
        <div>
          <h1>Kết quả &amp; Cảnh báo</h1>
          <p>Giám sát trực tiếp tiến độ làm bài của thí sinh (tự cập nhật mỗi 5 giây) và rà soát các phiên có cảnh báo.</p>
        </div>
        <div className="page-heading-meta">
          <span className="pill published"><i className="dot" style={{ marginRight: 6 }} />Giám sát trực tiếp · 5s</span>
        </div>
      </header>
      {listState === "loading" && <p className="panel empty" role="status">Đang tải danh sách đề thi…</p>}
      {listState !== "loading" && listState !== "ready" && <div className="notice error" role="alert">
        <span>{listState}</span><button className="button secondary" onClick={() => void loadExams()}>Thử lại</button>
      </div>}
      {listState === "ready" && (!exams.length ?
        <p className="panel empty">Bạn chưa được phân quyền xem đề thi nào.</p> :
        <ExamResults key={selectedExam} examId={selectedExam} exams={exams} onExamChange={setSelectedExam} />)}
    </div>
  );
}

function ExamResults({ examId, exams, onExamChange }: {
  examId: string; exams: Exam[]; onExamChange: (id: string) => void;
}) {
  const toast = useToast();
  const [snapshot, setSnapshot] = useState<{ attempts: Attempt[]; at: string }>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<ResultFilter>("all");
  const [sessionId, setSessionId] = useState("");
  const active = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    if (active.current) return;
    const controller = new AbortController();
    active.current = controller;
    setLoading(true);
    try {
      const { results } = await dashboardRequest<{ results: Attempt[] }>(
        `exams/${encodeURIComponent(examId)}/results`, { signal: controller.signal },
      );
      if (controller.signal.aborted) return;
      setSnapshot({ attempts: results, at: new Date().toISOString() });
      setError("");
    } catch (failure) {
      if (!controller.signal.aborted) {
        setError(failure instanceof Error ? failure.message : "Không thể tải kết quả.");
      }
    } finally {
      if (!controller.signal.aborted) {
        active.current = null;
        setLoading(false);
      }
    }
  }, [examId]);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5000);
    return () => {
      window.clearInterval(timer);
      active.current?.abort();
      active.current = null;
    };
  }, [refresh]);

  const attempts = snapshot?.attempts ?? [];
  const flagged = filterResults(attempts, "flagged").length;
  const live = attempts.filter((row) => row.status === "active").length;
  const visible = filterResults(attempts, filter);
  const selected = sessionId ? visible.find((row) => row.session_id === sessionId) : undefined;

  return (
    <div className="section-stack">
      <section className="panel filter-bar" aria-label="Bộ lọc kết quả">
        <label>Đề thi đang xem
          <select value={examId} onChange={(event) => onExamChange(event.target.value)}>
            {exams.map((exam) => <option key={exam.id} value={exam.id}>{exam.title}</option>)}
          </select>
        </label>
        <label>Lọc theo cảnh báo
          <select value={filter} onChange={(event) => setFilter(event.target.value as ResultFilter)}>
            <option value="all">Tất cả phiên ({attempts.length})</option>
            <option value="flagged">Có cảnh báo ({flagged})</option>
            <option value="normal">Không có cảnh báo ({attempts.length - flagged})</option>
          </select>
        </label>
        <div className="filter-actions">
          <button className="button secondary" disabled={loading} onClick={() => void refresh()}>
            <RefreshCw size={16} className={loading ? "spin" : undefined} aria-hidden /> Làm mới
          </button>
          <button className="button secondary" disabled={!visible.length}
            onClick={() => {
              downloadFile(`ket-qua-${examId}.csv`, buildResultsCsv(visible), "text/csv;charset=utf-8");
              toast.success(`Đã xuất bảng điểm CSV (${visible.length} phiên).`);
            }}>
            <Download size={16} aria-hidden /> Xuất CSV
          </button>
        </div>
      </section>
      {error && <p className="notice error" role="alert"><AlertCircle size={18} aria-hidden />
        {error}{snapshot ? " Đang hiển thị dữ liệu lần tải thành công gần nhất." : ""}
      </p>}
      {!snapshot && !error && <p className="panel empty" role="status">Đang tải kết quả phiên thi…</p>}
      {snapshot && <>
        <dl className="kpi-grid" aria-label="Tóm tắt kết quả">
          <div className="panel kpi"><dt>Tổng số phiên</dt><dd>{attempts.length}</dd></div>
          <div className="panel kpi"><dt>Đang thi</dt><dd className="brand-text">{live}</dd></div>
          <div className="panel kpi"><dt>Đã chốt</dt><dd className="success-text">{attempts.length - live}</dd></div>
          <div className="panel kpi"><dt>Phiên có cảnh báo</dt><dd className="review-text">{flagged}</dd></div>
        </dl>
        <section className="panel table-panel" aria-labelledby="attempt-heading">
          <header className="panel-heading">
            <h2 id="attempt-heading">Danh sách phiên thi</h2>
            <div className="panel-heading-actions">
              {snapshot && <span className="pill">Cập nhật: {formatTime(snapshot.at).slice(11)}</span>}
              {visible.length > 0 && <p>Chọn chi tiết để xem căn cứ cảnh báo</p>}
            </div>
          </header>
          {visible.length === 0 ? <p className="empty">{
            attempts.length ? "Không có phiên khớp bộ lọc." : "Đề thi này chưa có phiên."
          }</p> : <div className="table-scroll compact-table" tabIndex={0} aria-label="Bảng kết quả phiên thi">
            <table>
              <thead><tr><th scope="col">Mã thí sinh</th><th scope="col">Trạng thái</th><th scope="col">Điểm bài</th>
                <th scope="col">Điểm bất thường</th><th scope="col">Giờ chốt (UTC+7)</th><th scope="col">Rà soát</th></tr></thead>
              <tbody>{visible.map((row) => <tr key={row.session_id} data-selected={row.session_id === selected?.session_id}>
                <th scope="row">{row.student_id}</th>
                <td><span className={`pill ${row.status}`}>{statusLabel[row.status]}</span></td>
                <td>{scoreLabel(row)}</td>
                <td><span className={`pill ${row.anomaly_score ? "review" : ""}`}>{row.anomaly_score} / 4</span></td>
                <td>{formatTime(row.closed_at)}</td>
                <td className="cell-actions"><button className={`button table-button ${row.session_id === selected?.session_id ? "is-active" : ""}`} onClick={() => {
                    if (row.session_id === selected?.session_id) {
                      setSessionId("");
                      return;
                    }
                    setSessionId(row.session_id);
                    setTimeout(() => {
                      document.getElementById("review-detail")?.scrollIntoView({ behavior: "smooth", block: "nearest" });
                    }, 40);
                  }}
                  aria-pressed={row.session_id === selected?.session_id} aria-controls="review-detail"
                  aria-label={`Chi tiết phiên ${row.session_id} của ${row.student_id}`}>
                  {row.session_id === selected?.session_id ? "Đang xem" : "Chi tiết"}
                </button></td>
              </tr>)}</tbody>
            </table>
          </div>}
        </section>
        {selected && <ReviewDetails attempt={selected} onClose={() => setSessionId("")} onRevoked={() => void refresh()} />}
      </>}
    </div>
  );
}

function ReviewDetails({ attempt, onClose, onRevoked }: { attempt: Attempt; onClose: () => void; onRevoked: () => void }) {
  const toast = useToast();
  const [revoking, setRevoking] = useState(false);
  const [reason, setReason] = useState("");
  const [showRevoke, setShowRevoke] = useState(false);

  async function submitRevoke() {
    if (reason.trim().length < 3) {
      toast.error("Hãy nhập lý do thu hồi ít nhất 3 ký tự.");
      return;
    }
    setRevoking(true);
    try {
      await dashboardRequest(
        `sessions/${encodeURIComponent(attempt.session_id)}/revoke`,
        postJson({ reason: reason.trim() }),
      );
      setReason("");
      setShowRevoke(false);
      toast.success(`Đã thu hồi phiên thi của ${attempt.student_id} và vô hiệu hóa token tức thì.`);
      onRevoked();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Không thể thu hồi phiên thi.");
    } finally {
      setRevoking(false);
    }
  }

  return (
    <section className="panel review-panel" id="review-detail" aria-labelledby="review-heading">
      <header className="panel-heading">
        <div><h2 id="review-heading">Chi tiết rà soát phiên <span className="brand-text">{attempt.student_id}</span></h2>
          <p>Mã phiên: {attempt.session_id}{attempt.revoke_reason ? ` · Lý do thu hồi: ${attempt.revoke_reason}` : ""}</p></div>
        <div className="panel-heading-actions">
          <span className={`pill ${attempt.anomaly_score ? "review" : ""}`}>Điểm bất thường: {attempt.anomaly_score} / 4</span>
          {attempt.status === "active" && !showRevoke && (
            <button type="button" className="button secondary table-button" onClick={() => setShowRevoke(true)}>
              <ShieldOff size={15} aria-hidden /> Thu hồi phiên
            </button>
          )}
          <button type="button" className="button secondary table-button" onClick={onClose} aria-label="Đóng chi tiết phiên">
            <X size={15} aria-hidden /> Đóng
          </button>
        </div>
      </header>
      {attempt.status === "active" && showRevoke && (
        <div className="form-panel" style={{ borderBottom: "1px solid var(--outline)" }}>
          <div className="filter-bar" style={{ padding: 0 }}>
            <label style={{ gridColumn: "1 / span 2" }}>Lý do thu hồi phiên khẩn cấp
              <input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={300}
                placeholder="VD: Phát hiện vi phạm quy chế hoặc sự cố thiết bị" disabled={revoking} />
            </label>
            <div className="filter-actions">
              <button type="button" className="button secondary" disabled={revoking} onClick={() => setShowRevoke(false)}>Hủy</button>
              <button type="button" className="button primary" disabled={revoking} onClick={() => void submitRevoke()}>
                {revoking ? "Đang thu hồi…" : "Xác nhận thu hồi"}
              </button>
            </div>
          </div>
        </div>
      )}
      <div className="rule-grid">
        {Object.entries(ruleLabels).map(([code, title]) => {
          const warning = attempt.warnings.find((item) => item.rule === code);
          return <article key={code} className={`rule ${warning ? "triggered" : ""}`}>
            <div><h3><span>{code}</span> {title}</h3><span className={`pill ${warning ? "review" : ""}`}>
              {warning ? "Có cảnh báo" : "Không có cảnh báo"}</span></div>
            {warning && <><p>{warning.reason}</p><p>Quan sát: <strong>{warning.observed}</strong> · Ngưỡng: {warning.threshold}</p></>}
          </article>;
        })}
      </div>
    </section>
  );
}
