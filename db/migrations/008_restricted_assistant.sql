ALTER TABLE agent_runs ADD COLUMN request_key text;
ALTER TABLE agent_runs ADD COLUMN request_digest text;
ALTER TABLE agent_runs ADD COLUMN status text NOT NULL DEFAULT 'LEGACY';
ALTER TABLE agent_runs ADD COLUMN created_at timestamptz NOT NULL DEFAULT clock_timestamp();
CREATE UNIQUE INDEX one_agent_request ON agent_runs(session_id,generation,request_key) WHERE request_key IS NOT NULL;
CREATE INDEX recent_agent_runs ON agent_runs(session_id,generation,created_at DESC);
CREATE TABLE agent_tool_calls (
  session_id uuid NOT NULL,generation integer NOT NULL,run_ref text NOT NULL,ordinal integer NOT NULL CHECK(ordinal BETWEEN 1 AND 8),
  name text NOT NULL,argument_digest text NOT NULL,fact_refs jsonb NOT NULL,outcome text NOT NULL CHECK(outcome IN ('ALLOWED','DENIED')),occurred_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY(session_id,generation,run_ref,ordinal),FOREIGN KEY(session_id,generation,run_ref) REFERENCES agent_runs ON DELETE CASCADE
);
CREATE TABLE agent_daily_usage(day date NOT NULL,bucket text NOT NULL,runs integer NOT NULL CHECK(runs>=0),PRIMARY KEY(day,bucket));
CREATE TABLE travel_preferences (
  session_id uuid NOT NULL,generation integer NOT NULL,version integer NOT NULL DEFAULT 1 CHECK(version>0),payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation),FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE preference_proposals (
  session_id uuid NOT NULL,generation integer NOT NULL,id text NOT NULL,run_ref text NOT NULL,payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id),UNIQUE(session_id,generation,run_ref),FOREIGN KEY(session_id,generation,run_ref) REFERENCES agent_runs ON DELETE CASCADE
);
CREATE TRIGGER immutable_agent_tool_audit BEFORE UPDATE OR DELETE ON agent_tool_calls FOR EACH ROW EXECUTE FUNCTION guard_review_evidence();
