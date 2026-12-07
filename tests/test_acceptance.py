"""Black-box tests against an isolated seeded demo API over HTTPS."""

import json
import os
import ssl
import unittest
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


@unittest.skipUnless(os.environ.get("RUN_ACCEPTANCE") == "1", "requires isolated seeded demo API")
class ExamAcceptanceTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.api = os.environ["API_BASE_URL"].rstrip("/")
        if not cls.api.startswith("https://"):
            raise ValueError("Acceptance tests require HTTPS")
        if not cls.api.endswith("/api/v1"):
            cls.api += "/api/v1"
        cls.tls = ssl.create_default_context(cafile=os.environ.get("API_CA_FILE"))
        cls.password = os.environ["DEMO_PASSWORD"]

    def call(self, method, path, *, token=None, data=None, status=200):
        headers = {"Accept": "application/json"}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        if data is not None:
            headers["Content-Type"] = "application/json"
            data = json.dumps(data).encode()
        request = Request(self.api + path, data, headers, method=method)
        try:
            response = urlopen(request, context=self.tls, timeout=10)
        except HTTPError as error:
            response = error
        with response:
            body = json.load(response)
            self.assertEqual(response.code, status, body)
            return body

    def login(self, username):
        return self.call("POST", "/auth/login", data={
            "username": username, "password": self.password,
        })["access_token"]

    def test_exam_roles_repeat_operations_and_warning(self):
        first, second, teacher = (self.login(user) for user in ("student1", "student2", "teacher"))
        exam = self.call("GET", "/exams", token=first)["exams"][0]
        exam_path = f"/exams/{exam['id']}"
        device = uuid4().hex
        start = {"device_id": device, "privacy_notice_version": exam["privacy_notice_version"]}
        barrier = Barrier(2)

        def open_on_same_device():
            barrier.wait(timeout=5)
            return self.call("POST", exam_path + "/sessions", token=first, data=start)

        with ThreadPoolExecutor(max_workers=2) as executor:
            pending = [executor.submit(open_on_same_device) for _ in range(2)]
            session, resumed = [operation.result() for operation in pending]
        self.assertEqual(session["id"], resumed["id"])
        self.assertEqual(session["questions"], resumed["questions"])
        self.assertEqual(session["deadline_at"], resumed["deadline_at"])
        self.call("POST", exam_path + "/sessions", token=second, data=start, status=409)
        variant = self.call("POST", exam_path + "/sessions", token=second,
                            data={**start, "device_id": uuid4().hex})
        self.assertNotEqual(session["questions"], variant["questions"])
        self.assertEqual(len(session["questions"]), 20)
        self.assertEqual(set(session["questions"][0]["choices"][0]), {"id", "text"})

        path = f"/sessions/{session['id']}"
        self.call("GET", path, token=second, status=404)
        self.call("GET", exam_path + "/results", token=first, status=403)
        self.call("GET", exam_path + "/results", status=401)
        correct_text = "Bảo vệ dữ liệu truyền giữa máy khách và máy chủ"
        (question, correct_choice), = [
            (question, choice)
            for question in session["questions"]
            for choice in question["choices"]
            if choice["text"] == correct_text
        ]
        answer = {"choice_id": correct_choice["id"], "mutation_id": str(uuid4()),
                  "elapsed_ms": 2000}
        answer_path = path + f"/answers/{question['id']}"
        saved = self.call("PUT", answer_path, token=first, data=answer)
        self.assertEqual(self.call("PUT", answer_path, token=first, data=answer), saved)

        def results():
            attempts = self.call("GET", exam_path + "/results", token=teacher)["results"]
            return next(result for result in attempts if result["session_id"] == session["id"])

        events = path + "/events"
        first_event = {"event_id": str(uuid4()), "type": "background"}
        receipt = self.call("POST", events, token=first, data=first_event)
        self.assertEqual(self.call("POST", events, token=first, data=first_event), receipt)
        self.assertEqual(results()["warnings"], [])
        second_event = {"event_id": str(uuid4()), "type": "background"}
        self.call("POST", events, token=first, data=second_event)
        result = results()
        self.assertEqual(result["anomaly_score"], 1)
        warning, = result["warnings"]
        self.assertEqual((warning["rule"], warning["observed"], warning["threshold"]), ("R03", 2, ">= 2"))

        submitted = self.call("POST", path + "/submit", token=first)
        self.assertEqual(self.call("POST", path + "/submit", token=first), submitted)
        self.assertEqual(submitted["status"], "submitted")
        self.assertEqual(submitted["score"], 1)
        self.assertEqual(results()["score"], 1)
        self.assertEqual(self.call("POST", events, token=first, data=first_event), receipt)
        self.call("POST", events, token=first, data={**first_event, "event_id": str(uuid4())}, status=409)
        self.call("PUT", answer_path, token=first, data={**answer, "mutation_id": str(uuid4())}, status=409)
        blank = self.call("POST", f"/sessions/{variant['id']}/submit", token=second)
        self.assertEqual((blank["status"], blank["score"], blank["total_questions"]), ("submitted", 0, 20))

    def test_r01_r02_and_r04_warning_boundaries(self):
        student, teacher = (self.login(user) for user in ("student2", "teacher"))
        exam = self.call("GET", "/exams", token=student)["exams"][0]
        exam_path = f"/exams/{exam['id']}"
        session = self.call("POST", exam_path + "/sessions", token=student, data={
            "device_id": uuid4().hex, "privacy_notice_version": exam["privacy_notice_version"],
        })
        path = f"/sessions/{session['id']}"
        question = session["questions"][0]
        choices = question["choices"]
        answer_path = f"{path}/answers/{question['id']}"

        def result():
            attempts = self.call("GET", exam_path + "/results", token=teacher)["results"]
            return next(item for item in attempts if item["session_id"] == session["id"])

        # First choice under 2000ms triggers R01.
        first_answer = {"choice_id": choices[0]["id"], "mutation_id": str(uuid4()), "elapsed_ms": 1999}
        self.call("PUT", answer_path, token=student, data=first_answer)
        self.assertEqual([w["rule"] for w in result()["warnings"]], ["R01"])

        # Five real changes + duplicate retry must not trigger R02 yet.
        last_change = None
        for step in range(5):
            choice = choices[(step + 1) % 2]["id"]
            last_change = {"choice_id": choice, "mutation_id": str(uuid4())}
            self.call("PUT", answer_path, token=student, data=last_change)
        self.call("PUT", answer_path, token=student, data=last_change)
        self.assertEqual([w["rule"] for w in result()["warnings"]], ["R01"])

        # Sixth real change triggers R02.
        self.call("PUT", answer_path, token=student, data={
            "choice_id": choices[2]["id"], "mutation_id": str(uuid4()),
        })
        self.assertEqual([w["rule"] for w in result()["warnings"]], ["R01", "R02"])

        # Two root events still trigger R04 once.
        for signal in ("su_binary", "su_binary"):
            self.call("POST", f"{path}/events", token=student, data={
                "event_id": str(uuid4()), "type": "root", "signal": signal,
            })
        final_view = result()
        self.assertEqual(final_view["anomaly_score"], 3)
        self.assertEqual(
            [(w["rule"], w["observed"], w["threshold"]) for w in final_view["warnings"]],
            [("R01", 1999, "< 2000 ms"), ("R02", 6, "> 5"), ("R04", "su_binary", "1 signal")],
        )
        submitted = self.call("POST", f"{path}/submit", token=student)
        self.assertEqual(submitted["status"], "submitted")

    def test_teacher_creates_exam_and_student_takes_it(self):
        teacher, student = (self.login(user) for user in ("teacher", "student1"))
        students = self.call("GET", "/students", token=teacher)["students"]
        self.assertIn("student1", students)
        self.call("GET", "/students", token=student, status=403)

        exam_id = f"custom-{uuid4().hex[:8]}"
        created = self.call("POST", "/exams", token=teacher, status=201, data={
            "id": exam_id,
            "title": "Đề tạo từ API",
            "duration_seconds": 300,
            "questions": [
                {"text": "1 + 1 = ?", "choices": ["2", "3", "4"], "correct_index": 0},
            ],
        })
        self.assertEqual(created["id"], exam_id)
        self.assertIn("student1", created["assigned_students"])
        # Duplicate exam ID is rejected with 409 exam_exists.
        dup = self.call("POST", "/exams", token=teacher, status=409, data={
            "id": exam_id,
            "title": "Trùng mã",
            "duration_seconds": 300,
            "questions": [{"text": "Q", "choices": ["A", "B"], "correct_index": 0}],
        })
        self.assertEqual(dup["error"]["code"], "exam_exists")

        session = self.call("POST", f"/exams/{exam_id}/sessions", token=student, data={
            "device_id": uuid4().hex, "privacy_notice_version": "v1",
        })
        q = session["questions"][0]
        correct = next(c for c in q["choices"] if c["text"] == "2")
        self.call("PUT", f"/sessions/{session['id']}/answers/{q['id']}", token=student, data={
            "choice_id": correct["id"], "mutation_id": str(uuid4()), "elapsed_ms": 2500,
        })
        done = self.call("POST", f"/sessions/{session['id']}/submit", token=student)
        self.assertEqual((done["score"], done["total_questions"]), (1, 1))

    def test_login_rate_limiting_blocks_after_10_failures(self):
        fake_user = f"ratelimit-{uuid4().hex[:8]}"
        for _ in range(10):
            err = self.call("POST", "/auth/login", status=401, data={
                "username": fake_user, "password": "wrong-password",
            })
            self.assertEqual(err["error"]["code"], "invalid_credentials")
        blocked = self.call("POST", "/auth/login", status=429, data={
            "username": fake_user, "password": "wrong-password",
        })
        self.assertEqual(blocked["error"]["code"], "rate_limited")


if __name__ == "__main__":
    unittest.main()
