import os
from urllib.parse import quote, urlsplit

import requests
import streamlit as st

STATUSES = {"active": "Đang thi", "submitted": "Đã nộp", "expired": "Hết giờ"}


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
    if isinstance(error, requests.HTTPError) and error.response.status_code == 401:
        if st.session_state.get("access_token"):
            del st.session_state["access_token"]
            st.session_state["session_expired"] = True
            st.rerun()
        st.error("Tên đăng nhập hoặc mật khẩu không đúng.")
    elif isinstance(error, requests.HTTPError) and error.response.status_code in (403, 404):
        st.error("Bạn không có quyền xem dữ liệu này.")
    else:
        st.error("Không thể tải dữ liệu từ API. Hãy thử lại.")


def login():
    if st.session_state.pop("session_expired", False):
        st.warning("Phiên đăng nhập đã hết hạn. Hãy đăng nhập lại.")
    with st.form("login", clear_on_submit=True):
        username = st.text_input("Tên đăng nhập")
        password = st.text_input("Mật khẩu", type="password")
        submitted = st.form_submit_button("Đăng nhập")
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
        st.rerun()


@st.fragment(run_every=5)
def results(exam_id):
    warnings_only = st.checkbox("Chỉ hiện bài có cảnh báo")
    st.button("Làm mới")
    try:
        attempts = api("GET", f"/exams/{quote(exam_id, safe='')}/results")["results"]
    except (requests.RequestException, ValueError, OSError) as error:
        show_api_error(error)
        return
    if warnings_only:
        attempts = [attempt for attempt in attempts if attempt["warnings"]]
    if not attempts:
        st.info("Chưa có kết quả phù hợp.")
        return

    rows = []
    for attempt in attempts:
        score = "—" if attempt["score"] is None else f"{attempt['score']}/{attempt['total_questions']}"
        rows.append({
            "Thí sinh": attempt["student_id"],
            "Phiên": attempt["session_id"],
            "Trạng thái": STATUSES[attempt["status"]],
            "Điểm": score,
            "Bắt đầu (UTC)": attempt["started_at"],
            "Hạn nộp (UTC)": attempt["deadline_at"],
            "Kết thúc (UTC)": attempt["closed_at"],
            "Điểm bất thường": attempt["anomaly_score"],
        })
    st.dataframe(rows, hide_index=True)
    for attempt in attempts:
        if attempt["warnings"]:
            with st.expander(f"Cảnh báo · {attempt['student_id']} · {attempt['session_id']}"):
                for warning in attempt["warnings"]:
                    st.text(
                        f"{warning['rule']} · {warning['reason']}\n"
                        f"Quan sát: {warning['observed']} · Ngưỡng: {warning['threshold']}"
                    )


st.set_page_config(page_title="Kết quả thi", layout="wide")
st.title("Kết quả thi")
if st.session_state.get("access_token"):
    if st.button("Đăng xuất", key="logout"):
        del st.session_state["access_token"]
        st.rerun()
    try:
        exams = api("GET", "/exams")["exams"]
    except (requests.RequestException, ValueError, OSError) as error:
        show_api_error(error)
    else:
        if exams:
            titles = {exam["id"]: exam["title"] for exam in exams}
            exam_id = st.selectbox("Đề thi", titles, format_func=titles.__getitem__)
            results(exam_id)
        else:
            st.info("Bạn chưa được phân quyền xem đề thi nào.")
else:
    login()
