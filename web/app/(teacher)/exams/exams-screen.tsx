"use client";

import Link from "next/link";
import { Activity, BookOpen, CalendarClock, Check, Eye, Lock, Pencil, Play, Plus, Square, Trash2, Users, X } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { dashboardRequest, patchJson, putJson } from "@/lib/client";
import { addMinutesToVnDateTime, toVnDateTimeInput, validateScheduleWindow, type ExamStatus, type Question } from "@/lib/questions";
import { formatTime } from "@/lib/results";
import { useToast } from "../toast-provider";

type QuestionDraftEditor = {
  index: number | null;
  text: string;
  choices: string[];
  correctIndex: number;
  error: string;
};

function blankQuestionEditor(): QuestionDraftEditor {
  return { index: null, text: "", choices: ["", "", "", ""], correctIndex: 0, error: "" };
}

type ExamSummary = {
  id: string;
  title: string;
  duration_seconds: number;
  max_attempts?: number;
  status?: ExamStatus;
  effective_status?: ExamStatus;
  opens_at?: string | null;
  closes_at?: string | null;
  question_count?: number;
  session_count?: number;
  assigned_count?: number;
};

type ManagedQuestion = {
  id: string;
  text: string;
  choices: string[];
  correct_index: number;
};

type ExamManageDetail = {
  id: string;
  title: string;
  duration_seconds: number;
  max_attempts: number;
  status: ExamStatus;
  effective_status?: ExamStatus;
  opens_at?: string | null;
  closes_at?: string | null;
  question_count: number;
  session_count: number;
  assigned_students: string[];
  questions: ManagedQuestion[];
};

type ExamFilter = "all" | "draft" | "scheduled" | "published" | "closed" | "deletable";

const statusLabel: Record<ExamStatus, string> = {
  draft: "Bản nháp",
  scheduled: "Chờ mở",
  published: "Đang mở thi",
  closed: "Đã đóng",
};

function resolvedStatus(exam: { status?: ExamStatus; effective_status?: ExamStatus }): ExamStatus {
  return exam.effective_status ?? exam.status ?? "published";
}

function shortVnDate(iso: string | null | undefined): string {
  if (!iso) return "";
  const full = formatTime(iso); // dd/mm/yyyy HH:MM:SS
  if (full.length < 16) return full;
  return `${full.slice(11, 16)} ${full.slice(0, 5)}`;
}

function sameQuestionList(original: ManagedQuestion[], draft: Question[]): boolean {
  if (original.length !== draft.length) return false;
  return original.every((q, idx) => {
    const d = draft[idx];
    if (!d) return false;
    if (q.text !== d.text || q.correct_index !== d.correct_index) return false;
    if (q.choices.length !== d.choices.length) return false;
    return q.choices.every((c, cIdx) => c === d.choices[cIdx]);
  });
}

function sameStringSet(a: string[], b: string[]): boolean {
  if (a.length !== b.length) return false;
  const setA = new Set(a);
  return b.every((item) => setA.has(item));
}

export default function ExamsScreen() {
  const toast = useToast();
  const [exams, setExams] = useState<ExamSummary[]>([]);
  const [allStudents, setAllStudents] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<ExamFilter>("all");

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detail, setDetail] = useState<ExamManageDetail | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [sideTab, setSideTab] = useState<"assign" | "schedule">("assign");
  const [opensDraft, setOpensDraft] = useState("");
  const [closesDraft, setClosesDraft] = useState("");
  const [savingSchedule, setSavingSchedule] = useState(false);
  const [assignedDraft, setAssignedDraft] = useState<string[]>([]);
  const [assignSearch, setAssignSearch] = useState("");
  const [savingAssign, setSavingAssign] = useState(false);
  const [updatingStatusId, setUpdatingStatusId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  const [editTitle, setEditTitle] = useState("");
  const [editMinutes, setEditMinutes] = useState(20);
  const [editMaxAttempts, setEditMaxAttempts] = useState(1);
  const [editQuestions, setEditQuestions] = useState<Question[]>([]);
  const [questionEditor, setQuestionEditor] = useState<QuestionDraftEditor | null>(null);
  const [savingExam, setSavingExam] = useState(false);
  const detailRef = useRef<HTMLElement>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setLoadError("");
    try {
      const [examRes, studentRes] = await Promise.all([
        dashboardRequest<{ exams: ExamSummary[] }>("exams"),
        dashboardRequest<{ students: string[] }>("students"),
      ]);
      setExams(examRes.exams);
      setAllStudents(studentRes.students);
    } catch (failure) {
      setLoadError(failure instanceof Error ? failure.message : "Không thể tải danh sách đề thi.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  async function inspectExam(examId: string) {
    if (selectedId === examId && detail) {
      setSelectedId(null);
      setDetail(null);
      setEditMode(false);
      setQuestionEditor(null);
      return;
    }
    setSelectedId(examId);
    setDetail(null);
    setEditMode(false);
    setQuestionEditor(null);
    setDetailLoading(true);
    setAssignSearch("");
    setConfirmDeleteId(null);
    setTimeout(() => {
      detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 40);
    try {
      const data = await dashboardRequest<ExamManageDetail>(`exams/${encodeURIComponent(examId)}/manage`);
      setDetail(data);
      setAssignedDraft(data.assigned_students);
      setOpensDraft(toVnDateTimeInput(data.opens_at));
      setClosesDraft(toVnDateTimeInput(data.closes_at));
      setTimeout(() => {
        detailRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      }, 40);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể tải chi tiết đề thi.");
    } finally {
      setDetailLoading(false);
    }
  }

  function startEditExam() {
    if (!detail) return;
    if (detail.session_count > 0) {
      toast.error(
        `Không thể sửa nội dung đề "${detail.title}" vì đã có ${detail.session_count} phiên thi — hệ thống khóa nội dung để bảo toàn tính toàn vẹn biên nhận điểm.`,
      );
      return;
    }
    setEditTitle(detail.title);
    setEditMinutes(Math.max(1, Math.round(detail.duration_seconds / 60)));
    setEditMaxAttempts(detail.max_attempts || 1);
    setEditQuestions(
      detail.questions.map((q) => ({
        text: q.text,
        choices: [...q.choices],
        correct_index: q.correct_index,
      })),
    );
    setQuestionEditor(null);
    setEditMode(true);
  }

  function cancelEditExam() {
    setEditMode(false);
    setQuestionEditor(null);
  }

  function openEditQuestionRow(index: number) {
    const q = editQuestions[index];
    if (!q) return;
    setQuestionEditor({
      index,
      text: q.text,
      choices: [...q.choices],
      correctIndex: q.correct_index,
      error: "",
    });
  }

  function deleteEditQuestionRow(index: number) {
    if (editQuestions.length <= 1) {
      toast.error("Đề thi phải có ít nhất 1 câu hỏi.");
      return;
    }
    setEditQuestions((prev) => prev.filter((_, i) => i !== index));
    if (questionEditor?.index === index) setQuestionEditor(null);
    else if (questionEditor?.index !== null && questionEditor && questionEditor.index > index) {
      setQuestionEditor({ ...questionEditor, index: questionEditor.index - 1 });
    }
  }

  function saveQuestionEditorRow() {
    if (!questionEditor) return;
    const text = questionEditor.text.trim();
    if (!text) {
      setQuestionEditor({ ...questionEditor, error: "Vui lòng nhập nội dung câu hỏi." });
      return;
    }
    const cleaned: string[] = [];
    let mappedCorrect = -1;
    questionEditor.choices.forEach((raw, idx) => {
      const c = raw.trim();
      if (c) {
        if (idx === questionEditor.correctIndex) mappedCorrect = cleaned.length;
        cleaned.push(c);
      }
    });
    if (cleaned.length < 2) {
      setQuestionEditor({ ...questionEditor, error: "Mỗi câu hỏi cần ít nhất 2 lựa chọn có nội dung." });
      return;
    }
    if (mappedCorrect < 0) {
      setQuestionEditor({ ...questionEditor, error: "Hãy chọn đáp án đúng cho câu hỏi này." });
      return;
    }
    const nextItem: Question = { text, choices: cleaned, correct_index: mappedCorrect };
    setEditQuestions((prev) => {
      if (questionEditor.index === null) {
        if (prev.length >= 100) return prev;
        return [...prev, nextItem];
      }
      return prev.map((item, i) => (i === questionEditor.index ? nextItem : item));
    });
    setQuestionEditor(null);
  }

  const hasExamChanges = Boolean(
    detail &&
      editMode &&
      (editTitle.trim() !== detail.title ||
        Math.round(Number(editMinutes)) * 60 !== detail.duration_seconds ||
        Math.round(Number(editMaxAttempts)) !== (detail.max_attempts || 1) ||
        !sameQuestionList(detail.questions, editQuestions)),
  );
  const hasAssignChanges = Boolean(detail && !sameStringSet(detail.assigned_students, assignedDraft));
  const hasScheduleChanges = Boolean(
    detail &&
      (opensDraft !== toVnDateTimeInput(detail.opens_at) ||
        closesDraft !== toVnDateTimeInput(detail.closes_at)),
  );

  async function saveExamContent() {
    if (!detail) return;
    if (!hasExamChanges) {
      toast.info("Chưa có thay đổi nào cần lưu.");
      return;
    }
    const trimmedTitle = editTitle.trim();
    if (!trimmedTitle) {
      toast.error("Tên đề thi không được để trống.");
      return;
    }
    const mins = Math.round(Number(editMinutes));
    const attempts = Math.round(Number(editMaxAttempts));
    if (!Number.isFinite(mins) || mins < 1 || mins > 240) {
      toast.error("Thời lượng phải từ 1 đến 240 phút.");
      return;
    }
    if (!Number.isFinite(attempts) || attempts < 1 || attempts > 10) {
      toast.error("Số lượt thi tối đa phải từ 1 đến 10.");
      return;
    }
    if (!editQuestions.length) {
      toast.error("Đề thi phải có ít nhất 1 câu hỏi.");
      return;
    }
    setSavingExam(true);
    try {
      const updated = await dashboardRequest<ExamManageDetail & { changed?: boolean }>(
        `exams/${encodeURIComponent(detail.id)}`,
        putJson({
          title: trimmedTitle,
          duration_seconds: mins * 60,
          max_attempts: attempts,
          questions: editQuestions,
        }),
      );
      setDetail(updated);
      setExams((prev) =>
        prev.map((item) =>
          item.id === updated.id
            ? {
                ...item,
                title: updated.title,
                duration_seconds: updated.duration_seconds,
                max_attempts: updated.max_attempts,
                question_count: updated.question_count,
              }
            : item,
        ),
      );
      setEditMode(false);
      setQuestionEditor(null);
      if (updated.changed === false) {
        toast.info("Nội dung đề thi không thay đổi.");
      } else {
        toast.success(`Đã cập nhật đề thi "${updated.title}" (${updated.question_count} câu) và ghi Audit Log.`);
      }
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể cập nhật nội dung đề thi.");
    } finally {
      setSavingExam(false);
    }
  }

  async function changeExamStatus(exam: ExamSummary, nextStatus: "published" | "closed") {
    setUpdatingStatusId(exam.id);
    try {
      const res = await dashboardRequest<{
        id: string;
        status: ExamStatus;
        effective_status?: ExamStatus;
        opens_at?: string | null;
        closes_at?: string | null;
      }>(
        `exams/${encodeURIComponent(exam.id)}/status`,
        patchJson({ status: nextStatus }),
      );
      const eff = resolvedStatus(res);
      setExams((prev) =>
        prev.map((item) =>
          item.id === res.id
            ? { ...item, status: res.status, effective_status: eff, opens_at: res.opens_at, closes_at: res.closes_at }
            : item,
        ),
      );
      if (detail?.id === res.id) {
        setDetail({ ...detail, status: res.status, effective_status: eff, opens_at: res.opens_at, closes_at: res.closes_at });
        setOpensDraft(toVnDateTimeInput(res.opens_at));
        setClosesDraft(toVnDateTimeInput(res.closes_at));
      }
      if (eff === "published") {
        toast.success(`Đã phát đề "${exam.title}" — thí sinh được phân công có thể vào thi ngay.`);
      } else {
        toast.success(`Đã đóng đề "${exam.title}" — chặn mở phiên mới (các phiên đang thi vẫn được nộp bài).`);
      }
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể cập nhật trạng thái ca thi.");
    } finally {
      setUpdatingStatusId(null);
    }
  }

  const scheduleCheck = validateScheduleWindow(opensDraft, closesDraft);

  function handleOpensDraftChange(nextValue: string) {
    setOpensDraft(nextValue);
    if (!nextValue.trim()) {
      setClosesDraft("");
    }
  }

  async function saveSchedule() {
    if (!detail) return;
    if (scheduleCheck.error) {
      toast.error(scheduleCheck.error);
      return;
    }
    const { opensIso, closesIso } = scheduleCheck;
    setSavingSchedule(true);
    try {
      const res = await dashboardRequest<{
        id: string;
        status: ExamStatus;
        effective_status?: ExamStatus;
        opens_at?: string | null;
        closes_at?: string | null;
      }>(
        `exams/${encodeURIComponent(detail.id)}/status`,
        patchJson({
          status: "published",
          update_schedule: true,
          opens_at: opensIso,
          closes_at: closesIso,
        }),
      );
      const eff = resolvedStatus(res);
      setDetail({ ...detail, status: res.status, effective_status: eff, opens_at: res.opens_at, closes_at: res.closes_at });
      setExams((prev) =>
        prev.map((item) =>
          item.id === res.id
            ? { ...item, status: res.status, effective_status: eff, opens_at: res.opens_at, closes_at: res.closes_at }
            : item,
        ),
      );
      if (eff === "scheduled" && res.opens_at) {
        toast.success(`Đã hẹn lịch mở đề "${detail.title}" tự động vào ${shortVnDate(res.opens_at)} (UTC+7).`);
      } else if (!res.opens_at && !res.closes_at) {
        toast.success(`Đã gỡ lịch hẹn giờ — đề "${detail.title}" đang mở thi bình thường.`);
      } else {
        toast.success(`Đã cập nhật lịch ca thi cho đề "${detail.title}".`);
      }
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể lưu lịch mở/đóng đề.");
    } finally {
      setSavingSchedule(false);
    }
  }

  async function saveAssignments() {
    if (!detail) return;
    setSavingAssign(true);
    try {
      const res = await dashboardRequest<{ exam_id: string; assigned_students: string[] }>(
        `exams/${encodeURIComponent(detail.id)}/assignments`,
        putJson({ student_ids: assignedDraft }),
      );
      setDetail({ ...detail, assigned_students: res.assigned_students });
      setExams((prev) =>
        prev.map((item) =>
          item.id === detail.id ? { ...item, assigned_count: res.assigned_students.length } : item,
        ),
      );
      toast.success(`Đã lưu phân công cho đề "${detail.title}" (${res.assigned_students.length} thí sinh).`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể cập nhật phân công thí sinh.");
    } finally {
      setSavingAssign(false);
    }
  }

  function requestDelete(exam: ExamSummary) {
    const count = exam.session_count ?? 0;
    if (count > 0) {
      setConfirmDeleteId(null);
      toast.error(
        `Không thể xóa đề "${exam.title}" (${exam.id}) vì đã có ${count} phiên thi — hệ thống khóa xóa để bảo toàn toàn vẹn dữ liệu và nhật ký chấm điểm.`,
      );
      return;
    }
    setConfirmDeleteId(exam.id);
  }

  async function confirmDelete(exam: ExamSummary) {
    setDeletingId(exam.id);
    try {
      await dashboardRequest<{ deleted: boolean }>(`exams/${encodeURIComponent(exam.id)}`, { method: "DELETE" });
      setExams((prev) => prev.filter((item) => item.id !== exam.id));
      setConfirmDeleteId(null);
      if (selectedId === exam.id) {
        setSelectedId(null);
        setDetail(null);
      }
      toast.success(`Đã xóa đề thi "${exam.title}" (${exam.id}) và ghi nhận vào Audit Log.`);
    } catch (failure) {
      toast.error(failure instanceof Error ? failure.message : "Không thể xóa đề thi.");
    } finally {
      setDeletingId(null);
    }
  }

  const query = search.trim().toLowerCase();
  const visibleExams = exams.filter((exam) => {
    const matchesText =
      !query || exam.id.toLowerCase().includes(query) || exam.title.toLowerCase().includes(query);
    if (!matchesText) return false;
    const st = resolvedStatus(exam);
    if (filter === "draft") return st === "draft";
    if (filter === "scheduled") return st === "scheduled";
    if (filter === "published") return st === "published";
    if (filter === "closed") return st === "closed";
    if (filter === "deletable") return (exam.session_count ?? 0) === 0;
    return true;
  });

  const publishedCount = exams.filter((e) => resolvedStatus(e) === "published").length;
  const scheduledCount = exams.filter((e) => resolvedStatus(e) === "scheduled").length;
  const draftCount = exams.filter((e) => resolvedStatus(e) === "draft").length;
  const closedCount = exams.filter((e) => resolvedStatus(e) === "closed").length;
  const deletableCount = exams.filter((e) => (e.session_count ?? 0) === 0).length;

  const visibleAssignStudents = allStudents.filter((sid) =>
    sid.toLowerCase().includes(assignSearch.trim().toLowerCase()),
  );
  const allAssigned = allStudents.length > 0 && assignedDraft.length === allStudents.length;

  return (
    <div className="section-stack">
      <header className="page-heading">
        <div>
          <h1>Quản lý đề thi</h1>
          <p>Kiểm soát vòng đời ca thi (Nháp, Hẹn giờ tự động, Phát đề, Đóng đề), xem câu hỏi &amp; đáp án và chuyển nhanh sang giám sát.</p>
        </div>
        <div className="page-heading-meta">
          <span className="pill published">{publishedCount} đang mở thi</span>
          {scheduledCount > 0 && <span className="pill scheduled">{scheduledCount} chờ mở</span>}
          {draftCount > 0 && <span className="pill draft">{draftCount} bản nháp</span>}
        </div>
      </header>

      {loadError && !exams.length && (
        <div className="notice error" role="alert">
          <span>{loadError}</span>
          <button type="button" className="button secondary" onClick={() => void loadList()}>Thử lại</button>
        </div>
      )}

      <section className="panel filter-bar-2" aria-label="Tìm kiếm và lọc đề thi">
        <label>Tìm theo mã đề hoặc tên đề thi
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="VD: atbmtt-mat-ma-hoc hoặc Mật mã học…"
          />
        </label>
        <label>Lọc theo trạng thái
          <select value={filter} onChange={(e) => setFilter(e.target.value as ExamFilter)}>
            <option value="all">Tất cả đề ({exams.length})</option>
            <option value="published">Đang mở thi ({publishedCount})</option>
            <option value="scheduled">Chờ mở theo lịch ({scheduledCount})</option>
            <option value="draft">Bản nháp — chưa phát ({draftCount})</option>
            <option value="closed">Đã đóng ({closedCount})</option>
            <option value="deletable">Chưa có phiên — có thể xóa ({deletableCount})</option>
          </select>
        </label>
      </section>

      <section className="panel table-panel" aria-labelledby="exam-list-heading">
        <header className="panel-heading">
          <h2 id="exam-list-heading"><BookOpen size={18} aria-hidden /> Danh sách đề thi</h2>
          <div className="panel-heading-actions">
            <span className="pill">{visibleExams.length}/{exams.length} đề</span>
          </div>
        </header>
        {loading && !exams.length ? (
          <p className="empty" role="status">Đang tải danh sách đề thi…</p>
        ) : visibleExams.length ? (
          <div className="table-scroll compact-table" tabIndex={0} aria-label="Bảng danh sách đề thi">
            <table>
              <thead>
                <tr>
                  <th scope="col">Mã đề</th>
                  <th scope="col">Tên đề thi</th>
                  <th scope="col">Trạng thái</th>
                  <th scope="col">Thời lượng</th>
                  <th scope="col">Câu hỏi</th>
                  <th scope="col">Phân công</th>
                  <th scope="col">Phiên thi</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>
                {visibleExams.map((exam) => {
                  const st = resolvedStatus(exam);
                  const hasSessions = (exam.session_count ?? 0) > 0;
                  const isSelected = selectedId === exam.id;
                  const isConfirmingDelete = confirmDeleteId === exam.id;
                  const isStatusBusy = updatingStatusId === exam.id;
                  return (
                    <tr key={exam.id} data-selected={isSelected ? "true" : undefined}>
                      <th scope="row" className="cell-nowrap">{exam.id}</th>
                      <td>{exam.title}</td>
                      <td className="cell-nowrap">
                        <span className={`pill ${st}`}>{statusLabel[st]}</span>
                        {st === "scheduled" && exam.opens_at && (
                          <span className="schedule-hint">Mở: {shortVnDate(exam.opens_at)}</span>
                        )}
                      </td>
                      <td className="cell-nowrap">{Math.round(exam.duration_seconds / 60)} phút</td>
                      <td className="cell-nowrap">{exam.question_count ?? "—"}</td>
                      <td className="cell-nowrap">{exam.assigned_count ?? "—"}</td>
                      <td className="cell-nowrap">
                        <span className={`pill ${hasSessions ? "active" : ""}`}>
                          {exam.session_count ?? 0} phiên
                        </span>
                      </td>
                      <td className="cell-actions">
                        <div className="row-actions">
                          {st === "published" ? (
                            <button
                              type="button"
                              className="button table-button action-slot-status"
                              disabled={isStatusBusy}
                              onClick={() => void changeExamStatus(exam, "closed")}
                              aria-label={`Đóng đề ${exam.id}`}
                            >
                              <Square size={13} aria-hidden /> {isStatusBusy ? "Đang lưu…" : "Đóng đề"}
                            </button>
                          ) : (
                            <button
                              type="button"
                              className="button table-button success-text action-slot-status"
                              disabled={isStatusBusy}
                              onClick={() => void changeExamStatus(exam, "published")}
                              aria-label={`Phát đề ${exam.id}`}
                            >
                              <Play size={13} aria-hidden /> {isStatusBusy ? "Đang mở…" : "Phát đề"}
                            </button>
                          )}
                          <Link
                            href={`/results?exam=${encodeURIComponent(exam.id)}`}
                            className="button table-button action-slot-monitor"
                            aria-label={`Giám sát đề ${exam.id}`}
                          >
                            <Activity size={14} aria-hidden /> Giám sát
                          </Link>
                          <button
                            type="button"
                            className={`button table-button action-slot-detail ${isSelected ? "is-active" : ""}`}
                            onClick={() => void inspectExam(exam.id)}
                            aria-pressed={isSelected}
                            aria-label={`Xem đề ${exam.id}`}
                          >
                            <Eye size={14} aria-hidden /> {isSelected ? "Đang xem" : "Chi tiết"}
                          </button>
                          {isConfirmingDelete ? (
                            <>
                              <button
                                type="button"
                                className="button primary table-confirm"
                                disabled={deletingId === exam.id}
                                onClick={() => void confirmDelete(exam)}
                                aria-label={`Xác nhận xóa đề ${exam.id}`}
                              >
                                {deletingId === exam.id ? "Đang xóa…" : "Xác nhận xóa"}
                              </button>
                              <button
                                type="button"
                                className="button table-button"
                                disabled={deletingId === exam.id}
                                onClick={() => setConfirmDeleteId(null)}
                              >
                                Hủy
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className={`button table-button action-slot-delete ${hasSessions ? "muted" : "review-text"}`}
                              disabled={deletingId === exam.id}
                              title={hasSessions ? "Đề đã có phiên thi nên bị khóa xóa (bấm để xem giải thích)" : "Xóa đề thi chưa có phiên"}
                              onClick={() => requestDelete(exam)}
                              aria-label={`Xóa đề ${exam.id}`}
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
            {exams.length ? "Không có đề thi nào khớp bộ lọc tìm kiếm." : "Chưa có đề thi nào. Hãy chọn \"Tạo đề thi mới\" ở thanh bên trái để bắt đầu."}
          </p>
        )}
      </section>

      {selectedId && (
        <section ref={detailRef} className="detail-grid" aria-label="Chi tiết đề thi đã chọn">
          <div className="panel table-panel detail-card">
            <header className="panel-heading">
              <h2>{editMode ? `Chỉnh sửa đề thi · ${detail?.id ?? selectedId}` : `Chi tiết câu hỏi & đáp án đúng ${detail ? `· ${detail.title}` : `· ${selectedId}`}`}</h2>
              <div className="panel-heading-actions">
                {detail && <span className={`pill ${resolvedStatus(detail)}`}>{statusLabel[resolvedStatus(detail)]}</span>}
                {detail && <span className="pill">{editMode ? editQuestions.length : detail.question_count} câu</span>}
                {detail && !editMode && (
                  detail.session_count === 0 ? (
                    <button
                      type="button"
                      className="button secondary table-button"
                      onClick={startEditExam}
                      aria-label="Chỉnh sửa đề thi"
                    >
                      <Pencil size={14} aria-hidden /> Chỉnh sửa
                    </button>
                  ) : (
                    <span
                      className="pill"
                      title="Đề đã có phiên thi nên khóa sửa nội dung để bảo toàn tính toàn vẹn biên nhận điểm"
                    >
                      <Lock size={12} aria-hidden style={{ marginRight: 4 }} /> Khóa sửa nội dung
                    </span>
                  )
                )}
                <button
                  type="button"
                  className="button secondary table-button"
                  onClick={() => { setSelectedId(null); setDetail(null); setEditMode(false); setQuestionEditor(null); }}
                  aria-label="Đóng chi tiết đề thi"
                >
                  <X size={15} aria-hidden /> Đóng
                </button>
              </div>
            </header>
            {detailLoading ? (
              <p className="empty" role="status">Đang tải câu hỏi…</p>
            ) : detail && editMode ? (
              <>
                <div className="edit-exam-meta">
                  <label>Tên đề thi
                    <input
                      type="text"
                      value={editTitle}
                      maxLength={200}
                      disabled={savingExam}
                      onChange={(e) => setEditTitle(e.target.value)}
                    />
                  </label>
                  <label>Thời lượng (phút)
                    <input
                      type="number"
                      min={1}
                      max={240}
                      value={editMinutes}
                      disabled={savingExam}
                      onChange={(e) => setEditMinutes(Number(e.target.value))}
                    />
                  </label>
                  <label>Số lượt tối đa
                    <input
                      type="number"
                      min={1}
                      max={10}
                      value={editMaxAttempts}
                      disabled={savingExam}
                      onChange={(e) => setEditMaxAttempts(Number(e.target.value))}
                    />
                  </label>
                </div>
                {questionEditor ? (
                  <div className="inline-editor" role="region" aria-label="Biên soạn câu hỏi đề thi">
                    <div className="inline-editor-head">
                      <strong>{questionEditor.index === null ? "Thêm câu hỏi mới" : `Chỉnh sửa câu hỏi #${questionEditor.index + 1}`}</strong>
                    </div>
                    <label>Nội dung câu hỏi
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={questionEditor.text}
                        onChange={(e) => setQuestionEditor({ ...questionEditor, text: e.target.value, error: "" })}
                        placeholder="Nhập nội dung câu hỏi trắc nghiệm…"
                      />
                    </label>
                    <div className="choice-editor-list">
                      <span className="muted" style={{ fontSize: 12 }}>Chọn nút tròn bên trái để đánh dấu đáp án đúng (2–6 lựa chọn):</span>
                      {questionEditor.choices.map((choice, cIdx) => {
                        const letter = String.fromCharCode(65 + cIdx);
                        return (
                          <div className="choice-editor-row" key={cIdx}>
                            <input
                              type="radio"
                              name="manage-editor-correct"
                              checked={questionEditor.correctIndex === cIdx}
                              onChange={() => setQuestionEditor({ ...questionEditor, correctIndex: cIdx, error: "" })}
                              aria-label={`Chọn ${letter} là đáp án đúng`}
                            />
                            <span className="choice-letter">{letter}.</span>
                            <input
                              type="text"
                              maxLength={500}
                              value={choice}
                              aria-label={`Lựa chọn ${letter}`}
                              placeholder={`Nội dung phương án ${letter}`}
                              onChange={(e) => {
                                const next = [...questionEditor.choices];
                                next[cIdx] = e.target.value;
                                setQuestionEditor({ ...questionEditor, choices: next, error: "" });
                              }}
                            />
                            {questionEditor.choices.length > 2 && (
                              <button
                                type="button"
                                className="icon-button"
                                onClick={() => {
                                  const next = questionEditor.choices.filter((_, i) => i !== cIdx);
                                  const nextCorrect =
                                    questionEditor.correctIndex === cIdx
                                      ? 0
                                      : questionEditor.correctIndex > cIdx
                                        ? questionEditor.correctIndex - 1
                                        : questionEditor.correctIndex;
                                  setQuestionEditor({ ...questionEditor, choices: next, correctIndex: nextCorrect });
                                }}
                                aria-label={`Xóa lựa chọn ${letter}`}
                              >
                                <Trash2 size={15} aria-hidden />
                              </button>
                            )}
                          </div>
                        );
                      })}
                      {questionEditor.choices.length < 6 && (
                        <button
                          type="button"
                          className="button plain"
                          onClick={() => setQuestionEditor({ ...questionEditor, choices: [...questionEditor.choices, ""] })}
                        >
                          <Plus size={15} aria-hidden /> Thêm lựa chọn {String.fromCharCode(65 + questionEditor.choices.length)}
                        </button>
                      )}
                    </div>
                    {questionEditor.error && <p className="notice error" role="alert">{questionEditor.error}</p>}
                    <div className="form-actions">
                      <button type="button" className="button secondary" onClick={() => setQuestionEditor(null)}>Hủy</button>
                      <button type="button" className="button primary" onClick={saveQuestionEditorRow}>
                        <Check size={16} aria-hidden /> Lưu câu hỏi
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="table-scroll preview-table">
                    <table>
                      <thead>
                        <tr>
                          <th scope="col">STT</th>
                          <th scope="col">Nội dung câu hỏi</th>
                          <th scope="col">Đáp án đúng</th>
                          <th scope="col">Thao tác</th>
                        </tr>
                      </thead>
                      <tbody>
                        {editQuestions.map((q, idx) => (
                          <tr key={idx}>
                            <td className="cell-nowrap">{idx + 1}</td>
                            <td>
                              <strong>{q.text}</strong>
                              <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                                {q.choices.map((c, cIdx) => `${String.fromCharCode(65 + cIdx)}. ${c}`).join(" · ")}
                              </div>
                            </td>
                            <td>
                              <span className="answer-badge">
                                {String.fromCharCode(65 + q.correct_index)} · {q.choices[q.correct_index]}
                              </span>
                            </td>
                            <td className="cell-actions">
                              <div className="row-actions">
                                <button
                                  type="button"
                                  className="button table-button"
                                  disabled={savingExam}
                                  onClick={() => openEditQuestionRow(idx)}
                                  aria-label={`Sửa câu hỏi ${idx + 1}`}
                                >
                                  <Pencil size={13} aria-hidden /> Sửa
                                </button>
                                <button
                                  type="button"
                                  className="button table-button review-text"
                                  disabled={savingExam || editQuestions.length <= 1}
                                  onClick={() => deleteEditQuestionRow(idx)}
                                  aria-label={`Xóa câu hỏi ${idx + 1}`}
                                >
                                  <Trash2 size={13} aria-hidden /> Xóa
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
                <div className="edit-exam-bar">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={savingExam || Boolean(questionEditor) || editQuestions.length >= 100}
                    onClick={() => setQuestionEditor(blankQuestionEditor())}
                  >
                    <Plus size={15} aria-hidden /> Thêm câu hỏi
                  </button>
                  <div className="form-actions">
                    <button type="button" className="button secondary" disabled={savingExam} onClick={cancelEditExam}>
                      Hủy
                    </button>
                    <button
                      type="button"
                      className="button primary"
                      disabled={savingExam || !hasExamChanges || Boolean(questionEditor)}
                      title={
                        questionEditor
                          ? "Hãy bấm Lưu câu hỏi hoặc Hủy trước khi lưu đề"
                          : !hasExamChanges
                            ? "Chưa có thay đổi nào để lưu"
                            : undefined
                      }
                      onClick={() => void saveExamContent()}
                    >
                      <Check size={16} aria-hidden /> {savingExam ? "Đang lưu…" : "Lưu thay đổi"}
                    </button>
                  </div>
                </div>
              </>
            ) : detail ? (
              <div className="table-scroll preview-table">
                <table>
                  <thead>
                    <tr>
                      <th scope="col">STT</th>
                      <th scope="col">Nội dung câu hỏi</th>
                      <th scope="col">Đáp án đúng</th>
                    </tr>
                  </thead>
                  <tbody>
                    {detail.questions.map((q, idx) => (
                      <tr key={q.id}>
                        <td className="cell-nowrap">{idx + 1}</td>
                        <td>
                          <strong>{q.text}</strong>
                          <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>
                            {q.choices.map((c, cIdx) => `${String.fromCharCode(65 + cIdx)}. ${c}`).join(" · ")}
                          </div>
                        </td>
                        <td>
                          <span className="answer-badge">
                            {String.fromCharCode(65 + q.correct_index)} · {q.choices[q.correct_index]}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : (
              <p className="empty">Không thể hiển thị chi tiết đề thi.</p>
            )}
          </div>

          <div className="panel table-panel detail-card">
            <div className="detail-tabs" role="tablist" aria-label="Cài đặt đề thi">
              <button
                type="button"
                role="tab"
                className="detail-tab"
                aria-selected={sideTab === "assign"}
                onClick={() => setSideTab("assign")}
              >
                <Users size={15} aria-hidden /> Phân công {detail ? `(${assignedDraft.length})` : ""}
              </button>
              <button
                type="button"
                role="tab"
                className="detail-tab"
                aria-selected={sideTab === "schedule"}
                onClick={() => setSideTab("schedule")}
              >
                <CalendarClock size={15} aria-hidden /> Hẹn giờ tự động
              </button>
            </div>

            {!detail ? (
              <div className="detail-tab-body"><p className="muted">Đang tải cài đặt đề thi…</p></div>
            ) : sideTab === "assign" ? (
              <div className="detail-tab-body" role="tabpanel">
                <p className="muted" style={{ fontSize: 13 }}>
                  Chọn các thí sinh được phép nhìn thấy và mở phiên cho đề <strong>{detail.id}</strong>.
                </p>
                <label>Tìm theo mã thí sinh
                  <input
                    type="search"
                    value={assignSearch}
                    onChange={(e) => setAssignSearch(e.target.value)}
                    placeholder="VD: student1, sv01…"
                  />
                </label>
                <div>
                  <button
                    type="button"
                    className="button plain"
                    style={{ minHeight: 32, padding: "4px 6px" }}
                    onClick={() => setAssignedDraft(allAssigned ? [] : allStudents)}
                  >
                    {allAssigned ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                  </button>
                </div>
                <div className="student-list">
                  {visibleAssignStudents.map((sid) => (
                    <label className="checkbox-row" key={sid}>
                      <input
                        type="checkbox"
                        checked={assignedDraft.includes(sid)}
                        onChange={(e) => {
                          const checked = e.target.checked;
                          setAssignedDraft((prev) =>
                            checked ? [...prev, sid] : prev.filter((item) => item !== sid),
                          );
                        }}
                      />
                      {sid}
                    </label>
                  ))}
                  {!visibleAssignStudents.length && <p className="muted">Không tìm thấy thí sinh phù hợp.</p>}
                </div>
                <div className="detail-tab-footer">
                  <button
                    type="button"
                    className="button primary"
                    disabled={savingAssign || !hasAssignChanges}
                    title={!hasAssignChanges ? "Chưa có thay đổi phân công nào" : undefined}
                    onClick={() => void saveAssignments()}
                  >
                    <Check size={16} aria-hidden /> {savingAssign ? "Đang lưu…" : "Lưu phân công"}
                  </button>
                </div>
              </div>
            ) : (
              <div className="detail-tab-body" role="tabpanel">
                <p className="muted" style={{ fontSize: 13 }}>
                  Kiểm soát giờ mở đề và hạn chót vào phòng thi theo giờ máy chủ PostgreSQL (hiển thị <strong>UTC+7</strong>). Để trống nếu phát/đóng thủ công.
                </p>
                <label>Giờ tự động mở đề (UTC+7)
                  <input
                    type="datetime-local"
                    value={opensDraft}
                    onChange={(e) => handleOpensDraftChange(e.target.value)}
                    disabled={savingSchedule}
                  />
                </label>
                <div>
                  <label htmlFor="detail-closes-at">Giờ tự động đóng phòng thi (UTC+7)</label>
                  <input
                    id="detail-closes-at"
                    style={{ marginTop: 6 }}
                    type="datetime-local"
                    value={closesDraft}
                    min={scheduleCheck.minCloseLocal || undefined}
                    aria-invalid={scheduleCheck.error ? "true" : undefined}
                    onChange={(e) => setClosesDraft(e.target.value)}
                    disabled={!opensDraft.trim() || savingSchedule}
                  />
                  <div className="quick-offset-bar">
                    <span>Cho phép vào muộn:</span>
                    {[5, 10, 15].map((mins) => (
                      <button
                        key={mins}
                        type="button"
                        className="quick-chip"
                        disabled={!opensDraft.trim() || savingSchedule}
                        onClick={() => setClosesDraft(addMinutesToVnDateTime(opensDraft, mins))}
                      >
                        +{mins} phút
                      </button>
                    ))}
                  </div>
                  {scheduleCheck.error ? (
                    <p className="field-error" role="alert">{scheduleCheck.error}</p>
                  ) : !opensDraft.trim() ? (
                    <span className="muted" style={{ display: "block", fontSize: 12, marginTop: 6 }}>
                      Chọn giờ tự động mở đề trước để bật giờ tự động đóng phòng thi (tối thiểu +5 phút).
                    </span>
                  ) : (
                    <span className="muted" style={{ display: "block", fontSize: 12, marginTop: 6 }}>
                      Sau giờ này, thí sinh đã phân công sẽ không thể bắt đầu lượt thi mới; thí sinh đang làm bài vẫn làm hết đồng hồ.
                    </span>
                  )}
                </div>
                <div className="detail-tab-footer">
                  {(opensDraft || closesDraft) && (
                    <button
                      type="button"
                      className="button secondary"
                      disabled={savingSchedule}
                      onClick={() => { setOpensDraft(""); setClosesDraft(""); }}
                    >
                      Xóa lịch
                    </button>
                  )}
                  <button
                    type="button"
                    className="button primary"
                    disabled={savingSchedule || Boolean(scheduleCheck.error) || !hasScheduleChanges}
                    title={!hasScheduleChanges ? "Chưa có thay đổi lịch nào" : undefined}
                    onClick={() => void saveSchedule()}
                  >
                    <Check size={16} aria-hidden /> {savingSchedule ? "Đang lưu…" : "Lưu lịch"}
                  </button>
                </div>
              </div>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
