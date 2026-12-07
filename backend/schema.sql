CREATE TABLE IF NOT EXISTS accounts (
    id text PRIMARY KEY,
    password_hash text NOT NULL,
    role text NOT NULL CHECK (role IN ('student', 'teacher'))
);

CREATE TABLE IF NOT EXISTS exams (
    id text PRIMARY KEY,
    title text NOT NULL,
    duration_seconds integer NOT NULL CHECK (duration_seconds > 0),
    privacy_notice_version text NOT NULL,
    questions jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS exam_access (
    exam_id text REFERENCES exams,
    account_id text REFERENCES accounts,
    PRIMARY KEY (exam_id, account_id)
);

CREATE TABLE IF NOT EXISTS sessions (
    id uuid PRIMARY KEY,
    exam_id text NOT NULL REFERENCES exams,
    student_id text NOT NULL REFERENCES accounts,
    device_key text NOT NULL,
    privacy_notice_version text NOT NULL,
    started_at timestamptz NOT NULL,
    deadline_at timestamptz NOT NULL,
    questions jsonb NOT NULL,
    status text NOT NULL CHECK (status IN ('active', 'submitted', 'expired')),
    score integer,
    closed_at timestamptz,
    CHECK ((status = 'active' AND closed_at IS NULL AND score IS NULL)
        OR (status <> 'active' AND closed_at IS NOT NULL AND score IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS sessions_active_device
    ON sessions (device_key) WHERE status = 'active';
CREATE INDEX IF NOT EXISTS sessions_exam_id_idx
    ON sessions (exam_id);
CREATE INDEX IF NOT EXISTS sessions_student_id_idx
    ON sessions (student_id);
CREATE INDEX IF NOT EXISTS sessions_active_deadline_idx
    ON sessions (exam_id, deadline_at) WHERE status = 'active';

CREATE TABLE IF NOT EXISTS answers (
    session_id uuid REFERENCES sessions,
    question_id text,
    choice_id text NOT NULL,
    changed_count integer NOT NULL DEFAULT 0,
    first_elapsed_ms integer,
    PRIMARY KEY (session_id, question_id)
);

CREATE TABLE IF NOT EXISTS answer_receipts (
    session_id uuid REFERENCES sessions,
    mutation_id uuid,
    question_id text NOT NULL,
    choice_id text NOT NULL,
    elapsed_ms integer,
    saved_at timestamptz NOT NULL,
    PRIMARY KEY (session_id, mutation_id)
);

CREATE TABLE IF NOT EXISTS events (
    session_id uuid REFERENCES sessions,
    event_id uuid,
    type text NOT NULL CHECK (type IN ('background', 'root')),
    signal text,
    received_at timestamptz NOT NULL,
    PRIMARY KEY (session_id, event_id)
);
