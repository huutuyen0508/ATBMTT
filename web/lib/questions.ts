import { parse } from "csv-parse/sync";

export type ExamStatus = "draft" | "scheduled" | "published" | "closed";
export type Question = { text: string; choices: string[]; correct_index: number };
export type ExamInput = {
  id?: string;
  title: string;
  duration_seconds: number;
  max_attempts?: number;
  status?: "draft" | "published";
  opens_at?: string | null;
  closes_at?: string | null;
  questions: Question[];
  student_ids: string[];
};
export type CreatedExam = {
  id: string;
  title: string;
  max_attempts?: number;
  status?: ExamStatus;
  effective_status?: ExamStatus;
  opens_at?: string | null;
  closes_at?: string | null;
  question_count: number;
  assigned_students: string[];
};

export function toVnDateTimeInput(iso: string | null | undefined): string {
  if (!iso) return "";
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const vn = new Date(date.getTime() + 7 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${vn.getUTCFullYear()}-${pad(vn.getUTCMonth() + 1)}-${pad(vn.getUTCDate())}T${pad(vn.getUTCHours())}:${pad(vn.getUTCMinutes())}`;
}

export function fromVnDateTimeInput(value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = new Date(`${trimmed}:00+07:00`);
  if (Number.isNaN(parsed.getTime())) {
    throw new Error("Định dạng thời gian hẹn lịch không hợp lệ.");
  }
  return parsed.toISOString();
}

export const MIN_CLOSE_OFFSET_MINUTES = 5;

export function addMinutesToVnDateTime(vnLocal: string, minutes: number): string {
  const iso = fromVnDateTimeInput(vnLocal);
  if (!iso) return "";
  const next = new Date(Date.parse(iso) + minutes * 60_000);
  return toVnDateTimeInput(next.toISOString());
}

export function validateScheduleWindow(opensLocal: string, closesLocal: string): {
  opensIso: string | null;
  closesIso: string | null;
  minCloseLocal: string;
  error: string | null;
} {
  const oTrim = opensLocal.trim();
  const cTrim = closesLocal.trim();
  let opensIso: string | null = null;
  let closesIso: string | null = null;
  if (oTrim) {
    try {
      opensIso = fromVnDateTimeInput(oTrim);
    } catch {
      return { opensIso: null, closesIso: null, minCloseLocal: "", error: "Giờ tự động mở đề không hợp lệ." };
    }
  }
  const minCloseLocal = oTrim ? addMinutesToVnDateTime(oTrim, MIN_CLOSE_OFFSET_MINUTES) : "";
  if (!cTrim) {
    return { opensIso, closesIso: null, minCloseLocal, error: null };
  }
  if (!opensIso) {
    return {
      opensIso: null,
      closesIso: null,
      minCloseLocal: "",
      error: "Phải chọn giờ tự động mở đề trước khi đặt giờ tự động đóng phòng thi.",
    };
  }
  try {
    closesIso = fromVnDateTimeInput(cTrim);
  } catch {
    return { opensIso, closesIso: null, minCloseLocal, error: "Giờ tự động đóng phòng thi không hợp lệ." };
  }
  if (closesIso && Date.parse(closesIso) < Date.parse(opensIso) + MIN_CLOSE_OFFSET_MINUTES * 60_000) {
    return {
      opensIso,
      closesIso,
      minCloseLocal,
      error: `Giờ tự động đóng phòng thi phải sau giờ mở đề ít nhất ${MIN_CLOSE_OFFSET_MINUTES} phút.`,
    };
  }
  return { opensIso, closesIso, minCloseLocal, error: null };
}

export const sampleQuestions: Question[] = [
  { text: "HTTPS bảo vệ yếu tố nào?", choices: ["Bí mật và toàn vẹn dữ liệu", "Tốc độ CPU", "Kích thước tệp"], correct_index: 0 },
  { text: "Nên lưu mật khẩu bằng cách nào?", choices: ["Văn bản thuần", "Hàm băm mật khẩu có muối", "Mã hóa Base64"], correct_index: 1 },
];
export const sampleCsv = "question,choice_a,choice_b,choice_c,correct\r\n" +
  sampleQuestions.map((q) => [q.text, ...q.choices, String(q.correct_index + 1)].join(",")).join("\r\n");

export function parseQuestions(source: string, format: "csv" | "json"): Question[] {
  const clean = source.replace(/^\uFEFF/, "").trim();
  if (!clean) throw new Error("Nội dung câu hỏi đang trống.");
  const questions = format === "json" ? parseJson(clean) : parseCsv(clean);
  if (questions.length > 100) throw new Error("Một đề thi có tối đa 100 câu hỏi.");
  for (const [index, question] of questions.entries()) {
    if ([...question.text].length > 1000 || question.choices.some((choice) => [...choice].length > 500)) {
      throw new Error(`Câu ${index + 1}: nội dung tối đa 1.000 ký tự và mỗi lựa chọn tối đa 500 ký tự.`);
    }
  }
  return questions;
}

function parseJson(source: string): Question[] {
  let payload: unknown;
  try {
    payload = JSON.parse(source);
  } catch {
    throw new Error("JSON không hợp lệ. Hãy kiểm tra cú pháp của tệp.");
  }
  const items = payload && typeof payload === "object" && "questions" in payload ? payload.questions : payload;
  if (!Array.isArray(items) || !items.length) {
    throw new Error("JSON cần chứa danh sách câu hỏi hoặc trường questions.");
  }
  return items.map((item, i) => {
    const q = item as Partial<Question> | null;
    const row = i + 1;
    if (typeof q?.text !== "string" || !q.text.trim()) throw new Error(`Câu ${row}: thiếu nội dung câu hỏi.`);
    if (!Array.isArray(q.choices) || q.choices.length < 2 || q.choices.length > 6 ||
        q.choices.some((choice) => typeof choice !== "string" || !choice.trim())) {
      throw new Error(`Câu ${row}: cần 2–6 lựa chọn có nội dung.`);
    }
    const answer = q.correct_index;
    if (typeof answer !== "number" || !Number.isInteger(answer) || answer < 0 || answer >= q.choices.length) {
      throw new Error(`Câu ${row}: correct_index phải là chỉ số đáp án từ 0 đến ${q.choices.length - 1}.`);
    }
    return { text: q.text.trim(), choices: q.choices.map((choice) => choice.trim()), correct_index: answer };
  });
}

function parseCsv(source: string): Question[] {
  let rows: string[][];
  try {
    rows = parse(source, { relax_column_count: true, skip_empty_lines: true });
  } catch {
    throw new Error("CSV không hợp lệ. Hãy kiểm tra dấu ngoặc kép và dấu phân cách.");
  }
  const [headers = [], ...values] = rows;
  const columns = headers.map((header) => header.trim().toLowerCase());
  const question = columns.indexOf("question");
  const correct = columns.indexOf("correct");
  const choiceColumns = [..."abcdef"].map((letter) => columns.indexOf(`choice_${letter}`)).filter((index) => index >= 0);
  if (question < 0 || correct < 0 || choiceColumns.length < 2) {
    throw new Error("CSV cần các cột question, choice_a, choice_b và correct.");
  }
  const questions = values.flatMap((row, index) => {
    const text = row[question]?.trim();
    if (!text) return [];
    const choices = choiceColumns.map((column) => row[column]?.trim()).filter(Boolean);
    if (choices.length < 2) throw new Error(`Dòng ${index + 2}: cần ít nhất 2 lựa chọn.`);
    const raw = row[correct]?.trim().toUpperCase() ?? "";
    const answer = /^[A-F]$/.test(raw) ? raw.charCodeAt(0) - 65 : /^\d+$/.test(raw) ? Number(raw) - 1 : -1;
    if (answer < 0 || answer >= choices.length) {
      throw new Error(`Dòng ${index + 2}: đáp án đúng phải là chữ cái A–F hoặc số thứ tự trong các lựa chọn.`);
    }
    return [{ text, choices, correct_index: answer }];
  });
  if (!questions.length) throw new Error("Không tìm thấy câu hỏi hợp lệ trong CSV.");
  return questions;
}
