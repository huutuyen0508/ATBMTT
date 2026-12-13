"""Tamper-evident HMAC hash-chain audit logging and structured security logs."""

import hmac
import json
import logging
from datetime import UTC, datetime

from psycopg.types.json import Jsonb

from .auth import audit_hmac_key

GENESIS_HASH = "0" * 64
SENSITIVE_KEYS = frozenset({
    "password",
    "password_hash",
    "access_token",
    "refresh_token",
    "authorization",
    "token",
    "secret",
    "jwt_private_key",
})

logger = logging.getLogger("atbmtt.security")


def redact_detail(value):
    if isinstance(value, dict):
        return {
            str(k): ("[REDACTED]" if str(k).lower() in SENSITIVE_KEYS else redact_detail(v))
            for k, v in value.items()
        }
    if isinstance(value, list):
        return [redact_detail(item) for item in value]
    if isinstance(value, (str, int, float, bool)) or value is None:
        return value
    return str(value)


def _canonical_timestamp(ts: datetime) -> str:
    return ts.astimezone(UTC).replace(microsecond=(ts.microsecond // 1000) * 1000).isoformat()


def compute_entry_hash(
    prev_hash: str,
    *,
    occurred_at: datetime,
    actor_id: str | None,
    actor_role: str | None,
    action: str,
    target_type: str | None,
    target_id: str | None,
    status_code: int,
    client_ip: str | None,
    detail: dict,
) -> str:
    payload = {
        "occurred_at": _canonical_timestamp(occurred_at),
        "actor_id": actor_id,
        "actor_role": actor_role,
        "action": action,
        "target_type": target_type,
        "target_id": target_id,
        "status_code": status_code,
        "client_ip": client_ip,
        "detail": detail,
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=False)
    message = f"{prev_hash}|{encoded}".encode()
    return hmac.digest(audit_hmac_key(), message, "sha256").hex()


def record_audit(
    db,
    *,
    action: str,
    status_code: int,
    actor_id: str | None = None,
    actor_role: str | None = None,
    target_type: str | None = None,
    target_id: str | None = None,
    client_ip: str | None = None,
    detail: dict | None = None,
) -> dict:
    clean_detail = redact_detail(detail or {})
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended('atbmtt-audit-chain', 0))")
    last = db.execute("SELECT entry_hash FROM audit_logs ORDER BY id DESC LIMIT 1").fetchone()
    prev_hash = last["entry_hash"] if last else GENESIS_HASH
    ts = db.execute("SELECT date_trunc('milliseconds', clock_timestamp()) AS value").fetchone()["value"]
    entry_hash = compute_entry_hash(
        prev_hash,
        occurred_at=ts,
        actor_id=actor_id,
        actor_role=actor_role,
        action=action,
        target_type=target_type,
        target_id=target_id,
        status_code=status_code,
        client_ip=client_ip,
        detail=clean_detail,
    )
    row = db.execute(
        """INSERT INTO audit_logs
           (occurred_at, actor_id, actor_role, action, target_type, target_id,
            status_code, client_ip, detail, prev_hash, entry_hash)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
           RETURNING *""",
        (
            ts,
            actor_id,
            actor_role,
            action,
            target_type,
            target_id,
            status_code,
            client_ip,
            Jsonb(clean_detail),
            prev_hash,
            entry_hash,
        ),
    ).fetchone()
    logger.info(
        json.dumps(
            {
                "event": "security_audit",
                "id": row["id"],
                "action": action,
                "actor_id": actor_id,
                "actor_role": actor_role,
                "status_code": status_code,
                "client_ip": client_ip,
                "target_type": target_type,
                "target_id": target_id,
                "detail": clean_detail,
            },
            ensure_ascii=False,
        )
    )
    return row


def verify_audit_chain(db) -> dict:
    rows = db.execute("SELECT * FROM audit_logs ORDER BY id ASC").fetchall()
    expected_prev = GENESIS_HASH
    checked = 0
    for row in rows:
        checked += 1
        if row["prev_hash"] != expected_prev:
            return {"valid": False, "checked_entries": checked, "first_broken_id": row["id"]}
        recomputed = compute_entry_hash(
            row["prev_hash"],
            occurred_at=row["occurred_at"],
            actor_id=row["actor_id"],
            actor_role=row["actor_role"],
            action=row["action"],
            target_type=row["target_type"],
            target_id=row["target_id"],
            status_code=row["status_code"],
            client_ip=row["client_ip"],
            detail=row["detail"],
        )
        if not hmac.compare_digest(row["entry_hash"], recomputed):
            return {"valid": False, "checked_entries": checked, "first_broken_id": row["id"]}
        expected_prev = row["entry_hash"]
    return {"valid": True, "checked_entries": checked, "first_broken_id": None}
