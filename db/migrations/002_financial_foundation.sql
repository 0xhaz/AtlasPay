-- Simulation accounting only. Scope every reference to owner + reset generation.
CREATE TABLE financial_fixture_templates (
  version text PRIMARY KEY REFERENCES fixture_templates(version),
  manifest jsonb NOT NULL
);

CREATE TABLE financial_generations (
  session_id uuid NOT NULL REFERENCES demo_sessions(id) ON DELETE CASCADE,
  generation integer NOT NULL CHECK (generation > 0),
  fixture_version text NOT NULL REFERENCES financial_fixture_templates(version),
  environment text NOT NULL DEFAULT 'simulation' CHECK (environment = 'simulation'),
  logical_time timestamptz NOT NULL,
  PRIMARY KEY(session_id, generation)
);
CREATE TABLE demo_personas (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL,
  display_name text NOT NULL, residence text NOT NULL CHECK (residence='MY'),
  PRIMARY KEY(session_id,generation,id),
  FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE trips (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, persona_ref text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id),
  FOREIGN KEY(session_id,generation,persona_ref) REFERENCES demo_personas ON DELETE CASCADE
);
CREATE TABLE funding_accounts (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL,
  asset_id text NOT NULL CHECK (asset_id IN ('fixture:usdc','fiat:MYR','fiat:THB')),
  type text NOT NULL CHECK (type IN ('wallet','bank','card','conversion')), name text NOT NULL, masked_ref text NOT NULL,
  PRIMARY KEY(session_id,generation,id), UNIQUE(session_id,generation,id,asset_id),
  FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE ledger_accounts (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, funding_ref text NOT NULL,
  asset_id text NOT NULL, bucket text NOT NULL CHECK (bucket IN ('available','reserved','pending','recovery','clearing')),
  PRIMARY KEY(session_id,generation,id), UNIQUE(session_id,generation,id,asset_id),
  UNIQUE(session_id,generation,funding_ref,bucket),
  FOREIGN KEY(session_id,generation,funding_ref,asset_id) REFERENCES funding_accounts(session_id,generation,id,asset_id) ON DELETE CASCADE
);
CREATE TABLE journal_entries (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, asset_id text NOT NULL,
  operation_ref text NOT NULL, evidence_ref text NOT NULL, occurred_at timestamptz NOT NULL,
  created_xid bigint NOT NULL DEFAULT txid_current(),
  PRIMARY KEY(session_id,generation,id), UNIQUE(session_id,generation,id,asset_id), UNIQUE(session_id,generation,operation_ref),
  FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE journal_postings (
  session_id uuid NOT NULL, generation integer NOT NULL, entry_ref text NOT NULL, ordinal integer NOT NULL CHECK (ordinal>=0),
  account_ref text NOT NULL, asset_id text NOT NULL, units numeric NOT NULL CHECK (units<>0 AND units=trunc(units) AND abs(units)<power(10::numeric,78)),
  PRIMARY KEY(session_id,generation,entry_ref,ordinal),
  FOREIGN KEY(session_id,generation,entry_ref,asset_id) REFERENCES journal_entries(session_id,generation,id,asset_id) ON DELETE CASCADE,
  FOREIGN KEY(session_id,generation,account_ref,asset_id) REFERENCES ledger_accounts(session_id,generation,id,asset_id)
);
CREATE INDEX journal_account_idx ON journal_postings(session_id,generation,account_ref);

CREATE FUNCTION guard_journal_history() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE entry_xid bigint;
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS(SELECT 1 FROM demo_sessions WHERE id=OLD.session_id) THEN RETURN OLD; END IF;
  IF TG_OP <> 'INSERT' THEN RAISE EXCEPTION 'Journal history is immutable; append a reversal' USING ERRCODE='23514'; END IF;
  SELECT created_xid INTO entry_xid FROM journal_entries WHERE session_id=NEW.session_id AND generation=NEW.generation AND id=NEW.entry_ref;
  IF entry_xid IS DISTINCT FROM txid_current() THEN RAISE EXCEPTION 'Cannot append to a committed entry' USING ERRCODE='23514'; END IF;
  PERFORM 1 FROM ledger_accounts WHERE session_id=NEW.session_id AND generation=NEW.generation AND id=NEW.account_ref FOR UPDATE;
  RETURN NEW;
END $$;
CREATE TRIGGER journal_posting_guard BEFORE INSERT OR UPDATE OR DELETE ON journal_postings FOR EACH ROW EXECUTE FUNCTION guard_journal_history();
CREATE TRIGGER journal_entry_guard BEFORE UPDATE OR DELETE ON journal_entries FOR EACH ROW EXECUTE FUNCTION guard_journal_history();

CREATE FUNCTION assert_journal_balanced() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owner_id uuid; gen integer; entry_id text; row_count integer; net numeric;
BEGIN
  owner_id := NEW.session_id; gen := NEW.generation;
  IF TG_TABLE_NAME='journal_entries' THEN entry_id:=NEW.id; ELSE entry_id:=NEW.entry_ref; END IF;
  IF NOT EXISTS(SELECT 1 FROM journal_entries WHERE session_id=owner_id AND generation=gen AND id=entry_id) THEN RETURN NULL; END IF;
  SELECT count(*),coalesce(sum(units),0) INTO row_count,net FROM journal_postings WHERE session_id=owner_id AND generation=gen AND entry_ref=entry_id;
  IF row_count<2 OR net<>0 THEN RAISE EXCEPTION 'Journal entry must balance within its asset' USING ERRCODE='23514'; END IF;
  IF EXISTS(SELECT a.id FROM ledger_accounts a JOIN journal_postings p ON (p.session_id,p.generation,p.account_ref)=(a.session_id,a.generation,a.id) WHERE a.session_id=owner_id AND a.generation=gen AND a.bucket<>'clearing' GROUP BY a.id HAVING sum(p.units)<0) THEN RAISE EXCEPTION 'Owned ledger balance cannot be negative' USING ERRCODE='23514'; END IF;
  RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER journal_entry_balanced AFTER INSERT ON journal_entries DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();
CREATE CONSTRAINT TRIGGER journal_posting_balanced AFTER INSERT ON journal_postings DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION assert_journal_balanced();

CREATE VIEW balances AS
SELECT a.session_id,a.generation,a.funding_ref,a.asset_id,a.bucket,coalesce(sum(p.units),0) AS units
FROM ledger_accounts a LEFT JOIN journal_postings p ON (p.session_id,p.generation,p.account_ref)=(a.session_id,a.generation,a.id)
WHERE a.bucket<>'clearing' GROUP BY a.session_id,a.generation,a.funding_ref,a.asset_id,a.bucket;

CREATE TABLE reservations (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, funding_ref text NOT NULL, asset_id text NOT NULL,
  units numeric NOT NULL CHECK(units>0 AND units=trunc(units) AND units<power(10::numeric,78)),
  state text NOT NULL CHECK(state IN ('ACTIVE','RELEASED','COMMITTED')), version integer NOT NULL DEFAULT 1 CHECK(version>0),
  entry_ref text NOT NULL, PRIMARY KEY(session_id,generation,id),
  FOREIGN KEY(session_id,generation,funding_ref,asset_id) REFERENCES funding_accounts(session_id,generation,id,asset_id),
  FOREIGN KEY(session_id,generation,entry_ref) REFERENCES journal_entries ON DELETE CASCADE
);
CREATE TABLE idempotency_records (
  session_id uuid NOT NULL, generation integer NOT NULL, operation text NOT NULL, key text NOT NULL,
  environment text NOT NULL DEFAULT 'simulation' CHECK(environment='simulation'), request_digest text NOT NULL, response jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,operation,key),
  FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE merchant_assessments (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE payment_intents (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, assessment_ref text NOT NULL,
  version integer NOT NULL DEFAULT 1 CHECK(version>0), state text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation,assessment_ref) REFERENCES merchant_assessments ON DELETE CASCADE
);
CREATE TABLE route_quotes (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, intent_ref text NOT NULL, funding_ref text NOT NULL,
  route_digest text NOT NULL, expires_at timestamptz NOT NULL, snapshot jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation,intent_ref) REFERENCES payment_intents ON DELETE CASCADE,
  FOREIGN KEY(session_id,generation,funding_ref) REFERENCES funding_accounts
);
CREATE TABLE simulation_approvals (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, quote_ref text NOT NULL, nonce text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), UNIQUE(session_id,generation,nonce), FOREIGN KEY(session_id,generation,quote_ref) REFERENCES route_quotes ON DELETE CASCADE
);
CREATE TABLE scenario_runs (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, scenario_id text NOT NULL CHECK(scenario_id IN ('S01','S02','S03','S04','S05','S06')),
  state text NOT NULL DEFAULT 'READY' CHECK(state IN ('READY','RUNNING','FINISHED')), definition jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE payment_attempts (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, intent_ref text NOT NULL, approval_ref text NOT NULL, run_ref text NOT NULL,
  state text NOT NULL CHECK(state IN ('AUTHORIZED','FUNDING_PENDING','READY_TO_SUBMIT','SUBMITTED','PAID','REJECTED','EXPIRED','STATUS_UNKNOWN','RECOVERY_REQUIRED')),
  version integer NOT NULL DEFAULT 1 CHECK(version>0), payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), UNIQUE(session_id,generation,approval_ref),
  FOREIGN KEY(session_id,generation,intent_ref) REFERENCES payment_intents ON DELETE CASCADE,
  FOREIGN KEY(session_id,generation,approval_ref) REFERENCES simulation_approvals,
  FOREIGN KEY(session_id,generation,run_ref) REFERENCES scenario_runs
);
CREATE UNIQUE INDEX one_potentially_payable_attempt ON payment_attempts(session_id,generation,intent_ref) WHERE state NOT IN ('REJECTED','EXPIRED');
CREATE TABLE payment_legs (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, attempt_ref text NOT NULL, state text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation,attempt_ref) REFERENCES payment_attempts ON DELETE CASCADE
);
CREATE TABLE recovery_cases (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, attempt_ref text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation,attempt_ref) REFERENCES payment_attempts ON DELETE CASCADE
);
CREATE TABLE policy_decisions (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, origin text NOT NULL CHECK(origin IN ('simulation','t3_live')), payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE agent_runs (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, payload jsonb NOT NULL,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE inbox_events (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, type text NOT NULL, payload jsonb NOT NULL,
  occurred_at timestamptz NOT NULL, received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE TABLE outbox_events (
  session_id uuid NOT NULL, generation integer NOT NULL, id text NOT NULL, type text NOT NULL, payload jsonb NOT NULL,
  destination text NOT NULL DEFAULT 'atlaspay_simulator' CHECK(destination='atlaspay_simulator'),
  occurred_at timestamptz NOT NULL, processed_at timestamptz,
  PRIMARY KEY(session_id,generation,id), FOREIGN KEY(session_id,generation) REFERENCES financial_generations ON DELETE CASCADE
);
CREATE INDEX pending_outbox_idx ON outbox_events(session_id,generation,occurred_at) WHERE processed_at IS NULL;
