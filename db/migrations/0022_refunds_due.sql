CREATE TABLE refunds_due (
  id               text PRIMARY KEY,
  provider_id      text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  booking_id       text REFERENCES bookings(id) ON DELETE CASCADE,
  registration_id  text REFERENCES event_registrations(id) ON DELETE CASCADE,
  amount_cents     int NOT NULL CHECK (amount_cents > 0),
  method           text NOT NULL CHECK (method IN ('venmo','zelle','cash')),
  reason           text NOT NULL,
  from_claim       boolean NOT NULL DEFAULT false,
  created_at       timestamptz NOT NULL DEFAULT now(),
  sent_at          timestamptz,
  sent_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  CHECK ((booking_id IS NULL) <> (registration_id IS NULL))
);

CREATE INDEX refunds_due_booking ON refunds_due (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX refunds_due_registration ON refunds_due (registration_id) WHERE registration_id IS NOT NULL;
CREATE INDEX refunds_due_open ON refunds_due (provider_id) WHERE sent_at IS NULL;

ALTER TABLE refunds_due ENABLE ROW LEVEL SECURITY;
