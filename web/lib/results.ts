export type Exam = { id: string; title: string; duration_seconds: number };
export type Warning = { rule: string; reason: string; observed: number | string; threshold: string };
export type Attempt = {
  session_id: string; student_id: string; status: "active" | "submitted" | "expired" | "revoked";
  score: number | null; total_questions: number; started_at: string; deadline_at: string;
  closed_at: string | null; revoke_reason?: string | null; anomaly_score: number; warnings: Warning[];
};
export type ResultFilter = "all" | "flagged" | "normal";
export const statusLabel = { active: "Đang thi", submitted: "Đã nộp", expired: "Hết giờ", revoked: "Đã thu hồi" };
export const ruleLabels = {
  R01: "Trả lời quá nhanh", R02: "Đổi đáp án nhiều", R03: "Rời ứng dụng", R04: "Dấu hiệu root",
};
const format = new Intl.DateTimeFormat("vi-VN", {
  timeZone: "Asia/Ho_Chi_Minh", hourCycle: "h23",
  day: "2-digit", month: "2-digit", year: "numeric",
  hour: "2-digit", minute: "2-digit", second: "2-digit",
});

export function formatTime(value: string | null): string {
  if (!value) return "—";
  const parts = Object.fromEntries(format.formatToParts(new Date(value)).map(({ type, value }) => [type, value]));
  return `${parts.day}/${parts.month}/${parts.year} ${parts.hour}:${parts.minute}:${parts.second}`;
}

export function filterResults(attempts: Attempt[], filter: ResultFilter): Attempt[] {
  if (filter === "all") return attempts;
  return attempts.filter((attempt) => (attempt.warnings.length > 0) === (filter === "flagged"));
}

export function scoreLabel(attempt: Attempt): string {
  return attempt.score === null ? "—" : `${attempt.score}/${attempt.total_questions}`;
}

export function buildResultsCsv(attempts: Attempt[]): string {
  const header = ["Thí sinh", "Phiên", "Trạng thái", "Điểm", "Bắt đầu (UTC+7)", "Hạn nộp (UTC+7)", "Kết thúc (UTC+7)", "Điểm bất thường", "Quy tắc cảnh báo"];
  const rows = attempts.map((attempt) => [
    attempt.student_id, attempt.session_id, statusLabel[attempt.status], scoreLabel(attempt),
    formatTime(attempt.started_at), formatTime(attempt.deadline_at), formatTime(attempt.closed_at),
    attempt.anomaly_score, attempt.warnings.map((warning) => warning.rule).join(", ") || "Không",
  ]);
  return "\uFEFF" + [header, ...rows].map((row) => row.map((cell) => {
    const value = String(cell);
    const safe = typeof cell === "string" && /^[\t\r\n]|^\s*[=+\-@]/.test(value) ? "'" + value : value;
    return /[",\r\n]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
  }).join(",")).join("\r\n") + "\r\n";
}
