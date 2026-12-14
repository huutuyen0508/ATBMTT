"""Optional rich demo data seeder for presenting M7-M8 analytics & teacher dashboard.

Run manually inside the API container (or locally against DATABASE_URL) when you want
rich realistic exams, 16 student accounts (sv01..sv16), and completed sessions with
simulated anomaly patterns (collusion similarity, speed-runner Z-score, low Shannon
entropy, and background-leave warnings) without altering default acceptance accounts.

Usage:
    docker compose exec api python -m backend.seed_demo_analytics
"""

from __future__ import annotations

import os
import random
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import psycopg
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb

from .auth import device_key, password_hash

DEMO_EXAMS = [
    {
        "id": "atbmtt-mat-ma-hoc",
        "title": "Kiểm tra Mật mã học & Chữ ký số (Demo Analytics)",
        "duration_seconds": 1800,
        "max_attempts": 2,
        "questions": [
            ("Thuật toán ký số bất đối xứng nào được hệ thống dùng để ký JWT?", ["Ed25519 (EdDSA)", "MD5", "Base64", "RC4"], 0),
            ("Mục đích chính của muối (salt) khi băm mật khẩu là gì?", ["Chống bảng cầu vồng (rainbow table)", "Giảm dung lượng DB", "Mã hóa ngược mật khẩu", "Tăng tốc đường truyền"], 0),
            ("TLS 1.3 đảm bảo tính chất nào trên đường truyền?", ["Bí mật, toàn vẹn và xác thực máy chủ", "Nén ảnh nhanh hơn", "Thay thế firewall", "Tự động sao lưu"], 0),
            ("Hàm băm nào KHÔNG còn an toàn để chống đụng độ?", ["SHA-1 và MD5", "SHA-256", "SHA-384", "BLAKE2b"], 0),
            ("Cơ chế nào giúp phát hiện Refresh Token bị đánh cắp và tái sử dụng?", ["Refresh Token Rotation + Reuse Detection", "Lưu token ở localStorage", "Tăng thời hạn JWT lên 30 ngày", "Tắt HTTPS"], 0),
            ("Biên lai điểm (Signed Score Receipt) giúp giải quyết rủi ro nào?", ["Chống chối bỏ và phát hiện sửa điểm trái phép", "Tăng tốc chấm điểm", "Ẩn danh giảng viên", "Tắt kiểm tra hết giờ"], 0),
            ("HMAC-SHA256 hash-chain trong bảng audit_logs có tác dụng gì?", ["Phát hiện mọi hành vi sửa/xóa dòng nhật ký", "Mã hóa mật khẩu thí sinh", "Tăng tốc truy vấn SQL", "Chặn chụp màn hình"], 0),
            ("Nguyên tắc đặc quyền tối thiểu (Least Privilege) trên PostgreSQL là gì?", ["Role ứng dụng chỉ có quyền tối thiểu, cấm UPDATE/DELETE audit_logs", "Dùng tài khoản superuser cho mọi truy vấn", "Mở port 5432 ra Internet", "Tắt xác thực mật khẩu DB"], 0),
            ("Certificate Pinning trên ứng dụng Android chống lại kiểu tấn công nào?", ["MITM bằng chứng chỉ giả mạo (rogue CA)", "Tấn công tràn bộ đệm SQL", "Tấn công Phishing qua email", "Lỗi CSS trình duyệt"], 0),
            ("Anti-Replay Nonce + Timestamp giúp ngăn chặn tấn công nào?", ["Bắt gói tin hợp lệ rồi gửi phát lại nhiều lần", "Quét cổng mạng", "Đoán mật khẩu", "Sửa giao diện trình duyệt"], 0),
            ("Cờ FLAG_SECURE trên Android bảo vệ tài nguyên nào?", ["Ngăn chụp màn hình, quay màn hình và ẩn xem trước Recent Apps", "Mã hóa ổ cứng", "Chặn Wi-Fi công cộng", "Khóa bàn phím"], 0),
            ("Privacy by Design trong hệ thống thi thể hiện rõ nhất qua điểm nào?", ["Không quay camera/micro, dùng mã thiết bị giả danh và có thời hạn lưu trữ", "Ghi hình thí sinh 24/7", "Lưu vĩnh viễn mọi dữ liệu cá nhân", "Tự động trừ điểm khi có cảnh báo"], 0),
        ],
    },
    {
        "id": "atbmtt-bao-mat-web",
        "title": "Kiểm tra An toàn Ứng dụng Web & API",
        "duration_seconds": 1200,
        "max_attempts": 1,
        "questions": [
            ("Thuộc tính cookie nào ngăn JavaScript đọc cookie phiên đăng nhập?", ["HttpOnly", "Max-Age", "Domain", "Path"], 0),
            ("Tiền tố __Host- trên cookie bắt buộc điều kiện gì?", ["Secure, Path=/ và không gắn Domain", "Cho phép gửi qua HTTP", "Dùng được ở mọi subdomain", "Không cần HTTPS"], 0),
            ("Kiểm tra header Origin cùng miền trên BFF giúp phòng chống tấn công nào?", ["CSRF (Cross-Site Request Forgery)", "SQL Injection", "Buffer Overflow", "ARP Spoofing"], 0),
            ("Header X-Frame-Options: DENY chống tấn công nào?", ["Clickjacking", "XSS phản xạ", "Zip Bomb", "Man-in-the-Middle"], 0),
            ("Vì sao phải kiểm tra Magic Bytes và chặn vbaProject.bin khi nhận tệp Word?", ["Chống giả mạo định dạng và chặn Macro VBA độc hại", "Giảm kích thước tệp", "Tăng tốc tải trang", "Đổi phông chữ tự động"], 0),
            ("Từ chối <!DOCTYPE và <!ENTITY khi parse XML phòng chống lỗ hổng nào?", ["XXE và Billion Laughs DoS", "CSRF", "Open Redirect", "Clickjacking"], 0),
        ],
    },
    {
        "id": "atbmtt-cuoi-ky-du-phong",
        "title": "Đề dự phòng Cuối kỳ ATBMTT (Bản nháp chưa phát)",
        "duration_seconds": 2700,
        "max_attempts": 1,
        "status": "draft",
        "questions": [
            ("Ba trụ cột của mô hình CIA trong An toàn thông tin là gì?", ["Confidentiality, Integrity, Availability", "Control, Identity, Access", "Cloud, Internet, Auth", "Code, Input, Audit"], 0),
            ("Chuẩn nào khuyến nghị quy trình kiểm thử bảo mật ứng dụng di động?", ["OWASP MASVS / MSTG", "HTML5", "IEEE 802.11", "SMTP"], 0),
            ("Khi giáo viên khóa tài khoản thí sinh, hệ thống cần làm gì với JWT đang sống?", ["Tăng token_version và thu hồi toàn bộ refresh token ngay lập tức", "Đợi đến ngày hôm sau", "Chỉ ẩn nút đăng nhập ở frontend", "Xóa toàn bộ bảng điểm"], 0),
            ("Mục đích của phân tích tương đồng đáp án & Z-score thời gian là gì?", ["Cung cấp chỉ báo tham khảo để giảng viên rà soát thủ công", "Tự động hủy bài thi không cần xem xét", "Thay thế hoàn toàn giám thị", "Công khai điểm cho mọi thí sinh"], 0),
        ],
    },
]


def _make_stored_questions(raw_questions: list[tuple[str, list[str], int]]) -> list[dict]:
    stored = []
    for idx, (text, choices, correct_idx) in enumerate(raw_questions, start=1):
        opts = [{"id": f"c{idx}_{c_idx + 1}", "text": label} for c_idx, label in enumerate(choices)]
        stored.append({
            "id": f"q{idx}",
            "text": text,
            "choices": opts,
            "correct_choice_id": opts[correct_idx]["id"],
        })
    return stored


def seed_demo_analytics(conn: psycopg.Connection, demo_password: str) -> dict:
    rng = random.Random(20261214)  # Deterministic demo dataset
    pw_hash = password_hash(demo_password)
    student_ids = [f"sv{i:02d}" for i in range(1, 17)]

    for sid in student_ids:
        conn.execute(
            """INSERT INTO accounts (id, password_hash, role, is_active)
               VALUES (%s, %s, 'student', true)
               ON CONFLICT (id) DO NOTHING""",
            (sid, pw_hash),
        )
    # Lock 1 sample account to demonstrate account lock status on /students
    conn.execute("UPDATE accounts SET is_active = false WHERE id = 'sv16'")

    for spec in DEMO_EXAMS:
        questions = _make_stored_questions(spec["questions"])
        conn.execute(
            """INSERT INTO exams (id, title, duration_seconds, max_attempts, status, privacy_notice_version, questions)
               VALUES (%s, %s, %s, %s, %s, 'v1', %s)
               ON CONFLICT (id) DO NOTHING""",
            (
                spec["id"],
                spec["title"],
                spec["duration_seconds"],
                spec["max_attempts"],
                spec.get("status", "published"),
                Jsonb(questions),
            ),
        )
        for account_id in ["teacher", "student1", "student2", *student_ids]:
            conn.execute(
                """INSERT INTO exam_access (exam_id, account_id) VALUES (%s, %s)
                   ON CONFLICT DO NOTHING""",
                (spec["id"], account_id),
            )

    # Seed realistic sessions for the primary analytics exam (idempotent: skip if already populated)
    exam_id = "atbmtt-mat-ma-hoc"
    existing = conn.execute(
        "SELECT count(*)::int AS c FROM sessions WHERE exam_id = %s", (exam_id,),
    ).fetchone()["c"]
    if existing > 0:
        conn.commit()
        return {"seeded_sessions": 0, "message": "Demo analytics sessions already present."}

    exam_row = conn.execute("SELECT questions, duration_seconds FROM exams WHERE id = %s", (exam_id,)).fetchone()
    questions = exam_row["questions"]
    base_time = datetime.now(UTC) - timedelta(hours=2)

    # Shared pattern for simulated collusion pair (sv01 & sv02 pick identical wrong + right choices)
    collusion_picks = {}
    for idx, q in enumerate(questions):
        collusion_picks[q["id"]] = q["choices"][0 if idx % 3 != 2 else 2]["id"]

    created_sessions = 0
    for idx, sid in enumerate(student_ids[:15], start=1):
        session_id = uuid4()
        started = base_time + timedelta(minutes=idx * 2)
        deadline = started + timedelta(seconds=exam_row["duration_seconds"])
        closed = started + timedelta(seconds=90 if sid == "sv03" else rng.randint(540, 1200))

        # Deterministically choose answers per persona
        selected: dict[str, tuple[str, int]] = {}
        for q in questions:
            choices = q["choices"]
            if sid in ("sv01", "sv02"):
                # Collusion pair: identical answer pattern
                chosen_id = collusion_picks[q["id"]]
                elapsed = rng.randint(15_000, 35_000)
            elif sid == "sv03":
                # Speed-runner: answers every question in ~1.5-2.5s (triggers Z-score timing anomaly)
                chosen_id = choices[0]["id"] if rng.random() < 0.75 else choices[1]["id"]
                elapsed = rng.randint(1_200, 2_400)
            elif sid == "sv04":
                # Pattern-guesser: always picks position index 1 -> 0 bits Shannon entropy!
                chosen_id = choices[1]["id"]
                elapsed = rng.randint(6_000, 14_000)
            else:
                # Normal students with varied accuracy & normal reading times
                if rng.random() < 0.65:
                    chosen_id = q["correct_choice_id"]
                else:
                    wrong = [c["id"] for c in choices if c["id"] != q["correct_choice_id"]]
                    chosen_id = rng.choice(wrong)
                elapsed = rng.randint(20_000, 55_000)
            selected[q["id"]] = (chosen_id, elapsed)

        score = sum(selected[q["id"]][0] == q["correct_choice_id"] for q in questions)
        conn.execute(
            """INSERT INTO sessions
               (id, exam_id, student_id, attempt_number, device_key, status,
                started_at, deadline_at, closed_at, privacy_notice_version, privacy_notice_accepted_at, score, questions)
               VALUES (%s, %s, %s, 1, %s, 'submitted', %s, %s, %s, 'v1', %s, %s, %s)""",
            (
                session_id,
                exam_id,
                sid,
                device_key(f"demo-device-{sid}"),
                started,
                deadline,
                closed,
                started,
                score,
                Jsonb(questions),
            ),
        )
        for q_id, (choice_id, elapsed_ms) in selected.items():
            conn.execute(
                """INSERT INTO answers (session_id, question_id, choice_id, changed_count, first_elapsed_ms)
                   VALUES (%s, %s, %s, 0, %s)""",
                (session_id, q_id, choice_id, elapsed_ms),
            )

        # Add background-leave events (R03) for sv01, sv02, and sv05
        if sid in ("sv01", "sv02", "sv05"):
            bg_count = 4 if sid == "sv05" else 2
            for ev_i in range(bg_count):
                conn.execute(
                    """INSERT INTO events (session_id, event_id, type, signal, received_at)
                       VALUES (%s, %s, 'background', 'app_paused', %s)""",
                    (session_id, uuid4(), started + timedelta(minutes=ev_i + 1)),
                )
        created_sessions += 1

    conn.commit()
    return {"seeded_exams": len(DEMO_EXAMS), "seeded_students": len(student_ids), "seeded_sessions": created_sessions}


def main() -> None:
    dsn = os.environ.get("APP_DATABASE_URL", "").strip() or os.environ["DATABASE_URL"]
    demo_pw = os.environ.get("DEMO_PASSWORD", "").strip() or "AtbmttDemo@2026"
    with psycopg.connect(dsn, row_factory=dict_row) as conn:
        summary = seed_demo_analytics(conn, demo_pw)
    print(summary)


if __name__ == "__main__":
    main()
