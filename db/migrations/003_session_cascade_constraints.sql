-- A synthetic session owns an interconnected graph. Its cascade must finish before
-- NO ACTION references are checked; normal commits still reject dangling scope refs.
DO $$
DECLARE constraint_row record;
BEGIN
  FOR constraint_row IN
    SELECT conrelid::regclass AS relation, conname
    FROM pg_constraint
    WHERE contype='f' AND confdeltype='a' AND connamespace='public'::regnamespace
      AND conrelid IN (
        'ledger_accounts'::regclass,'journal_entries'::regclass,'journal_postings'::regclass,
        'reservations'::regclass,'route_quotes'::regclass,'payment_attempts'::regclass
      )
  LOOP
    EXECUTE format('ALTER TABLE %s ALTER CONSTRAINT %I DEFERRABLE INITIALLY DEFERRED',constraint_row.relation,constraint_row.conname);
  END LOOP;
END $$;
