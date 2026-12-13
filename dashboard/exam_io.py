"""Helpers for parsing exam question uploads and formatting dashboard exports."""

import csv
import io
import json
from datetime import datetime, timedelta, timezone

VN_TZ = timezone(timedelta(hours=7))

SAMPLE_CSV = """question,choice_a,choice_b,choice_c,choice_d,correct
HTTPS bảo vệ yếu tố nào trên đường truyền?,Tính bí mật và toàn vẹn dữ liệu,Tăng tốc độ CPU,Thay thế sao lưu,Xóa lịch sử trình duyệt,A
Hàm băm nào phù hợp để lưu mật khẩu?,scrypt hoặc Argon2 với muối ngẫu nhiên,MD5 không muối,Base64,ROT13,A
"""

SAMPLE_JSON = json.dumps(
    [
        {
            "text": "HTTPS bảo vệ yếu tố nào trên đường truyền?",
            "choices": [
                "Tính bí mật và toàn vẹn dữ liệu",
                "Tăng tốc độ CPU",
                "Thay thế sao lưu",
                "Xóa lịch sử trình duyệt",
            ],
            "correct_index": 0,
        },
        {
            "text": "Hàm băm nào phù hợp để lưu mật khẩu?",
            "choices": [
                "scrypt hoặc Argon2 với muối ngẫu nhiên",
                "MD5 không muối",
                "Base64",
                "ROT13",
            ],
            "correct_index": 0,
        },
    ],
    ensure_ascii=False,
    indent=2,
)


def format_vn_time(value: str | None) -> str:
    if not value:
        return "—"
    try:
        dt = datetime.fromisoformat(value)
    except ValueError:
        return value
    return dt.astimezone(VN_TZ).strftime("%d/%m/%Y %H:%M:%S")


def _resolve_correct_index(raw: str, choice_count: int, row_num: int) -> int:
    token = raw.strip().upper()
    if len(token) == 1 and "A" <= token <= "F":
        idx = ord(token) - ord("A")
    elif token.isdigit():
        idx = int(token) - 1
    else:
        raise ValueError(f"Dòng {row_num}: đáp án đúng '{raw}' phải là chữ cái A-F hoặc số 1-{choice_count}.")
    if not 0 <= idx < choice_count:
        raise ValueError(f"Dòng {row_num}: đáp án đúng '{raw}' vượt quá số lựa chọn ({choice_count}).")
    return idx


def parse_questions_csv(text: str) -> list[dict]:
    cleaned = text.lstrip("\ufeff").strip()
    if not cleaned:
        raise ValueError("Nội dung CSV đang trống.")
    reader = csv.DictReader(io.StringIO(cleaned))
    if not reader.fieldnames:
        raise ValueError("Tệp CSV thiếu dòng tiêu đề.")
    normalized_headers = {name.strip().lower(): name for name in reader.fieldnames if name}
    if "question" not in normalized_headers or "correct" not in normalized_headers:
        raise ValueError("CSV cần có ít nhất các cột: question, choice_a, choice_b, ..., correct.")

    choice_cols = [
        normalized_headers[key]
        for key in ("choice_a", "choice_b", "choice_c", "choice_d", "choice_e", "choice_f")
        if key in normalized_headers
    ]
    if len(choice_cols) < 2:
        raise ValueError("CSV cần ít nhất 2 cột lựa chọn (choice_a, choice_b).")

    questions = []
    for row_num, row in enumerate(reader, start=2):
        q_text = (row.get(normalized_headers["question"]) or "").strip()
        if not q_text:
            continue
        choices = [(row.get(col) or "").strip() for col in choice_cols]
        choices = [choice for choice in choices if choice]
        if len(choices) < 2:
            raise ValueError(f"Dòng {row_num}: mỗi câu hỏi phải có ít nhất 2 lựa chọn.")
        correct_raw = row.get(normalized_headers["correct"]) or ""
        correct_index = _resolve_correct_index(correct_raw, len(choices), row_num)
        questions.append({"text": q_text, "choices": choices, "correct_index": correct_index})

    if not questions:
        raise ValueError("Không tìm thấy câu hỏi hợp lệ nào trong tệp CSV.")
    return questions


def parse_questions_json(text: str) -> list[dict]:
    cleaned = text.lstrip("\ufeff").strip()
    if not cleaned:
        raise ValueError("Nội dung JSON đang trống.")
    try:
        payload = json.loads(cleaned)
    except json.JSONDecodeError as error:
        raise ValueError(f"JSON không hợp lệ: {error.msg}.") from error

    items = payload.get("questions") if isinstance(payload, dict) else payload
    if not isinstance(items, list) or not items:
        raise ValueError("JSON phải là danh sách câu hỏi hoặc đối tượng chứa trường 'questions'.")

    questions = []
    for idx, item in enumerate(items, start=1):
        if not isinstance(item, dict):
            raise TypeError(f"Câu {idx}: cấu trúc câu hỏi không hợp lệ.")
        q_text = str(item.get("text", "")).strip()
        raw_choices = item.get("choices")
        correct_index = item.get("correct_index")
        if not q_text:
            raise ValueError(f"Câu {idx}: thiếu nội dung 'text'.")
        if not isinstance(raw_choices, list) or not 2 <= len(raw_choices) <= 6:
            raise ValueError(f"Câu {idx}: 'choices' phải gồm từ 2 đến 6 lựa chọn.")
        choices = [str(choice).strip() for choice in raw_choices]
        if any(not choice for choice in choices):
            raise ValueError(f"Câu {idx}: không được để lựa chọn rỗng.")
        if not isinstance(correct_index, int) or isinstance(correct_index, bool) or not 0 <= correct_index < len(choices):
            raise ValueError(f"Câu {idx}: 'correct_index' phải nằm trong khoảng 0..{len(choices) - 1}.")
        questions.append({"text": q_text, "choices": choices, "correct_index": correct_index})
    return questions


def _sanitize_csv_cell(value):
    if isinstance(value, str):
        stripped = value.lstrip(" ")
        if value.startswith(("\t", "\r", "\n")) or stripped.startswith(("=", "+", "-", "@")):
            return "'" + value
    return value


def build_results_csv(rows: list[dict]) -> bytes:
    buffer = io.StringIO()
    if not rows:
        return b""
    fieldnames = list(rows[0].keys())
    writer = csv.DictWriter(buffer, fieldnames=fieldnames)
    writer.writeheader()
    writer.writerows(
        {key: _sanitize_csv_cell(val) for key, val in row.items()}
        for row in rows
    )
    return buffer.getvalue().encode("utf-8-sig")
