CREATE TABLE private_check_runs (
 session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL,
 request_key text NOT NULL, request_digest text NOT NULL, status text NOT NULL,
 payload jsonb NOT NULL, created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
 PRIMARY KEY(session_id,generation,id), UNIQUE(session_id,generation,request_key),
 FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE INDEX private_check_recent ON private_check_runs(session_id,generation,created_at DESC);
CREATE TABLE private_check_usage (
 bucket text PRIMARY KEY, day date NOT NULL, calls integer NOT NULL CHECK(calls>=0),
 last_started_at timestamptz NOT NULL
);
