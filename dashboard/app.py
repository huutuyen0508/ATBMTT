import os
from collections import Counter
from datetime import datetime
from urllib.parse import quote, urlsplit

import requests
import streamlit as st

try:
    from dashboard.exam_io import (
        SAMPLE_CSV,
        SAMPLE_JSON,
        VN_TZ,
        build_results_csv,
        format_vn_time,
        parse_questions_csv,
        parse_questions_json,
    )
except ImportError:
    from exam_io import (
        SAMPLE_CSV,
        SAMPLE_JSON,
        VN_TZ,
        build_results_csv,
        format_vn_time,
        parse_questions_csv,
        parse_questions_json,
    )

STATUSES = {"active": "Đang thi", "submitted": "Đã nộp", "expired": "Hết giờ", "revoked": "Đã thu hồi"}
RULES_META = [
    ("R01", "Trả lời quá nhanh", "Lần chọn đầu < 2 giây"),
    ("R02", "Đổi đáp án nhiều", "Đổi > 5 lần đã lưu"),
    ("R03", "Rời ứng dụng", "Chuyển nền ≥ 2 lượt"),
    ("R04", "Dấu hiệu root", "Phát hiện tín hiệu root"),
]

CUSTOM_CSS = """
<style>
.block-container { padding-top: 1.5rem; padding-bottom: 2rem; }
div[data-testid="stMetric"] {
    background: #F8FAFC;
    border: 1px solid #E2E8F0;
    border-radius: 12px;
    padding: 0.75rem 1rem;
}
.rule-card {
    border-radius: 12px;
    padding: 0.85rem 1rem;
    border: 1px solid #E2E8F0;
    background: #FFFFFF;
}
.rule-card.alert {
    border-color: #FDBA74;
    background: #FFF7ED;
}
.rule-code {
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.04em;
    color: #164D64;
    text-transform: uppercase;
}
.rule-card.alert .rule-code { color: #C2410C; }
.rule-title { font-size: 0.95rem; font-weight: 600; color: #0F172A; margin-top: 2px; }
.rule-count { font-size: 1.45rem; font-weight: 700; color: #0F172A; margin: 4px 0 2px; }
.rule-card.alert .rule-count { color: #C2410C; }
.rule-desc { font-size: 0.8rem; color: #64748B; }
</style>
"""


def api(method, path, *, data=None):
    base = os.environ.get("API_BASE_URL", "https://localhost:8443/api/v1").rstrip("/")
    url = urlsplit(base)
    if url.scheme != "https" or not url.hostname or url.username or url.query or url.fragment:
        raise ValueError("API_BASE_URL phải là địa chỉ HTTPS của API.")
    if not base.endswith("/api/v1"):
        base += "/api/v1"
    token = st.session_state.get("access_token")
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    response = requests.request(
        method, base + path, headers=headers, json=data, timeout=5,
        verify=os.environ.get("API_CA_FILE") or True, allow_redirects=False,
    )
    if 300 <= response.status_code < 400:
        raise ValueError("API trả về địa chỉ chuyển hướng.")
    response.raise_for_status()
    return response.json()


def show_api_error(error):
    if isinstance(error, requests.HTTPError) and error.response is not None:
        code = error.response.status_code
        if code == 401:
            if st.session_state.get("access_token"):
                del st.session_state["access_token"]
                st.session_state["session_expired"] = True
                st.rerun()
            st.error("Tên đăng nhập hoặc mật khẩu không đúng.")
            return
        if code == 429:
            st.error("Đăng nhập sai quá nhiều lần. Vui lòng chờ một lát rồi thử lại.")
            return
        if code in (403, 404):
            st.error("Bạn không có quyền truy cập hoặc dữ liệu không tồn tại.")
            return
        if code in (409, 422):
            try:
                detail = error.response.json().get("error", {}).get("message")
            except ValueError:
                detail = None
            st.error(detail or "Dữ liệu gửi lên không hợp lệ hoặc bị trùng.")
            return
    st.error("Không thể tải hoặc xử lý dữ liệu từ API. Hãy thử lại.")


def login():
    st.caption("Hệ thống giám sát kết quả thi & rà soát cảnh báo · Privacy by Design")
    if st.session_state.pop("session_expired", False):
        st.warning("Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.")
    _col_left, col_center, _col_right = st.columns([1, 2, 1])
    with col_center:
        with st.form("login", clear_on_submit=True):
            st.subheader("Đăng nhập giảng viên")
            username = st.text_input("Tên đăng nhập")
            password = st.text_input("Mật khẩu", type="password")
            submitted = st.form_submit_button("Đăng nhập", use_container_width=True, type="primary")
        if submitted:
            try:
                account = api("POST", "/auth/login", data={"username": username.strip(), "password": password})
            except (requests.RequestException, ValueError, OSError) as error:
                show_api_error(error)
                return
            if account["role"] != "teacher":
                st.error("Hãy dùng tài khoản giảng viên.")
                return
            st.session_state["access_token"] = account["access_token"]
            st.session_state["username"] = username.strip()
            st.rerun()


@st.fragment(run_every=5)
def results(exam_id):
    try:
        all_attempts = api("GET", f"/exams/{quote(exam_id, safe='')}/results")["results"]
    except (requests.RequestException, ValueError, OSError) as error:
        show_api_error(error)
        return

    updated_at = datetime.now(VN_TZ).strftime("%H:%M:%S")
    graded = [a for a in all_attempts if a["score"] is not None]
    flagged_count = sum(1 for a in all_attempts if a["warnings"])
    avg_text = (
        f"{sum(a['score'] for a in graded) / len(graded):.1f}/{graded[0]['total_questions']}"
        if graded else "—"
    )

    m1, m2, m3, m4 = st.columns(4)
    m1.metric("Tổng phiên thi", len(all_attempts))
    m2.metric("Đã chốt bài", len(graded))
    m3.metric("Điểm trung bình", avg_text)
    m4.metric("Bài có cảnh báo", flagged_count)

    st.write("")
    ctrl1, ctrl2, ctrl3 = st.columns([2.2, 1.3, 1.5], vertical_alignment="center")
    with ctrl1:
        warnings_only = st.checkbox("Chỉ hiện bài có cảnh báo")
        st.caption(f"Tự động đồng bộ mỗi 5 giây · Cập nhật lúc {updated_at} (UTC+7)")
    with ctrl2:
        if st.button("↻ Làm mới ngay", key="refresh_results", use_container_width=True):
            st.session_state["refresh_toast"] = f"Đã tải lại dữ liệu mới nhất lúc {updated_at}"
            st.rerun(scope="app")

    attempts = [a for a in all_attempts if a["warnings"]] if warnings_only else all_attempts
    rows = []
    for attempt in attempts:
        score = "—" if attempt["score"] is None else f"{attempt['score']}/{attempt['total_questions']}"
        rules = ", ".join(w["rule"] for w in attempt["warnings"]) or "Không"
        rows.append({
            "Thí sinh": attempt["student_id"],
            "Phiên": attempt["session_id"],
            "Trạng thái": STATUSES[attempt["status"]],
            "Điểm": score,
            "Bắt đầu (UTC+7)": format_vn_time(attempt["started_at"]),
            "Hạn nộp (UTC+7)": format_vn_time(attempt["deadline_at"]),
            "Kết thúc (UTC+7)": format_vn_time(attempt["closed_at"]),
            "Điểm bất thường": attempt["anomaly_score"],
            "Quy tắc cảnh báo": rules,
        })

    with ctrl3:
        st.download_button(
            "⬇ Tải bảng điểm (.csv)",
            data=build_results_csv(rows),
            file_name=f"ket-qua-{exam_id}.csv",
            mime="text/csv",
            disabled=not rows,
            use_container_width=True,
        )

    if not attempts:
        st.info("Chưa có kết quả phù hợp.")
        return

    st.dataframe(
        rows,
        hide_index=True,
        use_container_width=True,
        column_config={
            "Phiên": st.column_config.TextColumn("Mã phiên", width="medium"),
            "Điểm bất thường": st.column_config.NumberColumn("Bất thường (0–4)", format="%d / 4"),
        },
    )

    rule_counts = Counter(w["rule"] for a in attempts for w in a["warnings"])
    st.markdown("#### Tổng hợp 4 quy tắc cảnh báo")
    rule_cols = st.columns(4)
    for col, (code, title, desc) in zip(rule_cols, RULES_META, strict=True):
        count = rule_counts.get(code, 0)
        card_class = "rule-card alert" if count > 0 else "rule-card"
        col.markdown(
            f'<div class="{card_class}">'
            f'<div class="rule-code">{code}</div>'
            f'<div class="rule-title">{title}</div>'
            f'<div class="rule-count">{count} phiên</div>'
            f'<div class="rule-desc">{desc}</div>'
            f"</div>",
            unsafe_allow_html=True,
        )

    st.write("")
    st.markdown("#### Chi tiết phiên cần rà soát")
    has_warnings = False
    for attempt in attempts:
        if attempt["warnings"]:
            has_warnings = True
            rule_tags = ", ".join(w["rule"] for w in attempt["warnings"])
            header = (
                f"{attempt['student_id']} · {attempt['anomaly_score']}/4 điểm bất thường "
                f"({rule_tags}) · Phiên {attempt['session_id'][:8]}…"
            )
            with st.expander(header):
                for warning in attempt["warnings"]:
                    st.text(
                        f"{warning['rule']} · {warning['reason']}\n"
                        f"Quan sát: {warning['observed']} · Ngưỡng: {warning['threshold']}"
                    )
    if not has_warnings:
        st.caption("Không có phiên nào kích hoạt cảnh báo trong danh sách đang xem.")


def exam_manager():
    st.subheader("Tạo đề thi mới từ tệp CSV hoặc JSON")
    st.caption(
        "Giảng viên tải file câu hỏi mẫu bên dưới, soạn đề và tải lên. "
        "Đề mới sẽ tự động hiển thị trên ứng dụng Android của các thí sinh được phân quyền."
    )
    dl1, dl2 = st.columns(2)
    dl1.download_button(
        "⬇ Tải file mẫu CSV",
        data=SAMPLE_CSV.encode("utf-8-sig"),
        file_name="mau-de-thi.csv",
        mime="text/csv",
        use_container_width=True,
    )
    dl2.download_button(
        "⬇ Tải file mẫu JSON",
        data=SAMPLE_JSON.encode("utf-8"),
        file_name="mau-de-thi.json",
        mime="application/json",
        use_container_width=True,
    )

    try:
        students = api("GET", "/students")["students"]
    except (requests.RequestException, ValueError, OSError, KeyError):
        students = []

    with st.container(border=True):
        col_a, col_b = st.columns(2)
        with col_a:
            exam_title = st.text_input("Tên đề thi", placeholder="Ví dụ: Kiểm tra giữa kỳ ATBMTT", key="new_exam_title")
            exam_slug = st.text_input(
                "Mã đề (tùy chọn, chỉ chữ thường/số/-/_)",
                placeholder="Để trống để hệ thống tự sinh mã",
                key="new_exam_slug",
            )
        with col_b:
            duration_minutes = st.number_input("Thời lượng làm bài (phút)", min_value=1, max_value=240, value=20)
            selected_students = st.multiselect(
                "Thí sinh được phân quyền làm đề (mặc định chọn tất cả)",
                options=students,
                default=students,
                key="new_exam_students",
            )

        uploaded = st.file_uploader("Tải tệp câu hỏi (.csv hoặc .json)", type=["csv", "json"], key="exam_file")
        pasted = st.text_area(
            "Hoặc dán trực tiếp nội dung CSV/JSON (nếu không tải tệp)",
            height=140,
            placeholder="Dán nội dung theo đúng định dạng file mẫu CSV hoặc JSON...",
            key="exam_pasted",
        )

    parsed_questions = None
    parse_error = None
    raw_text = ""
    is_json = False
    if uploaded is not None:
        raw_text = uploaded.getvalue().decode("utf-8-sig", errors="replace")
        is_json = uploaded.name.lower().endswith(".json")
    elif pasted.strip():
        raw_text = pasted
        is_json = pasted.lstrip().startswith(("[", "{"))

    if raw_text.strip():
        try:
            parsed_questions = parse_questions_json(raw_text) if is_json else parse_questions_csv(raw_text)
        except (ValueError, TypeError) as err:
            parse_error = str(err)

    if parse_error:
        st.error(parse_error)
    elif parsed_questions:
        st.success(f"Đã đọc hợp lệ {len(parsed_questions)} câu hỏi. Xem trước bên dưới:")
        preview_rows = [
            {
                "STT": idx,
                "Câu hỏi": q["text"],
                "Số lựa chọn": len(q["choices"]),
                "Đáp án đúng (chỉ lưu ở server)": q["choices"][q["correct_index"]],
            }
            for idx, q in enumerate(parsed_questions, start=1)
        ]
        st.dataframe(preview_rows, hide_index=True, use_container_width=True)

    if st.button("Tạo đề thi mới", type="primary", key="create_exam_btn"):
        if not exam_title.strip():
            st.error("Vui lòng nhập tên đề thi.")
            return
        if not parsed_questions:
            st.error("Vui lòng tải lên tệp CSV/JSON hợp lệ hoặc dán nội dung câu hỏi.")
            return
        payload = {
            "title": exam_title.strip(),
            "duration_seconds": int(duration_minutes) * 60,
            "questions": parsed_questions,
        }
        if exam_slug.strip():
            payload["id"] = exam_slug.strip()
        if students:
            payload["student_ids"] = selected_students
        try:
            created = api("POST", "/exams", data=payload)
        except (requests.RequestException, ValueError, OSError) as error:
            show_api_error(error)
            return
        st.session_state["created_exam_notice"] = (
            f"Đã tạo đề '{created['title']}' (mã: {created['id']}, {created['question_count']} câu, "
            f"gán cho {len(created['assigned_students'])} thí sinh)."
        )
        st.rerun()


st.set_page_config(page_title="ATBMTT · Bảng điều khiển giảng viên", layout="wide")
st.markdown(CUSTOM_CSS, unsafe_allow_html=True)

top_left, top_right = st.columns([5, 1], vertical_alignment="center")
with top_left:
    st.title("ATBMTT · Kết quả thi & Quản lý đề")

if st.session_state.get("access_token"):
    with top_right:
        if st.button("Đăng xuất", key="logout", use_container_width=True):
            del st.session_state["access_token"]
            st.session_state.pop("username", None)
            st.rerun()

    if toast_msg := st.session_state.pop("refresh_toast", None):
        st.toast(toast_msg)
    if notice := st.session_state.pop("created_exam_notice", None):
        st.success(notice)

    tab_results, tab_manage = st.tabs(["Kết quả & Cảnh báo", "Quản lý & Tạo đề thi"])
    with tab_results:
        try:
            exams = api("GET", "/exams")["exams"]
        except (requests.RequestException, ValueError, OSError) as error:
            show_api_error(error)
        else:
            if exams:
                titles = {exam["id"]: f"{exam['title']} ({exam['id']})" for exam in exams}
                exam_id = st.selectbox("Đề thi", list(titles), format_func=titles.__getitem__)
                results(exam_id)
            else:
                st.info("Bạn chưa được phân quyền xem đề thi nào.")
    with tab_manage:
        exam_manager()
else:
    login()
