import json
import unittest
from pathlib import Path
from unittest.mock import patch

import requests
from streamlit.testing.v1 import AppTest

APP = Path(__file__).with_name("app.py")


class DashboardTest(unittest.TestCase):
    @patch.dict("os.environ", {"API_BASE_URL": "https://exam.test/api/v1", "API_CA_FILE": "demo-ca.pem"})
    @patch("requests.request")
    def test_teacher_reviews_and_filters_results(self, request):
        payloads = {
            "/auth/login": {"role": "teacher", "access_token": "teacher-token"},
            "/exams": {"exams": [{"id": "exam", "title": "Đề mẫu"}]},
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
