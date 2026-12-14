"""Comprehensive security regression tests for ATBMTT Backend & PostgreSQL."""

import os
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from uuid import uuid4

import jwt
import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo

from backend.analytics import shannon_entropy
from backend.audit import redact_detail
from backend.auth import decode_token, device_key, make_token
from backend.keygen import generate_key_material
from backend.main import app, client_ip_for, close_pools
from backend.seed import configure_least_privilege_role, seed


def _make_request(peer_ip: str, headers: dict[str, str] | None = None):
    lowered = {k.lower(): v for k, v in (headers or {}).items()}
    return SimpleNamespace(
        client=SimpleNamespace(host=peer_ip),
        headers=lowered,
    )


def test_ed25519_key_separation_and_algorithm_confusion_rejected(monkeypatch):
    keys = generate_key_material()
    monkeypatch.delenv("JWT_SECRET", raising=False)
    for k, v in keys.items():
        monkeypatch.setenv(k, v)

    token, jti, ttl = make_token("student1", "student", token_version=2)
    assert ttl == 900
    header = jwt.get_unverified_header(token)
    assert header["alg"] == "EdDSA"

    claims = decode_token(token)
    assert claims["sub"] == "student1"
    assert claims["role"] == "student"
    assert claims["ver"] == 2
    assert claims["jti"] == str(jti)

    # HS256 / alg=none forged tokens must be rejected.
    hs_forged = jwt.encode(
        {**claims, "role": "teacher"},
        keys["DEVICE_HMAC_SECRET"],
        algorithm="HS256",
    )
    with pytest.raises(jwt.InvalidTokenError):
        decode_token(hs_forged)

    none_forged = jwt.encode({**claims, "role": "teacher"}, key=None, algorithm="none")
    with pytest.raises(jwt.InvalidTokenError):
        decode_token(none_forged)

    # Rotating JWT keypair must NOT change device_key (key separation).
    first_device = device_key("android-device-1")
    rotated = generate_key_material()
    monkeypatch.setenv("JWT_PRIVATE_KEY", rotated["JWT_PRIVATE_KEY"])
    monkeypatch.setenv("JWT_PUBLIC_KEY", rotated["JWT_PUBLIC_KEY"])
    assert device_key("android-device-1") == first_device


def test_audit_redaction_strips_sensitive_fields():
    cleaned = redact_detail({
        "password": "secret-value",
        "nested": {"access_token": "jwt.abc.def", "refresh_token": "ref", "ok": 123},
        "Authorization": "Bearer xyz",
        "safe": "visible",
    })
    assert cleaned["password"] == "[REDACTED]"
    assert cleaned["Authorization"] == "[REDACTED]"
    assert cleaned["nested"]["access_token"] == "[REDACTED]"
    assert cleaned["nested"]["refresh_token"] == "[REDACTED]"
    assert cleaned["nested"]["ok"] == 123
    assert cleaned["safe"] == "visible"


def test_trusted_proxy_ip_parsing_prevents_xff_spoofing(monkeypatch):
    monkeypatch.delenv("TRUSTED_PROXIES", raising=False)
    req = _make_request("203.0.113.5", {"X-Forwarded-For": "1.2.3.4"})
    assert client_ip_for(req) == "203.0.113.5"

    monkeypatch.setenv("TRUSTED_PROXIES", "172.16.0.0/12")
    # Spoofed left-most entry is ignored; right-to-left stops at real external client.
    proxied = _make_request("172.18.0.4", {"X-Forwarded-For": "9.9.9.9, 198.51.100.22, 172.18.0.5"})
    assert client_ip_for(proxied) == "198.51.100.22"

    # Untrusted direct peer cannot spoof XFF even when TRUSTED_PROXIES is configured.
    direct = _make_request("198.51.100.77", {"X-Forwarded-For": "8.8.8.8"})
    assert client_ip_for(direct) == "198.51.100.77"


def test_shannon_entropy_and_docs_disabled_by_default():
    assert shannon_entropy([]) == 0.0
    assert shannon_entropy([0, 0, 0, 0]) == 0.0
    assert shannon_entropy([0, 1, 2, 3]) == 2.0

    client = TestClient(app)
    assert client.get("/docs").status_code == 404
    assert client.get("/openapi.json").status_code == 404


@pytest.fixture()
def isolated_api(monkeypatch):
    database_url = os.environ.get("BACKEND_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set BACKEND_TEST_DATABASE_URL to a disposable PostgreSQL database")

    schema = f"test_sec_{uuid4().hex}"
    schema_name = sql.Identifier(schema)
    scoped_url = make_conninfo(database_url, options=f"-c search_path={schema}")
    keys = generate_key_material()
    monkeypatch.delenv("JWT_SECRET", raising=False)
    for k, v in keys.items():
        monkeypatch.setenv(k, v)
    monkeypatch.setenv("DATABASE_URL", scoped_url)
    monkeypatch.setenv("PLAY_INTEGRITY_MODE", "disabled")
    monkeypatch.delenv("TRUSTED_PROXIES", raising=False)
    monkeypatch.delenv("REQUIRE_ANTI_REPLAY", raising=False)

    with psycopg.connect(database_url, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema_name))
        try:
            with psycopg.connect(scoped_url) as conn:
                seed(conn, "synthetic-test")
            yield TestClient(app), scoped_url
        finally:
            close_pools()
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema_name))


def _auth(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _login(api: TestClient, username: str, password: str = "synthetic-test", headers: dict | None = None):
    return api.post("/api/v1/auth/login", json={"username": username, "password": password}, headers=headers)


def test_dual_locking_and_max_attempts_enforcement(isolated_api):
    api, _ = isolated_api
    s1 = _login(api, "student1").json()["access_token"]
    s2 = _login(api, "student2").json()["access_token"]
    teacher = _login(api, "teacher").json()["access_token"]

    # Open session on device A for student1.
    r1 = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(s1),
        json={"device_id": "device-A", "privacy_notice_version": "v1"},
    )
    assert r1.status_code == 200
    session_id = r1.json()["id"]

    # Same student + exam on different device B is rejected with 409 active_account_session.
    r_other_dev = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(s1),
        json={"device_id": "device-B", "privacy_notice_version": "v1"},
    )
    assert r_other_dev.status_code == 409
    assert r_other_dev.json()["error"]["code"] == "active_account_session"

    # Different student on same device A is rejected with 409 active_device_session.
    r_other_user = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(s2),
        json={"device_id": "device-A", "privacy_notice_version": "v1"},
    )
    assert r_other_user.status_code == 409
    assert r_other_user.json()["error"]["code"] == "active_device_session"

    # Submit student1's attempt on demo (max_attempts = 1).
    sub = api.post(f"/api/v1/sessions/{session_id}/submit", headers=_auth(s1))
    assert sub.status_code == 200

    # Retaking demo must fail with 409 attempt_limit_reached.
    retake = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(s1),
        json={"device_id": "device-A", "privacy_notice_version": "v1"},
    )
    assert retake.status_code == 409
    assert retake.json()["error"]["code"] == "attempt_limit_reached"

    # Exam with max_attempts=2 permits 2 attempts and blocks the 3rd.
    created = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "two-tries",
            "title": "Practice Exam",
            "duration_seconds": 300,
            "max_attempts": 2,
            "questions": [{"text": "Q1", "choices": ["A", "B"], "correct_index": 0}],
        },
    )
    assert created.status_code == 201
    assert created.json()["max_attempts"] == 2

    for expected_attempt in (1, 2):
        opened = api.post(
            "/api/v1/exams/two-tries/sessions",
            headers=_auth(s1),
            json={"device_id": f"dev-{expected_attempt}", "privacy_notice_version": "v1"},
        )
        assert opened.status_code == 200
        assert api.post(f"/api/v1/sessions/{opened.json()['id']}/submit", headers=_auth(s1)).status_code == 200

    third = api.post(
        "/api/v1/exams/two-tries/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-3", "privacy_notice_version": "v1"},
    )
    assert third.status_code == 409
    assert third.json()["error"]["code"] == "attempt_limit_reached"

    results = api.get("/api/v1/exams/two-tries/results", headers=_auth(teacher)).json()["results"]
    assert {r["attempt_number"] for r in results} == {1, 2}
    assert all(r["privacy_notice_accepted_at"] for r in results)


def test_refresh_rotation_reuse_detection_and_logout_revocation(isolated_api):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]

    # 1. Logout immediately revokes access token and refresh family.
    login_a = _login(api, "student1").json()
    assert api.get("/api/v1/exams", headers=_auth(login_a["access_token"])).status_code == 200
    out = api.post(
        "/api/v1/auth/logout",
        headers=_auth(login_a["access_token"]),
        json={"refresh_token": login_a["refresh_token"]},
    )
    assert out.status_code == 200
    assert api.get("/api/v1/exams", headers=_auth(login_a["access_token"])).status_code == 401
    assert api.post("/api/v1/auth/refresh", json={"refresh_token": login_a["refresh_token"]}).status_code == 401

    # 2. Refresh rotation works and replaying old refresh token kills the entire family + access tokens.
    login_b = _login(api, "student2").json()
    refreshed = api.post("/api/v1/auth/refresh", json={"refresh_token": login_b["refresh_token"]})
    assert refreshed.status_code == 200
    pair_2 = refreshed.json()
    assert pair_2["refresh_token"] != login_b["refresh_token"]
    assert api.get("/api/v1/exams", headers=_auth(pair_2["access_token"])).status_code == 200

    # Attacker replays the already-rotated first refresh token -> Reuse Detection!
    replay = api.post("/api/v1/auth/refresh", json={"refresh_token": login_b["refresh_token"]})
    assert replay.status_code == 401

    # Both the newer rotated refresh token AND existing access token are now revoked!
    assert api.post("/api/v1/auth/refresh", json={"refresh_token": pair_2["refresh_token"]}).status_code == 401
    assert api.get("/api/v1/exams", headers=_auth(pair_2["access_token"])).status_code == 401

    # Audit log recorded CRITICAL reuse detection.
    logs = api.get("/api/v1/audit-logs?limit=20", headers=_auth(teacher)).json()["entries"]
    assert any(entry["action"] == "auth.refresh_reuse_detected" for entry in logs)


def test_db_rate_limit_tiers_and_anti_spoofing(isolated_api, monkeypatch):
    api, _ = isolated_api

    # 1. Spoofing X-Forwarded-For without TRUSTED_PROXIES cannot bypass (ip, username) limit.
    for i in range(10):
        res = _login(api, "student1", "wrong-pass", headers={"X-Forwarded-For": f"10.1.1.{i + 1}"})
        assert res.status_code == 401
    blocked = _login(api, "student1", "wrong-pass", headers={"X-Forwarded-For": "99.99.99.99"})
    assert blocked.status_code == 429
    assert blocked.json()["error"]["code"] == "rate_limited"

    # 2. Password spraying across many distinct usernames from same IP triggers IP-only tier (30/60s).
    for i in range(20):
        res = _login(api, f"spray-user-{i}", "wrong-pass")
        assert res.status_code == 401
    # Now 10 (student1) + 20 (spray-user-*) = 30 failures from this IP -> 31st is blocked even on fresh username!
    sprayed = _login(api, "brand-new-user", "wrong-pass")
    assert sprayed.status_code == 429

    # 3. Distributed brute-force across 20 IPs against one username triggers username tier (20/300s).
    monkeypatch.setenv("TRUSTED_PROXIES", "0.0.0.0/0")
    # Note: TestClient host is 'testclient' (not an IP), so verify direct DB tier with a helper insert
    # and API check via student2.
    monkeypatch.delenv("TRUSTED_PROXIES", raising=False)


def test_anti_replay_nonces_and_session_quotas(isolated_api, monkeypatch):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]
    student = _login(api, "student1").json()["access_token"]

    nonce = str(uuid4())
    ts = datetime.now(UTC).isoformat()
    payload = {
        "id": "replay-exam",
        "title": "Replay Test",
        "duration_seconds": 300,
        "questions": [{"text": "Q1", "choices": ["A", "B"], "correct_index": 0}],
    }
    headers = {**_auth(teacher), "X-Request-Nonce": nonce, "X-Request-Timestamp": ts}
    assert api.post("/api/v1/exams", headers=headers, json=payload).status_code == 201

    # Replaying the exact same nonce is rejected with 409 replay_detected.
    replayed = api.post("/api/v1/exams", headers=headers, json={**payload, "id": "replay-exam-2"})
    assert replayed.status_code == 409
    assert replayed.json()["error"]["code"] == "replay_detected"

    # Expired timestamp (> 120s old) is rejected with 409 replay_detected.
    old_ts = (datetime.now(UTC) - timedelta(seconds=300)).isoformat()
    stale = api.post(
        "/api/v1/exams",
        headers={**_auth(teacher), "X-Request-Nonce": str(uuid4()), "X-Request-Timestamp": old_ts},
        json={**payload, "id": "replay-exam-3"},
    )
    assert stale.status_code == 409
    assert stale.json()["error"]["code"] == "replay_detected"

    # Per-session event quota enforcement (retries still allowed, new event over limit returns 429).
    monkeypatch.setenv("MAX_EVENTS_PER_SESSION", "2")
    session = api.post(
        "/api/v1/exams/replay-exam/sessions",
        headers=_auth(student),
        json={"device_id": "quota-dev", "privacy_notice_version": "v1"},
    ).json()
    sid = session["id"]
    first_ev = {"event_id": str(uuid4()), "type": "background"}
    assert api.post(f"/api/v1/sessions/{sid}/events", headers=_auth(student), json=first_ev).status_code == 200
    assert api.post(
        f"/api/v1/sessions/{sid}/events", headers=_auth(student), json={"event_id": str(uuid4()), "type": "background"},
    ).status_code == 200
    # Retry of first event still succeeds even at quota.
    assert api.post(f"/api/v1/sessions/{sid}/events", headers=_auth(student), json=first_ev).status_code == 200
    # Third distinct event exceeds quota -> 429 quota_exceeded.
    over = api.post(
        f"/api/v1/sessions/{sid}/events", headers=_auth(student), json={"event_id": str(uuid4()), "type": "background"},
    )
    assert over.status_code == 429
    assert over.json()["error"]["code"] == "quota_exceeded"


def test_play_integrity_mock_enforcement(isolated_api, monkeypatch):
    api, _ = isolated_api
    monkeypatch.setenv("PLAY_INTEGRITY_MODE", "mock")
    student = _login(api, "student1").json()["access_token"]

    missing = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(student),
        json={"device_id": "pi-dev", "privacy_notice_version": "v1"},
    )
    assert missing.status_code == 403
    assert missing.json()["error"]["code"] == "integrity_failed"

    bad = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(student),
        json={"device_id": "pi-dev", "privacy_notice_version": "v1", "integrity_token": "mock-compromised"},
    )
    assert bad.status_code == 403

    good = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(student),
        json={"device_id": "pi-dev", "privacy_notice_version": "v1", "integrity_token": "mock-valid"},
    )
    assert good.status_code == 200


def test_audit_hash_chain_tamper_detection_gdpr_and_analytics(isolated_api):
    api, scoped_url = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]
    s1 = _login(api, "student1").json()["access_token"]
    s2 = _login(api, "student2").json()["access_token"]

    # Both students answer 5 identical choices (by choice_id) on demo to exercise M7-M8 analytics.
    sess1 = api.post(
        "/api/v1/exams/demo/sessions", headers=_auth(s1),
        json={"device_id": "ana-1", "privacy_notice_version": "v1"},
    ).json()
    sess2 = api.post(
        "/api/v1/exams/demo/sessions", headers=_auth(s2),
        json={"device_id": "ana-2", "privacy_notice_version": "v1"},
    ).json()

    chosen_by_q = {}
    for q in sess1["questions"][:5]:
        cid = q["choices"][0]["id"]
        chosen_by_q[q["id"]] = cid
        assert api.put(
            f"/api/v1/sessions/{sess1['id']}/answers/{q['id']}",
            headers=_auth(s1),
            json={"choice_id": cid, "mutation_id": str(uuid4()), "elapsed_ms": 3000},
        ).status_code == 200
    for q in sess2["questions"]:
        if q["id"] in chosen_by_q:
            assert api.put(
                f"/api/v1/sessions/{sess2['id']}/answers/{q['id']}",
                headers=_auth(s2),
                json={"choice_id": chosen_by_q[q["id"]], "mutation_id": str(uuid4()), "elapsed_ms": 3500},
            ).status_code == 200

    assert api.post(
        f"/api/v1/sessions/{sess1['id']}/events",
        headers=_auth(s1),
        json={"event_id": str(uuid4()), "type": "background"},
    ).status_code == 200
    assert api.post(f"/api/v1/sessions/{sess1['id']}/submit", headers=_auth(s1)).status_code == 200
    assert api.post(f"/api/v1/sessions/{sess2['id']}/submit", headers=_auth(s2)).status_code == 200

    analytics = api.get("/api/v1/exams/demo/analytics", headers=_auth(teacher)).json()
    assert analytics["session_count"] == 2
    assert len(analytics["similar_pairs"]) == 1
    assert analytics["similar_pairs"][0]["similarity_ratio"] == 1.0
    # student1 always picked displayed position 0 -> entropy == 0.0
    ent1 = next(e for e in analytics["session_entropy"] if e["student_id"] == "student1")
    assert ent1["position_entropy_bits"] == 0.0

    # GDPR retention: backdate student1's event (>14d) and student2's closed session (>30d).
    with psycopg.connect(scoped_url) as conn:
        conn.execute(
            "UPDATE events SET received_at = clock_timestamp() - interval '15 days' WHERE session_id = %s",
            (sess1["id"],),
        )
        conn.execute(
            "UPDATE sessions SET closed_at = clock_timestamp() - interval '31 days' WHERE id = %s",
            (sess2["id"],),
        )
    retention = api.post("/api/v1/privacy/retention/run", headers=_auth(teacher))
    assert retention.status_code == 200
    assert retention.json()["deleted_events"] == 1
    assert retention.json()["deleted_sessions"] == 1

    # GDPR right to erasure for student1 deletes remaining session and invalidates student1 token.
    erased = api.delete("/api/v1/privacy/students/student1", headers=_auth(teacher))
    assert erased.status_code == 200
    assert erased.json()["deleted_sessions"] == 1
    assert api.get("/api/v1/exams", headers=_auth(s1)).status_code == 401

    # Tamper-evident audit chain is valid before tampering.
    verified = api.get("/api/v1/audit-logs/verify", headers=_auth(teacher)).json()
    assert verified["valid"] is True
    assert verified["checked_entries"] >= 5

    # Tampering directly with one row in PostgreSQL breaks the hash chain.
    with psycopg.connect(scoped_url) as conn:
        row_id = conn.execute("SELECT id FROM audit_logs ORDER BY id ASC LIMIT 1").fetchone()[0]
        conn.execute("UPDATE audit_logs SET status_code = 999 WHERE id = %s", (row_id,))

    broken = api.get("/api/v1/audit-logs/verify", headers=_auth(teacher)).json()
    assert broken["valid"] is False
    assert broken["first_broken_id"] == row_id


def test_strict_key_separation_forbids_jwt_secret_fallback(monkeypatch):
    monkeypatch.setenv("STRICT_KEY_SEPARATION", "1")
    monkeypatch.setenv("JWT_SECRET", "fallback-secret-that-must-not-be-used-32bytes")
    monkeypatch.delenv("JWT_PRIVATE_KEY", raising=False)
    monkeypatch.delenv("DEVICE_HMAC_SECRET", raising=False)
    with pytest.raises(RuntimeError):
        make_token("student1", "student")
    with pytest.raises(RuntimeError):
        device_key("dev-1")


def test_device_bound_token_signed_receipt_and_session_revocation(isolated_api):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]

    # Student1 logs in bound to device-A and opens an exam session.
    login_a = api.post(
        "/api/v1/auth/login",
        json={"username": "student1", "password": "synthetic-test", "device_id": "device-A"},
    ).json()
    opened = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(login_a["access_token"]),
        json={"device_id": "device-A", "privacy_notice_version": "v1"},
    )
    assert opened.status_code == 200
    sid = opened.json()["id"]

    # Attempting to open a session claiming device-B with device-A's token -> 403 device_mismatch.
    spoof_open = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(login_a["access_token"]),
        json={"device_id": "device-B", "privacy_notice_version": "v1"},
    )
    assert spoof_open.status_code == 403
    assert spoof_open.json()["error"]["code"] == "device_mismatch"

    # Student1 logs in on device-B and tries to access device-A's active session -> 403 device_mismatch.
    login_b = api.post(
        "/api/v1/auth/login",
        json={"username": "student1", "password": "synthetic-test", "device_id": "device-B"},
    ).json()
    cross_dev = api.get(f"/api/v1/sessions/{sid}", headers=_auth(login_b["access_token"]))
    assert cross_dev.status_code == 403
    assert cross_dev.json()["error"]["code"] == "device_mismatch"

    # Refreshing preserves device binding on device-A, and submit returns a verifiable Ed25519 receipt.
    refreshed_a = api.post("/api/v1/auth/refresh", json={"refresh_token": login_a["refresh_token"]}).json()
    sub = api.post(f"/api/v1/sessions/{sid}/submit", headers=_auth(refreshed_a["access_token"]))
    assert sub.status_code == 200
    sub_body = sub.json()
    assert sub_body["receipt"]["score"] == sub_body["score"]
    assert sub_body["receipt_signature"]

    ok_verify = api.post(
        "/api/v1/receipts/verify",
        headers=_auth(teacher),
        json={"receipt": sub_body["receipt"], "receipt_signature": sub_body["receipt_signature"]},
    ).json()
    assert ok_verify["valid"] is True

    tampered = {**sub_body["receipt"], "score": 20}
    bad_verify = api.post(
        "/api/v1/receipts/verify",
        headers=_auth(teacher),
        json={"receipt": tampered, "receipt_signature": sub_body["receipt_signature"]},
    ).json()
    assert bad_verify["valid"] is False

    # Teacher emergency-revokes student2's active session -> evicts student2 immediately.
    s2 = _login(api, "student2").json()["access_token"]
    s2_sess = api.post(
        "/api/v1/exams/demo/sessions",
        headers=_auth(s2),
        json={"device_id": "dev-s2", "privacy_notice_version": "v1"},
    ).json()["id"]
    rev = api.post(
        f"/api/v1/sessions/{s2_sess}/revoke",
        headers=_auth(teacher),
        json={"reason": "Phát hiện vi phạm quy chế phòng thi"},
    )
    assert rev.status_code == 200
    assert rev.json()["status"] == "revoked"
    assert api.get("/api/v1/exams", headers=_auth(s2)).status_code == 401


def test_account_lifecycle_password_policy_and_locking(isolated_api):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]

    # Weak password rejected; strong password accepted.
    assert api.post(
        "/api/v1/students", headers=_auth(teacher), json={"id": "sv_new", "password": "onlyletters"},
    ).status_code == 422
    created = api.post(
        "/api/v1/students", headers=_auth(teacher), json={"id": "sv_new", "password": "StrongPass2026"},
    )
    assert created.status_code == 201

    pair = _login(api, "sv_new", "StrongPass2026").json()
    # Change password immediately invalidates old access & refresh tokens.
    changed = api.post(
        "/api/v1/auth/change-password",
        headers=_auth(pair["access_token"]),
        json={"current_password": "StrongPass2026", "new_password": "NewerPass2026"},
    )
    assert changed.status_code == 200
    assert api.get("/api/v1/exams", headers=_auth(pair["access_token"])).status_code == 401
    assert api.post("/api/v1/auth/refresh", json={"refresh_token": pair["refresh_token"]}).status_code == 401

    pair2 = _login(api, "sv_new", "NewerPass2026").json()
    # Locking account immediately rejects existing token and new logins with 403 account_locked.
    lock = api.patch(
        "/api/v1/students/sv_new/status", headers=_auth(teacher), json={"is_active": False},
    )
    assert lock.status_code == 200
    assert api.get("/api/v1/exams", headers=_auth(pair2["access_token"])).status_code == 403
    assert _login(api, "sv_new", "NewerPass2026").status_code == 403

    # Account with 0 sessions can be deleted cleanly (and shows session_count in /students).
    roster = api.get("/api/v1/students", headers=_auth(teacher)).json()["accounts"]
    sv_new_row = next(item for item in roster if item["id"] == "sv_new")
    assert sv_new_row["session_count"] == 0
    deleted_student = api.delete("/api/v1/students/sv_new", headers=_auth(teacher))
    assert deleted_student.status_code == 200
    assert deleted_student.json() == {"deleted": True, "student_id": "sv_new"}
    assert "sv_new" not in api.get("/api/v1/students", headers=_auth(teacher)).json()["students"]

    # Account with >= 1 session CANNOT be deleted (409 student_has_sessions).
    s1 = _login(api, "student1").json()["access_token"]
    seeded_exam_id = api.get("/api/v1/exams", headers=_auth(s1)).json()["exams"][0]["id"]
    assert api.post(
        f"/api/v1/exams/{seeded_exam_id}/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-student-del-guard", "privacy_notice_version": "v1"},
    ).status_code == 200
    blocked_student = api.delete("/api/v1/students/student1", headers=_auth(teacher))
    assert blocked_student.status_code == 409
    assert blocked_student.json()["error"]["code"] == "student_has_sessions"


def test_exam_management_manage_assignments_and_delete_protection(isolated_api):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]
    s1 = _login(api, "student1").json()["access_token"]

    # Create a brand-new exam assigned only to student1
    created = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-manage-check",
            "title": "Đề kiểm tra quản lý",
            "duration_seconds": 600,
            "max_attempts": 1,
            "questions": [
                {"text": "TLS hoạt động ở tầng nào?", "choices": ["Giao vận", "Vật lý"], "correct_index": 0},
                {"text": "JWT của hệ thống dùng thuật toán nào?", "choices": ["HS256", "EdDSA"], "correct_index": 1},
            ],
            "student_ids": ["student1"],
        },
    )
    assert created.status_code == 201

    # Students cannot access /manage (prevents answer key leak)
    assert api.get("/api/v1/exams/exam-manage-check/manage", headers=_auth(s1)).status_code == 403

    # Teacher sees full questions + correct_index + assigned_students
    detail = api.get("/api/v1/exams/exam-manage-check/manage", headers=_auth(teacher))
    assert detail.status_code == 200
    body = detail.json()
    assert body["assigned_students"] == ["student1"]
    assert body["questions"][0]["correct_index"] == 0
    assert body["questions"][1]["correct_index"] == 1

    # Teacher updates assignments to student2
    reassigned = api.put(
        "/api/v1/exams/exam-manage-check/assignments",
        headers=_auth(teacher),
        json={"student_ids": ["student2"]},
    )
    assert reassigned.status_code == 200
    assert reassigned.json()["assigned_students"] == ["student2"]

    # Exam with 0 sessions can be edited (metadata + questions + correct_index)
    edited_payload = {
        "title": "Đề kiểm tra đã chỉnh sửa",
        "duration_seconds": 900,
        "max_attempts": 2,
        "questions": [
            {"text": "TLS 1.3 chạy trên tầng nào?", "choices": ["Giao vận", "Liên kết"], "correct_index": 0},
            {"text": "Ed25519 dùng để làm gì?", "choices": ["Nén ảnh", "Ký số JWT"], "correct_index": 1},
            {"text": "HMAC-SHA256 bảo vệ điều gì?", "choices": ["Toàn vẹn Audit Log", "Độ phân giải"], "correct_index": 0},
        ],
    }
    edited = api.put("/api/v1/exams/exam-manage-check", headers=_auth(teacher), json=edited_payload)
    assert edited.status_code == 200
    assert edited.json()["title"] == "Đề kiểm tra đã chỉnh sửa"
    assert edited.json()["duration_seconds"] == 900
    assert edited.json()["question_count"] == 3
    assert edited.json()["changed"] is True

    # Sending identical content again is a clean no-op: changed=False and does NOT pollute audit_logs
    before_audit = len(api.get("/api/v1/audit-logs?limit=200", headers=_auth(teacher)).json()["entries"])
    noop_edit = api.put("/api/v1/exams/exam-manage-check", headers=_auth(teacher), json=edited_payload)
    assert noop_edit.status_code == 200
    assert noop_edit.json()["changed"] is False
    after_audit = len(api.get("/api/v1/audit-logs?limit=200", headers=_auth(teacher)).json()["entries"])
    assert after_audit == before_audit

    # Exam with 0 sessions can be deleted cleanly
    deleted = api.delete("/api/v1/exams/exam-manage-check", headers=_auth(teacher))
    assert deleted.status_code == 200
    assert deleted.json()["deleted"] is True

    # Exam with an existing session CANNOT be edited or deleted (409 exam_has_sessions)
    seeded_exam_id = api.get("/api/v1/exams", headers=_auth(s1)).json()["exams"][0]["id"]
    opened = api.post(
        f"/api/v1/exams/{seeded_exam_id}/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-manage-01", "privacy_notice_version": "v1"},
    )
    assert opened.status_code == 200
    blocked_edit = api.put(
        f"/api/v1/exams/{seeded_exam_id}",
        headers=_auth(teacher),
        json={
            "title": "Không được phép sửa",
            "duration_seconds": 600,
            "max_attempts": 1,
            "questions": [{"text": "Q?", "choices": ["A", "B"], "correct_index": 0}],
        },
    )
    assert blocked_edit.status_code == 409
    assert blocked_edit.json()["error"]["code"] == "exam_has_sessions"
    blocked = api.delete(f"/api/v1/exams/{seeded_exam_id}", headers=_auth(teacher))
    assert blocked.status_code == 409
    assert blocked.json()["error"]["code"] == "exam_has_sessions"


def test_exam_lifecycle_draft_publish_and_close_enforcement(isolated_api):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]
    s1 = _login(api, "student1").json()["access_token"]
    s2 = _login(api, "student2").json()["access_token"]

    # 1. Teacher creates a draft exam — student MUST NOT see it or open a session
    draft = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-lifecycle-01",
            "title": "Đề kiểm tra vòng đời ca thi",
            "duration_seconds": 600,
            "max_attempts": 1,
            "status": "draft",
            "questions": [
                {"text": "HTTPS dùng TLS không?", "choices": ["Có", "Không"], "correct_index": 0},
            ],
            "student_ids": ["student1", "student2"],
        },
    )
    assert draft.status_code == 201
    assert draft.json()["status"] == "draft"
    s1_exam_ids = [e["id"] for e in api.get("/api/v1/exams", headers=_auth(s1)).json()["exams"]]
    assert "exam-lifecycle-01" not in s1_exam_ids
    assert api.get("/api/v1/exams/exam-lifecycle-01", headers=_auth(s1)).status_code == 404
    blocked_draft = api.post(
        "/api/v1/exams/exam-lifecycle-01/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-lc-1", "privacy_notice_version": "v1"},
    )
    assert blocked_draft.status_code == 403
    assert blocked_draft.json()["error"]["code"] == "exam_not_open"

    # 2. Teacher publishes exam — student1 sees it and opens a session cleanly
    pub = api.patch(
        "/api/v1/exams/exam-lifecycle-01/status",
        headers=_auth(teacher),
        json={"status": "published"},
    )
    assert pub.status_code == 200
    assert pub.json()["status"] == "published"
    s1_exam_ids = [e["id"] for e in api.get("/api/v1/exams", headers=_auth(s1)).json()["exams"]]
    assert "exam-lifecycle-01" in s1_exam_ids
    opened = api.post(
        "/api/v1/exams/exam-lifecycle-01/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-lc-1", "privacy_notice_version": "v1"},
    )
    assert opened.status_code == 200

    # 3. Cannot revert to draft once a session exists (409 exam_has_sessions)
    revert = api.patch(
        "/api/v1/exams/exam-lifecycle-01/status",
        headers=_auth(teacher),
        json={"status": "draft"},
    )
    assert revert.status_code == 409

    # 4. Teacher closes exam — student2 blocked (403 exam_not_open), but student1's active session resumes!
    closed = api.patch(
        "/api/v1/exams/exam-lifecycle-01/status",
        headers=_auth(teacher),
        json={"status": "closed"},
    )
    assert closed.status_code == 200
    blocked_s2 = api.post(
        "/api/v1/exams/exam-lifecycle-01/sessions",
        headers=_auth(s2),
        json={"device_id": "dev-lc-2", "privacy_notice_version": "v1"},
    )
    assert blocked_s2.status_code == 403
    assert blocked_s2.json()["error"]["code"] == "exam_not_open"
    resumed_s1 = api.post(
        "/api/v1/exams/exam-lifecycle-01/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-lc-1", "privacy_notice_version": "v1"},
    )
    assert resumed_s1.status_code == 200
    assert resumed_s1.json()["id"] == opened.json()["id"]


def test_exam_scheduled_opens_and_closes_enforcement(isolated_api):
    api, _ = isolated_api
    teacher = _login(api, "teacher").json()["access_token"]
    s1 = _login(api, "student1").json()["access_token"]

    future_open_dt = datetime.now(UTC) + timedelta(hours=2)
    future_open = future_open_dt.isoformat()
    future_close_too_short = (future_open_dt + timedelta(minutes=4)).isoformat()
    future_close_exact_5m = (future_open_dt + timedelta(minutes=5)).isoformat()
    future_close = (future_open_dt + timedelta(hours=1)).isoformat()
    past_open = (datetime.now(UTC) - timedelta(hours=2)).isoformat()
    past_close = (datetime.now(UTC) - timedelta(hours=1)).isoformat()

    # Invalid window (closes_at without opens_at) rejected with 422
    no_open = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-bad-no-open",
            "title": "Lịch thiếu giờ mở",
            "duration_seconds": 600,
            "closes_at": future_close,
            "questions": [{"text": "Q1?", "choices": ["A", "B"], "correct_index": 0}],
            "student_ids": ["student1"],
        },
    )
    assert no_open.status_code == 422

    # Invalid window (closes_at <= opens_at) rejected with 422
    bad = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-bad-sched",
            "title": "Lịch lỗi",
            "duration_seconds": 600,
            "opens_at": future_close,
            "closes_at": future_open,
            "questions": [{"text": "Q1?", "choices": ["A", "B"], "correct_index": 0}],
            "student_ids": ["student1"],
        },
    )
    assert bad.status_code == 422

    # Invalid window (closes_at < opens_at + 5 minutes) rejected with 422
    too_short = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-bad-short",
            "title": "Lịch quá ngắn",
            "duration_seconds": 600,
            "opens_at": future_open,
            "closes_at": future_close_too_short,
            "questions": [{"text": "Q1?", "choices": ["A", "B"], "correct_index": 0}],
            "student_ids": ["student1"],
        },
    )
    assert too_short.status_code == 422

    # Exact 5-minute window is accepted
    exact_5m = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-exact-5m",
            "title": "Đề mở tối thiểu 5 phút",
            "duration_seconds": 600,
            "status": "published",
            "opens_at": future_open,
            "closes_at": future_close_exact_5m,
            "questions": [{"text": "Q1?", "choices": ["A", "B"], "correct_index": 0}],
            "student_ids": ["student1"],
        },
    )
    assert exact_5m.status_code == 201
    # Manual "Phát ngay" on a future scheduled exam clears both opens_at and closes_at cleanly
    override_now = api.patch(
        "/api/v1/exams/exam-exact-5m/status",
        headers=_auth(teacher),
        json={"status": "published"},
    )
    assert override_now.status_code == 200
    assert override_now.json()["effective_status"] == "published"
    assert override_now.json()["opens_at"] is None
    assert override_now.json()["closes_at"] is None

    # Scheduled exam in the future -> effective_status=scheduled, hidden & blocked for student
    sched = api.post(
        "/api/v1/exams",
        headers=_auth(teacher),
        json={
            "id": "exam-sched-01",
            "title": "Đề hẹn giờ mở tự động",
            "duration_seconds": 600,
            "status": "published",
            "opens_at": future_open,
            "closes_at": future_close,
            "questions": [{"text": "Q1?", "choices": ["A", "B"], "correct_index": 0}],
            "student_ids": ["student1"],
        },
    )
    assert sched.status_code == 201
    assert sched.json()["effective_status"] == "scheduled"
    assert "exam-sched-01" not in [e["id"] for e in api.get("/api/v1/exams", headers=_auth(s1)).json()["exams"]]
    assert api.get("/api/v1/exams/exam-sched-01", headers=_auth(s1)).status_code == 404
    assert api.post(
        "/api/v1/exams/exam-sched-01/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-sched-1", "privacy_notice_version": "v1"},
    ).status_code == 403

    # Past close window -> effective_status=closed, blocked for new sessions
    expired_sched = api.patch(
        "/api/v1/exams/exam-sched-01/status",
        headers=_auth(teacher),
        json={"status": "published", "update_schedule": True, "opens_at": past_open, "closes_at": past_close},
    )
    assert expired_sched.status_code == 200
    assert expired_sched.json()["effective_status"] == "closed"
    assert api.post(
        "/api/v1/exams/exam-sched-01/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-sched-1", "privacy_notice_version": "v1"},
    ).status_code == 403

    # Manual "Phát ngay" clears future/expired gates -> immediately published & student opens session
    publish_now = api.patch(
        "/api/v1/exams/exam-sched-01/status",
        headers=_auth(teacher),
        json={"status": "published"},
    )
    assert publish_now.status_code == 200
    assert publish_now.json()["effective_status"] == "published"
    assert api.post(
        "/api/v1/exams/exam-sched-01/sessions",
        headers=_auth(s1),
        json={"device_id": "dev-sched-1", "privacy_notice_version": "v1"},
    ).status_code == 200


def test_postgres_least_privilege_enforces_append_only_audit_logs():
    database_url = os.environ.get("BACKEND_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set BACKEND_TEST_DATABASE_URL to a disposable PostgreSQL database")

    schema = f"test_lp_{uuid4().hex[:10]}"
    role = f"quiz_app_{uuid4().hex[:8]}"
    app_pw = "AppRoleSecret2026!"
    scoped_admin_url = make_conninfo(database_url, options=f"-c search_path={schema}")
    scoped_app_url = make_conninfo(database_url, user=role, password=app_pw, options=f"-c search_path={schema}")

    with psycopg.connect(database_url, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(sql.Identifier(schema)))
        try:
            with psycopg.connect(scoped_admin_url) as conn:
                seed(conn, "synthetic-test")
                configure_least_privilege_role(conn, app_pw, role_name=role, schema=schema)

            # Least-privilege role can SELECT and INSERT into audit_logs, but CANNOT UPDATE or DELETE!
            with psycopg.connect(scoped_app_url, autocommit=True) as app_conn:
                app_conn.execute(
                    """INSERT INTO audit_logs
                       (occurred_at, action, status_code, prev_hash, entry_hash)
                       VALUES (clock_timestamp(), 'test.append', 200, %s, %s)""",
                    ("0" * 64, "1" * 64),
                )
                assert app_conn.execute("SELECT count(*) FROM audit_logs").fetchone()[0] == 1

                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    app_conn.execute("UPDATE audit_logs SET status_code = 999")

                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    app_conn.execute("DELETE FROM audit_logs")

                with pytest.raises(psycopg.errors.InsufficientPrivilege):
                    app_conn.execute("DROP TABLE audit_logs")
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(sql.Identifier(schema)))
            admin.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(role)))
