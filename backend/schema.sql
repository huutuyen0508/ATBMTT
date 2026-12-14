CREATE TABLE IF NOT EXISTS accounts (
    id text PRIMARY KEY,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('student', 'teacher')),
    token_version integer NOT NULL DEFAULT 1 CHECK (token_version >= 1),
    is_active boolean NOT NULL DEFAULT true
);
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS token_version integer NOT NULL DEFAULT 1;
ALTER TABLE accounts ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;

CREATE TABLE IF NOT EXISTS exams (
    id text PRIMARY KEY,
    title text NOT NULL,
    duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
    max_attempts integer NOT NULL DEFAULT 1 CHECK (max_attempts BETWEEN 1 AND 10),
    status text NOT NULL DEFAULT 'published' CHECK (status IN ('draft', 'published', 'closed')),
    opens_at timestamptz,
    closes_at timestamptz,
    privacy_notice_version text NOT NULL,
    questions jsonb NOT NULL,
    CONSTRAINT exams_schedule_check CHECK (
        closes_at IS NULL OR (opens_at IS NOT NULL AND closes_at >= opens_at + interval '5 minutes')
    )
);
ALTER TABLE exams ADD COLUMN IF NOT EXISTS max_attempts integer NOT NULL DEFAULT 1;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'published';
ALTER TABLE exams ADD COLUMN IF NOT EXISTS opens_at timestamptz;
ALTER TABLE exams ADD COLUMN IF NOT EXISTS closes_at timestamptz;
ALTER TABLE exams DROP CONSTRAINT IF EXISTS exams_status_check;
ALTER TABLE exams ADD CONSTRAINT exams_status_check
    CHECK (status IN ('draft', 'published', 'closed'));
ALTER TABLE exams DROP CONSTRAINT IF EXISTS exams_schedule_check;
ALTER TABLE exams ADD CONSTRAINT exams_schedule_check
    CHECK (closes_at IS NULL OR (opens_at IS NOT NULL AND closes_at >= opens_at + interval '5 minutes'));

CREATE TABLE IF NOT EXISTS exam_access (
    exam_id text REFERENCES exams ON DELETE CASCADE,
    account_id text REFERENCES accounts ON DELETE CASCADE,
    PRIMARY KEY (exam_id, account_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    id uuid PRIMARY KEY,
    exam_id text NOT NULL REFERENCES exams,
    student_id text NOT NULL REFERENCES accounts,
    attempt_number integer NOT NULL DEFAULT 1 CHECK (attempt_number >= 1),
    device_key text NOT NULL,
    privacy_notice_version text NOT NULL,
    privacy_notice_accepted_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    started_at timestamptz NOT NULL,
    deadline_at timestamptz NOT NULL,
    questions jsonb NOT NULL,
    status text NOT NULL CHECK (status IN ('active', 'submitted', 'expired', 'revoked')),
    score integer,
    closed_at timestamptz,
    revoke_reason text,
    CHECK ((status = 'active' AND closed_at IS NULL AND score IS NULL)
        OR (status <> 'active' AND closed_at IS NOT NULL AND score IS NOT NULL))
);
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS attempt_number integer NOT NULL DEFAULT 1;
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS privacy_notice_accepted_at timestamptz NOT NULL DEFAULT clock_timestamp();
ALTER TABLE sessions ADD COLUMN IF NOT EXISTS revoke_reason text;
ALTER TABLE sessions DROP CONSTRAINT IF EXISTS sessions_status_check;
ALTER TABLE sessions ADD CONSTRAINT sessions_status_check
    CHECK (status IN ('active', 'submitted', 'expired', 'revoked'));
WITH ranked AS (
    SELECT id, row_number() OVER (PARTITION BY exam_id, student_id ORDER BY started_at, id) AS rn
    FROM sessions
)
UPDATE sessions s
SET attempt_number = ranked.rn
FROM ranked
WHERE s.id = ranked.id AND s.attempt_number <> ranked.rn;

CREATE UNIQUE INDEX IF NOT EXISTS sessions_active_device
    ON sessions (device_key) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS sessions_active_student_exam
    ON sessions (exam_id, student_id) WHERE status = 'active';
CREATE UNIQUE INDEX IF NOT EXISTS sessions_student_exam_attempt
    ON sessions (exam_id, student_id, attempt_number);
CREATE INDEX IF NOT EXISTS sessions_exam_id_idx
    ON sessions (exam_id);
CREATE INDEX IF NOT EXISTS sessions_student_id_idx
    ON sessions (student_id);
CREATE INDEX IF NOT EXISTS sessions_active_deadline_idx
    ON sessions (exam_id, deadline_at) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS sessions_closed_at_idx
    ON sessions (closed_at) WHERE closed_at IS NOT NULL;

CREATE TABLE IF NOT EXISTS answers (
    session_id uuid REFERENCES sessions ON DELETE CASCADE,
    question_id text,
    choice_id text NOT NULL,
    changed_count integer NOT NULL DEFAULT 0,
    first_elapsed_ms integer,
    PRIMARY KEY (session_id, question_id)
);

CREATE TABLE IF NOT EXISTS answer_receipts (
    session_id uuid REFERENCES sessions ON DELETE CASCADE,
    mutation_id uuid,
    question_id text NOT NULL,
    choice_id text NOT NULL,
    elapsed_ms integer,
    saved_at timestamptz NOT NULL,
    PRIMARY KEY (session_id, mutation_id)
);

CREATE TABLE IF NOT EXISTS events (
    session_id uuid REFERENCES sessions ON DELETE CASCADE,
    event_id uuid,
    type text NOT NULL CHECK (type IN ('background', 'root')),
    signal text,
    received_at timestamptz NOT NULL,
    PRIMARY KEY (session_id, event_id)
);
CREATE INDEX IF NOT EXISTS events_received_at_idx
    ON events (received_at);

CREATE TABLE IF NOT EXISTS refresh_tokens (
    id uuid PRIMARY KEY,
    family_id uuid NOT NULL,
    account_id text NOT NULL REFERENCES accounts ON DELETE CASCADE,
    token_hash text NOT NULL UNIQUE,
    device_key text,
    issued_at timestamptz NOT NULL,
    expires_at timestamptz NOT NULL,
    rotated_at timestamptz,
    revoked_at timestamptz,
    replaced_by uuid REFERENCES refresh_tokens(id)
);
CREATE INDEX IF NOT EXISTS refresh_tokens_family_idx
    ON refresh_tokens (family_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_account_idx
    ON refresh_tokens (account_id);
CREATE INDEX IF NOT EXISTS refresh_tokens_expires_idx
    ON refresh_tokens (expires_at);

CREATE TABLE IF NOT EXISTS revoked_tokens (
    jti uuid PRIMARY KEY,
    expires_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS revoked_tokens_expires_idx
    ON revoked_tokens (expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
    id bigserial PRIMARY KEY,
    client_ip text NOT NULL,
    username text NOT NULL,
    occurred_at timestamptz NOT NULL
);
CREATE INDEX IF NOT EXISTS login_attempts_ip_user_idx
    ON login_attempts (client_ip, username, occurred_at DESC);
CREATE INDEX IF NOT EXISTS login_attempts_ip_idx
    ON login_attempts (client_ip, occurred_at DESC);
CREATE INDEX IF NOT EXISTS login_attempts_user_idx
    ON login_attempts (username, occurred_at DESC);

CREATE TABLE IF NOT EXISTS request_nonces (
    scope text NOT NULL,
    nonce uuid NOT NULL,
    expires_at timestamptz NOT NULL,
    PRIMARY KEY (scope, nonce)
);
CREATE INDEX IF NOT EXISTS request_nonces_expires_idx
    ON request_nonces (expires_at);

CREATE TABLE IF NOT EXISTS audit_logs (
    id bigserial PRIMARY KEY,
    occurred_at timestamptz NOT NULL,
    actor_id text,
    actor_role text,
    action text NOT NULL,
    target_type text,
    target_id text,
    status_code integer NOT NULL,
    client_ip text,
    detail jsonb NOT NULL DEFAULT '{}'::jsonb,
    prev_hash text NOT NULL,
    entry_hash text NOT NULL
);
CREATE INDEX IF NOT EXISTS audit_logs_occurred_idx
    ON audit_logs (occurred_at DESC);
CREATE INDEX IF NOT EXISTS audit_logs_action_idx
    ON audit_logs (action, occurred_at DESC);
