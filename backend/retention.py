"""GDPR Art. 5 & 17 retention cleanup and student data erasure (M7)."""

import json
import os

import psycopg
from psycopg.rows import dict_row

from .audit import record_audit

EVENT_RETENTION_DAYS = 14
SESSION_RETENTION_DAYS = 30


def run_retention(
    db,
    *,
    event_days: int = EVENT_RETENTION_DAYS,
    session_days: int = SESSION_RETENTION_DAYS,
) -> dict:
    deleted_events = db.execute(
        """DELETE FROM events
           WHERE received_at < clock_timestamp() - make_interval(days => %s)""",
        (event_days,),
    ).rowcount

    old_session_ids = [
        row["id"]
        for row in db.execute(
            """SELECT id FROM sessions
               WHERE status <> 'active'
                 AND closed_at < clock_timestamp() - make_interval(days => %s)""",
            (session_days,),
        ).fetchall()
    ]
    deleted_sessions = 0
    if old_session_ids:
        db.execute("DELETE FROM events WHERE session_id = ANY(%s)", (old_session_ids,))
        db.execute("DELETE FROM answer_receipts WHERE session_id = ANY(%s)", (old_session_ids,))
        db.execute("DELETE FROM answers WHERE session_id = ANY(%s)", (old_session_ids,))
        deleted_sessions = db.execute(
            "DELETE FROM sessions WHERE id = ANY(%s)",
            (old_session_ids,),
        ).rowcount

    deleted_revoked = db.execute(
        "DELETE FROM revoked_tokens WHERE expires_at < clock_timestamp()",
    ).rowcount
    deleted_refresh = db.execute(
        """DELETE FROM refresh_tokens
           WHERE expires_at < clock_timestamp()
              OR (revoked_at IS NOT NULL AND revoked_at < clock_timestamp() - interval '1 day')""",
    ).rowcount
    deleted_attempts = db.execute(
        "DELETE FROM login_attempts WHERE occurred_at < clock_timestamp() - interval '1 day'",
    ).rowcount
    deleted_nonces = db.execute(
        "DELETE FROM request_nonces WHERE expires_at < clock_timestamp()",
    ).rowcount

    return {
        "deleted_events": deleted_events,
        "deleted_sessions": deleted_sessions,
        "deleted_revoked_tokens": deleted_revoked,
        "deleted_refresh_tokens": deleted_refresh,
        "deleted_login_attempts": deleted_attempts,
        "deleted_nonces": deleted_nonces,
    }


def erase_student_data(
    db,
    student_id: str,
    *,
    actor_id: str | None = None,
    actor_role: str | None = None,
    client_ip: str | None = None,
) -> dict | None:
    account = db.execute(
        "SELECT id, role FROM accounts WHERE id = %s AND role = 'student'",
        (student_id,),
    ).fetchone()
    if account is None:
        return None

    session_ids = [
        row["id"]
        for row in db.execute(
            "SELECT id FROM sessions WHERE student_id = %s",
            (student_id,),
        ).fetchall()
    ]
    deleted_sessions = 0
    if session_ids:
        db.execute("DELETE FROM events WHERE session_id = ANY(%s)", (session_ids,))
        db.execute("DELETE FROM answer_receipts WHERE session_id = ANY(%s)", (session_ids,))
        db.execute("DELETE FROM answers WHERE session_id = ANY(%s)", (session_ids,))
        deleted_sessions = db.execute(
            "DELETE FROM sessions WHERE id = ANY(%s)",
            (session_ids,),
        ).rowcount

    revoked_tokens = db.execute(
        """UPDATE refresh_tokens
           SET revoked_at = COALESCE(revoked_at, clock_timestamp())
           WHERE account_id = %s AND revoked_at IS NULL""",
        (student_id,),
    ).rowcount
    db.execute(
        "UPDATE accounts SET token_version = token_version + 1 WHERE id = %s",
        (student_id,),
    )
    record_audit(
        db,
        action="privacy.student_erased",
        status_code=200,
        actor_id=actor_id,
        actor_role=actor_role,
        target_type="student",
        target_id=student_id,
        client_ip=client_ip,
        detail={"deleted_sessions": deleted_sessions, "revoked_tokens": revoked_tokens},
    )
    return {
        "student_id": student_id,
        "deleted_sessions": deleted_sessions,
        "revoked_tokens": revoked_tokens,
    }


if __name__ == "__main__":
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
        result = run_retention(conn)
        record_audit(
            conn,
            action="privacy.retention_cli",
            status_code=200,
            actor_id="system",
            actor_role="system",
            detail=result,
        )
        conn.commit()
        print(json.dumps(result, ensure_ascii=False))
