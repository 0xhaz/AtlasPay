CREATE UNIQUE INDEX one_recovery_case_per_attempt ON recovery_cases(session_id,generation,attempt_ref);
CREATE UNIQUE INDEX one_attempt_per_scenario_run ON payment_attempts(session_id,generation,run_ref);
CREATE FUNCTION guard_simulator_event() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP='DELETE' THEN
    IF NOT EXISTS(SELECT 1 FROM demo_sessions WHERE id=OLD.session_id) THEN RETURN OLD; END IF;
    RAISE EXCEPTION 'immutable simulator event';
  END IF;
  IF NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.generation IS DISTINCT FROM OLD.generation OR NEW.id IS DISTINCT FROM OLD.id OR NEW.type IS DISTINCT FROM OLD.type OR NEW.payload IS DISTINCT FROM OLD.payload OR NEW.destination IS DISTINCT FROM OLD.destination OR NEW.occurred_at IS DISTINCT FROM OLD.occurred_at OR NEW.available_at IS DISTINCT FROM OLD.available_at THEN RAISE EXCEPTION 'immutable simulator event'; END IF;
  IF OLD.processed_at IS NOT NULL AND NEW.processed_at IS DISTINCT FROM OLD.processed_at THEN RAISE EXCEPTION 'simulator event already acknowledged'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_simulator_event BEFORE UPDATE OR DELETE ON outbox_events FOR EACH ROW WHEN (OLD.type LIKE 'SIM_%') EXECUTE FUNCTION guard_simulator_event();
CREATE FUNCTION guard_simulation_approval() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.session_id IS DISTINCT FROM OLD.session_id OR NEW.generation IS DISTINCT FROM OLD.generation OR NEW.id IS DISTINCT FROM OLD.id OR NEW.quote_ref IS DISTINCT FROM OLD.quote_ref OR NEW.nonce IS DISTINCT FROM OLD.nonce OR (NEW.payload - 'consumedAt') IS DISTINCT FROM (OLD.payload - 'consumedAt') THEN RAISE EXCEPTION 'immutable approval binding'; END IF;
  IF OLD.payload->>'consumedAt' IS NOT NULL AND NEW.payload IS DISTINCT FROM OLD.payload THEN RAISE EXCEPTION 'approval already consumed'; END IF;
  IF NEW.payload->>'consumedAt' IS NULL AND NEW.payload IS DISTINCT FROM OLD.payload THEN RAISE EXCEPTION 'invalid approval consumption'; END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER immutable_approval_binding BEFORE UPDATE ON simulation_approvals FOR EACH ROW EXECUTE FUNCTION guard_simulation_approval();
