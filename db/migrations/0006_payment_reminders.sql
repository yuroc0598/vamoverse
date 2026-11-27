ALTER TABLE bookings ADD COLUMN balance_due_cents int CHECK (balance_due_cents >= 0);
UPDATE bookings b SET balance_due_cents = p.amount_cents
FROM (SELECT DISTINCT ON (booking_id) booking_id, amount_cents FROM payments
      WHERE booking_id IS NOT NULL AND status = 'failed' ORDER BY booking_id, created_at DESC) p
WHERE p.booking_id = b.id AND b.payment_status = 'failed';

CREATE TABLE payment_reminders (
  id               text PRIMARY KEY,
  booking_id       text REFERENCES bookings(id) ON DELETE CASCADE,
  registration_id  text,
  kind             text NOT NULL CHECK (kind IN ('auto', 'manual')),
  step             int CHECK (step BETWEEN 1 AND 3),
  skipped          boolean NOT NULL DEFAULT false,
  sent_by_user_id  text REFERENCES users(id) ON DELETE SET NULL,
  sent_at          timestamptz NOT NULL DEFAULT now(),
  CHECK ((booking_id IS NULL) <> (registration_id IS NULL)),
  CHECK ((kind = 'auto') = (step IS NOT NULL))
);
CREATE INDEX payment_reminders_booking_idx ON payment_reminders (booking_id, sent_at DESC) WHERE booking_id IS NOT NULL;
CREATE INDEX payment_reminders_registration_idx ON payment_reminders (registration_id, sent_at DESC) WHERE registration_id IS NOT NULL;
CREATE UNIQUE INDEX payment_reminders_one_auto_step ON payment_reminders (COALESCE(booking_id, registration_id), step) WHERE kind = 'auto';
ALTER TABLE payment_reminders ENABLE ROW LEVEL SECURITY;
