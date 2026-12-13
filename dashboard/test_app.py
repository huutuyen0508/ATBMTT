import json
import unittest
from pathlib import Path
from unittest.mock import patch

import requests
from streamlit.testing.v1 import AppTest

from dashboard.exam_io import (
    SAMPLE_CSV,
    SAMPLE_JSON,
    build_results_csv,
    format_vn_time,
    parse_questions_csv,
    parse_questions_json,
)

APP = Path(__file__).with_name("app.py")


class ExamIOTest(unittest.TestCase):
    def test_parse_sample_csv_and_json(self):
        csv_questions = parse_questions_csv(SAMPLE_CSV)
        json_questions = parse_questions_json(SAMPLE_JSON)
        self.assertEqual(len(csv_questions), 2)
        self.assertEqual(len(json_questions), 2)
        self.assertEqual(csv_questions[0]["correct_index"], 0)
        self.assertEqual(json_questions[1]["correct_index"], 0)

    def test_parse_csv_rejects_invalid_correct_column(self):
        bad_csv = "question,choice_a,choice_b,correct\nCau 1,A,B,Z\n"
        with self.assertRaises(ValueError):
            parse_questions_csv(bad_csv)

    def test_format_vn_time_and_csv_export(self):
        self.assertEqual(format_vn_time("2026-12-07T08:00:00Z"), "07/12/2026 15:00:00")
        self.assertEqual(format_vn_time(None), "—")
        exported = build_results_csv([
            {"Thí sinh": "student1", "Điểm": "4/20"},
            {"Thí sinh": "=CMD|'/C calc'!A0", "Điểm": "+1/20"},
        ]).decode("utf-8-sig")
        self.assertIn("Thí sinh,Điểm", exported)
        self.assertIn("student1,4/20", exported)
        self.assertIn("'=CMD|'/C calc'!A0,'+1/20", exported)


class DashboardTest(unittest.TestCase):
    @patch.dict("os.environ", {"API_BASE_URL": "https://exam.test/api/v1", "API_CA_FILE": "demo-ca.pem"})
    @patch("requests.request")
    def test_teacher_reviews_filters_and_creates_exam(self, request):
        created_payloads = []
        payloads = {
            "/auth/login": {"role": "teacher", "access_token": "teacher-token"},
            "/exams": {"exams": [{"id": "exam", "title": "Đề mẫu"}]},
            "/students": {"students": ["student1", "student2"]},
            "/exams/exam/results": {"results": [
                {"session_id": "s1", "student_id": "student1", "status": "submitted",
                 "score": 1, "total_questions": 2, "started_at": "2026-12-06T08:00:00Z",
                 "deadline_at": "2026-12-06T08:10:00Z", "closed_at": "2026-12-06T08:02:00Z",
                 "anomaly_score": 1, "warnings": [
                     {"rule": "R03", "reason": "App entered background", "observed": 2, "threshold": ">= 2"}
                 ]},
                {"session_id": "s2", "student_id": "student2", "status": "active",
                 "score": None, "total_questions": 2, "started_at": "2026-12-06T08:00:00Z",
                 "deadline_at": "2026-12-06T08:10:00Z", "closed_at": None,
                 "anomaly_score": 0, "warnings": []},
            ]},
        }

        def response(method, url, **kwargs):
            self.assertEqual(kwargs["verify"], "demo-ca.pem")
            self.assertFalse(kwargs["allow_redirects"])
            path = url.removeprefix("https://exam.test/api/v1")
            if path != "/auth/login":
                self.assertEqual(kwargs["headers"]["Authorization"], "Bearer teacher-token")
            result = requests.Response()
            if method == "POST" and path == "/exams":
                created_payloads.append(kwargs["json"])
                result.status_code = 201
                result._content = json.dumps({
                    "id": kwargs["json"].get("id", "exam-new"),
                    "title": kwargs["json"]["title"],
                    "duration_seconds": kwargs["json"]["duration_seconds"],
                    "privacy_notice_version": "v1",
                    "question_count": len(kwargs["json"]["questions"]),
                    "assigned_students": kwargs["json"].get("student_ids", []),
                }).encode()
                return result
            result.status_code = 200
            result._content = json.dumps(payloads[path]).encode()
            return result

        request.side_effect = response
        app = AppTest.from_file(APP, default_timeout=60).run()
        self.assertFalse(app.exception)
        app.text_input[0].input("teacher")
        app.text_input[1].input("demo-password")
        app.button[0].click().run()
        self.assertFalse(app.exception)
        self.assertEqual(len(app.dataframe[0].value), 2)
        self.assertIn("App entered background", app.text[-1].value)
        app.checkbox[0].check().run()
        self.assertEqual(len(app.dataframe[0].value), 1)
        self.assertEqual(app.dataframe[0].value.iloc[0]["Điểm"], "1/2")

        # Create a new exam from pasted CSV in Tab 2.
        app.text_input(key="new_exam_title").input("Đề kiểm tra mới")
        app.text_input(key="new_exam_slug").input("kiem-tra-1")
        app.text_area(key="exam_pasted").input(SAMPLE_CSV).run()
        app.button(key="create_exam_btn").click().run()
        self.assertFalse(app.exception)
        self.assertEqual(len(created_payloads), 1)
        self.assertEqual(created_payloads[0]["id"], "kiem-tra-1")
        self.assertEqual(len(created_payloads[0]["questions"]), 2)

        app.button(key="logout").click().run()
        self.assertNotIn("access_token", app.session_state)
        self.assertFalse(app.dataframe)

    @patch.dict("os.environ", {"API_BASE_URL": "https://exam.test"})
    @patch("requests.request")
    def test_student_token_is_rejected(self, request):
        result = requests.Response()
        result.status_code = 200
        result._content = b'{"role":"student","access_token":"student-token"}'
        request.return_value = result
        app = AppTest.from_file(APP, default_timeout=60).run()
        app.text_input[0].input("student")
        app.text_input[1].input("demo-password")
        app.button[0].click().run()
        self.assertFalse(app.exception)
        self.assertIn("giảng viên", app.error[0].value)
        self.assertNotIn("access_token", app.session_state)
        request.assert_called_once()
