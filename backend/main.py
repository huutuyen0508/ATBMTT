import os
import secrets
from datetime import timedelta
from typing import Annotated, Literal
from uuid import UUID, uuid4

import jwt
import psycopg
from fastapi import APIRouter, Depends, FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.rows import dict_row
from psycopg.types.json import Jsonb
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from .auth import decode_token, device_key, make_token, verify_password
from .rules import warnings_for

app = FastAPI(title="ATBMTT")
api = APIRouter(prefix="/api/v1")
bearer = HTTPBearer(auto_error=False)


class APIError(Exception):
    def __init__(self, status, code, message):
        self.status = status
        self.code = code
        self.message = message


def error_response(status, code, message):
    headers = {"WWW-Authenticate": "Bearer"} if status == 401 else None
    return JSONResponse({"error": {"code": code, "message": message}}, status_code=status, headers=headers)


@app.exception_handler(APIError)
def api_error(_request: Request, error: APIError):
    return error_response(error.status, error.code, error.message)


@app.exception_handler(RequestValidationError)
def validation_error(_request: Request, _error: RequestValidationError):
    return error_response(422, "invalid_request", "Request fields are invalid.")


def database():
    with psycopg.connect(os.environ["DATABASE_URL"], row_factory=dict_row) as conn:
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


NOTICE = {
    "purpose": "Run and grade the demo exam, and help teachers review unusual activity.",
    "data_collected": "Demo account, answers, pseudonymous device ID, background transitions and root indicators.",
    "access": "Students can access their own sessions. Assigned teachers can review results and warnings.",
    "retention": "This deployment uses synthetic demo data. Demo records are reset by the project team.",
    "contact": "Contact your course instructor or the project team.",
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


@api.post("/auth/login")
def login(body: Login, db: DB):
    account = one(db, "SELECT id, role, password_hash FROM accounts WHERE id = %s", (body.username,))
    # Run the same password verification work for a missing user.
    encoded = account["password_hash"] if account else "00" * 16 + ":" + "00" * 64
    if not verify_password(body.password, encoded) or account is None:
        raise APIError(401, "invalid_credentials", "Invalid username or password.")
    return {"access_token": make_token(account["id"], account["role"]), "token_type": "bearer", "role": account["role"]}


@api.get("/exams")
def list_exams(db: DB, account: Account):
    return {"exams": db.execute(EXAM_SCOPE + " ORDER BY e.id", (account["id"],)).fetchall()}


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


def result_view(db, session):
    choices = one(
        db, """SELECT min(first_elapsed_ms) AS fastest, coalesce(sum(changed_count), 0) AS changes
               FROM answers WHERE session_id = %s""", (session["id"],),
    )
    events = one(
        db, """SELECT count(*) FILTER (WHERE type = 'background') AS backgrounds,
                      (array_agg(signal ORDER BY received_at, event_id) FILTER (WHERE type = 'root'))[1] AS root
               FROM events WHERE session_id = %s""", (session["id"],),
    )
    warnings = warnings_for(choices["fastest"], choices["changes"], events["backgrounds"], events["root"])
    public_fields = ("student_id", "status", "score", "started_at", "deadline_at", "closed_at")
    return {
        **{key: session[key] for key in public_fields}, "session_id": session["id"],
        "total_questions": len(session["questions"]), "anomaly_score": len(warnings), "warnings": warnings,
    }


@api.get("/exams/{exam_id}/results")
def results(exam_id: Identifier, db: DB, account: Account):
    require_role(account, "teacher")
    scoped_exam(db, account, exam_id)
    sessions = db.execute("SELECT * FROM sessions WHERE exam_id = %s ORDER BY id FOR UPDATE", (exam_id,)).fetchall()
    instant = now(db)
    for session in sessions:
        expire_if_due(db, session, instant)
    return {"results": [result_view(db, session) for session in sessions]}


app.include_router(api)
