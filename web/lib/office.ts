import { inflateRawSync } from "node:zlib";
import type { Question } from "./questions";

const OFFICE_SAMPLE_QUESTIONS: Question[] = [
  { text: "HTTPS bảo vệ yếu tố nào?", choices: ["Bí mật và toàn vẹn dữ liệu", "Tốc độ CPU", "Kích thước tệp"], correct_index: 0 },
  { text: "Nên lưu mật khẩu bằng cách nào?", choices: ["Văn bản thuần", "Hàm băm mật khẩu có muối", "Mã hóa Base64"], correct_index: 1 },
];

export const MAX_OFFICE_UPLOAD_BYTES = 1_048_576; // 1 MB compressed limit
export const MAX_OFFICE_XML_BYTES = 2_097_152; // 2 MB decompressed XML limit
const MAX_ZIP_ENTRIES = 200;
const MAX_COMPRESSION_RATIO = 120;

export type OfficeImportResult = {
  format: "docx" | "xlsx";
  questions: Question[];
  notes: string[];
};

type ZipEntryInfo = {
  name: string;
  method: number;
  compressedSize: number;
  uncompressedSize: number;
  localHeaderOffset: number;
};

// ---------------- Safe Zero-Dependency ZIP Reader ----------------

function assertZipMagic(buf: Buffer) {
  if (buf.length < 22) {
    throw new Error("Tệp quá nhỏ hoặc không đúng định dạng Word/Excel (.docx/.xlsx).");
  }
  if (buf.length > MAX_OFFICE_UPLOAD_BYTES) {
    throw new Error("Kích thước tệp vượt quá giới hạn bảo mật 1 MB.");
  }
  if (buf[0] !== 0x50 || buf[1] !== 0x4b || buf[2] !== 0x03 || buf[3] !== 0x04) {
    throw new Error("Chữ ký tệp không hợp lệ. Chỉ chấp nhận tệp .docx hoặc .xlsx chuẩn (không dùng .doc/.xls cũ).");
  }
}

function assertSafeEntryPath(name: string) {
  if (
    !name ||
    name.includes("\0") ||
    name.includes("\\") ||
    name.startsWith("/") ||
    name.split("/").some((segment) => segment === "..")
  ) {
    throw new Error("Tệp nén chứa đường dẫn không an toàn (Path Traversal) và đã bị từ chối.");
  }
  if (/(^|\/)vbaproject\.bin$/i.test(name)) {
    throw new Error("Tệp chứa Macro (VBA) không được phép tải lên vì lý do bảo mật.");
  }
}

function findEndOfCentralDirectory(buf: Buffer): number {
  const minOffset = Math.max(0, buf.length - 65_557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (
      buf[i] === 0x50 &&
      buf[i + 1] === 0x4b &&
      buf[i + 2] === 0x05 &&
      buf[i + 3] === 0x06
    ) {
      return i;
    }
  }
  throw new Error("Cấu trúc tệp nén Office không hợp lệ hoặc bị hỏng.");
}

function listZipEntries(buf: Buffer): Map<string, ZipEntryInfo> {
  assertZipMagic(buf);
  const eocdOffset = findEndOfCentralDirectory(buf);
  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdSize = buf.readUInt32LE(eocdOffset + 12);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);

  if (totalEntries === 0 || totalEntries > MAX_ZIP_ENTRIES) {
    throw new Error("Tệp Office chứa số lượng thành phần bất thường và đã bị từ chối.");
  }
  if (cdOffset + cdSize > buf.length) {
    throw new Error("Cấu trúc thư mục trung tâm của tệp Office không hợp lệ.");
  }

  const entries = new Map<string, ZipEntryInfo>();
  let cursor = cdOffset;
  for (let i = 0; i < totalEntries; i++) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error("Cấu trúc mục nén trong tệp Office không hợp lệ.");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localHeaderOffset = buf.readUInt32LE(cursor + 42);
    const nameStart = cursor + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > buf.length) {
      throw new Error("Tên thành phần trong tệp Office bị cắt cụt.");
    }
    const name = buf.subarray(nameStart, nameEnd).toString("utf8");
    assertSafeEntryPath(name);
    entries.set(name, { name, method, compressedSize, uncompressedSize, localHeaderOffset });
    cursor = nameEnd + extraLen + commentLen;
  }
  return entries;
}

function readZipEntryXml(buf: Buffer, entry: ZipEntryInfo): string {
  if (entry.uncompressedSize > MAX_OFFICE_XML_BYTES) {
    throw new Error("Nội dung XML giải nén vượt quá giới hạn bảo mật 2 MB (nghi ngờ Zip Bomb).");
  }
  if (entry.compressedSize > 0 && entry.uncompressedSize / entry.compressedSize > MAX_COMPRESSION_RATIO) {
    throw new Error("Tỷ lệ nén tệp bất thường (nghi ngờ Zip Bomb) và đã bị chặn.");
  }
  const off = entry.localHeaderOffset;
  if (off + 30 > buf.length || buf.readUInt32LE(off) !== 0x04034b50) {
    throw new Error("Tiêu đề thành phần trong tệp Office không hợp lệ.");
  }
  const nameLen = buf.readUInt16LE(off + 26);
  const extraLen = buf.readUInt16LE(off + 28);
  const dataStart = off + 30 + nameLen + extraLen;
  const dataEnd = dataStart + entry.compressedSize;
  if (dataEnd > buf.length) {
    throw new Error("Dữ liệu thành phần trong tệp Office bị lỗi kích thước.");
  }
  const slice = buf.subarray(dataStart, dataEnd);
  let output: Buffer;
  if (entry.method === 0) {
    if (slice.length > MAX_OFFICE_XML_BYTES) {
      throw new Error("Nội dung XML vượt quá giới hạn bảo mật 2 MB.");
    }
    output = slice;
  } else if (entry.method === 8) {
    try {
      output = inflateRawSync(slice, { maxOutputLength: MAX_OFFICE_XML_BYTES });
    } catch {
      throw new Error("Giải nén tệp thất bại hoặc vượt quá giới hạn bảo mật 2 MB (Zip Bomb).");
    }
  } else {
    throw new Error("Phương thức nén trong tệp Office không được hỗ trợ.");
  }

  const xml = output.toString("utf8");
  if (/<!\s*(DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new Error("Tệp XML chứa khai báo DTD/ENTITY bị cấm (chống tấn công XXE).");
  }
  return xml;
}

// ---------------- XML Decoding & Shared Validation ----------------

function decodeXmlEntities(input: string): string {
  return input.replace(/&(#x[0-9a-fA-F]+|#[0-9]+|amp|lt|gt|quot|apos);/g, (full, entity: string) => {
    if (entity === "amp") return "&";
    if (entity === "lt") return "<";
    if (entity === "gt") return ">";
    if (entity === "quot") return '"';
    if (entity === "apos") return "'";
    if (entity.startsWith("#x") || entity.startsWith("#X")) {
      const code = Number.parseInt(entity.slice(2), 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    if (entity.startsWith("#")) {
      const code = Number.parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : "";
    }
    return full;
  });
}

function validateParsedQuestions(questions: Question[]): Question[] {
  if (!questions.length) {
    throw new Error("Không tìm thấy câu hỏi hợp lệ nào trong tệp.");
  }
  if (questions.length > 100) {
    throw new Error("Một đề thi có tối đa 100 câu hỏi.");
  }
  for (const [index, q] of questions.entries()) {
    const num = index + 1;
    if (!q.text.trim()) throw new Error(`Câu ${num}: thiếu nội dung câu hỏi.`);
    if (q.choices.length < 2 || q.choices.length > 6) {
      throw new Error(`Câu ${num}: cần có từ 2 đến 6 lựa chọn.`);
    }
    if ([...q.text].length > 1000 || q.choices.some((c) => [...c].length > 500)) {
      throw new Error(`Câu ${num}: nội dung tối đa 1.000 ký tự và mỗi lựa chọn tối đa 500 ký tự.`);
    }
    if (!Number.isInteger(q.correct_index) || q.correct_index < 0 || q.correct_index >= q.choices.length) {
      throw new Error(`Câu ${num}: đáp án đúng không khớp với danh sách lựa chọn.`);
    }
  }
  return questions;
}

// ---------------- DOCX Parser (Text + Formatting + Tables) ----------------

type DocxParagraph = {
  text: string;
  hasCorrectFormatting: boolean;
};

function isAccentColor(hex: string): boolean {
  const clean = hex.trim().replace(/^#/, "");
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return false;
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  // Treat red-dominant or green-dominant colored runs as teacher answer highlights; ignore black/gray.
  const isRed = r >= 145 && r - g >= 45 && r - b >= 45;
  const isGreen = g >= 120 && g - r >= 35 && g - b >= 35;
  return isRed || isGreen;
}

function parseDocxParagraph(paragraphXml: string): DocxParagraph {
  const runs = paragraphXml.match(/<w:r\b[^>]*>[\s\S]*?<\/w:r>/g) ?? [];
  let combined = "";
  let formatted = false;

  for (const runXml of runs) {
    let runText = "";
    const tokenRegex = /<w:t\b[^>]*>([\s\S]*?)<\/w:t>|<w:tab\b[^>]*\/>|<w:br\b[^>]*\/>/g;
    let m: RegExpExecArray | null;
    while ((m = tokenRegex.exec(runXml)) !== null) {
      if (m[1] !== undefined) {
        runText += decodeXmlEntities(m[1]);
      } else if (m[0].startsWith("<w:tab")) {
        runText += "\t";
      } else {
        runText += "\n";
      }
    }
    if (!runText) continue;
    combined += runText;

    if (runText.trim()) {
      const rPr = runXml.match(/<w:rPr\b[^>]*>([\s\S]*?)<\/w:rPr>/)?.[1] ?? "";
      if (rPr) {
        const underlineMatch = rPr.match(/<w:u\b([^>]*)\/?>/);
        const hasUnderline = Boolean(underlineMatch && !/w:val\s*=\s*["']none["']/i.test(underlineMatch[1]));
        const colorMatch = rPr.match(/<w:color\b[^>]*w:val\s*=\s*["']([^"']+)["']/i);
        const hasColor = Boolean(colorMatch && isAccentColor(colorMatch[1]));
        const highlightMatch = rPr.match(/<w:highlight\b[^>]*w:val\s*=\s*["']([^"']+)["']/i);
        const hasHighlight = Boolean(highlightMatch && !/^none$/i.test(highlightMatch[1]));
        if (hasUnderline || hasColor || hasHighlight) {
          formatted = true;
        }
      }
    }
  }

  return {
    text: combined.replace(/\u00A0/g, " ").replace(/[ \t]+/g, " ").trim(),
    hasCorrectFormatting: formatted,
  };
}

function extractParagraphsOutsideTables(docXml: string): DocxParagraph[] {
  const withoutTables = docXml.replace(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g, "");
  const rawParagraphs = withoutTables.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
  const lines: DocxParagraph[] = [];
  for (const pXml of rawParagraphs) {
    const parsed = parseDocxParagraph(pXml);
    if (!parsed.text) continue;
    for (const subline of parsed.text.split(/\r?\n/)) {
      const clean = subline.trim();
      if (clean) lines.push({ text: clean, hasCorrectFormatting: parsed.hasCorrectFormatting });
    }
  }
  return lines;
}

function extractWordTables(docXml: string): string[][][] {
  const tables = docXml.match(/<w:tbl\b[^>]*>[\s\S]*?<\/w:tbl>/g) ?? [];
  return tables.map((tblXml) => {
    const rows = tblXml.match(/<w:tr\b[^>]*>[\s\S]*?<\/w:tr>/g) ?? [];
    return rows.map((rowXml) => {
      const cells = rowXml.match(/<w:tc\b[^>]*>[\s\S]*?<\/w:tc>/g) ?? [];
      return cells.map((cellXml) => {
        const paras = cellXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) ?? [];
        return paras
          .map((p) => parseDocxParagraph(p).text)
          .filter(Boolean)
          .join(" ")
          .trim();
      });
    });
  });
}

type DraftChoice = {
  letter: string;
  text: string;
  starred: boolean;
  formatted: boolean;
};

type DraftQuestion = {
  text: string;
  choices: DraftChoice[];
  explicitAnswer?: string;
};

const QUESTION_PREFIX_RE = /^(?:câu(?:\s+hỏi)?|question|bài)\s*\d+\s*[:.)\-–]\s*(.+)$/i;
const NUMBERED_QUESTION_RE = /^(\d{1,3})\s*[.)]\s+(.+)$/;
const CHOICE_LINE_RE = /^(\*)?\s*([A-Fa-f])\s*[.)]\s*(.+)$/;
const ANSWER_LINE_RE = /^(?:đáp\s*án(?:\s*đúng)?|dap\s*an(?:\s*dung)?|answer|key|da)\s*[:=\-–]\s*([A-Fa-f1-6])(?:\b|\s|[.)]).*$/i;

function resolveAnswerToken(token: string, choices: DraftChoice[], questionNumber: number): number {
  const upper = token.trim().toUpperCase();
  if (/^[A-F]$/.test(upper)) {
    const byLetter = choices.findIndex((c) => c.letter === upper);
    if (byLetter >= 0) return byLetter;
    const byPos = upper.charCodeAt(0) - 65;
    if (byPos >= 0 && byPos < choices.length) return byPos;
  }
  if (/^[1-6]$/.test(upper)) {
    const byNum = Number(upper) - 1;
    if (byNum >= 0 && byNum < choices.length) return byNum;
  }
  throw new Error(`Câu ${questionNumber}: đáp án '${token}' không hợp lệ với số lựa chọn hiện có.`);
}

function finalizeDraftQuestions(drafts: DraftQuestion[]): { questions: Question[]; methods: Set<string> } {
  const methods = new Set<string>();
  const questions: Question[] = drafts.map((draft, idx) => {
    const qNum = idx + 1;
    if (!draft.text.trim()) throw new Error(`Câu ${qNum}: thiếu nội dung câu hỏi.`);
    if (draft.choices.length < 2 || draft.choices.length > 6) {
      throw new Error(`Câu ${qNum}: cần có từ 2 đến 6 lựa chọn A–F (hiện có ${draft.choices.length}).`);
    }

    const starredIndices = draft.choices
      .map((c, i) => (c.starred ? i : -1))
      .filter((i) => i >= 0);

    let explicitIndex: number | undefined;
    if (draft.explicitAnswer !== undefined) {
      explicitIndex = resolveAnswerToken(draft.explicitAnswer, draft.choices, qNum);
    }

    if (starredIndices.length > 1) {
      throw new Error(`Câu ${qNum}: có nhiều hơn một lựa chọn được đánh dấu * là đáp án đúng.`);
    }
    if (starredIndices.length === 1 && explicitIndex !== undefined && starredIndices[0] !== explicitIndex) {
      throw new Error(`Câu ${qNum}: dấu * và dòng 'Đáp án:' đang chỉ hai phương án khác nhau.`);
    }

    let correctIndex: number | undefined;
    if (starredIndices.length === 1) {
      correctIndex = starredIndices[0];
      methods.add("dấu *");
    } else if (explicitIndex !== undefined) {
      correctIndex = explicitIndex;
      methods.add("dòng Đáp án:");
    } else {
      const formattedIndices = draft.choices
        .map((c, i) => (c.formatted ? i : -1))
        .filter((i) => i >= 0);
      if (formattedIndices.length === 1 && formattedIndices.length < draft.choices.length) {
        correctIndex = formattedIndices[0];
        methods.add("gạch chân / màu nổi bật trong Word");
      } else if (formattedIndices.length > 1 && formattedIndices.length < draft.choices.length) {
        throw new Error(`Câu ${qNum}: có nhiều lựa chọn cùng được gạch chân/tô màu. Hãy chỉ đánh dấu đúng 1 đáp án.`);
      }
    }

    if (correctIndex === undefined) {
      throw new Error(
        `Câu ${qNum}: chưa xác định được đáp án đúng (hãy đặt dấu * trước phương án, ghi dòng 'Đáp án: A', hoặc gạch chân/tô màu đỏ phương án đúng trong Word).`,
      );
    }

    return {
      text: draft.text.trim(),
      choices: draft.choices.map((c) => c.text.trim()),
      correct_index: correctIndex,
    };
  });

  return { questions: validateParsedQuestions(questions), methods };
}

function parseDocxParagraphQuestions(paragraphs: DocxParagraph[]): { questions: Question[]; methods: Set<string> } {
  const drafts: DraftQuestion[] = [];
  let current: DraftQuestion | null = null;

  const pushCurrent = () => {
    if (current) {
      drafts.push(current);
      current = null;
    }
  };

  for (const para of paragraphs) {
    const line = para.text;
    const answerMatch = line.match(ANSWER_LINE_RE);
    if (answerMatch && current) {
      if (current.explicitAnswer && current.explicitAnswer.toUpperCase() !== answerMatch[1].toUpperCase()) {
        throw new Error(`Câu ${drafts.length + 1}: có nhiều dòng 'Đáp án:' xung đột nhau.`);
      }
      current.explicitAnswer = answerMatch[1];
      continue;
    }

    const qPrefixMatch = line.match(QUESTION_PREFIX_RE);
    if (qPrefixMatch) {
      pushCurrent();
      current = { text: qPrefixMatch[1].trim(), choices: [] };
      continue;
    }

    const choiceMatch = line.match(CHOICE_LINE_RE);
    if (choiceMatch && current) {
      current.choices.push({
        letter: choiceMatch[2].toUpperCase(),
        text: choiceMatch[3].trim(),
        starred: Boolean(choiceMatch[1]),
        formatted: para.hasCorrectFormatting,
      });
      continue;
    }

    const numMatch = line.match(NUMBERED_QUESTION_RE);
    if (numMatch && (!current || current.choices.length >= 2)) {
      pushCurrent();
      current = { text: numMatch[2].trim(), choices: [] };
      continue;
    }

    if (!current) {
      // Ignore document titles/headers before the first question, unless it's immediately followed by A./B.
      current = { text: line, choices: [] };
    } else if (current.choices.length === 0) {
      // Multi-line question stem or replace preamble title if a real question hasn't started yet
      if (drafts.length === 0 && current.text.length < 120 && /^(đề|kiểm tra|bài thi|môn|học phần|thời gian)/i.test(current.text)) {
        current = { text: line, choices: [] };
      } else {
        current.text = `${current.text} ${line}`.trim();
      }
    } else {
      // Continuation line of the last choice
      const last = current.choices[current.choices.length - 1];
      last.text = `${last.text} ${line}`.trim();
      if (para.hasCorrectFormatting) last.formatted = true;
    }
  }
  pushCurrent();

  // Filter out trailing non-question footer lines if zero choices were attached to a preamble
  const filtered = drafts.filter((d) => d.choices.length > 0 || drafts.length === 1);
  if (!filtered.length || filtered.every((d) => d.choices.length === 0)) {
    return { questions: [], methods: new Set() };
  }
  return finalizeDraftQuestions(filtered);
}

// ---------------- Tabular Parser (Shared by XLSX & Word Tables) ----------------

function normalizeHeader(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/đ/g, "d")
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "");
}

function parseTabularQuestions(rows: string[][]): Question[] {
  const nonEmpty = rows.filter((row) => row.some((cell) => cell.trim() !== ""));
  if (nonEmpty.length < 2) {
    throw new Error("Bảng câu hỏi cần có dòng tiêu đề và ít nhất 1 dòng câu hỏi.");
  }
  const headers = nonEmpty[0].map(normalizeHeader);
  const questionCol = headers.findIndex((h) =>
    ["question", "cau_hoi", "noi_dung", "text", "cau"].includes(h),
  );
  const correctCol = headers.findIndex((h) =>
    ["correct", "dap_an", "dap_an_dung", "answer", "key"].includes(h),
  );
  const choiceCols = [..."abcdef"]
    .map((letter) =>
      headers.findIndex((h) =>
        [
          `choice_${letter}`,
          letter,
          `dap_an_${letter}`,
          `lua_chon_${letter}`,
          `phuong_an_${letter}`,
        ].includes(h),
      ),
    )
    .filter((idx) => idx >= 0);

  if (questionCol < 0 || correctCol < 0 || choiceCols.length < 2) {
    throw new Error(
      "Bảng cần có các cột tiêu đề: question (hoặc Câu hỏi), choice_a, choice_b (hoặc A, B...), và correct (hoặc Đáp án).",
    );
  }

  const questions: Question[] = [];
  for (let i = 1; i < nonEmpty.length; i++) {
    const row = nonEmpty[i];
    const rowNum = i + 1;
    const text = (row[questionCol] ?? "").trim();
    if (!text) continue;
    const choices = choiceCols.map((c) => (row[c] ?? "").trim()).filter(Boolean);
    if (choices.length < 2) {
      throw new Error(`Dòng ${rowNum}: cần có ít nhất 2 lựa chọn.`);
    }
    const rawCorrect = (row[correctCol] ?? "").trim().toUpperCase();
    const answer = /^[A-F]$/.test(rawCorrect)
      ? rawCorrect.charCodeAt(0) - 65
      : /^\d+$/.test(rawCorrect)
        ? Number(rawCorrect) - 1
        : -1;
    if (answer < 0 || answer >= choices.length) {
      throw new Error(`Dòng ${rowNum}: đáp án đúng '${rawCorrect}' phải là chữ cái A–F hoặc số 1–${choices.length}.`);
    }
    questions.push({ text, choices, correct_index: answer });
  }
  return validateParsedQuestions(questions);
}

export function parseDocxQuestions(buffer: Buffer): OfficeImportResult {
  const entries = listZipEntries(buffer);
  const docEntry = entries.get("word/document.xml");
  if (!docEntry) {
    throw new Error("Tệp không phải định dạng Word (.docx) hợp lệ (thiếu word/document.xml).");
  }
  const docXml = readZipEntryXml(buffer, docEntry);

  const paragraphs = extractParagraphsOutsideTables(docXml);
  if (paragraphs.length) {
    const parsed = parseDocxParagraphQuestions(paragraphs);
    if (parsed.questions.length) {
      const notes = parsed.methods.size
        ? [`Nhận diện đáp án đúng từ Word bằng: ${[...parsed.methods].join(", ")}.`]
        : [];
      return { format: "docx", questions: parsed.questions, notes };
    }
  }

  const tables = extractWordTables(docXml);
  for (const table of tables) {
    if (table.length >= 2) {
      const questions = parseTabularQuestions(table);
      return { format: "docx", questions, notes: ["Nhận diện câu hỏi từ bảng trong tệp Word (.docx)."] };
    }
  }

  throw new Error(
    "Không đọc được câu hỏi từ tệp Word. Hãy dùng cấu trúc 'Câu 1: ... / *A. ... / B. ...' (hoặc tải tệp Mẫu Word để tham khảo).",
  );
}

// ---------------- XLSX Parser ----------------

function columnRefToIndex(ref: string): number {
  const letters = ref.match(/^[A-Z]+/i)?.[0]?.toUpperCase() ?? "";
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return idx - 1;
}

function parseSharedStrings(xml: string): string[] {
  const items = xml.match(/<si\b[^>]*>[\s\S]*?<\/si>/g) ?? [];
  return items.map((siXml) => {
    const parts = siXml.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
    return parts
      .map((part) => {
        const inner = part.replace(/^<t\b[^>]*>/, "").replace(/<\/t>$/, "");
        return decodeXmlEntities(inner);
      })
      .join("");
  });
}

function parseWorksheetRows(sheetXml: string, sharedStrings: string[]): string[][] {
  const rowMatches = sheetXml.match(/<row\b[^>]*>[\s\S]*?<\/row>/g) ?? [];
  const rows: string[][] = [];

  for (const rowXml of rowMatches) {
    const cells: string[] = [];
    const cellRegex = /<c\b([^>]*)>([\s\S]*?)<\/c>/g;
    let m: RegExpExecArray | null;
    while ((m = cellRegex.exec(rowXml)) !== null) {
      const attrs = m[1];
      const body = m[2];
      const refMatch = attrs.match(/\br\s*=\s*["']([A-Z]+\d+)["']/i);
      const typeMatch = attrs.match(/\bt\s*=\s*["']([^"']+)["']/i);
      const colIndex = refMatch ? columnRefToIndex(refMatch[1]) : cells.length;
      if (colIndex < 0 || colIndex > 64) continue;
      const cellType = typeMatch?.[1] ?? "";

      let value = "";
      if (cellType === "inlineStr") {
        const ts = body.match(/<t\b[^>]*>([\s\S]*?)<\/t>/g) ?? [];
        value = ts
          .map((t) => decodeXmlEntities(t.replace(/^<t\b[^>]*>/, "").replace(/<\/t>$/, "")))
          .join("");
      } else {
        const vMatch = body.match(/<v\b[^>]*>([\s\S]*?)<\/v>/);
        const raw = vMatch ? decodeXmlEntities(vMatch[1]) : "";
        if (cellType === "s") {
          const idx = Number.parseInt(raw, 10);
          value = Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length ? sharedStrings[idx] : "";
        } else {
          value = raw;
        }
      }
      while (cells.length <= colIndex) cells.push("");
      cells[colIndex] = value.trim();
    }
    if (cells.some((c) => c !== "")) rows.push(cells);
  }
  return rows;
}

export function parseXlsxQuestions(buffer: Buffer): OfficeImportResult {
  const entries = listZipEntries(buffer);
  const sheetNames = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  if (!sheetNames.length) {
    throw new Error("Tệp không phải định dạng Excel (.xlsx) hợp lệ (thiếu trang tính worksheet).");
  }
  const sharedEntry = entries.get("xl/sharedStrings.xml");
  const sharedStrings = sharedEntry ? parseSharedStrings(readZipEntryXml(buffer, sharedEntry)) : [];
  const sheetXml = readZipEntryXml(buffer, entries.get(sheetNames[0])!);
  const rows = parseWorksheetRows(sheetXml, sharedStrings);
  const questions = parseTabularQuestions(rows);
  return {
    format: "xlsx",
    questions,
    notes: ["Đã đọc câu hỏi từ trang tính đầu tiên của tệp Excel (.xlsx)."],
  };
}

// ---------------- Minimal Zero-Dependency ZIP Writer (Templates) ----------------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

export function buildZipArchive(files: Array<{ name: string; content: string | Buffer }>): Buffer {
  const localParts: Buffer[] = [];
  const centralParts: Buffer[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBuf = Buffer.from(file.name, "utf8");
    const dataBuf = Buffer.isBuffer(file.content) ? file.content : Buffer.from(file.content, "utf8");
    const crc = crc32(dataBuf);

    const local = Buffer.alloc(30 + nameBuf.length);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt16LE(0x0800, 6); // UTF-8 flag
    local.writeUInt16LE(0, 8); // store (method 0)
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(dataBuf.length, 18);
    local.writeUInt32LE(dataBuf.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(local, 30);

    const central = Buffer.alloc(46 + nameBuf.length);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0x0800, 8);
    central.writeUInt16LE(0, 10);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(dataBuf.length, 20);
    central.writeUInt32LE(dataBuf.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    nameBuf.copy(central, 46);

    localParts.push(local, dataBuf);
    centralParts.push(central);
    offset += local.length + dataBuf.length;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function wordParagraph(text: string, style?: { bold?: boolean; underline?: boolean; color?: string }): string {
  const rPrParts: string[] = [];
  if (style?.bold) rPrParts.push("<w:b/>");
  if (style?.underline) rPrParts.push('<w:u w:val="single"/>');
  if (style?.color) rPrParts.push(`<w:color w:val="${style.color}"/>`);
  const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join("")}</w:rPr>` : "";
  return `<w:p><w:r>${rPr}<w:t xml:space="preserve">${escapeXml(text)}</w:t></w:r></w:p>`;
}

export function buildSampleDocx(): Buffer {
  const q1 = OFFICE_SAMPLE_QUESTIONS[0];
  const q2 = OFFICE_SAMPLE_QUESTIONS[1];
  const paragraphs = [
    wordParagraph("ĐỀ THI MẪU ATBMTT (Hỗ trợ đánh dấu đáp án bằng dấu *, dòng Đáp án:, hoặc gạch chân/tô đỏ)", { bold: true }),
    wordParagraph(`Câu 1: ${q1.text}`, { bold: true }),
    ...q1.choices.map((choice, idx) => {
      const letter = String.fromCharCode(65 + idx);
      const prefix = idx === q1.correct_index ? `*${letter}. ` : `${letter}. `;
      return wordParagraph(`${prefix}${choice}`);
    }),
    wordParagraph(`Câu 2: ${q2.text}`, { bold: true }),
    ...q2.choices.map((choice, idx) => {
      const letter = String.fromCharCode(65 + idx);
      return wordParagraph(`${letter}. ${choice}`);
    }),
    wordParagraph(`Đáp án: ${String.fromCharCode(65 + q2.correct_index)}`),
    wordParagraph("Câu 3: Cơ chế nào trên Android giúp ngăn chụp và quay màn hình thi?", { bold: true }),
    wordParagraph("A. FLAG_SECURE (được gạch chân và tô màu đỏ để nhận diện tự động)", { underline: true, color: "C00000" }),
    wordParagraph("B. Tắt độ sáng màn hình"),
    wordParagraph("C. Chế độ máy bay"),
    wordParagraph("D. Bộ nhớ đệm trình duyệt"),
  ].join("");

  const documentXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">' +
    `<w:body>${paragraphs}<w:sectPr/></w:body></w:document>`;

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
    "</Types>";

  const rels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>' +
    "</Relationships>";

  return buildZipArchive([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rels },
    { name: "word/document.xml", content: documentXml },
  ]);
}

function xlsxInlineCell(ref: string, text: string): string {
  return `<c r="${ref}" t="inlineStr"><is><t>${escapeXml(text)}</t></is></c>`;
}

export function buildSampleXlsx(): Buffer {
  const rows: string[][] = [
    ["question", "choice_a", "choice_b", "choice_c", "choice_d", "correct"],
    ...OFFICE_SAMPLE_QUESTIONS.map((q) => [
      q.text,
      q.choices[0] ?? "",
      q.choices[1] ?? "",
      q.choices[2] ?? "",
      q.choices[3] ?? "",
      String.fromCharCode(65 + q.correct_index),
    ]),
  ];

  const sheetRows = rows
    .map((row, rowIdx) => {
      const cells = row
        .map((val, colIdx) => xlsxInlineCell(`${String.fromCharCode(65 + colIdx)}${rowIdx + 1}`, val))
        .join("");
      return `<row r="${rowIdx + 1}">${cells}</row>`;
    })
    .join("");

  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<sheetData>${sheetRows}</sheetData></worksheet>`;

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="CauHoi" sheetId="1" r:id="rId1"/></sheets></workbook>';

  const workbookRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    "</Relationships>";

  const rootRels =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    "</Relationships>";

  const contentTypes =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    "</Types>";

  return buildZipArchive([
    { name: "[Content_Types].xml", content: contentTypes },
    { name: "_rels/.rels", content: rootRels },
    { name: "xl/workbook.xml", content: workbookXml },
    { name: "xl/_rels/workbook.xml.rels", content: workbookRels },
    { name: "xl/worksheets/sheet1.xml", content: sheetXml },
  ]);
}
