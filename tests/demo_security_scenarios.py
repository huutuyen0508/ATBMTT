"""Red-Team vs Blue-Team live security demonstration script over HTTPS.

Usage:
  $env:API_BASE_URL='https://localhost:8443/api/v1'
  $env:API_CA_FILE='./demo-root.crt'
  $env:DEMO_PASSWORD='<your-demo-password>'
  python tests/demo_security_scenarios.py
"""

import json
import os
import ssl
from datetime import UTC, datetime
from urllib.error import HTTPError
from urllib.request import Request, urlopen
from uuid import uuid4


def main() -> None:
    api = os.environ.get("API_BASE_URL", "https://localhost:8443/api/v1").rstrip("/")
    if not api.endswith("/api/v1"):
        api += "/api/v1"
    ca_file = os.environ.get("API_CA_FILE", "./demo-root.crt")
    password = os.environ["DEMO_PASSWORD"]
    tls = ssl.create_default_context(cafile=ca_file)

    def call(method: str, path: str, *, token: str | None = None, data=None, headers: dict | None = None):
        req_headers = {"Accept": "application/json"}
        if method in ("POST", "DELETE", "PATCH") and (
            path in ("/auth/logout", "/auth/change-password", "/exams", "/students", "/privacy/retention/run")
            or path.endswith(("/sessions", "/submit", "/revoke", "/status"))
            or path.startswith("/privacy/students/")
        ):
            req_headers["X-Request-Nonce"] = str(uuid4())
            req_headers["X-Request-Timestamp"] = datetime.now(UTC).isoformat()
        if headers:
            req_headers.update(headers)
        if token:
            req_headers["Authorization"] = f"Bearer {token}"
        payload = None
        if data is not None:
            req_headers["Content-Type"] = "application/json"
            payload = json.dumps(data).encode()
        req = Request(api + path, payload, req_headers, method=method)
        try:
            resp = urlopen(req, context=tls, timeout=10)
        except HTTPError as err:
            resp = err
        with resp:
            return resp.code, json.load(resp), dict(resp.headers)

    print("=== ATBMTT RED-TEAM VS BLUE-TEAM SECURITY DEMO ===")

    # 1. Security Headers + Swagger Disabled Check
    status_docs, _, hdrs = call("GET", "/../docs")
    print(f"[1] Swagger /docs disabled: HTTP {status_docs} | HSTS={hdrs.get('Strict-Transport-Security', 'N/A')}")

    # 2. Login + Refresh Rotation + Reuse Detection
    _, teacher_pair, _ = call("POST", "/auth/login", data={"username": "teacher", "password": password})
    teacher_token = teacher_pair["access_token"]
    _, s1_pair, _ = call("POST", "/auth/login", data={"username": "student1", "password": password})
    _, s1_rot, _ = call("POST", "/auth/refresh", data={"refresh_token": s1_pair["refresh_token"]})
    code_reuse, body_reuse, _ = call("POST", "/auth/refresh", data={"refresh_token": s1_pair["refresh_token"]})
    code_after, _, _ = call("GET", "/exams", token=s1_rot["access_token"])
    print(
        f"[2] Refresh Reuse Detection: replay={code_reuse} ({body_reuse['error']['code']}), "
        f"leaked access token immediately revoked={code_after}"
    )

    # 3. Dual-Locking & Attempt Limit
    _, s1_fresh, _ = call("POST", "/auth/login", data={"username": "student1", "password": password, "device_id": "demo-dev-A"})
    s1_token = s1_fresh["access_token"]
    exam_id = f"sec-demo-{uuid4().hex[:6]}"
    nonce = str(uuid4())
    ts = datetime.now(UTC).isoformat()
    call(
        "POST", "/exams", token=teacher_token,
        headers={"X-Request-Nonce": nonce, "X-Request-Timestamp": ts},
        data={
            "id": exam_id,
            "title": "Demo Security Exam",
            "duration_seconds": 300,
            "max_attempts": 1,
            "questions": [{"text": "Q1", "choices": ["A", "B"], "correct_index": 0}],
        },
    )
    code_rep, body_rep, _ = call(
        "POST", "/exams", token=teacher_token,
        headers={"X-Request-Nonce": nonce, "X-Request-Timestamp": ts},
        data={
            "id": f"dup-{uuid4().hex[:6]}",
            "title": "Replay Attempt",
            "duration_seconds": 300,
            "questions": [{"text": "Q1", "choices": ["A", "B"], "correct_index": 0}],
        },
    )
    print(f"[3] Anti-Replay Nonce Protection: HTTP {code_rep} ({body_rep['error']['code']})")

    _, sess, _ = call(
        "POST", f"/exams/{exam_id}/sessions", token=s1_token,
        data={"device_id": "demo-dev-A", "privacy_notice_version": "v1"},
    )
    code_dvk, body_dvk, _ = call(
        "POST", f"/exams/{exam_id}/sessions", token=s1_token,
        data={"device_id": "demo-dev-B", "privacy_notice_version": "v1"},
    )
    print(f"[4] Device-Bound Token Enforcement: HTTP {code_dvk} ({body_dvk['error']['code']})")

    _, s1_dev_b, _ = call("POST", "/auth/login", data={"username": "student1", "password": password, "device_id": "demo-dev-B"})
    code_acc, body_acc, _ = call(
        "POST", f"/exams/{exam_id}/sessions", token=s1_dev_b["access_token"],
        data={"device_id": "demo-dev-B", "privacy_notice_version": "v1"},
    )
    print(f"[5] Multi-Device Account Lock: HTTP {code_acc} ({body_acc['error']['code']})")

    _, submitted, _ = call("POST", f"/sessions/{sess['id']}/submit", token=s1_token)
    _, verified_rcpt, _ = call(
        "POST", "/receipts/verify", token=teacher_token,
        data={"receipt": submitted["receipt"], "receipt_signature": submitted["receipt_signature"]},
    )
    _, tampered_rcpt, _ = call(
        "POST", "/receipts/verify", token=teacher_token,
        data={"receipt": {**submitted["receipt"], "score": 99}, "receipt_signature": submitted["receipt_signature"]},
    )
    print(f"[6] Ed25519 Signed Score Receipt: authentic={verified_rcpt['valid']}, tampered={tampered_rcpt['valid']}")

    code_lim, body_lim, _ = call(
        "POST", f"/exams/{exam_id}/sessions", token=s1_token,
        data={"device_id": "demo-dev-A", "privacy_notice_version": "v1"},
    )
    print(f"[7] Attempt Limit Enforcement (max_attempts=1): HTTP {code_lim} ({body_lim['error']['code']})")

    # 4. Tamper-Evident Audit Hash-Chain Verification
    _, verify, _ = call("GET", "/audit-logs/verify", token=teacher_token)
    print(f"[8] Tamper-Evident Audit Hash-Chain: valid={verify['valid']} ({verify['checked_entries']} entries)")

    # 5. Server-side Logout Revocation
    call("POST", "/auth/logout", token=s1_token, data={"refresh_token": s1_fresh["refresh_token"]})
    code_out, _, _ = call("GET", "/exams", token=s1_token)
    print(f"[9] Server-Side Logout Revocation: post-logout API access HTTP {code_out}")

    print("=== ALL LIVE SECURITY CHECKS COMPLETED ===")


if __name__ == "__main__":
    main()
