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


if __name__ == "__main__":
    unittest.main()
