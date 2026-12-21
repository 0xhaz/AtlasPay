ALTER TABLE scenario_runs ADD COLUMN is_definition boolean NOT NULL DEFAULT true;
CREATE TABLE simulation_runs (
  session_id uuid NOT NULL,generation integer NOT NULL,id text NOT NULL,review_ref text NOT NULL,approval_ref text,
  payload jsonb NOT NULL,ordinal bigint GENERATED ALWAYS AS IDENTITY,
  PRIMARY KEY(session_id,generation,id),UNIQUE(session_id,generation,review_ref),UNIQUE(session_id,generation,approval_ref),
  FOREIGN KEY(session_id,generation,id) REFERENCES scenario_runs ON DELETE CASCADE,
  FOREIGN KEY(session_id,generation,review_ref) REFERENCES qr_reviews DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(session_id,generation,approval_ref) REFERENCES simulation_approvals DEFERRABLE INITIALLY DEFERRED
);
CREATE TABLE simulation_obligations (
  session_id uuid NOT NULL,generation integer NOT NULL,qr_digest text NOT NULL,run_ref text NOT NULL,
  PRIMARY KEY(session_id,generation,qr_digest),
  FOREIGN KEY(session_id,generation,run_ref) REFERENCES simulation_runs ON DELETE CASCADE
);
CREATE TABLE simulation_timeline (
  session_id uuid NOT NULL,generation integer NOT NULL,id text NOT NULL,run_ref text NOT NULL,sequence integer NOT NULL CHECK(sequence>0),payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id),UNIQUE(session_id,generation,run_ref,sequence),
  FOREIGN KEY(session_id,generation,run_ref) REFERENCES simulation_runs ON DELETE CASCADE
);
CREATE TRIGGER immutable_simulation_timeline BEFORE UPDATE OR DELETE ON simulation_timeline FOR EACH ROW EXECUTE FUNCTION guard_review_evidence();
ALTER TABLE outbox_events ADD COLUMN available_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX simulator_ready_events ON outbox_events(available_at) WHERE processed_at IS NULL AND type LIKE 'SIM_%';
ALTER TABLE reservations DROP CONSTRAINT reservations_state_check;
ALTER TABLE reservations ADD CONSTRAINT reservations_state_check CHECK(state IN ('ACTIVE','RELEASED','COMMITTED','RECOVERY'));
-- A run/attempt is linked by the pre-existing scoped foreign keys; only one attempt may use an approval.
