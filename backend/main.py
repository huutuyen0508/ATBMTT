import os
import secrets
import threading
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

import jwt
import psycopg
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.errors import UniqueViolation
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from psycopg_pool import ConnectionPool
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .auth import (
    LoginRateLimiter,
    decode_token,
    device_key,
    make_token,
    verify_password,
)
from .rules import warnings_for

_pools: dict[str, ConnectionPool] = {}
_pools_lock = threading.Lock()
login_limiter = LoginRateLimiter(max_failures=10, window_seconds=60)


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


app = FastAPI(title="ATBMTT", lifespan=lifespan)
api = APIRouter(prefix="/api/v1")
bearer = HTTPBearer(auto_error=False)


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
    with get_pool(os.environ["DATABASE_URL"]).connection() as conn:
        conn.execute("SET TIME ZONE 'UTC'")
        try:
            yield conn
        except APIError:
            # An expected domain rejection may follow a valid expiry transition.
            conn.commit()
            raise


DB = Annotated[psycopg.Connection, Depends(database, scope="function")]
Identifier = Annotated[str, StringConstraints(min_length=1, max_length=128)]


class RequestBody(BaseModel):
    model_config = ConfigDict(extra="forbid")


class Login(RequestBody):
    username: Identifier
    password: Annotated[str, StringConstraints(min_length=1, max_length=256)]


class OpenSession(RequestBody):
    device_id: Identifier
    privacy_notice_version: Identifier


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
    questions: list[ExamQuestionInput] = Field(min_length=1, max_length=100)
    student_ids: list[Identifier] | None = None


NOTICE = {
    "purpose": "Tổ chức, chấm điểm bài thi trắc nghiệm demo và hỗ trợ giảng viên rà soát dấu hiệu bất thường.",
    "data_collected": "Tài khoản demo, đáp án đã chọn, mã thiết bị giả danh, lượt chuyển ứng dụng xuống nền và tín hiệu root cơ bản.",
    "access": "Thí sinh chỉ truy cập phiên thi của mình. Giảng viên được phân quyền xem điểm và cảnh báo của đề thi.",
    "retention": "Bản demo sử dụng dữ liệu giả lập. Dữ liệu thử nghiệm do nhóm đồ án quản lý và đặt lại sau nghiệm thu.",
    "contact": "Liên hệ giảng viên phụ trách môn học hoặc nhóm phát triển đồ án.",
}


def one(db, sql, params=()):
    return db.execute(sql, params).fetchone()


def now(db):
    return one(db, "SELECT clock_timestamp() AS value")["value"]


def not_found():
    raise APIError(404, "not_found", "Object was not found.")


def require_role(account, role):
    if account["role"] != role:
        raise APIError(403, "forbidden", "This operation is unavailable to your role.")


def authenticated(
    db: DB, credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)],
):
    if credentials is not None:
        try:
            claims = decode_token(credentials.credentials)
        except jwt.InvalidTokenError:
            pass
        else:
            account = one(db, "SELECT id, role FROM accounts WHERE id = %s", (claims["sub"],))
            if account and account["role"] == claims["role"]:
                return account
    raise APIError(401, "authentication_required", "A valid bearer token is required.")


Account = Annotated[dict, Depends(authenticated)]
EXAM_SCOPE = """
    SELECT e.id, e.title, e.duration_seconds, e.privacy_notice_version
    FROM exams e JOIN exam_access a ON a.exam_id = e.id WHERE a.account_id = %s
"""


@app.get("/health")
def health(db: DB):
    if one(db, "SELECT to_regclass('public.exams') AS schema")["schema"] is None:
        raise APIError(503, "database_unavailable", "Demo database has not been initialized.")
    return {"status": "ok"}


def client_ip_for(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    if forwarded:
        hop = forwarded.split(",")[-1].strip()
        if hop:
            return hop
    return request.client.host if request.client else "unknown"


@api.post("/auth/login")
def login(body: Login, request: Request, db: DB):
    ip = client_ip_for(request)
    retry = login_limiter.retry_after(ip, body.username)
    if retry is not None:
        raise APIError(
            429,
            "rate_limited",
            f"Too many failed login attempts. Try again in {retry} seconds.",
            headers={"Retry-After": str(retry)},
        )
    account = one(db, "SELECT id, role, password_hash FROM accounts WHERE id = %s", (body.username,))
    # Run the same password verification work for a missing user.
    encoded = account["password_hash"] if account else "00" * 16 + ":" + "00" * 64
    if not verify_password(body.password, encoded) or account is None:
        login_limiter.record_failure(ip, body.username)
        raise APIError(401, "invalid_credentials", "Invalid username or password.")
    login_limiter.reset(ip, body.username)
    return {"access_token": make_token(account["id"], account["role"]), "token_type": "bearer", "role": account["role"]}


@api.get("/students")
def list_students(db: DB, account: Account):
    require_role(account, "teacher")
    rows = db.execute("SELECT id FROM accounts WHERE role = 'student' ORDER BY id").fetchall()
    return {"students": [row["id"] for row in rows]}


@api.get("/exams")
def list_exams(db: DB, account: Account):
    return {"exams": db.execute(EXAM_SCOPE + " ORDER BY e.id", (account["id"],)).fetchall()}


@api.post("/exams", status_code=201)
def create_exam(body: CreateExam, db: DB, account: Account):
    require_role(account, "teacher")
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

    exam_id = body.id or f"exam-{uuid4().hex[:8]}"
    try:
        db.execute(
            """INSERT INTO exams (id, title, duration_seconds, privacy_notice_version, questions)
               VALUES (%s, %s, %s, 'v1', %s)""",
            (exam_id, body.title, body.duration_seconds, Jsonb(stored_questions)),
        )
    except UniqueViolation as error:
        raise APIError(409, "exam_exists", f"Exam '{exam_id}' already exists.") from error

    for account_id in [account["id"], *assigned_students]:
        db.execute(
            """INSERT INTO exam_access (exam_id, account_id) VALUES (%s, %s)
               ON CONFLICT DO NOTHING""",
            (exam_id, account_id),
        )
    return {
        "id": exam_id,
        "title": body.title,
        "duration_seconds": body.duration_seconds,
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
    return {**exam, "privacy_notice": {"version": exam["privacy_notice_version"], **NOTICE}}


def saved_answers(db, session):
    rows = db.execute("SELECT * FROM answers WHERE session_id = %s", (session["id"],)).fetchall()
    return {row["question_id"]: row["choice_id"] for row in rows}


def finalize(db, session, status, closed_at):
    selected = saved_answers(db, session)
    score = sum(selected.get(question["id"]) == question["correct_choice_id"] for question in session["questions"])
    db.execute(
        "UPDATE sessions SET status = %s, score = %s, closed_at = %s WHERE id = %s",
        (status, score, closed_at, session["id"]),
    )
    session.update(status=status, score=score, closed_at=closed_at)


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
def open_session(exam_id: Identifier, body: OpenSession, db: DB, account: Account):
    require_role(account, "student")
    exam = scoped_exam(db, account, exam_id)
    if body.privacy_notice_version != exam["privacy_notice_version"]:
        raise APIError(403, "privacy_notice_required", "Confirm the current privacy notice first.")
    key = device_key(body.device_id)
    db.execute("SELECT pg_advisory_xact_lock(hashtextextended(%s, 0))", (key,))
    existing = one(
        db, "SELECT * FROM sessions WHERE device_key = %s AND status = 'active' FOR UPDATE", (key,),
    )
    if existing:
        instant = now(db)
        expire_if_due(db, existing, instant)
        if existing["status"] == "active":
            if (existing["student_id"], existing["exam_id"]) != (account["id"], exam_id):
                raise APIError(409, "active_device_session", "This device has another active exam session.")
            return session_view(db, existing, instant)

    questions = one(db, "SELECT questions FROM exams WHERE id = %s", (exam_id,))["questions"]
    randomizer = secrets.SystemRandom()
    randomizer.shuffle(questions)
    for question in questions:
        randomizer.shuffle(question["choices"])
    started_at = now(db)
    deadline_at = started_at + timedelta(seconds=exam["duration_seconds"])
    session = one(
        db, """INSERT INTO sessions
               (id, exam_id, student_id, device_key, privacy_notice_version, started_at, deadline_at, questions, status)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'active') RETURNING *""",
        (uuid4(), exam_id, account["id"], key, body.privacy_notice_version, started_at, deadline_at, Jsonb(questions)),
    )
    return session_view(db, session, started_at)


def owned_session(db, account, session_id):
    require_role(account, "student")
    session = one(
        db, "SELECT * FROM sessions WHERE id = %s AND student_id = %s FOR UPDATE",
        (session_id, account["id"]),
    )
    if session is None:
        not_found()
    instant = now(db)
    expire_if_due(db, session, instant)
    return session, instant


@api.get("/sessions/{session_id}")
def get_session(session_id: UUID, db: DB, account: Account):
    return session_view(db, *owned_session(db, account, session_id))


def prior_receipt(receipt, payload, fields):
    if any(receipt[field] != payload[field] for field in payload):
        raise APIError(409, "id_conflict", "This ID was already used for another payload.")
    return {field: receipt[field] for field in fields}


def require_active(session):
    if session["status"] != "active":
        raise APIError(409, "session_closed", "The session is closed.")


@api.put("/sessions/{session_id}/answers/{question_id}")
def save_answer(session_id: UUID, question_id: Identifier, body: SaveAnswer, db: DB, account: Account):
    session, instant = owned_session(db, account, session_id)
    receipt = one(
        db, "SELECT * FROM answer_receipts WHERE session_id = %s AND mutation_id = %s",
        (session_id, body.mutation_id),
    )
    fields = ("question_id", "choice_id", "mutation_id", "saved_at")
    if receipt:
        return prior_receipt(receipt, {"question_id": question_id, **body.model_dump()}, fields)

    require_active(session)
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
def record_event(session_id: UUID, body: SubmitEvent, db: DB, account: Account):
    session, instant = owned_session(db, account, session_id)
    receipt = one(
        db, "SELECT * FROM events WHERE session_id = %s AND event_id = %s", (session_id, body.event_id),
    )
    fields = ("event_id", "received_at")
    if receipt:
        return prior_receipt(receipt, body.model_dump(), fields)

    require_active(session)
    if (body.type == "root") != (body.signal is not None):
        raise APIError(422, "invalid_request", "Provide a signal only for a root event.")
    receipt = one(
        db, """INSERT INTO events (session_id, event_id, type, signal, received_at)
               VALUES (%s, %s, %s, %s, %s) RETURNING *""",
        (session_id, body.event_id, body.type, body.signal, instant),
    )
    return {field: receipt[field] for field in fields}


@api.post("/sessions/{session_id}/submit")
def submit(session_id: UUID, db: DB, account: Account):
    session, instant = owned_session(db, account, session_id)
    if session["status"] == "active":
        finalize(db, session, "submitted", instant)
    return {
        "session_id": session_id, "status": session["status"], "score": session["score"],
        "total_questions": len(session["questions"]), "closed_at": session["closed_at"],
    }


@api.get("/exams/{exam_id}/results")
def results(exam_id: Identifier, db: DB, account: Account):
    require_role(account, "teacher")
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
        """SELECT s.id AS session_id, s.student_id, s.status, s.score,
                  jsonb_array_length(s.questions) AS total_questions,
                  s.started_at, s.deadline_at, s.closed_at,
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
            "status": row["status"],
            "score": row["score"],
            "total_questions": row["total_questions"],
            "started_at": row["started_at"],
            "deadline_at": row["deadline_at"],
            "closed_at": row["closed_at"],
            "anomaly_score": len(warnings),
            "warnings": warnings,
        })
    return {"results": items}


app.include_router(api)
