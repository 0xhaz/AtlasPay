-- Retain quotes and assessments used by reviews; session erasure still cascades.
CREATE FUNCTION guard_review_evidence() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND NOT EXISTS (SELECT 1 FROM demo_sessions WHERE id=OLD.session_id) THEN RETURN OLD; END IF;
  RAISE EXCEPTION 'immutable review evidence';
END $$;
CREATE TRIGGER immutable_route_quotes BEFORE UPDATE OR DELETE ON route_quotes FOR EACH ROW EXECUTE FUNCTION guard_review_evidence();
CREATE TRIGGER immutable_merchant_assessments BEFORE UPDATE OR DELETE ON merchant_assessments FOR EACH ROW EXECUTE FUNCTION guard_review_evidence();
CREATE TRIGGER retain_qr_reviews BEFORE DELETE ON qr_reviews FOR EACH ROW EXECUTE FUNCTION guard_review_evidence();
-- Insertion order removes timestamp ties when restoring the latest review.
ALTER TABLE qr_reviews ADD COLUMN ordinal bigint GENERATED ALWAYS AS IDENTITY;
