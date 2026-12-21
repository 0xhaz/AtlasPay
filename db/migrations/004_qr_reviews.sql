-- Immutable reviewed snapshots; nonce use and supersession are separate mutable state.
CREATE TABLE qr_reviews (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL,
  intent_ref text, snapshot jsonb NOT NULL, created_at timestamptz NOT NULL,
  superseded boolean NOT NULL DEFAULT false, approval_ref text,
  PRIMARY KEY(session_id,generation,id),
  FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE,
  FOREIGN KEY(session_id,generation,intent_ref) REFERENCES payment_intents DEFERRABLE INITIALLY DEFERRED,
  FOREIGN KEY(session_id,generation,approval_ref) REFERENCES simulation_approvals DEFERRABLE INITIALLY DEFERRED
);
CREATE FUNCTION guard_review_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.snapshot IS DISTINCT FROM OLD.snapshot OR NEW.intent_ref IS DISTINCT FROM OLD.intent_ref OR
     NEW.id IS DISTINCT FROM OLD.id OR NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.generation IS DISTINCT FROM OLD.generation OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
    RAISE EXCEPTION 'immutable review snapshot';
  END IF;
  IF OLD.approval_ref IS NOT NULL AND NEW.approval_ref IS DISTINCT FROM OLD.approval_ref THEN RAISE EXCEPTION 'approval already bound'; END IF;
  IF OLD.superseded AND NOT NEW.superseded THEN RAISE EXCEPTION 'review superseded'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_qr_review BEFORE UPDATE ON qr_reviews FOR EACH ROW EXECUTE FUNCTION guard_review_snapshot();
CREATE INDEX latest_qr_review ON qr_reviews(session_id,generation,created_at DESC);
