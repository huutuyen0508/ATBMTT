"""Initialize PostgreSQL schema, least-privilege runtime role, and demo seed data."""

import os
from pathlib import Path
from uuid import uuid4

import psycopg
from psycopg import sql
from psycopg.types.json import Jsonb

from .auth import password_hash

QUESTIONS = [
    ("Mục đích chính của HTTPS là gì?", "Bảo vệ dữ liệu truyền giữa máy khách và máy chủ", "Thay cho sao lưu", "Xóa mật khẩu", "Nén toàn bộ dữ liệu"),
    ("Khi nhận thư yêu cầu cung cấp mật khẩu, bạn nên làm gì?", "Kiểm tra độc lập với bên gửi", "Gửi lại mật khẩu", "Mở mọi tệp đính kèm", "Chuyển thư cho tất cả mọi người"),
    ("Tài khoản nào nên được cấp quyền quản trị?", "Tài khoản thực sự cần quyền đó", "Mọi tài khoản mới", "Mọi tài khoản khách", "Tài khoản dùng chung"),
    ("Mật khẩu nên được lưu như thế nào?", "Băm với muối ngẫu nhiên và hàm chuyên dụng", "Dạng văn bản thuần túy", "Dưới dạng ảnh", "Mã hóa Base64"),
    ("Khi mất thiết bị có dữ liệu quan trọng, bạn nên làm gì?", "Báo ngay và thu hồi quyền truy cập", "Chờ đến tháng sau", "Công khai mã mở khóa", "Tắt sao lưu"),
    ("Xác thực đa yếu tố bổ sung gì?", "Một yếu tố xác minh độc lập", "Một bản sao mật khẩu giống hệt", "Một quyền quản trị", "Một định dạng tệp"),
    ("Dữ liệu dùng để kiểm thử công khai nên là gì?", "Dữ liệu giả lập", "Hồ sơ cá nhân thật", "Mật khẩu của giảng viên", "Khóa bí mật"),
    ("Cách bảo vệ bản sao lưu khỏi lỗi máy chính là gì?", "Giữ bản sao tách biệt và thử khôi phục", "Chỉ sao chép trong cùng thư mục", "Đổi tên tệp gốc", "Giữ bản sao mà không kiểm tra"),
    ("Vì sao máy chủ phải xác thực quyền truy cập từng phiên?", "Vì người dùng chỉ được đọc hoặc ghi phiên được cấp quyền", "Vì thiết bị có màn hình nhỏ", "Vì tên tệp có thể dài", "Vì đồng hồ có thể dùng múi giờ khác"),
    ("Điều gì giúp nhận ra một yêu cầu đã được xử lý?", "ID yêu cầu ổn định và bản ghi kết quả", "Màu nút giao diện", "Địa chỉ máy in", "Tên hệ điều hành"),
    ("Trong kỳ thi, nguồn nào quyết định thời hạn nộp?", "Đồng hồ máy chủ", "Đồng hồ do thí sinh chỉnh", "Thời gian ghi trong tên tệp", "Tuổi thiết bị"),
    ("Điểm số bài thi nên được tính ở đâu?", "Máy chủ có đáp án và dữ liệu đã xác minh", "App của thí sinh", "Ứng dụng nhắn tin", "Lịch làm việc"),
    ("Mã giả danh thiết bị có mục đích gì trong MVP?", "Giúp giới hạn phiên hoạt động trên thiết bị", "Đo chất lượng Internet", "Thu ảnh gương mặt", "Ghi âm môi trường"),
    ("Khi nhận cảnh báo bất thường, giảng viên nên làm gì?", "Xem xét lý do và dữ liệu liên quan", "Tự động trừ điểm ngay", "Công khai toàn bộ dữ liệu", "Xóa mọi phiên thi"),
    ("Thông báo quyền riêng tư cần giải thích điều gì?", "Mục đích, dữ liệu thu thập và quyền truy cập", "Màu giao diện", "Nhãn hiệu bàn phím", "Phiên bản phông chữ"),
    ("Khi kết nối gián đoạn, ứng dụng nên hiển thị gì?", "Đáp án đang chờ đồng bộ", "Xác nhận đã lưu dù chưa nhận phản hồi", "Mật khẩu cơ sở dữ liệu", "Không hiển thị trạng thái"),
    ("Đáp án đúng trong kỳ thi nên được gửi khi nào?", "Giữ phía máy chủ trong lúc làm bài", "Gửi cùng nội dung đề", "Gửi trong token đăng nhập", "Lưu trong tên tài khoản"),
    ("Nội dung nào không nên xuất hiện trong nhật ký?", "Mật khẩu và khóa bí mật", "Mã loại lỗi", "Thời điểm xảy ra lỗi", "Trạng thái yêu cầu"),
    ("Thử nghiệm nào kiểm tra được việc gửi lặp?", "Gửi lại cùng ID và kiểm tra số bản ghi không tăng", "Đổi màu nút", "Khởi động trình soạn thảo", "Xem kích cỡ cửa sổ"),
    ("Nguyên tắc tối thiểu hóa dữ liệu yêu cầu gì?", "Chỉ thu thập dữ liệu cần thiết cho mục đích đã nêu", "Thu thập mọi dữ liệu", "Thu âm mặc định", "Giữ mọi dữ liệu vô thời hạn"),
]

OPERATIONAL_TABLES = (
    "accounts",
    "exams",
    "exam_access",
    "sessions",
    "answers",
    "answer_receipts",
    "events",
    "refresh_tokens",
    "revoked_tokens",
    "login_attempts",
    "request_nonces",
)


def demo_questions():
    questions = []
    for number, (text, *choices) in enumerate(QUESTIONS, start=1):
        options = [{"id": str(uuid4()), "text": label} for label in choices]
        questions.append({
            "id": f"q{number}",
            "text": text,
            "choices": options,
            "correct_choice_id": options[0]["id"],
        })
    return questions


def configure_least_privilege_role(
    conn,
    app_password: str,
    *,
    role_name: str = "quiz_app",
    schema: str = "public",
) -> None:
    """Create/update least-privilege runtime DB role with append-only access to audit_logs."""
    if not 12 <= len(app_password) <= 256:
        raise ValueError("POSTGRES_APP_PASSWORD must have 12–256 characters")
    role_ident = sql.Identifier(role_name)
    schema_ident = sql.Identifier(schema)

    exists = conn.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (role_name,)).fetchone()
    if exists is None:
        conn.execute(
            sql.SQL(
                "CREATE ROLE {} LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT PASSWORD {}"
            ).format(role_ident, sql.Literal(app_password)),
        )
    else:
        conn.execute(
            sql.SQL("ALTER ROLE {} WITH LOGIN PASSWORD {}").format(role_ident, sql.Literal(app_password)),
        )

    conn.execute(sql.SQL("REVOKE ALL ON SCHEMA {} FROM {}").format(schema_ident, role_ident))
    conn.execute(sql.SQL("REVOKE ALL ON ALL TABLES IN SCHEMA {} FROM {}").format(schema_ident, role_ident))
    conn.execute(sql.SQL("REVOKE ALL ON ALL SEQUENCES IN SCHEMA {} FROM {}").format(schema_ident, role_ident))
    conn.execute(sql.SQL("GRANT USAGE ON SCHEMA {} TO {}").format(schema_ident, role_ident))

    for table in OPERATIONAL_TABLES:
        conn.execute(
            sql.SQL("GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE {}.{} TO {}").format(
                schema_ident, sql.Identifier(table), role_ident,
            ),
        )

    # Defense in depth: audit_logs is strictly append-only (SELECT + INSERT only; UPDATE/DELETE forbidden).
    conn.execute(
        sql.SQL("GRANT SELECT, INSERT ON TABLE {}.audit_logs TO {}").format(schema_ident, role_ident),
    )
    conn.execute(
        sql.SQL("GRANT USAGE, SELECT ON SEQUENCE {}.audit_logs_id_seq TO {}").format(schema_ident, role_ident),
    )
    conn.execute(
        sql.SQL("GRANT USAGE, SELECT ON SEQUENCE {}.login_attempts_id_seq TO {}").format(schema_ident, role_ident),
    )


def seed(conn, password, *, reset_passwords: bool = False):
    if not 8 <= len(password) <= 256:
        raise ValueError("DEMO_PASSWORD must have 8–256 characters")
    conn.execute(Path(__file__).with_name("schema.sql").read_text(encoding="utf-8"))
    conn.execute(
        """INSERT INTO exams (id, title, duration_seconds, max_attempts, privacy_notice_version, questions)
           VALUES ('demo', 'An toàn bảo mật môi trường thi', 1200, 1, 'v1', %s)
           ON CONFLICT (id) DO NOTHING""",
        (Jsonb(demo_questions()),),
    )
    upsert_sql = (
        """INSERT INTO accounts (id, password_hash, role) VALUES (%s, %s, %s)
           ON CONFLICT (id) DO UPDATE SET password_hash = EXCLUDED.password_hash"""
        if reset_passwords
        else """INSERT INTO accounts (id, password_hash, role) VALUES (%s, %s, %s)
                ON CONFLICT (id) DO NOTHING"""
    )
    for username, role in (("student1", "student"), ("student2", "student"), ("teacher", "teacher")):
        conn.execute(upsert_sql, (username, password_hash(password), role))
        conn.execute(
            """INSERT INTO exam_access (exam_id, account_id) VALUES ('demo', %s)
               ON CONFLICT DO NOTHING""",
            (username,),
        )


if __name__ == "__main__":
    reset = os.environ.get("SEED_RESET_DEMO_PASSWORDS", "0").strip() == "1"
    with psycopg.connect(os.environ["DATABASE_URL"]) as database:
        seed(database, os.environ["DEMO_PASSWORD"], reset_passwords=reset)
        app_pw = os.environ.get("POSTGRES_APP_PASSWORD", "").strip()
        if app_pw:
            configure_least_privilege_role(database, app_pw)
