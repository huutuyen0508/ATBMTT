import ipaddress
import os
import secrets
import threading
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

import jwt
import psycopg
from fastapi import APIRouter, Depends, FastAPI, Query, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .analytics import compute_exam_analytics
from .audit import record_audit, verify_audit_chain
from .auth import (
    answers_digest,
    check_login_rate_limit,
    clear_login_failures,
    decode_token,
    device_key,
    generate_refresh_token,
    hash_refresh_token,
    make_token,
    password_hash,
    record_login_failure,
    refresh_token_ttl,
    sign_score_receipt,
    validate_password_strength,
    verify_password,
    verify_score_receipt,
)
from .integrity import session_hash, verify_play_integrity
from .retention import erase_student_data, run_retention
from .rules import warnings_for

_pools: dict[str, ConnectionPool] = {}
_pools_lock = threading.Lock()
REPLAY_WINDOW_SECONDS = 120


def _env_int(name: str, default: int) -> int:
    raw = os.environ.get(name, "").strip()
    return int(raw) if raw else default


def _max_answer_receipts() -> int:
    return _env_int("MAX_ANSWER_RECEIPTS_PER_SESSION", 500)


def _max_events() -> int:
    return _env_int("MAX_EVENTS_PER_SESSION", 100)


def _trusted_networks() -> list[ipaddress.IPv4Network | ipaddress.IPv6Network]:
    raw = os.environ.get("TRUSTED_PROXIES", "").strip()
    if not raw or raw.lower() == "none":
        return []
    networks = []
    for entry in raw.split(","):
        item = entry.strip()
        if item:
            networks.append(ipaddress.ip_network(item, strict=False))
    return networks


def _is_trusted_ip(host: str, networks: list[ipaddress.IPv4Network | ipaddress.IPv6Network]) -> bool:
    try:
        addr = ipaddress.ip_address(host)
    except ValueError:
        return False
    return any(addr in net for net in networks)


def client_ip_for(request: Request) -> str:
    peer = request.client.host if request.client else "unknown"
    networks = _trusted_networks()
    if not networks or not _is_trusted_ip(peer, networks):
        return peer
    real_ip = (request.headers.get("x-real-client-ip") or "").strip()
    if real_ip and not _is_trusted_ip(real_ip, networks):
        try:
            ipaddress.ip_address(real_ip)
            return real_ip
        except ValueError:
            pass
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        hops = [part.strip() for part in forwarded.split(",") if part.strip()]
        for hop in reversed(hops):
            if not _is_trusted_ip(hop, networks):
                return hop
        if hops:
            return hops[0]
    return peer


def get_pool(dsn: str) -> ConnectionPool:
    with _pools_lock:
        pool = _pools.get(dsn)
        if pool is None:
            pool = ConnectionPool(
                conninfo=dsn,
                min_size=0,
                max_size=10,
                max_idle=60,
                kwargs={"row_factory": dict_row},
                open=True,
            )
            _pools[dsn] = pool
        return pool


def close_pools() -> None:
    with _pools_lock:
        for pool in _pools.values():
            pool.close()
        _pools.clear()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        yield
    finally:
        close_pools()


_docs_enabled = os.environ.get("ENABLE_API_DOCS", "0").strip() == "1"
app = FastAPI(
    title="ATBMTT",
    lifespan=lifespan,
    docs_url="/docs" if _docs_enabled else None,
    redoc_url="/redoc" if _docs_enabled else None,
    openapi_url="/openapi.json" if _docs_enabled else None,
)
api = APIRouter(prefix="/api/v1")
bearer = HTTPBearer(auto_error=False)


@app.middleware("http")
async def security_headers_middleware(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    if request.url.path.startswith("/api/"):
        response.headers.setdefault("Cache-Control", "no-store")
    return response


class APIError(Exception):
    def __init__(self, status, code, message, headers=None):
        self.status = status
        self.code = code
        self.message = message
        self.headers = headers


def error_response(status, code, message, extra_headers=None):
    headers = dict(extra_headers or {})
    if status == 401:
        headers["WWW-Authenticate"] = "Bearer"
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status, headers=headers or None)


@app.exception_handler(APIError)
def api_error(_request: Request, error: APIError):
    return error_response(error.status, error.code, error.message, error.headers)


@app.exception_handler(RequestValidationError)
def validation_error(_request: Request, _error: RequestValidationError):
    return error_response(422, "invalid_request", "Request fields are invalid.")


def database():
    dsn = os.environ.get("APP_DATABASE_URL", "").strip() or os.environ["DATABASE_URL"]
    with get_pool(dsn).connection() as conn:
        conn.execute("SET TIME ZONE 'UTC'")
        try:
            yield conn
        except APIError:
            # Expected domain rejections may follow valid state transitions, audit entries, or rate-limit writes.
            conn.commit()
            raise


DB = Annotated[psycopg.Connection, Depends(database, scope="function")]
Identifier = Annotated[str, StringConstraints(min_length=1, max_length=128)]


class RequestBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(RequestBody):
    username: Identifier
    password: Annotated[str, StringConstraints(min_length=1, max_length=256)]
    device_id: Identifier | None = None


class RefreshRequest(RequestBody):
    refresh_token: Annotated[str, StringConstraints(min_length=16, max_length=256)]


class LogoutRequest(RequestBody):
    refresh_token: Annotated[str, StringConstraints(min_length=16, max_length=256)] | None = None


class ChangePasswordRequest(RequestBody):
    current_password: Annotated[str, StringConstraints(min_length=1, max_length=256)]
    new_password: Annotated[str, StringConstraints(min_length=10, max_length=256)]


class CreateStudentRequest(RequestBody):
    id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=64, pattern=r"^[a-z0-9][a-z0-9_.-]*$")]
    password: Annotated[str, StringConstraints(min_length=10, max_length=256)]


class StudentStatusRequest(RequestBody):
    is_active: bool


class RevokeSessionRequest(RequestBody):
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=3, max_length=300)]


class VerifyReceiptRequest(RequestBody):
    receipt: dict
    receipt_signature: Annotated[str, StringConstraints(min_length=32, max_length=256)]


class OpenSession(RequestBody):
    device_id: Identifier
    privacy_notice_version: Identifier
    integrity_token: Annotated[str, StringConstraints(max_length=4096)] | None = None


class SaveAnswer(RequestBody):
    choice_id: Identifier
    mutation_id: UUID
    elapsed_ms: int | None = Field(default=None, strict=True, ge=0, le=2_147_483_647)


class SubmitEvent(RequestBody):
    event_id: UUID
    type: Literal["background", "root"]
    signal: Identifier | None = None


class ExamQuestionInput(RequestBody):
    text: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1000)]
    choices: list[Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]] = Field(
        min_length=2, max_length=6,
    )
    correct_index: int = Field(strict=True, ge=0)


class CreateExam(RequestBody):
    id: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=64, pattern=r"^[a-z0-9][a-z0-9_-]*$")] | None = None
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    duration_seconds: int = Field(strict=True, ge=60, le=14400)
    max_attempts: int = Field(default=1, strict=True, ge=1, le=10)
    status: Literal["draft", "published"] = "published"
    opens_at: datetime | None = None
    closes_at: datetime | None = None
    questions: list[ExamQuestionInput] = Field(min_length=1, max_length=100)
    student_ids: list[Identifier] | None = None


class UpdateExamRequest(RequestBody):
    title: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=200)]
    duration_seconds: int = Field(strict=True, ge=60, le=14400)
    max_attempts: int = Field(default=1, strict=True, ge=1, le=10)
    questions: list[ExamQuestionInput] = Field(min_length=1, max_length=100)


class UpdateExamAssignmentsRequest(RequestBody):
    student_ids: list[Identifier]


class UpdateExamStatusRequest(RequestBody):
    status: Literal["draft", "published", "closed"]
    opens_at: datetime | None = None
    closes_at: datetime | None = None
    update_schedule: bool = False


NOTICE = {
    "purpose": "Tổ chức, chấm điểm bài thi trắc nghiệm demo và hỗ trợ giảng viên rà soát dấu hiệu bất thường.",
    "data_collected": "Tài khoản demo, đáp án đã chọn, mã thiết bị giả danh, lượt chuyển ứng dụng xuống nền và tín hiệu root cơ bản.",
    "access": "Thí sinh chỉ truy cập phiên thi của mình. Giảng viên được phân quyền xem điểm và cảnh báo của đề thi.",
    "retention": "Sự kiện chống gian lận lưu tối đa 14 ngày; bài làm và phiên thi lưu tối đa 30 ngày hoặc xóa theo yêu cầu.",
    "contact": "Liên hệ giảng viên phụ trách môn học hoặc nhóm phát triển đồ án.",
}


def one(db, sql, params=()):
    return db.execute(sql, params).fetchone()


def now(db):
    return one(db, "SELECT clock_timestamp() AS value")["value"]


def not_found():
    raise APIError(404, "not_found", "Object was not found.")


def require_role(account, role, *, db=None, request: Request | None = None, action: str | None = None):
    if account["role"] != role:
        if db is not None and action:
            record_audit(
                db,
                action=action,
                status_code=403,
                actor_id=account["id"],
                actor_role=account["role"],
                client_ip=client_ip_for(request) if request else None,
                detail={"required_role": role},
            )
        raise APIError(403, "forbidden", "This operation is unavailable to your role.")


def _parse_replay_timestamp(raw: str) -> datetime | None:
    text = raw.strip()
    try:
        if text.isdigit():
            return datetime.fromtimestamp(int(text), UTC)
        parsed = datetime.fromisoformat(text)
        return parsed.astimezone(UTC) if parsed.tzinfo else parsed.replace(tzinfo=UTC)
    except (ValueError, OverflowError, OSError):
        return None


def enforce_anti_replay(request: Request, db, scope: str, *, actor_id: str | None = None, actor_role: str | None = None):
    nonce_header = request.headers.get("x-request-nonce")
    ts_header = request.headers.get("x-request-timestamp")
    strict = os.environ.get("REQUIRE_ANTI_REPLAY", "0").strip() == "1"
    if nonce_header is None and ts_header is None:
        if not strict:
            return
        record_audit(
            db,
            action="security.replay_missing_headers",
            status_code=409,
            actor_id=actor_id,
            actor_role=actor_role,
            client_ip=client_ip_for(request),
            detail={"scope": scope},
        )
        raise APIError(409, "replay_detected", "Anti-replay headers are required for this operation.")

    if not nonce_header or not ts_header:
        raise APIError(409, "replay_detected", "Both X-Request-Nonce and X-Request-Timestamp are required.")

    try:
        nonce = UUID(nonce_header.strip())
    except ValueError as error:
        raise APIError(409, "replay_detected", "Invalid X-Request-Nonce header.") from error

    req_ts = _parse_replay_timestamp(ts_header)
    if req_ts is None:
        raise APIError(409, "replay_detected", "Invalid X-Request-Timestamp header.")

    instant = now(db)
    if abs((instant - req_ts).total_seconds()) > REPLAY_WINDOW_SECONDS:
        record_audit(
            db,
            action="security.replay_timestamp_expired",
            status_code=409,
            actor_id=actor_id,
            actor_role=actor_role,
            client_ip=client_ip_for(request),
            detail={"scope": scope},
        )
        raise APIError(409, "replay_detected", "Request timestamp is outside the allowed replay window.")

    expires_at = instant + timedelta(seconds=REPLAY_WINDOW_SECONDS * 2)
    inserted = one(
        db,
        """INSERT INTO request_nonces (scope, nonce, expires_at) VALUES (%s, %s, %s)
           ON CONFLICT (scope, nonce) DO NOTHING RETURNING nonce""",
        (scope, nonce, expires_at),
    )
    if inserted is None:
        record_audit(
            db,
            action="security.replay_nonce_reused",
            status_code=409,
            actor_id=actor_id,
            actor_role=actor_role,
            client_ip=client_ip_for(request),
            detail={"scope": scope, "nonce": str(nonce)},
        )
        raise APIError(409, "replay_detected", "This request nonce has already been used.")


def authenticated(
    request: Request,
    db: DB,
    credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
):
    if credentials is not None:
        try:
            claims = decode_token(credentials.credentials)
            jti = UUID(claims["jti"])
            fam = UUID(claims["fam"])
        except (jwt.InvalidTokenError, ValueError, KeyError):
            record_audit(
                db,
                action="auth.token_rejected",
                status_code=401,
                client_ip=client_ip_for(request),
                detail={"reason": "invalid_or_expired"},
            )
        else:
            revoked = one(db, "SELECT 1 AS hit FROM revoked_tokens WHERE jti = %s", (jti,))
            if revoked is not None:
                record_audit(
                    db,
                    action="auth.token_rejected",
                    status_code=401,
                    actor_id=claims.get("sub"),
                    actor_role=claims.get("role"),
                    client_ip=client_ip_for(request),
                    detail={"reason": "revoked_jti"},
                )
            else:
                account = one(
                    db,
                    "SELECT id, role, token_version, is_active FROM accounts WHERE id = %s",
                    (claims["sub"],),
                )
                if account and not account["is_active"]:
                    record_audit(
                        db,
                        action="auth.account_locked",
                        status_code=403,
                        actor_id=account["id"],
                        actor_role=account["role"],
                        client_ip=client_ip_for(request),
                    )
                    raise APIError(403, "account_locked", "This account has been locked.")
                if account and account["role"] == claims["role"] and account["token_version"] == claims["ver"]:
                    return {
                        **account,
                        "_jti": jti,
                        "_fam": fam,
                        "_exp": int(claims["exp"]),
                        "_dvk": claims.get("dvk"),
                    }
                record_audit(
                    db,
                    action="auth.token_rejected",
                    status_code=401,
                    actor_id=claims.get("sub"),
                    actor_role=claims.get("role"),
                    client_ip=client_ip_for(request),
                    detail={"reason": "version_or_role_mismatch"},
                )
    raise APIError(401, "authentication_required", "A valid bearer token is required.")


Account = Annotated[dict, Depends(authenticated)]
EXAM_SCOPE = """
    SELECT e.id, e.title, e.duration_seconds, e.max_attempts, e.status,
           e.opens_at, e.closes_at, e.privacy_notice_version
    FROM exams e JOIN exam_access a ON a.exam_id = e.id WHERE a.account_id = %s
"""


def _normalize_utc(value: datetime | None) -> datetime | None:
    if value is None:
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=UTC)
    return value.astimezone(UTC)


MIN_SCHEDULE_WINDOW = timedelta(minutes=5)


def _validate_schedule_window(opens_at: datetime | None, closes_at: datetime | None) -> tuple[datetime | None, datetime | None]:
    o = _normalize_utc(opens_at)
    c = _normalize_utc(closes_at)
    if c is not None and o is None:
        raise APIError(
            422,
            "invalid_request",
            "Phải chọn giờ tự động mở đề trước khi đặt giờ tự động đóng phòng thi.",
        )
    if o is not None and c is not None and c < o + MIN_SCHEDULE_WINDOW:
        raise APIError(
            422,
            "invalid_request",
            "Giờ tự động đóng phòng thi phải sau giờ mở đề ít nhất 5 phút.",
        )
    return o, c


def effective_exam_status(
    status: str,
    opens_at: datetime | None,
    closes_at: datetime | None,
    instant: datetime,
) -> str:
    if status == "draft":
        return "draft"
    if status == "closed":
        return "closed"
    if opens_at is not None and instant < opens_at:
        return "scheduled"
    if closes_at is not None and instant >= closes_at:
        return "closed"
    return "published"


def _issue_token_pair(db, account: dict, *, family_id: UUID | None = None, dev_key: str | None = None) -> dict:
    instant = now(db)
    fam = family_id or uuid4()
    raw_refresh = generate_refresh_token()
    refresh_id = uuid4()
    refresh_exp = instant + timedelta(seconds=refresh_token_ttl())
    db.execute(
        """INSERT INTO refresh_tokens
           (id, family_id, account_id, token_hash, device_key, issued_at, expires_at)
           VALUES (%s, %s, %s, %s, %s, %s, %s)""",
        (refresh_id, fam, account["id"], hash_refresh_token(raw_refresh), dev_key, instant, refresh_exp),
    )
    access_token, _jti, expires_in = make_token(
        account["id"],
        account["role"],
        token_version=account["token_version"],
        family_id=fam,
        device_key_hash=dev_key,
    )
    return {
        "access_token": access_token,
        "refresh_token": raw_refresh,
        "token_type": "bearer",
        "expires_in": expires_in,
        "role": account["role"],
        "_refresh_id": refresh_id,
        "_family_id": fam,
    }


def _build_signed_receipt(db, session: dict) -> tuple[dict, str]:
    selected = saved_answers(db, session)
    closed_at = session["closed_at"]
    closed_iso = closed_at.astimezone(UTC).isoformat() if isinstance(closed_at, datetime) else str(closed_at)
    receipt = {
        "session_id": str(session["id"]),
        "exam_id": session["exam_id"],
        "student_id": session["student_id"],
        "attempt_number": session["attempt_number"],
        "status": session["status"],
        "score": session["score"],
        "total_questions": len(session["questions"]),
        "closed_at": closed_iso,
        "answers_sha256": answers_digest(selected),
    }
    return receipt, sign_score_receipt(receipt)


@app.get("/health")
def health(db: DB):
    if one(db, "SELECT to_regclass('public.exams') AS schema")["schema"] is None:
        raise APIError(503, "database_unavailable", "Demo database has not been initialized.")
    return {"status": "ok"}


@api.post("/auth/login")
def login(body: Login, request: Request, db: DB):
    ip = client_ip_for(request)
    retry = check_login_rate_limit(db, ip, body.username)
    if retry is not None:
        record_audit(
            db,
            action="auth.login_rate_limited",
            status_code=429,
            actor_id=body.username,
            client_ip=ip,
            detail={"retry_after": retry},
        )
        raise APIError(
            429,
            "rate_limited",
            f"Too many failed login attempts. Try again in {retry} seconds.",
            headers={"Retry-After": str(retry)},
        )
    account = one(
        db,
        "SELECT id, role, password_hash, token_version, is_active FROM accounts WHERE id = %s",
        (body.username,),
    )
    # Run the same password verification work for a missing user to prevent timing enumeration.
    encoded = account["password_hash"] if account else "00" * 16 + ":" + "00" * 64
    if not verify_password(body.password, encoded) or account is None:
        record_login_failure(db, ip, body.username)
        record_audit(
            db,
            action="auth.login_failed",
            status_code=401,
            actor_id=body.username,
            client_ip=ip,
        )
        raise APIError(401, "invalid_credentials", "Invalid username or password.")

    if not account["is_active"]:
        record_audit(
            db,
            action="auth.account_locked",
            status_code=403,
            actor_id=account["id"],
            actor_role=account["role"],
            client_ip=ip,
        )
        raise APIError(403, "account_locked", "This account has been locked.")

    clear_login_failures(db, ip, body.username)
    dev_key = device_key(body.device_id) if body.device_id else None
    issued = _issue_token_pair(db, account, dev_key=dev_key)
    record_audit(
        db,
        action="auth.login_succeeded",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="token_family",
        target_id=str(issued["_family_id"]),
        client_ip=ip,
        detail={"device_bound": dev_key is not None},
    )
    return {
        "access_token": issued["access_token"],
        "refresh_token": issued["refresh_token"],
        "token_type": issued["token_type"],
        "expires_in": issued["expires_in"],
        "role": issued["role"],
    }


@api.post("/auth/refresh")
def refresh(body: RefreshRequest, request: Request, db: DB):
    ip = client_ip_for(request)
    token_hash = hash_refresh_token(body.refresh_token)
    existing = one(
        db,
        "SELECT * FROM refresh_tokens WHERE token_hash = %s FOR UPDATE",
        (token_hash,),
    )
    if existing is None:
        record_audit(
            db,
            action="auth.refresh_invalid",
            status_code=401,
            client_ip=ip,
        )
        raise APIError(401, "authentication_required", "Invalid refresh token.")

    instant = now(db)
    if existing["rotated_at"] is not None:
        db.execute(
            """UPDATE refresh_tokens
               SET revoked_at = COALESCE(revoked_at, %s)
               WHERE family_id = %s""",
            (instant, existing["family_id"]),
        )
        db.execute(
            "UPDATE accounts SET token_version = token_version + 1 WHERE id = %s",
            (existing["account_id"],),
        )
        record_audit(
            db,
            action="auth.refresh_reuse_detected",
            status_code=401,
            actor_id=existing["account_id"],
            target_type="token_family",
            target_id=str(existing["family_id"]),
            client_ip=ip,
            detail={"severity": "CRITICAL", "token_id": str(existing["id"])},
        )
        raise APIError(401, "authentication_required", "Refresh token reuse detected. Session revoked.")

    if existing["revoked_at"] is not None or existing["expires_at"] <= instant:
        record_audit(
            db,
            action="auth.refresh_expired_or_revoked",
            status_code=401,
            actor_id=existing["account_id"],
            target_type="token_family",
            target_id=str(existing["family_id"]),
            client_ip=ip,
        )
        raise APIError(401, "authentication_required", "Refresh token has expired or been revoked.")

    account = one(
        db,
        "SELECT id, role, token_version, is_active FROM accounts WHERE id = %s",
        (existing["account_id"],),
    )
    if account is None or not account["is_active"]:
        raise APIError(401, "authentication_required", "Account is unavailable.")

    issued = _issue_token_pair(
        db,
        account,
        family_id=existing["family_id"],
        dev_key=existing["device_key"],
    )
    db.execute(
        "UPDATE refresh_tokens SET rotated_at = %s, replaced_by = %s WHERE id = %s",
        (instant, issued["_refresh_id"], existing["id"]),
    )
    record_audit(
        db,
        action="auth.refresh_succeeded",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="token_family",
        target_id=str(existing["family_id"]),
        client_ip=ip,
    )
    return {
        "access_token": issued["access_token"],
        "refresh_token": issued["refresh_token"],
        "token_type": issued["token_type"],
        "expires_in": issued["expires_in"],
        "role": issued["role"],
    }


@api.post("/auth/logout")
def logout(
    request: Request,
    db: DB,
    account: Account,
    body: LogoutRequest | None = None,
):
    enforce_anti_replay(
        request, db, f"logout:{account['id']}", actor_id=account["id"], actor_role=account["role"],
    )
    instant = now(db)
    exp_dt = datetime.fromtimestamp(account["_exp"], UTC)
    db.execute(
        """INSERT INTO revoked_tokens (jti, expires_at) VALUES (%s, %s)
           ON CONFLICT (jti) DO NOTHING""",
        (account["_jti"], exp_dt),
    )
    db.execute(
        """UPDATE refresh_tokens
           SET revoked_at = COALESCE(revoked_at, %s)
           WHERE family_id = %s AND account_id = %s""",
        (instant, account["_fam"], account["id"]),
    )
    if body and body.refresh_token:
        target = one(
            db,
            "SELECT family_id FROM refresh_tokens WHERE token_hash = %s AND account_id = %s",
            (hash_refresh_token(body.refresh_token), account["id"]),
        )
        if target:
            db.execute(
                """UPDATE refresh_tokens
                   SET revoked_at = COALESCE(revoked_at, %s)
                   WHERE family_id = %s AND account_id = %s""",
                (instant, target["family_id"], account["id"]),
            )
    record_audit(
        db,
        action="auth.logout",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="token_family",
        target_id=str(account["_fam"]),
        client_ip=client_ip_for(request),
    )
    return {"ok": True}


@api.post("/auth/change-password")
def change_password(body: ChangePasswordRequest, request: Request, db: DB, account: Account):
    enforce_anti_replay(
        request, db, f"change_password:{account['id']}", actor_id=account["id"], actor_role=account["role"],
    )
    row = one(db, "SELECT password_hash FROM accounts WHERE id = %s FOR UPDATE", (account["id"],))
    if row is None or not verify_password(body.current_password, row["password_hash"]):
        record_audit(
            db,
            action="auth.password_change_failed",
            status_code=401,
            actor_id=account["id"],
            actor_role=account["role"],
            client_ip=client_ip_for(request),
        )
        raise APIError(401, "invalid_credentials", "Current password is incorrect.")

    strength_error = validate_password_strength(body.new_password)
    if strength_error:
        raise APIError(422, "invalid_request", strength_error)
    if body.new_password == body.current_password:
        raise APIError(422, "invalid_request", "New password must differ from current password.")

    instant = now(db)
    db.execute(
        "UPDATE accounts SET password_hash = %s, token_version = token_version + 1 WHERE id = %s",
        (password_hash(body.new_password), account["id"]),
    )
    db.execute(
        """UPDATE refresh_tokens
           SET revoked_at = COALESCE(revoked_at, %s)
           WHERE account_id = %s AND revoked_at IS NULL""",
        (instant, account["id"]),
    )
    db.execute(
        """INSERT INTO revoked_tokens (jti, expires_at) VALUES (%s, %s)
           ON CONFLICT (jti) DO NOTHING""",
        (account["_jti"], datetime.fromtimestamp(account["_exp"], UTC)),
    )
    record_audit(
        db,
        action="auth.password_changed",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        client_ip=client_ip_for(request),
    )
    return {"ok": True}


@api.get("/students")
def list_students(request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="students.list_denied")
    rows = db.execute(
        """SELECT a.id, a.is_active,
                  (SELECT count(*)::int FROM sessions s WHERE s.student_id = a.id) AS session_count
           FROM accounts a
           WHERE a.role = 'student'
           ORDER BY a.id""",
    ).fetchall()
    return {
        "students": [row["id"] for row in rows],
        "accounts": [
            {
                "id": row["id"],
                "is_active": bool(row["is_active"]),
                "session_count": int(row["session_count"]),
            }
            for row in rows
        ],
    }


@api.post("/students", status_code=201)
def create_student(body: CreateStudentRequest, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="student.create_denied")
    enforce_anti_replay(
        request, db, f"create_student:{account['id']}", actor_id=account["id"], actor_role=account["role"],
    )
    strength_error = validate_password_strength(body.password)
    if strength_error:
        raise APIError(422, "invalid_request", strength_error)
    inserted = one(
        db,
        """INSERT INTO accounts (id, password_hash, role, is_active)
           VALUES (%s, %s, 'student', true)
           ON CONFLICT (id) DO NOTHING RETURNING id, role, is_active""",
        (body.id, password_hash(body.password)),
    )
    if inserted is None:
        raise APIError(409, "account_exists", f"Account '{body.id}' already exists.")
    record_audit(
        db,
        action="student.created",
        status_code=201,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="student",
        target_id=body.id,
        client_ip=client_ip_for(request),
    )
    return inserted


@api.patch("/students/{student_id}/status")
def update_student_status(student_id: Identifier, body: StudentStatusRequest, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="student.status_denied")
    enforce_anti_replay(
        request, db, f"student_status:{student_id}", actor_id=account["id"], actor_role=account["role"],
    )
    target = one(
        db,
        "SELECT id, is_active FROM accounts WHERE id = %s AND role = 'student' FOR UPDATE",
        (student_id,),
    )
    if target is None:
        not_found()
    instant = now(db)
    if not body.is_active:
        db.execute(
            "UPDATE accounts SET is_active = false, token_version = token_version + 1 WHERE id = %s",
            (student_id,),
        )
        db.execute(
            """UPDATE refresh_tokens
               SET revoked_at = COALESCE(revoked_at, %s)
               WHERE account_id = %s AND revoked_at IS NULL""",
            (instant, student_id),
        )
    else:
        db.execute("UPDATE accounts SET is_active = true WHERE id = %s", (student_id,))
    record_audit(
        db,
        action="student.status_changed",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="student",
        target_id=student_id,
        client_ip=client_ip_for(request),
        detail={"is_active": body.is_active},
    )
    return {"id": student_id, "is_active": body.is_active}


@api.delete("/students/{student_id}")
def delete_student(student_id: Identifier, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="student.delete_denied")
    enforce_anti_replay(
        request, db, f"delete_student:{student_id}", actor_id=account["id"], actor_role=account["role"],
    )
    target = one(
        db,
        "SELECT id FROM accounts WHERE id = %s AND role = 'student' FOR UPDATE",
        (student_id,),
    )
    if target is None:
        not_found()
    session_count = one(
        db,
        "SELECT count(*)::int AS c FROM sessions WHERE student_id = %s",
        (student_id,),
    )["c"]
    if session_count > 0:
        record_audit(
            db,
            action="student.delete_blocked",
            status_code=409,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="student",
            target_id=student_id,
            client_ip=client_ip_for(request),
            detail={"session_count": session_count},
        )
        raise APIError(
            409,
            "student_has_sessions",
            f"Cannot delete student '{student_id}' because {session_count} exam session(s) exist.",
        )
    db.execute("DELETE FROM accounts WHERE id = %s AND role = 'student'", (student_id,))
    record_audit(
        db,
        action="student.deleted",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="student",
        target_id=student_id,
        client_ip=client_ip_for(request),
    )
    return {"deleted": True, "student_id": student_id}


@api.get("/exams")
def list_exams(db: DB, account: Account):
    instant = now(db)
    if account["role"] == "teacher":
        rows = db.execute(
            """SELECT e.id, e.title, e.duration_seconds, e.max_attempts, e.status,
                      e.opens_at, e.closes_at, e.privacy_notice_version,
                      jsonb_array_length(e.questions) AS question_count,
                      (SELECT count(*)::int FROM sessions s WHERE s.exam_id = e.id) AS session_count,
                      (SELECT count(*)::int FROM exam_access ea
                       JOIN accounts acc ON acc.id = ea.account_id
                       WHERE ea.exam_id = e.id AND acc.role = 'student') AS assigned_count
               FROM exams e
               JOIN exam_access a ON a.exam_id = e.id
               WHERE a.account_id = %s
               ORDER BY e.id""",
            (account["id"],),
        ).fetchall()
        enriched = [
            {**row, "effective_status": effective_exam_status(row["status"], row["opens_at"], row["closes_at"], instant)}
            for row in rows
        ]
        return {"exams": enriched}
    rows = db.execute(
        """SELECT e.id, e.title, e.duration_seconds, e.max_attempts, e.status,
                  e.opens_at, e.closes_at, e.privacy_notice_version
           FROM exams e
           JOIN exam_access a ON a.exam_id = e.id
           WHERE a.account_id = %s
             AND (
               (
                 e.status = 'published'
                 AND (e.opens_at IS NULL OR %s >= e.opens_at)
                 AND (e.closes_at IS NULL OR %s < e.closes_at)
               )
               OR EXISTS (
                 SELECT 1 FROM sessions s
                 WHERE s.exam_id = e.id AND s.student_id = %s AND s.status = 'active'
               )
             )
           ORDER BY e.id""",
        (account["id"], instant, instant, account["id"]),
    ).fetchall()
    return {"exams": rows}


@api.post("/exams", status_code=201)
def create_exam(body: CreateExam, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="exam.create_denied")
    enforce_anti_replay(
        request, db, f"create_exam:{account['id']}", actor_id=account["id"], actor_role=account["role"],
    )
    stored_questions = []
    for idx, item in enumerate(body.questions, start=1):
        if item.correct_index >= len(item.choices):
            raise APIError(422, "invalid_request", f"Question {idx} has an out-of-range correct_index.")
        options = [{"id": str(uuid4()), "text": label} for label in item.choices]
        stored_questions.append({
            "id": f"q{idx}",
            "text": item.text,
            "choices": options,
            "correct_choice_id": options[item.correct_index]["id"],
        })

    if body.student_ids is None:
        assigned_students = [
            row["id"] for row in db.execute("SELECT id FROM accounts WHERE role = 'student' ORDER BY id").fetchall()
        ]
    else:
        requested = list(dict.fromkeys(body.student_ids))
        existing = {
            row["id"]
            for row in db.execute(
                "SELECT id FROM accounts WHERE role = 'student' AND id = ANY(%s)", (requested,),
            ).fetchall()
        }
        missing = [student_id for student_id in requested if student_id not in existing]
        if missing:
            raise APIError(422, "invalid_request", f"Unknown student account(s): {', '.join(missing)}.")
        assigned_students = requested

    opens_at, closes_at = _validate_schedule_window(body.opens_at, body.closes_at)
    exam_id = body.id or f"exam-{uuid4().hex[:8]}"
    try:
        db.execute(
            """INSERT INTO exams
               (id, title, duration_seconds, max_attempts, status, opens_at, closes_at, privacy_notice_version, questions)
               VALUES (%s, %s, %s, %s, %s, %s, %s, 'v1', %s)""",
            (
                exam_id,
                body.title,
                body.duration_seconds,
                body.max_attempts,
                body.status,
                opens_at,
                closes_at,
                Jsonb(stored_questions),
            ),
        )
    except UniqueViolation as error:
        raise APIError(409, "exam_exists", f"Exam '{exam_id}' already exists.") from error

    for account_id in [account["id"], *assigned_students]:
        db.execute(
            """INSERT INTO exam_access (exam_id, account_id) VALUES (%s, %s)
               ON CONFLICT DO NOTHING""",
            (exam_id, account_id),
        )
    instant = now(db)
    eff = effective_exam_status(body.status, opens_at, closes_at, instant)
    record_audit(
        db,
        action="exam.created",
        status_code=201,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="exam",
        target_id=exam_id,
        client_ip=client_ip_for(request),
        detail={
            "question_count": len(stored_questions),
            "max_attempts": body.max_attempts,
            "status": body.status,
            "effective_status": eff,
            "opens_at": opens_at.isoformat() if opens_at else None,
            "closes_at": closes_at.isoformat() if closes_at else None,
            "assigned_count": len(assigned_students),
        },
    )
    return {
        "id": exam_id,
        "title": body.title,
        "duration_seconds": body.duration_seconds,
        "max_attempts": body.max_attempts,
        "status": body.status,
        "effective_status": eff,
        "opens_at": opens_at,
        "closes_at": closes_at,
        "privacy_notice_version": "v1",
        "question_count": len(stored_questions),
        "assigned_students": assigned_students,
    }


def scoped_exam(db, account, exam_id):
    exam = one(db, EXAM_SCOPE + " AND e.id = %s", (account["id"], exam_id))
    if exam is None:
        not_found()
    return exam


@api.get("/exams/{exam_id}")
def exam_detail(exam_id: Identifier, db: DB, account: Account):
    exam = scoped_exam(db, account, exam_id)
    instant = now(db)
    eff = effective_exam_status(exam["status"], exam["opens_at"], exam["closes_at"], instant)
    if account["role"] == "student" and eff in ("draft", "scheduled"):
        not_found()
    return {**exam, "effective_status": eff, "privacy_notice": {"version": exam["privacy_notice_version"], **NOTICE}}


@api.get("/exams/{exam_id}/manage")
def exam_manage_detail(exam_id: Identifier, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="exam.manage_denied")
    scoped_exam(db, account, exam_id)
    instant = now(db)
    row = one(
        db,
        """SELECT id, title, duration_seconds, max_attempts, status, opens_at, closes_at, privacy_notice_version, questions
           FROM exams WHERE id = %s""",
        (exam_id,),
    )
    if row is None:
        not_found()
    assigned_rows = db.execute(
        """SELECT ea.account_id FROM exam_access ea
           JOIN accounts acc ON acc.id = ea.account_id
           WHERE ea.exam_id = %s AND acc.role = 'student'
           ORDER BY ea.account_id""",
        (exam_id,),
    ).fetchall()
    session_count = one(db, "SELECT count(*)::int AS c FROM sessions WHERE exam_id = %s", (exam_id,))["c"]
    questions = []
    for item in row["questions"]:
        choices = item["choices"]
        correct_index = next(
            (idx for idx, choice in enumerate(choices) if choice["id"] == item["correct_choice_id"]),
            0,
        )
        questions.append({
            "id": item["id"],
            "text": item["text"],
            "choices": [choice["text"] for choice in choices],
            "correct_index": correct_index,
        })
    return {
        "id": row["id"],
        "title": row["title"],
        "duration_seconds": row["duration_seconds"],
        "max_attempts": row["max_attempts"],
        "status": row["status"],
        "effective_status": effective_exam_status(row["status"], row["opens_at"], row["closes_at"], instant),
        "opens_at": row["opens_at"],
        "closes_at": row["closes_at"],
        "privacy_notice_version": row["privacy_notice_version"],
        "question_count": len(questions),
        "session_count": session_count,
        "assigned_students": [r["account_id"] for r in assigned_rows],
        "questions": questions,
    }


@api.patch("/exams/{exam_id}/status")
def update_exam_status(
    exam_id: Identifier,
    body: UpdateExamStatusRequest,
    request: Request,
    db: DB,
    account: Account,
):
    require_role(account, "teacher", db=db, request=request, action="exam.status_denied")
    enforce_anti_replay(
        request, db, f"exam_status:{exam_id}", actor_id=account["id"], actor_role=account["role"],
    )
    scoped_exam(db, account, exam_id)
    locked = one(db, "SELECT id, status, opens_at, closes_at FROM exams WHERE id = %s FOR UPDATE", (exam_id,))
    if locked is None:
        not_found()
    if body.status == "draft":
        session_count = one(db, "SELECT count(*)::int AS c FROM sessions WHERE exam_id = %s", (exam_id,))["c"]
        if session_count > 0:
            raise APIError(
                409,
                "exam_has_sessions",
                "Cannot revert an exam to draft after student sessions have been opened.",
            )
    instant = now(db)
    if body.update_schedule:
        next_opens, next_closes = _validate_schedule_window(body.opens_at, body.closes_at)
    else:
        next_opens, next_closes = locked["opens_at"], locked["closes_at"]
        # Manual "Phát ngay" clears any future open gate or expired close gate so exam opens immediately.
        if body.status == "published":
            if next_opens is not None and instant < next_opens:
                next_opens = None
                next_closes = None
            if next_closes is not None and instant >= next_closes:
                next_closes = None
            if next_opens is None:
                next_closes = None

    prev_status = locked["status"]
    db.execute(
        "UPDATE exams SET status = %s, opens_at = %s, closes_at = %s WHERE id = %s",
        (body.status, next_opens, next_closes, exam_id),
    )
    eff = effective_exam_status(body.status, next_opens, next_closes, instant)
    record_audit(
        db,
        action="exam.status_changed",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="exam",
        target_id=exam_id,
        client_ip=client_ip_for(request),
        detail={
            "from": prev_status,
            "to": body.status,
            "effective_status": eff,
            "opens_at": next_opens.isoformat() if next_opens else None,
            "closes_at": next_closes.isoformat() if next_closes else None,
        },
    )
    return {
        "id": exam_id,
        "status": body.status,
        "effective_status": eff,
        "opens_at": next_opens,
        "closes_at": next_closes,
    }


@api.put("/exams/{exam_id}")
def update_exam(
    exam_id: Identifier,
    body: UpdateExamRequest,
    request: Request,
    db: DB,
    account: Account,
):
    require_role(account, "teacher", db=db, request=request, action="exam.update_denied")
    enforce_anti_replay(
        request, db, f"update_exam:{exam_id}", actor_id=account["id"], actor_role=account["role"],
    )
    scoped_exam(db, account, exam_id)
    locked = one(
        db,
        """SELECT id, title, duration_seconds, max_attempts, status, opens_at, closes_at,
                  privacy_notice_version, questions
           FROM exams WHERE id = %s FOR UPDATE""",
        (exam_id,),
    )
    if locked is None:
        not_found()
    session_count = one(db, "SELECT count(*)::int AS c FROM sessions WHERE exam_id = %s", (exam_id,))["c"]
    if session_count > 0:
        record_audit(
            db,
            action="exam.update_blocked",
            status_code=409,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail={"session_count": session_count},
        )
        raise APIError(
            409,
            "exam_has_sessions",
            f"Cannot edit exam '{exam_id}' because {session_count} student session(s) already exist.",
        )

    stored_questions = []
    public_questions = []
    for idx, item in enumerate(body.questions, start=1):
        if item.correct_index >= len(item.choices):
            raise APIError(422, "invalid_request", f"Question {idx} has an out-of-range correct_index.")
        options = [{"id": str(uuid4()), "text": label} for label in item.choices]
        stored_questions.append({
            "id": f"q{idx}",
            "text": item.text,
            "choices": options,
            "correct_choice_id": options[item.correct_index]["id"],
        })
        public_questions.append({
            "id": f"q{idx}",
            "text": item.text,
            "choices": list(item.choices),
            "correct_index": item.correct_index,
        })

    existing_signature = [
        (
            item["text"],
            [choice["text"] for choice in item["choices"]],
            next(
                (idx for idx, choice in enumerate(item["choices"]) if choice["id"] == item["correct_choice_id"]),
                0,
            ),
        )
        for item in locked["questions"]
    ]
    incoming_signature = [(q["text"], q["choices"], q["correct_index"]) for q in public_questions]
    changed = not (
        locked["title"] == body.title
        and locked["duration_seconds"] == body.duration_seconds
        and locked["max_attempts"] == body.max_attempts
        and existing_signature == incoming_signature
    )

    if changed:
        db.execute(
            """UPDATE exams
               SET title = %s, duration_seconds = %s, max_attempts = %s, questions = %s
               WHERE id = %s""",
            (body.title, body.duration_seconds, body.max_attempts, Jsonb(stored_questions), exam_id),
        )
    assigned_rows = db.execute(
        """SELECT ea.account_id FROM exam_access ea
           JOIN accounts acc ON acc.id = ea.account_id
           WHERE ea.exam_id = %s AND acc.role = 'student'
           ORDER BY ea.account_id""",
        (exam_id,),
    ).fetchall()
    instant = now(db)
    if changed:
        record_audit(
            db,
            action="exam.updated",
            status_code=200,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail={
                "question_count": len(stored_questions),
                "duration_seconds": body.duration_seconds,
                "max_attempts": body.max_attempts,
            },
        )
    return {
        "id": exam_id,
        "title": body.title,
        "duration_seconds": body.duration_seconds,
        "max_attempts": body.max_attempts,
        "status": locked["status"],
        "effective_status": effective_exam_status(locked["status"], locked["opens_at"], locked["closes_at"], instant),
        "opens_at": locked["opens_at"],
        "closes_at": locked["closes_at"],
        "privacy_notice_version": locked["privacy_notice_version"],
        "question_count": len(public_questions),
        "session_count": 0,
        "assigned_students": [r["account_id"] for r in assigned_rows],
        "questions": public_questions,
        "changed": changed,
    }


@api.put("/exams/{exam_id}/assignments")
def update_exam_assignments(
    exam_id: Identifier,
    body: UpdateExamAssignmentsRequest,
    request: Request,
    db: DB,
    account: Account,
):
    require_role(account, "teacher", db=db, request=request, action="exam.assign_denied")
    enforce_anti_replay(
        request, db, f"assign_exam:{exam_id}", actor_id=account["id"], actor_role=account["role"],
    )
    scoped_exam(db, account, exam_id)
    requested = list(dict.fromkeys(body.student_ids))
    if requested:
        existing = {
            row["id"]
            for row in db.execute(
                "SELECT id FROM accounts WHERE role = 'student' AND id = ANY(%s)", (requested,),
            ).fetchall()
        }
        missing = [student_id for student_id in requested if student_id not in existing]
        if missing:
            raise APIError(422, "invalid_request", f"Unknown student account(s): {', '.join(missing)}.")
    db.execute(
        """DELETE FROM exam_access
           WHERE exam_id = %s
             AND account_id IN (SELECT id FROM accounts WHERE role = 'student')""",
        (exam_id,),
    )
    for student_id in requested:
        db.execute(
            """INSERT INTO exam_access (exam_id, account_id) VALUES (%s, %s)
               ON CONFLICT DO NOTHING""",
            (exam_id, student_id),
        )
    record_audit(
        db,
        action="exam.assignments_updated",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="exam",
        target_id=exam_id,
        client_ip=client_ip_for(request),
        detail={"assigned_count": len(requested)},
    )
    return {"exam_id": exam_id, "assigned_students": requested}


@api.delete("/exams/{exam_id}")
def delete_exam(exam_id: Identifier, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="exam.delete_denied")
    enforce_anti_replay(
        request, db, f"delete_exam:{exam_id}", actor_id=account["id"], actor_role=account["role"],
    )
    scoped_exam(db, account, exam_id)
    locked = one(db, "SELECT id FROM exams WHERE id = %s FOR UPDATE", (exam_id,))
    if locked is None:
        not_found()
    session_count = one(db, "SELECT count(*)::int AS c FROM sessions WHERE exam_id = %s", (exam_id,))["c"]
    if session_count > 0:
        record_audit(
            db,
            action="exam.delete_blocked_has_sessions",
            status_code=409,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail={"session_count": session_count},
        )
        raise APIError(409, "exam_has_sessions", "Cannot delete an exam that already has student sessions.")
    db.execute("DELETE FROM exams WHERE id = %s", (exam_id,))
    record_audit(
        db,
        action="exam.deleted",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="exam",
        target_id=exam_id,
        client_ip=client_ip_for(request),
    )
    return {"deleted": True, "exam_id": exam_id}


def saved_answers(db, session):
    rows = db.execute("SELECT * FROM answers WHERE session_id = %s", (session["id"],)).fetchall()
    return {row["question_id"]: row["choice_id"] for row in rows}


def finalize(db, session, status, closed_at, *, revoke_reason: str | None = None):
    selected = saved_answers(db, session)
    score = sum(selected.get(question["id"]) == question["correct_choice_id"] for question in session["questions"])
    db.execute(
        "UPDATE sessions SET status = %s, score = %s, closed_at = %s, revoke_reason = %s WHERE id = %s",
        (status, score, closed_at, revoke_reason, session["id"]),
    )
    session.update(status=status, score=score, closed_at=closed_at, revoke_reason=revoke_reason)


def expire_if_due(db, session, instant):
    if session["status"] == "active" and instant >= session["deadline_at"]:
        finalize(db, session, "expired", session["deadline_at"])


def session_view(db, session, instant):
    public_fields = ("id", "exam_id", "status", "started_at", "deadline_at")
    return {
        **{key: session[key] for key in public_fields},
        "server_time": instant,
        "questions": [
            {key: question[key] for key in ("id", "text", "choices")} for question in session["questions"]
        ],
        "answers": saved_answers(db, session),
    }


@api.post("/exams/{exam_id}/sessions")
def open_session(exam_id: Identifier, body: OpenSession, request: Request, db: DB, account: Account):
    require_role(account, "student", db=db, request=request, action="session.open_denied")
    enforce_anti_replay(
        request, db, f"open_session:{exam_id}:{account['id']}", actor_id=account["id"], actor_role=account["role"],
    )
    exam = scoped_exam(db, account, exam_id)
    if body.privacy_notice_version != exam["privacy_notice_version"]:
        raise APIError(403, "privacy_notice_required", "Confirm the current privacy notice first.")

    integrity = verify_play_integrity(
        body.integrity_token,
        expected_hash=session_hash(exam_id, body.device_id, body.privacy_notice_version),
    )
    if not integrity["verified"]:
        record_audit(
            db,
            action="integrity.rejected",
            status_code=403,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail=integrity,
        )
        raise APIError(403, "integrity_failed", "Device integrity verification failed.")

    key = device_key(body.device_id)
    if account.get("_dvk") is not None and account["_dvk"] != key:
        record_audit(
            db,
            action="session.device_mismatch",
            status_code=403,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail={"severity": "CRITICAL", "phase": "open_session"},
        )
        raise APIError(403, "device_mismatch", "Token is bound to a different device.")

    # Canonical lock ordering prevents deadlocks: student_exam lock always precedes device lock.
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"student_exam:{exam_id}:{account['id']}",))
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (f"device:{key}",))

    instant = now(db)
    existing_account = one(
        db,
        "SELECT * FROM sessions WHERE exam_id = %s AND student_id = %s AND status = 'active' FOR UPDATE",
        (exam_id, account["id"]),
    )
    if existing_account:
        expire_if_due(db, existing_account, instant)
        if existing_account["status"] == "active":
            if existing_account["device_key"] == key:
                return session_view(db, existing_account, instant)
            record_audit(
                db,
                action="session.account_conflict",
                status_code=409,
                actor_id=account["id"],
                actor_role=account["role"],
                target_type="exam",
                target_id=exam_id,
                client_ip=client_ip_for(request),
                detail={"active_session_id": str(existing_account["id"])},
            )
            raise APIError(
                409,
                "active_account_session",
                "This account already has an active session for this exam on another device.",
            )

    eff_status = effective_exam_status(exam["status"], exam["opens_at"], exam["closes_at"], instant)
    if eff_status != "published":
        record_audit(
            db,
            action="session.exam_not_open",
            status_code=403,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail={"exam_status": exam["status"], "effective_status": eff_status},
        )
        raise APIError(403, "exam_not_open", "This exam is not currently open for new sessions.")

    existing_device = one(
        db,
        "SELECT * FROM sessions WHERE device_key = %s AND status = 'active' FOR UPDATE",
        (key,),
    )
    if existing_device:
        expire_if_due(db, existing_device, instant)
        if existing_device["status"] == "active":
            record_audit(
                db,
                action="session.device_conflict",
                status_code=409,
                actor_id=account["id"],
                actor_role=account["role"],
                target_type="exam",
                target_id=exam_id,
                client_ip=client_ip_for(request),
                detail={"conflicting_session_id": str(existing_device["id"])},
            )
            raise APIError(409, "active_device_session", "This device has another active exam session.")

    attempt_stats = one(
        db,
        """SELECT count(*) AS total, coalesce(max(attempt_number), 0) AS highest
           FROM sessions WHERE exam_id = %s AND student_id = %s""",
        (exam_id, account["id"]),
    )
    if attempt_stats["total"] >= exam["max_attempts"]:
        record_audit(
            db,
            action="session.attempt_limit_reached",
            status_code=409,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="exam",
            target_id=exam_id,
            client_ip=client_ip_for(request),
            detail={"attempts": attempt_stats["total"], "max_attempts": exam["max_attempts"]},
        )
        raise APIError(409, "attempt_limit_reached", "You have reached the maximum number of attempts for this exam.")

    questions = one(db, "SELECT questions FROM exams WHERE id = %s", (exam_id,))["questions"]
    randomizer = secrets.SystemRandom()
    randomizer.shuffle(questions)
    for question in questions:
        randomizer.shuffle(question["choices"])
    started_at = now(db)
    deadline_at = started_at + timedelta(seconds=exam["duration_seconds"])
    next_attempt = attempt_stats["highest"] + 1
    session = one(
        db,
        """INSERT INTO sessions
           (id, exam_id, student_id, attempt_number, device_key, privacy_notice_version,
            privacy_notice_accepted_at, started_at, deadline_at, questions, status)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, 'active') RETURNING *""",
        (
            uuid4(),
            exam_id,
            account["id"],
            next_attempt,
            key,
            body.privacy_notice_version,
            started_at,
            started_at,
            deadline_at,
            Jsonb(questions),
        ),
    )
    record_audit(
        db,
        action="session.opened",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="session",
        target_id=str(session["id"]),
        client_ip=client_ip_for(request),
        detail={
            "exam_id": exam_id,
            "attempt_number": next_attempt,
            "integrity_mode": integrity["mode"],
            "integrity_verdict": integrity["verdict"],
        },
    )
    return session_view(db, session, started_at)


def owned_session(db, account, session_id, *, request: Request | None = None):
    require_role(account, "student", db=db, request=request, action="session.role_denied")
    session = one(
        db, "SELECT * FROM sessions WHERE id = %s AND student_id = %s FOR UPDATE",
        (session_id, account["id"]),
    )
    if session is None:
        if request is not None:
            record_audit(
                db,
                action="session.access_denied",
                status_code=404,
                actor_id=account["id"],
                actor_role=account["role"],
                target_type="session",
                target_id=str(session_id),
                client_ip=client_ip_for(request),
            )
        not_found()
    if account.get("_dvk") is not None and account["_dvk"] != session["device_key"]:
        record_audit(
            db,
            action="session.device_mismatch",
            status_code=403,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="session",
            target_id=str(session_id),
            client_ip=client_ip_for(request) if request else None,
            detail={"severity": "CRITICAL", "phase": "session_access"},
        )
        raise APIError(403, "device_mismatch", "This token is bound to a different device than the active session.")
    instant = now(db)
    expire_if_due(db, session, instant)
    return session, instant


@api.get("/sessions/{session_id}")
def get_session(session_id: UUID, request: Request, db: DB, account: Account):
    return session_view(db, *owned_session(db, account, session_id, request=request))


def prior_receipt(receipt, payload, fields):
    if any(receipt[field] != payload[field] for field in payload):
        raise APIError(409, "id_conflict", "This ID was already used for another payload.")
    return {field: receipt[field] for field in fields}


def require_active(session):
    if session["status"] != "active":
        raise APIError(409, "session_closed", "The session is closed.")


@api.put("/sessions/{session_id}/answers/{question_id}")
def save_answer(session_id: UUID, question_id: Identifier, body: SaveAnswer, request: Request, db: DB, account: Account):
    session, instant = owned_session(db, account, session_id, request=request)
    receipt = one(
        db, "SELECT * FROM answer_receipts WHERE session_id = %s AND mutation_id = %s",
        (session_id, body.mutation_id),
    )
    fields = ("question_id", "choice_id", "mutation_id", "saved_at")
    if receipt:
        return prior_receipt(receipt, {"question_id": question_id, **body.model_dump()}, fields)

    require_active(session)
    limit = _max_answer_receipts()
    current_count = one(
        db, "SELECT count(*) AS total FROM answer_receipts WHERE session_id = %s", (session_id,),
    )["total"]
    if current_count >= limit:
        record_audit(
            db,
            action="session.answer_quota_exceeded",
            status_code=429,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="session",
            target_id=str(session_id),
            client_ip=client_ip_for(request),
            detail={"limit": limit},
        )
        raise APIError(429, "quota_exceeded", "Maximum answer updates per session exceeded.")

    question = next((question for question in session["questions"] if question["id"] == question_id), None)
    if not question or not any(choice["id"] == body.choice_id for choice in question["choices"]):
        raise APIError(422, "invalid_request", "Choice does not belong to this question in your exam.")
    db.execute(
        """INSERT INTO answers (session_id, question_id, choice_id, first_elapsed_ms)
           VALUES (%s, %s, %s, %s)
           ON CONFLICT (session_id, question_id) DO UPDATE
           SET choice_id = EXCLUDED.choice_id,
               changed_count = answers.changed_count + (answers.choice_id <> EXCLUDED.choice_id)::int""",
        (session_id, question_id, body.choice_id, body.elapsed_ms),
    )
    receipt = one(
        db, """INSERT INTO answer_receipts (session_id, mutation_id, question_id, choice_id, elapsed_ms, saved_at)
               VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
        (session_id, body.mutation_id, question_id, body.choice_id, body.elapsed_ms, instant),
    )
    return {field: receipt[field] for field in fields}


@api.post("/sessions/{session_id}/events")
def record_event(session_id: UUID, body: SubmitEvent, request: Request, db: DB, account: Account):
    session, instant = owned_session(db, account, session_id, request=request)
    receipt = one(
        db, "SELECT * FROM events WHERE session_id = %s AND event_id = %s", (session_id, body.event_id),
    )
    fields = ("event_id", "received_at")
    if receipt:
        return prior_receipt(receipt, body.model_dump(), fields)

    require_active(session)
    limit = _max_events()
    current_count = one(
        db, "SELECT count(*) AS total FROM events WHERE session_id = %s", (session_id,),
    )["total"]
    if current_count >= limit:
        record_audit(
            db,
            action="session.event_quota_exceeded",
            status_code=429,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="session",
            target_id=str(session_id),
            client_ip=client_ip_for(request),
            detail={"limit": limit},
        )
        raise APIError(429, "quota_exceeded", "Maximum events per session exceeded.")

    if (body.type == "root") != (body.signal is not None):
        raise APIError(422, "invalid_request", "Provide a signal only for a root event.")
    receipt = one(
        db, """INSERT INTO events (session_id, event_id, type, signal, received_at)
               VALUES (%s, %s, %s, %s, %s) RETURNING *""",
        (session_id, body.event_id, body.type, body.signal, instant),
    )
    return {field: receipt[field] for field in fields}


@api.post("/sessions/{session_id}/submit")
def submit(session_id: UUID, request: Request, db: DB, account: Account):
    enforce_anti_replay(
        request, db, f"submit:{session_id}", actor_id=account["id"], actor_role=account["role"],
    )
    session, instant = owned_session(db, account, session_id, request=request)
    if session["status"] == "active":
        finalize(db, session, "submitted", instant)
        record_audit(
            db,
            action="session.submitted",
            status_code=200,
            actor_id=account["id"],
            actor_role=account["role"],
            target_type="session",
            target_id=str(session_id),
            client_ip=client_ip_for(request),
            detail={"exam_id": session["exam_id"], "score": session["score"]},
        )
    receipt, signature = _build_signed_receipt(db, session)
    return {
        "session_id": session_id,
        "status": session["status"],
        "score": session["score"],
        "total_questions": len(session["questions"]),
        "closed_at": session["closed_at"],
        "receipt": receipt,
        "receipt_signature": signature,
    }


@api.post("/receipts/verify")
def verify_receipt_endpoint(body: VerifyReceiptRequest, _account: Account):
    return {"valid": verify_score_receipt(body.receipt, body.receipt_signature)}


@api.post("/sessions/{session_id}/revoke")
def revoke_session(session_id: UUID, body: RevokeSessionRequest, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="session.revoke_denied")
    enforce_anti_replay(
        request, db, f"revoke_session:{session_id}", actor_id=account["id"], actor_role=account["role"],
    )
    session = one(db, "SELECT * FROM sessions WHERE id = %s FOR UPDATE", (session_id,))
    if session is None:
        not_found()
    scoped_exam(db, account, session["exam_id"])
    instant = now(db)
    expire_if_due(db, session, instant)
    if session["status"] != "active":
        raise APIError(409, "session_closed", "Only an active session can be revoked.")

    finalize(db, session, "revoked", instant, revoke_reason=body.reason)
    db.execute(
        """UPDATE refresh_tokens
           SET revoked_at = COALESCE(revoked_at, %s)
           WHERE account_id = %s AND revoked_at IS NULL""",
        (instant, session["student_id"]),
    )
    db.execute(
        "UPDATE accounts SET token_version = token_version + 1 WHERE id = %s",
        (session["student_id"],),
    )
    record_audit(
        db,
        action="session.revoked",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        target_type="session",
        target_id=str(session_id),
        client_ip=client_ip_for(request),
        detail={
            "student_id": session["student_id"],
            "exam_id": session["exam_id"],
            "reason": body.reason,
        },
    )
    return {
        "session_id": session_id,
        "status": session["status"],
        "score": session["score"],
        "total_questions": len(session["questions"]),
        "closed_at": session["closed_at"],
        "revoke_reason": session["revoke_reason"],
    }


@api.get("/exams/{exam_id}/results")
def results(exam_id: Identifier, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="results.access_denied")
    scoped_exam(db, account, exam_id)
    instant = now(db)
    due_sessions = db.execute(
        """SELECT * FROM sessions
           WHERE exam_id = %s AND status = 'active' AND deadline_at <= %s
           ORDER BY id FOR UPDATE""",
        (exam_id, instant),
    ).fetchall()
    for session in due_sessions:
        expire_if_due(db, session, instant)
    rows = db.execute(
        """SELECT s.id AS session_id, s.student_id, s.attempt_number, s.status, s.score,
                  jsonb_array_length(s.questions) AS total_questions,
                  s.started_at, s.deadline_at, s.closed_at, s.privacy_notice_accepted_at,
                  s.revoke_reason,
                  a.fastest, coalesce(a.changes, 0) AS changes,
                  coalesce(e.backgrounds, 0) AS backgrounds, e.root
           FROM sessions s
           LEFT JOIN (
               SELECT session_id,
                      min(first_elapsed_ms) AS fastest,
                      coalesce(sum(changed_count), 0) AS changes
               FROM answers
               WHERE session_id IN (SELECT id FROM sessions WHERE exam_id = %s)
               GROUP BY session_id
           ) a ON a.session_id = s.id
           LEFT JOIN (
               SELECT session_id,
                      count(*) FILTER (WHERE type = 'background') AS backgrounds,
                      (array_agg(signal ORDER BY received_at, event_id)
                       FILTER (WHERE type = 'root'))[1] AS root
               FROM events
               WHERE session_id IN (SELECT id FROM sessions WHERE exam_id = %s)
               GROUP BY session_id
           ) e ON e.session_id = s.id
           WHERE s.exam_id = %s
           ORDER BY s.started_at DESC, s.id""",
        (exam_id, exam_id, exam_id),
    ).fetchall()
    items = []
    for row in rows:
        warnings = warnings_for(row["fastest"], row["changes"], row["backgrounds"], row["root"])
        items.append({
            "session_id": row["session_id"],
            "student_id": row["student_id"],
            "attempt_number": row["attempt_number"],
            "status": row["status"],
            "score": row["score"],
            "total_questions": row["total_questions"],
            "started_at": row["started_at"],
            "deadline_at": row["deadline_at"],
            "closed_at": row["closed_at"],
            "privacy_notice_accepted_at": row["privacy_notice_accepted_at"],
            "revoke_reason": row["revoke_reason"],
            "anomaly_score": len(warnings),
            "warnings": warnings,
        })
    return {"results": items}


@api.get("/exams/{exam_id}/analytics")
def exam_analytics(exam_id: Identifier, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="analytics.access_denied")
    scoped_exam(db, account, exam_id)
    return compute_exam_analytics(db, exam_id)


@api.get("/audit-logs")
def list_audit_logs(
    request: Request,
    db: DB,
    account: Account,
    limit: Annotated[int, Query(ge=1, le=500)] = 100,
):
    require_role(account, "teacher", db=db, request=request, action="audit.read_denied")
    rows = db.execute(
        "SELECT * FROM audit_logs ORDER BY id DESC LIMIT %s",
        (limit,),
    ).fetchall()
    return {"entries": rows}


@api.get("/audit-logs/verify")
def verify_audit_logs(request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="audit.verify_denied")
    return verify_audit_chain(db)


@api.post("/privacy/retention/run")
def privacy_retention(request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="privacy.retention_denied")
    enforce_anti_replay(
        request, db, f"retention:{account['id']}", actor_id=account["id"], actor_role=account["role"],
    )
    summary = run_retention(db)
    record_audit(
        db,
        action="privacy.retention_run",
        status_code=200,
        actor_id=account["id"],
        actor_role=account["role"],
        client_ip=client_ip_for(request),
        detail=summary,
    )
    return summary


@api.delete("/privacy/students/{student_id}")
def privacy_erase_student(student_id: Identifier, request: Request, db: DB, account: Account):
    require_role(account, "teacher", db=db, request=request, action="privacy.erase_denied")
    enforce_anti_replay(
        request, db, f"erase:{student_id}", actor_id=account["id"], actor_role=account["role"],
    )
    erased = erase_student_data(
        db,
        student_id,
        actor_id=account["id"],
        actor_role=account["role"],
        client_ip=client_ip_for(request),
    )
    if erased is None:
        not_found()
    return erased


app.include_router(api)
