import os
from uuid import uuid4

import psycopg
import pytest
from fastapi.testclient import TestClient
from psycopg import sql
from psycopg.conninfo import make_conninfo

from backend.main import app
from backend.seed import seed


def test_expiry_persists_even_when_first_late_event_is_rejected(monkeypatch):
    database_url = os.environ.get("BACKEND_TEST_DATABASE_URL")
    if not database_url:
        pytest.skip("Set BACKEND_TEST_DATABASE_URL to a disposable PostgreSQL database")
    schema = f"test_expiry_{uuid4().hex}"
    schema_name = sql.Identifier(schema)
    scoped_url = make_conninfo(database_url, options=f"-c search_path={schema}")
    monkeypatch.setenv("DATABASE_URL", scoped_url)
    monkeypatch.setenv("JWT_SECRET", "expiry-test-only-key-with-at-least-32-bytes")

    with psycopg.connect(database_url, autocommit=True) as admin:
        admin.execute(sql.SQL("CREATE SCHEMA {}").format(schema_name))
        try:
            with psycopg.connect(scoped_url) as connection:
                seed(connection, "synthetic-test")

            api = TestClient(app)
            login = api.post("/api/v1/auth/login", json={"username": "student1", "password": "synthetic-test"})
            assert login.status_code == 200
            headers = {"Authorization": f"Bearer {login.json()['access_token']}"}
            opened = api.post(
                "/api/v1/exams/demo/sessions", headers=headers,
                json={"device_id": "expiry-test", "privacy_notice_version": "v1"},
            )
            assert opened.status_code == 200
            session_id = opened.json()["id"]
            events = f"/api/v1/sessions/{session_id}/events"
            body = {"event_id": str(uuid4()), "type": "background"}
            accepted = api.post(events, json=body, headers=headers)
            assert accepted.status_code == 200

            with psycopg.connect(scoped_url) as connection:
                connection.execute(
                    "UPDATE sessions SET deadline_at = clock_timestamp() WHERE id = %s", (session_id,),
                )
            late = api.post(events, json={**body, "event_id": str(uuid4())}, headers=headers)
            assert late.status_code == 409
            assert late.json()["error"]["code"] == "session_closed"

            with psycopg.connect(scoped_url) as connection:
                assert connection.execute(
                    "SELECT status, closed_at = deadline_at, score FROM sessions WHERE id = %s", (session_id,),
                ).fetchone() == ("expired", True, 0)
            duplicate = api.post(events, json=body, headers=headers)
            assert duplicate.status_code == 200
            assert duplicate.json() == accepted.json()
        finally:
            admin.execute(sql.SQL("DROP SCHEMA {} CASCADE").format(schema_name))
