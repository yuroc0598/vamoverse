ALTER TABLE bookings
  ADD COLUMN sent_method text CHECK (sent_method IN ('venmo','zelle')),
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN sent_cents int CHECK (sent_cents >= 0),
  ADD COLUMN lapsed_at timestamptz,
  ADD COLUMN not_received_at timestamptz,
  ADD CONSTRAINT bookings_sent_claim_check CHECK ((sent_method IS NULL) = (sent_at IS NULL) AND (sent_at IS NULL) = (sent_cents IS NULL) AND (lapsed_at IS NULL OR sent_at IS NOT NULL));

ALTER TABLE event_registrations
  ADD COLUMN sent_method text CHECK (sent_method IN ('venmo','zelle')),
  ADD COLUMN sent_at timestamptz,
  ADD COLUMN sent_cents int CHECK (sent_cents >= 0),
  ADD COLUMN lapsed_at timestamptz,
  ADD COLUMN not_received_at timestamptz,
  ADD CONSTRAINT event_registrations_sent_claim_check CHECK ((sent_method IS NULL) = (sent_at IS NULL) AND (sent_at IS NULL) = (sent_cents IS NULL) AND (lapsed_at IS NULL OR sent_at IS NOT NULL));
