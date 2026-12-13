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
| `POST /auth/login` | Public | `{username,password,device_id?}` → `{access_token,refresh_token,token_type,expires_in,role}`. Access tokens are Ed25519 (`EdDSA`) JWTs with 15-minute TTL (`jti`, `iat`, `nbf`, `exp`, `iss`, `aud`, `ver`, `fam`); refresh tokens expire in 12 hours and rotate on use. Rate limited in PostgreSQL across 3 tiers: 10 failures/60s per `(ip, username)`, 30 failures/60s per `ip`, and 20 failures/300s per `username` (`429 rate_limited`). |
| `POST /auth/refresh` | Public (valid refresh token) | `{refresh_token}` → `{access_token,refresh_token,token_type,expires_in,role}`. Rotates the refresh token atomically. Reusing an already-rotated refresh token triggers **Reuse Detection**: revokes the entire token family, bumps `token_version`, logs a `CRITICAL` audit entry, and returns `401 authentication_required`. |
| `POST /auth/logout` | Authenticated | `{refresh_token?}` → `{ok:true}`. Revokes the current access token `jti` and the refresh token family server-side. Supports `X-Request-Nonce` + `X-Request-Timestamp` anti-replay headers (enforced when `REQUIRE_ANTI_REPLAY=1`). |
| `POST /auth/change-password` | Authenticated | `{current_password,new_password}` → `{ok:true}`. Enforces password strength (10–256 chars with letter + digit), bumps `token_version`, and revokes all prior refresh/access tokens. |
| `GET /exams` | Authenticated | `{exams:[{id,title,duration_seconds,max_attempts,privacy_notice_version}]}`, limited to the caller's exam scope. Safe to retry. |
| `GET /students` | Teacher | `{students:[student_id,...]}` listing assignable student account IDs. Safe to retry. |
| `POST /students` | Teacher | `{id,password}` → `201 {id,role,is_active}`. Creates a student account with an individual strong password. |
| `PATCH /students/{student_id}/status` | Teacher | `{is_active}` → `{id,is_active}`. Locks/unlocks a student account and immediately revokes tokens when locked. |
| `POST /exams` | Teacher | `{id?,title,duration_seconds,max_attempts?,questions:[{text,choices:[...],correct_index}],student_ids?}` → `{id,title,duration_seconds,max_attempts,privacy_notice_version,question_count,assigned_students}`. `max_attempts` defaults to `1` (`1..10`). Creates a new exam, assigns the creator teacher and selected students (or all students when `student_ids` is omitted). Supports optional anti-replay headers. |
| `GET /exams/{exam_id}` | Authenticated, scoped to exam | Exam summary plus `privacy_notice:{version,purpose,data_collected,access,retention,contact}`. Safe to retry. |
| `POST /exams/{exam_id}/sessions` | Assigned student | `{device_id,privacy_notice_version,integrity_token?}` → session. Confirms privacy notice version and records `privacy_notice_accepted_at`. Verifies `integrity_token` when Play Integrity mode is enabled (`mock` or `google`). Enforces dual-locking: (1) same `(student, exam, device)` resumes the active session; (2) same `(student, exam)` on another device returns `409 active_account_session`; (3) same `device` with another active session returns `409 active_device_session`; (4) exceeding `exam.max_attempts` returns `409 attempt_limit_reached`. |
| `GET /sessions/{session_id}` | Student owner | Session. Safe to retry. |
| `PUT /sessions/{session_id}/answers/{question_id}` | Student owner | `{choice_id,mutation_id,elapsed_ms?}` → `{question_id,choice_id,mutation_id,saved_at}`. The question and choice must belong to the session variant. Enforces per-session mutation quota (max 500 distinct receipts; `429 quota_exceeded`). |
| `POST /sessions/{session_id}/events` | Student owner | `{event_id,type,signal?}` → `{event_id,received_at}`. Types are `background` and `root`. A root event includes the signal type. An app return does not create a background event. Enforces per-session event quota (max 100 distinct events; `429 quota_exceeded`). |
| `POST /sessions/{session_id}/submit` | Student owner | Empty body → `{session_id,status,score,total_questions,closed_at,receipt,receipt_signature}`. Repeats return the stored result and Ed25519 signed score receipt, including if the session expired. |
| `POST /receipts/verify` | Authenticated | `{receipt,receipt_signature}` → `{valid}`. Cryptographically verifies an Ed25519 score receipt for non-repudiation. |
| `POST /sessions/{session_id}/revoke` | Assigned teacher | `{reason}` → `{session_id,status,score,total_questions,closed_at,revoke_reason}`. Emergency revocation of an active session; immediately evicts student tokens and logs `session.revoked`. |
| `GET /exams/{exam_id}/results` | Assigned teacher | `{results:[{session_id,student_id,attempt_number,status,score,total_questions,started_at,deadline_at,closed_at,privacy_notice_accepted_at,anomaly_score,warnings}]}`. Warnings contain `{rule,reason,observed,threshold}`. Safe to retry. |
| `GET /exams/{exam_id}/analytics` | Assigned teacher | `{exam_id,session_count,similar_pairs,question_timing_zscores,session_entropy,note}`. M7–M8 statistical signals (answer similarity by question ID, first-answer timing z-scores, choice Shannon entropy). Advisory only; never modifies scores or R01–R04. |
| `GET /audit-logs` | Teacher | Query `?limit=100` → `{entries:[{id,occurred_at,actor_id,actor_role,action,target_type,target_id,status_code,client_ip,detail,prev_hash,entry_hash}]}`. Read-only security audit trail. |
| `GET /audit-logs/verify` | Teacher | `{valid,checked_entries,first_broken_id}`. Verifies the HMAC-SHA256 hash chain across all `audit_logs` rows. |
| `POST /privacy/retention/run` | Teacher | Empty body → `{deleted_events,deleted_sessions,deleted_revoked_tokens,deleted_refresh_tokens,deleted_login_attempts,deleted_nonces}`. Enforces GDPR Art. 5/17 retention windows (14 days for events, 30 days for closed sessions, plus expired auth/rate-limit records). |
| `DELETE /privacy/students/{student_id}` | Teacher | `{student_id,deleted_sessions,revoked_tokens}` (GDPR Art. 17 right to erasure for a student's exam data and active sessions; logs an anonymized erasure receipt in `audit_logs`). Supports optional anti-replay headers. |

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
| 409 | `active_account_session` | Account already has an active session for this exam on another device. |
| 409 | `attempt_limit_reached` | Account has reached `exam.max_attempts` for this exam. |
| 409 | `session_closed` | First delivery of an answer or event for a submitted or expired session. |
| 409 | `id_conflict` | Accepted ID was reused with a different payload. |
| 409 | `replay_detected` | Anti-replay nonce was already used or timestamp fell outside the ±120s window. |
| 409 | `exam_exists` | Exam ID already exists when creating a new exam. |
| 422 | `invalid_request` | Malformed input, unsupported event type, or choice outside the session variant. |
| 429 | `rate_limited` | Too many failed login attempts within the enforcement window. |
| 429 | `quota_exceeded` | Session exceeded the allowed answer mutation or event quota. |

For example, a late first delivery returns HTTP 409:

```json
{"error":{"code":"session_closed","message":"The session is closed."}}
```

For Google Play Integrity standard requests, `requestHash` is the lowercase SHA-256 hex digest of the UTF-8 compact JSON array `[exam_id,device_id,privacy_notice_version]` with no ASCII escaping. The API rejects missing or mismatched hashes.
