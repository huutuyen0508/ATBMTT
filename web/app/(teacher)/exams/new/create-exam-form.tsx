"use client";

import Link from "next/link";
import { CalendarClock, Check, Download, FileEdit, FileSpreadsheet, FileText, ListChecks, Pencil, Play, Plus, Trash2, UploadCloud, Users } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { dashboardRequest, downloadDashboardBinary, downloadFile, postJson } from "@/lib/client";
import {
  addMinutesToVnDateTime,
  parseQuestions,
  sampleCsv,
  sampleQuestions,
  validateScheduleWindow,
  type CreatedExam,
  type ExamInput,
  type Question,
} from "@/lib/questions";
import { useToast } from "../../toast-provider";

type UploadedSource = { name: string; format: "docx" | "xlsx" | "csv" | "json"; notes: string[] };
type StudentList = { state: "loading" | "ready" | "error"; ids: string[]; message?: string };
const emptyStudents: StudentList = { state: "loading", ids: [] };

const MAX_CLIENT_UPLOAD_BYTES = 1_048_576;

type DraftEditor = {
  index: number | null; // null = creating new question
  text: string;
  choices: string[];
  correctIndex: number;
  error: string;
};

function blankEditor(): DraftEditor {
  return { index: null, text: "", choices: ["", "", "", ""], correctIndex: 0, error: "" };
}

export default function CreateExamForm() {
  const toast = useToast();
  const [students, setStudents] = useState<StudentList>(emptyStudents);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [file, setFile] = useState<UploadedSource | null>(null);
  const [paste, setPaste] = useState("");
  const [questions, setQuestions] = useState<Question[]>([]);
  const [parseError, setParseError] = useState("");
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [created, setCreated] = useState<CreatedExam>();
  const [publishMode, setPublishMode] = useState<"published" | "scheduled" | "draft">("published");
  const [opensAtLocal, setOpensAtLocal] = useState("");
  const [closesAtLocal, setClosesAtLocal] = useState("");
  const [editor, setEditor] = useState<DraftEditor | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const readVersion = useRef(0);
  const requestInFlight = useRef(false);

  const loadStudents = useCallback(async (signal?: AbortSignal) => {
    setStudents(emptyStudents);
    try {
      const { students: ids } = await dashboardRequest<{ students: string[] }>("students", { signal });
      if (signal?.aborted) return;
      setStudents({ state: "ready", ids });
      setSelected(ids);
    } catch (error) {
      if (!signal?.aborted) setStudents({ state: "error", ids: [], message: error instanceof Error ? error.message : "Không thể tải danh sách thí sinh." });
    }
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    void loadStudents(controller.signal);
    return () => controller.abort();
  }, [loadStudents]);

  function applyPastedText(nextText: string) {
    setPaste(nextText);
    setFile(null);
    setFileError("");
    if (!nextText.trim()) {
      setQuestions([]);
      setParseError("");
      return;
    }
    const format = /^[\s\uFEFF]*[\[{]/.test(nextText) ? "json" : "csv";
    try {
      setQuestions(parseQuestions(nextText, format));
      setParseError("");
    } catch (failure) {
      setQuestions([]);
      setParseError(failure instanceof Error ? failure.message : "Không thể đọc câu hỏi.");
    }
  }

  async function readFile(item: File) {
    const version = ++readVersion.current;
    setFile(null);
    setFileError("");
    setParseError("");
    setEditor(null);
    setReading(true);
    try {
      const lower = item.name.toLowerCase();
      if (lower.endsWith(".docm") || lower.endsWith(".xlsm")) {
        throw new Error("Tệp chứa Macro (.docm/.xlsm) bị chặn vì lý do bảo mật. Hãy lưu lại thành .docx hoặc .xlsx.");
      }
      if (lower.endsWith(".doc") || lower.endsWith(".xls")) {
        throw new Error("Định dạng Office cũ (.doc/.xls) không được hỗ trợ. Hãy lưu lại thành .docx hoặc .xlsx.");
      }
      if (!/\.(docx|xlsx|csv|json)$/i.test(lower)) {
        throw new Error("Hãy chọn tệp Word (.docx), Excel (.xlsx), CSV hoặc JSON.");
      }
      if (item.size > MAX_CLIENT_UPLOAD_BYTES) {
        throw new Error("Kích thước tệp vượt quá giới hạn bảo mật 1 MB.");
      }

      if (lower.endsWith(".docx") || lower.endsWith(".xlsx")) {
        const formData = new FormData();
        formData.append("file", item);
        const imported = await dashboardRequest<{ format: "docx" | "xlsx"; questions: Question[]; notes: string[] }>(
          "import-questions",
          { method: "POST", body: formData },
        );
        if (version !== readVersion.current) return;
        setFile({ name: item.name, format: imported.format, notes: imported.notes ?? [] });
        setQuestions(imported.questions);
        setPaste("");
        toast.success(`Đã nhập ${imported.questions.length} câu hỏi từ "${item.name}".`);
      } else {
        const text = await item.text();
        if (version !== readVersion.current) return;
        const format = lower.endsWith(".json") ? "json" : "csv";
        const parsed = parseQuestions(text, format);
        setFile({ name: item.name, format, notes: [] });
        setQuestions(parsed);
        setPaste("");
        toast.success(`Đã nhập ${parsed.length} câu hỏi từ "${item.name}".`);
      }
    } catch (error) {
      if (version === readVersion.current) {
        const msg = error instanceof Error ? error.message : "Không thể đọc tệp.";
        setQuestions([]);
        setFileError(msg);
        toast.error(msg);
      }
    } finally {
      if (version === readVersion.current) setReading(false);
    }
  }

  function removeFile() {
    readVersion.current++;
    setReading(false);
    setFile(null);
    setFileError("");
    setParseError("");
    setQuestions([]);
    if (fileInput.current) fileInput.current.value = "";
  }

  function clearForm() {
    removeFile();
    setPaste("");
    setEditor(null);
    setPublishMode("published");
    setOpensAtLocal("");
    setClosesAtLocal("");
    setSelected(students.ids);
    setSearch("");
    setSubmitError("");
    setCreated(undefined);
  }

  function openNewQuestionEditor() {
    setFileError("");
    setParseError("");
    setEditor(blankEditor());
  }

  function openEditQuestion(index: number) {
    const q = questions[index];
    if (!q) return;
    setEditor({
      index,
      text: q.text,
      choices: [...q.choices],
      correctIndex: q.correct_index,
      error: "",
    });
  }

  function deleteQuestion(index: number) {
    setQuestions((prev) => prev.filter((_, i) => i !== index));
    if (editor?.index === index) setEditor(null);
  }

  function saveEditorQuestion() {
    if (!editor) return;
    const text = editor.text.trim();
    if (!text) {
      setEditor({ ...editor, error: "Vui lòng nhập nội dung câu hỏi." });
      return;
    }
    if ([...text].length > 1000) {
      setEditor({ ...editor, error: "Nội dung câu hỏi tối đa 1.000 ký tự." });
      return;
    }
    const cleanedChoices: string[] = [];
    let mappedCorrect = -1;
    editor.choices.forEach((choice, idx) => {
      const trimmed = choice.trim();
      if (trimmed) {
        if (idx === editor.correctIndex) mappedCorrect = cleanedChoices.length;
        cleanedChoices.push(trimmed);
      }
    });
    if (cleanedChoices.length < 2 || cleanedChoices.length > 6) {
      setEditor({ ...editor, error: "Mỗi câu hỏi cần có từ 2 đến 6 lựa chọn có nội dung." });
      return;
    }
    if (cleanedChoices.some((c) => [...c].length > 500)) {
      setEditor({ ...editor, error: "Mỗi lựa chọn tối đa 500 ký tự." });
      return;
    }
    if (mappedCorrect < 0) {
      setEditor({ ...editor, error: "Hãy chọn một phương án có nội dung làm đáp án đúng." });
      return;
    }
    const nextItem: Question = { text, choices: cleanedChoices, correct_index: mappedCorrect };
    setQuestions((prev) => {
      if (editor.index === null) {
        if (prev.length >= 100) return prev;
        return [...prev, nextItem];
      }
      return prev.map((item, i) => (i === editor.index ? nextItem : item));
    });
    setEditor(null);
  }

  async function handleDownloadTemplate(format: "docx" | "xlsx") {
    setFileError("");
    try {
      await downloadDashboardBinary(`templates/${format}`, `mau-de-thi.${format}`);
    } catch (error) {
      setFileError(error instanceof Error ? error.message : "Không thể tải tệp mẫu.");
    }
  }

  const scheduleCheck = validateScheduleWindow(opensAtLocal, closesAtLocal);
  const scheduleInvalid = publishMode === "scheduled" && Boolean(scheduleCheck.error);

  function handleOpensAtChange(nextValue: string) {
    setOpensAtLocal(nextValue);
    if (!nextValue.trim()) {
      setClosesAtLocal("");
    }
  }

  async function createExam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current || reading || students.state !== "ready" || fileError || !questions.length) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get("title") ?? "").trim();
    const id = String(values.get("examId") ?? "").trim();
    if (!title) {
      setSubmitError("Vui lòng nhập tên đề thi.");
      return;
    }

    let opensAtIso: string | null = null;
    let closesAtIso: string | null = null;
    if (publishMode === "scheduled") {
      if (!opensAtLocal.trim()) {
        const msg = "Hãy chọn giờ tự động mở đề (UTC+7) khi dùng chế độ hẹn giờ.";
        setSubmitError(msg);
        toast.error(msg);
        return;
      }
      if (scheduleCheck.error) {
        setSubmitError(scheduleCheck.error);
        toast.error(scheduleCheck.error);
        return;
      }
      opensAtIso = scheduleCheck.opensIso;
      closesAtIso = scheduleCheck.closesIso;
    }

    const body: ExamInput = {
      ...(id ? { id } : {}),
      title,
      duration_seconds: Number(values.get("minutes")) * 60,
      max_attempts: Number(values.get("maxAttempts") ?? 1),
      status: publishMode === "draft" ? "draft" : "published",
      ...(publishMode === "scheduled" ? { opens_at: opensAtIso, closes_at: closesAtIso } : {}),
      questions,
      student_ids: selected,
    };
    requestInFlight.current = true;
    setPending(true);
    setSubmitError("");
    setCreated(undefined);
    try {
      const result = await dashboardRequest<CreatedExam>("exams", postJson(body));
      setCreated(result);
      toast.success(`Đã tạo đề thi "${result.title}" (${result.question_count} câu · ${result.assigned_students.length} thí sinh).`);
      window.scrollTo({ top: 0, behavior: "smooth" });
    } catch (error) {
      const msg = error instanceof Error ? error.message : "Không thể tạo đề thi.";
      setSubmitError(msg);
      toast.error(msg);
    } finally {
      requestInFlight.current = false;
      setPending(false);
    }
  }

  const visibleStudents = students.ids.filter((id) => id.toLowerCase().includes(search.trim().toLowerCase()));
  const allSelected = students.ids.length > 0 && selected.length === students.ids.length;

  return <div className="section-stack">
    <header className="page-heading create-heading">
      <div><h1>Tạo đề thi mới</h1><p>Thiết lập thông tin đề, nhập từ Word/Excel/CSV/JSON hoặc soạn trực tiếp và phân công thí sinh.</p></div>
      <div className="page-heading-meta">
        <button type="button" className="button secondary" onClick={() => void handleDownloadTemplate("docx")}>
          <FileText size={16} aria-hidden /> Mẫu Word
        </button>
        <button type="button" className="button secondary" onClick={() => void handleDownloadTemplate("xlsx")}>
          <FileSpreadsheet size={16} aria-hidden /> Mẫu Excel
        </button>
        <button type="button" className="button secondary" onClick={() => downloadFile("mau-de-thi.csv", "\uFEFF" + sampleCsv, "text/csv;charset=utf-8")}>
          <Download size={16} aria-hidden /> Mẫu CSV
        </button>
        <button type="button" className="button secondary" onClick={() => downloadFile("mau-de-thi.json", JSON.stringify(sampleQuestions, null, 2), "application/json")}>
          <Download size={16} aria-hidden /> Mẫu JSON
        </button>
      </div>
    </header>
    {created && <section className="notice success created" role="status">
      <Check size={20} aria-hidden />
      <div><strong>Tạo đề thi thành công</strong><p>{created.title} · Mã {created.id} · {created.question_count} câu · {created.assigned_students.length} thí sinh{created.status === "draft" ? " · Bản nháp (chưa phát)" : ""}</p></div>
      <div className="filter-actions">
        <Link href="/exams" className="button secondary">Quản lý đề</Link>
        <Link href="/results" className="button secondary">Về kết quả</Link>
      </div>
    </section>}
    <form className="create-form" onSubmit={createExam} onReset={clearForm}>
      <fieldset disabled={pending} className="section-stack">
        <section className="panel form-panel" aria-labelledby="metadata-heading">
          <header className="form-section-head"><FileText size={19} aria-hidden /><h2 id="metadata-heading">Thông tin đề thi</h2></header>
          <div className="metadata-grid">
            <label>Mã đề <span className="muted">(tùy chọn)</span>
              <input name="examId" pattern="[a-z0-9][a-z0-9_\-]*" maxLength={64} placeholder="VD: atbmtt-giua-ky" />
            </label>
            <label>Tên đề thi
              <input name="title" maxLength={200} placeholder="VD: Kiểm tra giữa kỳ ATBMTT" required />
            </label>
            <label>Thời lượng (phút)
              <input type="number" name="minutes" min={1} max={240} defaultValue={20} required />
            </label>
            <label>Số lượt thi tối đa
              <input type="number" name="maxAttempts" min={1} max={10} defaultValue={1} required />
            </label>
          </div>
          <div className="publish-mode-section">
            <div className="publish-mode-head">
              <strong>Chế độ phát hành đề thi</strong>
              <span>
                {publishMode === "published"
                  ? "Thí sinh được phân công có thể vào thi ngay sau khi tạo."
                  : publishMode === "scheduled"
                    ? "Tự động mở đề và đóng cửa phòng thi theo giờ máy chủ PostgreSQL."
                    : "Lưu tạm ở trạng thái Nháp — ẩn hoàn toàn với thí sinh cho đến khi bạn bấm Phát đề."}
              </span>
            </div>
            <div className="segmented-control" role="group" aria-label="Chế độ phát hành đề thi">
              <button
                type="button"
                className="segmented-option"
                aria-pressed={publishMode === "published"}
                onClick={() => setPublishMode("published")}
              >
                <Play size={15} aria-hidden /> Phát đề ngay
              </button>
              <button
                type="button"
                className="segmented-option"
                aria-pressed={publishMode === "scheduled"}
                onClick={() => setPublishMode("scheduled")}
              >
                <CalendarClock size={15} aria-hidden /> Hẹn giờ mở tự động
              </button>
              <button
                type="button"
                className="segmented-option"
                aria-pressed={publishMode === "draft"}
                onClick={() => setPublishMode("draft")}
              >
                <FileEdit size={15} aria-hidden /> Lưu bản nháp
              </button>
            </div>
          </div>
          {publishMode === "scheduled" && (
            <div className="schedule-row">
              <label>Giờ tự động mở đề (UTC+7)
                <input
                  type="datetime-local"
                  value={opensAtLocal}
                  onChange={(e) => handleOpensAtChange(e.target.value)}
                  required
                />
              </label>
              <div>
                <label htmlFor="create-closes-at">Giờ tự động đóng phòng thi <span className="muted">(tùy chọn, UTC+7)</span></label>
                <input
                  id="create-closes-at"
                  style={{ marginTop: 6 }}
                  type="datetime-local"
                  value={closesAtLocal}
                  min={scheduleCheck.minCloseLocal || undefined}
                  disabled={!opensAtLocal.trim()}
                  aria-invalid={scheduleInvalid ? "true" : undefined}
                  onChange={(e) => setClosesAtLocal(e.target.value)}
                />
                <div className="quick-offset-bar">
                  <span>Cho phép vào muộn:</span>
                  {[5, 10, 15].map((mins) => (
                    <button
                      key={mins}
                      type="button"
                      className="quick-chip"
                      disabled={!opensAtLocal.trim()}
                      onClick={() => setClosesAtLocal(addMinutesToVnDateTime(opensAtLocal, mins))}
                    >
                      +{mins} phút
                    </button>
                  ))}
                  {closesAtLocal && (
                    <button type="button" className="quick-chip" onClick={() => setClosesAtLocal("")}>
                      Không giới hạn
                    </button>
                  )}
                </div>
                {scheduleInvalid ? (
                  <p className="field-error" role="alert">{scheduleCheck.error}</p>
                ) : !opensAtLocal.trim() ? (
                  <span className="muted" style={{ display: "block", fontSize: 12, marginTop: 4 }}>
                    Chọn giờ tự động mở đề trước để bật giờ tự động đóng phòng thi (tối thiểu +5 phút).
                  </span>
                ) : (
                  <span className="muted" style={{ display: "block", fontSize: 12, marginTop: 4 }}>
                    Sau giờ này, thí sinh đã phân công sẽ không thể bắt đầu lượt thi mới (người đang thi vẫn làm hết đồng hồ).
                  </span>
                )}
              </div>
            </div>
          )}
        </section>
        <div className="creation-columns">
          <section className="panel form-panel" aria-labelledby="upload-heading">
            <header className="form-section-head"><UploadCloud size={19} aria-hidden /><h2 id="upload-heading">Tải tệp câu hỏi</h2>
              <button className="button plain" type="button" onClick={() => { removeFile(); applyPastedText(sampleCsv); }}>Dùng dữ liệu mẫu</button>
            </header>
            <label className="file-drop" onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const item = event.dataTransfer.files[0];
                if (item && !pending) void readFile(item);
              }}>
              <input ref={fileInput} type="file" accept=".docx,.xlsx,.csv,.json" aria-label="Chọn tệp Word, Excel, CSV hoặc JSON"
                onChange={(event) => {
                  const item = event.target.files?.[0];
                  if (item) void readFile(item);
                }} />
              <UploadCloud size={28} aria-hidden />
              <strong>{reading ? "Đang phân tích và kiểm tra bảo mật tệp…" : file?.name ?? "Chọn tệp Word (.docx), Excel (.xlsx), CSV hoặc JSON"}</strong>
              <span>Hỗ trợ *A., dòng Đáp án:, gạch chân/tô đỏ trong Word · Chặn Macro/XXE/Zip Bomb (≤ 1 MB)</span>
            </label>
            {(file || fileError) && <button className="button plain" type="button" onClick={removeFile}>Bỏ tệp đã chọn</button>}
            {file?.notes.map((note, idx) => (
              <p className="notice success" key={idx}>{note}</p>
            ))}
            <label className="paste-label">Hoặc dán nội dung CSV/JSON
              <textarea value={paste} onChange={(event) => applyPastedText(event.target.value)} disabled={Boolean(file)}
                placeholder="Dán dữ liệu theo định dạng của tệp mẫu, hoặc bấm 'Thêm câu hỏi' ở bảng bên dưới để soạn trực tiếp" rows={4} />
            </label>
            {(fileError || parseError) && <p className="notice error" role="alert">{fileError || parseError}</p>}
          </section>
          <section className="panel form-panel" aria-labelledby="students-heading">
            <header className="form-section-head"><Users size={19} aria-hidden /><h2 id="students-heading">Phân công thí sinh</h2>
              {students.state === "ready" && <span className="pill">{selected.length} đã chọn</span>}
            </header>
            {students.state === "loading" && <p role="status" className="muted">Đang tải danh sách thí sinh…</p>}
            {students.state === "error" && <div className="notice error" role="alert">
              <span>{students.message}</span><button type="button" className="button secondary" onClick={() => void loadStudents()}>Thử lại</button>
            </div>}
            {students.state === "ready" && (students.ids.length ? <>
              <p className="muted" style={{ fontSize: 13 }}>Chỉ những thí sinh được chọn mới nhận đề thi.</p>
              <div className="student-search-head">
                <label htmlFor="create-student-search">Tìm theo mã thí sinh</label>
                <button
                  className="button plain"
                  type="button"
                  style={{ minHeight: 28, padding: "2px 6px", fontSize: 13 }}
                  onClick={() => setSelected(allSelected ? [] : students.ids)}
                >
                  {allSelected ? "Bỏ chọn tất cả" : "Chọn tất cả"}
                </button>
              </div>
              <input
                id="create-student-search"
                type="search"
                style={{ marginTop: 6 }}
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="VD: student1, sv01…"
              />
              <div className="student-list">
                {visibleStudents.map((id) => <label className="checkbox-row" key={id}>
                  <input type="checkbox" checked={selected.includes(id)} onChange={(event) => {
                    const checked = event.target.checked;
                    setSelected((previous) => checked ? [...previous, id] : previous.filter((value) => value !== id));
                  }} />{id}
                </label>)}
                {!visibleStudents.length && <p className="muted">Không tìm thấy thí sinh phù hợp.</p>}
              </div>
              {!selected.length && <p className="notice warning">Đề sẽ được tạo với danh sách phân công trống.</p>}
            </> : <p className="muted">Chưa có tài khoản thí sinh có thể phân công.</p>)}
          </section>
        </div>

        <section className="panel table-panel" aria-labelledby="preview-heading">
          <header className="panel-heading">
            <h2 id="preview-heading"><ListChecks size={18} aria-hidden /> Xem trước &amp; soạn câu hỏi
              {questions.length > 0 && <span className="pill">{questions.length} câu hỏi</span>}
            </h2>
            <button
              type="button"
              className="button secondary"
              onClick={openNewQuestionEditor}
              disabled={questions.length >= 100}
            >
              <Plus size={16} aria-hidden /> Thêm câu hỏi
            </button>
          </header>

          {editor && (
            <div className="inline-editor" role="region" aria-label="Biên soạn câu hỏi trực tiếp">
              <div className="inline-editor-head">
                <strong>{editor.index === null ? "Soạn câu hỏi mới" : `Chỉnh sửa câu hỏi #${editor.index + 1}`}</strong>
              </div>
              <label>Nội dung câu hỏi
                <textarea
                  rows={2}
                  maxLength={1000}
                  value={editor.text}
                  onChange={(e) => setEditor({ ...editor, text: e.target.value, error: "" })}
                  placeholder="Nhập nội dung câu hỏi trắc nghiệm…"
                />
              </label>
              <div className="choice-editor-list">
                <span className="muted">Chọn nút tròn bên trái phương án để đánh dấu <strong>đáp án đúng</strong> (2–6 lựa chọn):</span>
                {editor.choices.map((choice, idx) => {
                  const letter = String.fromCharCode(65 + idx);
                  return (
                    <div className="choice-editor-row" key={idx}>
                      <input
                        type="radio"
                        name="editorCorrectChoice"
                        checked={editor.correctIndex === idx}
                        onChange={() => setEditor({ ...editor, correctIndex: idx, error: "" })}
                        aria-label={`Chọn đáp án ${letter} là đáp án đúng`}
                      />
                      <span className="choice-letter">{letter}.</span>
                      <input
                        type="text"
                        maxLength={500}
                        value={choice}
                        onChange={(e) => {
                          const next = editor.choices.map((c, i) => (i === idx ? e.target.value : c));
                          setEditor({ ...editor, choices: next, error: "" });
                        }}
                        placeholder={`Nội dung lựa chọn ${letter}`}
                        aria-label={`Lựa chọn ${letter}`}
                      />
                      {editor.choices.length > 2 && (
                        <button
                          type="button"
                          className="icon-button"
                          onClick={() => {
                            const next = editor.choices.filter((_, i) => i !== idx);
                            const nextCorrect = editor.correctIndex === idx ? 0 : editor.correctIndex > idx ? editor.correctIndex - 1 : editor.correctIndex;
                            setEditor({ ...editor, choices: next, correctIndex: nextCorrect, error: "" });
                          }}
                          aria-label={`Xóa lựa chọn ${letter}`}
                        >
                          <Trash2 size={16} aria-hidden />
                        </button>
                      )}
                    </div>
                  );
                })}
                {editor.choices.length < 6 && (
                  <button
                    type="button"
                    className="button plain"
                    onClick={() => setEditor({ ...editor, choices: [...editor.choices, ""] })}
                  >
                    <Plus size={15} aria-hidden /> Thêm lựa chọn {String.fromCharCode(65 + editor.choices.length)}
                  </button>
                )}
              </div>
              {editor.error && <p className="notice error" role="alert">{editor.error}</p>}
              <div className="form-actions">
                <button type="button" className="button secondary" onClick={() => setEditor(null)}>Hủy</button>
                <button type="button" className="button primary" onClick={saveEditorQuestion}>
                  <Check size={16} aria-hidden /> Lưu câu hỏi
                </button>
              </div>
            </div>
          )}

          {questions.length ? <div className="table-scroll preview-table" tabIndex={0} aria-label="Bảng xem trước câu hỏi">
            <table>
              <thead>
                <tr>
                  <th scope="col">STT</th>
                  <th scope="col">Nội dung câu hỏi</th>
                  <th scope="col">Số lựa chọn</th>
                  <th scope="col">Đáp án đúng</th>
                  <th scope="col">Thao tác</th>
                </tr>
              </thead>
              <tbody>{questions.map((question, index) => <tr key={index}>
                <td className="cell-nowrap">{index + 1}</td>
                <td>{question.text}</td>
                <td className="cell-nowrap">{question.choices.length}</td>
                <td><span className="answer-badge">{String.fromCharCode(65 + question.correct_index)} · {question.choices[question.correct_index]}</span></td>
                <td className="cell-actions">
                  <div className="row-actions">
                    <button type="button" className="button table-button" onClick={() => openEditQuestion(index)} aria-label={`Sửa câu ${index + 1}`}>
                      <Pencil size={14} aria-hidden /> Sửa
                    </button>
                    <button type="button" className="button table-button review-text" onClick={() => deleteQuestion(index)} aria-label={`Xóa câu ${index + 1}`}>
                      <Trash2 size={14} aria-hidden /> Xóa
                    </button>
                  </div>
                </td>
              </tr>)}</tbody>
            </table>
          </div> : <p className="empty">Tải tệp Word/Excel/CSV/JSON, dán dữ liệu, hoặc bấm &ldquo;Thêm câu hỏi&rdquo; để soạn trực tiếp.</p>}
        </section>
        {submitError && <p className="notice error" role="alert">{submitError}</p>}
        <div className="form-actions">
          <button type="reset" className="button secondary">Làm mới</button>
          <button type="submit" className="button primary"
            disabled={reading || students.state !== "ready" || Boolean(fileError) || !questions.length || scheduleInvalid}>
            <Check size={17} aria-hidden /> {pending ? "Đang tạo…" : "Tạo đề thi"}
          </button>
        </div>
      </fieldset>
    </form>
  </div>;
}
