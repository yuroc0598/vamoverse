CREATE TABLE outside_receipts (
  id               text PRIMARY KEY,
  provider_id      text NOT NULL REFERENCES providers(id) ON DELETE CASCADE,
  booking_id       text REFERENCES bookings(id) ON DELETE CASCADE,
  registration_id  text REFERENCES event_registrations(id) ON DELETE CASCADE,
  amount_cents     int NOT NULL CHECK (amount_cents > 0),
  method           text CHECK (method IN ('venmo','zelle','cash')),
  received_at      timestamptz NOT NULL,
  claim_key        text UNIQUE,
  created_at       timestamptz NOT NULL DEFAULT now(),
  CHECK ((booking_id IS NULL) <> (registration_id IS NULL))
);

CREATE INDEX outside_receipts_provider ON outside_receipts (provider_id, received_at);

INSERT INTO outside_receipts (id, provider_id, booking_id, amount_cents, method, received_at)
SELECT 'orc_' || b.id, b.provider_id, b.id, COALESCE(b.balance_due_cents, b.price_cents),
  CASE WHEN b.pay_method IN ('venmo','zelle','cash') THEN b.pay_method END, b.paid_external_at
FROM bookings b WHERE b.paid_external_at IS NOT NULL AND COALESCE(b.balance_due_cents, b.price_cents) > 0;

INSERT INTO outside_receipts (id, provider_id, registration_id, amount_cents, method, received_at)
SELECT 'orc_' || r.id, r.provider_id, r.id,
  CASE WHEN r.paid_external_cents > 0 THEN r.paid_external_cents ELSE COALESCE(r.balance_due_cents, r.price_cents) END,
  CASE WHEN r.pay_method IN ('venmo','zelle','cash') THEN r.pay_method END, r.paid_external_at
FROM event_registrations r WHERE r.paid_external_at IS NOT NULL
  AND (CASE WHEN r.paid_external_cents > 0 THEN r.paid_external_cents ELSE COALESCE(r.balance_due_cents, r.price_cents) END) > 0;
