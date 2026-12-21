CREATE TABLE fixture_templates (
  version text PRIMARY KEY,
  snapshot jsonb NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE demo_sessions (
  id uuid PRIMARY KEY,
  token_hash text NOT NULL UNIQUE,
  csrf_token text NOT NULL,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE demo_snapshots (
  session_id uuid PRIMARY KEY REFERENCES demo_sessions(id) ON DELETE CASCADE,
  fixture_version text NOT NULL REFERENCES fixture_templates(version),
  generation integer NOT NULL DEFAULT 1 CHECK (generation > 0),
  snapshot jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX demo_sessions_expiry_idx ON demo_sessions(expires_at);
