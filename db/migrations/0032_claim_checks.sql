CREATE TABLE claim_checks (
  id               text PRIMARY KEY,
  provider_id      text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  booking_id       text REFERENCES bookings(id) ON DELETE CASCADE,
  registration_id  text REFERENCES event_registrations(id) ON DELETE CASCADE,
  claim_cents      int NOT NULL CHECK (claim_cents > 0),
  method           text NOT NULL CHECK (method IN ('venmo','zelle')),
  claimed_at       timestamptz NOT NULL,
  back_cents       int NOT NULL DEFAULT 0 CHECK (back_cents >= 0),
  fee_cents        int NOT NULL DEFAULT 0,
  kind             text NOT NULL DEFAULT 'closed' CHECK (kind IN ('closed','no_show')),
  reason           text NOT NULL,
  got              boolean,
  answered_at      timestamptz,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((booking_id IS NULL) <> (registration_id IS NULL))
);
CREATE UNIQUE INDEX claim_checks_open_booking ON claim_checks (booking_id) WHERE answered_at IS NULL AND booking_id IS NOT NULL;
CREATE UNIQUE INDEX claim_checks_open_registration ON claim_checks (registration_id) WHERE answered_at IS NULL AND registration_id IS NOT NULL;
CREATE INDEX claim_checks_provider ON claim_checks (provider_id) WHERE answered_at IS NULL;
ALTER TABLE claim_checks ENABLE ROW LEVEL SECURITY;
