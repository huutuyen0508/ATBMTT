"use client";

import Link from "next/link";
import { Check, Download, FileText, ListChecks, UploadCloud, Users } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { dashboardRequest, downloadFile, postJson } from "@/lib/client";
import { parseQuestions, sampleCsv, sampleQuestions, type CreatedExam, type ExamInput, type Question } from "@/lib/questions";

type Source = { name: string; format: "csv" | "json"; text: string };
type StudentList = { state: "loading" | "ready" | "error"; ids: string[]; message?: string };
const emptyStudents: StudentList = { state: "loading", ids: [] };

export default function CreateExamForm() {
  const [students, setStudents] = useState<StudentList>(emptyStudents);
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [file, setFile] = useState<Source | null>(null);
  const [paste, setPaste] = useState("");
  const [fileError, setFileError] = useState("");
  const [reading, setReading] = useState(false);
  const [pending, setPending] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [created, setCreated] = useState<CreatedExam>();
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

  const parsed = useMemo<{ questions: Question[]; error?: string }>(() => {
    const source = file ?? {
      text: paste, format: /^[\s\uFEFF]*[\[{]/.test(paste) ? "json" : "csv",
    };
    if (!file && !source.text.trim()) return { questions: [] };
    try {
      return { questions: parseQuestions(source.text, source.format) };
    } catch (failure) {
      return { questions: [], error: failure instanceof Error ? failure.message : "Không thể đọc câu hỏi." };
    }
  }, [file, paste]);

  async function readFile(item: File) {
    const version = ++readVersion.current;
    setFile(null);
    setFileError("");
    setReading(true);
    try {
      if (!/\.(csv|json)$/i.test(item.name)) throw new Error("Hãy chọn tệp CSV hoặc JSON.");
      const text = await item.text();
      if (version !== readVersion.current) return;
      setFile({ name: item.name, format: /\.json$/i.test(item.name) ? "json" : "csv", text });
    } catch (error) {
      if (version === readVersion.current) setFileError(error instanceof Error ? error.message : "Không thể đọc tệp.");
    } finally {
      if (version === readVersion.current) setReading(false);
    }
  }

  function removeFile() {
    readVersion.current++;
    setReading(false);
    setFile(null);
    setFileError("");
    if (fileInput.current) fileInput.current.value = "";
  }

  function clearForm() {
    removeFile();
    setPaste("");
    setSelected(students.ids);
    setSearch("");
    setSubmitError("");
    setCreated(undefined);
  }

  async function createExam(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (requestInFlight.current || reading || students.state !== "ready" || fileError || !parsed.questions.length) return;
    const values = new FormData(event.currentTarget);
    const title = String(values.get("title") ?? "").trim();
    const id = String(values.get("examId") ?? "").trim();
    if (!title) {
      setSubmitError("Vui lòng nhập tên đề thi.");
      return;
    }

    const body: ExamInput = {
      ...(id ? { id } : {}),
      title,
      duration_seconds: Number(values.get("minutes")) * 60,
      max_attempts: Number(values.get("maxAttempts") ?? 1),
      questions: parsed.questions,
      student_ids: selected,
    };
    requestInFlight.current = true;
    setPending(true);
    setSubmitError("");
    setCreated(undefined);
    try {
      const result = await dashboardRequest<CreatedExam>("exams", postJson(body));
      setCreated(result);
      window.scrollTo({ top: 0 });
    } catch (error) {
      setSubmitError(error instanceof Error ? error.message : "Không thể tạo đề thi.");
    } finally {
      requestInFlight.current = false;
      setPending(false);
    }
  }

  const visibleStudents = students.ids.filter((id) => id.toLowerCase().includes(search.trim().toLowerCase()));
  const allSelected = students.ids.length > 0 && selected.length === students.ids.length;

  return <>
    <header className="page-heading create-heading">
      <div><h1>Tạo đề thi mới</h1><p>Thiết lập thông tin đề, tải câu hỏi và phân công thí sinh.</p></div>
      <div className="template-actions">
        <button className="button secondary" onClick={() => downloadFile("mau-de-thi.csv", "\uFEFF" + sampleCsv, "text/csv;charset=utf-8")}>
          <Download size={16} aria-hidden /> Mẫu CSV
        </button>
        <button className="button secondary" onClick={() => downloadFile("mau-de-thi.json", JSON.stringify(sampleQuestions, null, 2), "application/json")}>
          <Download size={16} aria-hidden /> Mẫu JSON
        </button>
      </div>
    </header>
    {created && <section className="notice success created" role="status">
      <Check size={20} aria-hidden />
      <div><strong>Tạo đề thi thành công</strong><p>{created.title} · Mã {created.id} · {created.question_count} câu · {created.assigned_students.length} thí sinh</p></div>
      <Link href="/results" className="button secondary">Về kết quả</Link>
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
        </section>
        <div className="creation-columns">
          <section className="panel form-panel" aria-labelledby="upload-heading">
            <header className="form-section-head"><UploadCloud size={19} aria-hidden /><h2 id="upload-heading">Tải tệp câu hỏi</h2>
              <button className="button plain" type="button" onClick={() => { removeFile(); setPaste(sampleCsv); }}>Dùng dữ liệu mẫu</button>
            </header>
            <label className="file-drop" onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                const item = event.dataTransfer.files[0];
                if (item && !pending) void readFile(item);
              }}>
              <input ref={fileInput} type="file" accept=".csv,.json" aria-label="Chọn tệp CSV hoặc JSON"
                onChange={(event) => {
                  const item = event.target.files?.[0];
                  if (item) void readFile(item);
                }} />
              <UploadCloud size={28} aria-hidden />
              <strong>{reading ? "Đang đọc tệp…" : file?.name ?? "Chọn tệp CSV hoặc JSON"}</strong>
              <span>Kéo thả tệp hoặc bấm để chọn từ máy tính</span>
            </label>
            {(file || fileError) && <button className="button plain" type="button" onClick={removeFile}>Bỏ tệp đã chọn</button>}
            <label className="paste-label">Hoặc dán nội dung CSV/JSON
              <textarea value={paste} onChange={(event) => setPaste(event.target.value)} disabled={Boolean(file)}
                placeholder="Dán dữ liệu theo định dạng của tệp mẫu" rows={4} />
            </label>
            {(fileError || parsed.error) && <p className="notice error" role="alert">{fileError || parsed.error}</p>}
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
              <p className="muted">Chỉ những thí sinh được chọn mới nhận đề thi.</p>
              <label className="student-search">Tìm theo mã thí sinh
                <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} />
              </label>
              <button className="button plain" type="button" onClick={() => setSelected(allSelected ? [] : students.ids)}>
                {allSelected ? "Bỏ chọn tất cả" : "Chọn tất cả"}
              </button>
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
          <header className="panel-heading"><h2 id="preview-heading"><ListChecks size={18} aria-hidden /> Xem trước câu hỏi</h2>
            {parsed.questions.length > 0 && <span className="pill">{parsed.questions.length} câu hỏi</span>}
          </header>
          {parsed.questions.length ? <div className="table-scroll preview-table" tabIndex={0} aria-label="Bảng xem trước câu hỏi">
            <table><thead><tr><th scope="col">STT</th><th scope="col">Nội dung câu hỏi</th><th scope="col">Số lựa chọn</th><th scope="col">Đáp án đúng</th></tr></thead>
              <tbody>{parsed.questions.map((question, index) => <tr key={index}>
                <td>{index + 1}</td><td>{question.text}</td><td>{question.choices.length}</td>
                <td><span className="pill active">{String.fromCharCode(65 + question.correct_index)} · {question.choices[question.correct_index]}</span></td>
              </tr>)}</tbody></table>
          </div> : <p className="empty">Tải tệp hoặc dán nội dung hợp lệ để xem trước câu hỏi.</p>}
        </section>
        {submitError && <p className="notice error" role="alert">{submitError}</p>}
        <div className="form-actions">
          <button type="reset" className="button secondary">Làm mới</button>
          <button type="submit" className="button primary"
            disabled={reading || students.state !== "ready" || Boolean(fileError) || !parsed.questions.length}>
            <Check size={17} aria-hidden /> {pending ? "Đang tạo…" : "Tạo đề thi"}
          </button>
        </div>
      </fieldset>
    </form>
  </>;
}
