ALTER TABLE bookings
  DROP CONSTRAINT bookings_sent_claim_check,
  DROP COLUMN lapsed_at,
  ADD CONSTRAINT bookings_sent_claim_check CHECK ((sent_method IS NULL) = (sent_at IS NULL) AND (sent_at IS NULL) = (sent_cents IS NULL));

ALTER TABLE event_registrations
  DROP CONSTRAINT event_registrations_sent_claim_check,
  DROP COLUMN lapsed_at,
  ADD CONSTRAINT event_registrations_sent_claim_check CHECK ((sent_method IS NULL) = (sent_at IS NULL) AND (sent_at IS NULL) = (sent_cents IS NULL));
