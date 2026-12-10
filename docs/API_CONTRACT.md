# MVP API contract

The Android app and the Next.js dashboard server use HTTPS and JSON under `/api/v1`.
Except for login, send `Authorization: Bearer <access_token>`. IDs are
opaque strings. Server timestamps are UTC RFC 3339. The API is authoritative
for exam access, session deadlines, scores, and warnings.

## Repository layout

| Path | Owner and contents |
| --- | --- |
| `backend/` | TV2, FastAPI service, PostgreSQL schema and seed, integration tests |
| `mobile/` | TV1, Flutter Android application |
| `web/` | TV3, Next.js teacher dashboard |
| `dashboard/` | TV3, legacy Streamlit teacher dashboard for demo rollback |
| Repository root | Demo Compose configuration and run instructions |
| `docs/plans/active/mvp-thi-trac-nghiem.md` | Shared decisions and acceptance evidence |

## Endpoints

| Method and path | Access | Request and success response |
| --- | --- | --- |
| `POST /auth/login` | Public | `{username,password}` → `{access_token,token_type,role}`. The token expires. A repeat can issue another token. Rate limited to 10 failed attempts per 60 seconds per client IP and username (`429 rate_limited`). |
| `GET /exams` | Authenticated | `{exams:[{id,title,duration_seconds,privacy_notice_version}]}`, limited to the caller's exam scope. Safe to retry. |
| `GET /students` | Teacher | `{students:[student_id,...]}` listing assignable student account IDs. Safe to retry. |
| `POST /exams` | Teacher | `{id?,title,duration_seconds,questions:[{text,choices:[...],correct_index}],student_ids?}` → `{id,title,duration_seconds,privacy_notice_version,question_count,assigned_students}`. Creates a new exam, assigns the creator teacher and selected students (or all students when `student_ids` is omitted). |
| `GET /exams/{exam_id}` | Authenticated, scoped to exam | Exam summary plus `privacy_notice:{version,purpose,data_collected,access,retention,contact}`. Safe to retry. |
| `POST /exams/{exam_id}/sessions` | Assigned student | `{device_id,privacy_notice_version}` → session. The submitted version confirms that the notice was read. A repeat for the same account, exam, and device resumes the active session and returns its original variant and deadline. An active session that does not match all three returns a device conflict. |
| `GET /sessions/{session_id}` | Student owner | Session. Safe to retry. |
| `PUT /sessions/{session_id}/answers/{question_id}` | Student owner | `{choice_id,mutation_id,elapsed_ms?}` → `{question_id,choice_id,mutation_id,saved_at}`. The question and choice must belong to the session variant. |
| `POST /sessions/{session_id}/events` | Student owner | `{event_id,type,signal?}` → `{event_id,received_at}`. Types are `background` and `root`. A root event includes the signal type. An app return does not create a background event. |
| `POST /sessions/{session_id}/submit` | Student owner | Empty body → `{session_id,status,score,total_questions,closed_at}`. Repeats return the stored result, including if the session expired. |
| `GET /exams/{exam_id}/results` | Assigned teacher | `{results:[{session_id,student_id,status,score,total_questions,started_at,deadline_at,closed_at,anomaly_score,warnings}]}`. Warnings contain `{rule,reason,observed,threshold}`. Safe to retry. |

A session contains `id`, `exam_id`, `status`, `started_at`,
`deadline_at`, `server_time`, `questions`, and `answers`. Each question
has `{id,text,choices:[{id,text}]}`, and `answers` maps question IDs to saved
choice IDs. Statuses are `active`, `submitted`, and `expired`. The teacher
results API returns null `score` and `closed_at` while an attempt is active.
Student payloads never contain the correct choice ID. The app uses server time
and deadline to display the countdown.

For example, an answer write sends:

```json
{"choice_id":"choice-7","mutation_id":"11a2d9ea-445b-4cae-93ef-f4f47d7a1058","elapsed_ms":1900}
```

A successful write returns:

```json
{"question_id":"question-2","choice_id":"choice-7","mutation_id":"11a2d9ea-445b-4cae-93ef-f4f47d7a1058","saved_at":"2026-12-06T08:00:15Z"}
```

## Cutoff and retries

- Serialize session changes in PostgreSQL. After acquiring the session lock,
  evaluate current server time. A new answer or event can be accepted only
  while the session is active and server time is strictly before its deadline.
  At the deadline, the next operation observing expiry finalizes the session
  from stored answers and records the deadline as its close time. Teacher
  results and device-slot acquisition also observe expiry. A submitted or
  expired session releases its active device slot.
- Keep the latest pending answer choice per question during a connection loss.
  The countdown continues and the app marks those choices unsynced. Retry the
  latest choices before sending submit if reconnection occurs in time. Keep the
  ID stable when retrying the same write and assign a fresh ID to a newer
  choice. An older response must not clear or replace a newer local choice.
  After expiry, show the stored result and indicate that pending choices did
  not sync.
- Scope mutation and event IDs to a session. A matching retry of a previously
  accepted write returns its original receipt without changing state, even
  after finalization. Reusing an ID with a different payload returns a
  conflict. A new event after submit or expiry is rejected. Authorize the
  caller before checking IDs.
- Score one point for each correct stored answer and zero for other questions.
  Save the score once. Derive warnings from distinct accepted data. R01 flags
  a first accepted choice with a reported elapsed time below 2,000 ms. R02
  flags more than five actual saved changes and excludes first choices and
  retries. R03 flags at least two background events. R04 flags a root signal
  once per session and displays the signal type. Each triggered rule
  contributes one anomaly point, up to four. Warnings do not change scores.

## Errors

Return `{error:{code,message}}`. Clients use the code for control flow and may
display the message.

| HTTP | Code | Meaning |
| --- | --- | --- |
| 401 | `authentication_required` / `invalid_credentials` | Missing, invalid, or expired token, or failed login. |
| 403 | `forbidden` / `privacy_notice_required` | Role disallows operation, or current privacy notice version was not confirmed. |
| 404 | `not_found` | Object is absent or outside caller's scope. |
| 409 | `active_device_session` | Device already has an incompatible active session. |
| 409 | `session_closed` | First delivery of an answer or event for a submitted or expired session. |
| 409 | `id_conflict` | Accepted ID was reused with a different payload. |
| 409 | `exam_exists` | Exam ID already exists when creating a new exam. |
| 422 | `invalid_request` | Malformed input, unsupported event type, or choice outside the session variant. |
| 429 | `rate_limited` | Too many failed login attempts for this client IP and username within 60 seconds. |

For example, a late first delivery returns HTTP 409:

```json
{"error":{"code":"session_closed","message":"The session is closed."}}
```
